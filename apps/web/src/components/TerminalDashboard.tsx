"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  Clock,
  Filter,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import {
  fetchDashboardData,
  formatCutoffLabel,
  getApiBaseUrl,
  isActionableTechUnder500,
  type DashboardPayload,
  type TierFilter,
} from "@/lib/api";
import { CatalystSplitPanel } from "./CatalystSplitPanel";
import { HorizonSplitPanel } from "./HorizonSplitPanel";
import { IntradayBoundsGrid } from "./IntradayBoundsGrid";
import { LiveCandlestickPanel } from "./LiveCandlestickPanel";
import { RegimeStrip } from "./RegimeStrip";
import { TopGainersTable } from "./TopGainersTable";
import { UpperCircuitPanel } from "./UpperCircuitPanel";

const SECTIONS = [
  { id: "section-overview", label: "Overview" },
  { id: "section-catalysts", label: "Catalysts" },
  { id: "section-gainers", label: "Gainers" },
  { id: "section-ranges", label: "Ranges" },
  { id: "section-horizon", label: "Horizon" },
  { id: "section-upper-circuit", label: "Upper Circuit" },
  { id: "section-candlesticks", label: "Candlesticks" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

function DashboardSkeleton() {
  return (
    <div className="min-h-screen w-full overflow-x-hidden">
      {/* Sticky Header Skeleton */}
      <div className="sticky top-0 z-40 border-b border-white/10 bg-[#090d16]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 animate-pulse rounded-lg bg-white/10" />
            <div className="space-y-1.5">
              <div className="h-3.5 w-28 animate-pulse rounded bg-white/10" />
              <div className="h-2.5 w-40 animate-pulse rounded bg-white/[0.06]" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-7 w-28 animate-pulse rounded-lg bg-emerald-500/15" />
            <div className="h-7 w-20 animate-pulse rounded-lg bg-white/10" />
          </div>
        </div>
      </div>

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-3.5 py-5 sm:px-6">
        {/* Regime Strip Skeleton */}
        <div className="rounded-2xl border border-white/10 bg-slate-900/55 p-5">
          <div className="mb-4 flex items-center justify-between">
            <div className="h-4 w-48 animate-pulse rounded bg-white/10" />
            <div className="h-5 w-20 animate-pulse rounded bg-emerald-500/15" />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:col-span-7">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-16 animate-pulse rounded-xl border border-white/[0.07] bg-white/[0.03]"
                />
              ))}
            </div>
            <div className="h-48 animate-pulse rounded-xl border border-white/[0.07] bg-white/[0.03] lg:col-span-5" />
          </div>
        </div>

        {/* Catalysts Split Skeleton */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="h-64 animate-pulse rounded-2xl border border-white/10 bg-slate-900/55" />
          <div className="h-64 animate-pulse rounded-2xl border border-white/10 bg-slate-900/55" />
        </div>

        {/* Watchlist + Range Cards Skeleton */}
        <div className="h-72 animate-pulse rounded-2xl border border-white/10 bg-slate-900/55" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-40 animate-pulse rounded-xl border border-white/10 bg-slate-900/55"
            />
          ))}
        </div>
      </main>
    </div>
  );
}

