import test from "node:test";
import assert from "node:assert/strict";
import {
  meeting,
  meetingInput,
  parseQuestions,
  parseDebate,
  type Facts,
} from "../src/lib/investment-committee";
import { minute, reviewMinutes } from "../src/lib/investment-minutes";
import { replay, type Stock, type Plan, type Command } from "../src/lib/investment";
import type { MarketQuotes } from "../src/lib/market-quote";
import type { IndustrySnapshot } from "../src/lib/industry-snapshot";
const ticker = "603166.SH",
  today = "2026-12-25";
const stock: Stock = {
  ticker,
  id: "a",
  name: "测试",
  industry: "曲轴",
  eps: 1,
  valuation: null,
  price: 11,
  announcement: null,
};
const tickers = [ticker, "600002.SH", "600003.SH", "600004.SH", "600005.SH"];
const group = {
  industry: "曲轴",
  business: "曲轴",
  candidates: tickers.map((ticker) => ({ ticker, name: ticker, reason: "业务相似" })),
};
const feed = tickers.map((ticker, i) => ({
  ticker,
  stale: false,
  excluded: 0,
  synced: "2026-12-01T00:00:00Z",
  rows: [
    {
      ticker,
      period: "2026-09-30",
      available: "2026-10-30",
      captured: "2026-11-01T00:00:00Z",
      notice: "2026-10-28",
      updated: "2026-10-30",
      revenue: 1e9,
      profit: 1e8,
      growth: i || 10,
      roe: i || 2,
      margin: i || 8,
    },
  ],
}));
const snapshot: IndustrySnapshot = {
  industry: "曲轴",
  currency: "CNY",
  period: "2025-12-31",
  date: today,
  collectedAt: "2026-12-25T09:00:00Z",
  excluded: [],
  samples: group.candidates.map((p, i) => ({
    ...p,
    close: i ? 16 : 10,
    shares: 10,
    marketCap: i ? 160 : 100,
    netIncome: 10,
    revenue: 50,
    equity: 45,
    ebit: null,
    ebitda: null,
    netCash: null,
    financialSource: "eastmoney",
    quoteSource: "eastmoney",
    cashSource: null,
    supplementalSource: null,
  })),
};
const plan: Plan = {
  type: "plan",
  ticker,
  revision: null,
  catalyst: "投产",
  invalidation: "订单下降",
  thesis: "私密计划",
  source: "财报",
  reviewDate: "2027-01-01",
  forecast: {
    price: 20,
    eps: 1,
    years: 1,
    hurdle: 10,
    cases: [10, 15, 20].map((pe, i) => ({ pe, dividend: 0, growth: 0, weight: i === 1 ? 50 : 25 })),
  },
};
const quote: MarketQuotes = {
  [ticker]: { price: 10, date: today, kind: "daily-close", source: "eastmoney" },
};
const open: Command = { type: "open", amount: 100000 };
const book = (...items: Command[]) =>
  replay(items.map((command, i) => ({ command, date: today, snapshot: stock, seq: i + 1 })));
const evaluate = (b = book(open, plan), prices = quote, rows = feed, s = snapshot) =>
  meeting(stock, [stock], b, prices, rows, group, s, null, today);
