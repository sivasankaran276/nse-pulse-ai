import { NextResponse } from "next/server";
import {
  isActionableTechUnder500,
  type AccuracyScorecardResponse,
  type CandlestickSignalItem,
  type CatalystsResponse,
  type IntradayBoundsResponse,
  type IntradayStockBoundsItem,
  type LiveCandlesticksResponse,
  type SectorRegimeResponse,
  type TopGainerItem,
  type TopGainersResponse,
  type UpperCircuitResponse,
  type UpperCircuitWatchItem,
} from "@/lib/api";
import { loadSnapshotData } from "@/lib/snapshots";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

interface LoadedSnapshots {
  regime: SectorRegimeResponse | null;
  catalysts: CatalystsResponse | null;
  topGainers: TopGainersResponse | null;
  intradayBounds: IntradayBoundsResponse | null;
  upperCircuit: UpperCircuitResponse | null;
  liveCandlesticks: LiveCandlesticksResponse | null;
  accuracyScorecard: AccuracyScorecardResponse | null;
}

interface UnifiedTickerRecord {
  ticker: string;
  company_name: string;
  tech_tier: string;
  last_price: number;
  is_actionable_under_500: boolean;
  trade_suggestion: string;
  topGainer: TopGainerItem | null;
  bounds: IntradayStockBoundsItem | null;
  upperCircuit: UpperCircuitWatchItem | null;
  signals: CandlestickSignalItem[];
}

function fmtInr(n: number): string {
  return `₹${n.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtTier(tier: string): string {
  if (tier === "CORE_CYBERSECURITY") return "Core Cyber";
  if (tier === "HYBRID_IT_CYBER") return "Hybrid IT+Cyber";
  return "Non-Tech";
}

function fmtAction(item: {
  tech_tier: string;
  last_price: number;
  is_actionable_under_500: boolean;
  trade_suggestion: string;
}): string {
  const allowed =
    item.is_actionable_under_500 &&
    item.tech_tier !== "NON_TECH" &&
    item.last_price < 500;
  if (allowed && (item.trade_suggestion === "BUY" || item.trade_suggestion === "SELL")) {
    return item.trade_suggestion;
  }
  return "MONITOR_ONLY";
}

function buildUniverseMap(snapshots: LoadedSnapshots): Map<string, UnifiedTickerRecord> {
  const map = new Map<string, UnifiedTickerRecord>();

  const ensure = (
    ticker: string,
    company_name: string,
    tech_tier: string,
    last_price: number,
    is_actionable_under_500: boolean,
    trade_suggestion: string
  ): UnifiedTickerRecord => {
    const key = ticker.toUpperCase();
    const existing = map.get(key);
    if (existing) return existing;
    const created: UnifiedTickerRecord = {
      ticker: key,
      company_name,
      tech_tier,
      last_price,
      is_actionable_under_500,
      trade_suggestion,
      topGainer: null,
      bounds: null,
      upperCircuit: null,
      signals: [],
    };
    map.set(key, created);
    return created;
  };

  for (const item of snapshots.intradayBounds?.items ?? []) {
    const rec = ensure(
      item.nse_ticker,
      item.company_name,
      item.tech_tier,
      item.last_price,
      item.is_actionable_under_500,
      item.trade_suggestion
    );
    rec.bounds = item;
  }

  for (const item of snapshots.topGainers?.items ?? []) {
    const rec = ensure(
      item.nse_ticker,
      item.company_name,
      item.tech_tier,
      item.last_price,
      item.is_actionable_under_500,
      item.trade_suggestion
    );
    rec.topGainer = item;
  }

  for (const item of snapshots.upperCircuit?.items ?? []) {
    const rec = ensure(
      item.nse_ticker,
      item.company_name,
      item.tech_tier,
      item.last_price,
      item.is_actionable_under_500,
      item.trade_suggestion
    );
    rec.upperCircuit = item;
  }

  for (const sig of snapshots.liveCandlesticks?.signals ?? []) {
    const rec = ensure(
      sig.nse_ticker,
      sig.company_name,
      sig.tech_tier,
      sig.last_price,
      sig.is_actionable_under_500,
      sig.trade_suggestion
    );
    rec.signals.push(sig);
  }

  return map;
}

function findMentionedTickers(
  question: string,
  universe: Map<string, UnifiedTickerRecord>
): UnifiedTickerRecord[] {
  const upperQ = question.toUpperCase();
  const lowerQ = question.toLowerCase();
  const matched: UnifiedTickerRecord[] = [];
  const seen = new Set<string>();

  for (const rec of universe.values()) {
    const escapedTicker = rec.ticker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const tickerRegex = new RegExp(`(^|[^A-Z0-9])${escapedTicker}([^A-Z0-9]|$)`);
    if (tickerRegex.test(upperQ)) {
      seen.add(rec.ticker);
      matched.push(rec);
      continue;
    }

    // Match distinctive company name prefix (e.g., "Quick Heal", "Subex", "Infosys", "Tata Elxsi")
    const cleanedCompany = rec.company_name
      .toLowerCase()
      .replace(/\b(ltd|limited|india|technologies|technology|services|solutions|systems|industries|labs|laboratories|pharma|pharmaceuticals|software)\b/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (cleanedCompany.length >= 4 && lowerQ.includes(cleanedCompany)) {
      seen.add(rec.ticker);
      matched.push(rec);
    }
  }

  return matched.slice(0, 5);
}

function extractCitedTickers(
  text: string,
  universe: Map<string, UnifiedTickerRecord>
): string[] {
  const upper = text.toUpperCase();
  const cited: string[] = [];
  for (const ticker of universe.keys()) {
    const escaped = ticker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^A-Z0-9])${escaped}([^A-Z0-9]|$)`);
    if (re.test(upper)) {
      cited.push(ticker);
    }
  }
  return cited.slice(0, 10);
}

