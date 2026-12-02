import assert from 'node:assert/strict';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { openDatabase } from '../../database/src/index.ts';
import {
  generateTallyVoucherXML,
  TallyConnectorClient,
  validateIndianGSTIN,
} from '../../tally-connector/src/index.ts';
import {
  assertStrongProductionSecret,
  buildCorsHeaders,
  getBackendConfig,
  isBridgeAuthorized,
  isOriginAllowed,
} from './config/env.ts';
import { getClientIp, serveStaticFile } from './http/context.ts';
import { handleApiRequest } from './index.ts';
import { assertStrongPassword, verifySessionToken } from './security/auth.ts';
import { redactSensitiveMeta } from './security/logger.ts';
import { RateLimiter } from './security/rateLimiter.ts';
import { computeInventoryPredictions, computeRoiMetrics, processCopilotQuery } from './services/tallyEngine.ts';

async function invokeRoute(
  ctx: Parameters<typeof handleApiRequest>[2],
  options: {
    method: string;
    path: string;
    headers?: Record<string, string>;
    body?: unknown;
  }
): Promise<{ status: number; headers: Record<string, string>; json: Record<string, unknown> }> {
  const payload = options.body !== undefined ? JSON.stringify(options.body) : '';
  const req = Readable.from(payload ? [Buffer.from(payload, 'utf-8')] : []) as unknown as http.IncomingMessage;
  req.method = options.method;
  req.url = options.path;
  req.headers = { host: 'localhost:3001', ...(options.headers || {}) };

  let status = 200;
  let responseHeaders: Record<string, string> = {};
  const chunks: Buffer[] = [];

  const res = {
    writeHead(code: number, hdrs?: Record<string, string>) {
      status = code;
      if (hdrs) {
        for (const [k, v] of Object.entries(hdrs)) {
          responseHeaders[k.toLowerCase()] = String(v);
        }
      }
      return this;
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
    },
  } as unknown as http.ServerResponse;

  await handleApiRequest(req, res, ctx);
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  return {
    status,
    headers: responseHeaders,
    json: raw ? (JSON.parse(raw) as Record<string, unknown>) : {},
  };
}

// 1. Validate CORS allowlist configuration for erp.aiatlasindia.com and local dev
const config = getBackendConfig();
assert.equal(isOriginAllowed('https://erp.aiatlasindia.com', config.allowedOrigins), true);
assert.equal(isOriginAllowed('https://www.erp.aiatlasindia.com', config.allowedOrigins), true);
assert.equal(isOriginAllowed('http://localhost:5173', config.allowedOrigins), true);
assert.equal(isOriginAllowed('http://127.0.0.1:5173', config.allowedOrigins), true);
assert.equal(isOriginAllowed('https://unauthorized-origin.example', config.allowedOrigins), false);

const prodCors = buildCorsHeaders('https://erp.aiatlasindia.com', config.allowedOrigins);
assert.equal(prodCors['Access-Control-Allow-Origin'], 'https://erp.aiatlasindia.com');
assert.equal(prodCors['Vary'], 'Origin');

const blockedCors = buildCorsHeaders('https://unauthorized-origin.example', config.allowedOrigins);
assert.equal(blockedCors['Access-Control-Allow-Origin'], undefined);

// 2. Verify empty database starts with zero fake/dummy business data
const { db } = await openDatabase(':memory:');
const emptyCopilot = await processCopilotQuery(db, 'Show overdue receivables above ₹50,000');
assert.equal(emptyCopilot.type, 'empty');
assert.equal((await computeInventoryPredictions(db, false, 'All')).length, 0);

const ctx = { db, config, tallyClient: new TallyConnectorClient() };

// 3. Health check before any data + CORS allowlist check
const healthRes = await invokeRoute(ctx, {
  method: 'GET',
  path: '/api/health',
  headers: { origin: 'https://erp.aiatlasindia.com' },
});
assert.equal(healthRes.status, 200);
assert.equal(healthRes.headers['access-control-allow-origin'], 'https://erp.aiatlasindia.com');
assert.equal(healthRes.json.company, null);
assert.deepEqual(healthRes.json.counts, {
  skuCount: 0,
  debtorCount: 0,
  invoiceCount: 0,
  gstrCount: 0,
  godownCount: 0,
  movementCount: 0,
  auditCount: 0,
  roiCount: 0,
});

// Disallowed origin gets 403
const forbiddenRes = await invokeRoute(ctx, {
  method: 'GET',
  path: '/api/health',
  headers: { origin: 'https://unauthorized-origin.example' },
});
assert.equal(forbiddenRes.status, 403);

// Reject invoice extraction when no real invoice payload is provided
const missingInvRes = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/invoices/extract',
  headers: { 'content-type': 'application/json' },
  body: {},
});
assert.equal(missingInvRes.status, 400);

// Sync real data into :memory: DB via /api/tally/sync and verify relational endpoints
const syncRes = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/tally/sync',
  headers: { 'content-type': 'application/json' },
  body: {
    companyName: 'Test Engineering Works Pvt Ltd',
    gstin: '27AABCU9603R1ZM',
    debtors: [
      {
        ledgerName: 'Unit Test Debtor',
        gstin: '27AABCT1234F1Z5',
        overdueAmount: 75000,
        oldestBill: 'UT-001',
        daysOverdue: 60,
        creditLimit: 50000,
        status: 'Remind',
      },
    ],
    skus: [
      {
        skuCode: 'SKU-TEST-01',
        productName: 'Test Bearing Assembly',
        category: 'Industrial',
        hsnSac: '84821011',
        taxRate: 18,
        unit: 'pcs',
        unitCost: 500,
        currentStock: 10,
        monthlyVelocity: 60,
        leadTimeDays: 14,
        safetyStockBuffer: 15,
      },
    ],
  },
});
assert.equal(syncRes.status, 200);

// Stock movement endpoint updates stock atomically
const moveRes = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/stock-movements',
  headers: { 'content-type': 'application/json' },
  body: {
    sku: 'SKU-TEST-01',
    movementType: 'IN',
    quantity: 5,
    destinationGodownName: 'Main Store',
    referenceType: 'PO',
    referenceId: 'PO-UT-1',
  },
});
assert.equal(moveRes.status, 201);
assert.equal(moveRes.json.newStock, 15);

