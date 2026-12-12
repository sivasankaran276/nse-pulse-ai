"use client";

import { useMemo, useState } from "react";
import {
  Briefcase,
  CheckCircle2,
  Database,
  HardDrive,
  Loader2,
  TrendingDown,
  TrendingUp,
  Trophy,
} from "lucide-react";
import {
  formatInr,
  formatIstTime,
  type PaperTrade,
  type PaperTradeStorageMode,
} from "@/lib/api";
import { TechTierBadge } from "./badges";

interface PaperPortfolioPanelProps {
  trades: PaperTrade[];
  storageMode: PaperTradeStorageMode;
  loading: boolean;
  ltpByTicker: Record<string, number>;
  onCloseTrade: (trade: PaperTrade, exitPrice: number) => Promise<void>;
  onSelectTicker: (ticker: string) => void;
}

function computePnl(trade: PaperTrade, markPrice: number): number {
  const diff =
    trade.side === "BUY"
      ? markPrice - trade.entry_price
      : trade.entry_price - markPrice;
  return diff * trade.quantity;
}

function computeReturnPct(trade: PaperTrade, markPrice: number): number {
  if (trade.entry_price <= 0) return 0;
  const diff =
    trade.side === "BUY"
      ? markPrice - trade.entry_price
      : trade.entry_price - markPrice;
  return (diff / trade.entry_price) * 100;
}

