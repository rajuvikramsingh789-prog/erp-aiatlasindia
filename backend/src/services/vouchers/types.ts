import type { DatabaseSync } from 'node:sqlite';
import type {
  LedgerGroup,
  MovementType,
  TaxRegime,
  VoucherType,
} from '../../../../database/src/index.ts';
import type { InvoicePayload } from '../../../../tally-connector/src/index.ts';
import type { AiCitation } from '../aiAssistant.ts';

export interface SuggestedNewLedger {
  ledgerName: string;
  ledgerGroup: LedgerGroup;
  gstin: string;
  reason: string;
}

export interface FieldConfidence {
  field: string;
  label: string;
  confidence: number;
  source: 'database_master' | 'explicit_input' | 'inferred_rule' | 'missing';
  detail: string;
}

export interface DraftValidationIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
}

export interface DoubleEntryRow {
  side: 'Dr' | 'Cr';
  ledgerName: string;
  amount: number;
  note: string;
  matchedInDb?: boolean;
  ledgerGroup?: LedgerGroup;
  confidence?: number;
}

export interface VoucherDraftProposal {
  status: 'DRAFT_FOR_REVIEW';
  requiresUserApproval: true;
  instruction: string;
  grounded: true;
  confidenceScore: number;
  confidenceLevel: 'high' | 'medium' | 'low';
  fieldConfidences: FieldConfidence[];
  validationIssues: DraftValidationIssue[];
  citations: AiCitation[];
  warnings: string[];
  suggestedNewLedgers: SuggestedNewLedger[];
  doubleEntryPreview: DoubleEntryRow[];
  suggestedVoucher: {
    voucherType: VoucherType;
    voucherNumber: string;
    voucherDate: string;
    referenceNumber: string;
    partyName: string;
    partyGstin: string;
    placeOfSupply: string;
    taxRegime: TaxRegime;
    narration: string;
    taxableAmount: number;
    cgstAmount: number;
    sgstAmount: number;
    igstAmount: number;
    totalTaxAmount: number;
    grandTotal: number;
    items: Array<{
      sku: string;
      description: string;
      hsnSac: string;
      quantity: number;
      uom: string;
      rate: number;
      gstRate: number;
      godownName: string;
      movementType?: MovementType;
      sourceGodownName?: string;
      destinationGodownName?: string;
    }>;
  };
}

export interface ParsedInvoiceDraft {
  invoice: InvoicePayload;
  taxRateHint: number;
  confidenceScore: number;
  confidenceLevel: 'high' | 'medium' | 'low';
  fieldConfidences: FieldConfidence[];
  validationIssues: DraftValidationIssue[];
  citations: AiCitation[];
}

export function detectVoucherType(text: string): VoucherType {
  const lower = text.toLowerCase();
  if (lower.includes('stock journal') || lower.includes('transfer')) return 'Stock Journal';
  if (lower.includes('payment') || lower.includes('paid to') || lower.includes('pay ')) return 'Payment';
  if (lower.includes('receipt') || lower.includes('received from')) return 'Receipt';
  if (lower.includes('sale') || lower.includes('sell') || lower.includes('sold to') || lower.includes('customer')) {
    return 'Sales';
  }
  return 'Purchase';
}

export function extractGstin(text: string): string {
  const match = /\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}\b/i.exec(text);
  return match ? match[0].toUpperCase() : '';
}

