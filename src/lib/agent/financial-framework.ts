import { z } from "zod";
import { calcDcf } from "@/lib/dcf";
import { calculateOperatingValuation } from "@/lib/operating-valuation";
import type { OperatingModelInput } from "@/lib/operating-model-input";
import type { CompanyBasics, DcfAssumptions } from "@/types/dcf";
import { compare, periodsOf, type Statements } from "@/lib/financial-periods";

export type FinancialArchetype =
  | "bank"
  | "non_bank_financial"
  | "cyclical"
  | "consumer_pharma"
  | "tech_manufacturing"
  | "general";

export interface FinancialProfile {
  key: FinancialArchetype;
  label: string;
  valuationMethod: string;
  coreMetrics: readonly string[];
  redFlags: readonly string[];
  promptGuidance: string;
}

const ARCHETYPES: Record<FinancialArchetype, FinancialProfile> = {
  bank: {
    key: "bank",
    label: "银行金融",
    valuationMethod: "PB-ROE 相对估值与股权回报框架（禁用 FCFF 与 EV 类倍数）",
    coreMetrics: ["加权 ROE", "ROA", "不良贷款率", "拨备覆盖率", "核心一级资本充足率", "ROE 波动"],
    redFlags: ["不良率抬升与拨备反哺利润", "净息差持续收窄", "资本充足率临近监管底线"],
    promptGuidance:
      "该标的属于银行金融行业：严禁套用传统 FCFF 或 EV/EBITDA 解读；优先以 PB-ROE、资产质量（不良率、拨备覆盖率）、资本充足率与盈利稳定性为核心框架。",
  },
  non_bank_financial: {
    key: "non_bank_financial",
    label: "非银金融",
    valuationMethod: "PB-ROE / 净资产与盈利周期框架（禁用 EV 类倍数）",
    coreMetrics: ["加权 ROE", "ROA", "近三年 ROE 波动", "营收同比", "PB 分位"],
    redFlags: ["投资收益高波动掩盖主业趋势", "权益市场下行引发净资产缩水", "杠杆扩张伴随减值风险"],
    promptGuidance:
      "该标的属于非银金融（证券/保险/多元金融）：禁用 EV 倍数；重点考察 ROE 中枢与周期波动、投资端弹性、净资产质量与 PB 估值位置。",
  },
  cyclical: {
    key: "cyclical",
    label: "周期与重资产制造",
    valuationMethod: "跨周期正常化盈利 + PB-ROE + 自由现金流拐点校验",
    coreMetrics: ["Capex/D&A", "自由现金流收益率", "毛利率周期位置", "有息负债率", "净现金安全边际"],
    redFlags: ["景气高点出现极低 PE 的周期陷阱", "高资本开支叠加高有息负债", "存货积压与现金流转负"],
    promptGuidance:
      "该标的具有周期/重资产制造属性：必须警惕景气高点低 PE 陷阱，区分周期顶部盈利与正常化盈利，重点检查 Capex/D&A、自由现金流拐点和资产负债表抗压能力。",
  },
  consumer_pharma: {
    key: "consumer_pharma",
    label: "消费与医药",
    valuationMethod: "FCFF / ReOI 绝对估值 + 盈利质量与同行倍数交叉验证",
    coreMetrics: ["净利率与毛利率稳定性", "CFO/归母净利润", "加权 ROE 与 ROIC", "应收与存货周转", "自由现金流转化率"],
    redFlags: ["利润增长但经营现金流背离", "应收账款或存货增速快于营收", "销售费用高企但收入失速"],
    promptGuidance:
      "该标的属于消费/医药行业：重点检验定价权（毛利率/净利率稳定性）、现金转化率（CFO/归母净利润）、ROIC 护城河以及渠道/回款健康度。",
  },
  tech_manufacturing: {
    key: "tech_manufacturing",
    label: "科技与高端制造",
    valuationMethod: "分阶段经营估值（ReOI / FCFF）+ 营收与利润率情景敏感性",
    coreMetrics: ["营收增速", "毛利率与净利率趋势", "资本开支与研发强度", "资产周转率", "ROIC 边际变化"],
    redFlags: ["增收不增利或毛利率持续滑坡", "高 Capex 投入未转化为现金流", "过度依赖单一远期增长假设"],
    promptGuidance:
      "该标的属于科技/高端制造行业：重点拆解增长斜率、盈利能力边际变化、资本开支效率与终值占比，审慎评估远期假设对估值的敏感度。",
  },
  general: {
    key: "general",
    label: "通用非金融企业",
    valuationMethod: "经营估值 / DCF 绝对估值 + 相对倍数与财务质量交叉验证",
    coreMetrics: ["ROE 与杜邦三因素", "净利率", "CFO/归母净利润", "自由现金流", "净现金与有息负债"],
    redFlags: ["经营现金流长期低于归母净利润", "自由现金流持续为负", "净现金为负且杠杆偏高"],
    promptGuidance:
      "以买方基本面研究框架展开：同时核验盈利能力（杜邦）、现金转化质量、资产负债安全边际以及绝对与相对估值的一致性。",
  },
};

