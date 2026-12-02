import type {
  AiAuditLogEntry,
  AuditBookingResponse,
  BackendHealth,
  CopilotQueryResponse,
  InventoryPredictionResponse,
  RoiAssessmentResponse,
  TallyStatusResponse,
  TallySyncDashboardResponse,
  TallySyncLogEntry,
  TaxRegime,
  VoucherDraftProposal,
  VoucherType,
} from '../types/erp';
import { ApiClientError, fetchJson } from './client';

export async function fetchBackendHealthDiagnostic(): Promise<{
  health: BackendHealth | null;
  error: string | null;
}> {
  try {
    const health = await fetchJson<BackendHealth>('/api/health', undefined, 30000);
    return { health, error: null };
  } catch (err) {
    if (
      err instanceof ApiClientError &&
      err.payload &&
      typeof err.payload === 'object' &&
      'databaseConnected' in err.payload
    ) {
      const degradedHealth = err.payload as BackendHealth;
      return {
        health: degradedHealth,
        error: degradedHealth.error || err.message,
      };
    }
    return {
      health: null,
      error: err instanceof Error ? err.message : 'Unable to reach ERP backend health endpoint.',
    };
  }
}

export async function checkBackendHealth(): Promise<BackendHealth | null> {
  const { health } = await fetchBackendHealthDiagnostic();
  return health;
}

export async function checkTallyConnectorStatus(): Promise<TallyStatusResponse> {
  return fetchJson<TallyStatusResponse>('/api/tally/status', undefined, 3500);
}

export async function queryTallyCopilot(query: string): Promise<CopilotQueryResponse> {
  return fetchJson<CopilotQueryResponse>(
    '/api/copilot/query',
    {
      method: 'POST',
      body: JSON.stringify({ query }),
    },
    35000
  );
}

export async function fetchInventoryPredictions(
  demandSurgeActive: boolean,
  category: string,
  windowDays: number = 90
): Promise<InventoryPredictionResponse> {
  const params = new URLSearchParams({
    surge: String(demandSurgeActive),
    category,
    windowDays: String(windowDays),
  });
  return fetchJson<InventoryPredictionResponse>(`/api/inventory/predict?${params.toString()}`);
}

export async function saveRoiAssessment(payload: {
  monthlyInvoices: number;
  activeSKUs: number;
  manualHoursPerWeek: number;
  inventoryHoldingLakhs: number;
}): Promise<RoiAssessmentResponse> {
  return fetchJson<RoiAssessmentResponse>('/api/roi/assessments', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function submitAuditBooking(payload: {
  fullName: string;
  companyName: string;
  role: string;
  erpSystem: string;
  primaryGoal: string;
  phone: string;
  email: string;
}): Promise<AuditBookingResponse> {
  return fetchJson<AuditBookingResponse>('/api/audits', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchTallySyncDashboard(options?: {
  probe?: boolean;
}): Promise<TallySyncDashboardResponse> {
  const qs = options?.probe ? '?probe=true' : '';
  return fetchJson<TallySyncDashboardResponse>(`/api/tally/sync/dashboard${qs}`, undefined, options?.probe ? 7000 : 4000);
}

export async function retryVoucherTallySync(voucherId: number): Promise<void> {
  await fetchJson(`/api/tally/sync/retry/${voucherId}`, { method: 'POST' });
}

export async function fetchAuditActivity(): Promise<AiAuditLogEntry[]> {
  const res = await fetchJson<{ logs: AiAuditLogEntry[] }>('/api/activity');
  return res.logs || [];
}

export async function fetchSyncLogs(): Promise<TallySyncLogEntry[]> {
  const res = await fetchJson<{ logs: TallySyncLogEntry[] }>('/api/sync-logs');
  return res.logs || [];
}

export async function draftAiVoucher(payload: {
  instruction: string;
  voucherType?: VoucherType;
}): Promise<VoucherDraftProposal> {
  return fetchJson<VoucherDraftProposal>('/api/ai/draft-voucher', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function confirmAiVoucherDraft(payload: {
  voucherType: VoucherType;
  voucherNumber: string;
  voucherDate: string;
  referenceNumber?: string;
  partyName?: string;
  partyGstin?: string;
  placeOfSupply?: string;
  taxRegime?: TaxRegime;
  narration?: string;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  grandTotal?: number;
  items?: VoucherDraftProposal['suggestedVoucher']['items'];
  newLedgersToCreate?: VoucherDraftProposal['suggestedNewLedgers'];
  pushToTally?: boolean;
  reviewedAndApproved?: boolean;
}): Promise<{
  voucherId: number;
  voucherType: string;
  voucherNumber: string;
  grandTotal: number;
  stockMovements: Array<{ sku: string; movementType: string; newStock: number }>;
  tallyPushResult?: { pushed: boolean; ok?: boolean; guid?: string; error?: string };
}> {
  return fetchJson('/api/ai/confirm-voucher', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
