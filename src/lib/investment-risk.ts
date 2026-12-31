import { z } from "zod";
import type { Book, Command, Stock } from "./investment";
import type { MarketQuotes } from "./market-quote";

const percentage = z.number().min(1).max(100);
export const policySchema = z
  .strictObject({
    single: percentage,
    sector: percentage,
    reserve: z.number().min(0).max(95),
    deviation: z.number().min(0.1).max(50),
  })
  .refine((x) => x.single <= x.sector);
export type Policy = z.infer<typeof policySchema>;
export const initialPolicy: Policy = { single: 25, sector: 50, reserve: 10, deviation: 10 };
export const auditSchema = z.strictObject({
  policy: policySchema,
  date: z.iso.date(),
  price: z.number().positive(),
  single: z.number(),
  sector: z.number(),
  cash: z.number(),
  nav: z.number(),
  industry: z.string(),
});
export type TradeAudit = z.infer<typeof auditSchema>;
export function industryOf(c?: Stock) {
  return c?.industry?.trim() || "未分类";
}
export function buyLot(ticker: string, quantity: number) {
  if (ticker.endsWith(".BJ")) return quantity >= 100 ? Math.floor(quantity) : 0;
  if (ticker.startsWith("688") || ticker.startsWith("689")) return quantity >= 200 ? Math.floor(quantity) : 0;
  return Math.floor(quantity / 100) * 100;
}
export function checkBuy(
  book: Book,
  companies: Stock[],
  quotes: MarketQuotes,
  command: Extract<Command, { price: number }>,
  today: string,
) {
  const { ticker, quantity, price, fee } = command;
  const blocked: string[] = [];
  const policy = book.policy;
  const p = book.positions[ticker];
  const company = companies.find((x) => x.ticker === ticker);
  if (!book.capital) blocked.push("请先开立模拟账户");
  if (!p) blocked.push("请先建立投资计划");
  if (p && p.status !== "维持") blocked.push("逻辑待观察或已失效，复核后再模拟买入");
  if (!company) blocked.push("请先恢复公司档案");
  if (buyLot(ticker, quantity) !== quantity) blocked.push("股数不符合该板块的买入单位");
  const cash = book.cash - Math.round(price * 100) * quantity - Math.round(fee * 100);
  if (cash < 0) blocked.push("模拟可用资金不足");
  const industry = industryOf(company);
  const q = quotes[ticker];
  let nav = cash,
    sector = 0,
    single = 0;
  let incomplete = false;
  const tickers = new Set([
    ticker,
    ...Object.values(book.positions)
      .filter((x) => x.shares > 0)
      .map((x) => x.ticker),
  ]);
  for (const t of tickers) {
    const mark = quotes[t],
      held = book.positions[t];
    if (
      !mark ||
      !Number.isFinite(mark.price) ||
      mark.price <= 0 ||
      !Number.isFinite(Date.parse(mark.date)) ||
      mark.date > today ||
      Date.parse(today) - Date.parse(mark.date) > 10 * 86400000
    ) {
      blocked.push(t + " 缺少近期有效报价");
      incomplete = true;
      continue;
    }
    const amount = Math.round(mark.price * 100) * ((held?.shares ?? 0) + (t === ticker ? quantity : 0));
    nav += amount;
    if (t === ticker) single = amount;
    if (industryOf(companies.find((x) => x.ticker === t) ?? held?.snapshot) === industry) sector += amount;
  }
  if (!q || incomplete || nav <= 0) return { blocked, audit: null };
  if (Math.abs(price / q.price - 1) * 100 > policy.deviation + 1e-8)
    blocked.push("成交价与核验报价偏差超过 " + policy.deviation + "%");
  const audit: TradeAudit = {
    policy,
    price: q.price,
    date: q.date,
    nav: nav / 100,
    industry,
    single: single / nav,
    sector: sector / nav,
    cash: cash / nav,
  };
  if (audit.single * 100 > policy.single + 1e-8) blocked.push("单只仓位超过 " + policy.single + "%");
  if (audit.sector * 100 > policy.sector + 1e-8) blocked.push("行业仓位超过 " + policy.sector + "%");
  if (audit.cash * 100 < policy.reserve - 1e-8) blocked.push("现金占比低于 " + policy.reserve + "%");
  return { blocked, audit };
}
