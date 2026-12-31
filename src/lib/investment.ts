import { z } from "zod";
import { policySchema, initialPolicy, type Policy, type TradeAudit } from "./investment-risk";
import { checksSchema, compareChecks } from "./investment-checks";

export const symbolSchema = z
  .string()
  .toUpperCase()
  .regex(/^\d{6}\.(SH|SZ|BJ)$/);
const money = z
  .number()
  .min(0)
  .max(1e9)
  .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 0.0001);
const price = z.number().min(0.01).max(1e6).multipleOf(0.01);
const memo = z.string().trim().min(1).max(1000);
const scenario = z.strictObject({
  growth: z.number().min(-99).max(300),
  pe: z.number().positive().max(2000),
  dividend: z.number().min(0).max(1e5),
  weight: z.number().min(0).max(100),
});
export const forecastSchema = z
  .strictObject({
    price,
    eps: z.number().positive().max(1e5),
    years: z.number().int().min(1).max(10),
    hurdle: z.number().min(0).max(200),
    cases: z.array(scenario).length(3),
  })
  .refine(
    (f) => Math.abs(f.cases.reduce((n, row) => n + row.weight, 0) - 100) < 1e-7,
    "情景权重之和须为 100%",
  );
export type Forecast = z.infer<typeof forecastSchema>;
export const labels = ["悲观", "基准", "乐观"];
export function project(f: Forecast) {
  const cases = f.cases.map((item, i) => {
    const eps = f.eps * (1 + item.growth / 100) ** f.years;
    const exit = eps * item.pe;
    const total = exit + item.dividend;
    return {
      label: labels[i],
      eps,
      exit,
      total,
      cagr: (total / f.price) ** (1 / f.years) - 1,
      limit: total / (1 + f.hurdle / 100) ** f.years,
    };
  });
  const weighted = cases.reduce((n, row, i) => n + (row.total * f.cases[i].weight) / 100, 0);
  return {
    cases,
    weighted,
    annualized: (weighted / f.price) ** (1 / f.years) - 1,
    limit: weighted / (1 + f.hurdle / 100) ** f.years,
    ordered: cases.every((row, i) => !i || row.total >= cases[i - 1].total),
  };
}

const plan = z.strictObject({
  type: z.literal("plan"),
  ticker: symbolSchema,
  forecast: forecastSchema,
  thesis: memo,
  checks: checksSchema.optional(),
  invalidation: memo,
  catalyst: memo,
  reviewDate: z.iso.date(),
  source: memo,
  revision: z.string().max(100).nullable(),
});
const review = z.strictObject({
  type: z.literal("review"),
  ticker: symbolSchema,
  result: z.enum(["维持", "观察", "失效"]),
  note: memo,
  reviewDate: z.iso.date(),
});
const trade = z.strictObject({
  type: z.enum(["buy", "sell"]),
  ticker: symbolSchema,
  quantity: z.number().int().min(1).max(10000000),
  price,
  fee: money,
  note: memo,
});
export const commandSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("open"), amount: money.refine((n) => n > 0) }),
  z.strictObject({ type: z.literal("policy"), policy: policySchema }),
  plan,
  review,
  trade,
  z.strictObject({
    type: z.literal("dividend"),
    ticker: symbolSchema,
    amount: money.refine((n) => n > 0),
    note: memo,
  }),
]);
export const submitSchema = z.strictObject({
  version: z.number().int().nonnegative(),
  command: commandSchema,
});
export type Command = z.infer<typeof commandSchema>;
export type Plan = z.infer<typeof plan>;
export type Stock = {
  id: string;
  ticker: string;
  name: string;
  industry: string;
  financialUpdatedAt?: string | null;
  financials?: {
    profit: number;
    sales: number;
    book: number;
    cfo: number;
    capex: number;
    debt: number;
    shares: number;
  };
  eps: number | null;
  price: number | null;
  valuation: { revision: string; value: number; asOf: string; cutoff: string; retrospective: boolean } | null;
  announcement: { id: string; title: string; date: string } | null;
};
export type Entry = {
  audit?: TradeAudit;
  seq: number;
  date: string;
  command: Command;
  snapshot: Stock | null;
};
export type Position = {
  ticker: string;
  shares: number;
  cost: number;
  realized: number;
  dividends: number;
  lastFill: number;
  plan: Plan;
  version: number;
  snapshot: Stock;
  status: "维持" | "观察" | "失效";
  due: string;
  checked: Stock;
  trades: number;
};
export class LedgerError extends Error {}
const cents = (n: number) => Math.round(n * 100);

