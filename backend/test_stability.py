"""Offline regression tests. No startup hooks, production data or model downloads."""
import asyncio
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx
import numpy as np
import pandas as pd

import main
import var_cache


def prices(n=42):
    return pd.DataFrame({"TEST": 100 + np.sin(np.arange(n))}, index=pd.bdate_range("2024-01-01", periods=n))


def calculate(ticker, stock, window, compute_from_date=None):
    return [
        dict.fromkeys(var_cache.NUMERIC, 0) | {"date": day, "price": 100.0}
        for day in stock.index[31:].strftime("%Y-%m-%d")
        if not compute_from_date or day >= compute_from_date
    ]


class CacheTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        self.prices = prices()
        self.snapshot = var_cache.build_snapshot(self.prices, self.path, calculate)

    def test_missing_empty_malformed_and_gaps_rebuilt_individually(self):
        (self.path / "TEST_60.csv").unlink()
        (self.path / "TEST_90.csv").write_text("")
        (self.path / "TEST_120.csv").write_text("date,price\n2024-02-14,1\n")
        self.snapshot["TEST"][180].drop(index=2).to_csv(self.path / "TEST_180.csv", index=False)
        with (self.path / "TEST_252.csv").open("a") as stream:
            stream.write("2024-03-01,1,")
        with patch(__name__ + ".calculate", wraps=calculate) as compute:
            repaired = var_cache.build_snapshot(self.prices, self.path, compute)
        self.assertEqual([c.args[2] for c in compute.call_args_list], [60, 90, 120, 180, 252])
        for frame in repaired["TEST"].values():
            self.assertEqual(len(frame), 11)

    def test_incremental_append_preserves_extra_cached_dates_and_does_not_duplicate(self):
        newer = prices(44)
        newer.iloc[35, 0] = np.nan
        with patch(__name__ + ".calculate", wraps=calculate) as compute:
            snapshot = var_cache.build_snapshot(newer, self.path, compute)
            var_cache.build_snapshot(newer, self.path, compute)
        self.assertEqual(compute.call_count, 6)
        self.assertTrue(all("compute_from_date" in c.kwargs for c in compute.call_args_list))
        self.assertEqual(snapshot["TEST"][60].date.tolist(), prices(44).index[31:].strftime("%Y-%m-%d").tolist())

    def test_interrupted_save_keeps_previous_file(self):
        path = self.path / "TEST_60.csv"
        before = path.read_bytes()
        def interrupt(stream, **kwargs):
            stream.write("partial")
            raise OSError("disk full")
        with patch.object(pd.DataFrame, "to_csv", side_effect=interrupt):
            with self.assertRaises(OSError):
                var_cache._save(path, self.snapshot["TEST"][60])
        self.assertEqual(path.read_bytes(), before)
        self.assertFalse(list(self.path.glob("*.tmp")))

    def test_interrupted_second_ticker_leaves_first_checkpoint(self):
        def stop(ticker, *args, **kwargs):
            if ticker == "SECOND":
                raise KeyboardInterrupt
            return calculate(ticker, *args, **kwargs)
        with self.assertRaises(KeyboardInterrupt):
            var_cache.build_snapshot(prices(44).assign(SECOND=100), self.path, stop)
        for path in self.path.glob("TEST_*.csv"):
            self.assertEqual(len(pd.read_csv(path)), 13)

    def test_failed_rebuild_keeps_serving_previous_snapshot(self):
        with patch.multiple(main, price_data=prices(44), VAR_CACHE_DIR=self.path,
                            var_timeseries_cache=self.snapshot):
            def fail(*args, **kwargs):
                self.assertIs(main.var_timeseries_cache, self.snapshot)
                raise ValueError("interrupted")
            with patch.object(main, "calculate_var_timeseries_for_asset", fail), self.assertLogs("uvicorn.error"):
                with self.assertRaises(RuntimeError):
                    main._precalculate_var_timeseries()
            self.assertIs(main.var_timeseries_cache, self.snapshot)
            with patch.object(main, "calculate_var_timeseries_for_asset", calculate):
                main._precalculate_var_timeseries()
            self.assertIsNot(main.var_timeseries_cache, self.snapshot)
            self.assertEqual(len(main.var_timeseries_cache["TEST"][60]), 13)


class RequestTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.prices = prices()
        state = patch.multiple(main, price_data=self.prices, news_data={}, BLNN_VAR_API_URL="",
                               var_timeseries_cache={}, deepvar_results_cache={}, bcpnn_var_results_cache={})
        state.start()
        self.addCleanup(state.stop)
        self.client = httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://test")
        self.addAsyncCleanup(self.client.aclose)

    async def test_five_endpoints_and_status_codes(self):
        for path, key in [("metrics", "metrics"), ("var-timeseries", "timeseries")]:
            response = await self.client.get("/api/stocks/TEST/" + path)
            self.assertEqual(response.status_code, 200)
            self.assertIn(key, response.json())
        for path, key in [("metrics", "metrics"), ("price-history", "priceHistory"), ("var-timeseries", "timeseries")]:
            response = await self.client.post("/api/portfolio/" + path, json={
                "selected_assets": ["TEST"], "weights": {"TEST": 1.0}})
            self.assertEqual(response.status_code, 200)
            self.assertIn(key, response.json())
        self.assertEqual((await self.client.get("/api/stocks/MISSING/metrics")).status_code, 404)
        with patch.object(main, "price_data", None):
            self.assertEqual((await self.client.get("/api/stocks/TEST/metrics")).status_code, 503)

    async def test_health_while_workers_are_saturated(self):
        release = threading.Event()
        both_busy = asyncio.Event()
        loop = asyncio.get_running_loop()
        started = []
        def slow(*args):
            started.append(threading.get_ident())
            if len(started) == 2:
                loop.call_soon_threadsafe(both_busy.set)
            if not release.wait(5):
                raise TimeoutError("health check did not run")
            return [{"date": "2024-01-02", "price": 100, "actualReturn": 0.0}]
        with patch.object(main, "calculate_var_timeseries_for_asset", slow):
            requests = [asyncio.create_task(self.client.get("/api/stocks/TEST/var-timeseries")) for _ in range(5)]
            try:
                await asyncio.wait_for(both_busy.wait(), 2)
                health = await asyncio.wait_for(self.client.get("/health"), 1)
                self.assertEqual(health.status_code, 200)
                self.assertEqual(len(started), 2)
            finally:
                release.set()
                results = await asyncio.gather(*requests)
            self.assertTrue(all(r.status_code == 200 for r in results))

    async def test_reload_keeps_serving_old_snapshot_and_enrichment_is_private(self):
        frame = pd.DataFrame(calculate("TEST", self.prices.TEST, 60))
        before = frame.copy()
        main.var_timeseries_cache = {"TEST": {60: frame}}
        started = asyncio.Event()
        release = asyncio.Event()
        async def paused():
            started.set()
            await release.wait()
        with patch.object(main, "_load_all_data"), patch.object(main, "INTERNAL_RELOAD_TOKEN", "test"), \
                patch.object(main, "precalculate_var_timeseries_async", paused):
            resp = await self.client.post("/api/admin/reload-data", headers={"X-Admin-Token": "test"})
            self.assertEqual(resp.status_code, 200)
            await asyncio.wait_for(started.wait(), 1)
            try:
                with patch.object(main, "calculate_var_timeseries_for_asset", side_effect=AssertionError):
                    result = await self.client.get("/api/stocks/TEST/var-timeseries?days=2&rolling_window=60")
                    self.assertEqual(len(result.json()["timeseries"]), 2)
                    self.assertIn("blnnVaR95", result.json()["timeseries"][0])
                    pd.testing.assert_frame_equal(frame, before)
            finally:
                release.set()
