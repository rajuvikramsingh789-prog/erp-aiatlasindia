import type { DatabaseSync } from 'node:sqlite';
import {
  acknowledgeTallyVoucherPushes,
  calculateVoucherGst,
  getActiveCompany,
  postVoucherTransaction,
  recordAiAuditLog,
  upsertLedger,
  type VoucherPostingInput,
} from '../../../../database/src/index.ts';
import { generateTallyVoucherImportXML, TallyConnectorClient } from '../../../../tally-connector/src/index.ts';
import type { SuggestedNewLedger } from './types.ts';

/**
 * Validates mandatory user approval, creates optional approved ledgers, recalculates GST,
 * posts the voucher transaction atomically in SQLite, and optionally pushes XML to TallyPrime.
 */
export async function confirmAndPostVoucherDraft(
  db: DatabaseSync,
  input: Omit<VoucherPostingInput, 'companyId'> & {
    newLedgersToCreate?: SuggestedNewLedger[];
    pushToTally?: boolean;
    reviewedAndApproved?: boolean;
  },
  tallyClient?: TallyConnectorClient
) {
  if (input.reviewedAndApproved !== true) {
    throw new Error('Explicit user review & approval (reviewedAndApproved: true) is required before posting.');
  }

  const company = getActiveCompany(db);
  if (!company) {
    throw new Error('No active company configured');
  }

  if (Array.isArray(input.newLedgersToCreate)) {
    for (const l of input.newLedgersToCreate) {
      if (!l.ledgerName?.trim()) continue;
      upsertLedger(db, {
        companyId: company.id,
        ledgerName: l.ledgerName,
        ledgerGroup: l.ledgerGroup,
        gstin: l.gstin,
      });
    }
  }

  const taxRegime = input.taxRegime || 'CGST_SGST';
  const normalizedInput: VoucherPostingInput =
    Array.isArray(input.items) && input.items.length > 0
      ? (() => {
          const gst = calculateVoucherGst(
            input.items.map((it) => ({
              description: it.description || it.sku || 'Line Item',
              quantity: Number(it.quantity),
              rate: Number(it.rate),
              gstRate: Number(it.gstRate ?? 0),
            })),
            taxRegime
          );
          return {
            ...input,
            taxRegime,
            cgstAmount: gst.cgstAmount,
            sgstAmount: gst.sgstAmount,
            igstAmount: gst.igstAmount,
            grandTotal: gst.grandTotal,
            companyId: company.id,
          };
        })()
      : { ...input, companyId: company.id };

  const posted = postVoucherTransaction(db, normalizedInput);

  recordAiAuditLog(db, {
    companyId: company.id,
    module: 'ai_voucher_assistant',
    action: 'user_approved_post',
    promptOrInput: `${input.voucherType} #${input.voucherNumber}`,
    outputSummary: `User reviewed & posted ${posted.voucherType} #${posted.voucherNumber} (₹${posted.grandTotal.toFixed(2)})`,
    referencedEntityType: 'vouchers',
    referencedEntityId: String(posted.voucherId),
  });

  let tallyPushResult: { pushed: boolean; ok?: boolean; guid?: string; error?: string } | undefined;
  if (input.pushToTally) {
    const persistedVoucher = db
      .prepare('SELECT taxable_amount, cgst_amount, sgst_amount, igst_amount, grand_total FROM vouchers WHERE id = ?')
      .get(posted.voucherId) as
      | {
          taxable_amount: number;
          cgst_amount: number;
          sgst_amount: number;
          igst_amount: number;
          grand_total: number;
        }
      | undefined;
    const client = tallyClient ?? new TallyConnectorClient();
    const xml = generateTallyVoucherImportXML({
      voucherType: input.voucherType,
      voucherNumber: input.voucherNumber,
      voucherDate: input.voucherDate,
      referenceNumber: input.referenceNumber,
      companyName: company.name,
      partyName: input.partyName,
      partyGstin: input.partyGstin,
      placeOfSupply: input.placeOfSupply,
      narration: input.narration,
      taxRegime: input.taxRegime,
      taxableAmount: persistedVoucher?.taxable_amount ?? posted.taxableAmount,
      cgstAmount: persistedVoucher?.cgst_amount ?? 0,
      sgstAmount: persistedVoucher?.sgst_amount ?? 0,
      igstAmount: persistedVoucher?.igst_amount ?? 0,
      grandTotal: persistedVoucher?.grand_total ?? posted.grandTotal,
      items: (input.items || []).map((i) => ({
        sku: i.sku,
        description: i.description,
        quantity: i.quantity,
        uom: i.uom || 'PCS',
        rate: i.rate,
        taxableValue: i.taxableValue ?? i.quantity * i.rate,
        godownName: i.godownName,
        movementType: i.movementType,
        sourceGodownName: i.sourceGodownName,
        destinationGodownName: i.destinationGodownName,
      })),
    });

    try {
      const pushRes = await client.pushVoucherXML(xml);
      acknowledgeTallyVoucherPushes(db, [
        {
          voucherId: posted.voucherId,
          status: pushRes.ok ? 'synced' : pushRes.conflictDetected ? 'conflict' : 'failed',
          tallyGuid: pushRes.guid || pushRes.lastVchId,
          errorMessage: pushRes.lineErrors.join('; '),
        },
      ]);
      tallyPushResult = {
        pushed: true,
        ok: pushRes.ok,
        guid: pushRes.guid || pushRes.lastVchId,
        error: pushRes.lineErrors.join('; ') || undefined,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach TallyPrime Port 9000';
      acknowledgeTallyVoucherPushes(db, [
        {
          voucherId: posted.voucherId,
          status: 'failed',
          errorMessage: msg,
        },
      ]);
      tallyPushResult = { pushed: false, error: msg };
    }
  }

  return { ...posted, tallyPushResult };
}
