"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  CandlestickChart,
  Radio,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  fetchLiveCandlesticks,
  formatInr,
  formatIstTime,
  formatPct,
  formatShortUtc,
  matchesPolicyFilter,
  type CandlePoint,
  type CandlestickSignalItem,
  type CandlestickTimeframe,
  type LiveCandlesticksResponse,
  type PatternBias,
  type TierFilter,
} from "@/lib/api";
import { TechTierBadge, TradeSuggestionBadge } from "./badges";

interface LiveCandlestickPanelProps {
  initialData: LiveCandlesticksResponse;
  actionableOnly: boolean;
  tierFilter: TierFilter;
  onSelectTicker: (ticker: string) => void;
}

const PATTERN_FILTER_PILLS = [
  { id: "ALL", label: "All" },
  { id: "Hammer", label: "Hammer" },
  { id: "Shooting Star", label: "Shooting Star" },
  { id: "Piercing Line", label: "Piercing Line" },
  { id: "Gravestone Doji", label: "Gravestone Doji" },
  { id: "Engulfing", label: "Engulfing" },
] as const;

type PatternFilterId = (typeof PATTERN_FILTER_PILLS)[number]["id"];

const AUTO_REFRESH_INTERVAL_SEC = 60;

function matchesPatternFilter(
  patternName: string,
  filterId: PatternFilterId
): boolean {
  if (filterId === "ALL") return true;
  if (filterId === "Engulfing") {
    return patternName.toLowerCase().includes("engulfing");
  }
  return patternName.toLowerCase() === filterId.toLowerCase();
}

function ReversalBiasBadge({
  bias,
  patternName,
}: {
  bias: PatternBias;
  patternName: string;
}) {
  if (bias === "BULLISH") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[#10b981]/40 bg-[#10b981]/14 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-emerald-300 uppercase whitespace-nowrap">
        <TrendingUp className="h-3 w-3" />
        Bullish &middot; {patternName}
      </span>
    );
  }
  if (bias === "BEARISH") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[#f43f5e]/40 bg-[#f43f5e]/14 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-rose-300 uppercase whitespace-nowrap">
        <TrendingDown className="h-3 w-3" />
        Bearish &middot; {patternName}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-white/[0.12] bg-white/[0.05] px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-slate-300 uppercase whitespace-nowrap">
      Neutral &middot; {patternName}
    </span>
  );
}

