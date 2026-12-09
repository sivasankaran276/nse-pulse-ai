"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import {
  fetchDashboardData,
  getApiBaseUrl,
  type DashboardPayload,
} from "@/lib/api";
import { CatalystSplitPanel } from "./CatalystSplitPanel";
import { HorizonSplitPanel } from "./HorizonSplitPanel";
import { IntradayBoundsGrid } from "./IntradayBoundsGrid";
import { RegimeStrip } from "./RegimeStrip";
import { TopGainersTable } from "./TopGainersTable";

export function TerminalDashboard() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tickerSearch, setTickerSearch] = useState("");
  const [highlightedCatalystId, setHighlightedCatalystId] = useState<
    string | null
  >(null);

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
          : "Unable to load data from NSE-Pulse FastAPI backend."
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
              : "Unable to load data from NSE-Pulse FastAPI backend."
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

  const handleSelectTicker = useCallback((ticker: string) => {
    setTickerSearch(ticker);
    const el = document.getElementById("intraday-bounds-panel");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  const handleSelectCatalyst = useCallback((catalystId: string) => {
    setHighlightedCatalystId(catalystId);
    const el = document.getElementById(`catalyst-${catalystId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, []);

  if (loading && !data) {
    return (
      <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-6 sm:px-6">
        <div className="h-44 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60" />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="h-72 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60" />
          <div className="h-72 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60" />
        </div>
        <div className="h-80 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60" />
      </main>
    );
  }

  if (error && !data) {
    return (
      <main className="mx-auto flex min-h-screen w-full max-w-2xl items-center justify-center px-4">
        <div className="w-full rounded-xl border border-rose-500/35 bg-slate-900/90 p-6 shadow-xl">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div>
              <h1 className="text-base font-semibold text-slate-100">
                API Data Source Unavailable
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">
                {error}
              </p>
              <p className="mt-3 rounded border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-[11px] text-slate-400">
                API Base: {getApiBaseUrl() || "Same-origin Next.js (/api/*)"}
                <br />
                Configure DATABASE_URL for Neon serverless reads or set
                NEXT_PUBLIC_API_URL=http://localhost:8000 for FastAPI.
              </p>
              <button
                type="button"
                onClick={() => void refreshData()}
                className="mt-4 inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 font-mono text-xs text-emerald-200 hover:bg-emerald-500/25"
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

  return (
    <main className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 py-5 sm:px-6">
      {error ? (
        <div className="flex items-center justify-between rounded-lg border border-rose-500/35 bg-rose-950/30 px-3 py-2 text-xs text-rose-200">
          <span>Refresh error: {error}</span>
          <button
            type="button"
            onClick={() => void refreshData()}
            className="font-mono underline"
          >
            Retry
          </button>
        </div>
      ) : null}

      {/* Top Regime Strip */}
      <RegimeStrip
        regime={data.regime}
        modelVersion={data.topGainers.model_version}
        onRefresh={() => void refreshData()}
        refreshing={refreshing}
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
        onSelectCatalyst={handleSelectCatalyst}
        onSelectTicker={handleSelectTicker}
      />

      {/* Panel 3: Intraday Range Stock Cards */}
      <IntradayBoundsGrid
        intradayBounds={data.intradayBounds}
        searchQuery={tickerSearch}
        onSearchChange={setTickerSearch}
      />

      {/* Panel 4: Trading Horizon Split View */}
      <HorizonSplitPanel
        horizonPicks={data.horizonPicks}
        onSelectTicker={handleSelectTicker}
      />

      <footer className="border-t border-slate-800/80 pt-3 pb-4 text-center font-mono text-[10px] text-slate-500">
        NSE-Pulse AI &middot; Strict 08:45 IST (03:15 UTC) zero-look-ahead
        feature cutoff &middot; Walk-forward calibrated LightGBM quantile bounds
        &middot; Research &amp; informational terminal only.
      </footer>
    </main>
  );
}
