import { z } from "zod";
import type { NextRequest } from "next/server";
import { guardRequest, jsonOk, jsonError } from "@/lib/api";
import { principal } from "@/lib/investment-auth";
import { changeMonitor, screen, MonitorError } from "@/lib/investment-monitor-service";
import { monitorInput } from "@/lib/investment-monitor";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function monitor(req: NextRequest) {
  const guard = await guardRequest(req);
  if (guard) return guard;
  const owner = principal(req);
  if (!owner) return jsonError("需要登录", 401);
  try {
    if (req.method === "POST") {
      if (req.nextUrl.searchParams.size) return jsonError("请使用请求正文", 422);
      const parsed = monitorInput.safeParse(await req.json().catch(() => null));
      if (!parsed.success) return jsonError("监控参数无效，请检查标的、日期和阈值", 422);
      await changeMonitor(owner, parsed.data);
    }
    const query = z
      .strictObject({ summary: z.literal("1").optional() })
      .safeParse(Object.fromEntries(req.nextUrl.searchParams));
    if (!query.success) return jsonError("监控查询参数无效", 422);
    const result = await screen(owner);
    const res = jsonOk(
      query.data.summary
        ? { pending: result.state.tasks.filter((t) => !t.resolved && !t.done).length }
        : result,
    );
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  } catch (e) {
    return e instanceof MonitorError
      ? jsonError(e.message, 422)
      : jsonError("监控服务暂不可用，请稍后重试", 503);
  }
}
export const GET = monitor;
export const POST = monitor;