function buildCompactGeminiContext(
  snapshots: LoadedSnapshots,
  universe: Map<string, UnifiedTickerRecord>,
  matchedTickers: UnifiedTickerRecord[]
): Record<string, unknown> {
  const actionableTech = (snapshots.intradayBounds?.items ?? [])
    .filter((i) => isActionableTechUnder500(i))
    .map((b) => {
      const tg = universe.get(b.nse_ticker.toUpperCase())?.topGainer ?? null;
      return {
        ticker: b.nse_ticker,
        company: b.company_name,
        tech_tier: b.tech_tier,
        last_price: b.last_price,
        trade_suggestion: fmtAction(b),
        direction: b.direction,
        confidence_pct: Number((b.confidence * 100).toFixed(1)),
        rank: tg?.top_gainer_rank ?? null,
        pred_low_q50: b.pred_low,
        pred_high_q50: b.pred_high,
        pred_low_q10: b.pred_low_q10,
        pred_high_q90: b.pred_high_q90,
        us_theme: tg?.us_theme ?? null,
        top_driver: b.model_drivers?.[0]?.detail ?? null,
      };
    });

  const topGainersTop10 = (snapshots.topGainers?.items ?? [])
    .slice(0, 10)
    .map((g) => ({
      rank: g.top_gainer_rank,
      ticker: g.nse_ticker,
      company: g.company_name,
      tech_tier: g.tech_tier,
      last_price: g.last_price,
      trade_suggestion: fmtAction(g),
      direction: g.direction,
      confidence_pct: Number((g.confidence * 100).toFixed(1)),
      pred_low: g.pred_low,
      pred_high: g.pred_high,
      us_theme: g.us_theme,
    }));

  const upperCircuitSorted = [...(snapshots.upperCircuit?.items ?? [])].sort(
    (a, b) => a.distance_to_upper_circuit_pct - b.distance_to_upper_circuit_pct
  );
  const upperCircuitSummary = upperCircuitSorted.slice(0, 10).map((u) => ({
    ticker: u.nse_ticker,
    tech_tier: u.tech_tier,
    last_price: u.last_price,
    trade_suggestion: fmtAction(u),
    upper_circuit_price: u.upper_circuit_price,
    circuit_band_pct: u.circuit_band_pct,
    distance_to_uc_pct: u.distance_to_upper_circuit_pct,
    near_upper_circuit: u.near_upper_circuit,
    opening_bid_gap_pct: u.opening_bid_gap_pct,
    predicted_peak_price: u.predicted_peak_price,
    signal_note: u.signal_note,
  }));

  const topCandlesticks = [...(snapshots.liveCandlesticks?.signals ?? [])]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 18)
    .map((s) => ({
      ticker: s.nse_ticker,
      tech_tier: s.tech_tier,
      last_price: s.last_price,
      trade_suggestion: fmtAction(s),
      timeframe: s.timeframe,
      pattern_name: s.pattern_name,
      pattern_bias: s.pattern_bias,
      confidence_pct: Number((s.confidence * 100).toFixed(1)),
    }));

  const matchedDetails = matchedTickers.map((rec) => ({
    ticker: rec.ticker,
    company: rec.company_name,
    tech_tier: rec.tech_tier,
    last_price: rec.last_price,
    trade_suggestion: fmtAction(rec),
    rank: rec.topGainer?.top_gainer_rank ?? null,
    us_theme: rec.topGainer?.us_theme ?? null,
    direction: rec.topGainer?.direction ?? rec.bounds?.direction ?? "NEUTRAL",
    confidence_pct: rec.bounds
      ? Number((rec.bounds.confidence * 100).toFixed(1))
      : null,
    pred_low_q50: rec.bounds?.pred_low ?? rec.topGainer?.pred_low ?? null,
    pred_high_q50: rec.bounds?.pred_high ?? rec.topGainer?.pred_high ?? null,
    pred_low_q10: rec.bounds?.pred_low_q10 ?? null,
    pred_high_q90: rec.bounds?.pred_high_q90 ?? null,
    upper_circuit_price: rec.upperCircuit?.upper_circuit_price ?? null,
    distance_to_uc_pct: rec.upperCircuit?.distance_to_upper_circuit_pct ?? null,
    near_upper_circuit: rec.upperCircuit?.near_upper_circuit ?? false,
    candlestick_patterns: rec.signals.map((s) => ({
      timeframe: s.timeframe,
      pattern: s.pattern_name,
      bias: s.pattern_bias,
      confidence_pct: Number((s.confidence * 100).toFixed(1)),
    })),
    drivers: (rec.topGainer?.model_drivers ?? rec.bounds?.model_drivers ?? []).map(
      (d) => `${d.label} (${d.impact}): ${d.detail}`
    ),
  }));

  return {
    trade_date:
      snapshots.regime?.trade_date ??
      snapshots.topGainers?.trade_date ??
      "unknown",
    feature_cutoff_utc: snapshots.regime?.feature_cutoff_utc ?? null,
    guardrail_policy:
      "STRICT Under-₹500 Tech Guardrail: ONLY CORE_CYBERSECURITY or HYBRID_IT_CYBER equities with last_price < ₹500 may receive BUY/SELL recommendations. All stocks >= ₹500 or NON_TECH are strictly MONITOR_ONLY.",
    sector_regimes: (snapshots.regime?.regimes ?? []).map((r) => ({
      sector: r.sector_name,
      rs_20d_pct: Number((r.rs_20d * 100).toFixed(2)),
      adx_14: r.adx_14,
      status: r.momentum_status,
    })),
    accuracy_scorecard: snapshots.accuracyScorecard
      ? {
          evaluated_days: snapshots.accuracyScorecard.evaluated_days,
          rolling_window_days: snapshots.accuracyScorecard.rolling_window_days,
          high_band_coverage_pct:
            snapshots.accuracyScorecard.high_band_coverage_pct,
          low_band_coverage_pct:
            snapshots.accuracyScorecard.low_band_coverage_pct,
          top5_precision_pct: snapshots.accuracyScorecard.top5_precision_pct,
          directional_hit_rate_pct:
            snapshots.accuracyScorecard.directional_hit_rate_pct,
          recent_receipts: snapshots.accuracyScorecard.recent_receipts
            .slice(0, 8)
            .map((r) => ({
              date: r.trade_date,
              ticker: r.nse_ticker,
              pred_range: `${r.pred_low}-${r.pred_high}`,
              actual_range: `${r.actual_low}-${r.actual_high}`,
              band_hit: r.band_hit,
              direction_correct: r.direction_correct,
            })),
        }
      : null,
    actionable_tech_under_500: actionableTech,
    top_gainers_top10: topGainersTop10,
    upper_circuit_closest: upperCircuitSummary,
    candlestick_signals: topCandlesticks,
    catalysts: {
      bullish: (snapshots.catalysts?.bullish_catalysts ?? [])
        .slice(0, 5)
        .map((c) => ({
          headline: c.headline,
          source: c.source,
          type: c.catalyst_type,
          tickers: c.affected_tickers.slice(0, 4).map((t) => t.nse_ticker),
        })),
      bearish_loss_risk: (
        snapshots.catalysts?.bearish_loss_risk_catalysts ?? []
      )
        .slice(0, 5)
        .map((c) => ({
          headline: c.headline,
          source: c.source,
          polarity: c.polarity,
          tickers: c.affected_tickers.slice(0, 4).map((t) => t.nse_ticker),
        })),
    },
    matched_tickers_detail: matchedDetails,
  };
}

