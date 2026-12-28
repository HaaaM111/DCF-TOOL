/**
 * LLM 配置存储（数据库层）
 * ------------------------------------------------------------------
 * 页面配置按账号隔离写入 AppSetting KV 表（服务端加密存储，key 不明文回显）；
 * 读取优先级：环境变量（LLM_*） > 数据库 > 默认值。
 * key 掩码：仅显示前 4 + 后 4 字符，杜绝明文回传。
 */
import { prisma } from "@/lib/prisma";
import type { LlmConfig } from "@/lib/ai-client";
import { writeAppSetting } from "@/lib/app-setting-write";
import { decryptSecret, encryptSecret } from "@/lib/security/secret-box";

export const LLM_SETTING_KEYS = {
  baseUrl: "llm_base_url",
  apiKey: "llm_api_key",
  model: "llm_model",
  thinking: "llm_thinking",
} as const;

type SettingKey = (typeof LLM_SETTING_KEYS)[keyof typeof LLM_SETTING_KEYS];
type SettingsDb = Pick<typeof prisma, "appSetting" | "$transaction">;

function scopedKey(key: SettingKey, userId?: string): string {
  const normalized = userId?.trim();
  return normalized ? `user:${normalized}:${key}` : key;
}

function mapSettingsRows(
  rows: { key: string; value: string }[],
  userId?: string,
): Partial<LlmConfig> {
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    baseUrl: map.get(scopedKey(LLM_SETTING_KEYS.baseUrl, userId)) || undefined,
    apiKey: decryptSecret(map.get(scopedKey(LLM_SETTING_KEYS.apiKey, userId))) || undefined,
    model: map.get(scopedKey(LLM_SETTING_KEYS.model, userId)) || undefined,
    thinking:
      (map.get(scopedKey(LLM_SETTING_KEYS.thinking, userId)) as LlmConfig["thinking"]) ||
      undefined,
  };
}

/** 从 AppSetting 读取页面配置（按账号隔离；不包含 env，env 优先在 resolveLlmConfig 处理） */
export async function readLlmDbSettings(
  userId?: string,
  db: Pick<typeof prisma, "appSetting"> = prisma,
): Promise<Partial<LlmConfig>> {
  const keys = Object.values(LLM_SETTING_KEYS).map((k) => scopedKey(k, userId));
  const rows = await db.appSetting.findMany({
    where: { key: { in: keys } },
    select: { key: true, value: true },
  });
  const scoped = mapSettingsRows(rows, userId);
  if (
    userId === "local-admin" &&
    !scoped.baseUrl &&
    !scoped.apiKey &&
    !scoped.model &&
    !scoped.thinking
  ) {
    const legacyRows = await db.appSetting.findMany({
      where: { key: { in: Object.values(LLM_SETTING_KEYS) } },
      select: { key: true, value: true },
    });
    return mapSettingsRows(legacyRows);
  }
  return scoped;
}

/** 写入页面配置（按账号隔离 + AES-256-GCM 加密密钥）：空字符串/undefined 表示删除该项 */
export async function writeLlmDbSettings(
  cfg: {
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    thinking?: string;
  },
  userId?: string,
  db: SettingsDb = prisma,
): Promise<void> {
  const rawKey = cfg.apiKey?.trim() || undefined;
  const writes: [string, string | undefined][] = [
    [scopedKey(LLM_SETTING_KEYS.baseUrl, userId), cfg.baseUrl?.trim() || undefined],
    [scopedKey(LLM_SETTING_KEYS.apiKey, userId), rawKey ? encryptSecret(rawKey) : undefined],
    [scopedKey(LLM_SETTING_KEYS.model, userId), cfg.model?.trim() || undefined],
    [scopedKey(LLM_SETTING_KEYS.thinking, userId), cfg.thinking?.trim() || undefined],
  ];
  await db.$transaction(async (tx) => {
    for (const [key, value] of writes) {
      if (value) {
        await writeAppSetting(tx, key, value);
      } else {
        await tx.appSetting.deleteMany({ where: { key } });
      }
    }
  });
}

/** key 掩码：sk-abc123...xyz9 */
export function maskKey(key: string | undefined): string {
  if (!key) return "";
  if (key.length <= 10) return "****";
  return `${key.slice(0, 4)}****${key.slice(-4)}`;
}

/** 配置来源：env 有 key → env；DB 有 key → db；否则 none */
export function configSource(db: Partial<LlmConfig> | null): "env" | "db" | "none" {
  if (process.env.LLM_API_KEY || process.env.DEEPSEEK_API_KEY) return "env";
  if (db?.apiKey) return "db";
  return "none";
}
