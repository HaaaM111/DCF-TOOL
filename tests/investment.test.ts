import test from "node:test";
import assert from "node:assert/strict";
import {
  forecastSchema,
  project,
  commandSchema,
  markBook,
  reviewFlags,
  replay,
  type Stock,
  type Command,
  type Entry,
  type Plan,
} from "../src/lib/investment";
import { rankBusinessPeers } from "../src/lib/business-peers";

const ticker = "603166.SH";
const stock: Stock = {
  ticker,
  id: "1",
  name: "标的",
  price: 30,
  eps: 2,
  industry: "传动",
  valuation: null,
  announcement: null,
};
const forecast = {
  eps: 2,
  price: 30,
  years: 3,
  hurdle: 15,
  cases: [
    { growth: 5, pe: 12, dividend: 0, weight: 25 },
    { growth: 15, pe: 18, dividend: 0, weight: 50 },
    { growth: 25, pe: 22, dividend: 0, weight: 25 },
  ],
};
const plan: Plan = {
  ticker,
  type: "plan",
  forecast,
  thesis: "逻辑",
  source: "年报",
  invalidation: "订单下滑",
  catalyst: "投产",
  reviewDate: "2026-12-10",
  revision: null,
};
const buy: Command = { type: "buy", ticker, quantity: 100, price: 30, fee: 5, note: "入账" };
const open: Command = { type: "open", amount: 10000 };
const review: Command = { type: "review", ticker, note: "复核", result: "失效", reviewDate: "2027-06-01" };
function events(...commands: Command[]): Entry[] {
  return commands.map((command, i) => ({
    seq: i + 1,
    date: "2026-12-02",
    snapshot: stock,
    command: commandSchema.parse(command),
  }));
}

test("returns use end EPS and dividends, discount weighted proceeds, not current intrinsic value", () => {
  const r = project(forecastSchema.parse(forecast));
  assert.ok(Math.abs(r.cases[1].limit - 36) < 1e-8);
  assert.ok(Math.abs(r.cases[1].exit - 54.7515) < 1e-8);
  const div = project({ ...forecast, cases: forecast.cases.map((c) => ({ ...c, dividend: 2 })) });
  assert.ok(Math.abs(div.weighted - r.weighted - 2) < 1e-8);
  assert.equal(project({ ...forecast, cases: [...forecast.cases].reverse() }).ordered, false);
});
test("server validation rejects malformed investment assumptions and trading instructions", () => {
  for (const invalid of [
    { ...forecast, eps: 0 },
    { ...forecast, years: -2 },
    { ...forecast, price: 1.123 },
    { ...forecast, cases: forecast.cases.map((c) => ({ ...c, weight: 33 })) },
  ])
    assert.ok(!forecastSchema.safeParse(invalid).success);
  for (const invalid of [
    { ...buy, quantity: -1 },
    { ...buy, quantity: 1.1 },
    { ...buy, fee: -1 },
    { ...buy, ticker: "../" },
    { ...buy, owner: "other" },
  ])
    assert.ok(!commandSchema.safeParse(invalid).success);
});
test("cash and cost reconcile on partial sale, dividend, plan revision and liquidation", () => {
  const sale: Command = { ...buy, type: "sell", price: 35, quantity: 40 };
  const history = events(
    open,
    plan,
    buy,
    sale,
    { type: "dividend", ticker, amount: 9, note: "分红" },
    { ...plan, thesis: "新版" },
  );
  const book = replay(history),
    p = book.positions[ticker];
  assert.equal(p.shares, 60);
  assert.equal(p.cost, 180300);
  assert.equal(p.realized, 19300);
  assert.equal(p.version, 6);
  assert.equal(book.fees, 1000);
  const marked = markBook(book, { [ticker]: 32 });
  assert.equal(marked.nav, 1031900);
  assert.equal(marked.rows[0].contribution, 31900);
  assert.equal(markBook(book, {}).estimated, true);
  const closed = replay([...history, { ...history[3], seq: 7, command: { ...sale, quantity: 60 } }]);
  assert.equal(closed.positions[ticker].cost, 0);
  assert.equal(closed.cash, 1049400);
});
test("cash deficit, oversell, missing decision, duplicate opening and invalidated thesis block buys", () => {
  assert.throws(() => replay(events(open, buy)));
  assert.throws(() => replay(events(open, open)));
  assert.throws(() => replay(events(open, plan, { ...buy, quantity: 500 })));
  assert.throws(() => replay(events(open, plan, buy, { ...buy, type: "sell", quantity: 101 })));
  assert.throws(() => replay(events(open, plan, review, buy)));
  assert.doesNotThrow(() => replay(events(open, plan, buy, review, { ...buy, type: "sell" })));
});
test("review flags compare to previously checked information and date", () => {
  const p = replay(events(plan)).positions[ticker];
  const updated = { ...stock, eps: 1, announcement: { id: "news", date: "2026-12-02", title: "公告" } };
  assert.deepEqual(reviewFlags(p, updated, "2026-12-11"), ["复核到期", "档案 EPS 变化", "新增公告"]);
  const checked = replay([
    ...events(plan),
    { seq: 2, date: "2026-12-11", snapshot: updated, command: { ...review, result: "维持" } },
  ]);
  assert.deepEqual(reviewFlags(checked.positions[ticker], updated, "2026-12-11"), []);
});
test("peers share both subindustry and product, deduplicate and exclude the subject", () => {
  const own = { ticker, name: "标的", board: "汽车-动力", business: "精密齿轮和汽车离合器生产销售" };
  const same = { ...own, ticker: "600001.SH", business: "齿轮制造与加工" };
  const ranked = rankBusinessPeers(own, [
    own,
    same,
    same,
    { ...own, ticker: "600002.SH", board: "其他" },
    { ...own, ticker: "600003.SH", business: "汽车玻璃生产销售" },
    { ...own, ticker: "600004.SH" },
  ]);
  assert.deepEqual(
    ranked.map((p) => p.ticker),
    ["600004.SH", "600001.SH"],
  );
  assert.match(ranked[0].reason, /齿轮/);
});
