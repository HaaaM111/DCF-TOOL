import { NextRequest } from "next/server";
import { guardRequest, jsonError, jsonOk } from "@/lib/api";
import { MARKET_NEWS_SOURCES } from "@/lib/market-news";
import { readCombinedMarketNews } from "@/lib/market-news-service";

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

  const combined = await readCombinedMarketNews();
  if (!combined) return jsonError("实时资讯暂时不可用，请稍后重试", 503, "NEWS_UNAVAILABLE");

  const { items, updatedAt, stale } = combined;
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
    fetchedAt: updatedAt,
    stale,
  });
}

export async function OPTIONS(req: NextRequest) {
  return (await guardRequest(req)) ?? new Response(null, { status: 204 });
}
