import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const runningVersion = process.versions.node.split('.').map(Number);
const supportsSqliteBackup = runningVersion[0] >= 24 ||
  (runningVersion[0] === 23 && runningVersion[1] >= 8) ||
  (runningVersion[0] === 22 && runningVersion[1] >= 16);
if (!supportsSqliteBackup) {
  throw new Error(
    `Node.js >= 22.16.0 (or >= 23.8.0) is required because node:sqlite backup() was added in those releases; current ${process.versions.node}`,
  );
}
const { DatabaseSync, backup } = await import('node:sqlite');

const [databaseArgument, stateArgument] = process.argv.slice(2);
if (!databaseArgument) {
  throw new Error('Usage: node scripts/repair-legacy-user-schema.mjs <user.db> [backup-directory]');
}
const database = path.resolve(databaseArgument);
if (!fs.existsSync(database)) throw new Error('User database does not exist');
const stateDirectory = path.resolve(
  stateArgument ?? path.join(path.dirname(database), `schema-repair-${new Date().toISOString().replace(/[:.]/g, '-')}`),
);

const quoteIdentifier = (value) => `"${String(value).replaceAll('"', '""')}"`;
const quoteString = (value) => `'${String(value).replaceAll("'", "''")}'`;

function readColumns(db) {
  return new Map(db.prepare('PRAGMA table_info("User")').all().map((column) => [column.name, column]));
}

function readCounts(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  return Object.fromEntries(
    tables.map(({ name }) => [name, db.prepare(`SELECT COUNT(*) count FROM "${name.replaceAll('"', '""')}"`).get().count]),
  );
}

function hasUniqueIndexOn(db, column) {
  for (const index of db.prepare('PRAGMA index_list("User")').all()) {
    if (!index.unique) continue;
    const columns = db.prepare(`PRAGMA index_info(${quoteString(index.name)})`).all();
    if (columns.length === 1 && columns[0].name === column) return true;
  }
  return false;
}

function findAvailableIndexName(db, preferred) {
  let name = preferred;
  for (let suffix = 2; db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(name); suffix++) {
    name = `${preferred}_${suffix}`;
  }
  return name;
}

function normalizeUsername(user, used) {
  const existing = typeof user.username === 'string' ? user.username.trim() : '';
  const usableExisting = existing.length > 0 && existing.length <= 64 && !/[\s\x00-\x1f\x7f]/u.test(existing);
  const base = (usableExisting
    ? existing
    : String(user.email ?? user.id)
      .split('@')[0]
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48)
  ).toLowerCase() || 'legacy-user';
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
  const emailRequiresRelax = columns.has('email') && columns.get('email').notnull === 1;
  const usernameRequiresRepair = !columns.has('username') || columns.get('username').notnull === 0;
  if (!emailRequiresRelax && !usernameRequiresRepair) {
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

// Keep the table in sync with prisma/schema.prisma while preserving unknown legacy columns and explicit indexes.
const baseColumns = [
  ['id', `${quoteIdentifier('id')} TEXT NOT NULL PRIMARY KEY`],
  ['username', `${quoteIdentifier('username')} TEXT NOT NULL`],
  ['passwordHash', `${quoteIdentifier('passwordHash')} TEXT NOT NULL`],
  ['role', `${quoteIdentifier('role')} TEXT NOT NULL DEFAULT 'user'`],
  ['setupTokenHash', `${quoteIdentifier('setupTokenHash')} TEXT`],
  ['setupTokenExpiresAt', `${quoteIdentifier('setupTokenExpiresAt')} DATETIME`],
  ['createdAt', `${quoteIdentifier('createdAt')} DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP`],
  ['updatedAt', `${quoteIdentifier('updatedAt')} DATETIME NOT NULL`],
];
const baseColumnNames = new Set(baseColumns.map(([name]) => name));

const db = new DatabaseSync(database);
let restoredIndexes = [];
try {
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    const currentColumns = readColumns(db);
    const indexDefinitions = db.prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'User' AND sql IS NOT NULL ORDER BY name",
    ).all();
    const users = db.prepare('SELECT * FROM "User" ORDER BY id').all();
    const used = new Set();
    for (const user of users) user.__username = normalizeUsername(user, used);

    const extraColumns = [...currentColumns.values()]
      .filter((column) => !baseColumnNames.has(column.name))
      .sort((left, right) => left.cid - right.cid)
      .map((column) => ({
        name: column.name,
        // Legacy email columns stay nullable; unknown columns keep their original constraints.
        definition: [
          quoteIdentifier(column.name),
          column.type || 'TEXT',
          column.name === 'email' || !column.notnull ? '' : 'NOT NULL',
          column.dflt_value == null ? '' : `DEFAULT ${column.dflt_value}`,
        ].filter(Boolean).join(' '),
      }));
    const targetColumns = [
      ...baseColumns.map(([name, definition]) => ({ name, definition })),
      ...extraColumns,
    ];
    const targetColumnNames = targetColumns.map(({ name }) => name);

    db.exec(`CREATE TABLE "__User_repaired" (${targetColumns.map(({ definition }) => definition).join(', ')})`);
    const insert = db.prepare(
      `INSERT INTO "__User_repaired" (${targetColumnNames.map(quoteIdentifier).join(', ')}) ` +
      `VALUES (${targetColumnNames.map(() => '?').join(', ')})`,
    );
    const now = new Date().toISOString();
    for (const user of users) {
      insert.run(...targetColumnNames.map((name) => {
        if (name === 'username') return user.__username;
        const current = currentColumns.has(name) ? user[name] : undefined;
        if (current !== undefined && current !== null) return current;
        if (name === 'role') return 'user';
        if (name === 'createdAt' || name === 'updatedAt') return now;
        return null;
      }));
    }

    db.exec('DROP TABLE "User"');
    db.exec('ALTER TABLE "__User_repaired" RENAME TO "User"');
    for (const index of indexDefinitions) {
      db.exec(index.sql);
      restoredIndexes.push(index.name);
    }
    for (const [column, preferredName] of [['username', 'User_username_key'], ['setupTokenHash', 'User_setupTokenHash_key']]) {
      if (hasUniqueIndexOn(db, column)) continue;
      const name = findAvailableIndexName(db, preferredName);
      db.exec(`CREATE UNIQUE INDEX ${quoteIdentifier(name)} ON "User"(${quoteIdentifier(column)})`);
      restoredIndexes.push(name);
    }

    const repairedColumns = readColumns(db);
    if (!repairedColumns.has('username') || repairedColumns.get('username').notnull !== 1) {
      throw new Error('Schema repair did not create a required username column');
    }
    if (repairedColumns.has('email') && repairedColumns.get('email').notnull === 1) {
      throw new Error('Schema repair did not relax the email column');
    }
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
  email: columns.has('email') ? 'nullable' : 'absent',
  username: 'required',
  indexes: restoredIndexes,
}));
