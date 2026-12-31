import { z } from "zod";
import { chinaMarketDate } from "./financial-data-quality";
const metric = z.number().finite().nullable();
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}(?: 00:00:00)?$/)
  .transform((s) => s.slice(0, 10))
  .pipe(z.iso.date());
const raw = z.object({
  SECUCODE: z.string(),
  REPORTDATE: date,
  NOTICE_DATE: date,
  UPDATE_DATE: date,
  TOTAL_OPERATE_INCOME: metric,
  PARENT_NETPROFIT: metric,
  WEIGHTAVG_ROE: metric,
  YSTZ: metric,
  XSMLL: metric,
});
const filing = z.strictObject({
  ticker: z.string(),
  period: z.iso.date(),
  notice: z.iso.date(),
  updated: z.iso.date(),
  available: z.iso.date(),
  captured: z.iso.datetime(),
  revenue: metric,
  profit: metric,
  roe: metric,
  growth: metric,
  margin: metric,
});
export const archiveSchema = z.strictObject({
  synced: z.iso.datetime(),
  excluded: z.number().int().nonnegative(),
  rows: z.array(filing),
});
export type Filing = z.infer<typeof filing>;
export type Archive = z.infer<typeof archiveSchema>;
export type HistoryResult = { stocks: (Archive & { ticker: string; stale: boolean })[]; last: string };
export function parseFilings(ticker: string, data: unknown, now: Date) {
  const input = z.array(z.unknown()).min(1).max(60).parse(data);
  const rows: Filing[] = [];
  const today = chinaMarketDate(now);
  for (const item of input) {
    const r = raw.safeParse(item);
    if (!r.success) continue;
    const {
      SECUCODE,
      REPORTDATE: period,
      NOTICE_DATE: notice,
      UPDATE_DATE: updated,
      TOTAL_OPERATE_INCOME: revenue,
      PARENT_NETPROFIT: profit,
      WEIGHTAVG_ROE: roe,
      YSTZ: growth,
      XSMLL: margin,
    } = r.data;
    const available = updated > notice ? updated : notice;
    if (
      SECUCODE !== ticker ||
      !/-(03-31|06-30|09-30|12-31)$/.test(period) ||
      period >= notice ||
      updated < period ||
      available > today ||
      [roe, growth, margin].every((v) => v === null)
    )
      continue;
    if (rows.some((r) => r.period === period)) throw Error("重复报告期");
    rows.push({
      ticker,
      period,
      notice,
      updated,
      available,
      captured: now.toISOString(),
      revenue,
      profit,
      roe,
      growth,
      margin,
    });
  }
  if (!rows.length) throw Error("无可核验财报");
  return { rows, synced: now.toISOString(), excluded: input.length - rows.length };
}
// Never revise a previously observed snapshot in place, even if vendor dates are unchanged.
export function mergeFilings(old: Archive | undefined, incoming: Archive): Archive {
  const rows = old?.rows.slice() ?? [];
  for (const item of incoming.rows) {
    const previous = rows.findLast((r) => r.period === item.period);
    if (!previous) {
      rows.push(item);
      continue;
    }
    const keys = ["notice", "updated", "revenue", "profit", "roe", "growth", "margin"] as const;
    if (keys.every((k) => previous[k] === item[k])) continue;
    if (item.updated < previous.updated || item.captured < previous.captured) throw Error("版本时间倒退");
    const seen = chinaMarketDate(new Date(item.captured));
    rows.push({ ...item, available: seen > item.available ? seen : item.available });
  }
  return { ...incoming, rows };
}
