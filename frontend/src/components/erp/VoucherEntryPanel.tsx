import React, { useCallback, useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  Plus,
  Trash2,
  CheckCircle2,
  RefreshCw,
  ArrowRightLeft,
  Search,
} from 'lucide-react';
import {
  fetchGodowns,
  fetchInventoryItemsMaster,
  fetchLedgers,
  fetchVouchers,
  postVoucher,
  type BackendHealth,
  type GodownMaster,
  type InventoryItemMaster,
  type LedgerMaster,
  type VoucherRecord,
} from '../../utils/api';
import { exportToCsv, formatINR } from '../../utils/formatters';
import { CsvExportButton, EmptyState, ErrorAlert, StatusBadge, TableSkeleton } from '../common/ErpUi';

interface VoucherEntryPanelProps {
  backendHealth: BackendHealth | null;
  onDataChanged?: () => Promise<void>;
}

interface LineDraft {
  sku: string;
  description: string;
  hsnSac: string;
  quantity: number;
  uom: string;
  rate: number;
  gstRate: number;
  godownName: string;
  movementType: 'TRANSFER' | 'IN' | 'OUT' | 'ADJUSTMENT';
  sourceGodownName: string;
  destinationGodownName: string;
}

function emptyLine(): LineDraft {
  return {
    sku: '',
    description: '',
    hsnSac: '',
    quantity: 1,
    uom: 'PCS',
    rate: 0,
    gstRate: 18,
    godownName: '',
    movementType: 'TRANSFER',
    sourceGodownName: '',
    destinationGodownName: '',
  };
}

