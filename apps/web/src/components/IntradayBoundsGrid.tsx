"use client";

import { useMemo, useState } from "react";
import { ArrowUpRight, BarChart3, Search, X } from "lucide-react";
import {
  formatInr,
  formatPct,
  formatSignedPct,
  matchesPolicyFilter,
  type IntradayBoundsResponse,
  type IntradayStockBoundsItem,
  type PredictionDirection,
  type TierFilter,
} from "@/lib/api";
import { DirectionBadge, TechTierBadge, TradeSuggestionBadge } from "./badges";

interface IntradayBoundsGridProps {
  intradayBounds: IntradayBoundsResponse;
  actionableOnly: boolean;
  tierFilter: TierFilter;
  onShowAllStocks?: () => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelectTicker: (ticker: string) => void;
}

type SortKey = "range" | "confidence" | "ticker";

function RangeMeter({ item }: { item: IntradayStockBoundsItem }) {
  const minVal = item.pred_low_q10;
  const maxVal = item.pred_high_q90;
  const totalSpan = Math.max(maxVal - minVal, 1e-6);

  const toPercent = (price: number) =>
    Math.min(100, Math.max(0, ((price - minVal) / totalSpan) * 100));

  const lowQ50Pos = toPercent(item.pred_low);
  const openPos = toPercent(item.reference_open_price);
  const highQ50Pos = toPercent(item.pred_high);

  return (
    <div className="mt-4">
      {/* Sleek Gradient Range Meter with Crisp White Open Anchor Marker */}
      <div className="relative h-3 w-full rounded-full bg-[#060912] ring-1 ring-white/[0.08]">
        {/* Calibrated 80% [q10, q90] outer interval */}
        <div className="absolute inset-0 rounded-full bg-gradient-to-r from-[#f43f5e]/18 via-slate-700/12 to-[#10b981]/18" />

        {/* Median [q50 Low -> Open] gradient band */}
        <div
          className="absolute top-0.5 bottom-0.5 rounded-l-full bg-gradient-to-r from-[#f43f5e] via-rose-400/85 to-rose-400/55"
          style={{
            left: `${lowQ50Pos}%`,
            width: `${Math.max(0, openPos - lowQ50Pos)}%`,
          }}
        />

        {/* Median [Open -> q50 High] gradient band */}
        <div
          className="absolute top-0.5 bottom-0.5 rounded-r-full bg-gradient-to-r from-emerald-400/55 via-[#10b981]/90 to-[#10b981]"
          style={{
            left: `${openPos}%`,
            width: `${Math.max(0, highQ50Pos - openPos)}%`,
          }}
        />

        {/* Crisp White Reference Open Anchor Pin + Marker Dot */}
        <div
          className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 rounded-full bg-white shadow-[0_0_10px_rgba(255,255,255,0.95)]"
          style={{ left: `${openPos}%` }}
          title={`Reference Open: ${formatInr(item.reference_open_price)}`}
        >
          <span className="absolute top-1/2 left-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#060912] bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]" />
        </div>
      </div>

      {/* Large Readable Low / Open / High JetBrains Mono Callouts */}
      <div className="mt-3.5 grid grid-cols-3 gap-1.5 rounded-xl border border-white/[0.06] bg-[#060912]/75 px-2.5 py-2.5 font-mono tabular-nums">
        <div className="min-w-0">
          <span className="block text-[9px] tracking-wider text-slate-500 uppercase">
            Low q50
          </span>
          <div className="mt-0.5 truncate text-[13px] font-semibold text-rose-300">
            {formatInr(item.pred_low)}
          </div>
          <div className="truncate text-[10px] text-slate-500">
            q10 {formatInr(item.pred_low_q10)}
          </div>
          <div className="text-[10px] font-medium text-[#f43f5e]">
            {formatSignedPct(item.low_return_quantiles.q50, 1)}
          </div>
        </div>

        <div className="min-w-0 border-x border-white/[0.06] px-1 text-center">
          <span className="block text-[9px] tracking-wider text-slate-500 uppercase">
            Ref Open
          </span>
          <div className="mt-0.5 truncate text-[13px] font-semibold text-slate-50">
            {formatInr(item.reference_open_price)}
          </div>
          <div className="mt-1 text-[10px] text-[#38bdf8]">
            Conf {formatPct(item.confidence, 0)}
          </div>
        </div>

        <div className="min-w-0 text-right">
          <span className="block text-[9px] tracking-wider text-slate-500 uppercase">
            High q50
          </span>
          <div className="mt-0.5 truncate text-[13px] font-semibold text-emerald-300">
            {formatInr(item.pred_high)}
          </div>
          <div className="truncate text-[10px] text-slate-500">
            q90 {formatInr(item.pred_high_q90)}
          </div>
          <div className="text-[10px] font-medium text-[#10b981]">
            {formatSignedPct(item.high_return_quantiles.q50, 1)}
          </div>
        </div>
      </div>
    </div>
  );
}

