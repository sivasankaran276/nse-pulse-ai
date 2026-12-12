"""Automated Telegram Alerts (Morning Pre-Open & 15m Live Intraday) for NSE-Pulse AI.

Supports two modes:
  - --mode morning (default): Full 08:30 IST Morning Pre-Open Brief covering active
    momentum sectors, actionable Tech < ₹500 picks, near-UC alerts, and candlesticks.
  - --mode intraday: Deduplicated 15-minute LIVE Intraday Alert scanning:
      * upper_circuit.json (near_upper_circuit == True & is_actionable_under_500 == True)
      * live_candlesticks.json (Tech < ₹500, confidence >= 0.85, trade_suggestion in {BUY, SELL})
    Uses deterministic SHA-256 alert hashes backed by Neon's sent_telegram_alerts table
    so duplicate alerts are never re-sent across 15-minute ticks unless --force is passed.

Supports --dry-run to preview formatted Markdown locally without network/DB writes.
When TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is unset, skips delivery gracefully with exit 0.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

import httpx
from dotenv import load_dotenv

ML_ENGINE_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = ML_ENGINE_DIR.parent.parent
if str(ML_ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_ENGINE_DIR))

from app.schemas import (  # noqa: E402
    IntradayBoundsResponse,
    LiveCandlesticksResponse,
    MomentumStatus,
    SectorRegimeResponse,
    TechTier,
    TopGainersResponse,
    TradeSuggestion,
    UpperCircuitResponse,
)

PROCESSED_DIR = REPO_ROOT / "data" / "processed"
TELEGRAM_MAX_LEN = 4000
IST = timezone(timedelta(hours=5, minutes=30))
INTRADAY_CANDLESTICK_MIN_CONFIDENCE = 0.85

ENSURE_SENT_ALERTS_TABLE_SQL = """
CREATE TABLE IF NOT EXISTS sent_telegram_alerts (
    alert_hash TEXT PRIMARY KEY,
    trade_date DATE NOT NULL,
    alert_type TEXT NOT NULL,
    nse_ticker TEXT NOT NULL,
    summary TEXT NOT NULL,
    sent_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
"""

SELECT_SENT_ALERT_HASHES_SQL = """
SELECT alert_hash
FROM sent_telegram_alerts
WHERE alert_hash = ANY(%(hashes)s);
"""

INSERT_SENT_ALERT_SQL = """
INSERT INTO sent_telegram_alerts (
    alert_hash,
    trade_date,
    alert_type,
    nse_ticker,
    summary,
    sent_utc
)
VALUES (
    %(alert_hash)s,
    %(trade_date)s,
    %(alert_type)s,
    %(nse_ticker)s,
    %(summary)s,
    NOW()
)
ON CONFLICT (alert_hash) DO NOTHING;
"""


@dataclass(frozen=True)
class IntradayAlertCandidate:
    """Single deduplicated intraday alert candidate."""

    alert_hash: str
    trade_date: date
    alert_type: Literal["UPPER_CIRCUIT", "CANDLESTICK"]
    nse_ticker: str
    pattern_name: str
    timeframe: str
    detected_at_utc: str
    summary: str
    markdown_line: str


def compute_alert_hash(
    trade_date: date | str,
    alert_type: str,
    nse_ticker: str,
    pattern_name: str,
    timeframe: str,
    detected_at_utc: str,
) -> str:
    """Compute a deterministic SHA-256 hash for an intraday Telegram alert."""
    raw_key = "|".join(
        [
            str(trade_date).strip(),
            alert_type.strip().upper(),
            nse_ticker.strip().upper(),
            pattern_name.strip(),
            timeframe.strip(),
            detected_at_utc.strip(),
        ]
    )
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


def _ensure_utf8_stdout() -> None:
    """Prevent UnicodeEncodeError on Windows cp1252 terminals when printing ₹."""
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def _is_actionable_tech_under_500(
    tech_tier: TechTier,
    last_price: float,
    is_actionable_under_500: bool,
) -> bool:
    return (
        is_actionable_under_500
        and tech_tier != TechTier.NON_TECH
        and last_price < 500.0
    )


def _tier_label(tier: TechTier) -> str:
    if tier == TechTier.CORE_CYBERSECURITY:
        return "Core Cyber"
    if tier == TechTier.HYBRID_IT_CYBER:
        return "Hybrid IT+Cyber"
    return "Non-Tech"


def _safe_md(text: str) -> str:
    """Escape characters that break legacy Telegram Markdown outside code spans."""
    return text.replace("_", " ").replace("*", "").replace("`", "")


def _format_action_tag(
    tech_tier: TechTier,
    last_price: float,
    is_actionable_under_500: bool,
    suggestion: TradeSuggestion,
) -> str:
    if _is_actionable_tech_under_500(tech_tier, last_price, is_actionable_under_500):
        if suggestion == TradeSuggestion.BUY:
            return "BUY"
        if suggestion == TradeSuggestion.SELL:
            return "SELL"
    return "MONITOR ONLY"


def build_morning_brief() -> str:
    """Load validated snapshots from data/processed/ and build the Markdown brief."""
    regime = SectorRegimeResponse.model_validate_json(
        (PROCESSED_DIR / "sector_regimes.json").read_text(encoding="utf-8")
    )
    top_gainers = TopGainersResponse.model_validate_json(
        (PROCESSED_DIR / "top_gainers.json").read_text(encoding="utf-8")
    )
    intraday_bounds = IntradayBoundsResponse.model_validate_json(
        (PROCESSED_DIR / "intraday_bounds.json").read_text(encoding="utf-8")
    )
    upper_circuit = UpperCircuitResponse.model_validate_json(
        (PROCESSED_DIR / "upper_circuit.json").read_text(encoding="utf-8")
    )
    live_candlesticks = LiveCandlesticksResponse.model_validate_json(
        (PROCESSED_DIR / "live_candlesticks.json").read_text(encoding="utf-8")
    )

    lines: list[str] = [
        f"*NSE-Pulse AI — Morning Pre-Open Brief ({regime.trade_date})*",
        f"Cutoff: `08:45 IST (03:15 UTC)` | Model: `{top_gainers.model_version}`",
        "",
    ]

    # 1. Active Momentum Sectors
    active_sectors = [
        r
        for r in regime.regimes
        if r.momentum_status in (MomentumStatus.ACTIVE, MomentumStatus.LEADING)
    ]
    active_sectors.sort(key=lambda r: r.rs_20d, reverse=True)

    lines.append("*1. Active Momentum Sectors*")
    if active_sectors:
        for sec in active_sectors:
            rs_pct = sec.rs_20d * 100.0
            sign = "+" if rs_pct >= 0 else ""
            lines.append(
                f"• *{_safe_md(sec.sector_name)}* — RS 20D `{sign}{rs_pct:.2f}%` | ADX `{sec.adx_14:.1f}` ({_safe_md(sec.momentum_status.value)})"
            )
    else:
        lines.append("• No sectors currently in ACTIVE/LEADING regime.")
    lines.append("")

    # 2. Top Actionable Tech < ₹500 BUY/SELL Picks (with Predicted Low/High)
    bounds_by_ticker = {item.nse_ticker: item for item in intraday_bounds.items}
    gainer_rank_by_ticker = {
        item.nse_ticker: item.top_gainer_rank for item in top_gainers.items
    }

    actionable_picks = [
        item
        for item in intraday_bounds.items
        if _is_actionable_tech_under_500(
            item.tech_tier, item.last_price, item.is_actionable_under_500
        )
        and item.trade_suggestion in (TradeSuggestion.BUY, TradeSuggestion.SELL)
    ]
    actionable_picks.sort(
        key=lambda item: (
            0 if item.tech_tier == TechTier.CORE_CYBERSECURITY else 1,
            -item.confidence,
            gainer_rank_by_ticker.get(item.nse_ticker, 999),
        )
    )

    lines.append(f"*2. Top Actionable Tech < ₹500 Picks ({len(actionable_picks)} active)*")
    if actionable_picks:
        for item in actionable_picks[:6]:
            rank = gainer_rank_by_ticker.get(item.nse_ticker)
            rank_str = f" #{rank}" if rank is not None else ""
            lines.append(
                f"• `{item.nse_ticker}` (*{item.trade_suggestion.value}* · {_tier_label(item.tech_tier)}{rank_str}) "
                f"LTP `₹{item.last_price:.2f}` | Pred `₹{item.pred_low:.2f}–₹{item.pred_high:.2f}` "
                f"| Conf `{item.confidence * 100:.0f}%`"
            )
    else:
        lines.append("• No actionable Tech < ₹500 BUY/SELL signals for this session.")
    lines.append("")

    # 3. Near Upper Circuit (<= 2.5%) Alerts
    near_uc = [
        item
        for item in upper_circuit.items
        if item.distance_to_upper_circuit_pct <= 2.5
    ]
    near_uc.sort(key=lambda item: item.distance_to_upper_circuit_pct)

    lines.append("*3. Near Upper Circuit (<= 2.5%) Alerts*")
    if near_uc:
        for item in near_uc[:5]:
            action_tag = _format_action_tag(
                item.tech_tier,
                item.last_price,
                item.is_actionable_under_500,
                item.trade_suggestion,
            )
            lines.append(
                f"• `{item.nse_ticker}` ({action_tag}) LTP `₹{item.last_price:.2f}` -> UC `₹{item.upper_circuit_price:.2f}` "
                f"({item.circuit_band_pct}% band, `{item.distance_to_upper_circuit_pct:.2f}%` away)"
            )
    else:
        closest = sorted(
            upper_circuit.items, key=lambda item: item.distance_to_upper_circuit_pct
        )[:3]
        lines.append("• 0 stocks within 2.5% of Upper Circuit. Closest watchlist:")
        for item in closest:
            action_tag = _format_action_tag(
                item.tech_tier,
                item.last_price,
                item.is_actionable_under_500,
                item.trade_suggestion,
            )
            lines.append(
                f"  - `{item.nse_ticker}` ({action_tag}): `{item.distance_to_upper_circuit_pct:.2f}%` to UC `₹{item.upper_circuit_price:.2f}`"
            )
    lines.append("")

    # 4. High-Confidence Candlestick Signals on Tech < ₹500 stocks
    tech_candles = [
        sig
        for sig in live_candlesticks.signals
        if _is_actionable_tech_under_500(
            sig.tech_tier, sig.last_price, sig.is_actionable_under_500
        )
    ]
    high_conf_candles = [sig for sig in tech_candles if sig.confidence >= 0.65]
    selected_candles = high_conf_candles if high_conf_candles else tech_candles
    selected_candles.sort(key=lambda s: s.confidence, reverse=True)

    lines.append("*4. High-Confidence Candlestick Signals (Tech < ₹500)*")
    if selected_candles:
        for sig in selected_candles[:6]:
            action_tag = _format_action_tag(
                sig.tech_tier,
                sig.last_price,
                sig.is_actionable_under_500,
                sig.trade_suggestion,
            )
            b = bounds_by_ticker.get(sig.nse_ticker)
            range_hint = (
                f" | Pred `₹{b.pred_low:.2f}–₹{b.pred_high:.2f}`" if b else ""
            )
            lines.append(
                f"• `{sig.nse_ticker}` ({action_tag}) *{_safe_md(sig.pattern_name)}* "
                f"[{sig.timeframe} · {sig.pattern_bias}] Conf `{sig.confidence * 100:.0f}%` @ `₹{sig.last_price:.2f}`{range_hint}"
            )
    else:
        lines.append("• No live candlestick patterns triggered on Tech < ₹500 stocks.")

    lines.append("")
    lines.append("_Strict Under-₹500 Tech Guardrail active · Research terminal only._")

    message = "\n".join(lines)
    if len(message) > TELEGRAM_MAX_LEN:
        message = message[: TELEGRAM_MAX_LEN - 20].rstrip() + "\n_(truncated)_"
    return message


def collect_intraday_alerts() -> tuple[date, list[IntradayAlertCandidate], UpperCircuitResponse]:
    """Scan upper_circuit.json and live_candlesticks.json for actionable intraday alerts."""
    upper_circuit = UpperCircuitResponse.model_validate_json(
        (PROCESSED_DIR / "upper_circuit.json").read_text(encoding="utf-8")
    )
    live_candlesticks = LiveCandlesticksResponse.model_validate_json(
        (PROCESSED_DIR / "live_candlesticks.json").read_text(encoding="utf-8")
    )

    # Use live IST trade date (or snapshot trade_date if ahead) so hashes stay scoped per session day.
    today_ist = datetime.now(IST).date()
    alert_trade_date = max(upper_circuit.trade_date, today_ist)
    uc_detected_key = alert_trade_date.isoformat()

    candidates: list[IntradayAlertCandidate] = []

    # 1. Near Upper Circuit alerts on actionable Tech < ₹500 stocks
    uc_matches = [
        item
        for item in upper_circuit.items
        if item.near_upper_circuit and item.is_actionable_under_500
    ]
    uc_matches.sort(key=lambda item: item.distance_to_upper_circuit_pct)

    for item in uc_matches:
        action_tag = _format_action_tag(
            item.tech_tier,
            item.last_price,
            item.is_actionable_under_500,
            item.trade_suggestion,
        )
        alert_hash = compute_alert_hash(
            trade_date=alert_trade_date,
            alert_type="UPPER_CIRCUIT",
            nse_ticker=item.nse_ticker,
            pattern_name="NEAR_UPPER_CIRCUIT",
            timeframe="1d",
            detected_at_utc=uc_detected_key,
        )
        summary = (
            f"{item.nse_ticker} ({action_tag}) LTP ₹{item.last_price:.2f} -> "
            f"UC ₹{item.upper_circuit_price:.2f} ({item.circuit_band_pct}% band, "
            f"{item.distance_to_upper_circuit_pct:.2f}% away)"
        )
        md_line = (
            f"• `{item.nse_ticker}` (*{action_tag}* · {_tier_label(item.tech_tier)}) "
            f"LTP `₹{item.last_price:.2f}` -> UC `₹{item.upper_circuit_price:.2f}` "
            f"({item.circuit_band_pct}% band, `{item.distance_to_upper_circuit_pct:.2f}%` away)"
        )
        candidates.append(
            IntradayAlertCandidate(
                alert_hash=alert_hash,
                trade_date=alert_trade_date,
                alert_type="UPPER_CIRCUIT",
                nse_ticker=item.nse_ticker,
                pattern_name="NEAR_UPPER_CIRCUIT",
                timeframe="1d",
                detected_at_utc=uc_detected_key,
                summary=summary,
                markdown_line=md_line,
            )
        )

    # 2. High-confidence (>= 0.85) Candlestick BUY/SELL signals on Tech < ₹500 stocks
    candle_matches = [
        sig
        for sig in live_candlesticks.signals
        if _is_actionable_tech_under_500(
            sig.tech_tier, sig.last_price, sig.is_actionable_under_500
        )
        and sig.confidence >= INTRADAY_CANDLESTICK_MIN_CONFIDENCE
        and sig.trade_suggestion in (TradeSuggestion.BUY, TradeSuggestion.SELL)
    ]
    candle_matches.sort(key=lambda s: (s.confidence, s.detected_at_utc), reverse=True)

    for sig in candle_matches:
        detected_iso = sig.detected_at_utc.astimezone(timezone.utc).isoformat()
        detected_ist = sig.detected_at_utc.astimezone(IST).strftime("%H:%M IST")
        alert_hash = compute_alert_hash(
            trade_date=alert_trade_date,
            alert_type="CANDLESTICK",
            nse_ticker=sig.nse_ticker,
            pattern_name=sig.pattern_name,
            timeframe=sig.timeframe,
            detected_at_utc=detected_iso,
        )
        summary = (
            f"{sig.nse_ticker} ({sig.trade_suggestion.value}) {sig.pattern_name} "
            f"[{sig.timeframe} · {sig.pattern_bias}] Conf {sig.confidence * 100:.0f}% "
            f"@ ₹{sig.last_price:.2f} ({detected_ist})"
        )
        md_line = (
            f"• `{sig.nse_ticker}` (*{sig.trade_suggestion.value}* · {_tier_label(sig.tech_tier)}) "
            f"*{_safe_md(sig.pattern_name)}* [{sig.timeframe} · {sig.pattern_bias}] "
            f"Conf `{sig.confidence * 100:.0f}%` @ `₹{sig.last_price:.2f}` ({detected_ist})"
        )
        candidates.append(
            IntradayAlertCandidate(
                alert_hash=alert_hash,
                trade_date=alert_trade_date,
                alert_type="CANDLESTICK",
                nse_ticker=sig.nse_ticker,
                pattern_name=sig.pattern_name,
                timeframe=sig.timeframe,
                detected_at_utc=detected_iso,
                summary=summary,
                markdown_line=md_line,
            )
        )

    return alert_trade_date, candidates, upper_circuit


def _fetch_sent_alert_hashes(
    hashes: list[str],
    database_url: str,
    *,
    dry_run: bool = False,
) -> set[str]:
    """Query Neon sent_telegram_alerts for already-sent alert hashes."""
    if not database_url or not hashes:
        return set()
    try:
        import psycopg

        with psycopg.connect(database_url, connect_timeout=10) as conn:
            with conn.cursor() as cur:
                if not dry_run:
                    cur.execute(ENSURE_SENT_ALERTS_TABLE_SQL)
                cur.execute(SELECT_SENT_ALERT_HASHES_SQL, {"hashes": hashes})
                rows = cur.fetchall()
            if not dry_run:
                conn.commit()
        return {str(row[0]) for row in rows}
    except Exception as exc:
        if dry_run:
            print(
                f"[telegram_alerts] DRY-RUN dedup lookup skipped ({type(exc).__name__}: {exc})."
            )
            return set()
        raise


def _record_sent_alerts(
    alerts: list[IntradayAlertCandidate],
    database_url: str,
) -> int:
    """Insert sent alert hashes into Neon sent_telegram_alerts idempotently."""
    if not database_url or not alerts:
        return 0
    import psycopg

    rows = [
        {
            "alert_hash": a.alert_hash,
            "trade_date": a.trade_date,
            "alert_type": a.alert_type,
            "nse_ticker": a.nse_ticker,
            "summary": a.summary,
        }
        for a in alerts
    ]
    with psycopg.connect(database_url, connect_timeout=10) as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute(ENSURE_SENT_ALERTS_TABLE_SQL)
                cur.executemany(INSERT_SENT_ALERT_SQL, rows)
    return len(rows)


def build_intraday_alert_message(
    trade_date: date,
    alerts: list[IntradayAlertCandidate],
    upper_circuit: UpperCircuitResponse,
    *,
    forced: bool = False,
) -> str:
    """Format a crisp NSE-Pulse LIVE Intraday Alert Markdown message."""
    now_ist_str = datetime.now(IST).strftime("%H:%M IST")
    force_tag = " · Forced" if forced else ""
    lines: list[str] = [
        f"*NSE-Pulse LIVE Intraday Alert ({trade_date} · {now_ist_str}{force_tag})*",
        "",
    ]

    uc_alerts = [a for a in alerts if a.alert_type == "UPPER_CIRCUIT"]
    candle_alerts = [a for a in alerts if a.alert_type == "CANDLESTICK"]

    if uc_alerts:
        lines.append(f"*Upper Circuit Proximity — Tech < ₹500 ({len(uc_alerts)})*")
        for a in uc_alerts[:8]:
            lines.append(a.markdown_line)
        lines.append("")

    if candle_alerts:
        lines.append(
            f"*High-Confidence Candlesticks (>=85% · Tech < ₹500) ({len(candle_alerts)})*"
        )
        for a in candle_alerts[:8]:
            lines.append(a.markdown_line)
        lines.append("")

    if not uc_alerts and not candle_alerts:
        lines.append(
            "• 0 active Near-UC or >=85% Tech < ₹500 Candlestick triggers at this check."
        )
        tech_uc_watch = [
            item for item in upper_circuit.items if item.is_actionable_under_500
        ]
        tech_uc_watch.sort(key=lambda item: item.distance_to_upper_circuit_pct)
        if tech_uc_watch:
            lines.append("*Closest Tech < ₹500 UC Watchlist:*")
            for item in tech_uc_watch[:3]:
                action_tag = _format_action_tag(
                    item.tech_tier,
                    item.last_price,
                    item.is_actionable_under_500,
                    item.trade_suggestion,
                )
                lines.append(
                    f"  - `{item.nse_ticker}` ({action_tag}) LTP `₹{item.last_price:.2f}` -> "
                    f"UC `₹{item.upper_circuit_price:.2f}` (`{item.distance_to_upper_circuit_pct:.2f}%` away)"
                )
        lines.append("")

    lines.append(
        "_Deduplicated 15m live scanner · Strict Under-₹500 Tech Guardrail · Research only._"
    )

    message = "\n".join(lines)
    if len(message) > TELEGRAM_MAX_LEN:
        message = message[: TELEGRAM_MAX_LEN - 20].rstrip() + "\n_(truncated)_"
    return message


def _post_telegram_message(bot_token: str, chat_id: str, message: str) -> int | None:
    """Deliver Markdown message via Telegram Bot API and return message_id."""
    url = f"https://api.telegram.org/bot{bot_token}/sendMessage"
    payload = {
        "chat_id": chat_id,
        "text": message,
        "parse_mode": "Markdown",
        "disable_web_page_preview": True,
    }

    with httpx.Client(timeout=20.0) as client:
        response = client.post(url, json=payload)

    if response.status_code != 200:
        raise RuntimeError(
            f"Telegram Bot API returned HTTP {response.status_code}: {response.text[:300]}"
        )

    data = response.json()
    if not data.get("ok"):
        raise RuntimeError(f"Telegram Bot API error: {data}")

    return data.get("result", {}).get("message_id")


def send_telegram_alert(
    dry_run: bool = False,
    mode: Literal["morning", "intraday"] = "morning",
    force: bool = False,
) -> int:
    """Format and send (or dry-run print) morning or deduplicated intraday Telegram alerts."""
    _ensure_utf8_stdout()
    load_dotenv(ML_ENGINE_DIR / ".env")
    load_dotenv(REPO_ROOT / ".env")

    if mode == "morning":
        message = build_morning_brief()
        if dry_run:
            print("[telegram_alerts] DRY-RUN MODE — Formatted Telegram Morning Brief:")
            print("-" * 64)
            print(message)
            print("-" * 64)
            print(
                f"[telegram_alerts] Payload length: {len(message)} chars (<= {TELEGRAM_MAX_LEN})."
            )
            return 0

        bot_token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
        chat_id = os.getenv("TELEGRAM_CHAT_ID", "").strip()
        if not bot_token or not chat_id:
            print(
                "[telegram_alerts] TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is unset — "
                "skipping Telegram delivery gracefully (exit 0)."
            )
            return 0

        message_id = _post_telegram_message(bot_token, chat_id, message)
        print(
            f"[telegram_alerts] Morning brief sent to Telegram chat {chat_id} "
            f"(message_id={message_id})."
        )
        return 0

    # --- Intraday Deduplicated Mode ---
    database_url = os.getenv("DATABASE_URL", "").strip()
    trade_date, candidates, upper_circuit = collect_intraday_alerts()
    candidate_hashes = [c.alert_hash for c in candidates]
    sent_hashes = _fetch_sent_alert_hashes(candidate_hashes, database_url, dry_run=dry_run)
    new_alerts = [c for c in candidates if c.alert_hash not in sent_hashes]

    print(
        f"[telegram_alerts] Intraday scan (trade_date={trade_date}): "
        f"candidates={len(candidates)}, already_sent={len(sent_hashes)}, "
        f"new={len(new_alerts)}, force={force}"
    )

    if not new_alerts and not force:
        print("[telegram_alerts] No new intraday alerts to send")
        return 0

    alerts_to_send = new_alerts if new_alerts else candidates
    forced_resend = force and not new_alerts
    message = build_intraday_alert_message(
        trade_date=trade_date,
        alerts=alerts_to_send,
        upper_circuit=upper_circuit,
        forced=forced_resend,
    )

    if dry_run:
        print("[telegram_alerts] DRY-RUN MODE — Formatted NSE-Pulse LIVE Intraday Alert:")
        print("-" * 64)
        print(message)
        print("-" * 64)
        for a in alerts_to_send:
            print(f"  hash={a.alert_hash[:16]}... | {a.alert_type} | {a.nse_ticker} | {a.summary}")
        print(
            f"[telegram_alerts] Payload length: {len(message)} chars (<= {TELEGRAM_MAX_LEN})."
        )
        return 0

    bot_token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.getenv("TELEGRAM_CHAT_ID", "").strip()
    if not bot_token or not chat_id:
        print(
            "[telegram_alerts] TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is unset — "
            "skipping Telegram delivery gracefully (exit 0)."
        )
        return 0

    message_id = _post_telegram_message(bot_token, chat_id, message)
    recorded = _record_sent_alerts(alerts_to_send, database_url) if database_url else 0
    print(
        f"[telegram_alerts] LIVE Intraday Alert sent to Telegram chat {chat_id} "
        f"(message_id={message_id}, alerts={len(alerts_to_send)}, recorded_hashes={recorded})."
    )
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Send NSE-Pulse AI Morning Pre-Open Brief or Deduplicated Live Intraday Alerts via Telegram."
    )
    parser.add_argument(
        "--mode",
        choices=["morning", "intraday"],
        default="morning",
        help="Alert mode: 'morning' (default 08:30 IST brief) or 'intraday' (deduplicated live alerts).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Format and print the Telegram Markdown message without sending or writing dedup hashes.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Send intraday alert even when zero new/unsent alerts exist (useful for manual dispatch tests).",
    )
    args = parser.parse_args()
    exit_code = send_telegram_alert(
        dry_run=args.dry_run,
        mode=args.mode,
        force=args.force,
    )
    sys.exit(exit_code)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[telegram_alerts] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
