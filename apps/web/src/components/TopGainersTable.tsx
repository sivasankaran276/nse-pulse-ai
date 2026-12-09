"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowUpRight, Flame, Link2 } from "lucide-react";
import {
  formatInr,
  formatPct,
  matchesPolicyFilter,
  type TierFilter,
  type TopGainerItem,
  type TopGainersResponse,
} from "@/lib/api";
import {
  DirectionBadge,
  HorizonBadge,
  MomentumBadge,
  TechTierBadge,
  TradeSuggestionBadge,
} from "./badges";

interface TopGainersTableProps {
  topGainers: TopGainersResponse;
  actionableOnly: boolean;
  tierFilter: TierFilter;
  onSelectCatalyst: (catalystId: string) => void;
  onSelectTicker: (ticker: string) => void;
}

type SortField = "rank" | "confidence" | "span";
type SortDir = "asc" | "desc";

function spanRatio(item: TopGainerItem): number {
  return (item.pred_high - item.pred_low) / Math.max(item.pred_low, 1);
}

function SortIcon({
  field,
  activeField,
  dir,
}: {
  field: SortField;
  activeField: SortField;
  dir: SortDir;
}) {
  if (field !== activeField) {
    return <ArrowUpDown className="h-3 w-3 text-slate-600" />;
  }
  return dir === "asc" ? (
    <ArrowUp className="h-3 w-3 text-emerald-400" />
  ) : (
    <ArrowDown className="h-3 w-3 text-emerald-400" />
  );
}

