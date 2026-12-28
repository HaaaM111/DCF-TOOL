/**
 * iFinD 数据代理路由（动态子操作）
 * 注：/api/ifind/quote 与 /api/ifind/financials 由同名静态路由直接处理。
 * 本动态路由负责：
 * - GET /api/ifind/company?ticker=xxx                                 —— 行情+财务合并（新增标的用）
 * - GET /api/ifind/history?ticker=xxx&start=YYYY-MM-DD&end=YYYY-MM-DD —— 历史行情（东财 → iFinD → 空）
 */
import { NextRequest } from "next/server";
import { tickerSchema } from "@/lib/validation";
import { guardRequest, jsonError, jsonOk } from "@/lib/api";
import { getAuthenticatedUserId, isAdministrator } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  resolveCompanyData,
  resolvePriceHistory,
  type HistoryBar,
} from "@/lib/data-source";
import { persistPriceSnapshots } from "@/lib/price-snapshot-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getTicker(req: NextRequest): string {
  return req.nextUrl.searchParams.get("ticker")?.trim() ?? "";
}

export async function GET(req: NextRequest) {
  const guard = await guardRequest(req);
  if (guard) return guard;

  const url = req.nextUrl;
  const action = url.pathname.split("/").pop() ?? "";
  const ticker = getTicker(req);

  if (!tickerSchema.safeParse(ticker).success) {
    return jsonError("缺少 ticker 参数", 400, "MISSING_TICKER");
  }

  try {
    switch (action) {
      case "company": {
        const { data, source } = await resolveCompanyData(ticker);
        return jsonOk({
          data,
          source,
          mock: source === "mock",
          incomplete: data.incomplete ?? false,
        });
      }

      case "history": {
        const start = url.searchParams.get("start") ?? "";
        const end = url.searchParams.get("end") ?? "";
        if (!start || !end) {
          return jsonError("缺少 start 或 end 参数", 400, "MISSING_DATE");
        }

        const { data, source } = await resolvePriceHistory(ticker, start, end);
        await saveHistory(ticker, data, getAuthenticatedUserId(req), isAdministrator(req));
        return jsonOk({ data, source, mock: source === "mock" });
      }

      default:
        return jsonError(`未知操作: ${action}`, 404, "UNKNOWN_ACTION");
    }
  } catch (err) {
    // 不向前端透出内部错误细节（可能含接口地址/凭据信息），仅记录服务端日志
    console.error("[ifind] 请求失败:", err);
    return jsonError("数据服务暂不可用，请稍后重试", 502, "IFIND_ERROR");
  }
}

/**
 * 将历史行情批量写入 PriceSnapshot（按 ticker+date 去重，单事务分批提交）
 */
async function saveHistory(
  ticker: string,
  bars: HistoryBar[],
  userId: string,
  isAdmin: boolean,
) {
  if (!bars.length) return;

  const company = await prisma.company.findFirst({
    where: { ticker, ...(isAdmin ? {} : { userId }) },
    select: { id: true },
  });
  if (!company) return;

  await persistPriceSnapshots(ticker, bars, company.id);
}

export async function OPTIONS(req: NextRequest) {
  return (await guardRequest(req)) ?? new Response(null, { status: 204 });
}
