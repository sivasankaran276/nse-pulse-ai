"use client";

import { useEffect, useId, useMemo, useState } from "react";
import {
  AlertTriangle,
  Briefcase,
  Calculator,
  CandlestickChart,
  CheckCircle2,
  ExternalLink,
  Eye,
  Flame,
  Layers,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import {
  formatInr,
  formatIstTime,
  formatPct,
  formatShortUtc,
  formatSignedPct,
  isActionableTechUnder500,
  type AffectedTickerExposure,
  type CandlePoint,
  type CandlestickSignalItem,
  type CandlestickTimeframe,
  type CatalystItem,
  type CreatePaperTradeInput,
  type DashboardPayload,
  type IntradayStockBoundsItem,
  type ModelDriver,
  type PaperTradeSide,
  type TopGainerItem,
  type UpperCircuitWatchItem,
} from "@/lib/api";
import {
  DirectionBadge,
  HorizonBadge,
  MomentumBadge,
  PolarityBadge,
  TechTierBadge,
  TradeSuggestionBadge,
} from "./badges";

interface StockDeepDiveDrawerProps {
  ticker: string | null;
  data: DashboardPayload;
  onClose: () => void;
  onTrackPaperTrade?: (
    input: CreatePaperTradeInput
  ) => Promise<{ ok: boolean; error?: string; storage?: string }>;
}

const CAPITAL_PRESETS = [10000, 25000, 50000, 100000] as const;

function buildFallbackCandles(
  bounds: IntradayStockBoundsItem | null,
  lastPrice: number,
  timeframe: CandlestickTimeframe,
  asOfUtc: string
): CandlePoint[] {
  const refOpen = bounds?.reference_open_price ?? lastPrice;
  const lowBand = bounds?.pred_low ?? lastPrice * 0.985;
  const highBand = bounds?.pred_high ?? lastPrice * 1.015;
  const stepMs = (timeframe === "5m" ? 5 : 15) * 60 * 1000;
  const parsedTs = new Date(asOfUtc).getTime();
  const baseTs = Number.isFinite(parsedTs) ? parsedTs : Date.now();
  const points = 12;
  const result: CandlePoint[] = [];

  let prevClose = refOpen;
  for (let i = 0; i < points; i += 1) {
    const progress = (i + 1) / points;
    const wave = Math.sin((i + 1) * 0.95) * 0.25;
    const targetClose =
      i === points - 1
        ? lastPrice
        : refOpen + (lastPrice - refOpen) * progress + (highBand - lowBand) * 0.14 * wave;
    const open = Number(Math.max(0.05, prevClose).toFixed(2));
    const close = Number(Math.max(0.05, targetClose).toFixed(2));
    const wickPad = Math.max(Math.abs(highBand - lowBand) * 0.08, open * 0.0015);
    const high = Number((Math.max(open, close) + wickPad).toFixed(2));
    const low = Number(Math.max(0.05, Math.min(open, close) - wickPad).toFixed(2));
    result.push({
      timestamp_utc: new Date(baseTs - (points - 1 - i) * stepMs).toISOString(),
      open,
      high,
      low,
      close,
      volume: 10000 + i * 1250,
    });
    prevClose = close;
  }
  return result;
}

interface DeepDiveChartProps {
  candles: CandlePoint[];
  isSyntheticFallback: boolean;
  timeframe: CandlestickTimeframe;
  onTimeframeChange: (tf: CandlestickTimeframe) => void;
  availableCounts: { "5m": number; "15m": number };
  activeSignal: CandlestickSignalItem | null;
  bounds: IntradayStockBoundsItem | null;
  upperCircuit: UpperCircuitWatchItem | null;
}

function DeepDiveCandlestickChart({
  candles,
  isSyntheticFallback,
  timeframe,
  onTimeframeChange,
  availableCounts,
  activeSignal,
  bounds,
  upperCircuit,
}: DeepDiveChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [includeUpperCircuitInScale, setIncludeUpperCircuitInScale] =
    useState(false);

  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "");
  const glowId = `dd-glow-${uid}`;

  const width = 560;
  const height = 228;
  const padLeft = 10;
  const padRight = 76;
  const padTop = 18;
  const padBottom = 22;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const { minPrice, maxPrice, ucInViewport } = useMemo(() => {
    const prices: number[] = [];
    for (const c of candles) {
      prices.push(c.low, c.high);
    }
    if (bounds) {
      prices.push(
        bounds.pred_low_q10,
        bounds.pred_low,
        bounds.pred_high,
        bounds.pred_high_q90
      );
    }
    if (includeUpperCircuitInScale && upperCircuit) {
      prices.push(upperCircuit.upper_circuit_price);
    }

    const rawLo = Math.min(...prices);
    const rawHi = Math.max(...prices);
    const pad = Math.max((rawHi - rawLo) * 0.1, rawLo * 0.002, 0.1);
    const lo = Math.max(0.01, rawLo - pad);
    const hi = rawHi + pad;

    const ucVisible =
      upperCircuit !== null &&
      upperCircuit.upper_circuit_price <= hi &&
      upperCircuit.upper_circuit_price >= lo;

    return {
      minPrice: lo,
      maxPrice: hi,
      ucInViewport: ucVisible,
    };
  }, [candles, bounds, upperCircuit, includeUpperCircuitInScale]);

  const span = Math.max(maxPrice - minPrice, 1e-6);
  const priceToY = (p: number) => padTop + ((maxPrice - p) / span) * plotH;

  const count = Math.max(candles.length, 1);
  const stepX = plotW / count;
  const bodyW = Math.max(6, Math.min(16, stepX * 0.58));

  const gridLevels = [
    maxPrice,
    minPrice + span * 0.75,
    minPrice + span * 0.5,
    minPrice + span * 0.25,
    minPrice,
  ];

  const overlayLines = useMemo(() => {
    const lines: Array<{
      id: string;
      label: string;
      price: number;
      color: string;
      dash: string;
      opacity: number;
    }> = [];

    if (bounds) {
      lines.push(
        {
          id: "high-q90",
          label: `H q90`,
          price: bounds.pred_high_q90,
          color: "#10b981",
          dash: "5 4",
          opacity: 0.92,
        },
        {
          id: "high-q50",
          label: `H q50`,
          price: bounds.pred_high,
          color: "#34d399",
          dash: "3 3",
          opacity: 0.7,
        },
        {
          id: "low-q50",
          label: `L q50`,
          price: bounds.pred_low,
          color: "#fb7185",
          dash: "3 3",
          opacity: 0.7,
        },
        {
          id: "low-q10",
          label: `L q10`,
          price: bounds.pred_low_q10,
          color: "#f43f5e",
          dash: "5 4",
          opacity: 0.92,
        }
      );
    }

    if (upperCircuit && ucInViewport) {
      lines.push({
        id: "upper-circuit",
        label: `UC ${upperCircuit.circuit_band_pct}%`,
        price: upperCircuit.upper_circuit_price,
        color: "#f59e0b",
        dash: "4 3",
        opacity: 0.95,
      });
    }

    return lines;
  }, [bounds, upperCircuit, ucInViewport]);

  const activeCandle =
    hoveredIdx !== null
      ? candles[hoveredIdx]
      : candles[candles.length - 1] ?? null;

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#070b15]/95 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
      {/* Chart Header + 5m / 15m Toggle */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CandlestickChart className="h-4 w-4 text-[#38bdf8]" />
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-100">
                Intraday OHLC &amp; Quantile Overlays
              </span>
              {activeSignal ? (
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${
                    activeSignal.pattern_bias === "BULLISH"
                      ? "border-[#10b981]/40 bg-[#10b981]/14 text-emerald-300"
                      : activeSignal.pattern_bias === "BEARISH"
                        ? "border-[#f43f5e]/40 bg-[#f43f5e]/14 text-rose-300"
                        : "border-white/[0.1] bg-white/[0.05] text-slate-300"
                  }`}
                >
                  {activeSignal.pattern_name}
                </span>
              ) : null}
            </div>
            {isSyntheticFallback ? (
              <p className="font-mono text-[10px] text-slate-500">
                Reference preview ({timeframe}) &mdash; no reversal pattern
                triggered on live scan
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {upperCircuit ? (
            <button
              type="button"
              onClick={() => setIncludeUpperCircuitInScale((prev) => !prev)}
              aria-pressed={includeUpperCircuitInScale}
              className={`min-h-[30px] rounded-lg border px-2 py-1 font-mono text-[10px] transition-all ${
                includeUpperCircuitInScale || ucInViewport
                  ? "border-[#f59e0b]/45 bg-[#f59e0b]/15 text-amber-200"
                  : "border-white/[0.08] bg-white/[0.03] text-slate-400 hover:text-slate-200"
              }`}
            >
              UC {formatInr(upperCircuit.upper_circuit_price)}
            </button>
          ) : null}

          <div
            role="group"
            aria-label="Chart timeframe"
            className="inline-flex rounded-lg border border-white/[0.08] bg-[#060912] p-0.5 font-mono text-[11px]"
          >
            {(["5m", "15m"] as const).map((tf) => {
              const active = timeframe === tf;
              return (
                <button
                  key={tf}
                  type="button"
                  onClick={() => onTimeframeChange(tf)}
                  className={`min-h-[28px] rounded-md px-2.5 py-0.5 transition-all tabular-nums ${
                    active
                      ? "bg-[#38bdf8]/20 font-semibold text-[#7dd3fc] ring-1 ring-[#38bdf8]/45"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {tf}
                  {availableCounts[tf] > 0 ? (
                    <span className="ml-1 text-[9px] text-emerald-300">
                      &bull;
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Upper Circuit Pinned Callout if Outside Tight Candle Scale */}
      {upperCircuit && !ucInViewport ? (
        <div className="mb-2 flex items-center justify-between rounded-lg border border-[#f59e0b]/30 bg-[#f59e0b]/[0.07] px-2.5 py-1 font-mono text-[10px] text-amber-200 tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <Flame className="h-3 w-3 text-[#f59e0b]" />
            Upper Circuit ({upperCircuit.circuit_band_pct}% band):{" "}
            <strong>{formatInr(upperCircuit.upper_circuit_price)}</strong>
          </span>
          <span>
            +{upperCircuit.distance_to_upper_circuit_pct.toFixed(2)}% above
            chart &middot; tap UC button to rescale
          </span>
        </div>
      ) : null}

      {/* Interactive SVG Candlestick Canvas */}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Stock OHLC candlestick chart with predicted quantile and upper circuit overlays"
        className="h-[224px] w-full select-none"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        <defs>
          <filter id={glowId} x="-35%" y="-35%" width="170%" height="170%">
            <feGaussianBlur stdDeviation="2" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Horizontal Gridlines + Price Scale */}
        {gridLevels.map((lvl, idx) => {
          const y = priceToY(lvl);
          return (
            <g key={`grid-${idx}`}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="rgba(148, 163, 184, 0.08)"
                strokeDasharray="2 4"
              />
              <text
                x={width - padRight + 6}
                y={y + 3}
                fill="#64748b"
                fontSize="9"
                fontFamily="var(--font-jetbrains-mono), monospace"
              >
                {lvl.toFixed(1)}
              </text>
            </g>
          );
        })}

        {/* Predicted [q50 Low -> q50 High] Subtle Shaded Band */}
        {bounds ? (
          <rect
            x={padLeft}
            y={priceToY(bounds.pred_high)}
            width={plotW}
            height={Math.max(
              1,
              priceToY(bounds.pred_low) - priceToY(bounds.pred_high)
            )}
            fill="rgba(56, 189, 248, 0.045)"
          />
        ) : null}

        {/* Horizontal Dashed Overlays: Pred High q90/q50, Pred Low q50/q10, Upper Circuit */}
        {overlayLines.map((line) => {
          const y = priceToY(line.price);
          if (y < padTop - 6 || y > padTop + plotH + 6) return null;
          return (
            <g key={line.id}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke={line.color}
                strokeOpacity={line.opacity}
                strokeWidth={1.25}
                strokeDasharray={line.dash}
              />
              <rect
                x={width - padRight + 3}
                y={y - 7}
                width={70}
                height={14}
                rx={3}
                fill="#060912"
                stroke={line.color}
                strokeOpacity={0.55}
                strokeWidth={0.8}
              />
              <text
                x={width - padRight + 7}
                y={y + 3}
                fill={line.color}
                fontSize="8.2"
                fontWeight="600"
                fontFamily="var(--font-jetbrains-mono), monospace"
              >
                {line.label} {line.price.toFixed(1)}
              </text>
            </g>
          );
        })}

        {/* OHLC Candlesticks */}
        {candles.map((c, idx) => {
          const cx = padLeft + idx * stepX + stepX / 2;
          const yHigh = priceToY(c.high);
          const yLow = priceToY(c.low);
          const yOpen = priceToY(c.open);
          const yClose = priceToY(c.close);
          const isUp = c.close >= c.open;
          const color = isUp ? "#10b981" : "#f43f5e";
          const isHovered = hoveredIdx === idx;
          const bodyTop = Math.min(yOpen, yClose);
          const bodyHeight = Math.max(2, Math.abs(yClose - yOpen));

          return (
            <g
              key={`${c.timestamp_utc}-${idx}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              className="cursor-crosshair"
            >
              <rect
                x={padLeft + idx * stepX}
                y={padTop}
                width={stepX}
                height={plotH}
                fill="transparent"
              />
              {isHovered ? (
                <line
                  x1={cx}
                  x2={cx}
                  y1={padTop}
                  y2={padTop + plotH}
                  stroke="rgba(226, 232, 240, 0.3)"
                  strokeDasharray="2 2"
                />
              ) : null}
              <line
                x1={cx}
                x2={cx}
                y1={yHigh}
                y2={yLow}
                stroke={color}
                strokeWidth={isHovered ? 2 : 1.3}
                filter={isHovered ? `url(#${glowId})` : undefined}
              />
              <rect
                x={cx - bodyW / 2}
                y={bodyTop}
                width={bodyW}
                height={bodyHeight}
                rx={1.5}
                fill={color}
                fillOpacity={isHovered ? 1 : 0.88}
                stroke={isHovered ? "#f8fafc" : "none"}
                strokeWidth={isHovered ? 0.9 : 0}
              />
            </g>
          );
        })}
      </svg>

      {/* Legend & Live OHLCV Bar Readout */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2 font-mono text-[10px] tabular-nums">
        <div className="flex flex-wrap items-center gap-2.5 text-slate-400">
          <span className="inline-flex items-center gap-1 text-emerald-300">
            <span className="inline-block h-0.5 w-3 border-t border-dashed border-[#10b981]" />
            Pred High q50/q90
          </span>
          <span className="inline-flex items-center gap-1 text-rose-300">
            <span className="inline-block h-0.5 w-3 border-t border-dashed border-[#f43f5e]" />
            Pred Low q50/q10
          </span>
          {upperCircuit ? (
            <span className="inline-flex items-center gap-1 text-amber-300">
              <span className="inline-block h-0.5 w-3 border-t border-dashed border-[#f59e0b]" />
              Upper Circuit
            </span>
          ) : null}
        </div>

        {activeCandle ? (
          <div className="flex flex-wrap items-center gap-2 text-slate-300">
            <span className="text-slate-500">
              {formatIstTime(activeCandle.timestamp_utc)}
            </span>
            <span>O {activeCandle.open.toFixed(2)}</span>
            <span className="text-emerald-300">
              H {activeCandle.high.toFixed(2)}
            </span>
            <span className="text-rose-300">
              L {activeCandle.low.toFixed(2)}
            </span>
            <span className="font-semibold text-slate-100">
              C {activeCandle.close.toFixed(2)}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ModelDriverBar({ driver }: { driver: ModelDriver }) {
  const pct = Math.round(Math.min(1, Math.max(0.05, driver.weight)) * 100);
  const isPos = driver.impact === "POSITIVE";
  const isNeg = driver.impact === "NEGATIVE";

  const barGradient = isPos
    ? "from-[#059669] via-[#10b981] to-teal-300"
    : isNeg
      ? "from-rose-600 via-[#f43f5e] to-pink-300"
      : "from-slate-500 via-[#38bdf8] to-sky-300";

  const badgeStyle = isPos
    ? "border-[#10b981]/35 bg-[#10b981]/12 text-emerald-300"
    : isNeg
      ? "border-[#f43f5e]/35 bg-[#f43f5e]/12 text-rose-300"
      : "border-white/[0.08] bg-white/[0.04] text-slate-300";

  return (
    <div className="rounded-xl border border-white/[0.06] bg-[#070b15]/90 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {isPos ? (
            <TrendingUp className="h-3.5 w-3.5 text-[#10b981]" />
          ) : isNeg ? (
            <TrendingDown className="h-3.5 w-3.5 text-[#f43f5e]" />
          ) : (
            <Layers className="h-3.5 w-3.5 text-[#38bdf8]" />
          )}
          <span className="text-xs font-semibold text-slate-100">
            {driver.label}
          </span>
        </div>
        <div className="flex items-center gap-1.5 font-mono text-[10px] tabular-nums">
          <span
            className={`rounded border px-1.5 py-0.5 font-semibold uppercase ${badgeStyle}`}
          >
            {driver.impact}
          </span>
          <span className="font-semibold text-slate-200">{pct}% wt</span>
        </div>
      </div>

      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
        <div
          className={`h-full rounded-full bg-gradient-to-r ${barGradient}`}
          style={{ width: `${pct}%` }}
        />
      </div>

      <p className="mt-2 text-[11px] leading-relaxed text-slate-300">
        {driver.detail}
      </p>
    </div>
  );
}

export function StockDeepDiveDrawer({
  ticker,
  data,
  onClose,
  onTrackPaperTrade,
}: StockDeepDiveDrawerProps) {
  const [timeframe, setTimeframe] = useState<CandlestickTimeframe>("15m");
  const [capitalInput, setCapitalInput] = useState<string>("25000");
  const [riskPctInput, setRiskPctInput] = useState<string>("1.5");
  const [entryMode, setEntryMode] = useState<"LTP" | "OPEN">("LTP");
  const [submittingTrade, setSubmittingTrade] = useState(false);
  const [tradeFeedback, setTradeFeedback] = useState<{
    ticker: string;
    ok: boolean;
    message: string;
  } | null>(null);

  // Lock body scroll & close on Escape while drawer is open
  useEffect(() => {
    if (!ticker) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKey);
    };
  }, [ticker, onClose]);

  const context = useMemo(() => {
    if (!ticker) return null;

    const topGainer: TopGainerItem | null =
      data.topGainers.items.find((i) => i.nse_ticker === ticker) ?? null;
    const bounds: IntradayStockBoundsItem | null =
      data.intradayBounds.items.find((i) => i.nse_ticker === ticker) ?? null;
    const upperCircuit: UpperCircuitWatchItem | null =
      data.upperCircuit.items.find((i) => i.nse_ticker === ticker) ?? null;
    const allHorizon = [
      ...data.horizonPicks.intraday_picks,
      ...data.horizonPicks.long_term_picks,
      ...data.horizonPicks.swing_picks,
    ];
    const horizon = allHorizon.find((i) => i.nse_ticker === ticker) ?? null;

    const signals5m = data.liveCandlesticks.signals.filter(
      (s) => s.nse_ticker === ticker && s.timeframe === "5m"
    );
    const signals15m = data.liveCandlesticks.signals.filter(
      (s) => s.nse_ticker === ticker && s.timeframe === "15m"
    );

    // Linked US catalysts + US revenue weight / ETF / Beta exposure
    const allCatalysts: CatalystItem[] = [
      ...data.catalysts.bullish_catalysts,
      ...data.catalysts.bearish_loss_risk_catalysts,
      ...data.catalysts.neutral_catalysts,
    ];
    const linkedCatalysts: Array<{
      catalyst: CatalystItem;
      exposure: AffectedTickerExposure | null;
    }> = [];
    let bestExposure: AffectedTickerExposure | null = null;
    const primaryCatalystId = topGainer?.catalyst_id ?? bounds?.catalyst_id ?? null;

    for (const cat of allCatalysts) {
      const exp =
        cat.affected_tickers.find((t) => t.nse_ticker === ticker) ?? null;
      if (exp && !bestExposure) bestExposure = exp;
      if (exp || (primaryCatalystId && cat.id === primaryCatalystId)) {
        linkedCatalysts.push({ catalyst: cat, exposure: exp });
      }
    }

    const companyName =
      topGainer?.company_name ??
      bounds?.company_name ??
      upperCircuit?.company_name ??
      horizon?.company_name ??
      bestExposure?.company_name ??
      ticker;

    const lastPrice =
      bounds?.last_price ??
      topGainer?.last_price ??
      upperCircuit?.last_price ??
      signals15m[0]?.last_price ??
      signals5m[0]?.last_price ??
      100;

    const techTier =
      bounds?.tech_tier ??
      topGainer?.tech_tier ??
      upperCircuit?.tech_tier ??
      bestExposure?.tech_tier ??
      "NON_TECH";

    const isActionableUnder500 =
      bounds?.is_actionable_under_500 ??
      topGainer?.is_actionable_under_500 ??
      upperCircuit?.is_actionable_under_500 ??
      false;

    const tradeSuggestion =
      bounds?.trade_suggestion ??
      topGainer?.trade_suggestion ??
      upperCircuit?.trade_suggestion ??
      "MONITOR_ONLY";

    const direction =
      topGainer?.direction ?? bounds?.direction ?? horizon?.direction ?? "NEUTRAL";

    const drivers: ModelDriver[] =
      (topGainer?.model_drivers && topGainer.model_drivers.length > 0
        ? topGainer.model_drivers
        : bounds?.model_drivers) ?? [];

    return {
      ticker,
      companyName,
      lastPrice,
      techTier,
      isActionableUnder500,
      tradeSuggestion,
      direction,
      topGainer,
      bounds,
      upperCircuit,
      horizon,
      signals5m,
      signals15m,
      linkedCatalysts,
      bestExposure,
      drivers,
    };
  }, [ticker, data]);

  // Select candles for current timeframe (auto-fallback cleanly if empty)
  const activeSignal = useMemo(() => {
    if (!context) return null;
    const pool =
      timeframe === "5m" ? context.signals5m : context.signals15m;
    if (pool.length === 0) return null;
    return [...pool].sort((a, b) => b.confidence - a.confidence)[0];
  }, [context, timeframe]);

  const candles = useMemo(() => {
    if (!context) return [];
    if (activeSignal && activeSignal.recent_candles.length > 0) {
      return activeSignal.recent_candles;
    }
    return buildFallbackCandles(
      context.bounds,
      context.lastPrice,
      timeframe,
      data.liveCandlesticks.generated_utc || data.intradayBounds.as_of_utc
    );
  }, [
    context,
    activeSignal,
    timeframe,
    data.liveCandlesticks.generated_utc,
    data.intradayBounds.as_of_utc,
  ]);

  // Live Position Size & Risk/Reward Calculator math
  const riskCalc = useMemo(() => {
    if (!context) return null;

    const parsedCapital = Number.parseFloat(capitalInput);
    const capital =
      Number.isFinite(parsedCapital) && parsedCapital > 0 ? parsedCapital : 0;
    const parsedRiskPct = Number.parseFloat(riskPctInput);
    const riskPct =
      Number.isFinite(parsedRiskPct) && parsedRiskPct > 0
        ? Math.min(25, parsedRiskPct)
        : 0;

    const refOpen = context.bounds?.reference_open_price ?? context.lastPrice;
    const entry = entryMode === "OPEN" ? refOpen : context.lastPrice;
    const stopLoss =
      context.bounds?.pred_low_q10 ??
      context.upperCircuit?.predicted_low_price ??
      Number((entry * 0.97).toFixed(2));
    const target =
      context.bounds?.pred_high_q90 ??
      context.upperCircuit?.predicted_peak_price ??
      Number((entry * 1.045).toFixed(2));

    const maxRiskBudget = capital * (riskPct / 100);
    const rawRiskPerShare = entry - stopLoss;
    const riskPerShare = Math.max(rawRiskPerShare, Math.max(entry * 0.005, 0.05));
    const rewardPerShare = Math.max(target - entry, 0);

    const qtyByRisk =
      maxRiskBudget > 0 ? Math.floor(maxRiskBudget / riskPerShare) : 0;
    const qtyByCapital = entry > 0 ? Math.floor(capital / entry) : 0;
    const shareQty = Math.max(0, Math.min(qtyByRisk, qtyByCapital));

    const capitalDeployed = shareQty * entry;
    const actualMaxRupeeRisk = shareQty * riskPerShare;
    const potentialReward = shareQty * rewardPerShare;
    const rrRatio = riskPerShare > 0 ? rewardPerShare / riskPerShare : 0;

    const isActionableTrade =
      isActionableTechUnder500({
        tech_tier: context.techTier,
        last_price: context.lastPrice,
        is_actionable_under_500: context.isActionableUnder500,
      }) &&
      (context.tradeSuggestion === "BUY" || context.tradeSuggestion === "SELL");

    return {
      capital,
      riskPct,
      entry,
      refOpen,
      stopLoss,
      target,
      maxRiskBudget,
      riskPerShare,
      rewardPerShare,
      shareQty,
      capitalDeployed,
      actualMaxRupeeRisk,
      potentialReward,
      rrRatio,
      cappedByCapital: qtyByRisk > qtyByCapital && qtyByCapital >= 0,
      isActionableTrade,
    };
  }, [context, capitalInput, riskPctInput, entryMode]);

  if (!ticker || !context || !riskCalc) return null;

  const stopToTargetSpan = Math.max(riskCalc.target - riskCalc.stopLoss, 0.01);
  const entryBarPct = Math.min(
    92,
    Math.max(
      8,
      ((riskCalc.entry - riskCalc.stopLoss) / stopToTargetSpan) * 100
    )
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-end md:items-stretch"
      role="dialog"
      aria-modal="true"
      aria-label={`${context.ticker} Stock Deep-Dive Drawer`}
    >
      {/* Frosted Backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-[#02050c]/75 backdrop-blur-sm transition-opacity"
      />

      {/* Responsive Drawer: Right Slide-Over on Desktop, Smooth Full-Height Bottom Sheet on Mobile */}
      <aside className="relative z-10 flex h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-white/[0.1] bg-[#0a101e]/98 shadow-[-20px_0_60px_rgba(0,0,0,0.75)] backdrop-blur-2xl md:h-full md:max-w-2xl md:rounded-none md:border-t-0 md:border-l">
        {/* Mobile Grab Handle */}
        <div className="flex justify-center pt-2 pb-1 md:hidden">
          <span className="h-1 w-10 rounded-full bg-white/20" />
        </div>

        {/* a) Sticky Header */}
        <div className="shrink-0 border-b border-white/[0.08] bg-[#080d19]/95 px-4 py-3.5 sm:px-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-mono text-lg font-bold tracking-tight text-slate-50 sm:text-xl">
                  {context.ticker}
                </h2>
                {context.topGainer ? (
                  <span className="rounded-md border border-[#f59e0b]/40 bg-[#f59e0b]/14 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-200 tabular-nums">
                    Rank #{context.topGainer.top_gainer_rank}
                  </span>
                ) : null}
                <TradeSuggestionBadge
                  suggestion={context.tradeSuggestion}
                  techTier={context.techTier}
                  lastPrice={context.lastPrice}
                  isActionable={context.isActionableUnder500}
                />
                <TechTierBadge tier={context.techTier} />
              </div>

              <p className="mt-1 truncate text-xs text-slate-400">
                {context.companyName}
                {context.topGainer?.us_theme ? (
                  <> &middot; {context.topGainer.us_theme}</>
                ) : null}
              </p>

              <div className="mt-2 flex flex-wrap items-center gap-2 font-mono tabular-nums">
                <span className="text-xl font-bold tracking-tight text-slate-50">
                  {formatInr(context.lastPrice)}
                </span>
                <span className="text-[10px] tracking-wider text-slate-500 uppercase">
                  LTP
                </span>
                <DirectionBadge direction={context.direction} />
                {context.topGainer ? (
                  <HorizonBadge horizon={context.topGainer.horizon_label} />
                ) : null}
                {context.topGainer?.sector_regime ? (
                  <MomentumBadge
                    status={context.topGainer.sector_regime.momentum_status}
                  />
                ) : null}
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close deep-dive drawer"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.04] text-slate-300 transition-colors hover:border-white/[0.2] hover:bg-white/[0.1] hover:text-slate-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Deep-Dive Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          {/* b) Interactive OHLC Candlestick Chart with Quantile & Upper Circuit Dashed Overlays */}
          <DeepDiveCandlestickChart
            candles={candles}
            isSyntheticFallback={!activeSignal}
            timeframe={timeframe}
            onTimeframeChange={setTimeframe}
            availableCounts={{
              "5m": context.signals5m.length,
              "15m": context.signals15m.length,
            }}
            activeSignal={activeSignal}
            bounds={context.bounds}
            upperCircuit={context.upperCircuit}
          />

          {/* Compact Quantile Summary Ribbon */}
          {context.bounds ? (
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/[0.07] bg-[#070b15]/85 p-3 font-mono text-xs tabular-nums">
              <div>
                <span className="block text-[9px] tracking-wider text-slate-500 uppercase">
                  Pred Low (q50 / q10)
                </span>
                <div className="mt-0.5 font-semibold text-rose-300">
                  {formatInr(context.bounds.pred_low)}
                </div>
                <div className="text-[10px] text-slate-500">
                  q10 {formatInr(context.bounds.pred_low_q10)} (
                  {formatSignedPct(context.bounds.low_return_quantiles.q10, 1)})
                </div>
              </div>
              <div className="border-x border-white/[0.06] px-2 text-center">
                <span className="block text-[9px] tracking-wider text-slate-500 uppercase">
                  Ref Open &amp; Conf
                </span>
                <div className="mt-0.5 font-semibold text-slate-100">
                  {formatInr(context.bounds.reference_open_price)}
                </div>
                <div className="text-[10px] text-[#38bdf8]">
                  Conf {formatPct(context.bounds.confidence, 1)}
                </div>
              </div>
              <div className="text-right">
                <span className="block text-[9px] tracking-wider text-slate-500 uppercase">
                  Pred High (q50 / q90)
                </span>
                <div className="mt-0.5 font-semibold text-emerald-300">
                  {formatInr(context.bounds.pred_high)}
                </div>
                <div className="text-[10px] text-slate-500">
                  q90 {formatInr(context.bounds.pred_high_q90)} (
                  {formatSignedPct(context.bounds.high_return_quantiles.q90, 1)}
                  )
                </div>
              </div>
            </div>
          ) : null}

          {/* c) Why the Model Picked This — Top 3 ModelDrivers + Linked US Catalysts */}
          <section className="rounded-2xl border border-white/[0.07] bg-[#0d1322]/75 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[#38bdf8]" />
                <h3 className="text-xs font-semibold tracking-wide text-slate-100 uppercase">
                  Why the Model Picked This
                </h3>
              </div>

              {context.bestExposure ? (
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums">
                  <span className="rounded-md border border-[#38bdf8]/35 bg-[#38bdf8]/12 px-2 py-0.5 text-[#7dd3fc]">
                    US Rev {formatPct(context.bestExposure.us_revenue_weight, 0)}
                  </span>
                  <span className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-slate-300">
                    ETF {context.bestExposure.us_sector_etf} &middot; &beta;
                    {context.bestExposure.beta_to_us.toFixed(2)}
                  </span>
                </div>
              ) : null}
            </div>

            {context.drivers.length > 0 ? (
              <div className="space-y-2.5">
                {context.drivers.map((drv, i) => (
                  <ModelDriverBar key={`${drv.label}-${i}`} driver={drv} />
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-white/[0.06] bg-[#070b15]/80 p-3 text-xs text-slate-400">
                Feature attribution drivers will appear after the next daily
                walk-forward inference pass.
              </p>
            )}

            {/* Linked US Catalyst Headlines */}
            <div className="mt-4 border-t border-white/[0.06] pt-3">
              <div className="mb-2 flex items-center justify-between font-mono text-[10px] text-slate-400 uppercase">
                <span>Linked US / Global Catalysts</span>
                <span className="tabular-nums">
                  {context.linkedCatalysts.length} matched
                </span>
              </div>

              {context.linkedCatalysts.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No direct US/global news headlines matched this ticker in the
                  latest window; signal driven primarily by cross-market ETF
                  beta &amp; sector momentum.
                </p>
              ) : (
                <div className="space-y-2">
                  {context.linkedCatalysts.slice(0, 4).map(({ catalyst, exposure }) => (
                    <div
                      key={catalyst.id}
                      className="rounded-xl border border-white/[0.06] bg-[#070b15]/85 p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <PolarityBadge polarity={catalyst.polarity} />
                          <span className="font-mono text-[10px] text-slate-400">
                            {catalyst.source.replaceAll("_", " ")}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 font-mono text-[10px] text-slate-400 tabular-nums">
                          {exposure ? (
                            <span className="text-[#7dd3fc]">
                              US {formatPct(exposure.us_revenue_weight, 0)}
                            </span>
                          ) : null}
                          <span>{formatShortUtc(catalyst.published_utc)}</span>
                        </div>
                      </div>
                      <p className="mt-1.5 text-xs leading-snug text-slate-200">
                        {catalyst.source_url ? (
                          <a
                            href={catalyst.source_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-start gap-1 transition-colors hover:text-[#38bdf8]"
                          >
                            <span>{catalyst.headline}</span>
                            <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-slate-500" />
                          </a>
                        ) : (
                          catalyst.headline
                        )}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* d) Interactive Position Size & Risk/Reward Calculator */}
          <section
            className={`rounded-2xl border p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] ${
              riskCalc.isActionableTrade
                ? "border-[#10b981]/30 bg-gradient-to-b from-[#10b981]/[0.06] via-[#0d1322]/85 to-[#0d1322]/90"
                : "border-white/[0.08] bg-[#0d1322]/75"
            }`}
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calculator
                  className={`h-4 w-4 ${
                    riskCalc.isActionableTrade
                      ? "text-[#10b981]"
                      : "text-slate-400"
                  }`}
                />
                <h3 className="text-xs font-semibold tracking-wide text-slate-100 uppercase">
                  Position Size &amp; Risk/Reward Calculator
                </h3>
              </div>

              {riskCalc.isActionableTrade ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-[#10b981]/45 bg-[#10b981]/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-200">
                  <ShieldCheck className="h-3 w-3 text-[#10b981]" />
                  Active Tech &lt; ₹500 ({context.tradeSuggestion})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md border border-[#f59e0b]/35 bg-[#f59e0b]/12 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-200">
                  <Eye className="h-3 w-3 text-[#f59e0b]" />
                  Educational Preview Only
                </span>
              )}
            </div>

            {!riskCalc.isActionableTrade ? (
              <div className="mb-3 flex items-start gap-2 rounded-xl border border-white/[0.07] bg-[#070b15]/85 px-3 py-2 text-[11px] leading-relaxed text-slate-400">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#f59e0b]" />
                <span>
                  Strict Under-₹500 Tech Guardrail active:{" "}
                  <strong className="text-slate-200">{context.ticker}</strong> is
                  locked to <strong>Monitor Only</strong> (
                  {context.techTier === "NON_TECH"
                    ? "Non-Tech sector"
                    : context.lastPrice >= 500
                      ? `LTP ${formatInr(context.lastPrice)} ≥ ₹500`
                      : "Neutral directional signal"}
                  ). Calculator runs in educational sizing preview mode only.
                </span>
              </div>
            ) : null}

            {/* Capital & Risk % Inputs */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-white/[0.07] bg-[#070b15]/90 p-3">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="dd-capital-input"
                    className="font-mono text-[10px] tracking-wider text-slate-400 uppercase"
                  >
                    Capital (₹)
                  </label>
                  <div className="flex items-center gap-1">
                    {CAPITAL_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setCapitalInput(String(preset))}
                        className={`rounded border px-1.5 py-0.5 font-mono text-[9px] transition-colors ${
                          Number(capitalInput) === preset
                            ? "border-[#38bdf8]/50 bg-[#38bdf8]/15 text-[#7dd3fc]"
                            : "border-white/[0.07] bg-white/[0.02] text-slate-500 hover:text-slate-200"
                        }`}
                      >
                        {preset >= 100000
                          ? "1L"
                          : `${Math.round(preset / 1000)}k`}
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  id="dd-capital-input"
                  type="number"
                  min={500}
                  step={500}
                  value={capitalInput}
                  onChange={(e) => setCapitalInput(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#060912] px-2.5 py-1.5 font-mono text-sm font-semibold text-slate-100 tabular-nums focus:border-[#38bdf8]/60 focus:outline-none"
                />
              </div>

              <div className="rounded-xl border border-white/[0.07] bg-[#070b15]/90 p-3">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="dd-risk-input"
                    className="font-mono text-[10px] tracking-wider text-slate-400 uppercase"
                  >
                    Risk % per Trade
                  </label>
                  <div className="inline-flex rounded-md border border-white/[0.08] bg-[#060912] p-0.5 font-mono text-[9px]">
                    {(["LTP", "OPEN"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setEntryMode(m)}
                        className={`rounded px-1.5 py-0.5 transition-colors ${
                          entryMode === m
                            ? "bg-white/[0.12] font-semibold text-slate-100"
                            : "text-slate-500 hover:text-slate-300"
                        }`}
                      >
                        {m === "LTP" ? "Entry LTP" : "Entry Open"}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    id="dd-risk-input"
                    type="number"
                    min={0.25}
                    max={10}
                    step={0.25}
                    value={riskPctInput}
                    onChange={(e) => setRiskPctInput(e.target.value)}
                    className="w-20 rounded-lg border border-white/[0.1] bg-[#060912] px-2.5 py-1.5 font-mono text-sm font-semibold text-slate-100 tabular-nums focus:border-[#38bdf8]/60 focus:outline-none"
                  />
                  <input
                    type="range"
                    min={0.25}
                    max={5}
                    step={0.25}
                    aria-label="Risk percentage slider"
                    value={Math.min(5, Math.max(0.25, riskCalc.riskPct || 1.5))}
                    onChange={(e) => setRiskPctInput(e.target.value)}
                    className="flex-1 accent-[#38bdf8]"
                  />
                </div>
              </div>
            </div>

            {/* Computed Position Metrics Grid */}
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4 font-mono tabular-nums">
              <div className="rounded-xl border border-[#38bdf8]/30 bg-[#38bdf8]/[0.08] p-2.5">
                <span className="block text-[9px] tracking-wider text-[#7dd3fc]/80 uppercase">
                  Share Qty
                </span>
                <div className="mt-0.5 text-lg font-bold text-slate-50">
                  {riskCalc.shareQty.toLocaleString("en-IN")}
                </div>
                <div className="text-[10px] text-slate-400">
                  Deploy {formatInr(riskCalc.capitalDeployed)}
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.07] bg-[#070b15]/90 p-2.5">
                <span className="block text-[9px] tracking-wider text-slate-500 uppercase">
                  Entry ({entryMode})
                </span>
                <div className="mt-0.5 text-sm font-bold text-slate-100">
                  {formatInr(riskCalc.entry)}
                </div>
                <div className="text-[10px] text-slate-500">
                  {riskCalc.cappedByCapital ? "Capital-capped" : "Risk-sized"}
                </div>
              </div>

              <div className="rounded-xl border border-[#f43f5e]/25 bg-[#f43f5e]/[0.06] p-2.5">
                <span className="block text-[9px] tracking-wider text-rose-300/80 uppercase">
                  Stop-Loss (q10)
                </span>
                <div className="mt-0.5 text-sm font-bold text-rose-300">
                  {formatInr(riskCalc.stopLoss)}
                </div>
                <div className="text-[10px] text-rose-300/80">
                  -{formatInr(riskCalc.riskPerShare)}/sh
                </div>
              </div>

              <div className="rounded-xl border border-[#10b981]/25 bg-[#10b981]/[0.06] p-2.5">
                <span className="block text-[9px] tracking-wider text-emerald-300/80 uppercase">
                  Target (q90)
                </span>
                <div className="mt-0.5 text-sm font-bold text-emerald-300">
                  {formatInr(riskCalc.target)}
                </div>
                <div className="text-[10px] text-emerald-300/80">
                  +{formatInr(riskCalc.rewardPerShare)}/sh
                </div>
              </div>
            </div>

            {/* Rupee Risk / Potential Reward / Risk:Reward Ratio Footer Strip */}
            <div className="mt-3 rounded-xl border border-white/[0.07] bg-[#060912]/90 p-3 font-mono tabular-nums">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div>
                  <span className="block text-[9px] tracking-wider text-slate-500 uppercase">
                    Max Rupee Risk
                  </span>
                  <div className="mt-0.5 text-sm font-bold text-rose-300">
                    {formatInr(riskCalc.actualMaxRupeeRisk)}
                  </div>
                  <div className="text-[9px] text-slate-500">
                    Budget {formatInr(riskCalc.maxRiskBudget)}
                  </div>
                </div>

                <div className="border-x border-white/[0.07] px-1">
                  <span className="block text-[9px] tracking-wider text-slate-500 uppercase">
                    Potential Reward
                  </span>
                  <div className="mt-0.5 text-sm font-bold text-emerald-300">
                    +{formatInr(riskCalc.potentialReward)}
                  </div>
                  <div className="text-[9px] text-slate-500">At q90 Target</div>
                </div>

                <div>
                  <span className="block text-[9px] tracking-wider text-slate-500 uppercase">
                    Risk : Reward
                  </span>
                  <div
                    className={`mt-0.5 text-sm font-bold ${
                      riskCalc.rrRatio >= 1.5
                        ? "text-[#10b981]"
                        : riskCalc.rrRatio >= 1.0
                          ? "text-[#38bdf8]"
                          : "text-amber-300"
                    }`}
                  >
                    1 : {riskCalc.rrRatio.toFixed(2)}
                  </div>
                  <div className="text-[9px] text-slate-500">
                    {riskCalc.rrRatio >= 1.5 ? "Favorable" : "Moderate"}
                  </div>
                </div>
              </div>

              {/* Visual Stop-Loss <- Entry -> Target Bar */}
              <div className="relative mt-3 h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                <div
                  className="absolute top-0 bottom-0 left-0 bg-gradient-to-r from-[#f43f5e] to-rose-400/70"
                  style={{ width: `${entryBarPct}%` }}
                />
                <div
                  className="absolute top-0 right-0 bottom-0 bg-gradient-to-r from-emerald-400/70 to-[#10b981]"
                  style={{ left: `${entryBarPct}%` }}
                />
                <span
                  aria-hidden="true"
                  className="absolute top-0 bottom-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_8px_rgba(255,255,255,0.95)]"
                  style={{ left: `${entryBarPct}%` }}
                />
              </div>
            </div>

            {/* Phase 11: One-Click Track Paper Trade CTA (Strictly Tech < ₹500 Actionable Only) */}
            <div className="mt-3.5 border-t border-white/[0.07] pt-3.5">
              {riskCalc.isActionableTrade && onTrackPaperTrade ? (
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={submittingTrade || riskCalc.shareQty <= 0}
                    onClick={async () => {
                      if (!riskCalc.isActionableTrade || riskCalc.shareQty <= 0)
                        return;
                      const side: PaperTradeSide =
                        context.tradeSuggestion === "SELL" ? "SELL" : "BUY";
                      setSubmittingTrade(true);
                      setTradeFeedback(null);
                      try {
                        const result = await onTrackPaperTrade({
                          nse_ticker: context.ticker,
                          side,
                          tech_tier: context.techTier,
                          entry_price: Number(riskCalc.entry.toFixed(2)),
                          quantity: riskCalc.shareQty,
                          stop_loss: Number(riskCalc.stopLoss.toFixed(2)),
                          target_price: Number(riskCalc.target.toFixed(2)),
                          notes: `${entryMode} entry · R:R 1:${riskCalc.rrRatio.toFixed(2)}`,
                        });
                        if (result.ok) {
                          setTradeFeedback({
                            ticker: context.ticker,
                            ok: true,
                            message: `Tracked ${side} ${riskCalc.shareQty} sh of ${context.ticker} @ ${formatInr(riskCalc.entry)} (${result.storage === "neon" ? "Neon DB" : "Local Ledger"}).`,
                          });
                        } else {
                          setTradeFeedback({
                            ticker: context.ticker,
                            ok: false,
                            message:
                              result.error || "Unable to open paper trade.",
                          });
                        }
                      } finally {
                        setSubmittingTrade(false);
                      }
                    }}
                    className={`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border px-4 py-2.5 font-mono text-xs font-bold tracking-wide transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
                      context.tradeSuggestion === "SELL"
                        ? "border-[#f43f5e]/55 bg-[#f43f5e]/18 text-rose-100 shadow-[0_0_20px_rgba(244,63,94,0.2)] hover:bg-[#f43f5e]/28"
                        : "border-[#10b981]/55 bg-[#10b981]/18 text-emerald-100 shadow-[0_0_20px_rgba(16,185,129,0.2)] hover:bg-[#10b981]/28"
                    }`}
                  >
                    {submittingTrade ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Briefcase className="h-4 w-4" />
                    )}
                    <span>
                      Track Paper Trade &middot; {context.tradeSuggestion}{" "}
                      {riskCalc.shareQty.toLocaleString("en-IN")} sh @{" "}
                      {formatInr(riskCalc.entry)}
                    </span>
                  </button>

                  {tradeFeedback && tradeFeedback.ticker === context.ticker ? (
                    <div
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2 font-mono text-[11px] ${
                        tradeFeedback.ok
                          ? "border-[#10b981]/40 bg-[#10b981]/12 text-emerald-200"
                          : "border-[#f43f5e]/40 bg-[#f43f5e]/12 text-rose-200"
                      }`}
                    >
                      {tradeFeedback.ok ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#10b981]" />
                      ) : (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#f43f5e]" />
                      )}
                      <span>{tradeFeedback.message}</span>
                    </div>
                  ) : null}
                </div>
              ) : (
                <button
                  type="button"
                  disabled
                  title="Only actionable Tech < ₹500 picks with BUY/SELL suggestions can open paper trades"
                  className="flex min-h-[42px] w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.025] px-4 py-2 font-mono text-[11px] text-slate-500"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>
                    Track Paper Trade Locked &mdash; Actionable Tech &lt; ₹500
                    Only
                  </span>
                </button>
              )}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
