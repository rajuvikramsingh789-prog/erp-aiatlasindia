import type { DbClient } from './dbClient.ts';
import { validateGstinFormat, type TaxRegime, type VoucherItemInput } from './gst.ts';
import {
  createTallySyncLog,
  getActiveCompany,
  getCompanyByCode,
  recalculateItemStockFromMovements,
  recordStockMovement,
  upsertCompany,
  upsertGodown,
  upsertInventoryItem,
  upsertLedger,
  upsertVoucherWithItems,
  type CompanyInput,
  type LedgerGroup,
  type LedgerInput,
  type MovementType,
  type VoucherInput,
  type VoucherType,
} from './repositories.ts';
import { upsertUnit } from './syncRepository.ts';
import {
  normalizeExcelDate,
  parseExcelAmount,
  readXlsxWorkbook,
  type XlsxSheet,
} from './xlsxReader.ts';

export interface SheetMappingEntry {
  sheetName: string;
  target: string;
  action: 'imported' | 'merged' | 'skipped';
  rowCount: number;
  importedCount: number;
  note: string;
}

export interface XlsxIngestReport {
  syncLogId: number;
  companyId: number;
  companyName: string;
  status: 'SUCCESS' | 'PARTIAL';
  counts: {
    units: number;
    godowns: number;
    ledgers: number;
    inventory_items: number;
    stock_movements: number;
    vouchers: number;
  };
  skippedSheets: Array<{ sheetName: string; rowCount: number; reason: string }>;
  sheetBreakdown: SheetMappingEntry[];
  warnings: string[];
  failedRows: number;
}

export interface XlsxIngestOptions {
  companyCode?: string;
  fallbackCompany?: CompanyInput;
  sourceRef?: string;
}

function slugSkuFromName(name: string): string {
  const clean = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return clean ? `ITEM-${clean}` : 'ITEM-UNNAMED';
}

function normalizeUom(raw: string): string {
  const clean = raw.trim().toUpperCase();
  if (!clean) return 'PCS';
  if (clean === 'LTRS') return 'LTR';
  if (clean === 'KGS') return 'KG';
  return clean;
}

function buildHeaderIndex(headers: string[]): Map<string, number> {
  const map = new Map<string, number>();
  headers.forEach((h, idx) => {
    const norm = h.replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    if (norm && !map.has(norm)) {
      map.set(norm, idx);
    }
  });
  return map;
}

function cell(row: string[], headerMap: Map<string, number>, ...candidates: string[]): string {
  for (const cand of candidates) {
    const idx = headerMap.get(cand.toLowerCase());
    if (idx !== undefined) {
      return (row[idx] ?? '').trim();
    }
  }
  return '';
}

function mapCanonicalLedgerGroup(rawGroup: string): LedgerGroup | null {
  const g = rawGroup.trim().toLowerCase();
  if (!g) return null;
  if (g.includes('sundry debtor')) return 'Sundry Debtors';
  if (g.includes('sundry creditor')) return 'Sundry Creditors';
  if (g === 'sales' || g.includes('sales account')) return 'Sales';
  if (g === 'purchase' || g.includes('purchase account')) return 'Purchase';
  if (g.includes('duties') || g.includes('tax') || g.includes('gst')) return 'Tax/GST';
  if (g.includes('bank') || g.includes('cash')) return 'Cash/Bank';
  return null;
}

function mapVoucherTypeName(rawType: string): { voucherType: VoucherType; prefixHint: string } | null {
  const t = rawType.trim().toLowerCase();
  if (!t) return null;
  if (t === 'pos') return { voucherType: 'Sales', prefixHint: 'POS' };
  if (t.includes('sale')) return { voucherType: 'Sales', prefixHint: '' };
  if (t.includes('purchase')) return { voucherType: 'Purchase', prefixHint: '' };
  if (t.includes('payment')) return { voucherType: 'Payment', prefixHint: '' };
  if (t.includes('receipt')) return { voucherType: 'Receipt', prefixHint: '' };
  if (t.includes('stock journal')) return { voucherType: 'Stock Journal', prefixHint: '' };
  return null;
}

interface MergedItemDraft {
  itemName: string;
  sku: string;
  uom: string;
  unitCost: number;
  sellingPrice: number;
  taxRate: number;
  openingStock?: number;
  godownName?: string;
}

interface MergedLedgerDraft {
  ledgerName: string;
  ledgerGroup: LedgerGroup;
  gstin: string;
  stateName: string;
  city: string;
  contactPerson: string;
  phone: string;
  openingBalance: number;
  openingBalanceType: 'Dr' | 'Cr';
  overdueAmount: number;
  oldestBillRef: string;
  oldestBillDate: string;
  status: string;
}

interface ParsedStockMoveLine {
  itemName: string;
  quantity: number;
  rate: number;
  uom: string;
  godownName: string;
  flow: 'CONSUMPTION' | 'PRODUCTION';
  changeMode: string;
}

interface ParsedVoucherGroup {
  voucherType: VoucherType;
  canonicalNumber: string;
  voucherDate: string;
  partyName: string;
  partyGstin: string;
  placeOfSupply: string;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  grandTotal: number;
  narrationParts: string[];
  billRef: string;
  items: VoucherItemInput[];
  stockMoveLines: ParsedStockMoveLine[];
}

function classifySheetKind(sheet: XlsxSheet): string {
  const firstRow = sheet.rows[0] || [];
  if (sheet.rows.length <= 1 || firstRow.length === 0) return 'empty';
  const hdrs = firstRow.map((h) => h.replace(/\s+/g, ' ').trim().toLowerCase());
  const has = (sub: string) => hdrs.some((h) => h.includes(sub));

  if (hdrs.includes('symbol') && has('type of unit')) return 'units';
  if (sheet.name.toLowerCase().includes('godown') || (hdrs.includes('name') && hdrs.includes('address') && !has('group name'))) {
    return 'godowns';
  }
  if (
    has('attendance') ||
    sheet.name.toLowerCase().includes('payroll') ||
    sheet.name.toLowerCase().includes('employee') ||
    has('employee')
  ) {
    return 'unsupported_hr_payroll';
  }
  if (sheet.name.toLowerCase() === 'cost centre' || (hdrs.length === 1 && hdrs[0] === 'name')) return 'unsupported_cost_centre';
  if (sheet.name.toLowerCase().includes('sales order') || has('order no.')) return 'unsupported_sales_order';
  if (has('bom name')) return 'stock_bom';
  if (has('price level')) return 'stock_price_list';
  if (has('standard cost')) return 'stock_std_rates';
  if (has('igst') && has('cgst') && has('stock item')) return 'stock_gst_rates';
  if (has('mrp') && has('stock item')) return 'stock_mrp';
  if (has('unit of measurement') && has('quantity') && !has('voucher')) return 'stock_opening_list';
  if (has('customer name') && has('gstin')) return 'ledger_customer_gstin';
  if (hdrs.includes('group name') && hdrs.includes('name')) return 'ledger_master';
  if (has('consumption/production')) return 'inventory_voucher';
  if (has('voucher type') || has('vch type') || (has('vch date') && has('ledger name'))) return 'voucher_sheet';
  return 'unknown';
}

