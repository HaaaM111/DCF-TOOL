import { z } from "zod";
import { markBook, replay, symbolSchema, type Stock, type Entry } from "./investment";

import { simulateExecution, ResearchError, type ExecutionSummary } from "./investment-execution";
const version = z.number().int().nonnegative();
const basket = (min: number) =>
  z
    .array(symbolSchema)
    .min(min)
    .max(8)
    .refine((a) => new Set(a).size === a.length);
export const researchInput = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("archive"), tickers: basket(1), refresh: z.boolean().default(false) }),
  z
    .strictObject({
      mode: z.literal("factors"),
      tickers: basket(3),
      start: z.iso.date(),
      end: z.iso.date(),
      factors: z
        .array(z.enum(["roe", "growth", "margin"]))
        .min(1)
        .max(3)
        .refine((a) => new Set(a).size === a.length),
      cadence: z.enum(["month", "quarter"]),
      maxAge: z.union([z.literal(180), z.literal(365), z.literal(640)]).default(365),
      top: z.number().int().min(1).max(7),
      capital: z.number().int().min(1000).max(100000000),
      feeBps: z.number().min(0).max(100),
      slippageBps: z.number().min(0).max(100),
    })
    .refine((q) => q.top < q.tickers.length),
  z.strictObject({ mode: z.literal("performance"), version }),
  z.strictObject({
    mode: z.literal("allocation"),
    version,
    capital: z.number().int().min(1000).max(100000000),
    window: z.union([z.literal(60), z.literal(120), z.literal(250)]),
    tickers: z
      .array(symbolSchema)
      .min(1)
      .max(12)
      .refine((v) => new Set(v).size === v.length),
  }),
  z.strictObject({ mode: z.literal("thesis"), ticker: symbolSchema, version }),
  z.strictObject({
    mode: z.literal("backtest"),
    tickers: z
      .array(symbolSchema)
      .min(1)
      .max(8)
      .refine((a) => new Set(a).size === a.length),
    start: z.iso.date(),
    end: z.iso.date(),
    strategy: z.enum(["hold", "ma20", "ma60"]),
    feeBps: z.number().finite().min(0).max(100),
    execution: z
      .strictObject({
        capital: z.number().int().min(1000).max(100000000),
        slippageBps: z.number().min(0).max(100),
        participation: z.number().min(0.01).max(10),
      })
      .optional(),
  }),
]);
export type ResearchInput = z.infer<typeof researchInput>;
export type Backtest = Extract<ResearchInput, { mode: "backtest" }>;
export function quality(c: Stock) {
  const f = c.financials;
  const cap = f && c.price && f.shares > 0 ? c.price * f.shares : null;
  const pe = f && cap && f.profit > 0 ? cap / f.profit : null;
  const pb = f && cap && f.book > 0 ? cap / f.book : null;
  const roe = f && f.book > 0 ? f.profit / f.book : null;
  const margin = f && f.sales > 0 ? f.profit / f.sales : null;
  const conversion = f && f.profit > 0 ? f.cfo / f.profit : null;
  const leverage = f && f.book > 0 && f.debt >= 0 ? f.debt / f.book : null;
  const fcf = f && cap && f.capex >= 0 && f.cfo !== 0 ? (f.cfo - f.capex) / cap : null;
  const reason = /银行|证券|保险|金融|信托|券商/.test(c.industry)
    ? "金融业不适用"
    : !f || !f.cfo || !f.profit || roe === null || margin === null || leverage === null
      ? "财务字段不全"
      : "";
  const checks = [roe !== null && roe >= 0.12, margin !== null && margin >= 0.08, conversion !== null && conversion >= 1, leverage !== null && leverage <= 0.6];
  const score = reason ? null : 25 * checks.filter(Boolean).length;
  return { c, pe, pb, roe, margin, conversion, leverage, fcf, score, reason, checks };
}
export type Bar = {
  date: string;
  close: number;
  open?: number;
  volume?: number;
  turnover?: number;
  distribution?: { cashPerShare: number; multiplier: number };
};
export type Prices = Record<string, Bar[]>;
type Point = { date: string; nav: number; benchmark: number; ideal?: number };
export { ResearchError };
const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
const mean = (a: number[]) => sum(a) / a.length;
function metrics(values: number[]) {
  const daily = values.slice(1).map((v, i) => v / values[i] - 1);
  let peak = 1,
    drawdown = 0;
  for (const x of values) {
    peak = Math.max(x, peak);
    drawdown = Math.min(drawdown, x / peak - 1);
  }
  const avg = mean(daily);
  const sd =
    daily.length >= 20 && daily.every(Number.isFinite)
      ? Math.sqrt(sum(daily.map((x) => (x - avg) ** 2)) / (daily.length - 1))
      : null;
  return {
    total: values.at(-1)! - 1,
    drawdown,
    vol: sd === null ? null : sd * Math.sqrt(252),
    sharpe: sd !== null && sd > 1e-10 ? (avg / sd) * Math.sqrt(252) : null,
  };
}
function indexed(bars: Bar[]) {
  return new Map(bars.filter((b) => Number.isFinite(b.close) && b.close > 0).map((b) => [b.date, b]));
}
export function sessions(index: Bar[], start: string, end: string) {
  const days = [...indexed(index).values()]
    .filter((x) => x.date <= end)
    .sort((a, b) => a.date.localeCompare(b.date));
  const first = days.findIndex((x) => x.date >= start);
  if (first < 0) throw new ResearchError("区间内尚无已收盘的交易日，请检查日期或稍后重试");
  if (first === 0 || Date.parse(start) - Date.parse(days[first - 1].date) > 20 * 86400000)
    throw new ResearchError("缺少起始日前的基准收盘价，请缩短区间");
  const range = days.slice(first - 1);
  if (
    Date.parse(end) - Date.parse(range.at(-1)!.date) > 12 * 86400000 ||
    range.some((b, i) => i > 0 && Date.parse(b.date) - Date.parse(range[i - 1].date) > 12 * 86400000)
  )
    throw new ResearchError("基准行情存在过长空档，请重新选择区间");
  return range;
}
// Use the same two adjacent benchmark sessions for both returns. Never bridge a gap.
export function correlations(prices: Prices, axis: Bar[]) {
  const symbols = Object.keys(prices);
  const rs = symbols.map((t) => {
    const bars = indexed(prices[t]);
    return axis.slice(1).map(({ date }, i) => {
      const a = bars.get(axis[i].date),
        b = bars.get(date);
      return a && b ? b.close / a.close - 1 : null;
    });
  });
  const matrix = rs.map((a) =>
    rs.map((b) => {
      const x: number[] = [],
        y: number[] = [];
      a.forEach((v, i) => {
        const w = b[i];
        if (v !== null && w !== null) {
          x.push(v);
          y.push(w);
        }
      });
      const n = x.length;
      if (n < 20) return { n, r: null };
      const mx = mean(x),
        my = mean(y);
      const denom = Math.sqrt(sum(x.map((v) => (v - mx) ** 2)) * sum(y.map((v) => (v - my) ** 2)));
      return {
        n,
        r:
          denom > 1e-15
            ? Math.min(1, Math.max(-1, sum(x.map((v, i) => (v - mx) * (y[i] - my))) / denom))
            : null,
      };
    }),
  );
  return { symbols, matrix };
}
export function report(
  points: Point[],
  prices: Prices,
  axis: Bar[],
  parts: { ticker: string; contribution: number; trades: number }[],
  pending = 0,
  execution?: ExecutionSummary,
) {
  return {
    points,
    portfolio: metrics(points.map((p) => p.nav)),
    index: metrics(points.map((p) => p.benchmark)),
    correlation: correlations(prices, axis),
    parts,
    pending,
    execution,
  };
}
export type Report = ReturnType<typeof report>;
export function performance(events: Entry[], benchmark: Bar[], prices: Prices, end: string): Report {
  const opening = events.find((e) => e.command.type === "open");
  if (!opening) throw new ResearchError("请先开立模拟账户");
  const start = new Date(Date.parse(opening.date) + 8 * 3600000).toISOString().slice(0, 10);
  const days = sessions(benchmark, start, end);
  const history = Object.entries(prices).map(([t, b]) => [t, indexed(b)] as const);
  let book = replay([]),
    next = 0;
  const points = [{ date: days[0].date, nav: 1, benchmark: 1 }];
  let base = days[0].close;
  for (const d of days.slice(1)) {
    const old = next,
      close = Date.parse(d.date + "T15:00:00+08:00");
    while (next < events.length && Date.parse(events[next].date) <= close) next++;
    if (old !== next) book = replay(events.slice(old, next), book);
    if (!book.capital) {
      points[0].date = d.date;
      base = d.close;
      continue;
    }
    const marks = Object.fromEntries(history.map(([t, b]) => [t, b.get(d.date)?.close]));
    const value = markBook(book, marks);
    if (value.estimated)
      throw new ResearchError(
        d.date + " 缺少 " + value.rows.find((r) => r.estimated)!.ticker + " 收盘价，无法连续计算净值",
      );
    points.push({ date: d.date, nav: value.nav / book.capital, benchmark: d.close / base });
  }
  if (points.length === 1) throw new ResearchError("账户开立后尚未收盘，下一交易日收盘后可查看净值");
  const held = Object.fromEntries(Object.entries(prices).filter(([t]) => book.positions[t]?.shares > 0));
  return report(
    points,
    held,
    days.filter((d) => d.date >= points[0].date),
    [],
    events.length - next,
  );
}
export function backtest(input: Backtest, benchmark: Bar[], prices: Prices): Report {
  const { start, end, tickers, strategy, feeBps } = input;
  const days = sessions(benchmark, start, end);
  if (input.execution) {
    const sim = simulateExecution(input, input.execution, days, benchmark, prices);
    return report(sim.points, sim.signals, days, sim.parts, 0, sim.summary);
  }
  const window = strategy === "hold" ? 0 : strategy === "ma20" ? 20 : 60;
  const fee = feeBps / 10000,
    weight = 1 / tickers.length;
  const sleeves = tickers.map((ticker) => {
    const bars = indexed(prices[ticker] ?? []);
    const warm = [...bars.values()]
      .filter((b) => b.date < start)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-window);
    if (window && (warm.length < window || warm.at(-1)?.date !== days[0].date))
      throw new ResearchError(ticker + " 均线预热数据不足，请推迟起始日");
    return {
      ticker,
      bars,
      recent: window ? warm.map((b) => b.close) : [],
      cash: weight,
      qty: 0,
      value: weight,
      trades: 0,
    };
  });
  const points: Point[] = [{ date: days[0].date, nav: 1, benchmark: 1 }];
  for (const d of days.slice(1)) {
    for (const s of sleeves) {
      const bar = s.bars.get(d.date);
      if (!bar?.open || bar.open <= 0 || bar.volume === 0)
        throw new ResearchError(s.ticker + " 在 " + d.date + " 缺少可交易日线，请调整区间或标的");
      const long = !window || s.recent.at(-1)! > mean(s.recent);
      if (long && !s.qty) {
        s.qty = s.cash / (bar.open * (1 + fee));
        s.cash = 0;
        s.trades++;
      } else if (!long && s.qty) {
        s.cash = s.qty * bar.open * (1 - fee);
        s.qty = 0;
        s.trades++;
      }
      s.value = s.cash + s.qty * bar.close;
      if (window) {
        s.recent.shift();
        s.recent.push(bar.close);
      }
    }
    points.push({ date: d.date, nav: sum(sleeves.map((x) => x.value)), benchmark: d.close / days[0].close });
  }
  return report(
    points,
    prices,
    days,
    sleeves.map((s) => ({ ticker: s.ticker, trades: s.trades, contribution: s.value - weight })),
  );
}
