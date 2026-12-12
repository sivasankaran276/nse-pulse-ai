"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  CornerDownLeft,
  Loader2,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  askNsePulse,
  formatInr,
  isActionableTechUnder500,
  type AskResponse,
  type DashboardPayload,
  type TechTier,
  type TradeSuggestion,
} from "@/lib/api";
import { TechTierBadge, TradeSuggestionBadge } from "./badges";

export type CommandPaletteMode = "search" | "ask";

interface CommandPaletteProps {
  initialMode: CommandPaletteMode;
  data: DashboardPayload;
  onClose: () => void;
  onSelectTicker: (ticker: string) => void;
}

interface SearchableTicker {
  ticker: string;
  companyName: string;
  usTheme: string;
  techTier: TechTier;
  lastPrice: number;
  isActionableUnder500: boolean;
  tradeSuggestion: TradeSuggestion;
  rank: number | null;
  predLow: number | null;
  predHigh: number | null;
  confidence: number | null;
}

const STARTER_CHIPS = [
  "Top Core Cyber BUY picks under ₹500",
  "Which stocks are near Upper Circuit?",
  "Show bullish candlestick signals",
  "Summarize today's accuracy receipts",
] as const;

function fuzzyScore(query: string, item: SearchableTicker): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;

  const ticker = item.ticker.toLowerCase();
  const company = item.companyName.toLowerCase();
  const theme = item.usTheme.toLowerCase();
  const tier = item.techTier.toLowerCase().replaceAll("_", " ");

  if (ticker === q) return 1000;
  if (ticker.startsWith(q)) return 600 - ticker.length;
  if (ticker.includes(q)) return 420;
  if (company.includes(q)) return 320;
  if (theme.includes(q) || tier.includes(q)) return 220;

  // Subsequence fuzzy match across ticker + company
  const haystack = `${ticker} ${company}`;
  let qi = 0;
  for (let i = 0; i < haystack.length && qi < q.length; i += 1) {
    if (haystack[i] === q[qi]) qi += 1;
  }
  if (qi === q.length) return 120;
  return 0;
}

function renderFormattedLine(line: string, lineKey: string) {
  const segments = line.split(/(\*\*[^*]+\*\*)/g);
  return (
    <span key={lineKey}>
      {segments.map((seg, idx) => {
        if (seg.startsWith("**") && seg.endsWith("**") && seg.length > 4) {
          return (
            <strong key={idx} className="font-semibold text-slate-50">
              {seg.slice(2, -2)}
            </strong>
          );
        }
        return <span key={idx}>{seg}</span>;
      })}
    </span>
  );
}

