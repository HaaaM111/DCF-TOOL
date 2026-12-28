import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const PREFIX = "enc:v1:";
let warnedMissingKey = false;

function deriveKey(): Buffer | null {
  const raw =
    process.env.SETTINGS_ENCRYPTION_KEY?.trim() ||
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    "";
  if (!raw) return null;
  return createHash("sha256").update(raw, "utf8").digest();
}

export function isEncryptedSecret(value: string): boolean {
  return value.startsWith(PREFIX);
}

/**
 * 使用 AES-256-GCM 加密服务端敏感配置（如数据库中的 LLM API Key）。
 * 若本地开发环境未配置 SETTINGS_ENCRYPTION_KEY / ADMIN_SESSION_SECRET，
 * 则打印一次告警并退回明文存储，不阻塞本地开发启动。
 */
export function encryptSecret(plaintext: string): string {
  if (!plaintext || isEncryptedSecret(plaintext)) return plaintext;
  const key = deriveKey();
  if (!key) {
    if (!warnedMissingKey) {
      warnedMissingKey = true;
      console.warn(
        "[secret-box] 未配置 SETTINGS_ENCRYPTION_KEY 或 ADMIN_SESSION_SECRET，敏感配置将暂以明文存储",
      );
    }
    return plaintext;
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${ciphertext.toString("base64url")}`;
}

/**
 * 解密由 encryptSecret 加密的密文；对历史明文记录保持向后兼容直接返回。
 * 密文格式损坏、校验失败或缺少密钥时返回 undefined。
 */
export function decryptSecret(stored: string | undefined): string | undefined {
  if (!stored) return undefined;
  if (!isEncryptedSecret(stored)) return stored;
  const key = deriveKey();
  if (!key) return undefined;
  const parts = stored.slice(PREFIX.length).split(":");
  if (parts.length !== 3) return undefined;
  try {
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, "base64url");
    const tag = Buffer.from(tagB64, "base64url");
    const data = Buffer.from(dataB64, "base64url");
    if (iv.length !== 12 || tag.length !== 16) return undefined;
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return undefined;
  }
}
