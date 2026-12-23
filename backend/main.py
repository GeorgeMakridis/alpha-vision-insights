from fastapi import FastAPI, HTTPException, Header, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel
from typing import List, Dict, Optional, Any
import pandas as pd
import json
import numpy as np
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
from scipy import stats
import warnings
warnings.filterwarnings('ignore')
import requests
import asyncio
from concurrent.futures import ThreadPoolExecutor
from functools import wraps
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
import threading
import httpx

import var_cache
from market_sessions import latest_close
import subprocess
import sys
from article_ids import article_storage_id, find_article_in_news_data
from xai_client import (
    XAIClientError,
    fetch_xai_explanation,
    is_xai_configured,
    is_xai_external,
)
from uc2_sentiment_client import (
    is_uc2_sentiment_configured,
    mean_scores_for_article_groups,
    uc2_sentiment_available,
    sentiment_check,
)
from bxai_client import (
    WINDOW_LEN as BXAI_WINDOW_LEN,
    BxaiClientError,
    bxai_available,
    explain_uc2_window,
    fetch_figure_png,
    is_bxai_configured,
)

# Configuration: Rolling window size for VaR backtesting (default: 252 trading days = 1 year)
VAR_ROLLING_WINDOW_DAYS = int(os.getenv('VAR_ROLLING_WINDOW_DAYS', '252'))

_DEFAULT_CORS_ORIGINS = [
    "http://localhost:8080",
    "http://localhost:8081",
    "http://127.0.0.1:8080",
    "http://127.0.0.1:8081",
]


def _cors_origins() -> List[str]:
    """Browser origins allowed to call the API (comma-separated CORS_ORIGINS env)."""
    raw = os.getenv("CORS_ORIGINS", "").strip()
    if raw:
        return [origin.strip() for origin in raw.split(",") if origin.strip()]
    return list(_DEFAULT_CORS_ORIGINS)


# Initialize FastAPI app
app = FastAPI(
    title="AlphaVision API",
    description="Financial Risk Analytics Backend API",
    version="1.0.0"
)

# Add CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Data models
class NewsItem(BaseModel):
    date: str
    title: str
    publisher: str
    content: str
    link: str
    symbols: List[str]
    sentiment: float

class StockInfo(BaseModel):
    ticker: str
    name: str
    sector: str
    price: float
    marketCap: float
    priceHistory: List[Dict[str, Any]]
    metrics: Dict[str, float]

class PortfolioMetrics(BaseModel):
    parametricVaR95: float
    monteCarloVaR95: float
    deepVaR95: float
    parametricVaR99: float
    monteCarloVaR99: float
    deepVaR99: float
    returns: float
    volatility: float
    sharpeRatio: float

class PortfolioRequest(BaseModel):
    selected_assets: List[str]
    weights: Dict[str, float]
    cash_weight: float = 0.0

class PortfolioPriceHistoryRequest(BaseModel):
    selected_assets: List[str]
    weights: Dict[str, float]
    days: int = 30
    cash_weight: float = 0.0

class PortfolioVaRTimeSeriesRequest(BaseModel):
    selected_assets: List[str]
    weights: Dict[str, float]
    days: int = None
    rolling_window: int = None
    cash_weight: float = 0.0

class ChatRequest(BaseModel):
    message: str
    selected_asset: Optional[str] = None
    portfolio_assets: Optional[List[str]] = None
    portfolio_weights: Optional[Dict[str, float]] = None
    cash_weight: float = 0.0
    conversation_history: Optional[List[Dict[str, str]]] = None


def _validate_portfolio_weights(
    selected_assets: List[str],
    weights: Dict[str, float],
    cash_weight: float = 0.0,
) -> None:
    """Validate portfolio weights; cash_weight is a zero-return sleeve."""
    if not selected_assets:
        raise HTTPException(status_code=400, detail="No assets selected")
    if len(selected_assets) != len(weights):
        raise HTTPException(status_code=400, detail="Weights must match selected assets")
    if cash_weight < 0:
        raise HTTPException(status_code=400, detail="cash_weight must be non-negative")
    equity_total = sum(weights.values())
    total = equity_total + cash_weight
    if total > 1.0 + 1e-6:
        raise HTTPException(
            status_code=400,
            detail=f"Equity weights ({equity_total:.4f}) plus cash ({cash_weight:.4f}) exceed 100%",
        )
    if abs(total - 1.0) > 1e-4:
        raise HTTPException(
            status_code=400,
            detail=f"Equity weights plus cash must sum to 100% (got {total * 100:.2f}%)",
        )

# Global data storage
price_data = None
news_data = None
stock_info = {}
# Loaded from backend/data/market_caps.json (USD float per CSV ticker)
market_caps_by_ticker: Dict[str, float] = {}
# Pre-calculated VaR time-series for all assets (key: ticker, value: dict with rolling_window as key)
var_timeseries_cache = {}
# Pre-computed DeepVaR results from DeepAR model: {ticker: {date_str: {deepVaR95, deepVaR99, deepBreach95, deepBreach99}}}
deepvar_results_cache = {}
# Daily BCPNN VaR from compute_bcpnn_var.py: {ticker: {chart_date: {bcpnnVaR95, bcpnnVaR99, bcpnnBreach95, bcpnnBreach99}}}
# chart_date is the forecast's next_date (the day the VaR applies to).
bcpnn_var_results_cache: Dict[str, Dict[str, Dict[str, float]]] = {}

# OpenAI configuration
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
OPENAI_API_URL = "https://api.openai.com/v1/chat/completions"

# VaR Service endpoints configuration
BLNN_VAR_API_URL = os.getenv("BLNN_VAR_API_URL", "")
DEEP_VAR_API_URL = os.getenv("DEEP_VAR_API_URL", "")
VAR_API_TIMEOUT = float(os.getenv("VAR_API_TIMEOUT", "5.0"))  # Timeout in seconds

# Finnhub configuration (free API key from https://finnhub.io)
FINNHUB_API_KEY = os.getenv("FINNHUB_API_KEY", "")

# Internal admin: POST /api/admin/reload-data (used by post_start.sh after disk updates)
INTERNAL_RELOAD_TOKEN = os.getenv("INTERNAL_RELOAD_TOKEN", "").strip()


def load_bcpnn_var_results() -> bool:
    """Load the daily BCPNN VaR line (compute_bcpnn_var.py) into memory."""
    global bcpnn_var_results_cache
    results_file = Path(__file__).parent / "data" / "bcpnn_var_results" / "bcpnn_var_dashboard.csv"
    if not results_file.exists():
        bcpnn_var_results_cache = {}
        print("ℹ️  No BCPNN VaR results yet (computed by compute_bcpnn_var.py).")
        return False
    try:
        df = pd.read_csv(results_file, dtype={"date": str, "next_date": str, "ticker": str})
        df = df[df["next_date"].notna() & (df["next_date"] != "")]
        cache: Dict[str, Dict[str, Dict[str, float]]] = {}
        for row in df.itertuples(index=False):
            cache.setdefault(row.ticker, {})[str(row.next_date)[:10]] = {
                "bcpnnVaR95": float(row.bcpnnVaR95),
                "bcpnnVaR99": float(row.bcpnnVaR99),
                "bcpnnBreach95": int(row.bcpnnBreach95),
                "bcpnnBreach99": int(row.bcpnnBreach99),
            }
        bcpnn_var_results_cache = cache
        print(f"✅ Loaded BCPNN VaR results: {len(cache)} tickers, {len(df)} data points")
        return True
    except Exception as e:
        print(f"⚠️  Error loading BCPNN VaR results: {e}")
        return False


def _index_deepvar_results(df, prices):
    """Match one-calendar-day forecasts to observed trading returns only."""
    if prices is None:
        return {}
    frame = df.copy()
    for col in ("date", "next_date"):
        frame[col] = pd.to_datetime(frame[col].astype(str).str[:10], errors="coerce")
    frame = frame[frame.next_date - frame.date == pd.Timedelta(days=1)]
    frame = frame.sort_values(["ticker", "next_date"])
    frame = frame.drop_duplicates(["ticker", "next_date"], keep=False)
    cache = {}
    excluded = 0
    for ticker, group in frame.groupby("ticker"):
        if ticker not in prices:
            continue
        # The legacy full run broadcast one terminal forecast over 365-1
        # consecutive calendar targets. Match the entire prediction signature,
        # before discarding non-trading days, without altering saved files.
        signature = ["deepVaR95", "deepVaR99", "predicted_mean", "predicted_median"]
        if len(group) >= 364 and set(signature).issubset(group):
            changes = group[signature].ne(group[signature].shift()).any(axis=1)
            runs = (changes | group.next_date.diff().ne(pd.Timedelta(days=1))).cumsum()
            repeated = group.groupby(runs).next_date.transform("size") >= 364
            excluded += int(repeated.sum())
            group = group[~repeated]
        realized = prices[ticker].dropna().pct_change().dropna() * 100
        group = group[group.next_date.isin(realized.index)]
        records = {}
        for row in group.itertuples():
            q95, q99 = float(row.deepVaR95), float(row.deepVaR99)
            if not (np.isfinite(q95) and np.isfinite(q99)):
                continue
            actual = realized.at[row.next_date]
            records[row.next_date.strftime("%Y-%m-%d")] = {
                "deepVaR95": q95, "deepVaR99": q99,
                "deepBreach95": int(q95 != 0 and actual < q95),
                "deepBreach99": int(q99 != 0 and actual < q99),
            }
        if records:
            cache[ticker] = records
    if excluded:
        print(f"Excluded {excluded} repeated legacy DeepVaR predictions from backtesting")
    return cache


def load_deepvar_results():
    """
    Load pre-computed DeepVaR results from CSV into memory.
    These are produced by compute_deepvar.py which trains the DeepAR model.
    """
    global deepvar_results_cache
    cache = {}
    
    results_file = Path(__file__).parent / "data" / "deepvar_results" / "deepvar_dashboard.csv"
    
    if not results_file.exists():
        print("ℹ️  No DeepVaR results found. Run 'python compute_deepvar.py' to generate them.")
        print(f"   Expected file: {results_file}")
        return False
    
    try:
        df = pd.read_csv(results_file)
        
        cache = _index_deepvar_results(df, price_data)
        n_tickers = len(cache)
        n_dates = sum(len(dates) for dates in cache.values())
        date_range = sorted(set(
            d for dates in cache.values() for d in dates.keys()
        ))
        
        deepvar_results_cache = cache
        print(f"✅ Loaded DeepVaR results: {n_tickers} tickers, {n_dates} data points")
        if date_range:
            print(f"   Date range: {date_range[0]} to {date_range[-1]}")
        return True
        
    except Exception as e:
        print(f"⚠️  Error loading DeepVaR results: {e}")
        return False


def get_deepvar_for_ticker_date(ticker: str, date_str: str) -> Dict[str, float]:
    """
    Look up pre-computed DeepVaR values for a given ticker and date.
    Returns dict with deepVaR95, deepVaR99, deepBreach95, deepBreach99.
    """
    rows = deepvar_results_cache.get(ticker, {})
    if date_str in rows:
        return rows[date_str]
    return {'deepVaR95': 0.0, 'deepVaR99': 0.0, 'deepBreach95': 0, 'deepBreach99': 0}


def get_latest_deepvar_for_ticker(ticker: str) -> Dict[str, float]:
    """Get the most recent DeepVaR values for a ticker."""
    rows = deepvar_results_cache.get(ticker)
    if not rows:
        return {'deepVaR95': 0.0, 'deepVaR99': 0.0}
    
    return rows[max(rows)]


async def generate_xai_insights(
    title: str,
    content: str,
    sentiment: float,
    lime_words: List[Dict[str, Any]],
    explained_class: Optional[str] = None,
) -> str:
    """
    Generate human-centric XAI insights using OpenAI, grounded in LIME word scores.
    Returns empty string when OpenAI is not configured or the call fails.
    """
    if not OPENAI_API_KEY:
        return ""
    if not lime_words:
        return ""

    try:
        def _w(word: Dict[str, Any]) -> float:
            return float(word.get("weight", word.get("limeValue", 0)) or 0)

        top_words = sorted(lime_words, key=lambda x: abs(_w(x)), reverse=True)[:10]
        word_analysis = "\n".join(
            [
                f"- '{word['word']}': {_w(word):+.3f} "
                f"(relative importance: {float(word.get('importance', 0)):.2f})"
                for word in top_words
            ]
        )
        cls = (explained_class or "").lower()
        class_note = (
            f"FinBERT classified the text as '{cls}'. Each LIME weight is the word's push "
            f"toward that class (positive = supports '{cls}', negative = pulls away from it)."
            if cls else "LIME weights: positive = bullish, negative = bearish."
        )

        excerpt = (content or title or "")[:800]
        prompt = f"""Explain this news article's model sentiment for a professional reader.

Article Title: {title}
Article excerpt: {excerpt}
Stored FinBERT sentiment score (-1 bearish .. +1 bullish): {sentiment:.3f}
{class_note}

Top words by LIME weight:
{word_analysis}

Write four short sections with these exact headings:
### Why the model scored it this way
### Key words and phrases
### What the news is about
### Caveats
Ground every claim in the words and text above. Describe; do not recommend trades or give investment advice. Under 220 words."""

        headers = {
            "Authorization": f"Bearer {OPENAI_API_KEY}",
            "Content-Type": "application/json",
        }
        data = {
            "model": "gpt-4o-mini",
            "messages": [
                {
                    "role": "system",
                    "content": (
                        "You are a financial analyst specializing in sentiment analysis "
                        "and market insights. Provide clear, actionable insights based on "
                        "news sentiment and word-level XAI (LIME) attributions."
                    ),
                },
                {"role": "user", "content": prompt},
            ],
            "max_tokens": 500,
            "temperature": 0.7,
        }

        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(OPENAI_API_URL, headers=headers, json=data)
            response.raise_for_status()
            result = response.json()

        return result["choices"][0]["message"]["content"].strip()

    except Exception as e:
        print(f"OpenAI XAI insights error: {e}")
        return ""

