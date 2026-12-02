import {
  calculateVoucherGst,
  getActiveCompany,
  recordAiAuditLog,
  type DbClient,
  type LedgerGroup,
  type TaxRegime,
  type VoucherType,
} from '../../../../database/src/index.ts';
import { validateIndianGSTIN } from '../../../../tally-connector/src/index.ts';
import type { AiCitation } from '../aiAssistant.ts';
import {
  computeConfidenceLevel,
  detectVoucherType,
  extractExplicitGstRate,
  extractGstin,
  extractPartyCandidate,
  extractQuantity,
  extractRate,
  extractVoucherNumber,
  lookupSupportingLedger,
  type DoubleEntryRow,
  type DraftValidationIssue,
  type FieldConfidence,
  type SuggestedNewLedger,
  type VoucherDraftProposal,
} from './types.ts';

async function buildDoubleEntryPreview(
  db: DbClient,
  companyId: number,
  voucherType: VoucherType,
  taxRegime: TaxRegime,
  resolvedPartyName: string,
  partyMatchedInDb: boolean,
  gstSummary: ReturnType<typeof calculateVoucherGst>
): Promise<DoubleEntryRow[]> {
  const rows: DoubleEntryRow[] = [];

  if (voucherType === 'Purchase') {
    const purHead = await lookupSupportingLedger(
      db,
      companyId,
      taxRegime === 'IGST' ? ['Interstate Purchases', 'Purchases'] : ['Raw Material Purchases', 'Local Purchases'],
      'Purchase'
    );
    rows.push({
      side: 'Dr',
      ledgerName: purHead.ledgerName,
      amount: gstSummary.taxableAmount,
      note: 'Purchase Expense',
      matchedInDb: purHead.matchedInDb,
      ledgerGroup: 'Purchase',
      confidence: purHead.matchedInDb ? 92 : 70,
    });
    const taxEntries: Array<[string, number]> = [
      ['Input CGST', gstSummary.cgstAmount],
      ['Input SGST', gstSummary.sgstAmount],
      ['Input IGST', gstSummary.igstAmount],
    ];
    for (const [label, amt] of taxEntries) {
      if (amt <= 0) continue;
      const head = await lookupSupportingLedger(db, companyId, [label], 'Tax/GST');
      rows.push({
        side: 'Dr',
        ledgerName: head.ledgerName,
        amount: amt,
        note: 'ITC',
        matchedInDb: head.matchedInDb,
        ledgerGroup: 'Tax/GST',
        confidence: head.matchedInDb ? 95 : 75,
      });
    }
    rows.push({
      side: 'Cr',
      ledgerName: resolvedPartyName || 'Sundry Creditor',
      amount: gstSummary.grandTotal,
      note: 'Party Payable',
      matchedInDb: partyMatchedInDb,
      ledgerGroup: 'Sundry Creditors',
      confidence: partyMatchedInDb ? 98 : 65,
    });
  } else if (voucherType === 'Sales') {
    rows.push({
      side: 'Dr',
      ledgerName: resolvedPartyName || 'Sundry Debtor',
      amount: gstSummary.grandTotal,
      note: 'Party Receivable',
      matchedInDb: partyMatchedInDb,
      ledgerGroup: 'Sundry Debtors',
      confidence: partyMatchedInDb ? 98 : 65,
    });
    const salesHead = await lookupSupportingLedger(
      db,
      companyId,
      taxRegime === 'IGST' ? ['Interstate Sales', 'Sales'] : ['Local Sales', 'Sales'],
      'Sales'
    );
    rows.push({
      side: 'Cr',
      ledgerName: salesHead.ledgerName,
      amount: gstSummary.taxableAmount,
      note: 'Sales Revenue',
      matchedInDb: salesHead.matchedInDb,
      ledgerGroup: 'Sales',
      confidence: salesHead.matchedInDb ? 92 : 70,
    });
    const taxEntries: Array<[string, number]> = [
      ['Output CGST', gstSummary.cgstAmount],
      ['Output SGST', gstSummary.sgstAmount],
      ['Output IGST', gstSummary.igstAmount],
    ];
    for (const [label, amt] of taxEntries) {
      if (amt <= 0) continue;
      const head = await lookupSupportingLedger(db, companyId, [label], 'Tax/GST');
      rows.push({
        side: 'Cr',
        ledgerName: head.ledgerName,
        amount: amt,
        note: 'Tax Liability',
        matchedInDb: head.matchedInDb,
        ledgerGroup: 'Tax/GST',
        confidence: head.matchedInDb ? 95 : 75,
      });
    }
  } else if (voucherType === 'Payment' || voucherType === 'Receipt') {
    const bankHead = await lookupSupportingLedger(db, companyId, ['Bank Account', 'Cash'], 'Cash/Bank');
    const isPayment = voucherType === 'Payment';
    rows.push({
      side: 'Dr',
      ledgerName: isPayment ? resolvedPartyName || 'Sundry Creditor' : bankHead.ledgerName,
      amount: gstSummary.grandTotal,
      note: isPayment ? 'Liability Settled' : 'Inflow',
      matchedInDb: isPayment ? partyMatchedInDb : bankHead.matchedInDb,
      ledgerGroup: isPayment ? 'Sundry Creditors' : 'Cash/Bank',
      confidence: isPayment ? (partyMatchedInDb ? 98 : 65) : bankHead.matchedInDb ? 90 : 70,
    });
    rows.push({
      side: 'Cr',
      ledgerName: isPayment ? bankHead.ledgerName : resolvedPartyName || 'Sundry Debtor',
      amount: gstSummary.grandTotal,
      note: isPayment ? 'Outflow' : 'Receivable Collected',
      matchedInDb: isPayment ? bankHead.matchedInDb : partyMatchedInDb,
      ledgerGroup: isPayment ? 'Cash/Bank' : 'Sundry Debtors',
      confidence: isPayment ? (bankHead.matchedInDb ? 90 : 70) : partyMatchedInDb ? 98 : 65,
    });
  }

  return rows;
}

