import { TallyConnectorClient, type TallyConnectorConfig } from './tallyClient.ts';
import { generateTallyVoucherImportXML, type TallyVoucherTypeName } from './xmlBuilders.ts';

export interface SyncBridgeConfig {
  backendApiUrl: string;
  syncToken: string;
  timeoutMs?: number;
  tallyConfig?: Partial<TallyConnectorConfig>;
}

export interface PendingBackendVoucher {
  id: number;
  voucher_type: TallyVoucherTypeName;
  voucher_number: string;
  voucher_date: string;
  reference_number: string;
  party_name: string;
  party_gstin: string;
  place_of_supply: string;
  narration: string;
  tax_regime: 'CGST_SGST' | 'IGST' | 'EXEMPT' | 'NONE';
  taxable_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  grand_total: number;
  items: Array<{
    sku: string;
    description: string;
    quantity: number;
    uom: string;
    rate: number;
    taxable_value: number;
  }>;
}

export function resolveBridgeConfig(overrides?: Partial<SyncBridgeConfig>): SyncBridgeConfig {
  const backendApiUrl = (
    overrides?.backendApiUrl ||
    process.env.BACKEND_API_URL ||
    process.env.PUBLIC_DOMAIN ||
    'http://127.0.0.1:3001'
  )
    .trim()
    .replace(/\/+$/, '');
  const syncToken = (
    overrides?.syncToken ??
    process.env.TALLY_SYNC_TOKEN ??
    process.env.TALLY_SYNC_SECRET ??
    ''
  ).trim();

  return {
    backendApiUrl,
    syncToken,
    timeoutMs: Math.max(2000, overrides?.timeoutMs ?? Number(process.env.BRIDGE_TIMEOUT_MS || 15000)),
    tallyConfig: overrides?.tallyConfig,
  };
}

/**
 * Local Tally Sync Bridge Agent:
 * 1) Pulls Masters (Units, Godowns, Ledgers, Stock Items) and Vouchers from local TallyPrime (Port 9000)
 *    and pushes idempotently to erp.aiatlasindia.com backend API using Bearer token auth.
 * 2) Fetches pending outbound ERP vouchers from backend, generates Tally XML, pushes to TallyPrime,
 *    and acknowledges GUID/sync status back to backend.
 */
export class TallySyncBridge {
  private readonly tally: TallyConnectorClient;
  private readonly config: SyncBridgeConfig;

