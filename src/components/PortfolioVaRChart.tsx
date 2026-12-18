import { series, money } from "@/constants/chartTheme";
import { CardGradient } from "@/components/ui/card-gradient";
import { useQuery } from "@tanstack/react-query";
import { apiService } from "@/services/api";
import { CardSkeleton, EmptyState, SectionHeader } from "@/components/layout/Section";
import { shortDate } from "./AssetVaRChart";
import { MODEL_LABELS } from "@/constants/modelLabels";
import { useState, useEffect } from "react";
import { 
  Area, 
  CartesianGrid, 
  ComposedChart, 
  Legend, 
  Line, 
  ResponsiveContainer, 
  Tooltip, 
  XAxis, 
  YAxis,
} from "recharts";
import { 
  Tooltip as UITooltip, 
  TooltipProvider, 
  TooltipTrigger, 
  TooltipContent 
} from "./ui/tooltip";
import { Checkbox } from "./ui/checkbox";
import { Label } from "./ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Link } from "react-router-dom";
import ModelBadge from "@/components/legal/ModelBadge";
import type { ModelLabelKey } from "@/constants/modelLabels";

const VAR_METHOD_LABEL: Partial<Record<string, ModelLabelKey>> = {
  deepVaR95: "deepVaR",
  deepVaR99: "deepVaR",
  parametricVaR95: "parametricVaR",
  parametricVaR99: "parametricVaR",
  monteCarloVaR95: "monteCarloVaR",
  monteCarloVaR99: "monteCarloVaR",
  blnnVaR95: "blnnVaR",
  blnnVaR99: "blnnVaR",
};

interface PortfolioVaRChartProps {
  selectedAssets: string[];
  weights: Record<string, number>;
  cashWeight?: number;
  days?: number;
  onDaysChange?: (days: number) => void;
}

type VaRMethod = {
  key: string;
  name: string;
  color: string;
  confidence: '95' | '99';
}

