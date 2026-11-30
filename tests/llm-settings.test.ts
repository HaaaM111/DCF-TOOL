import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "../src/generated/prisma/client";
import { writeAppSetting } from "../src/lib/app-setting-write";

test("LLM settings are isolated per user and never leak across accounts", async () => {
  process.env.DATABASE_URL ??= "file:./prisma/user.db";
  process.env.BASELINE_DATABASE_URL ??= "file:./prisma/baseline.db";
  const { readLlmDbSettings, writeLlmDbSettings } = await import("../src/lib/llm-settings");
  const directory = await mkdtemp(join(tmpdir(), "dcf-llm-settings-test-"));
  const file = join(directory, "settings.db");
  const client = new PrismaClient({
    datasources: { db: { url: "file:" + file.replaceAll("\\", "/") } },
  });
  try {
    await client.$executeRaw`CREATE TABLE AppSetting (id TEXT NOT NULL PRIMARY KEY, userId TEXT, key TEXT NOT NULL UNIQUE,
      value TEXT NOT NULL, updatedAt DATETIME NOT NULL)`;

    // Simulate legacy un-scoped settings in DB
    await writeAppSetting(client, "llm_api_key", "sk-legacy-admin-key");
    await writeAppSetting(client, "llm_base_url", "https://api.deepseek.com/v1/chat/completions");

    // Regular users must not inherit legacy un-scoped keys
    const beforeUserA = await readLlmDbSettings("user-a", client);
    assert.equal(beforeUserA.apiKey, undefined);
    assert.equal(beforeUserA.baseUrl, undefined);

    // local-admin retains fallback to legacy un-scoped keys until overridden
    const adminFallback = await readLlmDbSettings("local-admin", client);
    assert.equal(adminFallback.apiKey, "sk-legacy-admin-key");

    // Writing settings for user-a and user-b stays completely isolated
    await writeLlmDbSettings(
      {
        baseUrl: "https://api.deepseek.com/v1/chat/completions",
        apiKey: "sk-user-a-secret",
        model: "deepseek-chat",
        thinking: "disabled",
      },
      "user-a",
      client,
    );
    await writeLlmDbSettings(
      {
        baseUrl: "https://open.bigmodel.cn/api/paas/v4/chat/completions",
        apiKey: "sk-user-b-secret",
        model: "glm-4",
        thinking: "auto",
      },
      "user-b",
      client,
    );

    const cfgA = await readLlmDbSettings("user-a", client);
    const cfgB = await readLlmDbSettings("user-b", client);
    assert.equal(cfgA.apiKey, "sk-user-a-secret");
    assert.equal(cfgA.model, "deepseek-chat");
    assert.equal(cfgB.apiKey, "sk-user-b-secret");
    assert.equal(cfgB.model, "glm-4");

    // Clearing user-a settings must not affect user-b
    await writeLlmDbSettings({ baseUrl: "", apiKey: "", model: "", thinking: "" }, "user-a", client);
    const afterClearA = await readLlmDbSettings("user-a", client);
    const afterClearB = await readLlmDbSettings("user-b", client);
    assert.equal(afterClearA.apiKey, undefined);
    assert.equal(afterClearB.apiKey, "sk-user-b-secret");
  } finally {
    await client.$disconnect();
    for (const suffix of ["", "-journal", "-wal", "-shm"]) await rm(file + suffix, { force: true });
    await rmdir(directory);
  }
});
