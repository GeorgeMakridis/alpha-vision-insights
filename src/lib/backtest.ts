export type Model = "parametric" | "monteCarlo" | "deep" | "blnn";
export type Confidence = 95 | 99;
export type Observation = { date: string; actualReturn?: number } &
  Partial<Record<`${Model}VaR${Confidence}`, number>>;

// For one degree of freedom, P(chi² >= LR) = erfc(sqrt(LR/2)).
// Numerical Recipes erfc approximation, evaluated directly in the upper tail.
function survival(lr: number) {
  if (lr <= 0) return 1;
  const x = Math.sqrt(lr / 2);
  const t = 1 / (1 + x / 2);
  const poly = [1.00002368, .37409196, .09678418, -.18628806, .27886807,
    -1.13520398, 1.48851587, -.82215223, .17087277].reduceRight((s, c) => c + t * s, 0);
  return Math.min(1, t * Math.exp(-x * x - 1.26551223 + t * poly));
}

// Zero observations contribute zero, including the all-breach and no-breach limits.
function logLikelihood(hits: number, n: number, p = hits / n) {
  return (hits ? hits * Math.log(p) : 0) + (n > hits ? (n - hits) * Math.log1p(-p) : 0);
}

export function coverage(x: number, n: number, p: number) {
  const lr = Math.max(0, 2 * (logLikelihood(x, n) - logLikelihood(x, n, p)));
  const pValue = survival(lr);
  const status = pValue >= 0.05 ? "Consistent" : x < n * p ? "Overly conservative" : "Underestimates risk";
  return { lr, pValue, status };
}

function independence([n00, n01, n10, n11]: number[]) {
  const afterMiss = n00 + n01;
  const afterHit = n10 + n11;
  // Both preceding states and both outcomes must be observed.
  if (!afterMiss || !afterHit || !(n01 + n11) || !(n00 + n10)) return null;
  const unrestricted = logLikelihood(n01, afterMiss) + logLikelihood(n11, afterHit);
  const pooled = logLikelihood(n01 + n11, afterMiss + afterHit);
  const lr = Math.max(0, 2 * (unrestricted - pooled));
  const pValue = survival(lr);
  const status = pValue >= .05 ? "No signal" : n11 / afterHit > n01 / afterMiss ? "Clustered" : "Dispersed";
  return { lr, pValue, status };
}

export function hasForecast(row: Observation, model: Model, confidence: Confidence) {
  const q = row[`${model}VaR${confidence}`];
  // The current API uses zero for unavailable model forecasts.
  return Number.isFinite(row.actualReturn) && Number.isFinite(q) &&
    (q !== 0 || (model !== "deep" && model !== "blnn"));
}

export function backtest(rows: Observation[], model: Model, confidence: Confidence, shared?: boolean[]) {
  const p = confidence === 95 ? .05 : .01;
  const counts = [0, 0, 0, 0];
  let previous: number | null = null;
  let streak = 0, longest = 0;
  let lastThreshold: number | undefined;
  let n = 0, hits = 0, loss = 0, excess = 0;
  rows.forEach((row, i) => {
    if ((shared && !shared[i]) || !hasForecast(row, model, confidence)) {
      streak = 0;
      previous = null; // Never create a transition across an untested trading day.
      return;
    }
    const threshold = row[`${model}VaR${confidence}`];
    streak = threshold === lastThreshold ? streak + 1 : 1;
    longest = Math.max(longest, streak);
    lastThreshold = threshold;
    const error = row.actualReturn - threshold;
    const hit = error < 0 ? 1 : 0;
    if (previous !== null) counts[2 * previous + hit]++;
    previous = hit;
    n++;
    hits += hit;
    if (hit) excess -= error;
    loss += (p - hit) * error;
  });
  if (!n) return null;
  return {
    n, hits, longest, expected: n * p, rate: 100 * hits / n, pinball: loss / n,
    excess: hits ? excess / hits : null,
    kupiec: coverage(hits, n, p), independence: independence(counts),
  };
}
