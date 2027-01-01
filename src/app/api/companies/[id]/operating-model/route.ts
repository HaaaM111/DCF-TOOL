import type { NextRequest } from "next/server";
import { z } from "zod";
import { guardRequest, jsonError, jsonOk } from "@/lib/api";
import { companyAccessWhere } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { idSchema } from "@/lib/agent/schemas";
import { getOperatingHistory, getOperatingRevision, getOperatingVersionChanges, publishOperatingModel } from "@/lib/operating-model-store";
import { operatingModelInputSchema, operatingReportInput } from "@/lib/operating-model-input";

type Context = { params: Promise<{ id: string }> };
const publishSchema = z.strictObject({
  input: operatingModelInputSchema,
  expectedRevision: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
});
const asOfSchema = z.iso.datetime({ offset: true }).optional();

export async function GET(req: NextRequest, context: Context) {
  const guard = await guardRequest(req);
  if (guard) return guard;
  const id = idSchema.safeParse((await context.params).id);
  if (!id.success) return jsonError("公司编号无效", 422);
  const owned = await prisma.company.findFirst({ where: companyAccessWhere(req, id.data), select: { id: true } });
  if (!owned) return jsonError("标的不存在", 404);
  const asOf = asOfSchema.safeParse(req.nextUrl.searchParams.get("asOf") ?? undefined);
  if (!asOf.success) return jsonError("asOf 须为带时区的 ISO 时间戳", 422);
  const history = await getOperatingHistory(id.data);
  const cutoff = asOf.data;
  const publication = cutoff ? history.find((item) => Date.parse(item.publishedAt) <= Date.parse(cutoff)) : history[0];
  if (!publication) return jsonError("暂无已发布底稿", 404);
  const input = await getOperatingRevision(id.data, publication.revision);
  if (!input) return jsonError("已发布底稿不可用", 409);
  return jsonOk({ publication, input: operatingReportInput(input), history: history.filter((item) => item.publishedAt <= publication.publishedAt),
    changes: await getOperatingVersionChanges(id.data, input, publication, history) });
}

export async function POST(req: NextRequest, context: Context) {
  const guard = await guardRequest(req);
  if (guard) return guard;
  const id = idSchema.safeParse((await context.params).id);
  const parsed = publishSchema.safeParse(await req.json().catch(() => null));
  if (!id.success) return jsonError("公司编号无效", 422);
  if (!parsed.success) {
    return jsonError(parsed.error.issues.slice(0, 6).map(({ path, message }) => `${path.join(".")} ${message}`).join("；"), 422);
  }
  const owned = await prisma.company.findFirst({ where: companyAccessWhere(req, id.data), select: { id: true } });
  if (!owned) return jsonError("标的不存在", 404);
  const result = await publishOperatingModel(id.data, operatingReportInput(parsed.data.input), parsed.data.expectedRevision);
  if ("error" in result) {
    if (result.error === "conflict") return jsonError("主估值已更新，请重新加载当前底稿", 409);
    if (result.error === "nonpositive_terminal_cash_flow") {
      return jsonError("永续期 FCFF 未达到正向稳态，请复核末期经营利润和再投资后再发布。", 422, "DCF_MODEL_NOT_APPLICABLE");
    }
    if (result.error === "nonpositive_equity_value") {
      return jsonError("当前经营价值扣除净金融负债及少数股东权益后，剩余价值未超过零，请评估偿债压力。", 422, "DCF_MODEL_NOT_APPLICABLE");
    }
    return result.error === "not_found" ? jsonError("标的不存在", 404) : jsonError("请核对证券代码及三模型勾稽", 422);
  }
  return jsonOk({ ...result, changes: await getOperatingVersionChanges(id.data, parsed.data.input, result.publication) });
}
