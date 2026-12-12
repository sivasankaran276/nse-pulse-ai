-- NSE-Pulse AI — Neon PostgreSQL Schema (Phase 1)
-- Guardrails:
--   * All timestamps stored as UTC (TIMESTAMPTZ) with explicit IST/EST market-session tags.
--   * pgvector extension enabled for news catalyst deduplication (vector(768)).
--   * Strict 08:45 IST (03:15 UTC) feature cutoff enforced via immutable epoch arithmetic.
--   * Intraday High/Low predictions track calibrated quantile bounds (q10, q50, q90)
--     on normalized (High-Open)/Open and (Low-Open)/Open targets.

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. US-to-India Thematic Exposure Mapping
CREATE TABLE IF NOT EXISTS us_india_exposure_map (
    us_theme TEXT NOT NULL,
    us_sector_etf TEXT NOT NULL,
    nse_ticker TEXT NOT NULL,
    company_name TEXT NOT NULL,
    tech_tier TEXT NOT NULL DEFAULT 'NON_TECH' CHECK (
        tech_tier IN ('CORE_CYBERSECURITY', 'HYBRID_IT_CYBER', 'NON_TECH')
    ),
    us_revenue_weight NUMERIC(5, 4) NOT NULL CHECK (us_revenue_weight >= 0 AND us_revenue_weight <= 1),
    beta_to_us NUMERIC(6, 4) NOT NULL,
    created_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (us_theme, nse_ticker)
);

ALTER TABLE us_india_exposure_map
    ADD COLUMN IF NOT EXISTS tech_tier TEXT NOT NULL DEFAULT 'NON_TECH';

CREATE INDEX IF NOT EXISTS idx_exposure_nse_ticker
    ON us_india_exposure_map (nse_ticker);

CREATE INDEX IF NOT EXISTS idx_exposure_us_theme
    ON us_india_exposure_map (us_theme);

-- 2. News & Macro Catalysts (with 768-d pgvector deduplication embeddings)
CREATE TABLE IF NOT EXISTS catalysts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source TEXT NOT NULL,
    headline TEXT NOT NULL,
    published_utc TIMESTAMPTZ NOT NULL,
    catalyst_type TEXT NOT NULL CHECK (
        catalyst_type IN (
            'EARNINGS',
            'REGULATORY',
            'FDA_APPROVAL',
            'CONTRACT_WIN',
            'MACRO_POLICY',
            'CYBER_INCIDENT',
            'SUPPLY_CHAIN',
            'COMMODITY_SHOCK',
            'M_AND_A',
            'GUIDANCE',
            'OTHER'
        )
    ),
    polarity TEXT NOT NULL CHECK (
        polarity IN ('BULLISH', 'BEARISH', 'LOSS_RISK', 'NEUTRAL')
    ),
    affected_us_themes TEXT[] NOT NULL DEFAULT '{}',
    urgency_days INTEGER NOT NULL CHECK (urgency_days >= 0),
    embedding vector(768),
    market_session_tag TEXT NOT NULL CHECK (
        market_session_tag IN (
            'US_PRE_MARKET',
            'US_REGULAR',
            'US_AFTER_HOURS',
            'IST_PRE_OPEN',
            'IST_REGULAR',
            'IST_POST_CLOSE',
            'WEEKEND_HOLIDAY'
        )
    ),
    source_url TEXT,
    dedup_cluster_id UUID,
    ingested_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_catalysts_published_utc
    ON catalysts (published_utc DESC);

CREATE INDEX IF NOT EXISTS idx_catalysts_polarity_published
    ON catalysts (polarity, published_utc DESC);

CREATE INDEX IF NOT EXISTS idx_catalysts_themes_gin
    ON catalysts USING GIN (affected_us_themes);

CREATE INDEX IF NOT EXISTS idx_catalysts_embedding_hnsw
    ON catalysts USING hnsw (embedding vector_cosine_ops);