export function resolveFinancialProfile(industry: string): FinancialProfile {
  const normalized = (industry || "").trim();
  if (/银行/.test(normalized)) return ARCHETYPES.bank;
  if (/保险|证券|券商|信托|多元金融|非银金融|金融/.test(normalized)) return ARCHETYPES.non_bank_financial;
  if (/白酒|食品|饮料|家电|白电|消费|零售|医药|医疗|生物|酿酒|纺织|服装|农业|养殖/.test(normalized))
    return ARCHETYPES.consumer_pharma;
  if (/工程机械|化工|有色|钢铁|煤炭|石油|石化|建材|水泥|航运|航空|电力|公用事业|地产|房地产|矿业|乘用车|客车|整车/.test(normalized))
    return ARCHETYPES.cyclical;
  if (/半导体|芯片|汽车电子|汽车动力|零部件|电子|科技|软件|互联网|通信|新能源|光伏|电池|军工|自动化|机械|工业|玻璃/.test(normalized))
    return ARCHETYPES.tech_manufacturing;
  return ARCHETYPES.general;
}

const finite = (v: number | null | undefined): v is number =>
  typeof v === "number" && Number.isFinite(v);

const safeDiv = (num: number | null | undefined, den: number | null | undefined, requirePositiveDen = true): number | null => {
  if (!finite(num) || !finite(den)) return null;
  if (requirePositiveDen ? den <= 0 : den === 0) return null;
  const out = num / den;
  return Number.isFinite(out) ? Number(out.toFixed(6)) : null;
};

const round4 = (v: number | null | undefined): number | null =>
  finite(v) ? Number(v.toFixed(4)) : null;

export interface CompanyDiagnosticInput extends CompanyBasics {
  name?: string;
  ticker?: string;
  industry?: string;
  marketCap?: number;
  cash?: number;
  debt?: number;
  revenue?: number;
  bookValue?: number;
  cfo?: number;
  capex?: number;
  da?: number;
  kd?: number;
  taxRate?: number;
  ebit?: number;
  ebitda?: number;
}

