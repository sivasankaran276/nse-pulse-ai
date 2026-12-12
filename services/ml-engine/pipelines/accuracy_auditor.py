"""Walk-Forward & Historical Prediction Accuracy Auditor for NSE-Pulse AI (Phase 10).

Evaluates strictly out-of-sample walk-forward predictions from `features_and_train.py`
(plus historical `daily_predictions` in Neon PostgreSQL when available and realized)
against realized OHLC prices in `data/raw/market_prices.parquet`.

Computes over a rolling 30 trading-day window:
  - High Band Conformal Coverage % ([q10, q90])
  - Low Band Conformal Coverage % ([q10, q90])
  - Top-5 Gainer Precision %
  - Directional Hit Rate %
  - Latest 20 graded StockAccuracyRecord receipts

Saves Pydantic-validated JSON snapshot to `data/processed/accuracy_scorecard.json`.
"""

from __future__ import annotations

import os
import sys
from datetime import date
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
from dotenv import load_dotenv

ML_ENGINE_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = ML_ENGINE_DIR.parent.parent
if str(ML_ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_ENGINE_DIR))

from app.schemas import AccuracyScorecardResponse, StockAccuracyRecord  # noqa: E402

MARKET_PARQUET_PATH = REPO_ROOT / "data" / "raw" / "market_prices.parquet"
WF_OOS_PARQUET_PATH = REPO_ROOT / "data" / "processed" / "wf_oos_predictions.parquet"
OUTPUT_JSON_PATH = REPO_ROOT / "data" / "processed" / "accuracy_scorecard.json"

IST_TZ = ZoneInfo("Asia/Kolkata")
ROLLING_WINDOW_DAYS = 30
MAX_RECENT_RECEIPTS = 20
ROUNDING_TOLERANCE_INR = 0.02


def _load_realized_nse_ohlc(parquet_path: Path) -> pd.DataFrame:
    """Load realized daily NSE equity OHLCV normalized to IST trade_date."""
    if not parquet_path.exists():
        raise FileNotFoundError(
            f"Realized market prices parquet not found at '{parquet_path}'. "
            "Run ingest_market.py first."
        )
    raw = pd.read_parquet(parquet_path)
    nse = raw[raw["asset_class"] == "NSE_EQUITY"].copy()
    nse["trade_date"] = pd.to_datetime(nse["timestamp_utc"], utc=True).dt.tz_convert(IST_TZ).dt.date
    nse = (
        nse.sort_values(["base_ticker", "trade_date", "timestamp_utc"])
        .drop_duplicates(["base_ticker", "trade_date"], keep="last")
        .reset_index(drop=True)
    )
    nse["actual_prev_close"] = nse.groupby("base_ticker")["close"].shift(1)
    nse["realized_ret_1d"] = (
        (nse["close"] - nse["actual_prev_close"])
        / nse["actual_prev_close"].replace(0.0, np.nan)
    )
    return nse.rename(
        columns={
            "base_ticker": "nse_ticker",
            "open": "actual_open",
            "high": "actual_high",
            "low": "actual_low",
            "close": "actual_close",
        }
    )[
        [
            "trade_date",
            "nse_ticker",
            "actual_open",
            "actual_high",
            "actual_low",
            "actual_close",
            "actual_prev_close",
            "realized_ret_1d",
        ]
    ]


def _load_neon_daily_predictions() -> pd.DataFrame:
    """Optionally load historical daily_predictions from Neon PostgreSQL if configured."""
    database_url = os.getenv("DATABASE_URL", "").strip()
    if not database_url:
        return pd.DataFrame()
    try:
        import psycopg

        query = """
            SELECT
                trade_date,
                nse_ticker,
                direction,
                confidence,
                top_gainer_rank,
                pred_low,
                pred_high,
                reference_open_price,
                high_return_q10,
                high_return_q50,
                high_return_q90,
                low_return_q10,
                low_return_q50,
                low_return_q90
            FROM daily_predictions
            WHERE trade_date >= CURRENT_DATE - INTERVAL '90 days'
            ORDER BY trade_date DESC, nse_ticker ASC
        """
        with psycopg.connect(database_url, connect_timeout=8) as conn:
            with conn.cursor() as cur:
                cur.execute(query)
                cols = [desc[0] for desc in (cur.description or [])]
                rows = cur.fetchall()
        if not rows:
            return pd.DataFrame()

        df = pd.DataFrame(rows, columns=cols)
        df["trade_date"] = pd.to_datetime(df["trade_date"]).dt.date
        # Collapse multi-horizon rows to one prediction per (trade_date, nse_ticker)
        df = df.sort_values(
            ["trade_date", "nse_ticker", "top_gainer_rank"], na_position="last"
        ).drop_duplicates(["trade_date", "nse_ticker"], keep="first")

        # Derive calibrated q10/q90 rupee bounds if quantile returns exist
        ref_open = df["reference_open_price"].astype(float)
        has_q = (
            df["reference_open_price"].notna()
            & df["low_return_q10"].notna()
            & df["low_return_q90"].notna()
            & df["high_return_q10"].notna()
            & df["high_return_q90"].notna()
        )
        df["pred_low_q10"] = np.where(
            has_q,
            np.clip(np.round(ref_open * (1.0 + df["low_return_q10"].astype(float)), 2), 0.05, None),
            df["pred_low"].astype(float),
        )
        df["pred_low_q90"] = np.where(
            has_q,
            np.clip(np.round(ref_open * (1.0 + df["low_return_q90"].astype(float)), 2), 0.05, None),
            df["pred_low"].astype(float),
        )
        df["pred_high_q10"] = np.where(
            has_q,
            np.clip(np.round(ref_open * (1.0 + df["high_return_q10"].astype(float)), 2), 0.05, None),
            df["pred_high"].astype(float),
        )
        df["pred_high_q90"] = np.where(
            has_q,
            np.clip(np.round(ref_open * (1.0 + df["high_return_q90"].astype(float)), 2), 0.05, None),
            df["pred_high"].astype(float),
        )
        # Convert rank/confidence into a descending blended_score proxy
        df["blended_score"] = np.where(
            df["top_gainer_rank"].notna(),
            100.0 - df["top_gainer_rank"].astype(float),
            df["confidence"].astype(float),
        )
        df["source_priority"] = 2
        return df[
            [
                "trade_date",
                "nse_ticker",
                "direction",
                "blended_score",
                "pred_low_q10",
                "pred_low",
                "pred_low_q90",
                "pred_high_q10",
                "pred_high",
                "pred_high_q90",
                "source_priority",
            ]
        ]
    except Exception as exc:
        print(f"[accuracy_auditor] Neon historical read skipped ({exc}); using walk-forward OOS parquet.")
        return pd.DataFrame()