// Transactional Purchase Voucher updates stock, ledger balance, and audit log
const purchaseRes = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/vouchers',
  headers: { 'content-type': 'application/json' },
  body: {
    voucherType: 'Purchase',
    voucherNumber: 'PUR-UT-1',
    voucherDate: '2026-12-01',
    partyName: 'Test Vendor Corp',
    partyGstin: '27AABCV1234F1Z2',
    taxRegime: 'CGST_SGST',
    items: [
      {
        sku: 'SKU-TEST-01',
        description: 'Test Bearing Assembly',
        hsnSac: '84821011',
        quantity: 5,
        uom: 'PCS',
        rate: 500,
        gstRate: 18,
        godownName: 'Main Store',
      },
    ],
  },
});
assert.equal(purchaseRes.status, 201);
assert.equal(purchaseRes.json.grandTotal, 2950);

// Sales Voucher exceeding available stock (20) must rollback atomically when negative stock is disallowed
const overSellRes = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/vouchers',
  headers: { 'content-type': 'application/json' },
  body: {
    voucherType: 'Sales',
    voucherNumber: 'SLS-OVER-1',
    voucherDate: '2026-12-01',
    partyName: 'Unit Test Debtor',
    taxRegime: 'CGST_SGST',
    items: [
      {
        sku: 'SKU-TEST-01',
        description: 'Test Bearing Assembly',
        quantity: 99,
        uom: 'PCS',
        rate: 700,
        gstRate: 18,
      },
    ],
  },
});
assert.equal(overSellRes.status, 400);

// Verify voucher SLS-OVER-1 was NOT persisted due to rollback
const vchListAfterRollback = await invokeRoute(ctx, { method: 'GET', path: '/api/vouchers' });
const voucherNums = (vchListAfterRollback.json.vouchers as Array<{ voucher_number: string }>).map(
  (v) => v.voucher_number
);
assert.equal(voucherNums.includes('SLS-OVER-1'), false);

// Valid Sales Voucher within available stock (20) succeeds
const validSellRes = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/vouchers',
  headers: { 'content-type': 'application/json' },
  body: {
    voucherType: 'Sales',
    voucherNumber: 'SLS-UT-1',
    voucherDate: '2026-12-01',
    partyName: 'Unit Test Debtor',
    taxRegime: 'CGST_SGST',
    items: [
      {
        sku: 'SKU-TEST-01',
        description: 'Test Bearing Assembly',
        quantity: 10,
        uom: 'PCS',
        rate: 700,
        gstRate: 18,
        godownName: 'Main Store',
      },
    ],
  },
});
assert.equal(validSellRes.status, 201);

// Reports verification: Current Stock Summary, Low Stock, Stock Movements, Party Ledger Statement
const stockSummaryRes = await invokeRoute(ctx, { method: 'GET', path: '/api/reports/stock-summary' });
assert.equal(stockSummaryRes.status, 200);
const summaryItems = stockSummaryRes.json.items as Array<{ sku: string; currentStock: number }>;
assert.equal(summaryItems[0].currentStock, 10);

const lowStockRes = await invokeRoute(ctx, { method: 'GET', path: '/api/reports/low-stock' });
assert.equal(lowStockRes.status, 200);

const movementsRes = await invokeRoute(ctx, { method: 'GET', path: '/api/reports/stock-movements' });
assert.equal(movementsRes.status, 200);
assert.equal((movementsRes.json.movements as unknown[]).length, 3);

const ledgersRes = await invokeRoute(ctx, { method: 'GET', path: '/api/ledgers?group=Sundry+Debtors' });
const debtorId = (ledgersRes.json.ledgers as Array<{ id: number }>)[0].id;
const stmtRes = await invokeRoute(ctx, {
  method: 'GET',
  path: `/api/reports/ledger-statement?ledgerId=${debtorId}`,
});
assert.equal(stmtRes.status, 200);
assert.equal((stmtRes.json.entries as unknown[]).length, 1);

// 4. Token-authenticated Tally Sync Bridge pull, idempotency, conflict, pending, and ack tests
const securedCtx = {
  ...ctx,
  config: { ...config, tallySyncSecret: 'test-bridge-token-99' },
};

const unauthPull = await invokeRoute(securedCtx, {
  method: 'POST',
  path: '/api/tally/sync/pull',
  body: {},
});
assert.equal(unauthPull.status, 401);

const pullPayload = {
  units: [{ symbol: 'NOS', formalName: 'Numbers', decimalPlaces: 0, tallyGuid: 'unit-guid-1' }],
  godowns: [{ name: 'Synced Godown', tallyGuid: 'gd-guid-1' }],
  ledgers: [
    {
      ledgerName: 'Synced Customer',
      ledgerGroup: 'Sundry Debtors',
      gstin: '27AABCS1111F1Z9',
      tallyGuid: 'led-guid-1',
    },
  ],
  stockItems: [
    {
      sku: 'SKU-SYNC-01',
      itemName: 'Synced Sensor',
      uom: 'NOS',
      hsnSac: '90318000',
      taxRate: 18,
      unitCost: 1200,
      openingStock: 25,
      currentStock: 25,
      tallyGuid: 'stk-guid-1',
    },
  ],
  vouchers: [
    {
      voucherType: 'Purchase',
      voucherNumber: 'TALLY-PUR-100',
      voucherDate: '2026-12-01',
      partyName: 'Synced Supplier',
      taxRegime: 'CGST_SGST',
      taxableAmount: 1200,
      cgstAmount: 108,
      sgstAmount: 108,
      igstAmount: 0,
      grandTotal: 1416,
      tallyVoucherGuid: 'vch-guid-100',
    },
  ],
};

const firstPull = await invokeRoute(securedCtx, {
  method: 'POST',
  path: '/api/tally/sync/pull',
  headers: { authorization: 'Bearer test-bridge-token-99' },
  body: pullPayload,
});
assert.equal(firstPull.status, 200);
assert.equal(firstPull.json.skippedIdempotent, 0);
assert.equal(firstPull.json.conflicts, 0);

