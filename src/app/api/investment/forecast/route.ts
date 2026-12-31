import type { NextRequest } from "next/server";
import { guardRequest, jsonError, jsonOk } from "@/lib/api";
import { principal } from "@/lib/investment-auth";
import { readBook } from "@/lib/investment-store";
import { forecastRequest, ForecastError } from "@/lib/investment-forecast";
import { forecast } from "@/lib/investment-forecast-service";

export const runtime = "nodejs";
export async function POST(req: NextRequest) {
  const guard = await guardRequest(req);
  if (guard) return guard;
  const owner = principal(req);
  if (!owner) return jsonError("需要登录", 401);
  const input = forecastRequest.safeParse(await req.json().catch(() => null));
  if (!input.success) return jsonError("请检查标的、分部和预测参数范围", 422);
  try {
    const { companies, today } = await readBook(owner);
    const c = companies.find((x) => x.ticker === input.data.ticker);
    if (!c) return jsonError("请选择已建档的沪深 A 股", 422);
    const response = jsonOk(await forecast(owner, c, today, input.data));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (e) {
    if (e instanceof ForecastError) return jsonError(e.message, e.message.startsWith("版本冲突") ? 409 : 422);
    return jsonError("盈利预测暂不可用，请稍后重试", 503);
  }
}
