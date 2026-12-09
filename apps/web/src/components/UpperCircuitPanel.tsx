"use client";

import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Flame,
  Gauge,
  Search,
  TrendingUp,
  X,
} from "lucide-react";
import {
  formatInr,
  formatSignedPctPoints,
  matchesPolicyFilter,
  type TierFilter,
  type UpperCircuitResponse,
  type UpperCircuitWatchItem,
} from "@/lib/api";
import { TechTierBadge, TradeSuggestionBadge } from "./badges";

interface UpperCircuitPanelProps {
  upperCircuit: UpperCircuitResponse;
  actionableOnly: boolean;
  tierFilter: TierFilter;
  onSelectTicker: (ticker: string) => void;
}

type CircuitFilter = "ALL" | "NEAR_UC";
type CircuitSort = "proximity" | "upside" | "gap";

function CircuitProximityMeter({ item }: { item: UpperCircuitWatchItem }) {
  const minVal = item.lower_circuit_price;
  const maxVal = item.upper_circuit_price;
  const span = Math.max(maxVal - minVal, 1e-6);

  const toPct = (price: number) =>
    Math.min(100, Math.max(0, ((price - minVal) / span) * 100));

  const prevClosePos = toPct(item.prev_close);
  const openingBidPos = toPct(item.opening_bid_price);
  const predPeakPos = toPct(item.predicted_peak_price);
  // Highlight final 2.5% upper circuit zone on the right end of the circuit band
  const nearZoneStartPrice = maxVal / 1.025;
  const nearZoneLeft = toPct(nearZoneStartPrice);

  const isPositiveGap = item.opening_bid_gap_pct >= 0;

  return (
    <div className="mt-3">
      <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] tabular-nums">
        <span className="text-slate-400">
          LC {formatInr(item.lower_circuit_price)}
        </span>
        <span
          className={
            item.near_upper_circuit
              ? "font-semibold text-amber-300"
              : "text-slate-300"
          }
        >
          Dist to UC: {item.distance_to_upper_circuit_pct.toFixed(2)}%
        </span>
        <span className="font-semibold text-emerald-300">
          UC {formatInr(item.upper_circuit_price)}
        </span>
      </div>

      {/* Horizontal Circuit Band Proximity Track */}
      <div className="relative h-3 w-full overflow-hidden rounded-full bg-slate-800/90 ring-1 ring-white/10">
        {/* Highlighted Upper Circuit Danger/Breakout Zone (within 2.5% of UC) */}
        <div
          className="absolute top-0 right-0 bottom-0 bg-amber-400/25"
          style={{ left: `${nearZoneLeft}%` }}
          title="Within 2.5% of Upper Circuit"
        />

        {/* Predicted Intraday Peak projection shadow */}
        {predPeakPos > openingBidPos ? (
          <div
            className="absolute top-0.5 bottom-0.5 bg-emerald-400/25"
            style={{
              left: `${openingBidPos}%`,
              width: `${Math.max(0, predPeakPos - openingBidPos)}%`,
            }}
          />
        ) : null}

        {/* Fill from Prev Close to Opening Bid */}
        <div
          className={`absolute top-0.5 bottom-0.5 rounded-full ${
            item.near_upper_circuit
              ? "bg-gradient-to-r from-emerald-400 via-amber-400 to-amber-300"
              : isPositiveGap
                ? "bg-gradient-to-r from-emerald-500/75 to-emerald-400"
                : "bg-gradient-to-r from-rose-500/80 to-rose-400/70"
          }`}
          style={{
            left: `${Math.min(prevClosePos, openingBidPos)}%`,
            width: `${Math.max(1.5, Math.abs(openingBidPos - prevClosePos))}%`,
          }}
        />

        {/* Prev Close tick */}
        <div
          className="absolute top-0 bottom-0 w-0.5 bg-slate-400/80"
          style={{ left: `${prevClosePos}%` }}
          title={`Prev Close: ${formatInr(item.prev_close)}`}
        />

        {/* Opening Bid Glowing Pin */}
        <div
          className={`absolute top-0 bottom-0 w-1 -translate-x-1/2 rounded-full ${
            item.near_upper_circuit
              ? "bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.95)]"
              : "bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)]"
          }`}
          style={{ left: `${openingBidPos}%` }}
          title={`Opening Bid: ${formatInr(item.opening_bid_price)}`}
        />
      </div>
    </div>
  );
}