function mergeItem(
  itemMap: Map<string, MergedItemDraft>,
  itemName: string,
  patch: Partial<Omit<MergedItemDraft, 'itemName' | 'sku'>>
): MergedItemDraft {
  const cleanName = itemName.trim();
  const key = cleanName.toLowerCase();
  const existing = itemMap.get(key) ?? {
    itemName: cleanName,
    sku: slugSkuFromName(cleanName),
    uom: 'PCS',
    unitCost: 0,
    sellingPrice: 0,
    taxRate: 0,
  };
  if (patch.uom && patch.uom !== 'PCS') existing.uom = patch.uom;
  else if (!existing.uom && patch.uom) existing.uom = patch.uom;
  if (patch.unitCost && patch.unitCost > 0) existing.unitCost = patch.unitCost;
  if (patch.sellingPrice && patch.sellingPrice > 0) existing.sellingPrice = patch.sellingPrice;
  if (patch.taxRate !== undefined && patch.taxRate > 0) existing.taxRate = patch.taxRate;
  if (patch.openingStock !== undefined) existing.openingStock = patch.openingStock;
  if (patch.godownName) existing.godownName = patch.godownName;
  itemMap.set(key, existing);
  return existing;
}

function mergeLedger(
  ledgerMap: Map<string, MergedLedgerDraft>,
  ledgerName: string,
  ledgerGroup: LedgerGroup,
  patch: Partial<Omit<MergedLedgerDraft, 'ledgerName' | 'ledgerGroup'>>
): void {
  const cleanName = ledgerName.trim();
  const key = cleanName.toLowerCase();
  const existing = ledgerMap.get(key) ?? {
    ledgerName: cleanName,
    ledgerGroup,
    gstin: '',
    stateName: '',
    city: '',
    contactPerson: '',
    phone: '',
    openingBalance: 0,
    openingBalanceType: 'Dr' as const,
    overdueAmount: 0,
    oldestBillRef: '',
    oldestBillDate: '',
    status: 'Active',
  };
  // Keep stronger specific group over fallback
  if (existing.ledgerGroup === 'Sundry Creditors' && ledgerGroup === 'Sundry Debtors') {
    existing.ledgerGroup = ledgerGroup;
  }
  if (patch.gstin) existing.gstin = patch.gstin;
  if (patch.stateName) existing.stateName = patch.stateName;
  if (patch.city) existing.city = patch.city;
  if (patch.contactPerson) existing.contactPerson = patch.contactPerson;
  if (patch.phone) existing.phone = patch.phone;
  if (patch.openingBalance !== undefined && patch.openingBalance > 0) {
    existing.openingBalance = patch.openingBalance;
    if (patch.openingBalanceType) existing.openingBalanceType = patch.openingBalanceType;
  }
  if (patch.overdueAmount !== undefined && patch.overdueAmount > 0) {
    existing.overdueAmount = Math.max(existing.overdueAmount, patch.overdueAmount);
  }
  if (patch.oldestBillRef && (!existing.oldestBillDate || (patch.oldestBillDate && patch.oldestBillDate < existing.oldestBillDate))) {
    existing.oldestBillRef = patch.oldestBillRef;
    existing.oldestBillDate = patch.oldestBillDate || existing.oldestBillDate;
  }
  ledgerMap.set(key, existing);
}

/**
 * Parses and idempotently ingests a real TallyHelp / TallyPrime .xlsx workbook (e.g. ERP_Masterbook.xlsx)
 * into SQLite without fabricating missing data, logging full counts and skipped/unmapped sheets to tally_sync_logs.
 */
