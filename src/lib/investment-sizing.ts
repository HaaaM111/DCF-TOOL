import { z } from "zod";
import { project, reviewFlags, symbolSchema, type Book, type Stock } from "./investment";
import { buyLot, checkBuy, industryOf } from "./investment-risk";
import type { MarketQuotes } from "./market-quote";
import type { Snapshot } from "./investment-forecast";

export const sizingParameters = z.strictObject({
  weight: z.number().min(0).max(100),
  budget: z.number().min(0).max(100),
  stress: z.number().min(1).max(100),
  discount: z.number().min(0).max(99),
});
export type Parameters = z.infer<typeof sizingParameters>;
export const sizingRequest = z.strictObject({
  ticker: symbolSchema,
  version: z.number().int().nonnegative(),
  params: sizingParameters,
});
export function forecastBrief(last: Snapshot, revision: number) {
  const first = last.rows[0],
    end = last.rows[2],
    consensus = last.consensus.find((r) => r.year === first.year)?.eps ?? null;
  const gap = consensus !== null && consensus > 0 ? first.eps / consensus - 1 : null;
  const growth = first.eps > 0 && end.eps > 0 ? 100 * (Math.sqrt(end.eps / first.eps) - 1) : null;
  return {
    revision,
    at: last.at,
    date: last.date,
    period: last.period,
    year: first.year,
    eps: first.eps,
    consensus,
    gap,
    end: end.year,
    exitPE: last.inputs.exitPE,
    growth: growth !== null && growth >= -99 && growth <= 300 && first.eps <= 1e5 ? growth : null,
  };
}
export type Brief = ReturnType<typeof forecastBrief>;
export function sizePosition(
  book: Book,
  companies: Stock[],
  quotes: MarketQuotes,
  today: string,
  stock: Stock,
  params: Parameters,
  forecast: Brief | null,
  reviewedAt: string | null,
) {
  const t = stock.ticker,
    pos = book.positions[t],
    current = pos?.shares ?? 0,
    plan = pos?.plan;
  const held = Object.values(book.positions).filter((p) => p.shares > 0);
  const valid = (k: string) => {
    const q = quotes[k];
    return q &&
      q.price >= 0.01 &&
      q.price <= 1e6 &&
      Number.isFinite(q.price) &&
      q.date <= today &&
      Date.parse(today) - Date.parse(q.date) <= 864000000
      ? q
      : null;
  };
  const mark = valid(t);
  const mixed = held.some((p) => !valid(p.ticker) || valid(p.ticker)?.date !== mark?.date);
  const price = mark ? Math.round(mark.price * 100) : 0;
  const industry = industryOf(stock);
  const flags = pos ? reviewFlags(pos, stock, today) : [];
  if (forecast && reviewedAt && forecast.at > reviewedAt) flags.push("盈利预测已更新");
  const value = stock.valuation;
  const aligned =
    value &&
    !value.retrospective &&
    value.value > 0 &&
    mark &&
    value.asOf === mark.date &&
    value.cutoff <= mark.date
      ? value.value
      : null;
  const scenarios = plan
    ? project({ ...plan.forecast, price: price ? price / 100 : plan.forecast.price })
    : null;
  const anchor = scenarios ? Math.min(scenarios.limit, aligned ?? Infinity) : null;
  const margin = anchor && price ? 1 - price / 100 / anchor : null;
  const stress = Math.max(
    params.stress / 100,
    scenarios && price ? 1 - (scenarios.cases[0].limit * 100) / price : 0,
  );
  const issues: string[] = [];
  if (!book.capital) issues.push("未开立模拟账户");
  if (!plan) issues.push("尚未保存投资计划");
  if (!mark) issues.push("缺少近期有效报价");
  if (mixed) issues.push("持仓报价缺失或交易日不一致");
  const nav =
    book.capital && mark && !mixed
      ? held.reduce((s, p) => s + p.shares * Math.round(quotes[p.ticker]!.price * 100), book.cash)
      : null;
  if (nav !== null && nav <= 0) issues.push("模拟净资产不足");
  const base = {
    price: mark ? price / 100 : null,
    date: mark?.date ?? null,
    industry,
    forecast,
    issues,
    flags,
    aligned,
    anchor,
    margin,
    limit: scenarios?.limit ?? null,
    bear: scenarios?.cases[0].limit ?? null,
    annual: mark && scenarios ? scenarios.annualized : null,
    nav: nav === null ? null : nav / 100,
    current,
    weight: nav && nav > 0 ? (current * price) / nav : null,
    stress,
  };
  if (issues.length || !nav || !plan || margin === null) return { ...base, calculation: null };
  const other = held.reduce((sum, p) => {
    const c = companies.find((x) => x.ticker === p.ticker) ?? p.snapshot;
    return p.ticker !== t && industryOf(c) === industry
      ? sum + Math.round(quotes[p.ticker]!.price * 100) * p.shares
      : sum;
  }, 0);
  const { single, sector, reserve } = book.policy;
  // All ceilings describe the total position after this single simulated trade, in fen.
  const caps = [
    { name: "自定目标", amount: (nav * params.weight) / 100 },
    { name: "压力损失预算", amount: (nav * params.budget) / 100 / stress },
    { name: "单只上限", amount: (nav * single) / 100 },
    { name: "行业剩余额度", amount: Math.max(0, (nav * sector) / 100 - other) },
    { name: "现金底线", amount: Math.max(0, current * price + book.cash - (nav * reserve) / 100) },
  ].map((x) => ({ name: x.name, amount: Math.floor(x.amount + 1e-6) / 100 }));
  const binding = caps.reduce((a, b) => (a.amount <= b.amount ? a : b));
  const ceiling = Math.floor((binding.amount * 100 + 1e-6) / price);
  const reasons = [...flags];
  if (margin * 100 + 1e-8 < params.discount) reasons.push("折价未达到要求");
  if (
    industry === "未分类" ||
    held.some((p) => industryOf(companies.find((x) => x.ticker === p.ticker) ?? p.snapshot) === "未分类")
  )
    reasons.push("行业分类不全");
  const change = ceiling - current;
  let diff = change > 0 ? buyLot(t, change) : change;
  // Do not round a sale beyond the requested reduction or liquidate a residual position silently.
  if (change < 0 && ceiling > 0) diff = -buyLot(t, -change);
  if (diff > 0) {
    const check = checkBuy(
      book,
      companies,
      quotes,
      { type: "buy", ticker: t, price: price / 100, quantity: diff, fee: 0, note: "仓位预检" },
      today,
    );
    reasons.push(...check.blocked);
  }
  if (Math.abs(diff) > 1e7) reasons.push("超过单笔模拟股数上限");
  if (change !== 0 && !diff) reasons.push("差额不足交易单位");
  const blocked = diff > 0 ? reasons.length > 0 : Math.abs(diff) > 1e7;
  const trade = blocked ? 0 : diff;
  const target = current + trade;
  return {
    ...base,
    calculation: {
      caps,
      binding: binding.name,
      ceiling,
      reasons,
      trade,
      target,
      weight: (target * price) / nav,
      cash: (book.cash - trade * price) / 100,
      loss: (target * price * stress) / 100,
      budget: (nav * params.budget) / 10000,
      residual: Math.max(0, target - ceiling),
      amount: (trade * price) / 100,
    },
  };
}
export type Sizing = ReturnType<typeof sizePosition>;
