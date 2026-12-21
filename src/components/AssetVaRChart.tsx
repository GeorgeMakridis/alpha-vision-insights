import { explanationTarget, matchesForecast } from "@/lib/forecast";
import { series, money } from "@/constants/chartTheme";
import { useQuery } from "@tanstack/react-query";
import { apiService, type IntrinsicXaiResult } from "@/services/api";
import { useState, useEffect } from "react";
import { 
  Area, 
  CartesianGrid, 
  Line, 
  ComposedChart, 
  Legend, 
  ResponsiveContainer, 
  Tooltip, 
  XAxis, 
  YAxis,
} from "recharts";
import { CardGradient } from "./ui/card-gradient";
import { Checkbox } from "./ui/checkbox";
import { Label } from "./ui/label";
import { Button } from "./ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { 
  Tooltip as UITooltip, 
  TooltipProvider, 
  TooltipTrigger, 
  TooltipContent 
} from "./ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Sparkles, Loader2 } from "lucide-react";
import { Link } from "react-router-dom";
import { MODEL_LABELS, type ModelLabelKey } from "@/constants/modelLabels";
import { CardSkeleton, EmptyState, SectionHeader } from "@/components/layout/Section";

/** "2026-11-24" -> "Nov 24" for compact axis ticks. */
export function shortDate(value: unknown): string {
  const s = String(value ?? "").slice(0, 10);
  const d = new Date(`${s}T00:00:00`);
  if (Number.isNaN(d.getTime())) return s;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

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

interface AssetVaRChartProps {
  ticker: string;
  days?: number;
  onDaysChange?: (days: number) => void;
}

type VaRMethod = {
  key: string;
  name: string;
  color: string;
  confidence: '95' | '99';
}

export default function AssetVaRChart({ ticker, days: initialDays = 60, onDaysChange }: AssetVaRChartProps) {
  // Fixed rolling window: 252 days (1 trading year)
  const ROLLING_WINDOW = 252;
  
  // Ensure ticker is always a string to prevent query key issues
  const safeTicker = ticker || '';
  const safeDays = initialDays || 60;
  
  // All useState hooks must be called first, in the same order every render
  const [chartData, setChartData] = useState<Array<{ date: string; price: number }>>([]);
  const [selectedDays, setSelectedDays] = useState<number>(safeDays);
  const [selectedVaRMethods, setSelectedVaRMethods] = useState<string[]>([
    'parametricVaR95',
    'monteCarloVaR95',
    'deepVaR95',
    'blnnVaR95',
  ]);
  const [intrinsicOpen, setIntrinsicOpen] = useState(false);
  const [intrinsicLoading, setIntrinsicLoading] = useState(false);
  const [intrinsicError, setIntrinsicError] = useState<string | null>(null);
  const [intrinsicResult, setIntrinsicResult] = useState<IntrinsicXaiResult | null>(null);
  
  // Sync local state with prop when it changes from parent (only if different to avoid loops)
  useEffect(() => {
    if (safeDays !== selectedDays) {
      setSelectedDays(safeDays);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeDays]);

  // Note: We no longer need separate price history - time-series VaR endpoint includes prices

  // Fetch time-series VaR data (with fixed rolling window of 252 days)
  // Always call useQuery unconditionally - use enabled flag to control execution
  const { refetch, data: varTimeSeriesData, isLoading: varTimeSeriesLoading, error: varTimeSeriesError } = useQuery({
    queryKey: ['var-timeseries', safeTicker, selectedDays, ROLLING_WINDOW],
    queryFn: () => {
      if (!safeTicker) {
        throw new Error('Ticker is required');
      }
      return apiService.getVarTimeSeries(safeTicker, selectedDays, ROLLING_WINDOW);
    },
    enabled: !!safeTicker && !!selectedDays,
  });

  const { data: meta } = useQuery({
    queryKey: ['data-meta'],
    queryFn: () => apiService.getMeta(),
    staleTime: 60_000,
  });
  const bxaiReady = Boolean(meta?.bxai_available);

  const varMethods: VaRMethod[] = [
    { key: 'parametricVaR95', name: 'Parametric VaR 95%', color: series.parametricVaR95, confidence: '95' },
    { key: 'monteCarloVaR95', name: 'Monte Carlo VaR 95%', color: series.monteCarloVaR95, confidence: '95' },
    { key: 'deepVaR95', name: 'Deep VaR 95%', color: series.deepVaR95, confidence: '95' },
    { key: 'blnnVaR95', name: 'BCPNN VaR 95%', color: series.blnnVaR95, confidence: '95' },
    { key: 'parametricVaR99', name: 'Parametric VaR 99%', color: series.parametricVaR99, confidence: '99' },
    { key: 'monteCarloVaR99', name: 'Monte Carlo VaR 99%', color: series.monteCarloVaR99, confidence: '99' },
    { key: 'deepVaR99', name: 'Deep VaR 99%', color: series.deepVaR99, confidence: '99' },
    { key: 'blnnVaR99', name: 'BCPNN VaR 99%', color: series.blnnVaR99, confidence: '99' }
  ];

  useEffect(() => {
    try {
      if (varTimeSeriesData?.timeseries && Array.isArray(varTimeSeriesData.timeseries)) {
        // Use time-series VaR data directly from backend
        // This data already has VaR calculated for each day using rolling window
        const enhancedData = varTimeSeriesData.timeseries
          .filter((day) => day && typeof day === 'object' && day.date && typeof day.price === 'number')
          .map((day) => {
            // Identify breaches: price < VaR price level (VaR is negative, so price < VaR price means breach)
            // Initialize breach flags as false instead of using spread operator
            const result = {
              date: day.date,
              price: day.price,
              // VaR price levels (already calculated in backend)
              parametricVaR95Line: (day.parametricVaR95Price && day.parametricVaR95Price > 0) ? day.parametricVaR95Price : day.price,
              monteCarloVaR95Line: (day.monteCarloVaR95Price && day.monteCarloVaR95Price > 0) ? day.monteCarloVaR95Price : day.price,
              deepVaR95Line: day.deepVaR95 && day.deepVaR95Price > 0 ? day.deepVaR95Price : null,
              blnnVaR95Line: day.blnnVaR95 && day.blnnVaR95Price > 0 ? day.blnnVaR95Price : null,
              parametricVaR99Line: (day.parametricVaR99Price && day.parametricVaR99Price > 0) ? day.parametricVaR99Price : day.price,
              monteCarloVaR99Line: (day.monteCarloVaR99Price && day.monteCarloVaR99Price > 0) ? day.monteCarloVaR99Price : day.price,
              deepVaR99Line: day.deepVaR99 && day.deepVaR99Price > 0 ? day.deepVaR99Price : null,
              blnnVaR99Line: day.blnnVaR99 && day.blnnVaR99Price > 0 ? day.blnnVaR99Price : null,
              // VaR percentages for tooltip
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
      console.error('Error processing VaR time-series data:', error);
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

  if (varTimeSeriesError) {
    return (
      <CardGradient>
        <EmptyState retry={refetch} tone="error" title="VaR data could not be loaded" detail={varTimeSeriesError.message} />
      </CardGradient>
    );
  }

  if (varTimeSeriesLoading) {
    return <CardSkeleton chart />;
  }

  if (!chartData || chartData.length === 0) {
    return (
      <CardGradient>
        <EmptyState title={`No VaR data for ${safeTicker || "this asset"}`} />
      </CardGradient>
    );
  }

  // Safely calculate price min/max with fallbacks
  const prices = chartData.map((d) => d?.price).filter((p) => typeof p === 'number' && !isNaN(p));
  if (prices.length === 0) {
    return (
      <CardGradient>
        <EmptyState title={`No valid prices for ${safeTicker || "this asset"}`} />
      </CardGradient>
    );
  }

  const priceMin = Math.min(...prices) * 0.95;
  const priceMax = Math.max(...prices) * 1.05;

  // Format y-axis values
  const formatYAxisValue = (value: number) => {
    if (value >= 1000) {
      return `$${(value / 1000).toFixed(1)}k`;
    }
    return `$${value.toFixed(0)}`;
  };

  // Format tooltip values
  const formatTooltipValue = (value: number) => {
    return money.format(value);
  };

  const target = explanationTarget(varTimeSeriesData?.timeseries ?? []);
  const handleIntrinsicXai = async () => {
    if (!safeTicker || !target) return;
    setIntrinsicOpen(true);
    setIntrinsicLoading(true);
    setIntrinsicError(null);
    setIntrinsicResult(null);
    try {
      const result = await apiService.getIntrinsicXai(safeTicker, target.origin);
      if (result.ticker !== safeTicker || !matchesForecast(target, result)) {
        setIntrinsicError("The explanation does not match the displayed BCPNN forecast. Check the model version and price window.");
        return;
      }
      setIntrinsicResult(result);
    } catch (err) {
      setIntrinsicError(err instanceof Error && /still loading/i.test(err.message)
        ? "Data is still loading. Please try again in a minute."
        : "The risk explanation is unavailable. Please try again.");
    } finally {
      setIntrinsicLoading(false);
    }
  };

  const pct = (value: unknown) => {
    const n = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(n)) return "—";
    return `${(n * 100).toFixed(1)}%`;
  };

  return (
    <CardGradient>
      <SectionHeader
        title="Price & Value-at-Risk"
        description={
          <>
            Each line is the price level a one-day loss should breach only 5% (or 1%) of the time, according to
            that model. Model estimates only ·{" "}
            <Link to="/methodology#deepvar" className="text-violet-300 underline-offset-2 hover:underline">
              Methodology
            </Link>
          </>
        }
        className="mb-4"
        aside={
      <div className="flex flex-wrap items-center gap-3">
          <TooltipProvider>
            <UITooltip>
              <TooltipTrigger asChild>
                <span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!safeTicker || !bxaiReady || !target || intrinsicLoading}
                    onClick={handleIntrinsicXai}
                    className="h-9 gap-1.5 border-slate-700 bg-slate-900/80"
                  >
                    {intrinsicLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    Intrinsic XAI
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                <p>
                  {!target ? "No BCPNN forecast with a preceding trading day in this period." : bxaiReady
                    ? "Explain the latest BCPNN VaR forecast from inside the model: which days of the 252-day window pushed the risk up or down."
                    : "Intrinsic XAI is offline. Start the extra-brain-intrinsic service to explain BCPNN VaR forecasts."}
                </p>
              </TooltipContent>
            </UITooltip>
          </TooltipProvider>
          <div className="flex items-center gap-2">
            <Label htmlFor="period-select" className="text-xs text-slate-400">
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
              <SelectTrigger id="period-select" className="h-9 w-[110px] border-slate-700 bg-slate-900/80">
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
      </div>
        }
      />

      <Dialog open={intrinsicOpen} onOpenChange={setIntrinsicOpen}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Intrinsic VaR XAI — {safeTicker}</DialogTitle>
            <DialogDescription>
              BCPNN forecast for {target?.date}, using 252 returns through {target?.origin}. VaR is shown as a loss magnitude.
            </DialogDescription>
          </DialogHeader>
          {intrinsicLoading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground py-8 justify-center">
              <Loader2 className="h-4 w-4 animate-spin" />
              Computing explanation (first call can take ~20–60s)…
            </div>
          )}
          {intrinsicError && (
            <div role="alert" className="rounded-lg border border-red-800 p-4 text-sm text-red-200">
              {intrinsicError} <button className="underline" disabled={intrinsicLoading} onClick={handleIntrinsicXai}>Retry</button>
            </div>
          )}
          {intrinsicResult && !intrinsicLoading && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                <div>
                  <p className="text-muted-foreground text-xs">Window end</p>
                  <p className="font-medium">{intrinsicResult.end || "—"}</p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">VaR 95%</p>
                  <p className="font-medium">{pct(intrinsicResult.summary?.var95)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">VaR 99%</p>
                  <p className="font-medium">{pct(intrinsicResult.summary?.var99)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Source</p>
                  <p className="font-medium">
                    {intrinsicResult.source || "—"}
                    {intrinsicResult.elapsed_s != null
                      ? ` · ${Number(intrinsicResult.elapsed_s).toFixed(1)}s`
                      : ""}
                  </p>
                </div>
              </div>
              {intrinsicResult.summary?.share_last_14_days != null && (
                <p className="text-sm text-muted-foreground">
                  Share of push from last 14 days:{" "}
                  <span className="text-foreground font-medium">
                    {pct(intrinsicResult.summary.share_last_14_days)}
                  </span>
                </p>
              )}
              <div className="space-y-4">
                {Object.entries(intrinsicResult.figures || {}).map(([name, path]) => (
                  <div key={name} className="space-y-1">
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">
                      {name.replace(/_/g, " ")}
                    </p>
                    <img
                      src={apiService.intrinsicXaiFigureUrl(path)}
                      alt={`${name} figure`}
                      className="w-full rounded border border-border bg-white"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
      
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
                        <p className="mt-1 text-xs text-muted-foreground">
                          {conf === "95"
                            ? "Should be breached on about 5% of days (≈1 day a month)."
                            : "Should be breached on about 1% of days (≈2–3 days a year)."}
                        </p>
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
                  // Filter out duplicate entries - only show unique dataKeys
                  const seen = new Set<string>();
                  const filteredPayload = payload.filter((entry) => {
                    // Skip the Area component (it has no dataKey or same as Line)
                    if (!entry.dataKey || entry.dataKey === 'price') {
                      if (seen.has('price')) {
                        return false; // Skip duplicate price entries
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

                  // Get the data point to access VaR percentages
                  const dataPoint = chartData.find((d) => d.date === label);
                  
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
              name="Price" 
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