def calculate_parametric_var(returns: pd.Series, confidence_level: float = 0.95) -> float:
    """
    Calculate Parametric VaR using normal distribution assumption (RiskMetrics approach)
    Matches reference implementation exactly
    
    Args:
        returns: Series of daily returns
        confidence_level: VaR confidence level (0.95 for 95%, 0.99 for 99%)
    
    Returns:
        VaR as a percentage (negative number representing loss)
    """
    if len(returns) < 30:  # Need sufficient data
        return 0.0
    
    # Calculate mean and standard deviation
    mean_return = returns.mean()
    volatility = returns.std()
    
    # Z-score for confidence level
    # For 95% confidence: z_score = norm.ppf(0.05) ≈ -1.645 (negative for lower tail)
    z_score = stats.norm.ppf(1 - confidence_level)
    
    # VaR formula (exactly as in reference): VaR = -1 * (mean + z_score * volatility)
    # This gives positive value representing loss magnitude
    # For 95%: VaR = -(mean + (-1.645) * sigma) = -(mean - 1.645*sigma) = -mean + 1.645*sigma
    var_positive = -(mean_return + z_score * volatility)
    
    # Return as negative percentage (representing loss, matching user requirement for "down level")
    return -var_positive * 100

def calculate_monte_carlo_var(returns: pd.Series, confidence_level: float = 0.95, 
                            n_simulations: int = 1000) -> float:
    """
    Calculate Monte Carlo VaR using simulation (RiskMetrics approach)
    
    Args:
        returns: Series of daily returns
        confidence_level: VaR confidence level
        n_simulations: Number of Monte Carlo simulations
    
    Returns:
        VaR as a percentage (negative number representing loss)
    """
    if len(returns) < 30:
        return 0.0
    
    # Calculate parameters from historical returns
    mean_return = returns.mean()
    volatility = returns.std()
    
    # Simulate future returns using normal distribution
    # Using fewer simulations (1000 instead of 10000) to show more variation from Parametric VaR
    # This introduces sampling error which makes the difference more visible
    # Note: Using a seed based on the data itself to ensure reproducibility
    # while still allowing variation between different datasets
    seed_value = int(abs(hash(str(returns.iloc[-10:].values.tobytes()))) % 10000)
    # Use the same seeded MT19937 stream without racing other requests.
    rng = np.random.RandomState(seed_value)
    simulated_returns = rng.normal(mean_return, volatility, n_simulations)
    
    # VaR is the percentile (exactly as in reference)
    # For 95% confidence: get 5th percentile (worst 5% of outcomes)
    var_percentile = (1 - confidence_level) * 100
    var_positive = -np.percentile(simulated_returns, var_percentile)
    
    # Return as negative percentage (representing loss, matching user requirement for "down level")
    # Note: With 1000 simulations, there will be more visible variation from Parametric VaR
    # due to sampling error, which helps distinguish the two methods
    return -var_positive * 100

async def fetch_deep_var(ticker: str, returns: pd.Series, confidence_level: float = 0.95) -> Optional[float]:
    """
    Fetch Deep VaR from external API endpoint
    
    Args:
        ticker: Stock ticker symbol
        returns: Series of daily returns
        confidence_level: VaR confidence level (0.95 for 95%, 0.99 for 99%)
    
    Returns:
        VaR as a percentage, or None if endpoint is unavailable
    """
    if not DEEP_VAR_API_URL:
        return None
    
    try:
        # Prepare request data
        returns_list = returns.tolist()
        request_data = {
            "ticker": ticker,
            "returns": returns_list,
            "confidence_level": confidence_level,
            "lookback_days": len(returns)
        }
        
        async with httpx.AsyncClient(timeout=VAR_API_TIMEOUT) as client:
            response = await client.post(
                f"{DEEP_VAR_API_URL}/calculate-var",
                json=request_data,
                headers={"Content-Type": "application/json"}
            )
            response.raise_for_status()
            result = response.json()
            
            # Extract VaR value (adjust based on actual API response structure)
            var_value = result.get("var", result.get("deepVaR", None))
            if var_value is not None:
                return float(var_value) * 100  # Convert to percentage if needed
            return None
            
    except Exception as e:
        print(f"Deep VaR API error for {ticker}: {e}")
        return None

async def fetch_blnn_var(ticker: str, returns: pd.Series, confidence_level: float = 0.95) -> Optional[float]:
    """
    Fetch BLNNVaR (Bayesian LSTM Neural Network VaR) from external API endpoint
    
    Args:
        ticker: Stock ticker symbol
        returns: Series of daily returns
        confidence_level: VaR confidence level (0.95 for 95%, 0.99 for 99%)
    
    Returns:
        VaR as a percentage, or None if endpoint is unavailable
    """
    # Single stocks: latest value of the nightly BCPNN VaR line (no live call).
    cached = bcpnn_var_results_cache.get(ticker)
    if cached:
        latest = cached[max(cached)]
        return latest["bcpnnVaR99" if confidence_level >= 0.99 else "bcpnnVaR95"]
    if not BLNN_VAR_API_URL:
        return None
    
    try:
        # Prepare request data
        returns_list = returns.tolist()
        request_data = {
            "ticker": ticker,
            "returns": returns_list,
            "confidence_level": confidence_level,
            "lookback_days": len(returns)
        }
        
        async with httpx.AsyncClient(timeout=VAR_API_TIMEOUT) as client:
            response = await client.post(
                f"{BLNN_VAR_API_URL}/calculate-var",
                json=request_data,
                headers={"Content-Type": "application/json"}
            )
            response.raise_for_status()
            result = response.json()
            
            # Extract VaR value (adjust based on actual API response structure)
            var_value = result.get("var", result.get("blnnVaR", None))
            if var_value is not None:
                return float(var_value) * 100  # Convert to percentage if needed
            return None
            
    except Exception as e:
        print(f"BLNNVaR API error for {ticker}: {e}")
        return None

async def calculate_risk_metrics(ticker: str, returns: pd.Series) -> Dict[str, float]:
    """
    Calculate comprehensive risk metrics for a stock or portfolio
    
    Args:
        ticker: Stock ticker symbol or portfolio identifier
        returns: Series of daily returns
    
    Returns:
        Dictionary of risk metrics including:
        - Parametric VaR (calculated locally)
        - Monte Carlo VaR (calculated locally)
        - Deep VaR (fetched from external API if available)
        - BLNNVaR (fetched from external API if available)
    """
    if len(returns) < 30:
        return {
            "parametricVaR95": 0.0,
            "monteCarloVaR95": 0.0,
            "deepVaR95": 0.0,
            "blnnVaR95": 0.0,
            "parametricVaR99": 0.0,
            "monteCarloVaR99": 0.0,
            "deepVaR99": 0.0,
            "blnnVaR99": 0.0,
            "sharpeRatio": 0.0,
            "volatility": 0.0,
            "returns": 0.0,
            "maxDrawdown": 0.0
        }
    
    # Calculate basic metrics
    volatility = float(returns.std() * np.sqrt(252) * 100)  # Annualized volatility
    avg_return = float(returns.mean() * 252 * 100)  # Annualized return
    
    # Calculate VaR metrics (Parametric and Monte Carlo are calculated locally)
    parametric_var_95 = calculate_parametric_var(returns, 0.95)
    parametric_var_99 = calculate_parametric_var(returns, 0.99)
    monte_carlo_var_95 = calculate_monte_carlo_var(returns, 0.95)
    monte_carlo_var_99 = calculate_monte_carlo_var(returns, 0.99)
    
    # DeepVaR: use pre-computed results from DeepAR model (run compute_deepvar.py to generate)
    deepvar_latest = get_latest_deepvar_for_ticker(ticker)
    deep_var_95 = deepvar_latest.get('deepVaR95', 0.0)
    deep_var_99 = deepvar_latest.get('deepVaR99', 0.0)
    
    # BLNNVaR: fetch from external API (not implemented yet, stays 0)
    blnn_var_95_task = fetch_blnn_var(ticker, returns, 0.95)
    blnn_var_99_task = fetch_blnn_var(ticker, returns, 0.99)
    blnn_var_95, blnn_var_99 = await asyncio.gather(blnn_var_95_task, blnn_var_99_task, return_exceptions=True)
    blnn_var_95 = 0.0 if (blnn_var_95 is None or isinstance(blnn_var_95, Exception)) else blnn_var_95
    blnn_var_99 = 0.0 if (blnn_var_99 is None or isinstance(blnn_var_99, Exception)) else blnn_var_99
    
    # Calculate Sharpe ratio
    risk_free_rate = 2.0  # 2% risk-free rate
    sharpe_ratio = (avg_return - risk_free_rate) / volatility if volatility > 0 else 0
    
    # Calculate max drawdown (simplified)
    cumulative_returns = (1 + returns).cumprod()
    running_max = cumulative_returns.expanding().max()
    drawdown = (cumulative_returns - running_max) / running_max
    max_drawdown = float(drawdown.min() * 100)
    
    return {
        "parametricVaR95": parametric_var_95,
        "monteCarloVaR95": monte_carlo_var_95,
        "deepVaR95": deep_var_95,
        "blnnVaR95": blnn_var_95,
        "parametricVaR99": parametric_var_99,
        "monteCarloVaR99": monte_carlo_var_99,
        "deepVaR99": deep_var_99,
        "blnnVaR99": blnn_var_99,
        "sharpeRatio": sharpe_ratio,
        "volatility": volatility,
        "returns": avg_return,
        "maxDrawdown": max_drawdown
    }

def calculate_backtesting_stats(returns: pd.Series, metrics: Dict[str, float], 
                                rolling_window_days: Optional[int] = None) -> Dict[str, Dict[str, float]]:
    """
    Calculate backtesting statistics by comparing historical returns to VaR predictions
    Uses proper out-of-sample backtesting: for each day, calculate VaR using only historical
    data up to (but not including) that day, then check if that day breaches the VaR.
    
    Args:
        returns: Series of daily returns
        metrics: Dictionary of VaR metrics (used as reference for Deep/BLNNVaR only)
        rolling_window_days: Number of days for rolling window (default: VAR_ROLLING_WINDOW_DAYS, typically 252)
    
    Returns:
        Dictionary of breach statistics for each VaR method
    """
    # Use configured rolling window size or default
    if rolling_window_days is None:
        rolling_window_days = VAR_ROLLING_WINDOW_DAYS
    
    # Need at least window_size + some days for testing
    # We need at least the rolling window to calculate VaR, plus at least 1 day to test
    min_required_days = rolling_window_days + 1
    if len(returns) < min_required_days:
        return {}
    
    breach_stats = {}
    
    # Define methods to backtest (only Parametric and Monte Carlo are recalculated)
    var_methods = [
        'parametricVaR95', 'monteCarloVaR95', 'blnnVaR95',
        'parametricVaR99', 'monteCarloVaR99', 'blnnVaR99'
    ]
    
    # Use configurable rolling window for VaR calculation
    # Default is 252 days (1 trading year) but can be configured
    window_size = min(rolling_window_days, len(returns) - 1)
    
    # Minimum window size: need at least 30 days to calculate meaningful VaR
    if window_size < 30:
        return {}
    
    for method in var_methods:
        # Only recalculate Parametric and Monte Carlo VaR
        # BLNNVaR uses the provided metrics (from API)
        if 'parametric' not in method and 'monteCarlo' not in method:
            # For BLNNVaR, skip if not available
            if method not in metrics or metrics[method] == 0.0:
                continue
            # Use constant VaR for these methods (since we can't recalculate from API)
            var_value = metrics[method]
            var_threshold = -var_value / 100
            
            # Count breaches using constant threshold
            breaches = (returns.iloc[window_size:] < var_threshold).sum()
            total_testable_days = len(returns) - window_size
        else:
            # For Parametric and Monte Carlo: recalculate VaR for each day
            confidence_level = 0.95 if '95' in method else 0.99
            breaches = 0
            total_testable_days = 0
            
            # Calculate VaR for each day using rolling window (out-of-sample)
            for i in range(window_size, len(returns)):
                # Get rolling window of returns up to (but not including) current day
                # This is the key: we use only historical data to predict the current day
                historical_returns = returns.iloc[i - window_size:i]
                
                # Calculate VaR based on historical data only
                if 'parametric' in method:
                    var_value = calculate_parametric_var(historical_returns, confidence_level)
                elif 'monteCarlo' in method:
                    var_value = calculate_monte_carlo_var(historical_returns, confidence_level)
                
                # VaR is already negative (representing loss), so threshold is VaR/100
                var_threshold = var_value / 100
                
                # Check if current day's return breaches the predicted VaR
                # A breach occurs when the actual return is worse (more negative) than VaR
                current_return = returns.iloc[i]
                if current_return < var_threshold:
                    breaches += 1
                
                total_testable_days += 1
        
        if total_testable_days > 0:
            breach_percentage = (breaches / total_testable_days) * 100
            
            # Expected breaches based on confidence level
            if '95' in method:
                expected_breaches = total_testable_days * 0.05
                expected_percentage = 5.0
            else:  # 99% confidence
                expected_breaches = total_testable_days * 0.01
                expected_percentage = 1.0
            
            breach_stats[method] = {
                'breachCount': int(breaches),
                'breachPercentage': round(breach_percentage, 2),
                'expectedBreaches': round(expected_breaches, 1),
                'expectedPercentage': expected_percentage,
                'totalDays': total_testable_days
            }
    
    return breach_stats

