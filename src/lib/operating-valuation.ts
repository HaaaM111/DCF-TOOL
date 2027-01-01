import { z } from "zod";

const amount = z.number().min(-1e12).max(1e12);
const source = z.strictObject({
  name: z.string().trim().min(1).max(240),
  availableOn: z.iso.date(),
});

export const operatingEvidenceFields = {
  openingNoa: "期初经营资产",
  netFinancialObligations: "净金融负债",
  minorityInterest: "少数股东权益",
  shares: "股数",
  wacc: "WACC",
  terminalGrowth: "永续增长率",
  forecast: "经营预测",
  quote: "市场价格",
} as const;

const evidence = z.strictObject({
  field: z.enum(Object.keys(operatingEvidenceFields) as [keyof typeof operatingEvidenceFields]),
  periodEnd: z.iso.date().optional(),
  availableOn: z.iso.date(),
  source: z.string().trim().min(1).max(160),
  locator: z.string().trim().min(1).max(240),
  edition: z.enum(["original", "restated", "assumption", "unverified"]),
});

export const operatingValuationSchema = z.strictObject({
  ticker: z.string().regex(/^[A-Z0-9][A-Z0-9.-]{0,19}$/),
  baseYear: z.number().int().min(1900).max(2100),
  informationCutoff: z.iso.date(),
  currency: z.enum(["CNY", "HKD", "USD"]),
  scale: z.enum(["ones", "millions", "hundredMillions"]),
  openingSource: source,
  forecastSource: source,
  openingNoa: amount,
  netFinancialObligations: amount,
  minorityInterest: amount.nonnegative(),
  shares: z.number().min(1e-6).max(1e12),
  wacc: z.number().min(0.001).max(1),
  terminalGrowth: z.number().min(-0.99).max(1),
  forecast: z.array(z.strictObject({
    year: z.number().int(),
    afterTaxOperatingIncome: amount,
    closingNoa: amount,
  })).min(1).max(30),
  benchmarkPrice: amount.optional(),
  evidence: z.array(evidence).max(24).optional(),
  quote: z.strictObject({
    price: z.number().min(1e-6).max(1e12),
    date: z.iso.date(),
    source: z.string().trim().min(1).max(240),
  }).optional(),
}).superRefine((input, ctx) => {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: "custom", path, message });
  if (input.wacc - input.terminalGrowth < 0.0001) {
    issue(["terminalGrowth"], "WACC 必须至少高于永续增长率 1 个基点");
  }
  if (input.informationCutoff < `${input.baseYear}-12-31`) {
    issue(["informationCutoff"], "资料截止日须在基期年末当日或之后");
  }
  for (const key of ["openingSource", "forecastSource"] as const) {
    if (input[key].availableOn > input.informationCutoff) {
      issue([key, "availableOn"], "资料可得日晚于资料截止日");
    }
  }
  if (input.quote && input.quote.date > input.informationCutoff) {
    issue(["quote", "date"], "报价日晚于资料截止日");
  }
  input.evidence?.forEach((item, index) => {
    if (item.availableOn > input.informationCutoff) issue(["evidence", index, "availableOn"], "凭证可得日晚于资料截止日");
    if (item.edition !== "assumption" && item.periodEnd && item.periodEnd > item.availableOn) {
      issue(["evidence", index, "periodEnd"], "观察期末不能晚于凭证可得日");
    }
    if (item.field === "quote" && (!input.quote || item.periodEnd !== input.quote.date)) {
      issue(["evidence", index, "periodEnd"], "行情凭证须与报价日一致");
    }
  });
  input.forecast.forEach((row, index) => {
    if (row.year !== input.baseYear + index + 1) {
      issue(["forecast", index, "year"], "预测年度须从基期次年起连续排列");
    }
  });
});

export type OperatingValuationInput = z.infer<typeof operatingValuationSchema>;

