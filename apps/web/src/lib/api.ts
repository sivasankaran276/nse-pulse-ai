export type MarketSessionTag =
  | "US_PRE_MARKET"
  | "US_REGULAR"
  | "US_AFTER_HOURS"
  | "IST_PRE_OPEN"
  | "IST_REGULAR"
  | "IST_POST_CLOSE"
  | "WEEKEND_HOLIDAY";

export type CatalystPolarity = "BULLISH" | "BEARISH" | "LOSS_RISK" | "NEUTRAL";

export type CatalystType =
  | "EARNINGS"
  | "REGULATORY"
  | "FDA_APPROVAL"
  | "CONTRACT_WIN"
  | "MACRO_POLICY"
  | "CYBER_INCIDENT"
  | "SUPPLY_CHAIN"
  | "COMMODITY_SHOCK"
  | "M_AND_A"
  | "GUIDANCE"
  | "OTHER";

export type PredictionDirection = "BULLISH" | "BEARISH" | "NEUTRAL";

export type HorizonLabel = "INTRADAY" | "SWING" | "LONG_TERM";

export type MomentumStatus =
  | "ACTIVE"
  | "FLAT_FILTERED"
  | "LEADING"
  | "IMPROVING"
  | "WEAKENING"
  | "LAGGING"
  | "NEUTRAL";

export type TechTier = "CORE_CYBERSECURITY" | "HYBRID_IT_CYBER" | "NON_TECH";

export type TradeSuggestion = "BUY" | "SELL" | "MONITOR_ONLY";

export type TierFilter = "ALL_TECH" | "CORE_CYBERSECURITY" | "HYBRID_IT_CYBER";

export interface Under500TechPolicyFields {
  tech_tier: TechTier;
  last_price: number;
  is_actionable_under_500: boolean;
  trade_suggestion: TradeSuggestion;
}

export function isActionableTechUnder500(
  item: Pick<Under500TechPolicyFields, "tech_tier" | "last_price" | "is_actionable_under_500">
): boolean {
  return (
    item.is_actionable_under_500 &&
    item.tech_tier !== "NON_TECH" &&
    item.last_price < 500
  );
}

export function matchesPolicyFilter(
  item: Pick<Under500TechPolicyFields, "tech_tier" | "last_price" | "is_actionable_under_500">,
  actionableOnly: boolean,
  tierFilter: TierFilter
): boolean {
  if (actionableOnly && !isActionableTechUnder500(item)) {
    return false;
  }
  if (tierFilter === "CORE_CYBERSECURITY") {
    return item.tech_tier === "CORE_CYBERSECURITY";
  }
  if (tierFilter === "HYBRID_IT_CYBER") {
    return item.tech_tier === "HYBRID_IT_CYBER";
  }
  // When actionableOnly is ON, ALL_TECH shows Core Cyber + Hybrid IT+Cyber (< ₹500).
  // When actionableOnly is OFF, ALL_TECH shows all tracked equities (incl. >= ₹500 and Non-Tech as Monitor Only).
  return true;
}

export interface AffectedTickerExposure {
  nse_ticker: string;
  company_name: string;
  us_theme: string;
  us_sector_etf: string;
  tech_tier?: TechTier;
  us_revenue_weight: number;
  beta_to_us: number;
}

export interface CatalystItem {
  id: string;
  source: string;
  headline: string;
  published_utc: string;
  market_session_tag: MarketSessionTag;
  catalyst_type: CatalystType;
  polarity: CatalystPolarity;
  affected_us_themes: string[];
  urgency_days: number;
  confidence: number | null;
  affected_tickers: AffectedTickerExposure[];
  source_url: string | null;
  dedup_cluster_id: string | null;
}

export interface CatalystsResponse {
  as_of_utc: string;
  market_session_tag: MarketSessionTag;
  total_count: number;
  bullish_catalysts: CatalystItem[];
  bearish_loss_risk_catalysts: CatalystItem[];
  neutral_catalysts: CatalystItem[];
}

export interface SectorRegimeSnapshot {
  sector_name: string;
  rs_20d: number;
  adx_14: number;
  momentum_status: MomentumStatus;
}

