import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations, type MigrationResult } from './migrator.ts';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DATABASE_ROOT = path.resolve(MODULE_DIR, '..');
const DEFAULT_DB_PATH = path.join(DATABASE_ROOT, 'data', 'erp_atlas.db');

export interface DatabaseHandle {
  db: DatabaseSync;
  dbPath: string;
  migrations: MigrationResult;
}

export * from './migrator.ts';
export * from './gst.ts';
export * from './repositories.ts';
export * from './syncRepository.ts';
export * from './ingest.ts';
export * from './xlsxReader.ts';
export * from './xlsxIngest.ts';

/**
 * Resolves the target SQLite file path from environment or default workspace path.
 */
export function resolveDatabasePath(explicitPath?: string): string {
  const configured = explicitPath ?? process.env.DATABASE_PATH;
  if (!configured || !configured.trim()) {
    return DEFAULT_DB_PATH;
  }
  if (configured === ':memory:') {
    return ':memory:';
  }
  return path.isAbsolute(configured) ? configured : path.resolve(process.cwd(), configured);
}

/**
 * Opens a SQLite connection, enables foreign keys & WAL mode, and runs pending migrations.
 */
export function openDatabase(explicitPath?: string): DatabaseHandle {
  const dbPath = resolveDatabasePath(explicitPath);
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(dbPath);
  const migrations = runMigrations(db);
  return { db, dbPath, migrations };
}

let sharedHandle: DatabaseHandle | null = null;

/**
 * Returns the lazily-initialized shared SQLite connection for the backend API.
 */
export function getDatabase(): DatabaseSync {
  if (!sharedHandle) {
    sharedHandle = openDatabase();
  }
  return sharedHandle.db;
}

/**
 * Returns the active database file path.
 */
export function getActiveDatabasePath(): string {
  if (!sharedHandle) {
    sharedHandle = openDatabase();
  }
  return sharedHandle.dbPath;
}

/**
 * Closes the shared database handle.
 */
export function closeDatabase(): void {
  if (sharedHandle) {
    sharedHandle.db.close();
    sharedHandle = null;
  }
}
