import type { TallyVoucherTypeName } from './xmlBuilders.ts';

function decodeXml(value: string): string {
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
  return match ? decodeXml(match[1]) : '';
}

function allBlocks(xml: string, tagName: string): string[] {
  const regex = new RegExp(`<${tagName}\\b[^>]*>[\\s\\S]*?</${tagName}>`, 'gi');
  return xml.match(regex) || [];
}

function attrValue(block: string, attrName: string): string {
  const match = new RegExp(`${attrName}="([^"]*)"`, 'i').exec(block);
  return match ? decodeXml(match[1]) : '';
}

function normalizeTallyDate(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  }
  return raw || new Date().toISOString().slice(0, 10);
}

function toNumber(raw: string, fallback = 0): number {
  const cleaned = raw.replace(/[^\d.-]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

export interface TallyCompanyRecord {
  name: string;
  gstin: string;
  stateName: string;
  financialYearStart: string;
  booksBeginningFrom: string;
  tallyCompanyGuid: string;
}

export interface TallyUnitRecord {
  symbol: string;
  formalName: string;
  decimalPlaces: number;
  tallyGuid: string;
  tallyAlterId: string;
}

export interface TallyGodownRecord {
  name: string;
  address: string;
  tallyGuid: string;
  tallyAlterId: string;
}

export type CanonicalLedgerGroup =
  | 'Sundry Debtors'
  | 'Sundry Creditors'
  | 'Sales'
  | 'Purchase'
  | 'Tax/GST'
  | 'Cash/Bank';

export interface TallyLedgerRecord {
  ledgerName: string;
  ledgerGroup: CanonicalLedgerGroup;
  gstin: string;
  stateName: string;
  phone: string;
  email: string;
  creditLimit: number;
  openingBalance: number;
  openingBalanceType: 'Dr' | 'Cr';
  currentBalance: number;
  tallyGuid: string;
  tallyAlterId: string;
}

export interface TallyStockItemRecord {
  sku: string;
  itemName: string;
  category: string;
  uom: string;
  hsnSac: string;
  taxRate: number;
  reorderLevel: number;
  openingStock: number;
  currentStock: number;
  unitCost: number;
  godownName: string;
  tallyGuid: string;
  tallyAlterId: string;
}

export interface TallyVoucherRecord {
  voucherType: TallyVoucherTypeName;
  voucherNumber: string;
  voucherDate: string;
  referenceNumber: string;
  partyName: string;
  partyGstin: string;
  placeOfSupply: string;
  narration: string;
  taxRegime: 'CGST_SGST' | 'IGST' | 'EXEMPT' | 'NONE';
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  grandTotal: number;
  tallyVoucherGuid: string;
  tallyAlterId: string;
  items: Array<{
    sku: string;
    description: string;
    quantity: number;
    uom: string;
    rate: number;
    taxableValue: number;
    godownName: string;
  }>;
}

export interface TallyImportResult {
  ok: boolean;
  created: number;
  altered: number;
  errors: number;
  lineErrors: string[];
  lastVchId: string;
  guid: string;
  conflictDetected: boolean;
}

export function mapTallyParentToLedgerGroup(parent: string): CanonicalLedgerGroup {
  const p = parent.toLowerCase();
  if (p.includes('debtor')) return 'Sundry Debtors';
  if (p.includes('creditor')) return 'Sundry Creditors';
  if (p.includes('sales')) return 'Sales';
  if (p.includes('purchase')) return 'Purchase';
  if (p.includes('tax') || p.includes('duties') || p.includes('gst')) return 'Tax/GST';
  if (p.includes('bank') || p.includes('cash')) return 'Cash/Bank';
  return 'Sundry Creditors';
}

export function mapTallyVoucherTypeName(rawType: string): TallyVoucherTypeName {
  const t = rawType.toLowerCase();
  if (t.includes('sale')) return 'Sales';
  if (t.includes('purchase')) return 'Purchase';
  if (t.includes('payment')) return 'Payment';
  if (t.includes('receipt')) return 'Receipt';
  if (t.includes('stock')) return 'Stock Journal';
  return 'Purchase';
}

export function parseTallyCompaniesResponse(xml: string): TallyCompanyRecord[] {
  return allBlocks(xml, 'COMPANY')
    .map((block) => ({
      name: firstTag(block, 'NAME') || attrValue(block, 'NAME'),
      gstin: (firstTag(block, 'GSTIN') || firstTag(block, 'PARTYGSTIN')).toUpperCase(),
      stateName: firstTag(block, 'STATENAME'),
      financialYearStart: normalizeTallyDate(firstTag(block, 'STARTINGFROM')),
      booksBeginningFrom: normalizeTallyDate(firstTag(block, 'BOOKSFROM')),
      tallyCompanyGuid: firstTag(block, 'GUID'),
    }))
    .filter((c) => Boolean(c.name));
}

export function parseTallyUnitsResponse(xml: string): TallyUnitRecord[] {
  return allBlocks(xml, 'UNIT')
    .map((block) => ({
      symbol: (firstTag(block, 'SYMBOL') || firstTag(block, 'NAME') || attrValue(block, 'NAME')).toUpperCase(),
      formalName: firstTag(block, 'FORMALNAME'),
      decimalPlaces: Math.max(0, Math.round(toNumber(firstTag(block, 'DECIMALPLACES'), 0))),
      tallyGuid: firstTag(block, 'GUID'),
      tallyAlterId: firstTag(block, 'ALTERID'),
    }))
    .filter((u) => Boolean(u.symbol));
}

export function parseTallyGodownsResponse(xml: string): TallyGodownRecord[] {
  return allBlocks(xml, 'GODOWN')
    .map((block) => ({
      name: firstTag(block, 'NAME') || attrValue(block, 'NAME'),
      address: firstTag(block, 'ADDRESS'),
      tallyGuid: firstTag(block, 'GUID'),
      tallyAlterId: firstTag(block, 'ALTERID'),
    }))
    .filter((g) => Boolean(g.name));
}

export function parseTallyLedgersResponse(xml: string): TallyLedgerRecord[] {
  return allBlocks(xml, 'LEDGER')
    .map((block) => {
      const openingRaw = toNumber(firstTag(block, 'OPENINGBALANCE'), 0);
      const closingRaw = toNumber(firstTag(block, 'CLOSINGBALANCE'), openingRaw);
      return {
        ledgerName: firstTag(block, 'NAME') || attrValue(block, 'NAME'),
        ledgerGroup: mapTallyParentToLedgerGroup(firstTag(block, 'PARENT')),
        gstin: (firstTag(block, 'PARTYGSTIN') || firstTag(block, 'GSTIN')).toUpperCase(),
        stateName: firstTag(block, 'LEDSTATENAME') || firstTag(block, 'STATENAME'),
        phone: firstTag(block, 'LEDGERPHONE') || firstTag(block, 'LEDGERMOBILE'),
        email: firstTag(block, 'EMAIL').toLowerCase(),
        creditLimit: Math.abs(toNumber(firstTag(block, 'CREDITLIMIT'), 0)),
        openingBalance: Math.abs(openingRaw),
        openingBalanceType: (openingRaw >= 0 ? 'Cr' : 'Dr') as 'Dr' | 'Cr',
        currentBalance: Math.abs(closingRaw),
        tallyGuid: firstTag(block, 'GUID'),
        tallyAlterId: firstTag(block, 'ALTERID'),
      };
    })
    .filter((l) => Boolean(l.ledgerName));
}

export function parseTallyStockItemsResponse(xml: string): TallyStockItemRecord[] {
  return allBlocks(xml, 'STOCKITEM')
    .map((block) => {
      const name = firstTag(block, 'NAME') || attrValue(block, 'NAME');
      const sku = (firstTag(block, 'PARTNO') || firstTag(block, 'ALIAS') || name).toUpperCase();
      const openingQty = Math.abs(toNumber(firstTag(block, 'OPENINGBALANCE'), 0));
      const closingQty = Math.abs(toNumber(firstTag(block, 'CLOSINGBALANCE'), openingQty));
      return {
        sku,
        itemName: name,
        category: firstTag(block, 'PARENT') || 'General',
        uom: (firstTag(block, 'BASEUNITS') || 'PCS').toUpperCase(),
        hsnSac: firstTag(block, 'HSNCODE') || firstTag(block, 'HSN'),
        taxRate: Math.max(0, Math.min(100, toNumber(firstTag(block, 'GSTRATE'), 0))),
        reorderLevel: Math.abs(Math.round(toNumber(firstTag(block, 'REORDERLEVEL'), 0))),
        openingStock: openingQty,
        currentStock: closingQty,
        unitCost: Math.abs(toNumber(firstTag(block, 'OPENINGRATE'), 0)),
        godownName: firstTag(block, 'GODOWNNAME'),
        tallyGuid: firstTag(block, 'GUID'),
        tallyAlterId: firstTag(block, 'ALTERID'),
      };
    })
    .filter((s) => Boolean(s.itemName));
}

export function parseTallyVouchersResponse(xml: string): TallyVoucherRecord[] {
  const results: TallyVoucherRecord[] = [];
  for (const block of allBlocks(xml, 'VOUCHER')) {
    const voucherNumber = firstTag(block, 'VOUCHERNUMBER') || firstTag(block, 'REFERENCE');
    if (!voucherNumber) continue;
    const voucherType = mapTallyVoucherTypeName(
      firstTag(block, 'VOUCHERTYPENAME') || attrValue(block, 'VCHTYPE') || 'Purchase'
    );
    const partyName = firstTag(block, 'PARTYLEDGERNAME');

    let cgstAmount = 0;
    let sgstAmount = 0;
    let igstAmount = 0;
    let taxableAmount = 0;
    let grandTotal = 0;

    for (const entry of allBlocks(block, 'ALLLEDGERENTRIES.LIST')) {
      const lName = firstTag(entry, 'LEDGERNAME').toLowerCase();
      const amt = Math.abs(toNumber(firstTag(entry, 'AMOUNT'), 0));
      if (lName.includes('cgst')) cgstAmount += amt;
      else if (lName.includes('sgst')) sgstAmount += amt;
      else if (lName.includes('igst')) igstAmount += amt;
      else if (partyName && lName === partyName.toLowerCase()) grandTotal += amt;
      else taxableAmount += amt;
    }

    const parseInvEntry = (entry: string, forcedDirection?: 'IN' | 'OUT') => {
      const stockName = firstTag(entry, 'STOCKITEMNAME');
      const qtyRaw = firstTag(entry, 'BILLEDQTY') || firstTag(entry, 'ACTUALQTY') || '1 PCS';
      const qtyMatch = /([\d.]+)\s*(.*)/.exec(qtyRaw);
      const quantity = qtyMatch ? Number(qtyMatch[1]) : 1;
      const uom = (qtyMatch?.[2]?.trim() || 'PCS').toUpperCase();
      const rate = toNumber((firstTag(entry, 'RATE') || '0').split('/')[0], 0);
      const amt = Math.abs(toNumber(firstTag(entry, 'AMOUNT'), quantity * rate));
      const [skuPart, ...descParts] = stockName.includes(' - ') ? stockName.split(' - ') : ['', stockName];

      return {
        sku: skuPart.trim().toUpperCase(),
        description: (descParts.join(' - ') || stockName).trim(),
        quantity,
        uom,
        rate,
        taxableValue: amt || quantity * rate,
        godownName: firstTag(entry, 'GODOWNNAME'),
        ...(forcedDirection ? { movementType: forcedDirection } : {}),
      };
    };

    const items = [
      ...allBlocks(block, 'ALLINVENTORYENTRIES.LIST').map((e) => parseInvEntry(e)),
      ...allBlocks(block, 'INVENTORYENTRIESIN.LIST').map((e) => parseInvEntry(e, 'IN')),
      ...allBlocks(block, 'INVENTORYENTRIESOUT.LIST').map((e) => parseInvEntry(e, 'OUT')),
    ];

    const taxRegime =
      igstAmount > 0
        ? ('IGST' as const)
        : cgstAmount > 0 || sgstAmount > 0
        ? ('CGST_SGST' as const)
        : voucherType === 'Payment' || voucherType === 'Receipt' || voucherType === 'Stock Journal'
        ? ('NONE' as const)
        : ('EXEMPT' as const);

    results.push({
      voucherType,
      voucherNumber,
      voucherDate: normalizeTallyDate(firstTag(block, 'DATE')),
      referenceNumber: firstTag(block, 'REFERENCE'),
      partyName,
      partyGstin: firstTag(block, 'PARTYGSTIN').toUpperCase(),
      placeOfSupply: firstTag(block, 'PLACEOFSUPPLY'),
      narration: firstTag(block, 'NARRATION'),
      taxRegime,
      taxableAmount,
      cgstAmount,
      sgstAmount,
      igstAmount,
      grandTotal: grandTotal || taxableAmount + cgstAmount + sgstAmount + igstAmount,
      tallyVoucherGuid: firstTag(block, 'GUID'),
      tallyAlterId: firstTag(block, 'ALTERID'),
      items,
    });
  }
  return results;
}

export function parseTallyImportResponse(xml: string): TallyImportResult {
  const trimmed = xml.trim();
  if (!trimmed || !trimmed.includes('<')) {
    return {
      ok: false,
      created: 0,
      altered: 0,
      errors: 1,
      lineErrors: ['Invalid or empty XML response from TallyPrime server'],
      lastVchId: '',
      guid: '',
      conflictDetected: false,
    };
  }

  const created = Math.round(toNumber(firstTag(trimmed, 'CREATED'), 0));
  const altered = Math.round(toNumber(firstTag(trimmed, 'ALTERED'), 0));
  const errors = Math.round(toNumber(firstTag(trimmed, 'ERRORS'), 0));
  const headerStatus = firstTag(trimmed, 'STATUS');
  const lastVchId = firstTag(trimmed, 'LASTVCHID');
  const guid = firstTag(trimmed, 'GUID');
  const lineErrors = allBlocks(trimmed, 'LINEERROR').map((b) => firstTag(b, 'LINEERROR'));

  const conflictDetected = lineErrors.some((msg) => {
    const lower = msg.toLowerCase();
    return lower.includes('already exists') || lower.includes('duplicate') || lower.includes('alter');
  });

  const explicitFailure = headerStatus === '0' && created === 0 && altered === 0;
  const ok = !explicitFailure && errors === 0 && lineErrors.length === 0 && (created > 0 || altered > 0);
  return {
    ok,
    created,
    altered,
    errors: explicitFailure && errors === 0 ? 1 : errors,
    lineErrors:
      explicitFailure && lineErrors.length === 0 ? ['Tally server returned STATUS=0 with no objects created'] : lineErrors,
    lastVchId,
    guid,
    conflictDetected,
  };
}
