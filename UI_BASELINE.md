# AlphaVision baseline

Local Vite and FastAPI using existing data in memory with startup jobs disabled. External traffic blocked. LIME failure simulated in the browser.

## Views and controls

- Notice and shell — read notice, follow disclaimer or terms, acknowledge locally, inspect model status, freshness and badge tooltips, navigate between tabs, legal links and home.
- Single asset — search by ticker/company, select stock, inspect KPIs, choose history period, toggle each VaR method and confidence level, hover data, review summary and backtesting, request intrinsic explanation, inspect figures and checks. Change sentiment period, compare price, headline volume, FinBERT and optional federated scores.
- News — open source, inspect date and score, request LIME, wait, inspect class, highlighted words, ranked scores and summary, open article, retry, dismiss.
- Portfolio — search/add/remove holdings, edit weights, include cash, reset equal weights, apply, review allocation, KPIs, time ranges, VaR toggles, backtesting, performance, sentiment and chart tooltips.
- Risk assistant — open, choose suggestion, type, send via keyboard or button, read reply, clear history and close.
- About, methodology, disclaimer, terms, privacy, licenses and missing route — read, follow links and return home. Analytics remains conditional.

## Browser requests

Paths below /api. Optional fields follow the existing service layer. No changes to configuration or the conditional Umami script and its event collection.

| Method | Path | Fields or query |
|---|---|---|
| GET | meta, stocks, market/summary | none |
| GET | stocks/{ticker}/price-history | days |
| GET | stocks/{ticker}/news | limit, days |
| GET | stocks/{ticker}/metrics, stocks/{ticker}/var-timeseries | days, rolling_window |
| POST | stocks/{ticker}/intrinsic-xai | optional end query, no body |
| GET | returned intrinsic figure URL | as supplied |
| GET | news/{articleId}/lime-analysis | optional url |
| POST | portfolio/metrics | selected_assets, weights, cash_weight |
| POST | portfolio/price-history | selected_assets, weights, cash_weight, days |
| POST | portfolio/var-timeseries | selected_assets, weights, cash_weight, days, rolling_window |
| POST | chat | message, selected_asset, portfolio_assets, portfolio_weights, cash_weight, conversation_history |

## Screenshots

| View | Desktop 1440 | Phone 375 |
|---|---|---|
| about | [before](docs/ui/before/about-1440.jpg) | [before](docs/ui/before/about-375.jpg) |
| allocation | [before](docs/ui/before/allocation-1440.jpg) | [before](docs/ui/before/allocation-375.jpg) |
| asset | [before](docs/ui/before/asset-1440.jpg) | [before](docs/ui/before/asset-375.jpg) |
| chat | [before](docs/ui/before/chat-1440.jpg) | [before](docs/ui/before/chat-375.jpg) |
| disclaimer | [before](docs/ui/before/disclaimer-1440.jpg) | [before](docs/ui/before/disclaimer-375.jpg) |
| holdings | [before](docs/ui/before/holdings-1440.jpg) | [before](docs/ui/before/holdings-375.jpg) |
| licenses | [before](docs/ui/before/licenses-1440.jpg) | [before](docs/ui/before/licenses-375.jpg) |
| lime | [before](docs/ui/before/lime-1440.jpg) | [before](docs/ui/before/lime-375.jpg) |
| methodology | [before](docs/ui/before/methodology-1440.jpg) | [before](docs/ui/before/methodology-375.jpg) |
| missing | [before](docs/ui/before/missing-1440.jpg) | [before](docs/ui/before/missing-375.jpg) |
| notice | [before](docs/ui/before/notice-1440.jpg) | [before](docs/ui/before/notice-375.jpg) |
| portfolio | [before](docs/ui/before/portfolio-1440.jpg) | [before](docs/ui/before/portfolio-375.jpg) |
| privacy | [before](docs/ui/before/privacy-1440.jpg) | [before](docs/ui/before/privacy-375.jpg) |
| terms | [before](docs/ui/before/terms-1440.jpg) | [before](docs/ui/before/terms-375.jpg) |
| words | [before](docs/ui/before/words-1440.jpg) | [before](docs/ui/before/words-375.jpg) |

Additional service helpers include GET /health without parameters and the configured analytics script (GET, Umami by default or Plausible). The third-party script handles event collection.

## Backtest review · 843685b

The single-asset Backtest uses the stock and time period selected above it. GET /api/stocks/{ticker}/var-timeseries uses days and rolling_window=252. The same panel displays all four models at 95% and 99%, with tooltips, days tested, observed and expected breaches, Kupiec LR, pass/fail and average excess loss. The [desktop](docs/ui/after/asset-1440.jpg) and [phone](docs/ui/after/asset-375.jpg) captures show the previous layout. The rest of the screen and endpoint inventory above remains applicable.

## UC2 production corrections · a73da46

Before edits, production review covered AAPL and MSFT stock selection, 95/99% thresholds, shared dates, 14 days and one year, intrinsic XAI, LIME, sentiment and weighted portfolios. Existing [desktop](docs/ui/after/asset-1440.jpg) and [phone](docs/ui/after/asset-375.jpg) captures and the action and endpoint inventory above apply. Live issues include repeated explanations across dates, missing thresholds tracking price, inconsistent periods and missing portfolio DeepVaR metrics.
