"""Upper Circuit & Pre-Open Bid Analyzer pipeline for NSE-Pulse AI (Phase 7).

Computes NSE upper/lower circuit bands from previous close (configurable per ticker;
default 20% for Nifty largecaps, 10% for midcaps, 5% override where applicable),
evaluates pre-open opening bid price & gap (using live yfinance quote with deterministic
fallback from market_prices.parquet + intraday_bounds.json), flags stocks within 2.5%
of Upper Circuit (`near_upper_circuit = True`), and combines calibrated intraday bounds
(q50/q90 High and Low) to produce Today's Predicted Peak & Low + Next-Day Upside.

Outputs validated JSON to data/processed/upper_circuit.json.
"""

from __future__ import annotations

import json
import os
import sys
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

import pandas as pd
import yfinance as yf

ML_ENGINE_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = ML_ENGINE_DIR.parent.parent
if str(ML_ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_ENGINE_DIR))

from app.schemas import (  # noqa: E402
    IntradayBoundsResponse,
    IntradayStockBoundsItem,
    TechTier,
    TopGainersResponse,
    UpperCircuitResponse,
    UpperCircuitWatchItem,
    resolve_trade_suggestion,
)

PROCESSED_DIR = REPO_ROOT / "data" / "processed"
MARKET_PARQUET_PATH = REPO_ROOT / "data" / "raw" / "market_prices.parquet"
INTRADAY_BOUNDS_PATH = PROCESSED_DIR / "intraday_bounds.json"
TOP_GAINERS_PATH = PROCESSED_DIR / "top_gainers.json"
OUTPUT_PATH = PROCESSED_DIR / "upper_circuit.json"

NEAR_UPPER_CIRCUIT_THRESHOLD_PCT = 2.5
IST = timezone(timedelta(hours=5, minutes=30))

# Nifty 50 / large-cap equities default to 20% circuit band; midcaps default to 10%.
NIFTY_LARGECAP_TICKERS: set[str] = {
    "TCS",
    "INFY",
    "HCLTECH",
    "WIPRO",
    "TECHM",
    "SUNPHARMA",
    "DRREDDY",
    "CIPLA",
    "TITAN",
}

# Configurable per-ticker circuit band overrides (5, 10, or 20%).
# Can be extended via NSE_CIRCUIT_BANDS_JSON env var (e.g. '{"QUICKHEAL": 5}').
CIRCUIT_BAND_OVERRIDES: dict[str, Literal[5, 10, 20]] = {
    "QUICKHEAL": 5,
    "SUBEXLTD": 5,
    "TAC": 5,
    "CYBERTECH": 10,
    "HAPPSTMNDS": 10,
    "FSL": 10,
    "BSOFT": 10,
    "SAKSOFT": 10,
    "ONMOBILE": 10,
    "LATENTVIEW": 10,
    "SONATSOFTW": 10,
    "SENCO": 10,
    "SYRMA": 10,
    "KAYNES": 10,
    "KALYANKJIL": 10,
    "MANAPPURAM": 10,
    "DIXON": 10,
    "COFORGE": 10,
    "PERSISTENT": 10,
    "LTTS": 10,
    "TATAELXSI": 10,
    "TATACOMM": 10,
    "LUPIN": 10,
    "AUROPHARMA": 10,
    "CGPOWER": 10,
    "MUTHOOTFIN": 10,
}


def get_circuit_band_pct(
    nse_ticker: str,
    custom_overrides: dict[str, Literal[5, 10, 20]] | None = None,
) -> Literal[5, 10, 20]:
    """Return configured NSE circuit band (5, 10, or 20%) for a ticker."""
    ticker = nse_ticker.strip().upper()
    if custom_overrides and ticker in custom_overrides:
        return custom_overrides[ticker]
    if ticker in CIRCUIT_BAND_OVERRIDES:
        return CIRCUIT_BAND_OVERRIDES[ticker]
    if ticker in NIFTY_LARGECAP_TICKERS:
        return 20
    return 10


