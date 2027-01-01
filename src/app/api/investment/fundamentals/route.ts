import type { NextRequest } from "next/server";
import { z } from "zod";
import { guardRequest, jsonError, jsonOk } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { ownerScope, principal } from "@/lib/investment-auth";
import { symbolSchema } from "@/lib/investment";
import { statements, scoreIndustry } from "@/lib/fundamental-research";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const request = z.strictObject({
  ticker: symbolSchema.refine((t) => /^\d{6}\.S[HZ]$/.test(t)),
  view: z.enum(["quality", "statements"]),
});
export async function GET(req: NextRequest) {
  const guard = await guardRequest(req);
  if (guard) return guard;
  const params = req.nextUrl.searchParams;
  const parsed = request.safeParse(Object.fromEntries(params));
  if (!parsed.success || params.size !== 2) return jsonError("请提供沪深股票代码和查询类型", 422);
  const { ticker, view } = parsed.data;
  const stock = await prisma.company.findFirst({
    where: { ...ownerScope(principal(req)), ticker },
    select: { id: true },
  });
  if (!stock) return jsonError("股票不存在", 404);
  try {
    return jsonOk(view === "quality" ? await scoreIndustry(ticker) : await statements(ticker));
  } catch {
    return jsonError("财务数据暂不可用，请稍后重试", 503);
  }
}
