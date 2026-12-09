"use client";

import { useState } from "react";
import { AlertTriangle, ExternalLink, TrendingUp } from "lucide-react";
import {
  formatPct,
  formatShortUtc,
  type CatalystItem,
  type CatalystsResponse,
} from "@/lib/api";
import { PolarityBadge } from "./badges";

interface CatalystSplitPanelProps {
  catalysts: CatalystsResponse;
  highlightedCatalystId: string | null;
  onSelectTicker: (ticker: string) => void;
}

function CatalystCard({
  item,
  highlighted,
  onSelectTicker,
}: {
  item: CatalystItem;
  highlighted: boolean;
  onSelectTicker: (ticker: string) => void;
}) {
  const isRisk =
    item.polarity === "BEARISH" || item.polarity === "LOSS_RISK";

  return (
    <article
      id={`catalyst-${item.id}`}
      className={`rounded-xl border p-3.5 transition ${
        highlighted
          ? "border-amber-400/70 bg-amber-500/[0.08] ring-1 ring-amber-400/35"
          : isRisk
            ? "border-rose-400/20 bg-[#0c1220]/90 hover:border-rose-400/40"
            : "border-emerald-400/20 bg-[#0c1220]/90 hover:border-emerald-400/40"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <PolarityBadge polarity={item.polarity} />
          <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
            {item.catalyst_type.replaceAll("_", " ")}
          </span>
          <span className="rounded-md border border-white/[0.07] bg-white/[0.02] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
            {item.source.replaceAll("_", " ")}
          </span>
        </div>

        <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
          <span
            className={
              item.urgency_days <= 2
                ? "font-medium text-amber-300"
                : "text-slate-400"
            }
          >
            {item.urgency_days}d horizon
          </span>
          {item.confidence !== null ? (
            <>
              <span className="text-slate-600">&middot;</span>
              <span>{formatPct(item.confidence, 0)} conf</span>
            </>
          ) : null}
        </div>
      </div>

      <h3 className="mt-2.5 text-sm leading-snug font-medium text-slate-100">
        {item.source_url ? (
          <a
            href={item.source_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-start gap-1.5 transition hover:text-emerald-300"
          >
            <span>{item.headline}</span>
            <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
          </a>
        ) : (
          item.headline
        )}
      </h3>

      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10px] text-slate-500 tabular-nums">
        <span>{formatShortUtc(item.published_utc)}</span>
        <span>&middot;</span>
        <span>{item.market_session_tag.replaceAll("_", " ")}</span>
        {item.affected_us_themes.length > 0 ? (
          <>
            <span>&middot;</span>
            <span className="text-slate-300">
              {item.affected_us_themes.join(" / ")}
            </span>
          </>
        ) : null}
      </div>

      {item.affected_tickers.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-white/[0.08] pt-2.5">
          {item.affected_tickers.map((t) => (
            <button
              key={`${item.id}-${t.nse_ticker}`}
              type="button"
              onClick={() => onSelectTicker(t.nse_ticker)}
              title={`${t.company_name} (${t.us_sector_etf}) — tap to filter intraday bounds`}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 font-mono text-[11px] text-slate-200 transition hover:border-sky-400/45 hover:bg-sky-500/10 hover:text-sky-200 active:scale-[0.98]"
            >
              <span className="font-semibold">{t.nse_ticker}</span>
              <span className="text-slate-600">|</span>
              <span className="text-[10px] text-slate-400 tabular-nums">
                US {formatPct(t.us_revenue_weight, 0)}
              </span>
              <span className="text-[10px] text-slate-500 tabular-nums">
                &beta;{t.beta_to_us.toFixed(2)}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </article>
  );
}

export function CatalystSplitPanel({
  catalysts,
  highlightedCatalystId,
  onSelectTicker,
}: CatalystSplitPanelProps) {
  const [mobileTab, setMobileTab] = useState<"BULLISH" | "BEARISH">("BULLISH");

  // If a highlighted catalyst lives in Bearish/Loss Risk, surface it automatically on mobile
  const highlightedInBearish =
    highlightedCatalystId !== null &&
    catalysts.bearish_loss_risk_catalysts.some(
      (c) => c.id === highlightedCatalystId
    );
  const activeMobileTab = highlightedInBearish ? "BEARISH" : mobileTab;

  return (
    <section
      id="section-catalysts"
      className="scroll-mt-32 rounded-2xl border border-white/10 bg-slate-900/55 p-4 shadow-[0_8px_32px_rgba(0,0,0,0.35)] backdrop-blur-md sm:p-5"
    >
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-slate-100 sm:text-[15px]">
            Panel 1 &mdash; Bullish vs. Bearish / Loss Risk Catalysts
          </h2>
          <p className="text-xs text-slate-400">
            US/global regulatory, cyber &amp; macro headlines linked to NSE
            exposure weights
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
          <span className="text-emerald-400">
            {catalysts.bullish_catalysts.length} Bullish
          </span>
          <span className="text-slate-600">/</span>
          <span className="text-rose-400">
            {catalysts.bearish_loss_risk_catalysts.length} Risk
          </span>
          <span className="hidden text-slate-600 sm:inline">/</span>
          <span className="hidden sm:inline">
            {catalysts.neutral_catalysts.length} Neutral
          </span>
        </div>
      </div>

      {/* Mobile Segmented Toggle (< lg) */}
      <div className="mb-3.5 grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-[#0c1220] p-1 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileTab("BULLISH")}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg font-mono text-xs font-semibold transition tabular-nums ${
            activeMobileTab === "BULLISH"
              ? "border border-emerald-400/35 bg-emerald-500/15 text-emerald-200"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          <TrendingUp className="h-3.5 w-3.5" />
          <span>Bullish ({catalysts.bullish_catalysts.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileTab("BEARISH")}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg font-mono text-xs font-semibold transition tabular-nums ${
            activeMobileTab === "BEARISH"
              ? "border border-rose-400/35 bg-rose-500/15 text-rose-200"
              : "text-slate-400 hover:text-slate-200"
          }`}
        >
          <AlertTriangle className="h-3.5 w-3.5" />
          <span>
            Bearish / Risk ({catalysts.bearish_loss_risk_catalysts.length})
          </span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Bullish Column */}
        <div
          className={`${
            activeMobileTab === "BULLISH" ? "block" : "hidden"
          } rounded-xl border border-emerald-400/20 bg-emerald-500/[0.04] p-3 lg:block sm:p-3.5`}
        >
          <div className="mb-3 hidden items-center justify-between lg:flex">
            <div className="flex items-center gap-1.5 text-emerald-300">
              <TrendingUp className="h-4 w-4" />
              <span className="font-mono text-xs font-semibold tracking-wider uppercase">
                Bullish Catalysts
              </span>
            </div>
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300 tabular-nums">
              {catalysts.bullish_catalysts.length}
            </span>
          </div>

          <div className="space-y-2.5">
            {catalysts.bullish_catalysts.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No bullish catalysts detected in current window.
              </p>
            ) : (
              catalysts.bullish_catalysts.map((item) => (
                <CatalystCard
                  key={item.id}
                  item={item}
                  highlighted={highlightedCatalystId === item.id}
                  onSelectTicker={onSelectTicker}
                />
              ))
            )}
          </div>
        </div>

        {/* Bearish / Loss Risk Column */}
        <div
          className={`${
            activeMobileTab === "BEARISH" ? "block" : "hidden"
          } rounded-xl border border-rose-400/20 bg-rose-500/[0.04] p-3 lg:block sm:p-3.5`}
        >
          <div className="mb-3 hidden items-center justify-between lg:flex">
            <div className="flex items-center gap-1.5 text-rose-300">
              <AlertTriangle className="h-4 w-4" />
              <span className="font-mono text-xs font-semibold tracking-wider uppercase">
                Bearish / Loss Risk Catalysts
              </span>
            </div>
            <span className="rounded-full bg-rose-500/15 px-2.5 py-0.5 font-mono text-[11px] text-rose-300 tabular-nums">
              {catalysts.bearish_loss_risk_catalysts.length}
            </span>
          </div>

          <div className="space-y-2.5">
            {catalysts.bearish_loss_risk_catalysts.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No bearish or loss-risk catalysts detected in current window.
              </p>
            ) : (
              catalysts.bearish_loss_risk_catalysts.map((item) => (
                <CatalystCard
                  key={item.id}
                  item={item}
                  highlighted={highlightedCatalystId === item.id}
                  onSelectTicker={onSelectTicker}
                />
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
