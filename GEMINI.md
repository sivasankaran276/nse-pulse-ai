# NSE-Pulse AI — Antigravity Project Rules

## Architecture
- Monorepo: apps/web (Next.js App Router, TypeScript, Tailwind CSS) and services/ml-engine (Python FastAPI + LightGBM).
- Database: Neon PostgreSQL (with pgvector for news catalyst deduplication).

## Strict Financial Modeling Guardrails
- Always normalize timestamps to UTC with explicit IST/EST market-session tags.
- Enforce a strict 08:45 IST feature cutoff for all Next-Day Top Gainer predictions (zero look-ahead bias).
- Train and evaluate using walk-forward time splits only; never use random train/test shuffles on time-series data.
- Intraday High/Low predictions must output calibrated quantile bounds (q10, q50, q90) on normalized (High-Open)/Open and (Low-Open)/Open targets.

## UI Contract
- Dashboard must clearly separate: (1) Bullish vs. Bearish/Loss Risk Catalysts, (2) Next-Day Top Gainers Watchlist, (3) Stock Cards with Today's High/Low range bars, and (4) Intraday vs. Long-Term Picks split view.
