"""News & regulatory catalyst ingestion and NLP scoring pipeline for NSE-Pulse AI.

Fetches headlines from:
  1. CISA Cybersecurity Advisories RSS
  2. US Federal Register API
  3. Finnhub Market News API (or realistic built-in fallback if FINNHUB_API_KEY is unset)

Scores each headline with google-genai structured JSON output (or a deterministic
rule/keyword fallback if GEMINI_API_KEY is unset), maps affected US themes to NSE
tickers via services/ml-engine/data/us_india_exposure.json, validates against
CatalystsResponse in app/schemas.py, and writes data/processed/latest_catalysts.json.
"""

from __future__ import annotations

import email.utils
import json
import os
import sys
import xml.etree.ElementTree as ET
from datetime import datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any
from uuid import NAMESPACE_URL, uuid5
from zoneinfo import ZoneInfo

import httpx
from dotenv import load_dotenv
from pydantic import BaseModel, Field

ML_ENGINE_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = ML_ENGINE_DIR.parent.parent
if str(ML_ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_ENGINE_DIR))

from app.schemas import (  # noqa: E402
    AffectedTickerExposure,
    CatalystItem,
    CatalystPolarity,
    CatalystsResponse,
    CatalystType,
    MarketSessionTag,
)

EXPOSURE_PATH = ML_ENGINE_DIR / "data" / "us_india_exposure.json"
OUTPUT_JSON_PATH = REPO_ROOT / "data" / "processed" / "latest_catalysts.json"

CISA_RSS_URL = "https://www.cisa.gov/cybersecurity-advisories/all.xml"
FEDERAL_REGISTER_URL = "https://www.federalregister.gov/api/v1/documents.json"
FINNHUB_NEWS_URL = "https://finnhub.io/api/v1/news"

ET_TZ = ZoneInfo("America/New_York")
IST_TZ = ZoneInfo("Asia/Kolkata")


class CatalystScorePayload(BaseModel):
    """Structured LLM / rule-engine scoring output for a single headline."""

    polarity: CatalystPolarity
    catalyst_type: CatalystType
    affected_us_themes: list[str] = Field(default_factory=list)
    urgency_days: int = Field(..., ge=0, le=365)
    confidence: float = Field(..., ge=0.0, le=1.0)


def load_theme_exposures(exposure_path: Path) -> tuple[list[str], dict[str, list[AffectedTickerExposure]]]:
    """Load valid US themes and mapped NSE ticker exposures."""
    raw = json.loads(exposure_path.read_text(encoding="utf-8"))
    by_theme: dict[str, list[AffectedTickerExposure]] = {}
    for row in raw.get("mappings", []):
        exposure = AffectedTickerExposure(**row)
        by_theme.setdefault(exposure.us_theme, []).append(exposure)
    return list(by_theme.keys()), by_theme


def classify_market_session(dt_utc: datetime) -> MarketSessionTag:
    """Classify a UTC timestamp into an explicit IST/EST market-session tag."""
    dt_utc = dt_utc.astimezone(timezone.utc)
    dt_ist = dt_utc.astimezone(IST_TZ)
    dt_et = dt_utc.astimezone(ET_TZ)

    # Check IST trading window first (09:00-15:30 IST on weekdays)
    if dt_ist.weekday() < 5:
        ist_t = dt_ist.time()
        if time(9, 0) <= ist_t < time(9, 15):
            return MarketSessionTag.IST_PRE_OPEN
        if time(9, 15) <= ist_t <= time(15, 30):
            return MarketSessionTag.IST_REGULAR
        if time(15, 30) < ist_t <= time(17, 0):
            return MarketSessionTag.IST_POST_CLOSE

    # Check US Eastern session (04:00-20:00 ET on weekdays)
    if dt_et.weekday() < 5:
        et_t = dt_et.time()
        if time(4, 0) <= et_t < time(9, 30):
            return MarketSessionTag.US_PRE_MARKET
        if time(9, 30) <= et_t <= time(16, 0):
            return MarketSessionTag.US_REGULAR
        if time(16, 0) < et_t <= time(20, 0):
            return MarketSessionTag.US_AFTER_HOURS

    if dt_ist.weekday() >= 5 and dt_et.weekday() >= 5:
        return MarketSessionTag.WEEKEND_HOLIDAY

    return MarketSessionTag.IST_PRE_OPEN


