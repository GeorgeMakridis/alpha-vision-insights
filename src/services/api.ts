import { calendarRows } from "@/lib/forecast";
// API service layer for AlphaVision backend
const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:8001';

export interface Stock {
  ticker: string;
  name: string;
  sector: string;
  price: number;
  marketCap: number;
}

export interface PriceHistoryItem {
  date: string;
  price: number;
  sentiment: number;
  /** Optional UC2 federated BCPNN sentiment (−1…1); omitted when service unavailable */
  sentimentFl?: number | null;
  volume: number;
}

export interface NewsItem {
  title: string;
  source: string;
  date: string;
  sentiment: number;
  url: string;
  content?: string;
  article_id?: string;
}

export interface RiskMetrics {
  parametricVaR95: number;
  monteCarloVaR95: number;
  deepVaR95: number;
  blnnVaR95: number;
  parametricVaR99: number;
  monteCarloVaR99: number;
  deepVaR99: number;
  blnnVaR99: number;
  sharpeRatio: number;
  volatility: number;
  returns: number;
  maxDrawdown: number;
}

export interface BacktestingStats {
  breachCount: number;
  breachPercentage: number;
  expectedBreaches: number;
  expectedPercentage: number;
  totalDays: number;
}

export interface MetricsResponse {
  metrics: RiskMetrics;
  backtesting?: {
    parametricVaR95?: BacktestingStats;
    monteCarloVaR95?: BacktestingStats;
    deepVaR95?: BacktestingStats;
    blnnVaR95?: BacktestingStats;
    parametricVaR99?: BacktestingStats;
    monteCarloVaR99?: BacktestingStats;
    deepVaR99?: BacktestingStats;
    blnnVaR99?: BacktestingStats;
  };
  rolling_window?: number;
}

export interface PortfolioMetrics {
  parametricVaR95: number;
  monteCarloVaR95: number;
  deepVaR95: number;
  parametricVaR99: number;
  monteCarloVaR99: number;
  deepVaR99: number;
  returns: number;
  volatility: number;
  sharpeRatio: number;
}

export interface DataMeta {
  version: string;
  prices_as_of: string | null;
  news_as_of: string | null;
  deepvar_as_of: string | null;
  deepvar_available: boolean;
  inference_mode?: string;
  engines?: string[];
  neuromorphic_active?: boolean;
  build_sha?: string | null;
  xai_api_configured?: boolean;
  xai_provider?: string | null;
  chat_configured?: boolean;
  llm_provider?: string | null;
  uc2_sentiment_configured?: boolean;
  uc2_sentiment_available?: boolean;
  uc2_sentiment_check?: { status: string };
  expected_close?: string;
  prices_behind?: boolean;
  bxai_configured?: boolean;
  bxai_available?: boolean;
  bcpnn_var_configured?: boolean;
  bcpnn_var_available?: boolean;
  bcpnn_var_as_of?: string | null;
  bcpnn_var_tickers?: number;
}

export interface IntrinsicXaiSummary {
  ticker?: string;
  window?: string[];
  forecast_day?: string;
  split?: string;
  var95?: number;
  var99?: number;
  var99_saturated?: boolean;
  var95_no_evidence?: number;
  var99_no_evidence?: number;
  push_total?: number;
  share_last_14_days?: number;
  realised_log_return?: number;
  [key: string]: unknown;
}

export interface IntrinsicXaiResult {
  ticker: string;
  end?: string | null;
  input_mode: string;
  key: string;
  source?: string;
  elapsed_s?: number;
  summary: IntrinsicXaiSummary;
  figures: Record<string, string>;
  model?: string;
  method?: string;
  family?: string;
}

export interface MarketSummary {
  totalStocks: number;
  marketDate: string;
  averagePrice: number;
  totalVolume: number;
  marketSentiment: number;
}

export interface LimeWord {
  word: string;
  /** Contribution on the bullish (+) / bearish (−) axis */
  limeValue: number;
  /** |weight| relative to the strongest word, 0–1 */
  importance: number;
  /** Raw LIME weight toward the explained FinBERT class (+ supports it) */
  weight?: number;
}

export type SentimentClass = "positive" | "negative" | "neutral";

export interface LimeAnalysis {
  title: string;
  content: string;
  limeWords: LimeWord[];
  overallSentiment: number;
  aiInsights?: string;
  /** FinBERT class the word weights explain */
  explainedClass?: SentimentClass | null;
}

type VaRTimeSeriesResponse = Awaited<ReturnType<ApiService["getVarTimeSeries"]>>;

