import { Fragment } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiService } from "@/services/api";
import { CardGradient } from "./ui/card-gradient";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./ui/table";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";
import { CardSkeleton, EmptyState, SectionHeader } from "@/components/layout/Section";
import { MODEL_LABELS, type ModelLabelKey } from "@/constants/modelLabels";
import { cn } from "@/lib/utils";

interface VaRSummaryStatisticsProps {
  ticker: string;
  days?: number;
}

interface Stats {
  totalTests: number;
  violations: number;
  violationPercent: number;
  expectedViolations: number;
  lrStatistic: number;
  kupiecPass: boolean;
  avgExcessLoss: number | null;
}

type VarType = "parametric" | "monteCarlo" | "deep" | "blnn";

const MODELS: { type: VarType; name: string; label: ModelLabelKey; modelLine: boolean }[] = [
  { type: "parametric", name: "Parametric", label: "parametricVaR", modelLine: false },
  { type: "monteCarlo", name: "Monte Carlo", label: "monteCarloVaR", modelLine: false },
  { type: "deep", name: "DeepVaR", label: "deepVaR", modelLine: true },
  { type: "blnn", name: "BCPNN VaR", label: "blnnVaR", modelLine: true },
];

const KUPIEC_CRITICAL = 3.8415; // chi-square, 1 df, 95%

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function computeStats(timeseries: any[], type: VarType, conf: "95" | "99", modelLine: boolean): Stats | null {
  const varKey = `${type}VaR${conf}`;
  const breachKey = `${type}Breach${conf}`;
  // Model lines (DeepVaR, BCPNN) only test days on which the model produced a forecast.
  const tested = modelLine ? timeseries.filter((d) => Number(d[varKey]) !== 0 && d[varKey] != null) : timeseries;
  if (tested.length === 0) return null;

  const breaches = tested.filter((d) => d[breachKey] === 1);
  const n = tested.length;
  const x = breaches.length;
  const p = conf === "95" ? 0.05 : 0.01;
  const lr =
    x > 0
      ? 2 * (x * Math.log(x / n / p) + (n - x) * Math.log((1 - x / n) / (1 - p)))
      : 2 * n * Math.log(1 / (1 - p));
  const excess = breaches.map((d) => Number(d.actualReturn) - Number(d[varKey]));
  return {
    totalTests: n,
    violations: x,
    violationPercent: (x / n) * 100,
    expectedViolations: n * p,
    lrStatistic: lr,
    kupiecPass: lr < KUPIEC_CRITICAL,
    avgExcessLoss: excess.length ? excess.reduce((a, b) => a + b, 0) / excess.length : null,
  };
}

const ROWS: { key: string; label: string; hint: string; render: (s: Stats) => React.ReactNode }[] = [
  { key: "tests", label: "Days tested", hint: "Trading days in the period with a forecast from this model.", render: (s) => s.totalTests },
  {
    key: "viol",
    label: "Breaches",
    hint: "Days the actual return fell below the VaR line.",
    render: (s) => (
      <>
        {s.violations}
        <span className="ml-1 text-slate-500">({s.violationPercent.toFixed(1)}%)</span>
      </>
    ),
  },
  { key: "exp", label: "Expected breaches", hint: "Days tested × 5% (or 1%).", render: (s) => s.expectedViolations.toFixed(1) },
  {
    key: "lr",
    label: "Kupiec LR",
    hint: `Likelihood-ratio test of the breach rate; below ${KUPIEC_CRITICAL} passes at 95% confidence.`,
    render: (s) => s.lrStatistic.toFixed(2),
  },
  {
    key: "kupiec",
    label: "Kupiec test",
    hint: "Pass = the breach rate is statistically consistent with the VaR level.",
    render: (s) => (
      <span
        className={cn(
          "inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium",
          s.kupiecPass
            ? "border-emerald-800/70 bg-emerald-950/40 text-emerald-300"
            : "border-red-800/70 bg-red-950/40 text-red-300"
        )}
      >
        {s.kupiecPass ? "Pass" : "Fail"}
      </span>
    ),
  },
  {
    key: "excess",
    label: "Avg excess loss",
    hint: "On breach days, how far the actual return fell below the VaR line.",
    render: (s) => (s.avgExcessLoss == null ? <span className="text-slate-600">—</span> : `${s.avgExcessLoss.toFixed(2)}%`),
  },
];

