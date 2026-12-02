import React, { useEffect, useState } from 'react';
import {
  FileText,
  Sparkles,
  Copy,
  Check,
  Download,
  CheckCircle2,
  ShieldCheck,
  Cpu,
  Layers,
  RefreshCw,
  AlertTriangle,
  Plus,
  Trash2,
  Database,
} from 'lucide-react';
import type { InvoiceLineItem, InvoiceRecord } from '../../types/erp';
import {
  extractInvoiceToTally,
  fetchStoredInvoices,
  parseRawInvoiceTextForReview,
  type BackendHealth,
  type InvoiceExtractionResponse,
} from '../../utils/api';
import { copyToClipboard, exportToCsv, formatINR } from '../../utils/formatters';
import { CsvExportButton, EmptyState, ErrorAlert, StatusBadge } from '../common/ErpUi';

interface InvoiceOcrTallyProps {
  backendHealth?: BackendHealth | null;
}

function createEmptyLineItem(): InvoiceLineItem {
  return {
    description: '',
    skuCode: '',
    hsn: '',
    quantity: 1,
    unit: 'PCS',
    rate: 0,
    gstRate: 0,
    taxableValue: 0,
    cgstRate: 0,
    cgstAmount: 0,
    sgstRate: 0,
    sgstAmount: 0,
    igstRate: 0,
    igstAmount: 0,
    totalAmount: 0,
  };
}

