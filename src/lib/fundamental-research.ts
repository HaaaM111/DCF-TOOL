import "server-only";
import { z } from "zod";
import { businessProfile, industryMembers } from "./business-peers";
import { isEastMoneyEnabled } from "./eastmoney-client";
import { chinaMarketDate } from "./financial-data-quality";
import { industryQuality, type Annual } from "./industry-quality";
import { items, type Statement, type ReportRow, type Statements } from "./financial-periods";

const base = z
  .object({
    SECUCODE: z.string(),
    REPORT_DATE: z.string(),
    NOTICE_DATE: z.string(),
    UPDATE_DATE: z.string(),
    CURRENCY: z.literal("CNY"),
  })
  .catchall(z.unknown());
const date = z.iso.date();
const numeric = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const cache = new Map<string, { expires: number; pending: Promise<unknown> }>();
function cached<T>(key: string, request: () => Promise<T>) {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.pending as Promise<T>;
  if (cache.size >= 128) cache.delete(cache.keys().next().value!);
  const pending = request().catch((e) => {
    cache.delete(key);
    throw e;
  });
  cache.set(key, { expires: Date.now() + 6 * 3600000, pending });
  return pending;
}
const queue: Array<() => void> = [];
let running = 0;
async function report(name: string, columns: string[], filter: string, day: string) {
  if (!isEastMoneyEnabled()) throw Error("数据源未启用");
  const params = new URLSearchParams({
    reportName: "RPT_F10_FINANCE_" + name,
    columns: ["SECUCODE", "REPORT_DATE", "NOTICE_DATE", "UPDATE_DATE", "CURRENCY", ...columns].join(","),
    sortColumns: "REPORT_DATE",
    sortTypes: "-1",
    pageNumber: "1",
    pageSize: "50",
    filter,
    source: "WEB",
    client: "WEB",
  });
  if (running >= 4) await new Promise<void>((resolve) => queue.push(resolve));
  else running++;
  try {
    const response = await fetch("https://datacenter-web.eastmoney.com/api/data/v1/get?" + params, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(7500),
    });
    if (!response.ok) throw Error("数据暂不可用");
    const parsed = z
      .object({ success: z.literal(true), result: z.object({ data: z.array(z.unknown()).max(50) }) })
      .parse(await response.json());
    return parsed.result.data.flatMap((raw) => {
      const parsed = base.safeParse(raw);
      if (!parsed.success) return [];
      const row = parsed.data,
        period = row.REPORT_DATE.slice(0, 10),
        notice = row.NOTICE_DATE.slice(0, 10),
        updated = row.UPDATE_DATE.slice(0, 10);
      if (
        ![period, notice, updated].every((d) => date.safeParse(d).success) ||
        !/^\d{4}-(03-31|06-30|09-30|12-31)$/.test(period) ||
        notice <= period ||
        updated < period
      )
        return [];
      const available = updated > notice ? updated : notice;
      return available <= day ? [{ period, available, row }] : [];
    });
  } finally {
    const next = queue.shift();
    if (next) next();
    else running--;
  }
}
const reports = { income: "GINCOME", balance: "GBALANCE", cash: "GCASHFLOW" };
export async function statements(ticker: string) {
  const day = chinaMarketDate(new Date());
  const entries = await Promise.all(
    (Object.keys(items) as Statement[]).map(async (key) => {
      const fields = Object.keys(items[key]);
      const rows = await cached(day + key + ticker, async () => {
        const data = await report(reports[key], fields, '(SECUCODE="' + ticker + '")', day);
        const out: ReportRow[] = data
          .filter((x) => x.row.SECUCODE === ticker)
          .map(({ period, available, row }) => ({
            period,
            available,
            values: Object.fromEntries(fields.map((id) => [id, numeric(row[id])])),
          }));
        if (!out.length) throw Error("暂无财报");
        return out;
      }).catch(() => []);
      return [key, rows] as const;
    }),
  );
  return Object.fromEntries(entries) as Statements;
}
const annualFields =
  "SECURITY_NAME_ABBR,ORG_TYPE,ROEJQ,XSJLL,ZZCJLL,TOTAL_ASSETS_PK,NETCASH_OPERATE_PK,OPERATE_PROFIT_PK,ROIC,INTEREST_DEBT_RATIO,TOTALOPERATEREVETZ,NONPERLOAN,BLDKBBL,HXYJBCZL".split(
    ",",
  );
async function annualGroup(tickers: string[], year: number, day: string) {
  const dates = Array.from({ length: 4 }, (_, i) => "'" + (year - i) + "-12-31'").join(",");
  const filter = '(SECUCODE in ("' + tickers.join('","') + '"))(REPORT_DATE in (' + dates + "))";
  const rows = await report("MAINFINADATA", annualFields, filter, day);
  return rows.flatMap(({ period, row: r }) => {
    if (!tickers.includes(r.SECUCODE) || typeof r.ORG_TYPE !== "string" || !period.endsWith("12-31"))
      return [];
    const assets = numeric(r.TOTAL_ASSETS_PK),
      cfo = numeric(r.NETCASH_OPERATE_PK),
      op = numeric(r.OPERATE_PROFIT_PK);
    return [
      {
        ticker: r.SECUCODE,
        name: String(r.SECURITY_NAME_ABBR ?? r.SECUCODE),
        type: r.ORG_TYPE,
        year: Number(period.slice(0, 4)),
        roe: numeric(r.ROEJQ),
        roa: numeric(r.ZZCJLL),
        margin: numeric(r.XSJLL),
        roic: numeric(r.ROIC),
        debt: numeric(r.INTEREST_DEBT_RATIO),
        cashSpread: assets && assets > 0 && cfo != null && op != null ? (100 * (cfo - op)) / assets : null,
        growth: numeric(r.TOTALOPERATEREVETZ),
        badLoans: numeric(r.NONPERLOAN),
        reserves: numeric(r.BLDKBBL),
        capital: numeric(r.HXYJBCZL),
      } satisfies Annual,
    ];
  });
}
export async function scoreIndustry(ticker: string) {
  const day = chinaMarketDate(new Date()),
    year = Number(day.slice(0, 4)) - 1;
  const profile = await businessProfile(ticker);
  if (!profile) throw Error("行业分类不可用");
  const industry = profile.board;
  const { members, rows } = await cached(day + "group:" + industry, async () => {
    const members = [...new Set((await industryMembers(industry)).map((p) => p.ticker))].sort();
    if (!members.length) throw Error("行业样本暂不可用");
    const groups = Array.from({ length: Math.ceil(members.length / 12) }, (_, i) =>
      members.slice(i * 12, i * 12 + 12),
    );
    const rows = (await Promise.all(groups.map((g) => annualGroup(g, year, day)))).flat();
    return { members, rows };
  });
  return industryQuality(ticker, industry, rows, members.length, year);
}
