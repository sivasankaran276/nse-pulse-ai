"use client";

import { ArrowUpRight, Flame, Link2 } from "lucide-react";
import {
  formatInr,
  formatPct,
  type TopGainersResponse,
} from "@/lib/api";
import { DirectionBadge, HorizonBadge, MomentumBadge } from "./badges";

interface TopGainersTableProps {
  topGainers: TopGainersResponse;
  onSelectCatalyst: (catalystId: string) => void;
  onSelectTicker: (ticker: string) => void;
}

export function TopGainersTable({
  topGainers,
  onSelectCatalyst,
  onSelectTicker,
}: TopGainersTableProps) {
  return (
    <section className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4 shadow-lg shadow-black/20">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
        <div className="flex items-center gap-2">
          <Flame className="h-4 w-4 text-amber-400" />
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-slate-100">
              Panel 2 &mdash; Next Trading Day Top Gainers Watchlist
            </h2>
            <p className="text-xs text-slate-400">
              LightGBM LambdaRank Top 10 for {topGainers.trade_date} (strict
              08:45 IST feature cutoff)
            </p>
          </div>
        </div>
        <span className="rounded border border-slate-700/80 bg-slate-950/80 px-2 py-0.5 font-mono text-[10px] text-slate-400">
          Top {topGainers.items.length} Ranked
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[780px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-800 font-mono text-[10px] tracking-wider text-slate-400 uppercase">
              <th className="py-2 pr-3 pl-2">Rank</th>
              <th className="px-3 py-2">NSE Ticker</th>
              <th className="px-3 py-2">Sector Momentum</th>
              <th className="px-3 py-2">Confidence</th>
              <th className="px-3 py-2">Predicted Range</th>
              <th className="px-3 py-2">Horizon</th>
              <th className="py-2 pr-2 pl-3">Triggering Catalyst</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {topGainers.items.map((item) => {
              const isTopThree = item.top_gainer_rank <= 3;
              const confPct = Math.round(item.confidence * 100);

              return (
                <tr
                  key={item.nse_ticker}
                  className="transition hover:bg-slate-800/35"
                >
                  <td className="py-2.5 pr-3 pl-2">
                    <span
                      className={`inline-flex h-6 w-7 items-center justify-center rounded font-mono text-xs font-semibold tabular-nums ${
                        isTopThree
                          ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                          : "border border-slate-700/80 bg-slate-950 text-slate-300"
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
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-sm font-semibold text-slate-100 group-hover:text-sky-300">
                          {item.nse_ticker}
                        </span>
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
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                        <span className="font-semibold text-slate-200">
                          {formatPct(item.confidence, 1)}
                        </span>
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
                          style={{ width: `${Math.min(100, Math.max(4, confPct))}%` }}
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
                      Span{" "}
                      {formatPct(
                        (item.pred_high - item.pred_low) /
                          Math.max(item.pred_low, 1),
                        2
                      )}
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
                        className="group flex max-w-[290px] items-start gap-1.5 rounded border border-slate-800 bg-slate-950/70 px-2 py-1 text-left transition hover:border-amber-400/50 hover:bg-amber-950/20"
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
    </section>
  );
}
