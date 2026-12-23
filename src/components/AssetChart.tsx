import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { NewsTrends } from "./NewsTrends";
import { apiService } from "@/services/api";
import { CardGradient } from "./ui/card-gradient";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Label } from "./ui/label";
import { Tooltip as UITooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";
import ModelBadge from "@/components/legal/ModelBadge";
import { CardSkeleton, EmptyState, SectionHeader } from "@/components/layout/Section";
import { series as COLORS } from "@/constants/chartTheme";

interface AssetChartProps {
  ticker: string;
  days?: number;
  onDaysChange?: (days: number) => void;
}

export default function AssetChart({ ticker, days: initialDays = 30, onDaysChange }: AssetChartProps) {
  const safeTicker = ticker || "";
  const [selectedDays, setSelectedDays] = useState<number>(initialDays || 30);
  useEffect(() => setSelectedDays(initialDays || 30), [initialDays]);

  const { refetch, data: priceHistoryData, isLoading, error } = useQuery({
    queryKey: ["stock-price-history", safeTicker, selectedDays],
    queryFn: () => apiService.getStockPriceHistory(safeTicker, selectedDays),
    enabled: !!safeTicker && !!selectedDays,
  });
  const { data: meta } = useQuery({ queryKey: ["meta"], queryFn: () => apiService.getMeta(), staleTime: 60_000 });

  // Days without headlines have no sentiment: show a gap, not a fake "0 = neutral".
  const chartData = useMemo(
    () =>
      (priceHistoryData?.priceHistory ?? []).map((d) => {
        const hasNews = Number(d.volume ?? 0) > 0;
        return {
          ...d,
          sentiment: hasNews ? d.sentiment : null,
          sentimentFl: hasNews ? d.sentimentFl ?? null : null,
        };
      }),
    [priceHistoryData]
  );

  const flOnline = Boolean(meta?.uc2_sentiment_available);
  const check = meta?.uc2_sentiment_check?.status;
  const withheld = !!check && !["ok", "offline", "disabled"].includes(check);
  const hasFlLine = (!check || check === "ok") && chartData.some((d) => d.sentimentFl != null && !Number.isNaN(Number(d.sentimentFl)));
  const newsDays = chartData.filter((d) => d.sentiment != null).length;

  if (isLoading) return <CardSkeleton chart />;
  if (error) {
    return (
      <CardGradient>
        <EmptyState retry={refetch} tone="error" title="Sentiment data could not be loaded" detail={(error as Error).message} />
      </CardGradient>
    );
  }
  if (chartData.length === 0) {
    return (
      <CardGradient>
        <EmptyState title={`No price data for ${safeTicker}`} />
      </CardGradient>
    );
  }


  return (
    <CardGradient>
      <SectionHeader
        title="Price & news sentiment"
        badges={
          <>
            <ModelBadge kind="newsSentiment" />
            <ModelBadge kind="uc2Sentiment" />
          </>
        }
        description={`Trailing 5-trading-day average sentiment of ${safeTicker} headlines (−1 bearish … +1 bullish) against the closing price. ${newsDays} of ${chartData.length} trading days have headlines; days without news are left blank.`}
        aside={
          <div className="flex items-center gap-2">
            <Label htmlFor="period-select-sentiment" className="text-xs text-slate-400">
              Period
            </Label>
            <Select value={selectedDays.toString()} onValueChange={(v) => {
              setSelectedDays(Number(v));
              onDaysChange?.(Number(v));
            }}>
              <SelectTrigger id="period-select-sentiment" className="h-9 w-[110px] border-slate-700 bg-slate-900/80">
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

      <TooltipProvider delayDuration={150}>
        <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-300">
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded" style={{ backgroundColor: COLORS.price }} /> Price
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded" style={{ backgroundColor: COLORS.finbert }} /> FinBERT sentiment
          </span>
          <UITooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} className={`flex cursor-help items-center gap-1.5 ${hasFlLine ? "" : "text-slate-400"}`}>
                <span
                  className="h-0 w-4 border-t-2 border-dashed"
                  style={{ borderColor: hasFlLine ? COLORS.fl : "#475569" }}
                />
                FL-BCPNN sentiment
                {!hasFlLine && (
                  <span className="rounded-full border border-slate-700 px-1.5 py-px text-[10px] text-slate-400">
                    {withheld ? "under review" : flOnline ? "no data in period" : "offline"}
                  </span>
                )}
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs text-xs">
              {withheld ? "Federated scores failed the model check. Only FinBERT is shown." : flOnline
                ? "Federated BCPNN sentiment (EXTRA-BRAIN UC2), scored on the same headlines."
                : "The federated BCPNN sentiment model is not connected. It runs on an NVIDIA GPU service; once UC2_SENTIMENT_URL is set, its line appears here next to FinBERT."}
            </TooltipContent>
          </UITooltip>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: COLORS.news }} /> Headlines per day
          </span>
        </div>
      </TooltipProvider>

      <NewsTrends data={chartData} federated={hasFlLine} />
    </CardGradient>
  );
}
