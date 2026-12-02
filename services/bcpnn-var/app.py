"""
BCPNN VaR API — serves the EXTRA-BRAIN UC2 Value-at-Risk BCPNN (KTH release
``uc2-var-sp100-a-warm0-o1``) to AlphaVision over HTTP.

It reuses the model code of extra-brain-intrinsic (bxai) unchanged: the image is
built FROM bxai-backend and the model files come from the same read-only volume.
Only VaR forecasts are computed here; explanations stay in bxai.

Conventions (AlphaVision):
  * VaR is returned as a NEGATIVE percentage of position value (e.g. -3.81 means a
    3.81 % one-day loss at that confidence), the same sign as DeepVaR.
  * A window is the 252 daily log returns up to and including ``as_of``; its VaR is
    the forecast for the NEXT trading day.

Endpoints
  GET  /health          -> {status, model_loaded, model_dir}
  POST /calculate-var   -> one VaR from the last 252 returns (legacy BLNN contract)
  POST /var-series      -> VaR 95/99 for every window end in a return series
"""
from __future__ import annotations

import gc
import math
import os
import threading
import time
from pathlib import Path
from typing import List, Optional

import numpy as np
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from bxai.models.uc2.model import WINDOW, weights_inplace
# vendor dir is put on sys.path by bxai.models.uc2.model
from numpy_forward import EPS, NumpyModel, _softmax, pmf_from_joint
from common import LEVELS, value_at_risk

BATCH = 64  # windows per matrix product, as in NumpyModel.logits_many


def _zi_batch(model: NumpyModel, windows: List[np.ndarray]) -> np.ndarray:
    """``model.zi`` for many windows at once: (n, K*M) float32.

    Same float32 operations in the same order as ``NumpyModel.input_activity``
    (lag 0), only vectorised over windows, so every element is identical.
    """
    P = np.stack([model.patterns(w) for w in windows])  # (n, T, M) float32
    n, T, M = P.shape
    K = model.K
    a, b = model.a, model.b
    s = np.zeros((n, K, M), dtype=np.float32)
    lgi = np.empty((n, K, M), dtype=np.float32)
    for t in range(T):
        x = P[:, t, :]
        s[:, 0] = a[0] * s[:, 0] + b[0] * x
        for k in range(1, K):
            s[:, k] = a[k] * s[:, k] + b[k] * s[:, k - 1]
    for k in range(1, K):
        lgi[:, K - 1 - k] = np.log(s[:, k] + EPS)
    lgi[:, K - 1] = np.log(P[:, -1, :] + EPS)
    act = np.stack([_softmax(lgi[i], axis=1) for i in range(n)])  # per window, as served
    z = act[:, model.hihjhi].reshape(n, -1)
    return z * (np.float32(1) - model.eps) + model.eps


def _var_many_fast(model: NumpyModel, windows: List[np.ndarray]) -> List[dict]:
    """Batched equivalent of ``NumpyModel.var_many`` (identical results)."""
    out = []
    bj64 = model.bj.astype(np.float64)[None, :]
    for c0 in range(0, len(windows), BATCH):
        Z = _zi_batch(model, windows[c0:c0 + BATCH]).T  # (K*M, c)
        S = (model.w @ Z).T.astype(np.float64)
        logits = model.aB * bj64 + model.aS * S
        joint = _softmax(logits, axis=1)
        for row in joint:
            pmf = pmf_from_joint(model.encoder, row)
            out.append({c: value_at_risk(pmf, model.centers, c)[0] for c in LEVELS})
    return out

MODEL_DIR = Path(os.getenv("BCPNN_MODEL_DIR", "/data/uc2/model"))
IDLE_UNLOAD_S = float(os.getenv("BCPNN_IDLE_UNLOAD_S", "900"))  # 0 = never unload
MAX_WINDOWS = int(os.getenv("BCPNN_MAX_WINDOWS", "2000"))
API_KEY = os.getenv("BCPNN_API_KEY", "").strip()

app = FastAPI(title="BCPNN VaR API", version="1.0.0")

_lock = threading.Lock()
_model = None
_last_used = 0.0


def _get_model():
    """Load the ~2 GB model on first use; reused until idle for IDLE_UNLOAD_S."""
    global _model, _last_used
    with _lock:
        if _model is None:
            if not (MODEL_DIR / "checkpoint.npz").exists():
                raise HTTPException(status_code=503, detail=f"BCPNN model not found in {MODEL_DIR}")
            _model = NumpyModel(MODEL_DIR, weights=weights_inplace(MODEL_DIR))
        _last_used = time.monotonic()
        return _model


