"""Only temporary price files and stubbed provider/model calls."""
import os
import tempfile
import unittest
from datetime import datetime, date
from pathlib import Path
from unittest.mock import patch, Mock

import pandas as pd
import data_updater as updater
import main
from market_sessions import latest_close, sessions_after


class FreshnessTests(unittest.TestCase):
    def test_calendar_before_close_early_close_holiday_and_dst(self):
        for stamp, day in [
            ("2026-12-23T20:59", "2026-12-22"),
            ("2026-12-23T21:15", "2026-12-23"),
            ("2026-12-24T18:15", "2026-12-24"),
            ("2026-12-27T23:00", "2026-12-24"),
            ("2026-07-06T20:15", "2026-07-06"),
        ]:
            self.assertEqual(latest_close(datetime.fromisoformat(stamp+"+00:00")).isoformat(), day)
        self.assertEqual(sessions_after(date(2026,12,21), date(2026,12,23)),
                         ["2026-12-22", "2026-12-23"])

    def test_only_confirmed_previous_close(self):
        t = Mock()
        bars = pd.DataFrame({"Close":[999], "Dividends":[0.], "Stock Splits":[0.]},
                            index=pd.DatetimeIndex(["2026-12-23 13:30"], tz="America/New_York"))
        t.history.return_value = bars
        t.history_metadata = {"regularMarketTime": bars.index[0].timestamp(), "currency":"USD",
                              "previousClose":341.54, "chartPreviousClose":341.54}
        target = date(2026,12,22)
        self.assertEqual(updater._previous_close(t, target), 341.54)
        self.assertIsNone(updater._previous_close(t, date(2026,12,21)))
        bars["Dividends"] = 1.
        self.assertIsNone(updater._previous_close(t, target))
        bars["Dividends"] = 0.
        t.history_metadata["previousClose"] = 400.
        self.assertIsNone(updater._previous_close(t, target))

    @patch.dict(os.environ, YFINANCE_DOWNLOAD_RETRIES="2")
    @patch("data_updater.time.sleep")
    @patch("data_updater._recover_previous_closes")
    @patch("data_updater.SP100_TICKERS", ["AAPL","BRK-B"])
    @patch("yfinance.download")
    def test_retry_stale_missing_or_future_rows(self, download, recover, sleep):
        def frame(days):
            return pd.DataFrame({("AAPL","Close"):[110]*len(days), ("BRK-B","Close"):[40]*len(days)},
                                index=pd.to_datetime(days))
        download.side_effect = [frame(["2026-12-21","2026-12-23"]), frame(["2026-12-22"])]
        result = updater._fetch_prices_yfinance("2026-12-18","2026-12-23")
        self.assertEqual(result["2026-12-22"]["BRK.B"],40)
        self.assertNotIn("2026-12-23",result)
        self.assertEqual(download.call_count,2)
        download.side_effect = [frame(["2026-12-23"])]*2
        self.assertIsNone(updater._fetch_prices_yfinance("2026-12-18","2026-12-24",
                                                        ["2026-12-22","2026-12-23"]))

    @patch("data_updater.latest_close", return_value=date(2026,12,22))
    @patch("data_updater._fetch_prices_yfinance")
    def test_atomic_preservation_and_news_isolation(self, fetch, close):
        with tempfile.TemporaryDirectory() as tmp, patch.object(updater, "DATA_DIR", Path(tmp)):
            f = Path(tmp)/"sp100_daily_prices.csv"
            original = "Date,AAPL\n2026-12-21,100\n"
            f.write_text(original)
            fetch.return_value = {"2026-12-21":{"AAPL":999}}
            self.assertFalse(updater.run_update("", news=False, market_caps=False))
            self.assertEqual(f.read_text(), original)
            fetch.return_value = {"2026-12-22":{"AAPL":101}}
            with patch.object(updater.os, "replace", side_effect=OSError):
                with self.assertRaises(OSError):
                    updater.update_prices()
            self.assertEqual(f.read_text(),original)
            self.assertFalse(updater.run_update("", news=True, market_caps=False))
            self.assertEqual(pd.read_csv(f).Date.tolist(),["2026-12-21","2026-12-22"])
            self.assertEqual(fetch.call_args.args[1],"2026-12-23")
            self.assertFalse(updater.update_prices())

    def test_forecasters_run_independently_without_retraining(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(main, "__file__",tmp+"/main.py"), \
                patch.dict(os.environ, BCPNN_VAR_API_URL="http://local"), \
                patch.object(main.subprocess,"run") as run:
            results = Path(tmp)/"data/deepvar_results"
            (results/"deepar_model").mkdir(parents=True)
            (results/"deepvar_dashboard.csv").touch()
            run.side_effect = [OSError(),None]
            self.assertFalse(main._refresh_forecasts())
            self.assertEqual(run.call_args_list[0].args[0][-1],"--incremental")
            self.assertTrue(run.call_args_list[1].args[0][-1].endswith("compute_bcpnn_var.py"))

    def test_bny_gap_requires_complete_history(self):
        old = pd.DataFrame({"BK":[100,None]}, index=pd.to_datetime(["2026-12-17","2026-12-18"]))
        with patch("yfinance.Ticker") as ticker:
            history = ticker.return_value.history
            data = {"2026-12-21":{"BK":102,"AAPL":200}}
            history.return_value = pd.DataFrame({"Close":[]})
            updater._bridge_bny_history(old, data, date(2026,12,21))
            self.assertEqual(data["2026-12-21"],{"AAPL":200})
            history.return_value = pd.DataFrame({"Close":[101]},index=pd.to_datetime(["2026-12-18"]))
            data["2026-12-21"]["BK"] = 102
            updater._bridge_bny_history(old, data, date(2026,12,21))
            self.assertEqual(data["2026-12-18"]["BK"],101)
            ticker.assert_called_with("BNY")

    def test_forecast_lag_is_independent_of_price_lag(self):
        frame = pd.DataFrame({"AAPL":[101]},index=pd.to_datetime(["2026-12-22"]))
        with patch.multiple(main, price_data=frame, deepvar_results_cache={"AAPL":{"2026-12-21":{}}},
                            latest_close=lambda: date(2026,12,22)), patch.dict(os.environ, BCPNN_VAR_API_URL=""):
            self.assertFalse(main._prices_behind())
            self.assertTrue(main._forecasts_behind())
            main.deepvar_results_cache["AAPL"]["2026-12-22"] = {}
            self.assertFalse(main._forecasts_behind())
