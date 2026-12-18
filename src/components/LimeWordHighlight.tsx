import { MODEL_LABELS } from "@/constants/modelLabels";
import { Fragment, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Brain, CalendarDays, ExternalLink, Loader2, Newspaper, RotateCw } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { LimeAnalysis, LimeWord, NewsItem, SentimentClass } from "@/services/api";
import { SentimentPill } from "@/components/SentimentPill";

interface XaiExplanationDialogProps {
  article: NewsItem | null;
  analysis: LimeAnalysis | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRetry: () => void;
}

/** Colour scheme depends on which FinBERT class the LIME weights explain. */
function scheme(cls: SentimentClass | null | undefined) {
  if (cls === "neutral") {
    return {
      value: (w: LimeWord) => w.weight ?? 0,
      pos: { label: "Toward neutral", rgb: "var(--neutral)" },
      neg: { label: "Away from neutral", rgb: "var(--away)" },
      caption:
        "FinBERT read this text as neutral. Grey words support a neutral reading. Amber words weaken it.",
    };
  }
  return {
    value: (w: LimeWord) => w.limeValue,
    pos: { label: "+ Positive", rgb: "var(--positive)" },
    neg: { label: "− Negative", rgb: "var(--negative)" },
    caption:
      cls === "negative"
        ? "FinBERT read this text as negative. Red words drive the bearish reading; green words push against it."
        : "FinBERT read this text as positive. Green words drive the bullish reading; red words push against it.",
  };
}

function useElapsed(active: boolean) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!active) return;
    setSeconds(0);
    const started = Date.now();
    const id = window.setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return seconds;
}