test("committee excludes subject and enforces same-period quorum on each metric", () => {
  const m = evaluate();
  assert.equal(m.data.factors[0].center, 2.5);
  assert.equal(m.data.above, 2);
  assert.ok(m.focus.some((x) => x.includes("折价原因")));
  assert.equal(m.relative?.price, 16);
  assert.equal(m.valuation, null);
  assert.equal(m.state, "可模拟预演");
  assert.equal(m.plan?.annualized, 0.5);
  assert.ok(!JSON.stringify(m.facts).includes(plan.thesis));
  const mixed = structuredClone(feed);
  mixed[2].rows[0].period = "2026-06-30";
  mixed[3].stale = true;
  const insufficient = evaluate(undefined, quote, mixed);
  assert.equal(insufficient.data.matched, 0);
  assert.equal(insufficient.state, "继续观察");
});
test("late correction, no quote, old multiples or stale subject cannot become an actionable preview", () => {
  const modified = structuredClone(feed);
  modified[0].rows.push({ ...modified[0].rows[0], growth: 99, available: "2027-01-01" });
  assert.equal(evaluate(undefined, quote, modified).data.own?.growth, 10);
  modified[0].stale = true;
  assert.equal(evaluate(undefined, quote, modified).state, "继续观察");
  assert.equal(evaluate(undefined, {}).plan?.annualized, null);
  assert.equal(evaluate(undefined, quote, feed, { ...snapshot, date: "2026-12-24" }).state, "继续观察");
});
test("replay remains read-only, risk gates, overdue review and invalidations precede a preview", () => {
  const b = book(open, plan),
    copy = structuredClone(b);
  evaluate(b);
  assert.deepEqual(b, copy);
  assert.equal(evaluate(book()).state, "待建计划");
  assert.equal(evaluate(book(plan)).state, "待核仓位");
  assert.equal(evaluate(book(open, { ...plan, reviewDate: today })).state, "待复核");
  assert.equal(
    evaluate(book(open, { ...plan, checks: [{ metric: "eps", op: "gte", threshold: 2 }] })).state,
    "待复核",
  );
  assert.equal(
    evaluate(
      book(open, plan, { ticker, type: "review", reviewDate: "2027-01-01", note: "复核", result: "失效" }),
    ).state,
    "待复核",
  );
});
test("P&L bridge includes fees, partial sales and dividends and never imputes missing quotes", () => {
  const buy: Command = { ticker, type: "buy", price: 9, quantity: 200, fee: 2, note: "测试" };
  const a = minute(evaluate(book(open, plan, buy)), 3, null);
  const b = book(
    open,
    plan,
    buy,
    { ticker, type: "dividend", amount: 30, note: "分红" },
    { ticker, type: "sell", price: 11, quantity: 100, fee: 1, note: "测试" },
  );
  const diff = reviewMinutes(minute(evaluate(b), 5, null), a);
  assert.deepEqual([diff.realized, diff.floating, diff.dividends, diff.total], [198, -99, 30, 129]);
  assert.equal(reviewMinutes(minute(evaluate(b, {}), 5, null), a).total, null);
  assert.throws(() => reviewMinutes(a, { ...a, ticker: "000001.SZ" }));
});
test("comparisons detect restatements but never compare YTD ratios from different quarter ends", () => {
  const a = minute(evaluate(), 2, null);
  assert.ok(reviewMinutes({ ...a, margin: 6 }, a).changes.some((x) => x.includes("毛利率变化")));
  assert.ok(
    !reviewMinutes({ ...a, margin: 6, period: "2026-12-31" }, a).changes.some((x) =>
      x.includes("毛利率变化"),
    ),
  );
});
test("AI role references, distinct sides, numbers and instructions are checked", () => {
  const facts: Facts = { sector: "行业", filing: "财务", change: "同比" };
  const valid = {
    industry: { ref: "sector", question: "若下游转弱是否影响订单？" },
    company: { ref: "filing", question: "若成本上升是否影响利润率？" },
    bull: { ref: "change", question: "若毛利率改善能否持续？" },
    bear: { ref: "sector", question: "若竞争加剧是否影响定价？" },
  };
  const parse = (x: unknown) => parseDebate(JSON.stringify(x), facts);
  assert.ok(parse(valid));
  for (const field of [
    { ref: "change" },
    { ref: "notice" },
    { question: "预计明年增长２０％吗？" },
    { question: "是否应立刻买入这家公司？" },
    { question: valid.company.question },
  ])
    assert.equal(parse({ ...valid, bear: { ...valid.bear, ...field } }), null);
  assert.equal(parseDebate("not JSON", facts), null);
});
test("reject client ownership, orders and uploaded committee evidence", () => {
  const input = { action: "debate", version: 0, ticker };
  assert.ok(meetingInput.safeParse(input).success);
  for (const x of [{ action: "buy" }, { ticker: "BAD" }, { version: -1 }, { facts: {} }, { owner: "admin" }])
    assert.equal(meetingInput.safeParse({ ...input, ...x }).success, false);
});
test("questions are bound to server evidence, trailing explanations are discarded", () => {
  const facts: Facts = { sector: "供应链", filing: "财报", factors: "排名", relative: "倍数" };
  const questions = {
    industry: "下游需求下降如何影响订单？",
    company: "如何验证现金流的质量？额外解释不会入库。",
    bull: "优势能否在后续报告期延续？",
    bear: "如何验证折价风险是否消退。",
  };
  const out = parseQuestions(JSON.stringify(questions), facts);
  assert.equal(out?.bull.ref, "factors");
  assert.equal(out?.company.question, "如何验证现金流的质量？");
  assert.equal(out?.bear.ref, "relative");
  assert.equal(parseQuestions(JSON.stringify({ ...questions, company: "利润率达到20%了吗？" }), facts), null);
  assert.equal(parseQuestions(JSON.stringify({ ...questions, bear: "预计经营质量持续提升。" }), facts), null);
});
