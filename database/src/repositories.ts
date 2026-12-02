import type { DatabaseSync } from 'node:sqlite';
import { calculateVoucherGst, resolveIndianGstRegime, type TaxRegime, type VoucherItemInput } from './gst.ts';

export type RoleName = 'Admin' | 'Accountant' | 'Inventory Manager';
export type LedgerGroup =
  | 'Sundry Debtors'
  | 'Sundry Creditors'
  | 'Sales'
  | 'Purchase'
  | 'Tax/GST'
  | 'Cash/Bank';
export type MovementType = 'IN' | 'OUT' | 'TRANSFER' | 'ADJUSTMENT';
export type VoucherType = 'Sales' | 'Purchase' | 'Payment' | 'Receipt' | 'Stock Journal';

export interface CompanyInput {
  companyCode?: string;
  name: string;
  gstin?: string;
  pan?: string;
  address?: string;
  city?: string;
  stateName?: string;
  stateCode?: string;
  financialYearStart?: string;
  booksBeginningFrom?: string;
  bankName?: string;
  bankAccountNo?: string;
  bankIfsc?: string;
  upiId?: string;
  tallyCompanyGuid?: string;
  tallyVersion?: string;
  allowNegativeStock?: boolean;
}

export interface CompanyRow {
  id: number;
  company_code: string;
  name: string;
  gstin: string;
  pan: string;
  address: string;
  city: string;
  state_name: string;
  state_code: string;
  financial_year_start: string;
  books_beginning_from: string;
  bank_name: string;
  bank_account_no: string;
  bank_ifsc: string;
  upi_id: string;
  tally_company_guid: string;
  tally_version: string;
  allow_negative_stock: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export function slugifyCode(value: string, fallback = 'DEFAULT'): string {
  const clean = value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || fallback;
}

export function getActiveCompany(db: DatabaseSync): CompanyRow | null {
  const row = db
    .prepare('SELECT * FROM companies WHERE is_active = 1 ORDER BY id ASC LIMIT 1')
    .get() as unknown as CompanyRow | undefined;
  return row ?? null;
}

export function getCompanyByCode(db: DatabaseSync, companyCode: string): CompanyRow | null {
  const row = db
    .prepare('SELECT * FROM companies WHERE company_code = ? LIMIT 1')
    .get(slugifyCode(companyCode)) as unknown as CompanyRow | undefined;
  return row ?? null;
}

export function upsertCompany(db: DatabaseSync, input: CompanyInput): CompanyRow {
  if (!input.name?.trim()) {
    throw new Error('Company name is required');
  }
  const gstin = (input.gstin || '').trim().toUpperCase();
  const companyCode = slugifyCode(input.companyCode || input.name);
  const pan = (input.pan || (gstin.length >= 12 ? gstin.slice(2, 12) : '')).trim().toUpperCase();
  const stateCode = (input.stateCode || (gstin.length >= 2 ? gstin.slice(0, 2) : '')).trim();

  db.prepare(`
    INSERT INTO companies (
      company_code, name, gstin, pan, address, city, state_name, state_code,
      financial_year_start, books_beginning_from, bank_name, bank_account_no,
      bank_ifsc, upi_id, tally_company_guid, tally_version, allow_negative_stock, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(company_code) DO UPDATE SET
      name = excluded.name,
      gstin = CASE WHEN excluded.gstin != '' THEN excluded.gstin ELSE companies.gstin END,
      pan = CASE WHEN excluded.pan != '' THEN excluded.pan ELSE companies.pan END,
      address = CASE WHEN excluded.address != '' THEN excluded.address ELSE companies.address END,
      city = CASE WHEN excluded.city != '' THEN excluded.city ELSE companies.city END,
      state_name = CASE WHEN excluded.state_name != '' THEN excluded.state_name ELSE companies.state_name END,
      state_code = CASE WHEN excluded.state_code != '' THEN excluded.state_code ELSE companies.state_code END,
      financial_year_start = CASE WHEN excluded.financial_year_start != '' THEN excluded.financial_year_start ELSE companies.financial_year_start END,
      books_beginning_from = CASE WHEN excluded.books_beginning_from != '' THEN excluded.books_beginning_from ELSE companies.books_beginning_from END,
      bank_name = CASE WHEN excluded.bank_name != '' THEN excluded.bank_name ELSE companies.bank_name END,
      bank_account_no = CASE WHEN excluded.bank_account_no != '' THEN excluded.bank_account_no ELSE companies.bank_account_no END,
      bank_ifsc = CASE WHEN excluded.bank_ifsc != '' THEN excluded.bank_ifsc ELSE companies.bank_ifsc END,
      upi_id = CASE WHEN excluded.upi_id != '' THEN excluded.upi_id ELSE companies.upi_id END,
      tally_company_guid = CASE WHEN excluded.tally_company_guid != '' THEN excluded.tally_company_guid ELSE companies.tally_company_guid END,
      tally_version = CASE WHEN excluded.tally_version != '' THEN excluded.tally_version ELSE companies.tally_version END,
      allow_negative_stock = COALESCE(?, companies.allow_negative_stock),
      updated_at = datetime('now')
  `).run(
    companyCode,
    input.name.trim(),
    gstin,
    pan,
    (input.address || '').trim(),
    (input.city || '').trim(),
    (input.stateName || '').trim(),
    stateCode,
    (input.financialYearStart || '').trim(),
    (input.booksBeginningFrom || '').trim(),
    (input.bankName || '').trim(),
    (input.bankAccountNo || '').trim(),
    (input.bankIfsc || '').trim().toUpperCase(),
    (input.upiId || '').trim(),
    (input.tallyCompanyGuid || '').trim(),
    (input.tallyVersion || '').trim(),
    input.allowNegativeStock ? 1 : 0,
    input.allowNegativeStock === undefined ? null : input.allowNegativeStock ? 1 : 0
  );

  return getCompanyByCode(db, companyCode)!;
}

export function setActiveCompany(db: DatabaseSync, companyId: number): CompanyRow {
  const existing = db.prepare('SELECT id FROM companies WHERE id = ?').get(companyId) as
    | { id: number }
    | undefined;
  if (!existing) {
    throw new Error(`Company not found for id: ${companyId}`);
  }
  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare('UPDATE companies SET is_active = 0').run();
    db.prepare("UPDATE companies SET is_active = 1, updated_at = datetime('now') WHERE id = ?").run(companyId);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  return db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId) as unknown as CompanyRow;
}