async function queryGeminiRest(
  question: string,
  contextPayload: Record<string, unknown>,
  apiKey: string
): Promise<string | null> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
    apiKey
  )}`;

  const systemInstruction = [
    "You are NSE-Pulse AI Analyst, an institutional quant assistant for Indian NSE equities.",
    "Answer concisely using ONLY the exact numbers, tickers, prices (₹), percentages, and candlestick patterns present in the provided JSON snapshot.",
    "Never invent or extrapolate numbers not in the snapshot.",
    "STRICT GUARDRAIL: Only CORE_CYBERSECURITY and HYBRID_IT_CYBER stocks trading under ₹500 with is_actionable_under_500=true may receive BUY or SELL suggestions. For any stock >= ₹500 or NON_TECH, explicitly classify it as MONITOR_ONLY and never recommend BUY/SELL.",
    "Format your answer with clean concise bullet points and bold ticker symbols. Keep under 220 words.",
  ].join(" ");

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemInstruction }],
        },
        contents: [
          {
            role: "user",
            parts: [
              {
                text: `VALIDATED SNAPSHOT JSON:\n${JSON.stringify(
                  contextPayload
                )}\n\nUSER QUESTION:\n${question}`,
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.15,
          maxOutputTokens: 480,
        },
      }),
    });

    if (!res.ok) {
      return null;
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const text = data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? "")
      .join("")
      .trim();

    return text && text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

function runDeterministicQueryEngine(
  question: string,
  snapshots: LoadedSnapshots,
  universe: Map<string, UnifiedTickerRecord>,
  matchedTickers: UnifiedTickerRecord[]
): string {
  const q = question.toLowerCase();
  const tradeDate =
    snapshots.regime?.trade_date ??
    snapshots.topGainers?.trade_date ??
    "latest session";

  // 1. Specific ticker deep-dive if user named one or more NSE tickers
  if (matchedTickers.length > 0) {
    const lines: string[] = [
      `**Grounded Snapshot Lookup (${tradeDate} · 08:45 IST Cutoff):**`,
    ];
    for (const rec of matchedTickers) {
      const action = fmtAction(rec);
      const rankPart = rec.topGainer
        ? ` · Rank #${rec.topGainer.top_gainer_rank}`
        : "";
      const rangePart = rec.bounds
        ? `Pred Range ${fmtInr(rec.bounds.pred_low)}–${fmtInr(rec.bounds.pred_high)} (q10 ${fmtInr(rec.bounds.pred_low_q10)} / q90 ${fmtInr(rec.bounds.pred_high_q90)})`
        : rec.topGainer
          ? `Pred Range ${fmtInr(rec.topGainer.pred_low)}–${fmtInr(rec.topGainer.pred_high)}`
          : "";
      const confPart = rec.bounds
        ? ` · Conf ${(rec.bounds.confidence * 100).toFixed(1)}%`
        : rec.topGainer
          ? ` · Conf ${(rec.topGainer.confidence * 100).toFixed(1)}%`
          : "";
      const ucPart = rec.upperCircuit
        ? ` · UC ${fmtInr(rec.upperCircuit.upper_circuit_price)} (${rec.upperCircuit.distance_to_upper_circuit_pct.toFixed(2)}% away)`
        : "";
      const candlePart =
        rec.signals.length > 0
          ? ` · Candles: ${rec.signals
              .slice(0, 2)
              .map(
                (s) =>
                  `${s.pattern_name} (${s.timeframe}, ${s.pattern_bias}, ${(s.confidence * 100).toFixed(0)}%)`
              )
              .join(", ")}`
          : "";
      const guardrailNote =
        action === "MONITOR_ONLY"
          ? " — locked to MONITOR_ONLY under the Under-₹500 Tech Guardrail"
          : "";

      lines.push(
        `- **${rec.ticker}** (${rec.company_name} · ${fmtTier(rec.tech_tier)}): LTP **${fmtInr(rec.last_price)}** · Action **${action}**${guardrailNote}${rankPart}${confPart}. ${rangePart}${ucPart}${candlePart}.`
      );
      const topDriver =
        rec.topGainer?.model_drivers?.[0] ?? rec.bounds?.model_drivers?.[0];
      if (topDriver) {
        lines.push(`  - Top Driver: ${topDriver.label} — ${topDriver.detail}`);
      }
    }
    return lines.join("\n");
  }

  // 2. Accuracy receipts / walk-forward scorecard
  if (
    /\b(accuracy|scorecard|receipt|receipts|coverage|precision|hit rate|walk[- ]?forward|audit|performance|backtest)\b/.test(
      q
    )
  ) {
    const sc = snapshots.accuracyScorecard;
    if (!sc) {
      return "Accuracy scorecard snapshot is currently unavailable.";
    }
    const receipts = sc.recent_receipts.slice(0, 5);
    const hits = sc.recent_receipts.filter((r) => r.band_hit).length;
    const lines = [
      `**Verified Walk-Forward Accuracy Receipts (Rolling ${sc.rolling_window_days}D · ${sc.evaluated_days} Trading Days):**`,
      `- **High Band Coverage:** ${sc.high_band_coverage_pct.toFixed(1)}% | **Low Band Coverage:** ${sc.low_band_coverage_pct.toFixed(1)}% (target 80% conformal band)`,
      `- **Top-5 Gainer Precision:** ${sc.top5_precision_pct.toFixed(1)}% | **Directional Hit Rate:** ${sc.directional_hit_rate_pct.toFixed(1)}%`,
      `- **Recent Receipt Log:** ${hits}/${sc.recent_receipts.length} band hits in latest receipts.`,
    ];
    for (const r of receipts) {
      lines.push(
        `- **${r.nse_ticker}** (${r.trade_date}): Pred ${fmtInr(r.pred_low)}–${fmtInr(r.pred_high)} vs Actual ${fmtInr(r.actual_low)}–${fmtInr(r.actual_high)} · Close ${fmtInr(r.actual_close)} · ${r.band_hit ? "HIT" : "MISS"}`
      );
    }
    return lines.join("\n");
  }

  // 3. Upper Circuit & Pre-Open Gap alerts
  if (/\b(upper circuit|circuit|uc|pre[- ]?open|bid gap)\b/.test(q)) {
    const items = [...(snapshots.upperCircuit?.items ?? [])].sort(
      (a, b) => a.distance_to_upper_circuit_pct - b.distance_to_upper_circuit_pct
    );
    const techOnly = /\b(tech|cyber|under 500|< ?500|actionable)\b/.test(q);
    const pool = techOnly
      ? items.filter((i) => isActionableTechUnder500(i))
      : items;
    const nearUc = pool.filter((i) => i.near_upper_circuit);
    const selected = (nearUc.length > 0 ? nearUc : pool).slice(0, 6);

    const lines = [
      nearUc.length > 0
        ? `**Upper Circuit Alerts (${nearUc.length} within ≤ 2.5% of UC · ${tradeDate}):**`
        : `**Closest Stocks to Upper Circuit (0 within ≤ 2.5% threshold · ${tradeDate}):**`,
    ];
    for (const u of selected) {
      const action = fmtAction(u);
      lines.push(
        `- **${u.nse_ticker}** (${fmtTier(u.tech_tier)} · **${action}**): LTP ${fmtInr(u.last_price)} → UC ${fmtInr(u.upper_circuit_price)} (${u.circuit_band_pct}% band, **${u.distance_to_upper_circuit_pct.toFixed(2)}% away**) · Gap ${u.opening_bid_gap_pct >= 0 ? "+" : ""}${u.opening_bid_gap_pct.toFixed(2)}% · Pred Peak ${fmtInr(u.predicted_peak_price)}.`
      );
    }
    return lines.join("\n");
  }

  // 4. Candlestick Pattern Signals
  if (
    /\b(candle|candlestick|hammer|engulfing|doji|shooting star|morning star|evening star|marubozu|pattern|patterns|5m|15m)\b/.test(
      q
    )
  ) {
    let signals = [...(snapshots.liveCandlesticks?.signals ?? [])];
    if (/\bbullish\b/.test(q)) {
      signals = signals.filter((s) => s.pattern_bias === "BULLISH");
    } else if (/\bbearish\b/.test(q)) {
      signals = signals.filter((s) => s.pattern_bias === "BEARISH");
    }
    if (/\b5m\b/.test(q)) {
      signals = signals.filter((s) => s.timeframe === "5m");
    } else if (/\b15m\b/.test(q)) {
      signals = signals.filter((s) => s.timeframe === "15m");
    }

    const specificPatterns = [
      "hammer",
      "engulfing",
      "doji",
      "shooting star",
      "morning star",
      "evening star",
      "marubozu",
    ];
    const matchedPattern = specificPatterns.find((p) => q.includes(p));
    if (matchedPattern) {
      signals = signals.filter((s) =>
        s.pattern_name.toLowerCase().includes(matchedPattern)
      );
    }
    if (/\b(tech|cyber|under 500|< ?500|actionable)\b/.test(q)) {
      signals = signals.filter((s) => isActionableTechUnder500(s));
    }

    signals.sort((a, b) => {
      const aAct = isActionableTechUnder500(a) ? 1 : 0;
      const bAct = isActionableTechUnder500(b) ? 1 : 0;
      if (aAct !== bAct) return bAct - aAct;
      return b.confidence - a.confidence;
    });

    if (signals.length === 0) {
      return `No live candlestick signals matched your exact filter in the ${tradeDate} scan. Try broadening to all timeframes or patterns.`;
    }

    const lines = [
      `**Live Intraday Candlestick Signals (${signals.length} matched · Actionable Tech < ₹500 prioritized):**`,
    ];
    for (const s of signals.slice(0, 7)) {
      const action = fmtAction(s);
      lines.push(
        `- **${s.nse_ticker}** (${fmtTier(s.tech_tier)} · **${action}**): **${s.pattern_name}** [${s.timeframe} · ${s.pattern_bias}] · Conf ${(s.confidence * 100).toFixed(0)}% · LTP ${fmtInr(s.last_price)}.`
      );
    }
    return lines.join("\n");
  }

  // 5. Core Cyber / Hybrid IT / Under-₹500 BUY or SELL picks
  if (
    /\b(core cyber|cyber|hybrid|under 500|< ?500|buy|sell|actionable|picks|tech)\b/.test(
      q
    )
  ) {
    let items = (snapshots.intradayBounds?.items ?? []).filter((i) =>
      isActionableTechUnder500(i)
    );
    if (/\bcore\b|\bcyber\b/.test(q) && !/\bhybrid\b/.test(q)) {
      items = items.filter((i) => i.tech_tier === "CORE_CYBERSECURITY");
    } else if (/\bhybrid\b/.test(q) && !/\bcore\b/.test(q)) {
      items = items.filter((i) => i.tech_tier === "HYBRID_IT_CYBER");
    }
    if (/\bbuy\b/.test(q) && !/\bsell\b/.test(q)) {
      items = items.filter((i) => i.trade_suggestion === "BUY");
    } else if (/\bsell\b/.test(q) && !/\bbuy\b/.test(q)) {
      items = items.filter((i) => i.trade_suggestion === "SELL");
    } else {
      items = items.filter(
        (i) => i.trade_suggestion === "BUY" || i.trade_suggestion === "SELL"
      );
    }

    items.sort((a, b) => b.confidence - a.confidence);
    if (items.length === 0) {
      const fallbackTech = (snapshots.intradayBounds?.items ?? []).filter((i) =>
        isActionableTechUnder500(i)
      );
      return `No actionable BUY/SELL picks matched that exact tier filter on ${tradeDate}. Currently tracking ${fallbackTech.length} Tech < ₹500 equities under the strict Under-₹500 Tech Guardrail.`;
    }

    const lines = [
      `**Actionable Tech < ₹500 Picks (${items.length} matched · ${tradeDate} · Strict Guardrail Active):**`,
    ];
    for (const item of items.slice(0, 7)) {
      const tg = universe.get(item.nse_ticker.toUpperCase())?.topGainer;
      const rankStr = tg ? ` · Rank #${tg.top_gainer_rank}` : "";
      lines.push(
        `- **${item.nse_ticker}** (${fmtTier(item.tech_tier)}): **${item.trade_suggestion}** @ LTP ${fmtInr(item.last_price)} · Pred ${fmtInr(item.pred_low)}–${fmtInr(item.pred_high)} (q10 ${fmtInr(item.pred_low_q10)} / q90 ${fmtInr(item.pred_high_q90)}) · Conf ${(item.confidence * 100).toFixed(1)}%${rankStr}.`
      );
    }
    return lines.join("\n");
  }

  // 6. Top Gainers Watchlist
  if (/\b(top gainer|gainers|watchlist|rank|next day|tomorrow)\b/.test(q)) {
    const allGainers = snapshots.topGainers?.items ?? [];
    const actionable = allGainers.filter(
      (g) =>
        isActionableTechUnder500(g) &&
        (g.trade_suggestion === "BUY" || g.trade_suggestion === "SELL")
    );
    const lines = [
      `**Next-Day Top Gainers Watchlist (${tradeDate} · 08:45 IST Cutoff):**`,
    ];
    if (actionable.length > 0) {
      lines.push(`*Top Actionable Tech < ₹500:*`);
      for (const g of actionable.slice(0, 4)) {
        lines.push(
          `- **#${g.top_gainer_rank} ${g.nse_ticker}** (${fmtTier(g.tech_tier)} · **${g.trade_suggestion}**): LTP ${fmtInr(g.last_price)} · Pred ${fmtInr(g.pred_low)}–${fmtInr(g.pred_high)} · Conf ${(g.confidence * 100).toFixed(1)}%.`
        );
      }
    }
    lines.push(`*Top Overall Ranked (≥ ₹500 / Non-Tech locked to MONITOR_ONLY):*`);
    for (const g of allGainers.slice(0, 4)) {
      lines.push(
        `- **#${g.top_gainer_rank} ${g.nse_ticker}** (${fmtTier(g.tech_tier)} · **${fmtAction(g)}**): LTP ${fmtInr(g.last_price)} · Pred ${fmtInr(g.pred_low)}–${fmtInr(g.pred_high)} · Conf ${(g.confidence * 100).toFixed(1)}%.`
      );
    }
    return lines.join("\n");
  }

  // 7. Catalysts / Sector Regime
  if (
    /\b(catalyst|catalysts|news|macro|sector|regime|momentum|adx|bullish|bearish|loss risk)\b/.test(
      q
    )
  ) {
    const activeRegimes = (snapshots.regime?.regimes ?? []).filter(
      (r) => r.momentum_status === "ACTIVE" || r.momentum_status === "LEADING"
    );
    const lines = [
      `**Sector Momentum & US-to-NSE Catalysts (${tradeDate}):**`,
      activeRegimes.length > 0
        ? `- **Active Sectors:** ${activeRegimes
            .map(
              (r) =>
                `${r.sector_name} (RS 20D ${r.rs_20d >= 0 ? "+" : ""}${(r.rs_20d * 100).toFixed(2)}%, ADX ${r.adx_14.toFixed(1)})`
            )
            .join(" | ")}`
        : "- **Active Sectors:** No sectors currently in ACTIVE/LEADING regime.",
    ];
    const bull = (snapshots.catalysts?.bullish_catalysts ?? []).slice(0, 2);
    const bear = (snapshots.catalysts?.bearish_loss_risk_catalysts ?? []).slice(
      0,
      2
    );
    for (const c of bull) {
      const tks = c.affected_tickers
        .slice(0, 3)
        .map((t) => t.nse_ticker)
        .join(", ");
      lines.push(`- **BULLISH:** ${c.headline}${tks ? ` (${tks})` : ""}`);
    }
    for (const c of bear) {
      const tks = c.affected_tickers
        .slice(0, 3)
        .map((t) => t.nse_ticker)
        .join(", ");
      lines.push(`- **${c.polarity}:** ${c.headline}${tks ? ` (${tks})` : ""}`);
    }
    return lines.join("\n");
  }

  // 8. Default Executive Morning Brief
  const activeRegimes = (snapshots.regime?.regimes ?? []).filter(
    (r) => r.momentum_status === "ACTIVE" || r.momentum_status === "LEADING"
  );
  const actionable = (snapshots.intradayBounds?.items ?? [])
    .filter(
      (i) =>
        isActionableTechUnder500(i) &&
        (i.trade_suggestion === "BUY" || i.trade_suggestion === "SELL")
    )
    .sort((a, b) => b.confidence - a.confidence);
  const nearUc = (snapshots.upperCircuit?.items ?? []).filter(
    (u) => u.near_upper_circuit
  );
  const sc = snapshots.accuracyScorecard;

  const lines = [
    `**NSE-Pulse AI Grounded Brief (${tradeDate} · 08:45 IST Cutoff):**`,
    `- **Active Momentum Sectors (${activeRegimes.length}):** ${
      activeRegimes.length > 0
        ? activeRegimes
            .map(
              (r) =>
                `${r.sector_name} (RS ${(r.rs_20d * 100).toFixed(2)}%, ADX ${r.adx_14.toFixed(1)})`
            )
            .join("; ")
        : "None currently active."
    }`,
    `- **Top Actionable Tech < ₹500 (${actionable.length} total):** ${
      actionable
        .slice(0, 3)
        .map(
          (i) =>
            `**${i.nse_ticker}** ${i.trade_suggestion} @ ${fmtInr(i.last_price)} (Pred ${fmtInr(i.pred_low)}–${fmtInr(i.pred_high)})`
        )
        .join(" · ") || "None"
    }`,
    `- **Near Upper Circuit (≤ 2.5%):** ${
      nearUc.length > 0
        ? nearUc
            .slice(0, 3)
            .map(
              (u) =>
                `**${u.nse_ticker}** (${u.distance_to_upper_circuit_pct.toFixed(2)}% away, ${fmtAction(u)})`
            )
            .join(" · ")
        : "0 equities within 2.5% of upper circuit."
    }`,
  ];
  if (sc) {
    lines.push(
      `- **Rolling ${sc.rolling_window_days}D Receipts:** High/Low coverage ${sc.high_band_coverage_pct.toFixed(1)}% / ${sc.low_band_coverage_pct.toFixed(1)}% · Top-5 Precision ${sc.top5_precision_pct.toFixed(1)}%.`
    );
  }
  lines.push(
    `_Ask about any of the ${universe.size} tracked NSE tickers, Core Cyber BUY picks, Upper Circuit alerts, Candlestick signals, or Accuracy Receipts._`
  );
  return lines.join("\n");
}

