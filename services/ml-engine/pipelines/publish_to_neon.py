"""Publish validated NSE-Pulse AI artifacts to Neon PostgreSQL.

Applies services/ml-engine/db/schema.sql idempotently and upserts:
  1. services/ml-engine/data/us_india_exposure.json -> us_india_exposure_map
  2. data/processed/latest_catalysts.json           -> catalysts
  3. data/processed/sector_regimes.json             -> sector_regimes
  4. data/processed/upper_circuit.json              -> upper_circuit_watch
  5. data/processed/live_candlesticks.json          -> candlestick_signals
  6. data/processed/accuracy_scorecard.json         -> model_accuracy_receipts
  7. All 8 validated API JSON snapshots             -> api_snapshots
     (regime, catalysts, top-gainers, intraday-bounds, horizon-picks,
      upper-circuit, live-candlesticks, accuracy-scorecard)

Supports --dry-run to validate all schemas and inspect prepared SQL row counts
without requiring DATABASE_URL, and --intraday-only to fast-upsert only
upper-circuit, live-candlesticks, upper_circuit_watch, and candlestick_signals.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

ML_ENGINE_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = ML_ENGINE_DIR.parent.parent
if str(ML_ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_ENGINE_DIR))

from app.schemas import (  # noqa: E402
    AccuracyScorecardResponse,
    CatalystsResponse,
    HorizonPicksResponse,
    IntradayBoundsResponse,
    LiveCandlesticksResponse,
    SectorRegimeResponse,
    TopGainersResponse,
    UpperCircuitResponse,
)

SCHEMA_SQL_PATH = ML_ENGINE_DIR / "db" / "schema.sql"
EXPOSURE_JSON_PATH = ML_ENGINE_DIR / "data" / "us_india_exposure.json"
PROCESSED_DIR = REPO_ROOT / "data" / "processed"

UPSERT_EXPOSURE_SQL = """
INSERT INTO us_india_exposure_map (
    us_theme,
    us_sector_etf,
    nse_ticker,
    company_name,
    tech_tier,
    us_revenue_weight,
    beta_to_us,
    updated_utc
)
VALUES (%(us_theme)s, %(us_sector_etf)s, %(nse_ticker)s, %(company_name)s,
        %(tech_tier)s, %(us_revenue_weight)s, %(beta_to_us)s, NOW())
ON CONFLICT (us_theme, nse_ticker) DO UPDATE SET
    us_sector_etf = EXCLUDED.us_sector_etf,
    company_name = EXCLUDED.company_name,
    tech_tier = EXCLUDED.tech_tier,
    us_revenue_weight = EXCLUDED.us_revenue_weight,
    beta_to_us = EXCLUDED.beta_to_us,
    updated_utc = NOW();
"""

UPSERT_CATALYST_SQL = """
INSERT INTO catalysts (
    id,
    source,
    headline,
    published_utc,
    catalyst_type,
    polarity,
    affected_us_themes,
    urgency_days,
    market_session_tag,
    source_url,
    dedup_cluster_id
)
VALUES (
    %(id)s,
    %(source)s,
    %(headline)s,
    %(published_utc)s,
    %(catalyst_type)s,
    %(polarity)s,
    %(affected_us_themes)s,
    %(urgency_days)s,
    %(market_session_tag)s,
    %(source_url)s,
    %(dedup_cluster_id)s
)
ON CONFLICT (id) DO UPDATE SET
    source = EXCLUDED.source,
    headline = EXCLUDED.headline,
    published_utc = EXCLUDED.published_utc,
    catalyst_type = EXCLUDED.catalyst_type,
    polarity = EXCLUDED.polarity,
    affected_us_themes = EXCLUDED.affected_us_themes,
    urgency_days = EXCLUDED.urgency_days,
    market_session_tag = EXCLUDED.market_session_tag,
    source_url = EXCLUDED.source_url,
    dedup_cluster_id = EXCLUDED.dedup_cluster_id;
