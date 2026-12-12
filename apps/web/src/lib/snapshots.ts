import { readFile } from "node:fs/promises";
import path from "node:path";
import { neon } from "@neondatabase/serverless";
import { cacheLife } from "next/cache";
import { NextResponse } from "next/server";

export type SnapshotEndpoint =
  | "regime"
  | "catalysts"
  | "top-gainers"
  | "intraday-bounds"
  | "horizon-picks"
  | "upper-circuit"
  | "live-candlesticks"
  | "accuracy-scorecard";

const SNAPSHOT_FILE_MAP: Record<SnapshotEndpoint, string> = {
  regime: "sector_regimes.json",
  catalysts: "latest_catalysts.json",
  "top-gainers": "top_gainers.json",
  "intraday-bounds": "intraday_bounds.json",
  "horizon-picks": "horizon_picks.json",
  "upper-circuit": "upper_circuit.json",
  "live-candlesticks": "live_candlesticks.json",
  "accuracy-scorecard": "accuracy_scorecard.json",
};

const CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=300, stale-while-revalidate=60",
};

const LIVE_CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=60, stale-while-revalidate=30",
};

async function fetchNeonSnapshotCached(
  endpoint: SnapshotEndpoint,
  databaseUrl: string
): Promise<unknown | null> {
  "use cache";
  cacheLife({ revalidate: 300 });

  const sql = neon(databaseUrl);
  const rows = (await sql`
    SELECT payload
    FROM api_snapshots
    WHERE endpoint = ${endpoint}
    LIMIT 1
  `) as Array<{ payload: unknown }>;

  return rows.length > 0 && rows[0]?.payload ? rows[0].payload : null;
}

async function readLocalSnapshot(endpoint: SnapshotEndpoint): Promise<unknown> {
  const filename = SNAPSHOT_FILE_MAP[endpoint];
  const candidatePaths = [
    path.resolve(process.cwd(), "../../data/processed", filename),
    path.resolve(process.cwd(), "data/processed", filename),
  ];

  for (const filePath of candidatePaths) {
    try {
      const raw = await readFile(/*turbopackIgnore: true*/ filePath, "utf-8");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      // Ensure sector_regimes.json includes market_session_tag matching SectorRegimeResponse
      if (endpoint === "regime" && !("market_session_tag" in parsed)) {
        parsed.market_session_tag = "IST_PRE_OPEN";
      }
      return parsed;
    } catch {
      // Try next path candidate
    }
  }
  return null;
}

export async function loadSnapshotData<T = unknown>(
  endpoint: SnapshotEndpoint
): Promise<T | null> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    try {
      const payload = await fetchNeonSnapshotCached(endpoint, databaseUrl);
      if (payload !== null) {
        return payload as T;
      }
    } catch {
      // Fall through to local processed JSON snapshot if Neon is unreachable
    }
  }

  const localPayload = await readLocalSnapshot(endpoint);
  return localPayload !== null ? (localPayload as T) : null;
}

export async function serveSnapshot(
  endpoint: SnapshotEndpoint,
  transform?: (payload: unknown) => unknown
): Promise<NextResponse> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const headers =
    endpoint === "live-candlesticks" ? LIVE_CACHE_HEADERS : CACHE_HEADERS;

  if (databaseUrl) {
    try {
      const payload = await fetchNeonSnapshotCached(endpoint, databaseUrl);
      if (payload !== null) {
        const body = transform ? transform(payload) : payload;
        return NextResponse.json(body, {
          status: 200,
          headers,
        });
      }

      return NextResponse.json(
        {
          detail: `Snapshot '${endpoint}' not found in Neon api_snapshots table. Run publish_to_neon.py first.`,
        },
        { status: 404 }
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Database query failed";
      return NextResponse.json(
        {
          detail: `Failed to read '${endpoint}' from Neon PostgreSQL: ${message}`,
        },
        { status: 500 }
      );
    }
  }

  // Local fallback when DATABASE_URL is unset
  const localPayload = await readLocalSnapshot(endpoint);
  if (localPayload !== null) {
    const body = transform ? transform(localPayload) : localPayload;
    return NextResponse.json(body, {
      status: 200,
      headers,
    });
  }

  return NextResponse.json(
    {
      detail: `DATABASE_URL is unset and local snapshot '${SNAPSHOT_FILE_MAP[endpoint]}' was not found in data/processed/.`,
    },
    { status: 404 }
  );
}