export async function POST(request: Request) {
  let rawBody: Record<string, unknown>;
  try {
    rawBody = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { detail: "Invalid JSON body." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const question =
    typeof rawBody.question === "string" ? rawBody.question.trim() : "";
  if (!question) {
    return NextResponse.json(
      { detail: "question is required." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const sanitizedQuestion = question.slice(0, 600);

  const [
    regime,
    catalysts,
    topGainers,
    intradayBounds,
    upperCircuit,
    liveCandlesticks,
    accuracyScorecard,
  ] = await Promise.all([
    loadSnapshotData<SectorRegimeResponse>("regime"),
    loadSnapshotData<CatalystsResponse>("catalysts"),
    loadSnapshotData<TopGainersResponse>("top-gainers"),
    loadSnapshotData<IntradayBoundsResponse>("intraday-bounds"),
    loadSnapshotData<UpperCircuitResponse>("upper-circuit"),
    loadSnapshotData<LiveCandlesticksResponse>("live-candlesticks"),
    loadSnapshotData<AccuracyScorecardResponse>("accuracy-scorecard"),
  ]);

  const snapshots: LoadedSnapshots = {
    regime,
    catalysts,
    topGainers,
    intradayBounds,
    upperCircuit,
    liveCandlesticks,
    accuracyScorecard,
  };

  const universe = buildUniverseMap(snapshots);
  const matchedTickers = findMentionedTickers(sanitizedQuestion, universe);
  const tradeDate =
    regime?.trade_date ??
    topGainers?.trade_date ??
    intradayBounds?.trade_date ??
    null;

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    const compactContext = buildCompactGeminiContext(
      snapshots,
      universe,
      matchedTickers
    );
    const geminiAnswer = await queryGeminiRest(
      sanitizedQuestion,
      compactContext,
      geminiKey
    );
    if (geminiAnswer) {
      return NextResponse.json(
        {
          answer: geminiAnswer,
          mode: "gemini-2.5-flash",
          cited_tickers: extractCitedTickers(geminiAnswer, universe),
          trade_date: tradeDate,
          generated_utc: new Date().toISOString(),
        },
        { status: 200, headers: NO_STORE_HEADERS }
      );
    }
  }

  const deterministicAnswer = runDeterministicQueryEngine(
    sanitizedQuestion,
    snapshots,
    universe,
    matchedTickers
  );

  return NextResponse.json(
    {
      answer: deterministicAnswer,
      mode: "deterministic",
      cited_tickers: extractCitedTickers(deterministicAnswer, universe),
      trade_date: tradeDate,
      generated_utc: new Date().toISOString(),
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
