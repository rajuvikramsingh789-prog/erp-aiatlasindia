import { closeDatabase, openDatabase } from './index.ts';

const handle = await openDatabase();
console.log('[Database] Migrations checked:', {
  dialect: handle.dialect,
  target: handle.dialect === 'postgres' ? 'DATABASE_URL (PostgreSQL)' : handle.dbPath,
  applied: handle.migrations.applied,
  alreadyApplied: handle.migrations.skipped,
});
await handle.db.close();
await closeDatabase();
