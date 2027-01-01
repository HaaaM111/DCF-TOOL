import { z } from "zod";
import { compareChecks } from "./investment-checks";
import type { Position, Stock } from "./investment";

export function evidenceFor(p: Position, c: Stock) {
  const evidence: Record<string, string> = {
    thesis: p.plan.thesis,
    catalyst: p.plan.catalyst,
    invalidation: p.plan.invalidation,
  };
  if (c.eps !== null && p.snapshot.eps !== null)
    evidence.earnings = "归档 EPS 从 " + p.snapshot.eps.toFixed(3) + " 变为 " + c.eps.toFixed(3) + " 元";
  if (c.valuation && !c.valuation.retrospective)
    evidence.model = "估值日 " + c.valuation.asOf + " 的模型价值为 " + c.valuation.value.toFixed(2) + " 元";
  if (c.announcement) evidence.notice = c.announcement.date + " " + c.announcement.title;
  if (c.financials?.cfo) evidence.cash = "档案经营现金流 " + c.financials.cfo.toFixed(2) + " 亿元";
  for (const r of compareChecks(p.plan.checks, p.snapshot, c)) {
    evidence["target_" + r.metric] =
      r.label + "，建档 " + (r.baseline ?? "缺失") + "，当前 " + (r.value ?? "缺失") + "，" + r.status;
  }
  return evidence;
}
const item = z.strictObject({
  ref: z.string().max(20),
  question: z
    .string()
    .trim()
    .min(5)
    .max(120)
    .regex(/^[^0-9０-９。！!\n<>]+[?？]$/),
});
const schema = z.strictObject({ bull: item, bear: item, check: item });
export type Review = Record<"bull" | "bear" | "check", { question: string; evidence: string }>;
export function parseReview(raw: string, evidence: Record<string, string>): Review | null {
  try {
    const result = schema.parse(
      JSON.parse(
        raw
          .trim()
          .replace(/^```(?:json)?\s*/i, "")
          .replace(/\s*```$/, ""),
      ),
    );
    if (
      result.bull.ref === result.bear.ref ||
      Object.values(result).some((x) => !Object.hasOwn(evidence, x.ref))
    )
      return null;
    const attach = (x: z.infer<typeof item>) => ({ question: x.question, evidence: evidence[x.ref] });
    return { bull: attach(result.bull), bear: attach(result.bear), check: attach(result.check) };
  } catch {
    return null;
  }
}
