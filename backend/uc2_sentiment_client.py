"""
Optional client for the UC2 federated sentiment HTTP service.

When UC2_SENTIMENT_URL is unset or the service is unavailable, callers get
empty scores and AlphaVision continues with FinBERT-only sentiment.
"""
from __future__ import annotations

import asyncio
import time
import hashlib
import logging
import math
import os
from typing import Dict, List, Optional

import httpx

logger = logging.getLogger(__name__)

UC2_SENTIMENT_URL = (os.getenv("UC2_SENTIMENT_URL") or "").strip().rstrip("/")
UC2_SENTIMENT_TIMEOUT = float(os.getenv("UC2_SENTIMENT_TIMEOUT", "30"))
UC2_SENTIMENT_ENABLED = os.getenv("UC2_SENTIMENT_ENABLED", "true").lower() in (
    "1",
    "true",
    "yes",
)

# Process-local cache: text hash -> score
_score_cache: Dict[str, float] = {}


def is_uc2_sentiment_configured() -> bool:
    return bool(UC2_SENTIMENT_URL) and UC2_SENTIMENT_ENABLED


def _text_key(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8", errors="ignore")).hexdigest()


# Synthetic controls, never user articles. Check the service before smoothing or
# caching so a broken checkpoint cannot masquerade as a bullish market.
_CONTROLS = [
    "The company reported a record loss and cut its earnings forecast.",
    "Shares plunged after profits fell sharply and revenue missed expectations.",
    "The company reported record profits and raised its earnings forecast.",
    "Shares surged after profits rose sharply and revenue beat expectations.",
]
_check_lock = asyncio.Lock()
_check_until = 0.0
_check = {"status": "unchecked"}
_generation = 0


def _validated_score(result, text):
    try:
        if result["text"] != text or int(result["known_features"]) <= 0:
            return None
        probs = result["probabilities"]
        pos, neg, neutral = (float(probs[k]) for k in ("Positive", "Negative", "Neutral"))
        score = float(result["score"])
        if (not all(0 <= p <= 1 for p in (pos, neg, neutral))
                or not math.isclose(pos + neg + neutral, 1, abs_tol=1e-4)
                or not -1 <= score <= 1
                or not math.isclose(score, pos - neg, abs_tol=1e-5)):
            return None
        return score
    except (TypeError, KeyError, ValueError, OverflowError):
        return None


async def _probe(client):
    response = await client.get(f"{UC2_SENTIMENT_URL}/health")
    response.raise_for_status()
    health = response.json()
    if not health.get("available"):
        return {"status": "offline"}

    batches = []
    for texts in (_CONTROLS, _CONTROLS[::-1], [_CONTROLS[0]], [_CONTROLS[2]]):
        response = await client.post(f"{UC2_SENTIMENT_URL}/predict", json={"texts": texts})
        response.raise_for_status()
        body = response.json()
        rows = body.get("results") or []
        if len(rows) != len(texts) or body.get("model_dir") != health.get("model_dir"):
            return {"status": "inconsistent_response"}
        scores = [_validated_score(r, t) for r, t in zip(rows, texts)]
        if None in scores:
            logger.warning("UC2 invalid control response: %s", rows)
            return {"status": "invalid_output"}
        batches.append(scores)
    forward, reverse, loss, gain = batches
    checks = [forward, reverse[::-1], [loss[0], gain[0]]]
    # Check direction by group, allowing noisy individual predictions.
    def separates(values):
        middle = len(values) // 2
        return sum(values[:middle]) < 0 < sum(values[middle:])
    passed = [separates(v) for v in checks]
    status = "ok" if all(passed) else ("batch_sensitive" if any(passed) else "polarity_failed")
    logger.info("UC2 model %s control results %s: %s", health.get("model_dir"), status, checks)
    return {"status": status, "model": _text_key(str(health.get("model_dir")))[:12], "batch": forward, "reversed_aligned": checks[1],
            "single_loss": loss[0], "single_gain": gain[0]}


async def sentiment_check():
    global _check_until, _check, _generation
    if not is_uc2_sentiment_configured():
        return {"status": "disabled"}
    async with _check_lock:
        if time.monotonic() >= _check_until:
            try:
                async with httpx.AsyncClient(timeout=UC2_SENTIMENT_TIMEOUT) as client:
                    _check = await asyncio.wait_for(_probe(client), timeout=10)
            except Exception as exc:
                logger.warning("UC2 control check failed: %s", exc)
                _check = {"status": "offline"}
            _check_until = time.monotonic() + (900 if _check["status"] == "ok" else 120)
            _generation += 1
            _score_cache.clear()
        return _check.copy()


async def uc2_sentiment_available() -> bool:
    return (await sentiment_check())["status"] == "ok"


async def score_texts(texts: List[str]) -> List[Optional[float]]:
    """
    Return one score in [-1, 1] per text (same order), or None when unavailable.
    Uses cache; batches uncached texts in one HTTP call.
    """
    if not texts or not is_uc2_sentiment_configured():
        return [None] * len(texts)

    generation = _generation
    out: List[Optional[float]] = [None] * len(texts)
    pending_idx: List[int] = []
    pending_texts: List[str] = []

    for i, text in enumerate(texts):
        cleaned = (text or "").strip()
        if not cleaned:
            out[i] = None
            continue
        key = _text_key(cleaned)
        if key in _score_cache:
            out[i] = _score_cache[key]
        else:
            pending_idx.append(i)
            pending_texts.append(cleaned)

    if not pending_texts:
        return out

    chunk_size = 64
    try:
        async with httpx.AsyncClient(timeout=UC2_SENTIMENT_TIMEOUT) as client:
            for start in range(0, len(pending_texts), chunk_size):
                chunk_texts = pending_texts[start : start + chunk_size]
                chunk_idx = pending_idx[start : start + chunk_size]
                response = await client.post(
                    f"{UC2_SENTIMENT_URL}/predict",
                    json={"texts": chunk_texts},
                )
                if response.status_code == 503:
                    logger.info("UC2 sentiment service not ready (503)")
                    return out
                response.raise_for_status()
                payload = response.json()
                if _check.get("model") and _text_key(str(payload.get("model_dir")))[:12] != _check["model"]:
                    logger.warning("UC2 serving model changed during inference")
                    return [None] * len(texts)
                results = payload.get("results") or []
                if len(results) != len(chunk_texts):
                    logger.warning(
                        "UC2 sentiment result length mismatch: %s vs %s",
                        len(results),
                        len(chunk_texts),
                    )
                    continue
                if generation != _generation:
                    return [None] * len(texts)
                for text, idx, result in zip(chunk_texts, chunk_idx, results):
                    score = _validated_score(result, text)
                    if score is None:
                        continue
                    _score_cache[_text_key(text)] = score
                    out[idx] = score
    except Exception as exc:
        logger.warning("UC2 sentiment request failed: %s", exc)

    return out


def _article_text(article: dict) -> str:
    title = (article.get("title") or "").strip()
    content = (article.get("content") or "").strip()
    # The encoder keeps only the first 256 tokens. Include the headline
    # before the summary, matching the FinBERT article input.
    if title and content and not content.startswith(title):
        return f"{title}. {content}"
    return content or title


async def mean_score_for_articles(articles: List[dict]) -> Optional[float]:
    """Average UC2 score over article titles/content; None if none scored."""
    if not articles:
        return None
    texts = [_article_text(a) for a in articles]
    scores = await score_texts(texts)
    valid = [s for s in scores if s is not None]
    if not valid:
        return None
    return float(sum(valid) / len(valid))


async def mean_scores_for_article_groups(
    groups: List[Optional[List[dict]]],
) -> List[Optional[float]]:
    """
    Average UC2 score per day/group. Batches all headlines into one HTTP call.
    ``groups[i]`` is the article list for day i (or None).
    """
    if not groups or not is_uc2_sentiment_configured():
        return [None] * len(groups)

    flat_texts: List[str] = []
    spans: List[tuple] = []  # (start, end) into flat_texts
    for articles in groups:
        if not articles:
            spans.append((-1, -1))
            continue
        start = len(flat_texts)
        for article in articles:
            flat_texts.append(_article_text(article))
        spans.append((start, len(flat_texts)))

    flat_scores = await score_texts(flat_texts) if flat_texts else []
    out: List[Optional[float]] = []
    for start, end in spans:
        if start < 0:
            out.append(None)
            continue
        valid = [s for s in flat_scores[start:end] if s is not None]
        out.append(float(sum(valid) / len(valid)) if valid else None)
    return out