class ApiService {
  private async request<T>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<T> {
    const url = `${API_BASE_URL}${endpoint}`;
    
    try {
      const response = await fetch(url, {
        headers: {
          'Content-Type': 'application/json',
          ...options.headers,
        },
        ...options,
      });

      if (!response.ok) {
        const errorText = await response.text();
        let errorMessage = `HTTP error! status: ${response.status}`;
        try {
          const errorJson = JSON.parse(errorText);
          errorMessage = errorJson.detail || errorMessage;
        } catch {
          // If error text is not JSON, use the text or default message
          errorMessage = errorText || errorMessage;
        }
        throw new Error(errorMessage);
      }

      const data = await response.json();
      return data;
    } catch (error) {
      // Re-throw with more context if it's not already an Error
      if (error instanceof Error) {
        throw error;
      }
      throw new Error(`API request failed for ${endpoint}: ${String(error)}`);
    }
  }

  // Health check
  async healthCheck(): Promise<{ status: string; timestamp: string }> {
    return this.request('/health');
  }

  /** Data provenance timestamps (prices, news, Deep VaR). */
  async getMeta(): Promise<DataMeta> {
    return this.request('/api/meta');
  }

  // Get all available stocks
  async getStocks(): Promise<{ stocks: Stock[] }> {
    return this.request('/api/stocks');
  }

  // Get price history for a specific stock
  async getStockPriceHistory(
    ticker: string,
    days: number = 30
  ): Promise<{ priceHistory: PriceHistoryItem[] }> {
    return this.request(`/api/stocks/${ticker}/price-history?days=${days}`);
  }

  // Get news headlines for a specific stock
  async getStockNews(
    ticker: string,
    limit: number = 10,
    days: number = 60
  ): Promise<{ news: NewsItem[] }> {
    return this.request(`/api/stocks/${ticker}/news?limit=${limit}&days=${days}`);
  }

  // Get risk metrics for a specific stock
  async getStockMetrics(ticker: string, days?: number, rollingWindow?: number): Promise<MetricsResponse> {
    const params = new URLSearchParams();
    if (days) {
      params.append('days', days.toString());
    }
    if (rollingWindow) {
      params.append('rolling_window', rollingWindow.toString());
    }
    const queryString = params.toString();
    return this.request(`/api/stocks/${ticker}/metrics${queryString ? `?${queryString}` : ''}`);
  }

  // Get time-series VaR data for plotting
  async getVarTimeSeries(ticker: string, days?: number, rollingWindow?: number): Promise<{
    timeseries: Array<{
      date: string;
      price: number;
      actualReturn: number;
      parametricVaR95: number;
      monteCarloVaR95: number;
      parametricVaR99: number;
      monteCarloVaR99: number;
      deepVaR95: number;
      blnnVaR95: number;
      deepVaR99: number;
      blnnVaR99: number;
      parametricVaR95Price: number;
      monteCarloVaR95Price: number;
      parametricVaR99Price: number;
      monteCarloVaR99Price: number;
      deepVaR95Price: number;
      blnnVaR95Price: number;
      deepVaR99Price: number;
      blnnVaR99Price: number;
    }>;
    rolling_window: number;
  }> {
    const params = new URLSearchParams();
    if (days) {
      params.append('days', days.toString());
    }
    if (rollingWindow) {
      params.append('rolling_window', rollingWindow.toString());
    }
    const queryString = params.toString();
    const result = await this.request<VaRTimeSeriesResponse>(`/api/stocks/${ticker}/var-timeseries${queryString ? `?${queryString}` : ''}`);
    return { ...result, timeseries: calendarRows(result.timeseries, days) };
  }

  /** Intrinsic BCPNN VaR-window explanation (optional bxai-backend). */
  async getIntrinsicXai(ticker: string, end?: string): Promise<IntrinsicXaiResult> {
    const params = new URLSearchParams();
    if (end) {
      params.append('end', end);
    }
    const queryString = params.toString();
    return this.request(`/api/stocks/${ticker}/intrinsic-xai${queryString ? `?${queryString}` : ''}`, {
      method: 'POST',
    });
  }

  /** Absolute URL for a proxied intrinsic XAI PNG. */
  intrinsicXaiFigureUrl(path: string): string {
    if (path.startsWith('http://') || path.startsWith('https://')) {
      return path;
    }
    return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
  }