export function updateCompanyById(
  db: DatabaseSync,
  companyId: number,
  input: Partial<CompanyInput>
): CompanyRow {
  const existing = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId) as
    | CompanyRow
    | undefined;
  if (!existing) {
    throw new Error(`Company not found for id: ${companyId}`);
  }
  const gstin = input.gstin !== undefined ? input.gstin.trim().toUpperCase() : existing.gstin;
  const pan = input.pan !== undefined ? input.pan.trim().toUpperCase() : gstin.length >= 12 ? gstin.slice(2, 12) : existing.pan;
  const stateCode = input.stateCode !== undefined ? input.stateCode.trim() : gstin.length >= 2 ? gstin.slice(0, 2) : existing.state_code;

  db.prepare(`
    UPDATE companies SET
      name = ?,
      gstin = ?,
      pan = ?,
      address = ?,
      city = ?,
      state_name = ?,
      state_code = ?,
      bank_name = ?,
      bank_account_no = ?,
      bank_ifsc = ?,
      upi_id = ?,
      tally_version = ?,
      allow_negative_stock = ?,
      updated_at = datetime('now')
    WHERE id = ?
  `).run(
    input.name?.trim() || existing.name,
    gstin,
    pan,
    input.address !== undefined ? input.address.trim() : existing.address,
    input.city !== undefined ? input.city.trim() : existing.city,
    input.stateName !== undefined ? input.stateName.trim() : existing.state_name,
    stateCode,
    input.bankName !== undefined ? input.bankName.trim() : existing.bank_name,
    input.bankAccountNo !== undefined ? input.bankAccountNo.trim() : existing.bank_account_no,
    input.bankIfsc !== undefined ? input.bankIfsc.trim().toUpperCase() : existing.bank_ifsc,
    input.upiId !== undefined ? input.upiId.trim() : existing.upi_id,
    input.tallyVersion !== undefined ? input.tallyVersion.trim() : existing.tally_version,
    input.allowNegativeStock !== undefined ? (input.allowNegativeStock ? 1 : 0) : existing.allow_negative_stock,
    companyId
  );

  return db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId) as unknown as CompanyRow;
}

export interface UserInput {
  companyId: number;
  roleName: RoleName;
  fullName: string;
  email: string;
  phone?: string;
  passwordHash?: string;
}

export function upsertUser(db: DatabaseSync, input: UserInput) {
  const role = db.prepare('SELECT id FROM roles WHERE name = ?').get(input.roleName) as
    | { id: number }
    | undefined;
  if (!role) {
    throw new Error(`Invalid role: ${input.roleName}`);
  }
  const email = input.email.trim().toLowerCase();
  db.prepare(`
    INSERT INTO users (company_id, role_id, full_name, email, phone, password_hash, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(email) DO UPDATE SET
      company_id = excluded.company_id,
      role_id = excluded.role_id,
      full_name = excluded.full_name,
      phone = excluded.phone,
      password_hash = CASE
        WHEN excluded.password_hash != '' THEN excluded.password_hash
        ELSE users.password_hash
      END,
      updated_at = datetime('now')
  `).run(
    input.companyId,
    role.id,
    input.fullName.trim(),
    email,
    (input.phone || '').trim(),
    input.passwordHash || ''
  );

  return db
    .prepare(
      `SELECT u.id, u.company_id, u.role_id, u.full_name, u.email, u.phone, u.is_active, u.created_at, u.updated_at, r.name as role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.email = ?`
    )
    .get(email);
}

export interface LedgerInput {
  companyId: number;
  ledgerName: string;
  ledgerGroup: LedgerGroup;
  gstin?: string;
  stateName?: string;
  city?: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  creditLimit?: number;
  creditDays?: number;
  openingBalance?: number;
  openingBalanceType?: 'Dr' | 'Cr';
  currentBalance?: number;
  overdueAmount?: number;
  oldestBillRef?: string;
  oldestBillDate?: string;
  daysOverdue?: number;
  status?: string;
  tallyGuid?: string;
}