-- 3. Daily Sector Momentum & Regime Tracking
CREATE TABLE IF NOT EXISTS sector_regimes (
    trade_date DATE NOT NULL,
    sector_name TEXT NOT NULL,
    rs_20d NUMERIC(8, 4) NOT NULL,
    adx_14 NUMERIC(6, 2) NOT NULL CHECK (adx_14 >= 0 AND adx_14 <= 100),
    momentum_status TEXT NOT NULL CHECK (
        momentum_status IN (
            'ACTIVE',
            'FLAT_FILTERED',
            'LEADING',
            'IMPROVING',
            'WEAKENING',
            'LAGGING',
            'NEUTRAL'
        )
    ),
    as_of_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    market_session_tag TEXT NOT NULL DEFAULT 'IST_PRE_OPEN' CHECK (
        market_session_tag IN (
            'US_PRE_MARKET',
            'US_REGULAR',
            'US_AFTER_HOURS',
            'IST_PRE_OPEN',
            'IST_REGULAR',
            'IST_POST_CLOSE',
            'WEEKEND_HOLIDAY'
        )
    ),
    PRIMARY KEY (trade_date, sector_name)
);

CREATE INDEX IF NOT EXISTS idx_sector_regimes_date
    ON sector_regimes (trade_date DESC);

-- 4. Daily Model Predictions & Calibrated Intraday Range Bounds
CREATE TABLE IF NOT EXISTS daily_predictions (
    trade_date DATE NOT NULL,
    nse_ticker TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('BULLISH', 'BEARISH', 'NEUTRAL')),
    confidence NUMERIC(5, 4) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
    top_gainer_rank INTEGER CHECK (top_gainer_rank IS NULL OR top_gainer_rank >= 1),
    pred_low NUMERIC(12, 4) NOT NULL CHECK (pred_low > 0),
    pred_high NUMERIC(12, 4) NOT NULL CHECK (pred_high > 0),
    horizon_label TEXT NOT NULL CHECK (
        horizon_label IN ('INTRADAY', 'SWING', 'LONG_TERM')
    ),
    catalyst_id UUID REFERENCES catalysts(id) ON DELETE SET NULL,
    feature_cutoff_utc TIMESTAMPTZ NOT NULL,
    market_session_tag TEXT NOT NULL DEFAULT 'IST_PRE_OPEN' CHECK (
        market_session_tag IN (
            'US_PRE_MARKET',
            'US_REGULAR',
            'US_AFTER_HOURS',
            'IST_PRE_OPEN',
            'IST_REGULAR',
            'IST_POST_CLOSE',
            'WEEKEND_HOLIDAY'
        )
    ),
    reference_open_price NUMERIC(12, 4) CHECK (
        reference_open_price IS NULL OR reference_open_price > 0
    ),
    high_return_q10 NUMERIC(8, 6),
    high_return_q50 NUMERIC(8, 6),
    high_return_q90 NUMERIC(8, 6),
    low_return_q10 NUMERIC(8, 6),
    low_return_q50 NUMERIC(8, 6),
    low_return_q90 NUMERIC(8, 6),
    model_version TEXT NOT NULL DEFAULT 'v0.1',
    created_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (trade_date, nse_ticker, horizon_label),
    CONSTRAINT chk_pred_low_le_high CHECK (pred_low <= pred_high),
    -- 08:45 IST == 03:15 UTC (IST = UTC+05:30). Immutable epoch arithmetic required for CHECK.
    CONSTRAINT chk_feature_cutoff_0845_ist CHECK (
        (feature_cutoff_utc - TIMESTAMPTZ '1970-01-01 00:00:00+00')
        <= ((trade_date - DATE '1970-01-01') * INTERVAL '1 day' + INTERVAL '3 hours 15 minutes')
    ),
    CONSTRAINT chk_high_quantiles_monotonic CHECK (
        (high_return_q10 IS NULL AND high_return_q50 IS NULL AND high_return_q90 IS NULL)
        OR (
            high_return_q10 >= 0
            AND high_return_q10 <= high_return_q50
            AND high_return_q50 <= high_return_q90
        )
    ),
    CONSTRAINT chk_low_quantiles_monotonic CHECK (
        (low_return_q10 IS NULL AND low_return_q50 IS NULL AND low_return_q90 IS NULL)
        OR (
            low_return_q10 <= low_return_q50
            AND low_return_q50 <= low_return_q90
            AND low_return_q90 <= 0
        )
    )
);

CREATE INDEX IF NOT EXISTS idx_daily_predictions_gainers
    ON daily_predictions (trade_date DESC, top_gainer_rank ASC)
    WHERE top_gainer_rank IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_daily_predictions_horizon
    ON daily_predictions (trade_date DESC, horizon_label, confidence DESC);

CREATE INDEX IF NOT EXISTS idx_daily_predictions_catalyst
    ON daily_predictions (catalyst_id);