def _parse_datetime_utc(raw_ts: str | int | float | None, default_utc: datetime) -> datetime:
    """Parse RFC 2822, ISO-8601, or UNIX epoch timestamps into UTC."""
    if raw_ts is None:
        return default_utc
    if isinstance(raw_ts, (int, float)):
        return datetime.fromtimestamp(float(raw_ts), tz=timezone.utc)

    text = str(raw_ts).strip()
    if not text:
        return default_utc
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.astimezone(timezone.utc)
    except ValueError:
        pass

    try:
        parsed_rfc = email.utils.parsedate_to_datetime(text)
        if parsed_rfc.tzinfo is None:
            parsed_rfc = parsed_rfc.replace(tzinfo=timezone.utc)
        return parsed_rfc.astimezone(timezone.utc)
    except Exception:
        return default_utc


def fetch_cisa_advisories(client: httpx.Client, limit: int = 8) -> list[dict[str, Any]]:
    """Fetch recent cybersecurity advisories from CISA RSS feed."""
    items: list[dict[str, Any]] = []
    now_utc = datetime.now(timezone.utc)
    try:
        resp = client.get(CISA_RSS_URL)
        resp.raise_for_status()
        root = ET.fromstring(resp.text)
        for item_el in root.findall("./channel/item")[:limit]:
            title = (item_el.findtext("title") or "").strip()
            link = (item_el.findtext("link") or "").strip() or None
            pub_date = item_el.findtext("pubDate")
            if title:
                items.append(
                    {
                        "source": "CISA_ADVISORY",
                        "headline": title,
                        "published_utc": _parse_datetime_utc(pub_date, now_utc),
                        "source_url": link,
                    }
                )
    except Exception as exc:
        print(f"[ingest_catalysts] CISA RSS fetch skipped ({exc}); continuing.")
    return items


def fetch_federal_register(client: httpx.Client, limit: int = 8) -> list[dict[str, Any]]:
    """Fetch recent tech, semiconductor, FDA, and cyber documents from Federal Register API."""
    items: list[dict[str, Any]] = []
    now_utc = datetime.now(timezone.utc)
    params = {
        "per_page": limit,
        "order": "newest",
        "conditions[term]": "semiconductor OR cybersecurity OR FDA OR artificial intelligence OR tariff",
    }
    try:
        resp = client.get(FEDERAL_REGISTER_URL, params=params)
        resp.raise_for_status()
        data = resp.json()
        for doc in data.get("results", []):
            title = (doc.get("title") or "").strip()
            url = (doc.get("html_url") or "").strip() or None
            pub_date = doc.get("publication_date")
            if title:
                items.append(
                    {
                        "source": "FEDERAL_REGISTER",
                        "headline": title,
                        "published_utc": _parse_datetime_utc(pub_date, now_utc),
                        "source_url": url,
                    }
                )
    except Exception as exc:
        print(f"[ingest_catalysts] Federal Register API fetch skipped ({exc}); continuing.")
    return items


