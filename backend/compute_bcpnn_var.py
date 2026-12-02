"""
Daily BCPNN VaR line for every ticker, from the BCPNN VaR API (services/bcpnn-var).

For each ticker the API returns the VaR 95/99 forecast made from the 252 log returns
ending on day d; that forecast applies to the NEXT trading day, so it is stored with
``date`` = d and ``next_date`` = the following trading day, exactly like DeepVaR's
deepvar_dashboard.csv. Breaches compare the realised simple return on next_date.

Incremental: only windows after the last stored date are requested, and the final
row (whose next_date was not yet known) is recomputed on the next run.

Usage:
    python compute_bcpnn_var.py                 # incremental (backfills on first run)
    python compute_bcpnn_var.py --backfill-days 520
    python compute_bcpnn_var.py --tickers AAPL MSFT
"""
from __future__ import annotations

import argparse
import math
import os
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import requests

BASE = Path(__file__).parent
PRICE_FILE = BASE / "data" / "sp100_daily_prices.csv"
OUT_DIR = BASE / "data" / "bcpnn_var_results"
OUT_FILE = OUT_DIR / "bcpnn_var_dashboard.csv"
WINDOW = 252
COLUMNS = ["date", "next_date", "ticker", "bcpnnVaR95", "bcpnnVaR99",
           "actual_return_pct", "bcpnnBreach95", "bcpnnBreach99"]

API_URL = os.getenv("BCPNN_VAR_API_URL", "").strip().rstrip("/")
API_KEY = os.getenv("BCPNN_VAR_API_KEY", "").strip()
TIMEOUT = float(os.getenv("BCPNN_VAR_TIMEOUT", "900"))
DEFAULT_BACKFILL = int(os.getenv("BCPNN_VAR_BACKFILL_DAYS", "260"))
CHUNK = 500  # windows per request (API limit is 2000)


def _load_existing() -> pd.DataFrame:
    if OUT_FILE.exists():
        df = pd.read_csv(OUT_FILE, dtype={"date": str, "next_date": str, "ticker": str})
        # Rows whose next day was unknown last time are recomputed now.
        return df[df["next_date"].notna() & (df["next_date"] != "")]
    return pd.DataFrame(columns=COLUMNS)


def _series(ticker: str, log_returns: np.ndarray, dates: list, start: str) -> list:
    body = {"ticker": ticker, "log_returns": [float(x) for x in log_returns],
            "dates": dates, "start": start}
    if API_KEY:
        body["api_key"] = API_KEY
    r = requests.post(f"{API_URL}/var-series", json=body, timeout=TIMEOUT)
    r.raise_for_status()
    return r.json().get("series", [])


def compute_ticker(ticker: str, prices: pd.Series, done_until: str | None, backfill: int) -> list:
    prices = prices.dropna()
    prices = prices[prices > 0]
    if len(prices) < WINDOW + 2:
        return []
    log_ret = np.log(prices).diff().dropna()
    simple_ret = prices.pct_change().dropna()
    dates = [str(d)[:10] for d in log_ret.index]
    values = log_ret.to_numpy()

    # Window end indices still to compute
    first_possible = WINDOW - 1
    if done_until:
        todo = [i for i in range(first_possible, len(dates)) if dates[i] > done_until]
    else:
        todo = list(range(max(first_possible, len(dates) - backfill), len(dates)))
    if not todo:
        return []

    rows = []
    for a in range(0, len(todo), CHUNK):
        part = todo[a:a + CHUNK]
        lo, hi = part[0] - WINDOW + 1, part[-1] + 1
        series = _series(ticker, values[lo:hi], dates[lo:hi], dates[part[0]])
        for s in series:
            i = dates.index(s["as_of"])
            nxt = dates[i + 1] if i + 1 < len(dates) else ""
            actual = float(simple_ret.iloc[i + 1] * 100) if nxt else float("nan")
            v95, v99 = float(s["var95"]), float(s["var99"])
            rows.append({
                "date": s["as_of"], "next_date": nxt, "ticker": ticker,
                "bcpnnVaR95": v95, "bcpnnVaR99": v99,
                "actual_return_pct": actual,
                "bcpnnBreach95": int(nxt != "" and actual < v95),
                "bcpnnBreach99": int(nxt != "" and actual < v99),
            })
    return rows


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[1])
    ap.add_argument("--backfill-days", type=int, default=DEFAULT_BACKFILL)
    ap.add_argument("--tickers", nargs="*")
    args = ap.parse_args()

    if not API_URL:
        print("ℹ️  BCPNN_VAR_API_URL not set — skipping BCPNN VaR")
        return 0
    try:
        health = requests.get(f"{API_URL}/health", timeout=10).json()
        if not health.get("model_available"):
            print(f"⚠️  BCPNN VaR API has no model: {health}")
            return 1
    except Exception as e:
        print(f"⚠️  BCPNN VaR API unreachable at {API_URL}: {e}")
        return 1
    if not PRICE_FILE.exists():
        print(f"⚠️  No price file at {PRICE_FILE}")
        return 1

    prices = pd.read_csv(PRICE_FILE, index_col=0, parse_dates=True).sort_index()
    existing = _load_existing()
    last_done = existing.groupby("ticker")["date"].max().to_dict() if len(existing) else {}
    tickers = args.tickers or list(prices.columns)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    new_rows, failed, t0 = [], [], time.time()
    for n, ticker in enumerate(tickers, 1):
        if ticker not in prices.columns:
            continue
        try:
            rows = compute_ticker(ticker, prices[ticker], last_done.get(ticker), args.backfill_days)
            new_rows.extend(rows)
            if rows:
                print(f"  [{n}/{len(tickers)}] {ticker}: {len(rows)} days ({time.time() - t0:.0f}s)")
        except Exception as e:
            failed.append(ticker)
            print(f"  [{n}/{len(tickers)}] {ticker}: failed ({e})")
        # Save progress every 10 tickers so a long first backfill is never lost.
        if new_rows and (n % 10 == 0 or n == len(tickers)):
            _save(existing, new_rows)

    if new_rows:
        _save(existing, new_rows)
    print(f"✅ BCPNN VaR: {len(new_rows)} new rows, {len(failed)} tickers failed"
          + (f" ({', '.join(failed[:10])})" if failed else ""))
    return 0


def _save(existing: pd.DataFrame, new_rows: list) -> None:
    df = pd.concat([existing, pd.DataFrame(new_rows, columns=COLUMNS)], ignore_index=True)
    df = df.drop_duplicates(subset=["ticker", "date"], keep="last").sort_values(["date", "ticker"])
    tmp = OUT_FILE.with_suffix(".tmp")
    df.to_csv(tmp, index=False)
    tmp.replace(OUT_FILE)


if __name__ == "__main__":
    sys.exit(main())
