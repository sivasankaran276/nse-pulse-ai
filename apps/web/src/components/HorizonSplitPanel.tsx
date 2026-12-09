"use client";

import { useMemo, useState } from "react";
import { Compass, Layers, Zap } from "lucide-react";
import {
  formatInr,
  formatPct,
  matchesPolicyFilter,
  type HorizonPickItem,
  type HorizonPicksResponse,
  type TierFilter,
} from "@/lib/api";
import {
  DirectionBadge,
  HorizonBadge,
  MomentumBadge,
  TechTierBadge,
  TradeSuggestionBadge,
} from "./badges";

interface HorizonSplitPanelProps {
  horizonPicks: HorizonPicksResponse;
  actionableOnly: boolean;
  tierFilter: TierFilter;
  onSelectTicker: (ticker: string) => void;
}

type DesktopMode = "SPLIT" | "INTRADAY" | "LONG_TERM" | "SWING";
type MobileTab = "INTRADAY" | "LONG_TERM" | "SWING";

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
    <div className="rounded-xl border border-white/10 bg-[#0c1220]/90 p-3.5 transition hover:border-white/20">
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
            <span
              className={`font-mono text-[11px] tabular-nums ${
                item.last_price < 500 ? "text-emerald-300/90" : "text-slate-400"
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
            <TechTierBadge tier={item.tech_tier} />
            <DirectionBadge direction={item.direction} />
            <HorizonBadge horizon={item.horizon_label} />
            {item.sector_regime ? (
              <MomentumBadge status={item.sector_regime.momentum_status} />
            ) : null}
          </div>
          <p className="mt-1 truncate text-[11px] text-slate-400">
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

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-2 font-mono text-[11px] tabular-nums">
        <span className="text-slate-200">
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
  actionableOnly,
  tierFilter,
  onSelectTicker,
}: HorizonSplitPanelProps) {
  const [desktopMode, setDesktopMode] = useState<DesktopMode>("SPLIT");
  const [mobileTab, setMobileTab] = useState<MobileTab>("INTRADAY");

  const intradayItems = useMemo(
    () =>
      horizonPicks.intraday_picks.filter((i) =>
        matchesPolicyFilter(i, actionableOnly, tierFilter)
      ),
    [horizonPicks.intraday_picks, actionableOnly, tierFilter]
  );
  const longTermItems = useMemo(
    () =>
      horizonPicks.long_term_picks.filter((i) =>
        matchesPolicyFilter(i, actionableOnly, tierFilter)
      ),
    [horizonPicks.long_term_picks, actionableOnly, tierFilter]
  );
  const swingItems = useMemo(
    () =>
      horizonPicks.swing_picks.filter((i) =>
        matchesPolicyFilter(i, actionableOnly, tierFilter)
      ),
    [horizonPicks.swing_picks, actionableOnly, tierFilter]
  );

  const showDesktopIntraday =
    desktopMode === "SPLIT" || desktopMode === "INTRADAY";
  const showDesktopLongTerm =
    desktopMode === "SPLIT" || desktopMode === "LONG_TERM";
  const showDesktopSwing = desktopMode === "SWING";

  return (
    <section
      id="section-horizon"
      className="scroll-mt-32 rounded-2xl border border-white/10 bg-slate-900/55 p-4 shadow-[0_8px_32px_rgba(0,0,0,0.35)] backdrop-blur-md sm:p-5"
    >
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 shrink-0 text-sky-400" />
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-slate-100 sm:text-[15px]">
              Panel 4 &mdash; Trading Horizon Split View
            </h2>
            <p className="text-xs text-slate-400">
              High-range tactical intraday setups vs. structural US-catalyst
              compounders
            </p>
          </div>
        </div>

        {/* Desktop Segmented Pills (lg+) */}
        <div className="hidden rounded-xl border border-white/10 bg-[#0c1220] p-1 font-mono text-[11px] tabular-nums lg:inline-flex">
          {(
            [
              ["SPLIT", "Split View"],
              ["INTRADAY", `Intraday (${intradayItems.length})`],
              ["LONG_TERM", `Long-Term (${longTermItems.length})`],
              ["SWING", `Swing (${swingItems.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setDesktopMode(key)}
              className={`rounded-lg px-2.5 py-1.5 transition ${
                desktopMode === key
                  ? "bg-white/10 font-semibold text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Mobile Tabbed Segmented Pills (< lg) */}
      <div className="mb-3.5 grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-[#0c1220] p-1 font-mono text-[11px] tabular-nums lg:hidden">
        {(
          [
            ["INTRADAY", "Intraday", intradayItems.length],
            ["LONG_TERM", "Long-Term", longTermItems.length],
            ["SWING", "Swing", swingItems.length],
          ] as const
        ).map(([key, label, count]) => (
          <button
            key={key}
            type="button"
            onClick={() => setMobileTab(key)}
            className={`flex min-h-[44px] flex-col items-center justify-center rounded-lg px-2 py-1 transition ${
              mobileTab === key
                ? "bg-white/10 font-semibold text-slate-100"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <span>{label}</span>
            <span className="text-[10px] text-slate-400">({count})</span>
          </button>
        ))}
      </div>

      {/* Mobile Single-Column View (< lg) */}
      <div className="lg:hidden">
        {mobileTab === "INTRADAY" ? (
          <div className="space-y-2.5 rounded-xl border border-amber-400/20 bg-amber-500/[0.04] p-3">
            {intradayItems.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No intraday picks match the active filter.
              </p>
            ) : (
              intradayItems.map((item) => (
                <PickRow
                  key={item.nse_ticker}
                  item={item}
                  onSelectTicker={onSelectTicker}
                />
              ))
            )}
          </div>
        ) : null}

        {mobileTab === "LONG_TERM" ? (
          <div className="space-y-2.5 rounded-xl border border-sky-400/20 bg-sky-500/[0.04] p-3">
            {longTermItems.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No long-term picks match the active filter.
              </p>
            ) : (
              longTermItems.map((item) => (
                <PickRow
                  key={item.nse_ticker}
                  item={item}
                  onSelectTicker={onSelectTicker}
                />
              ))
            )}
          </div>
        ) : null}

        {mobileTab === "SWING" ? (
          <div className="space-y-2.5 rounded-xl border border-violet-400/20 bg-violet-500/[0.04] p-3">
            {swingItems.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No swing picks match the active filter.
              </p>
            ) : (
              swingItems.map((item) => (
                <PickRow
                  key={item.nse_ticker}
                  item={item}
                  onSelectTicker={onSelectTicker}
                />
              ))
            )}
          </div>
        ) : null}
      </div>

      {/* Desktop View (lg+) */}
      <div className="hidden lg:block">
        {showDesktopSwing ? (
          <div className="rounded-xl border border-violet-400/20 bg-violet-500/[0.04] p-3.5">
            <div className="mb-3 flex items-center justify-between">
              <span className="font-mono text-xs font-semibold tracking-wider text-violet-300 uppercase">
                Swing Picks (Multi-Day Mean-Reversion / Transition)
              </span>
              <span className="rounded-full bg-violet-500/15 px-2.5 py-0.5 font-mono text-[11px] text-violet-300 tabular-nums">
                {swingItems.length}
              </span>
            </div>
            {swingItems.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No swing picks match the active filter.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                {swingItems.map((item) => (
                  <PickRow
                    key={item.nse_ticker}
                    item={item}
                    onSelectTicker={onSelectTicker}
                  />
                ))}
              </div>
            )}
          </div>
        ) : (
          <div
            className={`grid gap-4 ${
              desktopMode === "SPLIT" ? "grid-cols-2" : "grid-cols-1"
            }`}
          >
            {showDesktopIntraday ? (
              <div className="rounded-xl border border-amber-400/20 bg-amber-500/[0.04] p-3.5">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-amber-300">
                    <Zap className="h-4 w-4" />
                    <span className="font-mono text-xs font-semibold tracking-wider uppercase">
                      Intraday Picks
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-amber-300/80 tabular-nums">
                    Range &ge; 2.5% or RVOL &ge; 1.8x &middot;{" "}
                    {intradayItems.length}
                  </span>
                </div>
                <div className="space-y-2.5">
                  {intradayItems.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      No intraday picks match the active filter.
                    </p>
                  ) : (
                    intradayItems.map((item) => (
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

            {showDesktopLongTerm ? (
              <div className="rounded-xl border border-sky-400/20 bg-sky-500/[0.04] p-3.5">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-sky-300">
                    <Compass className="h-4 w-4" />
                    <span className="font-mono text-xs font-semibold tracking-wider uppercase">
                      Long-Term Picks
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-sky-300/80 tabular-nums">
                    Structural US Catalyst + 60d RS &middot;{" "}
                    {longTermItems.length}
                  </span>
                </div>
                <div className="space-y-2.5">
                  {longTermItems.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      No long-term picks match the active filter.
                    </p>
                  ) : (
                    longTermItems.map((item) => (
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
      </div>
    </section>
  );
}
