"""Pydantic v2 API response contracts for NSE-Pulse AI Phase 1.

Covers:
  - /api/catalysts
  - /api/top-gainers
  - /api/intraday-bounds
  - /api/horizon-picks

All timestamps are normalized to UTC with explicit IST/EST market-session tags,
all prediction endpoints enforce the strict 08:45 IST (03:15 UTC) feature cutoff
to prevent look-ahead bias, and intraday bounds enforce calibrated quantile
ordering on normalized (High-Open)/Open and (Low-Open)/Open targets.
"""

from __future__ import annotations

from datetime import date, datetime, timezone
from enum import Enum
from typing import Annotated, Literal, Optional
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator


def _ensure_utc_datetime(value: datetime) -> datetime:
    """Reject timezone-naive datetimes and normalize tz-aware values to UTC."""
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("Timestamp must be timezone-aware and normalized to UTC.")
    return value.astimezone(timezone.utc)


UtcDatetime = Annotated[datetime, AfterValidator(_ensure_utc_datetime)]


def validate_feature_cutoff_ist(trade_date: date, feature_cutoff_utc: datetime) -> None:
    """Enforce the strict 08:45 IST (03:15 UTC) feature cutoff for a trade date."""
    cutoff_limit_utc = datetime(
        trade_date.year,
        trade_date.month,
        trade_date.day,
        3,
        15,
        0,
        tzinfo=timezone.utc,
    )
    if feature_cutoff_utc > cutoff_limit_utc:
        raise ValueError(
            f"feature_cutoff_utc ({feature_cutoff_utc.isoformat()}) exceeds "
            f"strict 08:45 IST limit ({cutoff_limit_utc.isoformat()}) for {trade_date}."
        )


def _validate_price_bounds(pred_low: float, pred_high: float) -> None:
    """Ensure predicted low bound does not exceed predicted high bound."""
    if pred_low > pred_high:
        raise ValueError(f"pred_low ({pred_low}) must be <= pred_high ({pred_high}).")


class BaseSchema(BaseModel):
    """Shared Pydantic v2 base configuration supporting ORM/attribute mapping."""

    model_config = ConfigDict(from_attributes=True)


class MarketSessionTag(str, Enum):
    """Explicit IST/EST market-session tag paired with UTC timestamps."""

    US_PRE_MARKET = "US_PRE_MARKET"
    US_REGULAR = "US_REGULAR"
    US_AFTER_HOURS = "US_AFTER_HOURS"
    IST_PRE_OPEN = "IST_PRE_OPEN"
    IST_REGULAR = "IST_REGULAR"
    IST_POST_CLOSE = "IST_POST_CLOSE"
    WEEKEND_HOLIDAY = "WEEKEND_HOLIDAY"


class CatalystPolarity(str, Enum):
    """Sentiment and risk polarity classification for market catalysts."""

    BULLISH = "BULLISH"
    BEARISH = "BEARISH"
    LOSS_RISK = "LOSS_RISK"
    NEUTRAL = "NEUTRAL"


class CatalystType(str, Enum):
    """Categorization of news and macro catalysts."""

    EARNINGS = "EARNINGS"
    REGULATORY = "REGULATORY"
    FDA_APPROVAL = "FDA_APPROVAL"
    CONTRACT_WIN = "CONTRACT_WIN"
    MACRO_POLICY = "MACRO_POLICY"
    CYBER_INCIDENT = "CYBER_INCIDENT"
    SUPPLY_CHAIN = "SUPPLY_CHAIN"
    COMMODITY_SHOCK = "COMMODITY_SHOCK"
    M_AND_A = "M_AND_A"
    GUIDANCE = "GUIDANCE"
    OTHER = "OTHER"


class PredictionDirection(str, Enum):
    """Directional signal emitted by the forecasting model."""

    BULLISH = "BULLISH"
    BEARISH = "BEARISH"
    NEUTRAL = "NEUTRAL"


