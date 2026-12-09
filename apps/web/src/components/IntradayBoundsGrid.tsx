"use client";

import { useMemo, useState } from "react";
import { BarChart3, Search, X } from "lucide-react";
import {
  formatInr,
  formatPct,
  formatSignedPct,
  type IntradayBoundsResponse,
  type IntradayStockBoundsItem,
  type PredictionDirection,
} from "@/lib/api";
import { DirectionBadge } from "./badges";

interface IntradayBoundsGridProps {
  intradayBounds: IntradayBoundsResponse;
  searchQuery: string;
  onSearchChange: (q: string) => void;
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
    <div className="mt-3">
      {/* Horizontal Range Meter */}
      <div className="relative h-3 w-full rounded-full bg-slate-800/90 ring-1 ring-slate-700/70">
        {/* Outer calibrated [q10, q90] tail band (full track tint) */}
        <div className="absolute inset-0 rounded-full bg-gradient-to-r from-rose-500/20 via-slate-700/20 to-emerald-500/20" />

        {/* Inner [q50 Low -> Open] bearish median band */}
        <div
          className="absolute top-0.5 bottom-0.5 rounded-l-full bg-rose-500/70"
          style={{
            left: `${lowQ50Pos}%`,
            width: `${Math.max(0, openPos - lowQ50Pos)}%`,
          }}
        />

        {/* Inner [Open -> q50 High] bullish median band */}
        <div
          className="absolute top-0.5 bottom-0.5 rounded-r-full bg-emerald-500/75"
          style={{
            left: `${openPos}%`,
            width: `${Math.max(0, highQ50Pos - openPos)}%`,
          }}
        />

        {/* Reference Open anchor tick */}
        <div
          className="absolute -top-1 -bottom-1 w-0.5 rounded-full bg-white shadow shadow-black"
          style={{ left: `${openPos}%` }}
          title={`Reference Open: ${formatInr(item.reference_open_price)}`}
        />
      </div>

      {/* Numeric Readout */}
      <div className="mt-2.5 grid grid-cols-3 gap-1.5 font-mono text-[10px] tabular-nums">
        <div>
          <span className="text-slate-500">LOW (q50 / q10)</span>
          <div className="mt-0.5 text-xs font-semibold text-rose-300">
            {formatInr(item.pred_low)}
          </div>
          <div className="text-slate-500">
            q10 {formatInr(item.pred_low_q10)} (
            {formatSignedPct(item.low_return_quantiles.q50, 1)})
          </div>
        </div>

        <div className="text-center">
          <span className="text-slate-500">REF OPEN</span>
          <div className="mt-0.5 text-xs font-semibold text-slate-100">
            {formatInr(item.reference_open_price)}
          </div>
          <div className="text-slate-500">
            Conf {formatPct(item.confidence, 0)}
          </div>
        </div>

        <div className="text-right">
          <span className="text-slate-500">HIGH (q50 / q90)</span>
          <div className="mt-0.5 text-xs font-semibold text-emerald-300">
            {formatInr(item.pred_high)}
          </div>
          <div className="text-slate-500">
            q90 {formatInr(item.pred_high_q90)} (
            {formatSignedPct(item.high_return_quantiles.q50, 1)})
          </div>
        </div>
      </div>
    </div>
  );
}

export function IntradayBoundsGrid({
  intradayBounds,
  searchQuery,
  onSearchChange,
}: IntradayBoundsGridProps) {
  const [directionFilter, setDirectionFilter] = useState<
    "ALL" | PredictionDirection
  >("ALL");
  const [sortBy, setSortBy] = useState<SortKey>("range");

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = intradayBounds.items.filter((item) => {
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
  }, [intradayBounds.items, searchQuery, directionFilter, sortBy]);

  return (
    <section
      id="intraday-bounds-panel"
      className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4 shadow-lg shadow-black/20"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-sky-400" />
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-slate-100">
              Panel 3 &mdash; Intraday Range Stock Cards (Calibrated q10 / q50 /
              q90)
            </h2>
            <p className="text-xs text-slate-400">
              Outer track: 80% conformal interval [q10, q90] &middot; Inner bar:
              median [q50 Low, q50 High] &middot; White tick: Reference Open
            </p>
          </div>
        </div>

        {/* Search & Filter Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search ticker or company..."
              className="w-48 rounded-md border border-slate-700/90 bg-slate-950 py-1 pr-7 pl-8 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500/60 focus:outline-none sm:w-56"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => onSearchChange("")}
                aria-label="Clear ticker search"
                className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <div className="inline-flex rounded-md border border-slate-800 bg-slate-950 p-0.5 font-mono text-[10px]">
            {(["ALL", "BULLISH", "NEUTRAL", "BEARISH"] as const).map((dir) => (
              <button
                key={dir}
                type="button"
                onClick={() => setDirectionFilter(dir)}
                className={`rounded px-2 py-1 transition ${
                  directionFilter === dir
                    ? "bg-slate-800 text-slate-100"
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
            className="rounded-md border border-slate-700/90 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-200 focus:border-sky-500/60 focus:outline-none"
          >
            <option value="range">Sort: Expected Range %</option>
            <option value="confidence">Sort: Confidence</option>
            <option value="ticker">Sort: Ticker A-Z</option>
          </select>
        </div>
      </div>

      {filteredItems.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500">
          No NSE stocks match &ldquo;{searchQuery}&rdquo; under the selected
          filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filteredItems.map((item) => {
            const expectedRangePct =
              item.high_return_quantiles.q50 - item.low_return_quantiles.q50;

            return (
              <article
                key={item.nse_ticker}
                className="rounded-lg border border-slate-800/90 bg-slate-950/75 p-3.5 transition hover:border-slate-700"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h3 className="font-mono text-sm font-semibold text-slate-100">
                        {item.nse_ticker}
                      </h3>
                      <DirectionBadge direction={item.direction} />
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-slate-400">
                      {item.company_name}
                    </p>
                  </div>

                  <div className="shrink-0 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-right font-mono tabular-nums">
                    <div className="text-[9px] text-sky-300/80 uppercase">
                      Exp Range
                    </div>
                    <div className="text-xs font-semibold text-sky-200">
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
