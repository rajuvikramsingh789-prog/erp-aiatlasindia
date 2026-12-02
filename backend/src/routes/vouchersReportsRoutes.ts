import {
  getActiveCompany,
  postVoucherTransaction,
  recordAiAuditLog,
  upsertCompany,
  upsertVoucherWithItems,
  type DbClient,
  type VoucherPostingInput,
  type VoucherType,
} from '../../../database/src/index.ts';
import {
  generateTallyVoucherXML,
  validateIndianGSTIN,
  type InvoicePayload,
} from '../../../tally-connector/src/index.ts';
import {
  ensureActiveCompanyOrError,
  readJsonBody,
  sendJson,
  type RouteContext,
} from '../http/context.ts';
import { assertEnum, assertNonEmptyString } from '../security/validation.ts';
import {
  getCurrentStockSummaryReport,
  getLowStockReorderReport,
  getPartyLedgerStatementReport,
  getStockMovementLedgerReport,
} from '../services/reports.ts';
import {
  evaluateInvoiceValidation,
  parseRawInvoiceTextToDraft,
  type DraftValidationIssue,
  type FieldConfidence,
} from '../services/voucherDraftAssistant.ts';

interface VoucherRow {
  id: number;
  voucher_type: VoucherType;
  voucher_number: string;
  voucher_date: string;
  reference_number: string;
  party_name: string;
  party_gstin: string;
  place_of_supply: string;
  tax_regime: 'CGST_SGST' | 'IGST' | 'EXEMPT' | 'NONE';
  taxable_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  grand_total: number;
  payment_terms: string;
}

interface VoucherItemRow {
  description: string;
  sku: string;
  hsn_sac: string;
  quantity: number;
  uom: string;
  rate: number;
  taxable_value: number;
  cgst_rate: number;
  cgst_amount: number;
  sgst_rate: number;
  sgst_amount: number;
  igst_rate: number;
  igst_amount: number;
  line_total: number;
}

async function mapVoucherToInvoice(
  db: DbClient,
  row: VoucherRow,
  companyName: string,
  companyGstin: string
): Promise<InvoicePayload> {
  const items = await db.queryAll<VoucherItemRow>(
    'SELECT * FROM voucher_items WHERE voucher_id = ? ORDER BY line_no ASC',
    [row.id]
  );

  return {
    id: String(row.id),
    label: row.voucher_number,
    invoiceNumber: row.voucher_number,
    invoiceDate: row.voucher_date,
    poReference: row.reference_number,
    vendorName: row.party_name,
    vendorGstin: row.party_gstin,
    vendorAddress: '',
    vendorState: '',
    buyerName: companyName,
    buyerGstin: companyGstin,
    buyerAddress: '',
    buyerState: '',
    placeOfSupply: row.place_of_supply,
    taxType: row.tax_regime === 'IGST' ? 'IGST' : 'CGST_SGST',
    lineItems: items.map((i) => ({
      description: i.description,
      skuCode: i.sku,
      hsn: i.hsn_sac,
      quantity: i.quantity,
      unit: i.uom,
      rate: i.rate,
      taxableValue: i.taxable_value,
      cgstRate: i.cgst_rate,
      cgstAmount: i.cgst_amount,
      sgstRate: i.sgst_rate,
      sgstAmount: i.sgst_amount,
      igstRate: i.igst_rate,
      igstAmount: i.igst_amount,
      totalAmount: i.line_total,
    })),
    taxableTotal: row.taxable_amount,
    totalCgst: row.cgst_amount,
    totalSgst: row.sgst_amount,
    totalIgst: row.igst_amount,
    grandTotal: row.grand_total,
    paymentTerms: row.payment_terms,
  };
}

