import React, { useState } from 'react';
import {
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  Send,
  Database,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import {
  confirmAiVoucherDraft,
  draftAiVoucher,
  type TaxRegime,
  type VoucherDraftProposal,
  type VoucherType,
} from '../../utils/api';
import { formatINR } from '../../utils/formatters';
import { EmptyState, ErrorAlert, StatusBadge } from '../common/ErpUi';

interface AiVoucherDraftPanelProps {
  onConfirmed?: () => Promise<void>;
}

function recalculateDraftTotals(draft: VoucherDraftProposal): VoucherDraftProposal {
  const sv = draft.suggestedVoucher;
  if (sv.items.length === 0) return draft;
  const taxableAmount = Number(
    sv.items.reduce((s, it) => s + Number(it.quantity || 0) * Number(it.rate || 0), 0).toFixed(2)
  );
  let cgstAmount = 0;
  let sgstAmount = 0;
  let igstAmount = 0;
  if (sv.taxRegime === 'CGST_SGST' || sv.taxRegime === 'IGST') {
    for (const it of sv.items) {
      const lineTaxable = Number(it.quantity || 0) * Number(it.rate || 0);
      const lineGst = Number(((lineTaxable * Number(it.gstRate || 0)) / 100).toFixed(2));
      if (sv.taxRegime === 'IGST') {
        igstAmount = Number((igstAmount + lineGst).toFixed(2));
      } else {
        const half = Number((lineGst / 2).toFixed(2));
        cgstAmount = Number((cgstAmount + half).toFixed(2));
        sgstAmount = Number((sgstAmount + (lineGst - half)).toFixed(2));
      }
    }
  }
  const totalTaxAmount = Number((cgstAmount + sgstAmount + igstAmount).toFixed(2));
  const grandTotal = Number((taxableAmount + totalTaxAmount).toFixed(2));

  const nextDoubleEntry = draft.doubleEntryPreview.map((row) => {
    if (row.note === 'Party Payable' || row.note === 'Party Receivable' || row.note === 'Liability Settled' || row.note === 'Receivable Collected' || row.note === 'Outflow' || row.note === 'Inflow') {
      return { ...row, ledgerName: sv.partyName || row.ledgerName, amount: grandTotal };
    }
    if (row.note === 'Purchase Expense' || row.note === 'Sales Revenue') {
      return { ...row, amount: taxableAmount };
    }
    if (row.ledgerName.includes('CGST')) return { ...row, amount: cgstAmount };
    if (row.ledgerName.includes('SGST')) return { ...row, amount: sgstAmount };
    if (row.ledgerName.includes('IGST')) return { ...row, amount: igstAmount };
    return row;
  });

  return {
    ...draft,
    doubleEntryPreview: nextDoubleEntry,
    suggestedVoucher: {
      ...sv,
      taxableAmount,
      cgstAmount,
      sgstAmount,
      igstAmount,
      totalTaxAmount,
      grandTotal,
    },
  };
}

export const AiVoucherDraftPanel: React.FC<AiVoucherDraftPanelProps> = ({ onConfirmed }) => {
  const [instruction, setInstruction] = useState('');
  const [draft, setDraft] = useState<VoucherDraftProposal | null>(null);
  const [createSuggestedLedgers, setCreateSuggestedLedgers] = useState(true);
  const [reviewApproved, setReviewApproved] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmedResult, setConfirmedResult] = useState<string | null>(null);

  const handleGenerateDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!instruction.trim()) return;
    setDrafting(true);
    setError(null);
    setConfirmedResult(null);
    setReviewApproved(false);
    try {
      const res = await draftAiVoucher({ instruction: instruction.trim() });
      setDraft(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate AI voucher draft');
    } finally {
      setDrafting(false);
    }
  };

  const updateVoucherField = (patch: Partial<VoucherDraftProposal['suggestedVoucher']>) => {
    if (!draft) return;
    setReviewApproved(false);
    setDraft(
      recalculateDraftTotals({
        ...draft,
        suggestedVoucher: { ...draft.suggestedVoucher, ...patch },
      })
    );
  };

  const updateLineItem = (
    idx: number,
    patch: Partial<VoucherDraftProposal['suggestedVoucher']['items'][number]>
  ) => {
    if (!draft) return;
    setReviewApproved(false);
    const items = draft.suggestedVoucher.items.map((it, i) => (i === idx ? { ...it, ...patch } : it));
    setDraft(
      recalculateDraftTotals({
        ...draft,
        suggestedVoucher: { ...draft.suggestedVoucher, items },
      })
    );
  };

  const handleConfirm = async (pushToTally: boolean) => {
    if (!draft || !reviewApproved) return;
    setConfirming(true);
    setError(null);
    try {
      const sv = draft.suggestedVoucher;
      const res = await confirmAiVoucherDraft({
        voucherType: sv.voucherType,
        voucherNumber: sv.voucherNumber,
        voucherDate: sv.voucherDate,
        referenceNumber: sv.referenceNumber,
        partyName: sv.partyName || undefined,
        partyGstin: sv.partyGstin || undefined,
        placeOfSupply: sv.placeOfSupply || undefined,
        taxRegime: sv.taxRegime,
        narration: sv.narration,
        cgstAmount: sv.cgstAmount,
        sgstAmount: sv.sgstAmount,
        igstAmount: sv.igstAmount,
        grandTotal: sv.grandTotal,
        items: sv.items,
        newLedgersToCreate: createSuggestedLedgers ? draft.suggestedNewLedgers : undefined,
        pushToTally,
        reviewedAndApproved: true,
      });

      const tallyNote = res.tallyPushResult
        ? res.tallyPushResult.ok
          ? ` | Pushed to Tally (GUID: ${res.tallyPushResult.guid || 'OK'})`
          : ` | Tally Push Status: ${res.tallyPushResult.error || 'Failed (queued for retry)'}`
        : '';
      setConfirmedResult(
        `Approved & Posted ${res.voucherType} #${res.voucherNumber} (${formatINR(res.grandTotal)})${tallyNote}`
      );
      setDraft(null);
      setReviewApproved(false);
      setInstruction('');
      if (onConfirmed) await onConfirmed();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Confirmation failed');
    } finally {
      setConfirming(false);
    }
  };

  const confidenceVariant =
    draft?.confidenceLevel === 'high'
      ? 'success'
      : draft?.confidenceLevel === 'medium'
      ? 'warning'
      : 'danger';

  return (
    <div className="bg-white rounded-2xl border border-border-subtle shadow-card overflow-hidden p-4 sm:p-6 space-y-5">
      <div className="border-b border-border-subtle pb-4">
        <h3 className="text-sm sm:text-base font-bold text-charcoal-deep flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-amber" />
          AI Voucher &amp; Ledger Draft Assistant (Review &amp; Approval Required)
        </h3>
        <p className="text-xs text-charcoal-muted mt-0.5">
          Describe an accounting or inventory transaction in plain English. The assistant resolves real
          ledgers, SKUs, HSN codes, GST slabs, and confidence scores from SQLite—nothing is written to
          the database or pushed to Tally until you edit/verify and check explicit approval.
        </p>
      </div>

      <form onSubmit={handleGenerateDraft} className="flex flex-col sm:flex-row gap-2">
        <input
          type="text"
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          placeholder="e.g. Purchase 10 pcs of SKU-001 from Supplier ABC at ₹450 bill PUR-102 with IGST"
          className="flex-1 px-4 py-2.5 rounded-xl bg-slate-50 border border-border-subtle text-xs sm:text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald/30"
        />
        <button
          type="submit"
          disabled={drafting || !instruction.trim()}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold bg-emerald text-white hover:bg-emerald-deep disabled:opacity-50"
        >
          {drafting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          <span>{drafting ? 'Drafting...' : 'Draft Entry'}</span>
        </button>
      </form>

      {error && <ErrorAlert title="Voucher Draft Error" message={error} />}

      {confirmedResult && (
        <div className="p-3 rounded-xl bg-emerald-tint border border-emerald/20 text-emerald-deep text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald" />
          <span>{confirmedResult}</span>
        </div>
      )}

      {!draft && !confirmedResult && (
        <EmptyState
          compact
          icon={<Sparkles className="w-5 h-5" />}
          title="No Active Voucher Draft"
          description="Enter a transaction instruction above to preview a grounded voucher, confidence diagnostics, and Dr/Cr ledger draft."
        />
      )}

      {draft && (
        <div className="space-y-4 rounded-2xl border border-emerald/30 bg-[#FAF9F6] p-4 sm:p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border-subtle">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge variant="warning" label={`${draft.status} — Not Saved`} />
              <StatusBadge
                variant={confidenceVariant}
                label={`AI Confidence: ${draft.confidenceScore}% (${draft.confidenceLevel.toUpperCase()})`}
              />
            </div>
            <span className="font-mono text-[11px] text-charcoal-muted flex items-center gap-1">
              <Database className="w-3.5 h-3.5 text-emerald" />
              {draft.citations.length} DB master(s) matched
            </span>
          </div>

          {draft.fieldConfidences && draft.fieldConfidences.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2">
              {draft.fieldConfidences.map((fc) => (
                <div key={fc.field} className="bg-white p-2.5 rounded-lg border border-border-subtle">
                  <div className="flex items-center justify-between text-[10px] font-mono">
                    <span className="text-slate-500 uppercase">{fc.label}</span>
                    <span
                      className={`font-bold ${
                        fc.confidence >= 80
                          ? 'text-emerald-deep'
                          : fc.confidence >= 55
                          ? 'text-amber-deep'
                          : 'text-rose-600'
                      }`}
                    >
                      {fc.confidence}%
                    </span>
                  </div>
                  <p className="text-[10px] text-charcoal-muted mt-0.5 truncate" title={fc.detail}>
                    {fc.detail}
                  </p>
                </div>
              ))}
            </div>
          )}

          {draft.validationIssues && draft.validationIssues.length > 0 && (
            <div className="space-y-1.5">
              {draft.validationIssues.map((issue, idx) => (
                <div
                  key={idx}
                  className={`p-2.5 rounded-xl border flex items-start gap-2 ${
                    issue.severity === 'error'
                      ? 'bg-rose-50 border-rose-200 text-rose-700'
                      : issue.severity === 'warning'
                      ? 'bg-amber-tint/70 border-amber/30 text-amber-deep'
                      : 'bg-slate-100 border-slate-200 text-charcoal-muted'
                  }`}
                >
                  {issue.severity === 'error' ? (
                    <AlertCircle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                  )}
                  <div>
                    <span className="font-mono font-bold text-[10px] uppercase mr-1.5">[{issue.code}]</span>
                    <span>{issue.message}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2 bg-white p-3 rounded-xl border border-border-subtle">
            <div>
              <label className="text-[10px] font-mono text-slate-500 block">Voucher Type</label>
              <select
                value={draft.suggestedVoucher.voucherType}
                onChange={(e) => updateVoucherField({ voucherType: e.target.value as VoucherType })}
                className="w-full px-2 py-1 rounded bg-slate-50 border border-slate-200 font-bold"
              >
                <option value="Purchase">Purchase</option>
                <option value="Sales">Sales</option>
                <option value="Payment">Payment</option>
                <option value="Receipt">Receipt</option>
                <option value="Stock Journal">Stock Journal</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] font-mono text-slate-500 block">Voucher No</label>
              <input
                type="text"
                value={draft.suggestedVoucher.voucherNumber}
                onChange={(e) => updateVoucherField({ voucherNumber: e.target.value })}
                className="w-full px-2 py-1 rounded bg-slate-50 border border-slate-200 font-mono font-bold"
              />
            </div>
            <div>
              <label className="text-[10px] font-mono text-slate-500 block">Date</label>
              <input
                type="date"
                value={draft.suggestedVoucher.voucherDate}
                onChange={(e) => updateVoucherField({ voucherDate: e.target.value })}
                className="w-full px-2 py-1 rounded bg-slate-50 border border-slate-200 font-mono"
              />
            </div>
            <div>
              <label className="text-[10px] font-mono text-slate-500 block">Party Ledger</label>
              <input
                type="text"
                value={draft.suggestedVoucher.partyName}
                onChange={(e) => updateVoucherField({ partyName: e.target.value })}
                className="w-full px-2 py-1 rounded bg-slate-50 border border-slate-200 font-semibold"
              />
            </div>
            <div>
              <label className="text-[10px] font-mono text-slate-500 block">Party GSTIN</label>
              <input
                type="text"
                value={draft.suggestedVoucher.partyGstin}
                onChange={(e) => updateVoucherField({ partyGstin: e.target.value.toUpperCase() })}
                placeholder="15-char GSTIN"
                className="w-full px-2 py-1 rounded bg-slate-50 border border-slate-200 font-mono uppercase"
              />
            </div>
            <div>
              <label className="text-[10px] font-mono text-slate-500 block">Tax Regime</label>
              <select
                value={draft.suggestedVoucher.taxRegime}
                onChange={(e) => updateVoucherField({ taxRegime: e.target.value as TaxRegime })}
                className="w-full px-2 py-1 rounded bg-slate-50 border border-slate-200 font-mono"
              >
                <option value="CGST_SGST">CGST + SGST</option>
                <option value="IGST">IGST</option>
                <option value="EXEMPT">EXEMPT</option>
                <option value="NONE">NONE</option>
              </select>
            </div>
          </div>

          {draft.suggestedVoucher.items.length > 0 && (
            <div className="rounded-xl bg-white border border-border-subtle overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-border-subtle flex justify-between font-mono font-bold text-[10px] uppercase text-charcoal-muted">
                <span>Editable Item Lines (Live GST Recalculation)</span>
                <span>
                  Taxable: {formatINR(draft.suggestedVoucher.taxableAmount)} | Tax:{' '}
                  {formatINR(draft.suggestedVoucher.totalTaxAmount)} | Total:{' '}
                  {formatINR(draft.suggestedVoucher.grandTotal)}
                </span>
              </div>
              <div className="p-3 space-y-2">
                {draft.suggestedVoucher.items.map((item, idx) => (
                  <div key={idx} className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-center">
                    <input
                      type="text"
                      value={item.sku}
                      onChange={(e) => updateLineItem(idx, { sku: e.target.value.toUpperCase() })}
                      placeholder="SKU"
                      className="px-2 py-1 rounded bg-slate-50 border border-slate-200 font-mono"
                    />
                    <input
                      type="text"
                      value={item.description}
                      onChange={(e) => updateLineItem(idx, { description: e.target.value })}
                      placeholder="Item Description"
                      className="px-2 py-1 rounded bg-slate-50 border border-slate-200"
                    />
                    <input
                      type="text"
                      value={item.hsnSac}
                      onChange={(e) => updateLineItem(idx, { hsnSac: e.target.value })}
                      placeholder="HSN/SAC"
                      className="px-2 py-1 rounded bg-slate-50 border border-slate-200 font-mono"
                    />
                    <input
                      type="number"
                      min="1"
                      value={item.quantity}
                      onChange={(e) => updateLineItem(idx, { quantity: Number(e.target.value) })}
                      placeholder="Qty"
                      className="px-2 py-1 rounded bg-slate-50 border border-slate-200 font-mono"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={item.rate}
                      onChange={(e) => updateLineItem(idx, { rate: Number(e.target.value) })}
                      placeholder="Rate"
                      className="px-2 py-1 rounded bg-slate-50 border border-slate-200 font-mono"
                    />
                    <select
                      value={item.gstRate}
                      onChange={(e) => updateLineItem(idx, { gstRate: Number(e.target.value) })}
                      className="px-2 py-1 rounded bg-slate-50 border border-slate-200 font-mono"
                    >
                      <option value={0}>0% GST</option>
                      <option value={5}>5% GST</option>
                      <option value={12}>12% GST</option>
                      <option value={18}>18% GST</option>
                      <option value={28}>28% GST</option>
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {draft.doubleEntryPreview.length > 0 && (
            <div className="rounded-xl bg-white border border-border-subtle overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-border-subtle font-mono font-bold text-[10px] uppercase text-charcoal-muted">
                Suggested Double-Entry Accounting Impact
              </div>
              <table className="w-full text-left text-xs font-mono text-[11px]">
                <tbody className="divide-y divide-slate-100">
                  {draft.doubleEntryPreview.map((row, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-bold w-12">{row.side}</td>
                      <td className="px-3 py-2 font-sans font-semibold text-charcoal-deep">
                        {row.ledgerName}
                      </td>
                      <td className="px-3 py-2 text-charcoal-light">{row.note}</td>
                      <td className="px-3 py-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            row.matchedInDb
                              ? 'bg-emerald-tint text-emerald-deep'
                              : 'bg-amber-tint text-amber-deep'
                          }`}
                        >
                          {row.matchedInDb ? 'Matched in COA' : 'Suggested Head'}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-bold">{formatINR(row.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {draft.suggestedNewLedgers.length > 0 && (
            <label className="flex items-center gap-2 text-charcoal-deep cursor-pointer">
              <input
                type="checkbox"
                checked={createSuggestedLedgers}
                onChange={(e) => {
                  setCreateSuggestedLedgers(e.target.checked);
                  setReviewApproved(false);
                }}
                className="rounded border-slate-300 text-emerald"
              />
              <span>
                Create {draft.suggestedNewLedgers.length} suggested ledger(s) in Masters on confirmation (
                {draft.suggestedNewLedgers.map((l) => `${l.ledgerName} → ${l.ledgerGroup}`).join(', ')})
              </span>
            </label>
          )}

          <div className="p-3 rounded-xl bg-white border-2 border-emerald/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label className="flex items-start gap-2 text-charcoal-deep cursor-pointer font-semibold">
              <input
                type="checkbox"
                checked={reviewApproved}
                onChange={(e) => setReviewApproved(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-emerald focus:ring-emerald"
              />
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald flex-shrink-0" />
                <span>
                  I have reviewed all voucher fields, GST breakup, Dr/Cr ledger mappings, and warnings and
                  approve committing this entry.
                </span>
              </span>
            </label>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setDraft(null);
                  setReviewApproved(false);
                }}
                className="px-4 py-2 rounded-xl bg-slate-200 text-charcoal-deep font-semibold"
              >
                Discard Draft
              </button>
              <button
                type="button"
                disabled={confirming || !reviewApproved}
                onClick={() => void handleConfirm(false)}
                className="px-4 py-2 rounded-xl bg-emerald text-white font-bold hover:bg-emerald-deep disabled:opacity-50"
              >
                {confirming ? 'Posting...' : 'Confirm & Save to ERP'}
              </button>
              <button
                type="button"
                disabled={confirming || !reviewApproved}
                onClick={() => void handleConfirm(true)}
                className="px-4 py-2 rounded-xl bg-charcoal-deep text-white font-bold hover:bg-black disabled:opacity-50"
              >
                Confirm, Save &amp; Push to Tally
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
