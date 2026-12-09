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

function getBarColor(status: MomentumStatus): string {
  if (status === "ACTIVE" || status === "LEADING") return "#10b981";
  if (status === "IMPROVING") return "#38bdf8";
  if (status === "FLAT_FILTERED") return "#475569";
  return "#64748b";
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
      className="scroll-mt-32 rounded-2xl border border-white/10 bg-slate-900/55 p-4 shadow-[0_8px_32px_rgba(0,0,0,0.35)] backdrop-blur-md sm:p-5"
    >
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
        <div className="flex items-center gap-2">
          <Radio className="h-4 w-4 text-emerald-400" />
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-slate-100 sm:text-[15px]">
              Sector Momentum Regime
            </h2>
            <p className="text-xs text-slate-400">
              20-day Relative Strength vs. NIFTY 50 &amp; 14-day Wilder ADX
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          <span className="rounded-md border border-emerald-400/30 bg-emerald-500/12 px-2 py-0.5 text-emerald-300">
            {activeCount} ACTIVE
          </span>
          <span className="hidden text-slate-500 sm:inline">
            Swipe pills on mobile &middot; Zero look-ahead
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

              return (
                <div
                  key={sec.sector_name}
                  className={`flex min-w-[250px] shrink-0 snap-start items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 transition sm:min-w-[270px] lg:min-w-0 ${
                    isActive
                      ? "border-emerald-400/35 bg-emerald-500/[0.08] shadow-[inset_0_1px_0_rgba(52,211,153,0.12)]"
                      : isMuted
                        ? "border-white/[0.07] bg-white/[0.02] opacity-75"
                        : "border-white/10 bg-white/[0.03]"
                  }`}
                >
                  <div className="min-w-0">
                    <p
                      className={`truncate text-xs font-medium ${
                        isActive
                          ? "text-slate-100"
                          : isMuted
                            ? "text-slate-400"
                            : "text-slate-200"
                      }`}
                      title={sec.sector_name}
                    >
                      {sec.sector_name}
                    </p>
                    <div className="mt-1.5 flex items-center gap-2 font-mono text-[11px] tabular-nums">
                      <span
                        className={
                          sec.rs_20d >= 0
                            ? "font-semibold text-emerald-400"
                            : "font-semibold text-rose-400/90"
                        }
                      >
                        RS {formatSignedPct(sec.rs_20d)}
                      </span>
                      <span className="text-slate-600">&middot;</span>
                      <span className="text-slate-400">
                        ADX {sec.adx_14.toFixed(1)}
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

        {/* Responsive Recharts Horizontal RS_20d Bar Chart */}
        <div className="rounded-xl border border-white/10 bg-[#0c1220]/90 p-3 lg:col-span-5">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="font-mono text-[10px] font-medium tracking-wider text-slate-400 uppercase sm:text-[11px]">
              RS 20D vs ^NSEI (%)
            </span>
            <span className="font-mono text-[10px] text-emerald-400/85">
              Active vs Muted
            </span>
          </div>
          <div className="h-[190px] w-full sm:h-[210px]">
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
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="rgba(148, 163, 184, 0.14)"
                  horizontal={false}
                />
                <XAxis
                  type="number"
                  tick={{ fill: "#94a3b8", fontSize: isCompact ? 10 : 11 }}
                  axisLine={{ stroke: "rgba(148, 163, 184, 0.25)" }}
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
                  stroke="rgba(148, 163, 184, 0.45)"
                  strokeWidth={1.2}
                />
                <Tooltip
                  cursor={{ fill: "rgba(255, 255, 255, 0.04)" }}
                  contentStyle={{
                    backgroundColor: "#0f172a",
                    borderColor: "rgba(255, 255, 255, 0.14)",
                    borderRadius: "10px",
                    fontSize: "12px",
                    color: "#f1f5f9",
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
                  radius={[0, 4, 4, 0]}
                  barSize={isCompact ? 14 : 18}
                >
                  {chartData.map((entry) => (
                    <Cell
                      key={entry.fullName}
                      fill={getBarColor(entry.status)}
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
