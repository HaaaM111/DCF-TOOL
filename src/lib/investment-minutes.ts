import { z } from "zod";
import { debateSchema, type Meeting, type Debate } from "./investment-committee";
import { symbolSchema } from "./investment";
const value = z.number().nullable();
const list = z.array(z.string());
export const minuteSchema = z.strictObject({
  at: z.iso.datetime(),
  version: z.number().int().nonnegative(),
  ticker: symbolSchema,
  state: z.string(),
  plan: value,
  price: value,
  priceDate: z.iso.date().nullable(),
  period: z.iso.date().nullable(),
  available: z.iso.date().nullable(),
  announcement: z.string().nullable(),
  model: value,
  relative: value,
  growth: value,
  roe: value,
  margin: value,
  shares: z.number(),
  realized: z.number(),
  floating: value,
  dividends: z.number(),
  total: value,
  support: list,
  focus: list.default([]),
  challenge: list,
  blockers: list,
  facts: z.record(z.string(), z.string()),
  debate: debateSchema.nullable(),
  peers: list,
  checks: list,
  thesis: z.string().nullable(),
  invalidation: z.string().nullable(),
  catalyst: z.string().nullable(),
});
export type Minute = z.infer<typeof minuteSchema>;
export function minute(
  m: Meeting,
  version: number,
  debate: Debate | null,
  at = new Date().toISOString(),
): Minute {
  const r = m.data.own;
  return minuteSchema.parse({
    at,
    version,
    ticker: m.ticker,
    state: m.state,
    plan: m.plan?.version ?? null,
    price: m.q?.price ?? null,
    priceDate: m.q?.date ?? null,
    period: r?.period ?? null,
    available: r?.available ?? null,
    announcement: m.facts.notice ?? null,
    model: m.valuation?.value ?? null,
    relative: m.relative?.price ?? null,
    growth: r?.growth ?? null,
    roe: r?.roe ?? null,
    margin: r?.margin ?? null,
    shares: m.shares,
    ...m.pnl,
    support: m.support,
    focus: m.focus,
    challenge: m.challenge,
    blockers: [...m.blockers, ...m.risks],
    facts: m.facts,
    debate,
    peers: m.data.peerRows.filter((x) => x.available).map((x) => x.ticker),
    checks: m.plan?.checks.map((x) => x.label + " · " + x.status) ?? [],
    thesis: m.plan?.thesis ?? null,
    invalidation: m.plan?.invalidation ?? null,
    catalyst: m.plan?.catalyst ?? null,
  });
}
export function reviewMinutes(now: Minute, prev: Minute) {
  if (now.ticker !== prev.ticker) throw Error("标的不匹配");
  const changes: string[] = [];
  const shifts = [
    ["state", "研究状态"],
    ["plan", "计划版本"],
    ["period", "报告期"],
    ["available", "版本可用日"],
    ["model", "模型值"],
    ["relative", "同行折算值"],
    ["shares", "持仓股数"],
  ] as const;
  for (const [key, label] of shifts)
    if (now[key] !== prev[key]) changes.push(label + " · " + (prev[key] ?? "—") + " → " + (now[key] ?? "—"));
  if (now.announcement !== prev.announcement)
    changes.push("公告变化 · " + (now.announcement ?? "暂无可核验公告"));
  if (now.checks.join() !== prev.checks.join())
    changes.push("跟踪指标变化 · " + (now.checks.join("、") || "未设置"));
  if (now.peers.slice().sort().join() !== prev.peers.slice().sort().join())
    changes.push("同行样本变化，请核对可比性");
  if (now.period && prev.period && now.period.slice(5) === prev.period.slice(5)) {
    for (const [key, label] of [
      ["growth", "营收同比"],
      ["margin", "毛利率"],
      ["roe", "加权 ROE"],
    ] as const) {
      const a = prev[key],
        b = now[key];
      if (a !== null && b !== null && a !== b)
        changes.push(label + "变化 " + (b - a).toFixed(2) + " 个百分点");
    }
  }
  const diff = (a: number | null, b: number | null) =>
    a === null || b === null ? null : Math.round((a - b) * 100) / 100;
  return {
    changes,
    total: diff(now.total, prev.total),
    realized: diff(now.realized, prev.realized),
    floating: diff(now.floating, prev.floating),
    dividends: diff(now.dividends, prev.dividends),
  };
}
export type CommitteeResponse = {
  meeting: Meeting;
  current: Minute;
  history: Minute[];
  saved: boolean;
  error?: string;
};
