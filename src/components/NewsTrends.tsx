import { useId } from "react";
import { Area, Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { shortDate } from "./AssetVaRChart";
import { series, money } from "@/constants/chartTheme";
import { MODEL_LABELS } from "@/constants/modelLabels";
import type { PriceHistoryItem } from "@/services/api";

type Point = Omit<PriceHistoryItem, "sentiment"> & { sentiment: number | null };

function score(v: number) {
  const label = v >= .5 ? "bullish" : v > .05 ? "slightly bullish" :
    v >= -.05 ? "neutral" : v > -.5 ? "slightly bearish" : "bearish";
  return `${v > 0 ? "+" : ""}${v.toFixed(2)} (${label})`;
}

function Reading({ point, federated }: { point: Point; federated: boolean }) {
  return (
    <div className="rounded-lg border border-slate-600 bg-slate-950 p-3 text-xs leading-5 text-slate-100 shadow-xl">
      <strong>{String(point.date).slice(0, 10)}</strong>
      <p>{money.format(point.price)}</p>
      <p>{point.sentiment == null ? "No headlines" : `FinBERT ${score(point.sentiment)}`}</p>
      {federated && point.sentimentFl != null && <p>FL-BCPNN {score(point.sentimentFl)}</p>}
      {point.volume > 0 && <p>{point.volume.toLocaleString()} headlines</p>}
    </div>
  );
}

export function NewsTrends({ data, portfolio = false, federated = false }: {
  data: Point[]; portfolio?: boolean; federated?: boolean;
}) {
  const syncId = useId();
  const prices = data.map(d => d.price);
  const panels = [
    { key: "price", label: portfolio ? "Portfolio value (USD)" : "Closing price (USD)", height: 155 },
    { key: "sentiment", label: "Sentiment score (−1 to +1)", height: 150 },
    { key: "volume", label: "Headlines per day", height: 115 },
  ];
  return (
    <div className="space-y-4">
      {panels.map(({ key, label, height }) => (
        <section key={key}>
          <h4 className="mb-1 text-xs font-medium text-slate-300">{label}</h4>
          <ResponsiveContainer width="100%" height={height}>
            <ComposedChart data={data} syncId={syncId} margin={{ top: 8, right: 12, bottom: 4 }}>
              <CartesianGrid vertical={false} stroke={series.grid} strokeDasharray="3 3" />
              <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={32} tickLine={false}
                tick={series.tick} hide={key !== "volume"} />
              <YAxis width={60} axisLine={false} tickLine={false} tick={series.tick}
                domain={key === "price" ? [Math.min(...prices) * .97, Math.max(...prices) * 1.03] :
                  key === "sentiment" ? [-1, 1] : [0, "auto"]}
                ticks={key === "sentiment" ? [-1, -.5, 0, .5, 1] : undefined}
                allowDecimals={key !== "volume" || portfolio}
                tickFormatter={v => key === "price" ? (v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${v.toFixed(0)}`) :
                  key === "sentiment" && v > 0 ? `+${v}` : String(v)} />
              <Tooltip filterNull={false} content={({ active, payload }) => active && payload?.[0]?.payload
                ? <Reading point={payload[0].payload} federated={federated} /> : null} />
              {key === "price" && <Area type="monotone" dataKey="price" fill={series.price} fillOpacity={.1}
                stroke={series.price} strokeWidth={2} dot={false} />}
              {key === "sentiment" && <Line name={MODEL_LABELS.newsSentiment.badge} type="monotone"
                dataKey="sentiment" stroke={series.finbert} strokeWidth={2} connectNulls dot={{ r: 2 }} />}
              {key === "sentiment" && federated && <Line name={MODEL_LABELS.uc2Sentiment.badge}
                type="monotone" dataKey="sentimentFl" stroke={series.fl} strokeWidth={2}
                strokeDasharray="4 3" connectNulls dot={false} />}
              {key === "volume" && <Bar dataKey="volume" fill={series.news} radius={[2, 2, 0, 0]}
                maxBarSize={10} isAnimationActive={false} />}
            </ComposedChart>
          </ResponsiveContainer>
        </section>
      ))}
    </div>
  );
}
