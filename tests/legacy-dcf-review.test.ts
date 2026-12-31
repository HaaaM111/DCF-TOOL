import assert from "node:assert/strict";
import { test } from "node:test";
import { calcDcf, calcForwardDcf } from "../src/lib/dcf";
import { equityShortfallReason, nonpositiveCashFlowReason, reviewLegacyDcf } from "../src/lib/legacy-dcf-review";
import { calculateOperatingValuation, operatingValuationSchema } from "../src/lib/operating-valuation";
import { selectPrimaryValuation } from "../src/lib/primary-valuation";
import { calcSensitivityHeatmap } from "../src/lib/valuation-validation";

const fuda = {
  ticker: "603166.SH", currentPrice: 11.2, shares: 6.45650651, cash: 3.2232137096,
  debt: 10.2187244795, netCash: 3.2232137096 - 10.2187244795, e0: 3.1658982103,
};
const assumptions = {
  baseFcf: (418_922_848.21 - 475_522_495.84) / 1e8, g1: .04, g2: .025, g3: .016,
  perpetualG: .012, ke: .12, payoutRate1: .5, payoutRate2: .7, e1: 3.32, e2: 3.48, e3: 3.67,
  reverseR: .1, exitPe: 7, transitionG: .05, terminalProfitEst: 0, crpName: "", crpBps: 0,
};

test("Fuda's observed negative base FCF cannot be extrapolated or used as a legacy target", () => {
  const old = calcForwardDcf(assumptions, fuda);
  assert.ok(Math.abs(old.adjustedTargetPrice - (-1.7567240689)) < 1e-8);
  assert.deepEqual(reviewLegacyDcf(assumptions, fuda), { issue: nonpositiveCashFlowReason });
  assert.deepEqual(reviewLegacyDcf({ ...assumptions, baseFcf: 0 }, fuda), { issue: nonpositiveCashFlowReason });
  const snapshot = { ...fuda, targetPrice: old.adjustedTargetPrice, terminalProfitY20: old.fcfY20 };
  assert.deepEqual(selectPrimaryValuation(snapshot, null),
    { kind: "unavailable", price: null, upside: null, reason: nonpositiveCashFlowReason });
  assert.equal(selectPrimaryValuation({ ...snapshot, targetPrice: 1 }, null).kind, "unavailable");
  assert.ok(calcSensitivityHeatmap(assumptions, fuda).every(cell => cell.targetPrice === null));
});

test("the existing valid legacy model is preserved and a positive FCF can still imply an equity shortfall", () => {
  const normal = { ...assumptions, baseFcf: 5 };
  assert.deepEqual(reviewLegacyDcf(normal, fuda), { output: calcDcf(normal, fuda) });
  const leveraged = { ...fuda, debt: 350, netCash: fuda.cash - 350 };
  assert.deepEqual(reviewLegacyDcf(normal, leveraged), { issue: equityShortfallReason });
  assert.ok(calcSensitivityHeatmap(normal, leveraged).every(cell => cell.targetPrice === null));
});

test("a staged operating forecast supports negative cash flow before recovery", () => {
  const input = operatingValuationSchema.parse({
    ticker: fuda.ticker, currency: "CNY", scale: "hundredMillions", baseYear: 2025,
    informationCutoff: "2026-03-26", openingNoa: 20, netFinancialObligations: -fuda.netCash,
    minorityInterest: 0, shares: fuda.shares, wacc: .1, terminalGrowth: .02,
    openingSource: { name: "测试示例", availableOn: "2026-03-26" },
    forecastSource: { name: "虚拟预测测试", availableOn: "2026-03-26" },
    forecast: [
      { year: 2026, afterTaxOperatingIncome: 3, closingNoa: 24 },
      { year: 2027, afterTaxOperatingIncome: 3.6, closingNoa: 26 },
      { year: 2028, afterTaxOperatingIncome: 4, closingNoa: 27 },
    ],
  });
  const result = calculateOperatingValuation(input);
  assert.equal(result.rows[0].fcff, -1);
  assert.ok(result.rows[1].fcff > 0);
  assert.ok(result.terminal.fcff > 0);
  assert.ok(result.prices.reoi > 0);
  assert.ok(result.reconciliation.passed);
});
