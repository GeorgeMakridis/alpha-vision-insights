type Forecast = { date: string; blnnVaR95: number; blnnVaR99: number };

export function explanationTarget(rows: Forecast[]) {
  // A chart point is the realised trading day. The input ends one observation earlier.
  for (let i = rows.length - 1; i > 0; i--) {
    const row = rows[i];
    if (row.blnnVaR95 && row.blnnVaR99 && rows[i - 1].date < row.date) {
      return { ...row, origin: rows[i - 1].date };
    }
  }
  return null;
}

export function matchesForecast(
  target: Forecast & { origin: string },
  result: { end?: string | null; input_mode: string; summary?: { var95?: number; var99?: number } },
) {
  // BXAI reports positive loss fractions. AlphaVision rounds signed percentages to 6 decimals.
  const matches = (loss: number | undefined, threshold: number) =>
    Number.isFinite(loss) && Math.abs(100 * loss + threshold) <= 0.000001;
  return result.input_mode === "log_returns" && result.end === target.origin &&
    matches(result.summary?.var95, target.blnnVaR95) && matches(result.summary?.var99, target.blnnVaR99);
}

// VaR endpoints count observations. The period picker and sentiment use calendar days.
export function calendarRows<T extends { date: string }>(rows: T[], days?: number) {
  if (!days || days < 1 || !rows.length) return rows;
  const last = Date.parse(rows[rows.length - 1].date.slice(0, 10));
  const first = last - (days - 1) * 86400000;
  return rows.filter(r => Date.parse(r.date.slice(0, 10)) >= first);
}