export async function ingestXlsxWorkbook(
  db: DbClient,
  fileInput: Buffer | string,
  options?: XlsxIngestOptions
): Promise<XlsxIngestReport> {
  const workbook = readXlsxWorkbook(fileInput);
  const warnings: string[] = [];
  const skippedSheets: Array<{ sheetName: string; rowCount: number; reason: string }> = [];
  const sheetBreakdown: SheetMappingEntry[] = [];
  let failedRows = 0;

  let company = options?.companyCode ? await getCompanyByCode(db, options.companyCode) : await getActiveCompany(db);
  if (!company && options?.fallbackCompany?.name?.trim()) {
    company = await upsertCompany(db, options.fallbackCompany);
  }
  if (!company) {
    throw new Error(
      'No active company found in database. Create/activate a company or pass --company-code before XLSX ingestion.'
    );
  }

  // Pre-seed itemMap with existing DB items so updates preserve prior real fields cleanly
  const itemMap = new Map<string, MergedItemDraft>();
  const existingDbItems = await db.queryAll<{
    sku: string;
    item_name: string;
    uom: string;
    unit_cost: number;
    selling_price: number;
    tax_rate: number;
    opening_stock: number;
  }>(
    'SELECT sku, item_name, uom, unit_cost, selling_price, tax_rate, opening_stock FROM inventory_items WHERE company_id = ?',
    [company.id]
  );
  for (const row of existingDbItems) {
    itemMap.set(row.item_name.trim().toLowerCase(), {
      itemName: row.item_name.trim(),
      sku: row.sku,
      uom: row.uom,
      unitCost: row.unit_cost,
      sellingPrice: row.selling_price,
      taxRate: row.tax_rate,
      openingStock: row.opening_stock,
    });
  }

  const unitsToSave: Array<{ symbol: string; formalName: string }> = [];
  const godownsToSave = new Map<string, { name: string; address: string; city: string }>();
  const ledgerMap = new Map<string, MergedLedgerDraft>();
  const voucherMap = new Map<string, ParsedVoucherGroup>();

  // Helper to key vouchers uniquely by (voucherType, canonicalNumber) without colliding across distinct dates
  const dateCollisionKeys = new Map<string, string>();
  function resolveCanonicalVoucherKey(
    voucherType: VoucherType,
    rawNumber: string,
    voucherDate: string,
    prefixHint = ''
  ): { canonicalNumber: string; mapKey: string } {
    const cleanNum = rawNumber.trim();
    const prefixed = prefixHint && !cleanNum.toUpperCase().startsWith(prefixHint) ? `${prefixHint}-${cleanNum}` : cleanNum;
    const baseIdentity = `${voucherType}::${prefixed}`;
    const existingDate = dateCollisionKeys.get(baseIdentity);
    if (!existingDate || existingDate === voucherDate) {
      dateCollisionKeys.set(baseIdentity, voucherDate);
      return { canonicalNumber: prefixed, mapKey: `${baseIdentity}::${voucherDate}` };
    }
    const disambiguated = `${prefixed}@${voucherDate}`;
    return { canonicalNumber: disambiguated, mapKey: `${voucherType}::${disambiguated}::${voucherDate}` };
  }

  for (const sheet of workbook.sheets) {
    const kind = classifySheetKind(sheet);
    const dataRows = sheet.rows.slice(1);
    const hdr = buildHeaderIndex(sheet.rows[0] || []);

    if (kind === 'empty') {
      skippedSheets.push({ sheetName: sheet.name, rowCount: 0, reason: 'Empty worksheet (0 data rows)' });
      sheetBreakdown.push({ sheetName: sheet.name, target: 'none', action: 'skipped', rowCount: 0, importedCount: 0, note: 'Empty sheet' });
      continue;
    }

    if (kind === 'unsupported_hr_payroll') {
      const reason = 'HR/Payroll/Attendance schema not implemented in SQLite tables (001..004)';
      skippedSheets.push({ sheetName: sheet.name, rowCount: dataRows.length, reason });
      sheetBreakdown.push({ sheetName: sheet.name, target: 'unsupported', action: 'skipped', rowCount: dataRows.length, importedCount: 0, note: reason });
      continue;
    }

    if (kind === 'unsupported_cost_centre') {
      const reason = 'Cost Centre hierarchy table not implemented in SQLite schema (001..004)';
      skippedSheets.push({ sheetName: sheet.name, rowCount: dataRows.length, reason });
      sheetBreakdown.push({ sheetName: sheet.name, target: 'unsupported', action: 'skipped', rowCount: dataRows.length, importedCount: 0, note: reason });
      continue;
    }

    if (kind === 'unsupported_sales_order') {
      const reason = 'Sales Order table not implemented in SQLite schema (001..004); skipped to avoid treating orders as posted sales';
      skippedSheets.push({ sheetName: sheet.name, rowCount: dataRows.length, reason });
      sheetBreakdown.push({ sheetName: sheet.name, target: 'unsupported', action: 'skipped', rowCount: dataRows.length, importedCount: 0, note: reason });
      continue;
    }

    if (kind === 'unknown') {
      const reason = `Unrecognized column layout (${(sheet.rows[0] || []).slice(0, 5).join(', ')})`;
      skippedSheets.push({ sheetName: sheet.name, rowCount: dataRows.length, reason });
      sheetBreakdown.push({ sheetName: sheet.name, target: 'unsupported', action: 'skipped', rowCount: dataRows.length, importedCount: 0, note: reason });
      continue;
    }

    if (kind === 'units') {
      let count = 0;
      let compoundSkipped = 0;
      for (const r of dataRows) {
        const symbol = cell(r, hdr, 'symbol');
        const unitType = cell(r, hdr, 'type of unit').toLowerCase();
        if (!symbol || unitType === 'compound') {
          if (unitType === 'compound') compoundSkipped += 1;
          continue;
        }
        unitsToSave.push({ symbol: normalizeUom(symbol), formalName: cell(r, hdr, 'formal name') });
        count += 1;
      }
      if (compoundSkipped > 0) {
        warnings.push(`Sheet "${sheet.name}": skipped ${compoundSkipped} compound unit conversion row(s) (schema units table stores base symbols only).`);
      }
      sheetBreakdown.push({ sheetName: sheet.name, target: 'units', action: 'imported', rowCount: dataRows.length, importedCount: count, note: `${count} simple unit(s)` });
      continue;
    }

    if (kind === 'godowns') {
      let count = 0;
      for (const r of dataRows) {
        const name = cell(r, hdr, 'name');
        if (!name) continue;
        const address = cell(r, hdr, 'address');
        const parts = address.split(',').map((p) => p.trim()).filter(Boolean);
        const city = parts.length > 1 ? parts[parts.length - 1] : '';
        godownsToSave.set(name.toLowerCase(), { name, address, city });
        count += 1;
      }
      sheetBreakdown.push({ sheetName: sheet.name, target: 'godowns', action: 'imported', rowCount: dataRows.length, importedCount: count, note: `${count} godown(s)` });
      continue;
    }

    if (kind === 'stock_opening_list') {
      let count = 0;
      for (const r of dataRows) {
        const itemName = cell(r, hdr, 'item name');
        if (!itemName) continue;
        const uom = normalizeUom(cell(r, hdr, 'unit of measurement'));
        const qty = parseExcelAmount(cell(r, hdr, 'quantity')).amount;
        const rate = parseExcelAmount(cell(r, hdr, 'rate')).amount;
        mergeItem(itemMap, itemName, { uom, unitCost: rate, openingStock: qty });
        count += 1;
      }
      sheetBreakdown.push({ sheetName: sheet.name, target: 'inventory_items', action: 'imported', rowCount: dataRows.length, importedCount: count, note: `${count} opening stock items` });
      continue;
    }

    if (kind === 'stock_std_rates') {
      let count = 0;
      let activeItem = '';
      let activeUom = 'PCS';
      for (const r of dataRows) {
        const rawName = cell(r, hdr, 'name');
        if (rawName) {
          activeItem = rawName;
          activeUom = normalizeUom(cell(r, hdr, 'units') || activeUom);
        }
        if (!activeItem) continue;
        const stdCost = parseExcelAmount(cell(r, hdr, 'standard cost - rate')).amount;
        const stdSell = parseExcelAmount(cell(r, hdr, 'standard selling price - rate')).amount;
        if (stdCost > 0 || stdSell > 0) {
          mergeItem(itemMap, activeItem, { uom: activeUom, unitCost: stdCost, sellingPrice: stdSell });
          count += 1;
        }
      }
      sheetBreakdown.push({ sheetName: sheet.name, target: 'inventory_items', action: 'merged', rowCount: dataRows.length, importedCount: count, note: 'Merged latest standard cost & selling prices' });
      continue;
    }

    if (kind === 'stock_gst_rates') {
      let count = 0;
      for (const r of dataRows) {
        const itemName = cell(r, hdr, 'stock item');
        if (!itemName) continue;
        const uom = normalizeUom(cell(r, hdr, 'uom'));
        const igst = parseExcelAmount(cell(r, hdr, 'igst')).amount;
        if (igst >= 0 && igst <= 100) {
          mergeItem(itemMap, itemName, { uom, taxRate: igst });
          count += 1;
        } else {
          failedRows += 1;
          warnings.push(`Sheet "${sheet.name}": invalid tax_rate ${igst} for item "${itemName}"`);
        }
      }
      sheetBreakdown.push({ sheetName: sheet.name, target: 'inventory_items', action: 'merged', rowCount: dataRows.length, importedCount: count, note: 'Merged GST tax slabs' });
      continue;
    }

    if (kind === 'stock_mrp') {
      let count = 0;
      for (const r of dataRows) {
        const itemName = cell(r, hdr, 'stock item');
        if (!itemName) continue;
        const uom = normalizeUom(cell(r, hdr, 'uom'));
        const mrp = parseExcelAmount(cell(r, hdr, 'mrp (₹)')).amount;
        mergeItem(itemMap, itemName, { uom, sellingPrice: mrp });
        count += 1;
      }
      sheetBreakdown.push({ sheetName: sheet.name, target: 'inventory_items', action: 'merged', rowCount: dataRows.length, importedCount: count, note: 'Merged MRP selling prices' });
      continue;
    }

    if (kind === 'stock_price_list') {
      let count = 0;
      let activeItem = '';
      let activeUom = 'PCS';
      for (const r of dataRows) {
        const rawName = cell(r, hdr, 'name');
        if (rawName) {
          activeItem = rawName;
          activeUom = normalizeUom(cell(r, hdr, 'units') || activeUom);
          const rate = parseExcelAmount(cell(r, hdr, 'price list rate')).amount;
          const existing = itemMap.get(activeItem.toLowerCase());
          mergeItem(itemMap, activeItem, {
            uom: activeUom,
            sellingPrice: existing?.sellingPrice ? undefined : rate,
          });
          count += 1;
        }
      }
      warnings.push(`Sheet "${sheet.name}": imported parent items; quantity-slab price tiers require a dedicated price_lists table.`);
      sheetBreakdown.push({ sheetName: sheet.name, target: 'inventory_items', action: 'merged', rowCount: dataRows.length, importedCount: count, note: 'Merged base items (quantity slabs unmapped)' });
      continue;
    }

    if (kind === 'stock_bom') {
      let count = 0;
      for (const r of dataRows) {
        const itemName = cell(r, hdr, 'item name');
        if (itemName) {
          mergeItem(itemMap, itemName, { uom: normalizeUom(cell(r, hdr, 'unit')) });
          count += 1;
        }
        const loc = cell(r, hdr, 'location');
        if (loc) godownsToSave.set(loc.toLowerCase(), { name: loc, address: '', city: '' });
      }
      warnings.push(`Sheet "${sheet.name}": imported finished hamper items & godowns; multi-line BOM component recipes require a dedicated bom_items table.`);
      sheetBreakdown.push({ sheetName: sheet.name, target: 'inventory_items', action: 'merged', rowCount: dataRows.length, importedCount: count, note: 'Finished items + godowns imported (BOM recipes unmapped)' });
      continue;
    }

    if (kind === 'ledger_customer_gstin') {
      let count = 0;
      for (const r of dataRows) {
        const name = cell(r, hdr, 'customer name');
        if (!name) continue;
        const rawGstin = cell(r, hdr, 'gstin');
        const gstCheck = rawGstin ? validateGstinFormat(rawGstin) : null;
        if (rawGstin && gstCheck && !gstCheck.valid) {
          failedRows += 1;
          warnings.push(`Sheet "${sheet.name}": "${name}" GSTIN "${rawGstin}" failed format check (${gstCheck.reason}); left blank instead of storing invalid GSTIN.`);
        }
        mergeLedger(ledgerMap, name, 'Sundry Debtors', {
          gstin: gstCheck?.valid ? gstCheck.gstin : '',
        });
        count += 1;
      }
      sheetBreakdown.push({ sheetName: sheet.name, target: 'ledgers', action: 'merged', rowCount: dataRows.length, importedCount: count, note: `${count} customer ledger(s) checked` });
      continue;
    }

    if (kind === 'ledger_master') {
      let count = 0;
      let activeLedgerKey = '';
      let activeGroupValid = false;
      let billOverdueSum = 0;
      let earliestDate = '';
      let earliestRef = '';
      let lastAddrLine = '';

      const flushActiveLedgerBills = () => {
        if (!activeLedgerKey || !activeGroupValid) return;
        const entry = ledgerMap.get(activeLedgerKey);
        if (!entry) return;
        if (billOverdueSum > 0) entry.overdueAmount = Math.max(entry.overdueAmount, billOverdueSum);
        if (earliestRef) entry.oldestBillRef = earliestRef;
        if (earliestDate) entry.oldestBillDate = earliestDate;
        if (!entry.city && lastAddrLine && !/street|phase|cross|road|sector/i.test(lastAddrLine)) {
          entry.city = lastAddrLine;
        }
      };

      for (const r of dataRows) {
        const name = cell(r, hdr, 'name');
        const rawGroup = cell(r, hdr, 'group name');
        if (name) {
          flushActiveLedgerBills();
          billOverdueSum = 0;
          earliestDate = '';
          earliestRef = '';
          lastAddrLine = '';

          const mappedGroup = mapCanonicalLedgerGroup(rawGroup);
          if (!mappedGroup) {
            activeLedgerKey = '';
            activeGroupValid = false;
            failedRows += 1;
            warnings.push(`Sheet "${sheet.name}": skipped ledger "${name}" with unmapped Tally group "${rawGroup}"`);
            continue;
          }
          activeLedgerKey = name.toLowerCase();
          activeGroupValid = true;

          const openBal = parseExcelAmount(cell(r, hdr, 'ledger - opening balance'));
          const openType = cell(r, hdr, 'ledger opening balance - dr/cr').toLowerCase() === 'cr' ? 'Cr' : 'Dr';
          const stateName = cell(r, hdr, 'state');
          const primaryPhone = cell(r, hdr, 'primary mobile no.');
          const waPhone = cell(r, hdr, 'multiple mobile nos. - mobile no.');
          const isDefaultWa = cell(r, hdr, 'multiple mobile nos. - is default whatsapp no.').toLowerCase() === 'yes';
          const contactName = cell(r, hdr, 'multiple mobile nos. - contact name', "bank account details - a/c holder's name");
          const addr = cell(r, hdr, 'address');
          if (addr) lastAddrLine = addr;

          mergeLedger(ledgerMap, name, mappedGroup, {
            openingBalance: openBal.amount,
            openingBalanceType: openType,
            stateName,
            phone: primaryPhone || (isDefaultWa ? waPhone : ''),
            contactPerson: contactName !== 'Primary' ? contactName : '',
          });
          count += 1;
        }

        if (activeGroupValid) {
          const billDate = normalizeExcelDate(cell(r, hdr, 'bill - date'));
          const billName = cell(r, hdr, 'bill - name');
          const billAmt = parseExcelAmount(cell(r, hdr, 'bill - amount')).amount;
          const addrCont = cell(r, hdr, 'address');
          if (addrCont) lastAddrLine = addrCont;
          if (billAmt > 0) {
            billOverdueSum += billAmt;
          }
          if (billName && (!earliestDate || (billDate && billDate < earliestDate))) {
            earliestDate = billDate;
            earliestRef = billName;
          }
          const contact = cell(r, hdr, 'multiple mobile nos. - contact name');
          const mobile = cell(r, hdr, 'multiple mobile nos. - mobile no.');
          const isWa = cell(r, hdr, 'multiple mobile nos. - is default whatsapp no.').toLowerCase() === 'yes';
          if (isWa && mobile) {
            const entry = ledgerMap.get(activeLedgerKey);
            if (entry) {
              if (!entry.phone) entry.phone = mobile;
              if (!entry.contactPerson && contact && contact !== 'Primary') entry.contactPerson = contact;
            }
          }
        }
      }
      flushActiveLedgerBills();
      sheetBreakdown.push({ sheetName: sheet.name, target: 'ledgers', action: 'merged', rowCount: dataRows.length, importedCount: count, note: `${count} canonical ledger(s)` });
      continue;
    }

    if (kind === 'inventory_voucher') {
      let currentKey = '';
      let count = 0;
      for (const r of dataRows) {
        const rawDate = normalizeExcelDate(cell(r, hdr, 'voucher date'));
        const rawNum = cell(r, hdr, 'voucher number');
        const rawType = cell(r, hdr, 'voucher type name');
        if (rawDate || rawNum || rawType) {
          const vTypeInfo = mapVoucherTypeName(rawType || 'Stock Journal');
          if (!vTypeInfo) continue;
          const vDate = rawDate || new Date().toISOString().slice(0, 10);
          const { canonicalNumber, mapKey } = resolveCanonicalVoucherKey(vTypeInfo.voucherType, rawNum || '1', vDate, 'SJ');
          currentKey = mapKey;
          if (!voucherMap.has(currentKey)) {
            voucherMap.set(currentKey, {
              voucherType: vTypeInfo.voucherType,
              canonicalNumber,
              voucherDate: vDate,
              partyName: '',
              partyGstin: '',
              placeOfSupply: '',
              taxableAmount: 0,
              cgstAmount: 0,
              sgstAmount: 0,
              igstAmount: 0,
              grandTotal: 0,
              narrationParts: [`Imported from ${sheet.name}`],
              billRef: '',
              items: [],
              stockMoveLines: [],
            });
            count += 1;
          }
        }

        const vch = currentKey ? voucherMap.get(currentKey) : undefined;
        if (!vch) continue;
        const itemName = cell(r, hdr, 'item name');
        const qty = parseExcelAmount(cell(r, hdr, 'billed quantity')).amount;
        const rate = parseExcelAmount(cell(r, hdr, 'item rate')).amount;
        const uom = normalizeUom(cell(r, hdr, 'item rate per'));
        const godown = cell(r, hdr, 'item allocations - godown name');
        const dirRaw = cell(r, hdr, 'consumption/production (stock journal)').toLowerCase();
        const changeMode = cell(r, hdr, 'change mode');

        if (godown) godownsToSave.set(godown.toLowerCase(), { name: godown, address: '', city: '' });
        if (itemName && qty > 0) {
          const item = mergeItem(itemMap, itemName, { uom, unitCost: rate });
          const flow = dirRaw.includes('prod') ? 'PRODUCTION' : 'CONSUMPTION';
          vch.stockMoveLines.push({ itemName: item.itemName, quantity: qty, rate, uom: item.uom, godownName: godown, flow, changeMode });
          vch.items.push({
            lineNo: vch.items.length + 1,
            sku: item.sku,
            description: item.itemName,
            quantity: qty,
            uom: item.uom,
            rate,
            gstRate: 0,
            taxableValue: Number((qty * rate).toFixed(2)),
            godownName: godown,
          });
        }
      }
      sheetBreakdown.push({ sheetName: sheet.name, target: 'vouchers + stock_movements', action: 'imported', rowCount: dataRows.length, importedCount: count, note: `${count} Stock Journal voucher(s)` });
      continue;
    }

    if (kind === 'voucher_sheet') {
      const hasTwoColAmt = hdr.has('dr') && hdr.has('cr');
      const hasSignedSingleAmt = hdr.has('amount') && !hdr.has('drcr') && !hdr.has('ledger amount dr/cr');
      const hasTabularItems = hdr.has('party name');
      let currentKey = '';
      let autoCounter = 0;
      let count = 0;

      for (const r of dataRows) {
        if (r.every((c) => !c)) continue;

        const rawDate = normalizeExcelDate(cell(r, hdr, 'voucher date', 'vch date', 'date'));
        const rawType = cell(r, hdr, 'voucher type name', 'voucher type', 'vch type');
        const rawNum = cell(r, hdr, 'voucher number', 'invoice number', 'num');
        const startsNewVoucher = Boolean(rawDate || rawNum || rawType);

        if (startsNewVoucher) {
          const defaultType = hasTwoColAmt || hasSignedSingleAmt ? 'Payment' : 'Sales';
          const mapped = mapVoucherTypeName(rawType || defaultType);
          if (!mapped) {
            currentKey = '';
            failedRows += 1;
            warnings.push(`Sheet "${sheet.name}": skipped unsupported voucher type "${rawType}"`);
            continue;
          }
          autoCounter += 1;
          const vDate = rawDate || new Date().toISOString().slice(0, 10);
          const fallbackNum = rawNum || `UDU-${vDate.replace(/-/g, '')}-${autoCounter}`;
          const prefixHint =
            mapped.prefixHint || (hasTwoColAmt || hasSignedSingleAmt ? 'EXP' : '');
          const { canonicalNumber, mapKey } = resolveCanonicalVoucherKey(
            mapped.voucherType,
            fallbackNum,
            vDate,
            prefixHint
          );
          currentKey = mapKey;
          if (!voucherMap.has(currentKey)) {
            voucherMap.set(currentKey, {
              voucherType: mapped.voucherType,
              canonicalNumber,
              voucherDate: vDate,
              partyName: '',
              partyGstin: '',
              placeOfSupply: '',
              taxableAmount: 0,
              cgstAmount: 0,
              sgstAmount: 0,
              igstAmount: 0,
              grandTotal: 0,
              narrationParts: [
                mapped.prefixHint ? `[${mapped.prefixHint}] Sheet: ${sheet.name}` : `Sheet: ${sheet.name}`,
              ],
              billRef: cell(r, hdr, 'bill name'),
              items: [],
              stockMoveLines: [],
            });
            count += 1;
          }
        }

        const vch = currentKey ? voucherMap.get(currentKey) : undefined;
        if (!vch) continue;

        // Tabular Invoice Format (Party Name, Invoice Value, SGST, CGST, inline items)
        if (hasTabularItems) {
          const party = cell(r, hdr, 'party name');
          if (party && !vch.partyName) vch.partyName = party;
          const gstinRaw = cell(r, hdr, 'gstin/uin');
          if (gstinRaw && validateGstinFormat(gstinRaw).valid) vch.partyGstin = gstinRaw.toUpperCase();
          const pos = cell(r, hdr, 'place of supply', 'state');
          if (pos && !vch.placeOfSupply) vch.placeOfSupply = pos;

          const invVal = parseExcelAmount(cell(r, hdr, 'invoice value', 'invoice amt')).amount;
          if (invVal > 0 && vch.grandTotal === 0) vch.grandTotal = invVal;
          const salesAmt = parseExcelAmount(cell(r, hdr, 'sales amount')).amount;
          if (salesAmt > 0 && vch.taxableAmount === 0) vch.taxableAmount = salesAmt;

          const sgstCol = parseExcelAmount(cell(r, hdr, 'sgst', 'tax - sgst @ 9 %')).amount;
          const cgstCol = parseExcelAmount(cell(r, hdr, 'cgst', 'tax - cgst @ 9 %')).amount;
          const igstCol = parseExcelAmount(cell(r, hdr, 'igst')).amount;
          if (sgstCol > 0 && vch.items.length === 0) vch.sgstAmount = sgstCol;
          if (cgstCol > 0 && vch.items.length === 0) vch.cgstAmount = cgstCol;
          if (igstCol > 0 && vch.items.length === 0) vch.igstAmount = igstCol;

          const itemName = cell(r, hdr, 'item name');
          if (itemName) {
            const qty = parseExcelAmount(cell(r, hdr, 'quantity')).amount || 1;
            const rate = parseExcelAmount(cell(r, hdr, 'item rate', 'rate')).amount;
            const uom = normalizeUom(cell(r, hdr, 'item rate per', 'uom'));
            const itemAmt = parseExcelAmount(cell(r, hdr, 'item amount', 'value')).amount;
            const item = mergeItem(itemMap, itemName, { uom, sellingPrice: rate });
            const dupItem = vch.items.some((it) => it.sku === item.sku && it.quantity === qty);
            if (!dupItem) {
              vch.items.push({
                lineNo: vch.items.length + 1,
                sku: item.sku,
                description: item.itemName,
                quantity: qty,
                uom: item.uom,
                rate: rate || (qty > 0 ? itemAmt / qty : 0),
                taxableValue: itemAmt || qty * rate,
              });
            }
          }
          continue;
        }

        // Dr/Cr Ledger Rows + Optional Item Lines
        const ledgerName = cell(r, hdr, 'ledger name');
        const gstinRaw = cell(r, hdr, 'buyer/supplier - gstin/uin');
        if (gstinRaw && validateGstinFormat(gstinRaw).valid && !vch.partyGstin) {
          vch.partyGstin = gstinRaw.toUpperCase();
        }
        const pos = cell(r, hdr, 'buyer/supplier - place of supply', 'buyer/supplier - state');
        if (pos && !vch.placeOfSupply) vch.placeOfSupply = pos;

        const rawLedgerAmt = hasTwoColAmt
          ? cell(r, hdr, 'dr') || cell(r, hdr, 'cr')
          : cell(r, hdr, 'ledger amount', 'ledger amt', 'amount');
        const parsedAmt = parseExcelAmount(rawLedgerAmt);
        const drCr = hasTwoColAmt
          ? cell(r, hdr, 'dr')
            ? 'Dr'
            : 'Cr'
          : hasSignedSingleAmt
          ? parsedAmt.signedAmount < 0
            ? 'Cr'
            : 'Dr'
          : cell(r, hdr, 'ledger amount dr/cr', 'drcr').toLowerCase() === 'cr'
          ? 'Cr'
          : 'Dr';

        if (parsedAmt.foreignExpression) {
          vch.narrationParts.push(`FX: ${parsedAmt.foreignExpression} = ₹${parsedAmt.amount}`);
        }

        if (ledgerName) {
          const lLower = ledgerName.toLowerCase();
          if (lLower.includes('cgst')) {
            if (vch.cgstAmount === 0) vch.cgstAmount += parsedAmt.amount;
          } else if (lLower.includes('sgst')) {
            if (vch.sgstAmount === 0) vch.sgstAmount += parsedAmt.amount;
          } else if (lLower.includes('igst') || lLower === 'vat') {
            if (vch.igstAmount === 0) vch.igstAmount += parsedAmt.amount;
          } else if (
            lLower === 'sales' ||
            lLower.startsWith('sales ') ||
            lLower.startsWith('local sales') ||
            lLower === 'purchase' ||
            lLower.startsWith('purchase ')
          ) {
            if (startsNewVoucher || vch.taxableAmount === 0) {
              vch.taxableAmount += parsedAmt.amount;
            }
          } else if (lLower.includes('bank') || lLower === 'cash') {
            if (vch.grandTotal === 0) vch.grandTotal = parsedAmt.amount;
          } else {
            if (!vch.partyName) vch.partyName = ledgerName;
            if (parsedAmt.amount > vch.grandTotal) vch.grandTotal = parsedAmt.amount;
          }
        }

        // POS cash/card/cheque fallback when party ledger amount cell is blank
        if (vch.grandTotal === 0) {
          const posTotal =
            parseExcelAmount(cell(r, hdr, 'pos details - gift voucher amount')).amount +
            parseExcelAmount(cell(r, hdr, 'pos details - credit/debit card amount')).amount +
            parseExcelAmount(cell(r, hdr, 'pos details - cheque amount')).amount +
            parseExcelAmount(cell(r, hdr, 'pos details - cash amount')).amount;
          if (posTotal > 0) vch.grandTotal = posTotal;
        }

        const itemName = cell(r, hdr, 'item name');
        if (itemName) {
          const qty = parseExcelAmount(cell(r, hdr, 'billed quantity', 'quantity')).amount || 1;
          const rateParsed = parseExcelAmount(cell(r, hdr, 'item rate', 'rate'));
          const amtParsed = parseExcelAmount(cell(r, hdr, 'item amount', 'value'));
          const uom = normalizeUom(cell(r, hdr, 'item rate per', 'rate per', 'uom'));
          const godown = cell(r, hdr, 'item allocations - godown name');
          if (godown) godownsToSave.set(godown.toLowerCase(), { name: godown, address: '', city: '' });

          const item = mergeItem(itemMap, itemName, { uom, sellingPrice: rateParsed.amount });
          const dupItem = vch.items.some((it) => it.sku === item.sku && it.quantity === qty);
          if (!dupItem) {
            vch.items.push({
              lineNo: vch.items.length + 1,
              sku: item.sku,
              description: item.itemName,
              quantity: qty,
              uom: item.uom,
              rate: rateParsed.amount || (qty > 0 ? amtParsed.amount / qty : 0),
              taxableValue: amtParsed.amount || qty * rateParsed.amount,
              godownName: godown,
            });
          }
        }
        void drCr;
      }

      sheetBreakdown.push({ sheetName: sheet.name, target: 'vouchers + voucher_items', action: 'imported', rowCount: dataRows.length, importedCount: count, note: `${count} voucher(s) parsed` });
    }
  }

  // Persist everything inside a single ACID SQLite transaction
  const counts = {
    units: 0,
    godowns: 0,
    ledgers: 0,
    inventory_items: 0,
    stock_movements: 0,
    vouchers: 0,
  };

  try {
    return await db.transaction(async (tx) => {
      // Clear prior historical Stock Journal movements from the same XLSX keys BEFORE recalculating items
      for (const vch of voucherMap.values()) {
        if (vch.stockMoveLines.length === 0) continue;
        const refId = `${vch.voucherType}#${vch.canonicalNumber}`;
        await tx.execute("DELETE FROM stock_movements WHERE company_id = ? AND reference_type = 'XLSX_VOUCHER' AND reference_id = ?", [
          company.id,
          refId,
        ]);
      }

      for (const u of unitsToSave) {
        await upsertUnit(tx, { companyId: company.id, symbol: u.symbol, formalName: u.formalName });
        counts.units += 1;
      }

      for (const g of godownsToSave.values()) {
        await upsertGodown(tx, { companyId: company.id, name: g.name, address: g.address, city: g.city });
        counts.godowns += 1;
      }

      for (const item of itemMap.values()) {
        await upsertInventoryItem(tx, {
          companyId: company.id,
          sku: item.sku,
          itemName: item.itemName,
          uom: item.uom,
          taxRate: item.taxRate,
          unitCost: item.unitCost,
          sellingPrice: item.sellingPrice,
          openingStock: item.openingStock,
          godownName: item.godownName,
        });
        counts.inventory_items += 1;
      }

      for (const l of ledgerMap.values()) {
        const ledgerInput: LedgerInput = {
          companyId: company.id,
          ledgerName: l.ledgerName,
          ledgerGroup: l.ledgerGroup,
          gstin: l.gstin,
          stateName: l.stateName,
          city: l.city,
          contactPerson: l.contactPerson,
          phone: l.phone,
          openingBalance: l.openingBalance,
          openingBalanceType: l.openingBalanceType,
          currentBalance: l.openingBalance,
          overdueAmount: l.overdueAmount,
          oldestBillRef: l.oldestBillRef,
          oldestBillDate: l.oldestBillDate,
          status: l.status,
        };
        await upsertLedger(tx, ledgerInput);
        counts.ledgers += 1;
      }

      for (const vch of voucherMap.values()) {
        const itemsTaxable = vch.items.reduce((s, it) => s + Number(it.taxableValue ?? it.quantity * it.rate), 0);
        const taxableAmount = vch.taxableAmount > 0 ? Number(vch.taxableAmount.toFixed(2)) : Number(itemsTaxable.toFixed(2));
        const totalTax = vch.cgstAmount + vch.sgstAmount + vch.igstAmount;
        const derivedPct = taxableAmount > 0 && totalTax > 0 ? Number(((totalTax / taxableAmount) * 100).toFixed(2)) : 0;
        const taxRegime: TaxRegime =
          vch.voucherType === 'Payment' || vch.voucherType === 'Receipt' || vch.voucherType === 'Stock Journal'
            ? 'NONE'
            : vch.igstAmount > 0
            ? 'IGST'
            : vch.cgstAmount > 0 || vch.sgstAmount > 0
            ? 'CGST_SGST'
            : 'NONE';

        const normalizedItems: VoucherItemInput[] = vch.items.map((it, idx) => ({
          ...it,
          lineNo: idx + 1,
          gstRate: it.gstRate ?? derivedPct,
        }));

        const grandTotal =
          vch.grandTotal > 0 ? Number(vch.grandTotal.toFixed(2)) : Number((taxableAmount + totalTax).toFixed(2));

        const voucherInput: VoucherInput = {
          companyId: company.id,
          voucherType: vch.voucherType,
          voucherNumber: vch.canonicalNumber,
          voucherDate: vch.voucherDate,
          referenceNumber: vch.billRef,
          partyName: vch.partyName,
          partyGstin: vch.partyGstin,
          placeOfSupply: vch.placeOfSupply,
          taxRegime,
          taxableAmount,
          cgstAmount: Number(vch.cgstAmount.toFixed(2)),
          sgstAmount: Number(vch.sgstAmount.toFixed(2)),
          igstAmount: Number(vch.igstAmount.toFixed(2)),
          grandTotal,
          narration: Array.from(new Set(vch.narrationParts)).join(' | ').slice(0, 240),
          tallySyncStatus: 'Pending',
          items: normalizedItems.length > 0 ? normalizedItems : undefined,
        };
        await upsertVoucherWithItems(tx, voucherInput);
        counts.vouchers += 1;

        if (vch.stockMoveLines.length > 0) {
          const refId = `${vch.voucherType}#${vch.canonicalNumber}`;
          const prevAffected = await tx.queryAll<{ item_id: number }>(
            "SELECT DISTINCT item_id FROM stock_movements WHERE company_id = ? AND reference_type = 'XLSX_VOUCHER' AND reference_id = ?",
            [company.id, refId]
          );
          await tx.execute("DELETE FROM stock_movements WHERE company_id = ? AND reference_type = 'XLSX_VOUCHER' AND reference_id = ?", [
            company.id,
            refId,
          ]);
          for (const prev of prevAffected) {
            await recalculateItemStockFromMovements(tx, company.id, prev.item_id);
          }

          const isTransferVoucher = vch.stockMoveLines.some((l) => l.changeMode.toLowerCase().includes('transfer'));
          if (isTransferVoucher) {
            const consLines = vch.stockMoveLines.filter((l) => l.flow === 'CONSUMPTION');
            const prodLines = vch.stockMoveLines.filter((l) => l.flow === 'PRODUCTION');
            for (const c of consLines) {
              const matchProd = prodLines.find((p) => p.itemName === c.itemName && p.quantity === c.quantity);
              await recordStockMovement(tx, {
                companyId: company.id,
                sku: slugSkuFromName(c.itemName),
                movementType: 'TRANSFER',
                quantity: c.quantity,
                unitRate: c.rate,
                sourceGodownName: c.godownName,
                destinationGodownName: matchProd?.godownName || c.godownName,
                referenceType: 'XLSX_VOUCHER',
                referenceId: refId,
                narration: c.changeMode,
                movedAt: vch.voucherDate,
                allowNegativeStock: true,
              });
              counts.stock_movements += 1;
            }
          } else {
            for (const line of vch.stockMoveLines) {
              const movementType: MovementType = line.flow === 'PRODUCTION' ? 'IN' : 'OUT';
              const mv = await recordStockMovement(tx, {
                companyId: company.id,
                sku: slugSkuFromName(line.itemName),
                movementType,
                quantity: line.quantity,
                unitRate: line.rate,
                sourceGodownName: movementType === 'OUT' ? line.godownName : undefined,
                destinationGodownName: movementType === 'IN' ? line.godownName : undefined,
                referenceType: 'XLSX_VOUCHER',
                referenceId: refId,
                narration: line.changeMode || line.flow,
                movedAt: vch.voucherDate,
                allowNegativeStock: true,
              });
              if (mv.newStock < 0) {
                warnings.push(`Historical Stock Journal ${refId}: ${slugSkuFromName(line.itemName)} reached ${mv.newStock} (no prior opening stock in source sheet).`);
              }
              counts.stock_movements += 1;
            }
          }
        }
      }

      const totalProcessed = Object.values(counts).reduce((a, b) => a + b, 0);
      const status: 'SUCCESS' | 'PARTIAL' = skippedSheets.length > 0 || failedRows > 0 ? 'PARTIAL' : 'SUCCESS';
      const summaryObj = {
        counts,
        skippedSheetsCount: skippedSheets.length,
        skippedSheets: skippedSheets.map((s) => `${s.sheetName} (${s.rowCount} rows: ${s.reason})`),
        warningsCount: warnings.length,
      };

      const syncLogId = await createTallySyncLog(tx, {
        companyId: company.id,
        syncDirection: 'FILE_INGEST',
        entityType: 'xlsx_workbook',
        sourceFormat: 'XLSX',
        sourceRef: options?.sourceRef || 'ERP_Masterbook.xlsx',
        status,
        recordsProcessed: totalProcessed,
        recordsFailed: failedRows,
        errorMessage: warnings.slice(0, 8).join(' | '),
        payloadSummary: JSON.stringify(summaryObj),
      });

      return {
        syncLogId,
        companyId: company.id,
        companyName: company.name,
        status,
        counts,
        skippedSheets,
        sheetBreakdown,
        warnings,
        failedRows,
      };
    });
  } catch (err) {
    await createTallySyncLog(db, {
      companyId: company.id,
      syncDirection: 'FILE_INGEST',
      entityType: 'xlsx_workbook',
      sourceFormat: 'XLSX',
      sourceRef: options?.sourceRef || 'ERP_Masterbook.xlsx',
      status: 'FAILED',
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}
