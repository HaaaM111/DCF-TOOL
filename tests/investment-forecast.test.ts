import test from "node:test";
import assert from "node:assert/strict";
import {
  products,
  defaults,
  calculate,
  compare,
  periods,
  interim,
  score,
  forecastRequest,
  aligned,
  type Annual,
  type Snapshot,
} from "../src/lib/investment-forecast";
import type { Filing } from "../src/lib/investment-filings";
const a: Annual = {
  ticker: "603786.SH",
  year: 2025,
  revenue: 100,
  cost: 60,
  net: 15,
  parent: 14,
  pretax: 20,
  interest: 1,
  assets: 120,
  equity: 65,
  liabilities: 55,
  cash: 10,
  ar: 15,
  inventory: 20,
  ap: 15,
  debt: 20,
  capex: 9,
  da: 5,
  cfo: 20,
  shares: 10,
  segments: [
    { name: "A", revenue: 70, cost: 40 },
    { name: "B", revenue: 30, cost: 20 },
  ],
};
const d = defaults(a);
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-8, x + " != " + y);
function report(period: string, notice: string, profit: number, revenue = 100): Filing {
  return {
    ticker: a.ticker,
    period,
    notice,
    available: notice,
    updated: notice,
    captured: notice + "T01:00:00.000Z",
    revenue: revenue * 1e8,
    profit: profit * 1e8,
    roe: null,
    growth: 0,
    margin: null,
  };
}
test("分部加总与缺失、重复、超额披露回退", () => {
  assert.equal(products(a.segments, 100, 60).length, 2);
  assert.equal(products(a.segments.slice(0, 1), 100, 60)[1].name, "未分拆业务");
  for (const items of [
    [...a.segments, ...a.segments],
    [{ name: "损坏", cost: null, revenue: 100 }],
    [{ name: "异常", cost: 90, revenue: 101 }],
  ])
    assert.equal(products(items, 100, 60)[0].name, "合并口径");
});
test("量价成本独立复合，三年三表一致，分红只计一次", () => {
  const drivers = [{ name: "A", volume: 10, price: 5, unitCost: 2 }, d.drivers[1]];
  const rows = calculate(a, { ...d, drivers, payout: 50 }, null);
  for (const [i, r] of rows.entries()) {
    near(r.revenue, 70 * 1.155 ** (i + 1) + 30);
    near(r.cost, 40 * 1.122 ** (i + 1) + 20);
    near(r.balance, 0);
    near(r.equity, (rows[i - 1]?.equity ?? a.equity) + r.net - r.parent * 0.5);
    near(r.cash, r.openingCash + r.cfo - r.capex + r.borrow - r.dividends);
    near(r.eps, r.parent / 10);
  }
});
test("融资缺口明示并在次年计息，拒绝基期失衡", () => {
  const rows = calculate(a, { ...d, capex: 80 }, null);
  assert.ok(rows[0].borrow > 0);
  near(rows[0].cash, 0);
  near(rows[1].interest, rows[0].debt * 0.05);
  assert.throws(() => calculate({ ...a, equity: 999 }, d, null), /失衡|对齐/);
});
test("季报已实现加上年剩余期，不引入未来财报，次年不重复业绩调整", () => {
  const annual = report("2025-12-31", "2026-04-15", 14);
  const current = report("2026-09-30", "2026-10-25", 7, 85);
  const prev = report("2025-09-30", "2025-10-28", 10, 75);
  const next = report("2026-12-31", "2027-04-20", 11);
  const rows = [annual, prev, current, next];
  const p = periods(rows, "2026-12-31");
  assert.equal(p.annual.period, annual.period);
  assert.equal(interim(periods([annual, current], "2026-12-31")), null);
  const result = calculate(a, d, interim(p));
  near(result[0].parent, 11);
  near(result[0].revenue, 110);
  near(result[1].adjustment, 0);
  assert.equal(periods(rows, "2027-04-21").annual.period, next.period);
});
test("预期只匹配对应年份，非正基数与过期价格反推不外推", () => {
  const rows = calculate(a, d, null);
  const c = compare(
    rows,
    a,
    { ...d, hurdle: 0, exitPE: 10 },
    [
      { year: 2027, eps: -1 },
      { year: 2026, eps: 1 },
    ],
    { price: 20, date: "2026-12-31" },
  );
  near(c[0].gap!, 40);
  assert.equal(c[0].required, null);
  near(c[1].required!, 2);
  near(c[1].spread!, 2.4);
  assert.equal(c[1].gap, null);
  assert.equal(c[2].eps, null);
  assert.equal(compare(rows, { ...a, parent: -1 }, d, [], { price: 20, date: "2026-12-31" })[1].growth, null);
  assert.equal(compare(rows, a, d, [], null)[2].required, null);
});
test("历史按年度去重，禁止年后预测和仅有修订稿的报告参与纠偏", () => {
  const actual = [2024, 2025, 2026, 2027].map((y) => report(y + "-12-31", y + 1 + "-04-21", 16));
  actual[3].available = "2028-04-22";
  const versions = actual.flatMap((_, i) =>
    [0, 1, 2].map(
      (j) =>
        ({
          date: 2024 + i + (j === 2 ? 1 : 0) + (j === 2 ? "-01-01" : "-12-30"),
          rows: [{ year: i + 2024, parent: 13 + j, revenue: 100 }],
        }) as Snapshot,
    ),
  );
  const stats = score(versions, actual, "2028-05-01");
  assert.equal(stats.records.length, 3);
  near(stats.correction!, 2);
  near(stats.wape!, 12.5);
  near(stats.mae!, 2);
  assert.equal(score(versions, actual, "2026-05-01").correction, null);
  assert.equal(score(versions, actual, "2024-05-01").mae, null);
});
test("输入严格校验与分部重映射保护", () => {
  const req = { action: "save", revision: 0, stamp: "a".repeat(64), ticker: a.ticker, inputs: d };
  assert.ok(forecastRequest.safeParse(req).success);
  for (const x of [
    { ticker: "../company" },
    { quote: 1 },
    { inputs: { ...d, shares: 0 } },
    { inputs: { ...d, exitPE: 0 } },
    { inputs: { ...d, exitPE: 1e-320 } },
    { inputs: { ...d, tax: "20" } },
    { inputs: { ...d, drivers: [{ ...d.drivers[0], volume: -100 }] } },
  ])
    assert.ok(!forecastRequest.safeParse({ ...req, ...x }).success);
  assert.ok(!aligned(a, { ...d, drivers: [d.drivers[0], d.drivers[0]] }));
  assert.ok(aligned(a, { ...d, drivers: d.drivers.slice().reverse() }));
});
