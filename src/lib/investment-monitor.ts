import { z } from "zod";
import { reviewFlags, symbolSchema, type Stock, type Position } from "./investment";
import type { Filing } from "./investment-filings";
import { median } from "./relative-multiples";
import { chinaMarketDate } from "./financial-data-quality";
import type { MarketNewsItem } from "./market-news";
import type { Minute } from "./investment-minutes";
const date = z.iso.date(),
  time = z.iso.datetime(),
  value = z.number().nullable();
const period = date.refine((x) => /-(03-31|06-30|09-30|12-31)$/.test(x));
const ruleFields = {
  gap: z.number().min(1).max(200),
  surprise: z.number().min(0).max(100),
  growth: z.number().min(-100).max(100),
};
const rule = z.strictObject(ruleFields);
const estimateFields = { ticker: symbolSchema, period, profit: z.number().min(-100000).max(100000) };
const estimate = z.strictObject({ ...estimateFields, entered: date });
export const monitorInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("scan") }),
  z.strictObject({ action: z.literal("rules"), ...ruleFields, enabled: z.boolean() }),
  z.strictObject({ action: z.literal("estimate"), ...estimateFields }),
  z.strictObject({ action: z.literal("task"), id: z.uuid(), done: z.boolean() }),
]);
export type RequestAction = z.infer<typeof monitorInput>;
export type Estimate = z.infer<typeof estimate>;
export type Rules = z.infer<typeof rule>;
const eventSchema = z.object({
  key: z.string(),
  ticker: symbolSchema,
  kind: z.enum(["公告", "财报", "估值", "复核", "产业链", "业绩"]),
  priority: z.enum(["优先", "关注", "参考"]),
  date,
  title: z.string(),
  detail: z.string(),
  url: z
    .string()
    .regex(/^https:\/\/(?:data\.eastmoney\.com|finance\.eastmoney\.com|finance\.sina\.(?:cn|com\.cn))\//i)
    .optional(),
});
const taskSchema = eventSchema.extend({
  id: z.uuid(),
  created: time,
  done: z.boolean(),
  resolved: z.boolean(),
});
export type Signal = z.infer<typeof eventSchema>;
export type Task = z.infer<typeof taskSchema>;
const summary = z.object({
  ticker: symbolSchema,
  name: z.string(),
  industry: z.string(),
  price: value,
  quoteDate: date.nullable(),
  gap: value,
  anchor: z.string(),
  period: date.nullable(),
  available: date.nullable(),
  growth: value,
  profit: value,
  peerCount: z.number(),
  median: value,
  positive: value,
  prior: value,
  unavailable: z.array(z.string()),
  newsCount: z.number(),
  noticeCount: z.number(),
});
const day = z.object({
  date,
  at: time,
  rows: z.array(summary),
  events: z.array(eventSchema),
  errors: z.array(z.string()),
  origin: z.enum(["后台", "手动"]),
  rules: rule,
});
export const monitorSchema = z.object({
  enabled: z.boolean().default(true),
  rules: rule.default({ gap: 15, surprise: 10, growth: -10 }),
  estimates: z.array(estimate).default([]),
  days: z.array(day).default([]),
  tasks: z.array(taskSchema).default([]),
  lease: z.object({ id: z.uuid(), start: time }).nullable().default(null),
  failure: z.string().nullable().default(null),
});
export type Monitor = z.infer<typeof monitorSchema>;
export type Digest = z.infer<typeof day>;
export type Summary = z.infer<typeof summary>;
export type Screen = {
  state: Omit<Monitor, "lease">;
  running: boolean;
  scheduled: boolean;
  today: string;
  next: string | null;
};
export const daysApart = (to: string, from: string) => (Date.parse(to) - Date.parse(from)) / 86400000;
export function visibleRow(rows: Filing[], today: string, period?: string) {
  return (
    rows
      .filter((r) => r.available <= today && (!period || r.period === period))
      .sort(
        (a, b) =>
          b.period.localeCompare(a.period) ||
          b.available.localeCompare(a.available) ||
          b.captured.localeCompare(a.captured),
      )[0] ?? null
  );
}
export function industryPulse(own: Filing | null, peers: Filing[][], today: string) {
  const current: number[] = [],
    pairs: number[] = [],
    prior: number[] = [];
  if (own) {
    const last = String(Number(own.period.slice(0, 4)) - 1) + own.period.slice(4);
    for (const rows of peers) {
      const v = visibleRow(rows, today, own.period)?.growth,
        prev = visibleRow(rows, today, last)?.growth;
      if (v == null) continue;
      current.push(v);
      if (prev != null) {
        pairs.push(v);
        prior.push(prev);
      }
    }
  }
  // A changing comparison basket must not create artificial acceleration.
  const comparable = pairs.length === current.length && pairs.length >= 3;
  return {
    peerCount: current.length,
    median: current.length >= 3 ? median(current) : null,
    positive: current.length >= 3 ? (current.filter((x) => x > 0).length / current.length) * 100 : null,
    prior: comparable ? median(prior) : null,
  };
}
export function matchHeadlines(c: Stock, news: MarketNewsItem[], today: string) {
  const groups = [
    ["乘用车", "新能源汽车", "汽车销量", "动力电池", "新能源车", "智能驾驶"],
    ["汽车", "汽车零部件", "新能源汽车", "智能驾驶", "动力电池", "汽车电子", "乘用车"],
    ["半导体", "芯片", "晶圆", "存储器", "先进封装"],
    ["通信", "光模块", "光通信", "算力中心", "数据中心"],
    ["计算机", "服务器", "人工智能", "算力芯片", "云计算"],
    ["光伏", "硅料", "逆变器", "太阳能"],
    ["医药", "创新药", "生物制药", "药品集采"],
    ["银行", "净息差", "贷款利率", "存款利率"],
  ];
  const terms = new Set(
    [
      c.name,
      c.industry.split("-").at(-1) ?? "",
      ...groups.filter(([tag]) => c.industry.includes(tag)).flatMap((a) => a.slice(1)),
    ].filter((t) => t.length >= 2 && !/未分类|其他|制造业/.test(t)),
  );
  return news
    .flatMap((n) => {
      const date = chinaMarketDate(new Date(n.publishAt));
      const term = [...terms].find((t) => n.title.includes(t));
      return term && today === date ? [{ ...n, term, date }] : [];
    })
    .slice(0, 4);
}
export function earnings(e: Estimate, rows: Filing[], today: string, rules: Rules): Signal | null {
  const r = visibleRow(rows, today, e.period);
  if (!r || r.ticker !== e.ticker || r.profit === null || e.entered >= r.notice) return null;
  const actual = r.profit / 1e8,
    diff = actual - e.profit;
  const delta = e.profit === 0 ? null : (diff / Math.abs(e.profit)) * 100;
  const hit = delta !== null && diff !== 0 && Math.abs(delta) + 1e-9 >= rules.surprise;
  return {
    ticker: r.ticker,
    kind: "业绩",
    key: "earnings:" + r.period + ":" + r.available + ":" + r.profit,
    priority: hit ? "优先" : "关注",
    date: r.available,
    title:
      r.period +
      (delta === null
        ? " 预期为零，仅核对金额"
        : hit
          ? diff > 0
            ? " 高于个人预期"
            : " 低于个人预期"
          : " 个人预期偏差在阈值内"),
    detail:
      "累计归母净利 " +
      actual.toFixed(3) +
      " 亿元，预期 " +
      e.profit +
      " 亿元，差额 " +
      diff.toFixed(3) +
      " 亿元" +
      (delta === null ? "" : "，偏差 " + delta.toFixed(2) + "%") +
      "。核对利润来源和一次性损益。",
  };
}
export function evaluate(
  c: Stock,
  p: Position | undefined,
  row: Summary,
  previous: Summary | undefined,
  baseline: Minute | undefined,
  today: string,
  rules: Rules,
) {
  const events: Signal[] = [];
  const add = (
    key: string,
    kind: Signal["kind"],
    priority: Signal["priority"],
    title: string,
    detail: string,
    date = today,
  ) => events.push({ key, ticker: c.ticker, kind, priority, title, detail, date });
  if (row.gap !== null && Math.abs(row.gap) >= rules.gap)
    add(
      "rule:price:" + row.anchor + ":" + Math.sign(row.gap),
      "估值",
      "优先",
      row.anchor + (row.gap > 0 ? "高于" : "低于") + "市价 " + Math.abs(row.gap).toFixed(1) + "%",
      row.quoteDate + " 同日对照，阈值 " + rules.gap + "%。核对盈利假设及估值依据。",
    );
  if (row.period && row.available && !row.unavailable.includes("财报")) {
    const last = previous?.period ?? baseline?.period;
    const oldVersion = previous?.available ?? baseline?.available;
    const corrected =
      previous && last === row.period && (previous.growth !== row.growth || previous.profit !== row.profit);
    if (
      corrected ||
      (last && last !== row.period) ||
      (!last && daysApart(today, row.available) <= 7) ||
      (last === row.period && oldVersion && oldVersion !== row.available)
    )
      add(
        "report:" + row.period + ":" + row.available + ":" + row.growth + ":" + row.profit,
        "财报",
        "关注",
        row.period + (last === row.period ? " 财报版本变化" : " 新财报"),
        "核对收入、盈利和估值模型假设。",
        row.available,
      );
    if (row.growth !== null && row.growth <= rules.growth && daysApart(today, row.period) <= 180)
      add(
        "rule:growth:" + row.period,
        "财报",
        "关注",
        "营收同比触及观察线",
        row.period +
          " 同比 " +
          row.growth.toFixed(2) +
          "%，观察线 " +
          rules.growth +
          "%。请核对销量与价格变化。",
      );
  }
  if (p) {
    const flags = reviewFlags(p, c, today);
    for (const flag of flags)
      add(
        "rule:plan:" + p.version + ":" + flag,
        "复核",
        "优先",
        flag,
        "对照原计划的失效条件，记录证据和下次复核日。",
      );
    if (row.price !== null && p.plan.forecast.price > 0) {
      const change = (row.price / p.plan.forecast.price - 1) * 100;
      if (Math.abs(change) >= rules.gap)
        add(
          "rule:plan-price:" + p.version + ":" + Math.sign(change),
          "估值",
          "关注",
          "价格偏离建档基准",
          row.quoteDate + " 较计划价变化 " + change.toFixed(2) + "%，请重算预期收益。",
        );
    }
  }
  if (
    baseline &&
    baseline.plan === (p?.version ?? null) &&
    baseline.model !== null &&
    c.valuation &&
    !c.valuation.retrospective &&
    c.valuation.value !== baseline.model
  )
    add(
      "rule:model:" + c.valuation.revision,
      "估值",
      "关注",
      "主估值较纪要变化",
      baseline.model.toFixed(2) + " 元 → " + c.valuation.value.toFixed(2) + " 元，请核对模型版本。",
    );
  return events;
}
export function mergeScan(state: Monitor, scan: Digest, uuid: () => string): Monitor {
  const counter = (x: Signal) => x.ticker + "|" + x.key;
  const fresh = new Map(scan.events.filter((x) => x.priority !== "参考").map((x) => [counter(x), x]));
  const results = new Map(scan.rows.map((x) => [x.ticker, x]));
  const existing = state.tasks.map((task) => {
    if (task.resolved) return task;
    const item = fresh.get(counter(task));
    if (item) {
      fresh.delete(counter(task));
      return { ...task, ...item };
    }
    if (!task.key.startsWith("rule:")) return task;
    const row = results.get(task.ticker);
    if (
      !row ||
      row.unavailable.includes("扫描") ||
      (task.key.startsWith("rule:price:") && row.gap === null) ||
      (task.key.startsWith("rule:plan-price:") && row.price === null) ||
      (task.key.startsWith("rule:growth:") && (row.unavailable.includes("财报") || row.growth === null))
    )
      return task;
    return { ...task, resolved: true };
  });
  const tasks = [
    ...Array.from(fresh.values(), (x) => ({
      ...x,
      id: uuid(),
      created: scan.at,
      done: false,
      resolved: false,
    })),
    ...existing,
  ].filter((t) => !t.resolved || daysApart(scan.date, chinaMarketDate(new Date(t.created))) <= 30);
  const previous = state.days.find((d) => d.date === scan.date);
  const retained = previous?.events.filter((e) => !e.key.startsWith("rule:")) ?? [];
  const events = Array.from(new Map([...retained, ...scan.events].map((e) => [counter(e), e])).values());
  return {
    ...state,
    lease: null,
    failure: null,
    days: [{ ...scan, events }, ...state.days.filter((d) => d.date !== scan.date)].slice(0, 30),
    tasks: tasks.filter(
      (t) =>
        !t.done ||
        t.key.startsWith("rule:") ||
        daysApart(scan.date, chinaMarketDate(new Date(t.created))) <= 90,
    ),
  };
}
