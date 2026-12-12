"""Feature engineering, walk-forward LightGBM training, and inference for NSE-Pulse AI.

Implements Phase 3:
  1. Strict Cross-Market Alignment (IST trade_date T, 08:45 IST / 03:15 UTC cutoff, zero look-ahead).
  2. Dynamic Sector Momentum Filter (20d RS vs ^NSEI, 14d Wilder ADX -> ACTIVE / FLAT_FILTERED).
  3. Next-Day Top Gainers Model (LightGBM LambdaRank with rolling 12m/1m walk-forward splits).
  4. Intraday High/Low Quantile Bounds (LightGBM Quantile alpha=0.10, 0.50, 0.90 + calibration).
  5. Horizon Classifier (INTRADAY vs LONG_TERM vs SWING).
  6. Model persistence (services/ml-engine/models/) & Pydantic-validated JSON snapshots
     in data/processed/ (top_gainers.json, intraday_bounds.json, horizon_picks.json).
"""

from __future__ import annotations

import json
import math
import sys
import warnings
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import joblib
import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import ndcg_score

warnings.filterwarnings("ignore", category=UserWarning)

ML_ENGINE_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = ML_ENGINE_DIR.parent.parent
if str(ML_ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_ENGINE_DIR))

from app.schemas import (  # noqa: E402
    CatalystItem,
    CatalystPolarity,
    CatalystsResponse,
    HorizonLabel,
    HorizonPickItem,
    HorizonPicksResponse,
    IntradayBoundsResponse,
    IntradayStockBoundsItem,
    MarketSessionTag,
    ModelDriver,
    MomentumStatus,
    PredictionDirection,
    QuantileBounds,
    SectorRegimeSnapshot,
    TechTier,
    TopGainerItem,
    TopGainersResponse,
    resolve_trade_suggestion,
)

MARKET_PARQUET_PATH = REPO_ROOT / "data" / "raw" / "market_prices.parquet"
CATALYSTS_JSON_PATH = REPO_ROOT / "data" / "processed" / "latest_catalysts.json"
EXPOSURE_JSON_PATH = ML_ENGINE_DIR / "data" / "us_india_exposure.json"
MODELS_DIR = ML_ENGINE_DIR / "models"
PROCESSED_DIR = REPO_ROOT / "data" / "processed"

IST_TZ = ZoneInfo("Asia/Kolkata")
ET_TZ = ZoneInfo("America/New_York")
MODEL_VERSION = "lgbm-wf-v1.0"

RANKER_FEATURES = [
    "us_etf_ret_1d",
    "us_etf_ret_5d",
    "ixic_ret_1d",
    "sox_ret_1d",
    "inr_ret_1d",
    "vix_level",
    "vix_delta_1d",
    "sector_mom_zscore",
    "sector_rs_20d",
    "sector_adx_14",
    "rel_vol_ratio",
    "rsi_5",
    "dist_20d_high",
    "us_revenue_weight",
    "beta_to_us",
    "catalyst_score",
]

QUANTILE_FEATURES = [
    "atr_14_pct",
    "gk_vol_5d",
    "gk_vol_20d",
    "vix_level",
    "vix_delta_1d",
    "overnight_gap_pct",
    "us_etf_abs_ret_1d",
    "rel_vol_ratio",
]


# ---------------------------------------------------------------------------
# Timestamp & Technical Indicator Utilities
# ---------------------------------------------------------------------------


def to_ist_trade_date(ts_utc: pd.Series) -> pd.Series:
    """Convert UTC timestamps to canonical IST trade_date."""
    return pd.to_datetime(ts_utc, utc=True).dt.tz_convert(IST_TZ).dt.date


def make_cutoff_utc(d: date) -> pd.Timestamp:
    """Strict 08:45 IST == 03:15 UTC feature cutoff for trade_date d."""
    return pd.Timestamp(datetime(d.year, d.month, d.day, 3, 15, 0, tzinfo=timezone.utc))


def next_trading_weekday(d: date) -> date:
    """Return the next Monday-Friday calendar date after d."""
    nxt = d + timedelta(days=1)
    while nxt.weekday() >= 5:
        nxt += timedelta(days=1)
    return nxt


def _us_session_close_utc(d: date) -> pd.Timestamp:
    """US equity regular session close (16:00 America/New_York) in UTC."""
    dt_et = datetime(d.year, d.month, d.day, 16, 0, 0, tzinfo=ET_TZ)
    return pd.Timestamp(dt_et.astimezone(timezone.utc))


def _ist_session_close_utc(d: date) -> pd.Timestamp:
    """NSE regular session close (15:30 IST == 10:00 UTC)."""
    return pd.Timestamp(datetime(d.year, d.month, d.day, 10, 0, 0, tzinfo=timezone.utc))


def _fx_session_close_utc(d: date) -> pd.Timestamp:
    """Daily FX bar close (22:00 UTC NY close)."""
    return pd.Timestamp(datetime(d.year, d.month, d.day, 22, 0, 0, tzinfo=timezone.utc))


def compute_rsi(close: pd.Series, period: int = 5) -> pd.Series:
    """Wilder-smoothed RSI."""
    delta = close.diff()
    gain = delta.clip(lower=0.0)
    loss = (-delta).clip(lower=0.0)
    avg_gain = gain.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    avg_loss = loss.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    rs = avg_gain / avg_loss.replace(0.0, np.nan)
    rsi = 100.0 - (100.0 / (1.0 + rs))
    return rsi.fillna(50.0).clip(0.0, 100.0)


def compute_atr_pct(high: pd.Series, low: pd.Series, close: pd.Series, period: int = 14) -> pd.Series:
    """Wilder ATR(14) normalized by Close."""
    prev_close = close.shift(1)
    tr = pd.concat(
        [
            (high - low).abs(),
            (high - prev_close).abs(),
            (low - prev_close).abs(),
        ],
        axis=1,
    ).max(axis=1)
    atr = tr.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    return (atr / close.replace(0.0, np.nan)).clip(lower=0.0)


