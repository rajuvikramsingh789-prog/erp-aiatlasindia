-- PostgreSQL Migration 004: Units master, idempotent Tally GUID/sync status tracking, and sync records log

CREATE TABLE IF NOT EXISTS units (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  symbol TEXT NOT NULL,
  formal_name TEXT NOT NULL DEFAULT '',
  decimal_places INTEGER NOT NULL DEFAULT 0,
  tally_guid TEXT NOT NULL DEFAULT '',
  tally_alter_id TEXT NOT NULL DEFAULT '',
  sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'synced', 'conflict', 'failed')),
  sync_error TEXT NOT NULL DEFAULT '',
  last_synced_at TEXT,
  created_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  UNIQUE (company_id, symbol)
);

ALTER TABLE ledgers ADD COLUMN IF NOT EXISTS sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'synced', 'conflict', 'failed'));
ALTER TABLE ledgers ADD COLUMN IF NOT EXISTS tally_alter_id TEXT NOT NULL DEFAULT '';
ALTER TABLE ledgers ADD COLUMN IF NOT EXISTS sync_error TEXT NOT NULL DEFAULT '';
ALTER TABLE ledgers ADD COLUMN IF NOT EXISTS last_synced_at TEXT;

ALTER TABLE godowns ADD COLUMN IF NOT EXISTS sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'synced', 'conflict', 'failed'));
ALTER TABLE godowns ADD COLUMN IF NOT EXISTS tally_alter_id TEXT NOT NULL DEFAULT '';
ALTER TABLE godowns ADD COLUMN IF NOT EXISTS sync_error TEXT NOT NULL DEFAULT '';
ALTER TABLE godowns ADD COLUMN IF NOT EXISTS last_synced_at TEXT;

ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'synced', 'conflict', 'failed'));
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS tally_alter_id TEXT NOT NULL DEFAULT '';
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS sync_error TEXT NOT NULL DEFAULT '';
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS last_synced_at TEXT;

ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending', 'synced', 'conflict', 'failed'));
ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS tally_alter_id TEXT NOT NULL DEFAULT '';
ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS sync_error TEXT NOT NULL DEFAULT '';
ALTER TABLE vouchers ADD COLUMN IF NOT EXISTS last_synced_at TEXT;

CREATE TABLE IF NOT EXISTS tally_sync_records (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  sync_log_id INTEGER REFERENCES tally_sync_logs(id) ON DELETE SET NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('unit', 'godown', 'ledger', 'stock_item', 'voucher')),
  local_entity_id INTEGER,
  entity_key TEXT NOT NULL,
  tally_guid TEXT NOT NULL DEFAULT '',
  tally_voucher_number TEXT NOT NULL DEFAULT '',
  tally_alter_id TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL CHECK (direction IN ('PULL_FROM_TALLY', 'PUSH_TO_TALLY')),
  sync_status TEXT NOT NULL CHECK (sync_status IN ('pending', 'synced', 'conflict', 'failed')),
  payload_hash TEXT NOT NULL DEFAULT '',
  error_message TEXT NOT NULL DEFAULT '',
  synced_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  UNIQUE (company_id, entity_type, entity_key)
);

CREATE INDEX IF NOT EXISTS idx_units_company ON units(company_id);
CREATE INDEX IF NOT EXISTS idx_vouchers_sync_status ON vouchers(company_id, sync_status);
CREATE INDEX IF NOT EXISTS idx_tally_sync_records_status ON tally_sync_records(company_id, sync_status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tally_sync_records_guid ON tally_sync_records(tally_guid);
