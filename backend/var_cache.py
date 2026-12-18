"""VaR snapshots. Only the builder writes frames, readers get private records."""
import logging
import os
import tempfile
import time
from pathlib import Path

import numpy as np
import pandas as pd

logger = logging.getLogger("uvicorn.error")
WINDOWS = (60, 90, 120, 180, 252, 504)
NUMERIC = ["price", "actualReturn"] + [
    f"{method}{metric}{level}{suffix}"
    for method in ("parametric", "monteCarlo", "deep")
    for level in (95, 99)
    for metric, suffix in (("VaR", ""), ("VaR", "Price"), ("Breach", ""))
]


def records(snapshot, ticker, window, days):
    frame = snapshot.get(ticker, {}).get(window)
    if frame is None or frame.empty:
        return []
    if days and days > 0:
        frame = frame.tail(days)
    # Endpoints enrich rows with DeepVaR and BCPNN values on each request.
    return frame.to_dict("records")


def _validate(frame, dates, missing_dates, *, partial=False):
    if frame.empty:
        raise ValueError("empty history")
    observed = frame["date"]
    if not observed.is_monotonic_increasing or not observed.is_unique:
        raise ValueError("duplicate or unordered dates")
    # Some historical price feeds have gaps where a valid CSV still has data.
    # Never discard those rows just because this refresh has fewer observations.
    available = [date for date in observed if date not in missing_dates]
    expected = dates[:len(available)] if partial else dates
    if not available or available != expected:
        raise ValueError("empty or discontinuous history")
    if not np.isfinite(frame[NUMERIC].to_numpy(dtype=float)).all():
        raise ValueError("missing or non-finite values")


def _read(path, dates, missing_dates):
    try:
        frame = pd.read_csv(path, dtype={"date": str})
        # A valid prefix can be extended. A gap or a torn row needs a rebuild.
        _validate(frame, dates, missing_dates, partial=True)
        return frame
    except FileNotFoundError:
        return None
    except (KeyError, TypeError, ValueError, pd.errors.ParserError) as exc:
        logger.warning("Invalid VaR file %s: %s", path.name, exc)
        return None


def _save(path, frame):
    # Same filesystem as the destination. Never truncate the previous CSV.
    temp = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", dir=path.parent, prefix=f".{path.name}.", suffix=".tmp",
            delete=False, encoding="utf-8", newline=""
        ) as tmp:
            temp = Path(tmp.name)
            frame.to_csv(tmp, index=False)
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(temp, path)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def build_snapshot(prices, directory, calculate):
    """Checkpoint each changed window. Return only a complete replacement."""
    directory.mkdir(parents=True, exist_ok=True)
    snapshot = {}
    failed = []
    for ticker in prices.columns:
        if ticker == "Date":
            continue
        if Path(ticker).name != ticker:
            raise ValueError("Invalid ticker for VaR cache")
        stock = prices[ticker].dropna()
        # One price establishes the first return, then 30 prior returns are needed.
        dates = stock.index[31:].strftime("%Y-%m-%d").tolist()
        if not dates:
            continue
        missing_dates = set(prices.index[prices[ticker].isna()].strftime("%Y-%m-%d"))
        start = time.monotonic()
        changed = 0
        windows = {}
        for window in WINDOWS:
            path = directory / f"{ticker}_{window}.csv"
            try:
                frame = _read(path, dates, missing_dates)
                if frame is None or frame["date"].iat[-1] < dates[-1]:
                    if frame is None:
                        frame = pd.DataFrame(calculate(ticker, stock, window))
                    else:
                        last = frame["date"].iat[-1]
                        rows = calculate(ticker, stock, window, compute_from_date=last)
                        extra = pd.DataFrame([row for row in rows if row["date"] > last])
                        frame = pd.concat([frame, extra], ignore_index=True)
                    _validate(frame, dates, missing_dates)
                    _save(path, frame)
                    changed += 1
                windows[window] = frame
            except Exception:
                failed.append((ticker, window))
                logger.exception("VaR repair failed for %s/%s", ticker, window)
        snapshot[ticker] = windows
        logger.info("VaR %s: %d/%d ready, %d saved in %.2fs",
                    ticker, len(windows), len(WINDOWS), changed, time.monotonic() - start)
    if failed:
        raise RuntimeError(f"{len(failed)} VaR windows failed. Keeping the previous snapshot.")
    return snapshot
