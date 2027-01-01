import "server-only";
import { prisma } from "./prisma";
import { writeAppSetting } from "./app-setting-write";
import { isEastMoneyEnabled } from "./eastmoney-client";
import { archiveSchema, mergeFilings, parseFilings, type Archive } from "./investment-filings";
import { ResearchError } from "./investment-execution";

const key = (ticker: string) => "research:filings:v1:" + ticker;
const inflight = new Map<string, Promise<Archive>>();
function decode(value: string | undefined, ticker: string) {
  if (!value) return;
  const archive = archiveSchema.parse(JSON.parse(value));
  if (archive.rows.some((r) => r.ticker !== ticker)) throw Error("历史档案标的异常");
  return archive;
}
async function collect(ticker: string) {
  if (!isEastMoneyEnabled()) throw Error("未启用");
  const query = new URLSearchParams({
    reportName: "RPT_LICO_FN_CPD",
    columns:
      "SECUCODE,REPORTDATE,NOTICE_DATE,UPDATE_DATE,TOTAL_OPERATE_INCOME,PARENT_NETPROFIT,WEIGHTAVG_ROE,YSTZ,XSMLL",
    filter: '(SECURITY_CODE="' + ticker.slice(0, 6) + '")',
    sortColumns: "REPORTDATE",
    sortTypes: "-1",
    pageNumber: "1",
    pageSize: "45",
    source: "WEB",
    client: "WEB",
  });
  const response = await fetch("https://datacenter-web.eastmoney.com/api/data/v1/get?" + query, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw Error("请求失败");
  const incoming = parseFilings(ticker, (await response.json()).result?.data, new Date());
  return prisma.$transaction(async (tx) => {
    const id = key(ticker);
    const saved = await tx.appSetting.findUnique({ where: { key: id }, select: { value: true } });
    const archive = mergeFilings(decode(saved?.value, ticker), incoming);
    await writeAppSetting(tx, id, JSON.stringify(archive));
    return archive;
  });
}
export async function archives(tickers: string[], refresh = false) {
  const saved = await prisma.appSetting.findMany({
    where: { key: { in: tickers.map(key) } },
    select: { key: true, value: true },
  });
  return Promise.all(
    tickers.map(async (ticker) => {
      const cache = decode(saved.find((x) => x.key === key(ticker))?.value, ticker);
      if (!refresh && cache && Date.now() - Date.parse(cache.synced) < 12 * 3600000)
        return { ...cache, ticker, stale: false };
      try {
        let pending = inflight.get(ticker);
        if (!pending) {
          pending = collect(ticker).finally(() => inflight.delete(ticker));
          inflight.set(ticker, pending);
        }
        return { ...(await pending), ticker, stale: false };
      } catch {
        return { ...(cache ?? { rows: [], excluded: 0, synced: "" }), ticker, stale: true };
      }
    }),
  );
}
export function ensureCoverage(stocks: Awaited<ReturnType<typeof archives>>) {
  const missing = stocks.filter((s) => !s.rows.length);
  if (missing.length)
    throw new ResearchError(missing.map((x) => x.ticker).join("、") + " 暂无可核验财报，请重试或调整股票池");
}
