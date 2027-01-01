export const items = {
  income: {
    TOTAL_OPERATE_INCOME: "营业总收入",
    OPERATE_INCOME: "营业收入",
    TOTAL_OPERATE_COST: "营业总成本",
    OPERATE_COST: "营业成本",
    OPERATE_TAX_ADD: "税金及附加",
    SALE_EXPENSE: "销售费用",
    MANAGE_EXPENSE: "管理费用",
    RESEARCH_EXPENSE: "研发费用",
    FINANCE_EXPENSE: "财务费用",
    INVEST_INCOME: "投资收益",
    OTHER_INCOME: "其他收益",
    OPERATE_PROFIT: "营业利润",
    TOTAL_PROFIT: "利润总额",
    INCOME_TAX: "所得税费用",
    NETPROFIT: "净利润",
    PARENT_NETPROFIT: "归母净利润",
    DEDUCT_PARENT_NETPROFIT: "扣非归母净利润",
  },
  balance: {
    TOTAL_ASSETS: "资产总计",
    TOTAL_CURRENT_ASSETS: "流动资产",
    MONETARYFUNDS: "货币资金",
    ACCOUNTS_RECE: "应收账款",
    INVENTORY: "存货",
    TOTAL_NONCURRENT_ASSETS: "非流动资产",
    FIXED_ASSET: "固定资产",
    INTANGIBLE_ASSET: "无形资产",
    TOTAL_LIABILITIES: "负债合计",
    TOTAL_CURRENT_LIAB: "流动负债",
    ACCOUNTS_PAYABLE: "应付账款",
    SHORT_LOAN: "短期借款",
    LONG_LOAN: "长期借款",
    TOTAL_EQUITY: "股东权益",
    TOTAL_PARENT_EQUITY: "归母净资产",
    MINORITY_EQUITY: "少数股东权益",
  },
  cash: {
    NETCASH_OPERATE: "经营活动现金流净额",
    SALES_SERVICES: "销售商品、提供劳务收到的现金",
    PAY_STAFF_CASH: "支付给职工的现金",
    NETCASH_INVEST: "投资活动现金流净额",
    CONSTRUCT_LONG_ASSET: "购建长期资产支出",
    NETCASH_FINANCE: "筹资活动现金流净额",
    RECEIVE_LOAN_CASH: "取得借款收到的现金",
    PAY_DEBT_CASH: "偿还债务支付的现金",
  },
} as const;
export type Statement = keyof typeof items;
export type PeriodMode = "reported" | "annual" | "quarter";
export type ReportRow = { period: string; available: string; values: Record<string, number | null> };
export type Statements = Record<Statement, ReportRow[]>;
export function lag(period: string, quarters: number) {
  const d = new Date(period);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1 - quarters * 3, 0))
    .toISOString()
    .slice(0, 10);
}
export function periodsOf(rows: ReportRow[], mode: PeriodMode, asOf: string, point = false) {
  const table = new Map<string, ReportRow>();
  for (const r of rows)
    if (r.available <= asOf && (!table.has(r.period) || table.get(r.period)!.available <= r.available))
      table.set(r.period, r);
  return [...table.values()]
    .filter((r) => mode !== "annual" || r.period.endsWith("12-31"))
    .map((row) => {
      if (point || mode !== "quarter" || row.period.endsWith("03-31")) return row;
      const prev = table.get(lag(row.period, 1));
      return {
        period: row.period,
        available: prev && prev.available > row.available ? prev.available : row.available,
        values: Object.fromEntries(
          Object.entries(row.values).map(([id, end]) => {
            const start = prev?.values[id];
            return [id, start == null || end == null ? null : end - start];
          }),
        ),
      } as ReportRow;
    })
    .sort((a, b) => b.period.localeCompare(a.period));
}
export function compare(value: number | null | undefined, prior: number | null | undefined, profit = false) {
  if (value == null || prior == null) return null;
  if (profit && value > 0 && prior < 0) return "扭亏";
  if (profit && value < 0 && prior > 0) return "转亏";
  return prior === 0 ? null : (100 * (value - prior)) / Math.abs(prior);
}
export function commonSize(row: ReportRow, key: string, statement: "income" | "balance") {
  const v = row.values[key],
    base = row.values[statement === "balance" ? "TOTAL_ASSETS" : "TOTAL_OPERATE_INCOME"];
  return v == null || base == null || base <= 0 ? null : (100 * v) / base;
}