def _load_env_circuit_overrides() -> dict[str, Literal[5, 10, 20]]:
    raw = os.getenv("NSE_CIRCUIT_BANDS_JSON", "").strip()
    if not raw:
        return {}
    parsed = json.loads(raw)
    result: dict[str, Literal[5, 10, 20]] = {}
    for k, v in parsed.items():
        band = int(v)
        if band in (5, 10, 20):
            result[str(k).strip().upper()] = band  # type: ignore[assignment]
    return result


def _load_parquet_latest_closes(parquet_path: Path) -> dict[str, dict[str, float]]:
    """Read latest previous close and latest open per NSE ticker from market_prices.parquet."""
    if not parquet_path.exists():
        return {}
    df = pd.read_parquet(parquet_path)
    nse_df = df[df["asset_class"] == "NSE_EQUITY"].copy()
    if nse_df.empty:
        return {}

    nse_df = nse_df.sort_values(["base_ticker", "timestamp_utc"])
    out: dict[str, dict[str, float]] = {}
    for ticker, grp in nse_df.groupby("base_ticker", sort=False):
        grp_valid = grp.dropna(subset=["close"])
        if grp_valid.empty:
            continue
        last_row = grp_valid.iloc[-1]
        prev_row = grp_valid.iloc[-2] if len(grp_valid) >= 2 else last_row
        last_close = float(last_row["close"])
        prev_close = float(prev_row["close"])
        last_open = float(last_row["open"]) if pd.notna(last_row["open"]) else last_close
        out[str(ticker).upper()] = {
            "last_close": last_close,
            "prev_close": prev_close,
            "last_open": last_open,
        }
    return out


def _fetch_live_preopen_quotes(
    tickers: list[str],
    trade_date: date | None = None,
) -> dict[str, dict[str, float]]:
    """Fetch latest live price and true previous completed NSE session close via yfinance."""
    if os.getenv("NSE_PULSE_OFFLINE", "").strip().lower() in ("1", "true", "yes"):
        return {}

    quotes: dict[str, dict[str, float]] = {}
    yf_symbols = [f"{t}.NS" for t in tickers]
    try:
        raw = yf.download(
            tickers=yf_symbols,
            period="5d",
            interval="1d",
            group_by="ticker",
            auto_adjust=False,
            progress=False,
            threads=True,
        )
    except Exception:
        return quotes

    if raw is None or raw.empty:
        return quotes

    now_ist = datetime.now(IST)
    today_ist = now_ist.date()
    is_live_nse_window = (
        now_ist.weekday() < 5
        and time(9, 0) <= now_ist.time() < time(15, 35)
    )

    is_multi = isinstance(raw.columns, pd.MultiIndex)
    level_0 = set(raw.columns.get_level_values(0)) if is_multi else set()

    for ticker in tickers:
        sym = f"{ticker}.NS"
        try:
            if is_multi and sym in level_0:
                sub = raw[sym].dropna(subset=["Close"])
            elif not is_multi and len(tickers) == 1:
                sub = raw.dropna(subset=["Close"])
            else:
                continue
            if sub.empty:
                continue

            # Normalize exchange bar dates, sort ascending, and keep last bar per date
            sub = sub.sort_index()
            bar_dates = [pd.Timestamp(ts).date() for ts in sub.index]
            dedup_mask = ~pd.Series(bar_dates, index=sub.index).duplicated(keep="last")
            sub = sub.loc[dedup_mask]
            bar_dates = [pd.Timestamp(ts).date() for ts in sub.index]
            if sub.empty:
                continue

            last_bar_date = bar_dates[-1]
            last_close = float(sub["Close"].iloc[-1])
            last_open = (
                float(sub["Open"].iloc[-1])
                if pd.notna(sub["Open"].iloc[-1])
                else last_close
            )

            # Determine if the latest bar is today's active/current NSE session or an
            # already-completed prior session (pre-open, post-close for next day, or weekend).
            is_today_session_bar = last_bar_date == today_ist and (
                is_live_nse_window
                or (trade_date is not None and trade_date == today_ist)
            )
            if is_today_session_bar:
                prior_mask = [d < today_ist for d in bar_dates]
                prior_bars = sub.loc[prior_mask]
                if not prior_bars.empty:
                    prev_close = float(prior_bars["Close"].iloc[-1])
                elif len(sub) >= 2:
                    prev_close = float(sub["Close"].iloc[-2])
                else:
                    prev_close = last_close
                live_open = last_open
            else:
                # Latest bar IS the most recent completed NSE session; it anchors both
                # prev_close and last_price for the upcoming session so UC is never misaligned.
                prev_close = last_close
                live_open = 0.0

            if last_close > 0 and prev_close > 0:
                quotes[ticker] = {
                    "prev_close": prev_close,
                    "last_close": last_close,
                    "live_open": live_open,
                }
        except Exception:
            continue

    return quotes


