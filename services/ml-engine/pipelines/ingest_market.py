"""Market OHLCV ingestion pipeline for NSE-Pulse AI.

Reads NSE tickers and US sector ETFs from services/ml-engine/data/us_india_exposure.json,
downloads 2 years of daily OHLCV via yfinance (plus benchmark/macro indices),
normalizes all timestamps to timezone-aware UTC, and writes a tidy Parquet
dataset to data/raw/market_prices.parquet.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd
import yfinance as yf

ML_ENGINE_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = ML_ENGINE_DIR.parent.parent
EXPOSURE_PATH = ML_ENGINE_DIR / "data" / "us_india_exposure.json"
OUTPUT_PARQUET_PATH = REPO_ROOT / "data" / "raw" / "market_prices.parquet"

BENCHMARK_SYMBOLS: dict[str, str] = {
    "^NSEI": "INDEX_IN",
    "^INDIAVIX": "VOL_IN",
    "^IXIC": "INDEX_US",
    "^SOX": "INDEX_US",
    "INR=X": "FX",
}


def load_universe(exposure_path: Path) -> list[dict[str, str]]:
    """Load unique NSE tickers, US sector ETFs, and macro benchmarks."""
    payload = json.loads(exposure_path.read_text(encoding="utf-8"))
    mappings = payload.get("mappings", [])

    universe: list[dict[str, str]] = []
    seen_symbols: set[str] = set()

    for row in mappings:
        raw_ticker = str(row["nse_ticker"]).strip().upper()
        yf_symbol = raw_ticker if raw_ticker.endswith((".NS", ".BO")) else f"{raw_ticker}.NS"
        if yf_symbol not in seen_symbols:
            seen_symbols.add(yf_symbol)
            universe.append(
                {
                    "yf_symbol": yf_symbol,
                    "base_ticker": raw_ticker,
                    "asset_class": "NSE_EQUITY",
                }
            )

    for row in mappings:
        etf = str(row["us_sector_etf"]).strip().upper()
        if etf not in seen_symbols:
            seen_symbols.add(etf)
            universe.append(
                {
                    "yf_symbol": etf,
                    "base_ticker": etf,
                    "asset_class": "US_SECTOR_ETF",
                }
            )

    for sym, asset_class in BENCHMARK_SYMBOLS.items():
        if sym not in seen_symbols:
            seen_symbols.add(sym)
            universe.append(
                {
                    "yf_symbol": sym,
                    "base_ticker": sym,
                    "asset_class": asset_class,
                }
            )

    return universe


def _extract_ticker_frame(raw_df: pd.DataFrame, symbol: str, total_symbols: int) -> pd.DataFrame | None:
    """Safely extract a single-symbol OHLCV DataFrame from yfinance output."""
    if raw_df is None or raw_df.empty:
        return None

    if isinstance(raw_df.columns, pd.MultiIndex):
        level_0 = set(raw_df.columns.get_level_values(0))
        level_1 = set(raw_df.columns.get_level_values(1))
        if symbol in level_0:
            sub = raw_df[symbol].copy()
        elif symbol in level_1:
            sub = raw_df.xs(symbol, axis=1, level=1).copy()
        else:
            return None
    elif total_symbols == 1:
        sub = raw_df.copy()
    else:
        return None

    # Flatten any residual MultiIndex columns and standardize names
    if isinstance(sub.columns, pd.MultiIndex):
        sub.columns = [str(col[0]) for col in sub.columns]
    sub.columns = [str(c).strip().lower().replace(" ", "_") for c in sub.columns]

    if sub.dropna(how="all").empty:
        return None
    return sub


def _normalize_frame(
    sub: pd.DataFrame,
    meta: dict[str, str],
) -> pd.DataFrame:
    """Normalize index timestamps to UTC and enforce canonical schema columns."""
    df = sub.copy()
    idx = pd.to_datetime(df.index, errors="coerce")
    if idx.tz is None:
        idx = idx.tz_localize("UTC")
    else:
        idx = idx.tz_convert("UTC")

    df.insert(0, "timestamp_utc", idx)
    df = df.dropna(subset=["timestamp_utc"]).reset_index(drop=True)

    for col in ("open", "high", "low", "close", "adj_close", "volume"):
        if col not in df.columns:
            df[col] = pd.NA

    if df["adj_close"].isna().all() and not df["close"].isna().all():
        df["adj_close"] = df["close"]

    df["symbol"] = meta["yf_symbol"]
    df["base_ticker"] = meta["base_ticker"]
    df["asset_class"] = meta["asset_class"]
    df["ingested_utc"] = pd.Timestamp(datetime.now(timezone.utc))

    cols = [
        "timestamp_utc",
        "symbol",
        "base_ticker",
        "asset_class",
        "open",
        "high",
        "low",
        "close",
        "adj_close",
        "volume",
        "ingested_utc",
    ]
    df = df[cols]
    for num_col in ("open", "high", "low", "close", "adj_close", "volume"):
        df[num_col] = pd.to_numeric(df[num_col], errors="coerce")

    df = df.dropna(subset=["close"])
    return df


def ingest_market_prices(
    exposure_path: Path = EXPOSURE_PATH,
    output_path: Path = OUTPUT_PARQUET_PATH,
    period: str = "2y",
) -> dict[str, Any]:
    """Download 2y daily OHLCV for the full universe and save to Parquet."""
    universe = load_universe(exposure_path)
    symbols = [item["yf_symbol"] for item in universe]
    meta_by_symbol = {item["yf_symbol"]: item for item in universe}

    print(f"[ingest_market] Downloading {period} daily OHLCV for {len(symbols)} symbols...")
    raw_batch = yf.download(
        tickers=symbols,
        period=period,
        interval="1d",
        group_by="ticker",
        auto_adjust=False,
        progress=False,
        threads=True,
    )

    frames: list[pd.DataFrame] = []
    failed_tickers: list[str] = []

    for sym in symbols:
        sub = _extract_ticker_frame(raw_batch, sym, len(symbols))
        if sub is None:
            # Retry individually before marking as failed
            try:
                single = yf.Ticker(sym).history(period=period, interval="1d", auto_adjust=False)
                sub = _extract_ticker_frame(single, sym, 1)
            except Exception:
                sub = None

        if sub is None:
            failed_tickers.append(sym)
            continue

        norm = _normalize_frame(sub, meta_by_symbol[sym])
        if norm.empty:
            failed_tickers.append(sym)
        else:
            frames.append(norm)

    if not frames:
        raise RuntimeError("No market price data was downloaded for any symbol.")

    combined = pd.concat(frames, ignore_index=True)
    combined = combined.sort_values(["symbol", "timestamp_utc"]).drop_duplicates(
        subset=["symbol", "timestamp_utc"], keep="last"
    )
    combined["timestamp_utc"] = pd.to_datetime(combined["timestamp_utc"], utc=True)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    combined.to_parquet(output_path, index=False, engine="pyarrow")

    min_ts = combined["timestamp_utc"].min()
    max_ts = combined["timestamp_utc"].max()
    succeeded_count = combined["symbol"].nunique()

    summary = {
        "requested_tickers": len(symbols),
        "succeeded_tickers": int(succeeded_count),
        "failed_tickers": failed_tickers,
        "total_rows": int(len(combined)),
        "min_timestamp_utc": min_ts.isoformat(),
        "max_timestamp_utc": max_ts.isoformat(),
        "output_path": str(output_path),
    }

    print("[ingest_market] Summary:")
    print(f"  Requested tickers : {summary['requested_tickers']}")
    print(f"  Succeeded tickers : {summary['succeeded_tickers']}")
    print(f"  Failed/missing    : {failed_tickers if failed_tickers else 'None'}")
    print(f"  Total rows        : {summary['total_rows']}")
    print(f"  Date range (UTC)  : {summary['min_timestamp_utc']} -> {summary['max_timestamp_utc']}")
    print(f"  Saved Parquet     : {output_path}")

    return summary


if __name__ == "__main__":
    try:
        ingest_market_prices()
    except Exception as exc:
        print(f"[ingest_market] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