export interface SectorRegimeResponse {
  trade_date: string;
  feature_cutoff_utc: string;
  market_session_tag: MarketSessionTag;
  regimes: SectorRegimeSnapshot[];
}

export type DriverImpact = "POSITIVE" | "NEGATIVE" | "NEUTRAL";

export interface ModelDriver {
  label: string;
  impact: DriverImpact;
  detail: string;
  weight: number;
}

export interface TopGainerItem extends Under500TechPolicyFields {
  top_gainer_rank: number;
  nse_ticker: string;
  company_name: string;
  us_theme: string;
  direction: PredictionDirection;
  confidence: number;
  pred_low: number;
  pred_high: number;
  horizon_label: HorizonLabel;
  catalyst_id: string | null;
  catalyst_headline: string | null;
  sector_regime: SectorRegimeSnapshot | null;
  model_drivers?: ModelDriver[];
}

export interface TopGainersResponse {
  trade_date: string;
  feature_cutoff_utc: string;
  market_session_tag: MarketSessionTag;
  model_version: string;
  items: TopGainerItem[];
}

export interface QuantileBounds {
  q10: number;
  q50: number;
  q90: number;
}

export interface IntradayStockBoundsItem extends Under500TechPolicyFields {
  trade_date: string;
  nse_ticker: string;
  company_name: string;
  reference_open_price: number;
  high_return_quantiles: QuantileBounds;
  low_return_quantiles: QuantileBounds;
  pred_low: number;
  pred_high: number;
  pred_low_q10: number;
  pred_high_q90: number;
  direction: PredictionDirection;
  confidence: number;
  catalyst_id: string | null;
  model_drivers?: ModelDriver[];
}

export interface IntradayBoundsResponse {
  trade_date: string;
  as_of_utc: string;
  feature_cutoff_utc: string;
  market_session_tag: MarketSessionTag;
  items: IntradayStockBoundsItem[];
}

export interface HorizonPickItem extends Under500TechPolicyFields {
  trade_date: string;
  nse_ticker: string;
  company_name: string;
  us_theme: string;
  horizon_label: HorizonLabel;
  direction: PredictionDirection;
  confidence: number;
  pred_low: number;
  pred_high: number;
  urgency_days: number | null;
  catalyst_id: string | null;
  catalyst_headline: string | null;
  sector_regime: SectorRegimeSnapshot | null;
}

export interface HorizonPicksResponse {
  trade_date: string;
  as_of_utc: string;
  feature_cutoff_utc: string;
  market_session_tag: MarketSessionTag;
  intraday_picks: HorizonPickItem[];
  long_term_picks: HorizonPickItem[];
  swing_picks: HorizonPickItem[];
}

export type CircuitBandPct = 5 | 10 | 20;

export interface UpperCircuitWatchItem extends Under500TechPolicyFields {
  nse_ticker: string;
  company_name: string;
  prev_close: number;
  opening_bid_price: number;
  opening_bid_gap_pct: number;
  circuit_band_pct: CircuitBandPct;
  upper_circuit_price: number;
  lower_circuit_price: number;
  distance_to_upper_circuit_pct: number;
  near_upper_circuit: boolean;
  predicted_peak_price: number;
  predicted_low_price: number;
  next_day_upside_pct: number;
  signal_note: string;
}

export interface UpperCircuitResponse {
  trade_date: string;
  feature_cutoff_utc: string;
  market_session_tag: MarketSessionTag;
  items: UpperCircuitWatchItem[];
}

export type CandlestickTimeframe = "5m" | "15m";
export type PatternBias = "BULLISH" | "BEARISH" | "NEUTRAL";

