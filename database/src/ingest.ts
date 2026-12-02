import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DbClient } from './dbClient.ts';
import { openDatabase } from './index.ts';
import { ingestXlsxWorkbook } from './xlsxIngest.ts';
import { validateGstinFormat, type TaxRegime, type VoucherItemInput } from './gst.ts';
import {
  createTallySyncLog,
  getActiveCompany,
  getCompanyByCode,
  recordStockMovement,
  upsertCompany,
  upsertGodown,
  upsertInventoryItem,
  upsertLedger,
  upsertUser,
  upsertVoucherWithItems,
  type CompanyInput,
  type GodownInput,
  type InventoryItemInput,
  type LedgerGroup,
  type LedgerInput,
  type MovementType,
  type RoleName,
  type StockMovementInput,
  type UserInput,
  type VoucherInput,
  type VoucherType,
} from './repositories.ts';

export type CsvEntityType =
  | 'companies'
  | 'users'
  | 'ledgers'
  | 'godowns'
  | 'inventory_items'
  | 'stock_movements'
  | 'vouchers';

export interface IngestSummary {
  syncLogId: number;
  companyId: number | null;
  counts: {
    companies: number;
    users: number;
    godowns: number;
    ledgers: number;
    inventory_items: number;
    stock_movements: number;
    vouchers: number;
  };
}

export interface JsonIngestPayload {
  company?: CompanyInput;
  companies?: CompanyInput[];
  users?: Array<Omit<UserInput, 'companyId'>>;
  godowns?: Array<Omit<GodownInput, 'companyId'>>;
  ledgers?: Array<Omit<LedgerInput, 'companyId'>>;
  inventory_items?: Array<Omit<InventoryItemInput, 'companyId'>>;
  stock_movements?: Array<Omit<StockMovementInput, 'companyId'>>;
  vouchers?: Array<Omit<VoucherInput, 'companyId'>>;
}

async function resolveTargetCompanyId(
  db: DbClient,
  companyCode?: string,
  fallbackCompanyInput?: CompanyInput
): Promise<number> {
  if (fallbackCompanyInput?.name?.trim()) {
    return (await upsertCompany(db, fallbackCompanyInput)).id;
  }
  if (companyCode?.trim()) {
    const byCode = await getCompanyByCode(db, companyCode);
    if (!byCode) {
      throw new Error(`Company not found for companyCode: ${companyCode}`);
    }
    return byCode.id;
  }
  const active = await getActiveCompany(db);
  if (!active) {
    throw new Error(
      'No active company found in database. Provide --company-code or import a company record first.'
    );
  }
  return active.id;
}

const VALID_LEDGER_GROUPS: readonly LedgerGroup[] = [
  'Sundry Debtors',
  'Sundry Creditors',
  'Sales',
  'Purchase',
  'Tax/GST',
  'Cash/Bank',
];
const VALID_MOVEMENT_TYPES: readonly MovementType[] = ['IN', 'OUT', 'TRANSFER', 'ADJUSTMENT'];
const VALID_VOUCHER_TYPES: readonly VoucherType[] = [
  'Sales',
  'Purchase',
  'Payment',
  'Receipt',
  'Stock Journal',
];
const VALID_TAX_REGIMES: readonly TaxRegime[] = ['CGST_SGST', 'IGST', 'EXEMPT', 'NONE'];
const VALID_ROLES: readonly RoleName[] = ['Admin', 'Accountant', 'Inventory Manager'];

function parseNumericField(
  raw: unknown,
  fieldName: string,
  rowContext: string,
  options?: { defaultValue?: number; min?: number; max?: number; integer?: boolean; required?: boolean }
): number {
  const str = raw === undefined || raw === null ? '' : String(raw).trim();
  if (str === '') {
    if (options?.required) {
      throw new Error(`${rowContext}: missing required numeric field '${fieldName}'`);
    }
    return options?.defaultValue ?? 0;
  }
  const num = Number(str.replace(/,/g, ''));
  if (!Number.isFinite(num)) {
    throw new Error(`${rowContext}: invalid numeric value for '${fieldName}': "${str}"`);
  }
  if (options?.integer && !Number.isInteger(num)) {
    throw new Error(`${rowContext}: '${fieldName}' must be an integer, got "${str}"`);
  }
  if (options?.min !== undefined && num < options.min) {
    throw new Error(`${rowContext}: '${fieldName}' must be >= ${options.min}, got ${num}`);
  }
  if (options?.max !== undefined && num > options.max) {
    throw new Error(`${rowContext}: '${fieldName}' must be <= ${options.max}, got ${num}`);
  }
  return num;
}

function assertEnumField<T extends string>(
  raw: unknown,
  allowed: readonly T[],
  fieldName: string,
  rowContext: string,
  defaultValue?: T
): T {
  const str = typeof raw === 'string' ? raw.trim() : '';
  if (!str) {
    if (defaultValue !== undefined) return defaultValue;
    throw new Error(`${rowContext}: missing required '${fieldName}' (expected one of: ${allowed.join(', ')})`);
  }
  if (!allowed.includes(str as T)) {
    throw new Error(`${rowContext}: invalid '${fieldName}' "${str}" (expected one of: ${allowed.join(', ')})`);
  }
  return str as T;
}