export function calculateOperatingValuation(input: OperatingValuationInput) {
  const { wacc, terminalGrowth: g, openingNoa, netFinancialObligations, minorityInterest, shares } = input;
  const valuationDate = `${input.baseYear}-12-31`;
  const retrospective = [input.openingSource, input.forecastSource, ...input.evidence ?? []]
    .some((source) => source.availableOn > valuationDate);

  let priorNoa = openingNoa;
  let priorIncome = 0;
  let priorFcf = 0;
  let pvFcf = 0;
  let pvReoi = 0;
  let pvAoig = 0;
  const rows = input.forecast.map(({ year, afterTaxOperatingIncome: income, closingNoa }, index) => {
    const reinvestment = closingNoa - priorNoa;
    const fcff = income - reinvestment;
    const reoi = income - wacc * priorNoa;
    const aoig = index === 0 ? null : (income - priorIncome) - wacc * (priorIncome - priorFcf);
    const discount = (1 + wacc) ** -(index + 1);
    pvFcf += fcff * discount;
    pvReoi += reoi * discount;
    if (aoig !== null) pvAoig += aoig * discount * (1 + wacc);
    priorNoa = closingNoa;
    priorIncome = income;
    priorFcf = fcff;
    return { year, income, closingNoa, reinvestment, fcff, reoi, aoig };
  });

  const last = rows[rows.length - 1];
  const terminalDiscount = (1 + wacc) ** -rows.length;
  // Grow ReOI and NOA at the same steady-state rate after the explicit forecast.
  const nextReoi = last.reoi * (1 + g);
  const nextIncome = nextReoi + wacc * last.closingNoa;
  const nextFcff = nextIncome - g * last.closingNoa;
  const pvOperatingTerminal = nextFcff / (wacc - g) * terminalDiscount;
  const operatingValue = pvFcf + pvOperatingTerminal;
  const reoiValue = openingNoa + pvReoi + nextReoi / (wacc - g) * terminalDiscount;
  // AOIG is discounted one period earlier than the matching ReOI.
  const pvAoigTerminal = g * last.reoi / (wacc - g) * terminalDiscount * (1 + wacc);
  const aoigValue = (rows[0].income + pvAoig + pvAoigTerminal) / wacc;

  const perShare = (value: number) => (value - netFinancialObligations - minorityInterest) / shares;
  const prices = { fcff: perShare(operatingValue), reoi: perShare(reoiValue), aoig: perShare(aoigValue) };
  const operatingValues = [operatingValue, reoiValue, aoigValue];
  const maximumGap = (Math.max(...operatingValues) - Math.min(...operatingValues)) / shares;
  // Use a relative floor for roundoff with very large valuation components.
  const tolerance = Math.max(1e-8, Math.max(...operatingValues.map(Math.abs)) / shares * 1e-9);
  const equityValue = operatingValue - netFinancialObligations - minorityInterest;
  const unverifiedEvidence = input.evidence?.some((item) => item.edition === "unverified") ?? false;
  const marketComparable = !!input.quote && input.quote.date === valuationDate && !retrospective && !unverifiedEvidence;
  let impliedGrowth: number | null = null;
  if (input.quote && marketComparable && last.reoi !== 0) {
    const marketOperatingValue = input.quote.price * shares + netFinancialObligations + minorityInterest;
    const requiredReoiTerminal = (marketOperatingValue - openingNoa - pvReoi) / terminalDiscount;
    const growth = (wacc * requiredReoiTerminal - last.reoi) / (requiredReoiTerminal + last.reoi);
    if (Number.isFinite(growth) && growth > -1 && growth < wacc) impliedGrowth = growth;
  }

  return {
    model: "annual-operating-valuation-v1",
    input,
    valuationDate,
    retrospective,
    rows,
    terminal: { year: last.year + 1, growth: g, afterTaxOperatingIncome: nextIncome, fcff: nextFcff, reoi: nextReoi,
      impliedRoic: last.closingNoa > 0 ? nextIncome / last.closingNoa : null,
      reinvestmentRate: nextIncome > 0 && last.closingNoa > 0 ? g * last.closingNoa / nextIncome : null,
      pvOperatingTerminal, operatingValueShare: operatingValue > 0 ? pvOperatingTerminal / operatingValue : null },
    bridge: { operatingValue, netFinancialObligations, minorityInterest, equityValue },
    prices,
    reconciliation: { maximumGap, tolerance, passed: maximumGap <= tolerance },
    benchmarkDifference: input.benchmarkPrice === undefined ? null : prices.reoi - input.benchmarkPrice,
    marketComparable,
    impliedGrowth,
  };
}

export type OperatingValuationResult = ReturnType<typeof calculateOperatingValuation>;
