import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "./prisma";
import { writeAppSetting } from "./app-setting-write";
import { isEastMoneyEnabled } from "./eastmoney-client";
import { annualSchema, products, consensusSchema, ForecastError, type Periods } from "./investment-forecast";
import type { Stock } from "./investment";

const unit = 1e8;
const money = z
  .number()
  .finite()
  .transform((v) => v / unit);
const optional = money.nullable().transform((v) => v ?? 0);
const date = z
  .string()
  .transform((v) => v.slice(0, 10))
  .pipe(z.iso.date());
const common = z.object({ SECUCODE: z.string(), REPORT_DATE: date, NOTICE_DATE: date, UPDATE_DATE: date });
const balance = common.extend({
  MONETARYFUNDS: money,
  TOTAL_ASSETS: money,
  TOTAL_EQUITY: money,
  TOTAL_LIABILITIES: money,
  SHORT_LOAN: optional,
  LONG_LOAN: optional,
  BOND_PAYABLE: optional,
  NONCURRENT_LIAB_1YEAR: optional,
  LEASE_LIAB: optional,
  NOTE_ACCOUNTS_RECE: money.nullable(),
  ACCOUNTS_RECE: money.nullable(),
  INVENTORY: money,
  NOTE_ACCOUNTS_PAYABLE: money.nullable(),
  ACCOUNTS_PAYABLE: money.nullable(),
});
const income = common.extend({
  TOTAL_OPERATE_INCOME: money,
  OPERATE_COST: money,
  NETPROFIT: money,
  PARENT_NETPROFIT: money,
  TOTAL_PROFIT: money,
  FE_INTEREST_EXPENSE: optional,
});
const flow = common.extend({
  NETCASH_OPERATE: money,
  CONSTRUCT_LONG_ASSET: money,
  FA_IR_DEPR: money,
  IA_AMORTIZE: optional,
  LPE_AMORTIZE: optional,
  USERIGHT_ASSET_AMORTIZE: optional,
});
const cached = z.object({
  key: z.string(),
  captured: z.iso.datetime(),
  base: annualSchema,
  consensus: consensusSchema,
});
const row = z.record(z.string(), z.unknown());
const digest = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
export function filingKey(p: Periods) {
  return digest(
    [p.annual, p.prior, p.current].map((x) => x && [x.ticker, x.period, x.available, x.revenue, x.profit]),
  );
}
async function download(url: string) {
  const res = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(6500) });
  if (!res.ok) throw Error("未取到报表");
  return (await res.json()) as unknown;
}
async function report(t: string, kind: string, period?: string) {
  const filter = '(SECURITY_CODE="' + t.slice(0, 6) + '")' + (period ? "(REPORT_DATE='" + period + "')" : "");
  const query = new URLSearchParams({
    reportName: kind,
    columns: "ALL",
    filter,
    pageNumber: "1",
    pageSize: "1",
    source: "WEB",
    client: "WEB",
    ...(period ? { sortColumns: "REPORT_DATE", sortTypes: "-1" } : {}),
  });
  const json = await download("https://datacenter-web.eastmoney.com/api/data/v1/get?" + query);
  return z.object({ result: z.object({ data: z.array(row).length(1) }) }).parse(json).result.data[0];
}
async function expectations(t: string) {
  const x = await report(t, "RPT_WEB_RESPREDICT");
  if (x.SECUCODE !== t) return [];
  return consensusSchema.parse(
    [1, 2, 3, 4, 5].flatMap((i) =>
      x["YEAR_MARK" + i] === "E" && typeof x["EPS" + i] === "number"
        ? [{ year: x["YEAR" + i], eps: x["EPS" + i] }]
        : [],
    ),
  );
}
async function breakdown(t: string, period: string) {
  const url =
    "https://emweb.securities.eastmoney.com/PC_HSF10/BusinessAnalysis/PageAjax?code=" +
    t.slice(-2) +
    t.slice(0, 6);
  const { zygcfx } = z.object({ zygcfx: z.array(row).max(4000) }).parse(await download(url));
  return zygcfx
    .filter((r) => r.SECUCODE === t && String(r.MAINOP_TYPE) === "2" && date.parse(r.REPORT_DATE) === period)
    .map((x) => ({
      name: x.ITEM_NAME,
      revenue: money.parse(x.MAIN_BUSINESS_INCOME),
      cost: money.parse(x.MAIN_BUSINESS_COST),
    }));
}
async function gather(c: Stock, p: Periods, today: string) {
  if (!isEastMoneyEnabled()) throw Error("未启用公开数据");
  const t = c.ticker,
    { period } = p.annual;
  const get = (k: string) => report(t, "RPT_F10_FINANCE_" + k, period);
  const [b, i, f, parts, consensus] = await Promise.all([
    get("GBALANCE").then((x) => balance.parse(x)),
    get("GINCOME").then((x) => income.parse(x)),
    get("GCASHFLOW").then((x) => flow.parse(x)),
    breakdown(t, period).catch(() => []),
    expectations(t).catch(() => []),
  ]);
  const revenue = i.TOTAL_OPERATE_INCOME,
    cost = i.OPERATE_COST,
    parent = i.PARENT_NETPROFIT;
  if (
    [b, i, f].some(
      (x) =>
        x.SECUCODE !== t ||
        x.REPORT_DATE !== period ||
        x.NOTICE_DATE > today ||
        x.NOTICE_DATE <= period ||
        x.UPDATE_DATE > today,
    ) ||
    p.annual.revenue == null ||
    p.annual.profit == null ||
    Math.abs(p.annual.revenue / unit - revenue) > 1e-5 ||
    Math.abs(p.annual.profit / unit - parent) > 1e-5
  )
    throw new ForecastError("年报与财报档案不一致，请更新数据后复核");
  const base = annualSchema.parse({
    ticker: t,
    year: Number(period.slice(0, 4)),
    revenue,
    cost,
    parent,
    net: i.NETPROFIT,
    pretax: i.TOTAL_PROFIT,
    interest: i.FE_INTEREST_EXPENSE,
    assets: b.TOTAL_ASSETS,
    equity: b.TOTAL_EQUITY,
    liabilities: b.TOTAL_LIABILITIES,
    cash: b.MONETARYFUNDS,
    debt: b.SHORT_LOAN + b.LONG_LOAN + b.BOND_PAYABLE + b.NONCURRENT_LIAB_1YEAR + b.LEASE_LIAB,
    ar: b.NOTE_ACCOUNTS_RECE ?? b.ACCOUNTS_RECE,
    inventory: b.INVENTORY,
    ap: b.NOTE_ACCOUNTS_PAYABLE ?? b.ACCOUNTS_PAYABLE,
    capex: f.CONSTRUCT_LONG_ASSET,
    da: f.FA_IR_DEPR + f.IA_AMORTIZE + f.LPE_AMORTIZE + f.USERIGHT_ASSET_AMORTIZE,
    cfo: f.NETCASH_OPERATE,
    shares: c.financials?.shares,
    segments: products(parts, revenue, cost),
  });
  return { key: filingKey(p), base, consensus, captured: new Date().toISOString() };
}
const pending = new Map<string, Promise<z.infer<typeof cached>>>();
export async function fundamentals(c: Stock, p: Periods, today: string, force: boolean) {
  const key = "forecast:reports:v1:" + c.ticker;
  const found = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
  const saved = found ? cached.parse(JSON.parse(found.value)) : null;
  const id = filingKey(p);
  const old =
    saved && saved.key === id && saved.base.ticker === c.ticker && saved.base.shares === c.financials?.shares
      ? saved
      : null;
  const result = (data: z.infer<typeof cached>, stale: boolean) => ({
    ...data,
    stale,
    stamp: digest([id, data.base, data.consensus]),
  });
  if (old && !force && Date.now() - Date.parse(old.captured) < 12 * 3600000) return result(old, false);
  const lock = id + ":" + c.financials?.shares;
  try {
    let task = pending.get(lock);
    if (!task) {
      task = gather(c, p, today)
        .then(async (data) => {
          await writeAppSetting(prisma, key, JSON.stringify(data));
          return data;
        })
        .finally(() => pending.delete(lock));
      pending.set(lock, task);
    }
    return result(await task, false);
  } catch (e) {
    if (e instanceof ForecastError) throw e;
    if (old) return result(old, true);
    throw new ForecastError("年报三表或股本暂不完整，请稍后更新数据");
  }
}