export function computeFinancialDiagnostics(c: CompanyDiagnosticInput) {
  const marketCap = finite(c.marketCap) && c.marketCap > 0 ? c.marketCap : c.currentPrice * c.shares;
  const ev = finite(marketCap) && finite(c.netCash) ? round4(marketCap - c.netCash) : null;
  const freeCashFlow = finite(c.cfo) && finite(c.capex) ? round4(c.cfo - c.capex) : null;

  const eps = safeDiv(c.e0, c.shares);
  const netMargin = safeDiv(c.e0, c.revenue);
  const roe = safeDiv(c.e0, c.bookValue);
  const cfoToNetIncome = c.e0 > 0 ? safeDiv(c.cfo, c.e0) : null;
  const fcfMargin = safeDiv(freeCashFlow, c.revenue);
  const fcfYield = safeDiv(freeCashFlow, marketCap);
  const capexToDa = safeDiv(c.capex, c.da);
  const capexToCfo = finite(c.cfo) && c.cfo > 0 ? safeDiv(c.capex, c.cfo) : null;
  const cashToDebt = finite(c.debt) && c.debt > 0 ? safeDiv(c.cash, c.debt) : null;
  const netCashRatio = safeDiv(c.netCash, marketCap);

  const pe = c.e0 > 0 ? safeDiv(marketCap, c.e0) : null;
  const pb = safeDiv(marketCap, c.bookValue);
  const ps = safeDiv(marketCap, c.revenue);
  const evToEbitda = finite(ev) && ev > 0 && finite(c.ebitda) && c.ebitda > 0 ? safeDiv(ev, c.ebitda) : null;
  const evToEbit = finite(ev) && ev > 0 && finite(c.ebit) && c.ebit > 0 ? safeDiv(ev, c.ebit) : null;

  const flags: string[] = [];
  if (c.e0 <= 0) flags.push("归母净利润非正，常规 PE 指标不适用");
  if (cfoToNetIncome !== null && cfoToNetIncome < 0.8) flags.push("经营现金流显著低于归母净利润，需核查应收/存货与盈利含金量");
  if (freeCashFlow !== null && freeCashFlow < 0) flags.push("自由现金流为负（经营现金流不足以覆盖资本开支）");
  if (finite(c.cash) && finite(c.debt) && c.debt > c.cash) flags.push("有息负债高于货币资金，需关注流动性与再融资成本");
  if (capexToDa !== null && capexToDa > 2) flags.push("资本开支超过折旧摊销两倍，处于高资本投入期，需检验新增产能回报率");
  if (roe !== null && roe < 0.08) flags.push("按期末净资产测算的 ROE 偏低，需核查资本回报改善路径");

  const profile = resolveFinancialProfile(c.industry ?? "");

  return {
    archetype: profile.key,
    sectorLabel: profile.label,
    valuationMethod: profile.valuationMethod,
    unit: "亿元",
    perShare: {
      currentPrice: round4(c.currentPrice),
      eps,
    },
    profitability: {
      netMargin,
      roe,
    },
    cashFlow: {
      cfo: round4(c.cfo),
      capex: round4(c.capex),
      da: round4(c.da),
      freeCashFlow,
      cfoToNetIncome,
      fcfMargin,
      fcfYield,
      capexToDa,
      capexToCfo,
    },
    balanceSheet: {
      marketCap: round4(marketCap),
      ev,
      cash: round4(c.cash),
      debt: round4(c.debt),
      netCash: round4(c.netCash),
      cashToDebt,
      netCashRatio,
    },
    multiples: {
      pe,
      pb,
      ps,
      evToEbitda,
      evToEbit,
    },
    flags,
  };
}

const toBillions = (v: number | null | undefined): number | null =>
  finite(v) ? Number((v / 1e8).toFixed(4)) : null;

const numericComparePct = (v: number | null | undefined, prior: number | null | undefined, profit = false): number | null => {
  const c = compare(v, prior, profit);
  return typeof c === "number" && Number.isFinite(c) ? Number((c / 100).toFixed(6)) : null;
};

