import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarRows, explanationTarget, matchesForecast } from "../src/lib/forecast.ts";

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

test("calendar windows include the end date and skip weekends without extending the period", () => {
  const rows = ["2025-12-18", "2025-12-19", "2026-12-11", "2026-12-14", "2026-12-18"].map(date => ({date}));
  assert.deepEqual(calendarRows(rows, 365), rows.slice(1));
  assert.deepEqual(calendarRows(rows, 7), rows.slice(3));
  assert.deepEqual(calendarRows(rows, 1), rows.slice(4));
  assert.deepEqual(calendarRows([], 60), []);
  assert.equal(calendarRows(rows), rows);
});