def compute_garman_klass_vol(
    open_: pd.Series,
    high: pd.Series,
    low: pd.Series,
    close: pd.Series,
    window: int,
) -> pd.Series:
    """Rolling Garman-Klass volatility estimator."""
    hl = np.log((high / low.replace(0.0, np.nan)).clip(lower=1e-6))
    co = np.log((close / open_.replace(0.0, np.nan)).clip(lower=1e-6))
    gk_var = (0.5 * (hl**2) - (2.0 * math.log(2.0) - 1.0) * (co**2)).clip(lower=0.0)
    return np.sqrt(gk_var.rolling(window=window, min_periods=max(2, window // 2)).mean())


def compute_adx(high: pd.Series, low: pd.Series, close: pd.Series, period: int = 14) -> pd.Series:
    """Wilder 14-day Average Directional Index (ADX)."""
    up_move = high.diff()
    down_move = -low.diff()

    plus_dm = pd.Series(
        np.where((up_move > down_move) & (up_move > 0.0), up_move, 0.0),
        index=high.index,
    )
    minus_dm = pd.Series(
        np.where((down_move > up_move) & (down_move > 0.0), down_move, 0.0),
        index=high.index,
    )

    prev_close = close.shift(1)
    tr = pd.concat(
        [
            (high - low).abs(),
            (high - prev_close).abs(),
            (low - prev_close).abs(),
        ],
        axis=1,
    ).max(axis=1)

    atr = tr.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    plus_di = 100.0 * (
        plus_dm.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
        / atr.replace(0.0, np.nan)
    )
    minus_di = 100.0 * (
        minus_dm.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
        / atr.replace(0.0, np.nan)
    )
    di_sum = (plus_di + minus_di).replace(0.0, np.nan)
    dx = 100.0 * (plus_di - minus_di).abs() / di_sum
    adx = dx.ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean()
    return adx.clip(0.0, 100.0)


# ---------------------------------------------------------------------------
# Catalyst Scoring (Strictly Pre-Cutoff)
# ---------------------------------------------------------------------------


def load_catalysts(path: Path) -> list[CatalystItem]:
    """Load and validate latest_catalysts.json via CatalystsResponse."""
    if not path.exists():
        return []
    parsed = CatalystsResponse.model_validate_json(path.read_text(encoding="utf-8"))
    return (
        list(parsed.bullish_catalysts)
        + list(parsed.bearish_loss_risk_catalysts)
        + list(parsed.neutral_catalysts)
    )


def compute_ticker_catalyst_signal(
    ticker: str,
    cutoff_utc: datetime,
    catalysts: list[CatalystItem],
) -> tuple[float, CatalystItem | None, bool]:
    """Compute time-decayed catalyst score strictly prior to cutoff_utc.

    Returns:
      (decayed_score, dominant_catalyst_item, has_structural_catalyst)
    """
    polarity_sign = {
        CatalystPolarity.BULLISH: 1.0,
        CatalystPolarity.BEARISH: -0.8,
        CatalystPolarity.LOSS_RISK: -1.25,
        CatalystPolarity.NEUTRAL: 0.0,
    }
    total_score = 0.0
    best_abs = 0.0
    best_item: CatalystItem | None = None
    has_structural = False

    structural_keywords = (
        "cnsa",
        "post-quantum",
        "migration directive",
        "capex",
        "chips",
        "grant",
        "multi-year",
        "expansion",
    )

    for cat in catalysts:
        if cat.published_utc > cutoff_utc:
            continue
        exposure = next((t for t in cat.affected_tickers if t.nse_ticker == ticker), None)
        if exposure is None:
            continue

        age_days = (cutoff_utc - cat.published_utc).total_seconds() / 86400.0
        tau = max(float(cat.urgency_days), 1.0)
        if age_days < 0.0 or age_days > 5.0 * tau:
            continue

        decay = math.exp(-age_days / tau)
        conf = cat.confidence if cat.confidence is not None else 0.70
        weight = max(exposure.us_revenue_weight, 0.10) * max(exposure.beta_to_us, 0.30)
        contrib = polarity_sign[cat.polarity] * conf * weight * decay
        total_score += contrib

        if abs(contrib) >= best_abs and cat.polarity != CatalystPolarity.NEUTRAL:
            best_abs = abs(contrib)
            best_item = cat

        headline_l = cat.headline.lower()
        if cat.polarity == CatalystPolarity.BULLISH and (
            cat.urgency_days >= 5 or any(k in headline_l for k in structural_keywords)
        ):
            has_structural = True

    return float(total_score), best_item, has_structural


# ---------------------------------------------------------------------------
# Data Loading, Sector Regimes & Strict Cross-Market Alignment
# ---------------------------------------------------------------------------


def build_sector_regimes(
    nse_df: pd.DataFrame,
    nifty_df: pd.DataFrame,
    exposure_df: pd.DataFrame,
) -> pd.DataFrame:
    """Build equal-weighted sector OHLC composites, 20d/60d RS vs ^NSEI, and 14d ADX."""
    df = nse_df.merge(exposure_df[["nse_ticker", "us_theme"]], left_on="base_ticker", right_on="nse_ticker", how="inner")
    df = df.sort_values(["base_ticker", "trade_date"]).copy()
    df["prev_close"] = df.groupby("base_ticker")["close"].shift(1)
    df["r_o"] = df["open"] / df["prev_close"]
    df["r_h"] = df["high"] / df["prev_close"]
    df["r_l"] = df["low"] / df["prev_close"]
    df["r_c"] = df["close"] / df["prev_close"]

    nifty_s = (
        nifty_df[["trade_date", "close"]]
        .drop_duplicates("trade_date")
        .sort_values("trade_date")
        .set_index("trade_date")["close"]
    )
    nifty_ret_20 = nifty_s / nifty_s.shift(20)
    nifty_ret_60 = nifty_s / nifty_s.shift(60)

    sector_frames: list[pd.DataFrame] = []
    for theme, grp in df.groupby("us_theme"):
        daily = (
            grp.dropna(subset=["r_c"])
            .groupby("trade_date", as_index=True)[["r_o", "r_h", "r_l", "r_c"]]
            .mean()
            .sort_index()
        )
        # Chain-link equal-weighted sector OHLC index starting at 100
        close_idx = 100.0 * daily["r_c"].cumprod()
        prev_idx = close_idx.shift(1).fillna(100.0)
        high_idx = prev_idx * daily["r_h"]
        low_idx = prev_idx * daily["r_l"]

        sec_ret_20 = close_idx / close_idx.shift(20)
        sec_ret_60 = close_idx / close_idx.shift(60)

        rs_20d = (sec_ret_20 / nifty_ret_20.reindex(daily.index).ffill()) - 1.0
        rs_60d = (sec_ret_60 / nifty_ret_60.reindex(daily.index).ffill()) - 1.0
        adx_14 = compute_adx(high_idx, low_idx, close_idx, period=14)

        sec_df = pd.DataFrame(
            {
                "trade_date": daily.index,
                "us_theme": theme,
                "sector_rs_20d_raw": rs_20d.values,
                "sector_rs_60d_raw": rs_60d.values,
                "sector_adx_14_raw": adx_14.values,
            }
        )
        sector_frames.append(sec_df)

    all_sec = pd.concat(sector_frames, ignore_index=True).sort_values(["trade_date", "us_theme"])

    # Cross-sectional momentum Z-score across the 5 sectors on each trade_date
    grp_date = all_sec.groupby("trade_date")["sector_rs_20d_raw"]
    sec_mean = grp_date.transform("mean")
    sec_std = grp_date.transform("std").replace(0.0, np.nan)
    all_sec["sector_mom_zscore_raw"] = ((all_sec["sector_rs_20d_raw"] - sec_mean) / sec_std).fillna(0.0)

    # Tag momentum_status per (trade_date, sector):
    # ADX < 20 and |RS_20d| < 0.015 -> FLAT_FILTERED; top-momentum non-flat -> ACTIVE
    statuses: list[str] = []
    for _, day_df in all_sec.groupby("trade_date", sort=False):
        non_flat = day_df[
            ~((day_df["sector_adx_14_raw"] < 20.0) & (day_df["sector_rs_20d_raw"].abs() < 0.015))
        ]
        top_active_themes = set(
            non_flat[non_flat["sector_rs_20d_raw"] > 0.0]
            .sort_values("sector_rs_20d_raw", ascending=False)
            .head(2)["us_theme"]
            .tolist()
        )
        for row in day_df.itertuples(index=False):
            rs20 = row.sector_rs_20d_raw
            adx = row.sector_adx_14_raw
            if pd.isna(rs20) or pd.isna(adx):
                statuses.append(MomentumStatus.NEUTRAL.value)
            elif adx < 20.0 and abs(rs20) < 0.015:
                statuses.append(MomentumStatus.FLAT_FILTERED.value)
            elif row.us_theme in top_active_themes or rs20 >= 0.015:
                statuses.append(MomentumStatus.ACTIVE.value)
            elif rs20 >= 0.0:
                statuses.append(MomentumStatus.IMPROVING.value)
            else:
                statuses.append(MomentumStatus.LAGGING.value)

    all_sec["sector_status_raw"] = statuses

    # Strictly lag by 1 NSE trading day so row T only sees <= T-1 close (pre 08:45 IST)
    all_sec = all_sec.sort_values(["us_theme", "trade_date"])
    for col in ("sector_rs_20d", "sector_rs_60d", "sector_adx_14", "sector_mom_zscore", "sector_status"):
        all_sec[col] = all_sec.groupby("us_theme")[f"{col}_raw"].shift(1)

    return all_sec


def _prepare_external_series(
    raw_df: pd.DataFrame,
    symbol: str,
    close_fn: Any,
    prefix: str,
) -> pd.DataFrame:
    """Prepare an external market series stamped with true session_close_utc."""
    sub = raw_df[raw_df["symbol"] == symbol].copy()
    sub["bar_date"] = pd.to_datetime(sub["timestamp_utc"], utc=True).dt.date
    sub = sub.sort_values("bar_date").drop_duplicates("bar_date", keep="last")
    sub["session_close_utc"] = sub["bar_date"].map(close_fn)
    sub[f"{prefix}_level"] = sub["close"]
    sub[f"{prefix}_ret_1d"] = sub["close"].pct_change(1)
    sub[f"{prefix}_ret_5d"] = sub["close"].pct_change(5)
    sub[f"{prefix}_delta_1d"] = sub["close"].diff(1)
    return sub[
        [
            "session_close_utc",
            f"{prefix}_level",
            f"{prefix}_ret_1d",
            f"{prefix}_ret_5d",
            f"{prefix}_delta_1d",
        ]
    ].sort_values("session_close_utc")


def build_feature_dataset(
    market_df: pd.DataFrame,
    exposure_df: pd.DataFrame,
    catalysts: list[CatalystItem],
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Build strictly aligned training feature table + latest inference rows + sector regimes."""
    nse_df = market_df[market_df["asset_class"] == "NSE_EQUITY"].copy()
    nse_df["trade_date"] = to_ist_trade_date(nse_df["timestamp_utc"])
    nse_df = (
        nse_df.sort_values(["base_ticker", "trade_date", "timestamp_utc"])
        .drop_duplicates(["base_ticker", "trade_date"], keep="last")
        .reset_index(drop=True)
    )

    nifty_df = market_df[market_df["symbol"] == "^NSEI"].copy()
    nifty_df["trade_date"] = to_ist_trade_date(nifty_df["timestamp_utc"])
    nifty_df = nifty_df.sort_values("trade_date").drop_duplicates("trade_date", keep="last")
    nifty_s = nifty_df.set_index("trade_date")["close"]
    nifty_ret_60 = nifty_s / nifty_s.shift(60)

    # Sector momentum regimes (both raw for latest T and lagged for T training)
    sector_regimes_df = build_sector_regimes(nse_df, nifty_df, exposure_df)

    # Compute per-stock NSE technical features + targets
    stock_frames: list[pd.DataFrame] = []
    latest_inference_rows: list[dict[str, Any]] = []

    last_nse_date = nse_df["trade_date"].max()
    inference_trade_date = next_trading_weekday(last_nse_date)
    inference_cutoff_utc = make_cutoff_utc(inference_trade_date)

    exp_by_ticker = exposure_df.set_index("nse_ticker").to_dict(orient="index")

    for ticker, grp in nse_df.groupby("base_ticker"):
        if ticker not in exp_by_ticker:
            continue
        meta = exp_by_ticker[ticker]
        g = grp.sort_values("trade_date").copy()

        # Raw technicals computed on completed bar t
        vol_sma_20 = g["volume"].rolling(20, min_periods=5).mean()
        rel_vol_raw = g["volume"] / vol_sma_20.replace(0.0, np.nan)
        rsi_5_raw = compute_rsi(g["close"], period=5)
        high_20_raw = g["high"].rolling(20, min_periods=5).max()
        dist_20d_high_raw = (g["close"] - high_20_raw) / high_20_raw.replace(0.0, np.nan)
        atr_14_pct_raw = compute_atr_pct(g["high"], g["low"], g["close"], period=14)
        gk_5d_raw = compute_garman_klass_vol(g["open"], g["high"], g["low"], g["close"], window=5)
        gk_20d_raw = compute_garman_klass_vol(g["open"], g["high"], g["low"], g["close"], window=20)
        stock_ret_60_raw = g["close"] / g["close"].shift(60)
        nifty_r60_aligned = nifty_ret_60.reindex(g["trade_date"]).ffill().values
        stock_rs_60d_raw = (stock_ret_60_raw.values / nifty_r60_aligned) - 1.0

        # Lag all NSE features by 1 day so row T only uses <= T-1 (pre 08:45 IST)
        g["prev_close"] = g["close"].shift(1)
        g["rel_vol_ratio"] = rel_vol_raw.shift(1)
        g["rsi_5"] = rsi_5_raw.shift(1)
        g["dist_20d_high"] = dist_20d_high_raw.shift(1)
        g["atr_14_pct"] = atr_14_pct_raw.shift(1)
        g["gk_vol_5d"] = gk_5d_raw.shift(1)
        g["gk_vol_20d"] = gk_20d_raw.shift(1)
        g["stock_rs_60d"] = pd.Series(stock_rs_60d_raw, index=g.index).shift(1)

        # Overnight gap known at Open_t (used for intraday High/Low quantile regression)
        g["overnight_gap_pct"] = (g["open"] - g["prev_close"]) / g["prev_close"].replace(0.0, np.nan)

        # Targets for session T
        g["target_ret_1d"] = (g["close"] - g["prev_close"]) / g["prev_close"].replace(0.0, np.nan)
        g["target_high"] = ((g["high"] - g["open"]) / g["open"].replace(0.0, np.nan)).clip(lower=0.0)
        g["target_low"] = ((g["low"] - g["open"]) / g["open"].replace(0.0, np.nan)).clip(upper=0.0)

        g["nse_ticker"] = ticker
        g["company_name"] = meta["company_name"]
        g["us_theme"] = meta["us_theme"]
        g["us_sector_etf"] = meta["us_sector_etf"]
        g["us_revenue_weight"] = float(meta["us_revenue_weight"])
        g["beta_to_us"] = float(meta["beta_to_us"])
        g["feature_cutoff_utc"] = g["trade_date"].map(make_cutoff_utc)

        stock_frames.append(g)

        # Build live inference row for next NSE trading session using latest completed bar
        last_idx = g.index[-1]
        latest_inference_rows.append(
            {
                "trade_date": inference_trade_date,
                "feature_cutoff_utc": inference_cutoff_utc,
                "nse_ticker": ticker,
                "company_name": meta["company_name"],
                "us_theme": meta["us_theme"],
                "us_sector_etf": meta["us_sector_etf"],
                "tech_tier": str(meta.get("tech_tier", TechTier.NON_TECH.value)),
                "us_revenue_weight": float(meta["us_revenue_weight"]),
                "beta_to_us": float(meta["beta_to_us"]),
                "prev_close": float(g.loc[last_idx, "close"]),
                "rel_vol_ratio": float(rel_vol_raw.loc[last_idx]) if pd.notna(rel_vol_raw.loc[last_idx]) else 1.0,
                "rsi_5": float(rsi_5_raw.loc[last_idx]) if pd.notna(rsi_5_raw.loc[last_idx]) else 50.0,
                "dist_20d_high": float(dist_20d_high_raw.loc[last_idx]) if pd.notna(dist_20d_high_raw.loc[last_idx]) else -0.05,
                "atr_14_pct": float(atr_14_pct_raw.loc[last_idx]) if pd.notna(atr_14_pct_raw.loc[last_idx]) else 0.02,
                "gk_vol_5d": float(gk_5d_raw.loc[last_idx]) if pd.notna(gk_5d_raw.loc[last_idx]) else 0.015,
                "gk_vol_20d": float(gk_20d_raw.loc[last_idx]) if pd.notna(gk_20d_raw.loc[last_idx]) else 0.018,
                "stock_rs_60d": float(stock_rs_60d_raw[-1]) if pd.notna(stock_rs_60d_raw[-1]) else 0.0,
            }
        )

    panel = pd.concat(stock_frames, ignore_index=True)
    inf_df = pd.DataFrame(latest_inference_rows)

    # Merge lagged sector regimes onto historical panel, and latest raw sector regimes onto inference
    panel = panel.merge(
        sector_regimes_df[
            [
                "trade_date",
                "us_theme",
                "sector_rs_20d",
                "sector_rs_60d",
                "sector_adx_14",
                "sector_mom_zscore",
                "sector_status",
            ]
        ],
        on=["trade_date", "us_theme"],
        how="left",
    )

    latest_sec = (
        sector_regimes_df.sort_values("trade_date")
        .groupby("us_theme", as_index=False)
        .last()[
            [
                "us_theme",
                "trade_date",
                "sector_rs_20d_raw",
                "sector_rs_60d_raw",
                "sector_adx_14_raw",
                "sector_mom_zscore_raw",
                "sector_status_raw",
            ]
        ]
        .rename(
            columns={
                "trade_date": "sector_as_of_date",
                "sector_rs_20d_raw": "sector_rs_20d",
                "sector_rs_60d_raw": "sector_rs_60d",
                "sector_adx_14_raw": "sector_adx_14",
                "sector_mom_zscore_raw": "sector_mom_zscore",
                "sector_status_raw": "sector_status",
            }
        )
    )
    inf_df = inf_df.merge(latest_sec, on="us_theme", how="left")

    # Prepare strictly pre-cutoff external macro/US series
    ixic = _prepare_external_series(market_df, "^IXIC", _us_session_close_utc, "ixic")
    sox = _prepare_external_series(market_df, "^SOX", _us_session_close_utc, "sox")
    inr = _prepare_external_series(market_df, "INR=X", _fx_session_close_utc, "inr")
    vix = _prepare_external_series(market_df, "^INDIAVIX", _ist_session_close_utc, "vix")

    etf_tables: dict[str, pd.DataFrame] = {}
    for etf in exposure_df["us_sector_etf"].unique():
        etf_tables[etf] = _prepare_external_series(market_df, etf, _us_session_close_utc, "us_etf")

    def _join_external_strict(target_df: pd.DataFrame) -> pd.DataFrame:
        out = target_df.sort_values("feature_cutoff_utc").copy()
        for ext_df, keep_cols, close_col_name in [
            (ixic, ["session_close_utc", "ixic_ret_1d"], "ixic_close_utc"),
            (sox, ["session_close_utc", "sox_ret_1d"], "sox_close_utc"),
            (inr, ["session_close_utc", "inr_ret_1d"], "inr_close_utc"),
            (vix, ["session_close_utc", "vix_level", "vix_delta_1d"], "vix_close_utc"),
        ]:
            right = ext_df[keep_cols].rename(columns={"session_close_utc": close_col_name})
            out = pd.merge_asof(
                out,
                right,
                left_on="feature_cutoff_utc",
                right_on=close_col_name,
                direction="backward",
                allow_exact_matches=True,
            )
            valid_mask = out[close_col_name].notna()
            assert (
                out.loc[valid_mask, close_col_name] <= out.loc[valid_mask, "feature_cutoff_utc"]
            ).all(), f"Look-ahead violation detected in {close_col_name}!"

        # Join each stock's mapped US sector ETF strictly prior to cutoff
        etf_joined_parts: list[pd.DataFrame] = []
        for etf, grp in out.groupby("us_sector_etf"):
            right = etf_tables[etf][["session_close_utc", "us_etf_ret_1d", "us_etf_ret_5d"]].rename(
                columns={"session_close_utc": "us_etf_close_utc"}
            )
            merged_grp = pd.merge_asof(
                grp.sort_values("feature_cutoff_utc"),
                right,
                left_on="feature_cutoff_utc",
                right_on="us_etf_close_utc",
                direction="backward",
                allow_exact_matches=True,
            )
            valid_mask = merged_grp["us_etf_close_utc"].notna()
            assert (
                merged_grp.loc[valid_mask, "us_etf_close_utc"]
                <= merged_grp.loc[valid_mask, "feature_cutoff_utc"]
            ).all(), f"Look-ahead violation detected for US ETF {etf}!"
            etf_joined_parts.append(merged_grp)

        merged = pd.concat(etf_joined_parts, ignore_index=True)
        merged["us_etf_abs_ret_1d"] = merged["us_etf_ret_1d"].abs()
        return merged

    panel = _join_external_strict(panel)
    inf_df = _join_external_strict(inf_df)

    # Pre-open implied gap for inference (zero look-ahead; derived strictly from US ETF return & beta)
    inf_df["overnight_gap_pct"] = (
        inf_df["us_etf_ret_1d"].fillna(0.0) * inf_df["beta_to_us"] * 0.35
    ).clip(-0.03, 0.03)
    inf_df["reference_open_price"] = (
        inf_df["prev_close"] * (1.0 + inf_df["overnight_gap_pct"])
    ).round(2)

    # Compute time-decayed catalyst score strictly prior to each row's feature_cutoff_utc
    panel["catalyst_score"] = [
        compute_ticker_catalyst_signal(row.nse_ticker, row.feature_cutoff_utc.to_pydatetime(), catalysts)[0]
        for row in panel[["nse_ticker", "feature_cutoff_utc"]].itertuples(index=False)
    ]

    inf_scores: list[float] = []
    inf_cat_ids: list[Any] = []
    inf_cat_headlines: list[str | None] = []
    inf_cat_urgencies: list[int | None] = []
    inf_structural: list[bool] = []
    for row in inf_df[["nse_ticker", "feature_cutoff_utc"]].itertuples(index=False):
        sc, dom_cat, is_struct = compute_ticker_catalyst_signal(
            row.nse_ticker,
            row.feature_cutoff_utc.to_pydatetime(),
            catalysts,
        )
        inf_scores.append(sc)
        inf_cat_ids.append(dom_cat.id if dom_cat is not None else None)
        inf_cat_headlines.append(dom_cat.headline if dom_cat is not None else None)
        inf_cat_urgencies.append(dom_cat.urgency_days if dom_cat is not None else None)
        inf_structural.append(is_struct)

    inf_df["catalyst_score"] = inf_scores
    inf_df["catalyst_id"] = inf_cat_ids
    inf_df["catalyst_headline"] = inf_cat_headlines
    inf_df["urgency_days"] = inf_cat_urgencies
    inf_df["has_structural_catalyst"] = inf_structural

    return panel, inf_df, latest_sec


# ---------------------------------------------------------------------------
# Walk-Forward Splits, Training & Evaluation
# ---------------------------------------------------------------------------


def make_walk_forward_folds(
    unique_dates: list[date],
    train_days: int = 252,
    test_days: int = 21,
) -> list[tuple[list[date], list[date]]]:
    """Generate chronological rolling walk-forward splits (12m train, 1m test)."""
    folds: list[tuple[list[date], list[date]]] = []
    start = 0
    while start + train_days + test_days <= len(unique_dates):
        train_slice = unique_dates[start : start + train_days]
        test_slice = unique_dates[start + train_days : start + train_days + test_days]
        folds.append((train_slice, test_slice))
        start += test_days
    return folds


def assign_daily_relevance(df: pd.DataFrame) -> pd.Series:
    """Assign integer LambdaRank relevance labels (0..4) per trade_date."""
    def _rank_group(s: pd.Series) -> pd.Series:
        pct = s.rank(pct=True, method="average")
        bins = pd.Series(0, index=s.index, dtype=int)
        bins[pct >= 0.40] = 1
        bins[pct >= 0.60] = 2
        bins[pct >= 0.80] = 3
        bins[pct >= 0.90] = 4
        return bins

    return df.groupby("trade_date", group_keys=False)["target_ret_1d"].apply(_rank_group)


def _train_lambdarank(train_df: pd.DataFrame) -> lgb.LGBMRanker:
    """Fit LightGBM LambdaRank grouped by trade_date."""
    ordered = train_df.sort_values(["trade_date", "nse_ticker"])
    groups = ordered.groupby("trade_date", sort=True).size().to_numpy()
    model = lgb.LGBMRanker(
        objective="lambdarank",
        metric="ndcg",
        ndcg_eval_at=[5, 10],
        n_estimators=140,
        learning_rate=0.04,
        num_leaves=15,
        min_child_samples=20,
        subsample=0.8,
        colsample_bytree=0.8,
        reg_alpha=0.5,
        reg_lambda=1.0,
        random_state=42,
        verbose=-1,
    )
    model.fit(
        ordered[RANKER_FEATURES],
        ordered["relevance_label"],
        group=groups,
    )
    return model


def evaluate_and_train_ranker(
    train_panel: pd.DataFrame,
    folds: list[tuple[list[date], list[date]]],
    tail_fold: tuple[list[date], list[date]] | None = None,
) -> tuple[lgb.LGBMRanker, dict[str, float], pd.DataFrame]:
    """Run rolling walk-forward evaluation for LambdaRank and fit final model."""
    df = train_panel.dropna(subset=RANKER_FEATURES + ["target_ret_1d"]).copy()
    df["relevance_label"] = assign_daily_relevance(df)

    fold_ndcg10: list[float] = []
    fold_prec5: list[float] = []
    oos_frames: list[pd.DataFrame] = []

    print(f"\n[Ranker] Rolling Walk-Forward CV ({len(folds)} folds: 12m train / 1m test):")
    for idx, (tr_dates, te_dates) in enumerate(folds, start=1):
        tr = df[df["trade_date"].isin(tr_dates)]
        te = df[df["trade_date"].isin(te_dates)].copy()
        if tr.empty or te.empty:
            continue

        model = _train_lambdarank(tr)
        te["pred_score"] = model.predict(te[RANKER_FEATURES])
        oos_frames.append(
            te[
                [
                    "trade_date",
                    "nse_ticker",
                    "open",
                    "prev_close",
                    "pred_score",
                    "catalyst_score",
                    "sector_status",
                ]
            ].copy()
        )

        day_ndcg: list[float] = []
        day_p5: list[float] = []
        for _, g in te.groupby("trade_date"):
            if len(g) < 10:
                continue
            y_true = g["relevance_label"].to_numpy().reshape(1, -1)
            y_score = g["pred_score"].to_numpy().reshape(1, -1)
            if y_true.sum() > 0:
                day_ndcg.append(float(ndcg_score(y_true, y_score, k=10)))

            pred_top5 = set(g.sort_values("pred_score", ascending=False).head(5)["nse_ticker"])
            actual_top5 = set(g.sort_values("target_ret_1d", ascending=False).head(5)["nse_ticker"])
            day_p5.append(len(pred_top5 & actual_top5) / 5.0)

        m_ndcg = float(np.mean(day_ndcg))
        m_p5 = float(np.mean(day_p5))
        fold_ndcg10.append(m_ndcg)
        fold_prec5.append(m_p5)
        print(
            f"  Fold {idx:02d} ({te_dates[0]} -> {te_dates[-1]}): "
            f"NDCG@10 = {m_ndcg:.4f} | Precision@5 = {m_p5:.4f}"
        )

    # Strict chronological tail OOS scoring so accuracy receipts reach the latest realized trade_date
    if tail_fold is not None:
        tr_tail_dates, te_tail_dates = tail_fold
        tr_tail = df[df["trade_date"].isin(tr_tail_dates)]
        te_tail = df[df["trade_date"].isin(te_tail_dates)].copy()
        if not tr_tail.empty and not te_tail.empty:
            tail_model = _train_lambdarank(tr_tail)
            te_tail["pred_score"] = tail_model.predict(te_tail[RANKER_FEATURES])
            oos_frames.append(
                te_tail[
                    [
                        "trade_date",
                        "nse_ticker",
                        "open",
                        "prev_close",
                        "pred_score",
                        "catalyst_score",
                        "sector_status",
                    ]
                ].copy()
            )

    mean_ndcg = float(np.mean(fold_ndcg10))
    mean_p5 = float(np.mean(fold_prec5))
    print(f"  => Mean Walk-Forward NDCG@10 = {mean_ndcg:.4f} | Mean Precision@5 = {mean_p5:.4f}")

    # Refit final LambdaRank model on latest 12-month window (or full history)
    final_dates = sorted(df["trade_date"].unique())[-252:]
    final_model = _train_lambdarank(df[df["trade_date"].isin(final_dates)])
    oos_ranker_df = (
        pd.concat(oos_frames, ignore_index=True)
        .drop_duplicates(["trade_date", "nse_ticker"], keep="last")
        .sort_values(["trade_date", "nse_ticker"])
        .reset_index(drop=True)
    )
    return final_model, {"mean_ndcg_at_10": mean_ndcg, "mean_precision_at_5": mean_p5}, oos_ranker_df


def _fit_quantile_bundle(
    train_df: pd.DataFrame,
    target_col: str,
    non_negative: bool,
) -> tuple[dict[str, lgb.LGBMRegressor], float]:
    """Fit alpha=(0.10, 0.50, 0.90) LightGBM quantile regressors + chronological conformal margin."""
    dates = sorted(train_df["trade_date"].unique())
    cal_cut = max(1, int(len(dates) * 0.80))
    fit_df = train_df[train_df["trade_date"].isin(dates[:cal_cut])]
    cal_df = train_df[train_df["trade_date"].isin(dates[cal_cut:])]

    models: dict[str, lgb.LGBMRegressor] = {}
    for alpha, key in [(0.10, "q10"), (0.50, "q50"), (0.90, "q90")]:
        reg = lgb.LGBMRegressor(
            objective="quantile",
            alpha=alpha,
            n_estimators=120,
            learning_rate=0.04,
            num_leaves=15,
            min_child_samples=25,
            subsample=0.8,
            colsample_bytree=0.8,
            reg_alpha=0.5,
            reg_lambda=1.0,
            random_state=42,
            verbose=-1,
        )
        reg.fit(fit_df[QUANTILE_FEATURES], fit_df[target_col])
        models[key] = reg

    # Split-conformal calibration on chronological tail of training fold to target 80% coverage
    cal_q10 = models["q10"].predict(cal_df[QUANTILE_FEATURES])
    cal_q90 = models["q90"].predict(cal_df[QUANTILE_FEATURES])
    cal_y = cal_df[target_col].to_numpy()
    nonconformity = np.maximum(cal_q10 - cal_y, cal_y - cal_q90)
    margin = float(np.quantile(nonconformity, 0.80))
    margin = max(margin, 0.0)

    # Refit final estimators on full fold training set with the calibrated margin
    final_models: dict[str, lgb.LGBMRegressor] = {}
    for alpha, key in [(0.10, "q10"), (0.50, "q50"), (0.90, "q90")]:
        reg = lgb.LGBMRegressor(
            objective="quantile",
            alpha=alpha,
            n_estimators=120,
            learning_rate=0.04,
            num_leaves=15,
            min_child_samples=25,
            subsample=0.8,
            colsample_bytree=0.8,
            reg_alpha=0.5,
            reg_lambda=1.0,
            random_state=42,
            verbose=-1,
        )
        reg.fit(train_df[QUANTILE_FEATURES], train_df[target_col])
        final_models[key] = reg

    return final_models, margin


def predict_calibrated_quantiles(
    models: dict[str, lgb.LGBMRegressor],
    margin: float,
    X: pd.DataFrame,
    non_negative: bool,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Predict calibrated, strictly monotonic, sign-valid (q10, q50, q90) arrays."""
    raw_q10 = models["q10"].predict(X) - margin
    raw_q50 = models["q50"].predict(X)
    raw_q90 = models["q90"].predict(X) + margin

    stacked = np.vstack([raw_q10, raw_q50, raw_q90])
    if non_negative:
        stacked = np.clip(stacked, 0.0, None)
    else:
        stacked = np.clip(stacked, None, 0.0)

    # Enforce strict non-crossing q10 <= q50 <= q90
    sorted_q = np.sort(stacked, axis=0)
    return sorted_q[0], sorted_q[1], sorted_q[2]


def evaluate_and_train_quantiles(
    train_panel: pd.DataFrame,
    folds: list[tuple[list[date], list[date]]],
    tail_fold: tuple[list[date], list[date]] | None = None,
) -> tuple[dict[str, Any], dict[str, float], pd.DataFrame]:
    """Walk-forward evaluation & final training for Intraday High/Low Quantile Regression."""
    df = train_panel.dropna(subset=QUANTILE_FEATURES + ["target_high", "target_low"]).copy()

    oos_high_covered: list[np.ndarray] = []
    oos_low_covered: list[np.ndarray] = []
    oos_q_frames: list[pd.DataFrame] = []
    monotonic_ok = True

    def _score_quantile_slice(
        tr_slice: pd.DataFrame, te_slice: pd.DataFrame
    ) -> tuple[pd.DataFrame, np.ndarray, np.ndarray, bool]:
        h_models, h_margin = _fit_quantile_bundle(tr_slice, "target_high", non_negative=True)
        l_models, l_margin = _fit_quantile_bundle(tr_slice, "target_low", non_negative=False)

        hq10, hq50, hq90 = predict_calibrated_quantiles(
            h_models, h_margin, te_slice[QUANTILE_FEATURES], non_negative=True
        )
        lq10, lq50, lq90 = predict_calibrated_quantiles(
            l_models, l_margin, te_slice[QUANTILE_FEATURES], non_negative=False
        )

        is_mono = bool(
            np.all((hq10 >= 0.0) & (hq10 <= hq50) & (hq50 <= hq90))
            and np.all((lq10 <= lq50) & (lq50 <= lq90) & (lq90 <= 0.0))
        )

        y_h = te_slice["target_high"].to_numpy()
        y_l = te_slice["target_low"].to_numpy()
        h_cov = (y_h >= hq10) & (y_h <= hq90)
        l_cov = (y_l >= lq10) & (y_l <= lq90)

        ref_open = te_slice["open"].to_numpy()
        p_low_q10 = np.clip(np.round(ref_open * (1.0 + lq10), 2), 0.05, None)
        p_low_q50 = np.clip(
            np.minimum(ref_open, np.maximum(p_low_q10, np.round(ref_open * (1.0 + lq50), 2))),
            0.05,
            None,
        )
        p_low_q90 = np.clip(
            np.minimum(ref_open, np.maximum(p_low_q50, np.round(ref_open * (1.0 + lq90), 2))),
            0.05,
            None,
        )
        p_high_q10 = np.clip(np.maximum(ref_open, np.round(ref_open * (1.0 + hq10), 2)), 0.05, None)
        p_high_q50 = np.clip(
            np.maximum(p_high_q10, np.round(ref_open * (1.0 + hq50), 2)),
            0.05,
            None,
        )
        p_high_q90 = np.clip(
            np.maximum(p_high_q50, np.round(ref_open * (1.0 + hq90), 2)),
            0.05,
            None,
        )

        frame = pd.DataFrame(
            {
                "trade_date": te_slice["trade_date"].values,
                "nse_ticker": te_slice["nse_ticker"].values,
                "hq10": hq10,
                "hq50": hq50,
                "hq90": hq90,
                "lq10": lq10,
                "lq50": lq50,
                "lq90": lq90,
                "pred_low_q10": p_low_q10,
                "pred_low": p_low_q50,
                "pred_low_q90": p_low_q90,
                "pred_high_q10": p_high_q10,
                "pred_high": p_high_q50,
                "pred_high_q90": p_high_q90,
            }
        )
        return frame, h_cov, l_cov, is_mono

    print(f"\n[Quantiles] Rolling Walk-Forward Coverage ({len(folds)} folds):")
    for idx, (tr_dates, te_dates) in enumerate(folds, start=1):
        tr = df[df["trade_date"].isin(tr_dates)]
        te = df[df["trade_date"].isin(te_dates)]
        if tr.empty or te.empty:
            continue

        frame, h_cov, l_cov, is_mono = _score_quantile_slice(tr, te)
        if not is_mono:
            monotonic_ok = False
        oos_q_frames.append(frame)
        oos_high_covered.append(h_cov)
        oos_low_covered.append(l_cov)
        print(
            f"  Fold {idx:02d} ({te_dates[0]} -> {te_dates[-1]}): "
            f"High [q10,q90] cov = {100.0 * h_cov.mean():.1f}% | "
            f"Low [q10,q90] cov = {100.0 * l_cov.mean():.1f}%"
        )

    if tail_fold is not None:
        tr_tail_dates, te_tail_dates = tail_fold
        tr_tail = df[df["trade_date"].isin(tr_tail_dates)]
        te_tail = df[df["trade_date"].isin(te_tail_dates)]
        if not tr_tail.empty and not te_tail.empty:
            tail_frame, _, _, is_mono = _score_quantile_slice(tr_tail, te_tail)
            if not is_mono:
                monotonic_ok = False
            oos_q_frames.append(tail_frame)

    assert monotonic_ok, "Monotonic quantile invariant failed during walk-forward evaluation!"
    total_high_cov = float(np.concatenate(oos_high_covered).mean())
    total_low_cov = float(np.concatenate(oos_low_covered).mean())
    print(
        f"  => Overall OOS Coverage: High = {100.0 * total_high_cov:.1f}% | "
        f"Low = {100.0 * total_low_cov:.1f}% | Monotonicity = VERIFIED (100%)"
    )

    final_dates = sorted(df["trade_date"].unique())[-252:]
    final_tr = df[df["trade_date"].isin(final_dates)]
    final_h_models, final_h_margin = _fit_quantile_bundle(final_tr, "target_high", non_negative=True)
    final_l_models, final_l_margin = _fit_quantile_bundle(final_tr, "target_low", non_negative=False)

    bundle = {
        "high_models": final_h_models,
        "high_margin": final_h_margin,
        "low_models": final_l_models,
        "low_margin": final_l_margin,
    }
    metrics = {
        "oos_high_coverage": total_high_cov,
        "oos_low_coverage": total_low_cov,
        "monotonic_verified": True,
    }
    oos_quantiles_df = (
        pd.concat(oos_q_frames, ignore_index=True)
        .drop_duplicates(["trade_date", "nse_ticker"], keep="last")
        .sort_values(["trade_date", "nse_ticker"])
        .reset_index(drop=True)
    )
    return bundle, metrics, oos_quantiles_df


# ---------------------------------------------------------------------------
# Live Inference, Horizon Classification & Snapshot Serialization
# ---------------------------------------------------------------------------


def build_top_model_drivers(row: Any) -> list[ModelDriver]:
    """Derive top 3 plain-English ModelDrivers from strictly pre-cutoff features (Phase 10)."""
    candidates: list[tuple[float, str, str, str]] = []

    # 1. US Sector ETF Impulse
    ret_1d = float(row.us_etf_ret_1d)
    ret_5d = float(row.us_etf_ret_5d)
    etf_combo = ret_1d + 0.30 * ret_5d
    etf_mag = abs(ret_1d) * 28.0 + abs(ret_5d) * 8.0 + 0.30 * float(row.us_revenue_weight) * float(row.beta_to_us)
    etf_impact = "POSITIVE" if etf_combo > 0.002 else ("NEGATIVE" if etf_combo < -0.002 else "NEUTRAL")
    candidates.append(
        (
            max(etf_mag, 0.12),
            f"US Sector ETF ({row.us_sector_etf})",
            etf_impact,
            (
                f"{row.us_sector_etf} {ret_1d * 100:+.2f}% (1D) / {ret_5d * 100:+.2f}% (5D) "
                f"· β={float(row.beta_to_us):.2f}, {float(row.us_revenue_weight) * 100:.0f}% US rev"
            ),
        )
    )

    # 2. US / NSA PQC Catalyst Exposure
    cat_score = float(row.catalyst_score)
    headline = row.catalyst_headline if isinstance(row.catalyst_headline, str) and row.catalyst_headline.strip() else None
    theme_l = str(row.us_theme).lower()
    head_l = (headline or "").lower()
    is_pqc_cyber = any(k in head_l for k in ("pqc", "quantum", "cnsa", "nsa", "cyber")) or "quantum" in theme_l or "cyber" in theme_l
    cat_label = "NSA PQC / Cyber Catalyst" if is_pqc_cyber else "US Theme Catalyst"
    cat_impact = "POSITIVE" if cat_score > 0.015 else ("NEGATIVE" if cat_score < -0.015 else "NEUTRAL")
    if headline is not None:
        short_hl = headline if len(headline) <= 92 else f"{headline[:89].rstrip()}..."
        cat_detail = f"Decayed score {cat_score:+.2f} · {short_hl}"
        cat_mag = abs(cat_score) * 2.4 + 0.42
    else:
        cat_detail = f"{row.us_theme} theme exposure ({float(row.us_revenue_weight) * 100:.0f}% US revenue weight)"
        cat_mag = abs(cat_score) * 2.0 + 0.10
    candidates.append((max(cat_mag, 0.08), cat_label, cat_impact, cat_detail))

    # 3. Sector ADX / RS Momentum Regime
    rs20 = float(row.sector_rs_20d)
    adx14 = float(np.clip(row.sector_adx_14, 0.0, 100.0))
    sec_status = str(row.sector_status)
    mom_mag = abs(rs20) * 18.0 + max(adx14 - 14.0, 0.0) / 38.0 + (0.24 if sec_status in ("ACTIVE", "LEADING") else 0.0)
    if sec_status == MomentumStatus.FLAT_FILTERED.value:
        mom_impact = "NEUTRAL"
    elif rs20 >= 0.005 or sec_status in ("ACTIVE", "LEADING", "IMPROVING"):
        mom_impact = "POSITIVE"
    elif rs20 <= -0.005 or sec_status == "LAGGING":
        mom_impact = "NEGATIVE"
    else:
        mom_impact = "NEUTRAL"
    candidates.append(
        (
            max(mom_mag, 0.12),
            "ADX / RS Sector Momentum",
            mom_impact,
            f"{row.us_theme}: 20D RS {rs20 * 100:+.2f}% vs Nifty · ADX(14) {adx14:.1f} ({sec_status.replace('_', ' ')})",
        )
    )

    # 4. Volume & Breakout / RSI Momentum
    rvol = float(row.rel_vol_ratio)
    rsi5 = float(row.rsi_5)
    dist_hi = float(row.dist_20d_high)
    vol_mag = abs(rvol - 1.0) * 1.15 + abs(rsi5 - 50.0) / 55.0 + (0.22 if dist_hi > -0.03 else 0.0)
    if (rvol >= 1.12 and rsi5 >= 48.0) or (dist_hi > -0.03 and rsi5 >= 52.0):
        vol_impact = "POSITIVE"
    elif rsi5 < 38.0 or (dist_hi < -0.12 and rsi5 < 46.0):
        vol_impact = "NEGATIVE"
    else:
        vol_impact = "NEUTRAL"
    candidates.append(
        (
            max(vol_mag, 0.10),
            "Volume & Price Momentum",
            vol_impact,
            f"RelVol {rvol:.2f}x 20D avg · RSI(5) {rsi5:.1f} · {dist_hi * 100:+.1f}% vs 20D high",
        )
    )

    # 5. Volatility & Pre-Open Gap Regime
    atr_pct = float(row.atr_14_pct)
    gap_pct = float(row.overnight_gap_pct)
    vix_lvl = float(row.vix_level)
    vol_regime_mag = atr_pct * 15.0 + abs(gap_pct) * 32.0
    if gap_pct > 0.0025:
        vr_impact = "POSITIVE"
    elif gap_pct < -0.0025 or vix_lvl >= 20.0:
        vr_impact = "NEGATIVE"
    else:
        vr_impact = "NEUTRAL"
    candidates.append(
        (
            max(vol_regime_mag, 0.08),
            "Volatility & Gap Regime",
            vr_impact,
            f"ATR(14) {atr_pct * 100:.2f}% · Est Gap {gap_pct * 100:+.2f}% · India VIX {vix_lvl:.1f}",
        )
    )

    top3 = sorted(candidates, key=lambda x: x[0], reverse=True)[:3]
    total_raw = sum(c[0] for c in top3) or 1.0
    drivers: list[ModelDriver] = []
    for raw_w, label, impact, detail in top3:
        norm_w = round(float(np.clip(raw_w / total_raw, 0.05, 0.95)), 3)
        drivers.append(
            ModelDriver(
                label=label,
                impact=impact,  # type: ignore[arg-type]
                detail=detail,
                weight=norm_w,
            )
        )
    return drivers


def classify_horizon(row: Any, pred_daily_range: float) -> HorizonLabel:
    """Classify pick as INTRADAY vs LONG_TERM vs SWING."""
    short_term_catalyst = (
        row.catalyst_id is not None
        and row.urgency_days is not None
        and row.urgency_days <= 3
    )
    if pred_daily_range >= 0.025 or (row.rel_vol_ratio >= 1.8 and short_term_catalyst):
        return HorizonLabel.INTRADAY
    if (
        (row.has_structural_catalyst and row.sector_status != MomentumStatus.FLAT_FILTERED.value)
        or (
            row.stock_rs_60d > 0.02
            and row.gk_vol_20d < 0.025
            and row.sector_status != MomentumStatus.FLAT_FILTERED.value
        )
    ):
        return HorizonLabel.LONG_TERM
    return HorizonLabel.SWING


def run_pipeline() -> None:
    """Execute full Phase 3 pipeline: features -> CV -> save models -> validated snapshots."""
    exposure_raw = json.loads(EXPOSURE_JSON_PATH.read_text(encoding="utf-8"))
    exposure_df = pd.DataFrame(exposure_raw["mappings"])
    market_df = pd.read_parquet(MARKET_PARQUET_PATH)
    catalysts = load_catalysts(CATALYSTS_JSON_PATH)

    # Verify all mapped NSE tickers exist in market_prices.parquet
    present_nse = set(market_df[market_df["asset_class"] == "NSE_EQUITY"]["base_ticker"].unique())
    expected_nse = set(exposure_df["nse_ticker"].unique())
    missing_nse = sorted(expected_nse - present_nse)
    if missing_nse:
        raise RuntimeError(f"Missing NSE tickers in market_prices.parquet: {missing_nse}")
    print(
        f"[features_and_train] Verified all {len(expected_nse)}/{len(expected_nse)} "
        "NSE tickers present in Parquet."
    )

    panel, inf_df, latest_sec = build_feature_dataset(market_df, exposure_df, catalysts)

    print("\n[Sector Momentum Filter] Latest Regime Snapshot:")
    for row in latest_sec.sort_values("sector_rs_20d", ascending=False).itertuples(index=False):
        print(
            f"  {row.us_theme:<42s} | RS_20d={row.sector_rs_20d:+.4f} | "
            f"ADX_14={row.sector_adx_14:5.2f} | Status={row.sector_status}"
        )

    # Build chronological rolling walk-forward folds (12m train / 1m test)
    usable = panel.dropna(subset=RANKER_FEATURES + QUANTILE_FEATURES + ["target_ret_1d", "target_high", "target_low"])
    unique_dates = sorted(usable["trade_date"].unique())
    folds = make_walk_forward_folds(unique_dates, train_days=252, test_days=21)
    assert len(folds) >= 3, f"Expected >= 3 walk-forward folds, got {len(folds)}"

    # Optional chronological tail slice after last full 21d fold (strictly zero look-ahead)
    last_covered_date = folds[-1][1][-1]
    last_covered_idx = unique_dates.index(last_covered_date)
    tail_fold: tuple[list[date], list[date]] | None = None
    if last_covered_idx + 1 < len(unique_dates):
        tail_te = unique_dates[last_covered_idx + 1 :]
        tail_tr = unique_dates[max(0, last_covered_idx + 1 - 252) : last_covered_idx + 1]
        if len(tail_tr) >= 120 and len(tail_te) >= 1:
            tail_fold = (tail_tr, tail_te)

    # Train & evaluate LambdaRank + Quantile Regression
    ranker_model, ranker_metrics, oos_ranker_df = evaluate_and_train_ranker(usable, folds, tail_fold=tail_fold)
    quantile_bundle, quantile_metrics, oos_quantiles_df = evaluate_and_train_quantiles(usable, folds, tail_fold=tail_fold)

    # Persist chronological walk-forward out-of-sample predictions for Phase 10 Accuracy Auditor
    oos_merged = oos_ranker_df.merge(oos_quantiles_df, on=["trade_date", "nse_ticker"], how="inner")
    flat_pen = np.where(oos_merged["sector_status"] == MomentumStatus.FLAT_FILTERED.value, -0.35, 0.0)
    act_bon = np.where(oos_merged["sector_status"] == MomentumStatus.ACTIVE.value, 0.15, 0.0)
    oos_merged["blended_score"] = (
        oos_merged["pred_score"].to_numpy()
        + 0.40 * oos_merged["catalyst_score"].fillna(0.0).to_numpy()
        + flat_pen
        + act_bon
    )
    # Daily cross-sectional direction assignment matching live inference logic
    day_p25 = oos_merged.groupby("trade_date")["blended_score"].transform(lambda s: np.percentile(s, 25))
    day_med = oos_merged.groupby("trade_date")["blended_score"].transform("median")
    oos_merged["direction"] = np.where(
        (oos_merged["catalyst_score"].fillna(0.0) < -0.15) | (oos_merged["blended_score"] < day_p25),
        PredictionDirection.BEARISH.value,
        np.where(
            (oos_merged["blended_score"] >= day_med) | (oos_merged["catalyst_score"].fillna(0.0) > 0.05),
            PredictionDirection.BULLISH.value,
            PredictionDirection.NEUTRAL.value,
        ),
    )
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    oos_merged.to_parquet(PROCESSED_DIR / "wf_oos_predictions.parquet", index=False)
    print(
        f"\n[OOS Export] Saved {len(oos_merged)} walk-forward OOS rows "
        f"({oos_merged['trade_date'].nunique()} trading days) to wf_oos_predictions.parquet"
    )

    # Persist trained models to services/ml-engine/models/
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump(ranker_model, MODELS_DIR / "top_gainers_lambdarank.joblib")
    for side in ("high", "low"):
        for q_name, reg in quantile_bundle[f"{side}_models"].items():
            joblib.dump(reg, MODELS_DIR / f"intraday_{side}_{q_name}.joblib")
    joblib.dump(
        {
            "model_version": MODEL_VERSION,
            "high_margin": quantile_bundle["high_margin"],
            "low_margin": quantile_bundle["low_margin"],
            "ranker_metrics": ranker_metrics,
            "quantile_metrics": quantile_metrics,
            "ranker_features": RANKER_FEATURES,
            "quantile_features": QUANTILE_FEATURES,
        },
        MODELS_DIR / "model_metadata.joblib",
    )
    print(f"\n[Models] Saved 7 LightGBM models + metadata to {MODELS_DIR}")

    # -----------------------------------------------------------------------
    # Live Inference for Next Trading Session (strict 08:45 IST / 03:15 UTC)
    # -----------------------------------------------------------------------
    inf_df = inf_df.copy()
    for col in set(RANKER_FEATURES + QUANTILE_FEATURES):
        inf_df[col] = inf_df[col].fillna(0.0)

    raw_rank_score = ranker_model.predict(inf_df[RANKER_FEATURES])
    # Penalize FLAT_FILTERED sectors and blend live time-decayed catalyst tilt
    flat_penalty = np.where(inf_df["sector_status"] == MomentumStatus.FLAT_FILTERED.value, -0.35, 0.0)
    active_bonus = np.where(inf_df["sector_status"] == MomentumStatus.ACTIVE.value, 0.15, 0.0)
    blended_score = raw_rank_score + 0.40 * inf_df["catalyst_score"].to_numpy() + flat_penalty + active_bonus
    inf_df["blended_score"] = blended_score

    # Map ranker score to calibrated confidence in [0.50, 0.95] via sigmoid
    z_score = (blended_score - blended_score.mean()) / (blended_score.std() + 1e-6)
    inf_df["confidence"] = np.clip(1.0 / (1.0 + np.exp(-0.75 * z_score)), 0.15, 0.95)

    # Predict intraday calibrated quantile bounds
    hq10, hq50, hq90 = predict_calibrated_quantiles(
        quantile_bundle["high_models"],
        quantile_bundle["high_margin"],
        inf_df[QUANTILE_FEATURES],
        non_negative=True,
    )
    lq10, lq50, lq90 = predict_calibrated_quantiles(
        quantile_bundle["low_models"],
        quantile_bundle["low_margin"],
        inf_df[QUANTILE_FEATURES],
        non_negative=False,
    )

    inf_df["hq10"], inf_df["hq50"], inf_df["hq90"] = hq10, hq50, hq90
    inf_df["lq10"], inf_df["lq50"], inf_df["lq90"] = lq10, lq50, lq90

    # Derive rounded price bounds preserving pred_low_q10 <= pred_low <= ref_open <= pred_high <= pred_high_q90
    ref_open = inf_df["reference_open_price"].to_numpy()
    p_low_q10 = np.round(ref_open * (1.0 + lq10), 2)
    p_low = np.minimum(ref_open, np.maximum(p_low_q10, np.round(ref_open * (1.0 + lq50), 2)))
    p_high = np.maximum(ref_open, np.round(ref_open * (1.0 + hq50), 2))
    p_high_q90 = np.maximum(p_high, np.round(ref_open * (1.0 + hq90), 2))

    inf_df["pred_low_q10"] = np.clip(p_low_q10, 0.05, None)
    inf_df["pred_low"] = np.clip(p_low, 0.05, None)
    inf_df["pred_high"] = np.clip(p_high, 0.05, None)
    inf_df["pred_high_q90"] = np.clip(p_high_q90, 0.05, None)
    inf_df["pred_daily_range"] = hq50 - lq50

    inf_df["horizon_label"] = [
        classify_horizon(row, float(row.pred_daily_range))
        for row in inf_df.itertuples(index=False)
    ]
    inf_df["direction"] = [
        PredictionDirection.BEARISH
        if (row.catalyst_score < -0.15 or row.blended_score < np.percentile(blended_score, 25))
        else (
            PredictionDirection.BULLISH
            if (row.blended_score >= np.median(blended_score) or row.catalyst_score > 0.05)
            else PredictionDirection.NEUTRAL
        )
        for row in inf_df.itertuples(index=False)
    ]

    # Sort descending by blended score for Next-Day Top Gainers Watchlist
    ranked_df = inf_df.sort_values("blended_score", ascending=False).reset_index(drop=True)
    trade_date_val: date = ranked_df["trade_date"].iloc[0]
    cutoff_utc_val: datetime = ranked_df["feature_cutoff_utc"].iloc[0].to_pydatetime()
    as_of_utc_val = datetime.now(timezone.utc)

    # 1. TopGainersResponse (full ranked universe so Actionable Tech < ₹500 filter always has authentic ranks)
    drivers_by_ticker: dict[str, list[ModelDriver]] = {}
    for row in ranked_df.itertuples(index=False):
        drivers_by_ticker[row.nse_ticker] = build_top_model_drivers(row)

    top_gainer_items: list[TopGainerItem] = []
    for rank_idx, row in enumerate(ranked_df.itertuples(index=False), start=1):
        regime_snap = SectorRegimeSnapshot(
            sector_name=row.us_theme,
            rs_20d=round(float(row.sector_rs_20d), 6),
            adx_14=round(float(np.clip(row.sector_adx_14, 0.0, 100.0)), 2),
            momentum_status=MomentumStatus(row.sector_status),
        )
        tier = TechTier(row.tech_tier)
        last_px = round(float(row.prev_close), 2)
        is_actionable, suggestion = resolve_trade_suggestion(
            tier, last_px, row.direction
        )
        top_gainer_items.append(
            TopGainerItem(
                top_gainer_rank=rank_idx,
                nse_ticker=row.nse_ticker,
                company_name=row.company_name,
                us_theme=row.us_theme,
                tech_tier=tier,
                last_price=last_px,
                is_actionable_under_500=is_actionable,
                trade_suggestion=suggestion,
                direction=row.direction,
                confidence=round(float(row.confidence), 4),
                pred_low=float(row.pred_low),
                pred_high=float(row.pred_high),
                horizon_label=row.horizon_label,
                catalyst_id=row.catalyst_id,
                catalyst_headline=row.catalyst_headline,
                sector_regime=regime_snap,
                model_drivers=drivers_by_ticker[row.nse_ticker],
            )
        )

    top_gainers_resp = TopGainersResponse(
        trade_date=trade_date_val,
        feature_cutoff_utc=cutoff_utc_val,
        market_session_tag=MarketSessionTag.IST_PRE_OPEN,
        model_version=MODEL_VERSION,
        items=top_gainer_items,
    )

    # 2. IntradayBoundsResponse
    intraday_bound_items: list[IntradayStockBoundsItem] = []
    for row in ranked_df.itertuples(index=False):
        tier = TechTier(row.tech_tier)
        last_px = round(float(row.prev_close), 2)
        is_actionable, suggestion = resolve_trade_suggestion(
            tier, last_px, row.direction
        )
        intraday_bound_items.append(
            IntradayStockBoundsItem(
                trade_date=trade_date_val,
                nse_ticker=row.nse_ticker,
                company_name=row.company_name,
                tech_tier=tier,
                last_price=last_px,
                is_actionable_under_500=is_actionable,
                trade_suggestion=suggestion,
                reference_open_price=float(row.reference_open_price),
                high_return_quantiles=QuantileBounds(
                    q10=round(float(row.hq10), 6),
                    q50=round(float(row.hq50), 6),
                    q90=round(float(row.hq90), 6),
                ),
                low_return_quantiles=QuantileBounds(
                    q10=round(float(row.lq10), 6),
                    q50=round(float(row.lq50), 6),
                    q90=round(float(row.lq90), 6),
                ),
                pred_low=float(row.pred_low),
                pred_high=float(row.pred_high),
                pred_low_q10=float(row.pred_low_q10),
                pred_high_q90=float(row.pred_high_q90),
                direction=row.direction,
                confidence=round(float(row.confidence), 4),
                catalyst_id=row.catalyst_id,
                model_drivers=drivers_by_ticker[row.nse_ticker],
            )
        )

    intraday_bounds_resp = IntradayBoundsResponse(
        trade_date=trade_date_val,
        as_of_utc=as_of_utc_val,
        feature_cutoff_utc=cutoff_utc_val,
        market_session_tag=MarketSessionTag.IST_PRE_OPEN,
        items=intraday_bound_items,
    )

    # 3. HorizonPicksResponse
    intraday_picks: list[HorizonPickItem] = []
    long_term_picks: list[HorizonPickItem] = []
    swing_picks: list[HorizonPickItem] = []

    for row in ranked_df.itertuples(index=False):
        regime_snap = SectorRegimeSnapshot(
            sector_name=row.us_theme,
            rs_20d=round(float(row.sector_rs_20d), 6),
            adx_14=round(float(np.clip(row.sector_adx_14, 0.0, 100.0)), 2),
            momentum_status=MomentumStatus(row.sector_status),
        )
        tier = TechTier(row.tech_tier)
        last_px = round(float(row.prev_close), 2)
        is_actionable, suggestion = resolve_trade_suggestion(
            tier, last_px, row.direction
        )
        pick = HorizonPickItem(
            trade_date=trade_date_val,
            nse_ticker=row.nse_ticker,
            company_name=row.company_name,
            us_theme=row.us_theme,
            tech_tier=tier,
            last_price=last_px,
            is_actionable_under_500=is_actionable,
            trade_suggestion=suggestion,
            horizon_label=row.horizon_label,
            direction=row.direction,
            confidence=round(float(row.confidence), 4),
            pred_low=float(row.pred_low),
            pred_high=float(row.pred_high),
            urgency_days=int(row.urgency_days) if row.urgency_days is not None and pd.notna(row.urgency_days) else None,
            catalyst_id=row.catalyst_id,
            catalyst_headline=row.catalyst_headline,
            sector_regime=regime_snap,
        )
        if pick.horizon_label == HorizonLabel.INTRADAY:
            intraday_picks.append(pick)
        elif pick.horizon_label == HorizonLabel.LONG_TERM:
            long_term_picks.append(pick)
        else:
            swing_picks.append(pick)

    horizon_picks_resp = HorizonPicksResponse(
        trade_date=trade_date_val,
        as_of_utc=as_of_utc_val,
        feature_cutoff_utc=cutoff_utc_val,
        market_session_tag=MarketSessionTag.IST_PRE_OPEN,
        intraday_picks=intraday_picks,
        long_term_picks=long_term_picks,
        swing_picks=swing_picks,
    )

    # Save validated JSON snapshots
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    (PROCESSED_DIR / "top_gainers.json").write_text(
        top_gainers_resp.model_dump_json(indent=2), encoding="utf-8"
    )
    (PROCESSED_DIR / "intraday_bounds.json").write_text(
        intraday_bounds_resp.model_dump_json(indent=2), encoding="utf-8"
    )
    (PROCESSED_DIR / "horizon_picks.json").write_text(
        horizon_picks_resp.model_dump_json(indent=2), encoding="utf-8"
    )
    sector_regimes_payload = [
        SectorRegimeSnapshot(
            sector_name=row.us_theme,
            rs_20d=round(float(row.sector_rs_20d), 6),
            adx_14=round(float(np.clip(row.sector_adx_14, 0.0, 100.0)), 2),
            momentum_status=MomentumStatus(row.sector_status),
        ).model_dump()
        for row in latest_sec.sort_values("sector_rs_20d", ascending=False).itertuples(index=False)
    ]
    (PROCESSED_DIR / "sector_regimes.json").write_text(
        json.dumps(
            {
                "trade_date": trade_date_val.isoformat(),
                "feature_cutoff_utc": cutoff_utc_val.isoformat(),
                "regimes": sector_regimes_payload,
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    print("\n[Snapshots] Generated & validated with zero ValidationError:")
    print(f"  trade_date / cutoff   : {trade_date_val} / {cutoff_utc_val.isoformat()} (08:45 IST)")
    print(f"  top_gainers.json      : {len(top_gainers_resp.items)} ranked picks (Top 3: {[i.nse_ticker for i in top_gainers_resp.items[:3]]})")
    print(f"  intraday_bounds.json  : {len(intraday_bounds_resp.items)} stock quantile cards")
    print(
        f"  horizon_picks.json    : {len(intraday_picks)} INTRADAY | "
        f"{len(long_term_picks)} LONG_TERM | {len(swing_picks)} SWING"
    )


if __name__ == "__main__":
    try:
        run_pipeline()
    except Exception as exc:
        print(f"[features_and_train] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
