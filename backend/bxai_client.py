"""
Optional client for BCPNN-intrinsic XAI (extra-brain-intrinsic / bxai-backend).

When BXAI_API_URL is unset or the service is down, callers treat intrinsic XAI
as unavailable. FinBERT LIME and UC2 sentiment stay independent.
"""
from __future__ import annotations

import asyncio
import logging
import os
import time
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

import httpx

logger = logging.getLogger(__name__)

BXAI_API_URL = (os.getenv("BXAI_API_URL") or "").strip().rstrip("/")
BXAI_API_KEY = (os.getenv("BXAI_API_KEY") or "").strip()
BXAI_API_TIMEOUT = float(os.getenv("BXAI_API_TIMEOUT", "90"))
BXAI_WAIT_S = float(os.getenv("BXAI_WAIT_S", "55"))
BXAI_POLL_LIMIT_S = float(os.getenv("BXAI_POLL_LIMIT_S", "180"))
BXAI_ENABLED = os.getenv("BXAI_ENABLED", "true").lower() in ("1", "true", "yes")

WINDOW_LEN = 252


class BxaiClientError(Exception):
    """Raised when the intrinsic XAI service fails or returns invalid data."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.status_code = status_code


def is_bxai_configured() -> bool:
    return bool(BXAI_API_URL) and BXAI_ENABLED


def _headers() -> Dict[str, str]:
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if BXAI_API_KEY:
        headers["X-API-Key"] = BXAI_API_KEY
    return headers


async def bxai_available() -> bool:
    if not is_bxai_configured():
        return False
    try:
        async with httpx.AsyncClient(timeout=min(5.0, BXAI_API_TIMEOUT)) as client:
            response = await client.get(
                f"{BXAI_API_URL}/health", headers=_headers()
            )
            if response.status_code != 200:
                return False
            data = response.json()
            return data.get("status") == "ok"
    except Exception as exc:
        logger.debug("BXAI health check failed: %s", exc)
        return False


def build_window_input(
    ticker: str,
    end: Optional[str] = None,
    log_returns: Optional[List[float]] = None,
    dates: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Build the ``input`` object for ``POST /v1/explain/uc2/explain_window``."""
    if log_returns is not None:
        if len(log_returns) != WINDOW_LEN:
            raise BxaiClientError(
                f"log_returns must have length {WINDOW_LEN}, got {len(log_returns)}",
                status_code=400,
            )
        payload: Dict[str, Any] = {"log_returns": log_returns}
        if dates is not None:
            if len(dates) != WINDOW_LEN:
                raise BxaiClientError(
                    f"dates must have length {WINDOW_LEN}, got {len(dates)}",
                    status_code=400,
                )
            payload["dates"] = dates
        # BXAI resolves a ticker against its own catalogue before looking
        # at explicit returns. Never mix the two input modes.
        return payload

    if not ticker:
        raise BxaiClientError("ticker is required", status_code=400)
    payload = {"ticker": ticker}
    if end:
        payload["end"] = end
    return payload


def rewrite_figure_urls(explanation: Dict[str, Any]) -> Dict[str, Any]:
    """Point figure links at AlphaVision's proxy so the browser never hits BXAI."""
    key = explanation.get("key")
    figures = explanation.get("figures") or {}
    if not key or not isinstance(figures, dict):
        return explanation
    rewritten = dict(explanation)
    rewritten["figures"] = {
        name: f"/api/intrinsic-xai/figures/{key}/{name}.png"
        for name in figures
    }
    return rewritten