"""

UPSERT_SECTOR_REGIME_SQL = """
INSERT INTO sector_regimes (
    trade_date,
    sector_name,
    rs_20d,
    adx_14,
    momentum_status,
    as_of_utc,
    market_session_tag
)
VALUES (
    %(trade_date)s,
    %(sector_name)s,
    %(rs_20d)s,
    %(adx_14)s,
    %(momentum_status)s,
    %(as_of_utc)s,
    %(market_session_tag)s
)
ON CONFLICT (trade_date, sector_name) DO UPDATE SET
    rs_20d = EXCLUDED.rs_20d,
    adx_14 = EXCLUDED.adx_14,
    momentum_status = EXCLUDED.momentum_status,
    as_of_utc = EXCLUDED.as_of_utc,
    market_session_tag = EXCLUDED.market_session_tag;
"""

UPSERT_API_SNAPSHOT_SQL = """
INSERT INTO api_snapshots (
    endpoint,
    trade_date,
    feature_cutoff_utc,
    payload,
    updated_utc
)
VALUES (
    %(endpoint)s,
    %(trade_date)s,
    %(feature_cutoff_utc)s,
    %(payload)s::jsonb,
    NOW()
)
ON CONFLICT (endpoint) DO UPDATE SET
    trade_date = EXCLUDED.trade_date,
    feature_cutoff_utc = EXCLUDED.feature_cutoff_utc,
    payload = EXCLUDED.payload,
    updated_utc = NOW();
"""

UPSERT_UPPER_CIRCUIT_SQL = """
INSERT INTO upper_circuit_watch (
    trade_date,
    nse_ticker,
    company_name,
    tech_tier,
    last_price,
    is_actionable_under_500,
    trade_suggestion,
    prev_close,
    opening_bid_price,
    opening_bid_gap_pct,
    circuit_band_pct,
    upper_circuit_price,
    lower_circuit_price,
    distance_to_upper_circuit_pct,
    near_upper_circuit,
    predicted_peak_price,
    predicted_low_price,
    next_day_upside_pct,
    signal_note,
    feature_cutoff_utc,
    market_session_tag,
    updated_utc
)
VALUES (
    %(trade_date)s,
    %(nse_ticker)s,
    %(company_name)s,
    %(tech_tier)s,
    %(last_price)s,
    %(is_actionable_under_500)s,
    %(trade_suggestion)s,
    %(prev_close)s,
    %(opening_bid_price)s,
    %(opening_bid_gap_pct)s,
    %(circuit_band_pct)s,
    %(upper_circuit_price)s,
    %(lower_circuit_price)s,
    %(distance_to_upper_circuit_pct)s,
    %(near_upper_circuit)s,
    %(predicted_peak_price)s,
    %(predicted_low_price)s,
    %(next_day_upside_pct)s,
    %(signal_note)s,
    %(feature_cutoff_utc)s,
    %(market_session_tag)s,
    NOW()
)
ON CONFLICT (trade_date, nse_ticker) DO UPDATE SET
    company_name = EXCLUDED.company_name,
    tech_tier = EXCLUDED.tech_tier,
    last_price = EXCLUDED.last_price,
    is_actionable_under_500 = EXCLUDED.is_actionable_under_500,
    trade_suggestion = EXCLUDED.trade_suggestion,
    prev_close = EXCLUDED.prev_close,
    opening_bid_price = EXCLUDED.opening_bid_price,
    opening_bid_gap_pct = EXCLUDED.opening_bid_gap_pct,
    circuit_band_pct = EXCLUDED.circuit_band_pct,
    upper_circuit_price = EXCLUDED.upper_circuit_price,
    lower_circuit_price = EXCLUDED.lower_circuit_price,
    distance_to_upper_circuit_pct = EXCLUDED.distance_to_upper_circuit_pct,
    near_upper_circuit = EXCLUDED.near_upper_circuit,
    predicted_peak_price = EXCLUDED.predicted_peak_price,
    predicted_low_price = EXCLUDED.predicted_low_price,
    next_day_upside_pct = EXCLUDED.next_day_upside_pct,
    signal_note = EXCLUDED.signal_note,
    feature_cutoff_utc = EXCLUDED.feature_cutoff_utc,
    market_session_tag = EXCLUDED.market_session_tag,
    updated_utc = NOW();
