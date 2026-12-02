import { cn } from "@/lib/utils";

export type SentimentTone = "positive" | "negative" | "neutral";

/** FinBERT scores: + = positive, − = negative, exactly 0 = classified neutral. */
export function sentimentTone(value: number | null | undefined, threshold = 0.05): SentimentTone {
  const v = Number(value ?? 0);
  if (v > threshold) return "positive";
  if (v < -threshold) return "negative";
  return "neutral";
}

const STYLES: Record<SentimentTone, string> = {
  positive: "border-emerald-800/70 bg-emerald-950/40 text-emerald-300",
  negative: "border-red-800/70 bg-red-950/40 text-red-300",
  neutral: "border-slate-700 bg-slate-800/50 text-slate-300",
};

const LABELS: Record<SentimentTone, string> = {
  positive: "Positive",
  negative: "Negative",
  neutral: "Neutral",
};

interface SentimentPillProps {
  value: number | null | undefined;
  label?: string;
  className?: string;
}

export function SentimentPill({ value, label, className }: SentimentPillProps) {
  const tone = sentimentTone(value);
  const v = Number(value ?? 0);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium",
        STYLES[tone],
        className
      )}
      title={`FinBERT score ${v >= 0 ? "+" : ""}${v.toFixed(3)} (−1 bearish … +1 bullish; 0 = classified neutral)`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {label ? `${label} · ` : ""}
      {LABELS[tone]}
      {tone !== "neutral" && <span className="tabular-nums opacity-75">{v.toFixed(2)}</span>}
    </span>
  );
}
