import {
  getActiveCompany,
  listTableColumns,
  listUserTables,
  type DbClient,
} from '../../../../database/src/index.ts';
import type { GroundedSchemaMetadata, GroundedTableSchema } from './types.ts';

/**
 * Introspects live database tables, columns, and row counts to ground AI retrieval
 * exclusively in verified database schema metadata and actual stored records.
 */
export async function getGroundedSchemaMetadata(db: DbClient): Promise<GroundedSchemaMetadata> {
  const company = await getActiveCompany(db);
  const tableNames = await listUserTables(db);

  const tables: GroundedTableSchema[] = [];
  for (const name of tableNames) {
    const safeIdent = `"${name.replace(/"/g, '""')}"`;
    const countRow = await db.queryOne<{ cnt: number }>(`SELECT COUNT(*) as cnt FROM ${safeIdent}`);
    const cols = await listTableColumns(db, name);
    tables.push({
      name,
      rowCount: Number(countRow?.cnt ?? 0),
      columns: cols.map((c) => ({ name: c.name, type: c.type, notnull: c.notNull })),
    });
  }

  return {
    grounded: true,
    databaseEngine: db.dialect === 'postgres' ? 'PostgreSQL' : 'SQLite WAL',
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