export default function PortfolioVaRChart({ 
  selectedAssets, 
  weights,
  cashWeight = 0,
  days: initialDays = 60,
  onDaysChange
}: PortfolioVaRChartProps) {
  // Fixed rolling window: 252 days (1 trading year)
  const ROLLING_WINDOW = 252;
  
  const safeDays = initialDays || 60;
  
  // All useState hooks must be called first, in the same order every render
  const [chartData, setChartData] = useState<Array<{ date: string; price: number }>>([]);
  const [selectedDays, setSelectedDays] = useState<number>(safeDays);
  const [selectedVaRMethods, setSelectedVaRMethods] = useState<string[]>([
    'parametricVaR95',
    'monteCarloVaR95',
    'deepVaR95',
  ]);
  
  // Sync local state with prop when it changes from parent
  useEffect(() => {
    if (safeDays !== selectedDays) {
      setSelectedDays(safeDays);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeDays]);

  // Fetch time-series VaR data for portfolio
  const { refetch, data: varTimeSeriesData, isLoading: varTimeSeriesLoading, error: varTimeSeriesError } = useQuery({
    queryKey: ['portfolio-var-timeseries', selectedAssets, weights, cashWeight, selectedDays, ROLLING_WINDOW],
    queryFn: () => {
      if (!selectedAssets || selectedAssets.length === 0 || !weights || Object.keys(weights).length === 0) {
        throw new Error('Portfolio assets and weights are required');
      }
      return apiService.getPortfolioVarTimeSeries(selectedAssets, weights, selectedDays, ROLLING_WINDOW, cashWeight);
    },
    enabled: selectedAssets.length > 0 && Object.keys(weights).length > 0 && !!selectedDays,
  });

  const varMethods: VaRMethod[] = [
    { key: 'parametricVaR95', name: 'Parametric VaR 95%', color: series.parametricVaR95, confidence: '95' },
    { key: 'monteCarloVaR95', name: 'Monte Carlo VaR 95%', color: series.monteCarloVaR95, confidence: '95' },
    { key: 'deepVaR95', name: 'Deep VaR 95%', color: series.deepVaR95, confidence: '95' },
    // BCPNN VaR is a single-stock model; it is not offered for portfolios.
    { key: 'parametricVaR99', name: 'Parametric VaR 99%', color: series.parametricVaR99, confidence: '99' },
    { key: 'monteCarloVaR99', name: 'Monte Carlo VaR 99%', color: series.monteCarloVaR99, confidence: '99' },
    { key: 'deepVaR99', name: 'Deep VaR 99%', color: series.deepVaR99, confidence: '99' },
  ];

  useEffect(() => {
    try {
      if (varTimeSeriesData?.timeseries && Array.isArray(varTimeSeriesData.timeseries)) {
        const enhancedData = varTimeSeriesData.timeseries
          .filter((day) => day && typeof day === 'object' && day.date && typeof day.price === 'number')
          .map((day) => {
            const result = {
              date: day.date,
              price: day.price,
              parametricVaR95Line: (day.parametricVaR95Price && day.parametricVaR95Price > 0) ? day.parametricVaR95Price : day.price,
              monteCarloVaR95Line: (day.monteCarloVaR95Price && day.monteCarloVaR95Price > 0) ? day.monteCarloVaR95Price : day.price,
              deepVaR95Line: (day.deepVaR95Price && day.deepVaR95Price > 0) ? day.deepVaR95Price : day.price,
              blnnVaR95Line: (day.blnnVaR95Price && day.blnnVaR95Price > 0) ? day.blnnVaR95Price : day.price,
              parametricVaR99Line: (day.parametricVaR99Price && day.parametricVaR99Price > 0) ? day.parametricVaR99Price : day.price,
              monteCarloVaR99Line: (day.monteCarloVaR99Price && day.monteCarloVaR99Price > 0) ? day.monteCarloVaR99Price : day.price,
              deepVaR99Line: (day.deepVaR99Price && day.deepVaR99Price > 0) ? day.deepVaR99Price : day.price,
              blnnVaR99Line: (day.blnnVaR99Price && day.blnnVaR99Price > 0) ? day.blnnVaR99Price : day.price,
              parametricVaR95Pct: day.parametricVaR95 || 0,
              monteCarloVaR95Pct: day.monteCarloVaR95 || 0,
              deepVaR95Pct: day.deepVaR95 || 0,
              blnnVaR95Pct: day.blnnVaR95 || 0,
              parametricVaR99Pct: day.parametricVaR99 || 0,
              monteCarloVaR99Pct: day.monteCarloVaR99 || 0,
              deepVaR99Pct: day.deepVaR99 || 0,
              blnnVaR99Pct: day.blnnVaR99 || 0,
            };
            
            return result;
          });
        
        setChartData(enhancedData);
      } else {
        setChartData([]);
      }
    } catch (error) {
      console.error('Error processing portfolio VaR time-series data:', error);
      setChartData([]);
    }
  }, [varTimeSeriesData]);

  const toggleVaRMethod = (method: string) => {
    setSelectedVaRMethods(prev => 
      prev.includes(method) 
        ? prev.filter(m => m !== method) 
        : [...prev, method]
    );
  };

  if (selectedAssets.length === 0) {
    return (
      <CardGradient>
        <EmptyState title="Add at least one holding to see portfolio VaR" />
      </CardGradient>
    );
  }

  if (varTimeSeriesLoading) return <CardSkeleton chart />;

  if (varTimeSeriesError) {
    return (
      <CardGradient>
        <EmptyState retry={refetch} tone="error" title="Portfolio VaR could not be loaded" detail={varTimeSeriesError.message} />
      </CardGradient>
    );
  }

  if (!chartData || chartData.length === 0) {
    return (
      <CardGradient>
        <EmptyState title="No portfolio data for this selection" />
      </CardGradient>
    );
  }

  const prices = chartData.map((d) => d?.price).filter((p) => typeof p === 'number' && !isNaN(p));
  if (prices.length === 0) {
    return (
      <CardGradient>
        <EmptyState title="No valid portfolio values" />
      </CardGradient>
    );
  }

  const priceMin = Math.min(...prices) * 0.95;
  const priceMax = Math.max(...prices) * 1.05;

  const formatYAxisValue = (value: number) => {
    if (value >= 1000) {
      return `$${(value / 1000).toFixed(1)}k`;
    }
    return `$${value.toFixed(0)}`;
  };

  const formatTooltipValue = (value: number) => {
    return money.format(value);
  };

  return (
    <CardGradient>
      <SectionHeader
        title="Portfolio value & Value-at-Risk"
        description={
          <>
            Weighted portfolio value with each model's one-day VaR level. BCPNN VaR is trained on single stocks and
            is not shown for portfolios. Model estimates only ·{" "}
            <Link to="/methodology#deepvar" className="text-violet-300 underline-offset-2 hover:underline">
              Methodology
            </Link>
          </>
        }
        className="mb-4"
        aside={
          <div className="flex items-center gap-2">
            <Label htmlFor="portfolio-period-select" className="text-xs text-slate-400">
              Period
            </Label>
            <Select 
              value={selectedDays.toString()} 
              onValueChange={(value) => {
                const newDays = parseInt(value);
                setSelectedDays(newDays);
                if (onDaysChange) {
                  onDaysChange(newDays);
                }
              }}
            >
              <SelectTrigger id="portfolio-period-select" className="h-9 w-[110px] border-slate-700 bg-slate-900/80">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="7">7 days</SelectItem>
                <SelectItem value="14">14 days</SelectItem>
                <SelectItem value="30">30 days</SelectItem>
                <SelectItem value="60">60 days</SelectItem>
                <SelectItem value="90">90 days</SelectItem>
                <SelectItem value="180">180 days</SelectItem>
                <SelectItem value="365">1 year</SelectItem>
              </SelectContent>
            </Select>
          </div>
        }
      />

      <TooltipProvider delayDuration={200}>
        <div className="mb-4 space-y-2">
          {(["95", "99"] as const).map((conf) => (
            <div key={conf} className="flex flex-wrap items-center gap-2">
              <span className="w-24 shrink-0 text-[11px] font-medium uppercase tracking-wide text-slate-400">
                {conf}% VaR
              </span>
              {varMethods
                .filter((m) => m.confidence === conf)
                .map((method) => {
                  const on = selectedVaRMethods.includes(method.key);
                  const label = VAR_METHOD_LABEL[method.key];
                  return (
                    <UITooltip key={method.key}>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={() => toggleVaRMethod(method.key)}
                          aria-pressed={on}
                          className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors ${
                            on
                              ? "border-slate-600 bg-slate-800 text-slate-100"
                              : "border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-300"
                          }`}
                        >
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: on ? method.color : "transparent", border: `1.5px solid ${method.color}` }}
                          />
                          {method.name.replace(/ 9[59]%$/, "")}
                        </button>
                      </TooltipTrigger>
                      <TooltipContent className="max-w-xs">
                        <p className="text-xs font-medium">
                          {method.name}
                          {label ? ` · ${MODEL_LABELS[label].badge}` : ""}
                        </p>
                        {label && <p className="mt-1 text-xs text-muted-foreground">{MODEL_LABELS[label].tooltip}</p>}
                      </TooltipContent>
                    </UITooltip>
                  );
                })}
            </div>
          ))}
        </div>
      </TooltipProvider>

      <div className="h-[380px]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={chartData} margin={{ top: 8, right: 16, left: 4, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={series.grid} vertical={false} />
            <XAxis
              dataKey="date"
              stroke="#334155"
              tick={series.tick}
              tickLine={false}
              tickFormatter={shortDate}
              minTickGap={36}
              tickMargin={8}
            />
            <YAxis
              yAxisId="left"
              domain={[priceMin, priceMax]}
              stroke="#334155"
              tick={series.tick}
              tickLine={false}
              axisLine={false}
              tickFormatter={formatYAxisValue}
              width={56}
            />
            <Tooltip 
              contentStyle={{ backgroundColor: '#1A1F2C', borderColor: '#4B5563' }}
              labelStyle={{ color: '#E5E7EB' }}
              content={({ active, payload, label }) => {
                if (active && payload && payload.length) {
                  const seen = new Set<string>();
                  const filteredPayload = payload.filter((entry) => {
                    if (!entry.dataKey || entry.dataKey === 'price') {
                      if (seen.has('price')) {
                        return false;
                      }
                      seen.add('price');
                    } else {
                      const key = entry.dataKey as string;
                      if (seen.has(key)) {
                        return false;
                      }
                      seen.add(key);
                    }
                    return true;
                  });
                  
                  return (
                    <div className="min-w-[200px] rounded-lg border border-slate-700 bg-slate-900/95 p-3 shadow-xl backdrop-blur">
                      <p className="mb-2 text-xs font-medium text-slate-300">{String(label).slice(0, 10)}</p>
                      <div className="space-y-1.5">
                        {filteredPayload.map((entry, index: number) => {
                          return (
                            <p key={index} style={{ color: entry.color }} className="text-sm">
                              {entry.name || entry.dataKey}: {formatTooltipValue(Number(entry.value))}
                            </p>
                          );
                        })}
                      </div>
                    </div>
                  );
                }
                return null;
              }}
            />
            <Line 
              yAxisId="left" 
              type="natural" 
              dataKey="price" 
              name="Portfolio Value" 
              stroke={series.price}
              strokeWidth={2}
              dot={false}
            />
            <Area
              yAxisId="left"
              type="natural"
              dataKey="price"
              fill={series.price}
              stroke="none"
              opacity={0.05}
              legendType="none"
              hide={true}
            />
            
            {selectedVaRMethods.includes('parametricVaR95') && (
              <Line 
                yAxisId="left" 
                type="natural" 
                dataKey="parametricVaR95Line" 
                name="Parametric VaR 95%" 
                stroke={series.parametricVaR95}
                dot={false}
                strokeDasharray="3 3" 
                strokeWidth={1.5}
              />
            )}
            {selectedVaRMethods.includes('monteCarloVaR95') && (
              <Line 
                yAxisId="left" 
                type="natural" 
                dataKey="monteCarloVaR95Line" 
                name="Monte Carlo VaR 95%" 
                stroke={series.monteCarloVaR95}
                dot={false}
                strokeDasharray="3 3" 
                strokeWidth={1.5}
              />
            )}
            {selectedVaRMethods.includes('deepVaR95') && (
              <Line 
                yAxisId="left" 
                type="natural" 
                dataKey="deepVaR95Line" 
                name="Deep VaR 95%" 
                stroke={series.deepVaR95}
                dot={false}
                strokeDasharray="3 3" 
                strokeWidth={1.5}
              />
            )}
            {selectedVaRMethods.includes('blnnVaR95') && (
              <Line 
                yAxisId="left" 
                type="natural" 
                dataKey="blnnVaR95Line" 
                name="BCPNN VaR 95%" 
                stroke={series.blnnVaR95}
                dot={false}
                strokeDasharray="3 3" 
                strokeWidth={1.5}
              />
            )}
            {selectedVaRMethods.includes('parametricVaR99') && (
              <Line 
                yAxisId="left" 
                type="natural" 
                dataKey="parametricVaR99Line" 
                name="Parametric VaR 99%" 
                stroke={series.parametricVaR99}
                dot={false}
                strokeDasharray="8 4"
                strokeWidth={1.5}
              />
            )}
            {selectedVaRMethods.includes('monteCarloVaR99') && (
              <Line 
                yAxisId="left" 
                type="natural" 
                dataKey="monteCarloVaR99Line" 
                name="Monte Carlo VaR 99%" 
                stroke={series.monteCarloVaR99}
                dot={false}
                strokeDasharray="8 4"
                strokeWidth={1.5}
              />
            )}
            {selectedVaRMethods.includes('deepVaR99') && (
              <Line 
                yAxisId="left" 
                type="natural" 
                dataKey="deepVaR99Line" 
                name="Deep VaR 99%" 
                stroke={series.deepVaR99}
                dot={false}
                strokeDasharray="8 4"
                strokeWidth={1.5}
              />
            )}
            {selectedVaRMethods.includes('blnnVaR99') && (
              <Line 
                yAxisId="left" 
                type="natural" 
                dataKey="blnnVaR99Line" 
                name="BCPNN VaR 99%" 
                stroke={series.blnnVaR99}
                dot={false}
                strokeDasharray="8 4"
                strokeWidth={1.5}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </CardGradient>
  );
}
