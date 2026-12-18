import { MODEL_LABELS } from "@/constants/modelLabels";
import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Brain, ExternalLink, Loader2, Newspaper } from "lucide-react";
import { apiService, LimeAnalysis, NewsItem } from "@/services/api";
import { CardGradient } from "@/components/ui/card-gradient";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import ModelBadge from "@/components/legal/ModelBadge";
import { SentimentPill } from "@/components/SentimentPill";
import { CardSkeleton, EmptyState, SectionHeader } from "@/components/layout/Section";
import XaiExplanationDialog from "./LimeWordHighlight";

interface AssetNewsHeadlinesProps {
  ticker: string;
  days?: number;
}

function resolveArticleId(article: NewsItem): string {
  if (article.article_id) return article.article_id;
  if (article.url) {
    const lastPart = article.url.split("/").pop();
    if (lastPart) return lastPart.replace(/[^a-zA-Z0-9]/g, "_").substring(0, 50);
  }
  return (article.title + article.date).replace(/[^a-zA-Z0-9]/g, "_").substring(0, 50);
}

export default function AssetNewsHeadlines({ ticker, days = 60 }: AssetNewsHeadlinesProps) {
  const [selected, setSelected] = useState<NewsItem | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<LimeAnalysis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cache = useRef(new Map<string, LimeAnalysis>());
  const latestRequest = useRef(0);

  const { data: meta } = useQuery({ queryKey: ["meta"], queryFn: () => apiService.getMeta() });
  const { data: newsData, isLoading, error: newsError, refetch, isFetching } = useQuery({
    queryKey: ["stock-news", ticker, 10, days],
    queryFn: () => apiService.getStockNews(ticker, 10, days),
    enabled: !!ticker,
  });

  const cutoff = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const newsItems = newsData?.news || [];
  const xaiConfigured = meta?.xai_api_configured === true;

  const explain = async (article: NewsItem) => {
    const id = resolveArticleId(article);
    setSelected(article);
    setError(null);
    const cached = cache.current.get(id);
    if (cached) {
      setAnalysis(cached);
      setPendingId(null);
      return;
    }
    setAnalysis(null);
    setPendingId(id);
    const requestNo = ++latestRequest.current;
    try {
      const result = await apiService.getLimeAnalysis(id, article.url);
      cache.current.set(id, result);
      if (requestNo === latestRequest.current) setAnalysis(result);
    } catch (err) {
      if (requestNo === latestRequest.current) {
        setError(
          err instanceof Error && /data is still loading/i.test(err.message)
            ? "Data is still loading. Please try again in a minute."
            : xaiConfigured
              ? "LIME could not analyse this article. Retry in a moment."
              : "The explanation service is offline. You can still read the source article."
        );
      }
    } finally {
      if (requestNo === latestRequest.current) setPendingId(null);
    }
  };

  const close = () => {
    latestRequest.current++; // ignore any late response
    setSelected(null);
    setAnalysis(null);
    setError(null);
    setPendingId(null);
  };

  const header = (
    <SectionHeader
      title="Recent news"
      badges={
        <>
          <ModelBadge kind="newsSentiment" />
          <ModelBadge kind="lime" />
        </>
      }
      description={`FinBERT scores each headline from −1 to +1. Open “Why this score?” to see which words influenced it.`}
      aside={
        newsItems.length > 0 ? (
          <span className="text-xs text-slate-400">
            {newsItems.length} latest · {days}-day window
          </span>
        ) : undefined
      }
    />
  );

  if (isLoading) return <CardSkeleton rows={6} />;

  if (newsError) {
    return (
      <CardGradient>
        {header}
        <EmptyState tone="error" title="News could not be loaded" detail={/data is still loading/i.test(newsError.message) ? "Data is still loading. Please try again in a minute." : "Check your connection and try again."} />
        <Button disabled={isFetching} onClick={() => refetch()}>{isFetching ? "Loading headlines…" : "Retry"}</Button>
      </CardGradient>
    );
  }

  return (
    <>
      <CardGradient>
        {header}
        {newsItems.length === 0 ? (
          <EmptyState title={`No news since ${cutoff}`} detail={`No headlines were returned for ${ticker} in this period.`} />
        ) : (
          <div className="overflow-hidden rounded-lg border border-slate-800">
            <div className="flex flex-wrap gap-x-5 gap-y-2 bg-slate-900 px-4 py-3 text-xs text-slate-200">
              <span className="tone-positive"><i className="tone-dot" /> Positive above +0.05</span>
              <span className="tone-neutral"><i className="tone-dot" /> Neutral −0.05 to +0.05</span>
              <span className="tone-negative"><i className="tone-dot" /> Negative below −0.05</span>
            </div>
            <Table className="news-list">
              <TableHeader>
                <TableRow className="border-slate-800 hover:bg-transparent">
                  <TableHead className="w-[56%] text-xs uppercase tracking-wide text-slate-400">Headline</TableHead>
                  <TableHead className="text-xs uppercase tracking-wide text-slate-400">Published</TableHead>
                  <TableHead className="text-xs uppercase tracking-wide text-slate-400">Sentiment</TableHead>
                  <TableHead className="w-[120px] text-right text-xs uppercase tracking-wide text-slate-400">
                    Explain
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {newsItems.map((item, index) => {
                  const id = resolveArticleId(item);
                  const busy = pendingId === id;
                  return (
                    <TableRow key={item.article_id ?? index} className="border-slate-800/80 hover:bg-slate-800/30">
                      <TableCell className="py-3">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group inline-flex items-start gap-1.5 font-medium leading-snug text-slate-100 hover:text-blue-300"
                        >
                          {item.title}
                          <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 opacity-0 transition-opacity group-hover:opacity-60" />
                        </a>
                      </TableCell>
                      <TableCell className="whitespace-nowrap py-3 text-xs text-slate-400">
                        <div className="flex items-center gap-1.5">
                          <Newspaper className="h-3 w-3" />
                          {item.source}
                        </div>
                        <div className="mt-0.5 pl-[18px] text-slate-400">{item.date}</div>
                      </TableCell>
                      <TableCell className="py-3">
                        <SentimentPill value={item.sentiment} label={MODEL_LABELS.newsSentiment.badge} />
                      </TableCell>
                      <TableCell className="py-3 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => explain(item)}
                          disabled={busy}
                          className="h-8 gap-1.5 text-blue-300 hover:bg-blue-500/10 hover:text-blue-200"
                          title={xaiConfigured ? "Word-level explanation (LIME on FinBERT)" : "XAI service not connected"}
                        >
                          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Brain className="h-3.5 w-3.5" />}
                          {busy ? "Working…" : "Why this score?"}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardGradient>

      <XaiExplanationDialog
        article={selected}
        analysis={analysis}
        loading={selected !== null && pendingId !== null && !analysis && !error}
        error={error}
        onClose={close}
        onRetry={() => selected && explain(selected)}
      />
    </>
  );
}
