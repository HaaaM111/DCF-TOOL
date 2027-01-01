import assert from "node:assert/strict";
import test from "node:test";
import { pageRead, PageReadError } from "../src/lib/page-read";

test("Read retries one server failure, then returns the successful payload", async (t) => {
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async () =>
    ++attempts === 1 ? new Response(null, { status: 503 }) : Response.json({ ok: true }),
  );
  assert.deepEqual(await pageRead("/api/news"), { ok: true });
  assert.equal(attempts, 2);
});
test("Read doesn't retry permission or rate failures", async (t) => {
  const mocked = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429 }));
  await assert.rejects(pageRead("/api/companies"), PageReadError);
  assert.equal(mocked.mock.callCount(), 1);
});
test("SQLite keeps one connection while monitor writes compete with foreground reads", async () => {
  const { mkdtemp, rm, rmdir } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const folder = await mkdtemp(join(tmpdir(), "nav-test-"));
  const db = join(folder, "queue.db");
  process.env.DATABASE_URL = "file:" + db.replaceAll("\\", "/");
  process.env.BASELINE_DATABASE_URL = "file::memory:";
  const { prisma, userDatabaseUrl } = await import("../src/lib/prisma");
  const { writeAppSetting } = await import("../src/lib/app-setting-write");
  assert.equal(
    userDatabaseUrl("file:C:/example.db?mode=rw&connection_limit=8"),
    "file:C:/example.db?mode=rw&connection_limit=1",
  );
  try {
    await prisma.$executeRawUnsafe(
      "CREATE TABLE AppSetting (id TEXT PRIMARY KEY, userId TEXT, key TEXT UNIQUE, value TEXT, updatedAt DATETIME)",
    );
    await Promise.all(
      Array.from({ length: 32 }, (_, i) =>
        Promise.all([
          prisma.$transaction(async (tx) => {
            await tx.appSetting.count();
            await writeAppSetting(tx, "key:" + i, "{}");
          }),
          prisma.appSetting.findMany(),
        ]),
      ),
    );
    assert.equal(await prisma.appSetting.count(), 32);
  } finally {
    await prisma.$disconnect();
    await rm(db, { force: true });
    await rmdir(folder);
  }
});