def calculate_var_timeseries_for_asset(
    ticker: str,
    stock_data: pd.Series,
    rolling_window: int = 252,
    compute_from_date: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """
    Calculate VaR time-series for a single asset with a given rolling window
    Also calculates breach flags for each day (out-of-sample backtesting)
    
    If compute_from_date is set, only append rows for dates >= compute_from_date (for incremental updates).
    """
    if stock_data.empty:
        return []
    
    # Calculate returns
    returns = stock_data.pct_change().dropna()
    
    if len(returns) < 30:
        return []
    
    timeseries_data = []
    
    # For incremental: find first index where date >= compute_from_date
    start_i = 0
    if compute_from_date:
        for i in range(len(returns)):
            date_str = returns.index[i].strftime('%Y-%m-%d') if hasattr(returns.index[i], 'strftime') else str(returns.index[i])[:10]
            if date_str >= compute_from_date:
                start_i = i
                break
    
    # For each day, calculate VaR using available historical data
    for i in range(start_i, len(returns)):
        # Determine how much historical data we have
        available_days = i  # Days before current day
        
        # Use rolling_window if we have enough data, otherwise use available_days (but min 30)
        # This ensures we use the specified rolling_window when possible
        if available_days >= rolling_window:
            window_to_use = rolling_window  # Use the full rolling window
        else:
            window_to_use = max(30, available_days)  # Use all available data (min 30)
        
        if window_to_use < 30:
            # Not enough data yet, skip this day
            continue
        
        # Get historical returns up to (but not including) current day
        start_idx = max(0, i - window_to_use)
        historical_returns = returns.iloc[start_idx:i]
        
        if len(historical_returns) < 30:
            continue
        
        # Calculate VaR for this day using historical data up to day i-1
        parametric_var_95 = calculate_parametric_var(historical_returns, 0.95)
        monte_carlo_var_95 = calculate_monte_carlo_var(historical_returns, 0.95)
        parametric_var_99 = calculate_parametric_var(historical_returns, 0.99)
        monte_carlo_var_99 = calculate_monte_carlo_var(historical_returns, 0.99)
        
        # Get current price (day i)
        price_idx = returns.index[i]
        price_value = stock_data.loc[price_idx]
        
        # Get previous day's price (day i-1) to calculate VaR price level
        # VaR is calculated using data up to day i-1, so VaR price should be based on day i-1's price
        if i > 0:
            prev_price_idx = returns.index[i - 1]
            prev_price_value = stock_data.loc[prev_price_idx]
        else:
            # For the first day, use current price
            prev_price_value = price_value
        
        # Format date
        if hasattr(price_idx, 'strftime'):
            date_str = price_idx.strftime('%Y-%m-%d')
        else:
            date_str = str(price_idx)
        
        # Calculate VaR price levels: VaR price = previous_price * (1 + VaR/100)
        # Since VaR is negative, this gives: prev_price * (1 - abs(VaR)/100)
        # This represents the price level below which we expect losses
        parametric_var_95_price = prev_price_value * (1 + parametric_var_95 / 100)
        monte_carlo_var_95_price = prev_price_value * (1 + monte_carlo_var_95 / 100)
        parametric_var_99_price = prev_price_value * (1 + parametric_var_99 / 100)
        monte_carlo_var_99_price = prev_price_value * (1 + monte_carlo_var_99 / 100)
        
        # Calculate actual return for day i (for breach detection)
        # This is the return from day i-1 to day i
        actual_return = returns.iloc[i] if i < len(returns) else 0.0
        
        # Convert VaR percentages to return thresholds (VaR is already negative)
        # A breach occurs when actual_return < var_threshold (both are negative)
        parametric_var_95_threshold = parametric_var_95 / 100  # Convert percentage to decimal
        monte_carlo_var_95_threshold = monte_carlo_var_95 / 100
        parametric_var_99_threshold = parametric_var_99 / 100
        monte_carlo_var_99_threshold = monte_carlo_var_99 / 100
        
        # Check for breaches: actual return is worse (more negative) than VaR threshold
        parametric_breach_95 = 1 if actual_return < parametric_var_95_threshold else 0
        monte_carlo_breach_95 = 1 if actual_return < monte_carlo_var_95_threshold else 0
        parametric_breach_99 = 1 if actual_return < parametric_var_99_threshold else 0
        monte_carlo_breach_99 = 1 if actual_return < monte_carlo_var_99_threshold else 0
        
        # DeepVaR: lookup pre-computed values from DeepAR model cache
        deepvar_row = get_deepvar_for_ticker_date(ticker, date_str)
        deep_var_95 = deepvar_row['deepVaR95']
        deep_var_99 = deepvar_row['deepVaR99']
        deep_breach_95 = int(deep_var_95 != 0 and actual_return * 100 < deep_var_95)
        deep_breach_99 = int(deep_var_99 != 0 and actual_return * 100 < deep_var_99)
        deep_var_95_price = prev_price_value * (1 + deep_var_95 / 100)
        deep_var_99_price = prev_price_value * (1 + deep_var_99 / 100)
        
        timeseries_data.append({
            "date": date_str,
            "price": float(price_value),
            "actualReturn": float(actual_return * 100),  # Store as percentage
            "parametricVaR95": float(parametric_var_95),
            "monteCarloVaR95": float(monte_carlo_var_95),
            "deepVaR95": float(deep_var_95),
            "parametricVaR99": float(parametric_var_99),
            "monteCarloVaR99": float(monte_carlo_var_99),
            "deepVaR99": float(deep_var_99),
            # Calculate VaR price levels based on previous day's price
            "parametricVaR95Price": float(parametric_var_95_price),
            "monteCarloVaR95Price": float(monte_carlo_var_95_price),
            "deepVaR95Price": float(deep_var_95_price),
            "parametricVaR99Price": float(parametric_var_99_price),
            "monteCarloVaR99Price": float(monte_carlo_var_99_price),
            "deepVaR99Price": float(deep_var_99_price),
            # Breach flags (1 = breach occurred, 0 = no breach)
            "parametricBreach95": int(parametric_breach_95),
            "monteCarloBreach95": int(monte_carlo_breach_95),
            "deepBreach95": int(deep_breach_95),
            "parametricBreach99": int(parametric_breach_99),
            "monteCarloBreach99": int(monte_carlo_breach_99),
            "deepBreach99": int(deep_breach_99),
        })
    
    return timeseries_data

VAR_CACHE_DIR = Path(__file__).parent / "data" / "var_cache"
_precalc_lock = threading.Lock()


async def precalculate_var_timeseries_async():
    """Run the VaR precalculation in a worker thread.

    The work is CPU-bound pandas/numpy with no awaits; run directly in a task it held the
    event loop for minutes, so /health and every API call hung until it finished.
    """
    await asyncio.to_thread(_precalculate_var_timeseries_locked)


def _precalculate_var_timeseries_locked():
    # Reloads and the scheduler can ask again while a run is going: run them one after another.
    with _precalc_lock:
        try:
            _precalculate_var_timeseries()
        except Exception as e:
            print(f"❌ VaR precalculation failed: {e}")


def _precalculate_var_timeseries():
    global var_timeseries_cache
    prices = price_data
    if prices is None:
        return
    snapshot = var_cache.build_snapshot(prices, VAR_CACHE_DIR, calculate_var_timeseries_for_asset)
    if snapshot:
        var_timeseries_cache = snapshot


def load_data():
    """Load and cache the data files"""
    global price_data, news_data, stock_info
    
    try:
        # Load price data
        data_path = Path(__file__).parent / "data"
        price_file = data_path / "sp100_daily_prices.csv"
        news_file = data_path / "news_sentiment_updated.json"
        
        if not price_file.exists() or not news_file.exists():
            raise FileNotFoundError("Data files not found")
        
        prices = pd.read_csv(price_file)
        prices['Date'] = pd.to_datetime(prices['Date'])
        prices.set_index('Date', inplace=True)
        prices.sort_index(inplace=True)

        # Load news data
        with open(news_file, 'r') as f:
            news = json.load(f)
        
        # Dynamically generate stock info for all stocks in the CSV
        stocks = {}
        
        # Define sector mappings for common stocks
        sector_mappings = {
            "AAPL": "Technology",
            "MSFT": "Technology", 
            "GOOGL": "Technology",
            "AMZN": "Consumer Discretionary",
            "META": "Communication Services",
            "TSLA": "Consumer Discretionary",
            "NVDA": "Technology",
            "JPM": "Financials",
            "JNJ": "Healthcare",
            "BRK.B": "Financials",
            "ABBV": "Healthcare",
            "ABT": "Healthcare",
            "ACN": "Technology",
            "ADBE": "Technology",
            "AIG": "Financials",
            "ALL": "Financials",
            "AMGN": "Healthcare",
            "AMT": "Real Estate",
            "AVGO": "Technology",
            "AXP": "Financials",
            "BA": "Industrials",
            "BAC": "Financials",
            "BK": "Financials",
            "BKNG": "Consumer Discretionary",
            "BLK": "Financials",
            "BMY": "Healthcare",
            "C": "Financials",
            "CAT": "Industrials",
            "CHTR": "Communication Services",
            "CL": "Consumer Staples",
            "CMCSA": "Communication Services",
            "COF": "Financials",
            "COP": "Energy",
            "COST": "Consumer Staples",
            "CRM": "Technology",
            "CSCO": "Technology",
            "CVS": "Healthcare",
            "CVX": "Energy",
            "DD": "Materials",
            "DHR": "Industrials",
            "DIS": "Communication Services",
            "DOW": "Materials",
            "DUK": "Utilities",
            "EMR": "Industrials",
            "EXC": "Utilities",
            "F": "Consumer Discretionary",
            "FDX": "Industrials",
            "GD": "Industrials",
            "GE": "Industrials",
            "GILD": "Healthcare",
            "GM": "Consumer Discretionary",
            "GS": "Financials",
            "HD": "Consumer Discretionary",
            "HON": "Industrials",
            "IBM": "Technology",
            "INTC": "Technology",
            "KHC": "Consumer Staples",
            "KO": "Consumer Staples",
            "LIN": "Materials",
            "LLY": "Healthcare",
            "LMT": "Industrials",
            "LOW": "Consumer Discretionary",
            "MA": "Financials",
            "MCD": "Consumer Discretionary",
            "MDLZ": "Consumer Staples",
            "MDT": "Healthcare",
            "MET": "Financials",
            "MMM": "Industrials",
            "MO": "Consumer Staples",
            "MRK": "Healthcare",
            "MS": "Financials",
            "NEE": "Utilities",
            "NFLX": "Communication Services",
            "NKE": "Consumer Discretionary",
            "ORCL": "Technology",
            "PEP": "Consumer Staples",
            "PFE": "Healthcare",
            "PG": "Consumer Staples",
            "PM": "Consumer Staples",
            "PYPL": "Technology",
            "QCOM": "Technology",
            "RTX": "Industrials",
            "SBUX": "Consumer Discretionary",
            "SLB": "Energy",
            "SO": "Utilities",
            "SPG": "Real Estate",
            "T": "Communication Services",
            "TGT": "Consumer Discretionary",
            "TMO": "Healthcare",
            "TXN": "Technology",
            "UNH": "Healthcare",
            "UNP": "Industrials",
            "UPS": "Industrials",
            "USB": "Financials",
            "V": "Financials",
            "VZ": "Communication Services",
            "WBA": "Consumer Staples",
            "WFC": "Financials",
            "WMT": "Consumer Staples",
            "XOM": "Energy"
        }
        
        # Generate stock info for all stocks in the CSV
        for ticker in prices.columns:
            if ticker != 'Date':  # Skip the Date column
                # Get company name (simplified - in real app you'd have a mapping)
                company_name = ticker.replace('.', ' ').title()
                if ticker == 'BRK.B':
                    company_name = "Berkshire Hathaway Inc."
                elif ticker == 'GOOGL':
                    company_name = "Alphabet Inc."
                elif ticker == 'META':
                    company_name = "Meta Platforms Inc."
                elif ticker == 'NVDA':
                    company_name = "NVIDIA Corporation"
                elif ticker == 'JPM':
                    company_name = "JPMorgan Chase & Co."
                elif ticker == 'JNJ':
                    company_name = "Johnson & Johnson"
                elif ticker == 'AAPL':
                    company_name = "Apple Inc."
                elif ticker == 'MSFT':
                    company_name = "Microsoft Corporation"
                elif ticker == 'AMZN':
                    company_name = "Amazon.com Inc."
                elif ticker == 'TSLA':
                    company_name = "Tesla Inc."
                
                # Get sector from mapping or default to "Other"
                sector = sector_mappings.get(ticker, "Other")
                
                stocks[ticker] = {
                    "name": company_name,
                    "sector": sector
                }
        
        price_data, news_data, stock_info = prices, news, stocks
        print("Data loaded successfully")

        load_market_caps()

    except Exception as e:
        print(f"Error loading data: {e}")
        raise


def load_market_caps() -> None:
    """
    Load cached market caps from ``data/market_caps.json`` into memory.

    File format (written by data_updater.update_market_caps):
    ``{"updated_at": "...", "tickers": {"AAPL": {"marketCap": ..., ...}, ...}}``
    """
    global market_caps_by_ticker
    market_caps_by_ticker = {}
    caps_path = Path(__file__).parent / "data" / "market_caps.json"
    if not caps_path.exists():
        print("ℹ️  market_caps.json not found — market caps will show as 0 until updated")
        return
    try:
        with open(caps_path, "r", encoding="utf-8") as f:
            raw = json.load(f)
    except (json.JSONDecodeError, OSError) as e:
        print(f"⚠️  Could not load market_caps.json: {e}")
        return

    tickers_block = raw.get("tickers") if isinstance(raw, dict) else None
    if not isinstance(tickers_block, dict):
        tickers_block = raw if isinstance(raw, dict) else {}

    loaded = 0
    for key, val in tickers_block.items():
        if key == "updated_at":
            continue
        if not isinstance(val, dict):
            continue
        mc = val.get("marketCap")
        if mc is None:
            continue
        try:
            fval = float(mc)
        except (TypeError, ValueError):
            continue
        if fval > 0:
            market_caps_by_ticker[key] = fval
            loaded += 1

    print(
        f"✅ Market caps loaded: {loaded} tickers "
        f"(file updated_at={raw.get('updated_at', 'n/a')})"
    )


# Load data on startup
# Set once prices, news and model results are in memory (the VaR cache may still be filling).
_data_ready = False
_warmup_task = None
DATA_LOADING_DETAIL = "Data is still loading after a restart. Please try again in a minute."


def _load_all_data():
    load_data()
    load_deepvar_results()
    load_bcpnn_var_results()


async def _warm_up():
    """Load data, then precalculate VaR, both off the event loop."""
    global _data_ready
    t0 = datetime.now()
    try:
        await asyncio.to_thread(_load_all_data)
    except Exception as e:
        print(f"❌ Startup data load failed: {e}")
    _data_ready = price_data is not None
    print(f"✅ Startup data load finished in {(datetime.now() - t0).total_seconds():.1f}s (ready={_data_ready})")
    await precalculate_var_timeseries_async()


@app.on_event("startup")
async def startup_event():
    # Return straight away so uvicorn opens the port; the heavy work runs in the background.
    global _warmup_task
    _warmup_task = asyncio.create_task(_warm_up())

@app.get("/")
async def root():
    """Root endpoint - API info"""
    return {
        "name": "AlphaVision API",
        "docs": "/docs",
        "redoc": "/redoc",
        "health": "/health",
        "message": "Use the dashboard at the frontend URL (port 8081). API docs at /docs"
    }

def _build_data_meta() -> Dict[str, Any]:
    """
    Provenance timestamps for dashboard transparency (accountability / EA).
    Returns partial nulls when a dataset is missing; caller may use 503 if prices unloaded.
    """
    build_sha = (
        os.getenv("BUILD_SHA", "").strip()
        or os.getenv("GIT_COMMIT", "").strip()
        or None
    )
    meta: Dict[str, Any] = {
        "version": app.version,
        "prices_as_of": None,
        "news_as_of": None,
        "deepvar_as_of": None,
        "deepvar_available": False,
        "inference_mode": "classical",
        "engines": [
            "parametric_vaR",
            "monte_carlo_vaR",
            "deep_ar",
            "finbert_sentiment",
        ],
        "neuromorphic_active": False,
        "build_sha": build_sha,
        "xai_api_configured": is_xai_configured(),
        "xai_provider": (
            "external" if is_xai_external() else ("mock" if is_xai_configured() else None)
        ),
        "chat_configured": bool(OPENAI_API_KEY),
        "llm_provider": "openai" if OPENAI_API_KEY else None,
        "uc2_sentiment_configured": is_uc2_sentiment_configured(),
        # Live probe filled in GET /api/meta (async); sync callers leave False.
        "uc2_sentiment_available": False,
        "bxai_configured": is_bxai_configured(),
        "bxai_available": False,
        "bcpnn_var_configured": bool(os.getenv("BCPNN_VAR_API_URL", "").strip()),
        "bcpnn_var_available": bool(bcpnn_var_results_cache),
        "bcpnn_var_as_of": None,
        "bcpnn_var_tickers": len(bcpnn_var_results_cache),
    }
    if bcpnn_var_results_cache:
        meta["bcpnn_var_as_of"] = max(max(d) for d in bcpnn_var_results_cache.values() if d)
        meta["engines"].append("uc2_bcpnn_var")

    if price_data is not None and len(price_data.index) > 0:
        meta["prices_as_of"] = price_data.index.max().strftime("%Y-%m-%d")

    if news_data is not None:
        max_news_dt: Optional[datetime] = None
        for stocks_news in news_data.values():
            if not isinstance(stocks_news, dict):
                continue
            for articles in stocks_news.values():
                if not isinstance(articles, list):
                    continue
                for article in articles:
                    parsed = _parse_article_datetime(article.get("date"))
                    if parsed is not None and (
                        max_news_dt is None or parsed > max_news_dt
                    ):
                        max_news_dt = parsed
        if max_news_dt is not None:
            meta["news_as_of"] = max_news_dt.strftime("%Y-%m-%d")

    results_file = (
        Path(__file__).parent / "data" / "deepvar_results" / "deepvar_dashboard.csv"
    )
    if deepvar_results_cache:
        meta["deepvar_available"] = True
        all_date_keys: List[str] = []
        for per_ticker in deepvar_results_cache.values():
            all_date_keys.extend(per_ticker.keys())
        if all_date_keys:
            meta["deepvar_as_of"] = max(all_date_keys)[:10]
    elif results_file.exists():
        meta["deepvar_available"] = True
        try:
            df = pd.read_csv(results_file)
            date_cols = [c for c in ("next_date", "date") if c in df.columns]
            if date_cols:
                combined = pd.concat(
                    [pd.to_datetime(df[c], errors="coerce") for c in date_cols]
                )
                valid = combined.dropna()
                if len(valid) > 0:
                    meta["deepvar_as_of"] = valid.max().strftime("%Y-%m-%d")
        except Exception:
            pass

    return meta


@app.get("/api/meta")
async def get_data_meta():
    """
    Data provenance for the dashboard (prices, news, Deep VaR as-of dates).
    Returns 503 if core price data has not been loaded yet.
    """
    if price_data is None:
        raise HTTPException(status_code=503, detail=DATA_LOADING_DETAIL)
    meta = _build_data_meta()
    meta["expected_close"] = latest_close().isoformat()
    meta["prices_behind"] = _prices_behind()
    meta["uc2_sentiment_check"] = await sentiment_check()
    if meta["uc2_sentiment_check"]["status"] == "ok":
        meta["uc2_sentiment_available"] = True
        if "uc2_bcpnn_sentiment" not in meta["engines"]:
            meta["engines"].append("uc2_bcpnn_sentiment")
    if is_bxai_configured() and await bxai_available():
        meta["bxai_available"] = True
        if "uc2_bcpnn_intrinsic_xai" not in meta["engines"]:
            meta["engines"].append("uc2_bcpnn_intrinsic_xai")
    return meta


@app.get("/health")
async def health_check():
    """Health check endpoint"""
    return {
        "status": "healthy",
        "data_ready": _data_ready,
        "var_cache_ready": bool(var_timeseries_cache) and not _precalc_lock.locked(),
        "timestamp": datetime.now().isoformat(),
    }

@app.get("/api/stocks")
async def get_stocks():
    """Get list of available stocks"""
    if price_data is None:
        raise HTTPException(status_code=503, detail=DATA_LOADING_DETAIL)
    
    stocks = []
    for ticker in price_data.columns:
        if ticker in stock_info:
            info = stock_info[ticker]
            # Get latest price
            latest_price = price_data[ticker].dropna().iloc[-1] if not price_data[ticker].dropna().empty else 0
            
            mc = float(market_caps_by_ticker.get(ticker, 0.0))
            stocks.append({
                "ticker": ticker,
                "name": info["name"],
                "sector": info["sector"],
                "price": float(latest_price),
                "marketCap": mc,
            })
    
    return {"stocks": stocks}

def _trailing_sentiment(rows, start_date):
    """Average up to five trading observations, preserving gaps and no look-ahead."""
    if not rows:
        return []
    frame = pd.DataFrame(rows)
    for column in ("sentiment", "sentimentFl"):
        if column not in frame:
            continue
        observed = frame[column].where(frame.volume > 0)
        averaged = observed.rolling(5, min_periods=1).mean()
        # The API uses zero for FinBERT on days without articles, null for FL.
        frame[column] = averaged.where(observed.notna(), frame[column])
    selected = frame[frame.date >= str(start_date)[:10]]
    return selected.astype(object).where(selected.notna(), None).to_dict("records")


@app.get("/api/stocks/{ticker}/price-history")
async def get_stock_price_history(
    ticker: str,
    days: int = Query(30, ge=1, le=365, description="Number of days to retrieve")
):
    """Get price history for a specific stock.

    ``sentiment`` is FinBERT (unchanged). Optional ``sentimentFl`` is the UC2
    federated BCPNN score when UC2_SENTIMENT_URL is available.
    """
    if price_data is None:
        raise HTTPException(status_code=503, detail=DATA_LOADING_DETAIL)
    
    if ticker not in price_data.columns:
        raise HTTPException(status_code=404, detail="Stock not found")
    
    # Get the last N days of data
    stock_data = price_data[ticker].dropna()
    if stock_data.empty:
        raise HTTPException(status_code=404, detail="No price data available")
    
    # Get the latest available data (use the last available date from price data)
    latest_date = stock_data.index[-1]
    start_date = latest_date - pd.Timedelta(days=days-1)
    
    # Filter to the last N days from the latest available date
    recent_data = stock_data.iloc[max(0, stock_data.index.searchsorted(start_date) - 4):]
    
    use_uc2 = await uc2_sentiment_available()

    # Convert to the format expected by frontend
    price_history = []
    day_articles: List[Optional[List[dict]]] = []
    ticker_key = f"{ticker}.US"
    # Also check BRK-B.US for BRK.B (legacy Finnhub format)
    alt_ticker_key = "BRK-B.US" if ticker == "BRK.B" else None
    for date, price in recent_data.items():
        sentiment = 0.0
        volume = 0
        date_str = date.strftime("%Y-%m-%d")
        articles_for_day: Optional[List[dict]] = None

        if date_str in news_data:
            stock_news = news_data[date_str]
            news_key = ticker_key if ticker_key in stock_news else (
                alt_ticker_key if alt_ticker_key and alt_ticker_key in stock_news else None
            )
            if news_key:
                articles = stock_news[news_key]
                if articles:
                    sentiments = [article.get("sentiment", 0.0) for article in articles]
                    sentiment = sum(sentiments) / len(sentiments) if sentiments else 0.0
                    volume = len(articles)
                    articles_for_day = articles

        day_articles.append(articles_for_day)
        price_history.append({
            "date": date_str,
            "price": float(price),
            "sentiment": float(sentiment),
            "volume": int(volume),
        })

    if use_uc2 and any(day_articles):
        fl_scores = await mean_scores_for_article_groups(day_articles)
        for i, fl_score in enumerate(fl_scores):
            if fl_score is not None:
                price_history[i]["sentimentFl"] = float(fl_score)
    
    return {"priceHistory": _trailing_sentiment(price_history, start_date)}


def _parse_article_datetime(dt_val: Any) -> Optional[datetime]:
    """Parse article date from ISO string or epoch; return None if unparseable."""
    if dt_val is None:
        return None
    if isinstance(dt_val, (int, float)):
        try:
            return datetime.fromtimestamp(float(dt_val), tz=timezone.utc)
        except (ValueError, OSError):
            return None
    if isinstance(dt_val, str) and dt_val.strip():
        s = dt_val.strip().replace("Z", "+00:00")
        try:
            parsed = datetime.fromisoformat(s)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            return parsed
        except ValueError:
            try:
                return datetime.strptime(s[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
            except ValueError:
                return None
    return None


@app.get("/api/stocks/{ticker}/news")
async def get_stock_news(
    ticker: str,
    limit: int = Query(10, ge=1, le=50, description="Number of news items to retrieve"),
    days: int = Query(60, ge=1, le=365, description="Only include articles from the last N calendar days"),
):
    """Get news headlines for a specific stock (newest first, within the last ``days``)."""
    if news_data is None:
        raise HTTPException(status_code=503, detail=DATA_LOADING_DETAIL)

    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    news_items = []

    # Keys are "AAPL.US", "BRK.B.US", etc.
    ticker_key = f"{ticker}.US"
    alt_ticker_key = f"{ticker.replace('.B', '-B')}.US" if ticker == "BRK.B" else None

    for _bucket_date, stocks_news in news_data.items():
        key = ticker_key if ticker_key in stocks_news else (
            alt_ticker_key if alt_ticker_key and alt_ticker_key in stocks_news else None
        )
        if not key:
            continue
        for article in stocks_news[key]:
            title = article.get("title")
            if not title:
                continue
            parsed_dt = _parse_article_datetime(article.get("date"))
            if parsed_dt is None or parsed_dt < cutoff:
                continue
            news_items.append({
                "title": title,
                "source": article.get("publisher", "Unknown"),
                "date": parsed_dt.strftime("%Y-%m-%d"),
                "sort_ts": parsed_dt.timestamp(),
                "sentiment": float(article.get("sentiment", 0.0)),
                "url": article.get("link", article.get("url", "")),
                "content": article.get("content", ""),
                "article_id": article_storage_id(article),
            })

    news_items.sort(key=lambda x: x["sort_ts"], reverse=True)
    for item in news_items:
        item.pop("sort_ts", None)
    return {"news": news_items[:limit]}

# Isolate expensive work from the event loop and the default executor used
# by data reloads. The worker limit also applies after a client disconnects.
_risk_workers = ThreadPoolExecutor(max_workers=2, thread_name_prefix="risk")


def _risk_worker(handler):
    @wraps(handler)
    async def dispatch(*args, **kwargs):
        def compute():
            # Large history responses also cost CPU to encode.
            result = handler(*args, **kwargs)
            return JSONResponse(jsonable_encoder(result))

        return await asyncio.get_running_loop().run_in_executor(_risk_workers, compute)

    return dispatch


def _stock_records(ticker, window, days, stock):
    """Align the private cache copy with observed prices after feed revisions."""
    rows = var_cache.records(var_timeseries_cache, ticker, window, days)
    if not rows:
        return []
    dates = pd.to_datetime([row["date"] for row in rows])
    # Keep serving the last snapshot during reload. Ignore dates no longer
    # supported by the feed without starting a full-history calculation.
    positions = stock.index.get_indexer(dates)
    values = stock.to_numpy()
    aligned = []
    for row, pos in zip(rows, positions):
        if pos < 1:
            continue
        aligned.append(row)
        price, previous = values[pos], values[pos - 1]
        actual = float((price / previous - 1) * 100)
        row.update(price=float(price), actualReturn=actual)
        for method in ("parametric", "monteCarlo"):
            for level in (95, 99):
                key = f"{method}VaR{level}"
                threshold = row[key]
                row[key + "Price"] = float(previous * (1 + threshold / 100))
                row[f"{method}Breach{level}"] = int(actual < threshold)
    return aligned


@app.get("/api/stocks/{ticker}/metrics")
@_risk_worker
def get_stock_metrics(
    ticker: str,
    days: int = Query(None, description="Number of days for backtesting period (uses all data if not specified)"),
    rolling_window: int = Query(None, description="Rolling window size for VaR backtesting (default: VAR_ROLLING_WINDOW_DAYS)")
):
    """Get risk metrics for a specific stock - uses pre-calculated breach data from cache"""
    prices = price_data
    if prices is None:
        raise HTTPException(status_code=503, detail=DATA_LOADING_DETAIL)
    
    if ticker not in prices.columns:
        raise HTTPException(status_code=404, detail="Stock not found")
    
    # Get price data for calculations
    stock_data = prices[ticker].dropna()
    if stock_data.empty:
        raise HTTPException(status_code=404, detail="No price data available")
    
    # Determine rolling window to use
    if rolling_window is None:
        rolling_window = VAR_ROLLING_WINDOW_DAYS
    
    # Round to nearest standard window if not exact match
    standard_windows = var_cache.WINDOWS
    closest_window = min(standard_windows, key=lambda x: abs(x - rolling_window))
    
    # For metrics calculation, use only the selected period
    if days and days > 0:
        stock_data_for_metrics = stock_data.tail(days)
    else:
        stock_data_for_metrics = stock_data
    
    # Calculate returns for metrics (using selected period only)
    returns_for_metrics = stock_data_for_metrics.pct_change().dropna()
    
    # Calculate comprehensive risk metrics using the selected period
    metrics = asyncio.run(calculate_risk_metrics(ticker, returns_for_metrics))
    
    # Try to get backtesting stats from pre-calculated cache
    backtesting_stats = {}
    
    timeseries_data = _stock_records(ticker, closest_window, days, stock_data)
    if timeseries_data:
        # Calculate breach statistics from pre-calculated data
        var_methods = [
            ('parametricVaR95', 'parametricBreach95'),
            ('monteCarloVaR95', 'monteCarloBreach95'),
            ('parametricVaR99', 'parametricBreach99'),
            ('monteCarloVaR99', 'monteCarloBreach99'),
        ]
        
        total_days = len(timeseries_data)
        
        for var_key, breach_key in var_methods:
            if var_key in metrics:
                # Count breaches from pre-calculated data
                breaches = sum(1 for day in timeseries_data if day.get(breach_key, 0) == 1)
                expected_breaches = total_days * (0.05 if '95' in var_key else 0.01)
                expected_percentage = 5.0 if '95' in var_key else 1.0
                
                backtesting_stats[var_key] = {
                    'breachCount': breaches,
                    'expectedBreaches': round(expected_breaches, 1),
                    'expectedPercentage': expected_percentage,
                    'totalDays': total_days
                }
        
        print(f"✅ Used pre-calculated breach data for {ticker} (rolling_window={closest_window}, days={days or 'all'})")
    else:
        # Fallback: calculate backtesting stats on-demand (slower)
        print(f"⚠️  Cache miss for {ticker} (rolling_window={closest_window}), calculating backtesting on-demand...")
        
        # For backtesting, we need enough historical data
        if days and days > 0:
            stock_data_for_backtesting = stock_data.tail(days + closest_window)
        else:
            stock_data_for_backtesting = stock_data
        
        returns_for_backtesting = stock_data_for_backtesting.pct_change().dropna()
        backtesting_stats = calculate_backtesting_stats(returns_for_backtesting, metrics, rolling_window_days=closest_window)
        
        # If days parameter was provided, recalculate for just the selected period
        if days and days > 0 and len(returns_for_backtesting) >= closest_window + days:
            period_returns = returns_for_backtesting.tail(days + closest_window)
            backtesting_stats = calculate_backtesting_stats(period_returns, metrics, rolling_window_days=closest_window)
    
    # Match the chart's exact sample, including its 30-return warm-up on a miss.
    if not timeseries_data:
        sample = stock_data.pct_change().dropna().iloc[30:]
        if days and days > 0:
            sample = sample.tail(days)
        timeseries_data = [{"date": date, "actualReturn": value * 100}
                           for date, value in sample.items()]
    for level, probability in ((95, 0.05), (99, 0.01)):
        key = f"deepVaR{level}"
        hits = []
        for day in timeseries_data:
            forecast = get_deepvar_for_ticker_date(ticker, str(day["date"])[:10])[key]
            if forecast:
                hits.append(day["actualReturn"] < forecast)
        backtesting_stats[key] = {
            "breachCount": int(sum(hits)), "totalDays": len(hits),
            "expectedBreaches": round(len(hits) * probability, 1),
            "expectedPercentage": probability * 100,
        }

    return {
        "metrics": metrics,
        "backtesting": backtesting_stats,
        "rolling_window": closest_window
    }

@app.get("/api/stocks/{ticker}/var-timeseries")
@_risk_worker
def get_var_timeseries(
    ticker: str,
    days: int = Query(None, description="Number of days for time series (uses all data if not specified)"),
    rolling_window: int = Query(None, description="Rolling window size for VaR calculation (default: VAR_ROLLING_WINDOW_DAYS)")
):
    """Get time-series VaR data for plotting - returns pre-calculated data from cache"""
    prices = price_data
    if prices is None:
        raise HTTPException(status_code=503, detail=DATA_LOADING_DETAIL)
    
    if ticker not in prices.columns:
        raise HTTPException(status_code=404, detail="Stock not found")
    
    # Use configured rolling window size or default
    if rolling_window is None:
        rolling_window = VAR_ROLLING_WINDOW_DAYS
    
    # Round to nearest standard window if not exact match
    standard_windows = var_cache.WINDOWS
    closest_window = min(standard_windows, key=lambda x: abs(x - rolling_window))
    
    # Try to get from pre-calculated cache first
    stock_data = prices[ticker].dropna()
    timeseries_data = _stock_records(ticker, closest_window, days, stock_data)
    if not timeseries_data:
        print(f"⚠️  Cache miss for {ticker} (rolling_window={closest_window}), calculating on-demand...")
        if stock_data.empty:
            raise HTTPException(status_code=404, detail="No price data available")
        
        # If days parameter is provided, limit the data we process
        if days and days > 0:
            # Only need to process the last N days + rolling window for calculation
            stock_data = stock_data.tail(days + closest_window)
        
        timeseries_data = calculate_var_timeseries_for_asset(ticker, stock_data, closest_window)
        
        if not timeseries_data:
            raise HTTPException(status_code=400, detail="Not enough data for VaR calculation")
    
        if days and days > 0:
            timeseries_data = timeseries_data[-days:]

    # Cached rows may predate the current forecast file. Never revive stale values.
    for day_data in timeseries_data:
        date_str = str(day_data["date"])[:10]
        forecast = get_deepvar_for_ticker_date(ticker, date_str)
        price = day_data["price"]
        actual = day_data["actualReturn"]
        prior = price / (1 + actual / 100) if actual > -100 else price
        for level in (95, 99):
            key = f"deepVaR{level}"
            threshold = forecast[key]
            day_data[key] = threshold
            day_data[f"deepBreach{level}"] = int(threshold != 0 and actual < threshold)
            day_data[key + "Price"] = prior * (1 + threshold / 100) if threshold else price
        prev_price = prior
        # BCPNN VaR (served under the existing blnn* keys for API compatibility)
        bcpnn_row = bcpnn_var_results_cache.get(ticker, {}).get(date_str)
        if bcpnn_row:
            day_data["blnnVaR95"] = bcpnn_row["bcpnnVaR95"]
            day_data["blnnVaR99"] = bcpnn_row["bcpnnVaR99"]
            day_data["blnnVaR95Price"] = prev_price * (1 + bcpnn_row["bcpnnVaR95"] / 100)
            day_data["blnnVaR99Price"] = prev_price * (1 + bcpnn_row["bcpnnVaR99"] / 100)
            day_data["blnnBreach95"] = int(bool(day_data["blnnVaR95"]) and actual < day_data["blnnVaR95"])
            day_data["blnnBreach99"] = int(bool(day_data["blnnVaR99"]) and actual < day_data["blnnVaR99"])
        else:
            day_data["blnnVaR95"] = 0.0
            day_data["blnnVaR99"] = 0.0
            day_data["blnnVaR95Price"] = price
            day_data["blnnVaR99Price"] = price
            day_data["blnnBreach95"] = 0
            day_data["blnnBreach99"] = 0
    
    return {
        "timeseries": timeseries_data,
        "rolling_window": closest_window
    }


def _bxai_log_returns_window(
    ticker: str,
    end: Optional[str],
) -> tuple[Optional[List[float]], Optional[List[str]], Optional[str]]:
    """
    Build 252 daily log returns (oldest first) from AlphaVision prices.

    Returns (log_returns, dates, resolved_end). If history is too short, returns
    (None, None, end) so the caller can reject an incomplete local window.
    """
    if price_data is None or ticker not in price_data.columns:
        return None, None, end

    series = price_data[ticker].dropna()
    if series.empty:
        return None, None, end

    if end:
        end_ts = pd.Timestamp(end)
        series = series.loc[:end_ts]
    if series.empty:
        return None, None, end

    resolved_end = series.index[-1].strftime("%Y-%m-%d")
    # Need 253 closes -> 252 log returns
    if len(series) < BXAI_WINDOW_LEN + 1:
        return None, None, resolved_end

    window_prices = series.tail(BXAI_WINDOW_LEN + 1)
    log_rets = np.log(window_prices).diff().dropna()
    if len(log_rets) != BXAI_WINDOW_LEN:
        return None, None, resolved_end

    dates = [d.strftime("%Y-%m-%d") for d in log_rets.index]
    return [float(x) for x in log_rets.tolist()], dates, resolved_end


@app.post("/api/stocks/{ticker}/intrinsic-xai")
async def post_intrinsic_xai(
    ticker: str,
    end: Optional[str] = Query(
        None,
        description="Last day of the 252-day window (YYYY-MM-DD); default: latest price day",
    ),
):
    """
    Intrinsic BCPNN explanation for a UC2 VaR window (optional sibling service).

    Requires 252 local log returns. A shorter window cannot be explained
    using the separate BXAI catalogue because it may contain different prices.
    """
    if not is_bxai_configured():
        raise HTTPException(
            status_code=503,
            detail="Intrinsic XAI is not configured (set BXAI_API_URL)",
        )
    if price_data is None:
        raise HTTPException(status_code=503, detail=DATA_LOADING_DETAIL)
    if ticker not in price_data.columns:
        raise HTTPException(status_code=404, detail="Stock not found")

    log_returns, dates, resolved_end = _bxai_log_returns_window(ticker, end)
    if log_returns is None or dates is None:
        raise HTTPException(status_code=422, detail="A complete local BCPNN window is required")
    try:
        explanation = await explain_uc2_window(
            ticker=ticker, end=resolved_end, log_returns=log_returns, dates=dates,
        )
    except BxaiClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    summary = explanation.get("summary") or {}
    if summary.get("window") != [dates[0], dates[-1]]:
        raise HTTPException(status_code=502, detail="Explanation window does not match the requested dates")
    return {
        "ticker": ticker,
        "end": resolved_end or end,
        "input_mode": "log_returns",
        "key": explanation.get("key"),
        "source": explanation.get("source"),
        "elapsed_s": explanation.get("elapsed_s"),
        "summary": summary,
        "figures": explanation.get("figures") or {},
        "model": explanation.get("model"),
        "method": explanation.get("method"),
        "family": explanation.get("family"),
    }


@app.get("/api/intrinsic-xai/figures/{key}/{name}.png")
async def get_intrinsic_xai_figure(key: str, name: str):
    """Proxy a bxai explanation PNG so the browser never talks to BXAI directly."""
    if not is_bxai_configured():
        raise HTTPException(status_code=503, detail="Intrinsic XAI is not configured")
    try:
        png = await fetch_figure_png(key, name)
    except BxaiClientError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return Response(content=png, media_type="image/png")


def _portfolio_deepvar(weights, date_str):
    """Weighted thresholds are available only for a complete portfolio."""
    q95 = q99 = 0.0
    for ticker, weight in weights.items():
        if not weight:
            continue
        row = get_deepvar_for_ticker_date(ticker, date_str)
        if not row["deepVaR95"] or not row["deepVaR99"]:
            return 0.0, 0.0
        q95 += weight * row["deepVaR95"]
        q99 += weight * row["deepVaR99"]
    return q95, q99


@app.post("/api/portfolio/metrics")
@_risk_worker
def get_portfolio_metrics(request: PortfolioRequest):
    """Calculate portfolio metrics. cash_weight is a zero-return sleeve (dilutes risk)."""
    prices = price_data
    if prices is None:
        raise HTTPException(status_code=503, detail=DATA_LOADING_DETAIL)
    
    selected_assets = request.selected_assets
    weights = request.weights
    cash_weight = request.cash_weight
    _validate_portfolio_weights(selected_assets, weights, cash_weight)
    
    # Portfolio return = sum(w_i * r_i); cash contributes 0 (not in loop)
    portfolio_returns = pd.Series(dtype=float)
    
    for ticker, weight in weights.items():
        if ticker in prices.columns:
            stock_data = prices[ticker].dropna()
            if not stock_data.empty:
                stock_returns = stock_data.pct_change().dropna()
                if portfolio_returns.empty:
                    portfolio_returns = stock_returns * weight
                else:
                    # Align dates and add weighted returns
                    aligned_returns = stock_returns.reindex(portfolio_returns.index, method='ffill')
                    portfolio_returns += aligned_returns * weight
    
    if portfolio_returns.empty:
        raise HTTPException(status_code=400, detail="No valid portfolio data")
    
    # Create portfolio identifier for API calls
    portfolio_ticker = f"PORTFOLIO_{'_'.join(sorted(selected_assets))}"
    
    # Calculate portfolio risk metrics using the same function
    portfolio_metrics = asyncio.run(calculate_risk_metrics(portfolio_ticker, portfolio_returns))
    
    # Calculate backtesting statistics for portfolio
    portfolio_backtesting = calculate_backtesting_stats(portfolio_returns, portfolio_metrics)
    
    # The synthetic portfolio identifier has no DeepVaR model of its own.
    # Use the same complete, dated forecasts as the portfolio time series.
    observations = [(value * 100, _portfolio_deepvar(weights, str(day)[:10]))
                    for day, value in portfolio_returns.iloc[30:].items()]
    for idx, level in enumerate((95, 99)):
        key = f"deepVaR{level}"
        portfolio_metrics[key] = observations[-1][1][idx] if observations else 0.0
        hits = [value < pair[idx] for value, pair in observations if pair[idx]]
        portfolio_backtesting[key] = {
            "breachCount": int(sum(hits)), "totalDays": len(hits),
            "expectedBreaches": round(len(hits) * (100 - level) / 100, 1),
            "expectedPercentage": 100 - level,
        }

    return {
        "metrics": portfolio_metrics,
        "backtesting": portfolio_backtesting
    }

@app.post("/api/portfolio/price-history")
@_risk_worker
def get_portfolio_price_history(request: PortfolioPriceHistoryRequest):
    """Get portfolio price history"""
    news = news_data
    prices = price_data
    if prices is None:
        raise HTTPException(status_code=503, detail=DATA_LOADING_DETAIL)
    
    selected_assets = request.selected_assets
    weights = request.weights
    days = request.days
    cash_weight = request.cash_weight
    
    if days < 1 or days > 365:
        raise HTTPException(status_code=400, detail="Days must be between 1 and 365")
    
    _validate_portfolio_weights(selected_assets, weights, cash_weight)
    
    # Get the last N days of data
    end_date = prices.index[-1]
    start_date = end_date - timedelta(days=days - 1)
    
    # Filter data to the requested period
    period_data = prices.iloc[max(0, prices.index.searchsorted(start_date) - 4):]
    
    # Calculate weighted portfolio prices
    portfolio_history = []
    
    for date in period_data.index:
        portfolio_price = 0.0
        portfolio_sentiment = 0.0
        portfolio_volume = 0.0
        
        # Calculate weighted sentiment from news data for this date
        date_str = date.strftime("%Y-%m-%d")
        total_weight = 0.0
        news_weight = 0.0
        
        # Equity prices only; cash_weight has no price series
        for ticker, weight in weights.items():
            if ticker in period_data.columns:
                price = period_data.loc[date, ticker]
                if not pd.isna(price):
                    portfolio_price += price * weight
                    total_weight += weight
                    
                    # Get real sentiment from news data for this stock on this date
                    stock_sentiment = 0.0
                    stock_volume = 0
                    
                    if date_str in news:
                        stock_news = news[date_str]
                        ticker_key = f"{ticker}.US"
                        alt_ticker_key = "BRK-B.US" if ticker == "BRK.B" else None
                        news_key = ticker_key if ticker_key in stock_news else (
                            alt_ticker_key if alt_ticker_key and alt_ticker_key in stock_news else None
                        )
                        if news_key:
                            articles = stock_news[news_key]
                            if articles:
                                sentiments = [article.get("sentiment", 0.0) for article in articles]
                                stock_sentiment = sum(sentiments) / len(sentiments) if sentiments else 0.0
                                stock_volume = len(articles)
                    
                    if stock_volume == 0:
                        stock_sentiment = 0.0
                        stock_volume = 0
                    
                    # Add weighted sentiment and volume to portfolio
                    if stock_volume:
                        news_weight += weight
                    portfolio_sentiment += stock_sentiment * weight
                    portfolio_volume += stock_volume if weight > 0 else 0
        
        if portfolio_price > 0:
            # Normalize sentiment by total weight if we have weights
            if total_weight > 0:
                portfolio_sentiment = portfolio_sentiment / news_weight if news_weight else 0.0
            
            portfolio_history.append({
                "date": date.strftime("%Y-%m-%d"),
                "price": float(portfolio_price),
                "sentiment": float(portfolio_sentiment),
                "volume": int(portfolio_volume)
            })
    
    return {"priceHistory": _trailing_sentiment(portfolio_history, start_date)}


@app.post("/api/portfolio/var-timeseries")
@_risk_worker
def get_portfolio_var_timeseries(request: PortfolioVaRTimeSeriesRequest):
    """Get time-series VaR data for portfolio - similar to asset endpoint"""
    prices = price_data
    if prices is None:
        raise HTTPException(status_code=503, detail=DATA_LOADING_DETAIL)
    
    selected_assets = request.selected_assets
    weights = request.weights
    days = request.days
    rolling_window = request.rolling_window
    cash_weight = request.cash_weight
    
    _validate_portfolio_weights(selected_assets, weights, cash_weight)
    
    # Use configured rolling window size or default
    if rolling_window is None:
        rolling_window = VAR_ROLLING_WINDOW_DAYS
    
    # Round to nearest standard window if not exact match
    standard_windows = var_cache.WINDOWS
    closest_window = min(standard_windows, key=lambda x: abs(x - rolling_window))
    
    # Calculate portfolio returns (weighted sum of individual asset returns)
    portfolio_returns = pd.Series(dtype=float)
    portfolio_prices = pd.Series(dtype=float)
    
    for ticker, weight in weights.items():
        if ticker in prices.columns:
            stock_data = prices[ticker].dropna()
            if not stock_data.empty:
                stock_returns = stock_data.pct_change().dropna()
                stock_prices = stock_data[stock_returns.index]  # Align prices with returns
                
                if portfolio_returns.empty:
                    portfolio_returns = stock_returns * weight
                    portfolio_prices = stock_prices * weight
                else:
                    # Align dates and add weighted returns/prices
                    aligned_returns = stock_returns.reindex(portfolio_returns.index, method='ffill')
                    aligned_prices = stock_prices.reindex(portfolio_prices.index, method='ffill')
                    portfolio_returns += aligned_returns * weight
                    portfolio_prices += aligned_prices * weight
    
    if portfolio_returns.empty or len(portfolio_returns) < 30:
        raise HTTPException(status_code=400, detail="Not enough data for VaR calculation")
    
    # If days parameter is provided, limit the data we process
    if days and days > 0:
        portfolio_returns = portfolio_returns.tail(days + closest_window)
        portfolio_prices = portfolio_prices.tail(days + closest_window)
    
    # Calculate VaR time-series for portfolio (similar to calculate_var_timeseries_for_asset)
    timeseries_data = []
    
    for i in range(len(portfolio_returns)):
        available_days = i  # Days before current day
        
        # Determine the window to use
        if available_days >= closest_window:
            window_to_use = closest_window
        else:
            window_to_use = max(30, available_days)
        
        if window_to_use < 30:
            continue
        
        start_idx = max(0, i - window_to_use)
        historical_returns = portfolio_returns.iloc[start_idx:i]
        
        if len(historical_returns) < 30:
            continue
        
        # Calculate VaR for this day
        parametric_var_95 = calculate_parametric_var(historical_returns, 0.95)
        monte_carlo_var_95 = calculate_monte_carlo_var(historical_returns, 0.95)
        parametric_var_99 = calculate_parametric_var(historical_returns, 0.99)
        monte_carlo_var_99 = calculate_monte_carlo_var(historical_returns, 0.99)
        
        price_idx = portfolio_returns.index[i]
        price_value = portfolio_prices.loc[price_idx]
        
        if i > 0:
            prev_price_idx = portfolio_returns.index[i - 1]
            prev_price_value = portfolio_prices.loc[prev_price_idx]
        else:
            prev_price_value = price_value
        
        if hasattr(price_idx, 'strftime'):
            date_str = price_idx.strftime('%Y-%m-%d')
        else:
            date_str = str(price_idx)
        
        # Calculate VaR price levels (using previous day's price)
        parametric_var_95_price = prev_price_value * (1 + parametric_var_95 / 100)
        monte_carlo_var_95_price = prev_price_value * (1 + monte_carlo_var_95 / 100)
        parametric_var_99_price = prev_price_value * (1 + parametric_var_99 / 100)
        monte_carlo_var_99_price = prev_price_value * (1 + monte_carlo_var_99 / 100)
        
        actual_return = portfolio_returns.iloc[i] if i < len(portfolio_returns) else 0.0
        
        # Check for breaches
        parametric_var_95_threshold = parametric_var_95 / 100
        monte_carlo_var_95_threshold = monte_carlo_var_95 / 100
        parametric_var_99_threshold = parametric_var_99 / 100
        monte_carlo_var_99_threshold = monte_carlo_var_99 / 100
        
        parametric_breach_95 = 1 if actual_return < parametric_var_95_threshold else 0
        monte_carlo_breach_95 = 1 if actual_return < monte_carlo_var_95_threshold else 0
        parametric_breach_99 = 1 if actual_return < parametric_var_99_threshold else 0
        monte_carlo_breach_99 = 1 if actual_return < monte_carlo_var_99_threshold else 0
        
        deep_var_95, deep_var_99 = _portfolio_deepvar(weights, date_str)
        deep_breach_95 = 1 if (deep_var_95 and actual_return < (deep_var_95 / 100)) else 0
        deep_breach_99 = 1 if (deep_var_99 and actual_return < (deep_var_99 / 100)) else 0
        # BLNNVaR: not implemented yet
        blnn_var_95 = 0.0
        blnn_var_99 = 0.0
        
        deep_var_95_price = prev_price_value * (1 + deep_var_95 / 100) if deep_var_95 else price_value
        deep_var_99_price = prev_price_value * (1 + deep_var_99 / 100) if deep_var_99 else price_value
        blnn_var_95_price = price_value
        blnn_var_99_price = price_value
        blnn_breach_95 = 0
        blnn_breach_99 = 0
        
        timeseries_data.append({
            "date": date_str,
            "price": float(price_value),
            "actualReturn": float(actual_return * 100),
            "parametricVaR95": float(parametric_var_95),
            "monteCarloVaR95": float(monte_carlo_var_95),
            "parametricVaR99": float(parametric_var_99),
            "monteCarloVaR99": float(monte_carlo_var_99),
            "deepVaR95": float(deep_var_95),
            "blnnVaR95": float(blnn_var_95),
            "deepVaR99": float(deep_var_99),
            "blnnVaR99": float(blnn_var_99),
            "parametricVaR95Price": float(parametric_var_95_price),
            "monteCarloVaR95Price": float(monte_carlo_var_95_price),
            "parametricVaR99Price": float(parametric_var_99_price),
            "monteCarloVaR99Price": float(monte_carlo_var_99_price),
            "deepVaR95Price": float(deep_var_95_price),
            "blnnVaR95Price": float(blnn_var_95_price),
            "deepVaR99Price": float(deep_var_99_price),
            "blnnVaR99Price": float(blnn_var_99_price),
            "parametricBreach95": int(parametric_breach_95),
            "monteCarloBreach95": int(monte_carlo_breach_95),
            "parametricBreach99": int(parametric_breach_99),
            "monteCarloBreach99": int(monte_carlo_breach_99),
            "deepBreach95": int(deep_breach_95),
            "blnnBreach95": int(blnn_breach_95),
            "deepBreach99": int(deep_breach_99),
            "blnnBreach99": int(blnn_breach_99),
        })
    
    # If days parameter is provided, return only the last N days
    if days and days > 0:
        timeseries_data = timeseries_data[-days:]
    
    return {
        "timeseries": timeseries_data,
        "rolling_window": closest_window
    }

@app.get("/api/market/summary")
async def get_market_summary():
    """Get market summary statistics"""
    if price_data is None:
        raise HTTPException(status_code=503, detail=DATA_LOADING_DETAIL)
    
    # Calculate market summary
    latest_prices = price_data.iloc[-1].dropna()
    
    summary = {
        "totalStocks": len(latest_prices),
        "marketDate": price_data.index[-1].strftime("%Y-%m-%d"),
        "averagePrice": float(latest_prices.mean()),
        "totalVolume": 0,  # Would need volume data
        "marketSentiment": 0.0  # Would need sentiment aggregation
    }
    
    return summary

@app.get("/api/news/{article_id}/lime-analysis")
async def get_lime_analysis(
    article_id: str,
    url: Optional[str] = Query(None, description="Optional article URL for lookup fallback"),
):
    """
    Word-level XAI explanation for a news article (on demand).

    Sentiment score comes from FinBERT at ingest time. Explanations (LIME words)
    are fetched from the external XAI service when XAI_API_URL is configured
    (or mock when XAI_USE_MOCK=true). Narrative AI Assistant insights are then
    generated via OpenAI using those XAI results when OPENAI_API_KEY is set.
    """
    if news_data is None:
        raise HTTPException(status_code=500, detail="News data not loaded")

    article = find_article_in_news_data(news_data, article_id, url=url)
    if article is None:
        raise HTTPException(status_code=404, detail="Article not found")

    title = article.get("title", "")
    content = article.get("content") or title
    sentiment = float(article.get("sentiment", 0.0))

    try:
        xai_result = await fetch_xai_explanation(title, content, sentiment)
    except XAIClientError as e:
        raise HTTPException(status_code=503, detail=str(e)) from e

    lime_words = xai_result.get("limeWords", [])
    xai_insights = (xai_result.get("aiInsights") or "").strip()
    # Dev mock placeholder must not appear as "AI-Generated Insights".
    if xai_insights.lower().startswith("mock xai") or "MOCK_XAI" in xai_insights:
        xai_insights = ""

    # Prefer OpenAI narrative grounded in LIME attributions; fall back to XAI text.
    explained_class = xai_result.get("explainedClass")
    ai_insights = await generate_xai_insights(
        title, content, sentiment, lime_words, explained_class=explained_class
    )
    if not ai_insights:
        ai_insights = xai_insights

    return {
        "title": title,
        "content": content,
        "limeWords": lime_words,
        "overallSentiment": sentiment,
        "aiInsights": ai_insights,
        # FinBERT class the word weights explain ("positive" | "negative" | "neutral")
        "explainedClass": explained_class,
    }


def gather_rag_context(
    selected_asset: str = None,
    portfolio_assets: List[str] = None,
    portfolio_weights: Dict[str, float] = None,
    cash_weight: float = 0.0,
) -> str:
    """
    Gather relevant dashboard data as RAG context for the chatbot.
    Pulls real data from the loaded datasets to ground the LLM responses.
    """
    context_parts = []

    # 0. Data provenance (for traceable "why" answers; does not alter risk calculations)
    try:
        prov = _build_data_meta()
        context_parts.append("=== DATA PROVENANCE ===")
        context_parts.append(f"API version: {prov.get('version')}")
        context_parts.append(f"prices_as_of: {prov.get('prices_as_of')}")
        context_parts.append(f"news_as_of: {prov.get('news_as_of')}")
        context_parts.append(f"deepvar_as_of: {prov.get('deepvar_as_of')}")
        context_parts.append(f"deepvar_available: {prov.get('deepvar_available')}")
        context_parts.append(f"inference_mode: {prov.get('inference_mode')}")
        context_parts.append(f"neuromorphic_active: {prov.get('neuromorphic_active')}")
        if prov.get("build_sha"):
            context_parts.append(f"build_sha: {prov.get('build_sha')}")
        context_parts.append(
            "Engines in use: parametric VaR, Monte Carlo VaR, DeepAR (Deep VaR), "
            "FinBERT sentiment (classical stack only)."
        )
        context_parts.append("")
    except Exception:
        pass

    # 1. Market overview
    if price_data is not None:
        latest_prices = price_data.iloc[-1].dropna()
        market_date = price_data.index[-1].strftime("%Y-%m-%d")
        context_parts.append(f"=== MARKET OVERVIEW (as of {market_date}) ===")
        context_parts.append(f"Total S&P 100 stocks tracked: {len(latest_prices)}")
        context_parts.append(f"Average stock price: ${latest_prices.mean():.2f}")
        
        # Sector breakdown
        sectors = {}
        for ticker in latest_prices.index:
            if ticker in stock_info:
                sector = stock_info[ticker].get("sector", "Other")
                if sector not in sectors:
                    sectors[sector] = []
                sectors[sector].append(ticker)
        sector_summary = ", ".join([f"{s}: {len(t)} stocks" for s, t in sorted(sectors.items())])
        context_parts.append(f"Sectors: {sector_summary}")
    
    # 2. Selected asset details
    if selected_asset and price_data is not None and selected_asset in price_data.columns:
        context_parts.append(f"\n=== SELECTED ASSET: {selected_asset} ===")
        info = stock_info.get(selected_asset, {})
        context_parts.append(f"Company: {info.get('name', selected_asset)}")
        context_parts.append(f"Sector: {info.get('sector', 'Unknown')}")
        
        stock_prices = price_data[selected_asset].dropna()
        if not stock_prices.empty:
            latest = stock_prices.iloc[-1]
            context_parts.append(f"Latest price: ${latest:.2f}")
            
            # Calculate basic metrics
            returns = stock_prices.pct_change().dropna()
            if len(returns) > 1:
                vol = returns.std() * np.sqrt(252) * 100
                avg_ret = returns.mean() * 252 * 100
                max_dd = ((stock_prices / stock_prices.cummax()) - 1).min() * 100
                sharpe = (returns.mean() / returns.std()) * np.sqrt(252) if returns.std() > 0 else 0
                
                context_parts.append(f"Annualized volatility: {vol:.2f}%")
                context_parts.append(f"Annualized return: {avg_ret:.2f}%")
                context_parts.append(f"Sharpe ratio: {sharpe:.3f}")
                context_parts.append(f"Maximum drawdown: {max_dd:.2f}%")
                
                # Parametric VaR
                var95 = float(np.percentile(returns, 5)) * 100
                var99 = float(np.percentile(returns, 1)) * 100
                context_parts.append(f"Historical VaR 95%: {var95:.3f}% (daily)")
                context_parts.append(f"Historical VaR 99%: {var99:.3f}% (daily)")
            
            # Recent price trend (last 5 days)
            recent = stock_prices.tail(5)
            trend = []
            for date, price in recent.items():
                trend.append(f"{date.strftime('%Y-%m-%d')}: ${price:.2f}")
            context_parts.append(f"Recent prices: {'; '.join(trend)}")
        
        # Recent news for this asset
        if news_data:
            asset_news = []
            for date_str, stocks_news in sorted(news_data.items(), reverse=True):
                for stock_ticker, articles in stocks_news.items():
                    clean_ticker = stock_ticker.split('.')[0]
                    if clean_ticker == selected_asset:
                        for article in articles[:2]:  # Max 2 per date
                            asset_news.append({
                                "date": date_str,
                                "title": article.get("title", ""),
                                "sentiment": article.get("sentiment", 0)
                            })
                if len(asset_news) >= 5:
                    break
            
            if asset_news:
                context_parts.append(f"\nRecent news for {selected_asset}:")
                for n in asset_news[:5]:
                    sent_label = "positive" if n["sentiment"] > 0.1 else ("negative" if n["sentiment"] < -0.1 else "neutral")
                    context_parts.append(f"  - [{n['date']}] {n['title']} (sentiment: {sent_label}, {n['sentiment']:.3f})")
    
    # 3. Portfolio context
    if portfolio_assets and portfolio_weights and price_data is not None:
        context_parts.append(f"\n=== CURRENT PORTFOLIO ===")
        context_parts.append(f"Assets: {', '.join(portfolio_assets)}")
        for ticker in portfolio_assets:
            weight = portfolio_weights.get(ticker, 0)
            info = stock_info.get(ticker, {})
            price = price_data[ticker].dropna().iloc[-1] if ticker in price_data.columns else 0
            context_parts.append(f"  - {ticker} ({info.get('name', ticker)}): weight={weight*100:.1f}%, price=${price:.2f}, sector={info.get('sector', 'Unknown')}")
        if cash_weight > 0:
            context_parts.append(
                f"  - Cash: weight={cash_weight * 100:.1f}% (zero return sleeve, dilutes portfolio risk)"
            )
        
        # Portfolio-level metrics
        valid_tickers = [t for t in portfolio_assets if t in price_data.columns]
        if valid_tickers:
            portfolio_returns = pd.DataFrame()
            for ticker in valid_tickers:
                w = portfolio_weights.get(ticker, 0)
                portfolio_returns[ticker] = price_data[ticker].pct_change() * w
            combined = portfolio_returns.sum(axis=1).dropna()
            if len(combined) > 1:
                port_vol = combined.std() * np.sqrt(252) * 100
                port_ret = combined.mean() * 252 * 100
                port_sharpe = (combined.mean() / combined.std()) * np.sqrt(252) if combined.std() > 0 else 0
                port_var95 = float(np.percentile(combined, 5)) * 100
                context_parts.append(f"Portfolio annualized volatility: {port_vol:.2f}%")
                context_parts.append(f"Portfolio annualized return: {port_ret:.2f}%")
                context_parts.append(f"Portfolio Sharpe ratio: {port_sharpe:.3f}")
                context_parts.append(f"Portfolio Historical VaR 95%: {port_var95:.3f}% (daily)")
    
    # 4. Available stocks list
    if stock_info:
        tickers_by_sector = {}
        for ticker, info in stock_info.items():
            sector = info.get("sector", "Other")
            if sector not in tickers_by_sector:
                tickers_by_sector[sector] = []
            tickers_by_sector[sector].append(ticker)
        context_parts.append(f"\n=== AVAILABLE STOCKS BY SECTOR ===")
        for sector in sorted(tickers_by_sector.keys()):
            context_parts.append(f"{sector}: {', '.join(sorted(tickers_by_sector[sector]))}")
    
    return "\n".join(context_parts)


@app.post("/api/chat")
async def chat_endpoint(request: ChatRequest):
    """
    RAG-powered chatbot for financial risk questions.
    Gathers real dashboard data as context and uses OpenAI to answer.
    """
    if not OPENAI_API_KEY:
        raise HTTPException(
            status_code=503, 
            detail="OpenAI API key not configured. Please set OPENAI_API_KEY environment variable."
        )
    
    # Gather RAG context from dashboard data
    rag_context = gather_rag_context(
        selected_asset=request.selected_asset,
        portfolio_assets=request.portfolio_assets,
        portfolio_weights=request.portfolio_weights,
        cash_weight=request.cash_weight,
    )
    
    system_prompt = f"""You are AlphaVision Risk Analyst, an expert AI assistant specializing in financial risk analysis for the S&P 100 universe. You have access to real dashboard data shown below.

Your expertise covers:
- Value at Risk (VaR): Parametric, Monte Carlo, Historical, Deep Learning-based, and BLNN approaches
- Portfolio risk metrics: volatility, Sharpe ratio, maximum drawdown, correlation analysis
- News sentiment analysis and its impact on financial risk
- Regulatory frameworks: DORA, NIS2, EU AI Act compliance in financial risk management
- Risk backtesting methodologies and breach analysis

CURRENT DASHBOARD DATA:
{rag_context}

GUIDELINES:
- Ground your answers in the actual data provided above whenever possible
- When discussing specific stocks or metrics, reference the real numbers from the dashboard
- If asked about data not available in the context, clearly state what you can and cannot see
- Provide actionable risk insights and explain concepts clearly
- Use financial terminology accurately but explain it when needed
- Format responses concisely—use brief paragraphs, not long bullet lists
- When relevant, suggest what the user could explore further on the dashboard
- When stating freshness or levels, cite prices_as_of and news_as_of from DATA PROVENANCE
- When explaining VaR or sentiment, reference specific numbers from CURRENT DASHBOARD DATA and label the model class (statistical vs ML estimate)
- Do not claim neuromorphic, BCPNN, or SNN outputs — inference_mode is classical only
- Educational context only; do not provide personalized rebalancing or investment recommendations
"""

    # Build conversation messages
    messages = [{"role": "system", "content": system_prompt}]
    
    # Add conversation history if provided
    if request.conversation_history:
        for msg in request.conversation_history[-10:]:  # Last 10 messages for context window management
            if msg.get("role") in ["user", "assistant"]:
                messages.append({"role": msg["role"], "content": msg["content"]})
    
    # Add current user message
    messages.append({"role": "user", "content": request.message})
    
    try:
        headers = {
            "Authorization": f"Bearer {OPENAI_API_KEY}",
            "Content-Type": "application/json"
        }
        
        data = {
            "model": "gpt-4o-mini",
            "messages": messages,
            "max_tokens": 1000,
            "temperature": 0.4
        }
        
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.post(OPENAI_API_URL, headers=headers, json=data)
            response.raise_for_status()
        
        result = response.json()
        assistant_message = result['choices'][0]['message']['content'].strip()
        
        return {
            "response": assistant_message,
            "context_used": {
                "selected_asset": request.selected_asset,
                "portfolio_assets": request.portfolio_assets,
                "data_date": price_data.index[-1].strftime("%Y-%m-%d") if price_data is not None else None
            }
        }
        
    except httpx.HTTPStatusError as e:
        print(f"OpenAI API HTTP error: {e.response.status_code} - {e.response.text}")
        raise HTTPException(status_code=502, detail=f"OpenAI API error: {e.response.status_code}")
    except Exception as e:
        print(f"Chat endpoint error: {e}")
        raise HTTPException(status_code=500, detail=f"Failed to generate response: {str(e)}")


# ──────────────────────────────────────────────────────────────────
# Data Update Endpoints
# ──────────────────────────────────────────────────────────────────

_update_running = False


@app.post("/api/admin/reload-data")
async def admin_reload_data(
    x_admin_token: Optional[str] = Header(None, alias="X-Admin-Token"),
):
    """
    Reload CSV/JSON from disk into memory and refresh DeepVaR + VaR caches.
    Secured by INTERNAL_RELOAD_TOKEN (header X-Admin-Token). Used by post_start.sh.
    """
    if not INTERNAL_RELOAD_TOKEN:
        raise HTTPException(
            status_code=503,
            detail="INTERNAL_RELOAD_TOKEN is not set; admin reload is disabled",
        )
    if x_admin_token != INTERNAL_RELOAD_TOKEN:
        raise HTTPException(status_code=401, detail="Invalid or missing admin token")

    await asyncio.to_thread(_load_all_data)
    asyncio.create_task(precalculate_var_timeseries_async())

    return {
        "status": "success",
        "message": "Data and DeepVaR reloaded; VaR precalculation started",
        "timestamp": datetime.now().isoformat(),
    }

@app.post("/api/data/update")
async def trigger_data_update(
    prices: bool = Query(True, description="Update price data"),
    news: bool = Query(True, description="Update news data"),
    days: int = Query(10, description="Days to backfill")
):
    """
    Update prices and/or news. Only news requires FINNHUB_API_KEY.
    After update, reloads data into memory and invalidates VaR cache.
    """
    global _update_running

    if news and not FINNHUB_API_KEY:
        raise HTTPException(status_code=503, detail="FINNHUB_API_KEY is required for news")

    if _update_running:
        raise HTTPException(status_code=409, detail="Update already in progress")

    _update_running = True
    try:
        success = await _refresh_data(prices, news, days)
        if not success:
            raise HTTPException(status_code=500, detail="Update incomplete. Check data status and backend logs.")

        return {
            "status": "success",
            "prices_updated": prices,
            "news_updated": news,
            "timestamp": datetime.now().isoformat()
        }
    except ImportError:
        raise HTTPException(status_code=500, detail="data_updater.py not found")
    finally:
        _update_running = False


@app.post("/api/data/refresh-sentiment")
async def trigger_sentiment_refresh():
    """
    Re-process all existing news articles with FinBERT to update sentiment scores.
    Use when sentiment appears as 0 (e.g. articles were saved before FinBERT loaded).
    """
    global _update_running

    if _update_running:
        raise HTTPException(status_code=409, detail="Update already in progress")

    _update_running = True
    try:
        from data_updater import refresh_sentiment

        import concurrent.futures
        loop = asyncio.get_running_loop()
        with concurrent.futures.ThreadPoolExecutor() as pool:
            success = await loop.run_in_executor(pool, refresh_sentiment)

        if not success:
            raise HTTPException(
                status_code=500,
                detail="Sentiment refresh failed — ensure FinBERT is installed"
            )

        await asyncio.to_thread(load_data)
        return {
            "status": "success",
            "message": "All news sentiment scores updated with FinBERT",
            "timestamp": datetime.now().isoformat()
        }
    except ImportError as e:
        raise HTTPException(status_code=500, detail=f"data_updater not found: {e}")
    finally:
        _update_running = False


@app.get("/api/data/status")
async def data_status():
    """Check data freshness: latest dates, row counts, staleness."""
    status = {
        "timestamp": datetime.now().isoformat(),
        "prices": None,
        "news": None,
        "deepvar": None,
        "finnhub_configured": bool(FINNHUB_API_KEY),
        "update_running": _update_running,
        "scheduler_enabled": _scheduler_task is not None and not _scheduler_task.done(),
        "forecasts_behind_prices": _forecasts_behind()
    }

    if price_data is not None:
        status["prices"] = {
            "latest_date": price_data.index[-1].strftime("%Y-%m-%d"),
            "oldest_date": price_data.index[0].strftime("%Y-%m-%d"),
            "total_days": len(price_data),
            "total_tickers": len(price_data.columns),
            "expected_close": latest_close().isoformat(),
            "behind_market": price_data.index[-1].date() < latest_close(),
            "days_stale": (datetime.now() - price_data.index[-1]).days
        }

    if news_data is not None:
        dates = sorted(news_data.keys())
        total_articles = sum(
            sum(len(arts) for arts in stocks.values())
            for stocks in news_data.values()
        )
        status["news"] = {
            "latest_date": dates[-1] if dates else None,
            "total_dates": len(dates),
            "total_articles": total_articles
        }

    if deepvar_results_cache:
        n_tickers = len(deepvar_results_cache)
        all_dates = sorted(set(d for dmap in deepvar_results_cache.values() for d in dmap))
        status["deepvar"] = {
            "tickers": n_tickers,
            "latest_date": all_dates[-1] if all_dates else None,
            "total_points": sum(len(d) for d in deepvar_results_cache.values())
        }

    caps_path = Path(__file__).parent / "data" / "market_caps.json"
    if caps_path.exists():
        try:
            with open(caps_path, "r", encoding="utf-8") as f:
                caps_raw = json.load(f)
            tb = caps_raw.get("tickers", {})
            n_file = 0
            if isinstance(tb, dict):
                for _k, v in tb.items():
                    if isinstance(v, dict) and v.get("marketCap"):
                        n_file += 1
            n_cols = len(price_data.columns) if price_data is not None else 0
            cov = (
                round(100.0 * len(market_caps_by_ticker) / n_cols, 1)
                if n_cols
                else None
            )
            status["market_caps"] = {
                "updated_at": caps_raw.get("updated_at"),
                "tickers_in_file": n_file,
                "loaded_in_memory": len(market_caps_by_ticker),
                "coverage_pct": cov,
            }
        except (json.JSONDecodeError, OSError, TypeError) as e:
            status["market_caps"] = {"error": str(e)}
    else:
        status["market_caps"] = {"file_present": False}

    return status


# ── Optional daily scheduler ─────────────────────────────────────
# DATA_AUTO_UPDATE enables prices. News also needs FINNHUB_API_KEY.

_scheduler_task = None

def _refresh_forecasts():
    """Catch up saved models, never fall back to training during an API request."""
    root = Path(__file__).parent
    results = root / "data" / "deepvar_results"
    jobs = []
    if (results / "deepar_model").is_dir() and (results / "deepvar_dashboard.csv").is_file():
        jobs.append(["compute_deepvar.py", "--incremental"])
    if os.getenv("BCPNN_VAR_API_URL", "").strip():
        jobs.append(["compute_bcpnn_var.py"])
    ok = True
    for script, *args in jobs:
        try:
            subprocess.run([sys.executable, str(root / script), *args], check=True)
        except (OSError, subprocess.CalledProcessError) as exc:
            print(f"Forecast update failed for {script}: {exc}")
            ok = False
    return ok


async def _refresh_data(prices, news, days):
    from data_updater import run_update

    ok = await asyncio.to_thread(run_update, FINNHUB_API_KEY, prices=prices,
                                 news=news, days=days, market_caps=news)
    # A failed news request must not strand successfully downloaded prices.
    if prices and (_prices_behind() or _forecasts_behind()):
        ok = await asyncio.to_thread(_refresh_forecasts) and ok
    await asyncio.to_thread(load_data)
    asyncio.create_task(precalculate_var_timeseries_async())
    return ok and not (prices and (_prices_behind() or _forecasts_behind()))


def _prices_behind():
    return price_data is None or price_data.empty or price_data.index[-1].date() < latest_close()


def _forecasts_behind():
    if price_data is None or price_data.empty:
        return False
    target = price_data.index[-1].date().isoformat()
    caches = [deepvar_results_cache]
    if os.getenv("BCPNN_VAR_API_URL", "").strip():
        if not bcpnn_var_results_cache:
            return True
        caches.append(bcpnn_var_results_cache)
    return any(cache and not any(target in days for days in cache.values()) for cache in caches)


async def _daily_update_loop():
    """Keep the news schedule and retry missing closes without repeating FinBERT."""
    global _update_running
    update_hour = int(os.getenv("DATA_UPDATE_HOUR", "6"))
    now = datetime.now(timezone.utc)
    daily = now.replace(hour=update_hour, minute=0, second=0, microsecond=0)
    if daily <= now:
        daily += timedelta(days=1)
    while True:
        # Hourly catch-up also covers restarts after the configured daily run.
        now = datetime.now(timezone.utc)
        await asyncio.sleep(min(3600, max(0, (daily - now).total_seconds())))
        try:
            now = datetime.now(timezone.utc)
            scheduled = now >= daily
            if _update_running:
                await asyncio.sleep(60)
                continue
            if not scheduled and not (_prices_behind() or _forecasts_behind()):
                continue
            if scheduled:
                daily = now.replace(hour=update_hour, minute=0, second=0, microsecond=0) + timedelta(days=1)
            _update_running = True
            try:
                ok = await _refresh_data(True, scheduled and bool(FINNHUB_API_KEY), 10)
                print("Scheduled update complete" if ok else "Scheduled update incomplete")
            finally:
                _update_running = False
        except Exception as exc:
            print(f"Scheduled update failed: {exc}")


@app.on_event("startup")
async def start_scheduler():
    """Start the daily auto-update scheduler if enabled."""
    global _scheduler_task
    auto = os.getenv("DATA_AUTO_UPDATE", "").lower() in ("true", "1", "yes")
    if auto:
        _scheduler_task = asyncio.create_task(_daily_update_loop())
        print(f"Daily auto-update enabled. News enabled: {bool(FINNHUB_API_KEY)}")
    else:
        print("ℹ️  Auto-update disabled. Set DATA_AUTO_UPDATE=true to enable.")


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000) 