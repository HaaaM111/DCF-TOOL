import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createSession, isSameOriginRequest, SESSION_COOKIE, sessionCookieOptions, verifyPassword } from "@/lib/auth";
import { createAdminSession, verifyAdminCredentials } from "@/lib/admin-auth";
import { usernameSchema } from "@/lib/auth-validation";
import { prisma } from "@/lib/prisma";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  username: usernameSchema,
  password: z.string().min(1, "请输入密码").max(128, "密码长度不能超过 128 位"),
});

export async function POST(req: NextRequest) {
  if (!isSameOriginRequest(req, req.headers.get("origin"))) return NextResponse.json({ error: "请求来源无效" }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  const ip = getClientIp(req);
  const rateKey = parsed.success ? `signin:${ip}:${parsed.data.username.toLowerCase()}` : `signin:${ip}:invalid`;
  if (!checkRateLimit(rateKey, 12).allowed) {
    return NextResponse.json({ error: "登录尝试过于频繁，请稍后再试" }, { status: 429 });
  }
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "请输入用户名" }, { status: 400 });
  }

  const { username, password } = parsed.data;
  if (username.toLowerCase() === "admin") {
    if (!verifyAdminCredentials(username, password)) {
      return NextResponse.json({ error: "管理员用户名或密码不正确" }, { status: 401 });
    }
    const session = createAdminSession();
    const response = NextResponse.json({ user: { id: "local-admin", username: "admin", role: "admin" } });
    response.cookies.set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
    return response;
  }

  const user = await prisma.user.findUnique({ where: { username: username.toLowerCase() } });
  const valid = user ? await verifyPassword(password, user.passwordHash) : false;
  if (!user || !valid) return NextResponse.json({ error: "用户名或密码不正确" }, { status: 401 });

  const session = await createSession(user.id);
  const response = NextResponse.json({ user: { id: user.id, username: user.username, role: user.role } });
  response.cookies.set(SESSION_COOKIE, session.token, sessionCookieOptions(session.expiresAt));
  return response;
}