export default function VaRSummaryStatistics({ ticker, days }: VaRSummaryStatisticsProps) {
  const ROLLING_WINDOW = 252;
  const { data, isLoading, error } = useQuery({
    queryKey: ["var-timeseries", ticker, days, ROLLING_WINDOW],
    queryFn: () => apiService.getVarTimeSeries(ticker, days, ROLLING_WINDOW),
    enabled: !!ticker,
  });

  if (isLoading) return <CardSkeleton rows={6} />;
  if (error) {
    return (
      <CardGradient>
        <EmptyState tone="error" title="Backtest could not be loaded" detail={(error as Error).message} />
      </CardGradient>
    );
  }
  const timeseries = data?.timeseries ?? [];
  if (timeseries.length === 0) {
    return (
      <CardGradient>
        <EmptyState title={`No backtest data for ${ticker}`} />
      </CardGradient>
    );
  }

  const columns = (["95", "99"] as const).flatMap((conf) =>
    MODELS.map((m) => ({ ...m, conf, stats: computeStats(timeseries, m.type, conf, m.modelLine) }))
  );

  return (
    <CardGradient>
      <SectionHeader
        title="Backtest"
        description={`How often each model's VaR was breached over the last ${days ?? timeseries.length} trading days, compared with what its confidence level promises. Statistical models use a ${ROLLING_WINDOW}-day rolling window.`}
      />
      <TooltipProvider delayDuration={150}>
        <div className="overflow-x-auto rounded-lg border border-slate-800">
          <Table className="text-sm">
            <TableHeader>
              <TableRow className="border-slate-800 hover:bg-transparent">
                <TableHead rowSpan={2} className="w-44 align-bottom text-xs uppercase tracking-wide text-slate-500">
                  Metric
                </TableHead>
                {(["95", "99"] as const).map((conf) => (
                  <TableHead
                    key={conf}
                    colSpan={MODELS.length}
                    className="h-8 border-l border-slate-800 text-center text-xs font-semibold uppercase tracking-wide text-slate-400"
                  >
                    {conf}% VaR
                  </TableHead>
                ))}
              </TableRow>
              <TableRow className="border-slate-800 hover:bg-transparent">
                {columns.map((c, i) => (
                  <TableHead
                    key={`${c.type}${c.conf}`}
                    className={cn("h-9 text-right text-xs font-medium text-slate-300", i % MODELS.length === 0 && "border-l border-slate-800")}
                  >
                    <Tooltip>
                      <TooltipTrigger className="cursor-help underline decoration-slate-700 decoration-dotted underline-offset-4">
                        {c.name}
                      </TooltipTrigger>
                      <TooltipContent className="max-w-xs text-xs">
                        <p className="font-medium">
                          {c.name} · {MODEL_LABELS[c.label].badge}
                        </p>
                        <p className="mt-1 text-muted-foreground">{MODEL_LABELS[c.label].tooltip}</p>
                      </TooltipContent>
                    </Tooltip>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {ROWS.map((row) => (
                <TableRow key={row.key} className="border-slate-800/70 hover:bg-slate-800/20">
                  <TableCell className="py-2.5 text-xs text-slate-400">
                    <Tooltip>
                      <TooltipTrigger className="cursor-help text-left">{row.label}</TooltipTrigger>
                      <TooltipContent className="max-w-xs text-xs">{row.hint}</TooltipContent>
                    </Tooltip>
                  </TableCell>
                  {columns.map((c, i) => (
                    <TableCell
                      key={`${row.key}-${c.type}${c.conf}`}
                      className={cn(
                        "py-2.5 text-right tabular-nums text-slate-200",
                        i % MODELS.length === 0 && "border-l border-slate-800"
                      )}
                    >
                      {c.stats ? (
                        row.render(c.stats)
                      ) : (
                        <Fragment>
                          {row.key === "tests" ? (
                            <span className="text-[11px] text-slate-600">not available</span>
                          ) : (
                            <span className="text-slate-700">—</span>
                          )}
                        </Fragment>
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </TooltipProvider>
      <p className="mt-3 text-[11px] text-slate-500">
        Model-based estimates only — not investment advice. DeepVaR and BCPNN VaR are tested only on days with a
        forecast.
      </p>
    </CardGradient>
  );
}
