import type { DatabaseSync } from 'node:sqlite';
import { getActiveCompany } from '../../../../database/src/index.ts';
import type { GroundedSchemaMetadata, GroundedTableSchema } from './types.ts';

/**
 * Introspects live SQLite tables, columns, and row counts to ground AI retrieval
 * exclusively in verified database schema metadata and actual stored records.
 */
export function getGroundedSchemaMetadata(db: DatabaseSync): GroundedSchemaMetadata {
  const company = getActiveCompany(db);
  const tableRows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC")
    .all() as Array<{ name: string }>;

  const tables: GroundedTableSchema[] = tableRows.map(({ name }) => {
    const safeIdent = `"${name.replace(/"/g, '""')}"`;
    const rowCount = (db.prepare(`SELECT COUNT(*) as cnt FROM ${safeIdent}`).get() as { cnt: number }).cnt;
    const colRows = db.prepare(`PRAGMA table_info(${safeIdent})`).all() as Array<{
      name: string;
      type: string;
      notnull: number;
    }>;
    return {
      name,
      rowCount,
      columns: colRows.map((c) => ({ name: c.name, type: c.type, notnull: c.notnull === 1 })),
    };
  });

  return {
    grounded: true,
    databaseEngine: 'SQLite WAL',
    activeCompany: company
      ? {
          id: company.id,
          companyCode: company.company_code,
          name: company.name,
          gstin: company.gstin,
          stateCode: company.state_code,
        }
      : null,
    tables,
  };
}
