"use client";

import type {
  CatalystPolarity,
  HorizonLabel,
  MomentumStatus,
  PredictionDirection,
} from "@/lib/api";

export function MomentumBadge({ status }: { status: MomentumStatus }) {
  const styles: Record<MomentumStatus, string> = {
    ACTIVE: "border-emerald-400/35 bg-emerald-500/15 text-emerald-300",
    LEADING: "border-emerald-400/35 bg-emerald-500/15 text-emerald-300",
    IMPROVING: "border-sky-400/35 bg-sky-500/12 text-sky-300",
    WEAKENING: "border-amber-400/35 bg-amber-500/12 text-amber-300",
    FLAT_FILTERED: "border-white/10 bg-white/[0.04] text-slate-400",
    LAGGING: "border-white/10 bg-white/[0.03] text-slate-400",
    NEUTRAL: "border-white/10 bg-white/[0.04] text-slate-400",
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium tracking-wider uppercase whitespace-nowrap ${styles[status]}`}
    >
      {status === "ACTIVE" || status === "LEADING" ? (
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]" />
      ) : null}
      {status.replace("_", " ")}
    </span>
  );
}

export function PolarityBadge({ polarity }: { polarity: CatalystPolarity }) {
  const styles: Record<CatalystPolarity, string> = {
    BULLISH: "border-emerald-400/35 bg-emerald-500/15 text-emerald-300",
    BEARISH: "border-rose-400/35 bg-rose-500/15 text-rose-300",
    LOSS_RISK: "border-rose-400/50 bg-rose-500/20 text-rose-200",
    NEUTRAL: "border-white/10 bg-white/[0.05] text-slate-400",
  };

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider uppercase whitespace-nowrap ${styles[polarity]}`}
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
    BULLISH: "border-emerald-400/30 bg-emerald-500/12 text-emerald-300",
    BEARISH: "border-rose-400/30 bg-rose-500/12 text-rose-300",
    NEUTRAL: "border-white/10 bg-white/[0.05] text-slate-300",
  };

  return (
    <span
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wider uppercase whitespace-nowrap ${styles[direction]}`}
    >
      {direction}
    </span>
  );
}

export function HorizonBadge({ horizon }: { horizon: HorizonLabel }) {
  const styles: Record<HorizonLabel, string> = {
    INTRADAY: "border-amber-400/35 bg-amber-500/12 text-amber-300",
    LONG_TERM: "border-sky-400/35 bg-sky-500/12 text-sky-300",
    SWING: "border-violet-400/35 bg-violet-500/12 text-violet-300",
  };

  return (
    <span
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wider uppercase whitespace-nowrap ${styles[horizon]}`}
    >
      {horizon.replace("_", "-")}
    </span>
  );
}