export function CommandPalette({
  initialMode,
  data,
  onClose,
  onSelectTicker,
}: CommandPaletteProps) {
  const [mode, setMode] = useState<CommandPaletteMode>(initialMode);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [askInput, setAskInput] = useState("");
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [askResult, setAskResult] = useState<{
    question: string;
    response: AskResponse;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const askInputRef = useRef<HTMLInputElement | null>(null);

  // Build deduplicated 35-ticker searchable universe
  const universe = useMemo<SearchableTicker[]>(() => {
    const map = new Map<string, SearchableTicker>();

    const gainerMap = new Map(
      data.topGainers.items.map((g) => [g.nse_ticker.toUpperCase(), g])
    );

    for (const b of data.intradayBounds.items) {
      const key = b.nse_ticker.toUpperCase();
      const g = gainerMap.get(key);
      map.set(key, {
        ticker: key,
        companyName: b.company_name,
        usTheme: g?.us_theme ?? "",
        techTier: b.tech_tier,
        lastPrice: b.last_price,
        isActionableUnder500: b.is_actionable_under_500,
        tradeSuggestion: b.trade_suggestion,
        rank: g?.top_gainer_rank ?? null,
        predLow: b.pred_low,
        predHigh: b.pred_high,
        confidence: b.confidence,
      });
    }

    for (const g of data.topGainers.items) {
      const key = g.nse_ticker.toUpperCase();
      if (!map.has(key)) {
        map.set(key, {
          ticker: key,
          companyName: g.company_name,
          usTheme: g.us_theme,
          techTier: g.tech_tier,
          lastPrice: g.last_price,
          isActionableUnder500: g.is_actionable_under_500,
          tradeSuggestion: g.trade_suggestion,
          rank: g.top_gainer_rank,
          predLow: g.pred_low,
          predHigh: g.pred_high,
          confidence: g.confidence,
        });
      }
    }

    for (const u of data.upperCircuit.items) {
      const key = u.nse_ticker.toUpperCase();
      if (!map.has(key)) {
        map.set(key, {
          ticker: key,
          companyName: u.company_name,
          usTheme: "",
          techTier: u.tech_tier,
          lastPrice: u.last_price,
          isActionableUnder500: u.is_actionable_under_500,
          tradeSuggestion: u.trade_suggestion,
          rank: null,
          predLow: u.predicted_low_price,
          predHigh: u.predicted_peak_price,
          confidence: null,
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      const aAct = isActionableTechUnder500({
        tech_tier: a.techTier,
        last_price: a.lastPrice,
        is_actionable_under_500: a.isActionableUnder500,
      })
        ? 1
        : 0;
      const bAct = isActionableTechUnder500({
        tech_tier: b.techTier,
        last_price: b.lastPrice,
        is_actionable_under_500: b.isActionableUnder500,
      })
        ? 1
        : 0;
      if (aAct !== bAct) return bAct - aAct;
      return (a.rank ?? 999) - (b.rank ?? 999);
    });
  }, [data]);

  const filteredTickers = useMemo(() => {
    const scored = universe
      .map((item) => ({ item, score: fuzzyScore(query, item) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score);
    return scored.map((entry) => entry.item);
  }, [universe, query]);

  const clampedActiveIndex =
    filteredTickers.length === 0
      ? 0
      : Math.min(activeIndex, filteredTickers.length - 1);

  // Focus appropriate input & handle Escape
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const timer = window.setTimeout(() => {
      if (mode === "search") {
        searchInputRef.current?.focus();
      } else {
        askInputRef.current?.focus();
      }
    }, 20);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mode, onClose]);

  async function submitQuestion(rawQuestion: string) {
    const trimmed = rawQuestion.trim();
    if (!trimmed || asking) return;
    setAskInput(trimmed);
    setAsking(true);
    setAskError(null);
    try {
      const response = await askNsePulse(trimmed);
      setAskResult({ question: trimmed, response });
    } catch (err) {
      setAskError(
        err instanceof Error ? err.message : "Failed to query NSE-Pulse AI."
      );
    } finally {
      setAsking(false);
    }
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filteredTickers.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredTickers.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filteredTickers.length > 0) {
        setActiveIndex(
          (prev) => (prev - 1 + filteredTickers.length) % filteredTickers.length
        );
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = filteredTickers[clampedActiveIndex];
      if (chosen) {
        onSelectTicker(chosen.ticker);
        onClose();
      } else if (query.trim().length > 2) {
        setMode("ask");
        void submitQuestion(query);
      }
    }
  }

  const answerLines = useMemo(() => {
    if (!askResult) return [];
    return askResult.response.answer
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }, [askResult]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-[8vh] sm:px-4 sm:pt-[10vh]"
      role="dialog"
      aria-modal="true"
      aria-label="NSE-Pulse Command Palette and AI Analyst"
    >
      {/* Frosted Obsidian Backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-[#02050c]/80 backdrop-blur-md transition-opacity"
      />

      {/* Obsidian-Glass Modal */}
      <div className="relative z-10 flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[#0a101f]/95 shadow-[0_24px_80px_rgba(0,0,0,0.85),0_0_0_1px_rgba(56,189,248,0.08),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-2xl">
        {/* Top Segmented Mode Bar */}
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] bg-[#070b15]/90 px-3.5 py-2.5 sm:px-4">
          <div
            role="tablist"
            aria-label="Command palette mode"
            className="inline-flex rounded-xl border border-white/[0.08] bg-[#060912] p-0.5 font-mono text-[11px]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "search"}
              onClick={() => setMode("search")}
              className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition-all ${
                mode === "search"
                  ? "bg-white/[0.1] text-slate-50 ring-1 ring-white/[0.16]"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Search className="h-3.5 w-3.5 text-[#38bdf8]" />
              <span>Tickers</span>
              <span className="rounded bg-black/40 px-1.5 py-0.5 text-[9px] text-slate-400">
                {universe.length}
              </span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "ask"}
              onClick={() => setMode("ask")}
              className={`inline-flex min-h-[30px] items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition-all ${
                mode === "ask"
                  ? "bg-[#38bdf8]/18 text-[#7dd3fc] ring-1 ring-[#38bdf8]/45 shadow-[0_0_14px_rgba(56,189,248,0.18)]"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 text-[#38bdf8]" />
              <span>Ask NSE-Pulse AI</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-1 rounded-md border border-[#10b981]/30 bg-[#10b981]/10 px-2 py-0.5 font-mono text-[9px] text-emerald-300 sm:inline-flex">
              <ShieldCheck className="h-3 w-3" />
              Tech &lt; ₹500 Guardrail
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close command palette"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-slate-400 transition-colors hover:border-white/[0.18] hover:text-slate-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Mode 1: Fuzzy Ticker Search */}
        {mode === "search" ? (
          <>
            <div className="flex items-center gap-2.5 border-b border-white/[0.07] px-4 py-3">
              <Search className="h-4 w-4 shrink-0 text-[#38bdf8]" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="Search 35 NSE tickers, company names, or themes (e.g. QUICKHEAL, SUBEX, Cyber)..."
                className="w-full bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setActiveIndex(0);
                  }}
                  className="rounded-md px-1.5 py-0.5 font-mono text-[10px] text-slate-400 hover:bg-white/[0.06] hover:text-slate-200"
                >
                  Clear
                </button>
              ) : null}
            </div>

            <div className="flex-1 overflow-y-auto p-2">
              {filteredTickers.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 px-4 py-10 text-center">
                  <p className="text-xs text-slate-400">
                    No NSE ticker matched &ldquo;{query}&rdquo;.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setMode("ask");
                      void submitQuestion(query);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#38bdf8]/45 bg-[#38bdf8]/15 px-3.5 py-2 font-mono text-xs font-medium text-[#7dd3fc] transition-colors hover:bg-[#38bdf8]/25"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Ask NSE-Pulse AI: &ldquo;{query.slice(0, 42)}&rdquo;
                  </button>
                </div>
              ) : (
                <ul role="listbox" className="space-y-1">
                  {filteredTickers.slice(0, 18).map((item, idx) => {
                    const isSelected = idx === clampedActiveIndex;
                    return (
                      <li key={item.ticker} role="option" aria-selected={isSelected}>
                        <button
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => {
                            onSelectTicker(item.ticker);
                            onClose();
                          }}
                          className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-all ${
                            isSelected
                              ? "border-[#38bdf8]/45 bg-[#38bdf8]/[0.1] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                              : "border-transparent bg-transparent hover:bg-white/[0.04]"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-xs font-bold tracking-tight text-slate-50">
                                {item.ticker}
                              </span>
                              {item.rank !== null ? (
                                <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9px] text-amber-200 tabular-nums">
                                  #{item.rank}
                                </span>
                              ) : null}
                              <TradeSuggestionBadge
                                suggestion={item.tradeSuggestion}
                                techTier={item.techTier}
                                lastPrice={item.lastPrice}
                                isActionable={item.isActionableUnder500}
                              />
                              <TechTierBadge tier={item.techTier} />
                            </div>
                            <p className="mt-0.5 truncate text-[11px] text-slate-400">
                              {item.companyName}
                              {item.usTheme ? ` · ${item.usTheme}` : ""}
                            </p>
                          </div>

                          <div className="shrink-0 text-right font-mono tabular-nums">
                            <div className="text-xs font-bold text-slate-100">
                              {formatInr(item.lastPrice)}
                            </div>
                            {item.predLow !== null && item.predHigh !== null ? (
                              <div className="text-[10px] text-slate-500">
                                {item.predLow.toFixed(1)}–{item.predHigh.toFixed(1)}
                              </div>
                            ) : null}
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] bg-[#070b15]/90 px-4 py-2 font-mono text-[10px] text-slate-500">
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1">
                  <CornerDownLeft className="h-3 w-3 text-slate-400" />
                  Open Deep-Dive
                </span>
                <span>&uarr;&darr; Navigate</span>
                <span>ESC Close</span>
              </div>
              <button
                type="button"
                onClick={() => setMode("ask")}
                className="inline-flex items-center gap-1 text-[#7dd3fc] transition-colors hover:text-[#38bdf8]"
              >
                <Sparkles className="h-3 w-3" />
                Switch to Ask AI
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
          </>
        ) : (
          /* Mode 2: Ask NSE-Pulse AI Analyst */
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitQuestion(askInput);
              }}
              className="flex items-center gap-2 border-b border-white/[0.07] px-4 py-3"
            >
              <Sparkles className="h-4 w-4 shrink-0 text-[#38bdf8]" />
              <input
                ref={askInputRef}
                type="text"
                value={askInput}
                onChange={(e) => setAskInput(e.target.value)}
                placeholder="Ask grounded quant questions about today's NSE snapshots..."
                className="w-full bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={asking || askInput.trim().length === 0}
                className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-xl border border-[#38bdf8]/45 bg-[#38bdf8]/18 px-3 py-1.5 font-mono text-xs font-semibold text-[#7dd3fc] transition-all hover:bg-[#38bdf8]/28 disabled:opacity-40"
              >
                {asking ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                <span>Ask</span>
              </button>
            </form>

            <div className="flex-1 space-y-4 overflow-y-auto p-4">
              {/* 4 Clickable Starter Chips */}
              <div>
                <p className="mb-2 font-mono text-[10px] tracking-wider text-slate-500 uppercase">
                  Quick Analyst Prompts
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {STARTER_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={asking}
                      onClick={() => void submitQuestion(chip)}
                      className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-left text-xs text-slate-200 transition-all hover:border-[#38bdf8]/40 hover:bg-[#38bdf8]/[0.08] hover:text-slate-50 disabled:opacity-50"
                    >
                      <span className="leading-snug">{chip}</span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#38bdf8]/70" />
                    </button>
                  ))}
                </div>
              </div>

              {asking ? (
                <div className="flex items-center gap-2.5 rounded-2xl border border-[#38bdf8]/25 bg-[#38bdf8]/[0.06] p-4 font-mono text-xs text-[#7dd3fc]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#38bdf8]" />
                  <span>
                    Analyzing validated 08:45 IST snapshots (regimes, bounds,
                    circuits, candles, receipts)...
                  </span>
                </div>
              ) : null}

              {askError ? (
                <div className="rounded-xl border border-[#f43f5e]/40 bg-[#f43f5e]/12 p-3 text-xs text-rose-200">
                  {askError}
                </div>
              ) : null}

              {askResult && !asking ? (
                <div className="rounded-2xl border border-white/[0.09] bg-[#070b15]/95 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2.5">
                    <span className="text-xs font-medium text-slate-300">
                      &ldquo;{askResult.question}&rdquo;
                    </span>
                    <div className="flex items-center gap-1.5 font-mono text-[10px]">
                      <span
                        className={`rounded-md border px-2 py-0.5 font-semibold ${
                          askResult.response.mode === "gemini-2.5-flash"
                            ? "border-[#38bdf8]/40 bg-[#38bdf8]/14 text-[#7dd3fc]"
                            : "border-[#10b981]/40 bg-[#10b981]/14 text-emerald-300"
                        }`}
                      >
                        {askResult.response.mode === "gemini-2.5-flash"
                          ? "Gemini 2.5 Flash"
                          : "Grounded Snapshot Engine"}
                      </span>
                      {askResult.response.trade_date ? (
                        <span className="text-slate-500">
                          {askResult.response.trade_date}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="space-y-1.5 text-xs leading-relaxed text-slate-300">
                    {answerLines.map((line, idx) => {
                      const isBullet =
                        line.startsWith("- ") || line.startsWith("• ");
                      const cleaned = isBullet ? line.slice(2) : line;
                      return (
                        <p
                          key={idx}
                          className={
                            isBullet
                              ? "flex items-start gap-2 pl-1"
                              : "text-slate-200"
                          }
                        >
                          {isBullet ? (
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#38bdf8]" />
                          ) : null}
                          <span className="flex-1">
                            {renderFormattedLine(cleaned, `${idx}`)}
                          </span>
                        </p>
                      );
                    })}
                  </div>

                  {askResult.response.cited_tickers.length > 0 ? (
                    <div className="mt-3.5 border-t border-white/[0.06] pt-3">
                      <span className="mb-1.5 block font-mono text-[10px] tracking-wider text-slate-500 uppercase">
                        Cited Tickers &mdash; Click to Deep-Dive
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {askResult.response.cited_tickers.map((tk) => (
                          <button
                            key={tk}
                            type="button"
                            onClick={() => {
                              onSelectTicker(tk);
                              onClose();
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#38bdf8]/35 bg-[#38bdf8]/12 px-2.5 py-1 font-mono text-[11px] font-semibold text-[#7dd3fc] transition-colors hover:border-[#38bdf8]/60 hover:bg-[#38bdf8]/22"
                          >
                            <span>{tk}</span>
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="flex items-center justify-between border-t border-white/[0.07] bg-[#070b15]/90 px-4 py-2 font-mono text-[10px] text-slate-500">
              <span>
                Grounded strictly in validated 08:45 IST snapshots &middot; Zero
                look-ahead
              </span>
              <span>ESC Close</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