export interface CandlePoint {
  timestamp_utc: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CandlestickSignalItem extends Under500TechPolicyFields {
  nse_ticker: string;
  company_name: string;
  timeframe: CandlestickTimeframe;
  pattern_name: string;
  pattern_bias: PatternBias;
  confidence: number;
  detected_at_utc: string;
  recent_candles: CandlePoint[];
}

export interface LiveCandlesticksResponse {
  generated_utc: string;
  timeframe: CandlestickTimeframe;
  supported_patterns: string[];
  signals: CandlestickSignalItem[];
}

export interface StockAccuracyRecord {
  trade_date: string;
  nse_ticker: string;
  pred_low: number;
  pred_high: number;
  actual_low: number;
  actual_high: number;
  actual_close: number;
  band_hit: boolean;
  direction_correct: boolean;
}

export interface AccuracyScorecardResponse {
  evaluated_days: number;
  rolling_window_days: number;
  high_band_coverage_pct: number;
  low_band_coverage_pct: number;
  top5_precision_pct: number;
  directional_hit_rate_pct: number;
  recent_receipts: StockAccuracyRecord[];
}

export interface HealthResponse {
  status: "ok" | "degraded";
  server_utc: string;
  processed_dir: string;
  snapshots: Record<string, boolean>;
}

export type PaperTradeSide = "BUY" | "SELL";
export type PaperTradeStatus = "OPEN" | "CLOSED";
export type PaperTradeStorageMode = "neon" | "local_fallback";

export interface PaperTrade {
  id: string;
  nse_ticker: string;
  side: PaperTradeSide;
  tech_tier: TechTier;
  entry_price: number;
  quantity: number;
  stop_loss: number | null;
  target_price: number | null;
  status: PaperTradeStatus;
  exit_price: number | null;
  opened_utc: string;
  closed_utc: string | null;
  notes: string | null;
}

export interface CreatePaperTradeInput {
  nse_ticker: string;
  side: PaperTradeSide;
  tech_tier?: TechTier;
  entry_price: number;
  quantity: number;
  stop_loss?: number | null;
  target_price?: number | null;
  notes?: string | null;
}

export interface ClosePaperTradeInput {
  id: string;
  exit_price: number;
  notes?: string | null;
}

export interface PaperTradesListResponse {
  trades: PaperTrade[];
  storage: PaperTradeStorageMode;
  fallback: boolean;
  detail?: string;
}

export interface PaperTradeMutationResponse {
  trade: PaperTrade | null;
  storage: PaperTradeStorageMode;
  fallback: boolean;
  detail?: string;
}

export interface AskResponse {
  answer: string;
  mode: "gemini-2.5-flash" | "deterministic";
  cited_tickers: string[];
  trade_date: string | null;
  generated_utc: string;
}

export interface DashboardPayload {
  regime: SectorRegimeResponse;
  catalysts: CatalystsResponse;
  topGainers: TopGainersResponse;
  intradayBounds: IntradayBoundsResponse;
  horizonPicks: HorizonPicksResponse;
  upperCircuit: UpperCircuitResponse;
  liveCandlesticks: LiveCandlesticksResponse;
  accuracyScorecard: AccuracyScorecardResponse;
}

export function getApiBaseUrl(): string {
  const raw = (process.env.NEXT_PUBLIC_API_URL ?? "").trim();
  return raw.replace(/\/+$/, "");
}

async function fetchJson<T>(path: string): Promise<T> {
  const url = `${getApiBaseUrl()}${path}`;
  const res = await fetch(url, {
    cache: "no-store",
    headers: {
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      // Keep statusText if body is not JSON
    }
    throw new Error(`API ${path} failed (${res.status}): ${detail}`);
  }
  return (await res.json()) as T;
}

export function fetchHealth(): Promise<HealthResponse> {
  return fetchJson<HealthResponse>("/health");
}

export function fetchRegime(): Promise<SectorRegimeResponse> {
  return fetchJson<SectorRegimeResponse>("/api/regime");
}

export function fetchCatalysts(): Promise<CatalystsResponse> {
  return fetchJson<CatalystsResponse>("/api/catalysts");
}

export function fetchTopGainers(): Promise<TopGainersResponse> {
  return fetchJson<TopGainersResponse>("/api/top-gainers");
}

export function fetchIntradayBounds(): Promise<IntradayBoundsResponse> {
  return fetchJson<IntradayBoundsResponse>("/api/intraday-bounds");
}

export function fetchHorizonPicks(): Promise<HorizonPicksResponse> {
  return fetchJson<HorizonPicksResponse>("/api/horizon-picks");
}

export function fetchUpperCircuit(): Promise<UpperCircuitResponse> {
  return fetchJson<UpperCircuitResponse>("/api/upper-circuit");
}

export function fetchLiveCandlesticks(
  timeframe?: CandlestickTimeframe
): Promise<LiveCandlesticksResponse> {
  const qs = timeframe ? `?timeframe=${timeframe}` : "";
  return fetchJson<LiveCandlesticksResponse>(`/api/live-candlesticks${qs}`);
}

export function fetchAccuracyScorecard(): Promise<AccuracyScorecardResponse> {
  return fetchJson<AccuracyScorecardResponse>("/api/accuracy-scorecard");
}

export async function fetchPaperTrades(): Promise<PaperTradesListResponse> {
  return fetchJson<PaperTradesListResponse>("/api/paper-trades");
}

export async function createPaperTrade(
  input: CreatePaperTradeInput
): Promise<PaperTradeMutationResponse> {
  const res = await fetch(`${getApiBaseUrl()}/api/paper-trades`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(input),
  });
  const body = (await res.json().catch(() => ({}))) as PaperTradeMutationResponse & {
    detail?: string;
  };
  if (!res.ok) {
    throw new Error(
      body.detail || `Failed to create paper trade (${res.status})`
    );
  }
  return body;
}

export async function closePaperTrade(
  input: ClosePaperTradeInput
): Promise<PaperTradeMutationResponse> {
  const res = await fetch(`${getApiBaseUrl()}/api/paper-trades`, {
    method: "PATCH",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(input),
  });
  const body = (await res.json().catch(() => ({}))) as PaperTradeMutationResponse & {
    detail?: string;
  };
  if (!res.ok) {
    throw new Error(
      body.detail || `Failed to close paper trade (${res.status})`
    );
  }
  return body;
}

export async function askNsePulse(question: string): Promise<AskResponse> {
  const res = await fetch(`${getApiBaseUrl()}/api/ask`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ question }),
  });
  const body = (await res.json().catch(() => ({}))) as AskResponse & {
    detail?: string;
  };
  if (!res.ok) {
    throw new Error(body.detail || `Ask NSE-Pulse failed (${res.status})`);
  }
  return body;
}

