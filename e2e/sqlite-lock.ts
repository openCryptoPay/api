import { Database } from 'bun:sqlite';

/**
 * Hold a write lock on a SQLite file for a given time, as a second connection would.
 * Usage: bun e2e/sqlite-lock.ts <file> <milliseconds>. Prints `locked` once the lock is held.
 */
const filename = process.argv[2];
const holdMs = Number(process.argv[3]);
if (filename === undefined || !Number.isInteger(holdMs) || holdMs <= 0) {
  process.stderr.write('usage: bun e2e/sqlite-lock.ts <file> <milliseconds>\n');
  process.exit(1);
}

const db = new Database(filename);
db.exec('PRAGMA busy_timeout = 5000');
db.exec('BEGIN IMMEDIATE');
process.stdout.write('locked\n');
setTimeout(() => {
  db.exec('ROLLBACK');
  db.close();
}, holdMs);