// Repeat pull with identical GUID/payload must be idempotent
const repeatPull = await invokeRoute(securedCtx, {
  method: 'POST',
  path: '/api/tally/sync/pull',
  headers: { authorization: 'Bearer test-bridge-token-99' },
  body: pullPayload,
});
assert.equal(repeatPull.status, 200);
assert.equal(repeatPull.json.skippedIdempotent, 5);

// Pull with conflicting GUID for same voucher number must flag conflict
const conflictPull = await invokeRoute(securedCtx, {
  method: 'POST',
  path: '/api/tally/sync/pull',
  headers: { authorization: 'Bearer test-bridge-token-99' },
  body: {
    vouchers: [
      {
        ...pullPayload.vouchers[0],
        tallyVoucherGuid: 'vch-guid-CONFLICT',
      },
    ],
  },
});
assert.equal(conflictPull.status, 200);
assert.equal(conflictPull.json.conflicts, 1);

// Pending outbound vouchers & ack flow
const pendingRes = await invokeRoute(securedCtx, {
  method: 'GET',
  path: '/api/tally/sync/pending',
  headers: { authorization: 'Bearer test-bridge-token-99' },
});
assert.equal(pendingRes.status, 200);
const pendingList = pendingRes.json.vouchers as Array<{ id: number }>;
assert.ok(pendingList.length >= 1);

const ackRes = await invokeRoute(securedCtx, {
  method: 'POST',
  path: '/api/tally/sync/ack',
  headers: { authorization: 'Bearer test-bridge-token-99' },
  body: {
    acks: [
      {
        voucherId: pendingList[0].id,
        status: 'synced',
        tallyGuid: 'tally-ack-guid-1',
      },
    ],
  },
});
assert.equal(ackRes.status, 200);
assert.equal(ackRes.json.syncedCount, 1);

const dashRes = await invokeRoute(ctx, { method: 'GET', path: '/api/tally/sync/dashboard' });
assert.equal(dashRes.status, 200);
assert.equal(dashRes.json.unitsCount, 1);
const dashCounts = dashRes.json.counts as { synced: number; conflict: number };
assert.ok(dashCounts.synced >= 1);
assert.equal(dashCounts.conflict, 1);

// Retry conflict voucher resets sync_status back to pending
const conflictRec = (dashRes.json.records as Array<{ sync_status: string; local_entity_id: number }>).find(
  (r) => r.sync_status === 'conflict'
);
assert.ok(conflictRec?.local_entity_id);
const retryRes = await invokeRoute(ctx, {
  method: 'POST',
  path: `/api/tally/sync/retry/${conflictRec.local_entity_id}`,
});
assert.equal(retryRes.status, 200);
assert.equal(retryRes.json.syncStatus, 'pending');

const invPredRes = await invokeRoute(ctx, {
  method: 'GET',
  path: '/api/inventory/predict?surge=true&windowDays=90',
});
assert.equal(invPredRes.status, 200);
const invSummary = invPredRes.json.summary as {
  insufficientHistoryCount: number;
  noHistoryCount: number;
};
assert.equal(invSummary.insufficientHistoryCount, 2);
assert.equal(invSummary.noHistoryCount, 1);

const items = invPredRes.json.items as Array<{
  skuCode: string;
  status: string;
  currentStock: number;
  historicalOutQty: number;
  actualDailyBurnRate: number;
  daysOfInventory: number | null;
  historyConfidence: string;
  hasSufficientHistory: boolean;
  insufficientHistoryReason: string | null;
}>;
assert.equal(items.length, 2);
const testItem = items.find((i) => i.skuCode === 'SKU-TEST-01')!;
assert.equal(testItem.currentStock, 10);
// 10 units sold in SLS-UT-1 (1 tx / 1 day) -> burn computed, but flagged insufficient history
assert.equal(testItem.historicalOutQty, 10);
assert.ok(testItem.actualDailyBurnRate > 0);
assert.ok(testItem.daysOfInventory !== null);
assert.equal(testItem.historyConfidence, 'insufficient');
assert.equal(testItem.hasSufficientHistory, false);
assert.ok(testItem.insufficientHistoryReason?.includes('Insufficient history'));

const syncItem = items.find((i) => i.skuCode === 'SKU-SYNC-01')!;
// SKU-SYNC-01 has 0 OUT movements -> no fabricated burn rate & flagged none
assert.equal(syncItem.historicalOutQty, 0);
assert.equal(syncItem.actualDailyBurnRate, 0);
assert.equal(syncItem.daysOfInventory, null);
assert.equal(syncItem.historyConfidence, 'none');
assert.equal(syncItem.hasSufficientHistory, false);

const copilotRes = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/copilot/query',
  headers: { 'content-type': 'application/json' },
  body: { query: 'Show overdue receivables above ₹50,000 for more than 45 days' },
});
assert.equal(copilotRes.status, 200);
assert.equal(copilotRes.json.type, 'table');
assert.equal(copilotRes.json.grounded, true);
assert.ok(typeof copilotRes.json.queryPlan === 'string');
assert.ok((copilotRes.json.sourceTables as string[]).includes('ledgers'));
assert.ok((copilotRes.json.aggregates as unknown[]).length >= 1);
assert.ok((copilotRes.json.citations as unknown[]).length >= 1);
const tableData = copilotRes.json.tableData as { rows: unknown[] };
assert.equal(tableData.rows.length, 1);

// Executive Overview & GST Output vs Input aggregations
const overviewCopilot = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/copilot/query',
  headers: { 'content-type': 'application/json' },
  body: { query: 'Give an executive overview and summary across vouchers and inventory' },
});
assert.equal(overviewCopilot.status, 200);
assert.equal(overviewCopilot.json.type, 'table');
assert.ok((overviewCopilot.json.sourceTables as string[]).includes('vouchers'));
assert.ok((overviewCopilot.json.dateRange as { minDate: string | null }).minDate !== null);

const gstSummaryCopilot = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/copilot/query',
  headers: { 'content-type': 'application/json' },
  body: { query: 'Show GST output vs input tax summary' },
});
assert.equal(gstSummaryCopilot.status, 200);
assert.equal(gstSummaryCopilot.json.type, 'table');
assert.ok((gstSummaryCopilot.json.citations as unknown[]).length >= 2);

