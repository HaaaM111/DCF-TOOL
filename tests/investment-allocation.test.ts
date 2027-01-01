import { parseBatch, batchFallback } from "../src/lib/public-snapshot";
import test from "node:test";
import assert from "node:assert/strict";
import { optimize, covariance, allocate } from "../src/lib/investment-allocation";
import { checkBuy, policySchema, initialPolicy, buyLot } from "../src/lib/investment-risk";
import { replay, commandSchema, type Entry, type Stock, type Plan } from "../src/lib/investment";
import { researchInput } from "../src/lib/investment-analytics";
import { resolveFinancials, resolveQuote, resolveAnnualCashFlow } from "../src/lib/data-source";
import { hasIfindCredentials } from "../src/lib/ifind-client";
import { preferredSnapshots } from "../src/lib/market-quote-service";
import type { MarketQuotes } from "../src/lib/market-quote";
const ticker = "603786.SH";
const stock: Stock = {
  id: "1",
  name: "科博达",
  ticker,
  industry: "汽车电子",
  price: 10,
  eps: 2,
  valuation: null,
  announcement: null,
};
const plan: Plan = {
  type: "plan",
  ticker,
  thesis: "增长",
  invalidation: "下滑",
  source: "年报",
  catalyst: "扩产",
  reviewDate: "2027-01-01",
  revision: null,
  forecast: {
    price: 10,
    years: 3,
    hurdle: 12,
    eps: 1,
    cases: [25, 50, 25].map((weight) => ({ growth: 5, pe: 10, weight, dividend: 0 })),
  },
};
const events: Entry[] = [
  { seq: 1, date: "2025-01-01", command: { type: "open", amount: 10000 }, snapshot: null },
  { seq: 2, date: "2025-01-01", command: plan, snapshot: stock },
];
const book = replay(events);
const day = "2025-01-03";
const quotes: MarketQuotes = { [ticker]: { date: day, price: 10, kind: "daily-close", source: "eastmoney" } };
const buy = { type: "buy" as const, quantity: 200, ticker, price: 10, fee: 5, note: "模拟" };
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-6, x + " vs " + y);
test("two independent assets get the inverse variance solution with a fixed cash floor", () => {
  const r = optimize(
    [
      [1, 0],
      [0, 4],
    ],
    ["A", "B"],
    { ...initialPolicy, single: 100, sector: 100 },
  );
  near(r.weights[0], 0.72);
  near(r.weights[1], 0.18);
  near(r.risk[0] + r.risk[1], 1);
  assert.ok(r.volatility < r.equalVol);
});
test("sector and security caps leave unallocatable capital as cash", () => {
  const r = optimize(
    [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    ["A", "A", "B"],
    { single: 30, sector: 40, reserve: 10, deviation: 10 },
  );
  near(r.budget, 0.7);
  near(r.weights[0], 0.2);
  near(r.weights[1], 0.2);
  near(r.weights[2], 0.3);
});
test("portfolio feasibility and no increase in volatility over capped equal weights", () => {
  for (let n = 2; n <= 12; n++) {
    const m = covariance(
      Array.from({ length: n }, (_, i) =>
        Array.from({ length: 60 }, (_, j) => Math.sin((i + 1) * j * 0.1) / 100),
      ),
    );
    const groups = Array.from({ length: n }, (_, i) => String(i % 3));
    const p = optimize(m, groups, initialPolicy);
    near(
      p.weights.reduce((a, x) => a + x, 0),
      p.budget,
    );
    assert.ok(p.weights.every((w) => w >= 0 && w <= 0.250001));
    for (const g of new Set(groups))
      assert.ok(p.weights.reduce((v, x, i) => v + (g === groups[i] ? x : 0), 0) < 0.500001);
    assert.ok(p.volatility <= p.equalVol + 1e-9);
  }
});
test("policy events are versioned and survive replay without retroactively changing fills", () => {
  const changed = replay(
    [
      {
        seq: 3,
        date: day,
        snapshot: null,
        command: { type: "policy", policy: { ...initialPolicy, single: 15 } },
      },
    ],
    book,
  );
  assert.equal(book.policy.single, 25);
  assert.equal(changed.policy.single, 15);
  assert.equal(checkBuy(book, [stock], quotes, buy, day).blocked.length, 0);
  assert.match(checkBuy(changed, [stock], quotes, buy, day).blocked.join(), /单只/);
  assert.equal(policySchema.safeParse({ ...initialPolicy, single: 80, sector: 40 }).success, false);
  assert.equal(commandSchema.safeParse({ ...buy, audit: { price: 10 } }).success, false);
});
test("risk guard catches missing, future and stale marks, price deviation, lot size and cash", () => {
  assert.ok(checkBuy(book, [stock], {}, buy, day).blocked.length);
  for (const d of ["2025-01-01", "2025-01-31"])
    assert.match(checkBuy(book, [stock], quotes, buy, d).blocked.join(), /报价/);
  const r = checkBuy(book, [stock], quotes, { ...buy, price: 8, quantity: 1210 }, day);
  assert.match(r.blocked.join(), /偏差/);
  assert.match(r.blocked.join(), /单位/);
  assert.match(r.blocked.join(), /现金/);
  assert.equal(buyLot("688001.SH", 199), 0);
  assert.equal(buyLot("688001.SH", 201), 201);
});
test("industry exposure includes all existing holdings and fees reduce NAV", () => {
  const other = { ...stock, ticker: "603166.SH" };
  const prior = replay(
    [
      { seq: 3, date: day, snapshot: other, command: { ...plan, ticker: other.ticker } },
      {
        seq: 4,
        date: day,
        snapshot: other,
        command: { ...buy, ticker: other.ticker, quantity: 300, fee: 0 },
      },
    ],
    book,
  );
  const r = checkBuy(prior, [stock, other], { ...quotes, [other.ticker]: quotes[ticker] }, buy, day);
  assert.equal(r.audit?.nav, 9995);
  assert.match(r.blocked.join(), /行业/);
});
test("allocation aligns closing days and respects saved account capital", () => {
  const bars = Array.from({ length: 61 }, (_, i) => ({
    date: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10),
    open: 10,
    close: 10 + (i % 2) * 0.1,
    volume: 100,
    turnover: 100000,
  }));
  const end = bars[60].date;
  const r = allocate(book, [stock], { [ticker]: bars }, bars, end, 60, 99999);
  assert.equal(r.capital, 10000);
  assert.equal(r.rows[0].target, 200);
  assert.equal(r.cash, 8000);
  assert.throws(() => allocate(book, [stock], { [ticker]: bars.slice(1) }, bars, end, 60, 99999), /不完整/);
  assert.equal(
    researchInput.safeParse({
      mode: "allocation",
      version: 2,
      tickers: [ticker, ticker],
      window: 60,
      capital: 10000,
    }).success,
    false,
  );
});
test("disabled data services do not invent prices or financials", async () => {
  const saved = { ...process.env };
  try {
    process.env.IFIND_REFRESH_TOKEN = "test-only";
    process.env.IFIND_FALLBACK_ENABLED = "false";
    process.env.EASTMONEY_ENABLED = "false";
    process.env.PUBLIC_QUOTE_BACKUP_ENABLED = "false";
    assert.equal(hasIfindCredentials(), false);
    await assert.rejects(resolveQuote(ticker), /行情/);
    await assert.rejects(resolveFinancials(ticker), /财务/);
    assert.equal((await resolveAnnualCashFlow(ticker)).median, null);
  } finally {
    process.env = saved;
  }
});
test("an available intraday quote does not touch the authorized fallback", async (t) => {
  const saved = { ...process.env },
    original = globalThis.fetch;
  const now = new Date("2025-01-03T06:30:00Z");
  t.mock.method(Date, "now", () => now.getTime());
  const calls: string[] = [];
  try {
    process.env.IFIND_REFRESH_TOKEN = "test-only";
    process.env.IFIND_FALLBACK_ENABLED = "true";
    process.env.EASTMONEY_ENABLED = "true";
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      return Response.json({
        rc: 0,
        data: {
          f43: 5022,
          f47: 200,
          f57: "603786",
          f58: "测试",
          f60: 4900,
          f116: 300000000,
          f117: 300000000,
          f124: now.getTime() / 1000,
        },
      });
    };
    const quotes = await preferredSnapshots([ticker], now);
    assert.equal(calls.length, 1);
    assert.equal(quotes.get(ticker)?.price, 50.22);
    assert.equal(quotes.get(ticker)?.source, "eastmoney");
  } finally {
    globalThis.fetch = original;
    process.env = saved;
  }
});

test("secondary quotes require matching symbols, day, finite price and no future samples", async () => {
  const now = new Date("2025-01-03T06:30:00Z");
  const line = (id: string, time: string, price: string) => {
    const fields = Array(31).fill("");
    fields[2] = id;
    fields[3] = price;
    fields[6] = "123";
    fields[30] = time;
    return 'v_sh603786="' + fields.join("~") + '";';
  };
  const valid = line("603786", "20250103143000", "52.20");
  assert.equal(parseBatch(valid, [ticker], now).get(ticker)?.price, 52.2);
  assert.equal(parseBatch(valid, [], now).size, 0);
  for (const row of [
    line("000001", "20250103143000", "10"),
    line("603786", "20250103143001", "10"),
    line("603786", "20250102143000", "10"),
    line("603786", "20250103143000", "-"),
  ])
    assert.equal(parseBatch(row, [ticker], now).size, 0);
  assert.equal((await batchFallback(["bad"], now)).size, 0);
});
