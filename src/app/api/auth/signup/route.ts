import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createSession, hashPassword, isSameOriginRequest, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth";
import { prisma, prismaBase } from "@/lib/prisma";
import { registrationUsernameSchema } from "@/lib/auth-validation";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  username: registrationUsernameSchema,
  password: z.string().min(10, "密码至少需要 10 位").max(128, "密码长度不能超过 128 位"),
});

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req, req.headers.get("origin"))) return NextResponse.json({ error: "请求来源无效" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  const ip = getClientIp(req);
  const rateKey = parsed.success ? `signup:${ip}:${parsed.data.username.toLowerCase()}` : `signup:${ip}:invalid`;
  if (!checkRateLimit(rateKey, 6).allowed) {
    return NextResponse.json({ error: "注册请求过于频繁，请稍后再试" }, { status: 429 });
  }
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "请输入有效用户名和至少 10 位密码" }, { status: 400 });
  }

  try {
    const baseCompanies = await prismaBase.company.findMany();
    const passwordHash = await hashPassword(parsed.data.password);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({ data: { username: parsed.data.username.toLowerCase(), passwordHash } });
      const seed = baseCompanies.map((company) => {
        const { id, createdAt, updatedAt, ...fields } = company;
        void id;
        void createdAt;
        void updatedAt;
        return { ...fields, id: randomUUID(), userId: created.id };
      });
      if (seed.length) await tx.company.createMany({ data: seed });
      return created;
    });
    const session = await createSession(user.id);
    const response = NextResponse.json({ user: { id: user.id, username: user.username, role: "user" } }, { status: 201 });
    response.cookies.set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
    return response;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return NextResponse.json({ error: "这个用户名已经注册，请直接登录" }, { status: 409 });
    }
    console.error("[auth/signup] registration failed", error);
    return NextResponse.json({ error: "注册暂时失败，请稍后重试" }, { status: 500 });
  }
}