class HorizonLabel(str, Enum):
    """Investment horizon bucket for predicted signals."""

    INTRADAY = "INTRADAY"
    SWING = "SWING"
    LONG_TERM = "LONG_TERM"


class MomentumStatus(str, Enum):
    """Relative-rotation momentum regime for an NSE sector."""

    ACTIVE = "ACTIVE"
    FLAT_FILTERED = "FLAT_FILTERED"
    LEADING = "LEADING"
    IMPROVING = "IMPROVING"
    WEAKENING = "WEAKENING"
    LAGGING = "LAGGING"
    NEUTRAL = "NEUTRAL"


class TechTier(str, Enum):
    """Tech & Cybersecurity classification tier for NSE equities (Phase 8)."""

    CORE_CYBERSECURITY = "CORE_CYBERSECURITY"
    HYBRID_IT_CYBER = "HYBRID_IT_CYBER"
    NON_TECH = "NON_TECH"


class TradeSuggestion(str, Enum):
    """Actionable trade suggestion strictly gated by Under-₹500 Tech policy."""

    BUY = "BUY"
    SELL = "SELL"
    MONITOR_ONLY = "MONITOR_ONLY"


ACTIONABLE_TECH_TIERS: frozenset[TechTier] = frozenset(
    {TechTier.CORE_CYBERSECURITY, TechTier.HYBRID_IT_CYBER}
)
ACTIONABLE_MAX_PRICE_INR: float = 500.0


def is_tech_under_500(tech_tier: TechTier, last_price: float) -> bool:
    """Return True strictly when stock is Core Cyber / Hybrid IT+Cyber and < ₹500."""
    return tech_tier in ACTIONABLE_TECH_TIERS and last_price < ACTIONABLE_MAX_PRICE_INR


def resolve_trade_suggestion(
    tech_tier: TechTier,
    last_price: float,
    directional_bias: str | Enum,
) -> tuple[bool, TradeSuggestion]:
    """Compute (is_actionable_under_500, trade_suggestion) under Phase 8 policy."""
    actionable = is_tech_under_500(tech_tier, last_price)
    if not actionable:
        return False, TradeSuggestion.MONITOR_ONLY
    raw_bias = (
        directional_bias.value
        if isinstance(directional_bias, Enum)
        else str(directional_bias)
    )
    normalized_bias = raw_bias.strip().upper()
    if normalized_bias == "BULLISH":
        return True, TradeSuggestion.BUY
    if normalized_bias == "BEARISH":
        return True, TradeSuggestion.SELL
    return True, TradeSuggestion.MONITOR_ONLY


class Under500TechPolicyMixin(BaseSchema):
    """Strict Phase 8 guardrail: BUY/SELL permitted ONLY for Tech < ₹500."""

    tech_tier: TechTier
    last_price: float = Field(..., gt=0.0)
    is_actionable_under_500: bool
    trade_suggestion: TradeSuggestion

    @model_validator(mode="after")
    def validate_under_500_tech_policy(self) -> Under500TechPolicyMixin:
        expected_actionable = is_tech_under_500(self.tech_tier, self.last_price)
        if self.is_actionable_under_500 != expected_actionable:
            raise ValueError(
                f"is_actionable_under_500 ({self.is_actionable_under_500}) does not match "
                f"policy for tech_tier={self.tech_tier.value}, last_price={self.last_price:.2f} "
                f"(expected {expected_actionable})."
            )
        if not expected_actionable and self.trade_suggestion in (
            TradeSuggestion.BUY,
            TradeSuggestion.SELL,
        ):
            raise ValueError(
                f"Under-₹500 Tech Guardrail violation: tech_tier={self.tech_tier.value}, "
                f"last_price={self.last_price:.2f} cannot emit trade_suggestion="
                f"{self.trade_suggestion.value}; must be MONITOR_ONLY."
            )
        return self


# ---------------------------------------------------------------------------
# /api/catalysts
# ---------------------------------------------------------------------------