def _load_predictions() -> pd.DataFrame:
    """Load walk-forward OOS predictions and merge any live Neon daily_predictions."""
    if not WF_OOS_PARQUET_PATH.exists():
        raise FileNotFoundError(
            f"Walk-forward OOS predictions parquet not found at '{WF_OOS_PARQUET_PATH}'. "
            "Run features_and_train.py first."
        )
    wf_df = pd.read_parquet(WF_OOS_PARQUET_PATH)
    wf_df["trade_date"] = pd.to_datetime(wf_df["trade_date"]).dt.date
    wf_df["source_priority"] = 1

    keep_cols = [
        "trade_date",
        "nse_ticker",
        "direction",
        "blended_score",
        "pred_low_q10",
        "pred_low",
        "pred_low_q90",
        "pred_high_q10",
        "pred_high",
        "pred_high_q90",
        "source_priority",
    ]
    combined = wf_df[keep_cols].copy()

    neon_df = _load_neon_daily_predictions()
    if not neon_df.empty:
        combined = (
            pd.concat([combined, neon_df[keep_cols]], ignore_index=True)
            .sort_values(["trade_date", "nse_ticker", "source_priority"])
            .drop_duplicates(["trade_date", "nse_ticker"], keep="last")
            .reset_index(drop=True)
        )
        print(f"[accuracy_auditor] Merged {len(neon_df)} Neon daily_predictions rows with walk-forward OOS.")
    return combined


