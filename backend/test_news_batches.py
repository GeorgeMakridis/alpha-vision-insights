"""Only synthetic articles and test doubles. No updater startup or remote services."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import data_updater as news


class SentimentTests(unittest.TestCase):
    def test_token_limits_order_and_short_texts(self):
        texts = ["", "profits climbed", "a", "long text " * 600, "steady results"]
        pipe = Mock(return_value=[{"label": "positive", "score": .98765},
                                  {"label": "negative", "score": .69521},
                                  {"label": "neutral", "score": .50}])
        with patch.object(news, "_load_finbert", return_value=pipe):
            self.assertEqual(news.analyze_sentiments(texts), [0, .9877, 0, -.6952, 0])
        pipe.assert_called_once_with([texts[1], texts[3], texts[4]], batch_size=16,
                                     truncation=True, max_length=512)

    def test_batch_error_isolates_one_bad_article(self):
        pipe = Mock(side_effect=[RuntimeError(), [{"label": "positive", "score": .9}], ValueError()])
        with patch.object(news, "_load_finbert", return_value=pipe), \
                patch.object(news, "_keyword_sentiment", return_value=-.1) as fallback:
            self.assertEqual(news.analyze_sentiments(["first headline", "bad text"]), [.9, -.1])
            fallback.assert_called_once_with("bad text")

    def test_disabled_finbert_uses_keywords(self):
        with patch.object(news, "_load_finbert", return_value=None):
            self.assertEqual(news.analyze_sentiments(["prices rise", ""]), [news._keyword_sentiment("prices rise"), 0])

    def test_ticker_batch_deduplication_and_refresh(self):
        pipe = Mock(side_effect=lambda texts, **kw: [
            {"label": "positive", "score": .8} if "gain" in text else {"label": "negative", "score": .6}
            for text in texts])
        articles = [{"headline": "profit gain"}, {"headline": "profit gain"}, {"headline": "losses deepen"}]
        with tempfile.TemporaryDirectory() as tmp, \
                patch.object(news, "DATA_DIR", Path(tmp)), \
                patch.object(news, "SP100_TICKERS", ["AAA", "BBB"]), \
                patch.object(news, "_load_finbert", return_value=pipe), \
                patch.object(news, "finnhub_get", return_value=articles), \
                patch.object(news, "_fetch_news_yahoo", side_effect=AssertionError):
            with self.assertLogs(news.logger, "INFO") as log:
                self.assertTrue(news.update_news("offline"))
            self.assertTrue(any("AAA" in entry for entry in log.output))
            self.assertTrue(any("BBB" in entry for entry in log.output))
            self.assertEqual(pipe.call_count, 2)
            self.assertTrue(news.update_news("offline"))
            self.assertEqual(pipe.call_count, 2)
            self.assertTrue(news.refresh_sentiment())
            self.assertEqual(pipe.call_count, 4)
            data = json.loads((Path(tmp) / "news_sentiment_updated.json").read_text())
            for items in next(iter(data.values())).values():
                self.assertEqual([item["sentiment"] for item in items], [.8, -.6])
