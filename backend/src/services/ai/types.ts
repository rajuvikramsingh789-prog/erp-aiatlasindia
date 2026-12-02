import type { getActiveCompany } from '../../../../database/src/index.ts';

export type ActiveCompany = NonNullable<Awaited<ReturnType<typeof getActiveCompany>>>;

export interface AiCitation {
  entityType: string;
  id: string | number;
  label: string;
  date?: string;
  amount?: number;
}

export interface CopilotAggregateMetric {
  label: string;
  value: string;
  rawValue?: number;
}

export interface CopilotQueryPayload {
  query: string;
  pillLabel: string;
  category: string;
  timestamp: string;
  aiSummary: string;
  type: 'table' | 'chart' | 'action_card' | 'empty';
  grounded: true;
  queryPlan: string;
  queryParams: (string | number)[];
  sourceTables: string[];
  sourceRecordCount: number;
  dateRange: { minDate: string | null; maxDate: string | null };
  aggregates: CopilotAggregateMetric[];
  citations: AiCitation[];
  executionMs: number;
  tableData?: {
    headers: string[];
    rows: (string | number)[][];
    totalRow?: string[];
  };
  chartData?: unknown;
  actionTemplate?: unknown;
}

export type DraftPayload = Omit<CopilotQueryPayload, 'executionMs' | 'grounded'>;

export interface GroundedTableSchema {
  name: string;
  rowCount: number;
  columns: Array<{ name: string; type: string; notnull: boolean }>;
}

export interface GroundedSchemaMetadata {
  grounded: true;
  databaseEngine: 'SQLite WAL' | 'PostgreSQL';
  activeCompany: { id: number; companyCode: string; name: string; gstin: string; stateCode: string } | null;
  tables: GroundedTableSchema[];
}

/**
 * Formats an integer-rounded INR figure using Indian numbering grouping (e.g. ₹1,25,000).
 */
export function formatInrServer(amount: number): string {
  const sign = amount < 0 ? '-' : '';
  const absVal = Math.abs(Math.round(amount));
  const integerPart = absVal.toString();
  let lastThree = integerPart.slice(-3);
  const other = integerPart.slice(0, -3);
  if (other !== '') {
    lastThree = ',' + lastThree;
  }
  return sign + '₹' + other.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + lastThree;
}

export function extractAmountThreshold(queryText: string): number {
  const match = /(?:above|over|greater than|more than|>=?)\s*₹?\s*([\d,]+(?:\.\d+)?)\s*(k|l|lakh|lakhs)?/i.exec(
    queryText
  );
  if (!match) return 0;
  let num = Number(match[1].replace(/,/g, ''));
  const unit = (match[2] || '').toLowerCase();
  if (unit === 'k') num *= 1000;
  else if (unit.startsWith('l')) num *= 100000;
  return Number.isFinite(num) ? num : 0;
}

export function extractDaysThreshold(queryText: string): number {
  const match = /(?:more than|over|above|greater than|>=?)\s*(\d+)\s*days?/i.exec(queryText);
  return match ? Number(match[1]) : 0;
}

export function extractLookbackDays(queryText: string, defaultDays: number = 90): number {
  const match = /last\s+(\d+)\s+days?/i.exec(queryText);
  if (!match) return defaultDays;
  return Math.min(365, Math.max(7, Number(match[1])));
}

export function extractDateRange(queryText: string): { fromDate?: string; toDate?: string } {
  const dates = queryText.match(/\b\d{4}-\d{2}-\d{2}\b/g);
  if (dates && dates.length >= 2) {
    return { fromDate: dates[0], toDate: dates[1] };
  }
  const lastDays = /last\s+(\d+)\s+days?/i.exec(queryText);
  if (lastDays) {
    const days = Math.max(1, Number(lastDays[1]));
    const from = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
    const to = new Date().toISOString().slice(0, 10);
    return { fromDate: from, toDate: to };
  }
  const lower = queryText.toLowerCase();
  if (lower.includes('today')) {
    const today = new Date().toISOString().slice(0, 10);
    return { fromDate: today, toDate: today };
  }
  if (lower.includes('this month')) {
    const now = new Date();
    const from = `${now.toISOString().slice(0, 7)}-01`;
    const to = now.toISOString().slice(0, 10);
    return { fromDate: from, toDate: to };
  }
  return {};
}

export function computeDateBounds(dates: Array<string | null | undefined>): {
  minDate: string | null;
  maxDate: string | null;
} {
  const normalized = dates
    .map((d) => (d ? String(d).trim().slice(0, 10) : ''))
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  if (normalized.length === 0) return { minDate: null, maxDate: null };
  return { minDate: normalized[0], maxDate: normalized[normalized.length - 1] };
}
