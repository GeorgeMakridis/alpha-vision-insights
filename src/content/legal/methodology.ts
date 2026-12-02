import type { LegalSection } from "@/components/layout/LegalLayout";

export const methodologyIntro =
  "This page explains how dashboard metrics are produced. Labels in the UI (e.g., \"ML estimate\", \"AI sentiment\") match the descriptions below.";

export const methodologySections: LegalSection[] = [
  {
    id: "data",
    title: "Market data",
    paragraphs: [
      "Daily prices are loaded from sp100_daily_prices.csv, updated via Yahoo Finance (yfinance) in the data updater.",
      "News headlines are stored in news_sentiment_updated.json, primarily from Finnhub company-news with optional Yahoo fallback.",
      "Data may be delayed or revised by providers. The API serves in-memory snapshots refreshed after background updates.",
    ],
  },
  {
    id: "parametric",
    title: "Parametric VaR (statistical model)",
    paragraphs: [
      "Uses a rolling window of historical returns (default 252 trading days) and assumes a parametric distribution to estimate VaR at 95% and 99% confidence.",
      "Displayed as negative return percentages and implied price levels for charting.",
    ],
  },
  {
    id: "montecarlo",
    title: "Monte Carlo VaR (statistical model)",
    paragraphs: [
      "Simulates return scenarios from historical data over the same rolling window to estimate tail risk.",
      "Independent of Deep VaR; useful for comparison, not a ground truth.",
    ],
  },
  {
    id: "deepvar",
    title: "Deep VaR (ML estimate)",
    paragraphs: [
      "Computed with a DeepAR model (GluonTS) trained on historical return series. Results are stored in deepvar_dashboard.csv.",
      "Incremental updates extend forecasts when new price dates arrive. Values are model estimates — they can be flat or wrong during regime changes.",
      "Labeled \"Deep learning\" in charts and tables.",
    ],
  },
  {
    id: "sentiment",
    title: "News sentiment (AI)",
    paragraphs: [
      "New articles are scored with FinBERT (ProsusAI/finbert) when available; otherwise a keyword fallback may apply.",
      "Scores range roughly from -1 (negative) to +1 (positive). AI may misclassify headlines.",
      "Optional second series on the price chart: FL-BCPNN sentiment, a BCPNN model trained with federated learning on the EXTRA-BRAIN FL platform (UC2). It runs in the uc2-sentiment service, which needs an NVIDIA GPU; when UC2_SENTIMENT_URL is not set the dashboard marks it as offline. FinBERT remains the primary ingest score and is never replaced.",
      "A FinBERT score of exactly 0 means the headline was classified as neutral. Days without headlines are shown as gaps, not as neutral.",
    ],
  },
  {
    id: "chat",
    title: "Risk chatbot (AI assistant)",
    paragraphs: [
      "Optional feature using OpenAI’s Chat Completions API when OPENAI_API_KEY is set. Context includes selected ticker, portfolio weights, and data dates from the backend — not private personal data.",
      "Do not paste passwords, account numbers, or other private information into chat. Responses are generative and educational only — not personalized investment advice.",
    ],
  },
  {
    id: "lime",
    title: "XAI explanations (EXTRA-BRAIN XAI service)",
    paragraphs: [
      "Sentiment scores on headlines come from FinBERT at ingest time.",
      "Explain runs LIME on FinBERT in the EXTRA-BRAIN XAI service (POST /uc2/lime): about 120 perturbed copies of the text are re-scored to estimate each word's push toward FinBERT's predicted class. For positive and negative predictions the words are shown as bullish or bearish; for neutral predictions as toward or away from neutral.",
      "An optional AI summary (OpenAI) describes the attributions in plain language. It is generated from the word weights and the text, and is not investment advice.",
      "If the service is unavailable, the UI shows an error rather than illustrative mock data (unless XAI_USE_MOCK=true for local development).",
    ],
  },
  {
    id: "bcpnn",
    title: "BCPNN VaR (EXTRA-BRAIN UC2 model)",
    paragraphs: [
      "BCPNN VaR comes from the UC2 Value-at-Risk BCPNN released by KTH (uc2-var-sp100). It reads a stock's last 252 daily log returns through leaky memory stages and one BCPNN projection, and outputs tomorrow's return distribution; VaR 95% and 99% are its quantiles.",
      "AlphaVision calls it through the BCPNN VaR API (services/bcpnn-var), which runs the same NumPy forward pass as the extra-brain-intrinsic service and matches its published values exactly. A nightly job adds each new trading day for every stock; backtests use only days with a forecast.",
      "The model is trained on single stocks, so it is not computed for portfolios.",
      "Partner OOS evaluation has shown reasonable pooled coverage with documented limitations: weaker per-ticker calibration, incomplete volatility scaling across calm vs volatile names, and a finite return-grid edge (warnings field).",
      "Deep VaR in this dashboard is motivated in part by improving adaptation to each name’s volatility regime relative to models that under-cover more volatile tickers.",
    ],
  },
  {
    id: "trustworthy-ai",
    title: "Trustworthy AI assessment (HLEG)",
    paragraphs: [
      "Assessment is tailored to this research / educational use case. Model-level evidence (backtests, Kupiec tables, methodology, known failure modes) supports trustworthiness claims but does not make the system unconditionally trustworthy in every deployment context.",
      "Human agency, accountability, and organisational arrangements remain outside the model weights: users must not treat outputs as automated investment decisions.",
      "Privacy and data governance for integrated third parties (OpenAI, XAI, partner VaR hosts) are described under /privacy and the operator deployment checklist.",
    ],
  },
  {
    id: "limitations",
    title: "Known limitations",
    list: [
      "Past performance and backtests do not predict future results.",
      "Corporate actions, delistings, and symbol changes may cause gaps.",
      "BCPNN VaR is unavailable when the BCPNN VaR service is not running, and is single-stock only.",
      "FL-BCPNN sentiment needs a GPU service and is offline until one is connected.",
      "First load may serve cached metrics until background refresh completes.",
      "XAI explanations depend on the external provider; they are not FinBERT attributions.",
      "Volatility scaling and per-ticker coverage can be weaker than pooled metrics suggest — see partner OOS notes and Deep VaR motivation.",
    ],
  },
];
