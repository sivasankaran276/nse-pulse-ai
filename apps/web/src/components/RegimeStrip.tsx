"use client";

import { Activity, Clock, RefreshCw, ShieldCheck } from "lucide-react";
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
  formatCutoffLabel,
  formatSignedPct,
  type MomentumStatus,
  type SectorRegimeResponse,
} from "@/lib/api";
import { MomentumBadge } from "./badges";

interface RegimeStripProps {
  regime: SectorRegimeResponse;
  modelVersion: string;
  onRefresh: () => void;
  refreshing: boolean;
}

function getBarColor(status: MomentumStatus): string {
  if (status === "ACTIVE" || status === "LEADING") return "#10b981";
  if (status === "IMPROVING") return "#38bdf8";
  if (status === "FLAT_FILTERED") return "#475569";
  return "#64748b";
}

function shortSectorLabel(name: string): string {
  const map: Record<string, string> = {
    "Post-Quantum Cryptography & Cybersecurity": "PQC & Cyber",
    "Enterprise AI/Cloud IT": "Enterprise AI/IT",
    "US Pharma/FDA": "US Pharma/FDA",
    "Semiconductors/EMS": "Semi / EMS",
    "Gold/Safe-Haven": "Gold / Safe-Haven",
  };
  return map[name] ?? name;
}

export function RegimeStrip({
  regime,
  modelVersion,
  onRefresh,
  refreshing,
}: RegimeStripProps) {
  const { utcLabel, istLabel } = formatCutoffLabel(regime.feature_cutoff_utc);

  const chartData = regime.regimes.map((item) => ({
    name: shortSectorLabel(item.sector_name),
    fullName: item.sector_name,
    rs20dPct: Number((item.rs_20d * 100).toFixed(2)),
    adx14: item.adx_14,
    status: item.momentum_status,
  }));

  return (
    <section className="rounded-xl border border-slate-800/90 bg-slate-900/70 p-4 shadow-lg shadow-black/20">
      {/* Top Meta Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3.5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-semibold tracking-tight text-slate-100">
                NSE-Pulse AI
              </h1>
              <span className="rounded border border-slate-700 bg-slate-800/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                {modelVersion}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              Cross-Market US-to-India Catalyst &amp; Intraday Quantile Terminal
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-950/40 px-2.5 py-1 font-mono text-xs text-emerald-300">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            <span>Cutoff {istLabel}</span>
            <span className="text-emerald-400/60">({utcLabel})</span>
          </div>
          <div className="flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-950/70 px-2.5 py-1 font-mono text-xs text-slate-300">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            <span>Session {regime.trade_date}</span>
            <span className="text-slate-600">|</span>
            <span className="text-sky-300">
              {regime.market_session_tag.replaceAll("_", " ")}
            </span>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800/80 px-2.5 py-1 font-mono text-xs text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            Refresh
          </button>
        </div>
      </div>

      {/* Sector Pills + Horizontal RS_20d Chart */}
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Sector Momentum Pills */}
        <div className="flex flex-col justify-between gap-2 lg:col-span-7">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] font-medium tracking-wider text-slate-400 uppercase">
              Sector Momentum Regime (20d RS vs NIFTY 50 &amp; ADX-14)
            </span>
            <span className="font-mono text-[10px] text-slate-500">
              Zero look-ahead (&le; 08:45 IST)
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 transition ${
                    isActive
                      ? "border-emerald-500/35 bg-emerald-950/25"
                      : isMuted
                        ? "border-slate-800/80 bg-slate-950/50 opacity-75"
                        : "border-slate-800 bg-slate-950/70"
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
                    <div className="mt-1 flex items-center gap-2 font-mono text-[11px] tabular-nums">
                      <span
                        className={
                          sec.rs_20d >= 0
                            ? "text-emerald-400"
                            : "text-rose-400/90"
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

        {/* Recharts Horizontal RS_20d Bar Chart */}
        <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3 lg:col-span-5">
          <div className="mb-1 flex items-center justify-between">
            <span className="font-mono text-[11px] font-medium tracking-wider text-slate-400 uppercase">
              20D Relative Strength vs ^NSEI (%)
            </span>
            <span className="font-mono text-[10px] text-emerald-400/80">
              ACTIVE vs Muted
            </span>
          </div>
          <div className="h-[195px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart
                data={chartData}
                layout="vertical"
                margin={{ top: 6, right: 18, left: 6, bottom: 2 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="#1e293b"
                  horizontal={false}
                />
                <XAxis
                  type="number"
                  tick={{ fill: "#94a3b8", fontSize: 10 }}
                  axisLine={{ stroke: "#334155" }}
                  tickLine={false}
                  tickFormatter={(v: number) => `${v > 0 ? "+" : ""}${v}%`}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={110}
                  tick={{ fill: "#cbd5e1", fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <ReferenceLine x={0} stroke="#475569" strokeWidth={1.2} />
                <Tooltip
                  cursor={{ fill: "rgba(30, 41, 59, 0.45)" }}
                  contentStyle={{
                    backgroundColor: "#0f172a",
                    borderColor: "#334155",
                    borderRadius: "8px",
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
                <Bar dataKey="rs20dPct" radius={[0, 4, 4, 0]} barSize={18}>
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
