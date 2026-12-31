import "server-only";
import { z } from "zod";
import { prisma } from "./prisma";
import { writeAppSetting } from "./app-setting-write";
import { archives } from "./investment-archive";
import type { Stock } from "./investment";
import type { Filing } from "./investment-filings";
import type { Signal } from "./investment-monitor";
import { daysApart } from "./investment-monitor";
import { loadMarketQuotes } from "./market-quote-service";
import { isFinancialIndustry } from "./industry-catalog";
import { chinaMarketDate } from "./financial-data-quality";
import { fundamentals, filingKey } from "./investment-forecast-data";
import {
  ForecastError,
  defaults,
  aligned,
  periods,
  interim,
  calculate,
  compare,
  score,
  snapshot,
  forecastRequest,
  type Drivers,
  type Snapshot,
  type Quote,
  type Annual,
} from "./investment-forecast";

const key = (owner: string, ticker: string) => "forecast:versions:v1:" + owner + ":" + ticker;
async function versions(id: string) {
  const found = await prisma.appSetting.findUnique({ where: { key: id }, select: { value: true } });
  return found ? z.array(snapshot).parse(JSON.parse(found.value)) : [];
}
export async function latestForecast(owner: string, ticker: string) {
  const history = await versions(key(owner, ticker));
  const last = history.at(-1);
  return last ? { last, revision: history.length } : null;
}
async function append(id: string, prior: Snapshot[], next: Snapshot) {
  await prisma.$transaction(async (tx) => {
    const found = await tx.appSetting.findUnique({ where: { key: id }, select: { value: true } });
    if ((found?.value ?? "[]") !== JSON.stringify(prior))
      throw new ForecastError("版本冲突，请更新数据后重试");
    if (chinaMarketDate(new Date()) !== next.date) throw new ForecastError("已跨日，请重新试算");
    await writeAppSetting(tx, id, JSON.stringify([...prior, next]));
  });
  prior.push(next);
}
function carry(a: Annual, last?: Snapshot) {
  if (!last || !aligned(a, last.inputs)) return defaults(a);
  const d = last.inputs;
  return { ...d, shares: d.shares === last.base.shares ? a.shares : d.shares };
}
function usable(q: Quote | null | undefined, today: string) {
  return q && q.price > 0 && q.date <= today && daysApart(today, q.date) <= 10
    ? { price: q.price, date: q.date }
    : null;
}
async function run(
  owner: string,
  c: Stock,
  rows: Filing[],
  today: string,
  stale: boolean,
  q: Quote | null | undefined,
  req: z.infer<typeof forecastRequest> | null,
) {
  if (isFinancialIndustry(c.industry)) throw new ForecastError("该模型仅适用于非金融企业");
  const id = key(owner, c.ticker);
  const history = await versions(id);
  const last = history.at(-1);
  const automatic = req === null;
  if (automatic && !last) return null;
  const p = periods(rows, today);
  const stamp = filingKey(p);
  if (automatic && last?.stamp === stamp) return null;
  const data = await fundamentals(c, p, today, req?.action === "refresh");
  const { base, consensus, captured } = data;
  const ytd = interim(p);
  const changed = !!last && !aligned(base, last.inputs);
  const old =
    daysApart(today, p.annual.period) > 550 || daysApart(today, p.current?.period ?? p.annual.period) > 210;
  const blocked = stale || data.stale || old || !!(p.current && !ytd);
  if (automatic && (blocked || changed)) throw new ForecastError("财报或分部需手动核对");
  const edited = req && "inputs" in req ? req : null;
  if (edited && (edited.revision !== history.length || edited.stamp !== data.stamp))
    throw new ForecastError("版本冲突，财报、预期或预测已变化，请更新数据");
  const inputs: Drivers = edited?.inputs ?? carry(base, last);
  const projection = calculate(base, inputs, ytd);
  const quote = usable(q, today);
  const period = ytd?.period ?? p.annual.period;
  if (automatic || req?.action === "save") {
    if (blocked) throw new ForecastError("财报过期或缺少同期数据，仅支持试算");
    const next = snapshot.parse({
      cause: automatic ? "滚动" : "手动",
      date: today,
      at: new Date().toISOString(),
      stamp,
      base,
      inputs,
      ytd,
      period,
      consensus,
      captured,
      quote,
      rows: projection.map(({ year, revenue, parent, eps }) => ({ year, revenue, parent, eps })),
    });
    await append(id, history, next);
  }
  const warnings: string[] = [];
  if (old || stale || data.stale) warnings.push("财报已过期或同步失败，仅供试算。");
  if (p.current && !ytd) warnings.push("缺少可比同期数据，未纳入中报或季报，仅供试算。");
  if (changed && req?.action !== "save") warnings.push("产品分部已变化，原假设已暂停。请重新核对并保存。");
  if (base.segments[0].name === "合并口径") warnings.push("分产品收入和成本未能完整核对，使用合并口径。");
  if (base.pretax <= 0 || base.net < 0 || base.net > base.pretax)
    warnings.push("基年有效税率异常，初始税率假设为 25%，请复核。");
  if (projection.some((r) => r.borrow > 1e-6))
    warnings.push("预计存在资金缺口，模型按年末新增借款补足，次年计息。");
  if (!edited && !history.length) warnings.push("初始情景假设量价与单位成本不变，分红为零。请调整后保存。");
  if (!consensus.some((x) => projection.some((r) => r.year === x.year)))
    warnings.push("暂未取得对应年度的券商一致预期，保留个人模型结果。");
  if (last && last.stamp !== stamp && !automatic && req?.action !== "save")
    warnings.push("财报已变化，当前为更新后的试算，历史版本仍保留。");
  if (inputs.shares !== base.shares) warnings.push("预测股本与档案股本不同，请核对每股口径。");
  return {
    base,
    inputs,
    projection,
    ytd,
    period,
    captured,
    quote,
    blocked,
    mappingChanged: changed && req?.action !== "save",
    warnings,
    stamp: data.stamp,
    revision: history.length,
    comparison: compare(projection, base, inputs, consensus, quote),
    review: score(history, rows, today),
    versions: history
      .map(({ date, at, cause, period, inputs, rows, consensus }) => ({
        date,
        at,
        cause,
        period,
        inputs,
        rows,
        consensus,
      }))
      .reverse(),
  };
}
export async function forecast(owner: string, c: Stock, today: string, req: z.infer<typeof forecastRequest>) {
  const [[archive], quote] = await Promise.all([
    archives([c.ticker], req.action === "refresh"),
    loadMarketQuotes([c.ticker])
      .then((q) => q[c.ticker])
      .catch(() => null),
  ]);
  return (await run(owner, c, archive.rows, today, archive.stale, quote, req))!;
}
export type ForecastScreen = Awaited<ReturnType<typeof forecast>>;
export async function rollForecast(
  owner: string,
  c: Stock,
  rows: Filing[],
  today: string,
  q: Quote | null | undefined,
): Promise<Signal | null> {
  if (isFinancialIndustry(c.industry)) return null;
  const result = await run(owner, c, rows, today, false, q, null);
  if (!result) return null;
  const first = result.projection[0],
    review = result.review.records.find((x) => x.year === result.base.year);
  return {
    ticker: c.ticker,
    kind: "业绩",
    priority: "关注",
    date: today,
    key: "forecast:" + result.revision,
    title: result.period + " 财报已纳入盈利预测",
    detail:
      first.year +
      " 年归母预测 " +
      first.parent.toFixed(2) +
      " 亿元。" +
      (review ? "上年度实际较预测差 " + review.error.toFixed(2) + " 亿元。" : "") +
      "请复核业务假设。",
  };
}
