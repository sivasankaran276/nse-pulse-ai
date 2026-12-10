"use client";

import { useSyncExternalStore } from "react";
import { Radio } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  formatSignedPct,
  type MomentumStatus,
  type SectorRegimeResponse,
} from "@/lib/api";
import { MomentumBadge } from "./badges";

interface RegimeStripProps {
  regime: SectorRegimeResponse;
}

function subscribeCompactViewport(callback: () => void): () => void {
  const mql = window.matchMedia("(max-width: 639px)");
  mql.addEventListener("change", callback);
  return () => mql.removeEventListener("change", callback);
}

function getCompactSnapshot(): boolean {
  return window.matchMedia("(max-width: 639px)").matches;
}

function getCompactServerSnapshot(): boolean {
  return false;
}

function getBarGradientUrl(status: MomentumStatus, rsPct: number): string {
  if (status === "ACTIVE" || status === "LEADING") return "url(#rsGradActive)";
  if (status === "IMPROVING") return "url(#rsGradImproving)";
  if (status === "WEAKENING") return "url(#rsGradWeakening)";
  if (rsPct < 0) return "url(#rsGradNegative)";
  return "url(#rsGradMuted)";
}

function shortSectorLabel(name: string, compact: boolean): string {
  const desktopMap: Record<string, string> = {
    "Post-Quantum Cryptography & Cybersecurity": "PQC & Cyber",
    "Enterprise AI/Cloud IT": "Enterprise AI/IT",
    "US Pharma/FDA": "US Pharma/FDA",
    "Semiconductors/EMS": "Semi / EMS",
    "Gold/Safe-Haven": "Gold / Haven",
  };
  const mobileMap: Record<string, string> = {
    "Post-Quantum Cryptography & Cybersecurity": "PQC Cyber",
    "Enterprise AI/Cloud IT": "AI / Cloud",
    "US Pharma/FDA": "Pharma/FDA",
    "Semiconductors/EMS": "Semi/EMS",
    "Gold/Safe-Haven": "Gold",
  };
  return (compact ? mobileMap[name] : desktopMap[name]) ?? name;
}

