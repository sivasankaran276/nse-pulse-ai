"use client";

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
      className={`rounded-lg border p-3 transition ${
        highlighted
          ? "border-amber-400/70 bg-amber-950/20 ring-1 ring-amber-400/40"
          : isRisk
            ? "border-rose-500/25 bg-slate-950/70 hover:border-rose-500/45"
            : "border-emerald-500/20 bg-slate-950/70 hover:border-emerald-500/40"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <PolarityBadge polarity={item.polarity} />
          <span className="rounded border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
            {item.catalyst_type.replaceAll("_", " ")}
          </span>
          <span className="rounded border border-slate-800 bg-slate-900/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
            {item.source.replaceAll("_", " ")}
          </span>
        </div>

        <div className="flex items-center gap-2 font-mono text-[10px] text-slate-400 tabular-nums">
          <span
            className={
              item.urgency_days <= 2 ? "text-amber-300" : "text-slate-400"
            }
          >
            Urgency: {item.urgency_days}d
          </span>
          {item.confidence !== null ? (
            <>
              <span className="text-slate-700">&middot;</span>
              <span>Conf {formatPct(item.confidence, 0)}</span>
            </>
          ) : null}
        </div>
      </div>

      <div className="mt-2 flex items-start justify-between gap-2">
        <h3 className="text-sm leading-snug font-medium text-slate-100">
          {item.source_url ? (
            <a
              href={item.source_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-start gap-1 hover:text-emerald-300"
            >
              <span>{item.headline}</span>
              <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
            </a>
          ) : (
            item.headline
          )}
        </h3>
      </div>

      <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-500">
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
        <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-slate-800/80 pt-2">
          {item.affected_tickers.map((t) => (
            <button
              key={`${item.id}-${t.nse_ticker}`}
              type="button"
              onClick={() => onSelectTicker(t.nse_ticker)}
              title={`${t.company_name} (${t.us_sector_etf}) — click to filter intraday bounds`}
              className="inline-flex items-center gap-1 rounded border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-200 transition hover:border-sky-400/50 hover:text-sky-200"
            >
              <span className="font-semibold">{t.nse_ticker}</span>
              <span className="text-slate-500">|</span>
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
  return (
    <section className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4 shadow-lg shadow-black/20">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-slate-100">
            Panel 1 &mdash; Bullish vs. Bearish / Loss Risk Catalysts
          </h2>
          <p className="text-xs text-slate-400">
            US/global regulatory, cyber &amp; macro headlines mapped directly to
            NSE equities and US revenue weights
          </p>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400">
          <span className="text-emerald-400">
            {catalysts.bullish_catalysts.length} Bullish
          </span>
          <span className="text-slate-600">/</span>
          <span className="text-rose-400">
            {catalysts.bearish_loss_risk_catalysts.length} Risk
          </span>
          <span className="text-slate-600">/</span>
          <span>{catalysts.neutral_catalysts.length} Neutral</span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Bullish Feed */}
        <div className="rounded-lg border border-emerald-500/20 bg-emerald-950/10 p-3">
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-emerald-300">
              <TrendingUp className="h-4 w-4" />
              <span className="font-mono text-xs font-semibold tracking-wider uppercase">
                Bullish Catalysts
              </span>
            </div>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-300 tabular-nums">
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

        {/* Bearish / Loss Risk Feed */}
        <div className="rounded-lg border border-rose-500/25 bg-rose-950/10 p-3">
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-rose-300">
              <AlertTriangle className="h-4 w-4" />
              <span className="font-mono text-xs font-semibold tracking-wider uppercase">
                Bearish / Loss Risk Catalysts
              </span>
            </div>
            <span className="rounded-full bg-rose-500/15 px-2 py-0.5 font-mono text-[11px] text-rose-300 tabular-nums">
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