export function upsertLedger(db: DatabaseSync, input: LedgerInput): { id: number } {
  const ledgerName = input.ledgerName.trim();
  if (!ledgerName) throw new Error('ledgerName is required');

  db.prepare(`
    INSERT INTO ledgers (
      company_id, ledger_name, ledger_group, gstin, state_name, city,
      contact_person, phone, email, credit_limit, credit_days,
      opening_balance, opening_balance_type, current_balance, overdue_amount,
      oldest_bill_ref, oldest_bill_date, days_overdue, status, tally_guid, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(company_id, ledger_name) DO UPDATE SET
      ledger_group = excluded.ledger_group,
      gstin = CASE WHEN excluded.gstin != '' THEN excluded.gstin ELSE ledgers.gstin END,
      state_name = CASE WHEN excluded.state_name != '' THEN excluded.state_name ELSE ledgers.state_name END,
      city = CASE WHEN excluded.city != '' THEN excluded.city ELSE ledgers.city END,
      contact_person = CASE WHEN excluded.contact_person != '' THEN excluded.contact_person ELSE ledgers.contact_person END,
      phone = CASE WHEN excluded.phone != '' THEN excluded.phone ELSE ledgers.phone END,
      email = CASE WHEN excluded.email != '' THEN excluded.email ELSE ledgers.email END,
      credit_limit = excluded.credit_limit,
      credit_days = excluded.credit_days,
      opening_balance = excluded.opening_balance,
      opening_balance_type = excluded.opening_balance_type,
      current_balance = excluded.current_balance,
      overdue_amount = excluded.overdue_amount,
      oldest_bill_ref = CASE WHEN excluded.oldest_bill_ref != '' THEN excluded.oldest_bill_ref ELSE ledgers.oldest_bill_ref END,
      oldest_bill_date = CASE WHEN excluded.oldest_bill_date != '' THEN excluded.oldest_bill_date ELSE ledgers.oldest_bill_date END,
      days_overdue = excluded.days_overdue,
      status = excluded.status,
      tally_guid = CASE WHEN excluded.tally_guid != '' THEN excluded.tally_guid ELSE ledgers.tally_guid END,
      updated_at = datetime('now')
  `).run(
    input.companyId,
    ledgerName,
    input.ledgerGroup,
    (input.gstin || '').trim().toUpperCase(),
    (input.stateName || '').trim(),
    (input.city || '').trim(),
    (input.contactPerson || '').trim(),
    (input.phone || '').trim(),
    (input.email || '').trim().toLowerCase(),
    Number(input.creditLimit || 0),
    Number(input.creditDays ?? 30),
    Number(input.openingBalance || 0),
    input.openingBalanceType || 'Dr',
    Number(input.currentBalance ?? input.openingBalance ?? 0),
    Number(input.overdueAmount || 0),
    (input.oldestBillRef || '').trim(),
    (input.oldestBillDate || '').trim(),
    Number(input.daysOverdue || 0),
    (input.status || 'Active').trim(),
    (input.tallyGuid || '').trim()
  );

  return db
    .prepare('SELECT id FROM ledgers WHERE company_id = ? AND ledger_name = ?')
    .get(input.companyId, ledgerName) as { id: number };
}

export interface GodownInput {
  companyId: number;
  godownCode?: string;
  name: string;
  address?: string;
  city?: string;
  stateName?: string;
  isPrimary?: boolean;
  tallyGuid?: string;
}

export function upsertGodown(db: DatabaseSync, input: GodownInput): { id: number } {
  const name = input.name.trim();
  if (!name) throw new Error('Godown name is required');
  const godownCode = slugifyCode(input.godownCode || name, 'MAIN');

  db.prepare(`
    INSERT INTO godowns (company_id, godown_code, name, address, city, state_name, is_primary, tally_guid)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id, name) DO UPDATE SET
      address = CASE WHEN excluded.address != '' THEN excluded.address ELSE godowns.address END,
      city = CASE WHEN excluded.city != '' THEN excluded.city ELSE godowns.city END,
      state_name = CASE WHEN excluded.state_name != '' THEN excluded.state_name ELSE godowns.state_name END,
      is_primary = excluded.is_primary,
      tally_guid = CASE WHEN excluded.tally_guid != '' THEN excluded.tally_guid ELSE godowns.tally_guid END
  `).run(
    input.companyId,
    godownCode,
    name,
    (input.address || '').trim(),
    (input.city || '').trim(),
    (input.stateName || '').trim(),
    input.isPrimary ? 1 : 0,
    (input.tallyGuid || '').trim()
  );

  return db
    .prepare('SELECT id FROM godowns WHERE company_id = ? AND name = ?')
    .get(input.companyId, name) as { id: number };
}

export interface InventoryItemInput {
  companyId: number;
  sku: string;
  itemName: string;
  category?: string;
  hsnSac?: string;
  uom?: string;
  taxRate?: number;
  unitCost?: number;
  sellingPrice?: number;
  reorderLevel?: number;
  safetyStock?: number;
  leadTimeDays?: number;
  openingStock?: number;
  currentStock?: number;
  monthlyVelocity?: number;
  godownName?: string;
  storageBin?: string;
  q3Revenue?: number;
  q4Revenue?: number;
  q3Cogs?: number;
  q4Cogs?: number;
  q3Units?: number;
  q4Units?: number;
  tallyGuid?: string;
}

