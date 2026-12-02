import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  listTableColumns,
  SqliteDbClient,
  type DbClient,
  type SqlParam,
} from './dbClient.ts';
import { isPostgresConnectionString, openDatabase, resolveDatabasePath } from './index.ts';

/**
 * Dependency-ordered ERP tables migrated from local SQLite (`erp_atlas.db`) to PostgreSQL.
 * Order respects every foreign-key constraint so parent records always exist before children.
 */
export const POSTGRES_MIGRATION_TABLE_ORDER = [
  'roles',
  'companies',
  'users',
  'units',
  'godowns',
  'ledgers',
  'inventory_items',
  'stock_movements',
  'vouchers',
  'voucher_items',
  'tally_sync_logs',
  'tally_sync_records',
  'ai_audit_logs',
  'audit_bookings',
  'roi_assessments',
] as const;

export interface TableCopyStats {
  sourceRows: number;
  insertedRows: number;
  targetRowsAfter: number;
}

export interface MigrateToPostgresResult {
  sourcePath: string;
  tablesCopied: Record<string, TableCopyStats>;
}

/**
 * Safely copies all real ERP records from a local SQLite database file (opened read-only)
 * into a PostgreSQL database using `ON CONFLICT DO NOTHING` and resets SERIAL sequences.
 */
export async function migrateSqliteToPostgres(options?: {
  sourceSqlitePath?: string;
  targetPostgresUrl?: string;
  batchSize?: number;
}): Promise<MigrateToPostgresResult> {
  const sourcePath = resolveDatabasePath(options?.sourceSqlitePath);
  if (sourcePath === ':memory:' || !fs.existsSync(sourcePath)) {
    throw new Error(`Source SQLite database not found at: ${sourcePath}`);
  }

  const targetUrl = (options?.targetPostgresUrl ?? process.env.DATABASE_URL ?? '').trim();
  if (!isPostgresConnectionString(targetUrl)) {
    throw new Error(
      'Missing or invalid PostgreSQL connection string. Set DATABASE_URL (postgres:// or postgresql://) or pass --to.'
    );
  }

  const batchSize = Math.max(1, Math.min(250, Number(options?.batchSize ?? 100)));
  const rawSqlite = new DatabaseSync(sourcePath, { readOnly: true });
  const sqliteDb: DbClient = new SqliteDbClient(rawSqlite);
  const { db: pgDb } = await openDatabase(targetUrl);

  const tablesCopied: Record<string, TableCopyStats> = {};

  try {
    await pgDb.transaction(async (tx) => {
      for (const table of POSTGRES_MIGRATION_TABLE_ORDER) {
        const sqliteCols = await listTableColumns(sqliteDb, table);
        const pgCols = await listTableColumns(tx, table);

        if (sqliteCols.length === 0 || pgCols.length === 0) {
          tablesCopied[table] = { sourceRows: 0, insertedRows: 0, targetRowsAfter: 0 };
          continue;
        }

        const pgColSet = new Set(pgCols.map((c) => c.name));
        const sharedCols = sqliteCols.map((c) => c.name).filter((name) => pgColSet.has(name));
        const hasIdCol = sharedCols.includes('id');

        const orderClause = hasIdCol ? ' ORDER BY "id" ASC' : '';
        const selectSql = `SELECT ${sharedCols.map((c) => `"${c}"`).join(', ')} FROM "${table}"${orderClause}`;
        const rows = await sqliteDb.queryAll<Record<string, SqlParam>>(selectSql);

        let insertedRows = 0;
        if (rows.length > 0) {
          const colListSql = sharedCols.map((c) => `"${c}"`).join(', ');
          for (let offset = 0; offset < rows.length; offset += batchSize) {
            const chunk = rows.slice(offset, offset + batchSize);
            const params: SqlParam[] = [];
            const rowTuples = chunk.map((row) => {
              const placeholders = sharedCols.map((col) => {
                const rawVal = row[col];
                params.push(rawVal === undefined ? null : rawVal);
                return '?';
              });
              return `(${placeholders.join(', ')})`;
            });

            const insertSql = `INSERT INTO "${table}" (${colListSql}) VALUES ${rowTuples.join(', ')} ON CONFLICT DO NOTHING`;
            const res = await tx.execute(insertSql, params);
            insertedRows += res.changes;
          }
        }

        if (hasIdCol) {
          await tx.execute(
            `SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM "${table}"), 1), (SELECT MAX(id) FROM "${table}") IS NOT NULL)`
          );
        }

        const countRow = await tx.queryOne<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM "${table}"`);
        tablesCopied[table] = {
          sourceRows: rows.length,
          insertedRows,
          targetRowsAfter: Number(countRow?.cnt ?? 0),
        };
      }
    });

    return { sourcePath, tablesCopied };
  } finally {
    await pgDb.close();
    await sqliteDb.close();
  }
}

function parseCliArgs(argv: string[]) {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (key.startsWith('--') && i + 1 < argv.length) {
      args[key.slice(2)] = argv[i + 1];
      i++;
    }
  }
  return args;
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectEntry) {
  const args = parseCliArgs(process.argv.slice(2));
  migrateSqliteToPostgres({
    sourceSqlitePath: args.from,
    targetPostgresUrl: args.to,
    batchSize: args['batch-size'] ? Number(args['batch-size']) : undefined,
  })
    .then((result) => {
      console.log(`[PG Data Migration Complete] Source: ${result.sourcePath}`);
      for (const [table, stats] of Object.entries(result.tablesCopied)) {
        console.log(
          `  - ${table}: source=${stats.sourceRows}, inserted=${stats.insertedRows}, target_total=${stats.targetRowsAfter}`
        );
      }
    })
    .catch((err) => {
      console.error('[PG Data Migration Failed]', err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
