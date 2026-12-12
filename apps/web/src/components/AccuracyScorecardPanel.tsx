"use client";

import { useState } from "react";
import {
  ArrowUpRight,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crosshair,
  ShieldCheck,
  Target,
  TrendingUp,
  XCircle,
} from "lucide-react";
import {
  formatInr,
  type AccuracyScorecardResponse,
  type StockAccuracyRecord,
} from "@/lib/api";

interface AccuracyScorecardPanelProps {
  scorecard: AccuracyScorecardResponse;
  trackedUniverseCount: number;
  onSelectTicker: (ticker: string) => void;
}

function CoverageGauge({
  value,
  accent,
}: {
  value: number;
  accent: "emerald" | "cyan" | "amber";
}) {
  const clamped = Math.min(100, Math.max(0, value));
  const barClass =
    accent === "emerald"
      ? "from-[#059669] via-[#10b981] to-teal-300"
      : accent === "cyan"
        ? "from-indigo-500 via-[#38bdf8] to-sky-300"
        : "from-amber-600 via-[#f59e0b] to-amber-300";

  return (
    <div className="relative mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06] ring-1 ring-white/[0.05]">
      <div
        className={`h-full rounded-full bg-gradient-to-r ${barClass} transition-all duration-300`}
        style={{ width: `${clamped}%` }}
      />
      {/* 80% Conformal Calibration Target Marker */}
      <span
        aria-hidden="true"
        title="80% Conformal Target"
        className="absolute top-0 bottom-0 left-[80%] w-0.5 bg-white/45"
      />
    </div>
  );
}

