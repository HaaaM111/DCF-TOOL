import { z } from "zod";
import type { Entry, Stock } from "./investment";

export const measures = {
  eps: "EPS（元）",
  sales: "营业收入（亿元）",
  profit: "归母净利（亿元）",
  cfo: "经营现金流（亿元）",
  margin: "净利率（%）",
  leverage: "有息债 / 权益（%）",
};
const rule = z.strictObject({
  metric: z.enum(["eps", "sales", "profit", "cfo", "margin", "leverage"]),
  op: z.enum(["gte", "lte"]),
  threshold: z.number().finite().min(-1e9).max(1e9),
});
export const checksSchema = z
  .array(rule)
  .max(3)
  .refine((a) => new Set(a.map((x) => x.metric)).size === a.length);
export type Check = z.infer<typeof rule>;
export function observed(c: Stock | null | undefined, key: Check["metric"]) {
  const f = c?.financials;
  if (key === "eps") return c?.eps ?? null;
  if (!f) return null;
  if (key === "margin") return f.sales > 0 ? (f.profit * 100) / f.sales : null;
  if (key === "leverage") return f.book > 0 && f.debt >= 0 ? (f.debt * 100) / f.book : null;
  if (key === "sales" && f.sales <= 0) return null;
  if (key === "cfo" && !f.cfo) return null;
  return Number.isFinite(f[key]) ? f[key] : null;
}
export function compareChecks(rules: Check[] = [], initial: Stock | null, latest?: Stock | null) {
  return rules.map(({ metric, op, threshold }) => {
    const value = observed(latest, metric);
    const baseline = observed(initial, metric);
    const met = value === null ? null : op === "gte" ? value >= threshold : value <= threshold;
    const label = measures[metric] + " " + (op === "gte" ? "≥" : "≤") + " " + threshold;
    const status = met === null ? "缺数据" : met ? "达标" : "未达标";
    return { label, metric, baseline, value, status, met };
  });
}
export function historyChecks(entries: Entry[]) {
  const plans = new Map<string, { seq: number; rules: Check[]; snapshot: Stock | null }>();
  const result = new Map<number, { version: number; rows: ReturnType<typeof compareChecks> }>();
  for (const { seq, command: c, snapshot } of entries) {
    if (c.type === "plan") plans.set(c.ticker, { seq, rules: c.checks ?? [], snapshot });
    if (c.type !== "review" && c.type !== "plan") continue;
    const plan = plans.get(c.ticker);
    if (plan?.rules.length)
      result.set(seq, { version: plan.seq, rows: compareChecks(plan.rules, plan.snapshot, snapshot) });
  }
  return result;
}