export function upsertInventoryItem(db: DatabaseSync, input: InventoryItemInput): { id: number } {
  const sku = input.sku.trim().toUpperCase();
  const itemName = input.itemName.trim();
  if (!sku || !itemName) throw new Error('sku and itemName are required');

  const taxRate = Number(input.taxRate ?? 0);
  if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
    throw new Error(`Invalid taxRate (${input.taxRate}) for SKU ${sku}: expected 0..100`);
  }

  let godownId: number | null = null;
  if (input.godownName?.trim()) {
    godownId = upsertGodown(db, {
      companyId: input.companyId,
      name: input.godownName.trim(),
    }).id;
  }

  const existing = db
    .prepare('SELECT id, opening_stock FROM inventory_items WHERE company_id = ? AND sku = ?')
    .get(input.companyId, sku) as { id: number; opening_stock: number } | undefined;

  const openingStock = Number(
    input.openingStock ?? input.currentStock ?? existing?.opening_stock ?? 0
  );
  const hasExplicitCurrentStock = input.currentStock !== undefined;
  const initialCurrentStock = Number(input.currentStock ?? openingStock);

  db.prepare(`
    INSERT INTO inventory_items (
      company_id, sku, item_name, category, hsn_sac, uom, tax_rate,
      unit_cost, selling_price, reorder_level, safety_stock, lead_time_days,
      opening_stock, current_stock, monthly_velocity, primary_godown_id, storage_bin,
      q3_revenue, q4_revenue, q3_cogs, q4_cogs, q3_units, q4_units, tally_guid, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(company_id, sku) DO UPDATE SET
      item_name = excluded.item_name,
      category = excluded.category,
      hsn_sac = CASE WHEN excluded.hsn_sac != '' THEN excluded.hsn_sac ELSE inventory_items.hsn_sac END,
      uom = excluded.uom,
      tax_rate = excluded.tax_rate,
      unit_cost = excluded.unit_cost,
      selling_price = excluded.selling_price,
      reorder_level = excluded.reorder_level,
      safety_stock = excluded.safety_stock,
      lead_time_days = excluded.lead_time_days,
      opening_stock = excluded.opening_stock,
      current_stock = excluded.current_stock,
      monthly_velocity = excluded.monthly_velocity,
      primary_godown_id = COALESCE(excluded.primary_godown_id, inventory_items.primary_godown_id),
      storage_bin = CASE WHEN excluded.storage_bin != '' THEN excluded.storage_bin ELSE inventory_items.storage_bin END,
      q3_revenue = excluded.q3_revenue,
      q4_revenue = excluded.q4_revenue,
      q3_cogs = excluded.q3_cogs,
      q4_cogs = excluded.q4_cogs,
      q3_units = excluded.q3_units,
      q4_units = excluded.q4_units,
      tally_guid = CASE WHEN excluded.tally_guid != '' THEN excluded.tally_guid ELSE inventory_items.tally_guid END,
      updated_at = datetime('now')
  `).run(
    input.companyId,
    sku,
    itemName,
    (input.category || 'General').trim(),
    (input.hsnSac || '').trim(),
    (input.uom || 'PCS').trim().toUpperCase(),
    taxRate,
    Number(input.unitCost || 0),
    Number(input.sellingPrice || 0),
    Number(input.reorderLevel || 0),
    Number(input.safetyStock || 0),
    Number(input.leadTimeDays ?? 7),
    openingStock,
    initialCurrentStock,
    Number(input.monthlyVelocity || 0),
    godownId,
    (input.storageBin || '').trim(),
    Number(input.q3Revenue || 0),
    Number(input.q4Revenue || 0),
    Number(input.q3Cogs || 0),
    Number(input.q4Cogs || 0),
    Number(input.q3Units || 0),
    Number(input.q4Units || 0),
    (input.tallyGuid || '').trim()
  );

  const saved = db
    .prepare('SELECT id FROM inventory_items WHERE company_id = ? AND sku = ?')
    .get(input.companyId, sku) as { id: number };

  if (existing && !hasExplicitCurrentStock) {
    recalculateItemStockFromMovements(db, input.companyId, saved.id);
  }

  return saved;
}

export interface StockLedgerBalanceSummary {
  itemId: number;
  sku: string;
  openingStock: number;
  totalIn: number;
  totalOut: number;
  totalAdjustment: number;
  transferVolume: number;
  reconciledStock: number;
}