export function RegimeStrip({ regime }: RegimeStripProps) {
  const isCompact = useSyncExternalStore(
    subscribeCompactViewport,
    getCompactSnapshot,
    getCompactServerSnapshot
  );

  const activeCount = regime.regimes.filter(
    (r) => r.momentum_status === "ACTIVE" || r.momentum_status === "LEADING"
  ).length;

  const chartData = regime.regimes.map((item) => ({
    name: shortSectorLabel(item.sector_name, isCompact),
    fullName: item.sector_name,
    rs20dPct: Number((item.rs_20d * 100).toFixed(2)),
    adx14: item.adx_14,
    status: item.momentum_status,
  }));

  return (
    <section
      id="section-overview"
      className="scroll-mt-32 rounded-2xl border border-white/[0.07] bg-[#0d1322]/80 p-4 shadow-[0_12px_40px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl sm:p-5"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#10b981]/30 bg-[#10b981]/12 text-[#10b981]">
            <Radio className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-slate-50 sm:text-[15px]">
              Sector Momentum Regime
            </h2>
            <p className="text-xs text-slate-400">
              20-day Relative Strength vs. NIFTY 50 &amp; 14-day Wilder ADX
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#10b981]/35 bg-[#10b981]/12 px-2.5 py-1 text-emerald-300 shadow-[0_0_14px_rgba(16,185,129,0.16)]">
            <span className="relative flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#10b981] opacity-75" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#10b981]" />
            </span>
            {activeCount} ACTIVE
          </span>
          <span className="hidden text-slate-500 sm:inline">
            Zero look-ahead
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Mobile: horizontal snap-scroll pills | Desktop: clean 2-col grid */}
        <div className="lg:col-span-7">
          <div className="no-scrollbar -mx-1 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-1 pb-1.5 lg:mx-0 lg:grid lg:grid-cols-2 lg:gap-2.5 lg:overflow-visible lg:px-0 lg:pb-0">
            {regime.regimes.map((sec) => {
              const isActive =
                sec.momentum_status === "ACTIVE" ||
                sec.momentum_status === "LEADING";
              const isMuted =
                sec.momentum_status === "FLAT_FILTERED" ||
                sec.momentum_status === "LAGGING";
              const isCyber = sec.sector_name
                .toLowerCase()
                .includes("cyber");

              return (
                <div
                  key={sec.sector_name}
                  className={`flex min-w-[260px] shrink-0 snap-start items-center justify-between gap-2.5 rounded-xl border px-3.5 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-all duration-200 sm:min-w-[276px] lg:min-w-0 ${
                    isActive
                      ? "border-[#10b981]/30 bg-gradient-to-br from-[#10b981]/[0.09] via-[#090f1d]/90 to-[#090f1d]/95 hover:border-[#10b981]/50"
                      : isMuted
                        ? "border-white/[0.06] bg-[#080d19]/75 opacity-80 hover:border-white/[0.14]"
                        : "border-white/[0.07] bg-[#090f1d]/85 hover:border-white/[0.15]"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {isCyber ? (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#38bdf8] shadow-[0_0_8px_rgba(56,189,248,0.85)]" />
                      ) : null}
                      <p
                        className={`truncate text-xs font-semibold ${
                          isActive
                            ? "text-slate-50"
                            : isMuted
                              ? "text-slate-400"
                              : "text-slate-200"
                        }`}
                        title={sec.sector_name}
                      >
                        {sec.sector_name}
                      </p>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2 font-mono text-[11px] tabular-nums">
                      <span
                        className={
                          sec.rs_20d >= 0
                            ? "font-semibold text-[#10b981]"
                            : "font-semibold text-[#f43f5e]"
                        }
                      >
                        RS {formatSignedPct(sec.rs_20d)}
                      </span>
                      <span className="text-slate-600">&middot;</span>
                      <span className="text-slate-400">
                        ADX{" "}
                        <span className="text-slate-200">
                          {sec.adx_14.toFixed(1)}
                        </span>
                      </span>
                    </div>
                  </div>
                  <div className="shrink-0">
                    <MomentumBadge status={sec.momentum_status} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Gradient-Filled Recharts Horizontal RS_20d Bar Chart */}
        <div className="rounded-xl border border-white/[0.07] bg-[#070b15]/90 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] lg:col-span-5">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-[10px] font-medium tracking-wider text-slate-400 uppercase sm:text-[11px]">
              RS 20D vs ^NSEI (%)
            </span>
            <span className="font-mono text-[10px] text-[#38bdf8]/90">
              Gradient Momentum
            </span>
          </div>
          <div className="h-[196px] w-full sm:h-[214px]">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={chartData}
                layout="vertical"
                margin={{
                  top: 4,
                  right: isCompact ? 12 : 18,
                  left: 2,
                  bottom: 2,
                }}
              >
                <defs>
                  <linearGradient id="rsGradActive" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#059669" stopOpacity={0.75} />
                    <stop offset="60%" stopColor="#10b981" stopOpacity={0.95} />
                    <stop offset="100%" stopColor="#34d399" stopOpacity={1} />
                  </linearGradient>
                  <linearGradient
                    id="rsGradImproving"
                    x1="0"
                    y1="0"
                    x2="1"
                    y2="0"
                  >
                    <stop offset="0%" stopColor="#0284c7" stopOpacity={0.75} />
                    <stop offset="100%" stopColor="#38bdf8" stopOpacity={1} />
                  </linearGradient>
                  <linearGradient
                    id="rsGradWeakening"
                    x1="0"
                    y1="0"
                    x2="1"
                    y2="0"
                  >
                    <stop offset="0%" stopColor="#d97706" stopOpacity={0.75} />
                    <stop offset="100%" stopColor="#f59e0b" stopOpacity={0.95} />
                  </linearGradient>
                  <linearGradient
                    id="rsGradNegative"
                    x1="0"
                    y1="0"
                    x2="1"
                    y2="0"
                  >
                    <stop offset="0%" stopColor="#f43f5e" stopOpacity={0.95} />
                    <stop offset="100%" stopColor="#be123c" stopOpacity={0.7} />
                  </linearGradient>
                  <linearGradient id="rsGradMuted" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#334155" stopOpacity={0.8} />
                    <stop offset="100%" stopColor="#64748b" stopOpacity={0.9} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="2 4"
                  stroke="rgba(148, 163, 184, 0.1)"
                  horizontal={false}
                />
                <XAxis
                  type="number"
                  tick={{
                    fill: "#94a3b8",
                    fontSize: isCompact ? 10 : 11,
                    fontFamily: "var(--font-jetbrains-mono), monospace",
                  }}
                  axisLine={{ stroke: "rgba(148, 163, 184, 0.2)" }}
                  tickLine={false}
                  tickFormatter={(v: number) => `${v > 0 ? "+" : ""}${v}%`}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={isCompact ? 78 : 114}
                  tick={{ fill: "#cbd5e1", fontSize: isCompact ? 10 : 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <ReferenceLine
                  x={0}
                  stroke="rgba(148, 163, 184, 0.4)"
                  strokeWidth={1.2}
                />
                <Tooltip
                  cursor={{ fill: "rgba(255, 255, 255, 0.035)" }}
                  contentStyle={{
                    backgroundColor: "#0a1020",
                    borderColor: "rgba(255, 255, 255, 0.12)",
                    borderRadius: "12px",
                    fontSize: "11px",
                    fontFamily: "var(--font-jetbrains-mono), monospace",
                    color: "#f1f5f9",
                    boxShadow: "0 12px 32px rgba(0, 0, 0, 0.55)",
                  }}
                  formatter={(value, _name, item) => {
                    const num =
                      typeof value === "number" ? value : Number(value ?? 0);
                    const adx = (item?.payload as { adx14?: number })?.adx14;
                    return [
                      `${num > 0 ? "+" : ""}${num.toFixed(2)}% (ADX ${adx?.toFixed(1) ?? "-"})`,
                      "RS 20d",
                    ];
                  }}
                  labelFormatter={(_label, payload) => {
                    const full = (
                      payload?.[0]?.payload as { fullName?: string } | undefined
                    )?.fullName;
                    return full ?? String(_label);
                  }}
                />
                <Bar
                  dataKey="rs20dPct"
                  radius={[4, 4, 4, 4]}
                  barSize={isCompact ? 14 : 18}
                >
                  {chartData.map((entry) => (
                    <Cell
                      key={entry.fullName}
                      fill={getBarGradientUrl(entry.status, entry.rs20dPct)}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </section>
  );
}