function validateOptionalGstin(raw: unknown, rowContext: string): string {
  const gstin = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (!gstin) return '';
  const check = validateGstinFormat(gstin);
  if (!check.valid) {
    throw new Error(`${rowContext}: ${check.reason}`);
  }
  return check.gstin;
}

function validateIsoDateField(raw: unknown, fieldName: string, rowContext: string): string {
  const str = typeof raw === 'string' ? raw.trim() : '';
  if (!str) {
    throw new Error(`${rowContext}: missing required date field '${fieldName}' (YYYY-MM-DD)`);
  }
  if (!/^\d{4}-\d{2}-\d{2}/.test(str)) {
    throw new Error(`${rowContext}: '${fieldName}' must start with YYYY-MM-DD, got "${str}"`);
  }
  return str.slice(0, 10);
}

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, embedded commas, and escaped quotes.
 */
export function parseCsvRecords(csvContent: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  const clean = csvContent.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell !== '')) rows.push(currentRow);
      currentRow = [];
      currentField = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentField.trim());
      if (currentRow.some((cell) => cell !== '')) rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (inQuotes) {
    throw new Error('Malformed CSV: unclosed quoted value detected');
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((cell) => cell !== '')) rows.push(currentRow);
  }

  if (rows.length < 2) return [];

  const headers = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'));
  if (headers.some((h) => !h)) {
    throw new Error('Malformed CSV header row: empty column name is not allowed');
  }

  return rows.slice(1).map((cells, idx) => {
    if (cells.length > headers.length) {
      throw new Error(
        `Malformed CSV row ${idx + 2}: expected at most ${headers.length} columns, found ${cells.length}`
      );
    }
    const obj: Record<string, string> = {};
    headers.forEach((hdr, colIdx) => {
      obj[hdr] = (cells[colIdx] ?? '').trim();
    });
    return obj;
  });
}

/**
 * Imports structured JSON business records inside a single database transaction.
 */