def build_accuracy_scorecard(rolling_window_days: int = ROLLING_WINDOW_DAYS) -> AccuracyScorecardResponse:
    """Audit out-of-sample predictions against realized OHLC over the rolling window."""
    realized = _load_realized_nse_ohlc(MARKET_PARQUET_PATH)
    preds = _load_predictions()

    merged = preds.merge(realized, on=["trade_date", "nse_ticker"], how="inner")
    merged = merged.dropna(
        subset=[
            "pred_low_q10",
            "pred_low_q90",
            "pred_high_q10",
            "pred_high_q90",
            "actual_low",
            "actual_high",
            "actual_close",
            "actual_prev_close",
            "realized_ret_1d",
        ]
    ).copy()

    if merged.empty:
        raise RuntimeError(
            "No overlapping (trade_date, nse_ticker) rows between predictions and market_prices.parquet."
        )

    all_dates: list[date] = sorted(merged["trade_date"].unique())
    window_dates = all_dates[-rolling_window_days:]
    window_df = merged[merged["trade_date"].isin(window_dates)].copy()

    # 1. Conformal High & Low Band Coverage % (realized high in [q10, q90], realized low in [q10, q90])
    window_df["high_covered"] = (
        (window_df["actual_high"] >= window_df["pred_high_q10"] - ROUNDING_TOLERANCE_INR)
        & (window_df["actual_high"] <= window_df["pred_high_q90"] + ROUNDING_TOLERANCE_INR)
    )
    window_df["low_covered"] = (
        (window_df["actual_low"] >= window_df["pred_low_q10"] - ROUNDING_TOLERANCE_INR)
        & (window_df["actual_low"] <= window_df["pred_low_q90"] + ROUNDING_TOLERANCE_INR)
    )
    # Full session band capture receipt: realized [actual_low, actual_high] contained in [pred_low_q10, pred_high_q90]
    window_df["band_hit"] = (
        (window_df["actual_low"] >= window_df["pred_low_q10"] - ROUNDING_TOLERANCE_INR)
        & (window_df["actual_high"] <= window_df["pred_high_q90"] + ROUNDING_TOLERANCE_INR)
    )

    # 2. Directional Hit Rate %
    window_df["direction_correct"] = np.where(
        window_df["direction"] == "BULLISH",
        window_df["actual_close"] >= window_df["actual_prev_close"],
        np.where(
            window_df["direction"] == "BEARISH",
            window_df["actual_close"] < window_df["actual_prev_close"],
            window_df["realized_ret_1d"].abs() <= 0.015,
        ),
    )
    directional_mask = window_df["direction"].isin(["BULLISH", "BEARISH"])
    directional_subset = window_df[directional_mask]
    directional_hit_rate_pct = (
        float(100.0 * directional_subset["direction_correct"].mean())
        if not directional_subset.empty
        else float(100.0 * window_df["direction_correct"].mean())
    )

    # 3. Rolling Top-5 Gainer Precision %
    daily_precisions: list[float] = []
    for _, grp in window_df.groupby("trade_date"):
        if len(grp) < 10:
            continue
        pred_top5 = set(grp.sort_values("blended_score", ascending=False).head(5)["nse_ticker"])
        actual_top5 = set(grp.sort_values("realized_ret_1d", ascending=False).head(5)["nse_ticker"])
        daily_precisions.append(len(pred_top5 & actual_top5) / 5.0)

    top5_precision_pct = float(100.0 * np.mean(daily_precisions)) if daily_precisions else 0.0
    high_band_coverage_pct = float(100.0 * window_df["high_covered"].mean())
    low_band_coverage_pct = float(100.0 * window_df["low_covered"].mean())

    # 4. Latest 20 graded receipts (top 5 ranked picks per most recent trading day for clear receipts)
    recent_rows: list[Any] = []
    for d in sorted(window_dates, reverse=True):
        day_grp = window_df[window_df["trade_date"] == d].sort_values("blended_score", ascending=False)
        for row in day_grp.head(5).itertuples(index=False):
            recent_rows.append(row)
            if len(recent_rows) >= MAX_RECENT_RECEIPTS:
                break
        if len(recent_rows) >= MAX_RECENT_RECEIPTS:
            break

    receipts: list[StockAccuracyRecord] = []
    for row in recent_rows:
        p_low = round(float(row.pred_low_q10), 2)
        p_high = round(float(row.pred_high_q90), 2)
        if p_low > p_high:
            p_low, p_high = p_high, p_low
        a_low = round(float(row.actual_low), 2)
        a_high = round(float(row.actual_high), 2)
        if a_low > a_high:
            a_low, a_high = a_high, a_low
        receipts.append(
            StockAccuracyRecord(
                trade_date=row.trade_date,
                nse_ticker=str(row.nse_ticker),
                pred_low=p_low,
                pred_high=p_high,
                actual_low=a_low,
                actual_high=a_high,
                actual_close=round(float(row.actual_close), 2),
                band_hit=bool(row.band_hit),
                direction_correct=bool(row.direction_correct),
            )
        )

    return AccuracyScorecardResponse(
        evaluated_days=len(window_dates),
        rolling_window_days=rolling_window_days,
        high_band_coverage_pct=round(high_band_coverage_pct, 2),
        low_band_coverage_pct=round(low_band_coverage_pct, 2),
        top5_precision_pct=round(top5_precision_pct, 2),
        directional_hit_rate_pct=round(directional_hit_rate_pct, 2),
        recent_receipts=receipts,
    )


def run_auditor() -> AccuracyScorecardResponse:
    """Compute, validate, and persist data/processed/accuracy_scorecard.json."""
    load_dotenv(ML_ENGINE_DIR / ".env")
    load_dotenv(REPO_ROOT / ".env")

    scorecard = build_accuracy_scorecard(rolling_window_days=ROLLING_WINDOW_DAYS)
    OUTPUT_JSON_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_JSON_PATH.write_text(scorecard.model_dump_json(indent=2), encoding="utf-8")

    hits = sum(1 for r in scorecard.recent_receipts if r.band_hit)
    print("\n[accuracy_auditor] Generated & validated accuracy_scorecard.json:")
    print(
        f"  Window               : {scorecard.evaluated_days} evaluated days "
        f"(rolling {scorecard.rolling_window_days}D)"
    )
    print(
        f"  High / Low Coverage  : {scorecard.high_band_coverage_pct:.2f}% / "
        f"{scorecard.low_band_coverage_pct:.2f}%"
    )
    print(f"  Top-5 Precision      : {scorecard.top5_precision_pct:.2f}%")
    print(f"  Directional Hit Rate : {scorecard.directional_hit_rate_pct:.2f}%")
    print(
        f"  Recent Receipts      : {len(scorecard.recent_receipts)} graded rows "
        f"({hits}/{len(scorecard.recent_receipts)} band hits)"
    )
    return scorecard


if __name__ == "__main__":
    try:
        run_auditor()
    except Exception as exc:
        print(f"[accuracy_auditor] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