def _idle_reaper():
    global _model
    while True:
        time.sleep(30)
        if IDLE_UNLOAD_S <= 0:
            continue
        with _lock:
            if _model is not None and time.monotonic() - _last_used > IDLE_UNLOAD_S:
                _model = None
                gc.collect()


threading.Thread(target=_idle_reaper, daemon=True).start()


def _check_key(key: Optional[str]) -> None:
    if API_KEY and key != API_KEY:
        raise HTTPException(status_code=401, detail="invalid API key")


def _clean(values: List[float]) -> np.ndarray:
    arr = np.asarray(values, dtype=float)
    if not np.all(np.isfinite(arr)):
        raise HTTPException(status_code=400, detail="returns must be finite numbers")
    return arr


def _to_pct(loss_fraction: float) -> float:
    """bxai VaR (positive loss fraction) -> AlphaVision VaR (negative percent)."""
    return round(-100.0 * float(loss_fraction), 6)


class CalculateVarRequest(BaseModel):
    ticker: Optional[str] = None
    returns: List[float] = Field(..., description="Daily returns, oldest first (simple returns unless returns_are_log)")
    confidence_level: float = 0.95
    returns_are_log: bool = False
    lookback_days: Optional[int] = None
    api_key: Optional[str] = None


class SeriesRequest(BaseModel):
    ticker: Optional[str] = None
    log_returns: List[float] = Field(..., description="Daily log returns, oldest first")
    dates: List[str] = Field(..., description="Date of each return (same length)")
    start: Optional[str] = Field(None, description="Only return windows ending on/after this date")
    reference: bool = Field(False, description="Use bxai's unbatched var_many (slow; for verification)")
    api_key: Optional[str] = None


@app.get("/health")
def health():
    return {
        "status": "ok",
        "model": "uc2-var-sp100 (BCPNN)",
        "model_loaded": _model is not None,
        "model_available": (MODEL_DIR / "checkpoint.npz").exists(),
        "window": WINDOW,
    }


@app.post("/calculate-var")
def calculate_var(req: CalculateVarRequest):
    _check_key(req.api_key)
    if req.confidence_level not in (0.95, 0.99):
        raise HTTPException(status_code=400, detail="confidence_level must be 0.95 or 0.99")
    r = _clean(req.returns)
    if len(r) < WINDOW:
        raise HTTPException(status_code=400, detail=f"need at least {WINDOW} returns, got {len(r)}")
    window = r[-WINDOW:] if req.returns_are_log else np.log1p(r[-WINDOW:])
    out = _get_model().var(window)
    var_pct = _to_pct(out[req.confidence_level])
    # ``var`` stays a fraction for the legacy client, which multiplies by 100.
    return {"ticker": req.ticker, "confidence_level": req.confidence_level,
            "var": var_pct / 100.0, "var_pct": var_pct, "model": "BCPNN"}


@app.post("/var-series")
def var_series(req: SeriesRequest):
    _check_key(req.api_key)
    r = _clean(req.log_returns)
    if len(req.dates) != len(r):
        raise HTTPException(status_code=400, detail="dates and log_returns must have the same length")
    if len(r) < WINDOW:
        return {"ticker": req.ticker, "series": []}
    ends = list(range(WINDOW - 1, len(r)))
    if req.start:
        ends = [i for i in ends if req.dates[i] >= req.start]
    if len(ends) > MAX_WINDOWS:
        raise HTTPException(status_code=400, detail=f"too many windows ({len(ends)} > {MAX_WINDOWS})")
    if not ends:
        return {"ticker": req.ticker, "series": []}
    windows = [r[i - WINDOW + 1:i + 1] for i in ends]
    model = _get_model()
    results = model.var_many(windows) if req.reference else _var_many_fast(model, windows)
    series = []
    for i, res in zip(ends, results):
        v95, v99 = res[0.95], res[0.99]
        if not (math.isfinite(v95) and math.isfinite(v99)):
            continue
        series.append({"as_of": req.dates[i], "var95": _to_pct(v95), "var99": _to_pct(v99)})
    return {"ticker": req.ticker, "window": WINDOW, "series": series}