// Real SKU margin falls back to posted Sales/Purchase voucher_items when q3/q4 cols are 0
const skuRealMarginCopilot = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/copilot/query',
  headers: { 'content-type': 'application/json' },
  body: { query: 'Compare margin for SKU-TEST-01' },
});
assert.equal(skuRealMarginCopilot.status, 200);
assert.equal(skuRealMarginCopilot.json.type, 'table');
assert.ok((skuRealMarginCopilot.json.citations as unknown[]).length >= 2);

// Query for non-existent SKU must return empty without hallucinating
const missingSkuCopilot = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/copilot/query',
  headers: { 'content-type': 'application/json' },
  body: { query: 'Compare Q3 vs Q4 margin for SKU-NONEXISTENT-999' },
});
assert.equal(missingSkuCopilot.status, 200);
assert.equal(missingSkuCopilot.json.type, 'empty');
assert.equal((missingSkuCopilot.json.citations as unknown[]).length, 0);

// 5. AI Voucher & Ledger Draft -> Review -> Confirm flow
const draftRes = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/ai/draft-voucher',
  headers: { 'content-type': 'application/json' },
  body: {
    instruction: 'Purchase 4 pcs of SKU-TEST-01 from New Hardware Vendor at ₹520 bill PUR-AI-101 with IGST',
  },
});
assert.equal(draftRes.status, 200);
assert.equal(draftRes.json.status, 'DRAFT_FOR_REVIEW');
assert.equal(draftRes.json.requiresUserApproval, true);
assert.ok(typeof draftRes.json.confidenceScore === 'number');
assert.ok((draftRes.json.fieldConfidences as unknown[]).length >= 4);
assert.equal((draftRes.json.suggestedNewLedgers as unknown[]).length, 1);
const suggestedVch = draftRes.json.suggestedVoucher as {
  voucherType: 'Purchase';
  voucherNumber: string;
  voucherDate: string;
  partyName: string;
  taxRegime: 'IGST';
  grandTotal: number;
  items: unknown[];
};
assert.equal(suggestedVch.voucherType, 'Purchase');
assert.equal(suggestedVch.taxRegime, 'IGST');
assert.equal(suggestedVch.grandTotal, 2454.4);

// Reject confirmation when reviewedAndApproved === false
const unapprovedConfirm = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/ai/confirm-voucher',
  headers: { 'content-type': 'application/json' },
  body: {
    ...suggestedVch,
    reviewedAndApproved: false,
  },
});
assert.equal(unapprovedConfirm.status, 400);

// Confirm draft was NOT persisted before user confirmation
const preConfirmCheck = await db.queryOne<{ cnt: number }>(
  "SELECT COUNT(*) as cnt FROM vouchers WHERE voucher_number = 'PUR-AI-101'"
);
assert.equal(preConfirmCheck?.cnt, 0);

// User confirms & saves draft
const confirmRes = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/ai/confirm-voucher',
  headers: { 'content-type': 'application/json' },
  body: {
    ...suggestedVch,
    newLedgersToCreate: draftRes.json.suggestedNewLedgers,
    pushToTally: false,
    reviewedAndApproved: true,
  },
});
assert.equal(confirmRes.status, 201, `Expected 201, got ${confirmRes.status}: ${JSON.stringify(confirmRes.json)}`);
assert.equal(confirmRes.json.voucherNumber, 'PUR-AI-101');
const postConfirmCheck = await db.queryOne<{ current_stock: number }>(
  "SELECT current_stock FROM inventory_items WHERE sku = 'SKU-TEST-01'"
);
assert.equal(postConfirmCheck?.current_stock, 14);

// Raw OCR Invoice extraction stays preview-only and enforces reviewedAndApproved before DB commit
const ocrPreviewRes = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/invoices/extract',
  headers: { 'content-type': 'application/json' },
  body: {
    rawText:
      'Supplier: Test Vendor Corp\nGSTIN: 27AABCV1234F1Z2\nInvoice No: OCR-PUR-77\nDate: 2026-12-01\nSKU-TEST-01 2 pcs @ 500 18%',
  },
});
assert.equal(ocrPreviewRes.status, 200);
assert.equal(ocrPreviewRes.json.status, 'DRAFT_FOR_REVIEW');
assert.equal(ocrPreviewRes.json.saved, false);
assert.ok(typeof ocrPreviewRes.json.confidenceScore === 'number');
const preOcrDbCount = await db.queryOne<{ cnt: number }>(
  "SELECT COUNT(*) as cnt FROM vouchers WHERE voucher_number = 'OCR-PUR-77'"
);
assert.equal(preOcrDbCount?.cnt, 0);

const unapprovedSaveRes = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/invoices/extract',
  headers: { 'content-type': 'application/json' },
  body: {
    invoice: ocrPreviewRes.json.invoice,
    save: true,
    reviewedAndApproved: false,
  },
});
assert.equal(unapprovedSaveRes.status, 400);

const approvedSaveRes = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/invoices/extract',
  headers: { 'content-type': 'application/json' },
  body: {
    invoice: ocrPreviewRes.json.invoice,
    save: true,
    reviewedAndApproved: true,
  },
});
assert.equal(approvedSaveRes.status, 200);
assert.equal(approvedSaveRes.json.status, 'COMMITTED');
assert.equal(approvedSaveRes.json.saved, true);

// Verify unknown SKU draft never fabricates an 18% GST rate
const unknownSkuDraft = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/ai/draft-voucher',
  headers: { 'content-type': 'application/json' },
  body: {
    instruction: 'Purchase 2 pcs of SKU-DOES-NOT-EXIST from Unknown Vendor at ₹100',
  },
});
assert.equal(unknownSkuDraft.status, 200);
const unknownSuggested = unknownSkuDraft.json.suggestedVoucher as {
  items: Array<{ gstRate: number }>;
  totalTaxAmount: number;
};
assert.equal(unknownSuggested.items[0].gstRate, 0);
assert.equal(unknownSuggested.totalTaxAmount, 0);
assert.ok((unknownSkuDraft.json.warnings as string[]).some((w) => w.includes('gstRate set to 0%')));

// Verify ROI assessment rejects missing inputs instead of silently inventing values
const emptyRoiRes = await invokeRoute(ctx, {
  method: 'POST',
  path: '/api/roi/assessments',
  headers: { 'content-type': 'application/json' },
  body: {},
});
assert.equal(emptyRoiRes.status, 400);