-- 5. Pre-Validated API Response Snapshots (Zero-Drift Serverless Next.js Reads)
CREATE TABLE IF NOT EXISTS api_snapshots (
    endpoint TEXT PRIMARY KEY,
    trade_date DATE NOT NULL,
    feature_cutoff_utc TIMESTAMPTZ NOT NULL,
    payload JSONB NOT NULL,
    updated_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_api_snapshots_cutoff_0845_ist CHECK (
        (feature_cutoff_utc - TIMESTAMPTZ '1970-01-01 00:00:00+00')
        <= ((trade_date - DATE '1970-01-01') * INTERVAL '1 day' + INTERVAL '3 hours 15 minutes')
    )
);

CREATE INDEX IF NOT EXISTS idx_api_snapshots_trade_date
    ON api_snapshots (trade_date DESC);

-- 6. Upper Circuit & Pre-Open Bid Watchlist (Phase 7 + Phase 8 Policy)
CREATE TABLE IF NOT EXISTS upper_circuit_watch (
    trade_date DATE NOT NULL,
    nse_ticker TEXT NOT NULL,
    company_name TEXT NOT NULL,
    tech_tier TEXT NOT NULL DEFAULT 'NON_TECH' CHECK (
        tech_tier IN ('CORE_CYBERSECURITY', 'HYBRID_IT_CYBER', 'NON_TECH')
    ),
    last_price NUMERIC(12, 4) NOT NULL DEFAULT 1.0 CHECK (last_price > 0),
    is_actionable_under_500 BOOLEAN NOT NULL DEFAULT FALSE,
    trade_suggestion TEXT NOT NULL DEFAULT 'MONITOR_ONLY' CHECK (
        trade_suggestion IN ('BUY', 'SELL', 'MONITOR_ONLY')
    ),
    prev_close NUMERIC(12, 4) NOT NULL CHECK (prev_close > 0),
    opening_bid_price NUMERIC(12, 4) NOT NULL CHECK (opening_bid_price > 0),
    opening_bid_gap_pct NUMERIC(8, 4) NOT NULL,
    circuit_band_pct INTEGER NOT NULL CHECK (circuit_band_pct IN (5, 10, 20)),
    upper_circuit_price NUMERIC(12, 4) NOT NULL CHECK (upper_circuit_price > 0),
    lower_circuit_price NUMERIC(12, 4) NOT NULL CHECK (lower_circuit_price > 0),
    distance_to_upper_circuit_pct NUMERIC(8, 4) NOT NULL,
    near_upper_circuit BOOLEAN NOT NULL DEFAULT FALSE,
    predicted_peak_price NUMERIC(12, 4) NOT NULL CHECK (predicted_peak_price > 0),
    predicted_low_price NUMERIC(12, 4) NOT NULL CHECK (predicted_low_price > 0),
    next_day_upside_pct NUMERIC(8, 4) NOT NULL,
    signal_note TEXT NOT NULL,
    feature_cutoff_utc TIMESTAMPTZ NOT NULL,
    market_session_tag TEXT NOT NULL DEFAULT 'IST_PRE_OPEN' CHECK (
        market_session_tag IN (
            'US_PRE_MARKET',
            'US_REGULAR',
            'US_AFTER_HOURS',
            'IST_PRE_OPEN',
            'IST_REGULAR',
            'IST_POST_CLOSE',
            'WEEKEND_HOLIDAY'
        )
    ),
    updated_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (trade_date, nse_ticker),
    CONSTRAINT chk_uc_band_order CHECK (lower_circuit_price < upper_circuit_price),
    CONSTRAINT chk_uc_pred_order CHECK (predicted_low_price <= predicted_peak_price),
    CONSTRAINT chk_uc_cutoff_0845_ist CHECK (
        (feature_cutoff_utc - TIMESTAMPTZ '1970-01-01 00:00:00+00')
        <= ((trade_date - DATE '1970-01-01') * INTERVAL '1 day' + INTERVAL '3 hours 15 minutes')
    )
);

CREATE INDEX IF NOT EXISTS idx_upper_circuit_watch_near
    ON upper_circuit_watch (trade_date DESC, near_upper_circuit DESC, distance_to_upper_circuit_pct ASC);

ALTER TABLE upper_circuit_watch
    ADD COLUMN IF NOT EXISTS tech_tier TEXT NOT NULL DEFAULT 'NON_TECH',
    ADD COLUMN IF NOT EXISTS last_price NUMERIC(12, 4) NOT NULL DEFAULT 1.0,
    ADD COLUMN IF NOT EXISTS is_actionable_under_500 BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS trade_suggestion TEXT NOT NULL DEFAULT 'MONITOR_ONLY';

