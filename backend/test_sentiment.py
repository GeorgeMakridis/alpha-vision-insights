"""Offline checks for UC2 scoring, time alignment and missing observations."""
import json
import sys
import unittest
from unittest.mock import patch, AsyncMock, Mock
from pathlib import Path
import importlib.util
import pandas as pd

import main
import uc2_sentiment_client as client


class SentimentTests(unittest.IsolatedAsyncioTestCase):
    async def test_native_service_contract_and_client(self):
        path = Path(__file__).resolve().parents[1] / "external-consumer/uc2-sentiment/app.py"
        spec = importlib.util.spec_from_file_location("sentiment_service", path)
        service = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {spec.name: service}):
            spec.loader.exec_module(service)

        class Classifier:
            def predict(self, texts):
                return [dict(text=text, label="Negative" if i == 0 else "Positive",
                             probabilities=dict(Negative=n, Positive=p, Neutral=.1),
                             known_features=0 if i == 2 else 4)
                        for i, (text, (n, p)) in enumerate(zip(texts, [(.8,.1),(.2,.7),(.1,.8)]))]

        service._classifier = Classifier()
        texts = ["Loss. Missed estimates", "Profit", "Unknown"]
        response = service.predict(service.PredictRequest(texts=texts)).model_dump()
        self.assertAlmostEqual(response["results"][0]["score"], -.7)
        with patch.object(client, "UC2_SENTIMENT_URL", "http://local"), patch.object(
                client, "UC2_SENTIMENT_ENABLED", True), patch.object(client, "_score_cache", {}), patch.object(
                client.httpx, "AsyncClient") as http:
            post = http.return_value.__aenter__.return_value.post
            post.return_value = Mock()
            post.return_value.json.return_value = response
            scores = await client.mean_scores_for_article_groups([
                [{"title": "Loss", "content": "Missed estimates"}], None,
                [{"title": "Profit", "content": "Profit"}], [{"title": "Unknown"}]])
            self.assertEqual(post.await_args.kwargs["json"]["texts"], texts)
            self.assertAlmostEqual(scores[0], -.7)
            self.assertAlmostEqual(scores[2], .5)
            self.assertIsNone(scores[1])
            self.assertIsNone(scores[3])
            post.return_value.json.return_value = {"results": [
                {"score": float("nan")}, {"score": 1.2}, {"score": .1, "text": "wrong"},
                {"score": .1, "probabilities": dict(Positive=.8, Negative=.1, Neutral=.1)}]}
            self.assertEqual(await client.score_texts(list("abcd")), [None]*4)

    async def test_no_future_leakage_or_imputed_federated_predictions(self):
        dates = pd.bdate_range("2026-12-01", periods=8)
        prices = pd.DataFrame({"TEST": range(100, 108)}, index=dates)
        news = {str(d)[:10]: {"TEST.US": [{"sentiment": v}]} for d, v in zip(
            dates, [1,1,1,-1,1,-1,-1,-1])}
        with patch.multiple(main, price_data=prices, news_data=news,
                            uc2_sentiment_available=AsyncMock(return_value=True),
                            mean_scores_for_article_groups=AsyncMock(return_value=[1,1,1,-1,None,-1,-1,-1])):
            rows = (await main.get_stock_price_history("TEST", 14))["priceHistory"]
            self.assertEqual(rows[2]["sentiment"], 1.)
            self.assertIsNone(rows[4]["sentimentFl"])
            self.assertAlmostEqual(rows[5]["sentimentFl"], 0.)
            short = (await main.get_stock_price_history("TEST", 7))["priceHistory"]
            self.assertEqual(short[0], rows[3])
            port = main.PortfolioPriceHistoryRequest(selected_assets=["TEST"], weights={"TEST":1}, days=7)
            result = json.loads((await main.get_portfolio_price_history(port)).body)
            self.assertEqual([x["date"] for x in result["priceHistory"]], [x["date"] for x in short])
            self.assertEqual(result["priceHistory"][0]["sentiment"], rows[3]["sentiment"])

    def test_no_news_does_not_dilute_sentiment(self):
        rows = [dict(date="2026-12-01", sentiment=0, volume=0),
                dict(date="2026-12-02", sentiment=-.7, volume=1)]
        self.assertEqual(main._trailing_sentiment(rows, "2026-12-01")[1]["sentiment"], -.7)