// 4. ROI calculation & GSTIN/XML check
const roi = computeRoiMetrics({
  monthlyInvoices: 1500,
  activeSKUs: 1200,
  manualHoursPerWeek: 30,
  inventoryHoldingLakhs: 250,
});
assert.ok(roi.annualHoursSaved > 1000);
assert.equal(roi.unlockedCapitalLakhs, 10.5);

assert.equal(validateIndianGSTIN('27AABCU9603R1ZM').valid, true);
const sampleXml = generateTallyVoucherXML({
  invoiceNumber: 'INV-TEST-1',
  invoiceDate: '2026-12-01',
  poReference: 'PO-1',
  vendorName: 'Test Supplier',
  vendorGstin: '27AABCU9603R1ZM',
  vendorAddress: 'Mumbai',
  vendorState: 'Maharashtra',
  buyerName: 'Test Engineering Works Pvt Ltd',
  buyerGstin: '27AABCU9603R1ZM',
  buyerAddress: 'Mumbai',
  buyerState: 'Maharashtra',
  placeOfSupply: '27-Maharashtra',
  taxType: 'CGST_SGST',
  lineItems: [
    {
      description: 'Bearing',
      skuCode: 'SKU-TEST-01',
      hsn: '84821011',
      quantity: 10,
      unit: 'PCS',
      rate: 500,
      taxableValue: 5000,
      cgstRate: 9,
      cgstAmount: 450,
      sgstRate: 9,
      sgstAmount: 450,
      totalAmount: 5900,
    },
  ],
  taxableTotal: 5000,
  totalCgst: 450,
  totalSgst: 450,
  totalIgst: 0,
  grandTotal: 5900,
  paymentTerms: '30 Days',
});
assert.ok(sampleXml.includes('<VOUCHERNUMBER>INV-TEST-1</VOUCHERNUMBER>'));

// Multi-day stock_movements transition SKU-SYNC-01 to sufficient history confidence
const syncItemRow = await db.queryOne<{ id: number; company_id: number }>(
  "SELECT id, company_id FROM inventory_items WHERE sku = 'SKU-SYNC-01'"
);
assert.ok(syncItemRow);
for (const daysAgo of [25, 18, 10, 3]) {
  const dt = new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);
  await db.execute(
    "INSERT INTO stock_movements (company_id, item_id, movement_type, quantity, unit_rate, reference_type, reference_id, moved_at) VALUES (?, ?, 'OUT', 2, 1200, 'SO', ?, ?)",
    [syncItemRow.company_id, syncItemRow.id, `SO-HIST-${daysAgo}`, dt]
  );
}
const updatedPredict = await computeInventoryPredictions(db, false, 'All', 90);
const syncAfterHist = updatedPredict.find((i) => i.skuCode === 'SKU-SYNC-01')!;
assert.equal(syncAfterHist.outMovementCount, 4);
assert.equal(syncAfterHist.distinctOutDays, 4);
assert.equal(syncAfterHist.historicalOutQty, 8);
assert.equal(syncAfterHist.historyConfidence, 'moderate');
assert.equal(syncAfterHist.hasSufficientHistory, true);
assert.equal(syncAfterHist.insufficientHistoryReason, null);
assert.ok(syncAfterHist.dailyDemandStdDev === 0);

await db.close();

// 5. AI Grounding with EMPTY DB — must never fabricate any numbers or entities
const { db: emptyDb } = await openDatabase(':memory:');
const emptyGroundCheck = await processCopilotQuery(emptyDb, 'Which debtors are overdue and what is our current stock?');
assert.equal(emptyGroundCheck.type, 'empty');
assert.equal(emptyGroundCheck.grounded, true);
assert.equal(emptyGroundCheck.citations.length, 0);
assert.ok(
  emptyGroundCheck.aiSummary.toLowerCase().includes('no ') || emptyGroundCheck.aiSummary.toLowerCase().includes('not '),
  `Expected explicit empty-state message, got: ${emptyGroundCheck.aiSummary}`
);
const emptyPredict = await computeInventoryPredictions(emptyDb, false, 'All');
assert.equal(emptyPredict.length, 0);
await emptyDb.close();

// 6. Auth, RBAC (Admin / Accountant / Inventory Manager), Input Validation, Payload Size & Rate Limiting
const { db: secDb } = await openDatabase(':memory:');
const secConfig = {
  ...config,
  authJwtSecret: 'verify-test-secret-minimum-32-chars-long-key',
  authRequired: true,
  rateLimitWindowMs: 60_000,
  rateLimitMaxRequests: 25,
  rateLimitAuthMax: 5,
};
const secCtx = {
  db: secDb,
  config: secConfig,
  tallyClient: new TallyConnectorClient({ host: '127.0.0.1', port: 59999, timeoutMs: 250 }),
  rateLimiter: new RateLimiter(),
};

const authStatusBefore = await invokeRoute(secCtx, { method: 'GET', path: '/api/auth/status' });
assert.equal(authStatusBefore.status, 200);
assert.equal(authStatusBefore.json.requiresBootstrap, true);
assert.ok(authStatusBefore.headers['x-request-id']);
assert.equal(authStatusBefore.headers['x-content-type-options'], 'nosniff');

// Unauthenticated request to protected endpoint must return 401
const unauthLedgers = await invokeRoute(secCtx, { method: 'GET', path: '/api/ledgers' });
assert.equal(unauthLedgers.status, 401);

// Bootstrap Admin + Company
const bootstrapRes = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/auth/bootstrap',
  headers: { 'content-type': 'application/json' },
  body: {
    fullName: 'Security Admin',
    email: 'admin@erp.aiatlasindia.com',
    password: 'StrongPassword#2026',
    companyName: 'Verified Prod Engineering Pvt Ltd',
    gstin: '27AABCU9603R1ZM',
    stateName: 'Maharashtra',
  },
});
assert.equal(bootstrapRes.status, 201);
const adminToken = String(bootstrapRes.json.token);
assert.ok(adminToken.split('.').length === 3);

// Second bootstrap call must be rejected with 409 Conflict
const duplicateBootstrap = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/auth/bootstrap',
  headers: { 'content-type': 'application/json' },
  body: {
    fullName: 'Attacker',
    email: 'attacker@example.com',
    password: 'Password1234',
  },
});
assert.equal(duplicateBootstrap.status, 409);

