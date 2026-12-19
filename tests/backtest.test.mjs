import { test } from "node:test";
import assert from "node:assert/strict";
import { backtest, coverage } from "../src/lib/backtest.ts";

const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-6, `${x} vs ${y}`);
const rows = sequence => Array.from(sequence, (hit, i) => ({
  date: String(i), actualReturn: hit === "1" ? -3 : 1, deepVaR95: hit === "-" ? 0 : -2,
}));

test("Kupiec rejects in both directions and handles boundary counts", () => {
  const low = coverage(0, 60, .05);
  near(low.lr, 6.155195);
  near(low.pValue, .01310266457);
  assert.equal(low.status, "Overly conservative");
  assert.equal(coverage(0, 60, .01).status, "Consistent");
  assert.equal(coverage(3, 60, .05).pValue, 1);
  assert.equal(coverage(60, 60, .05).status, "Underestimates risk");
  near(coverage(60, 60, .05).lr, -120 * Math.log(.05));
});

test("Christoffersen compares conditional and pooled transition likelihoods", () => {
  const result = backtest(rows("00000111110000011111"), "deep", 95);
  assert.equal(result.independence.status, "Clustered");
  near(result.independence.lr, 9.99991076045);
  near(result.independence.pValue, .00156547812);
  assert.equal(backtest(rows("010101010101"), "deep", 95).independence.status, "Dispersed");
  assert.equal(backtest(rows("0000"), "deep", 95).independence, null);
  assert.equal(backtest(rows("01-01"), "deep", 95).independence, null);
  assert.equal(backtest(rows("01001"), "deep", 95, [true,true,false,true,true]).independence, null);
});

test("Signed thresholds, missing forecasts, ties and pinball loss use the same test days", () => {
  const sample = rows("10-0");
  sample[3].actualReturn = -2;
  const result = backtest(sample, "deep", 95);
  assert.equal(result.n, 3);
  assert.equal(result.hits, 1);
  near(result.pinball, (.95 + .05 * 3) / 3);
  assert.equal(result.excess, 1);
  assert.equal(backtest(sample, "blnn", 99), null);
  assert.equal(backtest(rows("---"), "deep", 95), null);
  assert.equal(backtest(sample, "deep", 95, [false,true,true,false]).n, 1);
});

test("Repeated threshold warnings count consecutive tested observations only", () => {
  const sample = rows("000-00000");
  sample[7].deepVaR95 = -4;
  assert.equal(backtest(sample, "deep", 95).longest, 3);
  assert.equal(backtest(rows("0".repeat(25)), "deep", 95).longest, 25);
});
