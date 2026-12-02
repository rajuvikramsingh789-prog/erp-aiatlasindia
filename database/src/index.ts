import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { PgDbClient, SqliteDbClient, type DbClient, type DbDialect } from './dbClient.ts';
import { runMigrations, type MigrationResult } from './migrator.ts';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DATABASE_ROOT = path.resolve(MODULE_DIR, '..');
const DEFAULT_DB_PATH = path.join(DATABASE_ROOT, 'data', 'erp_atlas.db');

export interface DatabaseHandle {
  db: DbClient;
  dialect: DbDialect;
  dbPath: string;
  migrations: MigrationResult;
}

export * from './dbClient.ts';
export * from './migrator.ts';
export * from './gst.ts';
export * from './repositories.ts';
export * from './syncRepository.ts';
export * from './ingest.ts';
export * from './xlsxReader.ts';
export * from './xlsxIngest.ts';

export function isPostgresConnectionString(value?: string): boolean {
  const trimmed = (value || '').trim().toLowerCase();
  return trimmed.startsWith('postgres://') || trimmed.startsWith('postgresql://');
}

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
 * Opens either PostgreSQL (when target/DATABASE_URL is a postgres:// URL) or SQLite (node:sqlite),
 * configures foreign keys / pool, and runs pending migrations.
 */
export async function openDatabase(explicitTarget?: string): Promise<DatabaseHandle> {
  const explicit = explicitTarget?.trim();
  const envPostgresUrl = process.env.DATABASE_URL?.trim();

  if (isPostgresConnectionString(explicit)) {
    const db = new PgDbClient(explicit!);
    const migrations = await runMigrations(db);
    return { db, dialect: 'postgres', dbPath: 'postgresql', migrations };
  }

  if (!explicit && isPostgresConnectionString(envPostgresUrl)) {
    const db = new PgDbClient(envPostgresUrl!);
    const migrations = await runMigrations(db);
    return { db, dialect: 'postgres', dbPath: 'postgresql', migrations };
  }

  const dbPath = resolveDatabasePath(explicit);
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const rawDb = new DatabaseSync(dbPath);
  const db = new SqliteDbClient(rawDb);
  const migrations = await runMigrations(db);
  return { db, dialect: 'sqlite', dbPath, migrations };
}

let sharedHandlePromise: Promise<DatabaseHandle> | null = null;

/**
 * Returns the lazily-initialized shared database client for the backend API.
 */
export async function getDatabase(): Promise<DbClient> {
  if (!sharedHandlePromise) {
    sharedHandlePromise = openDatabase();
  }
  const handle = await sharedHandlePromise;
  return handle.db;
}

/**
 * Returns the active database path or dialect identifier.
 */
export async function getActiveDatabasePath(): Promise<string> {
  if (!sharedHandlePromise) {
    sharedHandlePromise = openDatabase();
  }
  const handle = await sharedHandlePromise;
  return handle.dbPath;
}

/**
 * Closes the shared database handle.
 */
export async function closeDatabase(): Promise<void> {
  if (sharedHandlePromise) {
    const handle = await sharedHandlePromise;
    await handle.db.close();
    sharedHandlePromise = null;
  }
}