  // Get portfolio metrics
  async getPortfolioMetrics(
    selectedAssets: string[],
    weights: Record<string, number>,
    cashWeight: number = 0
  ): Promise<MetricsResponse> {
    return this.request('/api/portfolio/metrics', {
      method: 'POST',
      body: JSON.stringify({
        selected_assets: selectedAssets,
        weights: weights,
        cash_weight: cashWeight,
      })
    });
  }

  // Get portfolio price history
  async getPortfolioPriceHistory(
    selectedAssets: string[],
    weights: Record<string, number>,
    days: number = 30,
    cashWeight: number = 0
  ): Promise<{ priceHistory: PriceHistoryItem[] }> {
    return this.request('/api/portfolio/price-history', {
      method: 'POST',
      body: JSON.stringify({
        selected_assets: selectedAssets,
        weights: weights,
        days: days,
        cash_weight: cashWeight,
      })
    });
  }

  // Get portfolio time-series VaR data
  async getPortfolioVarTimeSeries(
    selectedAssets: string[], 
    weights: Record<string, number>, 
    days?: number, 
    rollingWindow?: number,
    cashWeight: number = 0
  ): Promise<VaRTimeSeriesResponse> {
    const result = await this.request<VaRTimeSeriesResponse>('/api/portfolio/var-timeseries', {
      method: 'POST',
      body: JSON.stringify({
        selected_assets: selectedAssets,
        weights: weights,
        days: days,
        rolling_window: rollingWindow,
        cash_weight: cashWeight,
      })
    });
    return { ...result, timeseries: calendarRows(result.timeseries, days) };
  }

  // Get market summary
  async getMarketSummary(): Promise<MarketSummary> {
    return this.request('/api/market/summary');
  }

  // Get LIME analysis for a news article
  async getLimeAnalysis(articleId: string, url?: string): Promise<LimeAnalysis> {
    const params = new URLSearchParams();
    if (url) {
      params.set("url", url);
    }
    const qs = params.toString();
    const encodedId = encodeURIComponent(articleId);
    return this.request(`/api/news/${encodedId}/lime-analysis${qs ? `?${qs}` : ""}`);
  }

  // Chat with the Risk Analyst AI
  async chat(
    message: string,
    selectedAsset?: string,
    portfolioAssets?: string[],
    portfolioWeights?: Record<string, number>,
    conversationHistory?: Array<{ role: string; content: string }>,
    cashWeight: number = 0
  ): Promise<{ response: string; context_used: unknown }> {
    return this.request('/api/chat', {
      method: 'POST',
      body: JSON.stringify({
        message,
        selected_asset: selectedAsset,
        portfolio_assets: portfolioAssets,
        portfolio_weights: portfolioWeights,
        cash_weight: cashWeight,
        conversation_history: conversationHistory
      })
    });
  }
}

// Create singleton instance
export const apiService = new ApiService();

// Custom hooks for React Query integration
export const apiHooks = {
  useStocks: () => ({
    queryKey: ['stocks'],
    queryFn: () => apiService.getStocks(),
  }),

  useStockPriceHistory: (ticker: string, days: number = 30) => ({
    queryKey: ['stock-price-history', ticker, days],
    queryFn: () => apiService.getStockPriceHistory(ticker, days),
    enabled: !!ticker,
  }),

  useStockNews: (ticker: string, limit: number = 10) => ({
    queryKey: ['stock-news', ticker, limit],
    queryFn: () => apiService.getStockNews(ticker, limit),
    enabled: !!ticker,
  }),

  useStockMetrics: (ticker: string) => ({
    queryKey: ['stock-metrics', ticker],
    queryFn: () => apiService.getStockMetrics(ticker),
    enabled: !!ticker,
  }),

  usePortfolioMetrics: (
    selectedAssets: string[],
    weights: Record<string, number>,
    cashWeight: number = 0
  ) => ({
    queryKey: ['portfolio-metrics', selectedAssets, weights, cashWeight],
    queryFn: () => apiService.getPortfolioMetrics(selectedAssets, weights, cashWeight),
    enabled: selectedAssets.length > 0,
  }),

  usePortfolioPriceHistory: (
    selectedAssets: string[],
    weights: Record<string, number>,
    days: number = 30,
    cashWeight: number = 0
  ) => ({
    queryKey: ['portfolio-price-history', selectedAssets, weights, cashWeight, days],
    queryFn: () => apiService.getPortfolioPriceHistory(selectedAssets, weights, days, cashWeight),
    enabled: selectedAssets.length > 0,
  }),

  useMarketSummary: () => ({
    queryKey: ['market-summary'],
    queryFn: () => apiService.getMarketSummary(),
  }),
}; 