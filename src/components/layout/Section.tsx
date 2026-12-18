import { ReactNode } from "react";
import { AlertTriangle, Inbox } from "lucide-react";
import { CardGradient } from "@/components/ui/card-gradient";
import { cn } from "@/lib/utils";

interface SectionHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  badges?: ReactNode;
  aside?: ReactNode;
  className?: string;
}

/** One header style for every dashboard card. */
export function SectionHeader({ title, description, badges, aside, className }: SectionHeaderProps) {
  return (
    <div className={cn("mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between", className)}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold tracking-tight text-slate-50">{title}</h3>
          {badges}
        </div>
        {description && <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-400">{description}</p>}
      </div>
      {aside && <div className="flex shrink-0 items-center gap-2">{aside}</div>}
    </div>
  );
}

/** Shimmer placeholder shaped like a card with a header and rows. */
export function CardSkeleton({ rows = 4, chart = false, className }: { rows?: number; chart?: boolean; className?: string }) {
  return (
    <CardGradient className={className}>
      <div className="mb-5 space-y-2" aria-busy="true" aria-label="Loading">
        <div className="h-4 w-48 animate-pulse rounded bg-slate-700/60" />
        <div className="h-3 w-80 max-w-full animate-pulse rounded bg-slate-800" />
      </div>
      {chart ? (
        <div className="h-[320px] animate-pulse rounded-lg bg-slate-800/50" />
      ) : (
        <div className="space-y-3">
          {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="h-9 animate-pulse rounded-md bg-slate-800/50" style={{ opacity: 1 - i * 0.1 }} />
          ))}
        </div>
      )}
    </CardGradient>
  );
}

interface EmptyStateProps {
  retry?: () => unknown;
  title: string;
  detail?: ReactNode;
  tone?: "neutral" | "error";
  className?: string;
}

export function EmptyState({ retry, title, detail, tone = "neutral", className }: EmptyStateProps) {
  const Icon = tone === "error" ? AlertTriangle : Inbox;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-6 py-12 text-center",
        tone === "error" ? "border-red-900/60 text-red-300" : "border-slate-800 text-slate-400",
        className
      )}
    >
      <Icon className="h-5 w-5 opacity-70" />
      <p className="text-sm font-medium">{title}</p>
      {detail && <p className="max-w-md text-xs">
        {tone !== "error" || !retry ? detail : /still loading/i.test(String(detail))
          ? "Data is still loading. Please try again in a minute."
          : "This request could not finish. Please try again."}
      </p>}
      {retry && <button className="rounded-md bg-[var(--brand)] px-3 py-2 text-sm text-white"
        onClick={() => retry()}>Retry</button>}
    </div>
  );
}