// Admin provisions Accountant and Inventory Manager
const createAccountant = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/users',
  headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
  body: {
    fullName: 'Chief Accountant',
    email: 'accountant@erp.aiatlasindia.com',
    roleName: 'Accountant',
    password: 'AccountantPassword#1',
  },
});
assert.equal(createAccountant.status, 201);

const createInvMgr = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/users',
  headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
  body: {
    fullName: 'Warehouse Lead',
    email: 'inventory@erp.aiatlasindia.com',
    roleName: 'Inventory Manager',
    password: 'InventoryPassword#1',
  },
});
assert.equal(createInvMgr.status, 201);

// Login both users
const invLogin = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/auth/login',
  headers: { 'content-type': 'application/json' },
  body: { email: 'inventory@erp.aiatlasindia.com', password: 'InventoryPassword#1' },
});
assert.equal(invLogin.status, 200);
const invToken = String(invLogin.json.token);

const accLogin = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/auth/login',
  headers: { 'content-type': 'application/json' },
  body: { email: 'accountant@erp.aiatlasindia.com', password: 'AccountantPassword#1' },
});
assert.equal(accLogin.status, 200);
const accToken = String(accLogin.json.token);

// Inventory Manager CAN manage godowns/items, CANNOT create ledgers or post Sales vouchers (403)
const invGodownOk = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/godowns',
  headers: { authorization: `Bearer ${invToken}`, 'content-type': 'application/json' },
  body: { name: 'Secured Hub A', stateName: 'Maharashtra', isPrimary: true },
});
assert.equal(invGodownOk.status, 201);

const invItemOk = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/inventory/items',
  headers: { authorization: `Bearer ${invToken}`, 'content-type': 'application/json' },
  body: { sku: 'SKU-SEC-1', itemName: 'Precision Bolt', uom: 'PCS', taxRate: 18, openingStock: 25 },
});
assert.equal(invItemOk.status, 201);

const invLedgerForbidden = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/ledgers',
  headers: { authorization: `Bearer ${invToken}`, 'content-type': 'application/json' },
  body: { ledgerName: 'Blocked Party', ledgerGroup: 'Sundry Debtors' },
});
assert.equal(invLedgerForbidden.status, 403);

const invSalesForbidden = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/vouchers',
  headers: { authorization: `Bearer ${invToken}`, 'content-type': 'application/json' },
  body: {
    voucherType: 'Sales',
    voucherNumber: 'SLS-SEC-1',
    voucherDate: '2026-12-01',
    partyName: 'Anyone',
    items: [{ sku: 'SKU-SEC-1', quantity: 1, rate: 100 }],
  },
});
assert.equal(invSalesForbidden.status, 403);

// Accountant CAN create ledgers and post Sales voucher, CANNOT create users or godowns (403)
const accLedgerOk = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/ledgers',
  headers: { authorization: `Bearer ${accToken}`, 'content-type': 'application/json' },
  body: { ledgerName: 'Accountant Client Ltd', ledgerGroup: 'Sundry Debtors', stateName: 'Maharashtra' },
});
assert.equal(accLedgerOk.status, 201);

const accUsersForbidden = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/users',
  headers: { authorization: `Bearer ${accToken}`, 'content-type': 'application/json' },
  body: { fullName: 'X', email: 'x@example.com', roleName: 'Accountant', password: 'Password123' },
});
assert.equal(accUsersForbidden.status, 403);

const accSalesOk = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/vouchers',
  headers: { authorization: `Bearer ${accToken}`, 'content-type': 'application/json' },
  body: {
    voucherType: 'Sales',
    voucherNumber: 'SLS-SEC-2',
    voucherDate: '2026-12-01',
    partyName: 'Accountant Client Ltd',
    taxRegime: 'CGST_SGST',
    items: [{ sku: 'SKU-SEC-1', description: 'Precision Bolt', quantity: 5, rate: 200, gstRate: 18 }],
  },
});
assert.equal(accSalesOk.status, 201);

// Validation errors (400 bad email) & Payload Too Large (413)
const invalidUserEmail = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/users',
  headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
  body: { fullName: 'Bad', email: 'not-an-email', roleName: 'Accountant' },
});
assert.equal(invalidUserEmail.status, 400);

const oversizedReq = Readable.from([Buffer.alloc(2 * 1024 * 1024 + 32, 'a')]) as unknown as http.IncomingMessage;
oversizedReq.method = 'POST';
oversizedReq.url = '/api/ledgers';
oversizedReq.headers = {
  host: 'localhost:3001',
  authorization: `Bearer ${adminToken}`,
  'content-type': 'application/json',
};
let oversizedStatus = 0;
const oversizedRes = {
  writeHead(code: number) {
    oversizedStatus = code;
    return this;
  },
  end() {
    // noop
  },
} as unknown as http.ServerResponse;
await handleApiRequest(oversizedReq, oversizedRes, secCtx);
assert.equal(oversizedStatus, 413);

// Rate limiting (5 auth requests allowed in window -> 6th returns 429)
const freshLimiterCtx = { ...secCtx, rateLimiter: new RateLimiter() };
for (let i = 0; i < 5; i += 1) {
  const attempt = await invokeRoute(freshLimiterCtx, {
    method: 'POST',
    path: '/api/auth/login',
    headers: { 'content-type': 'application/json' },
    body: { email: 'accountant@erp.aiatlasindia.com', password: 'wrong-password' },
  });
  assert.equal(attempt.status, 401);
}
const throttled = await invokeRoute(freshLimiterCtx, {
  method: 'POST',
  path: '/api/auth/login',
  headers: { 'content-type': 'application/json' },
  body: { email: 'accountant@erp.aiatlasindia.com', password: 'wrong-password' },
});
assert.equal(throttled.status, 429);
assert.ok(Number(throttled.headers['retry-after']) >= 1);

// Grounded AI schema metadata endpoint & malformed ingestion 400 validation
const schemaRes = await invokeRoute(secCtx, {
  method: 'GET',
  path: '/api/ai/schema',
  headers: { authorization: `Bearer ${adminToken}` },
});
assert.equal(schemaRes.status, 200);
assert.equal(schemaRes.json.grounded, true);
assert.equal((schemaRes.json.tables as Array<{ name: string }>).length, 16);