export function TopGainersTable({
  topGainers,
  actionableOnly,
  tierFilter,
  onSelectCatalyst,
  onSelectTicker,
}: TopGainersTableProps) {
  const [sortField, setSortField] = useState<SortField>("rank");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [showAllRanked, setShowAllRanked] = useState(false);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir(field === "rank" ? "asc" : "desc");
    }
  };

  const sortedItems = useMemo(() => {
    const mult = sortDir === "asc" ? 1 : -1;
    return topGainers.items
      .filter((item) => matchesPolicyFilter(item, actionableOnly, tierFilter))
      .sort((a, b) => {
        if (sortField === "confidence") {
          return (a.confidence - b.confidence) * mult;
        }
        if (sortField === "span") {
          return (spanRatio(a) - spanRatio(b)) * mult;
        }
        return (a.top_gainer_rank - b.top_gainer_rank) * mult;
      });
  }, [topGainers.items, actionableOnly, tierFilter, sortField, sortDir]);

  const displayedItems =
    actionableOnly || showAllRanked ? sortedItems : sortedItems.slice(0, 12);

  return (
    <section
      id="section-gainers"
      className="scroll-mt-32 rounded-2xl border border-white/10 bg-slate-900/55 p-4 shadow-[0_8px_32px_rgba(0,0,0,0.35)] backdrop-blur-md sm:p-5"
    >
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
        <div className="flex items-center gap-2">
          <Flame className="h-4 w-4 text-amber-400" />
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-slate-100 sm:text-[15px]">
              Panel 2 &mdash; Next Trading Day Top Gainers Watchlist
            </h2>
            <p className="text-xs text-slate-400">
              LightGBM LambdaRank Top {topGainers.items.length} for{" "}
              <span className="font-mono tabular-nums">
                {topGainers.trade_date}
              </span>{" "}
              (strict 08:45 IST cutoff)
            </p>
          </div>
        </div>
        <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-slate-300 tabular-nums">
          {sortedItems.length} of {topGainers.items.length} Shown
        </span>
      </div>

      {displayedItems.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500">
          No ranked equities match the active Tech &lt; ₹500 / Tier filter.
        </div>
      ) : null}

      {/* Mobile Stacked Cards (< md) — Zero horizontal scrolling */}
      <div className="space-y-2.5 md:hidden">
        {displayedItems.map((item) => {
          const isTopThree = item.top_gainer_rank <= 3;
          const confPct = Math.round(item.confidence * 100);

          return (
            <article
              key={item.nse_ticker}
              className="rounded-xl border border-white/10 bg-[#0c1220]/90 p-3.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span
                    className={`mt-0.5 inline-flex h-7 w-8 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-semibold tabular-nums ${
                      isTopThree
                        ? "border border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
                        : "border border-white/10 bg-white/[0.04] text-slate-300"
                    }`}
                  >
                    #{item.top_gainer_rank}
                  </span>
                  <button
                    type="button"
                    onClick={() => onSelectTicker(item.nse_ticker)}
                    className="min-w-0 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-sm font-semibold text-slate-100">
                        {item.nse_ticker}
                      </span>
                      <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                        {formatInr(item.last_price)}
                      </span>
                      <TechTierBadge tier={item.tech_tier} />
                      <TradeSuggestionBadge
                        suggestion={item.trade_suggestion}
                        techTier={item.tech_tier}
                        lastPrice={item.last_price}
                        isActionable={item.is_actionable_under_500}
                      />
                      <DirectionBadge direction={item.direction} />
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-slate-400">
                      {item.company_name}
                    </p>
                  </button>
                </div>

                <div className="shrink-0">
                  <HorizonBadge horizon={item.horizon_label} />
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {item.sector_regime ? (
                    <MomentumBadge
                      status={item.sector_regime.momentum_status}
                    />
                  ) : null}
                  <span className="truncate text-[11px] text-slate-400">
                    {item.us_theme}
                  </span>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3 rounded-lg border border-white/[0.06] bg-white/[0.02] p-2.5">
                <div>
                  <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                    <span>CONFIDENCE</span>
                    <span className="font-semibold text-slate-100 tabular-nums">
                      {formatPct(item.confidence, 1)}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full ${
                        confPct >= 70
                          ? "bg-emerald-400"
                          : confPct >= 50
                            ? "bg-sky-400"
                            : "bg-slate-500"
                      }`}
                      style={{
                        width: `${Math.min(100, Math.max(4, confPct))}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="text-right font-mono tabular-nums">
                  <div className="text-[10px] text-slate-400">
                    PRED RANGE ({formatPct(spanRatio(item), 1)})
                  </div>
                  <div className="mt-0.5 text-[11px] font-semibold text-slate-200">
                    {formatInr(item.pred_low)} &ndash;{" "}
                    {formatInr(item.pred_high)}
                  </div>
                </div>
              </div>

              {item.catalyst_id && item.catalyst_headline ? (
                <button
                  type="button"
                  onClick={() => onSelectCatalyst(item.catalyst_id!)}
                  className="mt-2.5 flex min-h-[40px] w-full items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2 text-left transition hover:border-amber-400/45 hover:bg-amber-500/[0.08]"
                >
                  <Link2 className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span className="line-clamp-2 text-[11px] leading-snug text-slate-300">
                    {item.catalyst_headline}
                  </span>
                </button>
              ) : (
                <p className="mt-2 font-mono text-[10px] text-slate-500">
                  Trigger: Cross-market US beta &amp; momentum
                </p>
              )}
            </article>
          );
        })}
      </div>

      {/* Desktop Sortable Table (md+) */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-white/10 font-mono text-[10px] tracking-wider text-slate-400 uppercase">
              <th className="py-2.5 pr-3 pl-2">
                <button
                  type="button"
                  onClick={() => handleSort("rank")}
                  className="inline-flex items-center gap-1 transition hover:text-slate-100"
                >
                  Rank
                  <SortIcon
                    field="rank"
                    activeField={sortField}
                    dir={sortDir}
                  />
                </button>
              </th>
              <th className="px-3 py-2.5">NSE Ticker / Tier</th>
              <th className="px-3 py-2.5">Signal / LTP</th>
              <th className="px-3 py-2.5">Sector Momentum</th>
              <th className="px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => handleSort("confidence")}
                  className="inline-flex items-center gap-1 transition hover:text-slate-100"
                >
                  Confidence
                  <SortIcon
                    field="confidence"
                    activeField={sortField}
                    dir={sortDir}
                  />
                </button>
              </th>
              <th className="px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => handleSort("span")}
                  className="inline-flex items-center gap-1 transition hover:text-slate-100"
                >
                  Predicted Range
                  <SortIcon
                    field="span"
                    activeField={sortField}
                    dir={sortDir}
                  />
                </button>
              </th>
              <th className="px-3 py-2.5">Horizon</th>
              <th className="py-2.5 pr-2 pl-3">Triggering Catalyst</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
            {displayedItems.map((item) => {
              const isTopThree = item.top_gainer_rank <= 3;
              const confPct = Math.round(item.confidence * 100);

              return (
                <tr
                  key={item.nse_ticker}
                  className="transition hover:bg-white/[0.03]"
                >
                  <td className="py-2.5 pr-3 pl-2">
                    <span
                      className={`inline-flex h-6 w-7 items-center justify-center rounded-md font-mono text-xs font-semibold tabular-nums ${
                        isTopThree
                          ? "border border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
                          : "border border-white/10 bg-white/[0.04] text-slate-300"
                      }`}
                    >
                      #{item.top_gainer_rank}
                    </span>
                  </td>

                  <td className="px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => onSelectTicker(item.nse_ticker)}
                      className="group text-left"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-sm font-semibold text-slate-100 group-hover:text-sky-300">
                          {item.nse_ticker}
                        </span>
                        <TechTierBadge tier={item.tech_tier} />
                        <DirectionBadge direction={item.direction} />
                        <ArrowUpRight className="h-3 w-3 text-slate-600 opacity-0 transition group-hover:text-sky-300 group-hover:opacity-100" />
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {item.company_name}
                      </p>
                    </button>
                  </td>

                  <td className="px-3 py-2.5">
                    <div className="flex flex-col items-start gap-1">
                      <TradeSuggestionBadge
                        suggestion={item.trade_suggestion}
                        techTier={item.tech_tier}
                        lastPrice={item.last_price}
                        isActionable={item.is_actionable_under_500}
                      />
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          item.last_price < 500
                            ? "text-emerald-300/90"
                            : "text-slate-400"
                        }`}
                      >
                        {formatInr(item.last_price)}
                      </span>
                    </div>
                  </td>

                  <td className="px-3 py-2.5">
                    <div className="flex flex-col items-start gap-1">
                      {item.sector_regime ? (
                        <MomentumBadge
                          status={item.sector_regime.momentum_status}
                        />
                      ) : null}
                      <span className="max-w-[180px] truncate text-[11px] text-slate-400">
                        {item.us_theme}
                      </span>
                    </div>
                  </td>

                  <td className="px-3 py-2.5">
                    <div className="w-28">
                      <div className="font-mono text-[11px] font-semibold text-slate-200 tabular-nums">
                        {formatPct(item.confidence, 1)}
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className={`h-full rounded-full ${
                            confPct >= 70
                              ? "bg-emerald-400"
                              : confPct >= 50
                                ? "bg-sky-400"
                                : "bg-slate-500"
                          }`}
                          style={{
                            width: `${Math.min(100, Math.max(4, confPct))}%`,
                          }}
                        />
                      </div>
                    </div>
                  </td>

                  <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums">
                    <div className="text-slate-200">
                      {formatInr(item.pred_low)}{" "}
                      <span className="text-slate-600">&ndash;</span>{" "}
                      {formatInr(item.pred_high)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500">
                      Span {formatPct(spanRatio(item), 2)}
                    </div>
                  </td>

                  <td className="px-3 py-2.5">
                    <HorizonBadge horizon={item.horizon_label} />
                  </td>

                  <td className="py-2.5 pr-2 pl-3">
                    {item.catalyst_id && item.catalyst_headline ? (
                      <button
                        type="button"
                        onClick={() => onSelectCatalyst(item.catalyst_id!)}
                        className="group flex max-w-[290px] items-start gap-1.5 rounded-lg border border-white/10 bg-[#0c1220]/80 px-2.5 py-1.5 text-left transition hover:border-amber-400/50 hover:bg-amber-500/[0.08]"
                      >
                        <Link2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400/80" />
                        <span className="line-clamp-2 text-[11px] leading-snug text-slate-300 group-hover:text-amber-200">
                          {item.catalyst_headline}
                        </span>
                      </button>
                    ) : (
                      <span className="font-mono text-[11px] text-slate-500">
                        Cross-market US beta &amp; momentum
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {!actionableOnly && sortedItems.length > 12 ? (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            onClick={() => setShowAllRanked((prev) => !prev)}
            className="min-h-[38px] rounded-xl border border-white/10 bg-white/[0.04] px-4 py-1.5 font-mono text-xs text-slate-300 transition hover:border-white/20 hover:bg-white/[0.08]"
          >
            {showAllRanked
              ? "Show Top 12 Ranked"
              : `Show All ${sortedItems.length} Ranked Equities`}
          </button>
        </div>
      ) : null}
    </section>
  );
}
