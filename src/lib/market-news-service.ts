import "server-only";
import { randomUUID } from "node:crypto";
import {
  createMarketNewsReader,
  MARKET_NEWS_SOURCES,
  mergeMarketNews,
  parseMarketNews,
  parseSinaMarketNews,
  type MarketNewsFeed,
  type MarketNewsItem,
} from "@/lib/market-news";

async function fetchNews(url: string | URL, referer: string) {
  const response = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(7000),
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

const readSina = createMarketNewsReader(async () =>
  parseSinaMarketNews(
    await fetchNews(
      "https://zhibo.sina.com.cn/api/zhibo/feed?zhibo_id=152&page=1&page_size=35&type=0",
      MARKET_NEWS_SOURCES.sina.url,
    ),
    Date.now(),
  ),
);

export interface CombinedMarketNews {
  items: MarketNewsItem[];
  updatedAt: string | undefined;
  stale: boolean;
}

/** 共享的财经快讯聚合器，使 /api/news 与 /api/market-news 复用同一份内存缓存与并发去重。 */
export async function readCombinedMarketNews(): Promise<CombinedMarketNews | null> {
  const feeds = await currentFeeds();
  if (!feeds.length) return null;
  return {
    items: mergeMarketNews(feeds.map((feed) => feed.items)),
    updatedAt: feeds
      .map((feed) => feed.updatedAt)
      .sort()
      .at(-1),
    stale: feeds.every((feed) => feed.stale),
  };
}

export async function currentFeeds() {
  return (await Promise.all([readEastmoney(), readSina()])).filter(
    (feed): feed is MarketNewsFeed => feed !== undefined,
  );
}
