import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { NewsTrends } from "./NewsTrends";
import { apiService } from "@/services/api";
import { CardGradient } from "@/components/ui/card-gradient";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Label } from "./ui/label";
import { CardSkeleton, EmptyState, SectionHeader } from "@/components/layout/Section";
import { series as COLORS } from "@/constants/chartTheme";

interface PortfolioChartProps {
  selectedAssets: string[];
  weights: Record<string, number>;
  cashWeight?: number;
  days?: number;
  onDaysChange?: (days: number) => void;
}

export default function PortfolioChart({ selectedAssets, weights, cashWeight = 0, days: initialDays = 30, onDaysChange }: PortfolioChartProps) {
  const [selectedDays, setSelectedDays] = useState<number>(initialDays || 30);
  useEffect(() => setSelectedDays(initialDays || 30), [initialDays]);

  const { refetch, data, isLoading, error } = useQuery({
    queryKey: ["portfolio-price-history", selectedAssets, weights, cashWeight, selectedDays],
    queryFn: () => apiService.getPortfolioPriceHistory(selectedAssets, weights, selectedDays, cashWeight),
    enabled: selectedAssets.length > 0 && Object.keys(weights).length > 0,
  });

  // Days without headlines have no sentiment: leave a gap instead of a fake 0.
  const chartData = useMemo(
    () =>
      (data?.priceHistory ?? []).map((d) => ({
        ...d,
        sentiment: Number(d.volume ?? 0) > 0 ? d.sentiment : null,
      })),
    [data]
  );

  if (selectedAssets.length === 0) {
    return (
      <CardGradient>
        <EmptyState title="Add at least one holding to see portfolio performance" />
      </CardGradient>
    );
  }
  if (isLoading) return <CardSkeleton chart />;
  if (error) {
    return (
      <CardGradient>
        <EmptyState retry={refetch} tone="error" title="Portfolio data could not be loaded" detail={(error as Error).message} />
      </CardGradient>
    );
  }
  if (chartData.length === 0) {
    return (
      <CardGradient>
        <EmptyState title="No portfolio data for this selection" />
      </CardGradient>
    );
  }

  const newsDays = chartData.filter((d) => d.sentiment != null).length;

  return (
    <CardGradient>
      <SectionHeader
        title="Portfolio performance & news sentiment"
        description={`Weighted portfolio value with the trailing 5-trading-day weighted FinBERT sentiment of the holdings' headlines. ${newsDays} of ${chartData.length} trading days have headlines.`}
        aside={
          <div className="flex items-center gap-2">
            <Label htmlFor="portfolio-perf-period" className="text-xs text-slate-400">
              Period
            </Label>
            <Select value={selectedDays.toString()} onValueChange={(v) => {
              setSelectedDays(Number(v));
              onDaysChange?.(Number(v));
            }}>
              <SelectTrigger id="portfolio-perf-period" className="h-9 w-[110px] border-slate-700 bg-slate-900/80">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[7, 14, 30, 60, 90, 180, 365].map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {d === 365 ? "1 year" : `${d} days`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        }
      />

      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-300">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded" style={{ backgroundColor: COLORS.price }} /> Portfolio value
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded" style={{ backgroundColor: COLORS.finbert }} /> FinBERT sentiment
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: COLORS.news }} /> Headlines per day
        </span>
      </div>

      <NewsTrends data={chartData} portfolio />
    </CardGradient>
  );
}
