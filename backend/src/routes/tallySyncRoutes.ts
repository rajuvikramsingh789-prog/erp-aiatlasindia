import {
  acknowledgeTallyVoucherPushes,
  applyIdempotentTallyPull,
  getPendingVouchersForTallyPush,
  ingestCsvContent,
  ingestJsonPayload,
  ingestTallyXml,
  ingestXlsxWorkbook,
  resetVoucherForResync,
  type CsvEntityType,
  type JsonIngestPayload,
  type TallyPullBundle,
  type VoucherPushAck,
} from '../../../database/src/index.ts';
import { isBridgeAuthorized } from '../config/env.ts';
import { readJsonBody, sendJson, type RouteContext } from '../http/context.ts';
import { ValidationError } from '../security/validation.ts';
import { getGroundedTallySyncOverview } from '../services/tallyEngine.ts';

export async function handleTallySyncRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, method, pathname, db, config, tallyClient } = ctx;

  if (method === 'GET' && pathname === '/api/tally/status') {
    const status = await tallyClient.ping();
    sendJson(req, res, 200, status, config);
    return true;
  }

  if (method === 'POST' && pathname === '/api/ingest') {
    const isAdminSession = ctx.authUser?.role === 'Admin';
    if (!isAdminSession && !isBridgeAuthorized(req, config.tallySyncSecret, config.nodeEnv)) {
      sendJson(req, res, 401, { error: 'Unauthorized: invalid or missing sync token' }, config);
      return true;
    }
    const body = await readJsonBody<{
      format?: 'json' | 'csv' | 'tally-xml' | 'xlsx';
      entity?: CsvEntityType;
      companyCode?: string;
      payload?: JsonIngestPayload;
      content?: string;
      sourceRef?: string;
    }>(req);

    if (!body.format) {
      sendJson(req, res, 400, { error: 'format (json | csv | tally-xml | xlsx) is required' }, config);
      return true;
    }

    if (body.format === 'json') {
      let jsonPayload: JsonIngestPayload | null = body.payload ?? null;
      if (!jsonPayload && body.content) {
        try {
          jsonPayload = JSON.parse(body.content) as JsonIngestPayload;
        } catch {
          throw new ValidationError('Invalid JSON string in content field');
        }
      }
      if (!jsonPayload) {
        sendJson(req, res, 400, { error: 'payload or content JSON is required' }, config);
        return true;
      }
      try {
        const summary = await ingestJsonPayload(db, jsonPayload, {
          companyCode: body.companyCode,
          sourceRef: body.sourceRef || 'api_ingest',
        });
        sendJson(req, res, 200, summary, config);
      } catch (err) {
        throw new ValidationError(err instanceof Error ? err.message : 'JSON ingestion failed');
      }
      return true;
    }

    if (body.format === 'csv') {
      if (!body.entity || !body.content) {
        sendJson(req, res, 400, { error: 'entity and CSV content are required' }, config);
        return true;
      }
      try {
        const summary = await ingestCsvContent(db, body.entity, body.content, {
          companyCode: body.companyCode,
          sourceRef: body.sourceRef || 'api_ingest.csv',
        });
        sendJson(req, res, 200, summary, config);
      } catch (err) {
        throw new ValidationError(err instanceof Error ? err.message : 'CSV ingestion failed');
      }
      return true;
    }

    if (body.format === 'tally-xml') {
      if (!body.content) {
        sendJson(req, res, 400, { error: 'XML content is required' }, config);
        return true;
      }
      try {
        const summary = await ingestTallyXml(db, body.content, {
          companyCode: body.companyCode,
          sourceRef: body.sourceRef || 'api_ingest.xml',
        });
        sendJson(req, res, 200, summary, config);
      } catch (err) {
        throw new ValidationError(err instanceof Error ? err.message : 'Tally XML ingestion failed');
      }
      return true;
    }

    if (body.format === 'xlsx') {
      if (!body.content) {
        sendJson(req, res, 400, { error: 'Base64 XLSX content is required' }, config);
        return true;
      }
      try {
        const xlsxBuf = Buffer.from(body.content, 'base64');
        const report = await ingestXlsxWorkbook(db, xlsxBuf, {
          companyCode: body.companyCode,
          sourceRef: body.sourceRef || 'api_ingest.xlsx',
        });
        sendJson(req, res, 200, report, config);
      } catch (err) {
        throw new ValidationError(err instanceof Error ? err.message : 'XLSX workbook ingestion failed');
      }
      return true;
    }

    sendJson(req, res, 400, { error: `Unsupported format: ${body.format}` }, config);
    return true;
  }

  if (method === 'POST' && pathname === '/api/tally/sync/pull') {
    if (!isBridgeAuthorized(req, config.tallySyncSecret, config.nodeEnv)) {
      sendJson(req, res, 401, { error: 'Unauthorized: invalid or missing Tally Sync token' }, config);
      return true;
    }
    const body = await readJsonBody<TallyPullBundle>(req);
    sendJson(req, res, 200, await applyIdempotentTallyPull(db, body), config);
    return true;
  }

  if (method === 'GET' && pathname === '/api/tally/sync/pending') {
    if (!isBridgeAuthorized(req, config.tallySyncSecret, config.nodeEnv)) {
      sendJson(req, res, 401, { error: 'Unauthorized: invalid or missing Tally Sync token' }, config);
      return true;
    }
    const limit = Number(url.searchParams.get('limit') || 25);
    sendJson(req, res, 200, await getPendingVouchersForTallyPush(db, limit), config);
    return true;
  }

  if (method === 'POST' && pathname === '/api/tally/sync/ack') {
    if (!isBridgeAuthorized(req, config.tallySyncSecret, config.nodeEnv)) {
      sendJson(req, res, 401, { error: 'Unauthorized: invalid or missing Tally Sync token' }, config);
      return true;
    }
    const body = await readJsonBody<{ acks?: VoucherPushAck[] }>(req);
    if (!Array.isArray(body.acks)) {
      sendJson(req, res, 400, { error: 'acks array is required' }, config);
      return true;
    }
    sendJson(req, res, 200, await acknowledgeTallyVoucherPushes(db, body.acks), config);
    return true;
  }

  const retryVoucherMatch = /^\/api\/tally\/sync\/retry\/(\d+)$/.exec(pathname);
  if (method === 'POST' && retryVoucherMatch) {
    try {
      sendJson(req, res, 200, await resetVoucherForResync(db, Number(retryVoucherMatch[1])), config);
    } catch (err) {
      sendJson(req, res, 404, { error: err instanceof Error ? err.message : 'Voucher not found' }, config);
    }
    return true;
  }

  if (method === 'GET' && pathname === '/api/tally/sync/dashboard') {
    const probeTally = url.searchParams.get('probe') === 'true';
    const overview = await getGroundedTallySyncOverview(db, tallyClient, { probeTally });
    sendJson(req, res, 200, overview, config);
    return true;
  }

  if (method === 'POST' && pathname === '/api/tally/sync') {
    if (!isBridgeAuthorized(req, config.tallySyncSecret, config.nodeEnv)) {
      sendJson(req, res, 401, { error: 'Unauthorized: invalid or missing Tally Sync token' }, config);
      return true;
    }

    const body = await readJsonBody<{
      companyName?: string;
      gstin?: string;
      debtors?: Array<{
        ledgerName: string;
        gstin?: string;
        city?: string;
        contactPerson?: string;
        phone?: string;
        overdueAmount: number;
        oldestBill?: string;
        invoiceDate?: string;
        daysOverdue?: number;
        creditLimit?: number;
        status?: string;
      }>;
      skus?: Array<{
        skuCode: string;
        productName: string;
        category?: string;
        hsnSac?: string;
        unit?: string;
        taxRate?: number;
        unitCost?: number;
        currentStock?: number;
        monthlyVelocity?: number;
        leadTimeDays?: number;
        safetyStockBuffer?: number;
        storageLocation?: string;
        q3Revenue?: number;
        q4Revenue?: number;
        q3Cogs?: number;
        q4Cogs?: number;
        q3Units?: number;
        q4Units?: number;
      }>;
    }>(req);

    const summary = await ingestJsonPayload(
      db,
      {
        company: body.companyName?.trim()
          ? { name: body.companyName.trim(), gstin: body.gstin }
          : undefined,
        ledgers: (body.debtors || []).map((d) => ({
          ledgerName: d.ledgerName,
          ledgerGroup: 'Sundry Debtors',
          gstin: d.gstin,
          city: d.city,
          contactPerson: d.contactPerson,
          phone: d.phone,
          overdueAmount: d.overdueAmount,
          oldestBillRef: d.oldestBill,
          oldestBillDate: d.invoiceDate,
          daysOverdue: d.daysOverdue,
          creditLimit: d.creditLimit,
          status: d.status,
        })),
        inventory_items: (body.skus || []).map((s) => ({
          sku: s.skuCode,
          itemName: s.productName,
          category: s.category,
          hsnSac: s.hsnSac,
          uom: s.unit,
          taxRate: s.taxRate,
          unitCost: s.unitCost,
          openingStock: s.currentStock,
          currentStock: s.currentStock,
          monthlyVelocity: s.monthlyVelocity,
          leadTimeDays: s.leadTimeDays,
          safetyStock: s.safetyStockBuffer,
          storageBin: s.storageLocation,
          q3Revenue: s.q3Revenue,
          q4Revenue: s.q4Revenue,
          q3Cogs: s.q3Cogs,
          q4Cogs: s.q4Cogs,
          q3Units: s.q3Units,
          q4Units: s.q4Units,
        })),
      },
      { sourceRef: 'tally_connector_sync', syncDirection: 'IMPORT_FROM_TALLY' }
    );

    sendJson(
      req,
      res,
      200,
      {
        synced: {
          debtors: summary.counts.ledgers,
          skus: summary.counts.inventory_items,
          vouchers: summary.counts.vouchers,
        },
        syncLogId: summary.syncLogId,
        syncedAt: new Date().toISOString(),
      },
      config
    );
    return true;
  }

  if (method === 'GET' && pathname === '/api/sync-logs') {
    const logs = await db.queryAll('SELECT * FROM tally_sync_logs ORDER BY id DESC LIMIT 20');
    sendJson(req, res, 200, { logs }, config);
    return true;
  }

  if (method === 'GET' && pathname === '/api/activity') {
    const logs = await db.queryAll(
      `SELECT id, module, action, prompt_or_input, output_summary as summary,
              referenced_entity_type, referenced_entity_id, execution_ms, created_at
       FROM ai_audit_logs
       ORDER BY id DESC
       LIMIT 50`
    );
    sendJson(req, res, 200, { logs }, config);
    return true;
  }

  return false;
}
