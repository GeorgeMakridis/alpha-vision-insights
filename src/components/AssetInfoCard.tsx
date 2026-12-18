import { money } from "@/constants/chartTheme";
import { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { apiService } from "@/services/api";
import { CardGradient } from "@/components/ui/card-gradient";
import { EmptyState } from "@/components/layout/Section";
import { cn } from "@/lib/utils";

interface AssetInfoCardProps {
  ticker: string;
  /** Stock picker rendered in the card header */
  selector?: ReactNode;
}

/** Format USD market cap for display; missing/zero shows as N/A. */
function formatMarketCap(cap: number): string {
  if (cap == null || Number.isNaN(cap) || cap <= 0) return "N/A";
  if (cap >= 1e12) return `$${(cap / 1e12).toFixed(2)}T`;
  if (cap >= 1e9) return `$${(cap / 1e9).toFixed(2)}B`;
  if (cap >= 1e6) return `$${(cap / 1e6).toFixed(2)}M`;
  return `$${cap.toFixed(0)}`;
}

function Stat({ label, value, tone, hint }: { label: string; value: string; tone?: "pos" | "neg"; hint?: string }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/50 px-4 py-3" title={hint}>
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{label}</p>
      <p
        className={cn(
          "mt-1 text-lg font-semibold tabular-nums",
          tone === "pos" ? "text-emerald-400" : tone === "neg" ? "text-red-400" : "text-slate-100"
        )}
      >
        {value}
      </p>
    </div>
  );
}

export default function AssetInfoCard({ ticker, selector }: AssetInfoCardProps) {
  const stocksQ = useQuery({ queryKey: ["stocks"], queryFn: () => apiService.getStocks() });
  const historyQ = useQuery({
    queryKey: ["stock-price-history", ticker, 30],
    queryFn: () => apiService.getStockPriceHistory(ticker, 30),
    enabled: !!ticker,
  });
  const metricsQ = useQuery({
    queryKey: ["stock-metrics", ticker],
    queryFn: () => apiService.getStockMetrics(ticker),
    enabled: !!ticker,
  });

  const loading = stocksQ.isLoading || historyQ.isLoading || metricsQ.isLoading;
  const error = stocksQ.error || historyQ.error || metricsQ.error;
  const stock = stocksQ.data?.stocks.find((s) => s.ticker === ticker);

  const history = historyQ.data?.priceHistory || [];
  let change = 0;
  let changePct = 0;
  let asOf = "";
  if (history.length >= 2) {
    const last = history[history.length - 1];
    const prev = history[history.length - 2];
    change = last.price - prev.price;
    changePct = (change / prev.price) * 100;
    asOf = String(last.date ?? "").slice(0, 10);
  }
  const up = change >= 0;
  const m = metricsQ.data?.metrics;

  return (
    <CardGradient>
      <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">
        <div className="min-w-0">
          {loading ? (
            <div className="space-y-2">
              <div className="h-7 w-40 animate-pulse rounded bg-slate-700/60" />
              <div className="h-4 w-56 animate-pulse rounded bg-slate-800" />
            </div>
          ) : stock ? (
            <>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="text-2xl font-semibold tracking-tight text-slate-50">{stock.ticker}</h2>
                <span className="text-slate-300">{stock.name}</span>
                <span className="rounded-full border border-slate-700 px-2 py-0.5 text-[11px] text-slate-400">
                  {stock.sector}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-baseline gap-3">
                <span className="text-3xl font-semibold tabular-nums text-slate-50">{money.format(stock.price)}</span>
                <span
                  className={cn(
                    "flex items-center gap-0.5 text-sm font-medium tabular-nums",
                    up ? "text-emerald-400" : "text-red-400"
                  )}
                >
                  {up ? <ArrowUpRight className="h-4 w-4" /> : <ArrowDownRight className="h-4 w-4" />}
                  {up ? "+" : "−"}${Math.abs(change).toFixed(2)} ({up ? "+" : "−"}
                  {Math.abs(changePct).toFixed(1)}%)
                </span>
                {asOf && <span className="text-xs text-slate-400">close {asOf}</span>}
              </div>
            </>
          ) : null}
        </div>
        {selector && <div className="md:pt-1">{selector}</div>}
      </div>

      {error ? (
        <EmptyState retry={() => [stocksQ, historyQ, metricsQ].filter(q => q.isError).forEach(q => q.refetch())} tone="error" title="Stock data could not be loaded" detail={(error as Error).message} className="mt-5 py-6" />
      ) : (
        <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-5">
          {loading ? (
            Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-[68px] animate-pulse rounded-lg bg-slate-800/50" />
            ))
          ) : (
            <>
              <Stat label="Market cap" value={formatMarketCap(stock?.marketCap ?? 0)} />
              <Stat
                label="Sharpe ratio"
                value={m?.sharpeRatio ? m.sharpeRatio.toFixed(2) : "N/A"}
                hint="Annualised, full price history"
              />
              <Stat
                label="Volatility"
                value={m?.volatility ? `${m.volatility.toFixed(1)}%` : "N/A"}
                hint="Annualised standard deviation of daily returns, full history"
              />
              <Stat
                label="Return (ann.)"
                value={m?.returns ? `${m.returns > 0 ? "+" : ""}${m.returns.toFixed(1)}%` : "N/A"}
                tone={m?.returns ? (m.returns > 0 ? "pos" : "neg") : undefined}
                hint="Annualised return, full price history"
              />
              <Stat
                label="Max drawdown"
                value={m?.maxDrawdown ? `${m.maxDrawdown.toFixed(1)}%` : "N/A"}
                tone="neg"
                hint="Largest peak-to-trough fall over the full price history (since 2000)"
              />
            </>
          )}
        </div>
      )}
      <p className="mt-3 text-[11px] text-slate-400">Metrics use the full daily price history since 2000.</p>
    </CardGradient>
  );
}
