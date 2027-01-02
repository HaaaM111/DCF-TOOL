import test from "node:test";
import assert from "node:assert/strict";
import {
  computeFinancialDiagnostics,
  resolveFinancialProfile,
  simulateWhatIfValuation,
  summarizeStatements,
} from "../src/lib/agent/financial-framework";
import { groundedText } from "../src/lib/agent/grounding";
import { buildAnalystPrompt, buildExecutorPrompt } from "../src/lib/agent/roles";
import { analystSchema, chatSchema } from "../src/lib/agent/schemas";
import type { OperatingModelInput } from "../src/lib/operating-model-input";
import type { DcfAssumptions } from "../src/types/dcf";
import type { Statements } from "../src/lib/financial-periods";

test("resolveFinancialProfile routes sectors to tailored buy-side archetypes", () => {
  assert.equal(resolveFinancialProfile("银行").key, "bank");
  assert.equal(resolveFinancialProfile("非银金融-证券").key, "non_bank_financial");
  assert.equal(resolveFinancialProfile("白酒").key, "consumer_pharma");
  assert.equal(resolveFinancialProfile("工程机械").key, "cyclical");
  assert.equal(resolveFinancialProfile("汽车电子").key, "tech_manufacturing");
  assert.equal(resolveFinancialProfile("综合").key, "general");
});

test("computeFinancialDiagnostics calculates deterministic ratios and flags accounting risks", () => {
  const diag = computeFinancialDiagnostics({
    currentPrice: 20,
    shares: 10,
    marketCap: 200,
    netCash: -30,
    cash: 20,
    debt: 50,
    e0: 10,
    revenue: 100,
    bookValue: 150,
    cfo: 5,
    capex: 12,
    da: 4,
    industry: "工程机械",
    ebitda: 20,
  });

  assert.equal(diag.archetype, "cyclical");
  assert.equal(diag.perShare.eps, 1);
  assert.equal(diag.profitability.netMargin, 0.1);
  assert.equal(diag.cashFlow.freeCashFlow, -7);
  assert.equal(diag.cashFlow.cfoToNetIncome, 0.5);
  assert.equal(diag.cashFlow.capexToDa, 3);
  assert.equal(diag.balanceSheet.ev, 230);
  assert.equal(diag.multiples.pe, 20);
  assert.equal(diag.multiples.evToEbitda, 11.5);
  assert.ok(diag.flags.some((f) => f.includes("经营现金流显著低于归母净利润")));
  assert.ok(diag.flags.some((f) => f.includes("自由现金流为负")));
  assert.ok(diag.flags.some((f) => f.includes("有息负债高于货币资金")));
  assert.ok(diag.flags.some((f) => f.includes("资本开支超过折旧摊销两倍")));
});

test("summarizeStatements computes 3-factor DuPont and YoY in billions", () => {
  const data: Statements = {
    income: [
      {
        period: "2025-12-31",
        available: "2026-03-31",
        values: { TOTAL_OPERATE_INCOME: 120e8, OPERATE_COST: 72e8, PARENT_NETPROFIT: 18e8, DEDUCT_PARENT_NETPROFIT: 16e8 },
      },
      {
        period: "2024-12-31",
        available: "2025-03-31",
        values: { TOTAL_OPERATE_INCOME: 100e8, OPERATE_COST: 65e8, PARENT_NETPROFIT: 15e8, DEDUCT_PARENT_NETPROFIT: 14e8 },
      },
    ],
    balance: [
      {
        period: "2025-12-31",
        available: "2026-03-31",
        values: { TOTAL_ASSETS: 200e8, TOTAL_LIABILITIES: 100e8, TOTAL_PARENT_EQUITY: 100e8, ACCOUNTS_RECE: 15e8, INVENTORY: 12e8 },
      },
    ],
    cash: [
      {
        period: "2025-12-31",
        available: "2026-03-31",
        values: { NETCASH_OPERATE: 21e8, CONSTRUCT_LONG_ASSET: 6e8 },
      },
    ],
  };

  const summary = summarizeStatements(data, "2026-12-31");
  assert.equal(summary.unit, "亿元");
  assert.equal(summary.annualCount, 2);
  const latest = summary.annual[0];
  assert.equal(latest.revenue, 120);
  assert.equal(latest.revenueYoY, 0.2);
  assert.equal(latest.grossMargin, 0.4);
  assert.equal(latest.dupont.roe, 0.18);
  assert.equal(latest.dupont.netMargin, 0.15);
  assert.equal(latest.dupont.assetTurnover, 0.6);
  assert.equal(latest.dupont.equityMultiplier, 2);
});

