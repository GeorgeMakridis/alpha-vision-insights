import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronDown, Info } from "lucide-react";
import { apiService } from "@/services/api";
import { backtest, hasForecast, type Confidence, type Model } from "@/lib/backtest";
import { CardGradient } from "./ui/card-gradient";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";
import { CardSkeleton, EmptyState, SectionHeader } from "@/components/layout/Section";
import { MODEL_LABELS, type ModelLabelKey } from "@/constants/modelLabels";
import { series } from "@/constants/chartTheme";
import { cn } from "@/lib/utils";

const MODELS: { type: Model; name: string; label: ModelLabelKey }[] = [
  { type: "parametric", name: "Parametric", label: "parametricVaR" },
  { type: "monteCarlo", name: "Monte Carlo", label: "monteCarloVaR" },
  { type: "deep", name: "DeepVaR", label: "deepVaR" },
  { type: "blnn", name: "BCPNN VaR", label: "blnnVaR" },
];

const descriptions = [
  ["Days tested", "Trading days with both a forecast and an observed return."],
  ["Breaches", "Count and share of returns below the forecast threshold."],
  ["Expected", "Days tested multiplied by the target breach rate."],
  ["Kupiec coverage", "Does the breach frequency differ from the target in either direction?"],
  ["Kupiec LR", "Likelihood ratio statistic. A larger value indicates a larger departure from the target."],
  ["Kupiec p-value", "Below 0.05, the observed frequency is significantly different from the target."],
  ["Independence", "Christoffersen test for dependence between consecutive breach outcomes. Gaps break the sequence."],
  ["Pinball loss", "Mean quantile loss in percentage points. Lower is better on identical dates at the same confidence."],
  ["Avg excess loss", "Average distance below the threshold on breach days, in percentage points."],
];

function pValue(value: number) {
  return value < .001 ? "<0.001" : Math.abs(value - .05) < .0005 ? value.toPrecision(5) : value.toFixed(3);
}

function Hint({ label, text }: { label: string; text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger className="cursor-help rounded underline decoration-slate-500 decoration-dotted underline-offset-4">
        {label}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-xs">{text}</TooltipContent>
    </Tooltip>
  );
}

function Metrics({ stats }: { stats: NonNullable<ReturnType<typeof backtest>> }) {
  const { kupiec, independence } = stats;
  const values = [
    stats.n,
    <span key="rate">{stats.hits} <span className="text-slate-400">({stats.rate.toFixed(1)}%)</span></span>,
    stats.expected.toFixed(2).replace(/0$/, ""),
    <span key="coverage" className={cn("inline-block rounded-md border px-2 py-1 text-xs font-medium",
      kupiec.status === "Consistent" ? "border-emerald-800 bg-emerald-950/50 text-emerald-300" :
      kupiec.status === "Overly conservative" ? "border-amber-800 bg-amber-950/50 text-amber-200" :
        "border-red-800 bg-red-950/50 text-red-300")}>{kupiec.status}</span>,
    kupiec.lr.toFixed(2),
    pValue(kupiec.pValue),
    independence ? <span key="ind" className={independence.pValue < .05 ? "text-amber-200" : "text-slate-200"}>
      {independence.status}<span className="block text-xs text-slate-400">p {pValue(independence.pValue)}</span>
    </span> : <span key="na" className="text-xs text-slate-400">Insufficient data</span>,
    stats.pinball.toFixed(4),
    stats.excess == null ? "—" : stats.excess.toFixed(2),
  ];
  return values.map((value, i) => (
    <td key={descriptions[i][0]} className="flex items-center justify-between gap-2 py-1 text-right lg:table-cell lg:px-2 lg:py-3">
      <span className="text-left text-xs text-slate-400 lg:hidden">
        <Hint label={descriptions[i][0]} text={descriptions[i][1]} />
      </span>
      {value}
    </td>
  ));
}

