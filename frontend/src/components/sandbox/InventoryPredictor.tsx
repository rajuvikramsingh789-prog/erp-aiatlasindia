import React, { useCallback, useEffect, useState } from 'react';
import {
  Package,
  AlertTriangle,
  Sparkles,
  ShoppingCart,
  Filter,
  Zap,
  Check,
  Copy,
  Plus,
  Search,
} from 'lucide-react';
import {
  fetchInventoryPredictions,
  upsertInventorySku,
  type BackendHealth,
  type InventoryPredictionResponse,
  type PredictedSku,
} from '../../utils/api';
import { formatINR, copyToClipboard, exportToCsv } from '../../utils/formatters';
import { CsvExportButton, EmptyState, ErrorAlert, TableSkeleton } from '../common/ErpUi';

interface InventoryPredictorProps {
  backendHealth?: BackendHealth | null;
  onRefreshHealth?: () => Promise<void>;
}

export const InventoryPredictor: React.FC<InventoryPredictorProps> = ({
  backendHealth,
  onRefreshHealth,
}) => {
  const [demandSurgeActive, setDemandSurgeActive] = useState<boolean>(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [lookbackDays, setLookbackDays] = useState<number>(90);
  const [onlyInsufficientHistory, setOnlyInsufficientHistory] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [poDraftOpen, setPoDraftOpen] = useState<boolean>(false);
  const [addSkuOpen, setAddSkuOpen] = useState<boolean>(false);
  const [poCopied, setPoCopied] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [predictionData, setPredictionData] = useState<InventoryPredictionResponse | null>(null);

  const [skuForm, setSkuForm] = useState({
    skuCode: '',
    productName: '',
    category: 'Electronics',
    unit: 'pcs',
    unitCost: 0,
    currentStock: 0,
    monthlyVelocity: 0,
    leadTimeDays: 14,
    safetyStockBuffer: 10,
    storageLocation: '',
  });
  const [savingSku, setSavingSku] = useState(false);

  const loadPredictions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchInventoryPredictions(demandSurgeActive, selectedCategory, lookbackDays);
      setPredictionData(res);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch inventory predictions');
    } finally {
      setLoading(false);
    }
  }, [demandSurgeActive, selectedCategory, lookbackDays]);

  useEffect(() => {
    let mounted = true;
    fetchInventoryPredictions(demandSurgeActive, selectedCategory, lookbackDays)
      .then((res) => {
        if (mounted) {
          setPredictionData(res);
          setErrorMsg(null);
        }
      })
      .catch((err) => {
        if (mounted) {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch inventory predictions');
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [demandSurgeActive, selectedCategory, lookbackDays]);

  const rawSKUs: PredictedSku[] = predictionData?.items ?? [];
  const sq = searchTerm.trim().toLowerCase();
  const processedSKUs: PredictedSku[] = rawSKUs.filter((s) => {
    if (onlyInsufficientHistory && s.hasSufficientHistory !== false) return false;
    if (!sq) return true;
    return (
      s.skuCode.toLowerCase().includes(sq) ||
      s.productName.toLowerCase().includes(sq) ||
      (s.storageLocation || '').toLowerCase().includes(sq)
    );
  });
  const dynamicCategories = Array.from(
    new Set([
      'All',
      ...rawSKUs.map((s) => s.category).filter(Boolean),
      'Electronics',
      'Power Systems',
      'Industrial',
      'FMCG Consumables',
    ])
  );
  const criticalCount = predictionData?.summary.criticalCount ?? 0;
  const reorderCount = predictionData?.summary.reorderCount ?? 0;
  const deadstockCount = predictionData?.summary.deadstockCount ?? 0;
  const insufficientHistoryCount =
    predictionData?.summary.insufficientHistoryCount ??
    rawSKUs.filter((s) => s.hasSufficientHistory === false).length;
  const totalDeadCapital = predictionData?.summary.totalDeadCapital ?? 0;

  const getBadgeClass = (status: PredictedSku['status']) => {
    switch (status) {
      case 'deadstock':
        return 'bg-amber-tint text-amber-deep border-amber/30';
      case 'critical':
        return 'bg-rose-50 text-rose-700 border-rose-200 animate-pulse';
      case 'reorder':
        return 'bg-amber-tint text-amber-deep border-amber/30';
      default:
        return 'bg-emerald-tint text-emerald-deep border-emerald/20';
    }
  };

  const generatePODraftText = () => {
    const itemsNeedingOrder = processedSKUs.filter((s) => s.recommendedOrderQty > 0);
    let totalEstimatedValue = 0;
    const companyName = backendHealth?.company?.companyName || 'Configured Tally Company';
    const todayStr = new Date().toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });

    let text = `PURCHASE ORDER REQUISITION (AI-GENERATED)\n`;
    text += `Generated for: ${companyName}\n`;
    text += `Demand Scenario: ${demandSurgeActive ? 'Festive / Q4 Spike (+40%) Active' : 'Normal Baseline Run-Rate'}\n`;
    text += `Date: ${todayStr} | Synced with SQLite Stock Register\n`;
    text += `------------------------------------------------------------\n`;

    itemsNeedingOrder.forEach((item, idx) => {
      const lineCost = item.recommendedOrderQty * item.unitCost;
      totalEstimatedValue += lineCost;
      text += `${idx + 1}. [${item.skuCode}] ${item.productName}\n`;
      text += `   Order Qty: ${item.recommendedOrderQty} ${item.unit} @ ₹${item.unitCost}/${item.unit} = ${formatINR(lineCost)}\n`;
      text += `   Reason: Current Stock (${item.currentStock}) runs out by ${item.stockoutDateFormatted}\n`;
    });

    text += `------------------------------------------------------------\n`;
    text += `Total Estimated Procurement Outlay: ${formatINR(totalEstimatedValue)}\n`;
    text += `Status: Ready to convert into Tally Purchase Order Voucher\n`;
    return text;
  };

  const handleCopyPODraft = async () => {
    const ok = await copyToClipboard(generatePODraftText());
    if (ok) {
      setPoCopied(true);
      setTimeout(() => setPoCopied(false), 2000);
    }
  };

  const handleAddSkuSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSku(true);
    try {
      await upsertInventorySku(skuForm);
      setAddSkuOpen(false);
      setSkuForm({
        skuCode: '',
        productName: '',
        category: 'Electronics',
        unit: 'pcs',
        unitCost: 0,
        currentStock: 0,
        monthlyVelocity: 0,
        leadTimeDays: 14,
        safetyStockBuffer: 10,
        storageLocation: '',
      });
      await loadPredictions();
      if (onRefreshHealth) await onRefreshHealth();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save SKU');
    } finally {
      setSavingSku(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-border-subtle shadow-card overflow-hidden">
      <div className="p-4 sm:p-6 bg-slate-50 border-b border-border-subtle flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-8 h-8 rounded-lg bg-emerald-tint border border-emerald/20 flex items-center justify-center text-emerald">
              <Package className="w-4 h-4" />
            </span>
            <h2 className="text-sm sm:text-base font-bold text-charcoal-deep">
              AI Inventory Velocity &amp; Autonomous Reorder Predictor
            </h2>
          </div>
          <p className="text-xs text-charcoal-muted mt-0.5">
            Monitors SKU run-rates from SQLite, forecasts stockouts, and flags dead-capital exposure.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto justify-between md:justify-end">
          <button
            type="button"
            onClick={() => setAddSkuOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-white border border-slate-200 text-charcoal-deep hover:border-emerald/40"
          >
            <Plus className="w-3.5 h-3.5 text-emerald" />
            Add / Import SKU
          </button>

          <div className="flex items-center gap-3 bg-white p-2 sm:p-2.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="flex items-center gap-2">
              <Zap className={`w-4 h-4 ${demandSurgeActive ? 'text-amber fill-amber' : 'text-slate-400'}`} />
              <div className="text-left">
                <span className="text-xs font-bold text-charcoal-deep block leading-none">
                  Simulate Demand Surge (+40%)
                </span>
                <span className="text-[10px] text-charcoal-light font-mono">
                  Peak Season Run-Rate
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setDemandSurgeActive(!demandSurgeActive)}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                demandSurgeActive ? 'bg-amber' : 'bg-slate-300'
              }`}
              role="switch"
              aria-checked={demandSurgeActive}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                  demandSurgeActive ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="p-4">
          <ErrorAlert
            title="Inventory Forecast Unavailable"
            message={errorMsg}
            onRetry={() => void loadPredictions()}
          />
        </div>
      )}

      <div className="bg-[#FAF9F6] px-4 sm:px-6 py-3 border-b border-border-subtle flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-4 flex-wrap">
          <div className="flex items-center gap-1.5 font-mono">
            <span className="text-charcoal-light">Active Scenario:</span>
            <span
              className={`font-bold px-2 py-0.5 rounded text-[11px] ${
                demandSurgeActive
                  ? 'bg-amber-tint text-amber-deep border border-amber/30'
                  : 'bg-emerald-tint text-emerald-deep border border-emerald/20'
              }`}
            >
              {demandSurgeActive ? '⚡ +40% Peak Sales Surge' : `✓ ${lookbackDays}-Day Real Movement Velocity`}
            </span>
          </div>

          <div className="flex items-center gap-1.5 font-mono">
            <label htmlFor="lookback-select" className="text-charcoal-light">
              Lookback:
            </label>
            <select
              id="lookback-select"
              value={lookbackDays}
              onChange={(e) => setLookbackDays(Number(e.target.value))}
              className="px-2 py-0.5 rounded bg-white border border-slate-200 font-bold text-charcoal-deep text-[11px]"
            >
              <option value={30}>30 days</option>
              <option value={60}>60 days</option>
              <option value={90}>90 days</option>
              <option value={180}>180 days</option>
            </select>
          </div>

          <div className="flex items-center gap-3 text-[11px] font-mono flex-wrap">
            <span className="flex items-center gap-1 text-rose-600 font-bold">
              <span className="w-2 h-2 rounded-full bg-rose-500"></span>
              {criticalCount} Critical
            </span>
            <span className="flex items-center gap-1 text-amber-deep font-bold">
              <span className="w-2 h-2 rounded-full bg-amber"></span>
              {reorderCount} Reorder Advised
            </span>
            <span className="flex items-center gap-1 text-amber-700 font-semibold">
              <AlertTriangle className="w-3 h-3 text-amber" />
              {deadstockCount} Dead Stock SKUs ({formatINR(totalDeadCapital)} locked)
            </span>
            <button
              type="button"
              onClick={() => setOnlyInsufficientHistory((v) => !v)}
              className={`px-2 py-0.5 rounded border text-[10px] font-bold transition-colors ${
                onlyInsufficientHistory
                  ? 'bg-slate-800 text-white border-slate-800'
                  : 'bg-white text-slate-700 border-slate-300 hover:border-amber'
              }`}
            >
              {insufficientHistoryCount} Insufficient History
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <CsvExportButton
            onClick={() =>
              exportToCsv(
                `inventory_velocity_${lookbackDays}d_${new Date().toISOString().slice(0, 10)}.csv`,
                ['SKU', 'Product', 'Category', 'On Hand', 'UOM', 'Hist OUT', 'OUT Tx', 'Distinct Days', 'Burn/Day', 'Dynamic ROP', 'Days of Cover', 'History Confidence', 'Status', 'Recommended Order'],
                processedSKUs.map((s) => [
                  s.skuCode,
                  s.productName,
                  s.category,
                  s.currentStock,
                  s.unit,
                  s.historicalOutQty ?? 0,
                  s.outMovementCount ?? 0,
                  s.distinctOutDays ?? 0,
                  s.actualDailyBurnRate ?? 0,
                  s.dynamicReorderPoint,
                  s.daysOfInventory ?? 'N/A',
                  s.historyConfidence || 'unknown',
                  s.statusLabel,
                  s.recommendedOrderQty,
                ])
              )
            }
            disabled={processedSKUs.length === 0}
            label="Export CSV"
          />
          <button
            onClick={() => setPoDraftOpen(true)}
            disabled={processedSKUs.filter((s) => s.recommendedOrderQty > 0).length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald text-white hover:bg-emerald-deep disabled:opacity-50 shadow-sm transition-all"
          >
            <ShoppingCart className="w-3.5 h-3.5" />
            Draft Reorder PO ({processedSKUs.filter((s) => s.recommendedOrderQty > 0).length} SKUs)
          </button>
        </div>
      </div>

      <div className="px-4 sm:px-6 py-2.5 bg-white border-b border-border-subtle flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 overflow-x-auto">
          <span className="text-charcoal-light text-[11px] flex items-center gap-1 font-mono uppercase font-semibold">
            <Filter className="w-3 h-3" /> Category:
          </span>
          {dynamicCategories.map((cat) => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                selectedCategory === cat
                  ? 'bg-charcoal-deep text-white shadow-sm'
                  : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="relative min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter SKU, product, bin..."
            className="w-full pl-8 pr-3 py-1 rounded-lg bg-slate-50 border border-slate-200 text-xs"
          />
        </div>
      </div>

      {loading && !predictionData ? (
        <TableSkeleton rows={5} columns={8} label={`Analyzing ${lookbackDays}d stock_movements...`} />
      ) : processedSKUs.length === 0 ? (
        <div className="p-4">
          <EmptyState
            compact
            icon={<Package className="w-5 h-5" />}
            title="No Matching Inventory SKUs"
            description="Add / Import SKUs or post vouchers with stock_movements to compute real daily burn velocity and reorder points."
          />
        </div>
      ) : (
        <div className="overflow-x-auto max-h-[540px] overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="sticky top-0 bg-slate-50 text-charcoal-muted font-mono uppercase text-[10px] tracking-wider border-b border-border-subtle">
                <th className="px-4 sm:px-6 py-3">SKU &amp; Product Name</th>
                <th className="px-4 py-3 text-right">Current Stock</th>
                <th className="px-4 py-3 text-right">Hist. Burn (stock_movements)</th>
                <th className="px-4 py-3 text-right">Lead / ROP</th>
                <th className="px-4 py-3 text-right">Days of Cover</th>
                <th className="px-4 py-3">Stockout Date</th>
                <th className="px-4 py-3 text-center">AI Status</th>
                <th className="px-4 sm:px-6 py-3 text-right">Recommended Reorder</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono text-[11px] font-mono-numbers">
              {processedSKUs.map((sku) => {
                const runwayPct =
                  sku.daysOfInventory !== null
                    ? Math.min(100, Math.round((sku.daysOfInventory / 90) * 100))
                    : 100;
                const barColor =
                  sku.status === 'critical'
                    ? 'bg-rose-500'
                    : sku.status === 'reorder' || sku.status === 'deadstock'
                    ? 'bg-amber'
                    : sku.status === 'no_burn_history'
                    ? 'bg-slate-300'
                    : 'bg-emerald';

                return (
                  <tr
                    key={sku.id}
                    className={`hover:bg-slate-50/70 transition-colors ${
                      sku.status === 'critical' ? 'bg-rose-50/30' : ''
                    }`}
                  >
                    <td className="px-4 sm:px-6 py-3.5">
                      <div className="font-sans font-bold text-charcoal-deep text-xs">
                        {sku.productName}
                      </div>
                      <div className="flex items-center gap-2 text-[10px] text-charcoal-light mt-0.5">
                        <span className="font-mono text-emerald font-semibold">{sku.skuCode}</span>
                        <span>•</span>
                        <span>{sku.storageLocation || 'Unassigned'}</span>
                      </div>
                      {sku.hasSufficientHistory === false && (
                        <div
                          className="mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-tint/70 border border-amber/30 text-[10px] font-mono text-amber-deep"
                          title={sku.insufficientHistoryReason || undefined}
                        >
                          <AlertTriangle className="w-3 h-3 flex-shrink-0" />
                          <span>
                            {sku.historyConfidence === 'none'
                              ? 'Insufficient History: 0 OUT moves'
                              : `Insufficient History: ${sku.outMovementCount ?? 0} OUT tx / ${sku.distinctOutDays ?? 0}d`}
                          </span>
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3.5 text-right font-bold text-charcoal-deep">
                      {sku.currentStock} {sku.unit}
                      <span className="block text-[10px] font-normal text-slate-400">
                        {formatINR(sku.capitalTiedUp)}
                      </span>
                    </td>

                    <td className="px-4 py-3.5 text-right">
                      <span className="font-semibold text-charcoal-deep">
                        {sku.actualDailyBurnRate ? `${sku.actualDailyBurnRate} ${sku.unit}/d` : '0/day'}
                      </span>
                      <span className="block text-[10px] text-slate-400">
                        {sku.historicalOutQty ?? 0} OUT ({sku.outMovementCount ?? 0} tx / {sku.observedSpanDays ?? 0}d) • {sku.historicalInQty ?? 0} IN
                      </span>
                      {demandSurgeActive && (sku.actualDailyBurnRate ?? 0) > 0 && (
                        <span className="block text-[10px] text-amber-deep font-bold">+40% surge</span>
                      )}
                    </td>

                    <td className="px-4 py-3.5 text-right text-charcoal-muted">
                      <span>{sku.leadTimeDays}d lead</span>
                      <span className="block text-[10px] text-slate-400">
                        ROP: {sku.dynamicReorderPoint} {sku.unit}
                      </span>
                    </td>

                    <td className="px-4 py-3.5 text-right font-bold">
                      <span
                        className={
                          sku.daysOfInventory !== null && sku.daysOfInventory <= 15
                            ? 'text-rose-600 font-extrabold'
                            : 'text-charcoal-deep'
                        }
                      >
                        {sku.daysOfInventory !== null ? `${sku.daysOfInventory} days` : 'N/A'}
                      </span>
                      <div className="w-16 ml-auto mt-1 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${runwayPct}%` }} />
                      </div>
                    </td>

                    <td className="px-4 py-3.5 text-charcoal-muted font-sans text-xs">
                      {sku.stockoutDateFormatted}
                    </td>

                    <td className="px-4 py-3.5 text-center">
                      <span
                        className={`inline-block px-2.5 py-1 rounded-full text-[10px] font-bold border ${getBadgeClass(
                          sku.status
                        )}`}
                      >
                        {sku.statusLabel}
                      </span>
                    </td>

                    <td className="px-4 sm:px-6 py-3.5 text-right font-bold">
                      {sku.recommendedOrderQty > 0 ? (
                        <div>
                          <span className="text-emerald-deep font-extrabold text-xs">
                            +{sku.recommendedOrderQty} {sku.unit}
                          </span>
                          <span className="block text-[10px] text-slate-500 font-normal">
                            ({formatINR(sku.recommendedOrderQty * sku.unitCost)})
                          </span>
                        </div>
                      ) : sku.status === 'deadstock' ? (
                        <span className="text-amber-deep font-semibold text-[10px]">
                          Hold (Dead Capital)
                        </span>
                      ) : (
                        <span className="text-slate-400 font-normal">Stock Healthy</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="p-4 bg-slate-50 border-t border-border-subtle flex flex-wrap items-center justify-between gap-3 text-xs text-charcoal-muted font-mono">
        <div className="flex items-center gap-2">
          <Sparkles className="w-3.5 h-3.5 text-amber" />
          <span>Dynamic safety stock thresholds adjust with lead time and demand surges.</span>
        </div>
        <span className="text-emerald-deep font-semibold">SQLite Forecasting API</span>
      </div>

      {addSkuOpen && (
        <div className="fixed inset-0 z-50 bg-charcoal-deep/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
              <h3 className="font-bold text-base text-charcoal-deep">Add / Update Inventory SKU</h3>
              <button
                onClick={() => setAddSkuOpen(false)}
                className="text-slate-400 hover:text-charcoal-deep font-bold text-sm px-2 py-1"
              >
                ✕
              </button>
            </div>
            <form onSubmit={handleAddSkuSubmit} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold block mb-1">SKU Code *</label>
                  <input
                    type="text"
                    required
                    value={skuForm.skuCode}
                    onChange={(e) => setSkuForm({ ...skuForm, skuCode: e.target.value })}
                    placeholder="SKU-001"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Category</label>
                  <select
                    value={skuForm.category}
                    onChange={(e) => setSkuForm({ ...skuForm, category: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200"
                  >
                    <option>Electronics</option>
                    <option>Power Systems</option>
                    <option>Industrial</option>
                    <option>FMCG Consumables</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="font-semibold block mb-1">Product Name *</label>
                <input
                  type="text"
                  required
                  value={skuForm.productName}
                  onChange={(e) => setSkuForm({ ...skuForm, productName: e.target.value })}
                  placeholder="Exact Tally stock item name"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="font-semibold block mb-1">Unit Cost (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={skuForm.unitCost}
                    onChange={(e) => setSkuForm({ ...skuForm, unitCost: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Stock On Hand</label>
                  <input
                    type="number"
                    min="0"
                    value={skuForm.currentStock}
                    onChange={(e) => setSkuForm({ ...skuForm, currentStock: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Monthly Velocity</label>
                  <input
                    type="number"
                    min="0"
                    value={skuForm.monthlyVelocity}
                    onChange={(e) => setSkuForm({ ...skuForm, monthlyVelocity: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="font-semibold block mb-1">Unit</label>
                  <input
                    type="text"
                    value={skuForm.unit}
                    onChange={(e) => setSkuForm({ ...skuForm, unit: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Lead Time (days)</label>
                  <input
                    type="number"
                    min="1"
                    value={skuForm.leadTimeDays}
                    onChange={(e) => setSkuForm({ ...skuForm, leadTimeDays: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold block mb-1">Safety Buffer</label>
                  <input
                    type="number"
                    min="0"
                    value={skuForm.safetyStockBuffer}
                    onChange={(e) => setSkuForm({ ...skuForm, safetyStockBuffer: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="font-semibold block mb-1">Storage Bin / Warehouse</label>
                <input
                  type="text"
                  value={skuForm.storageLocation}
                  onChange={(e) => setSkuForm({ ...skuForm, storageLocation: e.target.value })}
                  placeholder="Optional bin or warehouse location"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddSkuOpen(false)}
                  className="px-4 py-2 rounded-lg bg-slate-100 text-charcoal-deep font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSku}
                  className="px-4 py-2 rounded-lg bg-emerald text-white font-bold hover:bg-emerald-deep"
                >
                  {savingSku ? 'Saving...' : 'Save SKU'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {poDraftOpen && (
        <div className="fixed inset-0 z-50 bg-charcoal-deep/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-5 h-5 text-emerald" />
                <h3 className="font-bold text-sm sm:text-base text-charcoal-deep">
                  AI Autonomous Purchase Order Draft
                </h3>
              </div>
              <button
                onClick={() => setPoDraftOpen(false)}
                className="text-slate-400 hover:text-charcoal-deep font-bold text-sm px-2 py-1 rounded"
              >
                ✕
              </button>
            </div>

            <div className="rounded-xl bg-charcoal-deep text-slate-100 p-4 font-mono text-xs max-h-64 overflow-y-auto select-all">
              <pre className="text-emerald-300 whitespace-pre">{generatePODraftText()}</pre>
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs font-mono text-charcoal-light">
                Ready to convert into Tally Purchase Order
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void handleCopyPODraft()}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald text-white hover:bg-emerald-deep flex items-center gap-1.5 shadow-sm transition-all"
                >
                  {poCopied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {poCopied ? 'Copied PO Draft!' : 'Copy PO Text'}
                </button>
                <button
                  onClick={() => setPoDraftOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-charcoal-deep hover:bg-slate-200 transition-colors"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