export const InvoiceOcrTally: React.FC<InvoiceOcrTallyProps> = ({ backendHealth }) => {
  const [storedInvoices, setStoredInvoices] = useState<InvoiceRecord[]>([]);
  const [storedLoadError, setStoredLoadError] = useState<string | null>(null);
  const [rawOcrText, setRawOcrText] = useState('');
  const [isParsingText, setIsParsingText] = useState(false);

  const [taxType, setTaxType] = useState<'CGST_SGST' | 'IGST'>('CGST_SGST');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [poReference, setPoReference] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [vendorGstin, setVendorGstin] = useState('');
  const [vendorAddress, setVendorAddress] = useState('');
  const [vendorState, setVendorState] = useState('');
  const [buyerName, setBuyerName] = useState<string | null>(null);
  const [buyerGstin, setBuyerGstin] = useState<string | null>(null);
  const [placeOfSupply, setPlaceOfSupply] = useState('');
  const [lineItems, setLineItems] = useState<InvoiceLineItem[]>([createEmptyLineItem()]);

  const [isExtracting, setIsExtracting] = useState(false);
  const [isCommitting, setIsCommitting] = useState(false);
  const [reviewApproved, setReviewApproved] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [commitSuccessMsg, setCommitSuccessMsg] = useState<string | null>(null);
  const [extractionResult, setExtractionResult] = useState<InvoiceExtractionResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [viewTab, setViewTab] = useState<'xml' | 'ledger_map'>('xml');

  const resolvedBuyerName = buyerName ?? backendHealth?.company?.companyName ?? '';
  const resolvedBuyerGstin = buyerGstin ?? backendHealth?.company?.gstin ?? '';

  useEffect(() => {
    let mounted = true;
    fetchStoredInvoices()
      .then((list) => {
        if (mounted) {
          setStoredInvoices(list);
          setStoredLoadError(null);
        }
      })
      .catch((err) => {
        if (mounted) {
          setStoredLoadError(err instanceof Error ? err.message : 'Unable to load saved invoices from API');
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const recalcItems = (items: InvoiceLineItem[], nextTaxType: 'CGST_SGST' | 'IGST'): InvoiceLineItem[] => {
    return items.map((item) => {
      const ratePct =
        item.gstRate ?? Number(item.cgstRate || 0) + Number(item.sgstRate || 0) + Number(item.igstRate || 0);
      const taxableValue = Number((item.quantity * item.rate).toFixed(2));
      const cgstRate = nextTaxType === 'CGST_SGST' ? Number((ratePct / 2).toFixed(2)) : 0;
      const sgstRate = nextTaxType === 'CGST_SGST' ? Number((ratePct / 2).toFixed(2)) : 0;
      const igstRate = nextTaxType === 'IGST' ? ratePct : 0;
      const cgstAmount = Number(((taxableValue * cgstRate) / 100).toFixed(2));
      const sgstAmount = Number(((taxableValue * sgstRate) / 100).toFixed(2));
      const igstAmount = Number(((taxableValue * igstRate) / 100).toFixed(2));
      const totalAmount = Number((taxableValue + cgstAmount + sgstAmount + igstAmount).toFixed(2));
      return {
        ...item,
        gstRate: ratePct,
        taxableValue,
        cgstRate,
        cgstAmount,
        sgstRate,
        sgstAmount,
        igstRate,
        igstAmount,
        totalAmount,
      };
    });
  };

  const invalidateReview = () => {
    setReviewApproved(false);
    setCommitSuccessMsg(null);
  };

  const updateLineItem = (idx: number, patch: Partial<InvoiceLineItem>) => {
    invalidateReview();
    const updated = lineItems.map((item, i) => (i === idx ? { ...item, ...patch } : item));
    setLineItems(recalcItems(updated, taxType));
  };

  const handleTaxTypeChange = (nextTaxType: 'CGST_SGST' | 'IGST') => {
    invalidateReview();
    setTaxType(nextTaxType);
    setLineItems((prev) => recalcItems(prev, nextTaxType));
  };

  const taxableTotal = lineItems.reduce((s, l) => s + l.taxableValue, 0);
  const totalCgst = lineItems.reduce((s, l) => s + l.cgstAmount, 0);
  const totalSgst = lineItems.reduce((s, l) => s + l.sgstAmount, 0);
  const totalIgst = lineItems.reduce((s, l) => s + (l.igstAmount || 0), 0);
  const grandTotal = taxableTotal + totalCgst + totalSgst + totalIgst;

  const populateFormFromInvoice = (inv: InvoiceRecord) => {
    const nextTax = inv.taxType || (inv.totalIgst > 0 ? 'IGST' : 'CGST_SGST');
    setTaxType(nextTax);
    setInvoiceNumber(inv.invoiceNumber);
    setInvoiceDate(inv.invoiceDate);
    setPoReference(inv.poReference);
    setPaymentTerms(inv.paymentTerms || '');
    setVendorName(inv.vendorName);
    setVendorGstin(inv.vendorGstin);
    setVendorAddress(inv.vendorAddress);
    setVendorState(inv.vendorState);
    setBuyerName(inv.buyerName);
    setBuyerGstin(inv.buyerGstin);
    setPlaceOfSupply(inv.placeOfSupply);
    setLineItems(
      inv.lineItems.length > 0
        ? inv.lineItems.map((l) => ({
            ...l,
            gstRate: l.gstRate ?? Number(l.cgstRate || 0) + Number(l.sgstRate || 0) + Number(l.igstRate || 0),
          }))
        : [createEmptyLineItem()]
    );
  };

  const loadStoredInvoice = (inv: InvoiceRecord) => {
    populateFormFromInvoice(inv);
    setExtractionResult(null);
    setReviewApproved(false);
    setCommitSuccessMsg(null);
    setErrorMsg(null);
  };

  const handleParseRawText = async () => {
    if (!rawOcrText.trim()) return;
    setIsParsingText(true);
    setErrorMsg(null);
    setCommitSuccessMsg(null);
    setReviewApproved(false);
    try {
      const parsed = await parseRawInvoiceTextForReview(rawOcrText.trim());
      populateFormFromInvoice(parsed.invoice);
      setExtractionResult(parsed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to parse invoice text');
    } finally {
      setIsParsingText(false);
    }
  };

  const buildCurrentPayload = (): InvoiceRecord => ({
    invoiceNumber: invoiceNumber.trim(),
    invoiceDate,
    poReference: poReference.trim(),
    vendorName: vendorName.trim(),
    vendorGstin: vendorGstin.trim().toUpperCase(),
    vendorAddress: vendorAddress.trim(),
    vendorState: vendorState.trim(),
    buyerName: resolvedBuyerName.trim(),
    buyerGstin: resolvedBuyerGstin.trim().toUpperCase(),
    buyerAddress: '',
    buyerState: '',
    placeOfSupply: placeOfSupply.trim(),
    taxType,
    lineItems: recalcItems(lineItems, taxType),
    taxableTotal,
    totalCgst,
    totalSgst,
    totalIgst,
    grandTotal,
    paymentTerms: paymentTerms.trim(),
  });

  // Step 1: Safe Read-Only Preview & Validation (never commits to DB or Tally)
  const handleExtractSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsExtracting(true);
    setErrorMsg(null);
    setCommitSuccessMsg(null);
    setReviewApproved(false);
    try {
      const result = await extractInvoiceToTally(buildCurrentPayload(), {
        save: false,
        pushToTally: false,
        reviewedAndApproved: false,
      });
      setExtractionResult(result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate Tally XML preview');
    } finally {
      setIsExtracting(false);
    }
  };

  // Step 2: Explicit User-Approved Commit to SQLite & Optional Push to Tally
  const handleApprovedCommit = async (pushToTally: boolean) => {
    if (!reviewApproved) return;
    setIsCommitting(true);
    setErrorMsg(null);
    setCommitSuccessMsg(null);
    try {
      const result = await extractInvoiceToTally(buildCurrentPayload(), {
        save: true,
        pushToTally,
        reviewedAndApproved: true,
      });
      setExtractionResult(result);
      const tallyNote = result.tallyPushResult
        ? result.tallyPushResult.ok
          ? ' | Pushed to TallyPrime OK'
          : ` | Tally Push: ${result.tallyPushResult.error || 'Failed / Offline'}`
        : '';
      setCommitSuccessMsg(
        `Approved & Saved Purchase #${result.invoice.invoiceNumber} (${formatINR(result.invoice.grandTotal)}) to SQLite${tallyNote}`
      );
      fetchStoredInvoices()
        .then(setStoredInvoices)
        .catch(() => {});
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Commit failed');
    } finally {
      setIsCommitting(false);
    }
  };

  const handleCopyXML = async () => {
    if (!extractionResult?.xml) return;
    const ok = await copyToClipboard(extractionResult.xml);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleDownloadXML = () => {
    if (!extractionResult?.xml) return;
    const blob = new Blob([extractionResult.xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Tally_Purchase_Voucher_${invoiceNumber.replace(/\//g, '_') || 'voucher'}.xml`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportLinesCsv = () => {
    const recalculated = recalcItems(lineItems, taxType);
    exportToCsv(
      `invoice_${(invoiceNumber || 'draft').replace(/[^a-z0-9_-]/gi, '_')}_lines.csv`,
      ['Description', 'SKU', 'HSN', 'Qty', 'Unit', 'Rate', 'Taxable', 'CGST', 'SGST', 'IGST', 'Line Total'],
      recalculated.map((l) => [
        l.description,
        l.skuCode || '',
        l.hsn || '',
        l.quantity,
        l.unit,
        l.rate,
        l.taxableValue,
        l.cgstAmount,
        l.sgstAmount,
        l.igstAmount ?? 0,
        l.totalAmount,
      ])
    );
  };

  return (
    <div className="bg-white rounded-2xl border border-border-subtle shadow-card overflow-hidden">
      <div className="p-4 sm:p-5 bg-slate-50 border-b border-border-subtle flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-lg bg-emerald-tint border border-emerald/20 flex items-center justify-center text-emerald">
              <FileText className="w-4 h-4" />
            </span>
            <h2 className="text-sm sm:text-base font-bold text-charcoal-deep">
              GST Invoice OCR Extraction &amp; Tally XML Review Gate
            </h2>
          </div>
          <p className="text-xs text-charcoal-muted mt-0.5">
            Paste raw OCR invoice text or enter details to inspect confidence scores, validation warnings,
            and Chart of Accounts mappings. Explicit user approval is required before committing.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {storedInvoices.length > 0 ? (
            <select
              defaultValue=""
              onChange={(e) => {
                const found = storedInvoices.find((inv) => inv.id === e.target.value);
                if (found) loadStoredInvoice(found);
              }}
              className="px-3 py-2 rounded-lg text-xs bg-white border border-slate-200 font-mono"
            >
              <option value="" disabled>
                Load Stored Invoice ({storedInvoices.length})
              </option>
              {storedInvoices.map((inv) => (
                <option key={inv.id || inv.invoiceNumber} value={inv.id}>
                  {inv.invoiceNumber} — {inv.vendorName}
                </option>
              ))}
            </select>
          ) : (
            <span className="px-2.5 py-1 rounded bg-white border border-slate-200 text-[11px] font-mono text-charcoal-light">
              {storedLoadError ? 'API offline' : 'No saved invoices in DB yet'}
            </span>
          )}

          <CsvExportButton
            label="Export Lines CSV"
            onClick={handleExportLinesCsv}
            disabled={lineItems.length === 0 || lineItems.every((l) => !l.description && l.rate === 0)}
          />

          {extractionResult && (
            <>
              <button
                type="button"
                onClick={() => void handleCopyXML()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-emerald text-white hover:bg-emerald-deep shadow-sm transition-all"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied XML!' : 'Copy XML'}
              </button>
              <button
                type="button"
                onClick={handleDownloadXML}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-charcoal-deep text-white hover:bg-black shadow-sm transition-all"
              >
                <Download className="w-3.5 h-3.5" />
                Download .xml
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-border-subtle">
        <form onSubmit={handleExtractSubmit} className="lg:col-span-6 p-4 sm:p-6 bg-slate-50/50 space-y-4 text-xs">
          <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
            <div className="flex items-center justify-between">
              <label className="font-bold text-charcoal-deep flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber" />
                Optional: Paste Raw OCR / Invoice Text
              </label>
              <button
                type="button"
                disabled={isParsingText || !rawOcrText.trim()}
                onClick={() => void handleParseRawText()}
                className="px-3 py-1 rounded-lg bg-charcoal-deep text-white font-bold text-[11px] hover:bg-black disabled:opacity-50"
              >
                {isParsingText ? 'Extracting...' : 'Parse Into Review Form'}
              </button>
            </div>
            <textarea
              rows={3}
              value={rawOcrText}
              onChange={(e) => setRawOcrText(e.target.value)}
              placeholder="Paste raw GST tax invoice text (e.g. Supplier Name, 15-char GSTIN, Invoice No, Date, HSN 84821011 10 pcs @ 500 18% GST)..."
              className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px]"
            />
          </div>

          {errorMsg && <ErrorAlert title="Invoice Extraction Error" message={errorMsg} />}

          {commitSuccessMsg && (
            <div className="p-3 rounded-lg bg-emerald-tint border border-emerald/30 text-emerald-deep flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald" />
              <span>{commitSuccessMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="font-semibold text-charcoal-deep block mb-1">Invoice Number *</label>
              <input
                type="text"
                required
                placeholder="e.g. INV/26-27/001"
                value={invoiceNumber}
                onChange={(e) => {
                  invalidateReview();
                  setInvoiceNumber(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
              />
            </div>
            <div>
              <label className="font-semibold text-charcoal-deep block mb-1">Invoice Date *</label>
              <input
                type="date"
                required
                value={invoiceDate}
                onChange={(e) => {
                  invalidateReview();
                  setInvoiceDate(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
              />
            </div>
            <div>
              <label className="font-semibold text-charcoal-deep block mb-1">Tax Regime</label>
              <select
                value={taxType}
                onChange={(e) => handleTaxTypeChange(e.target.value as 'CGST_SGST' | 'IGST')}
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
              >
                <option value="CGST_SGST">Intra-State (CGST + SGST)</option>
                <option value="IGST">Inter-State (IGST)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="font-semibold text-charcoal-deep block mb-1">Vendor / Supplier Name *</label>
              <input
                type="text"
                required
                placeholder="Registered vendor ledger name"
                value={vendorName}
                onChange={(e) => {
                  invalidateReview();
                  setVendorName(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200"
              />
            </div>
            <div>
              <label className="font-semibold text-charcoal-deep block mb-1">Vendor GSTIN *</label>
              <input
                type="text"
                required
                placeholder="15-character GSTIN"
                value={vendorGstin}
                onChange={(e) => {
                  invalidateReview();
                  setVendorGstin(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono uppercase"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="font-semibold text-charcoal-deep block mb-1">Buyer Company Name *</label>
              <input
                type="text"
                required
                placeholder="Tally company name"
                value={resolvedBuyerName}
                onChange={(e) => {
                  invalidateReview();
                  setBuyerName(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200"
              />
            </div>
            <div>
              <label className="font-semibold text-charcoal-deep block mb-1">Buyer GSTIN</label>
              <input
                type="text"
                placeholder="15-character buyer GSTIN"
                value={resolvedBuyerGstin}
                onChange={(e) => {
                  invalidateReview();
                  setBuyerGstin(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono uppercase"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="font-semibold text-charcoal-deep block mb-1">Place of Supply</label>
              <input
                type="text"
                placeholder="e.g. 27-Maharashtra"
                value={placeOfSupply}
                onChange={(e) => {
                  invalidateReview();
                  setPlaceOfSupply(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200"
              />
            </div>
            <div>
              <label className="font-semibold text-charcoal-deep block mb-1">PO Reference</label>
              <input
                type="text"
                placeholder="Optional PO number"
                value={poReference}
                onChange={(e) => {
                  invalidateReview();
                  setPoReference(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
              />
            </div>
            <div>
              <label className="font-semibold text-charcoal-deep block mb-1">Payment Terms</label>
              <input
                type="text"
                placeholder="Optional credit terms"
                value={paymentTerms}
                onChange={(e) => {
                  invalidateReview();
                  setPaymentTerms(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-charcoal-deep">Line Items</span>
              <button
                type="button"
                onClick={() => {
                  invalidateReview();
                  setLineItems((prev) => [...prev, createEmptyLineItem()]);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-tint text-emerald-deep font-bold text-[11px]"
              >
                <Plus className="w-3 h-3" /> Add Line Item
              </button>
            </div>

            {lineItems.map((item, idx) => (
              <div key={idx} className="p-3 rounded-xl bg-white border border-slate-200 space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    required
                    placeholder="Item description *"
                    value={item.description}
                    onChange={(e) => updateLineItem(idx, { description: e.target.value })}
                    className="sm:col-span-2 px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200"
                  />
                  <input
                    type="text"
                    placeholder="SKU Code"
                    value={item.skuCode}
                    onChange={(e) => updateLineItem(idx, { skuCode: e.target.value })}
                    className="px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 font-mono"
                  />
                </div>
                <div className="grid grid-cols-5 gap-2 items-center">
                  <input
                    type="text"
                    placeholder="HSN"
                    value={item.hsn}
                    onChange={(e) => updateLineItem(idx, { hsn: e.target.value })}
                    className="px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    min="1"
                    required
                    placeholder="Qty"
                    value={item.quantity}
                    onChange={(e) => updateLineItem(idx, { quantity: Number(e.target.value) })}
                    className="px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 font-mono"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    placeholder="Rate (₹)"
                    value={item.rate}
                    onChange={(e) => updateLineItem(idx, { rate: Number(e.target.value) })}
                    className="px-2.5 py-1.5 rounded bg-slate-50 border border-slate-200 font-mono"
                  />
                  <select
                    value={item.gstRate ?? 0}
                    onChange={(e) => updateLineItem(idx, { gstRate: Number(e.target.value) })}
                    className="px-2 py-1.5 rounded bg-slate-50 border border-slate-200 font-mono"
                    aria-label="GST slab percentage"
                  >
                    <option value={0}>0% GST</option>
                    <option value={5}>5% GST</option>
                    <option value={12}>12% GST</option>
                    <option value={18}>18% GST</option>
                    <option value={28}>28% GST</option>
                  </select>
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono font-bold text-charcoal-deep text-[11px]">
                      {formatINR(item.taxableValue)}
                    </span>
                    {lineItems.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          invalidateReview();
                          setLineItems((prev) => prev.filter((_, i) => i !== idx));
                        }}
                        className="text-rose-500 hover:text-rose-700 p-1"
                        aria-label="Remove item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="p-3 rounded-xl bg-white border border-slate-200 flex flex-wrap items-center justify-between gap-3 font-mono text-[11px]">
            <div>
              <span className="text-slate-500">Taxable:</span>{' '}
              <span className="font-bold text-charcoal-deep">{formatINR(taxableTotal)}</span>
              <span className="mx-2 text-slate-300">|</span>
              <span className="text-slate-500">Total GST:</span>{' '}
              <span className="font-bold text-emerald-deep">
                {formatINR(totalCgst + totalSgst + totalIgst)}
              </span>
            </div>
            <div>
              <span className="text-slate-500">Grand Total:</span>{' '}
              <span className="font-extrabold text-charcoal-deep">{formatINR(grandTotal)}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-[11px] font-mono text-charcoal-muted">
              Step 1 generates read-only validation &amp; XML preview before DB commit.
            </span>

            <button
              type="submit"
              disabled={isExtracting}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold bg-emerald text-white hover:bg-emerald-deep shadow-sm transition-all"
            >
              {isExtracting ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-amber-subtle" />
              )}
              <span>{isExtracting ? 'Validating...' : 'Validate & Preview Draft'}</span>
            </button>
          </div>
        </form>

        <div className="lg:col-span-6 p-4 sm:p-6 bg-white flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setViewTab('xml')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold transition-colors ${
                    viewTab === 'xml'
                      ? 'bg-charcoal-deep text-white shadow-sm'
                      : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                  }`}
                >
                  &lt;TallyPrime_XML&gt;
                </button>
                <button
                  type="button"
                  onClick={() => setViewTab('ledger_map')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold transition-colors ${
                    viewTab === 'ledger_map'
                      ? 'bg-charcoal-deep text-white shadow-sm'
                      : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                  }`}
                >
                  Mapped Accounts
                </button>
              </div>

              {extractionResult && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {typeof extractionResult.confidenceScore === 'number' && (
                    <StatusBadge
                      variant={
                        extractionResult.confidenceLevel === 'high'
                          ? 'success'
                          : extractionResult.confidenceLevel === 'medium'
                          ? 'warning'
                          : 'danger'
                      }
                      label={`Confidence: ${extractionResult.confidenceScore}%`}
                    />
                  )}
                  <StatusBadge
                    variant={extractionResult.vendorValidation.valid ? 'success' : 'warning'}
                    label={extractionResult.vendorValidation.valid ? 'GSTIN Format Valid' : 'Check GSTIN'}
                  />
                </div>
              )}
            </div>

            {extractionResult?.validationIssues && extractionResult.validationIssues.length > 0 && (
              <div className="space-y-1.5 text-xs">
                {extractionResult.validationIssues.map((issue, idx) => (
                  <div
                    key={idx}
                    className={`p-2.5 rounded-lg border flex items-start gap-2 ${
                      issue.severity === 'error'
                        ? 'bg-rose-50 border-rose-200 text-rose-700'
                        : issue.severity === 'warning'
                        ? 'bg-amber-tint/70 border-amber/30 text-amber-deep'
                        : 'bg-slate-100 border-slate-200 text-charcoal-muted'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                    <span>
                      <strong className="font-mono text-[10px] mr-1">[{issue.code}]</strong>
                      {issue.message}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {extractionResult?.fieldConfidences && extractionResult.fieldConfidences.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {extractionResult.fieldConfidences.map((fc) => (
                  <div key={fc.field} className="p-2 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="flex justify-between text-[10px] font-mono">
                      <span className="text-slate-500">{fc.label}</span>
                      <span className="font-bold text-charcoal-deep">{fc.confidence}%</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!extractionResult ? (
              <EmptyState
                icon={<Cpu className="w-5 h-5" />}
                title="Validate or Parse Invoice First"
                description="Paste raw invoice text or fill the form on the left and click Validate & Preview Draft to inspect GST checks and mapped COA ledgers before committing."
              />
            ) : viewTab === 'xml' ? (
              <div className="rounded-xl bg-charcoal-deep text-slate-200 border border-slate-700 shadow-sm overflow-hidden text-xs">
                <div className="bg-slate-900 px-4 py-2 flex items-center justify-between border-b border-slate-800 text-[11px] font-mono text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                    tally_voucher_{(extractionResult.invoice.invoiceNumber || 'draft').replace(/\//g, '_')}.xml
                  </span>
                  <span>
                    {extractionResult.saved ? 'COMMITTED' : 'PREVIEW ONLY'} •{' '}
                    {(extractionResult.payloadBytes / 1024).toFixed(2)} KB
                  </span>
                </div>
                <div className="p-4 font-mono text-[11px] leading-relaxed max-h-[300px] overflow-y-auto select-all">
                  <pre className="text-emerald-300 whitespace-pre">{extractionResult.xml}</pre>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-border-subtle bg-white p-4 space-y-3 text-xs">
                <h4 className="font-bold text-charcoal-deep flex items-center gap-1.5 font-mono">
                  <Layers className="w-4 h-4 text-emerald" /> Mapped Chart of Accounts
                </h4>

                <div className="space-y-2 font-mono text-[11px]">
                  {extractionResult.mappedLedgers.map((item, idx) => (
                    <div
                      key={idx}
                      className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex justify-between items-center gap-2"
                    >
                      <div>
                        <span className="text-slate-400 text-[10px] block">{item.role}</span>
                        <span className="font-bold text-charcoal-deep">{item.ledgerName}</span>
                      </div>
                      <div className="text-right">
                        <span className="text-slate-600 font-bold block">{formatINR(item.amount)}</span>
                        <span className="px-1.5 py-0.5 rounded bg-emerald-tint text-emerald-deep font-bold text-[10px]">
                          {item.badge}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="p-3 bg-emerald-tint/50 rounded-lg border border-emerald/20 text-[11px] text-emerald-deep">
                  <p className="font-semibold">
                    {extractionResult.vendorValidation.reason}. Verify ledger names before Tally import.
                  </p>
                </div>
              </div>
            )}
          </div>

          {extractionResult && (
            <div className="p-3.5 rounded-xl bg-[#FAF9F6] border-2 border-emerald/30 space-y-3 text-xs">
              <label className="flex items-start gap-2 text-charcoal-deep cursor-pointer font-semibold">
                <input
                  type="checkbox"
                  checked={reviewApproved}
                  onChange={(e) => setReviewApproved(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 text-emerald focus:ring-emerald"
                />
                <span>
                  Step 2 Approval: I have reviewed the extracted invoice fields, GSTIN validation, tax
                  regime, warnings, and mapped ledgers, and approve committing to ERP/Tally.
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isCommitting || !reviewApproved || !invoiceNumber.trim() || !vendorName.trim() || !vendorGstin.trim()}
                  onClick={() => void handleApprovedCommit(false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-emerald text-white hover:bg-emerald-deep disabled:opacity-50"
                >
                  <Database className="w-3.5 h-3.5" />
                  {isCommitting ? 'Saving...' : 'Approve & Save to SQLite'}
                </button>
                <button
                  type="button"
                  disabled={isCommitting || !reviewApproved || !invoiceNumber.trim() || !vendorName.trim() || !vendorGstin.trim()}
                  onClick={() => void handleApprovedCommit(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-charcoal-deep text-white hover:bg-black disabled:opacity-50"
                >
                  {isCommitting ? 'Pushing...' : 'Approve, Save & Push to Tally'}
                </button>
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-border-subtle flex flex-wrap items-center justify-between text-[11px] text-charcoal-light font-mono">
            <span className="flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald" />
              GST ITC Claimable: {formatINR(totalCgst + totalSgst + totalIgst)}
            </span>
            <span>VCHTYPE: Purchase</span>
          </div>
        </div>
      </div>
    </div>
  );
};