// Rebuild from immutable events. All monetary balances use integer fen.
export type Book = {
  policy: Policy;
  positions: Record<string, Position>;
  cash: number;
  capital: number;
  fees: number;
};
export function replay(entries: Entry[], prior?: Book): Book {
  let policy = prior?.policy ?? initialPolicy;
  const positions: Record<string, Position> = prior ? { ...prior.positions } : {};
  let cash = prior?.cash ?? 0,
    capital = prior?.capital ?? 0,
    fees = prior?.fees ?? 0;
  for (const { command: c, seq, snapshot } of entries) {
    if (c.type === "policy") {
      policy = c.policy;
      continue;
    }
    if (c.type === "open") {
      if (capital) throw new LedgerError("模拟账户已开立");
      cash = capital = cents(c.amount);
      continue;
    }
    if (prior && positions[c.ticker]) positions[c.ticker] = { ...positions[c.ticker] };
    const p = positions[c.ticker];
    if (c.type === "plan") {
      if (!snapshot || snapshot.ticker !== c.ticker || !project(c.forecast).ordered)
        throw new LedgerError("请检查情景终值顺序和标的");
      positions[c.ticker] = {
        ...(p ?? { shares: 0, cost: 0, realized: 0, dividends: 0, lastFill: 0, trades: 0 }),
        ticker: c.ticker,
        plan: c,
        version: seq,
        snapshot,
        checked: snapshot,
        status: "维持",
        due: c.reviewDate,
      };
      continue;
    }
    if (!p) throw new LedgerError("请先保存投资逻辑");
    if (c.type === "review") {
      p.status = c.result;
      p.due = c.reviewDate;
      if (snapshot) p.checked = snapshot;
      continue;
    }
    if (!capital) throw new LedgerError("请先开立模拟账户");
    if (c.type === "dividend") {
      if (!p.shares) throw new LedgerError("没有持仓，不能登记分红");
      cash += cents(c.amount);
      p.dividends += cents(c.amount);
    } else {
      const amount = cents(c.price) * c.quantity;
      const fee = cents(c.fee);
      if (c.type === "buy") {
        if (p.status !== "维持") throw new LedgerError("逻辑待观察或已失效，复核后再模拟买入");
        if (cash < amount + fee) throw new LedgerError("模拟可用资金不足");
        p.shares += c.quantity;
        p.cost += amount + fee;
        cash -= amount + fee;
      } else {
        if (p.shares < c.quantity) throw new LedgerError("卖出股数超过持仓");
        if (fee > amount) throw new LedgerError("费用超过成交额");
        const released = c.quantity === p.shares ? p.cost : Math.round(p.cost * (c.quantity / p.shares));
        p.realized += amount - fee - released;
        p.shares -= c.quantity;
        p.cost -= released;
        cash += amount - fee;
      }
      p.lastFill = c.price;
      p.trades++;
      fees += fee;
    }
    if (![cash, p.cost, p.realized, p.dividends, fees].every(Number.isSafeInteger))
      throw new LedgerError("金额超出支持范围");
  }
  return { positions, cash, capital, fees, policy };
}

export function reviewFlags(position: Position, stock: Stock | undefined, today: string) {
  const flags: string[] = [];
  if (!stock) flags.push("档案已移除");
  if (position.due <= today) flags.push("复核到期");
  if (position.status !== "维持") flags.push("逻辑" + position.status);
  if (stock && stock.valuation?.revision !== position.checked.valuation?.revision) flags.push("估值已更新");
  if (stock && stock.eps !== position.checked.eps) flags.push("档案 EPS 变化");
  if (stock?.announcement && stock.announcement.id !== position.checked.announcement?.id)
    flags.push("新增公告");
  for (const check of compareChecks(position.plan.checks, position.snapshot, stock)) {
    if (!check.met) flags.push(check.label + " · " + check.status);
  }
  return flags;
}

export function markBook(book: ReturnType<typeof replay>, marks: Record<string, number | undefined>) {
  const rows = Object.values(book.positions).map((p) => {
    const quote = marks[p.ticker];
    const price = quote ?? p.lastFill;
    const market = Math.round(price * 100 * p.shares);
    return {
      ...p,
      price,
      market,
      estimated: p.shares > 0 && quote == null,
      unrealized: market - p.cost,
      contribution: market - p.cost + p.realized + p.dividends,
    };
  });
  const nav = book.cash + rows.reduce((sum, r) => sum + r.market, 0);
  return {
    rows,
    nav,
    estimated: rows.some((r) => r.estimated),
    change: book.capital ? nav / book.capital - 1 : null,
  };
}