export function computeStockLedgerBalance(db: DatabaseSync, itemId: number): StockLedgerBalanceSummary | null {
  const item = db
    .prepare('SELECT id, sku, opening_stock FROM inventory_items WHERE id = ?')
    .get(itemId) as { id: number; sku: string; opening_stock: number } | undefined;
  if (!item) return null;

  const agg = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN movement_type = 'IN' THEN quantity ELSE 0 END), 0) as total_in,
        COALESCE(SUM(CASE WHEN movement_type = 'OUT' THEN quantity ELSE 0 END), 0) as total_out,
        COALESCE(SUM(CASE WHEN movement_type = 'ADJUSTMENT' THEN quantity ELSE 0 END), 0) as total_adj,
        COALESCE(SUM(CASE WHEN movement_type = 'TRANSFER' THEN quantity ELSE 0 END), 0) as transfer_vol
      FROM stock_movements
      WHERE item_id = ?
    `)
    .get(itemId) as {
    total_in: number;
    total_out: number;
    total_adj: number;
    transfer_vol: number;
  };

  const reconciledStock =
    Math.round(
      (Number(item.opening_stock) +
        Number(agg.total_in) -
        Number(agg.total_out) +
        Number(agg.total_adj) +
        Number.EPSILON) *
        1000
    ) / 1000;

  return {
    itemId: item.id,
    sku: item.sku,
    openingStock: Number(item.opening_stock),
    totalIn: Number(agg.total_in),
    totalOut: Number(agg.total_out),
    totalAdjustment: Number(agg.total_adj),
    transferVolume: Number(agg.transfer_vol),
    reconciledStock,
  };
}

export function recalculateItemStockFromMovements(
  db: DatabaseSync,
  companyId: number,
  itemId: number,
  options?: { allowNegativeStock?: boolean }
): number {
  const balance = computeStockLedgerBalance(db, itemId);
  if (!balance) {
    throw new Error(`Inventory item not found: ${itemId}`);
  }

  const companyPolicy = db
    .prepare('SELECT allow_negative_stock FROM companies WHERE id = ?')
    .get(companyId) as { allow_negative_stock: number } | undefined;
  const negativeAllowed =
    options?.allowNegativeStock === true ||
    (options?.allowNegativeStock === undefined && companyPolicy?.allow_negative_stock === 1);

  if (balance.reconciledStock < 0 && !negativeAllowed) {
    throw new Error(
      `Insufficient stock for ${balance.sku}: opening (${balance.openingStock}) + IN (${balance.totalIn}) - OUT (${balance.totalOut}) + ADJ (${balance.totalAdjustment}) = ${balance.reconciledStock} (negative stock disallowed by policy)`
    );
  }

  db.prepare(`UPDATE inventory_items SET current_stock = ?, updated_at = datetime('now') WHERE id = ?`).run(
    balance.reconciledStock,
    itemId
  );
  return balance.reconciledStock;
}

export interface StockMovementInput {
  companyId: number;
  sku: string;
  movementType: MovementType;
  quantity: number;
  unitRate?: number;
  sourceGodownName?: string;
  destinationGodownName?: string;
  referenceType?: string;
  referenceId?: string;
  narration?: string;
  movedAt?: string;
  createdByUserId?: number;
  allowNegativeStock?: boolean;
}

export function recordStockMovement(
  db: DatabaseSync,
  input: StockMovementInput
): { movementId: number; newStock: number } {
  const sku = input.sku.trim().toUpperCase();
  const item = db
    .prepare('SELECT id, current_stock FROM inventory_items WHERE company_id = ? AND sku = ?')
    .get(input.companyId, sku) as { id: number; current_stock: number } | undefined;

  if (!item) {
    throw new Error(`Inventory item not found for SKU: ${sku}`);
  }

  const qty = Number(input.quantity);
  if (!Number.isFinite(qty) || qty === 0) {
    throw new Error('Stock movement quantity must be non-zero');
  }
  if (input.movementType !== 'ADJUSTMENT' && qty < 0) {
    throw new Error(`Quantity for movement type ${input.movementType} must be positive`);
  }

  const companyPolicy = db
    .prepare('SELECT allow_negative_stock FROM companies WHERE id = ?')
    .get(input.companyId) as { allow_negative_stock: number } | undefined;
  const negativeAllowed =
    input.allowNegativeStock === true || (input.allowNegativeStock === undefined && companyPolicy?.allow_negative_stock === 1);

  const sourceGodownId = input.sourceGodownName?.trim()
    ? upsertGodown(db, { companyId: input.companyId, name: input.sourceGodownName.trim() }).id
    : null;
  const destinationGodownId = input.destinationGodownName?.trim()
    ? upsertGodown(db, { companyId: input.companyId, name: input.destinationGodownName.trim() }).id
    : null;

  let stockDelta = 0;
  if (input.movementType === 'IN') stockDelta = qty;
  else if (input.movementType === 'OUT') stockDelta = -qty;
  else if (input.movementType === 'ADJUSTMENT') stockDelta = qty;
  // TRANSFER moves stock between godowns without altering company-wide total stock

  const newStock = item.current_stock + stockDelta;
  if (newStock < 0 && !negativeAllowed) {
    throw new Error(
      `Insufficient stock for ${sku}: available ${item.current_stock}, attempted delta ${stockDelta} (negative stock disallowed by policy)`
    );
  }

  const movedAt = input.movedAt?.trim() || new Date().toISOString();
  const insertResult = db
    .prepare(`
      INSERT INTO stock_movements (
        company_id, item_id, movement_type, quantity, unit_rate,
        source_godown_id, destination_godown_id, reference_type, reference_id,
        narration, moved_at, created_by_user_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      input.companyId,
      item.id,
      input.movementType,
      qty,
      Number(input.unitRate || 0),
      sourceGodownId,
      destinationGodownId,
      (input.referenceType || 'MANUAL').trim(),
      (input.referenceId || '').trim(),
      (input.narration || '').trim(),
      movedAt,
      input.createdByUserId ?? null
    );

  if (stockDelta !== 0) {
    db.prepare(`UPDATE inventory_items SET current_stock = ?, updated_at = datetime('now') WHERE id = ?`).run(
      newStock,
      item.id
    );
  }

  return { movementId: Number(insertResult.lastInsertRowid), newStock };
}

export interface VoucherInput {
  companyId: number;
  voucherType: VoucherType;
  voucherNumber: string;
  voucherDate: string;
  referenceNumber?: string;
  partyName?: string;
  partyGstin?: string;
  placeOfSupply?: string;
  taxRegime?: TaxRegime;
  roundOff?: number;
  paymentTerms?: string;
  narration?: string;
  gstr2bStatus?: string;
  gstr2bAction?: string;
  tallyVoucherGuid?: string;
  tallySyncStatus?: 'Pending' | 'Synced' | 'Failed';
  createdByUserId?: number;
  items?: VoucherItemInput[];
  taxableAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  grandTotal?: number;
}

