import { test } from "node:test";
import assert from "node:assert/strict";
import { backtest, researchInput, type Backtest, type Bar } from "../src/lib/investment-analytics";
import { checksSchema, compareChecks, historyChecks, type Check } from "../src/lib/investment-checks";
import { commandSchema, type Entry, type Plan, type Stock } from "../src/lib/investment";
const ticker = "603786.SH";
const days: Array<Bar> = Array.from({ length: 25 }, (_, i) => ({
  date: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10),
  open: 10,
  close: 10,
  turnover: 10000000,
  volume: 10000,
}));
const config = { capital: 10000, slippageBps: 0, participation: 1 };
const q: Backtest = {
  mode: "backtest",
  strategy: "hold",
  feeBps: 0,
  start: days[1].date,
  end: days[2].date,
  tickers: [ticker],
  execution: config,
};
function simulate(bars: Bar[], args: Backtest = q) {
  return backtest(args, days, { [args.tickers[0]]: bars });
}
test("whole lots, fee and slippage consume cash once with mark to close", () => {
  const r = simulate(days, { ...q, feeBps: 5, execution: { ...config, slippageBps: 5 } });
  assert.equal(r.execution?.fees, 4.5);
  assert.equal(r.execution?.slippage, 4.5);
  assert.equal(r.execution?.cash, 991);
  assert.equal(r.execution?.journal[0].quantity, 900);
  assert.ok(Math.abs(r.portfolio.total + 0.0009) < 1e-12);
  assert.ok(Math.abs(r.execution!.idealReturn) < 1e-12);
});
test("opening at upper band blocks buys and rechecks next open; ChiNext uses distinct band", () => {
  const bars = days.map((x, i) => (i === 1 ? { ...x, open: 11 } : x));
  const r = simulate(bars);
  assert.equal(r.execution?.blocked, 1);
  assert.equal(r.execution?.journal[0].quantity, 0);
  assert.equal(r.execution?.journal[1].quantity, 1000);
  assert.equal(simulate(bars, { ...q, tickers: ["300001.SZ"] }).execution?.blocked, 0);
});
test("STAR initial quantity minimum and single share increments", () => {
  const star = { ...q, tickers: ["688001.SH"] };
  assert.equal(simulate(days, { ...star, execution: { ...config, capital: 1999 } }).execution?.blocked, 2);
  assert.equal(
    simulate(days, { ...star, execution: { ...config, capital: 2010 } }).execution?.journal[0].quantity,
    201,
  );
});
test("only prior turnover limits fills, unfilled amount may complete on next signal", () => {
  const r = simulate(days.map((x, i) => (i === 0 ? { ...x, turnover: 200000 } : x)));
  assert.deepEqual(
    r.execution?.journal.map((x) => x.quantity),
    [200, 800],
  );
  assert.equal(r.execution?.partial, 1);
  assert.equal(r.execution?.cash, 0);
});
test("a blocked MA sell preserves overnight exposure and retries", () => {
  const bars = days.map((b, i) =>
    i === 19
      ? { ...b, close: 10.5 }
      : i === 20
        ? { ...b, close: 9.9 }
        : i === 21
          ? { ...b, open: 8.91, close: 9 }
          : i === 22
            ? { ...b, open: 9, close: 9 }
            : b,
  );
  const r = simulate(bars, { ...q, strategy: "ma20", start: days[20].date, end: days[22].date });
  assert.deepEqual(
    r.execution?.journal.map((x) => x.quantity),
    [1000, 0, 1000],
  );
  assert.equal(r.execution?.cash, 9000);
  assert.equal(r.parts[0].trades, 2);
});
test("stock dividends and cash dividends maintain equity on an unchanged ex-date", () => {
  const bars = days.map((b, i) =>
    i === 2 ? { ...b, open: 7, close: 7, distribution: { multiplier: 1.4, cashPerShare: 0.2 } } : b,
  );
  const r = simulate(bars);
  assert.equal(r.execution?.distributions, 1);
  assert.equal(r.execution?.cash, 200);
  assert.equal(r.portfolio.total, 0);
  assert.ok(Math.abs(r.execution!.idealReturn) < 1e-12);
});
test("protect against missing dates, invalid params and absent turnover", () => {
  assert.throws(() => simulate(days.slice(1)), /日线/);
  assert.throws(() => simulate(days.map((b, i) => (i === 0 ? { ...b, turnover: 0 } : b))), /成交额/);
  assert.equal(researchInput.safeParse({ ...q, execution: { ...config, participation: 0 } }).success, false);
  assert.equal(researchInput.safeParse({ ...q, execution: { ...config, slippageBps: -1 } }).success, false);
  assert.equal(researchInput.safeParse({ ...q, execution: { ...config, capital: 1e10 } }).success, false);
});
test("attribution matches capital with uneven sleeves and account sizes", () => {
  const t = "000001.SZ";
  const r = backtest(
    { ...q, execution: { ...config, capital: 10001 }, tickers: [ticker, t, "600001.SH"], feeBps: 5 },
    days,
    { [ticker]: days, [t]: days, "600001.SH": days },
  );
  assert.ok(Math.abs(r.parts.reduce((a, x) => a + x.contribution, 0) - r.portfolio.total) < 1e-10);
});
const c: Stock = {
  id: "1",
  ticker,
  name: "样本",
  price: 10,
  eps: 1.5,
  industry: "汽车",
  valuation: null,
  announcement: null,
};
const checks: Check[] = [{ metric: "eps", op: "gte", threshold: 1.5 }];
const plan: Plan = {
  type: "plan",
  ticker,
  thesis: "研究",
  source: "报告",
  invalidation: "偏差",
  catalyst: "验证",
  revision: null,
  reviewDate: "2026-11-10",
  forecast: {
    price: 10,
    eps: 1.5,
    years: 3,
    hurdle: 10,
    cases: [25, 50, 25].map((weight) => ({ growth: 5, weight, pe: 10, dividend: 0 })),
  },
  checks,
};
test("threshold boundaries, missing data and old plan compatibility", () => {
  assert.equal(commandSchema.safeParse({ ...plan, checks: undefined }).success, true);
  assert.equal(checksSchema.safeParse([...checks, ...checks]).success, false);
  assert.equal(compareChecks(checks, c, c)[0].met, true);
  assert.equal(compareChecks(checks, c, { ...c, eps: 1 })[0].met, false);
  assert.equal(compareChecks(checks, c, undefined)[0].met, null);
});
test("review history anchored to plan version and observation snapshot", () => {
  const rev: Entry["command"] = {
    type: "review",
    ticker,
    note: "检查",
    result: "观察",
    reviewDate: "2026-12-10",
  };
  const events: Entry[] = [
    plan,
    rev,
    { ...plan, checks: [{ metric: "eps", op: "gte", threshold: 0.9 }] as Check[] },
    rev,
  ].map((command, i) => ({ seq: i + 1, date: "2026-10-01", snapshot: { ...c, eps: i ? 1 : 1.5 }, command }));
  const record = historyChecks(events);
  assert.equal(record.get(2)?.rows[0].met, false);
  assert.equal(record.get(2)?.version, 1);
  assert.equal(record.get(4)?.version, 3);
  assert.equal(record.get(4)?.rows[0].met, true);
});

test("unexplained discontinuities stop the run instead of inventing shares", () => {
  const bars = days.map((b, i) => (i === 2 ? { ...b, open: 3.33, close: 3.33 } : b));
  assert.throws(() => simulate(bars), /权益分派/);
});
test("a ten-for-twenty bonus and distribution use the ex-date opening share count", () => {
  const bars = days.map((b, i) =>
    i === 2 ? { ...b, open: 3.2, close: 3.2, distribution: { cashPerShare: 0.4, multiplier: 3 } } : b,
  );
  const result = simulate(bars);
  assert.equal(result.execution?.cash, 400);
  assert.equal(result.execution?.journal[1].quantity, 2000);
  assert.equal(result.execution?.journal[1].shares, 3000);
  assert.equal(result.portfolio.total, 0);
});
test("an ordinary price move never triggers a distribution or reinvests spare change", () => {
  const bars = days.map((b, i) => (i === 2 ? { ...b, open: 9.1, close: 9.2 } : b));
  const result = simulate(bars, { ...q, execution: { ...config, capital: 10999 } });
  assert.equal(result.execution?.distributions, 0);
  assert.equal(result.parts[0].trades, 1);
});