export const VoucherEntryPanel: React.FC<VoucherEntryPanelProps> = ({
  backendHealth,
  onDataChanged,
}) => {
  const [voucherType, setVoucherType] = useState<'Sales' | 'Purchase' | 'Stock Journal'>('Sales');
  const [voucherNumber, setVoucherNumber] = useState('');
  const [voucherDate, setVoucherDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [partyName, setPartyName] = useState('');
  const [partyGstin, setPartyGstin] = useState('');
  const [placeOfSupply, setPlaceOfSupply] = useState('');
  const [taxRegime, setTaxRegime] = useState<'CGST_SGST' | 'IGST' | 'EXEMPT' | 'NONE'>('CGST_SGST');
  const [narration, setNarration] = useState('');
  const [allowNegativeOverride, setAllowNegativeOverride] = useState(false);
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);

  const [ledgers, setLedgers] = useState<LedgerMaster[]>([]);
  const [items, setItems] = useState<InventoryItemMaster[]>([]);
  const [godowns, setGodowns] = useState<GodownMaster[]>([]);
  const [recentVouchers, setRecentVouchers] = useState<VoucherRecord[]>([]);
  const [voucherTypeFilter, setVoucherTypeFilter] = useState<string>('ALL');
  const [voucherSearch, setVoucherSearch] = useState<string>('');

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ledRes, itemRes, godRes, vchRes] = await Promise.all([
        fetchLedgers(),
        fetchInventoryItemsMaster(),
        fetchGodowns(),
        fetchVouchers(),
      ]);
      setLedgers(ledRes);
      setItems(itemRes);
      setGodowns(godRes);
      setRecentVouchers(vchRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load voucher master dependencies');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    Promise.all([
      fetchLedgers(),
      fetchInventoryItemsMaster(),
      fetchGodowns(),
      fetchVouchers(),
    ])
      .then(([ledRes, itemRes, godRes, vchRes]) => {
        if (!mounted) return;
        setLedgers(ledRes);
        setItems(itemRes);
        setGodowns(godRes);
        setRecentVouchers(vchRes);
      })
      .catch((err) => {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Unable to load voucher dependencies');
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleVoucherTypeChange = (nextType: 'Sales' | 'Purchase' | 'Stock Journal') => {
    setVoucherType(nextType);
    setPartyName('');
    setPartyGstin('');
    setTaxRegime(nextType === 'Stock Journal' ? 'NONE' : 'CGST_SGST');
    setError(null);
    setSuccessMsg(null);
  };

  const handleSelectItem = (idx: number, sku: string) => {
    const found = items.find((i) => i.sku === sku);
    setLines((prev) =>
      prev.map((line, i) => {
        if (i !== idx) return line;
        if (!found) return { ...line, sku };
        return {
          ...line,
          sku: found.sku,
          description: found.item_name,
          hsnSac: found.hsn_sac,
          uom: found.uom,
          gstRate: found.tax_rate,
          rate: voucherType === 'Sales' && found.selling_price > 0 ? found.selling_price : found.unit_cost,
          godownName: found.godown_name || line.godownName,
          sourceGodownName: found.godown_name || line.sourceGodownName,
        };
      })
    );
  };

  const updateLine = (idx: number, patch: Partial<LineDraft>) => {
    setLines((prev) => prev.map((line, i) => (i === idx ? { ...line, ...patch } : line)));
  };

  const taxableTotal = lines.reduce((s, l) => s + Number(l.quantity || 0) * Number(l.rate || 0), 0);
  const totalTax =
    voucherType === 'Stock Journal' || taxRegime === 'NONE' || taxRegime === 'EXEMPT'
      ? 0
      : lines.reduce(
          (s, l) => s + (Number(l.quantity || 0) * Number(l.rate || 0) * Number(l.gstRate || 0)) / 100,
          0
        );
  const grandTotal = taxableTotal + totalTax;

  const partyCandidates = ledgers.filter((l) =>
    voucherType === 'Sales'
      ? l.ledger_group === 'Sundry Debtors'
      : voucherType === 'Purchase'
      ? l.ledger_group === 'Sundry Creditors'
      : false
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await postVoucher({
        voucherType,
        voucherNumber: voucherNumber.trim(),
        voucherDate,
        partyName: voucherType === 'Stock Journal' ? undefined : partyName.trim(),
        partyGstin: voucherType === 'Stock Journal' ? undefined : partyGstin.trim(),
        placeOfSupply: placeOfSupply.trim(),
        taxRegime: voucherType === 'Stock Journal' ? 'NONE' : taxRegime,
        narration: narration.trim(),
        allowNegativeStock: allowNegativeOverride ? true : undefined,
        items: lines.map((l) => ({
          sku: l.sku,
          description: l.description || l.sku,
          hsnSac: l.hsnSac,
          quantity: Number(l.quantity),
          uom: l.uom,
          rate: Number(l.rate),
          gstRate: voucherType === 'Stock Journal' ? 0 : Number(l.gstRate),
          godownName: l.godownName,
          movementType: voucherType === 'Stock Journal' ? l.movementType : undefined,
          sourceGodownName: voucherType === 'Stock Journal' ? l.sourceGodownName : undefined,
          destinationGodownName: voucherType === 'Stock Journal' ? l.destinationGodownName : undefined,
        })),
      });

      setSuccessMsg(
        `Posted ${res.voucherType} #${res.voucherNumber} (${formatINR(res.grandTotal)}) with ${res.stockMovements.length} atomic stock movement(s).`
      );
      setVoucherNumber('');
      setLines([emptyLine()]);
      await loadData();
      if (onDataChanged) await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Transaction failed and rolled back');
    } finally {
      setSubmitting(false);
    }
  };

  const companyNegAllowed = backendHealth?.company?.allowNegativeStock ?? false;

  return (
    <section id="vouchers" className="py-12 lg:py-16 bg-[#F8F7F4] border-b border-border-subtle">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-emerald-deep font-bold bg-emerald-tint px-2.5 py-1 rounded-full border border-emerald/20">
              Atomic ACID Transactions
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-charcoal-deep tracking-tight mt-2">
              Voucher Entry (Sales, Purchase &amp; Stock Journal)
            </h2>
            <p className="text-xs sm:text-sm text-charcoal-muted mt-1">
              Every posted voucher atomically updates stock balances, party ledger balances, and audit
              logs inside a SQLite transaction.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-white border border-border-subtle text-charcoal-deep self-start"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Sync Voucher State
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-7 bg-white rounded-2xl p-5 sm:p-6 border border-border-subtle shadow-card space-y-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border-subtle">
              <div className="flex gap-1.5">
                {(['Sales', 'Purchase', 'Stock Journal'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => handleVoucherTypeChange(t)}
                    className={`px-3.5 py-2 rounded-xl font-bold transition-colors ${
                      voucherType === t
                        ? 'bg-emerald text-white shadow-sm'
                        : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <span className="font-mono text-[11px] px-2.5 py-1 rounded bg-slate-50 border border-slate-200">
                Neg. Stock Policy: {companyNegAllowed ? 'Allowed' : 'Strictly Prevented'}
              </span>
            </div>

            {error && (
              <ErrorAlert
                title="Voucher Error"
                message={error}
                onRetry={() => void loadData()}
              />
            )}
            {successMsg && (
              <div className="p-3 rounded-xl bg-emerald-tint border border-emerald/25 text-emerald-deep flex items-center gap-2 font-semibold">
                <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald" />
                <span>{successMsg}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="font-semibold block mb-1">Voucher Number *</label>
                <input
                  type="text"
                  required
                  placeholder={voucherType === 'Sales' ? 'SLS/26-27/001' : voucherType === 'Purchase' ? 'PUR/26-27/001' : 'SJ/26-27/001'}
                  value={voucherNumber}
                  onChange={(e) => setVoucherNumber(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Voucher Date *</label>
                <input
                  type="date"
                  required
                  value={voucherDate}
                  onChange={(e) => setVoucherDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                />
              </div>
              {voucherType !== 'Stock Journal' && (
                <div>
                  <label className="font-semibold block mb-1">Tax Regime</label>
                  <select
                    value={taxRegime}
                    onChange={(e) =>
                      setTaxRegime(e.target.value as 'CGST_SGST' | 'IGST' | 'EXEMPT' | 'NONE')
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                  >
                    <option value="CGST_SGST">CGST + SGST (Intra-State)</option>
                    <option value="IGST">IGST (Inter-State)</option>
                    <option value="EXEMPT">Exempt / Nil</option>
                  </select>
                </div>
              )}
            </div>

            {voucherType !== 'Stock Journal' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="font-semibold block mb-1">Party Ledger *</label>
                  <input
                    type="text"
                    required
                    list="party-ledger-options"
                    placeholder="Select or type party ledger"
                    value={partyName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPartyName(val);
                      const matched = partyCandidates.find((p) => p.ledger_name === val);
                      if (matched) {
                        setPartyGstin(matched.gstin);
                        setPlaceOfSupply(matched.state_name);
                      }
                    }}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200"
                  />
                  <datalist id="party-ledger-options">
                    {partyCandidates.map((p) => (
                      <option key={p.id} value={p.ledger_name} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="font-semibold block mb-1">Party GSTIN</label>
                  <input
                    type="text"
                    value={partyGstin}
                    onChange={(e) => setPartyGstin(e.target.value)}
                    placeholder="15-char GSTIN"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Place of Supply</label>
                  <input
                    type="text"
                    value={placeOfSupply}
                    onChange={(e) => setPlaceOfSupply(e.target.value)}
                    placeholder="State name / code"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200"
                  />
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-charcoal-deep">Line Items</span>
                <button
                  type="button"
                  onClick={() => setLines((prev) => [...prev, emptyLine()])}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-tint text-emerald-deep font-bold text-[11px]"
                >
                  <Plus className="w-3 h-3" /> Add Row
                </button>
              </div>

              {lines.map((line, idx) => (
                <div key={idx} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={line.sku}
                      onChange={(e) => handleSelectItem(idx, e.target.value)}
                      className="px-2.5 py-1.5 rounded bg-white border border-slate-200 font-mono"
                    >
                      <option value="">-- Select SKU ({items.length}) --</option>
                      {items.map((it) => (
                        <option key={it.id} value={it.sku}>
                          {it.sku} — {it.item_name} (Stock: {it.current_stock} {it.uom})
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      placeholder="Description *"
                      value={line.description}
                      onChange={(e) => updateLine(idx, { description: e.target.value })}
                      className="sm:col-span-2 px-2.5 py-1.5 rounded bg-white border border-slate-200"
                    />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-center">
                    <div>
                      <label className="text-[10px] text-slate-500 block">Qty</label>
                      <input
                        type="number"
                        step="0.01"
                        required
                        value={line.quantity}
                        onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                        className="w-full px-2 py-1 rounded bg-white border border-slate-200 font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500 block">Rate (₹)</label>
                      <input
                        type="number"
                        step="0.01"
                        required
                        value={line.rate}
                        onChange={(e) => updateLine(idx, { rate: Number(e.target.value) })}
                        className="w-full px-2 py-1 rounded bg-white border border-slate-200 font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500 block">GST %</label>
                      <input
                        type="number"
                        disabled={voucherType === 'Stock Journal'}
                        value={voucherType === 'Stock Journal' ? 0 : line.gstRate}
                        onChange={(e) => updateLine(idx, { gstRate: Number(e.target.value) })}
                        className="w-full px-2 py-1 rounded bg-white border border-slate-200 font-mono disabled:opacity-50"
                      />
                    </div>
                    {voucherType === 'Stock Journal' ? (
                      <div>
                        <label className="text-[10px] text-slate-500 block">Movement</label>
                        <select
                          value={line.movementType}
                          onChange={(e) =>
                            updateLine(idx, {
                              movementType: e.target.value as LineDraft['movementType'],
                            })
                          }
                          className="w-full px-2 py-1 rounded bg-white border border-slate-200 font-mono"
                        >
                          <option value="TRANSFER">TRANSFER</option>
                          <option value="IN">IN</option>
                          <option value="OUT">OUT</option>
                          <option value="ADJUSTMENT">ADJUSTMENT</option>
                        </select>
                      </div>
                    ) : (
                      <div>
                        <label className="text-[10px] text-slate-500 block">Godown</label>
                        <select
                          value={line.godownName}
                          onChange={(e) => updateLine(idx, { godownName: e.target.value })}
                          className="w-full px-2 py-1 rounded bg-white border border-slate-200"
                        >
                          <option value="">Default</option>
                          {godowns.map((g) => (
                            <option key={g.id} value={g.name}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="flex items-end justify-between gap-1 pt-3">
                      <span className="font-mono font-bold text-charcoal-deep">
                        {formatINR(line.quantity * line.rate)}
                      </span>
                      {lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-rose-500 hover:text-rose-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {voucherType === 'Stock Journal' && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <select
                        value={line.sourceGodownName}
                        onChange={(e) => updateLine(idx, { sourceGodownName: e.target.value })}
                        className="px-2 py-1 rounded bg-white border border-slate-200"
                      >
                        <option value="">Source Godown</option>
                        {godowns.map((g) => (
                          <option key={g.id} value={g.name}>
                            From: {g.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={line.destinationGodownName}
                        onChange={(e) => updateLine(idx, { destinationGodownName: e.target.value })}
                        className="px-2 py-1 rounded bg-white border border-slate-200"
                      >
                        <option value="">Destination Godown</option>
                        {godowns.map((g) => (
                          <option key={g.id} value={g.name}>
                            To: {g.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div>
              <label className="font-semibold block mb-1">Narration / Remarks</label>
              <input
                type="text"
                placeholder="Optional voucher narration"
                value={narration}
                onChange={(e) => setNarration(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200"
              />
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
              <div>
                Taxable: <strong>{formatINR(taxableTotal)}</strong> • Tax:{' '}
                <strong className="text-emerald-deep">{formatINR(totalTax)}</strong>
              </div>
              <div className="text-sm font-extrabold text-charcoal-deep">
                Total: {formatINR(grandTotal)}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-charcoal-muted cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowNegativeOverride}
                  onChange={(e) => setAllowNegativeOverride(e.target.checked)}
                  className="rounded border-slate-300 text-amber"
                />
                <span>Explicitly allow negative stock for this voucher</span>
              </label>

              <button
                type="submit"
                disabled={submitting || !backendHealth?.company}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-bold bg-emerald text-white hover:bg-emerald-deep disabled:opacity-50 shadow-sm"
              >
                <ArrowRightLeft className="w-4 h-4" />
                {submitting ? 'Posting Transaction...' : `Post ${voucherType} Voucher`}
              </button>
            </div>
          </form>

          <div className="lg:col-span-5 bg-white rounded-2xl border border-border-subtle shadow-card overflow-hidden">
            {(() => {
              const vq = voucherSearch.trim().toLowerCase();
              const filteredVouchers = recentVouchers.filter((v) => {
                if (voucherTypeFilter !== 'ALL' && v.voucher_type !== voucherTypeFilter) return false;
                if (!vq) return true;
                return (
                  v.voucher_number.toLowerCase().includes(vq) ||
                  (v.party_name || '').toLowerCase().includes(vq) ||
                  v.voucher_type.toLowerCase().includes(vq)
                );
              });

              const handleExportVouchers = () => {
                exportToCsv(
                  `vouchers_${new Date().toISOString().slice(0, 10)}.csv`,
                  ['Voucher No', 'Type', 'Date', 'Party', 'GSTIN', 'Tax Regime', 'Taxable', 'Tax', 'Grand Total', 'Tally Status'],
                  filteredVouchers.map((v) => [
                    v.voucher_number,
                    v.voucher_type,
                    v.voucher_date,
                    v.party_name || 'Internal',
                    v.party_gstin,
                    v.tax_regime,
                    v.taxable_amount,
                    v.total_tax_amount,
                    v.grand_total,
                    v.tally_sync_status,
                  ])
                );
              };

              return (
                <>
                  <div className="px-4 sm:px-5 py-3.5 bg-slate-50 border-b border-border-subtle space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs text-charcoal-deep flex items-center gap-1.5 font-mono">
                        <FileSpreadsheet className="w-4 h-4 text-emerald" />
                        Posted Vouchers ({filteredVouchers.length})
                      </span>
                      <CsvExportButton
                        onClick={handleExportVouchers}
                        disabled={filteredVouchers.length === 0}
                        label="Export CSV"
                      />
                    </div>

                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        type="text"
                        value={voucherSearch}
                        onChange={(e) => setVoucherSearch(e.target.value)}
                        placeholder="Search voucher no or party..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs"
                      />
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {(['ALL', 'Sales', 'Purchase', 'Stock Journal', 'Payment', 'Receipt'] as const).map(
                        (vt) => (
                          <button
                            key={vt}
                            type="button"
                            onClick={() => setVoucherTypeFilter(vt)}
                            className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold transition-colors ${
                              voucherTypeFilter === vt
                                ? 'bg-charcoal-deep text-white'
                                : 'bg-white border border-slate-200 text-charcoal-muted hover:text-charcoal-deep'
                            }`}
                          >
                            {vt}
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  {loading && recentVouchers.length === 0 ? (
                    <TableSkeleton rows={5} columns={3} label="Loading vouchers..." />
                  ) : filteredVouchers.length === 0 ? (
                    <div className="p-4">
                      <EmptyState
                        compact
                        icon={<FileSpreadsheet className="w-5 h-5" />}
                        title="No Matching Vouchers"
                        description="Submit a Sales, Purchase, or Stock Journal voucher on the left or clear active filters."
                      />
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[500px] overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 bg-slate-50 font-mono text-[10px] uppercase text-charcoal-muted border-b border-border-subtle">
                          <tr>
                            <th className="px-4 py-2.5">Voucher &amp; Sync</th>
                            <th className="px-4 py-2.5">Party</th>
                            <th className="px-4 py-2.5 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono text-[11px] font-mono-numbers">
                          {filteredVouchers.map((v) => {
                            const syncVariant =
                              v.tally_sync_status?.toLowerCase() === 'synced'
                                ? 'success'
                                : v.tally_sync_status?.toLowerCase() === 'failed'
                                ? 'danger'
                                : 'warning';
                            return (
                              <tr key={v.id} className="hover:bg-slate-50/70 transition-colors">
                                <td className="px-4 py-2.5">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-bold text-charcoal-deep">{v.voucher_number}</span>
                                    <StatusBadge
                                      variant={syncVariant}
                                      label={v.tally_sync_status || 'Pending'}
                                    />
                                  </div>
                                  <span className="text-[10px] text-emerald-deep block mt-0.5">
                                    {v.voucher_type} • {v.voucher_date}
                                  </span>
                                </td>
                                <td className="px-4 py-2.5 font-sans text-charcoal-muted">
                                  {v.party_name || 'Internal Stock'}
                                </td>
                                <td className="px-4 py-2.5 text-right font-bold text-charcoal-deep">
                                  {formatINR(v.grand_total)}
                                  <span className="block text-[10px] font-normal text-charcoal-light">
                                    Tax {formatINR(v.total_tax_amount)}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      </div>
    </section>
  );
};