export async function handleVouchersAndReportsRoutes(ctx: RouteContext): Promise<boolean> {
  const { req, res, url, method, pathname, db, config, tallyClient, requestId, authUser } = ctx;

  // Vouchers List & Detail
  if (method === 'GET' && pathname === '/api/vouchers') {
    const company = await getActiveCompany(db);
    const voucherType = url.searchParams.get('type');
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (company) {
      clauses.push('v.company_id = ?');
      params.push(company.id);
    }
    if (voucherType && voucherType !== 'ALL') {
      clauses.push('v.voucher_type = ?');
      params.push(voucherType);
    }
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const vouchers = await db.queryAll(
      `SELECT v.*,
              (SELECT COUNT(*) FROM voucher_items vi WHERE vi.voucher_id = v.id) as line_count
       FROM vouchers v
       ${whereSql}
       ORDER BY v.voucher_date DESC, v.id DESC
       LIMIT 100`,
      params
    );
    sendJson(req, res, 200, { vouchers }, config);
    return true;
  }

  const voucherIdMatch = /^\/api\/vouchers\/(\d+)$/.exec(pathname);
  if (method === 'GET' && voucherIdMatch) {
    const voucher = await db.queryOne('SELECT * FROM vouchers WHERE id = ?', [Number(voucherIdMatch[1])]);
    if (!voucher) {
      sendJson(req, res, 404, { error: 'Voucher not found' }, config);
      return true;
    }
    const items = await db.queryAll(
      'SELECT * FROM voucher_items WHERE voucher_id = ? ORDER BY line_no ASC',
      [Number(voucherIdMatch[1])]
    );
    sendJson(req, res, 200, { voucher, items }, config);
    return true;
  }

  if (method === 'POST' && pathname === '/api/vouchers') {
    const company = await ensureActiveCompanyOrError(db, req, res, config);
    if (!company) return true;
    const body = await readJsonBody<Omit<VoucherPostingInput, 'companyId'>>(req);
    const voucherType = assertEnum<VoucherType>(
      body.voucherType,
      ['Sales', 'Purchase', 'Payment', 'Receipt', 'Stock Journal'],
      'voucherType'
    );
    const voucherNumber = assertNonEmptyString(body.voucherNumber, 'voucherNumber', 64);
    const voucherDate = assertNonEmptyString(body.voucherDate, 'voucherDate', 32);

    if (authUser && authUser.role === 'Inventory Manager' && voucherType !== 'Stock Journal') {
      sendJson(
        req,
        res,
        403,
        {
          error: `Forbidden: role 'Inventory Manager' may only post 'Stock Journal' vouchers (not '${voucherType}')`,
          requestId,
        },
        config
      );
      return true;
    }

    try {
      const result = await postVoucherTransaction(db, {
        ...body,
        voucherType,
        voucherNumber,
        voucherDate,
        companyId: company.id,
      });
      sendJson(req, res, 201, result, config);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Voucher posting failed';
      const status = msg.toLowerCase().includes('already exists') ? 409 : 400;
      sendJson(req, res, status, { error: msg, requestId }, config);
    }
    return true;
  }

  // Reports
  if (method === 'GET' && pathname === '/api/reports/stock-summary') {
    const category = url.searchParams.get('category') || 'All';
    const search = url.searchParams.get('search') || '';
    sendJson(req, res, 200, await getCurrentStockSummaryReport(db, { category, search }), config);
    return true;
  }

  if (method === 'GET' && pathname === '/api/reports/low-stock') {
    sendJson(req, res, 200, await getLowStockReorderReport(db), config);
    return true;
  }

  if (method === 'GET' && pathname === '/api/reports/stock-movements') {
    const sku = url.searchParams.get('sku') || '';
    const movementType = url.searchParams.get('movementType') || 'ALL';
    const limit = Number(url.searchParams.get('limit') || 100);
    sendJson(req, res, 200, await getStockMovementLedgerReport(db, { sku, movementType, limit }), config);
    return true;
  }

  if (method === 'GET' && pathname === '/api/reports/ledger-statement') {
    const ledgerId = Number(url.searchParams.get('ledgerId'));
    if (!ledgerId) {
      sendJson(req, res, 400, { error: 'ledgerId query parameter is required' }, config);
      return true;
    }
    const statement = await getPartyLedgerStatementReport(db, ledgerId);
    if (!statement) {
      sendJson(req, res, 404, { error: 'Ledger not found for active company' }, config);
      return true;
    }
    sendJson(req, res, 200, statement, config);
    return true;
  }

  // Invoices & Tally XML Extraction
  if (method === 'GET' && pathname === '/api/invoices') {
    const company = await getActiveCompany(db);
    const rows = await db.queryAll<VoucherRow>(
      "SELECT * FROM vouchers WHERE voucher_type IN ('Purchase', 'Sales') ORDER BY id DESC LIMIT 50"
    );
    const invoices = await Promise.all(
      rows.map((r) => mapVoucherToInvoice(db, r, company?.name || '', company?.gstin || ''))
    );
    sendJson(req, res, 200, { invoices }, config);
    return true;
  }

  if (method === 'POST' && pathname === '/api/invoices/extract') {
    const body = await readJsonBody<{
      rawText?: string;
      invoiceId?: string;
      invoice?: InvoicePayload;
      save?: boolean;
      pushToTally?: boolean;
      reviewedAndApproved?: boolean;
    }>(req);

    let invoice: InvoicePayload | undefined = body.invoice;
    let fieldConfidences: FieldConfidence[] = [];
    let preValidationIssues: DraftValidationIssue[] = [];
    let preConfidenceScore: number | undefined;
    let preConfidenceLevel: 'high' | 'medium' | 'low' | undefined;
    let isRawExtraction = false;

    if (!invoice && body.rawText?.trim()) {
      isRawExtraction = true;
      const parsed = await parseRawInvoiceTextToDraft(db, body.rawText);
      invoice = parsed.invoice;
      fieldConfidences = parsed.fieldConfidences;
      preValidationIssues = parsed.validationIssues;
      preConfidenceScore = parsed.confidenceScore;
      preConfidenceLevel = parsed.confidenceLevel;
    } else if (!invoice && body.invoiceId) {
      const company = await getActiveCompany(db);
      const row = await db.queryOne<VoucherRow>('SELECT * FROM vouchers WHERE id = ?', [Number(body.invoiceId)]);
      if (row) {
        invoice = await mapVoucherToInvoice(db, row, company?.name || '', company?.gstin || '');
      }
    }

    if (
      !invoice ||
      (!isRawExtraction &&
        (!invoice.invoiceNumber?.trim() || !invoice.vendorName?.trim() || !invoice.vendorGstin?.trim()))
    ) {
      sendJson(
        req,
        res,
        400,
        {
          error:
            'Valid invoice payload (invoiceNumber, vendorName, vendorGstin, lineItems), rawText, or stored invoiceId is required',
        },
        config
      );
      return true;
    }

    // Raw OCR text extraction is strictly preview-only; committing requires explicit review & approval
    const wantsCommit = !isRawExtraction && (Boolean(body.save) || Boolean(body.pushToTally));
    if (wantsCommit && body.reviewedAndApproved !== true) {
      sendJson(
        req,
        res,
        400,
        {
          error:
            'Explicit user review & approval (reviewedAndApproved: true) is required before saving to ERP or pushing to Tally.',
        },
        config
      );
      return true;
    }

    let savedToDb = false;
    if (!isRawExtraction && body.save) {
      let company = await getActiveCompany(db);
      if (!company && invoice.buyerName?.trim()) {
        company = await upsertCompany(db, {
          name: invoice.buyerName.trim(),
          gstin: invoice.buyerGstin,
          address: invoice.buyerAddress,
          stateName: invoice.buyerState,
        });
      }
      if (company) {
        const saved = await upsertVoucherWithItems(db, {
          companyId: company.id,
          voucherType: 'Purchase',
          voucherNumber: invoice.invoiceNumber,
          voucherDate: invoice.invoiceDate || new Date().toISOString().slice(0, 10),
          referenceNumber: invoice.poReference,
          partyName: invoice.vendorName,
          partyGstin: invoice.vendorGstin,
          placeOfSupply: invoice.placeOfSupply,
          taxRegime: invoice.taxType === 'IGST' || invoice.totalIgst > 0 ? 'IGST' : 'CGST_SGST',
          paymentTerms: invoice.paymentTerms,
          items: (invoice.lineItems || []).map((l, idx) => ({
            lineNo: idx + 1,
            sku: l.skuCode,
            description: l.description,
            hsnSac: l.hsn,
            quantity: l.quantity,
            uom: l.unit,
            rate: l.rate,
            taxableValue: l.taxableValue,
            cgstRate: l.cgstRate,
            cgstAmount: l.cgstAmount,
            sgstRate: l.sgstRate,
            sgstAmount: l.sgstAmount,
            igstRate: l.igstRate,
            igstAmount: l.igstAmount,
            lineTotal: l.totalAmount,
          })),
        });
        invoice = { ...invoice, id: String(saved.voucherId) };
        savedToDb = true;
      }
    }

    const vendorValidation = validateIndianGSTIN(invoice.vendorGstin);
    const buyerValidation = validateIndianGSTIN(invoice.buyerGstin || '');
    const evaluation = await evaluateInvoiceValidation(db, invoice);
    const validationIssues = isRawExtraction ? preValidationIssues : evaluation.issues;
    const confidenceScore = isRawExtraction ? (preConfidenceScore ?? evaluation.confidenceScore) : evaluation.confidenceScore;
    const confidenceLevel = isRawExtraction ? (preConfidenceLevel ?? evaluation.confidenceLevel) : evaluation.confidenceLevel;

    const xml = generateTallyVoucherXML(invoice);
    const totalTax = Number((invoice.totalCgst + invoice.totalSgst + invoice.totalIgst).toFixed(2));
    const isIgst = invoice.totalIgst > 0 || invoice.taxType === 'IGST';
    const effectiveRate =
      invoice.taxableTotal > 0 ? Math.round((totalTax / invoice.taxableTotal) * 1000) / 10 : 0;
    const halfRate = Math.round((effectiveRate / 2) * 100) / 100;

    const mappedLedgers = [
      {
        role: 'PARTY LEDGER (SUNDRY CREDITOR)',
        ledgerName: invoice.vendorName || '(Pending Review)',
        amount: invoice.grandTotal,
        badge: evaluation.vendorMatchedInDb
          ? 'Matched in DB Masters'
          : vendorValidation.valid
          ? 'GSTIN Verified (New Ledger)'
          : 'Verify Party / GSTIN',
      },
      {
        role: 'PURCHASE EXPENSE HEAD',
        ledgerName:
          totalTax === 0
            ? 'Exempt / Zero-GST Purchases'
            : isIgst
            ? `Interstate Purchases @ ${effectiveRate}%`
            : `Local Purchases @ ${effectiveRate}%`,
        amount: invoice.taxableTotal,
        badge: 'Mapped',
      },
      ...(totalTax === 0
        ? []
        : isIgst
        ? [
            {
              role: `TAX HEAD (IGST ${effectiveRate}%)`,
              ledgerName: `Input IGST @ ${effectiveRate}%`,
              amount: invoice.totalIgst,
              badge: 'ITC Eligible',
            },
          ]
        : [
            {
              role: `TAX HEAD 1 (CGST ${halfRate}%)`,
              ledgerName: `Input CGST @ ${halfRate}%`,
              amount: invoice.totalCgst,
              badge: 'ITC Eligible',
            },
            {
              role: `TAX HEAD 2 (SGST ${halfRate}%)`,
              ledgerName: `Input SGST @ ${halfRate}%`,
              amount: invoice.totalSgst,
              badge: 'ITC Eligible',
            },
          ]),
    ];

    let tallyPushResult: { pushed: boolean; ok?: boolean; error?: string } | undefined;
    if (!isRawExtraction && body.pushToTally) {
      try {
        const pushed = await tallyClient.pushVoucherXML(xml);
        tallyPushResult = { pushed: true, ok: pushed.ok, error: pushed.lineErrors.join('; ') || undefined };
      } catch (err) {
        tallyPushResult = {
          pushed: false,
          error: err instanceof Error ? err.message : 'Failed to push voucher to Tally XML Server',
        };
      }
    }

    const activeComp = await getActiveCompany(db);
    await recordAiAuditLog(db, {
      companyId: activeComp?.id ?? null,
      userId: authUser?.sub ?? null,
      module: 'ocr_tally',
      action: savedToDb ? 'approved_commit_xml' : 'draft_preview_xml',
      promptOrInput: invoice.invoiceNumber || 'RAW_OCR_TEXT',
      outputSummary: `${savedToDb ? 'Committed' : 'Previewed'} Tally XML for ${invoice.invoiceNumber || 'DRAFT'} (confidence ${confidenceScore}%, ${validationIssues.length} issue(s))`,
      referencedEntityType: 'vouchers',
      referencedEntityId: invoice.id || invoice.invoiceNumber || 'DRAFT',
    });

    sendJson(
      req,
      res,
      200,
      {
        status: savedToDb ? 'COMMITTED' : 'DRAFT_FOR_REVIEW',
        saved: savedToDb,
        requiresUserApproval: true,
        confidenceScore,
        confidenceLevel,
        fieldConfidences,
        validationIssues,
        invoice,
        vendorValidation,
        buyerValidation,
        mappedLedgers,
        itcClaimable: invoice.totalCgst + invoice.totalSgst + invoice.totalIgst,
        xml,
        payloadBytes: Buffer.byteLength(xml, 'utf-8'),
        tallyPushResult,
      },
      config
    );
    return true;
  }

  return false;
}