class AffectedTickerExposure(BaseSchema):
    """US-to-India equity exposure linked to a catalyst's affected theme."""

    nse_ticker: str = Field(..., min_length=1)
    company_name: str = Field(..., min_length=1)
    us_theme: str = Field(..., min_length=1)
    us_sector_etf: str = Field(..., min_length=1)
    tech_tier: TechTier = TechTier.NON_TECH
    us_revenue_weight: float = Field(..., ge=0.0, le=1.0)
    beta_to_us: float


class CatalystItem(BaseSchema):
    """Single deduplicated catalyst record with mapped NSE ticker exposures."""

    id: UUID
    source: str = Field(..., min_length=1)
    headline: str = Field(..., min_length=1)
    published_utc: UtcDatetime
    market_session_tag: MarketSessionTag
    catalyst_type: CatalystType
    polarity: CatalystPolarity
    affected_us_themes: list[str] = Field(default_factory=list)
    urgency_days: int = Field(..., ge=0)
    confidence: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    affected_tickers: list[AffectedTickerExposure] = Field(default_factory=list)
    source_url: Optional[str] = None
    dedup_cluster_id: Optional[UUID] = None


class CatalystsResponse(BaseSchema):
    """Response contract for /api/catalysts separating Bullish vs Bearish/Loss Risk."""

    as_of_utc: UtcDatetime
    market_session_tag: MarketSessionTag
    total_count: int = Field(..., ge=0)
    bullish_catalysts: list[CatalystItem]
    bearish_loss_risk_catalysts: list[CatalystItem]
    neutral_catalysts: list[CatalystItem] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_polarity_buckets_and_count(self) -> CatalystsResponse:
        for item in self.bullish_catalysts:
            if item.polarity != CatalystPolarity.BULLISH:
                raise ValueError(
                    f"bullish_catalysts cannot contain polarity {item.polarity.value}."
                )
        for item in self.bearish_loss_risk_catalysts:
            if item.polarity not in (
                CatalystPolarity.BEARISH,
                CatalystPolarity.LOSS_RISK,
            ):
                raise ValueError(
                    "bearish_loss_risk_catalysts may only contain BEARISH or "
                    f"LOSS_RISK polarity, got {item.polarity.value}."
                )
        for item in self.neutral_catalysts:
            if item.polarity != CatalystPolarity.NEUTRAL:
                raise ValueError(
                    f"neutral_catalysts cannot contain polarity {item.polarity.value}."
                )

        expected_total = (
            len(self.bullish_catalysts)
            + len(self.bearish_loss_risk_catalysts)
            + len(self.neutral_catalysts)
        )
        if self.total_count != expected_total:
            raise ValueError(
                f"total_count ({self.total_count}) must equal sum of catalyst "
                f"lists ({expected_total})."
            )
        return self


# ---------------------------------------------------------------------------
# /api/top-gainers
# ---------------------------------------------------------------------------


class SectorRegimeSnapshot(BaseSchema):
    """Sector relative-strength and trend-strength context for a trade date."""

    sector_name: str = Field(..., min_length=1)
    rs_20d: float
    adx_14: float = Field(..., ge=0.0, le=100.0)
    momentum_status: MomentumStatus


class SectorRegimeResponse(BaseSchema):
    """Response contract for /api/regime."""

    trade_date: date
    feature_cutoff_utc: UtcDatetime
    market_session_tag: MarketSessionTag = MarketSessionTag.IST_PRE_OPEN
    regimes: list[SectorRegimeSnapshot]

    @model_validator(mode="after")
    def validate_cutoff(self) -> SectorRegimeResponse:
        validate_feature_cutoff_ist(self.trade_date, self.feature_cutoff_utc)
        return self


class ModelDriver(BaseSchema):
    """Plain-English feature attribution explaining why the model ranked/sized a pick (Phase 10)."""

    label: str = Field(..., min_length=1)
    impact: Literal["POSITIVE", "NEGATIVE", "NEUTRAL"]
    detail: str = Field(..., min_length=1)
    weight: float = Field(..., ge=0.0, le=1.0)


