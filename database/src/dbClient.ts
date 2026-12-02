import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import pg, { type PoolClient } from 'pg';

const { Pool, types } = pg;
// Preserve numeric JS types for PostgreSQL COUNT(*)/SUM() int8 (OID 20) & numeric (OID 1700) to match SQLite
types.setTypeParser(types.builtins.INT8, (val: string) => Number(val));
types.setTypeParser(types.builtins.NUMERIC, (val: string) => Number(val));

export type DbDialect = 'sqlite' | 'postgres';
export type SqlParam = string | number | bigint | boolean | null | Buffer;

export interface ExecuteResult {
  changes: number;
  lastInsertId?: number;
}

export interface TableColumnInfo {
  name: string;
  type: string;
  notNull: boolean;
  isPrimaryKey: boolean;
}

export interface DbClient {
  readonly dialect: DbDialect;
  queryOne<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | undefined>;
  queryAll<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  execute(sql: string, params?: SqlParam[]): Promise<ExecuteResult>;
  insertReturningId(sql: string, params?: SqlParam[]): Promise<number>;
  execRaw(sql: string): Promise<void>;
  transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/**
 * Translates SQLite-style '?' positional parameters and `datetime('now')` calls into PostgreSQL SQL
 * without mutating quoted strings, double-quoted identifiers, or SQL comments.
 */
export function translateSqlForPostgres(sql: string): string {
  let out = '';
  let paramIdx = 1;
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    // Line comment
    if (ch === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      if (end === -1) {
        out += sql.slice(i);
        break;
      }
      out += sql.slice(i, end + 1);
      i = end + 1;
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end === -1) {
        out += sql.slice(i);
        break;
      }
      out += sql.slice(i, end + 2);
      i = end + 2;
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === "'" && sql[j + 1] === "'") {
          j += 2;
          continue;
        }
        if (sql[j] === "'") {
          j += 1;
          break;
        }
        j += 1;
      }
      out += sql.slice(i, j);
      i = j;
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      let j = i + 1;
      while (j < sql.length) {
        if (sql[j] === '"' && sql[j + 1] === '"') {
          j += 2;
          continue;
        }
        if (sql[j] === '"') {
          j += 1;
          break;
        }
        j += 1;
      }
      out += sql.slice(i, j);
      i = j;
      continue;
    }

    // Positional placeholder ?
    if (ch === '?') {
      out += `$${paramIdx++}`;
      i += 1;
      continue;
    }

    // Translate SQLite datetime('now') to canonical UTC string in Postgres
    if (sql.slice(i, i + 15).toLowerCase() === "datetime('now')") {
      out += "to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')";
      i += 15;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function toSqliteParams(params: SqlParam[] = []): SQLInputValue[] {
  return params.map((p) => {
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p as SQLInputValue;
  });
}

function toPgParams(params: SqlParam[] = []): unknown[] {
  return params.map((p) => {
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (typeof p === 'bigint') return Number(p);
    return p;
  });
}

export class SqliteDbClient implements DbClient {
  readonly dialect: DbDialect = 'sqlite';
  readonly rawDb: DatabaseSync;
  private txDepth = 0;

  constructor(rawDb: DatabaseSync) {
    this.rawDb = rawDb;
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | undefined> {
    return this.rawDb.prepare(sql).get(...toSqliteParams(params)) as unknown as T | undefined;
  }

  async queryAll<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    return this.rawDb.prepare(sql).all(...toSqliteParams(params)) as unknown as T[];
  }

  async execute(sql: string, params: SqlParam[] = []): Promise<ExecuteResult> {
    const res = this.rawDb.prepare(sql).run(...toSqliteParams(params));
    return {
      changes: Number(res.changes ?? 0),
      lastInsertId: res.lastInsertRowid !== undefined ? Number(res.lastInsertRowid) : undefined,
    };
  }

  async insertReturningId(sql: string, params: SqlParam[] = []): Promise<number> {
    const cleanSql = sql.replace(/\s+RETURNING\s+id\s*;?\s*$/i, '');
    const res = this.rawDb.prepare(cleanSql).run(...toSqliteParams(params));
    return Number(res.lastInsertRowid);
  }

  async execRaw(sql: string): Promise<void> {
    this.rawDb.exec(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const depth = this.txDepth;
    const spName = `sp_${depth}`;
    if (depth === 0) {
      this.rawDb.exec('BEGIN IMMEDIATE;');
    } else {
      this.rawDb.exec(`SAVEPOINT ${spName};`);
    }
    this.txDepth += 1;
    try {
      const result = await fn(this);
      if (depth === 0) {
        this.rawDb.exec('COMMIT;');
      } else {
        this.rawDb.exec(`RELEASE SAVEPOINT ${spName};`);
      }
      return result;
    } catch (err) {
      if (depth === 0) {
        this.rawDb.exec('ROLLBACK;');
      } else {
        this.rawDb.exec(`ROLLBACK TO SAVEPOINT ${spName}; RELEASE SAVEPOINT ${spName};`);
      }
      throw err;
    } finally {
      this.txDepth -= 1;
    }
  }

  async close(): Promise<void> {
    this.rawDb.close();
  }
}

class PgTxClient implements DbClient {
  readonly dialect: DbDialect = 'postgres';
  private readonly client: PoolClient;
  private txDepth = 1;

  constructor(client: PoolClient) {
    this.client = client;
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | undefined> {
    const res = await this.client.query(translateSqlForPostgres(sql), toPgParams(params));
    return res.rows[0] as T | undefined;
  }

  async queryAll<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    const res = await this.client.query(translateSqlForPostgres(sql), toPgParams(params));
    return res.rows as T[];
  }

  async execute(sql: string, params: SqlParam[] = []): Promise<ExecuteResult> {
    const res = await this.client.query(translateSqlForPostgres(sql), toPgParams(params));
    return { changes: Number(res.rowCount ?? 0) };
  }

  async insertReturningId(sql: string, params: SqlParam[] = []): Promise<number> {
    const pgSql = translateSqlForPostgres(sql).replace(/;\s*$/, '');
    const withReturning = /\bRETURNING\s+id\b/i.test(pgSql) ? pgSql : `${pgSql} RETURNING id`;
    const res = await this.client.query(withReturning, toPgParams(params));
    return Number((res.rows[0] as { id: number | string }).id);
  }

  async execRaw(sql: string): Promise<void> {
    await this.client.query(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const spName = `sp_${this.txDepth}`;
    this.txDepth += 1;
    await this.client.query(`SAVEPOINT ${spName}`);
    try {
      const result = await fn(this);
      await this.client.query(`RELEASE SAVEPOINT ${spName}`);
      return result;
    } catch (err) {
      await this.client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
      await this.client.query(`RELEASE SAVEPOINT ${spName}`);
      throw err;
    } finally {
      this.txDepth -= 1;
    }
  }

  async close(): Promise<void> {
    // Managed by outer pool transaction wrapper
  }
}

export class PgDbClient implements DbClient {
  readonly dialect: DbDialect = 'postgres';
  readonly pool: InstanceType<typeof Pool>;

  constructor(connectionString: string) {
    let useSsl = false;
    try {
      const parsed = new URL(connectionString);
      const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
      const host = parsed.hostname.toLowerCase();
      useSsl =
        sslMode !== 'disable' &&
        (sslMode === 'require' ||
          sslMode === 'verify-ca' ||
          sslMode === 'verify-full' ||
          (host !== 'localhost' && host !== '127.0.0.1'));
    } catch {
      useSsl = connectionString.includes('sslmode=require');
    }

    this.pool = new Pool({
      connectionString,
      max: Math.max(2, Number(process.env.PG_POOL_MAX || 10)),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
      ssl: useSsl
        ? { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED === 'false' ? false : true }
        : undefined,
    });
  }

  async queryOne<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T | undefined> {
    const res = await this.pool.query(translateSqlForPostgres(sql), toPgParams(params));
    return res.rows[0] as T | undefined;
  }

  async queryAll<T = Record<string, unknown>>(sql: string, params: SqlParam[] = []): Promise<T[]> {
    const res = await this.pool.query(translateSqlForPostgres(sql), toPgParams(params));
    return res.rows as T[];
  }

  async execute(sql: string, params: SqlParam[] = []): Promise<ExecuteResult> {
    const res = await this.pool.query(translateSqlForPostgres(sql), toPgParams(params));
    return { changes: Number(res.rowCount ?? 0) };
  }

  async insertReturningId(sql: string, params: SqlParam[] = []): Promise<number> {
    const pgSql = translateSqlForPostgres(sql).replace(/;\s*$/, '');
    const withReturning = /\bRETURNING\s+id\b/i.test(pgSql) ? pgSql : `${pgSql} RETURNING id`;
    const res = await this.pool.query(withReturning, toPgParams(params));
    return Number((res.rows[0] as { id: number | string }).id);
  }

  async execRaw(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async transaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    const tx = new PgTxClient(client);
    try {
      await client.query('BEGIN');
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export async function listUserTables(db: DbClient): Promise<string[]> {
  if (db.dialect === 'postgres') {
    const rows = await db.queryAll<{ table_name: string }>(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name ASC"
    );
    return rows.map((r) => r.table_name);
  }
  const rows = await db.queryAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC"
  );
  return rows.map((r) => r.name);
}

export async function listTableColumns(db: DbClient, tableName: string): Promise<TableColumnInfo[]> {
  if (!/^[a-zA-Z0-9_]+$/.test(tableName)) {
    throw new Error(`Unsafe table identifier: ${tableName}`);
  }
  if (db.dialect === 'postgres') {
    const rows = await db.queryAll<{
      column_name: string;
      data_type: string;
      is_nullable: string;
      is_pk: number;
    }>(
      `SELECT
         c.column_name,
         c.data_type,
         c.is_nullable,
         CASE WHEN EXISTS (
           SELECT 1 FROM information_schema.table_constraints tc
           JOIN information_schema.key_column_usage kcu
             ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
           WHERE tc.constraint_type = 'PRIMARY KEY'
             AND tc.table_schema = 'public'
             AND tc.table_name = c.table_name
             AND kcu.column_name = c.column_name
         ) THEN 1 ELSE 0 END AS is_pk
       FROM information_schema.columns c
       WHERE c.table_schema = 'public' AND c.table_name = ?
       ORDER BY c.ordinal_position ASC`,
      [tableName]
    );
    return rows.map((r) => ({
      name: r.column_name,
      type: r.data_type.toUpperCase(),
      notNull: r.is_nullable === 'NO',
      isPrimaryKey: r.is_pk === 1,
    }));
  }

  const rows = await db.queryAll<{ name: string; type: string; notnull: number; pk: number }>(
    `PRAGMA table_info(${tableName})`
  );
  return rows.map((r) => ({
    name: r.name,
    type: r.type,
    notNull: r.notnull === 1,
    isPrimaryKey: r.pk > 0,
  }));
}
