import assert from "node:assert/strict";
import test from "node:test";
import { forecastBrief, sizePosition, sizingRequest } from "../src/lib/investment-sizing";
import { replay, type Stock, type Plan, type Book } from "../src/lib/investment";
import type { Snapshot } from "../src/lib/investment-forecast";
import type { MarketQuotes } from "../src/lib/market-quote";
import { groups, modules } from "../src/app/(terminal)/investment/navigation";
const ticker = "603786.SH",
  today = "2026-10-22";
const stock: Stock = {
  ticker,
  name: "样本",
  id: "1",
  industry: "零部件",
  eps: 1,
  price: 10,
  valuation: null,
  announcement: null,
};
const plan: Plan = {
  type: "plan",
  ticker,
  thesis: "逻辑",
  revision: null,
  invalidation: "失效",
  source: "假设",
  catalyst: "催化",
  reviewDate: "2027-10-01",
  forecast: {
    price: 8,
    eps: 1,
    years: 1,
    hurdle: 0,
    cases: [8, 16, 24].map((pe, i) => ({ pe, growth: 0, dividend: 0, weight: i === 1 ? 50 : 25 })),
  },
};
const params = { weight: 10, budget: 1, stress: 20, discount: 15 };
const quotes: MarketQuotes = {
  [ticker]: { kind: "daily-close", date: today, source: "eastmoney", price: 10 },
};
function setup() {
  return replay([
    { seq: 1, date: today, command: { type: "open", amount: 100000 }, snapshot: null },
    { seq: 2, date: today, command: plan, snapshot: stock },
  ]);
}
function run(book: Book, overrides = {}, marks = quotes, company = stock) {
  return sizePosition(book, [company], marks, today, company, { ...params, ...overrides }, null, null);
}
test("四组导航模块唯一，兼容原 13 个模块和深链接", () => {
  const all = groups.flatMap((x) => x.items).sort((a, b) => a - b);
  assert.deepEqual(
    all,
    modules.map((_, i) => i),
  );
  assert.equal(new Set(modules.map((m) => m[0])).size, 18);
  assert.deepEqual(modules.slice(15).map(m=>m[0]),['announcements','agent','financials']);
  assert.deepEqual(groups.find(g=>g.name==='组合管理')?.items,[1,13,8,6,5]);
  assert.equal(modules[12][0], "forecast");
  assert.equal(modules[1][0], "portfolio");
});
test("以当前报价重算折价和单只压力预算，不改账本", () => {
  const b = setup(),
    before = JSON.stringify(b);
  const r = run(b);
  assert.equal(r.margin, 0.375);
  assert.equal(r.calculation?.binding, "压力损失预算");
  assert.equal(r.calculation?.trade, 500);
  assert.equal(r.calculation?.loss, 1000);
  assert.equal(r.calculation?.cash, 95000);
  assert.equal(JSON.stringify(b), before);
  assert.equal(run(b, { discount: 40 }).calculation?.trade, 0);
  assert.equal(run(b, { budget: 0 }).calculation?.trade, 0);
});
test("同日经营估值可以约束上限，历史复算不会替代计划", () => {
  const valuation = { asOf: today, cutoff: today, revision: "r", value: 9, retrospective: false };
  assert.equal(run(setup(), {}, quotes, { ...stock, valuation }).anchor, 9);
  for (const v of [
    { ...valuation, retrospective: true },
    { ...valuation, asOf: "2025-12-31" },
    { ...valuation, cutoff: "2026-10-24" },
  ])
    assert.equal(run(setup(), {}, quotes, { ...stock, valuation: v }).anchor, 16);
});
test("行业额度扣除同行持仓，现金底线与单只上限独立生效", () => {
  const b = setup();
  const t = "603166.SH";
  b.positions[t] = { ...b.positions[ticker], ticker: t, shares: 4800, snapshot: { ...stock, ticker: t } };
  b.cash -= 4800000;
  const marks = { ...quotes, [t]: quotes[ticker] };
  assert.equal(run(b, {}, marks).calculation?.trade, 200);
  assert.equal(run(b, {}, marks).calculation?.binding, "行业剩余额度");
  const x = setup();
  x.policy = { ...x.policy, reserve: 95 };
  assert.equal(run(x, { budget: 10 }, quotes).calculation?.binding, "现金底线");
  x.policy.single = 4;
  assert.equal(run(x, { budget: 10 }).calculation?.trade, 400);
});
test("报价过期、未来、跨日或缺失均不出股数", () => {
  const b = setup();
  for (const date of ["2026-10-23", "2026-10-01", "invalid"]) {
    assert.equal(run(b, {}, { [ticker]: { ...quotes[ticker]!, date } }).calculation, null);
  }
  assert.equal(run(b, {}, {}).calculation, null);
  b.positions["603166.SH"] = { ...b.positions[ticker], ticker: "603166.SH", shares: 100 };
  assert.equal(
    run(b, {}, { ...quotes, "603166.SH": { ...quotes[ticker]!, date: "2026-10-21" } }).calculation,
    null,
  );
  assert.equal(run(replay([])).calculation, null);
});
test("已失效或复核到期不增加仓位，减仓草稿不清零碎股", () => {
  const b = setup(),
    p = b.positions[ticker];
  p.due = today;
  assert.equal(run(b).calculation?.trade, 0);
  p.status = "失效";
  p.shares = 1098;
  b.cash -= 1098000;
  const c = run(b).calculation!;
  assert.equal(c.trade, -500);
  assert.equal(c.residual, 98);
  assert.equal(c.target, 598);
  assert.equal(run(b, { weight: 0 }).calculation?.target, 0);
});
test("新预测触发复核，预期差不直接转为交易信号，亏损不推增长", () => {
  const snapshot = {
    at: today + "T05:00:00.000Z",
    rows: [
      { year: 2026, eps: 2 },
      { year: 2027, eps: 2.2 },
      { year: 2028, eps: 2.42 },
    ],
    inputs: { exitPE: 15 },
    consensus: [{ year: 2026, eps: 1 }],
  } as Snapshot;
  const f = forecastBrief(snapshot, 1);
  assert.equal(f.gap, 1);
  assert.ok(Math.abs(f.growth! - 10) < 1e-7);
  const result = (time: string) =>
    sizePosition(setup(), [stock], quotes, today, stock, params, f, today + time);
  assert.equal(result("T01:00:00.000Z").calculation?.trade, 0);
  assert.equal(result("T07:00:00.000Z").calculation?.trade, 500);
  snapshot.rows[0].eps = -1;
  assert.equal(forecastBrief(snapshot, 1).growth, null);
});
test("拒绝客户端覆盖价格、持仓、风险政策及越界比率", () => {
  const req = { ticker, params, version: 2 };
  assert.ok(sizingRequest.safeParse(req).success);
  for (const x of [
    { ticker: "unknown" },
    { version: -1 },
    { price: 10 },
    { shares: 50 },
    { params: { ...params, stress: 0 } },
    { params: { ...params, weight: "10" } },
    { params: { ...params, budget: 101 } },
    { params: { ...params, policy: {} } },
  ])
    assert.ok(!sizingRequest.safeParse({ ...req, ...x }).success);
});
