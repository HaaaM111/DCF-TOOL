import { NextRequest } from "next/server";
import { guardRequest, jsonError, jsonOk } from "@/lib/api";
import { MARKET_NEWS_SOURCES, mergeMarketNews } from "@/lib/market-news";
import { currentFeeds } from "@/lib/market-news-service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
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

  const feeds = await currentFeeds();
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
    fetchedAt: feeds
      .map((feed) => feed.updatedAt)
      .sort()
      .at(-1),
    stale: feeds.every((feed) => feed.stale),
  });
}

export async function OPTIONS(req: NextRequest) {
  return (await guardRequest(req)) ?? new Response(null, { status: 204 });
}