class TopGainerItem(Under500TechPolicyMixin):
    """Single ranked candidate in the Next-Day Top Gainers Watchlist."""

    top_gainer_rank: int = Field(..., ge=1)
    nse_ticker: str = Field(..., min_length=1)
    company_name: str = Field(..., min_length=1)
    us_theme: str = Field(..., min_length=1)
    direction: PredictionDirection
    confidence: float = Field(..., ge=0.0, le=1.0)
    pred_low: float = Field(..., gt=0.0)
    pred_high: float = Field(..., gt=0.0)
    horizon_label: HorizonLabel
    catalyst_id: Optional[UUID] = None
    catalyst_headline: Optional[str] = None
    sector_regime: Optional[SectorRegimeSnapshot] = None
    model_drivers: list[ModelDriver] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_bounds(self) -> TopGainerItem:
        _validate_price_bounds(self.pred_low, self.pred_high)
        return self


class TopGainersResponse(BaseSchema):
    """Response contract for /api/top-gainers enforcing 08:45 IST cutoff."""

    trade_date: date
    feature_cutoff_utc: UtcDatetime
    market_session_tag: MarketSessionTag
    model_version: str = Field(..., min_length=1)
    items: list[TopGainerItem]

    @model_validator(mode="after")
    def validate_cutoff_and_ranks(self) -> TopGainersResponse:
        validate_feature_cutoff_ist(self.trade_date, self.feature_cutoff_utc)
        prev_rank = 0
        for item in self.items:
            if item.top_gainer_rank <= prev_rank:
                raise ValueError(
                    "items must have unique, strictly ascending top_gainer_rank values."
                )
            prev_rank = item.top_gainer_rank
        return self


# ---------------------------------------------------------------------------
# /api/intraday-bounds
# ---------------------------------------------------------------------------


class QuantileBounds(BaseSchema):
    """Calibrated quantile triplet (q10, q50, q90) on normalized return targets."""

    q10: float
    q50: float
    q90: float

    @model_validator(mode="after")
    def validate_monotonic(self) -> QuantileBounds:
        if not (self.q10 <= self.q50 <= self.q90):
            raise ValueError(
                f"Quantiles must be monotonic (q10 <= q50 <= q90), got "
                f"({self.q10}, {self.q50}, {self.q90})."
            )
        return self


class IntradayStockBoundsItem(Under500TechPolicyMixin):
    """Intraday High/Low quantile and price-band predictions for an NSE stock."""

    trade_date: date
    nse_ticker: str = Field(..., min_length=1)
    company_name: str = Field(..., min_length=1)
    reference_open_price: float = Field(..., gt=0.0)
    high_return_quantiles: QuantileBounds
    low_return_quantiles: QuantileBounds
    pred_low: float = Field(..., gt=0.0)
    pred_high: float = Field(..., gt=0.0)
    pred_low_q10: float = Field(..., gt=0.0)
    pred_high_q90: float = Field(..., gt=0.0)
    direction: PredictionDirection
    confidence: float = Field(..., ge=0.0, le=1.0)
    catalyst_id: Optional[UUID] = None
    model_drivers: list[ModelDriver] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_quantile_signs_and_prices(self) -> IntradayStockBoundsItem:
        if self.high_return_quantiles.q10 < 0.0:
            raise ValueError(
                "high_return_quantiles.q10 for (High-Open)/Open must be >= 0.0."
            )
        if self.low_return_quantiles.q90 > 0.0:
            raise ValueError(
                "low_return_quantiles.q90 for (Low-Open)/Open must be <= 0.0."
            )
        if not (
            self.pred_low_q10
            <= self.pred_low
            <= self.reference_open_price
            <= self.pred_high
            <= self.pred_high_q90
        ):
            raise ValueError(
                "Price bounds must satisfy pred_low_q10 <= pred_low <= "
                "reference_open_price <= pred_high <= pred_high_q90."
            )
        return self


