"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  Briefcase,
  CandlestickChart,
  Clock,
  Flame,
  Gauge,
  Radio,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import {
  closePaperTrade,
  createPaperTrade,
  fetchDashboardData,
  fetchPaperTrades,
  formatCutoffLabel,
  formatSignedPct,
  getApiBaseUrl,
  isActionableTechUnder500,
  matchesPolicyFilter,
  type CreatePaperTradeInput,
  type DashboardPayload,
  type PaperTrade,
  type PaperTradeStorageMode,
  type TierFilter,
} from "@/lib/api";
import { AccuracyScorecardPanel } from "./AccuracyScorecardPanel";
import { CatalystSplitPanel } from "./CatalystSplitPanel";
import {
  CommandPalette,
  type CommandPaletteMode,
} from "./CommandPalette";
import { HorizonSplitPanel } from "./HorizonSplitPanel";
import { IntradayBoundsGrid } from "./IntradayBoundsGrid";
import { LiveCandlestickPanel } from "./LiveCandlestickPanel";
import { PaperPortfolioPanel } from "./PaperPortfolioPanel";
import { RegimeStrip } from "./RegimeStrip";
import { StockDeepDiveDrawer } from "./StockDeepDiveDrawer";
import { TopGainersTable } from "./TopGainersTable";
import { UpperCircuitPanel } from "./UpperCircuitPanel";

const PAPER_TRADES_STORAGE_KEY = "nse_pulse_paper_trades_v1";

function readLocalPaperTrades(): PaperTrade[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PAPER_TRADES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as PaperTrade[]) : [];
  } catch {
    return [];
  }
}

