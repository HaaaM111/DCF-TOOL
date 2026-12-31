import test from "node:test";
import assert from "node:assert/strict";
import { quality, performance, researchInput, backtest, correlations } from "../src/lib/investment-analytics";
import { replay, type Entry, type Stock } from "../src/lib/investment";
import { parseReview } from "../src/lib/thesis-review";
import { parseMarketNews } from "../src/lib/market-news";

const ticker = "603166.SH";
const stock: Stock = {
  ticker,
  id: "1",
  name: "测试",
  industry: "机械",
  price: 10,
  eps: 2,
  valuation: null,
  announcement: null,
  financials: { profit: 2, book: 10, sales: 20, shares: 1, cfo: 3, debt: 4, capex: 1 },
};
const days = Array.from({ length: 68 }, (_, i) => ({
  date: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10),
  open: 10,
  close: 10 + (i % 3),
}));
const q = {
  mode: "backtest" as const,
  tickers: [ticker],
  start: days[21].date,
  end: days[22].date,
  strategy: "hold" as const,
  feeBps: 10,
};
test("quality factors use comparable units and skip inapplicable sectors", () => {
  const x = quality(stock);
  assert.equal(x.score, 100);
  assert.equal(x.fcf, 0.2);
  assert.equal(x.pe, 5);
  assert.equal(quality({ ...stock, industry: "银行" }).score, null);
  assert.equal(quality({ ...stock, financials: undefined }).score, null);
});
test("server schema rejects duplicate names and invalid dates", () => {
  assert.equal(researchInput.safeParse({ ...q, tickers: [ticker, ticker] }).success, false);
  assert.equal(researchInput.safeParse({ ...q, end: "2025-02-29" }).success, false);
  assert.equal(researchInput.safeParse({ ...q, feeBps: -1 }).success, false);
});
test("backtest fee, attribution and price gaps", () => {
  const r = backtest(q, days, { [ticker]: days });
  assert.ok(Math.abs(r.portfolio.total - (11 / 10.01 - 1)) < 1e-10);
  assert.equal(r.parts[0].contribution, r.portfolio.total);
  assert.equal(r.portfolio.sharpe, null);
  assert.throws(() => backtest(q, days, { [ticker]: days.slice(0, 22) }), /缺少/);
  assert.throws(() => backtest(q, [], {}), /收盘/);
});
test("MA signal uses only prior close, exits at next open and charges both sides", () => {
  const bars = days.map((d, i) => ({
    ...d,
    close: i === 20 ? 12 : i === 21 ? 8 : 10,
    open: i === 22 ? 9 : 10,
  }));
  const r = backtest({ ...q, strategy: "ma20" }, days, { [ticker]: bars });
  assert.equal(r.parts[0].trades, 2);
  assert.ok(Math.abs(r.portfolio.total - ((9 * 0.999) / 10.01 - 1)) < 1e-10);
  assert.ok(Math.abs(r.portfolio.drawdown - (8 / 10.01 - 1)) < 1e-10);
});
test("pairwise alignment drops both returns around a missing close", () => {
  const co = correlations({ a: days, b: days.filter((_, i) => i !== 32) }, days);
  assert.equal(co.matrix[0][1].n, 65);
  assert.equal(co.matrix[0][1].r, 1);
  assert.equal(correlations({ a: days }, days.slice(0, 19)).matrix[0][0].r, null);
});
test("after-close entries wait until next close, no mutation or fill proxies", () => {
  const scenario = { growth: 5, pe: 10, weight: 25, dividend: 0 };
  const entries: Entry[] = [
    { seq: 1, date: "2025-01-02T06:59:00Z", snapshot: null, command: { type: "open", amount: 1000 } },
    {
      seq: 2,
      date: "2025-01-02T07:01:00Z",
      snapshot: stock,
      command: {
        type: "plan",
        ticker,
        thesis: "增长",
        invalidation: "下滑",
        source: "年报",
        catalyst: "放量",
        revision: null,
        reviewDate: "2025-04-01",
        forecast: {
          price: 10,
          eps: 2,
          hurdle: 10,
          years: 3,
          cases: [scenario, { ...scenario, weight: 50 }, scenario],
        },
      },
    },
    {
      seq: 3,
      date: "2025-01-02T07:02:00Z",
      snapshot: stock,
      command: { type: "buy", ticker, quantity: 10, price: 10, fee: 1, note: "模拟" },
    },
  ];
  const prior = replay(entries.slice(0, 2));
  assert.deepEqual(replay(entries.slice(2), prior), replay(entries));
  assert.equal(prior.positions[ticker].shares, 0);
  const r = performance(entries, days, { [ticker]: days }, days[2].date);
  assert.deepEqual(
    r.points.map((p) => p.nav),
    [1, 1, 1.019],
  );
  assert.equal(r.portfolio.drawdown, 0);
  assert.equal(performance(entries, days, {}, days[1].date).pending, 2);
  assert.throws(() => performance(entries, days, {}, days[2].date), /缺少/);
});
test("review checks references and rejects invented numbers", () => {
  const evidence = { thesis: "增长", invalidation: "回落" };
  const row = { question: "哪项指标能证实假设？", ref: "thesis" };
  const result = { bull: row, bear: { ...row, ref: "invalidation" }, check: row };
  assert.ok(parseReview(JSON.stringify(result), evidence));
  assert.ok(
    parseReview(JSON.stringify({ ...result, check: { ...row, question: "能否核验？如何跟踪？" } }), evidence),
  );
  assert.equal(parseReview(JSON.stringify(result), { thesis: "增长" }), null);
  assert.equal(
    parseReview(JSON.stringify({ ...result, check: { ...row, question: "是否增长20%？" } }), evidence),
    null,
  );
});
test("strip source wrappers but preserve company names in news", () => {
  const news = parseMarketNews(
    {
      data: {
        fastNewsList: [
          {
            code: "202611203936156662",
            showTime: "2026-11-20 16:59:10",
            title: "【东方财富Choice数据】东方财富发布财报（来源：财联社）",
          },
        ],
      },
    },
    Date.parse("2026-11-20T09:00:00Z"),
  );
  assert.equal(news[0].title, "东方财富发布财报");
});