export default function VaRSummaryStatistics({ ticker, days }: { ticker: string; days?: number }) {
  const [confidence, setConfidence] = useState<Confidence>(95);
  const [shared, setShared] = useState(false);
  const rollingWindow = 252;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["var-timeseries", ticker, days, rollingWindow],
    queryFn: () => apiService.getVarTimeSeries(ticker, days, rollingWindow),
    enabled: !!ticker,
  });
  if (isLoading) return <CardSkeleton rows={6} />;
  if (error) return <CardGradient><EmptyState tone="error" title="Backtest could not be loaded"
    detail={(error as Error).message} retry={refetch} /></CardGradient>;
  const rows = data?.timeseries ?? [];
  if (!rows.length) return <CardGradient><EmptyState title={`No backtest data for ${ticker}`} /></CardGradient>;

  const available = MODELS.filter(m => rows.some(row => hasForecast(row, m.type, confidence)));
  const mask = rows.map(row => available.length > 0 && available.every(m => hasForecast(row, m.type, confidence)));
  const commonDays = mask.filter(Boolean).length;
  const models = MODELS.map(m => ({ ...m, stats: backtest(rows, m.type, confidence, shared ? mask : undefined) }));
  const limited = models.filter(m => m.stats && m.stats.expected < 5);
  const target = 100 - confidence;
  const deep = models.find(m => m.type === "deep")?.stats;
  const flat = deep && deep.longest >= Math.min(20, Math.max(5, deep.n));

  return (
    <CardGradient>
      <SectionHeader title="Backtest" badges={<span className="text-xs text-slate-400">{ticker} · {rows.length} trading days</span>}
        description={`At ${confidence}% VaR, about ${target} in 100 returns should fall below the forecast. Too few breaches can mean risk is overstated.`}
        aside={<div role="group" aria-label="VaR confidence" className="flex rounded-lg border border-slate-700 bg-slate-950/60 p-1">
          {([95, 99] as const).map(level => (
            <button type="button" key={level} aria-pressed={confidence === level} onClick={() => setConfidence(level)}
              className="rounded-md px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 aria-pressed:bg-blue-800 aria-pressed:text-white">
              {level}% VaR
            </button>
          ))}
        </div>} />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300">
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)} />
          Compare on shared dates only ({commonDays} days)
        </label>
        <span className="text-slate-400">{rows[0].date} – {rows[rows.length - 1].date}</span>
      </div>
      {limited.length > 0 && (
        <div role="note" className="mb-3 flex items-start gap-2 rounded-lg border border-amber-800/60 bg-amber-950/30 p-3 text-xs leading-relaxed text-amber-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span><strong>Small sample.</strong> Fewer than five breaches are expected for {limited.length === available.length ?
            "each tested model" : limited.map(m => m.name).join(", ")}. Approximate p-values can be unreliable. Try a longer period.</span>
        </div>
      )}
      <TooltipProvider delayDuration={150}>
        {shared && !commonDays ? <EmptyState title="No shared forecast dates" detail="Turn off shared dates or select a longer period." /> :
          <div className="overflow-x-auto">
            <table aria-label={`Backtest at ${confidence}% VaR`} className="block w-full text-sm text-slate-200 tabular-nums lg:table lg:text-xs xl:text-sm">
              <thead className="hidden text-right text-xs font-medium text-slate-400 lg:table-header-group">
                <tr className="border-y border-slate-700">
                  <th scope="col" className="py-3 text-left">Model</th>
                  {descriptions.map(([label, hint]) => <th scope="col" key={label} className="px-2 py-3 font-medium">
                    <Hint label={label} text={hint} />
                  </th>)}
                </tr>
              </thead>
              <tbody className="grid gap-3 sm:grid-cols-2 lg:table-row-group">
                {models.map(m => (
                  <tr key={m.type} className="block rounded-lg border border-slate-700 p-3 lg:table-row lg:border-x-0 lg:border-t-0 lg:border-slate-800">
                    <th scope="row" className="mb-2 block text-left font-medium lg:table-cell lg:py-3">
                      <span className="flex items-center gap-2">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: series[`${m.type}VaR${confidence}`] }} />
                        <Hint label={m.name} text={MODEL_LABELS[m.label].tooltip} />
                      </span>
                    </th>
                    {m.stats ? <Metrics stats={m.stats} /> :
                      <td colSpan={descriptions.length} className="block py-3 text-xs text-slate-400 lg:table-cell">No forecasts in this period</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>}
      </TooltipProvider>
      {!shared && deep && deep.n < rows.length && <p role="note" className="mt-3 text-xs leading-relaxed text-slate-300">
        <strong>DeepVaR coverage.</strong> {deep.n} of {rows.length} days have a usable forecast.
        Days without a forecast and known duplicate historical predictions are excluded.
      </p>}
      {flat && <p className="mt-3 text-xs text-amber-200">DeepVaR used the same threshold for {deep.longest} consecutive trading days. Check forecast history before interpreting its results.</p>}
      <p className="mt-3 text-xs leading-relaxed text-slate-400">
        Lower pinball loss is better on the same dates. Pinball and excess loss are in percentage points.
        {!shared && commonDays < rows.length && " Forecast coverage differs. Select shared dates for a direct comparison."}
      </p>
      <details className="mt-3 rounded-lg bg-slate-950/40 text-xs leading-relaxed text-slate-300">
        <summary className="flex cursor-pointer items-center gap-2 p-3 font-medium">
          <Info className="h-4 w-4 text-blue-300" />How to read the tests<ChevronDown className="ml-auto h-4 w-4" />
        </summary>
        <div className="space-y-2 px-3 pb-3">
          <p><strong>Kupiec coverage.</strong> A p-value below 0.05 signals too few breaches (overly conservative) or too many (risk underestimated). Consistent means the test did not detect a difference. It does not prove calibration.</p>
          <p><strong>Christoffersen independence.</strong> The test compares breach probabilities after a breach and after a non-breach. A p-value below 0.05 signals clustering or dispersion. Gaps break the sequence. Without enough transitions the test is unavailable.</p>
          <p><strong>Pinball loss.</strong> This penalises both unnecessarily low thresholds and unexpectedly large losses. Average excess loss measures only the shortfall on breach days.</p>
          <p>Statistical models use a {rollingWindow}-day rolling window. Only available forecasts count. Shared dates include models with at least one forecast in this period.</p>
        </div>
      </details>
      <p className="mt-3 text-xs text-slate-400">Model-based estimates only — not investment advice.</p>
    </CardGradient>
  );
}
