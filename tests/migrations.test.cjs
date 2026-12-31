const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');

const migrations = path.resolve(__dirname, '../apps/server/prisma/migrations');
const directories = fs.readdirSync(migrations).filter(name => fs.existsSync(path.join(migrations, name, 'migration.sql'))).sort();
const sql = name => fs.readFileSync(path.join(migrations, name, 'migration.sql'), 'utf8');
// Everything from this migration on is the reader schema; earlier ones are the legacy cloud schema.
assert.ok(directories.includes('20261023000000_sync_reader_schema'), 'reader schema migration is missing');
const readerSchema = directories.slice(directories.indexOf('20261023000000_sync_reader_schema'));
const legacySchema = directories.slice(0, directories.length - readerSchema.length);
const runReaderSchema = async db => { for (const name of readerSchema) await db.exec(sql(name)); };

async function legacyDatabase() {
  const db = new PGlite();
  for (const directory of legacySchema) await db.exec(sql(directory));
  await db.exec(`
    INSERT INTO "User" (id, name, email, password, "updatedAt") VALUES ('u', 'Reader', 'reader@example.test', 'hash', now());
    INSERT INTO "File" (id, "userId", "fileName", "fileUrl", "fileSize", "fileType", "updatedAt")
      VALUES ('f', 'u', 'Book.pdf', 'https://storage.googleapis.com/b/book.pdf', '1 KB', 'application/pdf', now());
    INSERT INTO "Bookmark" (id, "userId", "fileId", progress, total, cfi, "updatedAt")
      VALUES ('b', 'u', 'f', 45, 200, 'saved-cfi', '2026-01-01');
  `);
  return db;
}

test('all migrations upgrade legacy records without losing bookmark data', async () => {
  const db = await legacyDatabase();
  try {
    await runReaderSchema(db);
    const { rows: [bookmark] } = await db.query('SELECT * FROM "Bookmark"');
    assert.equal(bookmark.fileUrl, 'https://storage.googleapis.com/b/book.pdf');
    assert.equal(bookmark.fileName, 'Book.pdf');
    assert.equal(bookmark.progress, 45);
    assert.equal(bookmark.totalPages, 200);
    assert.equal(bookmark.cfi, 'saved-cfi');
    assert.equal(bookmark.lastRead.getTime(), bookmark.updatedAt.getTime());
    assert.equal(bookmark.createdAt.getTime(), bookmark.updatedAt.getTime());
    assert.equal(bookmark.version, 0);
    assert.equal('total' in bookmark, false);
    await db.exec(`INSERT INTO "User" (id, name, email, "providerId", "updatedAt") VALUES ('google', 'Google', 'google@example.test', 'provider', now());`);
    await db.exec(`INSERT INTO "File" (id, "userId", "fileName", source, "localId", "fileSize", "fileType", "updatedAt") VALUES ('local', 'u', 'Local.txt', 'LOCAL', '/books/local.txt', '1 B', 'text/plain', now());`);
    await db.exec(`DELETE FROM "File" WHERE id = 'f';`);
    assert.equal((await db.query('SELECT "fileId" FROM "Bookmark"')).rows[0].fileId, null);
    await assert.rejects(db.exec(`INSERT INTO "Bookmark" (id, "userId", "fileUrl", "updatedAt") VALUES ('duplicate', 'u', 'https://storage.googleapis.com/b/book.pdf', now());`), /unique/i);
    // A schema updated manually can safely run the additive migration again.
    await runReaderSchema(db);
    assert.equal((await db.query('SELECT count(*)::int AS count FROM "Bookmark"')).rows[0].count, 1);
    // New files default to a local source, not the retired cloud one.
    await db.exec(`INSERT INTO "File" (id, "userId", "fileName", "fileSize", "fileType", "updatedAt") VALUES ('default-source', 'u', 'Default.txt', '1 B', 'text/plain', now());`);
    assert.equal((await db.query(`SELECT source FROM "File" WHERE id = 'default-source'`)).rows[0].source, 'LOCAL');
  } finally { await db.close(); }
});

test('duplicate local file rows are merged without losing the bookmark', async () => {
  const db = await legacyDatabase();
  try {
    await db.exec(`
      INSERT INTO "File" (id, "userId", "fileName", "fileUrl", "fileSize", "fileType", "updatedAt")
        VALUES ('duplicate-file', 'u', 'Another.pdf', 'https://storage.googleapis.com/b/book.pdf', '1 KB', 'application/pdf', now());
      UPDATE "Bookmark" SET "fileId" = 'duplicate-file' WHERE id = 'b';
    `);
    await runReaderSchema(db);
    const files = await db.query('SELECT id FROM "File" WHERE "userId" = \'u\' ORDER BY id');
    assert.deepEqual(files.rows.map(row => row.id), ['f']);
    const bookmarks = await db.query('SELECT "fileId", progress FROM "Bookmark"');
    assert.equal(bookmarks.rows.length, 1);
    assert.equal(bookmarks.rows[0].fileId, 'f');
    assert.equal(bookmarks.rows[0].progress, 45);
    await assert.rejects(db.exec(`
      INSERT INTO "File" (id, "userId", "fileName", "fileUrl", "fileSize", "fileType", "updatedAt")
        VALUES ('duplicate-again', 'u', 'Again.pdf', 'https://storage.googleapis.com/b/book.pdf', '1 KB', 'application/pdf', now());
    `), /unique/i);
  } finally { await db.close(); }
});

test('ambiguous legacy bookmarks abort the entire migration without discarding data', async () => {
  const db = await legacyDatabase();
  try {
    await db.exec(`
      INSERT INTO "File" (id, "userId", "fileName", "fileUrl", "fileSize", "fileType", "updatedAt")
        VALUES ('duplicate-file', 'u', 'Another.pdf', 'https://storage.googleapis.com/b/book.pdf', '1 KB', 'application/pdf', now());
      INSERT INTO "Bookmark" (id, "userId", "fileId", progress, "updatedAt") VALUES ('duplicate-bookmark', 'u', 'duplicate-file', 60, now());
    `);
    await assert.rejects(runReaderSchema(db), /duplicate userId\/fileUrl/);
    await db.exec('ROLLBACK;');
    assert.equal((await db.query('SELECT count(*)::int AS count FROM "Bookmark"')).rows[0].count, 2);
    const columns = await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'User' AND column_name = 'authProvider'`);
    assert.equal(columns.rows.length, 0);
  } finally { await db.close(); }
});