export function upsertVoucherWithItems(
  db: DatabaseSync,
  input: VoucherInput
): { voucherId: number; grandTotal: number; totalTaxAmount: number } {
  const voucherNumber = input.voucherNumber.trim();
  if (!voucherNumber || !input.voucherDate?.trim()) {
    throw new Error('voucherNumber and voucherDate are required');
  }

  const companyRow = db
    .prepare('SELECT state_code, state_name, gstin FROM companies WHERE id = ?')
    .get(input.companyId) as { state_code: string; state_name: string; gstin: string } | undefined;

  const taxRegime: TaxRegime =
    input.voucherType === 'Payment' || input.voucherType === 'Receipt' || input.voucherType === 'Stock Journal'
      ? input.taxRegime || 'NONE'
      : resolveIndianGstRegime({
          companyStateOrGstin: companyRow?.state_code || companyRow?.gstin || companyRow?.state_name,
          partyStateOrGstin: input.partyGstin || input.placeOfSupply,
          explicitRegime: input.taxRegime,
          igstAmountHint: input.igstAmount,
        });

  const items = input.items || [];
  const computed =
    items.length > 0
      ? calculateVoucherGst(items, taxRegime, Number(input.roundOff || 0))
      : {
          items: [],
          taxableAmount: Number(input.taxableAmount || 0),
          cgstAmount: Number(input.cgstAmount || 0),
          sgstAmount: Number(input.sgstAmount || 0),
          igstAmount: Number(input.igstAmount || 0),
          totalTaxAmount:
            Number(input.cgstAmount || 0) + Number(input.sgstAmount || 0) + Number(input.igstAmount || 0),
          grandTotal:
            input.grandTotal !== undefined
              ? Number(input.grandTotal)
              : Number(input.taxableAmount || 0) +
                Number(input.cgstAmount || 0) +
                Number(input.sgstAmount || 0) +
                Number(input.igstAmount || 0) +
                Number(input.roundOff || 0),
        };

  let partyLedgerId: number | null = null;
  if (input.partyName?.trim()) {
    const existingLedger = db
      .prepare('SELECT id FROM ledgers WHERE company_id = ? AND ledger_name = ?')
      .get(input.companyId, input.partyName.trim()) as { id: number } | undefined;
    if (existingLedger) {
      partyLedgerId = existingLedger.id;
    } else if (input.voucherType === 'Purchase' || input.voucherType === 'Sales') {
      partyLedgerId = upsertLedger(db, {
        companyId: input.companyId,
        ledgerName: input.partyName.trim(),
        ledgerGroup: input.voucherType === 'Purchase' ? 'Sundry Creditors' : 'Sundry Debtors',
        gstin: input.partyGstin,
      }).id;
    }
  }

  db.prepare(`
    INSERT INTO vouchers (
      company_id, voucher_type, voucher_number, voucher_date, reference_number,
      party_ledger_id, party_name, party_gstin, place_of_supply, tax_regime,
      taxable_amount, cgst_amount, sgst_amount, igst_amount, total_tax_amount,
      round_off, grand_total, payment_terms, narration, gstr2b_status, gstr2b_action,
      tally_voucher_guid, tally_sync_status, created_by_user_id, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(company_id, voucher_type, voucher_number) DO UPDATE SET
      voucher_date = excluded.voucher_date,
      reference_number = excluded.reference_number,
      party_ledger_id = COALESCE(excluded.party_ledger_id, vouchers.party_ledger_id),
      party_name = excluded.party_name,
      party_gstin = excluded.party_gstin,
      place_of_supply = excluded.place_of_supply,
      tax_regime = excluded.tax_regime,
      taxable_amount = excluded.taxable_amount,
      cgst_amount = excluded.cgst_amount,
      sgst_amount = excluded.sgst_amount,
      igst_amount = excluded.igst_amount,
      total_tax_amount = excluded.total_tax_amount,
      round_off = excluded.round_off,
      grand_total = excluded.grand_total,
      payment_terms = excluded.payment_terms,
      narration = excluded.narration,
      gstr2b_status = excluded.gstr2b_status,
      gstr2b_action = excluded.gstr2b_action,
      tally_voucher_guid = CASE WHEN excluded.tally_voucher_guid != '' THEN excluded.tally_voucher_guid ELSE vouchers.tally_voucher_guid END,
      tally_sync_status = excluded.tally_sync_status,
      updated_at = datetime('now')
  `).run(
    input.companyId,
    input.voucherType,
    voucherNumber,
    input.voucherDate.trim(),
    (input.referenceNumber || '').trim(),
    partyLedgerId,
    (input.partyName || '').trim(),
    (input.partyGstin || '').trim().toUpperCase(),
    (input.placeOfSupply || '').trim(),
    taxRegime,
    computed.taxableAmount,
    computed.cgstAmount,
    computed.sgstAmount,
    computed.igstAmount,
    computed.totalTaxAmount,
    Number(input.roundOff || 0),
    computed.grandTotal,
    (input.paymentTerms || '').trim(),
    (input.narration || '').trim(),
    (input.gstr2bStatus || 'Pending').trim(),
    (input.gstr2bAction || '').trim(),
    (input.tallyVoucherGuid || '').trim(),
    input.tallySyncStatus || 'Pending',
    input.createdByUserId ?? null
  );

  const voucherRow = db
    .prepare('SELECT id FROM vouchers WHERE company_id = ? AND voucher_type = ? AND voucher_number = ?')
    .get(input.companyId, input.voucherType, voucherNumber) as { id: number };

  if (computed.items.length > 0) {
    db.prepare('DELETE FROM voucher_items WHERE voucher_id = ?').run(voucherRow.id);

    const insertItem = db.prepare(`
      INSERT INTO voucher_items (
        voucher_id, line_no, item_id, ledger_id, godown_id, description, sku, hsn_sac,
        quantity, uom, rate, discount_amount, taxable_value, gst_rate,
        cgst_rate, cgst_amount, sgst_rate, sgst_amount, igst_rate, igst_amount, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const item of computed.items) {
      const invRow = item.sku
        ? (db
            .prepare('SELECT id FROM inventory_items WHERE company_id = ? AND sku = ?')
            .get(input.companyId, item.sku) as { id: number } | undefined)
        : undefined;
      const godownRow = item.godownName
        ? (db
            .prepare('SELECT id FROM godowns WHERE company_id = ? AND name = ?')
            .get(input.companyId, item.godownName) as { id: number } | undefined)
        : undefined;
      const ledgerRow = item.ledgerName
        ? (db
            .prepare('SELECT id FROM ledgers WHERE company_id = ? AND ledger_name = ?')
            .get(input.companyId, item.ledgerName) as { id: number } | undefined)
        : undefined;

      insertItem.run(
        voucherRow.id,
        item.lineNo,
        invRow?.id ?? null,
        ledgerRow?.id ?? null,
        godownRow?.id ?? null,
        item.description,
        item.sku,
        item.hsnSac,
        item.quantity,
        item.uom,
        item.rate,
        item.discountAmount,
        item.taxableValue,
        item.gstRate,
        item.cgstRate,
        item.cgstAmount,
        item.sgstRate,
        item.sgstAmount,
        item.igstRate,
        item.igstAmount,
        item.lineTotal
      );
    }
  }

  return {
    voucherId: voucherRow.id,
    grandTotal: computed.grandTotal,
    totalTaxAmount: computed.totalTaxAmount,
  };
}

export interface VoucherPostingItemInput extends VoucherItemInput {
  movementType?: MovementType;
  sourceGodownName?: string;
  destinationGodownName?: string;
}

export interface VoucherPostingInput extends Omit<VoucherInput, 'items'> {
  items?: VoucherPostingItemInput[];
  allowNegativeStock?: boolean;
}

export interface VoucherPostingResult {
  voucherId: number;
  voucherType: VoucherType;
  voucherNumber: string;
  taxableAmount: number;
  totalTaxAmount: number;
  grandTotal: number;
  stockMovements: Array<{ sku: string; movementId: number; movementType: MovementType; newStock: number }>;
  partyLedgerId: number | null;
  newPartyBalance: number | null;
  auditLogId: number;
}

/**
 * Posts a Sales, Purchase, Stock Journal, Payment, or Receipt voucher inside a single
 * atomic SQLite transaction, updating voucher_items, stock_movements, inventory_items,
 * ledgers.current_balance, and ai_audit_logs. Rolls back completely on policy violation.
 */
export function postVoucherTransaction(
  db: DatabaseSync,
  input: VoucherPostingInput
): VoucherPostingResult {
  const voucherNumber = input.voucherNumber.trim();
  if (!voucherNumber || !input.voucherDate?.trim()) {
    throw new Error('voucherNumber and voucherDate are required');
  }

  db.exec('BEGIN IMMEDIATE;');
  try {
    const existing = db
      .prepare('SELECT id FROM vouchers WHERE company_id = ? AND voucher_type = ? AND voucher_number = ?')
      .get(input.companyId, input.voucherType, voucherNumber) as { id: number } | undefined;
    if (existing) {
      throw new Error(`Voucher already exists: ${input.voucherType} #${voucherNumber}`);
    }

    const { voucherId, grandTotal, totalTaxAmount } = upsertVoucherWithItems(db, input);

    const voucherRow = db
      .prepare('SELECT party_ledger_id, taxable_amount FROM vouchers WHERE id = ?')
      .get(voucherId) as { party_ledger_id: number | null; taxable_amount: number };

    const stockMovements: VoucherPostingResult['stockMovements'] = [];
    const items = input.items || [];

    for (const item of items) {
      const sku = (item.sku || '').trim().toUpperCase();
      if (!sku) continue;

      let movementType: MovementType;
      let sourceGodownName = item.sourceGodownName;
      let destinationGodownName = item.destinationGodownName;

      if (input.voucherType === 'Purchase') {
        movementType = 'IN';
        destinationGodownName = destinationGodownName || item.godownName;
      } else if (input.voucherType === 'Sales') {
        movementType = 'OUT';
        sourceGodownName = sourceGodownName || item.godownName;
      } else if (input.voucherType === 'Stock Journal') {
        movementType = item.movementType || 'TRANSFER';
      } else {
        continue;
      }

      const moved = recordStockMovement(db, {
        companyId: input.companyId,
        sku,
        movementType,
        quantity: Number(item.quantity),
        unitRate: Number(item.rate || 0),
        sourceGodownName,
        destinationGodownName,
        referenceType: 'VOUCHER',
        referenceId: voucherNumber,
        narration: `${input.voucherType} #${voucherNumber}`,
        movedAt: input.voucherDate.includes('T') ? input.voucherDate : `${input.voucherDate}T00:00:00.000Z`,
        createdByUserId: input.createdByUserId,
        allowNegativeStock: input.allowNegativeStock,
      });

      stockMovements.push({
        sku,
        movementId: moved.movementId,
        movementType,
        newStock: moved.newStock,
      });
    }

    let newPartyBalance: number | null = null;
    if (voucherRow.party_ledger_id !== null) {
      const ledger = db
        .prepare('SELECT id, current_balance, ledger_group FROM ledgers WHERE id = ?')
        .get(voucherRow.party_ledger_id) as { id: number; current_balance: number; ledger_group: string };

      let balanceDelta = 0;
      if (input.voucherType === 'Sales' || input.voucherType === 'Purchase') {
        balanceDelta = grandTotal;
      } else if (input.voucherType === 'Payment' || input.voucherType === 'Receipt') {
        balanceDelta = -grandTotal;
      }

      if (balanceDelta !== 0) {
        newPartyBalance = Math.round((ledger.current_balance + balanceDelta + Number.EPSILON) * 100) / 100;
        db.prepare("UPDATE ledgers SET current_balance = ?, updated_at = datetime('now') WHERE id = ?").run(
          newPartyBalance,
          ledger.id
        );
      } else {
        newPartyBalance = ledger.current_balance;
      }
    }

    const auditLogId = recordAiAuditLog(db, {
      companyId: input.companyId,
      userId: input.createdByUserId ?? null,
      module: 'vouchers',
      action: `post_${input.voucherType.toLowerCase().replace(/\s+/g, '_')}`,
      promptOrInput: `${input.voucherType} #${voucherNumber}`,
      outputSummary: `Posted ${input.voucherType} #${voucherNumber} (₹${grandTotal.toFixed(2)}, ${stockMovements.length} stock movements)`,
      referencedEntityType: 'vouchers',
      referencedEntityId: String(voucherId),
    });

    db.exec('COMMIT;');
    return {
      voucherId,
      voucherType: input.voucherType,
      voucherNumber,
      taxableAmount: voucherRow.taxable_amount,
      totalTaxAmount,
      grandTotal,
      stockMovements,
      partyLedgerId: voucherRow.party_ledger_id,
      newPartyBalance,
      auditLogId,
    };
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function updateLedgerById(
  db: DatabaseSync,
  ledgerId: number,
  input: Partial<Omit<LedgerInput, 'companyId'>>
) {
  const existing = db.prepare('SELECT * FROM ledgers WHERE id = ?').get(ledgerId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) throw new Error(`Ledger not found: ${ledgerId}`);

  db.prepare(`
    UPDATE ledgers SET
      ledger_name = ?,
      ledger_group = ?,
      gstin = ?,
      state_name = ?,
      city = ?,
      contact_person = ?,
      phone = ?,
      email = ?,
      credit_limit = ?,
      credit_days = ?,
      opening_balance = ?,
      opening_balance_type = ?,
      status = ?,
      updated_at = datetime('now')
    WHERE id = ?
  `).run(
    input.ledgerName?.trim() || (existing.ledger_name as string),
    input.ledgerGroup || (existing.ledger_group as string),
    input.gstin !== undefined ? input.gstin.trim().toUpperCase() : (existing.gstin as string),
    input.stateName !== undefined ? input.stateName.trim() : (existing.state_name as string),
    input.city !== undefined ? input.city.trim() : (existing.city as string),
    input.contactPerson !== undefined ? input.contactPerson.trim() : (existing.contact_person as string),
    input.phone !== undefined ? input.phone.trim() : (existing.phone as string),
    input.email !== undefined ? input.email.trim().toLowerCase() : (existing.email as string),
    input.creditLimit !== undefined ? Number(input.creditLimit) : (existing.credit_limit as number),
    input.creditDays !== undefined ? Number(input.creditDays) : (existing.credit_days as number),
    input.openingBalance !== undefined ? Number(input.openingBalance) : (existing.opening_balance as number),
    input.openingBalanceType || (existing.opening_balance_type as string),
    input.status || (existing.status as string),
    ledgerId
  );

  return db.prepare('SELECT * FROM ledgers WHERE id = ?').get(ledgerId);
}

export function deleteLedgerById(db: DatabaseSync, ledgerId: number): void {
  const used = db
    .prepare('SELECT COUNT(*) as cnt FROM vouchers WHERE party_ledger_id = ?')
    .get(ledgerId) as { cnt: number };
  if (used.cnt > 0) {
    throw new Error('Cannot delete ledger referenced by existing vouchers');
  }
  const res = db.prepare('DELETE FROM ledgers WHERE id = ?').run(ledgerId);
  if (res.changes === 0) throw new Error(`Ledger not found: ${ledgerId}`);
}

export function updateGodownById(
  db: DatabaseSync,
  godownId: number,
  input: Partial<Omit<GodownInput, 'companyId'>>
) {
  const existing = db.prepare('SELECT * FROM godowns WHERE id = ?').get(godownId) as
    | Record<string, unknown>
    | undefined;
  if (!existing) throw new Error(`Godown not found: ${godownId}`);

  db.prepare(`
    UPDATE godowns SET
      godown_code = ?,
      name = ?,
      address = ?,
      city = ?,
      state_name = ?,
      is_primary = ?
    WHERE id = ?
  `).run(
    input.godownCode ? slugifyCode(input.godownCode) : (existing.godown_code as string),
    input.name?.trim() || (existing.name as string),
    input.address !== undefined ? input.address.trim() : (existing.address as string),
    input.city !== undefined ? input.city.trim() : (existing.city as string),
    input.stateName !== undefined ? input.stateName.trim() : (existing.state_name as string),
    input.isPrimary !== undefined ? (input.isPrimary ? 1 : 0) : (existing.is_primary as number),
    godownId
  );

  return db.prepare('SELECT * FROM godowns WHERE id = ?').get(godownId);
}

export function deleteGodownById(db: DatabaseSync, godownId: number): void {
  const res = db.prepare('DELETE FROM godowns WHERE id = ?').run(godownId);
  if (res.changes === 0) throw new Error(`Godown not found: ${godownId}`);
}

export function deleteInventoryItemById(db: DatabaseSync, itemId: number): void {
  const used = db
    .prepare('SELECT COUNT(*) as cnt FROM stock_movements WHERE item_id = ?')
    .get(itemId) as { cnt: number };
  if (used.cnt > 0) {
    throw new Error('Cannot delete inventory item with recorded stock movements');
  }
  const res = db.prepare('DELETE FROM inventory_items WHERE id = ?').run(itemId);
  if (res.changes === 0) throw new Error(`Inventory item not found: ${itemId}`);
}

export function createTallySyncLog(
  db: DatabaseSync,
  input: {
    companyId?: number | null;
    syncDirection: 'IMPORT_FROM_TALLY' | 'EXPORT_TO_TALLY' | 'FILE_INGEST';
    entityType: string;
    sourceFormat: string;
    sourceRef?: string;
    status: 'STARTED' | 'SUCCESS' | 'PARTIAL' | 'FAILED';
    recordsProcessed?: number;
    recordsFailed?: number;
    errorMessage?: string;
    payloadSummary?: string;
  }
): number {
  const res = db
    .prepare(`
      INSERT INTO tally_sync_logs (
        company_id, sync_direction, entity_type, source_format, source_ref,
        status, records_processed, records_failed, error_message, payload_summary,
        completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'STARTED' THEN NULL ELSE datetime('now') END)
    `)
    .run(
      input.companyId ?? null,
      input.syncDirection,
      input.entityType,
      input.sourceFormat,
      input.sourceRef || '',
      input.status,
      input.recordsProcessed ?? 0,
      input.recordsFailed ?? 0,
      input.errorMessage || '',
      input.payloadSummary || '',
      input.status
    );
  return Number(res.lastInsertRowid);
}

export function recordAiAuditLog(
  db: DatabaseSync,
  input: {
    companyId?: number | null;
    userId?: number | null;
    module: string;
    action: string;
    promptOrInput?: string;
    outputSummary: string;
    referencedEntityType?: string;
    referencedEntityId?: string;
    executionMs?: number;
    status?: string;
  }
): number {
  const res = db
    .prepare(`
      INSERT INTO ai_audit_logs (
        company_id, user_id, module, action, prompt_or_input, output_summary,
        referenced_entity_type, referenced_entity_id, execution_ms, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      input.companyId ?? null,
      input.userId ?? null,
      input.module,
      input.action,
      input.promptOrInput || '',
      input.outputSummary,
      input.referencedEntityType || '',
      input.referencedEntityId || '',
      input.executionMs ?? 0,
      input.status || 'OK'
    );
  return Number(res.lastInsertRowid);
}