function BandResultBadge({ hit }: { hit: boolean }) {
  if (hit) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[#10b981]/45 bg-[#10b981]/14 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-emerald-300 uppercase">
        <CheckCircle2 className="h-3 w-3 text-[#10b981]" />
        Hit
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-[#f43f5e]/45 bg-[#f43f5e]/14 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-rose-300 uppercase">
      <XCircle className="h-3 w-3 text-[#f43f5e]" />
      Miss
    </span>
  );
}

export function AccuracyScorecardPanel({
  scorecard,
  trackedUniverseCount,
  onSelectTicker,
}: AccuracyScorecardPanelProps) {
  const [expanded, setExpanded] = useState(false);

  const universeSize = Math.max(trackedUniverseCount, 5);
  const randomBaselinePct = (5 / universeSize) * 100;
  const precisionLift =
    randomBaselinePct > 0
      ? scorecard.top5_precision_pct / randomBaselinePct
      : 1;

  const avgCoveragePct =
    (scorecard.high_band_coverage_pct + scorecard.low_band_coverage_pct) / 2;

  const receipts = scorecard.recent_receipts;
  const receiptHits = receipts.filter((r) => r.band_hit).length;
  const receiptDirHits = receipts.filter((r) => r.direction_correct).length;

  return (
    <section
      id="section-receipts"
      aria-label="Verified Model Receipts"
      className="scroll-mt-32 rounded-2xl border border-white/[0.07] bg-[#0d1322]/80 p-4 shadow-[0_12px_40px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl sm:p-5"
    >
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.06] pb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#10b981]/35 bg-[#10b981]/12 text-[#10b981] shadow-[0_0_16px_rgba(16,185,129,0.16)]">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-slate-50 sm:text-[15px]">
                Verified Model Receipts
              </h2>
              <span className="inline-flex items-center gap-1 rounded-md border border-[#10b981]/35 bg-[#10b981]/10 px-2 py-0.5 font-mono text-[10px] font-medium text-emerald-300 tabular-nums">
                Rolling {scorecard.rolling_window_days}D Walk-Forward
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Out-of-sample predictions audited against realized NSE OHLC (
              <span className="font-mono text-slate-300 tabular-nums">
                {scorecard.evaluated_days}
              </span>{" "}
              graded sessions &middot; zero look-ahead)
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.035] px-3 py-1.5 font-mono text-[11px] text-slate-200 transition-all duration-200 hover:border-[#38bdf8]/45 hover:bg-[#38bdf8]/10 hover:text-sky-100 tabular-nums"
        >
          <span>
            {expanded ? "Hide" : "Inspect"} {receipts.length} Receipts (
            {receiptHits}/{receipts.length} Hit)
          </span>
          {expanded ? (
            <ChevronUp className="h-3.5 w-3.5 text-[#38bdf8]" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
          )}
        </button>
      </div>

      {/* 4-Metric Obsidian-Glass Scorecard Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {/* Metric 1: High Band Capture % */}
        <div className="rounded-xl border border-white/[0.07] bg-[#090f1d]/90 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-400">
              High Band Capture [q10, q90]
            </span>
            <Target className="h-3.5 w-3.5 text-[#10b981]" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-xl font-bold text-emerald-300">
              {scorecard.high_band_coverage_pct.toFixed(1)}%
            </span>
            <span className="text-[10px] text-slate-500">Target 80.0%</span>
          </div>
          <CoverageGauge
            value={scorecard.high_band_coverage_pct}
            accent="emerald"
          />
        </div>

        {/* Metric 2: Low Band Capture % */}
        <div className="rounded-xl border border-white/[0.07] bg-[#090f1d]/90 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-400">
              Low Band Capture [q10, q90]
            </span>
            <Crosshair className="h-3.5 w-3.5 text-[#38bdf8]" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-xl font-bold text-[#7dd3fc]">
              {scorecard.low_band_coverage_pct.toFixed(1)}%
            </span>
            <span className="text-[10px] text-slate-500">
              Avg {avgCoveragePct.toFixed(1)}%
            </span>
          </div>
          <CoverageGauge
            value={scorecard.low_band_coverage_pct}
            accent="cyan"
          />
        </div>

        {/* Metric 3: Top-5 Precision vs Random Baseline */}
        <div className="rounded-xl border border-white/[0.07] bg-[#090f1d]/90 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-400">
              Top-5 Gainer Precision
            </span>
            <Award className="h-3.5 w-3.5 text-[#f59e0b]" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-xl font-bold text-amber-200">
              {scorecard.top5_precision_pct.toFixed(1)}%
            </span>
            <span
              className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                precisionLift >= 1.0
                  ? "border-[#10b981]/35 bg-[#10b981]/12 text-emerald-300"
                  : "border-white/[0.08] bg-white/[0.03] text-slate-400"
              }`}
            >
              {precisionLift.toFixed(2)}x vs {randomBaselinePct.toFixed(1)}%
              rand
            </span>
          </div>
          <p className="mt-2 font-mono text-[10px] text-slate-500 tabular-nums">
            Random 5/{universeSize} baseline: {randomBaselinePct.toFixed(1)}%
          </p>
        </div>

        {/* Metric 4: Directional Hit Rate */}
        <div className="rounded-xl border border-white/[0.07] bg-[#090f1d]/90 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-400">
              Directional Hit Rate
            </span>
            <TrendingUp className="h-3.5 w-3.5 text-indigo-300" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span className="text-xl font-bold text-slate-50">
              {scorecard.directional_hit_rate_pct.toFixed(1)}%
            </span>
            <span className="text-[10px] text-slate-400">
              Recent {receiptDirHits}/{receipts.length} dir
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06] ring-1 ring-white/[0.05]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-[#38bdf8] to-[#10b981]"
              style={{
                width: `${Math.min(100, Math.max(4, scorecard.directional_hit_rate_pct))}%`,
              }}
            />
          </div>
        </div>
      </div>

      {/* Expandable Compact Table of Latest 20 Graded Predictions */}
      {expanded ? (
        <div className="mt-4 border-t border-white/[0.06] pt-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-slate-400 tabular-nums">
            <span>
              LATEST {receipts.length} GRADED RECEIPTS (PREDICTED [q10, q90] VS
              REALIZED HIGH/LOW)
            </span>
            <span className="text-slate-500">
              Click any ticker for full chart &amp; R:R breakdown
            </span>
          </div>

          {receipts.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              No graded receipts available yet.
            </p>
          ) : (
            <>
              {/* Mobile Compact Cards (< md) */}
              <div className="space-y-2 md:hidden">
                {receipts.map((rec: StockAccuracyRecord) => (
                  <div
                    key={`${rec.trade_date}-${rec.nse_ticker}`}
                    className="rounded-xl border border-white/[0.06] bg-[#070b15]/90 p-3 font-mono text-xs tabular-nums"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectTicker(rec.nse_ticker)}
                        className="inline-flex items-center gap-1 font-bold text-slate-50 hover:text-[#38bdf8]"
                      >
                        {rec.nse_ticker}
                        <ArrowUpRight className="h-3 w-3 text-slate-500" />
                      </button>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-slate-500">
                          {rec.trade_date}
                        </span>
                        <BandResultBadge hit={rec.band_hit} />
                      </div>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <span className="block text-[9px] text-slate-500 uppercase">
                          Predicted Band
                        </span>
                        <span className="text-slate-300">
                          {formatInr(rec.pred_low)} &ndash;{" "}
                          {formatInr(rec.pred_high)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="block text-[9px] text-slate-500 uppercase">
                          Actual H/L (Close)
                        </span>
                        <span className="text-slate-100">
                          {formatInr(rec.actual_low)} &ndash;{" "}
                          {formatInr(rec.actual_high)}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Compact Table (md+) */}
              <div className="hidden overflow-x-auto rounded-xl border border-white/[0.06] bg-[#070b15]/85 md:block">
                <table className="w-full border-collapse text-left font-mono text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-white/[0.07] text-[10px] tracking-wider text-slate-500 uppercase">
                      <th className="py-2 pr-3 pl-3">Date</th>
                      <th className="px-3 py-2">NSE Ticker</th>
                      <th className="px-3 py-2">Predicted Range [q10, q90]</th>
                      <th className="px-3 py-2">Actual Low &ndash; High</th>
                      <th className="px-3 py-2">Actual Close</th>
                      <th className="px-3 py-2">Direction</th>
                      <th className="py-2 pr-3 pl-3 text-right">Band Audit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {receipts.map((rec: StockAccuracyRecord) => (
                      <tr
                        key={`${rec.trade_date}-${rec.nse_ticker}`}
                        onClick={() => onSelectTicker(rec.nse_ticker)}
                        className="cursor-pointer transition-colors hover:bg-white/[0.035]"
                      >
                        <td className="py-2 pr-3 pl-3 text-[11px] text-slate-400">
                          {rec.trade_date}
                        </td>
                        <td className="px-3 py-2">
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-100 hover:text-[#38bdf8]">
                            {rec.nse_ticker}
                            <ArrowUpRight className="h-3 w-3 text-slate-600" />
                          </span>
                        </td>
                        <td className="px-3 py-2 text-[11px] text-slate-300">
                          {formatInr(rec.pred_low)}{" "}
                          <span className="text-slate-600">&ndash;</span>{" "}
                          {formatInr(rec.pred_high)}
                        </td>
                        <td className="px-3 py-2 text-[11px] text-slate-100">
                          {formatInr(rec.actual_low)}{" "}
                          <span className="text-slate-600">&ndash;</span>{" "}
                          {formatInr(rec.actual_high)}
                        </td>
                        <td className="px-3 py-2 text-[11px] text-slate-300">
                          {formatInr(rec.actual_close)}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`text-[10px] font-semibold uppercase ${
                              rec.direction_correct
                                ? "text-emerald-300"
                                : "text-rose-300/80"
                            }`}
                          >
                            {rec.direction_correct ? "Aligned" : "Diverged"}
                          </span>
                        </td>
                        <td className="py-2 pr-3 pl-3 text-right">
                          <BandResultBadge hit={rec.band_hit} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
