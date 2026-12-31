import {currentFeeds} from "@/lib/market-news-service";
import { NextRequest } from "next/server";
import { guardRequest, jsonError, jsonOk } from "@/lib/api";
import {mergeMarketNews} from "@/lib/market-news";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const guard = await guardRequest(request);
  if (guard) return guard;
  const feeds = await currentFeeds();
  if (!feeds.length) return jsonError("财经快讯暂时不可用，请稍后重试", 503, "MARKET_NEWS_UNAVAILABLE");
  return jsonOk({
    items: mergeMarketNews(feeds.map((feed) => feed.items)),
    updatedAt: feeds.map((feed) => feed.updatedAt).sort().at(-1),
    stale: feeds.every((feed) => feed.stale),
  });
}