async def explain_uc2_window(
    ticker: str,
    end: Optional[str] = None,
    log_returns: Optional[List[float]] = None,
    dates: Optional[List[str]] = None,
    wait_s: Optional[float] = None,
) -> Dict[str, Any]:
    """
    Call bxai ``explain_window``, polling on HTTP 202 until ready.

    Returns the Explanation JSON with figure URLs rewritten to AlphaVision paths.
    """
    if not is_bxai_configured():
        raise BxaiClientError(
            "BXAI_API_URL is not configured",
            status_code=503,
        )

    wait = BXAI_WAIT_S if wait_s is None else float(wait_s)
    wait = max(0.0, min(60.0, wait))
    body = {
        "input": build_window_input(ticker, end, log_returns, dates),
        "params": {},
        "wait_s": wait,
    }
    url = f"{BXAI_API_URL}/v1/explain/uc2/explain_window"

    try:
        async with httpx.AsyncClient(timeout=BXAI_API_TIMEOUT) as client:
            response = await client.post(url, json=body, headers=_headers())
            if response.status_code == 202:
                pending = response.json()
                key = pending.get("key")
                poll_path = pending.get("poll") or f"/v1/explanations/{key}"
                if not key:
                    raise BxaiClientError("BXAI returned 202 without a key")
                explanation = await _poll_explanation(client, poll_path, key)
            elif response.status_code == 200:
                explanation = response.json()
            else:
                detail = _error_message(response)
                raise BxaiClientError(
                    detail,
                    status_code=502 if response.status_code >= 500 else 400,
                )
    except BxaiClientError:
        raise
    except httpx.RequestError as exc:
        raise BxaiClientError(f"BXAI request failed: {exc}") from exc
    except ValueError as exc:
        raise BxaiClientError("BXAI returned invalid JSON") from exc

    if not isinstance(explanation, dict) or "key" not in explanation:
        raise BxaiClientError("BXAI returned an unexpected payload")
    return rewrite_figure_urls(explanation)


async def _poll_explanation(
    client: httpx.AsyncClient,
    poll_path: str,
    key: str,
) -> Dict[str, Any]:
    path = poll_path if poll_path.startswith("/") else f"/{poll_path}"
    # Absolute poll URLs from BXAI should still hit our configured base.
    if path.startswith("http"):
        parsed = urlparse(path)
        path = parsed.path or f"/v1/explanations/{key}"
    poll_url = f"{BXAI_API_URL}{path}"
    deadline = time.monotonic() + BXAI_POLL_LIMIT_S
    while True:
        response = await client.get(poll_url, headers=_headers())
        if response.status_code == 200:
            return response.json()
        if response.status_code not in (202, 404):
            raise BxaiClientError(
                _error_message(response),
                status_code=502,
            )
        if time.monotonic() >= deadline:
            raise BxaiClientError(
                f"BXAI timed out after {BXAI_POLL_LIMIT_S:.0f}s waiting for {key}",
                status_code=504,
            )
        await asyncio.sleep(1.0)


async def fetch_figure_png(key: str, name: str) -> bytes:
    """Fetch one explanation figure PNG from BXAI."""
    if not is_bxai_configured():
        raise BxaiClientError("BXAI_API_URL is not configured", status_code=503)
    safe_name = name.removesuffix(".png")
    url = f"{BXAI_API_URL}/v1/explanations/{key}/figures/{safe_name}.png"
    try:
        async with httpx.AsyncClient(timeout=BXAI_API_TIMEOUT) as client:
            response = await client.get(url, headers=_headers())
            if response.status_code != 200:
                raise BxaiClientError(
                    _error_message(response),
                    status_code=response.status_code if response.status_code < 500 else 502,
                )
            return response.content
    except BxaiClientError:
        raise
    except httpx.RequestError as exc:
        raise BxaiClientError(f"BXAI figure request failed: {exc}") from exc


def _error_message(response: httpx.Response) -> str:
    try:
        data = response.json()
        err = data.get("error") if isinstance(data, dict) else None
        if isinstance(err, dict) and err.get("message"):
            return str(err["message"])
        if isinstance(data, dict) and data.get("detail"):
            return str(data["detail"])
    except Exception:
        pass
    text = (response.text or "").strip()
    return text[:400] or f"BXAI HTTP {response.status_code}"