function MiniCandlestickChart({
  candles,
  detectedAtUtc,
  patternName,
  patternBias,
}: {
  candles: CandlePoint[];
  detectedAtUtc: string;
  patternName: string;
  patternBias: PatternBias;
}) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "");
  const glowFilterId = `candle-glow-${uid}`;
  const bandGradId = `candle-band-${uid}`;

  const width = 360;
  const height = 118;
  const padLeft = 8;
  const padRight = 52;
  const padTop = 12;
  const padBottom = 14;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const { minPrice, maxPrice, detectedIdx, isTwoCandle } = useMemo(() => {
    const lows = candles.map((c) => c.low);
    const highs = candles.map((c) => c.high);
    const lo = Math.min(...lows);
    const hi = Math.max(...highs);
    const pad = Math.max((hi - lo) * 0.12, lo * 0.001, 0.05);

    const matchIdx = candles.findIndex(
      (c) => c.timestamp_utc === detectedAtUtc
    );
    const resolvedIdx = matchIdx >= 0 ? matchIdx : candles.length - 1;
    const twoBar =
      patternName.toLowerCase().includes("engulfing") ||
      patternName.toLowerCase().includes("piercing");

    return {
      minPrice: lo - pad,
      maxPrice: hi + pad,
      detectedIdx: resolvedIdx,
      isTwoCandle: twoBar,
    };
  }, [candles, detectedAtUtc, patternName]);

  const span = Math.max(maxPrice - minPrice, 1e-6);
  const priceToY = (p: number) =>
    padTop + ((maxPrice - p) / span) * plotH;

  const count = Math.max(candles.length, 1);
  const stepX = plotW / count;
  const bodyW = Math.max(4.5, Math.min(11.5, stepX * 0.62));

  const accentStroke =
    patternBias === "BULLISH"
      ? "#10b981"
      : patternBias === "BEARISH"
        ? "#f43f5e"
        : "#38bdf8";

  const activeCandle =
    hoveredIdx !== null ? candles[hoveredIdx] : candles[detectedIdx];
  const activeLabel =
    hoveredIdx !== null ? "Inspected bar" : "Detected pattern bar";

  const priceLevels = [
    maxPrice,
    minPrice + span * 0.66,
    minPrice + span * 0.33,
    minPrice,
  ];

  const startIdx =
    isTwoCandle && detectedIdx > 0 ? detectedIdx - 1 : detectedIdx;
  const bandX = padLeft + startIdx * stepX;
  const bandW = (isTwoCandle && detectedIdx > 0 ? 2 : 1) * stepX;

  return (
    <div className="mt-3 rounded-xl border border-white/[0.07] bg-[#060912] p-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`OHLC candlestick chart highlighting ${patternName}`}
        className="h-[116px] w-full select-none"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        <defs>
          <filter
            id={glowFilterId}
            x="-45%"
            y="-45%"
            width="190%"
            height="190%"
          >
            <feGaussianBlur stdDeviation="2.6" result="coloredBlur" />
            <feMerge>
              <feMergeNode in="coloredBlur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <linearGradient id={bandGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={accentStroke} stopOpacity={0.22} />
            <stop offset="50%" stopColor={accentStroke} stopOpacity={0.12} />
            <stop offset="100%" stopColor={accentStroke} stopOpacity={0.03} />
          </linearGradient>
        </defs>

        {/* Subtle Dark Vertical Gridlines */}
        {candles.map((c, idx) => {
          if (idx === 0 || idx % 3 !== 0) return null;
          const x = padLeft + idx * stepX;
          return (
            <line
              key={`vg-${c.timestamp_utc}-${idx}`}
              x1={x}
              x2={x}
              y1={padTop}
              y2={padTop + plotH}
              stroke="rgba(148, 163, 184, 0.06)"
              strokeDasharray="2 4"
            />
          );
        })}

        {/* Subtle Dark Horizontal Gridlines & Right Price Axis */}
        {priceLevels.map((lvl, idx) => {
          const y = priceToY(lvl);
          return (
            <g key={idx}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="rgba(148, 163, 184, 0.09)"
                strokeDasharray="2 3"
              />
              <text
                x={width - padRight + 5}
                y={y + 3}
                fill="#64748b"
                fontSize="8.5"
                fontFamily="var(--font-jetbrains-mono), monospace"
              >
                {lvl.toFixed(1)}
              </text>
            </g>
          );
        })}

        {/* Soft Glowing Aura Band Behind Detected Pattern Candle(s) */}
        <rect
          x={bandX}
          y={padTop - 4}
          width={bandW}
          height={plotH + 8}
          rx={5}
          fill={`url(#${bandGradId})`}
          stroke={accentStroke}
          strokeOpacity={0.48}
          strokeWidth={1}
        />

        {/* OHLC Candles */}
        {candles.map((c, idx) => {
          const cx = padLeft + idx * stepX + stepX / 2;
          const yHigh = priceToY(c.high);
          const yLow = priceToY(c.low);
          const yOpen = priceToY(c.open);
          const yClose = priceToY(c.close);
          const isUp = c.close >= c.open;
          const isDetected = idx === detectedIdx;
          const isHovered = idx === hoveredIdx;

          const bodyTop = Math.min(yOpen, yClose);
          const bodyHeight = Math.max(2, Math.abs(yClose - yOpen));
          const color = isUp ? "#10b981" : "#f43f5e";

          return (
            <g
              key={`${c.timestamp_utc}-${idx}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              className="cursor-crosshair"
            >
              {/* Invisible wider hit zone */}
              <rect
                x={padLeft + idx * stepX}
                y={padTop}
                width={stepX}
                height={plotH}
                fill="transparent"
              />

              {/* Hover crosshair guide line */}
              {isHovered ? (
                <line
                  x1={cx}
                  x2={cx}
                  y1={padTop}
                  y2={padTop + plotH}
                  stroke="rgba(226, 232, 240, 0.28)"
                  strokeDasharray="2 2"
                />
              ) : null}

              {/* High-Low Wick */}
              <line
                x1={cx}
                x2={cx}
                y1={yHigh}
                y2={yLow}
                stroke={color}
                strokeWidth={isDetected ? 1.9 : 1.2}
                filter={isDetected ? `url(#${glowFilterId})` : undefined}
              />

              {/* Open-Close Body */}
              <rect
                x={cx - bodyW / 2}
                y={bodyTop}
                width={bodyW}
                height={bodyHeight}
                rx={1.2}
                fill={color}
                fillOpacity={isDetected ? 1 : 0.85}
                stroke={isDetected ? "#f8fafc" : "none"}
                strokeWidth={isDetected ? 0.9 : 0}
                filter={isDetected ? `url(#${glowFilterId})` : undefined}
              />

              {/* Soft Glowing Beacon Dot Above/Below Detected Candle */}
              {isDetected ? (
                <circle
                  cx={cx}
                  cy={
                    patternBias === "BULLISH"
                      ? Math.min(height - 5, yLow + 6)
                      : Math.max(5, yHigh - 6)
                  }
                  r={3.2}
                  fill={accentStroke}
                  filter={`url(#${glowFilterId})`}
                />
              ) : null}
            </g>
          );
        })}
      </svg>

      {/* Crisp OHLCV Readout Strip for Detected or Hovered Candle */}
      {activeCandle ? (
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-white/[0.06] pt-1.5 font-mono text-[10px] text-slate-400 tabular-nums">
          <span className="text-slate-300">
            {activeLabel}: {formatIstTime(activeCandle.timestamp_utc)}
          </span>
          <div className="flex flex-wrap items-center gap-2">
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
        </div>
      ) : null}
    </div>
  );
}

export function LiveCandlestickPanel({
  initialData,
  actionableOnly,
  tierFilter,
  onSelectTicker,
}: LiveCandlestickPanelProps) {
  const [liveOverride, setLiveOverride] = useState<{
    data: LiveCandlesticksResponse;
    baseGeneratedUtc: string;
  } | null>(null);
  const [timeframe, setTimeframe] = useState<CandlestickTimeframe>(
    initialData.timeframe
  );
  const [patternFilter, setPatternFilter] = useState<PatternFilterId>("ALL");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [secondsLeft, setSecondsLeft] = useState(AUTO_REFRESH_INTERVAL_SEC);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const data =
    liveOverride &&
    liveOverride.baseGeneratedUtc === initialData.generated_utc
      ? liveOverride.data
      : initialData;

  const runLiveRefresh = useCallback(async () => {
    setScanning(true);
    setScanError(null);
    try {
      const fresh = await fetchLiveCandlesticks();
      setLiveOverride({
        data: fresh,
        baseGeneratedUtc: initialData.generated_utc,
      });
      setSecondsLeft(AUTO_REFRESH_INTERVAL_SEC);
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : "Failed to refresh candlestick scan"
      );
    } finally {
      setScanning(false);
    }
  }, [initialData.generated_utc]);

  // 60-second auto-refresh countdown loop
  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          void runLiveRefresh();
          return AUTO_REFRESH_INTERVAL_SEC;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, runLiveRefresh]);

  const policySignals = useMemo(
    () =>
      data.signals.filter((s) =>
        matchesPolicyFilter(s, actionableOnly, tierFilter)
      ),
    [data.signals, actionableOnly, tierFilter]
  );

  const countsByTimeframe = useMemo(() => {
    let c5 = 0;
    let c15 = 0;
    for (const s of policySignals) {
      if (s.timeframe === "5m") c5 += 1;
      else if (s.timeframe === "15m") c15 += 1;
    }
    return { "5m": c5, "15m": c15 };
  }, [policySignals]);

  const timeframeSignals = useMemo(
    () => policySignals.filter((s) => s.timeframe === timeframe),
    [policySignals, timeframe]
  );

  const visibleSignals = useMemo(
    () =>
      timeframeSignals.filter((s) =>
        matchesPatternFilter(s.pattern_name, patternFilter)
      ),
    [timeframeSignals, patternFilter]
  );

  const pillCounts = useMemo(() => {
    const counts: Record<PatternFilterId, number> = {
      ALL: timeframeSignals.length,
      Hammer: 0,
      "Shooting Star": 0,
      "Piercing Line": 0,
      "Gravestone Doji": 0,
      Engulfing: 0,
    };
    for (const sig of timeframeSignals) {
      for (const pill of PATTERN_FILTER_PILLS) {
        if (
          pill.id !== "ALL" &&
          matchesPatternFilter(sig.pattern_name, pill.id)
        ) {
          counts[pill.id] += 1;
        }
      }
    }
    return counts;
  }, [timeframeSignals]);

  return (
    <section
      id="section-candlesticks"
      className="scroll-mt-32 rounded-2xl border border-white/[0.07] bg-[#0d1322]/80 p-4 shadow-[0_12px_40px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl sm:p-5"
    >
      {/* Header & Live Auto-Refresh Controls */}
      <div className="mb-4 flex flex-col gap-3 border-b border-white/[0.06] pb-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#10b981]/30 bg-[#10b981]/12 text-[#10b981]">
            <CandlestickChart className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-slate-50 sm:text-[15px]">
                Panel 6 &mdash; Live Intraday Candlestick Pattern Scanner
              </h2>
              <span className="rounded-md border border-[#38bdf8]/35 bg-[#38bdf8]/12 px-2 py-0.5 font-mono text-[10px] text-[#7dd3fc] tabular-nums">
                {data.supported_patterns.length} Detectors Active
              </span>
            </div>
            <p className="text-xs text-slate-400">
              OHLC body/wick engine across tracked NSE equities &middot; Updated{" "}
              <span className="font-mono text-slate-300 tabular-nums">
                {formatShortUtc(data.generated_utc)}
              </span>
            </p>
          </div>
        </div>

        {/* Crisp Segmented Timeframe (5m / 15m) + 60s Live Auto-Refresh + Manual Scan */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Candlestick timeframe"
            className="inline-flex rounded-xl border border-white/[0.08] bg-[#070b15] p-0.5 font-mono text-xs"
          >
            {(["5m", "15m"] as const).map((tf) => {
              const active = timeframe === tf;
              return (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`min-h-[34px] rounded-lg px-3 py-1 transition-all duration-200 tabular-nums ${
                    active
                      ? "bg-[#38bdf8]/18 font-semibold text-[#7dd3fc] ring-1 ring-[#38bdf8]/45 shadow-[0_0_12px_rgba(56,189,248,0.16)]"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {tf}{" "}
                  <span className="text-[10px] opacity-75">
                    ({countsByTimeframe[tf]})
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              setAutoRefresh((prev) => !prev);
              setSecondsLeft(AUTO_REFRESH_INTERVAL_SEC);
            }}
            aria-pressed={autoRefresh}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 py-1 font-mono text-xs transition-all duration-200 tabular-nums ${
              autoRefresh
                ? "border-[#10b981]/40 bg-[#10b981]/14 text-emerald-200"
                : "border-white/[0.08] bg-[#070b15] text-slate-400 hover:text-slate-200"
            }`}
          >
            <Radio
              className={`h-3.5 w-3.5 ${
                autoRefresh ? "animate-pulse text-[#10b981]" : "text-slate-500"
              }`}
            />
            <span>
              {autoRefresh ? `Auto 60s (${secondsLeft}s)` : "Auto Off"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void runLiveRefresh()}
            disabled={scanning}
            aria-label="Refresh candlestick scanner now"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-1 font-mono text-xs text-slate-200 transition-all duration-200 hover:border-white/[0.16] hover:bg-white/[0.08] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${scanning ? "animate-spin text-[#38bdf8]" : ""}`}
            />
            <span>Scan</span>
          </button>
        </div>
      </div>

      {/* Crisp Pattern Filter Pills */}
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {PATTERN_FILTER_PILLS.map((pill) => {
          const active = patternFilter === pill.id;
          const count = pillCounts[pill.id];
          return (
            <button
              key={pill.id}
              type="button"
              onClick={() => setPatternFilter(pill.id)}
              className={`min-h-[34px] rounded-full border px-3 py-1 font-mono text-[11px] transition-all duration-200 tabular-nums ${
                active
                  ? "border-[#38bdf8]/50 bg-[#38bdf8]/16 font-semibold text-[#7dd3fc] shadow-[0_0_14px_rgba(56,189,248,0.18)]"
                  : "border-white/[0.08] bg-[#070b15]/85 text-slate-400 hover:border-white/[0.16] hover:text-slate-200"
              }`}
            >
              {pill.label}{" "}
              <span className="ml-0.5 text-[10px] opacity-75">({count})</span>
            </button>
          );
        })}
      </div>

      {scanError ? (
        <div className="mb-3 rounded-xl border border-[#f43f5e]/35 bg-[#f43f5e]/10 px-3 py-2 font-mono text-xs text-rose-200">
          Scanner refresh error: {scanError}
        </div>
      ) : null}

      {/* Signal Cards Grid */}
      {visibleSignals.length === 0 ? (
        <div className="rounded-xl border border-white/[0.07] bg-[#070b15]/75 py-10 text-center text-xs text-slate-400">
          No <span className="font-mono text-slate-200">{patternFilter}</span>{" "}
          patterns detected on the{" "}
          <span className="font-mono text-slate-200">{timeframe}</span>{" "}
          timeframe right now.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          {visibleSignals.map((sig: CandlestickSignalItem) => {
            const confPct = Math.round(sig.confidence * 100);
            const isBull = sig.pattern_bias === "BULLISH";
            const isBear = sig.pattern_bias === "BEARISH";

            return (
              <article
                key={`${sig.nse_ticker}-${sig.timeframe}-${sig.pattern_name}-${sig.detected_at_utc}`}
                onClick={() => onSelectTicker(sig.nse_ticker)}
                className="cursor-pointer rounded-xl border border-white/[0.07] bg-[#090f1d]/90 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-all duration-200 hover:border-[#38bdf8]/40"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectTicker(sig.nse_ticker);
                        }}
                        className="inline-flex items-center gap-0.5 font-mono text-sm font-bold text-slate-50 transition-colors hover:text-[#38bdf8]"
                      >
                        {sig.nse_ticker}
                        <ArrowUpRight className="h-3 w-3 text-slate-500" />
                      </button>
                      <TradeSuggestionBadge
                        suggestion={sig.trade_suggestion}
                        techTier={sig.tech_tier}
                        lastPrice={sig.last_price}
                        isActionable={sig.is_actionable_under_500}
                      />
                      <TechTierBadge tier={sig.tech_tier} />
                      <span className="rounded border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                        {sig.timeframe}
                      </span>
                      <ReversalBiasBadge
                        bias={sig.pattern_bias}
                        patternName={sig.pattern_name}
                      />
                    </div>
                    <p className="mt-1 truncate text-[11px] text-slate-400">
                      {sig.company_name}
                    </p>
                  </div>

                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="text-base font-bold tracking-tight text-slate-50">
                      {formatInr(sig.last_price)}
                    </div>
                    <div className="flex items-center justify-end gap-1 text-[10px] text-slate-400">
                      <Activity className="h-2.5 w-2.5 text-[#38bdf8]" />
                      <span>Conf {formatPct(sig.confidence, 0)}</span>
                    </div>
                  </div>
                </div>

                {/* Gradient Confidence Progress Strip */}
                <div className="mt-3 flex items-center gap-2.5 font-mono text-[10px] text-slate-400 tabular-nums">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.06] ring-1 ring-white/[0.05]">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r ${
                        isBull
                          ? "from-[#059669] via-[#10b981] to-teal-300"
                          : isBear
                            ? "from-rose-600 via-[#f43f5e] to-pink-300"
                            : "from-indigo-500 to-[#38bdf8]"
                      }`}
                      style={{
                        width: `${Math.min(100, Math.max(8, confPct))}%`,
                      }}
                    />
                  </div>
                  <span>Detected {formatIstTime(sig.detected_at_utc)}</span>
                </div>

                {/* Mini SVG OHLC Candlestick Chart Highlighting Detected Bar */}
                <MiniCandlestickChart
                  candles={sig.recent_candles}
                  detectedAtUtc={sig.detected_at_utc}
                  patternName={sig.pattern_name}
                  patternBias={sig.pattern_bias}
                />
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
