import test from "node:test";
import assert from "node:assert/strict";
import { factsFrom, quickPlan, cockpitInput } from "../src/lib/investment-cockpit";
import type { ForecastScreen } from "../src/lib/investment-forecast-service";
import { project, commandSchema, type Stock } from "../src/lib/investment";
const today = "2026-12-31",
  ticker = "603786.SH";
const stock: Stock = {
  ticker,
  name: "样本企业",
  industry: "汽车零部件",
  eps: 1,
  id: "1",
  announcement: null,
  price: 40,
  valuation: null,
};
const sample = {
  quote: { price: 35, date: today },
  period: "2026-09-30",
  blocked: false,
  mappingChanged: false,
  revision: 0,
  inputs: { exitPE: 15, hurdle: 10 },
  projection: [{ year: 2026, eps: 2 }, { eps: 2.1 }, { eps: 2.42 }],
  comparison: [{ eps: 3 }, { eps: 3.3 }, { eps: 4.32 }],
  warnings: [],
} as unknown as ForecastScreen;
const peer = { date: today, count: 3, multiple: 18 };
const f = factsFrom(sample, peer, today).facts!;
test("驾驶舱只接受标的及账本版本", () => {
  const input = { ticker, version: 4 };
  assert.ok(cockpitInput.safeParse(input).success);
  for (const patch of [
    { price: 1 },
    { version: -1 },
    { ticker: "none" },
    { owner: "other" },
    { mode: "save" },
  ])
    assert.ok(!cockpitInput.safeParse({ ...input, ...patch }).success);
});
test("同日足量同行才可预填，自定义倍数优先", () => {
  assert.equal(f.pe, 18);
  for (const p of [null, { ...peer, count: 2 }, { ...peer, date: "2026-12-30" }, { ...peer, multiple: -1 }])
    assert.match(factsFrom(sample, p, today).facts!.source, /示例/);
  const custom = factsFrom({ ...sample, revision: 2, inputs: { ...sample.inputs, exitPE: 24 } }, peer, today);
  assert.equal(custom.facts?.pe, 24);
  assert.match(custom.facts!.source, /V2/);
});
test("报价缺失、过旧或财报口径变化时不填充", () => {
  for (const change of [
    { blocked: true },
    { mappingChanged: true },
    { quote: null },
    { quote: { price: 35, date: "2026-12-10" } },
    { quote: { price: 35, date: "2027-01-01" } },
  ])
    assert.equal(factsFrom({ ...sample, ...change }, peer, today).facts, null);
});
test("两年复合增速、三情景、复核日与账本校验一致", () => {
  const plan = quickPlan(stock, f, today, "model")!;
  assert.ok(commandSchema.safeParse(plan).success);
  assert.equal(plan.reviewDate, "2027-03-31");
  assert.equal(plan.forecast.price, 35);
  assert.equal(plan.forecast.cases[1].growth, 10);
  assert.ok(project(plan.forecast).ordered);
  assert.ok(Math.abs(project(plan.forecast).cases[1].eps - 2.42) < 1e-8);
  assert.equal(plan.forecast.hurdle, 10);
});
test("切换情景不修改基础数据，偏弱情景只调整权重", () => {
  const initial = JSON.stringify(f);
  const base = quickPlan(stock, f, today, "model")!,
    stress = quickPlan(stock, f, today, "stress")!,
    street = quickPlan(stock, f, today, "street")!;
  assert.ok(project(stress.forecast).limit < project(base.forecast).limit);
  assert.deepEqual(project(base.forecast).cases, project(stress.forecast).cases);
  assert.equal(street.forecast.cases[1].growth, 20);
  assert.equal(JSON.stringify(f), initial);
});
test("不将缺失的券商值或非正盈利替换成虚构盈利", () => {
  assert.equal(quickPlan(stock, { ...f, streetLast: null }, today, "street"), null);
  for (const eps of [0, -1, Infinity, NaN, 0.0000001])
    assert.equal(quickPlan(stock, { ...f, eps }, today, "model"), null);
  assert.equal(quickPlan(stock, { ...f, last: -1 }, today, "model"), null);
});