"""

UPSERT_CANDLESTICK_SIGNAL_SQL = """
INSERT INTO candlestick_signals (
    nse_ticker,
    company_name,
    tech_tier,
    timeframe,
    last_price,
    is_actionable_under_500,
    trade_suggestion,
    pattern_name,
    pattern_bias,
    confidence,
    detected_at_utc,
    recent_candles,
    generated_utc
)
VALUES (
    %(nse_ticker)s,
    %(company_name)s,
    %(tech_tier)s,
    %(timeframe)s,
    %(last_price)s,
    %(is_actionable_under_500)s,
    %(trade_suggestion)s,
    %(pattern_name)s,
    %(pattern_bias)s,
    %(confidence)s,
    %(detected_at_utc)s,
    %(recent_candles)s::jsonb,
    %(generated_utc)s
)
ON CONFLICT (nse_ticker, timeframe, pattern_name, detected_at_utc) DO UPDATE SET
    company_name = EXCLUDED.company_name,
    tech_tier = EXCLUDED.tech_tier,
    last_price = EXCLUDED.last_price,
    is_actionable_under_500 = EXCLUDED.is_actionable_under_500,
    trade_suggestion = EXCLUDED.trade_suggestion,
    pattern_bias = EXCLUDED.pattern_bias,
    confidence = EXCLUDED.confidence,
    recent_candles = EXCLUDED.recent_candles,
    generated_utc = EXCLUDED.generated_utc;
"""

UPSERT_ACCURACY_RECEIPT_SQL = """
INSERT INTO model_accuracy_receipts (
    trade_date,
    nse_ticker,
    pred_low,
    pred_high,
    actual_low,
    actual_high,
    actual_close,
    band_hit,
    direction_correct,
    audited_utc
)
VALUES (
    %(trade_date)s,
    %(nse_ticker)s,
    %(pred_low)s,
    %(pred_high)s,
    %(actual_low)s,
    %(actual_high)s,
    %(actual_close)s,
    %(band_hit)s,
    %(direction_correct)s,
    NOW()
)
ON CONFLICT (trade_date, nse_ticker) DO UPDATE SET
    pred_low = EXCLUDED.pred_low,
    pred_high = EXCLUDED.pred_high,
    actual_low = EXCLUDED.actual_low,
    actual_high = EXCLUDED.actual_high,
    actual_close = EXCLUDED.actual_close,
    band_hit = EXCLUDED.band_hit,
    direction_correct = EXCLUDED.direction_correct,
    audited_utc = NOW();
