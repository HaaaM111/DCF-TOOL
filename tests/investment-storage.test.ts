import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("paper ledger migration is additive, scopes account versions and rejects stale writes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "investment-test-"));
  const file = join(dir, "book.db");
  const old = process.env.DATABASE_URL;
  const oldBase = process.env.BASELINE_DATABASE_URL;
  process.env.BASELINE_DATABASE_URL = "file::memory:";
  process.env.DATABASE_URL = "file:" + file.replaceAll("\\", "/");
  const { prisma } = await import("../src/lib/prisma");
  try {
    const { appendEntry, VersionConflict } = await import("../src/lib/investment-store");
    const ddl = await readFile("prisma/investment.sql", "utf8");
    await prisma.$executeRawUnsafe(ddl);
    const first = await appendEntry("a", 0, { type: "open", amount: 10000 });
    await prisma.$executeRawUnsafe(ddl);
    assert.equal(first.seq, 1);
    await assert.rejects(appendEntry("a", 0, { type: "open", amount: 999 }), VersionConflict);
    assert.equal((await appendEntry("b", 0, { type: "open", amount: 100 })).seq, 1);
    await assert.rejects(appendEntry("a", 1, { type: "open", amount: 999 }), /已开立/);
    assert.equal(await prisma.investmentEvent.count(), 2);
    assert.equal(await prisma.investmentEvent.count({ where: { owner: "a" } }), 1);
  } finally {
    await prisma.$disconnect();
    if (oldBase === undefined) delete process.env.BASELINE_DATABASE_URL;
    else process.env.BASELINE_DATABASE_URL = oldBase;
    if (old === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = old;
    for (const suffix of ["", "-journal", "-wal", "-shm"]) await rm(file + suffix, { force: true });
    await rmdir(dir);
  }
});