  constructor(overrides?: Partial<SyncBridgeConfig>) {
    this.config = resolveBridgeConfig(overrides);
    this.tally = new TallyConnectorClient(this.config.tallyConfig);
  }

  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.config.syncToken) {
      headers.Authorization = `Bearer ${this.config.syncToken}`;
      headers['X-Tally-Sync-Secret'] = this.config.syncToken;
      headers['X-Tally-Sync-Token'] = this.config.syncToken;
    }
    return headers;
  }

  private async requestJson<T>(path: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
    if (this.config.backendApiUrl.startsWith('https://') && !this.config.syncToken) {
      throw new Error(
        `TALLY_SYNC_TOKEN (or TALLY_SYNC_SECRET) is required when syncing over HTTPS to ${this.config.backendApiUrl}`
      );
    }
    const controller = new AbortController();
    const timeoutMs = this.config.timeoutMs ?? 15000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.config.backendApiUrl}${path}`, {
        method,
        headers: this.authHeaders(),
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as T & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `Backend HTTP ${res.status}`);
      }
      return data;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error(`Backend API request timed out after ${timeoutMs}ms (${this.config.backendApiUrl}${path})`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private postJson<T>(path: string, body: unknown): Promise<T> {
    return this.requestJson<T>(path, 'POST', body);
  }

  private getJson<T>(path: string): Promise<T> {
    return this.requestJson<T>(path, 'GET');
  }

  async pullFromTallyToBackend(options?: { fromDate?: string; toDate?: string }) {
    const companies = await this.tally.exportCompanies();
    const targetCompany =
      companies.find((c) => c.name === this.tally.defaultCompanyName) ?? companies[0];

    if (!targetCompany) {
      throw new Error('No open company returned by TallyPrime XML Server');
    }

    const [units, godowns, ledgers, stockItems, vouchers] = await Promise.all([
      this.tally.exportUnits(targetCompany.name),
      this.tally.exportGodowns(targetCompany.name),
      this.tally.exportLedgers(targetCompany.name),
      this.tally.exportStockItems(targetCompany.name),
      this.tally.exportVouchers(targetCompany.name, options),
    ]);

    return this.postJson('/api/tally/sync/pull', {
      company: targetCompany,
      units,
      godowns,
      ledgers,
      stockItems,
      vouchers,
      sourceRef: `bridge:${this.tally.endpoint}`,
    });
  }

  async pushPendingToTally() {
    const pending = await this.getJson<{
      company: { name: string } | null;
      vouchers: PendingBackendVoucher[];
    }>('/api/tally/sync/pending');

    if (!pending.company || pending.vouchers.length === 0) {
      return { processed: 0, synced: 0, conflicts: 0, failed: 0 };
    }

    const acks: Array<{
      voucherId: number;
      status: 'synced' | 'conflict' | 'failed';
      tallyGuid?: string;
      tallyAlterId?: string;
      errorMessage?: string;
    }> = [];

    for (const v of pending.vouchers) {
      const xml = generateTallyVoucherImportXML({
        voucherType: v.voucher_type,
        voucherNumber: v.voucher_number,
        voucherDate: v.voucher_date,
        referenceNumber: v.reference_number,
        companyName: pending.company.name,
        partyName: v.party_name,
        partyGstin: v.party_gstin,
        placeOfSupply: v.place_of_supply,
        narration: v.narration,
        taxRegime: v.tax_regime,
        taxableAmount: v.taxable_amount,
        cgstAmount: v.cgst_amount,
        sgstAmount: v.sgst_amount,
        igstAmount: v.igst_amount,
        grandTotal: v.grand_total,
        items: (v.items || []).map((i) => ({
          sku: i.sku,
          description: i.description,
          quantity: i.quantity,
          uom: i.uom,
          rate: i.rate,
          taxableValue: i.taxable_value,
        })),
      });

      try {
        const res = await this.tally.pushVoucherXML(xml);
        if (res.ok) {
          acks.push({
            voucherId: v.id,
            status: 'synced',
            tallyGuid: res.guid || res.lastVchId,
            tallyAlterId: res.lastVchId,
          });
        } else {
          acks.push({
            voucherId: v.id,
            status: res.conflictDetected ? 'conflict' : 'failed',
            errorMessage: res.lineErrors.join('; ') || 'Tally rejected voucher import',
          });
        }
      } catch (err) {
        acks.push({
          voucherId: v.id,
          status: 'failed',
          errorMessage: err instanceof Error ? err.message : 'Tally connection error',
        });
      }
    }

    const ackRes = await this.postJson<{ syncLogId: number; syncedCount: number; failedCount: number }>(
      '/api/tally/sync/ack',
      { acks }
    );

    return {
      processed: acks.length,
      synced: ackRes.syncedCount,
      conflicts: acks.filter((a) => a.status === 'conflict').length,
      failed: acks.filter((a) => a.status === 'failed').length,
      syncLogId: ackRes.syncLogId,
    };
  }

  async runOnce(options?: { fromDate?: string; toDate?: string }) {
    const pullResult = await this.pullFromTallyToBackend(options);
    const pushResult = await this.pushPendingToTally();
    return { pullResult, pushResult, timestamp: new Date().toISOString() };
  }

  async runCycleSafe(options?: { fromDate?: string; toDate?: string }) {
    const ping = await this.tally.ping();
    if (!ping.connected) {
      return {
        connected: false,
        status: ping.status,
        endpoint: ping.endpoint,
        error: ping.error || 'TallyPrime XML Server offline',
        pullResult: null,
        pushResult: null,
        timestamp: new Date().toISOString(),
      };
    }

    const result = await this.runOnce(options);
    return {
      connected: true,
      status: 'online' as const,
      endpoint: ping.endpoint,
      ...result,
    };
  }
}
