import { cn } from "@/lib/utils";

export type SentimentTone = "positive" | "negative" | "neutral";

/** FinBERT scores: + = positive, − = negative, exactly 0 = classified neutral. */
export function sentimentTone(value: number | null | undefined, threshold = 0.05): SentimentTone {
  const v = Number(value ?? 0);
  if (v > threshold) return "positive";
  if (v < -threshold) return "negative";
  return "neutral";
}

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
  if (value == null || !Number.isFinite(value)) return <span>Score unavailable</span>;
  const tone = sentimentTone(value);
  const v = Number(value ?? 0);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium",
        `sentiment-pill tone-${tone}`,
        className
      )}
      title={`${label ?? "Sentiment"} score ${v >= 0 ? "+" : ""}${v.toFixed(3)} (−1 bearish … +1 bullish; 0 = classified neutral)`}
    >
      <span className="h-1.5 w-1.5 rounded-full tone-dot" />
      {label ? `${label} · ` : ""}
      {LABELS[tone]}
      <span className="tabular-nums">{v > 0 ? "+" : ""}{v.toFixed(3)}</span>
    </span>
  );
}
