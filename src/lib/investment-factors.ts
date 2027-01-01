import { report, sessions, type ResearchInput, type Prices, type Bar } from "./investment-analytics";
import { alignedBars, ResearchError, simulateExecution } from "./investment-execution";
import type { Filing, HistoryResult } from "./investment-filings";
export type Study = Extract<ResearchInput, { mode: "factors" }>;
export type Factor = Study["factors"][number];
type Signal = Factor | "combined";
type Feed = HistoryResult["stocks"];
const mean = (a: number[]) => a.reduce((v, x) => v + x, 0) / a.length;
function ranks(values: number[]) {
  return values.map(
    (v) => values.filter((x) => x < v).length + (values.filter((x) => x === v).length + 1) / 2,
  );
}
export function rankIC(x: number[], y: number[]) {
  if (x.length < 3 || x.length !== y.length) return null;
  const center = (x.length + 1) / 2;
  const a = ranks(x).map((r) => r - center),
    b = ranks(y).map((r) => r - center);
  const dot = (u: number[], v: number[]) => u.reduce((s, n, i) => s + n * v[i], 0);
  const scale = Math.sqrt(dot(a, a) * dot(b, b));
  return scale ? dot(a, b) / scale : null;
}
export function selectReports(stocks: Feed, date: string, keys: Factor[], maxAge = 365) {
  // Resolve revisions BEFORE checking completeness. Missing revised values must not revive obsolete ones.
  const tables = stocks.map((s) => {
    const table = new Map<string, Filing>();
    for (const f of s.rows) {
      if (f.available >= date || Date.parse(date) - Date.parse(f.period) > maxAge * 86400000) continue;
      const prev = table.get(f.period);
      if (
        !prev ||
        prev.available < f.available ||
        (prev.available === f.available && prev.captured <= f.captured)
      )
        table.set(f.period, f);
    }
    return table;
  });
  const period = Array.from(tables[0].keys())
    .sort()
    .reverse()
    .find((p) => tables.every((t) => t.has(p) && keys.every((k) => t.get(p)![k] !== null)));
  return period ? tables.map((t) => t.get(period)!) : [];
}
export function forward(bars: ReturnType<typeof alignedBars>, start: number, end: number) {
  // Entry open is already ex-rights. At the exit open we still receive that day's distribution.
  let value = 1;
  for (let i = start + 1; i <= end; i++)
    value *= (bars[i].open * bars[i].factor + bars[i].dividend) / bars[i - 1].open;
  return value - 1;
}
function bucket(date: string, q: Study) {
  const month = Number(date.slice(5, 7)) - 1;
  return date.slice(0, 4) + "-" + Math.floor(month / (q.cadence === "month" ? 1 : 3));
}
export function study(q: Study, stocks: Feed, index: Bar[], prices: Prices) {
  const days = sessions(index, q.start, q.end);
  const dates = days.map((d) => d.date);
  const bars = new Map(q.tickers.map((t) => [t, alignedBars(t, prices[t] ?? [], dates)]));
  const starts = dates.flatMap((date, i) =>
    i > 0 && (i === 1 || bucket(date, q) !== bucket(dates[i - 1], q)) ? [i] : [],
  );
  if (starts.length < 2) throw new ResearchError("区间至少需跨越两个调仓日");
  const selection = new Map<string, Set<string>>();
  const keys: Signal[] = ["combined", ...q.factors];
  const periods = starts.map((start, j) => {
    const date = dates[start],
      end = starts[j + 1] as number | undefined;
    const eligible = selectReports(stocks, date, q.factors, q.maxAge);
    // Compare rank means before rounding display scores.
    const columns = q.factors.map((k) => ranks(eligible.map((f) => f[k]!)));
    const scores = eligible.map((_, i) => mean(columns.map((col) => col[i])));
    const order = scores.slice().sort((a, b) => b - a);
    const reason = !eligible.length
      ? "缺同季完整财报"
      : order[q.top - 1] === order[q.top]
        ? "入选边界并列"
        : "";
    const picked = new Set(
      eligible.filter((_, i) => !reason && scores[i] >= order[q.top - 1]).map((f) => f.ticker),
    );
    for (let i = start; i < (end ?? dates.length); i++) selection.set(dates[i], picked);
    const rows = eligible.map((f, i) => ({
      ticker: f.ticker,
      notice: f.notice,
      available: f.available,
      roe: f.roe,
      growth: f.growth,
      margin: f.margin,
      score: (100 * (scores[i] - 1)) / (eligible.length - 1),
      picked: picked.has(f.ticker),
      future: end === undefined ? null : forward(bars.get(f.ticker)!, start, end),
    }));
    const ic = Object.fromEntries(
      keys.map((k) => [
        k,
        end === undefined
          ? null
          : rankIC(
              k === "combined" ? scores : eligible.map((f) => f[k]!),
              rows.map((r) => r.future!),
            ),
      ]),
    ) as Record<Signal, number | null>;
    return {
      date,
      next: end === undefined ? null : dates[end],
      period: eligible[0]?.period ?? null,
      reason,
      ic,
      rows: rows.sort((a, b) => b.score - a.score),
    };
  });
  const stats = keys.map((key) => {
    const values = periods.flatMap((p) => (p.ic[key] === null ? [] : [p.ic[key]!]));
    return {
      key,
      count: values.length,
      avg: values.length ? mean(values) : null,
      positive: values.length ? values.filter((v) => v > 0).length / values.length : null,
    };
  });
  const available = periods.filter((p) => p.period).length;
  const active = periods.filter((p) => !p.reason).length;
  const config = { capital: q.capital, slippageBps: q.slippageBps, participation: 1 };
  const sim = active
    ? simulateExecution(
        {
          mode: "backtest",
          strategy: "hold",
          tickers: q.tickers,
          feeBps: q.feeBps,
          start: q.start,
          end: q.end,
        },
        config,
        days,
        index,
        prices,
        selection,
      )
    : null;
  return {
    stale: stocks.filter((s) => s.stale).map((s) => s.ticker),
    available,
    distinct: new Set(periods.flatMap((p) => (p.period ? [p.period] : []))).size,
    aged: periods.filter((p) => p.period && Date.parse(p.date) - Date.parse(p.period) > 365 * 86400000)
      .length,
    active,
    stats,
    periods,
    performance: sim ? report(sim.points, sim.signals, days, sim.parts, 0, sim.summary) : null,
  };
}
export type StudyResult = ReturnType<typeof study>;
