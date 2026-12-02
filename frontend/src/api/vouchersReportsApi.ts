import type {
  InvoiceExtractionResponse,
  InvoiceRecord,
  LowStockReportResponse,
  MovementType,
  PartyLedgerStatementResponse,
  StockMovementLedgerResponse,
  StockSummaryReportResponse,
  TaxRegime,
  VoucherRecord,
} from '../types/erp';
import { fetchJson } from './client';

export async function fetchVouchers(type?: string): Promise<VoucherRecord[]> {
  const query = type && type !== 'All' ? `?type=${encodeURIComponent(type)}` : '';
  const res = await fetchJson<{ vouchers: VoucherRecord[] }>(`/api/vouchers${query}`);
  return res.vouchers || [];
}

export async function postVoucher(payload: {
  voucherType: 'Sales' | 'Purchase' | 'Stock Journal';
  voucherNumber: string;
  voucherDate: string;
  referenceNumber?: string;
  partyName?: string;
  partyGstin?: string;
  placeOfSupply?: string;
  taxRegime?: TaxRegime;
  narration?: string;
  allowNegativeStock?: boolean;
  items: Array<{
    sku: string;
    description: string;
    hsnSac?: string;
    quantity: number;
    uom: string;
    rate: number;
    gstRate?: number;
    godownName?: string;
    movementType?: MovementType;
    sourceGodownName?: string;
    destinationGodownName?: string;
  }>;
}): Promise<{
  voucherId: number;
  voucherType: string;
  voucherNumber: string;
  grandTotal: number;
  stockMovements: Array<{ sku: string; movementType: string; newStock: number }>;
}> {
  return fetchJson('/api/vouchers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchStockSummaryReport(filters?: {
  category?: string;
  search?: string;
}): Promise<StockSummaryReportResponse> {
  const params = new URLSearchParams();
  if (filters?.category) params.set('category', filters.category);
  if (filters?.search) params.set('search', filters.search);
  const qs = params.toString() ? `?${params.toString()}` : '';
  return fetchJson<StockSummaryReportResponse>(`/api/reports/stock-summary${qs}`);
}

export async function fetchLowStockReport(): Promise<LowStockReportResponse> {
  return fetchJson<LowStockReportResponse>('/api/reports/low-stock');
}

export async function fetchStockMovementLedger(filters?: {
  sku?: string;
  movementType?: string;
}): Promise<StockMovementLedgerResponse> {
  const params = new URLSearchParams();
  if (filters?.sku) params.set('sku', filters.sku);
  if (filters?.movementType) params.set('movementType', filters.movementType);
  const qs = params.toString() ? `?${params.toString()}` : '';
  return fetchJson<StockMovementLedgerResponse>(`/api/reports/stock-movements${qs}`);
}

export async function fetchPartyLedgerStatement(ledgerId: number): Promise<PartyLedgerStatementResponse> {
  return fetchJson<PartyLedgerStatementResponse>(`/api/reports/ledger-statement?ledgerId=${ledgerId}`);
}

export async function fetchStoredInvoices(): Promise<InvoiceRecord[]> {
  const data = await fetchJson<{ invoices: InvoiceRecord[] }>('/api/invoices');
  return data.invoices || [];
}

export async function extractInvoiceToTally(
  invoice: InvoiceRecord,
  options?: { save?: boolean; pushToTally?: boolean; reviewedAndApproved?: boolean }
): Promise<InvoiceExtractionResponse> {
  return fetchJson<InvoiceExtractionResponse>('/api/invoices/extract', {
    method: 'POST',
    body: JSON.stringify({
      invoice,
      save: Boolean(options?.save),
      pushToTally: Boolean(options?.pushToTally),
      reviewedAndApproved: Boolean(options?.reviewedAndApproved),
    }),
  });
}

export async function parseRawInvoiceTextForReview(rawText: string): Promise<InvoiceExtractionResponse> {
  return fetchJson<InvoiceExtractionResponse>('/api/invoices/extract', {
    method: 'POST',
    body: JSON.stringify({
      rawText,
      save: false,
      pushToTally: false,
    }),
  });
}