def _fallback_finnhub_headlines(now_utc: datetime) -> list[dict[str, Any]]:
    """Realistic built-in sample fallback when FINNHUB_API_KEY is unset."""
    return [
        {
            "source": "US_NSA_DIRECTIVE_SAMPLE",
            "headline": "US NSA issues CNSA 2.0 post-quantum cryptography migration directive for enterprise cloud contractors",
            "published_utc": now_utc - timedelta(hours=3),
            "source_url": "https://www.nsa.gov/Cybersecurity/Post-Quantum-Cybersecurity-Resources/",
        },
        {
            "source": "FINNHUB_SAMPLE",
            "headline": "US hyperscalers lift 2027 enterprise AI cloud infrastructure capex guidance by 18%",
            "published_utc": now_utc - timedelta(hours=5),
            "source_url": None,
        },
        {
            "source": "FINNHUB_SAMPLE",
            "headline": "US FDA issues Form 483 inspection observations on sterile injectable export facility",
            "published_utc": now_utc - timedelta(hours=6),
            "source_url": None,
        },
        {
            "source": "FINNHUB_SAMPLE",
            "headline": "US CHIPS office approves new semiconductor packaging and EMS supply chain expansion grants",
            "published_utc": now_utc - timedelta(hours=8),
            "source_url": None,
        },
        {
            "source": "FINNHUB_SAMPLE",
            "headline": "Spot gold surges to record high as Treasury yields slip ahead of Federal Reserve policy minutes",
            "published_utc": now_utc - timedelta(hours=9),
            "source_url": None,
        },
    ]


def fetch_finnhub_or_fallback(client: httpx.Client, api_key: str | None, limit: int = 8) -> list[dict[str, Any]]:
    """Fetch Finnhub technology/general headlines or return realistic fallback samples."""
    now_utc = datetime.now(timezone.utc)
    if not api_key:
        print("[ingest_catalysts] FINNHUB_API_KEY unset; using built-in sample headlines (incl. NSA PQC directive).")
        return _fallback_finnhub_headlines(now_utc)

    items: list[dict[str, Any]] = []
    try:
        resp = client.get(FINNHUB_NEWS_URL, params={"category": "technology", "token": api_key})
        resp.raise_for_status()
        for row in resp.json()[:limit]:
            headline = (row.get("headline") or "").strip()
            if headline:
                items.append(
                    {
                        "source": f"FINNHUB_{(row.get('source') or 'NEWS').upper()}",
                        "headline": headline,
                        "published_utc": _parse_datetime_utc(row.get("datetime"), now_utc),
                        "source_url": (row.get("url") or "").strip() or None,
                    }
                )
    except Exception as exc:
        print(f"[ingest_catalysts] Finnhub API error ({exc}); using built-in fallback.")

    if not items:
        return _fallback_finnhub_headlines(now_utc)
    return items


