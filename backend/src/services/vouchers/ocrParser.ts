import type { DatabaseSync } from 'node:sqlite';
import { getActiveCompany } from '../../../../database/src/index.ts';
import { validateIndianGSTIN, type InvoicePayload } from '../../../../tally-connector/src/index.ts';
import type { AiCitation } from '../aiAssistant.ts';
import {
  computeConfidenceLevel,
  extractExplicitGstRate,
  normalizeParsedDate,
  type DraftValidationIssue,
  type FieldConfidence,
  type ParsedInvoiceDraft,
} from './types.ts';

/**
 * Extracts structured GST invoice fields from raw OCR / pasted invoice text,
 * matches against existing DB ledgers and stock items, and flags low-confidence
 * or conflicting fields for mandatory user review before committing.
 */
export function parseRawInvoiceTextToDraft(db: DatabaseSync, rawText: string): ParsedInvoiceDraft {
  const company = getActiveCompany(db);
  const text = rawText.trim();
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const gstins = Array.from(
    new Set((text.match(/\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/gi) || []).map((g) => g.toUpperCase()))
  );
  const companyGstin = company?.gstin?.toUpperCase() || '';
  const buyerGstin = (companyGstin && gstins.find((g) => g === companyGstin)) || gstins[1] || companyGstin;
  const vendorGstin = gstins.find((g) => g !== buyerGstin) || gstins[0] || '';

  const invMatch = /(?:invoice|inv|bill)\s*(?:no|number|#)?\s*[:#-]?\s*([A-Z0-9/_-]{3,28})/i.exec(text);
  const invoiceNumber = invMatch ? invMatch[1].toUpperCase() : '';

  const dateLineMatch = /(?:date|dated)\s*[:#-]?\s*([^\n,;]{6,16})/i.exec(text);
  const invoiceDate = normalizeParsedDate(dateLineMatch?.[1] || text);

  const poMatch = /(?:po|purchase order)\s*(?:no|ref|#)?\s*[:#-]?\s*([A-Z0-9/_-]{3,24})/i.exec(text);
  const poReference = poMatch ? poMatch[1].toUpperCase() : '';

  const vendorLineMatch = /(?:supplier|vendor|seller|from)\s*[:-]\s*([^\n]{2,60})/i.exec(text);
  let vendorName = vendorLineMatch ? vendorLineMatch[1].replace(/\b[0-9]{2}[A-Z]{5}.*$/i, '').trim() : '';
  if (!vendorName && lines.length > 0 && !/tax invoice|invoice/i.test(lines[0])) {
    vendorName = lines[0].slice(0, 60);
  }

  const citations: AiCitation[] = [];
  const fieldConfidences: FieldConfidence[] = [];
  const validationIssues: DraftValidationIssue[] = [];

  if (company && (vendorGstin || vendorName)) {
    const matchedVendor = vendorGstin
      ? (db
          .prepare('SELECT id, ledger_name, gstin, state_name FROM ledgers WHERE company_id = ? AND UPPER(gstin) = ? LIMIT 1')
          .get(company.id, vendorGstin) as
          | { id: number; ledger_name: string; gstin: string; state_name: string }
          | undefined)
      : (db
          .prepare('SELECT id, ledger_name, gstin, state_name FROM ledgers WHERE company_id = ? AND LOWER(ledger_name) LIKE ? LIMIT 1')
          .get(company.id, `%${vendorName.toLowerCase()}%`) as
          | { id: number; ledger_name: string; gstin: string; state_name: string }
          | undefined);

    if (matchedVendor) {
      vendorName = matchedVendor.ledger_name;
      citations.push({
        entityType: 'ledgers',
        id: matchedVendor.id,
        label: `Matched Vendor Master: ${matchedVendor.ledger_name}`,
      });
    } else if (vendorName) {
      validationIssues.push({
        severity: 'info',
        code: 'VENDOR_NOT_IN_MASTERS',
        message: `Vendor "${vendorName}" is not currently in ledgers master; verify exact spelling to match Tally ledger.`,
      });
    }
  }

  const gstRateMatch = extractExplicitGstRate(text);
  const defaultGstRate = gstRateMatch ?? 0;

  const isInterState =
    /\bigst\b/i.test(text) ||
    (vendorGstin.length >= 2 && buyerGstin.length >= 2 && vendorGstin.slice(0, 2) !== buyerGstin.slice(0, 2));
  const taxType: 'CGST_SGST' | 'IGST' = isInterState ? 'IGST' : 'CGST_SGST';

  const parsedItems: InvoicePayload['lineItems'] = [];
  for (const line of lines) {
    if (/(?:subtotal|taxable|cgst|sgst|igst|grand total|total\s*:|gstin|invoice\s*no|dated)/i.test(line)) {
      continue;
    }
    const qtyRateMatch = /(\d+(?:\.\d+)?)\s*(pcs|nos|units?|kg|mtr|box|boxes|set|sets)?\s*(?:@|x|at|\*)\s*₹?\s*([\d,]+(?:\.\d+)?)/i.exec(line);
    if (!qtyRateMatch) continue;
    const qty = Number(qtyRateMatch[1]);
    const unit = (qtyRateMatch[2] || 'PCS').toUpperCase();
    const rate = Number(qtyRateMatch[3].replace(/,/g, ''));
    const hsnMatch = /(?:hsn\s*[:#-]?\s*)?(\d{4,8})\b/i.exec(line.replace(qtyRateMatch[0], ''));
    const skuMatch = /\b(SKU-[A-Z0-9-]+)\b/i.exec(line);
    const lineGst = extractExplicitGstRate(line) ?? defaultGstRate;
    const desc = line
      .replace(qtyRateMatch[0], '')
      .replace(/\bSKU-[A-Z0-9-]+\b/i, '')
      .replace(/(?:hsn\s*[:#-]?\s*)?\d{4,8}/i, '')
      .replace(/\b\d+(?:\.\d+)?\s*%\b/g, '')
      .replace(/[|:-]+/g, ' ')
      .trim();

    let resolvedSku = skuMatch ? skuMatch[1].toUpperCase() : '';
    let resolvedHsn = hsnMatch ? hsnMatch[1] : '';
    let resolvedDesc = desc || resolvedSku || 'Extracted Item';
    let resolvedRatePct = lineGst;

    if (company && resolvedSku) {
      const dbSku = db
        .prepare('SELECT id, sku, item_name, hsn_sac, tax_rate FROM inventory_items WHERE company_id = ? AND UPPER(sku) = ? LIMIT 1')
        .get(company.id, resolvedSku) as
        | { id: number; sku: string; item_name: string; hsn_sac: string; tax_rate: number }
        | undefined;
      if (dbSku) {
        resolvedSku = dbSku.sku;
        resolvedDesc = dbSku.item_name;
        resolvedHsn = resolvedHsn || dbSku.hsn_sac;
        if (lineGst === 0 && dbSku.tax_rate > 0) {
          resolvedRatePct = dbSku.tax_rate;
        }
        citations.push({
          entityType: 'inventory_items',
          id: dbSku.id,
          label: `Matched SKU Master: ${dbSku.sku} (${dbSku.tax_rate}% GST)`,
        });
      }
    }

    const taxableValue = Number((qty * rate).toFixed(2));
    const cgstRate = taxType === 'CGST_SGST' ? Number((resolvedRatePct / 2).toFixed(2)) : 0;
    const sgstRate = taxType === 'CGST_SGST' ? Number((resolvedRatePct / 2).toFixed(2)) : 0;
    const igstRate = taxType === 'IGST' ? resolvedRatePct : 0;
    const cgstAmount = Number(((taxableValue * cgstRate) / 100).toFixed(2));
    const sgstAmount = Number(((taxableValue * sgstRate) / 100).toFixed(2));
    const igstAmount = Number(((taxableValue * igstRate) / 100).toFixed(2));
    parsedItems.push({
      description: resolvedDesc,
      skuCode: resolvedSku,
      hsn: resolvedHsn,
      quantity: qty,
      unit,
      rate,
      taxableValue,
      cgstRate,
      cgstAmount,
      sgstRate,
      sgstAmount,
      igstRate,
      igstAmount,
      totalAmount: Number((taxableValue + cgstAmount + sgstAmount + igstAmount).toFixed(2)),
    });
  }

  if (parsedItems.length === 0) {
    const subtotalMatch = /(?:taxable|sub\s*total|amount)\s*[:=-]?\s*₹?\s*([\d,]+(?:\.\d+)?)/i.exec(text);
    const derivedTaxable = subtotalMatch ? Number(subtotalMatch[1].replace(/,/g, '')) : 0;
    const cgstRate = taxType === 'CGST_SGST' ? Number((defaultGstRate / 2).toFixed(2)) : 0;
    const sgstRate = taxType === 'CGST_SGST' ? Number((defaultGstRate / 2).toFixed(2)) : 0;
    const igstRate = taxType === 'IGST' ? defaultGstRate : 0;
    const cgstAmount = Number(((derivedTaxable * cgstRate) / 100).toFixed(2));
    const sgstAmount = Number(((derivedTaxable * sgstRate) / 100).toFixed(2));
    const igstAmount = Number(((derivedTaxable * igstRate) / 100).toFixed(2));
    parsedItems.push({
      description: 'Extracted Invoice Supply',
      skuCode: '',
      hsn: /\b(\d{4,8})\b/.exec(text)?.[1] || '',
      quantity: 1,
      unit: 'PCS',
      rate: derivedTaxable,
      taxableValue: derivedTaxable,
      cgstRate,
      cgstAmount,
      sgstRate,
      sgstAmount,
      igstRate,
      igstAmount,
      totalAmount: Number((derivedTaxable + cgstAmount + sgstAmount + igstAmount).toFixed(2)),
    });
    validationIssues.push({
      severity: 'warning',
      code: 'LINE_ITEMS_UNSPLIT',
      message: 'Could not split individual "Qty @ Rate" lines from raw text; review and edit line items manually.',
    });
  }

  const taxableTotal = Number(parsedItems.reduce((s, l) => s + l.taxableValue, 0).toFixed(2));
  const totalCgst = Number(parsedItems.reduce((s, l) => s + l.cgstAmount, 0).toFixed(2));
  const totalSgst = Number(parsedItems.reduce((s, l) => s + l.sgstAmount, 0).toFixed(2));
  const totalIgst = Number(parsedItems.reduce((s, l) => s + (l.igstAmount || 0), 0).toFixed(2));
  const grandTotal = Number((taxableTotal + totalCgst + totalSgst + totalIgst).toFixed(2));

  const vendorGstInfo = validateIndianGSTIN(vendorGstin);
  const placeOfSupply = vendorGstInfo.valid
    ? `${vendorGstInfo.stateCode}-${vendorGstInfo.stateName}`
    : company?.state_name || '';

  fieldConfidences.push(
    {
      field: 'invoiceNumber',
      label: 'Invoice Number',
      confidence: invoiceNumber ? 92 : 0,
      source: invoiceNumber ? 'explicit_input' : 'missing',
      detail: invoiceNumber || 'Not detected in pasted text',
    },
    {
      field: 'vendorName',
      label: 'Vendor Name',
      confidence: vendorName ? 80 : 15,
      source: vendorName ? 'explicit_input' : 'missing',
      detail: vendorName || 'Missing vendor header',
    },
    {
      field: 'vendorGstin',
      label: 'Vendor GSTIN',
      confidence: vendorGstInfo.valid ? 96 : 20,
      source: vendorGstin ? 'explicit_input' : 'missing',
      detail: vendorGstInfo.valid ? vendorGstInfo.reason : 'Missing or invalid 15-char GSTIN',
    },
    {
      field: 'lineItems',
      label: 'Extracted Line Items',
      confidence: parsedItems.some((i) => i.rate > 0) ? 85 : 30,
      source: parsedItems.some((i) => i.rate > 0) ? 'inferred_rule' : 'missing',
      detail: `${parsedItems.length} item(s), taxable ${taxableTotal.toFixed(2)}`,
    }
  );

  const invoice: InvoicePayload = {
    invoiceNumber,
    invoiceDate,
    poReference,
    vendorName,
    vendorGstin,
    vendorAddress: '',
    vendorState: vendorGstInfo.stateName,
    buyerName: company?.name || '',
    buyerGstin,
    buyerAddress: '',
    buyerState: company?.state_name || '',
    placeOfSupply,
    taxType,
    lineItems: parsedItems,
    taxableTotal,
    totalCgst,
    totalSgst,
    totalIgst,
    grandTotal,
    paymentTerms: '',
  };

  const extraValidation = evaluateInvoiceValidation(db, invoice);
  validationIssues.push(...extraValidation.issues);

  const avgScore = Math.round(fieldConfidences.reduce((s, f) => s + f.confidence, 0) / fieldConfidences.length);
  const confidenceScore = Math.max(
    10,
    Math.min(100, avgScore - validationIssues.filter((v) => v.severity === 'error').length * 15)
  );

  return {
    invoice,
    taxRateHint: defaultGstRate,
    confidenceScore,
    confidenceLevel: computeConfidenceLevel(confidenceScore),
    fieldConfidences,
    validationIssues,
    citations,
  };
}

export function evaluateInvoiceValidation(
  db: DatabaseSync,
  invoice: InvoicePayload
): {
  issues: DraftValidationIssue[];
  confidenceScore: number;
  confidenceLevel: 'high' | 'medium' | 'low';
  vendorMatchedInDb: boolean;
} {
  const company = getActiveCompany(db);
  const issues: DraftValidationIssue[] = [];
  const vendorGst = validateIndianGSTIN(invoice.vendorGstin || '');
  const buyerGst = validateIndianGSTIN(invoice.buyerGstin || '');

  if (!vendorGst.valid) {
    issues.push({
      severity: 'error',
      code: 'VENDOR_GSTIN_INVALID',
      message: `Vendor GSTIN "${invoice.vendorGstin || '(blank)'}" is invalid: ${vendorGst.reason}`,
    });
  }
  if (invoice.buyerGstin && !buyerGst.valid) {
    issues.push({
      severity: 'warning',
      code: 'BUYER_GSTIN_INVALID',
      message: `Buyer GSTIN "${invoice.buyerGstin}" failed format verification: ${buyerGst.reason}`,
    });
  }

  if (vendorGst.valid && buyerGst.valid) {
    const sameState = vendorGst.stateCode === buyerGst.stateCode;
    const usingIgst = invoice.taxType === 'IGST' || invoice.totalIgst > 0;
    if (sameState && usingIgst) {
      issues.push({
        severity: 'warning',
        code: 'STATE_TAX_REGIME_MISMATCH',
        message: `Vendor (${vendorGst.stateCode}-${vendorGst.stateName}) and Buyer (${buyerGst.stateCode}-${buyerGst.stateName}) share the same state; usually CGST+SGST applies instead of IGST.`,
      });
    } else if (!sameState && !usingIgst && invoice.taxableTotal > 0) {
      issues.push({
        severity: 'warning',
        code: 'STATE_TAX_REGIME_MISMATCH',
        message: `Inter-state supply (${vendorGst.stateName} → ${buyerGst.stateName}) is set to CGST+SGST; IGST is normally required.`,
      });
    }
  }

  const computedTaxable = Number(
    (invoice.lineItems || []).reduce((s, l) => s + Number(l.quantity || 0) * Number(l.rate || 0), 0).toFixed(2)
  );
  if (Math.abs(computedTaxable - Number(invoice.taxableTotal || 0)) > 1) {
    issues.push({
      severity: 'warning',
      code: 'TAXABLE_TOTAL_MISMATCH',
      message: `Sum of line taxable values (${computedTaxable.toFixed(2)}) differs from invoice taxableTotal (${Number(invoice.taxableTotal || 0).toFixed(2)}).`,
    });
  }

  if ((invoice.lineItems || []).some((l) => !l.hsn?.trim() && Number(l.rate || 0) > 0)) {
    issues.push({
      severity: 'warning',
      code: 'MISSING_HSN_CODE',
      message: 'One or more taxable line items are missing an HSN/SAC code.',
    });
  }

  let vendorMatchedInDb = false;
  if (company) {
    const dup = db
      .prepare("SELECT id, voucher_date FROM vouchers WHERE company_id = ? AND voucher_type = 'Purchase' AND voucher_number = ? LIMIT 1")
      .get(company.id, invoice.invoiceNumber) as { id: number; voucher_date: string } | undefined;
    if (dup) {
      issues.push({
        severity: 'warning',
        code: 'DUPLICATE_INVOICE_IN_DB',
        message: `Purchase #${invoice.invoiceNumber} already exists in SQLite (dated ${dup.voucher_date}); committing will update that record.`,
      });
    }
    const vendorRow = db
      .prepare('SELECT id FROM ledgers WHERE company_id = ? AND (UPPER(gstin) = ? OR LOWER(ledger_name) = ?) LIMIT 1')
      .get(company.id, (invoice.vendorGstin || '').toUpperCase(), (invoice.vendorName || '').toLowerCase()) as
      | { id: number }
      | undefined;
    vendorMatchedInDb = Boolean(vendorRow);
    if (!vendorMatchedInDb && invoice.vendorName) {
      issues.push({
        severity: 'info',
        code: 'VENDOR_NEW_MASTER',
        message: `Vendor "${invoice.vendorName}" does not yet exist in ledgers master; ensure Tally Ledger Name matches exactly.`,
      });
    }
  }

  let score = 96;
  score -= issues.filter((i) => i.severity === 'error').length * 25;
  score -= issues.filter((i) => i.severity === 'warning').length * 10;
  if (!vendorMatchedInDb) score -= 5;
  const confidenceScore = Math.max(20, Math.min(100, score));

  return {
    issues,
    confidenceScore,
    confidenceLevel: computeConfidenceLevel(confidenceScore),
    vendorMatchedInDb,
  };
}
