import { NextRequest } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { guardRequest, jsonError, jsonOk } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { getAllCompaniesMerged, getCompanyMerged } from "@/lib/dual-db";
import { assumptionsSchema, companySchema } from "@/lib/validation";
import { companyTickerWhere, getAuthenticatedUserId, getCompanyOwnerId, isAdministrator } from "@/lib/auth";
import {
  classifyQuadrant,
  diagnoseNarrative,
} from "@/lib/dcf";
import { reviewLegacyDcf } from "@/lib/legacy-dcf-review";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const guard = await guardRequest(req);
  if (guard) return guard;

  const companies = await getAllCompaniesMerged(getAuthenticatedUserId(req), isAdministrator(req));
  return jsonOk({ companies });
}

export async function POST(req: NextRequest) {
  const guard = await guardRequest(req);
  if (guard) return guard;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError("请求体不是合法的 JSON", 400, "INVALID_JSON");
  }

  const { company: rawC, assumptions: rawA } = (body ?? {}) as Record<
    string,
    unknown
  >;

  const cParsed = companySchema.safeParse(rawC);
  if (!cParsed.success) {
    return jsonError(
      `公司数据校验失败：${cParsed.error.issues.map((i) => i.message).join("；")}`,
      422,
      "VALIDATION_ERROR",
    );
  }
  const aParsed = assumptionsSchema.safeParse(rawA);
  if (rawA !== undefined && !aParsed.success) {
    return jsonError(
      `估值假设校验失败：${aParsed.error.issues.map((issue) => issue.message).join("；")}`,
      422,
      "VALIDATION_ERROR",
    );
  }
  const c = cParsed.data;
  const userId = getAuthenticatedUserId(req);
  const ownerId = getCompanyOwnerId(req);
  const reviewed = aParsed.success ? reviewLegacyDcf(aParsed.data, c) : null;
  if (reviewed && "issue" in reviewed) return jsonError(reviewed.issue, 422, "DCF_MODEL_NOT_APPLICABLE");

  const dup = await prisma.company.findFirst({ where: companyTickerWhere(req, c.ticker) });
  if (dup) {
    return jsonError(`该股票代码（${c.ticker}）已存在，请直接编辑现有标的`, 409, "DUPLICATE_TICKER");
  }

  const created = await prisma.company.create({
    data: {
      userId: ownerId,
      name: c.name,
      ticker: c.ticker,
      currentPrice: c.currentPrice,
      shares: c.shares,
      marketCap: c.marketCap,
      cash: c.cash,
      debt: c.debt,
      netCashAdj: c.netCashAdj,
      netCash: c.netCash,
      e0: c.e0,
      revenue: c.revenue,
      bookValue: c.bookValue,
      cfo: c.cfo,
      capex: c.capex,
      da: c.da,
      industry: c.industry,
      fxRate: c.fxRate,
      kd: c.kd,
      taxRate: c.taxRate,
    },
  });

  if (aParsed.success && reviewed) {
    const a = aParsed.data;
    const { output } = reviewed;
    const snapshotFields = {
      targetPrice: output.forward.adjustedTargetPrice,
      upside: output.forward.adjustedUpside,
      originalUpside: output.forward.originalUpside,
      impliedKe: output.reverse.impliedKe,
      forwardKe: a.ke,
      wacc: output.forward.wacc,
      terminalProfitY20: output.forward.fcfY20,
      terminalFcfE3: a.e3 ? output.forward.fcfY20 / a.e3 : 0,
      impliedL: output.reverse.l,
      impliedLE3: output.reverse.lE3,
      impliedCagr: output.reverse.impliedCagr,
      terminalProfitEst: a.terminalProfitEst,
      transitionG: a.transitionG,
      quadrant: classifyQuadrant(output.reverse, a),
      diagnosis: diagnoseNarrative(output.reverse, output.gordon, {
        currentPrice: c.currentPrice,
        shares: c.shares,
        netCash: c.netCash,
        e0: c.e0,
      }),
      lastEvalDate: new Date(),
    };

    await prisma.valuationReport.create({
      data: {
        companyId: created.id,
        targetPrice: output.forward.adjustedTargetPrice,
        upside: output.forward.adjustedUpside,
        originalUpside: output.forward.originalUpside,
        dcfEntityValue: output.forward.originalEv,
        impliedL: output.reverse.l,
        impliedLE3: output.reverse.lE3,
        impliedKe: output.reverse.impliedKe,
        forwardKe: a.ke,
        wacc: output.forward.wacc,
        terminalProfitY20: output.forward.fcfY20,
        terminalFcfE3: a.e3 ? output.forward.fcfY20 / a.e3 : 0,
        impliedCagr: output.reverse.impliedCagr,
        sensitivityMatrix: output.sensitivity as unknown as Prisma.InputJsonValue,
        snapshot: { assumptions: a, output } as unknown as Prisma.InputJsonValue,
      },
    });

    await prisma.assumption.create({
      data: { companyId: created.id, ...aParsed.data },
    });

    await prisma.companySnapshot.create({
      data: { companyId: created.id, ...snapshotFields },
    });
  }

  const company = await getCompanyMerged(created.id, userId, isAdministrator(req));
  return jsonOk({ company }, 201);
}

export async function OPTIONS(req: NextRequest) {
  return (await guardRequest(req)) ?? new Response(null, { status: 204 });
}
