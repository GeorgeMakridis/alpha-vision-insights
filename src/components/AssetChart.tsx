import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Area, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { apiService } from "@/services/api";
import { CardGradient } from "./ui/card-gradient";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Label } from "./ui/label";
import { Tooltip as UITooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";
import ModelBadge from "@/components/legal/ModelBadge";
import { CardSkeleton, EmptyState, SectionHeader } from "@/components/layout/Section";
import { shortDate } from "./AssetVaRChart";

interface AssetChartProps {
  ticker: string;
  days?: number;
}

const COLORS = { price: "#a78bfa", finbert: "#22d3ee", fl: "#f59e0b", news: "#334155" };

function tone(v: number) {
  if (v >= 0.5) return "bullish";
  if (v > 0.05) return "slightly bullish";
  if (v >= -0.05) return "neutral";
  if (v > -0.5) return "slightly bearish";
  return "bearish";
}

export default function AssetChart({ ticker, days: initialDays = 30 }: AssetChartProps) {
  const safeTicker = ticker || "";
  const [selectedDays, setSelectedDays] = useState<number>(initialDays || 30);
  useEffect(() => setSelectedDays(initialDays || 30), [initialDays]);

  const { data: priceHistoryData, isLoading, error } = useQuery({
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
  const hasFlLine = chartData.some((d) => d.sentimentFl != null && !Number.isNaN(Number(d.sentimentFl)));
  const newsDays = chartData.filter((d) => d.sentiment != null).length;

  if (isLoading) return <CardSkeleton chart />;
  if (error) {
    return (
      <CardGradient>
        <EmptyState tone="error" title="Sentiment data could not be loaded" detail={(error as Error).message} />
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

  const prices = chartData.map((d) => d.price);
  const priceMin = Math.min(...prices) * 0.97;
  const priceMax = Math.max(...prices) * 1.03;
  const formatPrice = (v: number) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v.toFixed(0)}`);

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
        description={`Daily average sentiment of ${safeTicker} headlines (−1 bearish … +1 bullish) against the closing price. ${newsDays} of ${chartData.length} trading days have headlines; days without news are left blank.`}
        aside={
          <div className="flex items-center gap-2">
            <Label htmlFor="period-select-sentiment" className="text-xs text-slate-400">
              Period
            </Label>
            <Select value={selectedDays.toString()} onValueChange={(v) => setSelectedDays(parseInt(v))}>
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
              <span className={`flex cursor-help items-center gap-1.5 ${hasFlLine ? "" : "text-slate-500"}`}>
                <span
                  className="h-0 w-4 border-t-2 border-dashed"
                  style={{ borderColor: hasFlLine ? COLORS.fl : "#475569" }}
                />
                FL-BCPNN sentiment
                {!hasFlLine && (
                  <span className="rounded-full border border-slate-700 px-1.5 py-px text-[10px] text-slate-500">
                    {flOnline ? "no data in period" : "offline"}
                  </span>
                )}
              </span>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs text-xs">
              {flOnline
                ? "Federated BCPNN sentiment (EXTRA-BRAIN UC2), scored on the same headlines."
                : "The federated BCPNN sentiment model is not connected. It runs on an NVIDIA GPU service; once UC2_SENTIMENT_URL is set, its line appears here next to FinBERT."}
            </TooltipContent>
          </UITooltip>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: COLORS.news }} /> Headlines per day
          </span>
        </div>
      </TooltipProvider>

      <div className="h-[320px]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={chartData} margin={{ top: 8, right: 4, left: 4, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1f2937" vertical={false} />
            <XAxis
              dataKey="date"
              stroke="#334155"
              tick={{ fill: "#94a3b8", fontSize: 11 }}
              tickLine={false}
              tickFormatter={shortDate}
              minTickGap={36}
              tickMargin={8}
            />
            <YAxis
              yAxisId="price"
              orientation="right"
              domain={[priceMin, priceMax]}
              stroke="#334155"
              tick={{ fill: "#94a3b8", fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              tickFormatter={formatPrice}
              width={52}
            />
            <YAxis
              yAxisId="sentiment"
              orientation="left"
              domain={[-1, 1]}
              ticks={[-1, -0.5, 0, 0.5, 1]}
              stroke="#334155"
              tick={{ fill: "#94a3b8", fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v) => (v > 0 ? `+${v}` : String(v))}
              width={36}
            />
            <YAxis yAxisId="volume" orientation="left" domain={[0, (max: number) => Math.max(4, max * 3)]} hide />
            <Tooltip
              cursor={{ stroke: "#475569", strokeDasharray: "3 3" }}
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload;
                return (
                  <div className="min-w-[190px] rounded-lg border border-slate-700 bg-slate-900/95 p-3 text-xs shadow-xl backdrop-blur">
                    <p className="mb-2 font-medium text-slate-300">{String(label).slice(0, 10)}</p>
                    <p style={{ color: COLORS.price }}>Close: ${Number(d.price).toFixed(2)}</p>
                    {d.sentiment != null ? (
                      <p style={{ color: COLORS.finbert }}>
                        FinBERT: {Number(d.sentiment) >= 0 ? "+" : ""}
                        {Number(d.sentiment).toFixed(2)} ({tone(Number(d.sentiment))})
                      </p>
                    ) : (
                      <p className="text-slate-500">No headlines</p>
                    )}
                    {d.sentimentFl != null && (
                      <p style={{ color: COLORS.fl }}>
                        FL-BCPNN: {Number(d.sentimentFl) >= 0 ? "+" : ""}
                        {Number(d.sentimentFl).toFixed(2)} ({tone(Number(d.sentimentFl))})
                      </p>
                    )}
                    {Number(d.volume) > 0 && <p className="mt-1 text-slate-400">{d.volume} headlines</p>}
                  </div>
                );
              }}
            />
            <Bar yAxisId="volume" dataKey="volume" fill={COLORS.news} radius={[2, 2, 0, 0]} maxBarSize={10} isAnimationActive={false} />
            <Area yAxisId="price" type="monotone" dataKey="price" fill={COLORS.price} stroke="none" fillOpacity={0.08} />
            <Line yAxisId="price" type="monotone" dataKey="price" stroke={COLORS.price} strokeWidth={2} dot={false} />
            <Line
              yAxisId="sentiment"
              type="monotone"
              dataKey="sentiment"
              stroke={COLORS.finbert}
              strokeWidth={2}
              connectNulls
              dot={{ r: 2, fill: COLORS.finbert, strokeWidth: 0 }}
              activeDot={{ r: 4 }}
            />
            {hasFlLine && (
              <Line
                yAxisId="sentiment"
                type="monotone"
                dataKey="sentimentFl"
                stroke={COLORS.fl}
                strokeWidth={2}
                strokeDasharray="4 3"
                connectNulls
                dot={false}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </CardGradient>
  );
}