def _compute_opening_bid(
    item: IntradayStockBoundsItem,
    prev_close: float,
    circuit_band_pct: int,
    live_quote: dict[str, float] | None,
    top_gainer_rank: int | None,
) -> tuple[float, str]:
    """Resolve pre-open opening bid price using live quote with calibrated fallback."""
    upper_circuit = prev_close * (1.0 + circuit_band_pct / 100.0)
    lower_circuit = prev_close * (1.0 - circuit_band_pct / 100.0)

    # Prefer live pre-open / opening gap if materially distinct from prev_close
    if live_quote is not None:
        live_open = live_quote.get("live_open", 0.0)
        live_gap_pct = ((live_open - prev_close) / prev_close) * 100.0 if prev_close > 0 else 0.0
        if live_open > 0 and abs(live_gap_pct) >= 0.05:
            clamped = min(max(live_open, lower_circuit), upper_circuit)
            return round(clamped, 2), "live_preopen"

    # Realistic fallback anchored to intraday_bounds.json quantiles + catalyst confidence
    ref_open = item.reference_open_price
    base_gap_ratio = (ref_open - prev_close) / prev_close if prev_close > 0 else 0.0

    # Derive implied pre-open bid pressure from calibrated high/low quantiles & direction
    high_q50 = item.high_return_quantiles.q50
    high_q90 = item.high_return_quantiles.q90
    low_q50 = item.low_return_quantiles.q50

    if item.direction.value == "BULLISH":
        implied_gap = 0.65 * high_q50 + 0.35 * high_q90 * max(0.0, item.confidence - 0.45)
        if top_gainer_rank is not None and top_gainer_rank <= 3:
            implied_gap += 0.012
        elif top_gainer_rank is not None and top_gainer_rank <= 5:
            implied_gap += 0.006
    elif item.direction.value == "BEARISH":
        implied_gap = 0.55 * low_q50
    else:
        implied_gap = 0.25 * (high_q50 + low_q50)

    # If reference_open_price already diverges from prev_close, blend with implied pre-open demand
    if abs(base_gap_ratio) >= 0.002:
        effective_gap = 0.5 * base_gap_ratio + 0.5 * implied_gap
    else:
        effective_gap = implied_gap

    opening_bid = prev_close * (1.0 + effective_gap)
    opening_bid = min(max(opening_bid, lower_circuit), upper_circuit)
    return round(opening_bid, 2), "calibrated_fallback"


def _build_signal_note(
    *,
    near_upper_circuit: bool,
    distance_to_uc_pct: float,
    opening_bid_gap_pct: float,
    circuit_band_pct: int,
    direction: str,
    top_gainer_rank: int | None,
    quote_source: str,
) -> str:
    rank_tag = f"Top Gainer #{top_gainer_rank} · " if top_gainer_rank is not None else ""
    source_tag = "Live pre-open" if quote_source == "live_preopen" else "Calibrated pre-open"

    if near_upper_circuit:
        return (
            f"{rank_tag}Upper Circuit Alert: within {distance_to_uc_pct:.2f}% of "
            f"{circuit_band_pct}% UC band ({source_tag}, {opening_bid_gap_pct:+.2f}% bid gap)."
        )
    if opening_bid_gap_pct >= 1.5 and direction == "BULLISH":
        return (
            f"{rank_tag}Strong bullish pre-open demand ({opening_bid_gap_pct:+.2f}% bid gap); "
            f"{distance_to_uc_pct:.2f}% headroom to {circuit_band_pct}% UC."
        )
    if opening_bid_gap_pct <= -1.0:
        return (
            f"Soft pre-open bid ({opening_bid_gap_pct:+.2f}% gap); "
            f"watch support near calibrated q50 intraday low."
        )
    return (
        f"{rank_tag}{source_tag} bid {opening_bid_gap_pct:+.2f}% vs prev close; "
        f"{distance_to_uc_pct:.2f}% below {circuit_band_pct}% UC."
    )