/** Minimal Markdown for the AI summary: ### headings, **bold**, - bullets. */
function SummaryMarkdown({ text }: { text: string }) {
  const bold = (line: string) =>
    line.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
      part.startsWith("**") && part.endsWith("**") ? (
        <strong key={i} className="font-semibold text-slate-100">
          {part.slice(2, -2)}
        </strong>
      ) : (
        <Fragment key={i}>{part}</Fragment>
      )
    );
  return (
    <div className="space-y-2 text-sm leading-relaxed text-slate-300">
      {text.split("\n").map((raw, i) => {
        const line = raw.trim();
        if (!line) return null;
        if (line.startsWith("#")) {
          return (
            <h5 key={i} className="pt-2 text-xs font-semibold uppercase tracking-wide text-slate-400 first:pt-0">
              {line.replace(/^#+\s*/, "").replace(/^\d+\.\s*/, "")}
            </h5>
          );
        }
        if (/^[-*•]\s/.test(line)) {
          return (
            <p key={i} className="flex gap-2 pl-1">
              <span className="text-slate-400">•</span>
              <span>{bold(line.replace(/^[-*•]\s/, ""))}</span>
            </p>
          );
        }
        return <p key={i}>{bold(line)}</p>;
      })}
    </div>
  );
}

export default function XaiExplanationDialog({
  article,
  analysis,
  loading,
  error,
  onClose,
  onRetry,
}: XaiExplanationDialogProps) {
  const open = article !== null;
  const elapsed = useElapsed(loading);
  const cls = analysis?.explainedClass ?? null;
  const s = scheme(cls);

  const words = useMemo(() => {
    const list = [...(analysis?.limeWords ?? [])];
    return list.sort((a, b) => Math.abs(s.value(b)) - Math.abs(s.value(a)));
  }, [analysis, s]);
  const maxAbs = Math.max(1e-9, ...words.map((w) => Math.abs(s.value(w))));
  const byToken = useMemo(() => {
    const m = new Map<string, LimeWord>();
    words.forEach((w) => m.set(w.word.toLowerCase(), w));
    return m;
  }, [words]);

  const tint = (w: LimeWord, alphaMax = 0.35) => {
    const v = s.value(w);
    const a = 0.12 + (Math.abs(v) / maxAbs) * (alphaMax - 0.12);
    return `rgba(${v >= 0 ? s.pos.rgb : s.neg.rgb}, ${a.toFixed(2)})`;
  };

  const renderText = (text: string) =>
    text.split(/(\w+)/).map((part, i) => {
      const w = /\w/.test(part) ? byToken.get(part.toLowerCase()) : undefined;
      if (!w) return <Fragment key={i}>{part}</Fragment>;
      const v = s.value(w);
      return (
        <mark
          key={i}
          className="rounded px-0.5 text-slate-50"
          style={{ backgroundColor: tint(w), fontWeight: Math.abs(v) / maxAbs > 0.5 ? 600 : 400 }}
          title={`${v >= 0 ? s.pos.label : s.neg.label}: ${v >= 0 ? "+" : ""}${v.toFixed(3)}`}
        >
          {part}
        </mark>
      );
    });

  const body = analysis
    ? analysis.content && analysis.content !== analysis.title
      ? analysis.content
      : ""
    : "";

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-4xl max-h-[90vh] overflow-y-auto border-slate-800 bg-slate-950 p-0 text-slate-200">
        <DialogHeader className="space-y-3 border-b border-slate-800 px-6 pb-4 pt-6 text-left">
          <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wider text-violet-300">
            <Brain className="h-3.5 w-3.5" />
            Sentiment explanation · LIME on FinBERT
          </div>
          <DialogTitle className="pr-8 text-lg font-semibold leading-snug text-slate-50">
            {article?.title}
          </DialogTitle>
          <DialogDescription asChild>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-400">
              {article?.source && (
                <span className="flex items-center gap-1">
                  <Newspaper className="h-3 w-3" /> {article.source}
                </span>
              )}
              {article?.date && (
                <span className="flex items-center gap-1">
                  <CalendarDays className="h-3 w-3" /> {article.date}
                </span>
              )}
              {article && <SentimentPill value={article.sentiment} label={MODEL_LABELS.newsSentiment.badge} />}
              {cls && (
                <span className="rounded-full border border-slate-700 px-2 py-0.5 text-slate-300">
                  Explained class: <span className="font-medium capitalize text-slate-100">{cls}</span>
                </span>
              )}
              {article?.url && (
                <a
                  href={article.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 text-slate-400 hover:text-violet-300"
                >
                  Source article <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6 px-6 pb-6 pt-5">
          {loading && (
            <div className="space-y-4" aria-live="polite">
              <div className="flex items-start gap-3 rounded-lg border border-slate-800 bg-slate-900/60 p-4">
                <Loader2 className="mt-0.5 h-5 w-5 animate-spin text-violet-400" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-slate-100">Computing explanation… {elapsed}s</p>
                  <p className="text-xs text-slate-400">
                    LIME re-scores ~120 reworded copies of the text with FinBERT to see which words move the
                    prediction. This usually takes 30–60 seconds.
                  </p>
                </div>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {[0, 1].map((k) => (
                  <div key={k} className="space-y-2 rounded-lg border border-slate-800 p-4">
                    {[90, 75, 82, 60, 70].map((w, j) => (
                      <div key={j} className="h-3 animate-pulse rounded bg-slate-800" style={{ width: `${w}%` }} />
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          {!loading && error && (
            <div role="alert" className="flex flex-wrap items-start justify-between gap-4 rounded-lg border border-red-900/60 bg-red-950/30 p-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 text-red-400" />
                <div>
                  <p className="text-sm font-medium text-red-200">The explanation could not be computed</p>
                  <p className="mt-1 text-xs text-red-300/80">{error}</p>
                </div>
              </div>
              <Button size="sm" variant="outline" onClick={onRetry} className="shrink-0 border-red-800 bg-transparent">
                <RotateCw className="mr-1.5 h-3.5 w-3.5" /> Retry
              </Button>
            </div>
          )}

          {!loading && !error && analysis && (
            <>
              <p className="text-sm leading-relaxed text-slate-300">
                LIME changes a few words at a time and estimates how each one affects FinBERT’s prediction. {s.caption}
              </p>

              <div className="grid gap-6 lg:grid-cols-5">
                <section className="lg:col-span-3">
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    Text with word attributions
                  </h4>
                  <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-4 text-sm leading-7 text-slate-300">
                    <p className="font-medium text-slate-100">{renderText(analysis.title)}</p>
                    {body && <p className="mt-2">{renderText(body)}</p>}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-400">
                    <span className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: `rgb(${s.pos.rgb})` }} />
                      {s.pos.label}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: `rgb(${s.neg.rgb})` }} />
                      {s.neg.label}
                    </span>
                    <span>Stronger colour = larger effect</span>
                  </div>
                </section>

                <section className="lg:col-span-2">
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    Strongest words
                  </h4>
                  <ul className="space-y-1.5">
                    {words.slice(0, 10).map((w) => {
                      const v = s.value(w);
                      const pct = (Math.abs(v) / maxAbs) * 50;
                      return (
                        <li key={w.word} className="grid grid-cols-[6.5rem_1fr_3.5rem] items-center gap-2 text-xs">
                          <span className="truncate font-medium text-slate-200" title={w.word}>
                            {w.word}
                          </span>
                          <span className="relative h-2 rounded-full bg-slate-800">
                            <span className="absolute left-1/2 top-[-2px] h-3 w-px bg-slate-600" />
                            <span
                              className="absolute top-0 h-2 rounded-full"
                              style={{
                                backgroundColor: `rgb(${v >= 0 ? s.pos.rgb : s.neg.rgb})`,
                                width: `${pct}%`,
                                left: v >= 0 ? "50%" : `${50 - pct}%`,
                              }}
                            />
                          </span>
                          <span className="text-right tabular-nums text-slate-400">
                            {v >= 0 ? "+" : ""}
                            {v.toFixed(3)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              </div>

              {analysis.aiInsights && (
                <section className="rounded-lg border border-slate-800 bg-slate-900/40 p-4">
                  <h4 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    AI summary
                    <span className="rounded-full border border-slate-700 px-1.5 py-px text-[10px] normal-case tracking-normal text-slate-400">
                      generated from the attributions above
                    </span>
                  </h4>
                  <SummaryMarkdown text={analysis.aiInsights} />
                </section>
              )}

              <p className="text-[11px] leading-relaxed text-slate-400">
                LIME gives a local approximation of how FinBERT behaves on this text. It explains the model's
                reading, not the company's prospects, and is not investment advice.
              </p>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