export async function fetchDashboardData(): Promise<DashboardPayload> {
  const [
    regime,
    catalysts,
    topGainers,
    intradayBounds,
    horizonPicks,
    upperCircuit,
    liveCandlesticks,
    accuracyScorecard,
  ] = await Promise.all([
    fetchRegime(),
    fetchCatalysts(),
    fetchTopGainers(),
    fetchIntradayBounds(),
    fetchHorizonPicks(),
    fetchUpperCircuit(),
    fetchLiveCandlesticks(),
    fetchAccuracyScorecard(),
  ]);
  return {
    regime,
    catalysts,
    topGainers,
    intradayBounds,
    horizonPicks,
    upperCircuit,
    liveCandlesticks,
    accuracyScorecard,
  };
}

export function formatInr(value: number): string {
  return `₹${value.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatSignedPct(decimalValue: number, digits = 2): string {
  const pct = decimalValue * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(digits)}%`;
}

export function formatPct(decimalValue: number, digits = 1): string {
  return `${(decimalValue * 100).toFixed(digits)}%`;
}

export function formatSignedPctPoints(pctPoints: number, digits = 2): string {
  const sign = pctPoints > 0 ? "+" : "";
  return `${sign}${pctPoints.toFixed(digits)}%`;
}

export function formatIstTime(isoUtc: string): string {
  const dt = new Date(isoUtc);
  if (Number.isNaN(dt.getTime())) return isoUtc;
  return (
    dt.toLocaleString("en-GB", {
      timeZone: "Asia/Kolkata",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }) + " IST"
  );
}

export function formatCutoffLabel(isoUtc: string): {
  utcLabel: string;
  istLabel: string;
} {
  const dt = new Date(isoUtc);
  if (Number.isNaN(dt.getTime())) {
    return { utcLabel: isoUtc, istLabel: "08:45 IST" };
  }
  const utcLabel = dt.toLocaleTimeString("en-GB", {
    timeZone: "UTC",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const istLabel = dt.toLocaleTimeString("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return { utcLabel: `${utcLabel} UTC`, istLabel: `${istLabel} IST` };
}

export function formatShortUtc(isoUtc: string): string {
  const dt = new Date(isoUtc);
  if (Number.isNaN(dt.getTime())) return isoUtc;
  return dt.toLocaleString("en-GB", {
    timeZone: "UTC",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }) + " UTC";
}
