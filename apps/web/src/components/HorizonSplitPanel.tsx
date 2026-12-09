"use client";

import { useState } from "react";
import { Compass, Layers, Zap } from "lucide-react";
import {
  formatInr,
  formatPct,
  type HorizonPickItem,
  type HorizonPicksResponse,
} from "@/lib/api";
import { DirectionBadge, HorizonBadge, MomentumBadge } from "./badges";

interface HorizonSplitPanelProps {
  horizonPicks: HorizonPicksResponse;
  onSelectTicker: (ticker: string) => void;
}

type HorizonViewMode = "SPLIT" | "INTRADAY" | "LONG_TERM" | "SWING";

function PickRow({
  item,
  onSelectTicker,
}: {
  item: HorizonPickItem;
  onSelectTicker: (ticker: string) => void;
}) {
  const spanPct =
    (item.pred_high - item.pred_low) / Math.max(item.pred_low, 1);

  return (
    <div className="rounded-lg border border-slate-800/80 bg-slate-950/75 p-3 transition hover:border-slate-700">
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          onClick={() => onSelectTicker(item.nse_ticker)}
          className="min-w-0 text-left"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-sm font-semibold text-slate-100 hover:text-sky-300">
              {item.nse_ticker}
            </span>
            <DirectionBadge direction={item.direction} />
            <HorizonBadge horizon={item.horizon_label} />
            {item.sector_regime ? (
              <MomentumBadge status={item.sector_regime.momentum_status} />
            ) : null}
          </div>
          <p className="mt-0.5 truncate text-[11px] text-slate-400">
            {item.company_name} &middot; {item.us_theme}
          </p>
        </button>

        <div className="shrink-0 text-right font-mono tabular-nums">
          <div className="text-xs font-semibold text-slate-100">
            {formatPct(item.confidence, 1)}
          </div>
          <div className="text-[10px] text-slate-500">Conf</div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2 font-mono text-[11px] tabular-nums">
        <span className="text-slate-300">
          {formatInr(item.pred_low)}{" "}
          <span className="text-slate-600">&ndash;</span>{" "}
          {formatInr(item.pred_high)}
        </span>
        <div className="flex items-center gap-2 text-[10px] text-slate-400">
          <span>Range {formatPct(spanPct, 2)}</span>
          {item.urgency_days !== null ? (
            <>
              <span className="text-slate-700">&middot;</span>
              <span className="text-amber-300/90">
                Catalyst {item.urgency_days}d
              </span>
            </>
          ) : null}
        </div>
      </div>

      {item.catalyst_headline ? (
        <p className="mt-1.5 line-clamp-1 text-[11px] text-slate-400">
          {item.catalyst_headline}
        </p>
      ) : null}
    </div>
  );
}

export function HorizonSplitPanel({
  horizonPicks,
  onSelectTicker,
}: HorizonSplitPanelProps) {
  const [mode, setMode] = useState<HorizonViewMode>("SPLIT");

  const showIntraday = mode === "SPLIT" || mode === "INTRADAY";
  const showLongTerm = mode === "SPLIT" || mode === "LONG_TERM";
  const showSwing = mode === "SWING";

  return (
    <section className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4 shadow-lg shadow-black/20">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-2.5">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-violet-400" />
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-slate-100">
              Panel 4 &mdash; Trading Horizon Split View (Intraday vs.
              Long-Term)
            </h2>
            <p className="text-xs text-slate-400">
              Separates high-range/high-volume tactical setups from structural
              US-catalyst &amp; 60d RS compounders
            </p>
          </div>
        </div>

        {/* Filter Toggle */}
        <div className="inline-flex rounded-md border border-slate-800 bg-slate-950 p-0.5 font-mono text-[11px]">
          {(
            [
              ["SPLIT", "Split View"],
              ["INTRADAY", `Intraday (${horizonPicks.intraday_picks.length})`],
              ["LONG_TERM", `Long-Term (${horizonPicks.long_term_picks.length})`],
              ["SWING", `Swing (${horizonPicks.swing_picks.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setMode(key)}
              className={`rounded px-2.5 py-1 transition ${
                mode === key
                  ? "bg-slate-800 text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {showSwing ? (
        <div className="rounded-lg border border-cyan-500/20 bg-cyan-950/10 p-3">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="font-mono text-xs font-semibold tracking-wider text-cyan-300 uppercase">
              Swing Picks (Multi-Day Mean-Reversion / Transition)
            </span>
            <span className="rounded-full bg-cyan-500/15 px-2 py-0.5 font-mono text-[11px] text-cyan-300">
              {horizonPicks.swing_picks.length}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {horizonPicks.swing_picks.map((item) => (
              <PickRow
                key={item.nse_ticker}
                item={item}
                onSelectTicker={onSelectTicker}
              />
            ))}
          </div>
        </div>
      ) : (
        <div
          className={`grid grid-cols-1 gap-4 ${
            mode === "SPLIT" ? "lg:grid-cols-2" : ""
          }`}
        >
          {showIntraday ? (
            <div className="rounded-lg border border-amber-500/25 bg-amber-950/10 p-3">
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-amber-300">
                  <Zap className="h-4 w-4" />
                  <span className="font-mono text-xs font-semibold tracking-wider uppercase">
                    Intraday Picks
                  </span>
                </div>
                <span className="font-mono text-[10px] text-amber-300/80">
                  Range &ge; 2.5% or RVOL &ge; 1.8x &middot;{" "}
                  {horizonPicks.intraday_picks.length} picks
                </span>
              </div>
              <div className="space-y-2.5">
                {horizonPicks.intraday_picks.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    No intraday picks qualified for this session.
                  </p>
                ) : (
                  horizonPicks.intraday_picks.map((item) => (
                    <PickRow
                      key={item.nse_ticker}
                      item={item}
                      onSelectTicker={onSelectTicker}
                    />
                  ))
                )}
              </div>
            </div>
          ) : null}

          {showLongTerm ? (
            <div className="rounded-lg border border-violet-500/25 bg-violet-950/10 p-3">
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-violet-300">
                  <Compass className="h-4 w-4" />
                  <span className="font-mono text-xs font-semibold tracking-wider uppercase">
                    Long-Term Picks
                  </span>
                </div>
                <span className="font-mono text-[10px] text-violet-300/80">
                  Structural US Catalyst + 60d RS &middot;{" "}
                  {horizonPicks.long_term_picks.length} picks
                </span>
              </div>
              <div className="space-y-2.5">
                {horizonPicks.long_term_picks.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">
                    No long-term picks qualified for this session.
                  </p>
                ) : (
                  horizonPicks.long_term_picks.map((item) => (
                    <PickRow
                      key={item.nse_ticker}
                      item={item}
                      onSelectTicker={onSelectTicker}
                    />
                  ))
                )}
              </div>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
