"use client";

import { Eye, Shield, ShieldAlert } from "lucide-react";
import {
  isActionableTechUnder500,
  type CatalystPolarity,
  type HorizonLabel,
  type MomentumStatus,
  type PredictionDirection,
  type TechTier,
  type TradeSuggestion,
} from "@/lib/api";

export function MomentumBadge({ status }: { status: MomentumStatus }) {
  const styles: Record<MomentumStatus, string> = {
    ACTIVE:
      "border-[#10b981]/40 bg-[#10b981]/14 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.14)]",
    LEADING:
      "border-[#10b981]/40 bg-[#10b981]/14 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.14)]",
    IMPROVING:
      "border-[#38bdf8]/40 bg-[#38bdf8]/12 text-[#7dd3fc]",
    WEAKENING:
      "border-[#f59e0b]/40 bg-[#f59e0b]/12 text-amber-300",
    FLAT_FILTERED: "border-white/[0.08] bg-white/[0.03] text-slate-400",
    LAGGING: "border-white/[0.08] bg-white/[0.025] text-slate-500",
    NEUTRAL: "border-white/[0.08] bg-white/[0.03] text-slate-400",
  };

  const isGlowing = status === "ACTIVE" || status === "LEADING";

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium tracking-wider uppercase whitespace-nowrap ${styles[status]}`}
    >
      {isGlowing ? (
        <span className="relative flex h-1.5 w-1.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#10b981] opacity-75" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#10b981] shadow-[0_0_8px_rgba(16,185,129,0.95)]" />
        </span>
      ) : null}
      {status.replace("_", " ")}
    </span>
  );
}

export function PolarityBadge({ polarity }: { polarity: CatalystPolarity }) {
  const styles: Record<CatalystPolarity, string> = {
    BULLISH: "border-[#10b981]/40 bg-[#10b981]/14 text-emerald-300",
    BEARISH: "border-[#f43f5e]/40 bg-[#f43f5e]/14 text-rose-300",
    LOSS_RISK: "border-[#f43f5e]/55 bg-[#f43f5e]/20 text-rose-200",
    NEUTRAL: "border-white/[0.08] bg-white/[0.04] text-slate-400",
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
    BULLISH: "border-[#10b981]/35 bg-[#10b981]/12 text-emerald-300",
    BEARISH: "border-[#f43f5e]/35 bg-[#f43f5e]/12 text-rose-300",
    NEUTRAL: "border-white/[0.08] bg-white/[0.04] text-slate-400",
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
    INTRADAY: "border-[#f59e0b]/40 bg-[#f59e0b]/12 text-amber-300",
    LONG_TERM: "border-[#38bdf8]/40 bg-[#38bdf8]/12 text-[#7dd3fc]",
    SWING: "border-indigo-400/40 bg-indigo-500/12 text-indigo-300",
  };

  return (
    <span
      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wider uppercase whitespace-nowrap ${styles[horizon]}`}
    >
      {horizon.replace("_", "-")}
    </span>
  );
}

export function TechTierBadge({ tier }: { tier: TechTier }) {
  if (tier === "CORE_CYBERSECURITY") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-[#38bdf8]/45 bg-[#38bdf8]/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-[#7dd3fc] uppercase whitespace-nowrap shadow-[0_0_10px_rgba(56,189,248,0.12)]">
        <ShieldAlert className="h-2.5 w-2.5 text-[#38bdf8]" />
        Core Cyber
      </span>
    );
  }
  if (tier === "HYBRID_IT_CYBER") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-indigo-400/40 bg-indigo-500/14 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-indigo-200 uppercase whitespace-nowrap">
        <Shield className="h-2.5 w-2.5 text-indigo-300" />
        Hybrid IT+Cyber
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md border border-white/[0.08] bg-white/[0.025] px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wider text-slate-500 uppercase whitespace-nowrap">
      Non-Tech
    </span>
  );
}

export function TradeSuggestionBadge({
  suggestion,
  techTier,
  lastPrice,
  isActionable,
}: {
  suggestion: TradeSuggestion;
  techTier: TechTier;
  lastPrice: number;
  isActionable: boolean;
}) {
  // Defense-in-depth UI guardrail: BUY/SELL may ONLY render for Tech < ₹500
  const allowed = isActionableTechUnder500({
    tech_tier: techTier,
    last_price: lastPrice,
    is_actionable_under_500: isActionable,
  });

  if (allowed && suggestion === "BUY") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-[#10b981]/55 bg-[#10b981]/18 px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-emerald-200 uppercase shadow-[0_0_14px_rgba(16,185,129,0.22)] whitespace-nowrap">
        <span className="h-1.5 w-1.5 rounded-full bg-[#10b981] shadow-[0_0_6px_rgba(16,185,129,0.95)]" />
        BUY
      </span>
    );
  }

  if (allowed && suggestion === "SELL") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md border border-[#f43f5e]/55 bg-[#f43f5e]/18 px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-rose-200 uppercase shadow-[0_0_14px_rgba(244,63,94,0.22)] whitespace-nowrap">
        <span className="h-1.5 w-1.5 rounded-full bg-[#f43f5e] shadow-[0_0_6px_rgba(244,63,94,0.95)]" />
        SELL
      </span>
    );
  }

  return (
    <span
      title={
        allowed
          ? "Neutral signal — monitor only"
          : techTier === "NON_TECH"
            ? "Non-Tech stock — Monitor Only under Phase 8 policy"
            : "Price ≥ ₹500 — Monitor Only under Phase 8 policy"
      }
      className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-white/[0.025] px-1.5 py-0.5 font-mono text-[10px] font-normal tracking-wide text-slate-500 whitespace-nowrap"
    >
      <Eye className="h-2.5 w-2.5 text-slate-500" />
      Monitor Only
    </span>
  );
}
