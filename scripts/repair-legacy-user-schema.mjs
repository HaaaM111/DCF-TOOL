import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync, backup } from 'node:sqlite';

const [databaseArgument, stateArgument] = process.argv.slice(2);
if (!databaseArgument) {
  throw new Error('Usage: node scripts/repair-legacy-user-schema.mjs <user.db> [backup-directory]');
}
const database = path.resolve(databaseArgument);
if (!fs.existsSync(database)) throw new Error('User database does not exist');
const stateDirectory = path.resolve(
  stateArgument ?? path.join(path.dirname(database), `schema-repair-${new Date().toISOString().replace(/[:.]/g, '-')}`),
);

function readColumns(db) {
  return new Map(db.prepare('PRAGMA table_info("User")').all().map((column) => [column.name, column]));
}

function readCounts(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  return Object.fromEntries(
    tables.map(({ name }) => [name, db.prepare(`SELECT COUNT(*) count FROM "${name.replaceAll('"', '""')}"`).get().count]),
  );
}

function normalizeUsername(user, used) {
  const base = String(user.username ?? user.email ?? user.id)
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'legacy-user';
  let username = base;
  let suffix = 2;
  while (used.has(username)) username = `${base}-${suffix++}`;
  used.add(username);
  return username;
}

const inspection = new DatabaseSync(database, { readOnly: true });
let columns;
let counts;
try {
  if (inspection.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('Database integrity check failed');
  columns = readColumns(inspection);
  if (!columns.has('id') || !columns.has('passwordHash')) throw new Error('User table is missing required columns');
  const needsRepair = !columns.has('email') || columns.get('email').notnull === 1 ||
    !columns.has('username') || columns.get('username').notnull === 0;
  if (!needsRepair) {
    console.log(JSON.stringify({ repaired: false, reason: 'User schema is already compatible', users: readCounts(inspection).User }));
    process.exit(0);
  }
  counts = readCounts(inspection);
} finally {
  inspection.close();
}

fs.mkdirSync(stateDirectory, { recursive: true });
const backupFile = path.join(stateDirectory, 'user-pre-schema-repair.db');
if (fs.existsSync(backupFile)) throw new Error('Schema repair backup already exists');

const source = new DatabaseSync(database, { readOnly: true });
try {
  await backup(source, backupFile);
} finally {
  source.close();
}

const backupCheck = new DatabaseSync(backupFile, { readOnly: true });
try {
  if (backupCheck.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('Schema repair backup integrity failed');
  const backupCounts = readCounts(backupCheck);
  if (JSON.stringify(backupCounts) !== JSON.stringify(counts)) throw new Error('Schema repair backup count mismatch');
} finally {
  backupCheck.close();
}
const sha256 = createHash('sha256').update(fs.readFileSync(backupFile)).digest('hex');
fs.writeFileSync(path.join(stateDirectory, 'schema-repair-manifest.json'), JSON.stringify({
  verifiedAt: new Date().toISOString(),
  database,
  filename: path.basename(backupFile),
  bytes: fs.statSync(backupFile).size,
  sha256,
  counts,
}, null, 2));

const db = new DatabaseSync(database);
try {
  const currentColumns = readColumns(db);
  const users = db.prepare('SELECT * FROM "User" ORDER BY id').all();
  const used = new Set();
  for (const user of users) user.__username = normalizeUsername(user, used);

  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE TABLE "__User_repaired" (
        "id" TEXT NOT NULL PRIMARY KEY,
        "email" TEXT,
        "passwordHash" TEXT NOT NULL,
        "role" TEXT NOT NULL DEFAULT 'user',
        "setupTokenHash" TEXT,
        "setupTokenExpiresAt" DATETIME,
        "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" DATETIME NOT NULL,
        "username" TEXT NOT NULL
      )
    `);
    const insert = db.prepare(`
      INSERT INTO "__User_repaired"
        ("id", "email", "passwordHash", "role", "setupTokenHash", "setupTokenExpiresAt", "createdAt", "updatedAt", "username")
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const value = (user, name, fallback = null) => currentColumns.has(name) ? user[name] : fallback;
    for (const user of users) {
      insert.run(
        user.id,
        value(user, 'email'),
        user.passwordHash,
        value(user, 'role', 'user'),
        value(user, 'setupTokenHash'),
        value(user, 'setupTokenExpiresAt'),
        value(user, 'createdAt', new Date().toISOString()),
        value(user, 'updatedAt', new Date().toISOString()),
        user.__username,
      );
    }
    db.exec('DROP TABLE "User"');
    db.exec('ALTER TABLE "__User_repaired" RENAME TO "User"');
    db.exec('CREATE UNIQUE INDEX "User_email_key" ON "User"("email")');
    db.exec('CREATE UNIQUE INDEX "User_setupTokenHash_key" ON "User"("setupTokenHash")');
    db.exec('CREATE UNIQUE INDEX "User_username_key" ON "User"("username")');
    const foreignKeyFailures = db.prepare('PRAGMA foreign_key_check').all();
    if (foreignKeyFailures.length) throw new Error('Schema repair introduced foreign key violations');
    if (db.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('Repaired database integrity check failed');
    if (JSON.stringify(readCounts(db)) !== JSON.stringify(counts)) throw new Error('Schema repair changed table counts');
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
} finally {
  db.close();
}

console.log(JSON.stringify({
  repaired: true,
  backup: backupFile,
  sha256,
  users: counts.User,
  emailNullable: true,
  usernameRequired: true,
}));
