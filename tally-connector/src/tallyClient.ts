import {
  buildCompanyListRequestXML,
  buildGodownsExportRequestXML,
  buildLedgersExportRequestXML,
  buildStockItemsExportRequestXML,
  buildSundryDebtorsRequestXML,
  buildUnitsExportRequestXML,
  buildVouchersExportRequestXML,
} from './xmlBuilders.ts';
import {
  parseTallyCompaniesResponse,
  parseTallyGodownsResponse,
  parseTallyImportResponse,
  parseTallyLedgersResponse,
  parseTallyStockItemsResponse,
  parseTallyUnitsResponse,
  parseTallyVouchersResponse,
  type TallyCompanyRecord,
  type TallyGodownRecord,
  type TallyImportResult,
  type TallyLedgerRecord,
  type TallyStockItemRecord,
  type TallyUnitRecord,
  type TallyVoucherRecord,
} from './xmlParsers.ts';

export interface TallyConnectorConfig {
  host: string;
  port: number;
  timeoutMs: number;
  companyName?: string;
}

export interface TallyPingResult {
  connected: boolean;
  status: 'online' | 'offline' | 'timeout';
  endpoint: string;
  companies: string[];
  latencyMs: number;
  error?: string;
}

export function resolveTallyConfig(overrides?: Partial<TallyConnectorConfig>): TallyConnectorConfig {
  return {
    host: overrides?.host || process.env.TALLY_HOST || '127.0.0.1',
    port: overrides?.port ?? Number(process.env.TALLY_PORT || 9000),
    timeoutMs: overrides?.timeoutMs ?? Number(process.env.TALLY_TIMEOUT_MS || 5000),
    companyName: overrides?.companyName ?? (process.env.TALLY_COMPANY_NAME || undefined),
  };
}

/**
 * Client for communicating with a local TallyPrime / Tally.ERP 9 XML Server (Port 9000).
 */
export class TallyConnectorClient {
  private readonly config: TallyConnectorConfig;

  constructor(overrides?: Partial<TallyConnectorConfig>) {
    this.config = resolveTallyConfig(overrides);
  }

  get endpoint(): string {
    return `http://${this.config.host}:${this.config.port}`;
  }

  get defaultCompanyName(): string | undefined {
    return this.config.companyName;
  }

  async sendXmlRequest(xmlPayload: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      const response = await fetch(this.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/xml; charset=utf-8' },
        body: xmlPayload,
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Tally XML HTTP ${response.status} ${response.statusText}`);
      }
      const text = await response.text();
      if (!text.trim()) {
        throw new Error(`Empty response received from Tally XML server at ${this.endpoint}`);
      }
      return text;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error(`Tally XML request timed out after ${this.config.timeoutMs}ms (${this.endpoint})`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async ping(): Promise<TallyPingResult> {
    const startedAt = Date.now();
    try {
      const companies = await this.exportCompanies();
      return {
        connected: true,
        status: 'online',
        endpoint: this.endpoint,
        companies: companies.map((c) => c.name),
        latencyMs: Math.max(1, Date.now() - startedAt),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach Tally XML Server';
      const isTimeout = msg.toLowerCase().includes('timed out');
      return {
        connected: false,
        status: isTimeout ? 'timeout' : 'offline',
        endpoint: this.endpoint,
        companies: [],
        latencyMs: Math.max(1, Date.now() - startedAt),
        error: msg,
      };
    }
  }

  async exportCompanies(): Promise<TallyCompanyRecord[]> {
    const xml = await this.sendXmlRequest(buildCompanyListRequestXML());
    return parseTallyCompaniesResponse(xml);
  }

  async exportUnits(companyName?: string): Promise<TallyUnitRecord[]> {
    const xml = await this.sendXmlRequest(buildUnitsExportRequestXML(companyName ?? this.config.companyName));
    return parseTallyUnitsResponse(xml);
  }

  async exportGodowns(companyName?: string): Promise<TallyGodownRecord[]> {
    const xml = await this.sendXmlRequest(buildGodownsExportRequestXML(companyName ?? this.config.companyName));
    return parseTallyGodownsResponse(xml);
  }

  async exportLedgers(companyName?: string, groupFilter?: string): Promise<TallyLedgerRecord[]> {
    const xml = await this.sendXmlRequest(
      buildLedgersExportRequestXML(companyName ?? this.config.companyName, groupFilter)
    );
    return parseTallyLedgersResponse(xml);
  }

  async exportStockItems(companyName?: string): Promise<TallyStockItemRecord[]> {
    const xml = await this.sendXmlRequest(buildStockItemsExportRequestXML(companyName ?? this.config.companyName));
    return parseTallyStockItemsResponse(xml);
  }

  async exportVouchers(
    companyName?: string,
    options?: { fromDate?: string; toDate?: string }
  ): Promise<TallyVoucherRecord[]> {
    const xml = await this.sendXmlRequest(
      buildVouchersExportRequestXML(companyName ?? this.config.companyName, options)
    );
    return parseTallyVouchersResponse(xml);
  }

  async fetchSundryDebtorsRaw(companyName?: string): Promise<string> {
    return this.sendXmlRequest(buildSundryDebtorsRequestXML(companyName ?? this.config.companyName));
  }

  async pushVoucherXML(voucherXml: string): Promise<TallyImportResult & { rawResponse: string }> {
    const rawResponse = await this.sendXmlRequest(voucherXml);
    const parsed = parseTallyImportResponse(rawResponse);
    return {
      ...parsed,
      rawResponse,
    };
  }

  async pushMasterXML(masterXml: string): Promise<TallyImportResult & { rawResponse: string }> {
    const rawResponse = await this.sendXmlRequest(masterXml);
    const parsed = parseTallyImportResponse(rawResponse);
    return {
      ...parsed,
      rawResponse,
    };
  }
}