/**
 * Drafts a suggested ERP voucher & ledger mapping from natural language strictly
 * grounded in active database masters, with confidence scoring and validation warnings.
 * Never writes or pushes until explicitly reviewed and confirmed by the user.
 */
export async function draftVoucherAndLedgerProposal(
  db: DbClient,
  input: {
    instruction: string;
    voucherType?: VoucherType;
    voucherNumber?: string;
    voucherDate?: string;
    partyName?: string;
    partyGstin?: string;
  }
): Promise<VoucherDraftProposal> {
  const startedAt = Date.now();
  const company = await getActiveCompany(db);
  if (!company) {
    throw new Error('No active company found in database. Configure or sync a company first.');
  }

  const instruction = input.instruction.trim();
  const voucherType = input.voucherType || detectVoucherType(instruction);
  const explicitDateMatch = instruction.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0];
  const voucherDate =
    input.voucherDate?.trim() || explicitDateMatch || new Date().toISOString().slice(0, 10);
  const vchNumExtracted = input.voucherNumber?.trim()
    ? { value: input.voucherNumber.trim(), explicit: true }
    : extractVoucherNumber(instruction, voucherType);
  const voucherNumber = vchNumExtracted.value;

  const citations: AiCitation[] = [];
  const validationIssues: DraftValidationIssue[] = [];
  const fieldConfidences: FieldConfidence[] = [
    {
      field: 'voucherType',
      label: 'Voucher Type',
      confidence: input.voucherType ? 100 : 88,
      source: input.voucherType ? 'explicit_input' : 'inferred_rule',
      detail: `Classified as ${voucherType}`,
    },
    {
      field: 'voucherNumber',
      label: 'Voucher Number',
      confidence: vchNumExtracted.explicit ? 95 : 55,
      source: vchNumExtracted.explicit ? 'explicit_input' : 'inferred_rule',
      detail: vchNumExtracted.explicit
        ? `Extracted "${voucherNumber}"`
        : `Auto-generated draft ref "${voucherNumber}" (verify against physical bill)`,
    },
  ];
  const suggestedNewLedgers: SuggestedNewLedger[] = [];

  const duplicateRow = await db.queryOne<{ id: number; voucher_date: string }>(
    'SELECT id, voucher_date FROM vouchers WHERE company_id = ? AND voucher_type = ? AND voucher_number = ? LIMIT 1',
    [company.id, voucherType, voucherNumber]
  );
  if (duplicateRow) {
    validationIssues.push({
      severity: 'error',
      code: 'DUPLICATE_VOUCHER_NUMBER',
      message: `${voucherType} #${voucherNumber} already exists in database (voucher #${duplicateRow.id}, date ${duplicateRow.voucher_date}). Edit voucher number before confirming.`,
    });
  }

  const candidateParty = (input.partyName || extractPartyCandidate(instruction, voucherType)).trim();
  let resolvedPartyName = candidateParty;
  let resolvedPartyGstin = (input.partyGstin || extractGstin(instruction)).toUpperCase();
  let placeOfSupply = company.state_name || '';
  let partyMatchedInDb = false;
  let matchedLedgerState = '';

  if (voucherType !== 'Stock Journal' && candidateParty) {
    const matchedLedger = await db.queryOne<{
      id: number;
      ledger_name: string;
      ledger_group: LedgerGroup;
      gstin: string;
      state_name: string;
    }>('SELECT * FROM ledgers WHERE company_id = ? AND LOWER(ledger_name) LIKE ? LIMIT 1', [
      company.id,
      `%${candidateParty.toLowerCase()}%`,
    ]);

    if (matchedLedger) {
      partyMatchedInDb = true;
      resolvedPartyName = matchedLedger.ledger_name;
      resolvedPartyGstin = resolvedPartyGstin || matchedLedger.gstin;
      matchedLedgerState = matchedLedger.state_name || '';
      placeOfSupply = matchedLedgerState || placeOfSupply;
      citations.push({
        entityType: 'ledgers',
        id: matchedLedger.id,
        label: `${matchedLedger.ledger_name} (${matchedLedger.ledger_group})`,
      });
      fieldConfidences.push({
        field: 'partyName',
        label: 'Party Ledger',
        confidence: 98,
        source: 'database_master',
        detail: `Matched existing ledger #${matchedLedger.id} (${matchedLedger.ledger_group})`,
      });
    } else {
      const expectedGroup: LedgerGroup =
        voucherType === 'Sales' || voucherType === 'Receipt' ? 'Sundry Debtors' : 'Sundry Creditors';
      suggestedNewLedgers.push({
        ledgerName: candidateParty,
        ledgerGroup: expectedGroup,
        gstin: resolvedPartyGstin,
        reason: `Party "${candidateParty}" does not exist in ledgers table; suggested creation under ${expectedGroup}.`,
      });
      validationIssues.push({
        severity: 'warning',
        code: 'PARTY_LEDGER_NEW',
        message: `Party ledger "${candidateParty}" not found in masters — review suggested creation under ${expectedGroup} before posting.`,
      });
      fieldConfidences.push({
        field: 'partyName',
        label: 'Party Ledger',
        confidence: 65,
        source: 'explicit_input',
        detail: `Extracted "${candidateParty}" (not yet in ledgers master)`,
      });
    }
  } else if (voucherType !== 'Stock Journal') {
    validationIssues.push({
      severity: 'error',
      code: 'PARTY_LEDGER_MISSING',
      message: 'No party ledger name detected in prompt; specify a valid Sundry Debtor/Creditor before confirming.',
    });
    fieldConfidences.push({
      field: 'partyName',
      label: 'Party Ledger',
      confidence: 0,
      source: 'missing',
      detail: 'No party name found in instruction',
    });
  }

  if (resolvedPartyGstin) {
    const gstCheck = validateIndianGSTIN(resolvedPartyGstin);
    if (!gstCheck.valid) {
      validationIssues.push({
        severity: 'warning',
        code: 'GSTIN_INVALID',
        message: `GSTIN "${resolvedPartyGstin}" failed 15-character format validation (${gstCheck.reason}).`,
      });
      fieldConfidences.push({
        field: 'partyGstin',
        label: 'Party GSTIN',
        confidence: 35,
        source: 'explicit_input',
        detail: gstCheck.reason,
      });
    } else {
      if (!placeOfSupply) {
        placeOfSupply = `${gstCheck.stateCode}-${gstCheck.stateName}`;
      }
      fieldConfidences.push({
        field: 'partyGstin',
        label: 'Party GSTIN',
        confidence: 96,
        source: partyMatchedInDb ? 'database_master' : 'explicit_input',
        detail: `Verified state ${gstCheck.stateCode} (${gstCheck.stateName})`,
      });
    }
  } else if (voucherType === 'Sales' || voucherType === 'Purchase') {
    validationIssues.push({
      severity: 'warning',
      code: 'GSTIN_BLANK',
      message: 'Party GSTIN is blank; confirm whether B2C/unregistered or add GSTIN before GST filing.',
    });
    fieldConfidences.push({
      field: 'partyGstin',
      label: 'Party GSTIN',
      confidence: 30,
      source: 'missing',
      detail: 'GSTIN not specified',
    });
  }

  const skuMatch = instruction.match(/SKU-[A-Z0-9-]+/i);
  let matchedItem:
    | {
        id: number;
        sku: string;
        item_name: string;
        hsn_sac: string;
        uom: string;
        tax_rate: number;
        unit_cost: number;
        selling_price: number;
        current_stock: number;
        godown_name: string | null;
      }
    | undefined;

  if (skuMatch) {
    matchedItem = await db.queryOne<NonNullable<typeof matchedItem>>(
      `SELECT i.*, g.name as godown_name FROM inventory_items i LEFT JOIN godowns g ON g.id = i.primary_godown_id WHERE i.company_id = ? AND UPPER(i.sku) = ? LIMIT 1`,
      [company.id, skuMatch[0].toUpperCase()]
    );
  } else if (voucherType === 'Sales' || voucherType === 'Purchase' || voucherType === 'Stock Journal') {
    const allItems = await db.queryAll<NonNullable<typeof matchedItem>>(
      `SELECT i.*, g.name as godown_name FROM inventory_items i LEFT JOIN godowns g ON g.id = i.primary_godown_id WHERE i.company_id = ?`,
      [company.id]
    );
    const lowerInst = instruction.toLowerCase();
    matchedItem = allItems.find(
      (it) => lowerInst.includes(it.sku.toLowerCase()) || lowerInst.includes(it.item_name.toLowerCase())
    );
  }

  const quantity = extractQuantity(instruction);
  const explicitRate = extractRate(instruction);
  const godowns = await db.queryAll<{ id: number; name: string }>(
    'SELECT id, name FROM godowns WHERE company_id = ? ORDER BY is_primary DESC',
    [company.id]
  );

  let sourceGodownName = '';
  let destinationGodownName = '';
  if (voucherType === 'Stock Journal') {
    const matchedGodowns = godowns.filter((g) => instruction.toLowerCase().includes(g.name.toLowerCase()));
    sourceGodownName = matchedGodowns[0]?.name || godowns[0]?.name || '';
    destinationGodownName = matchedGodowns[1]?.name || godowns[1]?.name || '';
    if (!sourceGodownName || !destinationGodownName || sourceGodownName === destinationGodownName) {
      validationIssues.push({
        severity: 'warning',
        code: 'GODOWN_TRANSFER_REVIEW',
        message: 'Verify both Source Godown and Destination Godown differ on this Stock Journal transfer.',
      });
    }
  }

  const items: VoucherDraftProposal['suggestedVoucher']['items'] = [];
  if (voucherType === 'Sales' || voucherType === 'Purchase' || voucherType === 'Stock Journal') {
    if (matchedItem) {
      citations.push({
        entityType: 'inventory_items',
        id: matchedItem.id,
        label: `${matchedItem.sku} (${matchedItem.item_name}, Stock: ${matchedItem.current_stock} ${matchedItem.uom})`,
      });
      const rate =
        explicitRate ??
        (voucherType === 'Sales' && matchedItem.selling_price > 0
          ? matchedItem.selling_price
          : matchedItem.unit_cost);
      if (rate === 0 && voucherType !== 'Stock Journal') {
        validationIssues.push({
          severity: 'warning',
          code: 'ZERO_UNIT_RATE',
          message: `Rate for ${matchedItem.sku} is ₹0; review and enter actual unit price before posting.`,
        });
      }
      if (!matchedItem.hsn_sac && voucherType !== 'Stock Journal') {
        validationIssues.push({
          severity: 'warning',
          code: 'MISSING_HSN',
          message: `HSN/SAC code is blank for ${matchedItem.sku}; add HSN for GST compliance.`,
        });
      }
      if (voucherType === 'Sales' && quantity > matchedItem.current_stock && company.allow_negative_stock === 0) {
        validationIssues.push({
          severity: 'error',
          code: 'INSUFFICIENT_STOCK',
          message: `Insufficient stock for ${matchedItem.sku}: requested ${quantity} ${matchedItem.uom}, available ${matchedItem.current_stock} ${matchedItem.uom}. Posting will fail unless stock is replenished or negative stock policy is enabled.`,
        });
      }

      fieldConfidences.push({
        field: 'inventoryItem',
        label: 'Stock Item & GST Slab',
        confidence: explicitRate !== null ? 98 : 82,
        source: 'database_master',
        detail: `Resolved ${matchedItem.sku} (${matchedItem.tax_rate}% GST, HSN ${matchedItem.hsn_sac || 'N/A'})`,
      });

      items.push({
        sku: matchedItem.sku,
        description: matchedItem.item_name,
        hsnSac: matchedItem.hsn_sac,
        quantity,
        uom: matchedItem.uom,
        rate,
        gstRate: voucherType === 'Stock Journal' ? 0 : matchedItem.tax_rate,
        godownName: matchedItem.godown_name || godowns[0]?.name || '',
        movementType: voucherType === 'Stock Journal' ? 'TRANSFER' : undefined,
        sourceGodownName: voucherType === 'Stock Journal' ? sourceGodownName : undefined,
        destinationGodownName: voucherType === 'Stock Journal' ? destinationGodownName : undefined,
      });
    } else {
      const rate = explicitRate ?? 0;
      const explicitGstRate = extractExplicitGstRate(instruction);
      const gstRatePct = voucherType === 'Stock Journal' ? 0 : (explicitGstRate ?? 0);
      validationIssues.push({
        severity: 'warning',
        code: 'UNKNOWN_SKU',
        message: skuMatch
          ? `SKU ${skuMatch[0].toUpperCase()} was not found in inventory_items; gstRate set to ${gstRatePct}%. Verify SKU and GST slab before confirming.`
          : `No matching SKU/item found in inventory_items; gstRate set to ${gstRatePct}%. Enter item SKU, description, and GST slab before confirming.`,
      });
      if (rate === 0 && voucherType !== 'Stock Journal') {
        validationIssues.push({
          severity: 'warning',
          code: 'ZERO_UNIT_RATE',
          message: 'Unit rate is ₹0; enter actual item rate before confirming.',
        });
      }
      fieldConfidences.push({
        field: 'inventoryItem',
        label: 'Stock Item & GST Slab',
        confidence: skuMatch ? 40 : 25,
        source: 'missing',
        detail: skuMatch
          ? `${skuMatch[0].toUpperCase()} not found in inventory_items`
          : 'No matching SKU found in database',
      });

      items.push({
        sku: skuMatch ? skuMatch[0].toUpperCase() : '',
        description: skuMatch ? skuMatch[0].toUpperCase() : '',
        hsnSac: '',
        quantity,
        uom: 'PCS',
        rate,
        gstRate: gstRatePct,
        godownName: godowns[0]?.name || '',
        movementType: voucherType === 'Stock Journal' ? 'TRANSFER' : undefined,
        sourceGodownName,
        destinationGodownName,
      });
    }
  }

  const lowerInst = instruction.toLowerCase();
  const explicitIgst = lowerInst.includes('igst');
  const explicitCgst = lowerInst.includes('cgst') || lowerInst.includes('sgst');
  const explicitExempt = lowerInst.includes('exempt') || lowerInst.includes('nil gst');
  const gstinStateDiffers =
    Boolean(company.state_code) &&
    resolvedPartyGstin.length >= 2 &&
    company.state_code !== resolvedPartyGstin.slice(0, 2);
  const stateNameDiffers =
    Boolean(company.state_name) &&
    Boolean(matchedLedgerState) &&
    company.state_name.trim().toLowerCase() !== matchedLedgerState.trim().toLowerCase();

  let taxRegime: TaxRegime = 'CGST_SGST';
  if (voucherType === 'Payment' || voucherType === 'Receipt' || voucherType === 'Stock Journal') {
    taxRegime = 'NONE';
  } else if (explicitExempt) {
    taxRegime = 'EXEMPT';
  } else if (explicitIgst || gstinStateDiffers || stateNameDiffers) {
    taxRegime = 'IGST';
  }

  if (explicitIgst && company.state_code && resolvedPartyGstin.length >= 2 && !gstinStateDiffers) {
    validationIssues.push({
      severity: 'warning',
      code: 'TAX_REGIME_STATE_CONFLICT',
      message: `Prompt specified IGST, but company state (${company.state_code}) matches party GSTIN prefix (${resolvedPartyGstin.slice(0, 2)}). Verify Intra-State vs Inter-State tax regime.`,
    });
  } else if (explicitCgst && gstinStateDiffers) {
    validationIssues.push({
      severity: 'warning',
      code: 'TAX_REGIME_STATE_CONFLICT',
      message: `Prompt specified CGST/SGST, but company state (${company.state_code}) differs from party GSTIN prefix (${resolvedPartyGstin.slice(0, 2)}). Inter-State usually requires IGST.`,
    });
  }

  fieldConfidences.push({
    field: 'taxRegime',
    label: 'GST Tax Regime',
    confidence: explicitIgst || explicitCgst || explicitExempt || gstinStateDiffers ? 92 : 70,
    source: explicitIgst || explicitCgst || explicitExempt ? 'explicit_input' : 'inferred_rule',
    detail: `Resolved as ${taxRegime}`,
  });

  const gstSummary =
    items.length > 0
      ? calculateVoucherGst(items, taxRegime)
      : {
          items: [],
          taxableAmount: explicitRate ?? 0,
          cgstAmount: 0,
          sgstAmount: 0,
          igstAmount: 0,
          totalTaxAmount: 0,
          grandTotal: explicitRate ?? 0,
        };

  if ((voucherType === 'Payment' || voucherType === 'Receipt') && gstSummary.grandTotal === 0) {
    validationIssues.push({
      severity: 'error',
      code: 'ZERO_VOUCHER_AMOUNT',
      message: `Enter the ${voucherType} amount (> ₹0) before confirming.`,
    });
  }

  const doubleEntryPreview = await buildDoubleEntryPreview(
    db,
    company.id,
    voucherType,
    taxRegime,
    resolvedPartyName,
    partyMatchedInDb,
    gstSummary
  );

  const avgConfidence =
    fieldConfidences.length > 0
      ? Math.round(fieldConfidences.reduce((s, f) => s + f.confidence, 0) / fieldConfidences.length)
      : 50;
  const errorPenalty = validationIssues.filter((v) => v.severity === 'error').length * 18;
  const confidenceScore = Math.max(10, Math.min(100, avgConfidence - errorPenalty));
  const confidenceLevel = computeConfidenceLevel(confidenceScore);
  const warnings = validationIssues.filter((v) => v.severity !== 'info').map((v) => v.message);

  const executionMs = Math.max(1, Date.now() - startedAt);
  await recordAiAuditLog(db, {
    companyId: company.id,
    module: 'ai_voucher_assistant',
    action: 'draft_voucher',
    promptOrInput: instruction.slice(0, 200),
    outputSummary: `Drafted ${voucherType} #${voucherNumber} (₹${gstSummary.grandTotal.toFixed(2)}, confidence ${confidenceScore}%, ${warnings.length} warning(s)) — awaiting user confirmation`,
    executionMs,
  });

  return {
    status: 'DRAFT_FOR_REVIEW',
    requiresUserApproval: true,
    instruction,
    grounded: true,
    confidenceScore,
    confidenceLevel,
    fieldConfidences,
    validationIssues,
    citations,
    warnings,
    suggestedNewLedgers,
    doubleEntryPreview,
    suggestedVoucher: {
      voucherType,
      voucherNumber,
      voucherDate,
      referenceNumber: voucherNumber,
      partyName: resolvedPartyName,
      partyGstin: resolvedPartyGstin,
      placeOfSupply,
      taxRegime,
      narration: `AI Draft (${voucherType}): ${instruction.slice(0, 140)}`,
      taxableAmount: gstSummary.taxableAmount,
      cgstAmount: gstSummary.cgstAmount,
      sgstAmount: gstSummary.sgstAmount,
      igstAmount: gstSummary.igstAmount,
      totalTaxAmount: gstSummary.totalTaxAmount,
      grandTotal: gstSummary.grandTotal,
      items,
    },
  };
}