function writeLocalPaperTrades(trades: PaperTrade[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      PAPER_TRADES_STORAGE_KEY,
      JSON.stringify(trades)
    );
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

const OBSERVED_SECTION_IDS = [
  "section-overview",
  "section-portfolio",
  "section-catalysts",
  "section-gainers",
  "section-ranges",
  "section-horizon",
  "section-upper-circuit",
  "section-candlesticks",
] as const;

type ObservedSectionId = (typeof OBSERVED_SECTION_IDS)[number];

const MOBILE_DOCK_ITEMS = [
  { id: "section-overview", label: "Overview", icon: Radio },
  { id: "section-portfolio", label: "Portfolio", icon: Briefcase },
  { id: "section-gainers", label: "Gainers", icon: Flame },
  { id: "section-upper-circuit", label: "Circuit", icon: Gauge },
  { id: "section-candlesticks", label: "Candles", icon: CandlestickChart },
] as const;

type DockSectionId = (typeof MOBILE_DOCK_ITEMS)[number]["id"];

function DashboardSkeleton() {
  return (
    <div className="min-h-screen w-full overflow-x-hidden pb-24 md:pb-8">
      {/* Frosted Command Bar Skeleton */}
      <div className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#060912]/80 backdrop-blur-2xl">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="skeleton-shimmer h-8 w-8 rounded-lg border border-white/[0.07]" />
            <div className="space-y-1.5">
              <div className="skeleton-shimmer h-3.5 w-32 rounded-md" />
              <div className="skeleton-shimmer hidden h-2.5 w-48 rounded-md md:block" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="skeleton-shimmer h-7 w-32 rounded-lg border border-[#10b981]/20" />
            <div className="skeleton-shimmer hidden h-7 w-40 rounded-lg border border-white/[0.06] md:block" />
            <div className="skeleton-shimmer h-8 w-20 rounded-lg border border-white/[0.07]" />
          </div>
        </div>
        <div className="border-t border-white/[0.05] bg-[#060912]/65">
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-4 py-2 sm:px-6">
            <div className="skeleton-shimmer h-8 w-56 rounded-xl border border-white/[0.07]" />
            <div className="skeleton-shimmer h-8 w-64 rounded-xl border border-white/[0.07]" />
          </div>
        </div>
      </div>

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-3.5 py-5 sm:px-6">
        {/* 4-Card KPI Hero Strip Skeleton */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="rounded-2xl border border-white/[0.07] bg-[#0d1322]/80 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl"
            >
              <div className="flex items-center justify-between">
                <div className="skeleton-shimmer h-3 w-24 rounded" />
                <div className="skeleton-shimmer h-7 w-7 rounded-lg" />
              </div>
              <div className="skeleton-shimmer mt-3 h-7 w-20 rounded-md" />
              <div className="skeleton-shimmer mt-2.5 h-3 w-32 rounded" />
            </div>
          ))}
        </div>

        {/* Regime Strip Skeleton */}
        <div className="rounded-2xl border border-white/[0.07] bg-[#0d1322]/80 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl">
          <div className="mb-4 flex items-center justify-between border-b border-white/[0.06] pb-3">
            <div className="space-y-1.5">
              <div className="skeleton-shimmer h-4 w-48 rounded" />
              <div className="skeleton-shimmer h-3 w-64 rounded" />
            </div>
            <div className="skeleton-shimmer h-6 w-24 rounded-md" />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:col-span-7">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="skeleton-shimmer h-16 rounded-xl border border-white/[0.06]"
                />
              ))}
            </div>
            <div className="skeleton-shimmer h-52 rounded-xl border border-white/[0.06] lg:col-span-5" />
          </div>
        </div>

        {/* Catalysts Split Skeleton */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="skeleton-shimmer h-64 rounded-2xl border border-white/[0.07] bg-[#0d1322]/80" />
          <div className="skeleton-shimmer h-64 rounded-2xl border border-white/[0.07] bg-[#0d1322]/80" />
        </div>

        {/* Watchlist + Range Cards Skeleton */}
        <div className="skeleton-shimmer h-72 rounded-2xl border border-white/[0.07] bg-[#0d1322]/80" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="skeleton-shimmer h-44 rounded-xl border border-white/[0.07] bg-[#0d1322]/80"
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
    useState<ObservedSectionId>("section-overview");
  const [actionableOnly, setActionableOnly] = useState(true);
  const [tierFilter, setTierFilter] = useState<TierFilter>("ALL_TECH");
  const [selectedTicker, setSelectedTicker] = useState<string | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandPaletteMode, setCommandPaletteMode] =
    useState<CommandPaletteMode>("search");
  const [paperTrades, setPaperTrades] = useState<PaperTrade[]>([]);
  const [paperTradesLoading, setPaperTradesLoading] = useState(true);
  const [paperStorageMode, setPaperStorageMode] =
    useState<PaperTradeStorageMode>("local_fallback");

  const openCommandPalette = useCallback((mode: CommandPaletteMode = "search") => {
    setCommandPaletteMode(mode);
    setCommandPaletteOpen(true);
  }, []);

  // Global Ctrl+K / Cmd+K shortcut to toggle Command Palette
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((prev) => {
          if (!prev) {
            setCommandPaletteMode("search");
          }
          return !prev;
        });
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, []);

  // Load paper trades (Neon PostgreSQL with graceful localStorage fallback)
  useEffect(() => {
    let cancelled = false;

    async function loadPaperLedger() {
      try {
        const res = await fetchPaperTrades();
        if (cancelled) return;
        setPaperStorageMode(res.storage);
        if (res.fallback) {
          setPaperTrades(readLocalPaperTrades());
        } else {
          setPaperTrades(res.trades);
        }
      } catch {
        if (!cancelled) {
          setPaperStorageMode("local_fallback");
          setPaperTrades(readLocalPaperTrades());
        }
      } finally {
        if (!cancelled) {
          setPaperTradesLoading(false);
        }
      }
    }

    void loadPaperLedger();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleTrackPaperTrade = useCallback(
    async (
      input: CreatePaperTradeInput
    ): Promise<{ ok: boolean; error?: string; storage?: string }> => {
      try {
        const res = await createPaperTrade(input);
        setPaperStorageMode(res.storage);
        if (res.trade) {
          const createdTrade = res.trade;
          setPaperTrades((prev) => {
            const next = [createdTrade, ...prev];
            if (res.fallback) {
              writeLocalPaperTrades(next);
            }
            return next;
          });
        }
        return { ok: true, storage: res.storage };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : "Failed to record paper trade.",
        };
      }
    },
    []
  );

  const handleClosePaperTrade = useCallback(
    async (trade: PaperTrade, exitPrice: number) => {
      const closedIso = new Date().toISOString();
      const roundedExit = Number(exitPrice.toFixed(2));
      try {
        const res = await closePaperTrade({
          id: trade.id,
          exit_price: roundedExit,
        });
        setPaperStorageMode(res.storage);
        setPaperTrades((prev) => {
          const next = prev.map((item) => {
            if (item.id !== trade.id) return item;
            if (res.trade) return res.trade;
            return {
              ...item,
              status: "CLOSED" as const,
              exit_price: roundedExit,
              closed_utc: closedIso,
            };
          });
          if (res.fallback) {
            writeLocalPaperTrades(next);
          }
          return next;
        });
      } catch {
        // Fallback close locally if request failed
        setPaperTrades((prev) => {
          const next = prev.map((item) =>
            item.id === trade.id
              ? {
                  ...item,
                  status: "CLOSED" as const,
                  exit_price: roundedExit,
                  closed_utc: closedIso,
                }
              : item
          );
          writeLocalPaperTrades(next);
          return next;
        });
      }
    },
    []
  );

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

  // Track visible panel on scroll for the mobile frosted-glass bottom dock
  useEffect(() => {
    if (!data) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible[0]?.target.id) {
          setActiveSection(visible[0].target.id as ObservedSectionId);
        }
      },
      { rootMargin: "-120px 0px -50% 0px", threshold: [0.1, 0.35, 0.6] }
    );

    for (const id of OBSERVED_SECTION_IDS) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [data]);

  const jumpToSection = useCallback((id: ObservedSectionId) => {
    setActiveSection(id);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  const handleSelectTicker = useCallback((ticker: string) => {
    setSelectedTicker(ticker);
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

  const ltpByTicker = useMemo<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    if (!data) return map;
    for (const item of data.upperCircuit.items) {
      map[item.nse_ticker.toUpperCase()] = item.last_price;
    }
    for (const item of data.topGainers.items) {
      map[item.nse_ticker.toUpperCase()] = item.last_price;
    }
    for (const item of data.intradayBounds.items) {
      map[item.nse_ticker.toUpperCase()] = item.last_price;
    }
    for (const sig of data.liveCandlesticks.signals) {
      map[sig.nse_ticker.toUpperCase()] = sig.last_price;
    }
    return map;
  }, [data]);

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

  const kpiMetrics = useMemo(() => {
    if (!data) return null;

    // 1. Actionable Tech < ₹500 Picks (BUY / SELL split)
    const actionableUniverse = data.intradayBounds.items.filter(
      (item) =>
        isActionableTechUnder500(item) &&
        matchesPolicyFilter(item, true, tierFilter)
    );
    const buyCount = actionableUniverse.filter(
      (i) => i.trade_suggestion === "BUY"
    ).length;
    const sellCount = actionableUniverse.filter(
      (i) => i.trade_suggestion === "SELL"
    ).length;

    // 2. Top Active Sector + RS_20d
    const activeRegimes = data.regime.regimes.filter(
      (r) => r.momentum_status === "ACTIVE" || r.momentum_status === "LEADING"
    );
    const sortedRegimes = [
      ...(activeRegimes.length > 0 ? activeRegimes : data.regime.regimes),
    ].sort((a, b) => b.rs_20d - a.rs_20d);
    const topSector = sortedRegimes[0] ?? null;

    // 3. Near Upper Circuit alerts (respecting active policy filter)
    const circuitPool = data.upperCircuit.items.filter((i) =>
      matchesPolicyFilter(i, actionableOnly, tierFilter)
    );
    const nearUcItems = circuitPool
      .filter((i) => i.near_upper_circuit)
      .sort(
        (a, b) =>
          a.distance_to_upper_circuit_pct - b.distance_to_upper_circuit_pct
      );
    const closestCircuit =
      nearUcItems[0] ??
      [...circuitPool].sort(
        (a, b) =>
          a.distance_to_upper_circuit_pct - b.distance_to_upper_circuit_pct
      )[0] ??
      null;

    // 4. Live Candlestick Signals detected (respecting active policy filter)
    const candlePool = data.liveCandlesticks.signals.filter((s) =>
      matchesPolicyFilter(s, actionableOnly, tierFilter)
    );
    const bullCandles = candlePool.filter(
      (s) => s.pattern_bias === "BULLISH"
    ).length;
    const bearCandles = candlePool.filter(
      (s) => s.pattern_bias === "BEARISH"
    ).length;
    const tf5m = candlePool.filter((s) => s.timeframe === "5m").length;
    const tf15m = candlePool.filter((s) => s.timeframe === "15m").length;

    return {
      actionableTotal: actionableUniverse.length,
      buyCount,
      sellCount,
      activeSectorCount: activeRegimes.length,
      topSector,
      nearUcCount: nearUcItems.length,
      closestCircuit,
      candleTotal: candlePool.length,
      bullCandles,
      bearCandles,
      tf5m,
      tf15m,
    };
  }, [data, actionableOnly, tierFilter]);

  if (loading && !data) {
    return <DashboardSkeleton />;
  }

  if (error && !data) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-2xl items-center justify-center px-4">
        <div className="w-full rounded-2xl border border-[#f43f5e]/35 bg-[#0d1322]/90 p-6 shadow-[0_20px_60px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#f43f5e]" />
            <div>
              <h1 className="text-base font-semibold text-slate-100">
                API Data Source Unavailable
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">
                {error}
              </p>
              <p className="mt-3 rounded-xl border border-white/[0.07] bg-[#060912] px-3 py-2.5 font-mono text-[11px] text-slate-400">
                API Base: {getApiBaseUrl() || "Same-origin Next.js (/api/*)"}
                <br />
                Configure DATABASE_URL for Neon serverless reads or set
                NEXT_PUBLIC_API_URL=http://localhost:8000 for FastAPI.
              </p>
              <button
                type="button"
                onClick={() => void refreshData()}
                className="mt-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#10b981]/45 bg-[#10b981]/15 px-4 py-2 font-mono text-xs text-emerald-200 transition-all duration-200 hover:bg-[#10b981]/25"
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

  if (!data || !kpiMetrics) return null;

  const { utcLabel, istLabel } = formatCutoffLabel(
    data.regime.feature_cutoff_utc
  );

  const activeDockId: DockSectionId =
    activeSection === "section-catalysts"
      ? "section-overview"
      : activeSection === "section-ranges" || activeSection === "section-horizon"
        ? "section-gainers"
        : activeSection;

  return (
    <div className="min-h-screen w-full overflow-x-hidden pb-24 md:pb-8">
      {/* Frosted Command Bar */}
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#060912]/80 backdrop-blur-2xl">
        {/* Primary Command Strip */}
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-3.5 py-2.5 sm:px-6">
          {/* Brand Wordmark */}
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#38bdf8]/35 bg-gradient-to-br from-[#38bdf8]/20 via-[#0d1322] to-[#10b981]/15 text-[#38bdf8] shadow-[0_0_20px_rgba(56,189,248,0.18),inset_0_1px_0_rgba(255,255,255,0.12)]">
              <Activity className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-bold tracking-tight text-slate-50 sm:text-[15px]">
                  NSE-Pulse{" "}
                  <span className="bg-gradient-to-r from-[#38bdf8] to-[#10b981] bg-clip-text text-transparent">
                    AI
                  </span>
                </h1>
                <span className="hidden rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-slate-300 sm:inline">
                  {data.topGainers.model_version}
                </span>
              </div>
              <p className="hidden text-[11px] text-slate-400 md:block">
                Cross-Market Quant Terminal &middot; US-to-NSE Catalyst Engine
              </p>
            </div>
          </div>

          {/* Prominent Ctrl+K Search & Ask AI Pill (Desktop & Mobile) */}
          <button
            type="button"
            onClick={() => openCommandPalette("search")}
            aria-label="Search tickers or Ask NSE-Pulse AI (Ctrl+K)"
            className="group mx-1 flex min-h-[36px] flex-1 max-w-md items-center justify-between gap-2 rounded-xl border border-white/[0.1] bg-[#0d1322]/90 px-3 py-1.5 text-left transition-all duration-200 hover:border-[#38bdf8]/45 hover:bg-[#0d1322] hover:shadow-[0_0_20px_rgba(56,189,248,0.14)]"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Search className="h-3.5 w-3.5 shrink-0 text-[#38bdf8]" />
              <span className="truncate text-xs text-slate-400 group-hover:text-slate-200">
                <span className="hidden sm:inline">
                  Search 35 tickers or Ask NSE-Pulse AI...
                </span>
                <span className="sm:hidden">Search / Ask AI...</span>
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1">
              <Sparkles className="h-3 w-3 text-[#38bdf8]/80 sm:hidden" />
              <kbd className="hidden rounded-md border border-white/[0.12] bg-[#060912] px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-300 sm:inline-block">
                Ctrl K
              </kbd>
            </span>
          </button>

          {/* Right Status & Action Cluster */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Live Pulsing Dot — Strict 08:45 IST Cutoff */}
            <div
              title={`Zero-look-ahead feature cutoff: ${istLabel} (${utcLabel})`}
              className="inline-flex items-center gap-2 rounded-lg border border-[#10b981]/35 bg-[#10b981]/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300 shadow-[0_0_16px_rgba(16,185,129,0.12)] tabular-nums"
            >
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#10b981] opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#10b981]" />
              </span>
              <span className="font-medium">{istLabel} Cutoff</span>
              <span className="hidden text-emerald-300/60 sm:inline">
                ({utcLabel})
              </span>
            </div>

            {/* Session Date & Market Session Tag */}
            <div className="hidden items-center gap-1.5 rounded-lg border border-white/[0.07] bg-white/[0.03] px-2.5 py-1 font-mono text-[11px] text-slate-300 tabular-nums md:inline-flex">
              <Clock className="h-3.5 w-3.5 text-slate-500" />
              <span>{data.regime.trade_date}</span>
              <span className="text-slate-600">|</span>
              <span className="text-[#38bdf8]">
                {data.regime.market_session_tag.replaceAll("_", " ")}
              </span>
            </div>

            {/* Refresh Button */}
            <button
              type="button"
              onClick={() => void refreshData()}
              disabled={refreshing}
              aria-label="Refresh terminal data"
              className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 font-mono text-xs text-slate-200 transition-all duration-200 hover:border-white/[0.16] hover:bg-white/[0.08] disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-[#38bdf8]" : ""}`}
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>

        {/* Policy & Tier Command Controls Row */}
        <div className="border-t border-white/[0.05] bg-[#080c17]/75">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-3.5 py-2 sm:px-6">
            {/* Tech < ₹500 Segmented Switch */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div
                role="group"
                aria-label="Actionable Tech under ₹500 filter"
                className="inline-flex rounded-xl border border-white/[0.08] bg-[#060912]/90 p-0.5 font-mono text-[11px] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] tabular-nums"
              >
                <button
                  type="button"
                  aria-pressed={actionableOnly}
                  onClick={() => setActionableOnly(true)}
                  className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 font-semibold transition-all duration-200 whitespace-nowrap ${
                    actionableOnly
                      ? "bg-[#10b981]/18 text-emerald-200 ring-1 ring-[#10b981]/45 shadow-[0_0_14px_rgba(16,185,129,0.18)]"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-[#10b981]" />
                  <span>Tech &lt; ₹500</span>
                  <span className="rounded bg-black/35 px-1.5 py-0.5 text-[10px] text-emerald-300">
                    {tierCounts.actionable}
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={!actionableOnly}
                  onClick={() => setActionableOnly(false)}
                  className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 py-1 transition-all duration-200 whitespace-nowrap ${
                    !actionableOnly
                      ? "bg-white/[0.1] font-semibold text-slate-100 ring-1 ring-white/[0.15]"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <span>All Tracked</span>
                  <span className="rounded bg-black/30 px-1.5 py-0.5 text-[10px] opacity-80">
                    {tierCounts.total}
                  </span>
                </button>
              </div>

              {!actionableOnly ? (
                <span className="hidden font-mono text-[10px] text-slate-500 xl:inline">
                  &ge; ₹500 &amp; Non-Tech locked to Monitor Only (0 BUY/SELL
                  CTA)
                </span>
              ) : null}
            </div>

            {/* Core Cyber / Hybrid IT+Cyber Tier Pills */}
            <div
              role="group"
              aria-label="Tech tier filter"
              className="no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto font-mono text-[11px] tabular-nums"
            >
              {(
                [
                  {
                    key: "ALL_TECH" as const,
                    label: actionableOnly ? "All Tech" : "All Tiers",
                    count: tierCounts.allScoped,
                  },
                  {
                    key: "CORE_CYBERSECURITY" as const,
                    label: "Core Cyber",
                    count: tierCounts.coreCyber,
                  },
                  {
                    key: "HYBRID_IT_CYBER" as const,
                    label: "Hybrid IT+Cyber",
                    count: tierCounts.hybridIt,
                  },
                ] as const
              ).map((pill) => {
                const active = tierFilter === pill.key;
                const isCore = pill.key === "CORE_CYBERSECURITY";
                const isHybrid = pill.key === "HYBRID_IT_CYBER";
                return (
                  <button
                    key={pill.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTierFilter(pill.key)}
                    className={`inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 transition-all duration-200 whitespace-nowrap ${
                      active
                        ? isCore
                          ? "border-[#38bdf8]/50 bg-[#38bdf8]/15 font-semibold text-[#7dd3fc] shadow-[0_0_14px_rgba(56,189,248,0.18)]"
                          : isHybrid
                            ? "border-indigo-400/50 bg-indigo-500/18 font-semibold text-indigo-200 shadow-[0_0_14px_rgba(99,102,241,0.18)]"
                            : "border-white/[0.18] bg-white/[0.1] font-semibold text-slate-100"
                        : "border-white/[0.07] bg-white/[0.025] text-slate-400 hover:border-white/[0.15] hover:text-slate-200"
                    }`}
                  >
                    {isCore ? (
                      <ShieldAlert className="h-3 w-3 text-[#38bdf8]" />
                    ) : isHybrid ? (
                      <Shield className="h-3 w-3 text-indigo-300" />
                    ) : null}
                    <span>{pill.label}</span>
                    <span className="text-[10px] opacity-75">
                      ({pill.count})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-3.5 py-5 sm:px-6">
        {error ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#f43f5e]/35 bg-[#f43f5e]/10 px-3.5 py-2.5 text-xs text-rose-200">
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

        {/* Executive 4-Card KPI Hero Strip (2x2 on phone, 4-col on desktop) */}
        <section
          aria-label="Executive KPI Summary"
          className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4"
        >
          {/* KPI 1: Actionable Tech < ₹500 Picks */}
          <button
            type="button"
            onClick={() => jumpToSection("section-gainers")}
            className="group relative overflow-hidden rounded-2xl border border-white/[0.07] bg-[#0d1322]/80 p-3.5 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl transition-all duration-200 hover:border-white/[0.15] sm:p-4"
          >
            <div className="pointer-events-none absolute -top-10 -right-10 h-24 w-24 rounded-full bg-[#10b981]/10 blur-2xl transition-opacity duration-200 group-hover:opacity-100" />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium tracking-wide text-slate-400">
                Actionable Tech &lt; ₹500
              </span>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#10b981]/30 bg-[#10b981]/12 text-[#10b981]">
                <ShieldCheck className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2 font-mono tabular-nums">
              <span className="text-2xl font-bold tracking-tight text-slate-50 sm:text-[28px]">
                {kpiMetrics.actionableTotal}
              </span>
              <span className="text-[11px] text-slate-500">
                / {tierCounts.total} tracked
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums">
              <span className="inline-flex items-center gap-1 rounded-md border border-[#10b981]/35 bg-[#10b981]/12 px-1.5 py-0.5 font-semibold text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-[#10b981]" />
                {kpiMetrics.buyCount} BUY
              </span>
              <span className="inline-flex items-center gap-1 rounded-md border border-[#f43f5e]/35 bg-[#f43f5e]/12 px-1.5 py-0.5 font-semibold text-rose-300">
                <span className="h-1.5 w-1.5 rounded-full bg-[#f43f5e]" />
                {kpiMetrics.sellCount} SELL
              </span>
            </div>
          </button>

          {/* KPI 2: Top Active Sector + RS_20d */}
          <button
            type="button"
            onClick={() => jumpToSection("section-overview")}
            className="group relative overflow-hidden rounded-2xl border border-white/[0.07] bg-[#0d1322]/80 p-3.5 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl transition-all duration-200 hover:border-white/[0.15] sm:p-4"
          >
            <div className="pointer-events-none absolute -top-10 -right-10 h-24 w-24 rounded-full bg-[#38bdf8]/10 blur-2xl" />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium tracking-wide text-slate-400">
                Top Active Sector
              </span>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#38bdf8]/30 bg-[#38bdf8]/12 text-[#38bdf8]">
                <TrendingUp className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2 font-mono tabular-nums">
              <span
                className={`text-2xl font-bold tracking-tight sm:text-[28px] ${
                  (kpiMetrics.topSector?.rs_20d ?? 0) >= 0
                    ? "text-[#10b981]"
                    : "text-[#f43f5e]"
                }`}
              >
                {kpiMetrics.topSector
                  ? formatSignedPct(kpiMetrics.topSector.rs_20d)
                  : "—"}
              </span>
              <span className="text-[10px] tracking-wider text-slate-500 uppercase">
                RS 20d
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span
                className="truncate text-[11px] font-medium text-slate-300"
                title={kpiMetrics.topSector?.sector_name}
              >
                {kpiMetrics.topSector?.sector_name ?? "No active regime"}
              </span>
              {kpiMetrics.topSector ? (
                <span className="shrink-0 font-mono text-[10px] text-[#38bdf8] tabular-nums">
                  ADX {kpiMetrics.topSector.adx_14.toFixed(1)}
                </span>
              ) : null}
            </div>
          </button>

          {/* KPI 3: Near Upper Circuit Alerts */}
          <button
            type="button"
            onClick={() => jumpToSection("section-upper-circuit")}
            className={`group relative overflow-hidden rounded-2xl border p-3.5 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl transition-all duration-200 sm:p-4 ${
              kpiMetrics.nearUcCount > 0
                ? "border-[#f59e0b]/35 bg-gradient-to-br from-[#f59e0b]/[0.08] via-[#0d1322]/85 to-[#0d1322]/80 hover:border-[#f59e0b]/55"
                : "border-white/[0.07] bg-[#0d1322]/80 hover:border-white/[0.15]"
            }`}
          >
            <div className="pointer-events-none absolute -top-10 -right-10 h-24 w-24 rounded-full bg-[#f59e0b]/12 blur-2xl" />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium tracking-wide text-slate-400">
                Near Upper Circuit
              </span>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#f59e0b]/35 bg-[#f59e0b]/12 text-[#f59e0b]">
                <Flame className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2 font-mono tabular-nums">
              <span
                className={`text-2xl font-bold tracking-tight sm:text-[28px] ${
                  kpiMetrics.nearUcCount > 0
                    ? "text-[#f59e0b]"
                    : "text-slate-200"
                }`}
              >
                {kpiMetrics.nearUcCount}
              </span>
              <span className="text-[11px] text-slate-500">
                within 2.5% UC
              </span>
            </div>
            <div className="mt-2 flex items-center justify-between gap-1.5 font-mono text-[10px] tabular-nums">
              {kpiMetrics.closestCircuit ? (
                <>
                  <span className="truncate font-semibold text-slate-200">
                    {kpiMetrics.closestCircuit.nse_ticker}
                  </span>
                  <span className="shrink-0 text-amber-300/90">
                    {kpiMetrics.closestCircuit.distance_to_upper_circuit_pct.toFixed(
                      2
                    )}
                    % away
                  </span>
                </>
              ) : (
                <span className="text-slate-500">No equities in filter</span>
              )}
            </div>
          </button>

          {/* KPI 4: Live Candlestick Signals Detected */}
          <button
            type="button"
            onClick={() => jumpToSection("section-candlesticks")}
            className="group relative overflow-hidden rounded-2xl border border-white/[0.07] bg-[#0d1322]/80 p-3.5 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl transition-all duration-200 hover:border-white/[0.15] sm:p-4"
          >
            <div className="pointer-events-none absolute -top-10 -right-10 h-24 w-24 rounded-full bg-indigo-500/12 blur-2xl" />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium tracking-wide text-slate-400">
                Candlestick Signals
              </span>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-indigo-400/35 bg-indigo-500/14 text-indigo-300">
                <CandlestickChart className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="mt-2.5 flex items-baseline gap-2 font-mono tabular-nums">
              <span className="text-2xl font-bold tracking-tight text-slate-50 sm:text-[28px]">
                {kpiMetrics.candleTotal}
              </span>
              <span className="text-[10px] text-slate-500">
                5m:{kpiMetrics.tf5m} &middot; 15m:{kpiMetrics.tf15m}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[10px] tabular-nums">
              <span className="text-emerald-300">
                {kpiMetrics.bullCandles} Bullish
              </span>
              <span className="text-slate-600">&middot;</span>
              <span className="text-rose-300">
                {kpiMetrics.bearCandles} Bearish
              </span>
            </div>
          </button>
        </section>

        {/* Top Regime Strip */}
        <RegimeStrip regime={data.regime} />

        {/* Phase 10: Verified Model Receipts (Rolling 30-Day Walk-Forward Scorecard) */}
        <AccuracyScorecardPanel
          scorecard={data.accuracyScorecard}
          trackedUniverseCount={tierCounts.total}
          onSelectTicker={handleSelectTicker}
        />

        {/* Phase 11: One-Click Paper Portfolio Tracker (Neon + localStorage Fallback) */}
        <PaperPortfolioPanel
          trades={paperTrades}
          storageMode={paperStorageMode}
          loading={paperTradesLoading}
          ltpByTicker={ltpByTicker}
          onCloseTrade={handleClosePaperTrade}
          onSelectTicker={handleSelectTicker}
        />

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
          onSelectTicker={handleSelectTicker}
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

        <footer className="border-t border-white/[0.07] pt-4 pb-6 text-center font-mono text-[10px] text-slate-500 tabular-nums">
          NSE-Pulse AI &middot; Session {data.regime.trade_date} &middot; Strict
          08:45 IST (03:15 UTC) zero-look-ahead cutoff &middot; Walk-forward
          calibrated LightGBM quantile bounds &middot; Research terminal only.
        </footer>
      </main>

      {/* Phase 10 + 11: Flagship Stock Deep-Dive Slide-Over Drawer with Track Paper Trade CTA */}
      <StockDeepDiveDrawer
        ticker={selectedTicker}
        data={data}
        onClose={() => setSelectedTicker(null)}
        onTrackPaperTrade={handleTrackPaperTrade}
      />

      {/* Phase 11: Ctrl+K Obsidian-Glass Command Palette & Grounded Ask NSE-Pulse AI */}
      {commandPaletteOpen ? (
        <CommandPalette
          initialMode={commandPaletteMode}
          data={data}
          onClose={() => setCommandPaletteOpen(false)}
          onSelectTicker={handleSelectTicker}
        />
      ) : null}

      {/* Mobile Native-Feel Frosted-Glass Bottom Navigation Dock (< md, 44px+ touch targets) */}
      <nav
        aria-label="Mobile section navigation"
        className="fixed inset-x-0 bottom-0 z-50 border-t border-white/[0.08] bg-[#060912]/88 pb-[env(safe-area-inset-bottom)] shadow-[0_-12px_36px_rgba(0,0,0,0.65)] backdrop-blur-2xl md:hidden"
      >
        <div className="mx-auto grid max-w-lg grid-cols-6 px-1 py-1">
          {MOBILE_DOCK_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeDockId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => jumpToSection(item.id)}
                aria-current={isActive ? "page" : undefined}
                className={`relative flex min-h-[50px] min-w-[44px] flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 transition-all duration-200 ${
                  isActive
                    ? "bg-[#38bdf8]/12 text-[#38bdf8]"
                    : "text-slate-400 hover:text-slate-200 active:scale-95"
                }`}
              >
                {isActive ? (
                  <span className="absolute top-0 left-1/2 h-0.5 w-6 -translate-x-1/2 rounded-full bg-[#38bdf8] shadow-[0_0_8px_rgba(56,189,248,0.9)]" />
                ) : null}
                <Icon
                  className={`h-4 w-4 ${
                    isActive
                      ? "drop-shadow-[0_0_8px_rgba(56,189,248,0.65)]"
                      : ""
                  }`}
                />
                <span className="font-mono text-[9px] font-medium tracking-tight">
                  {item.label}
                </span>
              </button>
            );
          })}
          {/* Mobile Bar Trigger for CommandPalette / Ask NSE-Pulse AI */}
          <button
            type="button"
            onClick={() => openCommandPalette("ask")}
            aria-label="Open Ask NSE-Pulse AI and ticker search"
            className="relative flex min-h-[50px] min-w-[44px] flex-col items-center justify-center gap-1 rounded-xl bg-[#38bdf8]/10 px-1 py-1.5 text-[#7dd3fc] transition-all duration-200 hover:bg-[#38bdf8]/20 active:scale-95"
          >
            <Sparkles className="h-4 w-4 drop-shadow-[0_0_8px_rgba(56,189,248,0.65)]" />
            <span className="font-mono text-[9px] font-semibold tracking-tight">
              Ask AI
            </span>
          </button>
        </div>
      </nav>
    </div>
  );
}
