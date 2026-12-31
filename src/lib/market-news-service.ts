import "server-only";
import { randomUUID } from "node:crypto";
import {
  createMarketNewsReader,
  MARKET_NEWS_SOURCES,
  parseMarketNews,
  parseSinaMarketNews,
} from "@/lib/market-news";

async function fetchNews(url: URL | string, originPage: string) {
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(7000),
    headers: { Accept: "application/json", Referer: originPage },
  });
  if (!response.ok) throw new Error("Unable to read market news");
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

const readSina = createMarketNewsReader(async () =>
  parseSinaMarketNews(
    await fetchNews(
      "https://zhibo.sina.com.cn/api/zhibo/feed?zhibo_id=152&page=1&page_size=35&type=0",
      MARKET_NEWS_SOURCES.sina.url,
    ),
    Date.now(),
  ),
);

export async function currentFeeds() {
  const feeds = (await Promise.all([readEastmoney(), readSina()])).filter((feed) => feed !== undefined);
  return feeds;
}
