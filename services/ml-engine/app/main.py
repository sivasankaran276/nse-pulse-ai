"""FastAPI backend serving validated Phase 2/3 NSE-Pulse AI snapshots.

Endpoints:
  - GET /health
  - GET /api/regime
  - GET /api/catalysts
  - GET /api/top-gainers
  - GET /api/intraday-bounds
  - GET /api/horizon-picks
"""

from __future__ import annotations

import os
from datetime import datetime, timezone
from pathlib import Path
from typing import TypeVar

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ValidationError

from app.schemas import (
    CatalystsResponse,
    HorizonPicksResponse,
    IntradayBoundsResponse,
    SectorRegimeResponse,
    TopGainersResponse,
)

ML_ENGINE_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = ML_ENGINE_DIR.parent.parent
PROCESSED_DIR = Path(os.getenv("NSE_PULSE_PROCESSED_DIR", str(REPO_ROOT / "data" / "processed")))

SNAPSHOT_FILES = (
    "latest_catalysts.json",
    "top_gainers.json",
    "intraday_bounds.json",
    "horizon_picks.json",
    "sector_regimes.json",
)

TModel = TypeVar("TModel", bound=BaseModel)

app = FastAPI(
    title="NSE-Pulse AI API",
    description="Cross-market US-to-India catalyst intelligence, Top Gainers ranking, and calibrated intraday quantile bounds.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _load_validated_snapshot(filename: str, model_cls: type[TModel]) -> TModel:
    """Read and Pydantic-validate a JSON snapshot from data/processed/."""
    target_path = PROCESSED_DIR / filename
    if not target_path.exists():
        raise HTTPException(
            status_code=404,
            detail=(
                f"Snapshot '{filename}' not found at '{target_path}'. "
                "Run Phase 2/3 ingestion and training pipelines first."
            ),
        )
    try:
        raw_text = target_path.read_text(encoding="utf-8")
        return model_cls.model_validate_json(raw_text)
    except ValidationError as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Schema validation error in '{filename}': {exc.error_count()} issue(s).",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Unexpected error reading '{filename}': {exc}",
        ) from exc


@app.get("/health")
def health_check() -> dict[str, object]:
    """Service liveness and processed snapshot availability check."""
    snapshots = {name: (PROCESSED_DIR / name).exists() for name in SNAPSHOT_FILES}
    all_ready = all(snapshots.values())
    return {
        "status": "ok" if all_ready else "degraded",
        "server_utc": datetime.now(timezone.utc).isoformat(),
        "processed_dir": str(PROCESSED_DIR),
        "snapshots": snapshots,
    }


@app.get("/api/regime", response_model=SectorRegimeResponse)
def get_sector_regime() -> SectorRegimeResponse:
    """Return latest sector RS_20d / ADX_14 momentum regimes."""
    return _load_validated_snapshot("sector_regimes.json", SectorRegimeResponse)


@app.get("/api/catalysts", response_model=CatalystsResponse)
def get_catalysts() -> CatalystsResponse:
    """Return Bullish vs. Bearish/Loss Risk catalysts mapped to NSE tickers."""
    return _load_validated_snapshot("latest_catalysts.json", CatalystsResponse)


@app.get("/api/top-gainers", response_model=TopGainersResponse)
def get_top_gainers() -> TopGainersResponse:
    """Return ranked Next Trading Day Top Gainers Watchlist (08:45 IST cutoff)."""
    return _load_validated_snapshot("top_gainers.json", TopGainersResponse)


@app.get("/api/intraday-bounds", response_model=IntradayBoundsResponse)
def get_intraday_bounds() -> IntradayBoundsResponse:
    """Return calibrated intraday q10/q50/q90 High/Low bounds for all 25 NSE stocks."""
    return _load_validated_snapshot("intraday_bounds.json", IntradayBoundsResponse)


@app.get("/api/horizon-picks", response_model=HorizonPicksResponse)
def get_horizon_picks() -> HorizonPicksResponse:
    """Return Intraday vs. Long-Term (and Swing) stock picks split view."""
    return _load_validated_snapshot("horizon_picks.json", HorizonPicksResponse)