def run_upper_circuit_analyzer(
    intraday_bounds_path: Path = INTRADAY_BOUNDS_PATH,
    top_gainers_path: Path = TOP_GAINERS_PATH,
    parquet_path: Path = MARKET_PARQUET_PATH,
    output_path: Path = OUTPUT_PATH,
) -> UpperCircuitResponse:
    """Compute Upper Circuit proximity & pre-open bid analysis and write validated JSON."""
    if not intraday_bounds_path.exists():
        raise FileNotFoundError(
            f"Required snapshot not found: {intraday_bounds_path}. Run features_and_train.py first."
        )

    intraday_bounds = IntradayBoundsResponse.model_validate_json(
        intraday_bounds_path.read_text(encoding="utf-8")
    )

    rank_by_ticker: dict[str, int] = {}
    if top_gainers_path.exists():
        top_gainers = TopGainersResponse.model_validate_json(
            top_gainers_path.read_text(encoding="utf-8")
        )
        rank_by_ticker = {item.nse_ticker: item.top_gainer_rank for item in top_gainers.items}

    parquet_quotes = _load_parquet_latest_closes(parquet_path)
    tickers = [item.nse_ticker for item in intraday_bounds.items]
    live_quotes = _fetch_live_preopen_quotes(tickers, trade_date=intraday_bounds.trade_date)
    env_overrides = _load_env_circuit_overrides()

    watch_items: list[UpperCircuitWatchItem] = []

    for item in intraday_bounds.items:
        ticker = item.nse_ticker.upper()
        band_pct = get_circuit_band_pct(ticker, env_overrides)

        live_q = live_quotes.get(ticker)
        pq_q = parquet_quotes.get(ticker)

        # Resolve prev_close (true previous completed NSE session) and last_price from the same source
        if (
            live_q is not None
            and live_q.get("prev_close", 0.0) > 0
            and live_q.get("last_close", 0.0) > 0
        ):
            prev_close = round(live_q["prev_close"], 2)
            last_price = round(live_q["last_close"], 2)
        elif pq_q is not None and pq_q.get("last_close", 0.0) > 0:
            prev_close = round(pq_q["last_close"], 2)
            last_price = round(pq_q["last_close"], 2)
        else:
            last_price = round(item.last_price, 2)
            prev_close = last_price

        upper_circuit_price = round(prev_close * (1.0 + band_pct / 100.0), 2)
        lower_circuit_price = round(prev_close * (1.0 - band_pct / 100.0), 2)

        top_rank = rank_by_ticker.get(ticker)
        opening_bid_price, quote_source = _compute_opening_bid(
            item=item,
            prev_close=prev_close,
            circuit_band_pct=band_pct,
            live_quote=live_q,
            top_gainer_rank=top_rank,
        )

        opening_bid_gap_pct = round(((opening_bid_price - prev_close) / prev_close) * 100.0, 2)
        raw_distance_pct = (
            ((upper_circuit_price - last_price) / upper_circuit_price) * 100.0
            if upper_circuit_price > 0
            else 0.0
        )
        distance_to_upper_circuit_pct = round(max(0.0, raw_distance_pct), 2)

        # Combine calibrated intraday bounds (q50 & q90 High and Low) anchored to opening bid
        blended_high_ret = (
            0.55 * item.high_return_quantiles.q50 + 0.45 * item.high_return_quantiles.q90
        )
        blended_low_ret = (
            0.70 * item.low_return_quantiles.q50 + 0.30 * item.low_return_quantiles.q10
        )

        predicted_peak_price = round(
            min(upper_circuit_price, opening_bid_price * (1.0 + blended_high_ret)),
            2,
        )
        predicted_low_price = round(
            max(lower_circuit_price, opening_bid_price * (1.0 + blended_low_ret)),
            2,
        )
        if predicted_low_price > predicted_peak_price:
            predicted_low_price = predicted_peak_price

        # Near Upper Circuit if opening bid is within 2.5% of upper circuit
        # OR if calibrated intraday peak reaches within 2.5% of upper circuit while bullish
        peak_dist_pct = (
            ((upper_circuit_price - predicted_peak_price) / upper_circuit_price) * 100.0
            if upper_circuit_price > 0
            else 100.0
        )
        near_upper_circuit = (
            distance_to_upper_circuit_pct <= NEAR_UPPER_CIRCUIT_THRESHOLD_PCT
            or (
                item.direction.value == "BULLISH"
                and opening_bid_gap_pct > 0
                and peak_dist_pct <= NEAR_UPPER_CIRCUIT_THRESHOLD_PCT
            )
        )

        # Next-day upside combines peak move vs prev_close plus directional momentum carry
        direction_carry_pct = (
            0.8 * item.confidence
            if item.direction.value == "BULLISH"
            else (-0.5 * item.confidence if item.direction.value == "BEARISH" else 0.1)
        )
        peak_vs_prev_pct = ((predicted_peak_price - prev_close) / prev_close) * 100.0
        next_day_upside_pct = round(
            min(float(band_pct), peak_vs_prev_pct + direction_carry_pct),
            2,
        )

        signal_note = _build_signal_note(
            near_upper_circuit=near_upper_circuit,
            distance_to_uc_pct=distance_to_upper_circuit_pct,
            opening_bid_gap_pct=opening_bid_gap_pct,
            circuit_band_pct=band_pct,
            direction=item.direction.value,
            top_gainer_rank=top_rank,
            quote_source=quote_source,
        )

        # Phase 8 Under-₹500 Tech Buy/Sell Guardrail
        uc_bias = (
            "BULLISH"
            if (
                item.direction.value == "BULLISH"
                or (near_upper_circuit and next_day_upside_pct > 0)
            )
            else (
                "BEARISH"
                if (item.direction.value == "BEARISH" or next_day_upside_pct < -0.5)
                else "NEUTRAL"
            )
        )
        is_actionable, suggestion = resolve_trade_suggestion(
            TechTier(item.tech_tier), last_price, uc_bias
        )

        watch_items.append(
            UpperCircuitWatchItem(
                nse_ticker=ticker,
                company_name=item.company_name,
                tech_tier=item.tech_tier,
                last_price=last_price,
                is_actionable_under_500=is_actionable,
                trade_suggestion=suggestion,
                prev_close=prev_close,
                opening_bid_price=opening_bid_price,
                opening_bid_gap_pct=opening_bid_gap_pct,
                circuit_band_pct=band_pct,
                upper_circuit_price=upper_circuit_price,
                lower_circuit_price=lower_circuit_price,
                distance_to_upper_circuit_pct=distance_to_upper_circuit_pct,
                near_upper_circuit=near_upper_circuit,
                predicted_peak_price=predicted_peak_price,
                predicted_low_price=predicted_low_price,
                next_day_upside_pct=next_day_upside_pct,
                signal_note=signal_note,
            )
        )

    # Sort closest to Upper Circuit first, prioritizing flagged near_upper_circuit stocks
    watch_items.sort(
        key=lambda x: (
            not x.near_upper_circuit,
            x.distance_to_upper_circuit_pct,
            -x.next_day_upside_pct,
        )
    )

    response = UpperCircuitResponse(
        trade_date=intraday_bounds.trade_date,
        feature_cutoff_utc=intraday_bounds.feature_cutoff_utc,
        market_session_tag=intraday_bounds.market_session_tag,
        items=watch_items,
    )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(response.model_dump_json(indent=2), encoding="utf-8")

    near_count = sum(1 for x in watch_items if x.near_upper_circuit)
    live_count = len(live_quotes)
    print(
        f"[upper_circuit_analyzer] Saved {len(watch_items)} tickers to {output_path} "
        f"(near_upper_circuit={near_count}, live_quotes={live_count}, "
        f"trade_date={response.trade_date}, cutoff_utc={response.feature_cutoff_utc.isoformat()}, "
        f"run_utc={datetime.now(timezone.utc).isoformat()})"
    )
    return response


if __name__ == "__main__":
    try:
        run_upper_circuit_analyzer()
    except Exception as exc:
        print(f"[upper_circuit_analyzer] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