const badIngestRes = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/ingest',
  headers: {
    authorization: `Bearer ${adminToken}`,
    'x-tally-sync-token': secConfig.tallySyncSecret,
    'content-type': 'application/json',
  },
  body: {
    format: 'csv',
    entity: 'inventory_items',
    content: 'sku,item_name,tax_rate\nSKU-X,Bad Tax,999',
  },
});
assert.equal(badIngestRes.status, 400);

const badXlsxRes = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/ingest',
  headers: {
    authorization: `Bearer ${adminToken}`,
    'x-tally-sync-token': secConfig.tallySyncSecret,
    'content-type': 'application/json',
  },
  body: {
    format: 'xlsx',
    content: Buffer.from('not-a-valid-zip-file').toString('base64'),
    sourceRef: 'bad.xlsx',
  },
});
assert.equal(badXlsxRes.status, 400);

// Live Tally sync dashboard probe + GUID collision conflict verification
const probedDashboard = await invokeRoute(secCtx, {
  method: 'GET',
  path: '/api/tally/sync/dashboard?probe=true',
  headers: { authorization: `Bearer ${adminToken}` },
});
assert.equal(probedDashboard.status, 200);
const tallyServer = probedDashboard.json.tallyServer as { connected: boolean; endpoint: string };
assert.equal(tallyServer.connected, false);
assert.equal(tallyServer.endpoint, 'http://127.0.0.1:59999');

const pullSeedVoucher = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/tally/sync/pull',
  headers: { 'x-tally-sync-token': secConfig.tallySyncSecret, 'content-type': 'application/json' },
  body: {
    vouchers: [
      {
        voucherType: 'Purchase',
        voucherNumber: 'TALLY-ORIG-1',
        voucherDate: '2026-12-01',
        partyName: 'Supplier Z',
        taxRegime: 'NONE',
        taxableAmount: 500,
        grandTotal: 500,
        tallyVoucherGuid: 'unique-guid-z1',
      },
    ],
  },
});
assert.equal(pullSeedVoucher.status, 200);
assert.equal((pullSeedVoucher.json.applied as { vouchers: number }).vouchers, 1);

const pullGuidCollision = await invokeRoute(secCtx, {
  method: 'POST',
  path: '/api/tally/sync/pull',
  headers: { 'x-tally-sync-token': secConfig.tallySyncSecret, 'content-type': 'application/json' },
  body: {
    vouchers: [
      {
        voucherType: 'Purchase',
        voucherNumber: 'TALLY-RENUMBERED-2',
        voucherDate: '2026-12-01',
        partyName: 'Supplier Z',
        taxRegime: 'NONE',
        taxableAmount: 500,
        grandTotal: 500,
        tallyVoucherGuid: 'unique-guid-z1',
      },
    ],
  },
});
assert.equal(pullGuidCollision.status, 200);
assert.equal(pullGuidCollision.json.conflicts, 1);

