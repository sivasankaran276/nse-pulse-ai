import type { NextRequest } from "next/server";
import { serveSnapshot } from "@/lib/snapshots";

interface LiveCandlesticksPayload {
  generated_utc: string;
  timeframe: "5m" | "15m";
  supported_patterns: string[];
  signals: Array<{ timeframe: "5m" | "15m"; [key: string]: unknown }>;
}

export async function GET(request: NextRequest) {
  const tfParam = request.nextUrl.searchParams.get("timeframe");
  const timeframe = tfParam === "5m" || tfParam === "15m" ? tfParam : null;

  return serveSnapshot("live-candlesticks", (payload) => {
    if (!timeframe || !payload || typeof payload !== "object") {
      return payload;
    }
    const typed = payload as LiveCandlesticksPayload;
    return {
      ...typed,
      timeframe,
      signals: Array.isArray(typed.signals)
        ? typed.signals.filter((s) => s.timeframe === timeframe)
        : [],
    };
  });
}
