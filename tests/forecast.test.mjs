import { test } from "node:test";
import assert from "node:assert/strict";
import { explanationTarget, matchesForecast } from "../src/lib/forecast.ts";

test("Monday's forecast uses Friday's window and requires both signed quantiles", () => {
  const rows = [
    { date: "2026-12-11" },
    { date: "2026-12-14", blnnVaR95: -2.123456, blnnVaR99: -4 },
    { date: "2026-12-15", blnnVaR95: 0, blnnVaR99: 0 },
  ];
  const target = explanationTarget(rows);
  assert.equal(target.origin, rows[0].date);
  assert.equal(target.date, rows[1].date);
  assert.equal(explanationTarget(rows.slice(1)), null);
  const x = { end: target.origin, input_mode: "log_returns", summary: { var95: .021234564, var99: .04 } };
  assert.ok(matchesForecast(target, x));
  assert.ok(!matchesForecast(target, { ...x, end: target.date }));
  assert.ok(!matchesForecast(target, { ...x, summary: { ...x.summary, var99: .05 } }));
  assert.ok(!matchesForecast(target, { ...x, input_mode: "ticker_end" }));
});
