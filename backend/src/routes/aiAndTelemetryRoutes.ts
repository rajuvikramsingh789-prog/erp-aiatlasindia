import path from 'node:path';
import {
  getActiveCompany,
  recordAiAuditLog,
  type VoucherPostingInput,
  type VoucherType,
} from '../../../database/src/index.ts';
import { readJsonBody, sendJson, type RouteContext } from '../http/context.ts';
import { logger } from '../security/logger.ts';
import { assertFiniteNumber } from '../security/validation.ts';
import {
  computeInventoryPredictions,
  computeRoiMetrics,
  getAiSchemaMetadata,
  processCopilotQuery,
} from '../services/tallyEngine.ts';
import {
  confirmAndPostVoucherDraft,
  draftVoucherAndLedgerProposal,
  type SuggestedNewLedger,
} from '../services/voucherDraftAssistant.ts';

export async function handleAiAndTelemetryRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, method, pathname, db, config, tallyClient, usersExist, authEnforced, authUser } = ctx;

  // Health & System Telemetry (verifies live PostgreSQL/SQLite connectivity & query execution)
  if (method === 'GET' && pathname === '/api/health') {
    const databaseFile =
      db.dialect === 'postgres'
        ? 'postgresql'
        : config.databasePath === ':memory:'
        ? ':memory:'
        : path.basename(config.databasePath || 'erp_atlas.db');
    const engineLabel = db.dialect === 'postgres' ? 'PostgreSQL (Connected)' : 'SQLite WAL (Connected)';
    try {
      const pingRow = await db.queryOne<{ ok?: number }>('SELECT 1 as ok');
      if (Number(pingRow?.ok) !== 1) {
        throw new Error('Database connectivity probe did not return 1');
      }
      const skuCount = (await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM inventory_items'))?.cnt ?? 0;
      const debtorCount =
        (await db.queryOne<{ cnt: number }>("SELECT COUNT(*) as cnt FROM ledgers WHERE ledger_group = 'Sundry Debtors'"))
          ?.cnt ?? 0;
      const invoiceCount =
        (
          await db.queryOne<{ cnt: number }>(
            "SELECT COUNT(*) as cnt FROM vouchers WHERE voucher_type IN ('Purchase', 'Sales')"
          )
        )?.cnt ?? 0;
      const gstrCount =
        (await db.queryOne<{ cnt: number }>("SELECT COUNT(*) as cnt FROM vouchers WHERE voucher_type = 'Purchase'"))
          ?.cnt ?? 0;
      const godownCount = (await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM godowns'))?.cnt ?? 0;
      const movementCount =
        (await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM stock_movements'))?.cnt ?? 0;
      const auditCount = (await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM audit_bookings'))?.cnt ?? 0;
      const roiCount = (await db.queryOne<{ cnt: number }>('SELECT COUNT(*) as cnt FROM roi_assessments'))?.cnt ?? 0;
      const company = await getActiveCompany(db);

      sendJson(
        req,
        res,
        200,
        {
          status: 'ok',
          service: 'erp.aiatlasindia.com API',
          environment: config.nodeEnv,
          publicDomain: config.publicDomain,
          database: engineLabel,
          databaseDialect: db.dialect,
          databaseConnected: true,
          databaseFile,
          copilotReady: true,
          tallyEndpoint: tallyClient.endpoint,
          authRequired: authEnforced,
          hasUsers: usersExist,
          company: company
            ? {
                id: company.id,
                companyCode: company.company_code,
                companyName: company.name,
                gstin: company.gstin,
                stateName: company.state_name,
                tallyVersion: company.tally_version,
                allowNegativeStock: company.allow_negative_stock === 1,
                lastSyncedAt: company.updated_at,
              }
            : null,
          counts: {
            skuCount,
            debtorCount,
            invoiceCount,
            gstrCount,
            godownCount,
            movementCount,
            auditCount,
            roiCount,
          },
          timestamp: new Date().toISOString(),
        },
        config
      );
    } catch (err) {
      logger.error('health_check_database_failed', {
        requestId: ctx.requestId,
        error: err instanceof Error ? err.message : String(err),
      });
      sendJson(
        req,
        res,
        503,
        {
          status: 'degraded',
          service: 'erp.aiatlasindia.com API',
          environment: config.nodeEnv,
          publicDomain: config.publicDomain,
          database: db.dialect === 'postgres' ? 'PostgreSQL Connection Failed' : 'SQLite Connection Failed',
          databaseDialect: db.dialect,
          databaseConnected: false,
          databaseFile,
          copilotReady: false,
          tallyEndpoint: tallyClient.endpoint,
          error: 'Database connectivity check failed. Verify database connection and migrations.',
          code: 'DATABASE_ERROR',
          company: null,
          counts: null,
          timestamp: new Date().toISOString(),
        },
        config
      );
    }
    return true;
  }

  // Grounded Schema Metadata for AI Retrieval
  if (method === 'GET' && pathname === '/api/ai/schema') {
    sendJson(req, res, 200, await getAiSchemaMetadata(db), config);
    return true;
  }

  // Natural Language Tally Copilot (Parameterized & Grounded)
  if (method === 'POST' && pathname === '/api/copilot/query') {
    const body = await readJsonBody<{ query?: string }>(req);
    const queryText = (body.query || '').trim();
    if (!queryText) {
      sendJson(req, res, 400, { error: 'Query text is required' }, config);
      return true;
    }
    try {
      sendJson(req, res, 200, await processCopilotQuery(db, queryText), config);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code || '';
      const message = err instanceof Error ? err.message : String(err);
      const isDbError =
        code.startsWith('ERR_SQLITE') ||
        code === 'ECONNREFUSED' ||
        code === 'ENOTFOUND' ||
        /^(08|28|3D|57)/.test(code) ||
        message.toLowerCase().includes('sqlite') ||
        message.toLowerCase().includes('postgres') ||
        message.toLowerCase().includes('database');
      logger.error('copilot_query_failed', {
        requestId: ctx.requestId,
        code: isDbError ? 'DATABASE_ERROR' : 'AI_ENGINE_ERROR',
        error: message,
      });
      if (isDbError) {
        sendJson(
          req,
          res,
          503,
          {
            error: 'ERP database is temporarily unavailable while executing the Copilot query.',
            code: 'DATABASE_ERROR',
            requestId: ctx.requestId,
          },
          config
        );
      } else {
        sendJson(
          req,
          res,
          502,
          {
            error: 'Copilot query engine failed to process this request.',
            code: 'AI_ENGINE_ERROR',
            requestId: ctx.requestId,
          },
          config
        );
      }
    }
    return true;
  }

  // AI Voucher & Ledger Draft Assistant (Draft -> User Review -> Confirm)
  if (method === 'POST' && pathname === '/api/ai/draft-voucher') {
    const body = await readJsonBody<{
      instruction?: string;
      voucherType?: VoucherType;
      voucherNumber?: string;
      voucherDate?: string;
      partyName?: string;
      partyGstin?: string;
    }>(req);
    if (!body.instruction?.trim()) {
      sendJson(req, res, 400, { error: 'instruction text is required' }, config);
      return true;
    }
    try {
      const draft = await draftVoucherAndLedgerProposal(db, {
        instruction: body.instruction,
        voucherType: body.voucherType,
        voucherNumber: body.voucherNumber,
        voucherDate: body.voucherDate,
        partyName: body.partyName,
        partyGstin: body.partyGstin,
      });
      sendJson(req, res, 200, draft, config);
    } catch (err) {
      sendJson(req, res, 400, { error: err instanceof Error ? err.message : 'Unable to draft voucher' }, config);
    }
    return true;
  }

  if (method === 'POST' && pathname === '/api/ai/confirm-voucher') {
    const body = await readJsonBody<
      Omit<VoucherPostingInput, 'companyId'> & {
        newLedgersToCreate?: SuggestedNewLedger[];
        pushToTally?: boolean;
        reviewedAndApproved?: boolean;
      }
    >(req);
    if (body.reviewedAndApproved !== true) {
      sendJson(
        req,
        res,
        400,
        { error: 'Explicit user review & approval (reviewedAndApproved: true) is required before posting.' },
        config
      );
      return true;
    }
    if (!body.voucherType || !body.voucherNumber?.trim() || !body.voucherDate?.trim()) {
      sendJson(
        req,
        res,
        400,
        { error: 'voucherType, voucherNumber, and voucherDate are required to confirm' },
        config
      );
      return true;
    }
    try {
      const confirmed = await confirmAndPostVoucherDraft(db, body, tallyClient);
      sendJson(req, res, 201, confirmed, config);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Confirmation failed';
      const status = msg.toLowerCase().includes('already exists') ? 409 : 400;
      sendJson(req, res, status, { error: msg }, config);
    }
    return true;
  }

  // AI Inventory & Reorder Predictor
  if (method === 'GET' && pathname === '/api/inventory/predict') {
    const surge = url.searchParams.get('surge') === 'true';
    const category = url.searchParams.get('category') || 'All';
    const windowDays = Math.min(365, Math.max(7, Number(url.searchParams.get('windowDays') || 90)));
    const items = await computeInventoryPredictions(db, surge, category, windowDays);

    const criticalCount = items.filter((s) => s.status === 'critical').length;
    const reorderCount = items.filter((s) => s.status === 'reorder').length;
    const deadstockCount = items.filter((s) => s.status === 'deadstock').length;
    const insufficientHistoryCount = items.filter((s) => !s.hasSufficientHistory).length;
    const noHistoryCount = items.filter((s) => s.historyConfidence === 'none').length;
    const totalDeadCapital = items
      .filter((s) => s.status === 'deadstock')
      .reduce((sum, s) => sum + s.capitalTiedUp, 0);

    sendJson(
      req,
      res,
      200,
      {
        demandSurgeActive: surge,
        category,
        lookbackDays: windowDays,
        items,
        summary: {
          criticalCount,
          reorderCount,
          deadstockCount,
          insufficientHistoryCount,
          noHistoryCount,
          totalDeadCapital,
        },
      },
      config
    );
    return true;
  }

  // ROI Assessments
  if (method === 'POST' && pathname === '/api/roi/assessments') {
    const body = await readJsonBody<{
      monthlyInvoices?: number;
      activeSKUs?: number;
      manualHoursPerWeek?: number;
      inventoryHoldingLakhs?: number;
    }>(req);

    const metrics = computeRoiMetrics({
      monthlyInvoices: assertFiniteNumber(body.monthlyInvoices, 'monthlyInvoices', { min: 1 }),
      activeSKUs: assertFiniteNumber(body.activeSKUs, 'activeSKUs', { min: 1 }),
      manualHoursPerWeek: assertFiniteNumber(body.manualHoursPerWeek, 'manualHoursPerWeek', { min: 1 }),
      inventoryHoldingLakhs: assertFiniteNumber(body.inventoryHoldingLakhs, 'inventoryHoldingLakhs', { min: 0.1 }),
    });

    const assessmentRef = `ROI-${Date.now().toString(36).toUpperCase()}`;
    const createdAt = new Date().toISOString();
    const companyId = (await getActiveCompany(db))?.id ?? null;

    await db.execute(
      `
      INSERT INTO roi_assessments (
        company_id, assessment_ref, monthly_invoices, active_skus, manual_hours_per_week,
        inventory_holding_lakhs, annual_hours_saved, unlocked_capital_lakhs,
        total_annual_value, payback_months, recommended_tier, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
      [
        companyId,
        assessmentRef,
        metrics.monthlyInvoices,
        metrics.activeSKUs,
        metrics.manualHoursPerWeek,
        metrics.inventoryHoldingLakhs,
        metrics.annualHoursSaved,
        metrics.unlockedCapitalLakhs,
        metrics.totalAnnualValue,
        metrics.paybackMonths,
        metrics.recommendedStack.tier,
        createdAt,
      ]
    );

    await recordAiAuditLog(db, {
      companyId,
      userId: authUser?.sub ?? null,
      module: 'roi_estimator',
      action: 'save_assessment',
      outputSummary: `Saved ${assessmentRef} (${metrics.recommendedStack.tier})`,
      referencedEntityType: 'roi_assessments',
      referencedEntityId: assessmentRef,
    });

    sendJson(req, res, 201, { assessmentRef, createdAt, ...metrics }, config);
    return true;
  }

  if (method === 'GET' && pathname === '/api/roi/assessments') {
    const assessments = await db.queryAll('SELECT * FROM roi_assessments ORDER BY id DESC LIMIT 5');
    sendJson(req, res, 200, { assessments }, config);
    return true;
  }

  // ERP AI Audit Bookings
  if (method === 'POST' && pathname === '/api/audits') {
    const body = await readJsonBody<{
      fullName?: string;
      companyName?: string;
      role?: string;
      erpSystem?: string;
      primaryGoal?: string;
      phone?: string;
      email?: string;
    }>(req);

    if (!body.fullName?.trim() || !body.companyName?.trim() || !body.email?.trim()) {
      sendJson(req, res, 400, { error: 'Full name, company name, and email are required' }, config);
      return true;
    }

    const bookingRef = `AUD-${Math.floor(100000 + Math.random() * 900000)}`;
    const readinessScore = body.erpSystem?.includes('TallyPrime') ? 96 : body.erpSystem?.includes('SAP') ? 94 : 91;
    const createdAt = new Date().toISOString();
    const companyId = (await getActiveCompany(db))?.id ?? null;

    await db.execute(
      `
      INSERT INTO audit_bookings (
        company_id, booking_ref, full_name, company_name, role, erp_system,
        primary_goal, phone, email, readiness_score, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
      [
        companyId,
        bookingRef,
        body.fullName.trim(),
        body.companyName.trim(),
        body.role || 'Financial Controller / CA',
        body.erpSystem || 'TallyPrime 4.x / 5.x',
        body.primaryGoal || 'Automate Invoice Entry to Tally Vouchers',
        body.phone || '',
        body.email.trim(),
        readinessScore,
        createdAt,
      ]
    );

    await recordAiAuditLog(db, {
      companyId,
      userId: authUser?.sub ?? null,
      module: 'audit_booking',
      action: 'booked',
      outputSummary: `${bookingRef} booked for ${body.companyName.trim()} (${body.erpSystem || 'TallyPrime'})`,
      referencedEntityType: 'audit_bookings',
      referencedEntityId: bookingRef,
    });

    sendJson(
      req,
      res,
      201,
      {
        bookingRef,
        readinessScore,
        createdAt,
        fullName: body.fullName.trim(),
        companyName: body.companyName.trim(),
        erpSystem: body.erpSystem || 'TallyPrime 4.x / 5.x',
        primaryGoal: body.primaryGoal || 'Automate Invoice Entry to Tally Vouchers',
      },
      config
    );
    return true;
  }

  if (method === 'GET' && pathname === '/api/audits') {
    const bookings = await db.queryAll(
      'SELECT booking_ref, company_name, erp_system, readiness_score, created_at FROM audit_bookings ORDER BY id DESC LIMIT 5'
    );
    sendJson(req, res, 200, { bookings }, config);
    return true;
  }

  return false;
}
