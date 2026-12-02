import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DbClient } from './dbClient.ts';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.resolve(MODULE_DIR, '..', 'migrations');
export const PG_MIGRATIONS_DIR = path.resolve(MODULE_DIR, '..', 'migrations', 'pg');

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

interface AppliedMigrationRow {
  version: string;
  checksum: string;
}

/**
 * Runs all pending SQL migrations sequentially inside transactions for SQLite or PostgreSQL.
 */
export async function runMigrations(db: DbClient, migrationsDir?: string): Promise<MigrationResult> {
  const targetDir = migrationsDir ?? (db.dialect === 'postgres' ? PG_MIGRATIONS_DIR : MIGRATIONS_DIR);

  if (db.dialect === 'postgres') {
    await db.execRaw(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id SERIAL PRIMARY KEY,
        version TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        checksum TEXT NOT NULL,
        applied_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
      );
    `);
  } else {
    await db.execRaw(`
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
  }

  const files = fs
    .readdirSync(targetDir)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const appliedRows = await db.queryAll<AppliedMigrationRow>(
    'SELECT version, checksum FROM schema_migrations'
  );
  const appliedMap = new Map(appliedRows.map((r) => [r.version, r.checksum]));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const filename of files) {
    const version = filename.split('_')[0];
    const fullPath = path.join(targetDir, filename);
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

    await db.transaction(async (tx) => {
      await tx.execRaw(sql);
      await tx.execute(
        'INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)',
        [version, filename, checksum]
      );
    });
    applied.push(filename);
  }

  return { applied, skipped };
}