def _rule_based_score(headline: str, source: str, valid_themes: list[str]) -> CatalystScorePayload:
    """Deterministic keyword/rule fallback scorer when GEMINI_API_KEY is unset."""
    text = f"{source} {headline}".lower()

    themes: list[str] = []
    theme_rules: list[tuple[str, tuple[str, ...]]] = [
        (
            "Post-Quantum Cryptography & Cybersecurity",
            ("quantum", "pqc", "cnsa", "cyber", "cisa", "ransomware", "vulnerability", "zero-day", "nsa", "encryption"),
        ),
        (
            "Enterprise AI/Cloud IT",
            ("ai", "artificial intelligence", "cloud", "hyperscaler", "saas", "software", "capex", "data center"),
        ),
        (
            "US Pharma/FDA",
            ("fda", "pharma", "drug", "biologics", "form 483", "anda", "clinical", "injectable"),
        ),
        (
            "Semiconductors/EMS",
            ("semiconductor", "chip", "chips", "ems", "fab", "wafer", "packaging", "gpu", "electronics"),
        ),
        (
            "Gold/Safe-Haven",
            ("gold", "bullion", "safe-haven", "treasury yield", "fed", "federal reserve", "inflation"),
        ),
    ]
    for theme_name, keywords in theme_rules:
        if theme_name in valid_themes and any(kw in text for kw in keywords):
            themes.append(theme_name)

    if not themes and "CISA" in source.upper():
        themes.append("Post-Quantum Cryptography & Cybersecurity")

    # Catalyst type classification
    if any(k in text for k in ("cisa", "vulnerability", "ransomware", "breach", "exploit", "advisory")):
        cat_type = CatalystType.CYBER_INCIDENT
    elif any(k in text for k in ("fda", "anda", "approval")) and "483" not in text:
        cat_type = CatalystType.FDA_APPROVAL
    elif any(k in text for k in ("directive", "regulation", "federal register", "form 483", "rule", "compliance")):
        cat_type = CatalystType.REGULATORY
    elif any(k in text for k in ("tariff", "fed", "federal reserve", "treasury", "chips", "grant", "policy")):
        cat_type = CatalystType.MACRO_POLICY
    elif any(k in text for k in ("guidance", "capex")):
        cat_type = CatalystType.GUIDANCE
    elif any(k in text for k in ("earnings", "revenue", "eps", "quarter")):
        cat_type = CatalystType.EARNINGS
    elif any(k in text for k in ("gold", "oil", "commodity")):
        cat_type = CatalystType.COMMODITY_SHOCK
    else:
        cat_type = CatalystType.OTHER

    # Polarity & urgency classification
    loss_risk_kw = ("form 483", "warning letter", "breach", "critical vulnerability", "ransomware", "exploit", "tariff", "ban", "sanction", "recall")
    bearish_kw = ("downgrade", "cut", "slump", "miss", "slowdown", "delay", "investigation")
    bullish_kw = ("directive", "migration", "lift", "surge", "record high", "approves", "grant", "expansion", "beat", "contract", "upgrade")

    if any(k in text for k in loss_risk_kw):
        polarity = CatalystPolarity.LOSS_RISK
        urgency = 1
        conf = 0.84
    elif any(k in text for k in bearish_kw):
        polarity = CatalystPolarity.BEARISH
        urgency = 2
        conf = 0.76
    elif any(k in text for k in bullish_kw) or ("Post-Quantum Cryptography & Cybersecurity" in themes and "nsa" in text):
        polarity = CatalystPolarity.BULLISH
        urgency = 2
        conf = 0.82
    elif themes:
        polarity = CatalystPolarity.NEUTRAL
        urgency = 5
        conf = 0.65
    else:
        polarity = CatalystPolarity.NEUTRAL
        urgency = 7
        conf = 0.55

    return CatalystScorePayload(
        polarity=polarity,
        catalyst_type=cat_type,
        affected_us_themes=themes,
        urgency_days=urgency,
        confidence=conf,
    )


def score_headline_with_gemini(
    headline: str,
    source: str,
    valid_themes: list[str],
    gemini_client: Any | None,
) -> CatalystScorePayload:
    """Score headline via google-genai structured JSON output, with deterministic fallback."""
    if gemini_client is None:
        return _rule_based_score(headline, source, valid_themes)

    from google.genai import types  # local import so fallback runs cleanly without network

    prompt = (
        "Classify this US market/regulatory headline for cross-market impact on NSE Indian equities.\n"
        f"Source: {source}\n"
        f"Headline: {headline}\n"
        f"Allowed US themes (pick 0 or more exact strings): {json.dumps(valid_themes)}\n"
        "Return JSON matching the schema with polarity, catalyst_type, affected_us_themes, "
        "urgency_days (0-365), and confidence (0.0-1.0)."
    )
    try:
        response = gemini_client.models.generate_content(
            model="gemini-2.5-flash",
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                response_schema=CatalystScorePayload,
                temperature=0.1,
            ),
        )
        parsed = CatalystScorePayload.model_validate_json(response.text)
        # Filter to exact known themes to guarantee exposure mapping integrity
        parsed.affected_us_themes = [t for t in parsed.affected_us_themes if t in valid_themes]
        return parsed
    except Exception as exc:
        print(f"[ingest_catalysts] Gemini scoring fallback for '{headline[:45]}...' ({exc})")
        return _rule_based_score(headline, source, valid_themes)


