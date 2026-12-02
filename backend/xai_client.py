"""
HTTP client for external XAI (explainability) service.

Sentiment scores remain from FinBERT in data_updater; this module fetches
word-level explanations and narrative insights on demand.
"""

from __future__ import annotations

import os
from typing import Any, Dict, List

import httpx

XAI_API_URL = os.getenv("XAI_API_URL", "").strip().rstrip("/")
XAI_API_KEY = os.getenv("XAI_API_KEY", "").strip()
XAI_API_PATH = os.getenv("XAI_API_PATH", "/analyze").strip()
XAI_API_TIMEOUT = float(os.getenv("XAI_API_TIMEOUT", "30"))
XAI_USE_MOCK = os.getenv("XAI_USE_MOCK", "").lower() in ("true", "1", "yes")

# Wire format of the external service:
#   "alphavision" — POST {title, content, sentiment} -> {limeWords, aiInsights}
#   "uc2_lime"    — EXTRA-BRAIN xai-api POST /uc2/lime
#                   {text, num_features, num_samples} -> {result: {target_class, word_scores}}
# Defaults to uc2_lime when the path ends in /uc2/lime, otherwise alphavision.
_XAI_API_FORMAT_RAW = os.getenv("XAI_API_FORMAT", "").strip().lower()
XAI_API_FORMAT = _XAI_API_FORMAT_RAW or (
    "uc2_lime" if XAI_API_PATH.rstrip("/").endswith("/uc2/lime") else "alphavision"
)
XAI_LIME_NUM_FEATURES = int(os.getenv("XAI_LIME_NUM_FEATURES", "15"))
XAI_LIME_NUM_SAMPLES = int(os.getenv("XAI_LIME_NUM_SAMPLES", "120"))
# LIME perturbs every word; cap input length so CPU FinBERT stays within the timeout.
XAI_LIME_MAX_CHARS = int(os.getenv("XAI_LIME_MAX_CHARS", "600"))


class XAIClientError(Exception):
    """Raised when the external XAI service fails or returns invalid data."""


def is_xai_configured() -> bool:
    """True when an external XAI URL is set, or local mock is enabled for dev."""
    return bool(XAI_API_URL) or XAI_USE_MOCK


def is_xai_external() -> bool:
    return bool(XAI_API_URL)


def _headers() -> Dict[str, str]:
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if XAI_API_KEY:
        headers["Authorization"] = f"Bearer {XAI_API_KEY}"
    return headers


