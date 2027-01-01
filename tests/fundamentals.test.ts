import test from "node:test";
import assert from "node:assert/strict";
import { industryQuality, metricValue, relativeRank, type Annual } from "../src/lib/industry-quality";
import { periodsOf, commonSize, compare, lag, type ReportRow } from "../src/lib/financial-periods";
const company = (ticker: string, y: number, override: Partial<Annual> = {}): Annual => ({
  ticker,
  name: ticker,
  type: "通用",
  year: y,
  roe: 12,
  roic: 10,
  margin: 7,
  roa: 8,
  growth: 5,
  debt: 15,
  cashSpread: 2,
  badLoans: 1,
  reserves: 250,
  capital: 11,
  ...override,
});
const sample = ["A", "B", "C", "D"].flatMap((t) => [2025, 2024, 2023].map((year) => company(t, year)));
test("same metrics have different scores against different peers, and ties are neutral", () => {
  const score = (peerROE: number) =>
    industryQuality(
      "A",
      "空调",
      sample.map((c) => (c.ticker === "A" ? c : { ...c, roe: peerROE })),
      4,
      2026,
    );
  assert.equal(score(12).score, 50);
  assert.equal(score(11).score, 56);
  assert.equal(score(13).score, 44);
  assert.equal(score(13).metrics?.find((m) => m.key === "roe")?.median, 13);
  assert.equal(score(13).peers?.length, 3);
  assert.equal(relativeRank(1, [2, 3], true), 75);
  assert.equal(relativeRank(1, [2, 3]), 25);
});
test("missing data is not scored as zero, small and insufficient cohorts are blocked", () => {
  const withMissing = (keys: Partial<Annual>) =>
    industryQuality(
      "A",
      "家电",
      sample.map((c) => (c.ticker === "A" ? { ...c, ...keys } : c)),
      4,
      2026,
    );
  assert.equal(withMissing({ cashSpread: null }).score, 50);
  assert.equal(withMissing({ cashSpread: null }).coverage, 80);
  assert.equal(withMissing({ cashSpread: null, roic: null }).score, null);
  assert.equal(withMissing({ roe: null }).score, null);
  assert.equal(industryQuality("A", "家电", sample.slice(0, 6), 2, 2026).score, null);
  assert.equal(industryQuality("A", "家电", sample, 10, 2026).score, null);
});
test("full-year coverage uses unique issuers; volatility needs consecutive years", () => {
  const row = company("A", 2026);
  assert.equal(industryQuality("A", "家电", [row, row, row, ...sample], 4, 2026).year, 2025);
  assert.equal(metricValue([row, sample[1], sample[2]], 2026, "volatility"), null);
  assert.equal(metricValue(sample.slice(0, 3), 2025, "volatility"), 0);
});
test("bank quality uses loan risk, coverage and capital; insurers use a separate profile", () => {
  for (const type of ["银行", "证券", "保险"]) {
    const r = industryQuality(
      "A",
      type,
      sample.map((c) => ({ ...c, type })),
      4,
      2026,
    );
    assert.equal(r.score, 50);
    assert.equal(
      r.metrics?.some((m) => m.key === "badLoans"),
      type === "银行",
    );
    assert.equal(
      r.metrics?.some((m) => m.key === "cashSpread"),
      false,
    );
    assert.equal(r.coverage, 100);
  }
});
test("industry path distinguishes financial software vendors from financial institutions", () => {
   assert.equal(industryQuality("A", "计算机-软件开发-金融软件", sample, 4, 2026).model, "一般企业");
   assert.equal(industryQuality("A", "非银金融-多元金融-融资租赁", sample, 4, 2026).model, "非银金融");
 });
 const rows: ReportRow[] = ["03-31", "06-30", "09-30", "12-31"].map((date, i) => ({
  period: "2025-" + date,
  available: ["2025-04-28", "2025-08-26", "2025-10-31", "2026-04-17"][i],
  values: {
    TOTAL_OPERATE_INCOME: [20, 50, 85, 140][i],
    NETPROFIT: [3, 5, 4, 10][i],
    TOTAL_ASSETS: 200 + i,
    INVENTORY: 50,
  },
}));
test("standalone flows sum to the year, balances are period-end snapshots", () => {
  const quarters = periodsOf(rows, "quarter", "2026-04-20");
  assert.deepEqual(
    quarters.map((r) => r.values.NETPROFIT),
    [6, -1, 2, 3],
  );
  assert.equal(
    quarters.reduce((s, r) => s + r.values.TOTAL_OPERATE_INCOME!, 0),
    140,
  );
  assert.equal(periodsOf(rows, "quarter", "2026-04-20", true)[0].values.TOTAL_ASSETS, 203);
  assert.equal(periodsOf(rows, "annual", "2026-04-20").length, 1);
  assert.equal(periodsOf(rows, "reported", "2026-04-20")[1].values.NETPROFIT, 4);
});
test("do not subtract a non-adjacent period or a version updated in the future", () => {
  assert.equal(periodsOf([rows[0], rows[2]], "quarter", "2025-12-31")[0].values.NETPROFIT, null);
  const corrected = { ...rows[0], available: "2025-12-01", values: { NETPROFIT: 5 } };
  assert.equal(periodsOf([...rows, corrected], "quarter", "2025-09-01")[0].values.NETPROFIT, 2);
  assert.equal(periodsOf([...rows, corrected], "quarter", "2025-12-02")[1].values.NETPROFIT, 0);
  assert.equal(lag("2026-03-31", 1), "2025-12-31");
  assert.equal(lag("2024-06-30", 4), "2023-06-30");
});
test("common-size denominators, missing bases, losses, and changes of sign", () => {
  assert.equal(commonSize(rows[0], "INVENTORY", "balance"), 25);
  assert.equal(commonSize(rows[0], "NETPROFIT", "income"), 15);
  assert.equal(commonSize({ ...rows[0], values: { TOTAL_ASSETS: 0 } }, "TOTAL_ASSETS", "balance"), null);
  assert.equal(compare(-1, -2), 50);
  assert.equal(compare(2, -1, true), "扭亏");
  assert.equal(compare(2, -1), 300);
  assert.equal(compare(-2, 1, true), "转亏");
  assert.equal(compare(1, 0), null);
});