class IntradayBoundsResponse(BaseSchema):
    """Response contract for /api/intraday-bounds enforcing 08:45 IST cutoff."""

    trade_date: date
    as_of_utc: UtcDatetime
    feature_cutoff_utc: UtcDatetime
    market_session_tag: MarketSessionTag
    items: list[IntradayStockBoundsItem]

    @model_validator(mode="after")
    def validate_cutoff(self) -> IntradayBoundsResponse:
        validate_feature_cutoff_ist(self.trade_date, self.feature_cutoff_utc)
        return self


# ---------------------------------------------------------------------------
# /api/horizon-picks
# ---------------------------------------------------------------------------


class HorizonPickItem(Under500TechPolicyMixin):
    """Single stock pick scoped to an investment horizon."""

    trade_date: date
    nse_ticker: str = Field(..., min_length=1)
    company_name: str = Field(..., min_length=1)
    us_theme: str = Field(..., min_length=1)
    horizon_label: HorizonLabel
    direction: PredictionDirection
    confidence: float = Field(..., ge=0.0, le=1.0)
    pred_low: float = Field(..., gt=0.0)
    pred_high: float = Field(..., gt=0.0)
    urgency_days: Optional[int] = Field(default=None, ge=0)
    catalyst_id: Optional[UUID] = None
    catalyst_headline: Optional[str] = None
    sector_regime: Optional[SectorRegimeSnapshot] = None

    @model_validator(mode="after")
    def validate_bounds(self) -> HorizonPickItem:
        _validate_price_bounds(self.pred_low, self.pred_high)
        return self


class HorizonPicksResponse(BaseSchema):
    """Response contract for /api/horizon-picks separating Intraday vs Long-Term."""

    trade_date: date
    as_of_utc: UtcDatetime
    feature_cutoff_utc: UtcDatetime
    market_session_tag: MarketSessionTag
    intraday_picks: list[HorizonPickItem]
    long_term_picks: list[HorizonPickItem]
    swing_picks: list[HorizonPickItem] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_cutoff_and_horizons(self) -> HorizonPicksResponse:
        validate_feature_cutoff_ist(self.trade_date, self.feature_cutoff_utc)
        bucket_rules = (
            ("intraday_picks", self.intraday_picks, HorizonLabel.INTRADAY),
            ("long_term_picks", self.long_term_picks, HorizonLabel.LONG_TERM),
            ("swing_picks", self.swing_picks, HorizonLabel.SWING),
        )
        for bucket_name, items, expected_horizon in bucket_rules:
            for item in items:
                if item.horizon_label != expected_horizon:
                    raise ValueError(
                        f"{bucket_name} may only contain {expected_horizon.value} "
                        f"items, got {item.horizon_label.value}."
                    )
        return self


# ---------------------------------------------------------------------------
# /api/upper-circuit (Phase 7)
# ---------------------------------------------------------------------------


class UpperCircuitWatchItem(Under500TechPolicyMixin):
    """Upper circuit proximity, pre-open bid gap, and intraday peak/low outlook."""

    nse_ticker: str = Field(..., min_length=1)
    company_name: str = Field(..., min_length=1)
    prev_close: float = Field(..., gt=0.0)
    opening_bid_price: float = Field(..., gt=0.0)
    opening_bid_gap_pct: float
    circuit_band_pct: Literal[5, 10, 20]
    upper_circuit_price: float = Field(..., gt=0.0)
    lower_circuit_price: float = Field(..., gt=0.0)
    distance_to_upper_circuit_pct: float
    near_upper_circuit: bool
    predicted_peak_price: float = Field(..., gt=0.0)
    predicted_low_price: float = Field(..., gt=0.0)
    next_day_upside_pct: float
    signal_note: str = Field(..., min_length=1)

    @model_validator(mode="after")
    def validate_circuit_and_predicted_bounds(self) -> UpperCircuitWatchItem:
        if self.lower_circuit_price >= self.upper_circuit_price:
            raise ValueError(
                f"lower_circuit_price ({self.lower_circuit_price}) must be < "
                f"upper_circuit_price ({self.upper_circuit_price})."
            )
        _validate_price_bounds(self.predicted_low_price, self.predicted_peak_price)
        return self


