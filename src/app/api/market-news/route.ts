import { NextRequest } from "next/server";
import { guardRequest, jsonError, jsonOk } from "@/lib/api";
import { readCombinedMarketNews } from "@/lib/market-news-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const guard = await guardRequest(request);
  if (guard) return guard;

  const combined = await readCombinedMarketNews();
  if (!combined) return jsonError("财经快讯暂时不可用，请稍后重试", 503, "MARKET_NEWS_UNAVAILABLE");

  return jsonOk(combined);
}