export async function ingestJsonPayload(
  db: DbClient,
  payload: JsonIngestPayload,
  options?: { companyCode?: string; sourceRef?: string; syncDirection?: 'FILE_INGEST' | 'IMPORT_FROM_TALLY' }
): Promise<IngestSummary> {
  const counts = {
    companies: 0,
    users: 0,
    godowns: 0,
    ledgers: 0,
    inventory_items: 0,
    stock_movements: 0,
    vouchers: 0,
  };

  let targetCompanyId: number | null = null;

  try {
    return await db.transaction(async (tx) => {
      const companiesList: CompanyInput[] = [
        ...(payload.company ? [payload.company] : []),
        ...(payload.companies || []),
      ];
      for (let idx = 0; idx < companiesList.length; idx++) {
        const c = companiesList[idx];
        const ctxLabel = `companies[${idx}]`;
        if (!c.name?.trim()) {
          throw new Error(`${ctxLabel}: company name is required`);
        }
        const gstin = validateOptionalGstin(c.gstin, ctxLabel);
        const saved = await upsertCompany(tx, { ...c, gstin });
        targetCompanyId ??= saved.id;
        counts.companies++;
      }

      const needsCompany =
        Boolean(payload.users?.length) ||
        Boolean(payload.godowns?.length) ||
        Boolean(payload.ledgers?.length) ||
        Boolean(payload.inventory_items?.length) ||
        Boolean(payload.stock_movements?.length) ||
        Boolean(payload.vouchers?.length);

      if (!needsCompany && companiesList.length === 0) {
        throw new Error('JSON ingestion payload contains no company or entity records');
      }

      if (needsCompany && targetCompanyId === null) {
        targetCompanyId = await resolveTargetCompanyId(tx, options?.companyCode);
      }

      if (targetCompanyId !== null) {
        for (const [idx, u] of (payload.users || []).entries()) {
          const ctxLabel = `users[${idx}]`;
          if (!u.fullName?.trim() || !u.email?.trim()) {
            throw new Error(`${ctxLabel}: fullName and email are required`);
          }
          assertEnumField(u.roleName, VALID_ROLES, 'roleName', ctxLabel);
          await upsertUser(tx, { ...u, companyId: targetCompanyId });
          counts.users++;
        }
        for (const [idx, g] of (payload.godowns || []).entries()) {
          if (!g.name?.trim()) {
            throw new Error(`godowns[${idx}]: name is required`);
          }
          await upsertGodown(tx, { ...g, companyId: targetCompanyId });
          counts.godowns++;
        }
        for (const [idx, l] of (payload.ledgers || []).entries()) {
          const ctxLabel = `ledgers[${idx}]`;
          if (!l.ledgerName?.trim()) {
            throw new Error(`${ctxLabel}: ledgerName is required`);
          }
          assertEnumField(l.ledgerGroup, VALID_LEDGER_GROUPS, 'ledgerGroup', ctxLabel);
          const gstin = validateOptionalGstin(l.gstin, ctxLabel);
          await upsertLedger(tx, { ...l, gstin, companyId: targetCompanyId });
          counts.ledgers++;
        }
        for (const [idx, item] of (payload.inventory_items || []).entries()) {
          const ctxLabel = `inventory_items[${idx}]`;
          if (!item.sku?.trim() || !item.itemName?.trim()) {
            throw new Error(`${ctxLabel}: sku and itemName are required`);
          }
          if (item.taxRate !== undefined) {
            parseNumericField(item.taxRate, 'taxRate', ctxLabel, { min: 0, max: 100 });
          }
          await upsertInventoryItem(tx, { ...item, companyId: targetCompanyId });
          counts.inventory_items++;
        }
        for (const [idx, v] of (payload.vouchers || []).entries()) {
          const ctxLabel = `vouchers[${idx}]`;
          assertEnumField(v.voucherType, VALID_VOUCHER_TYPES, 'voucherType', ctxLabel);
          if (!v.voucherNumber?.trim()) {
            throw new Error(`${ctxLabel}: voucherNumber is required`);
          }
          const voucherDate = validateIsoDateField(v.voucherDate, 'voucherDate', ctxLabel);
          const partyGstin = validateOptionalGstin(v.partyGstin, ctxLabel);
          await upsertVoucherWithItems(tx, {
            ...v,
            voucherDate,
            partyGstin,
            companyId: targetCompanyId,
          });
          counts.vouchers++;
        }
        for (const [idx, m] of (payload.stock_movements || []).entries()) {
          const ctxLabel = `stock_movements[${idx}]`;
          if (!m.sku?.trim()) {
            throw new Error(`${ctxLabel}: sku is required`);
          }
          assertEnumField(m.movementType, VALID_MOVEMENT_TYPES, 'movementType', ctxLabel);
          parseNumericField(m.quantity, 'quantity', ctxLabel, { required: true });
          await recordStockMovement(tx, { ...m, companyId: targetCompanyId });
          counts.stock_movements++;
        }
      }

      const totalProcessed = Object.values(counts).reduce((a, b) => a + b, 0);
      const syncLogId = await createTallySyncLog(tx, {
        companyId: targetCompanyId,
        syncDirection: options?.syncDirection || 'FILE_INGEST',
        entityType: 'json_bundle',
        sourceFormat: 'JSON',
        sourceRef: options?.sourceRef || '',
        status: 'SUCCESS',
        recordsProcessed: totalProcessed,
        payloadSummary: JSON.stringify(counts),
      });

      return { syncLogId, companyId: targetCompanyId, counts };
    });
  } catch (err) {
    await createTallySyncLog(db, {
      companyId: targetCompanyId,
      syncDirection: options?.syncDirection || 'FILE_INGEST',
      entityType: 'json_bundle',
      sourceFormat: 'JSON',
      sourceRef: options?.sourceRef || '',
      status: 'FAILED',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

/**
 * Imports a CSV file for a specific ERP entity inside a single database transaction.
 */
export async function ingestCsvContent(
  db: DbClient,
  entity: CsvEntityType,
  csvContent: string,
  options?: { companyCode?: string; sourceRef?: string }
): Promise<IngestSummary> {
  const records = parseCsvRecords(csvContent);
  if (records.length === 0) {
    throw new Error(`CSV contains no data rows for entity: ${entity}`);
  }

  const counts = {
    companies: 0,
    users: 0,
    godowns: 0,
    ledgers: 0,
    inventory_items: 0,
    stock_movements: 0,
    vouchers: 0,
  };

  let targetCompanyId: number | null = null;

  try {
    return await db.transaction(async (tx) => {
      if (entity === 'companies') {
        for (const [idx, r] of records.entries()) {
          const rowLabel = `companies row ${idx + 2}`;
          const name = (r.name || r.company_name || '').trim();
          if (!name) {
            throw new Error(`${rowLabel}: 'name' or 'company_name' is required`);
          }
          const saved = await upsertCompany(tx, {
            companyCode: r.company_code,
            name,
            gstin: validateOptionalGstin(r.gstin, rowLabel),
            pan: r.pan,
            address: r.address,
            city: r.city,
            stateName: r.state_name || r.state,
            stateCode: r.state_code,
            financialYearStart: r.financial_year_start,
            bankName: r.bank_name,
            bankAccountNo: r.bank_account_no,
            bankIfsc: r.bank_ifsc,
            upiId: r.upi_id,
            tallyVersion: r.tally_version,
          });
          targetCompanyId ??= saved.id;
          counts.companies++;
        }
      } else {
        targetCompanyId = await resolveTargetCompanyId(tx, options?.companyCode);

        if (entity === 'users') {
          for (const [idx, r] of records.entries()) {
            const rowLabel = `users row ${idx + 2}`;
            const fullName = (r.full_name || r.name || '').trim();
            const email = (r.email || '').trim().toLowerCase();
            if (!fullName || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
              throw new Error(`${rowLabel}: valid full_name and email are required`);
            }
            const roleName = assertEnumField(r.role || r.role_name, VALID_ROLES, 'role', rowLabel);
            await upsertUser(tx, {
              companyId: targetCompanyId,
              fullName,
              email,
              roleName,
              phone: r.phone,
            });
            counts.users++;
          }
        } else if (entity === 'godowns') {
          for (const [idx, r] of records.entries()) {
            const rowLabel = `godowns row ${idx + 2}`;
            const name = (r.name || r.godown_name || '').trim();
            if (!name) {
              throw new Error(`${rowLabel}: godown name is required`);
            }
            await upsertGodown(tx, {
              companyId: targetCompanyId,
              godownCode: r.godown_code,
              name,
              address: r.address,
              city: r.city,
              stateName: r.state_name || r.state,
              isPrimary: r.is_primary === '1' || r.is_primary?.toLowerCase() === 'true',
            });
            counts.godowns++;
          }
        } else if (entity === 'ledgers') {
          for (const [idx, r] of records.entries()) {
            const rowLabel = `ledgers row ${idx + 2}`;
            const ledgerName = (r.ledger_name || r.name || '').trim();
            if (!ledgerName) {
              throw new Error(`${rowLabel}: ledger_name is required`);
            }
            const ledgerGroup = assertEnumField(
              r.ledger_group || r.group,
              VALID_LEDGER_GROUPS,
              'ledger_group',
              rowLabel
            );
            const openingBalanceType = assertEnumField(
              r.opening_balance_type,
              ['Dr', 'Cr'] as const,
              'opening_balance_type',
              rowLabel,
              'Dr'
            );
            await upsertLedger(tx, {
              companyId: targetCompanyId,
              ledgerName,
              ledgerGroup,
              gstin: validateOptionalGstin(r.gstin, rowLabel),
              stateName: r.state_name || r.state,
              city: r.city,
              contactPerson: r.contact_person,
              phone: r.phone,
              email: r.email,
              creditLimit: parseNumericField(r.credit_limit, 'credit_limit', rowLabel, { min: 0 }),
              creditDays: parseNumericField(r.credit_days, 'credit_days', rowLabel, {
                defaultValue: 30,
                min: 0,
                integer: true,
              }),
              openingBalance: parseNumericField(r.opening_balance, 'opening_balance', rowLabel, { min: 0 }),
              openingBalanceType,
              currentBalance:
                r.current_balance !== undefined && r.current_balance !== ''
                  ? parseNumericField(r.current_balance, 'current_balance', rowLabel)
                  : undefined,
              overdueAmount: parseNumericField(r.overdue_amount, 'overdue_amount', rowLabel, { min: 0 }),
              oldestBillRef: r.oldest_bill_ref || r.oldest_bill,
              oldestBillDate: r.oldest_bill_date || r.invoice_date,
              daysOverdue: parseNumericField(r.days_overdue, 'days_overdue', rowLabel, { min: 0, integer: true }),
              status: r.status || 'Active',
            });
            counts.ledgers++;
          }
        } else if (entity === 'inventory_items') {
          for (const [idx, r] of records.entries()) {
            const rowLabel = `inventory_items row ${idx + 2}`;
            const sku = (r.sku || r.sku_code || '').trim();
            const itemName = (r.item_name || r.product_name || r.name || '').trim();
            if (!sku || !itemName) {
              throw new Error(`${rowLabel}: sku and item_name are required`);
            }
            const hsnSac = (r.hsn_sac || r.hsn || '').trim();
            if (hsnSac && !/^[0-9]{4,8}$/.test(hsnSac)) {
              throw new Error(`${rowLabel}: invalid HSN/SAC "${hsnSac}" (expected 4-8 numeric digits)`);
            }
            const openingStock = parseNumericField(
              r.opening_stock !== undefined && r.opening_stock !== '' ? r.opening_stock : r.current_stock,
              'opening_stock',
              rowLabel,
              { defaultValue: 0 }
            );
            const currentStock = parseNumericField(
              r.current_stock !== undefined && r.current_stock !== '' ? r.current_stock : r.opening_stock,
              'current_stock',
              rowLabel,
              { defaultValue: openingStock }
            );
            await upsertInventoryItem(tx, {
              companyId: targetCompanyId,
              sku,
              itemName,
              category: r.category,
              hsnSac,
              uom: r.uom || r.unit,
              taxRate: parseNumericField(r.tax_rate, 'tax_rate', rowLabel, { defaultValue: 0, min: 0, max: 100 }),
              unitCost: parseNumericField(r.unit_cost, 'unit_cost', rowLabel, { min: 0 }),
              sellingPrice: parseNumericField(r.selling_price, 'selling_price', rowLabel, { min: 0 }),
              reorderLevel: parseNumericField(r.reorder_level, 'reorder_level', rowLabel, { min: 0, integer: true }),
              safetyStock: parseNumericField(
                r.safety_stock || r.safety_stock_buffer,
                'safety_stock',
                rowLabel,
                { min: 0, integer: true }
              ),
              leadTimeDays: parseNumericField(r.lead_time_days, 'lead_time_days', rowLabel, {
                defaultValue: 7,
                min: 0,
                integer: true,
              }),
              openingStock,
              currentStock,
              monthlyVelocity: parseNumericField(r.monthly_velocity, 'monthly_velocity', rowLabel, { min: 0 }),
              godownName: r.godown_name || r.godown,
              storageBin: r.storage_bin || r.storage_location,
            });
            counts.inventory_items++;
          }
        } else if (entity === 'stock_movements') {
          for (const [idx, r] of records.entries()) {
            const rowLabel = `stock_movements row ${idx + 2}`;
            const sku = (r.sku || r.sku_code || '').trim();
            if (!sku) {
              throw new Error(`${rowLabel}: sku is required`);
            }
            const movementType = assertEnumField(r.movement_type, VALID_MOVEMENT_TYPES, 'movement_type', rowLabel);
            const quantity = parseNumericField(r.quantity, 'quantity', rowLabel, { required: true });
            await recordStockMovement(tx, {
              companyId: targetCompanyId,
              sku,
              movementType,
              quantity,
              unitRate: parseNumericField(r.unit_rate, 'unit_rate', rowLabel, { min: 0 }),
              sourceGodownName: r.source_godown_name || r.source_godown,
              destinationGodownName: r.destination_godown_name || r.destination_godown,
              referenceType: r.reference_type || 'CSV_IMPORT',
              referenceId: r.reference_id,
              narration: r.narration,
              movedAt: r.moved_at,
            });
            counts.stock_movements++;
          }
        } else if (entity === 'vouchers') {
          const grouped = new Map<string, Array<{ rowLabel: string; row: Record<string, string> }>>();
          for (const [idx, r] of records.entries()) {
            const rowLabel = `vouchers row ${idx + 2}`;
            const voucherType = assertEnumField(r.voucher_type, VALID_VOUCHER_TYPES, 'voucher_type', rowLabel);
            const voucherNumber = (r.voucher_number || '').trim();
            if (!voucherNumber) {
              throw new Error(`${rowLabel}: voucher_number is required`);
            }
            validateIsoDateField(r.voucher_date, 'voucher_date', rowLabel);
            const key = `${voucherType}::${voucherNumber}`;
            const existing = grouped.get(key) || [];
            existing.push({ rowLabel, row: r });
            grouped.set(key, existing);
          }

          for (const groupEntries of grouped.values()) {
            const { rowLabel: headLabel, row: head } = groupEntries[0];
            const taxRegime = assertEnumField(
              head.tax_regime,
              VALID_TAX_REGIMES,
              'tax_regime',
              headLabel,
              'CGST_SGST'
            );
            const partyGstin = validateOptionalGstin(head.party_gstin, headLabel);

            const items: VoucherItemInput[] = groupEntries
              .filter(({ row: r }) => Boolean(r.description || r.item_name || r.sku))
              .map(({ rowLabel, row: r }, lineIdx) => ({
                lineNo: lineIdx + 1,
                sku: r.sku,
                description: r.description || r.item_name || r.sku,
                hsnSac: r.hsn_sac || r.hsn,
                quantity: parseNumericField(r.quantity, 'quantity', rowLabel, { defaultValue: 1, min: 0 }),
                uom: r.uom || r.unit || 'PCS',
                rate: parseNumericField(r.rate || r.taxable_value, 'rate', rowLabel, { defaultValue: 0, min: 0 }),
                gstRate:
                  r.gst_rate !== undefined && r.gst_rate !== ''
                    ? parseNumericField(r.gst_rate, 'gst_rate', rowLabel, { min: 0, max: 100 })
                    : undefined,
                godownName: r.godown_name,
              }));

            await upsertVoucherWithItems(tx, {
              companyId: targetCompanyId,
              voucherType: head.voucher_type.trim() as VoucherType,
              voucherNumber: head.voucher_number.trim(),
              voucherDate: head.voucher_date.trim(),
              referenceNumber: head.reference_number,
              partyName: head.party_name,
              partyGstin,
              placeOfSupply: head.place_of_supply,
              taxRegime,
              narration: head.narration,
              gstr2bStatus: head.gstr2b_status || 'Pending',
              items,
            });
            counts.vouchers++;
          }
        } else {
          throw new Error(`Unsupported CSV entity type: ${entity}`);
        }
      }

      const totalProcessed = Object.values(counts).reduce((a, b) => a + b, 0);
      const syncLogId = await createTallySyncLog(tx, {
        companyId: targetCompanyId,
        syncDirection: 'FILE_INGEST',
        entityType: entity,
        sourceFormat: 'CSV',
        sourceRef: options?.sourceRef || '',
        status: 'SUCCESS',
        recordsProcessed: totalProcessed,
        payloadSummary: JSON.stringify(counts),
      });

      return { syncLogId, companyId: targetCompanyId, counts };
    });
  } catch (err) {
    await createTallySyncLog(db, {
      companyId: targetCompanyId,
      syncDirection: 'FILE_INGEST',
      entityType: entity,
      sourceFormat: 'CSV',
      sourceRef: options?.sourceRef || '',
      status: 'FAILED',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function firstTag(block: string, tagName: string): string {
  const match = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)</${tagName}>`, 'i').exec(block);
  return match ? decodeXmlEntities(match[1]) : '';
}

function allBlocks(xml: string, tagName: string): string[] {
  const regex = new RegExp(`<${tagName}\\b[^>]*>[\\s\\S]*?</${tagName}>`, 'gi');
  return xml.match(regex) || [];
}

function attrValue(openTag: string, attrName: string): string {
  const match = new RegExp(`${attrName}="([^"]*)"`, 'i').exec(openTag);
  return match ? decodeXmlEntities(match[1]) : '';
}

function mapTallyLedgerGroup(parent: string): LedgerGroup {
  const p = parent.toLowerCase();
  if (p.includes('debtor')) return 'Sundry Debtors';
  if (p.includes('creditor')) return 'Sundry Creditors';
  if (p.includes('sales')) return 'Sales';
  if (p.includes('purchase')) return 'Purchase';
  if (p.includes('tax') || p.includes('duties') || p.includes('gst')) return 'Tax/GST';
  if (p.includes('bank') || p.includes('cash')) return 'Cash/Bank';
  return 'Sundry Creditors';
}

function mapTallyVoucherType(rawType: string): VoucherType {
  const t = rawType.toLowerCase();
  if (t.includes('sale')) return 'Sales';
  if (t.includes('purchase')) return 'Purchase';
  if (t.includes('payment')) return 'Payment';
  if (t.includes('receipt')) return 'Receipt';
  if (t.includes('stock')) return 'Stock Journal';
  return 'Purchase';
}

function normalizeTallyXmlDate(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  }
  return raw || new Date().toISOString().slice(0, 10);
}

/**
 * Parses and ingests a real TallyPrime / Tally.ERP 9 XML export file into the database.
 */
export async function ingestTallyXml(
  db: DbClient,
  xmlContent: string,
  options?: { companyCode?: string; sourceRef?: string }
): Promise<IngestSummary> {
  if (!xmlContent || !/<(ENVELOPE|TALLYMESSAGE|COMPANY|GODOWN|LEDGER|STOCKITEM|VOUCHER)\b/i.test(xmlContent)) {
    throw new Error('Malformed Tally XML: expected <ENVELOPE>, <TALLYMESSAGE>, or canonical Tally tags');
  }

  const counts = {
    companies: 0,
    users: 0,
    godowns: 0,
    ledgers: 0,
    inventory_items: 0,
    stock_movements: 0,
    vouchers: 0,
  };

  let targetCompanyId: number | null = null;

  try {
    return await db.transaction(async (tx) => {
      const companyBlocks = allBlocks(xmlContent, 'COMPANY');
      for (const block of companyBlocks) {
        const name = firstTag(block, 'NAME') || attrValue(block, 'NAME');
        if (!name) continue;
        const saved = await upsertCompany(tx, {
          name,
          gstin: firstTag(block, 'GSTIN') || firstTag(block, 'PARTYGSTIN'),
          stateName: firstTag(block, 'STATENAME'),
          address: firstTag(block, 'ADDRESS'),
          financialYearStart: normalizeTallyXmlDate(firstTag(block, 'STARTINGFROM')),
          booksBeginningFrom: normalizeTallyXmlDate(firstTag(block, 'BOOKSFROM')),
          tallyCompanyGuid: firstTag(block, 'GUID'),
        });
        targetCompanyId ??= saved.id;
        counts.companies++;
      }

      const currentCompanyName = firstTag(xmlContent, 'SVCURRENTCOMPANY');
      if (targetCompanyId === null && currentCompanyName) {
        const saved = await upsertCompany(tx, { name: currentCompanyName });
        targetCompanyId = saved.id;
        counts.companies++;
      }

      const godownBlocks = allBlocks(xmlContent, 'GODOWN');
      const ledgerBlocks = allBlocks(xmlContent, 'LEDGER');
      const stockItemBlocks = allBlocks(xmlContent, 'STOCKITEM');
      const voucherBlocks = allBlocks(xmlContent, 'VOUCHER');

      if (
        targetCompanyId === null &&
        (godownBlocks.length || ledgerBlocks.length || stockItemBlocks.length || voucherBlocks.length)
      ) {
        targetCompanyId = await resolveTargetCompanyId(tx, options?.companyCode);
      }

      if (targetCompanyId !== null) {
        for (const block of godownBlocks) {
          const name = firstTag(block, 'NAME') || attrValue(block, 'NAME');
          if (!name) continue;
          await upsertGodown(tx, {
            companyId: targetCompanyId,
            name,
            address: firstTag(block, 'ADDRESS'),
            tallyGuid: firstTag(block, 'GUID'),
          });
          counts.godowns++;
        }

        for (const block of ledgerBlocks) {
          const name = firstTag(block, 'NAME') || attrValue(block, 'NAME');
          if (!name) continue;
          const openingBal = Number((firstTag(block, 'OPENINGBALANCE') || '0').replace(/[^\d.-]/g, '')) || 0;
          const closingBal = Number((firstTag(block, 'CLOSINGBALANCE') || '0').replace(/[^\d.-]/g, '')) || 0;
          const creditLimit = Number((firstTag(block, 'CREDITLIMIT') || '0').replace(/[^\d.-]/g, '')) || 0;

          await upsertLedger(tx, {
            companyId: targetCompanyId,
            ledgerName: name,
            ledgerGroup: mapTallyLedgerGroup(firstTag(block, 'PARENT')),
            gstin: firstTag(block, 'PARTYGSTIN') || firstTag(block, 'GSTIN'),
            stateName: firstTag(block, 'LEDSTATENAME') || firstTag(block, 'STATENAME'),
            phone: firstTag(block, 'LEDGERPHONE') || firstTag(block, 'LEDGERMOBILE'),
            email: firstTag(block, 'EMAIL'),
            creditLimit: Math.abs(creditLimit),
            openingBalance: Math.abs(openingBal),
            openingBalanceType: openingBal >= 0 ? 'Cr' : 'Dr',
            currentBalance: Math.abs(closingBal),
            tallyGuid: firstTag(block, 'GUID'),
          });
          counts.ledgers++;
        }

        for (const block of stockItemBlocks) {
          const name = firstTag(block, 'NAME') || attrValue(block, 'NAME');
          if (!name) continue;
          const sku = firstTag(block, 'PARTNO') || firstTag(block, 'ALIAS') || name;
          const openingQty = Number((firstTag(block, 'OPENINGBALANCE') || '0').replace(/[^\d.-]/g, '')) || 0;
          const closingQty = Number((firstTag(block, 'CLOSINGBALANCE') || '0').replace(/[^\d.-]/g, '')) || openingQty;
          const unitCost = Number((firstTag(block, 'OPENINGRATE') || '0').replace(/[^\d.-]/g, '')) || 0;
          const reorder = Number((firstTag(block, 'REORDERLEVEL') || '0').replace(/[^\d.-]/g, '')) || 0;
          const gstRateRaw = firstTag(block, 'GSTRATE');
          const gstRate = gstRateRaw
            ? Math.max(0, Math.min(100, Number(gstRateRaw.replace(/[^\d.-]/g, '')) || 0))
            : 0;

          await upsertInventoryItem(tx, {
            companyId: targetCompanyId,
            sku,
            itemName: name,
            category: firstTag(block, 'PARENT') || 'General',
            hsnSac: firstTag(block, 'HSNCODE') || firstTag(block, 'HSN'),
            uom: firstTag(block, 'BASEUNITS') || 'PCS',
            taxRate: gstRate,
            unitCost: Math.abs(unitCost),
            reorderLevel: Math.abs(Math.round(reorder)),
            openingStock: Math.abs(openingQty),
            currentStock: Math.abs(closingQty),
            godownName: firstTag(block, 'GODOWNNAME'),
            tallyGuid: firstTag(block, 'GUID'),
          });
          counts.inventory_items++;
        }

        for (const block of voucherBlocks) {
          const rawVchType = firstTag(block, 'VOUCHERTYPENAME') || attrValue(block, 'VCHTYPE') || 'Purchase';
          const voucherType = mapTallyVoucherType(rawVchType);
          const voucherNumber = firstTag(block, 'VOUCHERNUMBER') || firstTag(block, 'REFERENCE');
          if (!voucherNumber) continue;

          const voucherDate = normalizeTallyXmlDate(firstTag(block, 'DATE'));
          const partyName = firstTag(block, 'PARTYLEDGERNAME');
          const ledgerEntries = allBlocks(block, 'ALLLEDGERENTRIES.LIST');

          let cgstAmount = 0;
          let sgstAmount = 0;
          let igstAmount = 0;
          let taxableAmount = 0;
          let grandTotal = 0;

          for (const entry of ledgerEntries) {
            const lName = firstTag(entry, 'LEDGERNAME').toLowerCase();
            const amt = Math.abs(Number(firstTag(entry, 'AMOUNT') || '0') || 0);
            if (lName.includes('cgst')) cgstAmount += amt;
            else if (lName.includes('sgst')) sgstAmount += amt;
            else if (lName.includes('igst')) igstAmount += amt;
            else if (partyName && lName === partyName.toLowerCase()) grandTotal += amt;
            else taxableAmount += amt;
          }

          const totalTaxes = cgstAmount + sgstAmount + igstAmount;
          const derivedVoucherGstPct =
            taxableAmount > 0 && totalTaxes > 0 ? Math.round((totalTaxes / taxableAmount) * 1000) / 10 : 0;

          const invEntries = allBlocks(block, 'ALLINVENTORYENTRIES.LIST');
          const items: VoucherItemInput[] = invEntries.map((entry, idx) => {
            const stockName = firstTag(entry, 'STOCKITEMNAME');
            const qtyRaw = firstTag(entry, 'BILLEDQTY') || firstTag(entry, 'ACTUALQTY') || '1 PCS';
            const qtyMatch = /([\d.]+)\s*(.*)/.exec(qtyRaw);
            const qty = qtyMatch ? Number(qtyMatch[1]) : 1;
            const uom = qtyMatch?.[2]?.trim() || 'PCS';
            const rateRaw = firstTag(entry, 'RATE') || '0';
            const rateNum = Number(rateRaw.split('/')[0].replace(/[^\d.]/g, '')) || 0;
            const amt = Math.abs(Number(firstTag(entry, 'AMOUNT') || '0') || 0);
            const [skuPart, ...descParts] = stockName.includes(' - ') ? stockName.split(' - ') : ['', stockName];

            return {
              lineNo: idx + 1,
              sku: skuPart.trim(),
              description: (descParts.join(' - ') || stockName).trim(),
              quantity: qty,
              uom,
              rate: rateNum,
              taxableValue: amt || qty * rateNum,
              gstRate: derivedVoucherGstPct,
              godownName: firstTag(entry, 'GODOWNNAME'),
            };
          });

          const taxRegime: TaxRegime =
            igstAmount > 0 ? 'IGST' : cgstAmount > 0 || sgstAmount > 0 ? 'CGST_SGST' : 'NONE';

          await upsertVoucherWithItems(tx, {
            companyId: targetCompanyId,
            voucherType,
            voucherNumber,
            voucherDate,
            referenceNumber: firstTag(block, 'REFERENCE'),
            partyName,
            partyGstin: firstTag(block, 'PARTYGSTIN'),
            placeOfSupply: firstTag(block, 'PLACEOFSUPPLY'),
            taxRegime,
            taxableAmount,
            cgstAmount,
            sgstAmount,
            igstAmount,
            grandTotal: grandTotal || taxableAmount + cgstAmount + sgstAmount + igstAmount,
            narration: firstTag(block, 'NARRATION'),
            tallyVoucherGuid: firstTag(block, 'GUID'),
            tallySyncStatus: 'Synced',
            items: items.length > 0 ? items : undefined,
          });
          counts.vouchers++;
        }
      }

      const totalProcessed = Object.values(counts).reduce((a, b) => a + b, 0);
      const syncLogId = await createTallySyncLog(tx, {
        companyId: targetCompanyId,
        syncDirection: 'IMPORT_FROM_TALLY',
        entityType: 'tally_xml_envelope',
        sourceFormat: 'XML',
        sourceRef: options?.sourceRef || '',
        status: 'SUCCESS',
        recordsProcessed: totalProcessed,
        payloadSummary: JSON.stringify(counts),
      });

      return { syncLogId, companyId: targetCompanyId, counts };
    });
  } catch (err) {
    await createTallySyncLog(db, {
      companyId: targetCompanyId,
      syncDirection: 'IMPORT_FROM_TALLY',
      entityType: 'tally_xml_envelope',
      sourceFormat: 'XML',
      sourceRef: options?.sourceRef || '',
      status: 'FAILED',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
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
  (async () => {
    const args = parseCliArgs(process.argv.slice(2));
    const format = args.format;
    const filePath = args.file;

    if (!format || !filePath) {
      console.error(
        'Usage: node src/ingest.ts --format <json|csv|tally-xml|xlsx> --file <path> [--entity <csvEntity>] [--company-code <code>] [--db <sqliteOrPgUrl>]'
      );
      process.exit(1);
    }

    const resolvedFile = path.resolve(process.cwd(), filePath);
    const { db } = await openDatabase(args.db);

    try {
      if (format === 'xlsx') {
        const xlsxBuffer = fs.readFileSync(resolvedFile);
        const report = await ingestXlsxWorkbook(db, xlsxBuffer, {
          companyCode: args['company-code'],
          sourceRef: path.basename(resolvedFile),
        });
        console.log('[Ingest XLSX Success]', JSON.stringify(report, null, 2));
      } else {
        const content = fs.readFileSync(resolvedFile, 'utf-8');
        let summary: IngestSummary;
        if (format === 'json') {
          summary = await ingestJsonPayload(db, JSON.parse(content) as JsonIngestPayload, {
            companyCode: args['company-code'],
            sourceRef: resolvedFile,
          });
        } else if (format === 'csv') {
          const entity = args.entity as CsvEntityType | undefined;
          if (!entity) {
            throw new Error('--entity is required when --format csv is used');
          }
          summary = await ingestCsvContent(db, entity, content, {
            companyCode: args['company-code'],
            sourceRef: resolvedFile,
          });
        } else if (format === 'tally-xml') {
          summary = await ingestTallyXml(db, content, {
            companyCode: args['company-code'],
            sourceRef: resolvedFile,
          });
        } else {
          throw new Error(`Unsupported --format: ${format}. Use json, csv, tally-xml, or xlsx.`);
        }

        console.log('[Ingest Success]', JSON.stringify(summary, null, 2));
      }
    } finally {
      await db.close();
    }
  })().catch((err) => {
    console.error('[Ingest Error]', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
