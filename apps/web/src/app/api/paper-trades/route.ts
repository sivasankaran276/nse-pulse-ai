import { randomUUID } from "node:crypto";
import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { NextResponse } from "next/server";
import type {
  IntradayBoundsResponse,
  PaperTrade,
  PaperTradeSide,
  PaperTradeStatus,
  TechTier,
  TopGainersResponse,
  TradeSuggestion,
  UpperCircuitResponse,
} from "@/lib/api";
import { loadSnapshotData } from "@/lib/snapshots";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
};

interface DbPaperTradeRow {
  id: string;
  nse_ticker: string;
  side: string;
  tech_tier: string;
  entry_price: string | number;
  quantity: string | number;
  stop_loss: string | number | null;
  target_price: string | number | null;
  status: string;
  exit_price: string | number | null;
  opened_utc: string | Date;
  closed_utc: string | Date | null;
  notes: string | null;
}

interface ActionableLookupRecord {
  nse_ticker: string;
  tech_tier: TechTier;
  last_price: number;
  is_actionable_under_500: boolean;
  trade_suggestion: TradeSuggestion;
}

const VALID_TECH_TIERS = new Set<TechTier>([
  "CORE_CYBERSECURITY",
  "HYBRID_IT_CYBER",
  "NON_TECH",
]);

function toNumber(val: string | number | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  const num = typeof val === "number" ? val : Number(val);
  return Number.isFinite(num) ? num : null;
}

