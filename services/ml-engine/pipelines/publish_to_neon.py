"""Publish validated NSE-Pulse AI artifacts to Neon PostgreSQL.

Applies services/ml-engine/db/schema.sql idempotently and upserts:
  1. services/ml-engine/data/us_india_exposure.json -> us_india_exposure_map
  2. data/processed/latest_catalysts.json           -> catalysts
  3. data/processed/sector_regimes.json             -> sector_regimes
  4. All 5 validated API JSON snapshots             -> api_snapshots
     (regime, catalysts, top-gainers, intraday-bounds, horizon-picks)

Supports --dry-run to validate all schemas and inspect prepared SQL row counts
without requiring DATABASE_URL.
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
    CatalystsResponse,
    HorizonPicksResponse,
    IntradayBoundsResponse,
    SectorRegimeResponse,
    TopGainersResponse,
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
    us_revenue_weight,
    beta_to_us,
    updated_utc
)
VALUES (%(us_theme)s, %(us_sector_etf)s, %(nse_ticker)s, %(company_name)s,
        %(us_revenue_weight)s, %(beta_to_us)s, NOW())
ON CONFLICT (us_theme, nse_ticker) DO UPDATE SET
    us_sector_etf = EXCLUDED.us_sector_etf,
    company_name = EXCLUDED.company_name,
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


def prepare_payloads() -> dict[str, Any]:
    """Load, Pydantic-validate, and prepare all SQL upsert rows."""
    if not SCHEMA_SQL_PATH.exists():
        raise FileNotFoundError(f"Schema file not found: {SCHEMA_SQL_PATH}")
    schema_sql = SCHEMA_SQL_PATH.read_text(encoding="utf-8")

    exposure_raw = json.loads(EXPOSURE_JSON_PATH.read_text(encoding="utf-8"))
    exposure_rows: list[dict[str, Any]] = [
        {
            "us_theme": str(row["us_theme"]),
            "us_sector_etf": str(row["us_sector_etf"]),
            "nse_ticker": str(row["nse_ticker"]),
            "company_name": str(row["company_name"]),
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
    ]

    return {
        "schema_sql": schema_sql,
        "exposure_rows": exposure_rows,
        "catalyst_rows": catalyst_rows,
        "regime_rows": regime_rows,
        "snapshot_rows": snapshot_rows,
        "trade_date": regime.trade_date,
        "feature_cutoff_utc": regime.feature_cutoff_utc,
    }


def publish_to_neon(dry_run: bool = False) -> None:
    """Validate and upsert all artifacts to Neon PostgreSQL (or inspect in dry-run)."""
    load_dotenv(ML_ENGINE_DIR / ".env")
    load_dotenv(REPO_ROOT / ".env")

    prepared = prepare_payloads()

    if dry_run:
        print("[publish_to_neon] DRY-RUN MODE — All schemas & payloads validated cleanly:")
        print(f"  schema.sql bytes         : {len(prepared['schema_sql'])}")
        print(f"  trade_date / cutoff_utc  : {prepared['trade_date']} / {prepared['feature_cutoff_utc'].isoformat()}")
        print(f"  us_india_exposure_map    : {len(prepared['exposure_rows'])} rows ready")
        print(f"  catalysts                : {len(prepared['catalyst_rows'])} rows ready")
        print(f"  sector_regimes           : {len(prepared['regime_rows'])} rows ready")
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

    print("[publish_to_neon] Connecting to Neon PostgreSQL...")
    with psycopg.connect(database_url) as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                # Apply DDL idempotently
                cur.execute(prepared["schema_sql"])

                # Upsert relational tables + API snapshots
                cur.executemany(UPSERT_EXPOSURE_SQL, prepared["exposure_rows"])
                cur.executemany(UPSERT_CATALYST_SQL, prepared["catalyst_rows"])
                cur.executemany(UPSERT_SECTOR_REGIME_SQL, prepared["regime_rows"])
                cur.executemany(UPSERT_API_SNAPSHOT_SQL, prepared["snapshot_rows"])

    print("[publish_to_neon] Successfully published to Neon PostgreSQL:")
    print(f"  us_india_exposure_map : {len(prepared['exposure_rows'])} upserted")
    print(f"  catalysts             : {len(prepared['catalyst_rows'])} upserted")
    print(f"  sector_regimes        : {len(prepared['regime_rows'])} upserted")
    print(f"  api_snapshots         : {len(prepared['snapshot_rows'])} upserted")


def main() -> None:
    parser = argparse.ArgumentParser(description="Publish NSE-Pulse AI snapshots to Neon PostgreSQL.")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate JSON snapshots and print prepared SQL row counts without connecting to Postgres.",
    )
    args = parser.parse_args()
    publish_to_neon(dry_run=args.dry_run)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[publish_to_neon] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
