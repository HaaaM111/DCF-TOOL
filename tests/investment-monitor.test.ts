import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  monitorSchema,
  monitorInput,
  evaluate,
  mergeScan,
  industryPulse,
  matchHeadlines,
  earnings,
  visibleRow,
  type Digest,
  type Summary,
  type Signal,
} from "../src/lib/investment-monitor";
import type { Stock, Position } from "../src/lib/investment";
import type { Filing } from "../src/lib/investment-filings";
const today = "2026-10-30",
  ticker = "603786.SH";
const c: Stock = {
  ticker,
  id: "1",
  name: "科博达",
  industry: "汽车电子",
  announcement: null,
  eps: 1,
  price: 10,
  valuation: null,
};
const row: Summary = {
  ticker,
  name: c.name,
  industry: c.industry,
  price: 10,
  quoteDate: today,
  anchor: "同行折算值",
  gap: 20,
  period: "2026-09-30",
  available: "2026-10-28",
  profit: 3,
  growth: -11,
  peerCount: 3,
  median: 2,
  prior: null,
  positive: 49,
  unavailable: [],
  newsCount: 0,
  noticeCount: 0,
};
const filing: Filing = {
  ticker,
  period: row.period!,
  available: row.available!,
  notice: row.available!,
  updated: row.available!,
  profit: 3e8,
  revenue: 30e8,
  growth: 3,
  roe: 9,
  margin: 21,
  captured: "2026-10-28T05:00:00Z",
};
const state = monitorSchema.parse({});
const rules = state.rules;
function day(events: Signal[], date = today, r = row): Digest {
  return { events, rows: [r], rules, date, at: date + "T04:00:00Z", errors: [], origin: "后台" };
}
const signals = evaluate(c, undefined, row, row, undefined, today, rules);
test("thresholds create one task per condition, manual acknowledgement survives repeated scans", () => {
  const once = mergeScan(state, day(signals), randomUUID);
  assert.equal(once.tasks.length, 2);
  once.tasks[0].done = true;
  const next = mergeScan(once, day(signals), randomUUID);
  assert.equal(next.days.length, 1);
  assert.deepEqual(next.tasks, once.tasks);
  const tomorrow = mergeScan(next, day(signals, "2026-10-31"), randomUUID);
  assert.equal(tomorrow.days.length, 2);
  assert.equal(tomorrow.tasks[0].done, true);
});
test("data loss does not clear active risk and a recurrence has a new identity", () => {
  const first = mergeScan(state, day(signals), randomUUID);
  const missing = mergeScan(first, day([], today, { ...row, growth: null, gap: null }), randomUUID);
  assert.ok(missing.tasks.every((x) => !x.resolved));
  const clear = mergeScan(missing, day([], today, { ...row, growth: 2, gap: 2 }), randomUUID);
  assert.ok(clear.tasks.every((x) => x.resolved));
  const next = mergeScan(clear, day(signals), randomUUID);
  assert.equal(next.tasks.filter((x) => !x.resolved).length, 2);
  assert.notEqual(next.tasks[0].id, first.tasks[0].id);
});
test("news is informational, announcements persist across rolling windows and are deduplicated", () => {
  const a: Signal = {
    ticker,
    kind: "公告",
    key: "notice:aa",
    priority: "关注",
    date: today,
    title: "公告",
    detail: "待核实",
  };
  const info: Signal = { ...a, kind: "产业链", key: "news:aa", priority: "参考" };
  const one = mergeScan(state, day([a, a, info]), randomUUID);
  assert.equal(one.tasks.length, 1);
  assert.equal(one.days[0].events.length, 2);
  const two = mergeScan(one, day([]), randomUUID);
  assert.equal(two.days[0].events.length, 2);
  assert.equal(two.tasks[0].resolved, false);
});
test("pre-disclosure estimates use YTD amounts, negative denominator magnitude and no false zero signals", () => {
  const e = { ticker, period: row.period!, profit: 2, entered: "2026-09-30" };
  assert.match(earnings(e, [filing], today, rules)!.detail, /50\.00%/);
  assert.equal(earnings({ ...e, entered: filing.notice }, [filing], today, rules), null);
  assert.equal(earnings(e, [filing], "2026-10-27", rules), null);
  assert.equal(earnings({ ...e, profit: 0 }, [filing], today, rules)?.priority, "关注");
  assert.match(earnings({ ...e, profit: -2 }, [{ ...filing, profit: -2.2e8 }], today, rules)!.title, /低于/);
  assert.equal(earnings(e, [{ ...filing, profit: null }], today, rules), null);
  assert.equal(earnings(e, [{ ...filing, ticker: "000002.SZ" }], today, rules), null);
});
test("late restatements remain invisible until available, peer acceleration uses identical constituents", () => {
  const prior = { ...filing, period: "2025-09-30", growth: 10 };
  const rows = [filing, { ...filing, growth: 66, available: "2026-11-10" }];
  assert.equal(visibleRow(rows, today)?.growth, 3);
  const mixed = industryPulse(filing, [[filing, prior], [filing, prior], [{ ...filing, growth: -5 }]], today);
  assert.equal(mixed.prior, null);
  assert.equal(mixed.median, 3);
  const matched = industryPulse(
    filing,
    Array.from({ length: 3 }, () => [filing, prior]),
    today,
  );
  assert.equal(matched.prior, 10);
  assert.equal(industryPulse(filing, [[filing]], today).median, null);
});
test("news keywords use Beijing publication days and exclude unrelated headlines", () => {
  const item = {
    id: "a",
    title: "科博达发布公告",
    publishAt: "2026-10-29T16:01:00Z",
    source: "sina" as const,
    url: "https://finance.sina.com.cn/7x24/",
  };
  const rows = matchHeadlines(
    c,
    [item, { ...item, title: "天气转暖" }, { ...item, publishAt: "2026-10-29T15:59:00Z" }],
    today,
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].term, c.name);
});
test("plan status and broken financial thresholds generate review tasks without changing a position", () => {
  const p = {
    ticker,
    version: 3,
    due: today,
    checked: c,
    snapshot: c,
    status: "观察",
    plan: { forecast: { price: 20 }, checks: [{ metric: "eps", op: "gte", threshold: 2 }] },
  } as Position;
  const result = evaluate(c, p, row, row, undefined, today, rules);
  assert.ok(result.some((x) => x.title.includes("未达标")));
  assert.ok(result.some((x) => x.title.includes("到期")));
  assert.ok(result.some((x) => x.title.includes("偏离建档")));
  assert.equal(p.status, "观察");
});
test("monitor input denies forged ownership, malformed periods, posted evidence and unsafe thresholds", () => {
  for (const invalid of [
    { action: "scan", owner: "test" },
    { action: "estimate", ticker, period: "2026-05-31", profit: 5 },
    { action: "rules", enabled: true, ...rules, gap: -3 },
    { action: "task", id: "abc", done: true },
    { action: "scan", events: [] },
  ]) {
    assert.equal(monitorInput.safeParse(invalid).success, false);
  }
});
test("same-day restatements and changes in valuation basis create distinct events", () => {
  const changed = evaluate(
    c,
    undefined,
    { ...row, profit: 4, anchor: "主估值" },
    row,
    undefined,
    today,
    rules,
  );
  assert.ok(changed.some((x) => x.title.includes("版本变化")));
  assert.notEqual(changed.find((x) => x.kind === "估值")!.key, signals.find((x) => x.kind === "估值")!.key);
});
test("retain the latest thirty dated briefs", () => {
  let s = state;
  for (let i = 1; i <= 31; i++)
    s = mergeScan(s, day([], "2026-10-" + String(i).padStart(2, "0")), randomUUID);
  assert.equal(s.days.length, 30);
  assert.equal(s.days[0].date, "2026-10-31");
});