// 7. Production Security Hardening Verifications
assert.throws(() => assertStrongProductionSecret('short', 'AUTH_JWT_SECRET', 32));
assert.throws(() => assertStrongProductionSecret('changeme-with-a-very-long-placeholder-secret-string', 'AUTH_JWT_SECRET', 32));
assert.throws(() => assertStrongProductionSecret('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'AUTH_JWT_SECRET', 32));
assertStrongProductionSecret('9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a', 'AUTH_JWT_SECRET', 32);

// Production CORS & domain fallback check (localhost excluded by default when NODE_ENV=production)
const prevNodeEnv = process.env.NODE_ENV;
const prevJwt = process.env.AUTH_JWT_SECRET;
const prevSync = process.env.TALLY_SYNC_SECRET;
const prevCors = process.env.CORS_ALLOWED_ORIGINS;
const prevApiBase = process.env.API_BASE_URL;
try {
  process.env.NODE_ENV = 'production';
  process.env.AUTH_JWT_SECRET = '9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a';
  process.env.TALLY_SYNC_SECRET = '7e6d5c4b3a2f1e0d9c8b7a6f5e4d';
  delete process.env.CORS_ALLOWED_ORIGINS;
  delete process.env.API_BASE_URL;
  const prodDefaults = getBackendConfig();
  assert.equal(prodDefaults.apiBaseUrl, 'https://erp.aiatlasindia.com');
  assert.equal(isOriginAllowed('https://erp.aiatlasindia.com', prodDefaults.allowedOrigins), true);
  assert.equal(isOriginAllowed('https://erp-aiatlasindia.vercel.app', prodDefaults.allowedOrigins), true);
  assert.equal(
    isOriginAllowed('https://erp-aiatlasindia-3fncw0qf0-rajuvikramsingh789-7052.vercel.app', prodDefaults.allowedOrigins),
    true
  );
  assert.equal(
    isOriginAllowed('https://erp-aiatlasindia-next123-rajuvikramsingh789-7052.vercel.app', prodDefaults.allowedOrigins),
    true
  );
  assert.equal(isOriginAllowed('https://evil-app-rajuvikramsingh789-7052.vercel.app', prodDefaults.allowedOrigins), false);
  assert.equal(isOriginAllowed('http://localhost:5173', prodDefaults.allowedOrigins), false);

  const prodCtx = {
    ...secCtx,
    config: prodDefaults,
  };
  const vercelPreflight = await invokeRoute(prodCtx, {
    method: 'OPTIONS',
    path: '/api/copilot/query',
    headers: {
      origin: 'https://erp-aiatlasindia.vercel.app',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'content-type,authorization',
    },
  });
  assert.equal(vercelPreflight.status, 204);
  assert.equal(vercelPreflight.headers['access-control-allow-origin'], 'https://erp-aiatlasindia.vercel.app');
  assert.ok(vercelPreflight.headers['access-control-allow-methods']?.includes('POST'));
  assert.ok(vercelPreflight.headers['access-control-allow-headers']?.includes('Authorization'));

  const blockedPreflight = await invokeRoute(prodCtx, {
    method: 'OPTIONS',
    path: '/api/copilot/query',
    headers: { origin: 'https://unauthorized-origin.example' },
  });
  assert.equal(blockedPreflight.status, 403);
  assert.equal(blockedPreflight.headers['access-control-allow-origin'], undefined);

  const openMem = await openDatabase(':memory:');
  const openMemCtx = {
    ...ctx,
    db: openMem.db,
    rateLimiter: new RateLimiter(),
  };
  const vercelCopilotOk = await invokeRoute(openMemCtx, {
    method: 'POST',
    path: '/api/copilot/query',
    headers: { origin: 'https://erp-aiatlasindia.vercel.app', 'content-type': 'application/json' },
    body: { query: 'Show overdue receivables' },
  });
  assert.equal(vercelCopilotOk.status, 200);
  assert.equal(vercelCopilotOk.headers['access-control-allow-origin'], 'https://erp-aiatlasindia.vercel.app');
  assert.equal(vercelCopilotOk.json.grounded, true);

  const openHealthOk = await invokeRoute(openMemCtx, {
    method: 'GET',
    path: '/api/health',
    headers: { origin: 'http://localhost:3001' },
  });
  assert.equal(openHealthOk.status, 200);
  assert.equal(openHealthOk.json.databaseConnected, true);
  assert.equal(openHealthOk.json.copilotReady, true);
  assert.ok(typeof openHealthOk.json.databaseFile === 'string' && openHealthOk.json.databaseFile.length > 0);

  await openMem.db.close();
  const brokenHealthRes = await invokeRoute(openMemCtx, {
    method: 'GET',
    path: '/api/health',
    headers: { origin: 'http://localhost:3001' },
  });
  assert.equal(brokenHealthRes.status, 503);
  assert.equal(brokenHealthRes.json.databaseConnected, false);
  assert.equal(brokenHealthRes.json.code, 'DATABASE_ERROR');

  const brokenDbRes = await invokeRoute(
    openMemCtx,
    {
      method: 'POST',
      path: '/api/copilot/query',
      headers: { origin: 'https://erp-aiatlasindia.vercel.app', 'content-type': 'application/json' },
      body: { query: 'Show overdue receivables' },
    }
  );
  openMemCtx.rateLimiter.destroy();
  assert.equal(brokenDbRes.status, 503);
  assert.equal(brokenDbRes.json.code, 'DATABASE_ERROR');
  assert.equal(brokenDbRes.headers['access-control-allow-origin'], 'https://erp-aiatlasindia.vercel.app');
} finally {
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;
  if (prevJwt === undefined) delete process.env.AUTH_JWT_SECRET;
  else process.env.AUTH_JWT_SECRET = prevJwt;
  if (prevSync === undefined) delete process.env.TALLY_SYNC_SECRET;
  else process.env.TALLY_SYNC_SECRET = prevSync;
  if (prevCors === undefined) delete process.env.CORS_ALLOWED_ORIGINS;
  else process.env.CORS_ALLOWED_ORIGINS = prevCors;
  if (prevApiBase === undefined) delete process.env.API_BASE_URL;
  else process.env.API_BASE_URL = prevApiBase;
}

// JWT algorithm-confusion / weak password / fail-closed bridge auth
const fakeNoneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
const fakeClaims = Buffer.from(JSON.stringify({ sub: 1, role: 'Admin', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
assert.equal(verifySessionToken(`${fakeNoneHeader}.${fakeClaims}.`, secConfig.authJwtSecret), null);
assert.throws(() => assertStrongPassword('password123'));

const unauthBridgeReq = { headers: {} } as unknown as http.IncomingMessage;
assert.equal(isBridgeAuthorized(unauthBridgeReq, '', 'production'), false);
assert.equal(isBridgeAuthorized(unauthBridgeReq, '', 'development'), true);

// Sensitive log redaction
const scrubbed = redactSensitiveMeta({
  user: 'admin',
  password: 'SecretValue!',
  nested: { authJwtSecret: 'super-secret-jwt', safeField: 42 },
}) as { user: string; password: string; nested: { authJwtSecret: string; safeField: number } };
assert.equal(scrubbed.password, '[REDACTED]');
assert.equal(scrubbed.nested.authJwtSecret, '[REDACTED]');
assert.equal(scrubbed.nested.safeField, 42);

// Proxy IP spoofing defense & bounded rate limiter
const spoofReq = {
  headers: { 'x-forwarded-for': '203.0.113.99' },
  socket: { remoteAddress: '198.51.100.5' },
} as unknown as http.IncomingMessage;
assert.equal(getClientIp(spoofReq, true), '198.51.100.5');
const nginxHopReq = {
  headers: { 'x-forwarded-for': '203.0.113.50, 127.0.0.1' },
  socket: { remoteAddress: '127.0.0.1' },
} as unknown as http.IncomingMessage;
assert.equal(getClientIp(nginxHopReq, true), '203.0.113.50');
assert.equal(getClientIp(nginxHopReq, false), '127.0.0.1');

const boundedLimiter = new RateLimiter(60_000, 100);
for (let k = 0; k < 150; k += 1) {
  boundedLimiter.check(`ip-${k}:api`, 5, 60_000);
}
assert.ok(boundedLimiter.size() <= 100);
boundedLimiter.destroy();

// /api/roles restricted to Admin only
const accRolesForbidden = await invokeRoute(secCtx, {
  method: 'GET',
  path: '/api/roles',
  headers: { authorization: `Bearer ${accToken}` },
});
assert.equal(accRolesForbidden.status, 403);
const adminRolesOk = await invokeRoute(secCtx, {
  method: 'GET',
  path: '/api/roles',
  headers: { authorization: `Bearer ${adminToken}` },
});
assert.equal(adminRolesOk.status, 200);

// Static serving & path traversal protection (when frontend/dist exists)
const distDir = path.resolve(process.cwd(), '../frontend/dist');
if (fs.existsSync(path.join(distDir, 'index.html'))) {
  let traversalStatus = 0;
  const travRes = {
    writeHead(code: number) {
      traversalStatus = code;
      return this;
    },
    end() {
      // noop
    },
  } as unknown as http.ServerResponse;
  serveStaticFile('/../../package.json', travRes, distDir);
  assert.equal(traversalStatus, 403);
}

await secDb.close();
console.log('ALL BACKEND API, AI GROUNDING, AUTH, RBAC & RATE-LIMIT VERIFICATIONS PASSED');