function toIsoString(val: string | Date | null | undefined): string | null {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function mapDbRow(row: DbPaperTradeRow): PaperTrade {
  const tier = VALID_TECH_TIERS.has(row.tech_tier as TechTier)
    ? (row.tech_tier as TechTier)
    : "NON_TECH";
  return {
    id: String(row.id),
    nse_ticker: String(row.nse_ticker).toUpperCase(),
    side: row.side === "SELL" ? "SELL" : "BUY",
    tech_tier: tier,
    entry_price: toNumber(row.entry_price) ?? 0,
    quantity: Math.max(1, Math.round(toNumber(row.quantity) ?? 1)),
    stop_loss: toNumber(row.stop_loss),
    target_price: toNumber(row.target_price),
    status: (row.status === "CLOSED" ? "CLOSED" : "OPEN") as PaperTradeStatus,
    exit_price: toNumber(row.exit_price),
    opened_utc: toIsoString(row.opened_utc) ?? new Date().toISOString(),
    closed_utc: toIsoString(row.closed_utc),
    notes: row.notes ?? null,
  };
}

async function ensurePaperTradesTable(
  sql: NeonQueryFunction<false, false>
): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS paper_trades (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      nse_ticker TEXT NOT NULL,
      side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
      tech_tier TEXT NOT NULL,
      entry_price NUMERIC NOT NULL,
      quantity INT NOT NULL CHECK (quantity > 0),
      stop_loss NUMERIC,
      target_price NUMERIC,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
      exit_price NUMERIC,
      opened_utc TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      closed_utc TIMESTAMPTZ,
      notes TEXT
    )
  `;
}

async function lookupTickerPolicy(
  ticker: string
): Promise<ActionableLookupRecord | null> {
  const [bounds, gainers, upperCircuit] = await Promise.all([
    loadSnapshotData<IntradayBoundsResponse>("intraday-bounds"),
    loadSnapshotData<TopGainersResponse>("top-gainers"),
    loadSnapshotData<UpperCircuitResponse>("upper-circuit"),
  ]);

  const fromBounds = bounds?.items.find(
    (item) => item.nse_ticker.toUpperCase() === ticker
  );
  if (fromBounds) {
    return {
      nse_ticker: fromBounds.nse_ticker.toUpperCase(),
      tech_tier: fromBounds.tech_tier,
      last_price: fromBounds.last_price,
      is_actionable_under_500: fromBounds.is_actionable_under_500,
      trade_suggestion: fromBounds.trade_suggestion,
    };
  }

  const fromGainers = gainers?.items.find(
    (item) => item.nse_ticker.toUpperCase() === ticker
  );
  if (fromGainers) {
    return {
      nse_ticker: fromGainers.nse_ticker.toUpperCase(),
      tech_tier: fromGainers.tech_tier,
      last_price: fromGainers.last_price,
      is_actionable_under_500: fromGainers.is_actionable_under_500,
      trade_suggestion: fromGainers.trade_suggestion,
    };
  }

  const fromUc = upperCircuit?.items.find(
    (item) => item.nse_ticker.toUpperCase() === ticker
  );
  if (fromUc) {
    return {
      nse_ticker: fromUc.nse_ticker.toUpperCase(),
      tech_tier: fromUc.tech_tier,
      last_price: fromUc.last_price,
      is_actionable_under_500: fromUc.is_actionable_under_500,
      trade_suggestion: fromUc.trade_suggestion,
    };
  }

  return null;
}

export async function GET() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    return NextResponse.json(
      {
        trades: [],
        storage: "local_fallback",
        fallback: true,
        detail: "DATABASE_URL is unset; using local browser ledger fallback.",
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const sql = neon(databaseUrl);
    let rows: DbPaperTradeRow[];
    try {
      rows = (await sql`
        SELECT
          id, nse_ticker, side, tech_tier, entry_price, quantity,
          stop_loss, target_price, status, exit_price, opened_utc, closed_utc, notes
        FROM paper_trades
        ORDER BY
          CASE WHEN status = 'OPEN' THEN 0 ELSE 1 END,
          opened_utc DESC
      `) as DbPaperTradeRow[];
    } catch {
      await ensurePaperTradesTable(sql);
      rows = (await sql`
        SELECT
          id, nse_ticker, side, tech_tier, entry_price, quantity,
          stop_loss, target_price, status, exit_price, opened_utc, closed_utc, notes
        FROM paper_trades
        ORDER BY
          CASE WHEN status = 'OPEN' THEN 0 ELSE 1 END,
          opened_utc DESC
      `) as DbPaperTradeRow[];
    }

    return NextResponse.json(
      {
        trades: rows.map(mapDbRow),
        storage: "neon",
        fallback: false,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Database unavailable";
    return NextResponse.json(
      {
        trades: [],
        storage: "local_fallback",
        fallback: true,
        detail: `Neon unavailable (${message}); falling back to local browser ledger.`,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }
}

export async function POST(request: Request) {
  let rawBody: Record<string, unknown>;
  try {
    rawBody = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { detail: "Invalid JSON payload." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const ticker =
    typeof rawBody.nse_ticker === "string"
      ? rawBody.nse_ticker.trim().toUpperCase()
      : "";
  const sideRaw =
    typeof rawBody.side === "string" ? rawBody.side.trim().toUpperCase() : "";
  const entryPrice = Number(rawBody.entry_price);
  const quantity = Math.floor(Number(rawBody.quantity));
  const stopLoss =
    rawBody.stop_loss === null || rawBody.stop_loss === undefined
      ? null
      : Number(rawBody.stop_loss);
  const targetPrice =
    rawBody.target_price === null || rawBody.target_price === undefined
      ? null
      : Number(rawBody.target_price);
  const notes =
    typeof rawBody.notes === "string" && rawBody.notes.trim().length > 0
      ? rawBody.notes.trim().slice(0, 400)
      : null;

  if (!ticker || !/^[A-Z0-9&._-]{1,24}$/.test(ticker)) {
    return NextResponse.json(
      { detail: "Valid nse_ticker is required." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (sideRaw !== "BUY" && sideRaw !== "SELL") {
    return NextResponse.json(
      { detail: "side must be 'BUY' or 'SELL'." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  const side: PaperTradeSide = sideRaw;

  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    return NextResponse.json(
      { detail: "entry_price must be a positive number." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!Number.isFinite(quantity) || quantity <= 0) {
    return NextResponse.json(
      { detail: "quantity must be a positive integer." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (stopLoss !== null && (!Number.isFinite(stopLoss) || stopLoss <= 0)) {
    return NextResponse.json(
      { detail: "stop_loss must be a positive number when provided." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (
    targetPrice !== null &&
    (!Number.isFinite(targetPrice) || targetPrice <= 0)
  ) {
    return NextResponse.json(
      { detail: "target_price must be a positive number when provided." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  // Strict Under-₹500 Tech Guardrail enforcement against latest validated snapshot
  const policy = await lookupTickerPolicy(ticker);
  if (!policy) {
    return NextResponse.json(
      {
        detail: `Guardrail blocked: '${ticker}' is not in the latest validated NSE-Pulse universe.`,
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const isTechEligible =
    policy.tech_tier === "CORE_CYBERSECURITY" ||
    policy.tech_tier === "HYBRID_IT_CYBER";
  const isPriceEligible = policy.last_price < 500 && entryPrice < 500;
  const isActionableSignal =
    policy.is_actionable_under_500 &&
    (policy.trade_suggestion === "BUY" || policy.trade_suggestion === "SELL");

  if (!isTechEligible || !isPriceEligible || !isActionableSignal) {
    const reason = !isTechEligible
      ? "Non-Tech stock (Monitor Only)"
      : !isPriceEligible
        ? `Price ₹${Math.max(policy.last_price, entryPrice).toFixed(2)} is ≥ ₹500`
        : "Signal is Monitor Only";
    return NextResponse.json(
      {
        detail: `Under-₹500 Tech Guardrail blocked paper trade for ${ticker}: ${reason}. Only actionable Core Cyber / Hybrid IT+Cyber picks under ₹500 may open BUY/SELL trades.`,
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const authoritativeTier: TechTier = policy.tech_tier;
  const roundedEntry = Number(entryPrice.toFixed(2));
  const roundedStop = stopLoss !== null ? Number(stopLoss.toFixed(2)) : null;
  const roundedTarget =
    targetPrice !== null ? Number(targetPrice.toFixed(2)) : null;

  const buildLocalTrade = (): PaperTrade => ({
    id: randomUUID(),
    nse_ticker: ticker,
    side,
    tech_tier: authoritativeTier,
    entry_price: roundedEntry,
    quantity,
    stop_loss: roundedStop,
    target_price: roundedTarget,
    status: "OPEN",
    exit_price: null,
    opened_utc: new Date().toISOString(),
    closed_utc: null,
    notes,
  });

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    return NextResponse.json(
      {
        trade: buildLocalTrade(),
        storage: "local_fallback",
        fallback: true,
        detail: "DATABASE_URL unset; store trade in browser localStorage.",
      },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const sql = neon(databaseUrl);
    let inserted: DbPaperTradeRow[];
    try {
      inserted = (await sql`
        INSERT INTO paper_trades (
          nse_ticker, side, tech_tier, entry_price, quantity,
          stop_loss, target_price, status, notes
        )
        VALUES (
          ${ticker}, ${side}, ${authoritativeTier}, ${roundedEntry}, ${quantity},
          ${roundedStop}, ${roundedTarget}, 'OPEN', ${notes}
        )
        RETURNING
          id, nse_ticker, side, tech_tier, entry_price, quantity,
          stop_loss, target_price, status, exit_price, opened_utc, closed_utc, notes
      `) as DbPaperTradeRow[];
    } catch {
      await ensurePaperTradesTable(sql);
      inserted = (await sql`
        INSERT INTO paper_trades (
          nse_ticker, side, tech_tier, entry_price, quantity,
          stop_loss, target_price, status, notes
        )
        VALUES (
          ${ticker}, ${side}, ${authoritativeTier}, ${roundedEntry}, ${quantity},
          ${roundedStop}, ${roundedTarget}, 'OPEN', ${notes}
        )
        RETURNING
          id, nse_ticker, side, tech_tier, entry_price, quantity,
          stop_loss, target_price, status, exit_price, opened_utc, closed_utc, notes
      `) as DbPaperTradeRow[];
    }

    const created = inserted[0] ? mapDbRow(inserted[0]) : buildLocalTrade();
    return NextResponse.json(
      {
        trade: created,
        storage: "neon",
        fallback: false,
      },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Database write failed";
    return NextResponse.json(
      {
        trade: buildLocalTrade(),
        storage: "local_fallback",
        fallback: true,
        detail: `Neon write failed (${message}); saved via local fallback.`,
      },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  }
}

export async function PATCH(request: Request) {
  let rawBody: Record<string, unknown>;
  try {
    rawBody = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { detail: "Invalid JSON payload." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const id = typeof rawBody.id === "string" ? rawBody.id.trim() : "";
  const exitPrice = Number(rawBody.exit_price);
  const notes =
    typeof rawBody.notes === "string" && rawBody.notes.trim().length > 0
      ? rawBody.notes.trim().slice(0, 400)
      : null;

  if (!id) {
    return NextResponse.json(
      { detail: "Trade id is required." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!Number.isFinite(exitPrice) || exitPrice <= 0) {
    return NextResponse.json(
      { detail: "exit_price must be a positive number." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const roundedExit = Number(exitPrice.toFixed(2));
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    return NextResponse.json(
      {
        trade: null,
        storage: "local_fallback",
        fallback: true,
        detail: "DATABASE_URL unset; close trade in browser localStorage.",
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const sql = neon(databaseUrl);
    const updated = (await sql`
      UPDATE paper_trades
      SET
        status = 'CLOSED',
        exit_price = ${roundedExit},
        closed_utc = NOW(),
        notes = COALESCE(${notes}, notes)
      WHERE id = ${id}::uuid AND status = 'OPEN'
      RETURNING
        id, nse_ticker, side, tech_tier, entry_price, quantity,
        stop_loss, target_price, status, exit_price, opened_utc, closed_utc, notes
    `) as DbPaperTradeRow[];

    if (!updated[0]) {
      return NextResponse.json(
        {
          trade: null,
          storage: "local_fallback",
          fallback: true,
          detail: "Open trade not found in Neon; syncing local fallback.",
        },
        { status: 200, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        trade: mapDbRow(updated[0]),
        storage: "neon",
        fallback: false,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Database update failed";
    return NextResponse.json(
      {
        trade: null,
        storage: "local_fallback",
        fallback: true,
        detail: `Neon update failed (${message}); closed via local fallback.`,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }
}