"""


def prepare_payloads(intraday_only: bool = False) -> dict[str, Any]:
    """Load, Pydantic-validate, and prepare SQL upsert rows (full or intraday-only)."""
    if not SCHEMA_SQL_PATH.exists():
        raise FileNotFoundError(f"Schema file not found: {SCHEMA_SQL_PATH}")
    schema_sql = SCHEMA_SQL_PATH.read_text(encoding="utf-8")

    upper_circuit = UpperCircuitResponse.model_validate_json(
        (PROCESSED_DIR / "upper_circuit.json").read_text(encoding="utf-8")
    )
    live_candlesticks = LiveCandlesticksResponse.model_validate_json(
        (PROCESSED_DIR / "live_candlesticks.json").read_text(encoding="utf-8")
    )

    upper_circuit_rows = [
        {
            "trade_date": upper_circuit.trade_date,
            "nse_ticker": item.nse_ticker,
            "company_name": item.company_name,
            "tech_tier": item.tech_tier.value,
            "last_price": item.last_price,
            "is_actionable_under_500": item.is_actionable_under_500,
            "trade_suggestion": item.trade_suggestion.value,
            "prev_close": item.prev_close,
            "opening_bid_price": item.opening_bid_price,
            "opening_bid_gap_pct": item.opening_bid_gap_pct,
            "circuit_band_pct": item.circuit_band_pct,
            "upper_circuit_price": item.upper_circuit_price,
            "lower_circuit_price": item.lower_circuit_price,
            "distance_to_upper_circuit_pct": item.distance_to_upper_circuit_pct,
            "near_upper_circuit": item.near_upper_circuit,
            "predicted_peak_price": item.predicted_peak_price,
            "predicted_low_price": item.predicted_low_price,
            "next_day_upside_pct": item.next_day_upside_pct,
            "signal_note": item.signal_note,
            "feature_cutoff_utc": upper_circuit.feature_cutoff_utc,
            "market_session_tag": upper_circuit.market_session_tag.value,
        }
        for item in upper_circuit.items
    ]

    candlestick_rows = [
        {
            "nse_ticker": sig.nse_ticker,
            "company_name": sig.company_name,
            "tech_tier": sig.tech_tier.value,
            "timeframe": sig.timeframe,
            "last_price": sig.last_price,
            "is_actionable_under_500": sig.is_actionable_under_500,
            "trade_suggestion": sig.trade_suggestion.value,
            "pattern_name": sig.pattern_name,
            "pattern_bias": sig.pattern_bias,
            "confidence": sig.confidence,
            "detected_at_utc": sig.detected_at_utc,
            "recent_candles": json.dumps(
                [c.model_dump(mode="json") for c in sig.recent_candles]
            ),
            "generated_utc": live_candlesticks.generated_utc,
        }
        for sig in live_candlesticks.signals
    ]

    if intraday_only:
        intraday_snapshots = [
            {
                "endpoint": "upper-circuit",
                "trade_date": upper_circuit.trade_date,
                "feature_cutoff_utc": upper_circuit.feature_cutoff_utc,
                "payload": upper_circuit.model_dump_json(),
            },
            {
                "endpoint": "live-candlesticks",
                "trade_date": upper_circuit.trade_date,
                "feature_cutoff_utc": upper_circuit.feature_cutoff_utc,
                "payload": live_candlesticks.model_dump_json(),
            },
        ]
        return {
            "schema_sql": schema_sql,
            "exposure_rows": [],
            "catalyst_rows": [],
            "regime_rows": [],
            "upper_circuit_rows": upper_circuit_rows,
            "candlestick_rows": candlestick_rows,
            "accuracy_receipt_rows": [],
            "snapshot_rows": intraday_snapshots,
            "trade_date": upper_circuit.trade_date,
            "feature_cutoff_utc": upper_circuit.feature_cutoff_utc,
        }

    exposure_raw = json.loads(EXPOSURE_JSON_PATH.read_text(encoding="utf-8"))
    exposure_rows: list[dict[str, Any]] = [
        {
            "us_theme": str(row["us_theme"]),
            "us_sector_etf": str(row["us_sector_etf"]),
            "nse_ticker": str(row["nse_ticker"]),
            "company_name": str(row["company_name"]),
            "tech_tier": str(row.get("tech_tier", "NON_TECH")),
            "us_revenue_weight": float(row["us_revenue_weight"]),
            "beta_to_us": float(row["beta_to_us"]),
        }
        for row in exposure_raw["mappings"]
    ]

    regime = SectorRegimeResponse.model_validate_json(
        (PROCESSED_DIR / "sector_regimes.json").read_text(encoding="utf-8")
    )
    catalysts = CatalystsResponse.model_validate_json(
        (PROCESSED_DIR / "latest_catalysts.json").read_text(encoding="utf-8")
    )
    top_gainers = TopGainersResponse.model_validate_json(
        (PROCESSED_DIR / "top_gainers.json").read_text(encoding="utf-8")
    )
    intraday_bounds = IntradayBoundsResponse.model_validate_json(
        (PROCESSED_DIR / "intraday_bounds.json").read_text(encoding="utf-8")
    )
    horizon_picks = HorizonPicksResponse.model_validate_json(
        (PROCESSED_DIR / "horizon_picks.json").read_text(encoding="utf-8")
    )
    accuracy_scorecard = AccuracyScorecardResponse.model_validate_json(
        (PROCESSED_DIR / "accuracy_scorecard.json").read_text(encoding="utf-8")
    )

    all_catalyst_items = (
        list(catalysts.bullish_catalysts)
        + list(catalysts.bearish_loss_risk_catalysts)
        + list(catalysts.neutral_catalysts)
    )
    catalyst_rows = [
        {
            "id": str(item.id),
            "source": item.source,
            "headline": item.headline,
            "published_utc": item.published_utc,
            "catalyst_type": item.catalyst_type.value,
            "polarity": item.polarity.value,
            "affected_us_themes": item.affected_us_themes,
            "urgency_days": item.urgency_days,
            "market_session_tag": item.market_session_tag.value,
            "source_url": item.source_url,
            "dedup_cluster_id": str(item.dedup_cluster_id) if item.dedup_cluster_id else None,
        }
        for item in all_catalyst_items
    ]

    regime_rows = [
        {
            "trade_date": regime.trade_date,
            "sector_name": r.sector_name,
            "rs_20d": r.rs_20d,
            "adx_14": r.adx_14,
            "momentum_status": r.momentum_status.value,
            "as_of_utc": regime.feature_cutoff_utc,
            "market_session_tag": regime.market_session_tag.value,
        }
        for r in regime.regimes
    ]

    accuracy_receipt_rows = [
        {
            "trade_date": rec.trade_date,
            "nse_ticker": rec.nse_ticker,
            "pred_low": rec.pred_low,
            "pred_high": rec.pred_high,
            "actual_low": rec.actual_low,
            "actual_high": rec.actual_high,
            "actual_close": rec.actual_close,
            "band_hit": rec.band_hit,
            "direction_correct": rec.direction_correct,
        }
        for rec in accuracy_scorecard.recent_receipts
    ]

    snapshot_rows = [
        {
            "endpoint": "regime",
            "trade_date": regime.trade_date,
            "feature_cutoff_utc": regime.feature_cutoff_utc,
            "payload": regime.model_dump_json(),
        },
        {
            "endpoint": "catalysts",
            "trade_date": regime.trade_date,
            "feature_cutoff_utc": regime.feature_cutoff_utc,
            "payload": catalysts.model_dump_json(),
        },
        {
            "endpoint": "top-gainers",
            "trade_date": top_gainers.trade_date,
            "feature_cutoff_utc": top_gainers.feature_cutoff_utc,
            "payload": top_gainers.model_dump_json(),
        },
        {
            "endpoint": "intraday-bounds",
            "trade_date": intraday_bounds.trade_date,
            "feature_cutoff_utc": intraday_bounds.feature_cutoff_utc,
            "payload": intraday_bounds.model_dump_json(),
        },
        {
            "endpoint": "horizon-picks",
            "trade_date": horizon_picks.trade_date,
            "feature_cutoff_utc": horizon_picks.feature_cutoff_utc,
            "payload": horizon_picks.model_dump_json(),
        },
        {
            "endpoint": "upper-circuit",
            "trade_date": upper_circuit.trade_date,
            "feature_cutoff_utc": upper_circuit.feature_cutoff_utc,
            "payload": upper_circuit.model_dump_json(),
        },
        {
            "endpoint": "live-candlesticks",
            "trade_date": regime.trade_date,
            "feature_cutoff_utc": regime.feature_cutoff_utc,
            "payload": live_candlesticks.model_dump_json(),
        },
        {
            "endpoint": "accuracy-scorecard",
            "trade_date": regime.trade_date,
            "feature_cutoff_utc": regime.feature_cutoff_utc,
            "payload": accuracy_scorecard.model_dump_json(),
        },
    ]

    return {
        "schema_sql": schema_sql,
        "exposure_rows": exposure_rows,
        "catalyst_rows": catalyst_rows,
        "regime_rows": regime_rows,
        "upper_circuit_rows": upper_circuit_rows,
        "candlestick_rows": candlestick_rows,
        "accuracy_receipt_rows": accuracy_receipt_rows,
        "snapshot_rows": snapshot_rows,
        "trade_date": regime.trade_date,
        "feature_cutoff_utc": regime.feature_cutoff_utc,
    }


def publish_to_neon(dry_run: bool = False, intraday_only: bool = False) -> None:
    """Validate and upsert artifacts to Neon PostgreSQL (or inspect in dry-run)."""
    load_dotenv(ML_ENGINE_DIR / ".env")
    load_dotenv(REPO_ROOT / ".env")

    prepared = prepare_payloads(intraday_only=intraday_only)

    if dry_run:
        mode_label = "INTRADAY-ONLY DRY-RUN MODE" if intraday_only else "DRY-RUN MODE"
        print(f"[publish_to_neon] {mode_label} — All schemas & payloads validated cleanly:")
        print(f"  schema.sql bytes         : {len(prepared['schema_sql'])}")
        print(f"  trade_date / cutoff_utc  : {prepared['trade_date']} / {prepared['feature_cutoff_utc'].isoformat()}")
        if not intraday_only:
            print(f"  us_india_exposure_map    : {len(prepared['exposure_rows'])} rows ready")
            print(f"  catalysts                : {len(prepared['catalyst_rows'])} rows ready")
            print(f"  sector_regimes           : {len(prepared['regime_rows'])} rows ready")
        print(f"  upper_circuit_watch      : {len(prepared['upper_circuit_rows'])} rows ready")
        print(f"  candlestick_signals      : {len(prepared['candlestick_rows'])} rows ready")
        if not intraday_only:
            print(f"  model_accuracy_receipts  : {len(prepared['accuracy_receipt_rows'])} rows ready")
        print(
            f"  api_snapshots            : {len(prepared['snapshot_rows'])} endpoints ready "
            f"({[r['endpoint'] for r in prepared['snapshot_rows']]})"
        )
        return

    database_url = os.getenv("DATABASE_URL", "").strip()
    if not database_url:
        raise RuntimeError(
            "DATABASE_URL is not set. Provide DATABASE_URL in environment or "
            "services/ml-engine/.env, or pass --dry-run to validate payloads offline."
        )

    import psycopg

    print(
        "[publish_to_neon] Connecting to Neon PostgreSQL "
        f"({'intraday-only fast upsert' if intraday_only else 'full daily publish'})..."
    )
    with psycopg.connect(database_url) as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                # Apply DDL idempotently
                cur.execute(prepared["schema_sql"])

                if not intraday_only:
                    cur.executemany(UPSERT_EXPOSURE_SQL, prepared["exposure_rows"])
                    cur.executemany(UPSERT_CATALYST_SQL, prepared["catalyst_rows"])
                    cur.executemany(UPSERT_SECTOR_REGIME_SQL, prepared["regime_rows"])

                cur.executemany(UPSERT_UPPER_CIRCUIT_SQL, prepared["upper_circuit_rows"])
                if prepared["candlestick_rows"]:
                    cur.executemany(UPSERT_CANDLESTICK_SIGNAL_SQL, prepared["candlestick_rows"])

                if not intraday_only and prepared["accuracy_receipt_rows"]:
                    cur.executemany(UPSERT_ACCURACY_RECEIPT_SQL, prepared["accuracy_receipt_rows"])

                cur.executemany(UPSERT_API_SNAPSHOT_SQL, prepared["snapshot_rows"])

    print(
        "[publish_to_neon] Successfully published to Neon PostgreSQL "
        f"({'intraday-only' if intraday_only else 'full'}):"
    )
    if not intraday_only:
        print(f"  us_india_exposure_map   : {len(prepared['exposure_rows'])} upserted")
        print(f"  catalysts               : {len(prepared['catalyst_rows'])} upserted")
        print(f"  sector_regimes          : {len(prepared['regime_rows'])} upserted")
    print(f"  upper_circuit_watch     : {len(prepared['upper_circuit_rows'])} upserted")
    print(f"  candlestick_signals     : {len(prepared['candlestick_rows'])} upserted")
    if not intraday_only:
        print(f"  model_accuracy_receipts : {len(prepared['accuracy_receipt_rows'])} upserted")
    print(
        f"  api_snapshots           : {len(prepared['snapshot_rows'])} upserted "
        f"({[r['endpoint'] for r in prepared['snapshot_rows']]})"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Publish NSE-Pulse AI snapshots to Neon PostgreSQL.")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate JSON snapshots and print prepared SQL row counts without connecting to Postgres.",
    )
    parser.add_argument(
        "--intraday-only",
        action="store_true",
        help=(
            "Fast-upsert only upper-circuit, live-candlesticks, upper_circuit_watch, "
            "and candlestick_signals into Neon (skipping full daily table rewrites)."
        ),
    )
    args = parser.parse_args()
    publish_to_neon(dry_run=args.dry_run, intraday_only=args.intraday_only)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[publish_to_neon] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
