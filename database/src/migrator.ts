import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.resolve(MODULE_DIR, '..', 'migrations');

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

interface AppliedMigrationRow {
  version: string;
  checksum: string;
}

/**
 * Runs all pending SQL migrations in database/migrations/ sequentially inside transactions.
 */
export function runMigrations(db: DatabaseSync, migrationsDir = MIGRATIONS_DIR): MigrationResult {
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      version TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const appliedRows = db
    .prepare('SELECT version, checksum FROM schema_migrations')
    .all() as unknown as AppliedMigrationRow[];
  const appliedMap = new Map(appliedRows.map((r) => [r.version, r.checksum]));

  const applied: string[] = [];
  const skipped: string[] = [];

  const insertMigration = db.prepare(
    'INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)'
  );

  for (const filename of files) {
    const version = filename.split('_')[0];
    const fullPath = path.join(migrationsDir, filename);
    const sql = fs.readFileSync(fullPath, 'utf-8');
    const checksum = crypto.createHash('sha256').update(sql).digest('hex');

    const existingChecksum = appliedMap.get(version);
    if (existingChecksum) {
      if (existingChecksum !== checksum) {
        throw new Error(
          `Migration checksum mismatch for ${filename}. Expected ${existingChecksum}, got ${checksum}.`
        );
      }
      skipped.push(filename);
      continue;
    }

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(sql);
      insertMigration.run(version, filename, checksum);
      db.exec('COMMIT;');
      applied.push(filename);
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }

  return { applied, skipped };
}
