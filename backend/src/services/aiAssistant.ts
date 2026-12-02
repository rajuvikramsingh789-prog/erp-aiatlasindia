import { getActiveCompany, recordAiAuditLog, type DbClient } from '../../../database/src/index.ts';
import {
  handleExecutiveOverview,
  handleLedgerQuery,
  handleReminderDraft,
  handleVoucherAggregationQuery,
} from './ai/accountingHandlers.ts';
import {
  handleGeneralSearch,
  handleGstQuery,
  handleInventoryIntelQuery,
  handleSkuMarginQuery,
  handleStockMovementsQuery,
} from './ai/gstInventoryHandlers.ts';
import { getGroundedSchemaMetadata } from './ai/schemaGrounding.ts';
import type {
  AiCitation,
  CopilotAggregateMetric,
  CopilotQueryPayload,
  DraftPayload,
  GroundedSchemaMetadata,
  GroundedTableSchema,
} from './ai/types.ts';

export type {
  AiCitation,
  CopilotAggregateMetric,
  CopilotQueryPayload,
  GroundedSchemaMetadata,
  GroundedTableSchema,
};
export { getGroundedSchemaMetadata };

/**
 * Routes natural-language ERP queries through strictly grounded, parameterized SQL handlers
 * and records every query + citation count into ai_audit_logs.
 */
export async function processGroundedCopilotQuery(
  db: DbClient,
  queryText: string
): Promise<CopilotQueryPayload> {
  const startedAt = Date.now();
  const lower = queryText.toLowerCase();
  const company = await getActiveCompany(db);

  if (!company) {
    const executionMs = Math.max(1, Date.now() - startedAt);
    await recordAiAuditLog(db, {
      companyId: null,
      module: 'ai_assistant',
      action: 'query_no_company',
      promptOrInput: queryText.slice(0, 200),
      outputSummary: 'No active company configured in database',
      executionMs,
    });
    return {
      query: queryText,
      pillLabel: 'No Active Company',
      category: 'receivables',
      timestamp: new Date().toISOString(),
      aiSummary:
        'No active company exists in the database. Register a company or sync from TallyPrime before running ERP queries.',
      type: 'empty',
      grounded: true,
      queryPlan: 'SELECT * FROM companies WHERE is_active = 1 LIMIT 1',
      queryParams: [],
      sourceTables: ['companies'],
      sourceRecordCount: 0,
      dateRange: { minDate: null, maxDate: null },
      aggregates: [],
      citations: [],
      executionMs,
    };
  }

  let response: DraftPayload;

  if (lower.includes('reminder') || lower.includes('whatsapp') || lower.includes('email') || lower.includes('follow up') || lower.includes('followup')) {
    response = await handleReminderDraft(db, company, queryText);
  } else if (lower.includes('margin') || lower.includes('q3') || lower.includes('q4')) {
    response = await handleSkuMarginQuery(db, company, queryText);
  } else if (lower.includes('gst') || lower.includes('gstr') || lower.includes('itc') || lower.includes('cgst') || lower.includes('sgst') || lower.includes('igst') || lower.includes('tax')) {
    response = await handleGstQuery(db, company, queryText);
  } else if (lower.includes('movement') || lower.includes('inward') || lower.includes('outward') || lower.includes('transfer') || lower.includes('dispatch')) {
    response = await handleStockMovementsQuery(db, company, queryText);
  } else if (
    lower.includes('sales') ||
    lower.includes('purchase') ||
    lower.includes('voucher') ||
    lower.includes('revenue') ||
    lower.includes('turnover') ||
    lower.includes('payment') ||
    lower.includes('receipt') ||
    lower.includes('journal') ||
    lower.includes('invoice')
  ) {
    response = await handleVoucherAggregationQuery(db, company, queryText);
  } else if (
    lower.includes('dead') ||
    lower.includes('overstock') ||
    lower.includes('slow') ||
    lower.includes('stock') ||
    lower.includes('burn') ||
    lower.includes('reorder') ||
    lower.includes('inventory') ||
    lower.includes('sku') ||
    lower.includes('insufficient') ||
    lower.includes('velocity')
  ) {
    response = await handleInventoryIntelQuery(db, company, queryText);
  } else if (
    lower.includes('overview') ||
    lower.includes('snapshot') ||
    lower.includes('dashboard') ||
    lower.includes('summary')
  ) {
    response = await handleExecutiveOverview(db, company, queryText);
  } else if (
    lower.includes('debtor') ||
    lower.includes('creditor') ||
    lower.includes('receivable') ||
    lower.includes('payable') ||
    lower.includes('overdue') ||
    lower.includes('cash') ||
    lower.includes('bank') ||
    lower.includes('ledger') ||
    lower.includes('balance') ||
    lower.includes('vendor') ||
    lower.includes('supplier') ||
    lower.includes('customer')
  ) {
    response = await handleLedgerQuery(db, company, queryText);
  } else {
    response = await handleGeneralSearch(db, company, queryText);
  }

  const executionMs = Math.max(1, Date.now() - startedAt);
  await recordAiAuditLog(db, {
    companyId: company.id,
    module: 'ai_assistant',
    action: response.category,
    promptOrInput: queryText.slice(0, 200),
    outputSummary: `${response.pillLabel} (${response.citations.length} citations, ${executionMs}ms)`,
    referencedEntityType: response.citations[0]?.entityType || '',
    referencedEntityId: response.citations.map((c) => c.id).slice(0, 10).join(','),
    executionMs,
  });

  return { ...response, grounded: true, executionMs };
}