export function PaperPortfolioPanel({
  trades,
  storageMode,
  loading,
  ltpByTicker,
  onCloseTrade,
  onSelectTicker,
}: PaperPortfolioPanelProps) {
  const [tab, setTab] = useState<"OPEN" | "CLOSED">("OPEN");
  const [closingId, setClosingId] = useState<string | null>(null);

  const metrics = useMemo(() => {
    const openTrades = trades.filter((t) => t.status === "OPEN");
    const closedTrades = trades.filter((t) => t.status === "CLOSED");

    let openCapital = 0;
    let unrealizedPnl = 0;
    for (const t of openTrades) {
      const ltp = ltpByTicker[t.nse_ticker.toUpperCase()] ?? t.entry_price;
      openCapital += t.entry_price * t.quantity;
      unrealizedPnl += computePnl(t, ltp);
    }

    let realizedPnl = 0;
    let wins = 0;
    for (const t of closedTrades) {
      const exit = t.exit_price ?? t.entry_price;
      const pnl = computePnl(t, exit);
      realizedPnl += pnl;
      if (pnl > 0) wins += 1;
    }

    const winRatePct =
      closedTrades.length > 0 ? (wins / closedTrades.length) * 100 : null;
    const unrealizedPct =
      openCapital > 0 ? (unrealizedPnl / openCapital) * 100 : 0;

    return {
      openTrades,
      closedTrades,
      openCapital,
      unrealizedPnl,
      unrealizedPct,
      realizedPnl,
      wins,
      winRatePct,
    };
  }, [trades, ltpByTicker]);

  async function handleCloseClick(trade: PaperTrade) {
    const markLtp =
      ltpByTicker[trade.nse_ticker.toUpperCase()] ?? trade.entry_price;
    setClosingId(trade.id);
    try {
      await onCloseTrade(trade, markLtp);
    } finally {
      setClosingId(null);
    }
  }

  const visibleTrades =
    tab === "OPEN" ? metrics.openTrades : metrics.closedTrades;

  return (
    <section
      id="section-portfolio"
      aria-label="Paper Trading Portfolio"
      className="scroll-mt-32 rounded-2xl border border-white/[0.07] bg-[#0d1322]/80 p-4 shadow-[0_12px_40px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl sm:p-5"
    >
      {/* Header */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.06] pb-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#38bdf8]/35 bg-[#38bdf8]/12 text-[#38bdf8] shadow-[0_0_16px_rgba(56,189,248,0.16)]">
            <Briefcase className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold tracking-tight text-slate-50 sm:text-[15px]">
                Paper Portfolio Tracker
              </h2>
              <span
                title={
                  storageMode === "neon"
                    ? "Synced to Neon PostgreSQL paper_trades ledger"
                    : "Stored locally in browser localStorage (DATABASE_URL fallback)"
                }
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium ${
                  storageMode === "neon"
                    ? "border-[#10b981]/35 bg-[#10b981]/10 text-emerald-300"
                    : "border-white/[0.1] bg-white/[0.04] text-slate-300"
                }`}
              >
                {storageMode === "neon" ? (
                  <Database className="h-3 w-3 text-[#10b981]" />
                ) : (
                  <HardDrive className="h-3 w-3 text-[#38bdf8]" />
                )}
                {storageMode === "neon" ? "Neon Ledger" : "Local Ledger"}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              One-click simulated execution strictly gated to actionable Tech
              &lt; ₹500 picks &middot; Live mark-to-market vs latest LTP
            </p>
          </div>
        </div>

        {/* Open / Closed Filter Tabs */}
        <div
          role="tablist"
          aria-label="Paper trade status filter"
          className="inline-flex rounded-xl border border-white/[0.08] bg-[#060912]/90 p-0.5 font-mono text-[11px] tabular-nums"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "OPEN"}
            onClick={() => setTab("OPEN")}
            className={`min-h-[30px] rounded-lg px-2.5 py-1 transition-all ${
              tab === "OPEN"
                ? "bg-[#38bdf8]/18 font-semibold text-[#7dd3fc] ring-1 ring-[#38bdf8]/40"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Open ({metrics.openTrades.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "CLOSED"}
            onClick={() => setTab("CLOSED")}
            className={`min-h-[30px] rounded-lg px-2.5 py-1 transition-all ${
              tab === "CLOSED"
                ? "bg-white/[0.1] font-semibold text-slate-100 ring-1 ring-white/[0.16]"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            Closed ({metrics.closedTrades.length})
          </button>
        </div>
      </div>

      {/* 4 Compact Portfolio KPI Cards */}
      <div className="mb-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4 font-mono tabular-nums">
        <div className="rounded-xl border border-white/[0.07] bg-[#070b15]/85 p-3">
          <span className="text-[10px] tracking-wider text-slate-400 uppercase">
            Open Positions
          </span>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold text-slate-50">
              {metrics.openTrades.length}
            </span>
            <span className="text-[10px] text-slate-500">
              {formatInr(metrics.openCapital)} deployed
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#070b15]/85 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] tracking-wider text-slate-400 uppercase">
              Unrealized P&amp;L
            </span>
            {metrics.unrealizedPnl >= 0 ? (
              <TrendingUp className="h-3.5 w-3.5 text-[#10b981]" />
            ) : (
              <TrendingDown className="h-3.5 w-3.5 text-[#f43f5e]" />
            )}
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`text-xl font-bold ${
                metrics.unrealizedPnl >= 0
                  ? "text-[#10b981]"
                  : "text-[#f43f5e]"
              }`}
            >
              {metrics.unrealizedPnl >= 0 ? "+" : ""}
              {formatInr(metrics.unrealizedPnl)}
            </span>
            <span
              className={`text-[10px] ${
                metrics.unrealizedPct >= 0
                  ? "text-emerald-300/80"
                  : "text-rose-300/80"
              }`}
            >
              {metrics.unrealizedPct >= 0 ? "+" : ""}
              {metrics.unrealizedPct.toFixed(2)}%
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#070b15]/85 p-3">
          <span className="text-[10px] tracking-wider text-slate-400 uppercase">
            Realized P&amp;L
          </span>
          <div className="mt-1 flex items-baseline gap-2">
            <span
              className={`text-xl font-bold ${
                metrics.realizedPnl >= 0 ? "text-[#10b981]" : "text-[#f43f5e]"
              }`}
            >
              {metrics.realizedPnl >= 0 ? "+" : ""}
              {formatInr(metrics.realizedPnl)}
            </span>
            <span className="text-[10px] text-slate-500">
              {metrics.closedTrades.length} closed
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#070b15]/85 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] tracking-wider text-slate-400 uppercase">
              Win Rate
            </span>
            <Trophy className="h-3.5 w-3.5 text-[#f59e0b]" />
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="text-xl font-bold text-slate-50">
              {metrics.winRatePct !== null
                ? `${metrics.winRatePct.toFixed(1)}%`
                : "—"}
            </span>
            <span className="text-[10px] text-slate-500">
              {metrics.closedTrades.length > 0
                ? `${metrics.wins}/${metrics.closedTrades.length} wins`
                : "No closed trades"}
            </span>
          </div>
        </div>
      </div>

      {/* Positions List */}
      {loading ? (
        <div className="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-[#070b15]/70 px-4 py-6 font-mono text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-[#38bdf8]" />
          Loading paper trading ledger...
        </div>
      ) : visibleTrades.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/[0.1] bg-[#070b15]/60 px-4 py-6 text-center">
          <p className="text-xs font-medium text-slate-300">
            {tab === "OPEN"
              ? "No open paper positions yet."
              : "No closed paper trades yet."}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {tab === "OPEN"
              ? "Click any actionable Tech < ₹500 stock card or press Ctrl+K to open its Deep-Dive Drawer and click Track Paper Trade."
              : "Use the 1-click Close @ LTP button on an open position to lock in realized P&L and track your Win Rate."}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {visibleTrades.map((trade) => {
            const liveLtp =
              ltpByTicker[trade.nse_ticker.toUpperCase()] ?? trade.entry_price;
            const markPrice =
              trade.status === "CLOSED"
                ? (trade.exit_price ?? trade.entry_price)
                : liveLtp;
            const pnl = computePnl(trade, markPrice);
            const retPct = computeReturnPct(trade, markPrice);
            const isProfit = pnl >= 0;
            const isClosing = closingId === trade.id;

            return (
              <div
                key={trade.id}
                className="flex flex-col gap-3 rounded-xl border border-white/[0.07] bg-[#070b15]/90 p-3 transition-colors hover:border-white/[0.14] md:flex-row md:items-center md:justify-between"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectTicker(trade.nse_ticker)}
                      className="font-mono text-xs font-bold text-slate-50 transition-colors hover:text-[#38bdf8]"
                    >
                      {trade.nse_ticker}
                    </button>
                    <span
                      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                        trade.side === "BUY"
                          ? "border-[#10b981]/50 bg-[#10b981]/15 text-emerald-200"
                          : "border-[#f43f5e]/50 bg-[#f43f5e]/15 text-rose-200"
                      }`}
                    >
                      {trade.side}
                    </span>
                    <TechTierBadge tier={trade.tech_tier} />
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {trade.quantity.toLocaleString("en-IN")} sh @{" "}
                      {formatInr(trade.entry_price)}
                    </span>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[10px] text-slate-400 tabular-nums">
                    <span>
                      {trade.status === "OPEN" ? "Live LTP" : "Exit"}:{" "}
                      <strong className="text-slate-200">
                        {formatInr(markPrice)}
                      </strong>
                    </span>
                    {trade.stop_loss !== null ? (
                      <span className="text-rose-300/80">
                        SL {formatInr(trade.stop_loss)}
                      </span>
                    ) : null}
                    {trade.target_price !== null ? (
                      <span className="text-emerald-300/80">
                        Tgt {formatInr(trade.target_price)}
                      </span>
                    ) : null}
                    <span className="text-slate-500">
                      {trade.status === "CLOSED" && trade.closed_utc
                        ? `Closed ${formatIstTime(trade.closed_utc)}`
                        : `Opened ${formatIstTime(trade.opened_utc)}`}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 md:justify-end">
                  <div className="text-left font-mono tabular-nums md:text-right">
                    <div
                      className={`text-sm font-bold ${
                        isProfit ? "text-[#10b981]" : "text-[#f43f5e]"
                      }`}
                    >
                      {isProfit ? "+" : ""}
                      {formatInr(pnl)}
                    </div>
                    <div
                      className={`text-[10px] ${
                        isProfit ? "text-emerald-300/80" : "text-rose-300/80"
                      }`}
                    >
                      {isProfit ? "+" : ""}
                      {retPct.toFixed(2)}%
                    </div>
                  </div>

                  {trade.status === "OPEN" ? (
                    <button
                      type="button"
                      disabled={isClosing}
                      onClick={() => void handleCloseClick(trade)}
                      className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-[#f59e0b]/45 bg-[#f59e0b]/15 px-3 py-1.5 font-mono text-[11px] font-semibold text-amber-200 transition-all hover:bg-[#f59e0b]/25 disabled:opacity-50"
                    >
                      {isClosing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      <span>Close @ LTP</span>
                    </button>
                  ) : (
                    <span className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1 font-mono text-[10px] text-slate-400">
                      Settled
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