export function IntradayBoundsGrid({
  intradayBounds,
  actionableOnly,
  tierFilter,
  onShowAllStocks,
  searchQuery,
  onSearchChange,
  onSelectTicker,
}: IntradayBoundsGridProps) {
  const [directionFilter, setDirectionFilter] = useState<
    "ALL" | PredictionDirection
  >("ALL");
  const [sortBy, setSortBy] = useState<SortKey>("range");

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = intradayBounds.items.filter((item) => {
      if (!matchesPolicyFilter(item, actionableOnly, tierFilter)) {
        return false;
      }
      if (directionFilter !== "ALL" && item.direction !== directionFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.nse_ticker.toLowerCase().includes(q) ||
        item.company_name.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === "ticker") {
        return a.nse_ticker.localeCompare(b.nse_ticker);
      }
      if (sortBy === "confidence") {
        return b.confidence - a.confidence;
      }
      const rangeA = a.high_return_quantiles.q50 - a.low_return_quantiles.q50;
      const rangeB = b.high_return_quantiles.q50 - b.low_return_quantiles.q50;
      return rangeB - rangeA;
    });
  }, [
    intradayBounds.items,
    actionableOnly,
    tierFilter,
    searchQuery,
    directionFilter,
    sortBy,
  ]);

  return (
    <section
      id="section-ranges"
      className="scroll-mt-32 rounded-2xl border border-white/[0.07] bg-[#0d1322]/80 p-4 shadow-[0_12px_40px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl sm:p-5"
    >
      <div className="mb-4 flex flex-col gap-3 border-b border-white/[0.06] pb-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#38bdf8]/30 bg-[#38bdf8]/12 text-[#38bdf8]">
            <BarChart3 className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-slate-50 sm:text-[15px]">
              Panel 3 &mdash; Intraday Range Stock Cards (q10 / q50 / q90)
            </h2>
            <p className="text-xs text-slate-400">
              Outer track: 80% interval [q10, q90] &middot; Inner bar: median
              [q50] &middot; White anchor: Reference Open
            </p>
          </div>
        </div>

        {/* Search, Direction Filter & Sort Toolbar */}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative flex-1 sm:flex-initial">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search ticker or company..."
              className="min-h-[40px] w-full rounded-xl border border-white/[0.08] bg-[#070b15] py-1.5 pr-8 pl-9 font-mono text-xs text-slate-100 placeholder:text-slate-500 transition-colors focus:border-[#38bdf8]/60 focus:outline-none sm:min-h-[36px] sm:w-52"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                aria-label="Clear ticker search"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <div className="grid flex-1 grid-cols-4 rounded-xl border border-white/[0.08] bg-[#070b15] p-0.5 font-mono text-[10px] sm:inline-flex sm:flex-initial">
              {(["ALL", "BULLISH", "NEUTRAL", "BEARISH"] as const).map((dir) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() => setDirectionFilter(dir)}
                  className={`min-h-[36px] rounded-lg px-2 py-1 transition-all duration-200 sm:min-h-[30px] ${
                    directionFilter === dir
                      ? "bg-white/[0.11] font-semibold text-slate-100"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {dir}
                </button>
              ))}
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              aria-label="Sort stock cards"
              className="min-h-[40px] rounded-xl border border-white/[0.08] bg-[#070b15] px-2.5 py-1.5 font-mono text-xs text-slate-200 focus:border-[#38bdf8]/60 focus:outline-none sm:min-h-[36px]"
            >
              <option value="range">Range %</option>
              <option value="confidence">Confidence</option>
              <option value="ticker">Ticker A-Z</option>
            </select>
          </div>
        </div>
      </div>

      {filteredItems.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center text-xs text-slate-500">
          <p>
            No NSE stocks match{" "}
            {searchQuery ? <>&ldquo;{searchQuery}&rdquo; </> : null}under the
            selected filter.
          </p>
          {actionableOnly && onShowAllStocks ? (
            <button
              type="button"
              onClick={onShowAllStocks}
              className="rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 py-1.5 font-mono text-[11px] text-slate-300 transition-all duration-200 hover:border-white/[0.16] hover:bg-white/[0.08]"
            >
              Show All Stocks (incl. &ge; ₹500 &amp; Non-Tech as Monitor Only)
            </button>
          ) : null}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
          {filteredItems.map((item) => {
            const expectedRangePct =
              item.high_return_quantiles.q50 - item.low_return_quantiles.q50;

            return (
              <article
                key={item.nse_ticker}
                onClick={() => onSelectTicker(item.nse_ticker)}
                className="group cursor-pointer rounded-xl border border-white/[0.07] bg-[#090f1d]/90 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-all duration-200 hover:border-[#38bdf8]/45 hover:shadow-[0_0_24px_rgba(56,189,248,0.1)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectTicker(item.nse_ticker);
                        }}
                        className="inline-flex items-center gap-1 font-mono text-sm font-bold text-slate-50 transition-colors group-hover:text-[#38bdf8]"
                      >
                        {item.nse_ticker}
                        <ArrowUpRight className="h-3 w-3 text-slate-500 transition-colors group-hover:text-[#38bdf8]" />
                      </button>
                      <TradeSuggestionBadge
                        suggestion={item.trade_suggestion}
                        techTier={item.tech_tier}
                        lastPrice={item.last_price}
                        isActionable={item.is_actionable_under_500}
                      />
                    </div>
                    <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums">
                      <span
                        className={`text-base font-bold tracking-tight ${
                          item.last_price < 500
                            ? "text-slate-50"
                            : "text-slate-300"
                        }`}
                      >
                        {formatInr(item.last_price)}
                      </span>
                      <span className="text-[10px] text-slate-500">LTP</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <TechTierBadge tier={item.tech_tier} />
                      <DirectionBadge direction={item.direction} />
                    </div>
                    <p className="mt-1.5 truncate text-[11px] text-slate-400">
                      {item.company_name}
                    </p>
                  </div>

                  <div className="shrink-0 rounded-xl border border-[#38bdf8]/30 bg-[#38bdf8]/10 px-2.5 py-1.5 text-right font-mono tabular-nums">
                    <div className="text-[9px] tracking-wider text-[#7dd3fc]/80 uppercase">
                      Exp Range
                    </div>
                    <div className="text-sm font-bold text-[#7dd3fc]">
                      {formatPct(expectedRangePct, 2)}
                    </div>
                  </div>
                </div>

                <RangeMeter item={item} />
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