export function extractVoucherNumber(text: string, voucherType: VoucherType): { value: string; explicit: boolean } {
  const explicit = /(?:invoice|bill|voucher|ref|no|#)\s*[:#-]?\s*([A-Z0-9/_-]{3,24})/i.exec(text);
  if (explicit && !/^\d{4}-\d{2}-\d{2}$/.test(explicit[1])) {
    return { value: explicit[1].toUpperCase(), explicit: true };
  }
  const prefix =
    voucherType === 'Sales'
      ? 'SLS'
      : voucherType === 'Purchase'
      ? 'PUR'
      : voucherType === 'Payment'
      ? 'PAY'
      : voucherType === 'Receipt'
      ? 'RCP'
      : 'SJ';
  return {
    value: `${prefix}-DRAFT-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}`,
    explicit: false,
  };
}

export function extractRate(text: string): number | null {
  const match = /(?:at|@|rate)\s*₹?\s*([\d,]+(?:\.\d+)?)/i.exec(text);
  if (match) return Number(match[1].replace(/,/g, ''));
  const money = /₹\s*([\d,]+(?:\.\d+)?)/.exec(text);
  return money ? Number(money[1].replace(/,/g, '')) : null;
}

export function extractExplicitGstRate(text: string): number | null {
  const match = /\b(\d+(?:\.\d+)?)\s*%\s*(?:gst|igst|cgst|tax)?/i.exec(text);
  return match ? Number(match[1]) : null;
}

export function extractQuantity(text: string): number {
  const match = /\b(\d+(?:\.\d+)?)\s*(?:pcs|nos|units?|qty|kg|mtr|reels?|tubes?|boxes?)\b/i.exec(text);
  if (match) return Number(match[1]);
  const verbQty = /(?:purchase|buy|sell|sold|transfer)\s+(\d+(?:\.\d+)?)\b/i.exec(text);
  return verbQty ? Number(verbQty[1]) : 1;
}

export function extractPartyCandidate(text: string, voucherType: VoucherType): string {
  if (voucherType === 'Stock Journal') return '';
  const pattern =
    voucherType === 'Sales' || voucherType === 'Payment'
      ? /(?:to|for)\s+([A-Za-z0-9\s.&()-]{2,45}?)(?:\s+(?:at|@|with|on|for|via|gstin|invoice|bill|of)\b|$)/i
      : /(?:from|by)\s+([A-Za-z0-9\s.&()-]{2,45}?)(?:\s+(?:at|@|with|on|for|via|gstin|invoice|bill|of)\b|$)/i;
  const match = pattern.exec(text);
  return match ? match[1].trim() : '';
}

export function computeConfidenceLevel(score: number): 'high' | 'medium' | 'low' {
  if (score >= 80) return 'high';
  if (score >= 55) return 'medium';
  return 'low';
}

export function normalizeParsedDate(raw: string): string {
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(raw);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /\b(\d{2})[/-](\d{2})[/-](\d{4})\b/.exec(raw);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return new Date().toISOString().slice(0, 10);
}

export function lookupSupportingLedger(
  db: DatabaseSync,
  companyId: number,
  preferredNames: string[],
  ledgerGroup: LedgerGroup
): { ledgerName: string; matchedInDb: boolean; ledgerGroup: LedgerGroup } {
  const rows = db
    .prepare('SELECT ledger_name FROM ledgers WHERE company_id = ? AND ledger_group = ?')
    .all(companyId, ledgerGroup) as Array<{ ledger_name: string }>;

  for (const preferred of preferredNames) {
    const exact = rows.find((r) => r.ledger_name.toLowerCase() === preferred.toLowerCase());
    if (exact) return { ledgerName: exact.ledger_name, matchedInDb: true, ledgerGroup };
  }
  const keywordMatch = rows.find((r) =>
    preferredNames.some((p) => r.ledger_name.toLowerCase().includes(p.toLowerCase().split(' ')[0]))
  );
  if (keywordMatch) return { ledgerName: keywordMatch.ledger_name, matchedInDb: true, ledgerGroup };
  if (rows.length > 0 && (ledgerGroup === 'Sales' || ledgerGroup === 'Purchase' || ledgerGroup === 'Cash/Bank')) {
    return { ledgerName: rows[0].ledger_name, matchedInDb: true, ledgerGroup };
  }
  return { ledgerName: preferredNames[0], matchedInDb: false, ledgerGroup };
}