export function summarizeStatements(data: Statements, asOf: string) {
  const annualIncome = periodsOf(data.income, "annual", asOf, false);
  const annualBalance = new Map(periodsOf(data.balance, "annual", asOf, true).map((r) => [r.period, r]));
  const annualCash = new Map(periodsOf(data.cash, "annual", asOf, false).map((r) => [r.period, r]));

  const annual = annualIncome.slice(0, 4).map((row, index) => {
    const prior = annualIncome[index + 1];
    const bal = annualBalance.get(row.period);
    const cf = annualCash.get(row.period);
    const rev = row.values.TOTAL_OPERATE_INCOME ?? row.values.OPERATE_INCOME;
    const priorRev = prior?.values.TOTAL_OPERATE_INCOME ?? prior?.values.OPERATE_INCOME;
    const cost = row.values.OPERATE_COST;
    const parent = row.values.PARENT_NETPROFIT;
    const priorParent = prior?.values.PARENT_NETPROFIT;
    const deductParent = row.values.DEDUCT_PARENT_NETPROFIT;
    const cfo = cf?.values.NETCASH_OPERATE;
    const capex = cf?.values.CONSTRUCT_LONG_ASSET;
    const assets = bal?.values.TOTAL_ASSETS;
    const liabilities = bal?.values.TOTAL_LIABILITIES;
    const parentEquity = bal?.values.TOTAL_PARENT_EQUITY;
    const receivables = bal?.values.ACCOUNTS_RECE;
    const inventory = bal?.values.INVENTORY;

    const netMargin = safeDiv(parent, rev);
    const grossMargin = finite(rev) && rev > 0 && finite(cost) ? safeDiv(rev - cost, rev) : null;
    const assetTurnover = safeDiv(rev, assets);
    const equityMultiplier = safeDiv(assets, parentEquity);
    const roe = safeDiv(parent, parentEquity);
    const debtRatio = safeDiv(liabilities, assets);

    return {
      period: row.period,
      availableOn: row.available,
      revenue: toBillions(rev),
      revenueYoY: numericComparePct(rev, priorRev, false),
      parentNetProfit: toBillions(parent),
      deductParentNetProfit: toBillions(deductParent),
      netIncomeYoY: numericComparePct(parent, priorParent, true),
      cfo: toBillions(cfo),
      capex: toBillions(capex),
      grossMargin,
      netMargin,
      cfoToNetIncome: finite(parent) && parent > 0 ? safeDiv(cfo, parent) : null,
      debtRatio,
      receivablesToRevenue: safeDiv(receivables, rev),
      inventoryToRevenue: safeDiv(inventory, rev),
      dupont: {
        roe,
        netMargin,
        assetTurnover,
        equityMultiplier,
      },
    };
  });

  const quarterIncome = periodsOf(data.income, "quarter", asOf, false);
  const quarterCash = new Map(periodsOf(data.cash, "quarter", asOf, false).map((r) => [r.period, r]));
  const quarterByPeriod = new Map(quarterIncome.map((r) => [r.period, r]));

  const quarters = quarterIncome.slice(0, 4).map((row) => {
    const year = Number(row.period.slice(0, 4));
    const priorYearPeriod = `${year - 1}${row.period.slice(4)}`;
    const prior = quarterByPeriod.get(priorYearPeriod);
    const cf = quarterCash.get(row.period);
    const rev = row.values.TOTAL_OPERATE_INCOME ?? row.values.OPERATE_INCOME;
    const priorRev = prior?.values.TOTAL_OPERATE_INCOME ?? prior?.values.OPERATE_INCOME;
    const cost = row.values.OPERATE_COST;
    const parent = row.values.PARENT_NETPROFIT;
    const priorParent = prior?.values.PARENT_NETPROFIT;
    const cfo = cf?.values.NETCASH_OPERATE;

    return {
      period: row.period,
      availableOn: row.available,
      revenue: toBillions(rev),
      revenueYoY: numericComparePct(rev, priorRev, false),
      parentNetProfit: toBillions(parent),
      netIncomeYoY: numericComparePct(parent, priorParent, true),
      grossMargin: finite(rev) && rev > 0 && finite(cost) ? safeDiv(rev - cost, rev) : null,
      netMargin: safeDiv(parent, rev),
      cfo: toBillions(cfo),
    };
  });

  return {
    unit: "亿元",
    asOf,
    annualCount: annual.length,
    quarterCount: quarters.length,
    annual,
    quarters,
  };
}

