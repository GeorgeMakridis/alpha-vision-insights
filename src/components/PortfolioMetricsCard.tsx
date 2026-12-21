import { backtest } from "@/lib/backtest";
import { EmptyState } from "@/components/layout/Section";

import { CardGradient } from "@/components/ui/card-gradient";
import { useQuery } from "@tanstack/react-query";
import { apiService } from "@/services/api";
import { AlertTriangle, BarChart, TrendingUp, Activity, Info } from "lucide-react";
import { HoverCard, HoverCardTrigger, HoverCardContent } from "@/components/ui/hover-card";
import { Tooltip, TooltipProvider, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";

/** VaR is a negative % loss; 0 means the model has no value for this selection. */
function formatVaR(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v) || v === 0) return "n/a";
  return `−${Math.abs(v).toFixed(1)}%`;
}

interface PortfolioMetricsCardProps {
  selectedAssets: string[];
  weights: Record<string, number>;
  cashWeight?: number;
  days?: number;
}

export default function PortfolioMetricsCard({
  selectedAssets,
  weights,
  cashWeight = 0,
  days = 60,
}: PortfolioMetricsCardProps) {
  // Fetch portfolio metrics from API
  const { refetch, data: portfolioData, isLoading, error } = useQuery({
    queryKey: ['portfolio-metrics', selectedAssets, weights, cashWeight],
    queryFn: () => apiService.getPortfolioMetrics(selectedAssets, weights, cashWeight),
    enabled: selectedAssets.length > 0 && Object.keys(weights).length > 0,
  });

  // Share the chart query so Monte Carlo samples and the selected dates agree.
  const risk = useQuery({
    queryKey: ["portfolio-var-timeseries", selectedAssets, weights, cashWeight, days, 252],
    queryFn: () => apiService.getPortfolioVarTimeSeries(selectedAssets, weights, days, 252, cashWeight),
    enabled: selectedAssets.length > 0 && Object.keys(weights).length > 0,
  });

  if (selectedAssets.length === 0) {
    return (
      <CardGradient className="h-[240px] flex flex-col items-center justify-center">
        <AlertTriangle className="h-8 w-8 text-yellow-500 mb-2" />
        <p className="text-muted-foreground">Please select at least one asset</p>
      </CardGradient>
    );
  }

  if (isLoading) {
    return (
      <CardGradient className="h-[240px] flex items-center justify-center">
        <p className="text-muted-foreground">Loading portfolio metrics...</p>
      </CardGradient>
    );
  }

  if (error) {
    return (
      <CardGradient className="h-[240px] flex flex-col items-center justify-center">
        <EmptyState tone="error" title="Portfolio metrics could not be loaded" detail={error.message} retry={refetch} />
      </CardGradient>
    );
  }

  if (!portfolioData?.metrics) {
    return (
      <CardGradient className="h-[240px] flex items-center justify-center">
        <p className="text-muted-foreground">No portfolio data available</p>
      </CardGradient>
    );
  }

  const metrics = portfolioData.metrics;
  
  const rows = risk.data?.timeseries ?? [];
  const latest = rows[rows.length - 1];
  const models = [
    ["parametric", "Parametric", "Normal distribution fitted to historical returns."],
    ["monteCarlo", "Monte Carlo", "Simulated portfolio returns."],
    ["deep", "DeepVaR", "Weighted constituent thresholds. Every holding with a nonzero weight needs a forecast."],
  ] as const;

  // Determine classes based on value
  const getColorClass = (value: number) => {
    return value >= 0 ? 'text-dashboard-positive' : 'text-dashboard-negative';
  };
  
  return (
    <CardGradient>
      <div className="flex items-center gap-2 mb-4">
        <BarChart className="text-dashboard-accent h-5 w-5" />
        <h3 className="text-lg font-medium">Portfolio Metrics</h3>
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Info className="h-4 w-4 text-muted-foreground cursor-help" />
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              <p>Performance uses the full portfolio return history. VaR and breaches use the dates selected on the chart.</p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
      
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-6 gap-y-6">
        {/* Portfolio Performance */}
        <div className="col-span-1">
          <h4 className="text-sm font-medium mb-3 flex items-center gap-2">
            Performance Metrics
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Info className="h-3.5 w-3.5 text-muted-foreground cursor-help" />
                </TooltipTrigger>
                <TooltipContent>
                  <p>Key metrics that measure portfolio performance and risk characteristics.</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </h4>
          
          <div className="space-y-4">
            {/* Sharpe Ratio */}
            <div className="flex items-start gap-3">
              <div className="mt-1 p-2 bg-slate-800/60 rounded-md">
                <TrendingUp className="h-4 w-4 text-dashboard-accent" />
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-1">
                  <p className="text-sm text-muted-foreground">Sharpe Ratio</p>
                  <HoverCard>
                    <HoverCardTrigger asChild>
                      <Info className="h-3.5 w-3.5 text-muted-foreground cursor-help" />
                    </HoverCardTrigger>
                    <HoverCardContent className="w-80">
                      <h4 className="text-sm font-medium mb-1">Sharpe Ratio</h4>
                      <p className="text-xs text-muted-foreground mb-2">Measures risk-adjusted return by dividing excess return by standard deviation of returns.</p>
                      <div className="text-xs grid grid-cols-3 gap-1">
                        <div className="flex items-center gap-1 col-span-1">
                          <div className="w-2 h-2 rounded-full bg-dashboard-negative"></div>
                          <span>Below 0</span>
                        </div>
                        <div className="flex items-center gap-1 col-span-1">
                          <div className="w-2 h-2 rounded-full bg-yellow-500"></div>
                          <span>0 to 1</span>
                        </div>
                        <div className="flex items-center gap-1 col-span-1">
                          <div className="w-2 h-2 rounded-full bg-dashboard-positive"></div>
                          <span>Above 1</span>
                        </div>
                      </div>
                    </HoverCardContent>
                  </HoverCard>
                </div>
                <p className="text-lg font-semibold text-dashboard-positive">
                  {metrics.sharpeRatio.toFixed(2)}
                </p>
              </div>
            </div>
            
            {/* Volatility */}
            <div className="flex items-start gap-3">
              <div className="mt-1 p-2 bg-slate-800/60 rounded-md">
                <Activity className="h-4 w-4 text-dashboard-accent" />
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-1">
                  <p className="text-sm text-muted-foreground">Volatility</p>
                  <HoverCard>
                    <HoverCardTrigger asChild>
                      <Info className="h-3.5 w-3.5 text-muted-foreground cursor-help" />
                    </HoverCardTrigger>
                    <HoverCardContent className="w-80">
                      <h4 className="text-sm font-medium mb-1">Volatility</h4>
                      <p className="text-xs text-muted-foreground mb-2">Standard deviation of returns, measuring how much prices fluctuate over time.</p>
                      <div className="text-xs grid grid-cols-3 gap-1">
                        <div className="flex items-center gap-1 col-span-1">
                          <div className="w-2 h-2 rounded-full bg-dashboard-positive"></div>
                          <span>Under 15%</span>
                        </div>
                        <div className="flex items-center gap-1 col-span-1">
                          <div className="w-2 h-2 rounded-full bg-yellow-500"></div>
                          <span>15-30%</span>
                        </div>
                        <div className="flex items-center gap-1 col-span-1">
                          <div className="w-2 h-2 rounded-full bg-dashboard-negative"></div>
                          <span>Above 30%</span>
                        </div>
                      </div>
                    </HoverCardContent>
                  </HoverCard>
                </div>
                <p className="text-lg font-semibold text-dashboard-negative">
                  {metrics.volatility.toFixed(1)}%
                </p>
              </div>
            </div>
            
            {/* Returns */}
            <div className="flex items-start gap-3">
              <div className="mt-1 p-2 bg-slate-800/60 rounded-md">
                <TrendingUp className={`h-4 w-4 ${getColorClass(metrics.returns)}`} />
              </div>
              <div className="flex-1">
                <div className="flex items-center gap-1">
                  <p className="text-sm text-muted-foreground">Returns</p>
                  <HoverCard>
                    <HoverCardTrigger asChild>
                      <Info className="h-3.5 w-3.5 text-muted-foreground cursor-help" />
                    </HoverCardTrigger>
                    <HoverCardContent className="w-80">
                      <h4 className="text-sm font-medium mb-1">Returns</h4>
                      <p className="text-xs text-muted-foreground">Percentage change in portfolio value over the selected time period.</p>
                    </HoverCardContent>
                  </HoverCard>
                </div>
                <p className="text-lg font-semibold text-dashboard-positive">
                  {metrics.returns.toFixed(1)}%
                </p>
              </div>
            </div>
          </div>
        </div>
        
        {/* Portfolio VaR */}
        <div className="col-span-1">
          <h4 className="text-sm font-medium mb-3 flex items-center gap-2">
            Value at Risk (VaR)
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Info className="h-3.5 w-3.5 text-muted-foreground cursor-help" />
                </TooltipTrigger>
                <TooltipContent className="max-w-xs">
                  <p>Maximum expected loss with specific confidence levels (95% or 99%). "Breaches" indicate when actual losses exceeded VaR predictions.</p>
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </h4>
          
          {risk.isLoading ? <p role="status">Loading portfolio forecasts…</p> :
            risk.error ? <EmptyState tone="error" title="Forecasts could not be loaded" retry={risk.refetch} /> :
            !latest ? <EmptyState title="No forecasts in this period" /> : (
              <>
                <p className="mb-2 text-xs text-slate-400">{rows[0].date} – {latest.date} · {rows.length} trading days</p>
                <div className="grid grid-cols-2 gap-2">
                  {([95, 99] as const).map(level => (
                    <div className="min-w-0 rounded-lg bg-slate-800/50 p-2" key={level}>
                      <h5 className="text-xs font-medium text-slate-300">{level}% VaR</h5>
                      {models.map(([model, label, description]) => {
                        const stats = backtest(rows, model, level);
                        const value = latest[`${model}VaR${level}`];
                        return (
                          <HoverCard key={model}>
                            <HoverCardTrigger asChild>
                              <button type="button" className="block w-full rounded py-2 text-left text-xs hover:bg-slate-700/50">
                                <span className="block text-slate-300">{label}</span>
                                <strong className="block text-sm">{value ? formatVaR(value) : "Unavailable"}</strong>
                                {stats && <span className="text-slate-300">{stats.hits} breaches in {stats.n} days</span>}
                              </button>
                            </HoverCardTrigger>
                            <HoverCardContent className="w-64 space-y-2 text-xs">
                              <p>{description}</p>
                              {stats ? <p>Expected {stats.expected.toFixed(2)} breaches.
                                {" "}Kupiec coverage · {stats.kupiec.status} (p {stats.kupiec.pValue.toFixed(3)}).
                                {stats.expected < 5 && " Small sample, interpret with caution."}</p> :
                                <p>No usable forecasts in the selected period.</p>}
                            </HoverCardContent>
                          </HoverCard>
                        );
                      })}
                    </div>
                  ))}
                </div>
                {!latest.deepVaR95 && <p className="mt-2 text-xs text-amber-200">DeepVaR requires a forecast for each holding on the same day.</p>}
                <p className="mt-2 text-xs text-slate-400">BCPNN VaR is available for individual stocks only.</p>
              </>
            )}
        </div>
      </div>
    </CardGradient>
  );
}
