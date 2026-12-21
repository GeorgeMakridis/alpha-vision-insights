"""Regression tests for the explicit UC2 input path. No network or saved data."""
import unittest
from unittest.mock import patch, AsyncMock

import pandas as pd
from fastapi import HTTPException

import bxai_client
import main


class WindowTests(unittest.IsolatedAsyncioTestCase):
    async def test_adjacent_windows_are_explicit_and_never_resolve_by_ticker(self):
        dates = pd.bdate_range("2024-01-01", periods=255)
        prices = pd.DataFrame({"TEST": range(100, 355)}, index=dates)
        seen = []

        async def explain(**kwargs):
            body = bxai_client.build_window_input(**kwargs)
            self.assertEqual(set(body), {"dates", "log_returns"})
            self.assertEqual(len(body["log_returns"]), 252)
            self.assertEqual(body["dates"][-1], kwargs["end"])
            seen.append(body)
            return {"summary": {"window": [body["dates"][0], body["dates"][-1]]}}

        with patch.multiple(main, price_data=prices, explain_uc2_window=explain,
                            is_bxai_configured=lambda: True):
            for day in dates[-2:]:
                result = await main.post_intrinsic_xai("TEST", str(day)[:10])
                self.assertEqual(result["end"], str(day)[:10])
            self.assertNotEqual(seen[0]["log_returns"], seen[1]["log_returns"])
            with self.assertRaises(HTTPException) as error:
                await main.post_intrinsic_xai("TEST", str(dates[100])[:10])
            self.assertEqual(error.exception.status_code, 422)
            with patch.object(main, "explain_uc2_window", AsyncMock(return_value={"summary": {}})):
                with self.assertRaises(HTTPException) as error:
                    await main.post_intrinsic_xai("TEST", str(dates[-1])[:10])
                self.assertEqual(error.exception.status_code, 502)
