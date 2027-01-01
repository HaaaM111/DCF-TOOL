import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFilings, mergeFilings } from "../src/lib/investment-filings";
import { rankIC, selectReports, study, forward, type Study } from "../src/lib/investment-factors";
import { alignedBars } from "../src/lib/investment-execution";
import { researchInput } from "../src/lib/investment-analytics";
const tickers = ["603786.SH", "603166.SH", "002594.SZ"];
const first = tickers[0];
const raw = {
  SECUCODE: first,
  REPORTDATE: "2024-09-30",
  NOTICE_DATE: "2024-10-26",
  UPDATE_DATE: "2024-10-28",
  TOTAL_OPERATE_INCOME: 1e9,
  PARENT_NETPROFIT: -2e8,
  WEIGHTAVG_ROE: 5,
  YSTZ: -5,
  XSMLL: 7,
};
const now = new Date("2025-01-15T03:00:00.000Z");
const archive = parseFilings(first, [raw], now);
const stocks = tickers.map((ticker, i) => ({
  ...archive,
  ticker,
  stale: false,
  rows: [{ ...archive.rows[0], ticker, roe: i + 1 }],
}));
test("reject impossible dates, foreign tickers, missing version dates and future updates", () => {
  for (const fields of [
    { NOTICE_DATE: "2024-09-01" },
    { UPDATE_DATE: null },
    { UPDATE_DATE: "2024-11-31" },
    { UPDATE_DATE: "2025-01-16" },
    { SECUCODE: tickers[1] },
  ])
    assert.throws(() => parseFilings(first, [{ ...raw, ...fields }], now));
  assert.equal(archive.rows[0].growth, -5);
  assert.equal(archive.rows[0].profit, -2e8);
  assert.equal(archive.rows[0].available, "2024-10-28");
});
test("same-day update excluded, later restatement never rewrites old ranks, same payload idempotent", () => {
  const later = parseFilings(first, [{ ...raw, WEIGHTAVG_ROE: 25 }], new Date("2025-01-31T16:30:00Z"));
  const merged = mergeFilings(archive, later);
  assert.equal(merged.rows[1].available, "2025-02-01");
  assert.equal(mergeFilings(merged, later).rows.length, 2);
  assert.equal(archive.rows.length, 1);
  const pool = [{ ...stocks[0], ...merged }, ...stocks.slice(1)];
  assert.equal(selectReports(pool, "2024-10-28", ["roe"]).length, 0);
  assert.equal(selectReports(pool, "2025-02-01", ["roe"])[0].roe, 5);
  assert.equal(selectReports(pool, "2025-02-02", ["roe"])[0].roe, 25);
  merged.rows[1].roe = null;
  assert.equal(selectReports(pool, "2025-02-02", ["roe"]).length, 0);
});
test("requires fresh common fiscal period, not latest different quarters", () => {
  assert.equal(selectReports(stocks, "2025-11-01", ["growth"], 365).length, 0);
  assert.equal(selectReports(stocks, "2025-11-01", ["growth"], 640).length, 3);
  assert.equal(selectReports(stocks, "2026-11-01", ["growth"]).length, 0);
  const pool = structuredClone(stocks);
  pool[1].rows[0].period = "2024-06-30";
  assert.equal(selectReports(pool, "2025-01-01", ["growth"]).length, 0);
});
test("rank IC handles inversions, average ties, small or constant samples", () => {
  assert.equal(rankIC([1, 2, 3], [5, 2, -3]), -1);
  assert.equal(rankIC([4, 4, 6], [2, 2, 3]), 1);
  assert.equal(rankIC([4, 4, 4], [2, 2, 3]), null);
  assert.equal(rankIC([4, 6], [2, 3]), null);
});
const dates = ["2025-01-27", "2025-01-28", "2025-02-05", "2025-02-10"];
const index = dates.map((date) => ({ date, open: 10, close: 10, volume: 2e6, turnover: 2e7 }));
const prices = Object.fromEntries(
  tickers.map((t, i) => [
    t,
    index.map((b, j) => ({ ...b, open: j < 2 ? 10 : 9.5 + i / 2, close: j < 2 ? 10 : 9.5 + i / 2 })),
  ]),
);
const input: Study = {
  mode: "factors",
  tickers,
  start: dates[1],
  end: dates[3],
  factors: ["roe"],
  top: 1,
  cadence: "month",
  maxAge: 365,
  capital: 90000,
  feeBps: 5,
  slippageBps: 5,
};
test("opening returns include exit distributions only, including splits", () => {
  const bars = alignedBars(
    first,
    [
      index[0],
      { ...index[1], open: 9, close: 9, distribution: { cashPerShare: 1, multiplier: 1 } },
      { ...index[2], open: 4, close: 4, distribution: { cashPerShare: 1, multiplier: 2 } },
    ],
    dates.slice(0, 3),
  );
  assert.equal(forward(bars, 1, 2), 0);
});
test("selection drives actual orders, terminal incomplete month is excluded and future price changes do not change picks", () => {
  const r = study(input, stocks, index, prices);
  assert.equal(r.distinct, 1);
  assert.equal(r.stats[0].avg, 1);
  assert.equal(r.stats[0].count, 1);
  assert.equal(r.periods[1].ic.combined, null);
  assert.equal(r.performance?.execution?.journal[0].ticker, tickers[2]);
  assert.equal(r.performance?.execution?.journal[0].date, dates[1]);
  assert.ok(r.performance!.execution!.fees > 0);
  assert.ok(Math.abs(r.performance!.execution!.idealReturn - 0.05 / 3) < 1e-8);
  const reversed = study(input, stocks, index, {
    ...prices,
    [first]: prices[tickers[2]],
    [tickers[2]]: prices[first],
  });
  assert.equal(reversed.stats[0].avg, -1);
  assert.equal(reversed.performance?.execution?.journal[0].ticker, tickers[2]);
});
test("ties in selection or no eligible reports never fabricate a trade", () => {
  const r = study({ ...input, factors: ["margin"] }, stocks, index, prices);
  assert.equal(r.performance, null);
  assert.equal(r.stats[0].avg, null);
  assert.equal(r.periods[0].reason, "入选边界并列");
  const missing = study(input, [{ ...stocks[0], rows: [] }, ...stocks.slice(1)], index, prices);
  assert.equal(missing.available, 0);
  assert.equal(missing.performance, null);
});
test("reject malformed studies and client-supplied filings", () => {
  assert.ok(researchInput.safeParse(input).success);
  for (const fields of [
    { tickers: tickers.slice(0, 2) },
    { factors: ["roe", "roe"] },
    { top: 3 },
    { feeBps: -1 },
    { rows: [] },
    { start: "2025-02-31" },
  ])
    assert.equal(researchInput.safeParse({ ...input, ...fields }).success, false);
});