class UpperCircuitResponse(BaseSchema):
    """Response contract for /api/upper-circuit enforcing strict 08:45 IST cutoff."""

    trade_date: date
    feature_cutoff_utc: UtcDatetime
    market_session_tag: MarketSessionTag
    items: list[UpperCircuitWatchItem]

    @model_validator(mode="after")
    def validate_cutoff(self) -> UpperCircuitResponse:
        validate_feature_cutoff_ist(self.trade_date, self.feature_cutoff_utc)
        return self


# ---------------------------------------------------------------------------
# /api/live-candlesticks (Phase 7)
# ---------------------------------------------------------------------------


class CandlePoint(BaseSchema):
    """Single intraday OHLCV candle normalized to UTC."""

    timestamp_utc: UtcDatetime
    open: float = Field(..., gt=0.0)
    high: float = Field(..., gt=0.0)
    low: float = Field(..., gt=0.0)
    close: float = Field(..., gt=0.0)
    volume: float = Field(..., ge=0.0)

    @model_validator(mode="after")
    def validate_ohlc(self) -> CandlePoint:
        if self.low > self.high:
            raise ValueError(f"Candle low ({self.low}) must be <= high ({self.high}).")
        if self.low > self.open or self.low > self.close:
            raise ValueError("Candle low must be <= open and close.")
        if self.high < self.open or self.high < self.close:
            raise ValueError("Candle high must be >= open and close.")
        return self


class CandlestickSignalItem(Under500TechPolicyMixin):
    """Detected live intraday candlestick pattern signal with recent OHLCV history."""

    nse_ticker: str = Field(..., min_length=1)
    company_name: str = Field(..., min_length=1)
    timeframe: Literal["5m", "15m"]
    pattern_name: str = Field(..., min_length=1)
    pattern_bias: Literal["BULLISH", "BEARISH", "NEUTRAL"]
    confidence: float = Field(..., ge=0.0, le=1.0)
    detected_at_utc: UtcDatetime
    recent_candles: list[CandlePoint] = Field(..., min_length=1, max_length=20)


class LiveCandlesticksResponse(BaseSchema):
    """Response contract for /api/live-candlesticks."""

    generated_utc: UtcDatetime
    timeframe: Literal["5m", "15m"]
    supported_patterns: list[str]
    signals: list[CandlestickSignalItem]


# ---------------------------------------------------------------------------
# /api/accuracy-scorecard (Phase 10)
# ---------------------------------------------------------------------------


class StockAccuracyRecord(BaseSchema):
    """Single realized vs. predicted walk-forward accuracy receipt for an NSE ticker."""

    trade_date: date
    nse_ticker: str = Field(..., min_length=1)
    pred_low: float = Field(..., gt=0.0)
    pred_high: float = Field(..., gt=0.0)
    actual_low: float = Field(..., gt=0.0)
    actual_high: float = Field(..., gt=0.0)
    actual_close: float = Field(..., gt=0.0)
    band_hit: bool
    direction_correct: bool

    @model_validator(mode="after")
    def validate_pred_and_actual_bounds(self) -> StockAccuracyRecord:
        _validate_price_bounds(self.pred_low, self.pred_high)
        if self.actual_low > self.actual_high:
            raise ValueError(
                f"actual_low ({self.actual_low}) must be <= actual_high ({self.actual_high})."
            )
        return self


class AccuracyScorecardResponse(BaseSchema):
    """Response contract for /api/accuracy-scorecard (rolling 30-day verified model receipts)."""

    evaluated_days: int = Field(..., ge=0)
    rolling_window_days: int = Field(..., ge=1)
    high_band_coverage_pct: float = Field(..., ge=0.0, le=100.0)
    low_band_coverage_pct: float = Field(..., ge=0.0, le=100.0)
    top5_precision_pct: float = Field(..., ge=0.0, le=100.0)
    directional_hit_rate_pct: float = Field(..., ge=0.0, le=100.0)
    recent_receipts: list[StockAccuracyRecord] = Field(default_factory=list, max_length=20)
