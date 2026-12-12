"use client";

import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Flame,
  Link2,
} from "lucide-react";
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

function RankBadge({ rank }: { rank: number }) {
  const styles =
    rank === 1
      ? "border-[#f59e0b]/45 bg-gradient-to-br from-[#f59e0b]/25 to-[#f59e0b]/10 text-amber-200 shadow-[0_0_12px_rgba(245,158,11,0.2)]"
      : rank === 2
        ? "border-[#38bdf8]/40 bg-gradient-to-br from-[#38bdf8]/20 to-[#38bdf8]/8 text-[#7dd3fc] shadow-[0_0_10px_rgba(56,189,248,0.16)]"
        : rank === 3
          ? "border-[#10b981]/40 bg-gradient-to-br from-[#10b981]/20 to-[#10b981]/8 text-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.16)]"
          : "border-white/[0.08] bg-white/[0.03] text-slate-400";

  return (
    <span
      className={`inline-flex h-6 min-w-[30px] items-center justify-center rounded-md border px-1.5 font-mono text-[11px] font-semibold tabular-nums ${styles}`}
    >
      #{rank}
    </span>
  );
}

function ConfidenceBar({ confidence }: { confidence: number }) {
  const confPct = Math.round(confidence * 100);
  const gradient =
    confPct >= 70
      ? "from-[#059669] via-[#10b981] to-teal-300"
      : confPct >= 50
        ? "from-indigo-500 via-[#38bdf8] to-sky-300"
        : "from-slate-600 to-slate-400";

  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06] ring-1 ring-white/[0.05]">
      <div
        className={`h-full rounded-full bg-gradient-to-r ${gradient} transition-all duration-300`}
        style={{ width: `${Math.min(100, Math.max(4, confPct))}%` }}
      />
    </div>
  );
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
    <ArrowUp className="h-3 w-3 text-[#38bdf8]" />
  ) : (
    <ArrowDown className="h-3 w-3 text-[#38bdf8]" />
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
      className="scroll-mt-32 rounded-2xl border border-white/[0.07] bg-[#0d1322]/80 p-4 shadow-[0_12px_40px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl sm:p-5"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#f59e0b]/30 bg-[#f59e0b]/12 text-[#f59e0b]">
            <Flame className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-slate-50 sm:text-[15px]">
              Panel 2 &mdash; Next Trading Day Top Gainers Watchlist
            </h2>
            <p className="text-xs text-slate-400">
              LightGBM LambdaRank Top {topGainers.items.length} for{" "}
              <span className="font-mono text-slate-300 tabular-nums">
                {topGainers.trade_date}
              </span>{" "}
              (strict 08:45 IST cutoff)
            </p>
          </div>
        </div>
        <span className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 font-mono text-[10px] text-slate-300 tabular-nums">
          {sortedItems.length} of {topGainers.items.length} Shown
        </span>
      </div>

      {displayedItems.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500">
          No ranked equities match the active Tech &lt; ₹500 / Tier filter.
        </div>
      ) : null}

      {/* Mobile Native-Feel Stacked Cards (< md) — Zero horizontal scrolling */}
      <div className="space-y-2.5 md:hidden">
        {displayedItems.map((item) => (
          <article
            key={item.nse_ticker}
            onClick={() => onSelectTicker(item.nse_ticker)}
            className="cursor-pointer rounded-xl border border-white/[0.07] bg-[#090f1d]/90 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-all duration-200 hover:border-[#38bdf8]/40"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-start gap-2.5">
                <div className="mt-0.5 shrink-0">
                  <RankBadge rank={item.top_gainer_rank} />
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectTicker(item.nse_ticker);
                  }}
                  className="min-w-0 text-left"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-sm font-bold text-slate-50">
                      {item.nse_ticker}
                    </span>
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        item.last_price < 500
                          ? "text-[#10b981]"
                          : "text-slate-300"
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
                    <DirectionBadge direction={item.direction} />
                  </div>
                  <p className="mt-1 truncate text-[11px] text-slate-400">
                    {item.company_name}
                  </p>
                </button>
              </div>

              <div className="shrink-0">
                <HorizonBadge horizon={item.horizon_label} />
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {item.sector_regime ? (
                <MomentumBadge status={item.sector_regime.momentum_status} />
              ) : null}
              <span className="truncate text-[11px] text-slate-400">
                {item.us_theme}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 rounded-lg border border-white/[0.06] bg-[#060912]/70 p-2.5">
              <div>
                <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                  <span>CONFIDENCE</span>
                  <span className="font-semibold text-slate-100 tabular-nums">
                    {formatPct(item.confidence, 1)}
                  </span>
                </div>
                <div className="mt-1.5">
                  <ConfidenceBar confidence={item.confidence} />
                </div>
              </div>

              <div className="text-right font-mono tabular-nums">
                <div className="text-[10px] text-slate-400">
                  PRED RANGE ({formatPct(spanRatio(item), 1)})
                </div>
                <div className="mt-0.5 text-[11px] font-semibold text-slate-100">
                  {formatInr(item.pred_low)} &ndash; {formatInr(item.pred_high)}
                </div>
              </div>
            </div>

            {item.catalyst_id && item.catalyst_headline ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectCatalyst(item.catalyst_id!);
                }}
                className="mt-2.5 flex min-h-[42px] w-full items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.025] px-2.5 py-2 text-left transition-all duration-200 hover:border-[#f59e0b]/45 hover:bg-[#f59e0b]/[0.08]"
              >
                <Link2 className="h-3.5 w-3.5 shrink-0 text-[#f59e0b]" />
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
        ))}
      </div>

      {/* Desktop Sortable Table (md+) */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-white/[0.08] font-mono text-[10px] tracking-wider text-slate-400 uppercase">
              <th className="py-2.5 pr-3 pl-2.5">
                <button
                  type="button"
                  onClick={() => handleSort("rank")}
                  className="inline-flex items-center gap-1 transition-colors hover:text-slate-100"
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
                  className="inline-flex items-center gap-1 transition-colors hover:text-slate-100"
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
                  className="inline-flex items-center gap-1 transition-colors hover:text-slate-100"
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
              <th className="py-2.5 pr-2.5 pl-3">Triggering Catalyst</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.05]">
            {displayedItems.map((item) => (
              <tr
                key={item.nse_ticker}
                onClick={() => onSelectTicker(item.nse_ticker)}
                className="cursor-pointer transition-all duration-200 hover:bg-white/[0.035] hover:shadow-[inset_2px_0_0_rgba(56,189,248,0.65)]"
              >
                <td className="py-3 pr-3 pl-2.5">
                  <RankBadge rank={item.top_gainer_rank} />
                </td>

                <td className="px-3 py-3">
                  <button
                    type="button"
                    onClick={() => onSelectTicker(item.nse_ticker)}
                    className="group text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-sm font-semibold text-slate-50 transition-colors group-hover:text-[#38bdf8]">
                        {item.nse_ticker}
                      </span>
                      <TechTierBadge tier={item.tech_tier} />
                      <DirectionBadge direction={item.direction} />
                      <ArrowUpRight className="h-3 w-3 text-slate-600 opacity-0 transition-all duration-200 group-hover:text-[#38bdf8] group-hover:opacity-100" />
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {item.company_name}
                    </p>
                  </button>
                </td>

                <td className="px-3 py-3">
                  <div className="flex flex-col items-start gap-1">
                    <TradeSuggestionBadge
                      suggestion={item.trade_suggestion}
                      techTier={item.tech_tier}
                      lastPrice={item.last_price}
                      isActionable={item.is_actionable_under_500}
                    />
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        item.last_price < 500
                          ? "text-emerald-300"
                          : "text-slate-400"
                      }`}
                    >
                      {formatInr(item.last_price)}
                    </span>
                  </div>
                </td>

                <td className="px-3 py-3">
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

                <td className="px-3 py-3">
                  <div className="w-28">
                    <div className="mb-1.5 font-mono text-[11px] font-semibold text-slate-100 tabular-nums">
                      {formatPct(item.confidence, 1)}
                    </div>
                    <ConfidenceBar confidence={item.confidence} />
                  </div>
                </td>

                <td className="px-3 py-3 font-mono text-xs tabular-nums">
                  <div className="font-medium text-slate-100">
                    {formatInr(item.pred_low)}{" "}
                    <span className="text-slate-600">&ndash;</span>{" "}
                    {formatInr(item.pred_high)}
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-500">
                    Span {formatPct(spanRatio(item), 2)}
                  </div>
                </td>

                <td className="px-3 py-3">
                  <HorizonBadge horizon={item.horizon_label} />
                </td>

                <td className="py-3 pr-2.5 pl-3">
                  {item.catalyst_id && item.catalyst_headline ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectCatalyst(item.catalyst_id!);
                      }}
                      className="group flex max-w-[290px] items-start gap-1.5 rounded-lg border border-white/[0.08] bg-[#070b15]/90 px-2.5 py-1.5 text-left transition-all duration-200 hover:border-[#f59e0b]/45 hover:bg-[#f59e0b]/[0.08]"
                    >
                      <Link2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#f59e0b]/85" />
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
            ))}
          </tbody>
        </table>
      </div>

      {!actionableOnly && sortedItems.length > 12 ? (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            onClick={() => setShowAllRanked((prev) => !prev)}
            className="min-h-[38px] rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-1.5 font-mono text-xs text-slate-300 transition-all duration-200 hover:border-white/[0.16] hover:bg-white/[0.07]"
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
