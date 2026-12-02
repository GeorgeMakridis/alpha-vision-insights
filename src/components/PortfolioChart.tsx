import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Area, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { apiService } from "@/services/api";
import { CardGradient } from "@/components/ui/card-gradient";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { Label } from "./ui/label";
import { CardSkeleton, EmptyState, SectionHeader } from "@/components/layout/Section";
import { shortDate } from "./AssetVaRChart";

interface PortfolioChartProps {
  selectedAssets: string[];
  weights: Record<string, number>;
  cashWeight?: number;
  days?: number;
}

const COLORS = { price: "#a78bfa", sentiment: "#22d3ee", news: "#334155" };

function tone(v: number) {
  if (v >= 0.5) return "bullish";
  if (v > 0.05) return "slightly bullish";
  if (v >= -0.05) return "neutral";
  if (v > -0.5) return "slightly bearish";
  return "bearish";
}

export default function PortfolioChart({ selectedAssets, weights, cashWeight = 0, days: initialDays = 30 }: PortfolioChartProps) {
  const [selectedDays, setSelectedDays] = useState<number>(initialDays || 30);
  useEffect(() => setSelectedDays(initialDays || 30), [initialDays]);

  const { data, isLoading, error } = useQuery({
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
        <EmptyState tone="error" title="Portfolio data could not be loaded" detail={(error as Error).message} />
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

  const prices = chartData.map((d) => d.price);
  const priceMin = Math.min(...prices) * 0.97;
  const priceMax = Math.max(...prices) * 1.03;
  const formatPrice = (v: number) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v.toFixed(0)}`);
  const newsDays = chartData.filter((d) => d.sentiment != null).length;

  return (
    <CardGradient>
      <SectionHeader
        title="Portfolio performance & news sentiment"
        description={`Weighted portfolio value with the weighted average FinBERT sentiment of the holdings' headlines. ${newsDays} of ${chartData.length} trading days have headlines.`}
        aside={
          <div className="flex items-center gap-2">
            <Label htmlFor="portfolio-perf-period" className="text-xs text-slate-400">
              Period
            </Label>
            <Select value={selectedDays.toString()} onValueChange={(v) => setSelectedDays(parseInt(v))}>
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
          <span className="h-0.5 w-4 rounded" style={{ backgroundColor: COLORS.sentiment }} /> FinBERT sentiment
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: COLORS.news }} /> Headlines per day
        </span>
      </div>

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
            <YAxis yAxisId="volume" domain={[0, (max: number) => Math.max(4, max * 3)]} hide />
            <Tooltip
              cursor={{ stroke: "#475569", strokeDasharray: "3 3" }}
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload;
                return (
                  <div className="min-w-[190px] rounded-lg border border-slate-700 bg-slate-900/95 p-3 text-xs shadow-xl backdrop-blur">
                    <p className="mb-2 font-medium text-slate-300">{String(label).slice(0, 10)}</p>
                    <p style={{ color: COLORS.price }}>Value: ${Number(d.price).toFixed(2)}</p>
                    {d.sentiment != null ? (
                      <p style={{ color: COLORS.sentiment }}>
                        Sentiment: {Number(d.sentiment) >= 0 ? "+" : ""}
                        {Number(d.sentiment).toFixed(2)} ({tone(Number(d.sentiment))})
                      </p>
                    ) : (
                      <p className="text-slate-500">No headlines</p>
                    )}
                    {Number(d.volume) > 0 && <p className="mt-1 text-slate-400">{Math.round(Number(d.volume))} headlines</p>}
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
              stroke={COLORS.sentiment}
              strokeWidth={2}
              connectNulls
              dot={{ r: 2, fill: COLORS.sentiment, strokeWidth: 0 }}
              activeDot={{ r: 4 }}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </CardGradient>
  );
}