-- 7. Live Intraday Candlestick Pattern Signals (Phase 7 + Phase 8 Policy)
CREATE TABLE IF NOT EXISTS candlestick_signals (
    nse_ticker TEXT NOT NULL,
    company_name TEXT NOT NULL,
    tech_tier TEXT NOT NULL DEFAULT 'NON_TECH' CHECK (
        tech_tier IN ('CORE_CYBERSECURITY', 'HYBRID_IT_CYBER', 'NON_TECH')
    ),
    timeframe TEXT NOT NULL CHECK (timeframe IN ('5m', '15m')),
    last_price NUMERIC(12, 4) NOT NULL CHECK (last_price > 0),
    is_actionable_under_500 BOOLEAN NOT NULL DEFAULT FALSE,
    trade_suggestion TEXT NOT NULL DEFAULT 'MONITOR_ONLY' CHECK (
        trade_suggestion IN ('BUY', 'SELL', 'MONITOR_ONLY')
    ),
    pattern_name TEXT NOT NULL,
    pattern_bias TEXT NOT NULL CHECK (pattern_bias IN ('BULLISH', 'BEARISH', 'NEUTRAL')),
    confidence NUMERIC(5, 4) NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
    detected_at_utc TIMESTAMPTZ NOT NULL,
    recent_candles JSONB NOT NULL,
    generated_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (nse_ticker, timeframe, pattern_name, detected_at_utc)
);

ALTER TABLE candlestick_signals
    ADD COLUMN IF NOT EXISTS tech_tier TEXT NOT NULL DEFAULT 'NON_TECH',
    ADD COLUMN IF NOT EXISTS is_actionable_under_500 BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS trade_suggestion TEXT NOT NULL DEFAULT 'MONITOR_ONLY';

CREATE INDEX IF NOT EXISTS idx_candlestick_signals_detected
    ON candlestick_signals (timeframe, detected_at_utc DESC, confidence DESC);

-- 8. Verified Model Accuracy Receipts (Phase 10)
CREATE TABLE IF NOT EXISTS model_accuracy_receipts (
    trade_date DATE NOT NULL,
    nse_ticker TEXT NOT NULL,
    pred_low NUMERIC(12, 4) NOT NULL CHECK (pred_low > 0),
    pred_high NUMERIC(12, 4) NOT NULL CHECK (pred_high > 0),
    actual_low NUMERIC(12, 4) NOT NULL CHECK (actual_low > 0),
    actual_high NUMERIC(12, 4) NOT NULL CHECK (actual_high > 0),
    actual_close NUMERIC(12, 4) NOT NULL CHECK (actual_close > 0),
    band_hit BOOLEAN NOT NULL,
    direction_correct BOOLEAN NOT NULL,
    audited_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (trade_date, nse_ticker),
    CONSTRAINT chk_mar_pred_bounds CHECK (pred_low <= pred_high),
    CONSTRAINT chk_mar_actual_bounds CHECK (actual_low <= actual_high)
);

CREATE INDEX IF NOT EXISTS idx_model_accuracy_receipts_date
    ON model_accuracy_receipts (trade_date DESC, nse_ticker);

-- 9. Paper Trading Ledger (Phase 11)
CREATE TABLE IF NOT EXISTS paper_trades (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nse_ticker TEXT NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
    tech_tier TEXT NOT NULL,
    entry_price NUMERIC NOT NULL,
    quantity INT NOT NULL CHECK (quantity > 0),
    stop_loss NUMERIC,
    target_price NUMERIC,
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
    exit_price NUMERIC,
    opened_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    closed_utc TIMESTAMPTZ,
    notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_paper_trades_status_opened
    ON paper_trades (status, opened_utc DESC);

CREATE INDEX IF NOT EXISTS idx_paper_trades_ticker
    ON paper_trades (nse_ticker);

-- 10. Sent Telegram Alerts Deduplication Log (Phase 12)
CREATE TABLE IF NOT EXISTS sent_telegram_alerts (
    alert_hash TEXT PRIMARY KEY,
    trade_date DATE NOT NULL,
    alert_type TEXT NOT NULL,
    nse_ticker TEXT NOT NULL,
    summary TEXT NOT NULL,
    sent_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sent_telegram_alerts_date_type
    ON sent_telegram_alerts (trade_date DESC, alert_type);
