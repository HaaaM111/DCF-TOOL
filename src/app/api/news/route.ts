import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { guardRequest, jsonError, jsonOk } from "@/lib/api";
import {
  createMarketNewsReader,
  MARKET_NEWS_SOURCES,
  mergeMarketNews,
  parseMarketNews,
  parseSinaMarketNews,
} from "@/lib/market-news";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function fetchNews(url: string | URL, referer: string) {
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    headers: { Accept: "application/json", Referer: referer },
  });
  if (!response.ok) throw new Error(`资讯源返回 HTTP ${response.status}`);
  return response.json();
}

const readEastmoney = createMarketNewsReader(async () => {
  const url = new URL("https://np-weblist.eastmoney.com/comm/web/getFastNewsList");
  url.search = new URLSearchParams({
    client: "web",
    biz: "web_724",
    fastColumn: "102",
    sortEnd: "",
    pageSize: "35",
    req_trace: randomUUID(),
  }).toString();
  return parseMarketNews(await fetchNews(url, MARKET_NEWS_SOURCES.eastmoney.url), Date.now());
});

const readSina = createMarketNewsReader(async () => parseSinaMarketNews(await fetchNews(
  "https://zhibo.sina.com.cn/api/zhibo/feed?zhibo_id=152&page=1&page_size=35&type=0",
  MARKET_NEWS_SOURCES.sina.url,
), Date.now()));

const beijingTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export async function GET(req: NextRequest) {
  const guard = await guardRequest(req);
  if (guard) return guard;

  const feeds = (await Promise.all([readEastmoney(), readSina()])).filter((feed) => feed !== undefined);
  if (!feeds.length) return jsonError("实时资讯暂时不可用，请稍后重试", 503, "NEWS_UNAVAILABLE");

  const items = mergeMarketNews(feeds.map((feed) => feed.items));
  return jsonOk({
    news: items.slice(0, 16).map((item) => ({
      id: item.id,
      title: item.title,
      summary: item.summary ?? "",
      source: MARKET_NEWS_SOURCES[item.source].label,
      publishedAt: beijingTime.format(new Date(item.publishAt)),
      url: item.url,
    })),
    source: [...new Set(items.map((item) => MARKET_NEWS_SOURCES[item.source].label))].join("、"),
    fetchedAt: feeds.map((feed) => feed.updatedAt).sort().at(-1),
    stale: feeds.every((feed) => feed.stale),
  });
}

export async function OPTIONS(req: NextRequest) {
  return (await guardRequest(req)) ?? new Response(null, { status: 204 });
}
