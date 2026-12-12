"""Automated Telegram Morning Pre-Open Alerts for NSE-Pulse AI (Phase 11).

Reads validated snapshots from data/processed/ and formats a crisp Markdown
morning brief covering:
  1. Active Momentum Sectors
  2. Top Actionable Tech < ₹500 BUY/SELL picks (with Predicted Low/High)
  3. Near Upper Circuit (<= 2.5%) alerts
  4. High-confidence Candlestick signals on Tech < ₹500 stocks

Supports --dry-run to preview the formatted Markdown message locally without
sending to Telegram. When TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is unset,
skips delivery gracefully with exit code 0 so GitHub Actions never fails.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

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


def send_telegram_alert(dry_run: bool = False) -> int:
    """Format and send (or dry-run print) the morning Telegram brief."""
    _ensure_utf8_stdout()
    load_dotenv(ML_ENGINE_DIR / ".env")
    load_dotenv(REPO_ROOT / ".env")

    message = build_morning_brief()

    if dry_run:
        print("[telegram_alerts] DRY-RUN MODE — Formatted Telegram Morning Brief:")
        print("-" * 64)
        print(message)
        print("-" * 64)
        print(f"[telegram_alerts] Payload length: {len(message)} chars (<= {TELEGRAM_MAX_LEN}).")
        return 0

    bot_token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.getenv("TELEGRAM_CHAT_ID", "").strip()

    if not bot_token or not chat_id:
        print(
            "[telegram_alerts] TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is unset — "
            "skipping Telegram delivery gracefully (exit 0)."
        )
        return 0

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

    message_id = data.get("result", {}).get("message_id")
    print(f"[telegram_alerts] Morning brief sent to Telegram chat {chat_id} (message_id={message_id}).")
    return 0


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Send NSE-Pulse AI Morning Pre-Open Brief via Telegram Bot API."
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Format and print the Telegram Markdown brief without making any network call.",
    )
    args = parser.parse_args()
    exit_code = send_telegram_alert(dry_run=args.dry_run)
    sys.exit(exit_code)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"[telegram_alerts] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
