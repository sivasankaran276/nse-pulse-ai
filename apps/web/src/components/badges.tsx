"use client";

import type {
  CatalystPolarity,
  HorizonLabel,
  MomentumStatus,
  PredictionDirection,
} from "@/lib/api";

export function MomentumBadge({ status }: { status: MomentumStatus }) {
  const styles: Record<MomentumStatus, string> = {
    ACTIVE:
      "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    LEADING:
      "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    IMPROVING:
      "border-sky-500/35 bg-sky-500/10 text-sky-300",
    WEAKENING:
      "border-amber-500/35 bg-amber-500/10 text-amber-300",
    FLAT_FILTERED:
      "border-slate-700 bg-slate-800/80 text-slate-400",
    LAGGING:
      "border-slate-700/80 bg-slate-900 text-slate-400",
    NEUTRAL:
      "border-slate-700 bg-slate-800/60 text-slate-400",
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wider uppercase ${styles[status]}`}
    >
      {status === "ACTIVE" || status === "LEADING" ? (
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
      ) : null}
      {status.replace("_", " ")}
    </span>
  );
}

export function PolarityBadge({ polarity }: { polarity: CatalystPolarity }) {
  const styles: Record<CatalystPolarity, string> = {
    BULLISH: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    BEARISH: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    LOSS_RISK: "border-rose-500/50 bg-rose-500/20 text-rose-200",
    NEUTRAL: "border-slate-700 bg-slate-800/80 text-slate-400",
  };

  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider uppercase ${styles[polarity]}`}
    >
      {polarity.replace("_", " ")}
    </span>
  );
}

export function DirectionBadge({
  direction,
}: {
  direction: PredictionDirection;
}) {
  const styles: Record<PredictionDirection, string> = {
    BULLISH: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
    BEARISH: "border-rose-500/35 bg-rose-500/10 text-rose-300",
    NEUTRAL: "border-slate-700 bg-slate-800/70 text-slate-300",
  };

  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wider uppercase ${styles[direction]}`}
    >
      {direction}
    </span>
  );
}

export function HorizonBadge({ horizon }: { horizon: HorizonLabel }) {
  const styles: Record<HorizonLabel, string> = {
    INTRADAY: "border-amber-500/35 bg-amber-500/10 text-amber-300",
    LONG_TERM: "border-violet-500/35 bg-violet-500/10 text-violet-300",
    SWING: "border-cyan-500/35 bg-cyan-500/10 text-cyan-300",
  };

  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wider uppercase ${styles[horizon]}`}
    >
      {horizon.replace("_", "-")}
    </span>
  );
}
