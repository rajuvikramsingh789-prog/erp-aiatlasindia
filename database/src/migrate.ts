import { closeDatabase, openDatabase } from './index.ts';

const handle = openDatabase();
console.log('[Database] Migrations checked:', {
  dbPath: handle.dbPath,
  applied: handle.migrations.applied,
  alreadyApplied: handle.migrations.skipped,
});
handle.db.close();
closeDatabase();
