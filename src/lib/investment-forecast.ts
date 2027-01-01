import { z } from "zod";
import type { Filing } from "./investment-filings";
import { visibleRow } from "./investment-monitor";

export class ForecastError extends Error {}
const ticker = z.string().regex(/^\d{6}\.S[HZ]$/);
const name = z.string().trim().min(1).max(100);
const n = z.number().finite();
const positive = n.positive();
const rate = n.min(0).max(100);
const change = n.min(-95).max(300);
const year = z.number().int().min(1990).max(2200);
const segment = z.strictObject({ name, revenue: positive, cost: n.nonnegative() });
export const annualSchema = z.strictObject({
  ticker,
  year,
  revenue: positive,
  cost: positive,
  net: n,
  parent: n,
  pretax: n,
  interest: n.nonnegative(),
  assets: positive,
  equity: n,
  liabilities: n.nonnegative(),
  cash: n.nonnegative(),
  ar: n.nonnegative(),
  inventory: n.nonnegative(),
  ap: n.nonnegative(),
  debt: n.nonnegative(),
  capex: n.nonnegative(),
  da: n.nonnegative(),
  cfo: n,
  shares: positive,
  segments: z.array(segment).min(1).max(40),
});
export type Annual = z.infer<typeof annualSchema>;
const inputs = z.strictObject({
  drivers: z
    .array(z.strictObject({ name, volume: change, price: change, unitCost: change }))
    .min(1)
    .max(40),
  tax: rate,
  burden: n.min(-100).max(200),
  capex: n.min(0).max(300),
  interest: rate,
  payout: rate,
  hurdle: rate,
  exitPE: positive.min(0.01).max(500),
  shares: positive.max(1e6).min(0.0001),
});
export type Drivers = z.infer<typeof inputs>;
export const forecastRequest = z.union([
  z.strictObject({ ticker, action: z.enum(["read", "refresh"]) }),
  z.strictObject({
    ticker,
    action: z.enum(["preview", "save"]),
    inputs,
    revision: z.number().int().nonnegative(),
    stamp: z.string().regex(/^[0-9a-f]{64}$/),
  }),
]);
export const consensusSchema = z.array(z.object({ year, eps: n })).max(5);
export type Consensus = z.infer<typeof consensusSchema>;
const total = (rows: Annual["segments"], k: "revenue" | "cost") => rows.reduce((s, r) => s + r[k], 0);
export function products(data: unknown, revenue: number, cost: number) {
  const rows = z.array(segment).min(1).max(39).safeParse(data);
  const single = [{ name: "合并口径", revenue, cost }];
  if (!rows.success || new Set(rows.data.map((x) => x.name)).size !== rows.data.length) return single;
  const r = revenue - total(rows.data, "revenue"),
    c = cost - total(rows.data, "cost");
  if (Math.abs(r) < 1e-5 && Math.abs(c) < 1e-5) {
    const first = rows.data[0];
    if (first.revenue + r <= 0 || first.cost + c < 0) return single;
    first.revenue += r;
    first.cost += c;
  } else if (r > 0 && c >= 0 && r < revenue * 0.4 && !rows.data.some((x) => x.name === "未分拆业务"))
    rows.data.push({ name: "未分拆业务", revenue: r, cost: c });
  else return single;
  return rows.data.sort((a, b) => b.revenue - a.revenue);
}
const round = (v: number) => +v.toFixed(5);
export function defaults(a: Annual): Drivers {
  const result = inputs.safeParse({
    drivers: a.segments.map((x) => ({ name: x.name, volume: 0, price: 0, unitCost: 0 })),
    tax: a.pretax > 0 && a.net >= 0 && a.net <= a.pretax ? round(100 * (1 - a.net / a.pretax)) : 25,
    burden: round((100 * (a.revenue - a.cost - a.pretax - a.interest)) / a.revenue),
    capex: round((100 * a.capex) / a.revenue),
    interest: a.debt > 0 ? round((100 * a.interest) / a.debt) : 0,
    payout: 0,
    hurdle: 10,
    exitPE: 15,
    shares: a.shares,
  });
  if (!result.success)
    throw new ForecastError("基年费用、资本开支、股本或融资成本超出简化模型范围，请复核财报");
  return result.data;
}
export function aligned(a: Annual, d: Drivers) {
  return (
    a.segments.length === d.drivers.length &&
    a.segments.every((s) => d.drivers.some((x) => x.name === s.name))
  );
}
export function periods(rows: Filing[], today: string) {
  const annual = visibleRow(
    rows.filter((x) => x.period.endsWith("12-31")),
    today,
  );
  if (!annual) throw new ForecastError("缺少已披露年报，无法建立预测基期");
  const y = Number(annual.period.slice(0, 4));
  const latest = visibleRow(rows, today)!;
  if (Number(latest.period.slice(0, 4)) > y + 1) throw new ForecastError("年报断档，请先更新财报");
  const current = latest.period === annual.period ? null : latest;
  const prior = current ? visibleRow(rows, today, y + current.period.slice(4)) : null;
  return { annual, current, prior };
}
export type Periods = ReturnType<typeof periods>;
export function interim({ annual, current, prior }: Periods) {
  if (
    !current ||
    !prior ||
    !annual.revenue ||
    !current.revenue ||
    !prior.revenue ||
    current.revenue <= 0 ||
    prior.revenue <= 0 ||
    prior.revenue >= annual.revenue ||
    current.profit == null ||
    prior.profit == null
  )
    return null;
  return {
    fraction: prior.revenue / annual.revenue,
    sales: current.revenue / 1e8,
    profit: current.profit / 1e8,
    priorProfit: prior.profit / 1e8,
    period: current.period,
  };
}
export function calculate(a: Annual, d: Drivers, ytd: ReturnType<typeof interim>) {
  if (!aligned(a, d)) throw new ForecastError("产品分部已变化，请重新核对业务假设");
  let { cash, ar, inventory, ap, debt, equity } = a;
  let otherAssets = a.assets - cash - ar - inventory;
  const otherLiabilities = a.liabilities - ap - debt;
  if (Math.abs(a.assets - a.liabilities - a.equity) > 1e-6 || otherLiabilities < -1e-6 || otherAssets < 0)
    throw new ForecastError("基期资产负债未对齐");
  let pieces = a.segments;
  const rows = [];
  for (let i = 1; i <= 3; i++) {
    const y = i === 1 ? ytd : null;
    const plan = pieces.map((p) => {
      const x = d.drivers.find((x) => x.name === p.name)!;
      const units = 1 + x.volume / 100;
      return {
        name: p.name,
        revenue: p.revenue * units * (1 + x.price / 100),
        cost: p.cost * units * (1 + x.unitCost / 100),
      };
    });
    const sales = total(plan, "revenue");
    const scale = y ? y.sales / sales + 1 - y.fraction : 1;
    pieces = plan.map((x) => ({ ...x, revenue: x.revenue * scale, cost: x.cost * scale }));
    const revenue = total(pieces, "revenue"),
      cost = total(pieces, "cost");
    const burden = (revenue * d.burden) / 100,
      ebit = revenue - cost - burden,
      interest = (debt * d.interest) / 100;
    const pretax = ebit - interest,
      tax = (Math.max(0, pretax) * d.tax) / 100;
    const minority = ((a.net - a.parent) * revenue) / a.revenue;
    // Replace the modeled YTD parent income by the reported amount. Keep prior seasonality in the remainder.
    const modeledParent = pretax - tax - minority;
    const remaining = y
      ? (sales - total(plan, "cost") - (sales * d.burden) / 100) * (1 - y.fraction) -
        interest * (1 - y.fraction)
      : 0;
    const seasonal = y ? a.parent * y.fraction - y.priorProfit : 0;
    const adjustment = y
      ? y.profit +
        remaining -
        (Math.max(0, remaining) * d.tax) / 100 -
        (((a.net - a.parent) * sales) / a.revenue) * (1 - y.fraction) +
        seasonal -
        modeledParent
      : 0;
    const net = pretax - tax + adjustment,
      parent = net - minority;
    const dividends = (Math.max(0, parent) * d.payout) / 100;
    const capex = (revenue * d.capex) / 100,
      da = (a.da * revenue) / a.revenue;
    const wc = ar + inventory - ap;
    ar = (a.ar * revenue) / a.revenue;
    inventory = (a.inventory * cost) / a.cost;
    ap = (a.ap * cost) / a.cost;
    const delta = ar + inventory - ap - wc,
      cfo = net + da - delta,
      cfi = -capex;
    const openingCash = cash,
      borrow = Math.max(0, dividends - openingCash - cfo - cfi),
      cff = borrow - dividends;
    cash = openingCash + cfo + cfi + cff;
    debt += borrow;
    equity += net - dividends;
    otherAssets += capex - da;
    const assets = cash + ar + inventory + otherAssets,
      liabilities = debt + ap + otherLiabilities;
    const balance = assets - liabilities - equity;
    if (!Number.isFinite(balance) || Math.abs(balance) > 1e-5 || otherAssets < 0)
      throw new ForecastError("三表校验失败，请检查折旧、资本开支与增长假设");
    rows.push({
      year: a.year + i,
      pieces,
      revenue,
      cost,
      burden,
      ebit,
      interest,
      pretax,
      tax,
      adjustment,
      net,
      minority,
      parent,
      eps: parent / d.shares,
      ar,
      inventory,
      ap,
      debt,
      equity,
      cash,
      otherAssets,
      otherLiabilities,
      assets,
      liabilities,
      balance,
      openingCash,
      da,
      delta,
      cfo,
      capex,
      cfi,
      dividends,
      borrow,
      cff,
    });
  }
  return rows;
}
export type Projection = ReturnType<typeof calculate>;
export type Quote = { price: number; date: string };
export function compare(rows: Projection, a: Annual, d: Drivers, est: Consensus, quote: Quote | null) {
  return rows.map((r) => {
    const eps = est.find((x) => x.year === r.year)?.eps ?? null;
    const years = quote ? (Date.parse(r.year + "-12-31") - Date.parse(quote.date)) / 31557600000 : 0;
    const required = quote && years > 0 ? (quote.price * (1 + d.hurdle / 100) ** years) / d.exitPE : null;
    const growth =
      required !== null && a.parent > 0
        ? 100 * (((required * d.shares) / a.parent) ** (1 / (r.year - a.year)) - 1)
        : null;
    return {
      year: r.year,
      model: r.eps,
      eps,
      spread: eps === null ? null : r.eps - eps,
      gap: eps !== null && eps > 0 ? (r.eps / eps - 1) * 100 : null,
      required,
      growth,
      delta: required === null ? null : r.eps - required,
    };
  });
}
export const snapshot = z.strictObject({
  date: z.iso.date(),
  at: z.iso.datetime(),
  cause: z.enum(["手动", "滚动"]),
  stamp: z.string(),
  period: z.iso.date(),
  base: annualSchema,
  ytd: z.object({ fraction: n, sales: n, profit: n, priorProfit: n, period: z.iso.date() }).nullable(),
  inputs,
  consensus: consensusSchema,
  captured: z.iso.datetime(),
  quote: z.object({ price: positive, date: z.iso.date() }).nullable(),
  rows: z.array(z.strictObject({ year, parent: n, revenue: n, eps: n })).length(3),
});
export type Snapshot = z.infer<typeof snapshot>;
export function score(versions: Snapshot[], rows: Filing[], today: string) {
  const years = [...new Set(versions.map((v) => v.rows[0].year))];
  const records = years.flatMap((y) => {
    const reports = rows
      .filter((r) => r.period === y + "-12-31" && r.available <= today)
      .sort(
        (a, b) =>
          a.notice.localeCompare(b.notice) ||
          a.available.localeCompare(b.available) ||
          a.captured.localeCompare(b.captured),
      );
    const actual = reports[0];
    if (!actual || actual.profit === null || actual.available !== actual.notice) return [];
    const last = versions
      .filter((v) => v.rows[0].year === y && v.date < actual.notice && v.date <= y + "-12-31")
      .at(-1);
    if (!last) return [];
    const forecast = last.rows[0].parent,
      profit = actual.profit / 1e8,
      error = profit - forecast;
    return [
      {
        year: y,
        date: last.date,
        forecast,
        profit,
        error,
        percent: profit === 0 ? null : 100 * Math.abs(error / profit),
        sales: last.rows[0].revenue,
      },
    ];
  });
  const count = records.length;
  const sum = records.reduce((s, r) => s + Math.abs(r.profit), 0),
    abs = records.reduce((s, r) => s + Math.abs(r.error), 0);
  return {
    records,
    mae: count ? abs / count : null,
    wape: sum ? (100 * abs) / sum : null,
    correction: count >= 3 ? records.reduce((s, r) => s + (100 * r.error) / r.sales, 0) / count : null,
  };
}