def _normalize_lime_words(raw: Any) -> List[Dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    out: List[Dict[str, Any]] = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        word = item.get("word") or item.get("token")
        if not word:
            continue
        lime_val = item.get("limeValue", item.get("lime_value", item.get("value", 0)))
        importance = item.get("importance", item.get("weight", 0.3))
        try:
            out.append(
                {
                    "word": str(word),
                    "limeValue": round(float(lime_val), 4),
                    "importance": round(float(importance), 2),
                    "weight": round(float(lime_val), 4),
                }
            )
        except (TypeError, ValueError):
            continue
    return out


def _parse_response(payload: Dict[str, Any]) -> Dict[str, Any]:
    lime_raw = payload.get("limeWords") or payload.get("lime_words") or payload.get("words")
    insights = (
        payload.get("aiInsights")
        or payload.get("ai_insights")
        or payload.get("insights")
        or payload.get("explanation")
        or ""
    )
    return {
        "limeWords": _normalize_lime_words(lime_raw),
        "aiInsights": str(insights) if insights is not None else "",
    }


def _uc2_lime_text(title: str, content: str) -> str:
    title = (title or "").strip()
    content = (content or "").strip()
    if content and content != title:
        text = f"{title}. {content}" if title else content
    else:
        text = title or content
    return text[:XAI_LIME_MAX_CHARS]


def _uc2_lime_body(title: str, content: str) -> Dict[str, Any]:
    return {
        "text": _uc2_lime_text(title, content),
        "num_features": XAI_LIME_NUM_FEATURES,
        "num_samples": XAI_LIME_NUM_SAMPLES,
        "user_id": "alphavision",
    }


def _parse_uc2_lime_response(payload: Dict[str, Any], sentiment: float) -> Dict[str, Any]:
    """
    Convert xai-api /uc2/lime output to AlphaVision limeWords.

    LIME weights explain the *predicted* FinBERT class, so they are mapped onto
    AlphaVision's sentiment axis (positive = bullish, negative = bearish):
      positive class -> weight as is
      negative class -> weight negated
      neutral class  -> a word pushing toward neutral works against the
                        article's polarity, so weight * -sign(sentiment)
                        (0 when the stored sentiment is exactly 0)
    importance is |weight| normalised to 0-1 within the article.
    """
    result = payload.get("result")
    if not isinstance(result, dict):
        raise XAIClientError("XAI service response has no 'result' object")

    target_class = str(result.get("target_class") or "").lower()
    if target_class == "positive":
        direction = 1.0
    elif target_class == "negative":
        direction = -1.0
    elif target_class == "neutral":
        direction = -1.0 if sentiment > 0 else (1.0 if sentiment < 0 else 0.0)
    else:
        raise XAIClientError(f"XAI service returned unknown target_class {target_class!r}")

    scores = result.get("word_scores")
    if not isinstance(scores, list):
        raise XAIClientError("XAI service response has no 'word_scores' list")

    parsed: List[tuple] = []
    for item in scores:
        if not isinstance(item, dict) or not item.get("word"):
            continue
        try:
            weight = float(item.get("importance", 0))
        except (TypeError, ValueError):
            continue
        parsed.append((str(item["word"]), weight))

    max_abs = max((abs(w) for _, w in parsed), default=0.0) or 1.0
    lime_words = [
        {
            "word": word,
            "limeValue": round(weight * direction, 4),
            "importance": round(abs(weight) / max_abs, 2),
            # Raw LIME weight toward the explained class (positive = supports it)
            "weight": round(weight, 4),
        }
        for word, weight in parsed
    ]
    return {"limeWords": lime_words, "aiInsights": "", "explainedClass": target_class}


async def fetch_xai_explanation(
    title: str,
    content: str,
    sentiment: float,
) -> Dict[str, Any]:
    """
    Call external XAI API. Returns dict with limeWords and aiInsights.

    Raises XAIClientError if not configured (and mock disabled) or request fails.
    """
    if not is_xai_configured():
        raise XAIClientError(
            "XAI_API_URL is not configured (set XAI_API_URL or XAI_USE_MOCK=true for local dev)"
        )

    if not XAI_API_URL:
        return _mock_explanation(content, sentiment)

    path = XAI_API_PATH if XAI_API_PATH.startswith("/") else f"/{XAI_API_PATH}"
    url = f"{XAI_API_URL}{path}"
    if XAI_API_FORMAT == "uc2_lime":
        body = _uc2_lime_body(title, content)
    else:
        body = {"title": title, "content": content, "sentiment": sentiment}

    try:
        async with httpx.AsyncClient(timeout=XAI_API_TIMEOUT) as client:
            response = await client.post(url, json=body, headers=_headers())
            response.raise_for_status()
            data = response.json()
    except httpx.HTTPStatusError as e:
        raise XAIClientError(
            f"XAI service returned HTTP {e.response.status_code}"
        ) from e
    except httpx.RequestError as e:
        raise XAIClientError(f"XAI service request failed: {e}") from e
    except ValueError as e:
        raise XAIClientError("XAI service returned invalid JSON") from e

    if not isinstance(data, dict):
        raise XAIClientError("XAI service response must be a JSON object")

    if XAI_API_FORMAT == "uc2_lime":
        parsed = _parse_uc2_lime_response(data, sentiment)
    else:
        parsed = _parse_response(data)
    if not parsed["limeWords"] and not parsed["aiInsights"]:
        raise XAIClientError("XAI service returned empty explanation")
    return parsed


def _mock_explanation(content: str, sentiment: float) -> Dict[str, Any]:
    """Dev-only fallback when XAI_USE_MOCK=true and no XAI_API_URL."""
    words = content.lower().split()
    positive = {"strong", "growth", "positive", "increase", "profit", "gain", "up"}
    negative = {"decline", "loss", "negative", "decrease", "concern", "risk", "down"}
    lime_words: List[Dict[str, Any]] = []
    for word in words[:40]:
        clean = word.strip(".,!?;:")
        if len(clean) < 3:
            continue
        if clean in positive:
            lv = 0.1 + sentiment * 0.1
        elif clean in negative:
            lv = -0.1 - sentiment * 0.1
        else:
            lv = sentiment * 0.05
        lime_words.append(
            {"word": clean, "limeValue": round(lv, 3), "importance": 0.5}
        )
    return {
        "limeWords": lime_words[:25],
        # Narrative insights come from OpenAI in lime-analysis; keep mock silent here.
        "aiInsights": "",
    }