export function UpperCircuitPanel({
  upperCircuit,
  actionableOnly,
  tierFilter,
  onSelectTicker,
}: UpperCircuitPanelProps) {
  const [filterMode, setFilterMode] = useState<CircuitFilter>("ALL");
  const [sortBy, setSortBy] = useState<CircuitSort>("proximity");
  const [query, setQuery] = useState("");
  const [showAllRows, setShowAllRows] = useState(false);

  const policyItems = useMemo(
    () =>
      upperCircuit.items.filter((i) =>
        matchesPolicyFilter(i, actionableOnly, tierFilter)
      ),
    [upperCircuit.items, actionableOnly, tierFilter]
  );

  const nearCount = useMemo(
    () => policyItems.filter((i) => i.near_upper_circuit).length,
    [policyItems]
  );

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = policyItems.filter((item) => {
      if (filterMode === "NEAR_UC" && !item.near_upper_circuit) {
        return false;
      }
      if (!q) return true;
      return (
        item.nse_ticker.toLowerCase().includes(q) ||
        item.company_name.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === "upside") {
        return b.next_day_upside_pct - a.next_day_upside_pct;
      }
      if (sortBy === "gap") {
        return b.opening_bid_gap_pct - a.opening_bid_gap_pct;
      }
      if (a.near_upper_circuit !== b.near_upper_circuit) {
        return a.near_upper_circuit ? -1 : 1;
      }
      return a.distance_to_upper_circuit_pct - b.distance_to_upper_circuit_pct;
    });
  }, [policyItems, filterMode, sortBy, query]);

  const displayedItems =
    showAllRows || query.trim() || filterMode === "NEAR_UC"
      ? filteredItems
      : filteredItems.slice(0, 9);

  return (
    <section
      id="section-upper-circuit"
      className="scroll-mt-32 rounded-2xl border border-white/10 bg-slate-900/55 p-4 shadow-[0_8px_32px_rgba(0,0,0,0.35)] backdrop-blur-md sm:p-5"
    >
      <div className="mb-4 flex flex-col gap-3 border-b border-white/10 pb-3.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2">
          <Gauge className="h-4 w-4 shrink-0 text-amber-400" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-slate-100 sm:text-[15px]">
                Panel 5 &mdash; Upper Circuit &amp; Pre-Open Bid Analyzer
              </h2>
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300 tabular-nums">
                <Flame className="h-3 w-3" />
                {nearCount} Near UC (&le;2.5%)
              </span>
            </div>
            <p className="text-xs text-slate-400">
              NSE circuit bands (5% / 10% / 20%) &middot; Pre-open opening bid
              gap &middot; Calibrated peak/low &amp; next-day upside (
              <span className="font-mono tabular-nums">
                {upperCircuit.trade_date}
              </span>
              )
            </p>
          </div>
        </div>

        {/* Filter, Search & Sort Controls */}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative flex-1 sm:flex-initial">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter ticker..."
              className="min-h-[40px] w-full rounded-xl border border-white/10 bg-[#0c1220] py-1.5 pr-8 pl-9 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400/60 focus:outline-none sm:min-h-[36px] sm:w-44"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear circuit ticker filter"
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <div className="grid flex-1 grid-cols-2 rounded-xl border border-white/10 bg-[#0c1220] p-0.5 font-mono text-[10px] sm:inline-flex sm:flex-initial">
              <button
                type="button"
                onClick={() => setFilterMode("ALL")}
                className={`min-h-[36px] rounded-lg px-2.5 py-1 transition sm:min-h-[30px] ${
                  filterMode === "ALL"
                    ? "bg-white/10 font-semibold text-slate-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                All ({policyItems.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("NEAR_UC")}
                className={`min-h-[36px] rounded-lg px-2.5 py-1 transition sm:min-h-[30px] ${
                  filterMode === "NEAR_UC"
                    ? "bg-amber-500/20 font-semibold text-amber-200"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Near UC ({nearCount})
              </button>
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as CircuitSort)}
              aria-label="Sort upper circuit watch items"
              className="min-h-[40px] rounded-xl border border-white/10 bg-[#0c1220] px-2.5 py-1.5 font-mono text-xs text-slate-200 focus:border-amber-400/60 focus:outline-none sm:min-h-[36px]"
            >
              <option value="proximity">UC Proximity</option>
              <option value="upside">Next-Day Upside</option>
              <option value="gap">Pre-Open Gap</option>
            </select>
          </div>
        </div>
      </div>

      {displayedItems.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500">
          No NSE equities currently match the Upper Circuit filter.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {displayedItems.map((item) => {
              const positiveUpside = item.next_day_upside_pct >= 0;
              const positiveGap = item.opening_bid_gap_pct >= 0;

              return (
                <article
                  key={item.nse_ticker}
                  className={`rounded-xl border p-3.5 transition ${
                    item.near_upper_circuit
                      ? "border-amber-400/40 bg-gradient-to-b from-amber-500/[0.08] to-[#0c1220]/95 shadow-[0_0_20px_rgba(251,191,36,0.08)]"
                      : "border-white/10 bg-[#0c1220]/90 hover:border-white/20"
                  }`}
                >
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectTicker(item.nse_ticker)}
                          className="inline-flex items-center gap-0.5 font-mono text-sm font-semibold text-slate-100 hover:text-sky-300"
                        >
                          {item.nse_ticker}
                          <ArrowUpRight className="h-3 w-3 text-slate-500" />
                        </button>
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            item.last_price < 500
                              ? "text-emerald-300/90"
                              : "text-slate-400"
                          }`}
                        >
                          {formatInr(item.last_price)}
                        </span>
                        <TradeSuggestionBadge
                          suggestion={item.trade_suggestion}
                          techTier={item.tech_tier}
                          lastPrice={item.last_price}
                          isActionable={item.is_actionable_under_500}
                        />
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <TechTierBadge tier={item.tech_tier} />
                        <span className="rounded border border-white/10 bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-slate-300 tabular-nums">
                          {item.circuit_band_pct}% Band
                        </span>
                        {item.near_upper_circuit ? (
                          <span className="inline-flex items-center gap-1 rounded border border-amber-400/45 bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9px] font-semibold tracking-wider text-amber-200 uppercase">
                            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-300" />
                            Near UC
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-slate-400">
                        {item.company_name}
                      </p>
                    </div>

                    {/* Next-Day Upside Badge */}
                    <div
                      className={`shrink-0 rounded-lg border px-2 py-1 text-right font-mono tabular-nums ${
                        positiveUpside
                          ? "border-emerald-400/35 bg-emerald-500/12 text-emerald-200"
                          : "border-rose-400/35 bg-rose-500/12 text-rose-200"
                      }`}
                    >
                      <div className="flex items-center justify-end gap-0.5 text-[9px] tracking-wider opacity-80 uppercase">
                        <TrendingUp className="h-2.5 w-2.5" />
                        Next-Day
                      </div>
                      <div className="text-xs font-semibold">
                        {formatSignedPctPoints(item.next_day_upside_pct, 2)}
                      </div>
                    </div>
                  </div>

                  {/* Visual Proximity Meter */}
                  <CircuitProximityMeter item={item} />

                  {/* Opening Bid vs Upper Circuit + Predicted Peak / Low Grid */}
                  <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 font-mono text-[10px] tabular-nums">
                    <div className="min-w-0">
                      <span className="block text-[9px] tracking-wider text-slate-500 uppercase">
                        Open Bid
                      </span>
                      <div className="mt-0.5 truncate text-xs font-semibold text-slate-100">
                        {formatInr(item.opening_bid_price)}
                      </div>
                      <div
                        className={`text-[10px] ${
                          positiveGap ? "text-emerald-400" : "text-rose-400"
                        }`}
                      >
                        {formatSignedPctPoints(item.opening_bid_gap_pct, 2)}
                      </div>
                    </div>

                    <div className="min-w-0 border-x border-white/[0.06] px-1 text-center">
                      <span className="block text-[9px] tracking-wider text-slate-500 uppercase">
                        Pred Low / Peak
                      </span>
                      <div className="mt-0.5 truncate text-[11px] font-semibold text-emerald-300">
                        {formatInr(item.predicted_peak_price)}
                      </div>
                      <div className="truncate text-[10px] text-rose-300/85">
                        L {formatInr(item.predicted_low_price)}
                      </div>
                    </div>

                    <div className="min-w-0 text-right">
                      <span className="block text-[9px] tracking-wider text-slate-500 uppercase">
                        Upper Circuit
                      </span>
                      <div className="mt-0.5 truncate text-xs font-semibold text-amber-300">
                        {formatInr(item.upper_circuit_price)}
                      </div>
                      <div className="truncate text-[10px] text-slate-500">
                        Prev {formatInr(item.prev_close)}
                      </div>
                    </div>
                  </div>

                  {/* Signal Note */}
                  <p className="mt-2.5 line-clamp-2 text-[11px] leading-relaxed text-slate-400">
                    {item.signal_note}
                  </p>
                </article>
              );
            })}
          </div>

          {!query.trim() &&
          filterMode === "ALL" &&
          filteredItems.length > 9 ? (
            <div className="mt-4 flex justify-center">
              <button
                type="button"
                onClick={() => setShowAllRows((prev) => !prev)}
                className="min-h-[40px] rounded-xl border border-white/10 bg-white/[0.04] px-4 py-1.5 font-mono text-xs text-slate-300 transition hover:border-white/20 hover:bg-white/[0.08]"
              >
                {showAllRows
                  ? "Show Top 9 Closest to Upper Circuit"
                  : `Show All ${filteredItems.length} Tracked Equities`}
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