test("simulateWhatIfValuation works on both operating and legacy models without mutating inputs", () => {
  const opInput: OperatingModelInput = {
    ticker: "600519.SH",
    currency: "CNY",
    scale: "hundredMillions",
    baseYear: 2025,
    informationCutoff: "2025-12-31",
    openingNoa: 100,
    netFinancialObligations: -20,
    minorityInterest: 0,
    shares: 10,
    wacc: 0.09,
    terminalGrowth: 0.03,
    openingSource: { name: "年报", availableOn: "2025-12-31" },
    forecastSource: { name: "预测", availableOn: "2025-12-31" },
    forecast: [
      { year: 2026, afterTaxOperatingIncome: 15, closingNoa: 106 },
      { year: 2027, afterTaxOperatingIncome: 16.5, closingNoa: 112 },
      { year: 2028, afterTaxOperatingIncome: 18, closingNoa: 118 },
    ],
  };

  const opRes = simulateWhatIfValuation(
    { waccDeltaBps: 100, terminalGrowthDeltaBps: -50 },
    { operatingInput: opInput, assumptions: null, company: { currentPrice: 20, shares: 10, netCash: 20, e0: 14 } },
  );
  assert.equal(opRes.status, "ok");
  if (opRes.status === "ok" && opRes.track === "operating") {
    assert.equal(opInput.wacc, 0.09);
    assert.equal(opRes.scenario.wacc, 0.1);
    assert.equal(opRes.scenario.terminalGrowth, 0.025);
    assert.ok((opRes.delta.priceChange ?? 0) < 0);
  }

  const invalid = simulateWhatIfValuation(
    { waccDeltaBps: -600 },
    { operatingInput: opInput, assumptions: null, company: { currentPrice: 20, shares: 10, netCash: 20, e0: 14 } },
  );
  assert.equal(invalid.status, "invalid_scenario");

  const legacyA: DcfAssumptions = {
    baseFcf: 10,
    g1: 0.12,
    g2: 0.08,
    g3: 0.05,
    perpetualG: 0.03,
    ke: 0.1,
    payoutRate1: 0.5,
    payoutRate2: 0.7,
    e1: 11,
    e2: 12.5,
    e3: 14,
    reverseR: 0.1,
    exitPe: 15,
    transitionG: 0.05,
    terminalProfitEst: 30,
  };
  const legRes = simulateWhatIfValuation(
    { keDeltaBps: 100, g1DeltaBps: -200 },
    { operatingInput: null, assumptions: legacyA, company: { currentPrice: 20, shares: 10, netCash: 20, e0: 10 } },
  );
  assert.equal(legRes.status, "ok");
  if (legRes.status === "ok" && legRes.track === "legacy") {
    assert.equal(legacyA.ke, 0.1);
    assert.ok((legRes.delta.priceChange ?? 0) < 0);
  }
});

test("groundedText preserves standard financial labels while masking bare numeric claims and formatting |pct / |pp", () => {
  const out = groundedText(
    "1. 结合 Q3 与 沪深300 基准、g1 与 P25 分位：净利率 [[E1:profitability.netMargin|pct]]，空间 [[E2:forward.adjustedUpside|pp]]，但未核验目标价 25.8 元和增速 18% 必须屏蔽。",
    [
      { id: "E1", name: "financial_diagnostics", result: { profitability: { netMargin: 0.185 } } },
      { id: "E2", name: "calculate_dcf", result: { forward: { adjustedUpside: 14.6 } } },
    ],
  );
  assert.match(out, /^1\. 结合 Q3 与 沪深300 基准、g1 与 P25 分位/);
  assert.match(out, /18\.5%〔E1 · financial_diagnostics\.profitability\.netMargin〕/);
  assert.match(out, /14\.6%〔E2 · calculate_dcf\.forward\.adjustedUpside〕/);
  assert.equal(out.match(/数值待核验/g)?.length, 2);
});

test("schemas and industry prompts support financial modes and operating fields", () => {
  const parsed = chatSchema.safeParse({
    companyId: "cmp_1",
    mode: "quality",
    messages: [{ role: "user", content: "做财报排雷" }],
  });
  assert.equal(parsed.success, true);

  const handoff = analystSchema.safeParse({
    role: "assumption_analyst",
    reviews: [{ field: "cashConversion", assessment: "需校准", reason: "经营现金流低于归母净利润" }],
    limitations: ["缺少历史分部数据"],
  });
  assert.equal(handoff.success, true);

  const bankProfile = resolveFinancialProfile("银行");
  const aPrompt = buildAnalystPrompt(bankProfile, "operating");
  const ePrompt = buildExecutorPrompt(bankProfile, "committee");
  assert.match(aPrompt, /银行金融/);
  assert.match(aPrompt, /wacc\/terminalGrowth/);
  assert.match(ePrompt, /投委会辩论/);
  assert.match(ePrompt, /PB-ROE/);
});
