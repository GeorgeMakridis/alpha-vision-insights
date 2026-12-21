"""Read-only DeepVaR regressions. Use synthetic data and no application startup."""
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

import httpx
import numpy as np
import pandas as pd

import main
import var_cache


def forecast(target, threshold=-2.0):
    return dict(ticker="TEST", date=str(target - pd.Timedelta(days=1)),
                next_date=str(target)[:10], deepVaR95=threshold, deepVaR99=-6.,
                predicted_mean=1., predicted_median=.99, deepBreach95=0, deepBreach99=1)


class Alignment(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        dates = pd.bdate_range("2024-01-01", periods=80)
        self.stock = pd.DataFrame({"TEST": 100.0, "OTHER": 105.0}, index=dates)
        self.stock.loc[dates[-3:], "TEST"] = [97., 95., 100.]
        self.days = dates[-3:]
        self.rows = [forecast(self.days[1], -4.), forecast(self.days[0])]
        state = patch.multiple(main, price_data=self.stock, BLNN_VAR_API_URL="",
                               var_timeseries_cache={}, bcpnn_var_results_cache={},
                               deepvar_results_cache=main._index_deepvar_results(pd.DataFrame(self.rows), self.stock))
        state.start()
        self.addCleanup(state.stop)

    def test_only_unique_one_step_trading_targets_in_either_order(self):
        mon = self.stock.index[10]
        rows = self.rows + [forecast(mon), forecast(mon - pd.Timedelta(days=1)),
                            dict(forecast(self.days[2]), date=str(self.days[2])),
                            forecast(self.stock.index[1]), forecast(self.stock.index[1], -9)]
        for order in (rows, rows[::-1]):
            cache = main._index_deepvar_results(pd.DataFrame(order), self.stock)["TEST"]
            self.assertEqual(len(cache), 3)
            self.assertIn(str(mon)[:10], cache)
            self.assertEqual(cache[str(self.days[0])[:10]]["deepVaR95"], -2)
            self.assertEqual(cache[str(self.days[0])[:10]]["deepBreach95"], 1)
            self.assertEqual(cache[str(self.days[0])[:10]]["deepBreach99"], 0)

    def test_broadcast_block_excluded_before_trading_calendar_filter(self):
        dates = pd.date_range("2023-01-02", periods=365)
        prices = pd.DataFrame({"TEST": 100.}, index=dates[dates.weekday < 5])
        frame = pd.DataFrame([forecast(day) for day in dates])
        frame.loc[364, "predicted_mean"] = .98
        original = frame.copy()
        cache = main._index_deepvar_results(frame, prices)
        self.assertEqual(list(cache["TEST"]), ["2024-01-01"])
        pd.testing.assert_frame_equal(frame, original)

    async def test_stock_cache_and_fresh_endpoints_agree_on_days_prices_and_flags(self):
        frame = pd.DataFrame([dict.fromkeys(var_cache.NUMERIC, 0) |
                              dict(date=str(day)[:10], price=80., actualReturn=-7.,
                                   deepVaR95=-1., deepBreach95=1, deepVaR99=-2.)
                              for day in self.days])
        original = frame.copy()
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://test") as client:
            for cache in ({"TEST": {60: frame}}, {}):
                main.var_timeseries_cache = cache
                async def get(endpoint):
                    response = await client.get("/api/stocks/TEST/" + endpoint, params={"days": 3, "rolling_window": 60})
                    response.raise_for_status()
                    return response.json()
                rows = (await get("var-timeseries"))["timeseries"]
                stats = (await get("metrics"))["backtesting"]
                self.assertEqual([r["deepVaR95"] for r in rows], [-2, -4, 0])
                self.assertEqual([r["deepBreach95"] for r in rows], [1, 0, 0])
                self.assertAlmostEqual(rows[0]["deepVaR95Price"], 98.)
                self.assertEqual(stats["deepVaR95"]["totalDays"], 2)
                self.assertEqual(stats["deepVaR95"]["breachCount"], 1)
                self.assertEqual(stats["deepVaR99"]["breachCount"], 0)
                pd.testing.assert_frame_equal(frame, original)

    async def test_portfolio_summary_matches_chart_and_handles_missing_dates(self):
        main.deepvar_results_cache["TEST"][str(self.days[-1])[:10]] = forecast(self.days[-1], -3.)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://test") as client:
            for weights in ({"TEST": 1.}, {"TEST": .5, "OTHER": .5}, {"TEST": .7, "OTHER": 0.}):
                payload = {"selected_assets": list(weights), "weights": weights, "cash_weight": 1 - sum(weights.values())}
                summary = (await client.post("/api/portfolio/metrics", json=payload)).json()
                rows = (await client.post("/api/portfolio/var-timeseries", json=payload)).json()["timeseries"]
                for level in ("95", "99"):
                    key = "deepVaR" + level
                    stats = summary["backtesting"][key]
                    self.assertEqual(summary["metrics"][key], rows[-1][key])
                    self.assertEqual(stats["totalDays"], sum(bool(row[key]) for row in rows))
                    self.assertEqual(stats["breachCount"], sum(row["deepBreach" + level] for row in rows))
                self.assertAlmostEqual(summary["metrics"]["deepVaR95"], 0 if weights.get("OTHER") else -3 * weights["TEST"])

    async def test_portfolio_requires_all_weighted_forecasts(self):
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://test") as client:
            for weights, expected in [({"TEST": 1.}, -2.), ({"TEST": .5, "OTHER": .5}, 0.)]:
                response = await client.post("/api/portfolio/var-timeseries", json={
                    "selected_assets": list(weights), "weights": weights})
                response.raise_for_status()
                self.assertEqual(response.json()["timeseries"][-3]["deepVaR95"], expected)


class RollingForecast(unittest.TestCase):
    def test_both_paths_use_only_context_through_origin_and_skip_padding(self):
        from deepvar.deepar import StockReturnPredictor
        with tempfile.TemporaryDirectory() as folder:
            predictor = StockReturnPredictor(context_length=3, results_dir=folder)
            dates = pd.bdate_range("2024-01-01", periods=10)
            predictor.load_data(pd.DataFrame({"TEST": np.arange(100., 110.)}, index=dates))
            predictor.val_end_idx = predictor.returns_data.index.get_loc(dates[4])
            windows = []

            def predict(dataset):
                item = next(iter(dataset))
                target = item["start"] + len(item["target"])
                windows.append((target.to_timestamp(), item["target"]))
                return [SimpleNamespace(start_date=target, samples=np.array([[.9], [1.]]) + len(windows)/1000)]

            predictor.model = SimpleNamespace(predict=predict)
            with patch.object(pd.DataFrame, "to_csv"):
                full, _ = predictor.run_backtest()
            inc = predictor.run_incremental_backtest(dates[5])
            for output in (full, inc):
                self.assertEqual(list(output.next_date), list(dates[5:]))
                self.assertEqual(output.var_5.nunique(), 5)
            self.assertEqual(len(windows), 10)
            for target, values in windows:
                expected = predictor.returns_data.loc[predictor.returns_data.index < target, "TEST"].tail(3)
                np.testing.assert_allclose(values, expected.to_numpy())
            predictor.model = SimpleNamespace(predict=lambda ds: [SimpleNamespace(start_date=dates[0])])
            with self.assertRaisesRegex(ValueError, "Unexpected forecast target"):
                predictor.run_incremental_backtest(dates[5])