def ingest_catalysts(
    exposure_path: Path = EXPOSURE_PATH,
    output_path: Path = OUTPUT_JSON_PATH,
) -> CatalystsResponse:
    """Run full catalyst ingestion, scoring, ticker mapping, and Pydantic validation."""
    load_dotenv(ML_ENGINE_DIR / ".env")
    load_dotenv(REPO_ROOT / ".env")

    valid_themes, exposures_by_theme = load_theme_exposures(exposure_path)
    finnhub_key = os.getenv("FINNHUB_API_KEY")
    gemini_key = os.getenv("GEMINI_API_KEY")

    gemini_client = None
    if gemini_key:
        try:
            from google import genai

            gemini_client = genai.Client(api_key=gemini_key)
            print("[ingest_catalysts] Using google-genai structured JSON scoring.")
        except Exception as exc:
            print(f"[ingest_catalysts] Could not init google-genai ({exc}); using deterministic fallback.")
    else:
        print("[ingest_catalysts] GEMINI_API_KEY unset; using deterministic keyword/rule fallback.")

    with httpx.Client(timeout=12.0, follow_redirects=True, headers={"User-Agent": "NSE-Pulse-AI/1.0"}) as client:
        raw_items: list[dict[str, Any]] = []
        raw_items.extend(fetch_finnhub_or_fallback(client, finnhub_key))
        raw_items.extend(fetch_cisa_advisories(client))
        raw_items.extend(fetch_federal_register(client))

    # Deduplicate exact (source, headline) pairs
    seen_keys: set[tuple[str, str]] = set()
    deduped_raw: list[dict[str, Any]] = []
    for item in raw_items:
        key = (item["source"], item["headline"].strip())
        if key not in seen_keys:
            seen_keys.add(key)
            deduped_raw.append(item)

    bullish: list[CatalystItem] = []
    bearish_loss_risk: list[CatalystItem] = []
    neutral: list[CatalystItem] = []

    for raw in deduped_raw:
        score = score_headline_with_gemini(
            headline=raw["headline"],
            source=raw["source"],
            valid_themes=valid_themes,
            gemini_client=gemini_client,
        )

        # Map affected_us_themes to deduplicated NSE ticker exposures
        ticker_map: dict[str, AffectedTickerExposure] = {}
        for theme in score.affected_us_themes:
            for exp in exposures_by_theme.get(theme, []):
                if exp.nse_ticker not in ticker_map:
                    ticker_map[exp.nse_ticker] = exp

        published_utc: datetime = raw["published_utc"].astimezone(timezone.utc)
        session_tag = classify_market_session(published_utc)
        catalyst_id = uuid5(NAMESPACE_URL, f"{raw['source']}::{raw['headline']}")

        cat_item = CatalystItem(
            id=catalyst_id,
            source=raw["source"],
            headline=raw["headline"],
            published_utc=published_utc,
            market_session_tag=session_tag,
            catalyst_type=score.catalyst_type,
            polarity=score.polarity,
            affected_us_themes=score.affected_us_themes,
            urgency_days=score.urgency_days,
            confidence=score.confidence,
            affected_tickers=list(ticker_map.values()),
            source_url=raw.get("source_url"),
        )

        if cat_item.polarity == CatalystPolarity.BULLISH:
            bullish.append(cat_item)
        elif cat_item.polarity in (CatalystPolarity.BEARISH, CatalystPolarity.LOSS_RISK):
            bearish_loss_risk.append(cat_item)
        else:
            neutral.append(cat_item)

    as_of_utc = datetime.now(timezone.utc)
    response = CatalystsResponse(
        as_of_utc=as_of_utc,
        market_session_tag=classify_market_session(as_of_utc),
        total_count=len(bullish) + len(bearish_loss_risk) + len(neutral),
        bullish_catalysts=bullish,
        bearish_loss_risk_catalysts=bearish_loss_risk,
        neutral_catalysts=neutral,
    )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(response.model_dump_json(indent=2), encoding="utf-8")

    print("[ingest_catalysts] Summary:")
    print(f"  Total catalysts       : {response.total_count}")
    print(f"  Bullish               : {len(response.bullish_catalysts)}")
    print(f"  Bearish / Loss Risk   : {len(response.bearish_loss_risk_catalysts)}")
    print(f"  Neutral               : {len(response.neutral_catalysts)}")
    print(f"  Saved JSON            : {output_path}")

    return response


if __name__ == "__main__":
    try:
        ingest_catalysts()
    except Exception as exc:
        print(f"[ingest_catalysts] ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
