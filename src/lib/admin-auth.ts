import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const ADMIN_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function configuredSecret() {
  return process.env.ADMIN_SESSION_SECRET?.trim() ?? "";
}

function safeEqual(value: string, expected: string) {
  const left = Buffer.from(value);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function verifyAdminCredentials(username: string, password: string) {
  const configuredUsername = process.env.ADMIN_USERNAME?.trim() || "admin";
  const expectedPassword = process.env.ADMIN_PASSWORD;
  const secret = configuredSecret();
  return Boolean(
    secret &&
    expectedPassword &&
    username.trim().toLowerCase() === configuredUsername.toLowerCase() &&
    safeEqual(password, expectedPassword),
  );
}

export function createAdminSession() {
  const secret = configuredSecret();
  if (!secret) throw new Error("ADMIN_SESSION_SECRET 未配置");
  const expiresAt = new Date(Date.now() + ADMIN_SESSION_TTL_MS);
  const nonce = randomBytes(18).toString("base64url");
  const payload = Buffer.from(`${expiresAt.getTime()}.${nonce}`).toString("base64url");
  const signature = createHmac("sha256", secret).update(payload).digest("base64url");
  return { token: `${payload}.${signature}`, expiresAt };
}

export function isAdminSessionToken(token: string | undefined) {
  const secret = configuredSecret();
  if (!secret || !token || token.length > 128) return false;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return false;
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  if (!safeEqual(signature, expected)) return false;
  try {
    const decoded = Buffer.from(payload, "base64url").toString("utf8");
    const [expiresAt, nonce] = decoded.split(".");
    return Boolean(expiresAt && nonce && Number(expiresAt) > Date.now());
  } catch {
    return false;
  }
}
