import type { NextRequest } from "next/server";
import { guardRequest, jsonError, jsonOk } from "@/lib/api";
import { principal } from "@/lib/investment-auth";
import { appendEntry, readBook, VersionConflict } from "@/lib/investment-store";
import { LedgerError, submitSchema } from "@/lib/investment";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const guard = await guardRequest(req);
  if (guard) return guard;
  const owner = principal(req);
  if (!owner) return jsonError("需要登录", 401);
  const response = jsonOk(await readBook(owner));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
export async function POST(req: NextRequest) {
  const guard = await guardRequest(req);
  if (guard) return guard;
  const owner = principal(req);
  if (!owner) return jsonError("需要登录", 401);
  const input = submitSchema.safeParse(await req.json().catch(() => null));
  if (!input.success) return jsonError("请检查输入、金额精度及情景权重", 422);
  try {
    return jsonOk(await appendEntry(owner, input.data.version, input.data.command), 201);
  } catch (error) {
    if (error instanceof LedgerError) return jsonError(error.message, 422);
    if (
      error instanceof VersionConflict ||
      (error &&
        typeof error === "object" &&
        "code" in error &&
        ["P2002", "P2034"].includes(String(error.code)))
    )
      return jsonError("账本或估值已更新，请刷新核对后再提交", 409);
    return jsonError("暂时无法确认保存结果，请刷新流水核对", 503);
  }
}