export const whatIfInputSchema = z.strictObject({
  waccDeltaBps: z.number().min(-400).max(600).optional(),
  terminalGrowthDeltaBps: z.number().min(-300).max(300).optional(),
  revenueGrowthShiftBps: z.number().min(-3000).max(3000).optional(),
  marginShiftBps: z.number().min(-1500).max(1500).optional(),
  g1DeltaBps: z.number().min(-2000).max(2000).optional(),
  g2DeltaBps: z.number().min(-1500).max(1500).optional(),
  g3DeltaBps: z.number().min(-1000).max(1000).optional(),
  keDeltaBps: z.number().min(-400).max(600).optional(),
  exitPe: z.number().min(3).max(80).optional(),
});

export type WhatIfInput = z.infer<typeof whatIfInputSchema>;

export function simulateWhatIfValuation(
  args: WhatIfInput,
  ctx: {
    operatingInput: OperatingModelInput | null;
    assumptions: DcfAssumptions | null;
    company: CompanyBasics;
  },
) {
  if (ctx.operatingInput) {
    const baseInput = ctx.operatingInput;
    const baseResult = calculateOperatingValuation(baseInput);
    const wacc = baseInput.wacc + (args.waccDeltaBps ?? 0) / 10000;
    const terminalGrowth = baseInput.terminalGrowth + (args.terminalGrowthDeltaBps ?? 0) / 10000;
    if (wacc <= 0.01 || wacc >= 0.4) {
      return { status: "invalid_scenario", message: "试算后的 WACC 超出合理范围（1%–40%）" };
    }
    if (terminalGrowth <= -0.05 || terminalGrowth >= 0.12) {
      return { status: "invalid_scenario", message: "试算后的永续增长率超出合理范围（-5%–12%）" };
    }
    if (wacc - terminalGrowth < 0.005) {
      return { status: "invalid_scenario", message: "试算后的 WACC 必须至少高于永续增长率 50bps" };
    }

    const revShift = (args.revenueGrowthShiftBps ?? 0) / 10000;
    const marginShift = (args.marginShiftBps ?? 0) / 10000;
    let forecast = baseInput.forecast;

    if (revShift !== 0 || marginShift !== 0) {
      if (baseInput.forecastDrivers?.length) {
        forecast = baseInput.forecastDrivers.map((row, idx) => {
          const revScale = Math.pow(1 + revShift, idx + 1);
          const revenue = row.segments.reduce((sum, seg) => sum + seg.revenue * revScale, 0);
          const segmentIncome = row.segments.reduce(
            (sum, seg) => sum + seg.revenue * revScale * (seg.afterTaxOperatingMargin + marginShift),
            0,
          );
          return {
            year: row.year,
            afterTaxOperatingIncome: segmentIncome + row.otherAfterTaxOperatingIncome,
            closingNoa: revenue / row.assetTurnover,
          };
        });
      } else {
        forecast = baseInput.forecast.map((row, idx) => {
          const scale = Math.pow(1 + revShift, idx + 1) * (1 + marginShift);
          return {
            year: row.year,
            afterTaxOperatingIncome: row.afterTaxOperatingIncome * scale,
            closingNoa: row.closingNoa * Math.pow(1 + revShift, idx + 1),
          };
        });
      }
    }

    const scenarioResult = calculateOperatingValuation({
      ...baseInput,
      wacc,
      terminalGrowth,
      forecast,
    });

    const basePrice = baseResult.prices.reoi;
    const scenarioPrice = scenarioResult.prices.reoi;
    const currentPrice = ctx.company.currentPrice;
    const baseUpside = currentPrice > 0 ? basePrice / currentPrice - 1 : null;
    const scenarioUpside = currentPrice > 0 ? scenarioPrice / currentPrice - 1 : null;

    return {
      status: "ok",
      track: "operating",
      note: "情景试算结果，未修改已保存模型参数",
      baseline: {
        targetPrice: round4(basePrice),
        currentPrice: round4(currentPrice),
        upside: round4(baseUpside),
        wacc: round4(baseInput.wacc),
        terminalGrowth: round4(baseInput.terminalGrowth),
        impliedRoic: round4(baseResult.terminal.impliedRoic),
      },
      scenario: {
        targetPrice: round4(scenarioPrice),
        upside: round4(scenarioUpside),
        wacc: round4(wacc),
        terminalGrowth: round4(terminalGrowth),
        impliedRoic: round4(scenarioResult.terminal.impliedRoic),
      },
      delta: {
        priceChange: round4(scenarioPrice - basePrice),
        priceChangePct: safeDiv(scenarioPrice - basePrice, Math.abs(basePrice)),
        upsideChange:
          baseUpside !== null && scenarioUpside !== null ? round4(scenarioUpside - baseUpside) : null,
      },
    };
  }

  if (ctx.assumptions) {
    const baseA = ctx.assumptions;
    const baseResult = calcDcf(baseA, ctx.company);
    const ke = baseA.ke + ((args.keDeltaBps ?? args.waccDeltaBps ?? 0) / 10000);
    const perpetualG = baseA.perpetualG + (args.terminalGrowthDeltaBps ?? 0) / 10000;
    const g1 = baseA.g1 + ((args.g1DeltaBps ?? args.revenueGrowthShiftBps ?? 0) / 10000);
    const g2 = baseA.g2 + (args.g2DeltaBps ?? 0) / 10000;
    const g3 = baseA.g3 + (args.g3DeltaBps ?? 0) / 10000;
    const exitPe = args.exitPe ?? baseA.exitPe;

    if (ke <= 0.02 || ke >= 0.4) {
      return { status: "invalid_scenario", message: "试算后的折现率 Ke 超出合理范围（2%–40%）" };
    }
    if (perpetualG <= -0.05 || perpetualG >= 0.12) {
      return { status: "invalid_scenario", message: "试算后的永续增长率超出合理范围（-5%–12%）" };
    }
    if (ke - perpetualG < 0.005) {
      return { status: "invalid_scenario", message: "试算后的折现率 Ke 必须至少高于永续增长率 50bps" };
    }

    const scenarioA: DcfAssumptions = {
      ...baseA,
      ke,
      reverseR: baseA.reverseR + ((args.keDeltaBps ?? args.waccDeltaBps ?? 0) / 10000),
      perpetualG,
      g1,
      g2,
      g3,
      exitPe,
    };
    const scenarioResult = calcDcf(scenarioA, ctx.company);
    const basePrice = baseResult.forward.adjustedTargetPrice;
    const scenarioPrice = scenarioResult.forward.adjustedTargetPrice;
    const baseUpside = baseResult.forward.adjustedUpside / 100;
    const scenarioUpside = scenarioResult.forward.adjustedUpside / 100;

    return {
      status: "ok",
      track: "legacy",
      note: "情景试算结果，未修改已保存模型参数",
      baseline: {
        targetPrice: round4(basePrice),
        currentPrice: round4(ctx.company.currentPrice),
        upside: round4(baseUpside),
        ke: round4(baseA.ke),
        perpetualG: round4(baseA.perpetualG),
        g1: round4(baseA.g1),
        exitPe: round4(baseA.exitPe),
        impliedKe: round4(baseResult.reverse.impliedKe),
      },
      scenario: {
        targetPrice: round4(scenarioPrice),
        upside: round4(scenarioUpside),
        ke: round4(ke),
        perpetualG: round4(perpetualG),
        g1: round4(g1),
        exitPe: round4(exitPe),
        impliedKe: round4(scenarioResult.reverse.impliedKe),
      },
      delta: {
        priceChange: round4(scenarioPrice - basePrice),
        priceChangePct: safeDiv(scenarioPrice - basePrice, Math.abs(basePrice)),
        upsideChange: round4(scenarioUpside - baseUpside),
      },
    };
  }

  return {
    status: "insufficient_data",
    message: "该标的尚未保存经营估值模型或简化 DCF 假设，暂无法进行情景试算",
  };
}
