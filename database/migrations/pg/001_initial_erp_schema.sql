-- PostgreSQL Migration 001: Core ERP, Tally Ledger, Inventory, Godown, Voucher & Audit Schema

-- 1. RBAC Roles (System constants only)
CREATE TABLE IF NOT EXISTS roles (
  id SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL CHECK (name IN ('Admin', 'Accountant', 'Inventory Manager')),
  description TEXT NOT NULL DEFAULT '',
  permissions_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

INSERT INTO roles (name, description, permissions_json) VALUES
  ('Admin', 'Full organization, user, Tally sync, financial, and inventory administration', '["*"]'),
  ('Accountant', 'Ledgers, GST reconciliation, vouchers, financial copilot, and Tally sync', '["ledgers:*","vouchers:*","gst:*","copilot:read","tally:sync"]'),
  ('Inventory Manager', 'Inventory items, godowns, stock movements, and reorder forecasting', '["inventory:*","godowns:*","stock_movements:*","vouchers:stock_journal"]')
ON CONFLICT (name) DO NOTHING;

-- 2. Companies
CREATE TABLE IF NOT EXISTS companies (
  id SERIAL PRIMARY KEY,
  company_code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  gstin TEXT NOT NULL DEFAULT '',
  pan TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  state_name TEXT NOT NULL DEFAULT '',
  state_code TEXT NOT NULL DEFAULT '',
  financial_year_start TEXT NOT NULL DEFAULT '',
  books_beginning_from TEXT NOT NULL DEFAULT '',
  bank_name TEXT NOT NULL DEFAULT '',
  bank_account_no TEXT NOT NULL DEFAULT '',
  bank_ifsc TEXT NOT NULL DEFAULT '',
  upi_id TEXT NOT NULL DEFAULT '',
  tally_company_guid TEXT NOT NULL DEFAULT '',
  tally_version TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

-- 3. Users
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

-- 4. Ledgers
CREATE TABLE IF NOT EXISTS ledgers (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  ledger_name TEXT NOT NULL,
  ledger_group TEXT NOT NULL CHECK (
    ledger_group IN (
      'Sundry Debtors',
      'Sundry Creditors',
      'Sales',
      'Purchase',
      'Tax/GST',
      'Cash/Bank'
    )
  ),
  gstin TEXT NOT NULL DEFAULT '',
  state_name TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  contact_person TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  credit_limit DOUBLE PRECISION NOT NULL DEFAULT 0,
  credit_days INTEGER NOT NULL DEFAULT 30,
  opening_balance DOUBLE PRECISION NOT NULL DEFAULT 0,
  opening_balance_type TEXT NOT NULL DEFAULT 'Dr' CHECK (opening_balance_type IN ('Dr', 'Cr')),
  current_balance DOUBLE PRECISION NOT NULL DEFAULT 0,
  overdue_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  oldest_bill_ref TEXT NOT NULL DEFAULT '',
  oldest_bill_date TEXT NOT NULL DEFAULT '',
  days_overdue INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Active',
  tally_guid TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  UNIQUE (company_id, ledger_name)
);

-- 5. Godowns
CREATE TABLE IF NOT EXISTS godowns (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  godown_code TEXT NOT NULL,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  state_name TEXT NOT NULL DEFAULT '',
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  tally_guid TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  UNIQUE (company_id, godown_code),
  UNIQUE (company_id, name)
);

-- 6. Inventory Items
CREATE TABLE IF NOT EXISTS inventory_items (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  item_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'General',
  hsn_sac TEXT NOT NULL DEFAULT '',
  uom TEXT NOT NULL DEFAULT 'PCS',
  tax_rate DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  unit_cost DOUBLE PRECISION NOT NULL DEFAULT 0,
  selling_price DOUBLE PRECISION NOT NULL DEFAULT 0,
  reorder_level INTEGER NOT NULL DEFAULT 0,
  safety_stock INTEGER NOT NULL DEFAULT 0,
  lead_time_days INTEGER NOT NULL DEFAULT 7,
  opening_stock DOUBLE PRECISION NOT NULL DEFAULT 0,
  current_stock DOUBLE PRECISION NOT NULL DEFAULT 0,
  monthly_velocity DOUBLE PRECISION NOT NULL DEFAULT 0,
  primary_godown_id INTEGER REFERENCES godowns(id) ON DELETE SET NULL,
  storage_bin TEXT NOT NULL DEFAULT '',
  q3_revenue DOUBLE PRECISION NOT NULL DEFAULT 0,
  q4_revenue DOUBLE PRECISION NOT NULL DEFAULT 0,
  q3_cogs DOUBLE PRECISION NOT NULL DEFAULT 0,
  q4_cogs DOUBLE PRECISION NOT NULL DEFAULT 0,
  q3_units DOUBLE PRECISION NOT NULL DEFAULT 0,
  q4_units DOUBLE PRECISION NOT NULL DEFAULT 0,
  tally_guid TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  UNIQUE (company_id, sku)
);

-- 7. Stock Movements
CREATE TABLE IF NOT EXISTS stock_movements (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES inventory_items(id) ON DELETE CASCADE,
  movement_type TEXT NOT NULL CHECK (movement_type IN ('IN', 'OUT', 'TRANSFER', 'ADJUSTMENT')),
  quantity DOUBLE PRECISION NOT NULL,
  unit_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  source_godown_id INTEGER REFERENCES godowns(id) ON DELETE SET NULL,
  destination_godown_id INTEGER REFERENCES godowns(id) ON DELETE SET NULL,
  reference_type TEXT NOT NULL DEFAULT '',
  reference_id TEXT NOT NULL DEFAULT '',
  narration TEXT NOT NULL DEFAULT '',
  moved_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL
);

-- 8. Vouchers
CREATE TABLE IF NOT EXISTS vouchers (
  id SERIAL PRIMARY KEY,
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  voucher_type TEXT NOT NULL CHECK (
    voucher_type IN ('Sales', 'Purchase', 'Payment', 'Receipt', 'Stock Journal')
  ),
  voucher_number TEXT NOT NULL,
  voucher_date TEXT NOT NULL,
  reference_number TEXT NOT NULL DEFAULT '',
  party_ledger_id INTEGER REFERENCES ledgers(id) ON DELETE SET NULL,
  party_name TEXT NOT NULL DEFAULT '',
  party_gstin TEXT NOT NULL DEFAULT '',
  place_of_supply TEXT NOT NULL DEFAULT '',
  tax_regime TEXT NOT NULL DEFAULT 'CGST_SGST' CHECK (
    tax_regime IN ('CGST_SGST', 'IGST', 'EXEMPT', 'NONE')
  ),
  taxable_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  cgst_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  sgst_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  igst_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  total_tax_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  round_off DOUBLE PRECISION NOT NULL DEFAULT 0,
  grand_total DOUBLE PRECISION NOT NULL DEFAULT 0,
  payment_terms TEXT NOT NULL DEFAULT '',
  narration TEXT NOT NULL DEFAULT '',
  gstr2b_status TEXT NOT NULL DEFAULT 'Pending',
  gstr2b_action TEXT NOT NULL DEFAULT '',
  tally_voucher_guid TEXT NOT NULL DEFAULT '',
  tally_sync_status TEXT NOT NULL DEFAULT 'Pending' CHECK (
    tally_sync_status IN ('Pending', 'Synced', 'Failed')
  ),
  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  updated_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  UNIQUE (company_id, voucher_type, voucher_number)
);

-- 9. Voucher Items
CREATE TABLE IF NOT EXISTS voucher_items (
  id SERIAL PRIMARY KEY,
  voucher_id INTEGER NOT NULL REFERENCES vouchers(id) ON DELETE CASCADE,
  line_no INTEGER NOT NULL DEFAULT 1,
  item_id INTEGER REFERENCES inventory_items(id) ON DELETE SET NULL,
  ledger_id INTEGER REFERENCES ledgers(id) ON DELETE SET NULL,
  godown_id INTEGER REFERENCES godowns(id) ON DELETE SET NULL,
  description TEXT NOT NULL,
  sku TEXT NOT NULL DEFAULT '',
  hsn_sac TEXT NOT NULL DEFAULT '',
  quantity DOUBLE PRECISION NOT NULL DEFAULT 0,
  uom TEXT NOT NULL DEFAULT 'PCS',
  rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  discount_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  taxable_value DOUBLE PRECISION NOT NULL DEFAULT 0,
  gst_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  cgst_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  cgst_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  sgst_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  sgst_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  igst_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  igst_amount DOUBLE PRECISION NOT NULL DEFAULT 0,
  line_total DOUBLE PRECISION NOT NULL DEFAULT 0
);

-- 10. Tally Sync Logs
CREATE TABLE IF NOT EXISTS tally_sync_logs (
  id SERIAL PRIMARY KEY,
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  sync_direction TEXT NOT NULL CHECK (
    sync_direction IN ('IMPORT_FROM_TALLY', 'EXPORT_TO_TALLY', 'FILE_INGEST')
  ),
  entity_type TEXT NOT NULL,
  source_format TEXT NOT NULL DEFAULT 'XML',
  source_ref TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('STARTED', 'SUCCESS', 'PARTIAL', 'FAILED')),
  records_processed INTEGER NOT NULL DEFAULT 0,
  records_failed INTEGER NOT NULL DEFAULT 0,
  error_message TEXT NOT NULL DEFAULT '',
  payload_summary TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS'),
  completed_at TEXT
);

-- 11. AI Audit Logs
CREATE TABLE IF NOT EXISTS ai_audit_logs (
  id SERIAL PRIMARY KEY,
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  module TEXT NOT NULL,
  action TEXT NOT NULL,
  prompt_or_input TEXT NOT NULL DEFAULT '',
  output_summary TEXT NOT NULL DEFAULT '',
  referenced_entity_type TEXT NOT NULL DEFAULT '',
  referenced_entity_id TEXT NOT NULL DEFAULT '',
  execution_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'OK',
  created_at TEXT NOT NULL DEFAULT to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')
);

CREATE INDEX IF NOT EXISTS idx_users_company ON users(company_id);
CREATE INDEX IF NOT EXISTS idx_ledgers_company_group ON ledgers(company_id, ledger_group);
CREATE INDEX IF NOT EXISTS idx_ledgers_gstin ON ledgers(gstin);
CREATE INDEX IF NOT EXISTS idx_godowns_company ON godowns(company_id);
CREATE INDEX IF NOT EXISTS idx_inventory_company_sku ON inventory_items(company_id, sku);
CREATE INDEX IF NOT EXISTS idx_stock_movements_item_time ON stock_movements(item_id, moved_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_ref ON stock_movements(reference_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_vouchers_company_type_date ON vouchers(company_id, voucher_type, voucher_date DESC);
CREATE INDEX IF NOT EXISTS idx_voucher_items_voucher ON voucher_items(voucher_id);
CREATE INDEX IF NOT EXISTS idx_tally_sync_logs_company ON tally_sync_logs(company_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_audit_logs_company ON ai_audit_logs(company_id, created_at DESC);