export function TerminalDashboard() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tickerSearch, setTickerSearch] = useState("");
  const [highlightedCatalystId, setHighlightedCatalystId] = useState<
    string | null
  >(null);
  const [activeSection, setActiveSection] =
    useState<SectionId>("section-overview");
  const [actionableOnly, setActionableOnly] = useState(true);
  const [tierFilter, setTierFilter] = useState<TierFilter>("ALL_TECH");

  const refreshData = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const payload = await fetchDashboardData();
      setData(payload);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load data from NSE-Pulse API."
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadInitial() {
      try {
        const payload = await fetchDashboardData();
        if (!cancelled) {
          setData(payload);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load data from NSE-Pulse API."
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadInitial();
    return () => {
      cancelled = true;
    };
  }, []);

  // Track visible panel on scroll for the mobile sticky section switcher
  useEffect(() => {
    if (!data) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible[0]?.target.id) {
          setActiveSection(visible[0].target.id as SectionId);
        }
      },
      { rootMargin: "-120px 0px -55% 0px", threshold: [0.1, 0.35, 0.6] }
    );

    for (const sec of SECTIONS) {
      const el = document.getElementById(sec.id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [data]);

  const jumpToSection = useCallback((id: SectionId) => {
    setActiveSection(id);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  const handleSelectTicker = useCallback((ticker: string) => {
    setTickerSearch(ticker);
    setActiveSection("section-ranges");
    const el = document.getElementById("section-ranges");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  const handleSelectCatalyst = useCallback((catalystId: string) => {
    setHighlightedCatalystId(catalystId);
    setActiveSection("section-catalysts");
    const el =
      document.getElementById(`catalyst-${catalystId}`) ??
      document.getElementById("section-catalysts");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, []);

  const tierCounts = useMemo(() => {
    const items = data?.intradayBounds.items ?? [];
    const total = items.length;
    const actionable = items.filter((i) => isActionableTechUnder500(i)).length;
    const scoped = actionableOnly
      ? items.filter((i) => isActionableTechUnder500(i))
      : items;
    const coreCyber = scoped.filter(
      (i) => i.tech_tier === "CORE_CYBERSECURITY"
    ).length;
    const hybridIt = scoped.filter(
      (i) => i.tech_tier === "HYBRID_IT_CYBER"
    ).length;
    return {
      total,
      actionable,
      allScoped: scoped.length,
      coreCyber,
      hybridIt,
    };
  }, [data, actionableOnly]);

  if (loading && !data) {
    return <DashboardSkeleton />;
  }

  if (error && !data) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-2xl items-center justify-center px-4">
        <div className="w-full rounded-2xl border border-rose-400/30 bg-slate-900/80 p-6 shadow-2xl backdrop-blur-md">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div>
              <h1 className="text-base font-semibold text-slate-100">
                API Data Source Unavailable
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">
                {error}
              </p>
              <p className="mt-3 rounded-xl border border-white/10 bg-[#0c1220] px-3 py-2.5 font-mono text-[11px] text-slate-400">
                API Base: {getApiBaseUrl() || "Same-origin Next.js (/api/*)"}
                <br />
                Configure DATABASE_URL for Neon serverless reads or set
                NEXT_PUBLIC_API_URL=http://localhost:8000 for FastAPI.
              </p>
              <button
                type="button"
                onClick={() => void refreshData()}
                className="mt-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-2 font-mono text-xs text-emerald-200 transition hover:bg-emerald-500/25"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Retry Connection
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (!data) return null;

  const { utcLabel, istLabel } = formatCutoffLabel(
    data.regime.feature_cutoff_utc
  );

  return (
    <div className="min-h-screen w-full overflow-x-hidden">
      {/* Sticky Compact Terminal Header + Mobile Section Switcher */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#090d16]/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-3.5 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-400/35 bg-emerald-500/12 text-emerald-400">
              <Activity className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-semibold tracking-tight text-slate-100 sm:text-[15px]">
                  NSE-Pulse AI
                </h1>
                <span className="hidden rounded border border-white/10 bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-slate-300 sm:inline">
                  {data.topGainers.model_version}
                </span>
              </div>
              <p className="hidden text-[11px] text-slate-400 md:block">
                Cross-Market US-to-India Catalyst &amp; Quantile Terminal
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Strict 08:45 IST Cutoff Pill */}
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/12 px-2.5 py-1 font-mono text-[11px] text-emerald-300 tabular-nums">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>{istLabel}</span>
              <span className="hidden text-emerald-300/65 sm:inline">
                ({utcLabel})
              </span>
            </div>

            {/* Session Date & Market Tag */}
            <div className="hidden items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 font-mono text-[11px] text-slate-300 tabular-nums md:inline-flex">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              <span>{data.regime.trade_date}</span>
              <span className="text-slate-600">|</span>
              <span className="text-sky-300">
                {data.regime.market_session_tag.replaceAll("_", " ")}
              </span>
            </div>

            <button
              type="button"
              onClick={() => void refreshData()}
              disabled={refreshing}
              aria-label="Refresh terminal data"
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1 font-mono text-xs text-slate-200 transition hover:border-white/20 hover:bg-white/10 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>

        {/* Phase 8 Sticky Guardrail Bar: Actionable Tech < ₹500 Toggle + Tier Filter */}
        <div className="border-t border-white/[0.08] bg-[#0b1120]/95">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-3.5 py-2 sm:px-6">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={actionableOnly}
                onClick={() => setActionableOnly((prev) => !prev)}
                className={`inline-flex min-h-[36px] items-center gap-2 rounded-xl border px-3 py-1.5 font-mono text-xs font-semibold transition tabular-nums ${
                  actionableOnly
                    ? "border-emerald-400/50 bg-emerald-500/18 text-emerald-200 shadow-[0_0_16px_rgba(16,185,129,0.16)]"
                    : "border-amber-400/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/15"
                }`}
              >
                <span
                  className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                    actionableOnly ? "bg-emerald-400" : "bg-slate-600"
                  }`}
                >
                  <span
                    className={`inline-block h-3 w-3 transform rounded-full bg-[#090d16] transition-transform ${
                      actionableOnly ? "translate-x-3.5" : "translate-x-0.5"
                    }`}
                  />
                </span>
                <span>Actionable Only: Tech &lt; ₹500</span>
                <span className="rounded bg-black/30 px-1.5 py-0.5 text-[10px]">
                  {actionableOnly
                    ? `${tierCounts.actionable}/${tierCounts.total}`
                    : `All ${tierCounts.total}`}
                </span>
              </button>

              {!actionableOnly ? (
                <span className="hidden font-mono text-[10px] text-slate-400 xl:inline">
                  &ge; ₹500 &amp; Non-Tech shown as Monitor Only (0 BUY/SELL CTA)
                </span>
              ) : null}
            </div>

            {/* Tier Filter Segmented Control */}
            <div className="flex items-center gap-1.5">
              <Filter className="hidden h-3.5 w-3.5 text-slate-500 sm:inline" />
              <div
                role="group"
                aria-label="Tech tier filter"
                className="inline-flex rounded-xl border border-white/10 bg-[#090d16] p-0.5 font-mono text-[11px] tabular-nums"
              >
                {(
                  [
                    [
                      "ALL_TECH",
                      actionableOnly ? "All Tech" : "All Stocks",
                      tierCounts.allScoped,
                    ],
                    [
                      "CORE_CYBERSECURITY",
                      "Core Cyber",
                      tierCounts.coreCyber,
                    ],
                    [
                      "HYBRID_IT_CYBER",
                      "Hybrid IT+Cyber",
                      tierCounts.hybridIt,
                    ],
                  ] as const
                ).map(([key, label, count]) => {
                  const active = tierFilter === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setTierFilter(key)}
                      className={`min-h-[32px] rounded-lg px-2.5 py-1 transition whitespace-nowrap ${
                        active
                          ? key === "CORE_CYBERSECURITY"
                            ? "bg-cyan-500/20 font-semibold text-cyan-200 ring-1 ring-cyan-400/40"
                            : key === "HYBRID_IT_CYBER"
                              ? "bg-indigo-500/20 font-semibold text-indigo-200 ring-1 ring-indigo-400/40"
                              : "bg-white/12 font-semibold text-slate-100"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {label}{" "}
                      <span className="text-[10px] opacity-75">({count})</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Mobile Sticky Section Switcher (< lg, 44px+ touch targets) */}
        <nav
          aria-label="Dashboard sections"
          className="border-t border-white/[0.07] bg-[#090d16]/90 lg:hidden"
        >
          <div className="no-scrollbar mx-auto flex max-w-[1440px] items-center gap-1 overflow-x-auto px-2.5 py-1">
            {SECTIONS.map((sec) => {
              const isActive = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  type="button"
                  onClick={() => jumpToSection(sec.id)}
                  className={`min-h-[44px] shrink-0 rounded-lg px-3.5 py-2 font-mono text-xs font-medium whitespace-nowrap transition ${
                    isActive
                      ? "border border-emerald-400/35 bg-emerald-500/15 text-emerald-200"
                      : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-200"
                  }`}
                >
                  {sec.label}
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-3.5 py-5 sm:px-6">
        {error ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-400/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            <span>Refresh error: {error}</span>
            <button
              type="button"
              onClick={() => void refreshData()}
              className="shrink-0 font-mono underline"
            >
              Retry
            </button>
          </div>
        ) : null}

        {/* Top Regime Strip */}
        <RegimeStrip regime={data.regime} />

        {/* Panel 1: Bullish vs. Bearish / Loss Risk Catalysts */}
        <CatalystSplitPanel
          catalysts={data.catalysts}
          highlightedCatalystId={highlightedCatalystId}
          onSelectTicker={handleSelectTicker}
        />

        {/* Panel 2: Next Trading Day Top Gainers Watchlist */}
        <TopGainersTable
          topGainers={data.topGainers}
          actionableOnly={actionableOnly}
          tierFilter={tierFilter}
          onSelectCatalyst={handleSelectCatalyst}
          onSelectTicker={handleSelectTicker}
        />

        {/* Panel 3: Intraday Range Stock Cards */}
        <IntradayBoundsGrid
          intradayBounds={data.intradayBounds}
          actionableOnly={actionableOnly}
          tierFilter={tierFilter}
          onShowAllStocks={() => {
            setActionableOnly(false);
            setTierFilter("ALL_TECH");
          }}
          searchQuery={tickerSearch}
          onSearchChange={setTickerSearch}
        />

        {/* Panel 4: Trading Horizon Split View */}
        <HorizonSplitPanel
          horizonPicks={data.horizonPicks}
          actionableOnly={actionableOnly}
          tierFilter={tierFilter}
          onSelectTicker={handleSelectTicker}
        />

        {/* Panel 5: Upper Circuit & Pre-Open Bid Analyzer */}
        <UpperCircuitPanel
          upperCircuit={data.upperCircuit}
          actionableOnly={actionableOnly}
          tierFilter={tierFilter}
          onSelectTicker={handleSelectTicker}
        />

        {/* Panel 6: Live Intraday Candlestick Pattern Scanner */}
        <LiveCandlestickPanel
          initialData={data.liveCandlesticks}
          actionableOnly={actionableOnly}
          tierFilter={tierFilter}
          onSelectTicker={handleSelectTicker}
        />

        <footer className="border-t border-white/10 pt-4 pb-6 text-center font-mono text-[10px] text-slate-500 tabular-nums">
          NSE-Pulse AI &middot; Session {data.regime.trade_date} &middot; Strict
          08:45 IST (03:15 UTC) zero-look-ahead cutoff &middot; Walk-forward
          calibrated LightGBM quantile bounds &middot; Research terminal only.
        </footer>
      </main>
    </div>
  );
}
