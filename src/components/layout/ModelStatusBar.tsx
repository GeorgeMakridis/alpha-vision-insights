import { useQuery } from "@tanstack/react-query";
import { apiService, DataMeta } from "@/services/api";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type Status = "online" | "offline" | "pending";

interface ServiceItem {
  name: string;
  status: Status;
  detail: string;
  asOf?: string | null;
}

function services(meta: DataMeta): ServiceItem[] {
  const check = meta.uc2_sentiment_check?.status;
  const withheld = !!check && !["ok", "offline", "disabled"].includes(check);
  return [
    {
      name: "FinBERT sentiment",
      status: "online",
      detail: "Scores every headline when news is ingested.",
      asOf: meta.news_as_of,
    },
    {
      name: withheld ? "FL-BCPNN under review" : "FL-BCPNN sentiment",
      status: meta.uc2_sentiment_available ? "online" : "offline",
      detail: withheld ? "Federated scores failed the model check. Only FinBERT is shown." : meta.uc2_sentiment_available
        ? "Federated BCPNN sentiment (EXTRA-BRAIN UC2) adds a second line to the sentiment chart."
        : meta.uc2_sentiment_configured
          ? "Configured but not reachable. The federated model needs its GPU service running."
          : "Not connected. The federated BCPNN model runs on an NVIDIA GPU service; set UC2_SENTIMENT_URL to enable it.",
    },
    {
      name: "DeepVaR",
      status: meta.deepvar_available ? "online" : "offline",
      detail: "DeepAR neural forecaster, retrained on new prices.",
      asOf: meta.deepvar_as_of,
    },
    {
      name: "BCPNN VaR",
      status: meta.bcpnn_var_available ? "online" : meta.bcpnn_var_configured ? "pending" : "offline",
      detail: meta.bcpnn_var_available
        ? `EXTRA-BRAIN UC2 BCPNN Value-at-Risk model, updated nightly (${meta.bcpnn_var_tickers ?? 0} stocks).`
        : meta.bcpnn_var_configured
          ? "Connected; the daily line is still being computed."
          : "Not connected. Set BCPNN_VAR_API_URL to enable it.",
      asOf: meta.bcpnn_var_as_of,
    },
    {
      name: "Word-level XAI",
      status: meta.xai_api_configured && meta.xai_provider === "external" ? "online" : "offline",
      detail: "LIME explanations of FinBERT from the EXTRA-BRAIN XAI service, on demand.",
    },
    {
      name: "Intrinsic XAI",
      status: meta.bxai_available ? "online" : "offline",
      detail: meta.bxai_available
        ? "BCPNN-native explanation of a VaR window."
        : "Not running. Start the extra-brain-intrinsic service to enable it.",
    },
  ];
}

const DOT: Record<Status, string> = {
  online: "bg-emerald-400 shadow-[0_0_6px] shadow-emerald-400/60",
  pending: "bg-amber-400 animate-pulse",
  offline: "bg-slate-600",
};

const LABEL: Record<Status, string> = { online: "Online", pending: "Updating", offline: "Offline" };

export default function ModelStatusBar() {
  const { data: meta } = useQuery({
    queryKey: ["meta"],
    queryFn: () => apiService.getMeta(),
    staleTime: 60_000,
    refetchInterval: 120_000,
    retry: 1,
  });
  if (!meta) return null;

  return (
    <div className="border-b border-slate-800/80 bg-slate-950/40">
      <TooltipProvider delayDuration={150}>
        <div className="container mx-auto flex max-w-7xl items-center gap-x-5 gap-y-2 overflow-x-auto whitespace-nowrap px-4 py-2.5 text-xs [scrollbar-width:none] md:flex-wrap md:overflow-visible">
          <span className="shrink-0 font-medium uppercase tracking-wider text-slate-500">Models</span>
          {services(meta).map((s) => (
            <Tooltip key={s.name}>
              <TooltipTrigger asChild>
                <span
                  className={cn(
                    "flex shrink-0 cursor-help items-center gap-1.5",
                    s.status === "offline" ? "text-slate-500" : "text-slate-300"
                  )}
                >
                  <span className={cn("h-1.5 w-1.5 rounded-full", DOT[s.status])} />
                  {s.name}
                </span>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="max-w-xs text-xs">
                <p className="font-medium">
                  {s.name} · {LABEL[s.status]}
                </p>
                <p className="mt-1 text-muted-foreground">{s.detail}</p>
                {s.asOf && <p className="mt-1 text-muted-foreground">Data as of {s.asOf}</p>}
              </TooltipContent>
            </Tooltip>
          ))}
          {meta.prices_behind && (
            <span className="text-amber-300">Prices through {meta.prices_as_of} · Awaiting {meta.expected_close} close</span>
          )}
          <span className="ml-auto hidden text-slate-500 md:inline">
            Prices {meta.prices_as_of ?? "—"} · News {meta.news_as_of ?? "—"}
          </span>
        </div>
      </TooltipProvider>
    </div>
  );
}
