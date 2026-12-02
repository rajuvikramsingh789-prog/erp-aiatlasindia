import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  AlertTriangle,
  History,
  BookText,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  fetchLedgers,
  fetchLowStockReport,
  fetchPartyLedgerStatement,
  fetchStockMovementLedger,
  fetchStockSummaryReport,
  type LedgerMaster,
  type LowStockReportResponse,
  type PartyLedgerStatementResponse,
  type StockMovementLedgerResponse,
  type StockSummaryReportResponse,
} from '../../utils/api';
import { exportToCsv, formatINR } from '../../utils/formatters';
import {
  CsvExportButton,
  EmptyState,
  ErrorAlert,
  KpiSkeleton,
  StatusBadge,
  TableSkeleton,
} from '../common/ErpUi';

export const ReportsConsole: React.FC = () => {
  const [activeReport, setActiveReport] = useState<
    'stock_summary' | 'low_stock' | 'stock_movements' | 'ledger_statement'
  >('stock_summary');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | 'OUT_OF_STOCK' | 'CRITICAL' | 'REORDER'>('ALL');
  const [movementTypeFilter, setMovementTypeFilter] = useState('ALL');
  const [selectedLedgerId, setSelectedLedgerId] = useState<number>(0);

  const [stockSummary, setStockSummary] = useState<StockSummaryReportResponse | null>(null);
  const [lowStock, setLowStock] = useState<LowStockReportResponse | null>(null);
  const [movementLedger, setMovementLedger] = useState<StockMovementLedgerResponse | null>(null);
  const [ledgers, setLedgers] = useState<LedgerMaster[]>([]);
  const [ledgerStatement, setLedgerStatement] = useState<PartyLedgerStatementResponse | null>(null);

  const refreshActiveReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (activeReport === 'stock_summary') {
        setStockSummary(await fetchStockSummaryReport({ search: searchTerm, category: categoryFilter }));
      } else if (activeReport === 'low_stock') {
        setLowStock(await fetchLowStockReport());
      } else if (activeReport === 'stock_movements') {
        setMovementLedger(
          await fetchStockMovementLedger({
            sku: searchTerm,
            movementType: movementTypeFilter,
          })
        );
      } else if (activeReport === 'ledger_statement') {
        const list = await fetchLedgers();
        setLedgers(list);
        const targetId = selectedLedgerId || list[0]?.id || 0;
        if (targetId && targetId !== selectedLedgerId) {
          setSelectedLedgerId(targetId);
        }
        if (targetId) {
          setLedgerStatement(await fetchPartyLedgerStatement(targetId));
        } else {
          setLedgerStatement(null);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch report from backend');
    } finally {
      setLoading(false);
    }
  }, [activeReport, categoryFilter, movementTypeFilter, searchTerm, selectedLedgerId]);

  useEffect(() => {
    let mounted = true;

    const run = async () => {
      if (activeReport === 'stock_summary') {
        const data = await fetchStockSummaryReport({ search: searchTerm, category: categoryFilter });
        if (mounted) setStockSummary(data);
      } else if (activeReport === 'low_stock') {
        const data = await fetchLowStockReport();
        if (mounted) setLowStock(data);
      } else if (activeReport === 'stock_movements') {
        const data = await fetchStockMovementLedger({
          sku: searchTerm,
          movementType: movementTypeFilter,
        });
        if (mounted) setMovementLedger(data);
      } else if (activeReport === 'ledger_statement') {
        const list = await fetchLedgers();
        if (!mounted) return;
        setLedgers(list);
        const targetId = selectedLedgerId || list[0]?.id || 0;
        if (targetId && targetId !== selectedLedgerId) {
          setSelectedLedgerId(targetId);
        }
        if (targetId) {
          const stmt = await fetchPartyLedgerStatement(targetId);
          if (mounted) setLedgerStatement(stmt);
        } else if (mounted) {
          setLedgerStatement(null);
        }
      }
      if (mounted) setError(null);
    };

    run()
      .catch((err) => {
        if (mounted) setError(err instanceof Error ? err.message : 'Failed to load report');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [activeReport, categoryFilter, movementTypeFilter, searchTerm, selectedLedgerId]);

  const summaryCategories = Array.from(
    new Set(['All', ...(stockSummary?.items.map((i) => i.category).filter(Boolean) ?? [])])
  );

  const filteredLowStockItems = (lowStock?.items ?? []).filter((row) => {
    if (severityFilter !== 'ALL' && row.severity !== severityFilter) return false;
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return row.sku.toLowerCase().includes(q) || row.itemName.toLowerCase().includes(q);
  });

  const handleExportActiveReport = () => {
    const dateStamp = new Date().toISOString().slice(0, 10);
    if (activeReport === 'stock_summary' && stockSummary) {
      exportToCsv(
        `stock_summary_${dateStamp}.csv`,
        ['SKU', 'Item Name', 'Category', 'HSN/SAC', 'Godown', 'Opening', 'In', 'Out', 'Closing Stock', 'UOM', 'Reorder Lvl', 'Stock Value (INR)'],
        stockSummary.items.map((r) => [
          r.sku,
          r.itemName,
          r.category,
          r.hsnSac,
          r.godownName,
          r.openingStock,
          r.totalIn,
          r.totalOut,
          r.currentStock,
          r.uom,
          r.reorderLevel,
          r.stockValue,
        ])
      );
    } else if (activeReport === 'low_stock' && lowStock) {
      exportToCsv(
        `low_stock_reorder_${dateStamp}.csv`,
        ['SKU', 'Item Name', 'Godown', 'On Hand', 'UOM', 'Reorder Level', 'Shortfall', 'Severity', 'Suggested Order', 'Estimated Order Value (INR)'],
        filteredLowStockItems.map((r) => [
          r.sku,
          r.itemName,
          r.godownName,
          r.currentStock,
          r.uom,
          r.reorderLevel,
          r.shortfall,
          r.severity,
          r.suggestedOrderQty,
          r.estimatedOrderValue,
        ])
      );
    } else if (activeReport === 'stock_movements' && movementLedger) {
      exportToCsv(
        `stock_movements_${dateStamp}.csv`,
        ['Timestamp', 'SKU', 'Item Name', 'Type', 'Quantity', 'UOM', 'Source Godown', 'Destination Godown', 'Reference Type', 'Reference ID'],
        movementLedger.movements.map((m) => [
          m.moved_at,
          m.sku,
          m.item_name,
          m.movement_type,
          m.quantity,
          m.uom,
          m.source_godown_name,
          m.destination_godown_name,
          m.reference_type,
          m.reference_id,
        ])
      );
    } else if (activeReport === 'ledger_statement' && ledgerStatement) {
      exportToCsv(
        `ledger_statement_${ledgerStatement.ledger.ledgerName.replace(/\s+/g, '_')}_${dateStamp}.csv`,
        ['Date', 'Voucher Type', 'Voucher No', 'Reference', 'Narration', 'Debit (INR)', 'Credit (INR)', 'Running Balance', 'Dr/Cr', 'Tally Sync Status'],
        ledgerStatement.entries.map((e) => [
          e.voucherDate,
          e.voucherType,
          e.voucherNumber,
          e.referenceNumber,
          e.narration,
          e.debit,
          e.credit,
          e.balanceAmount,
          e.balanceType,
          e.tallySyncStatus,
        ])
      );
    }
  };

  const canExport =
    (activeReport === 'stock_summary' && Boolean(stockSummary?.items.length)) ||
    (activeReport === 'low_stock' && filteredLowStockItems.length > 0) ||
    (activeReport === 'stock_movements' && Boolean(movementLedger?.movements.length)) ||
    (activeReport === 'ledger_statement' && Boolean(ledgerStatement?.entries.length));

  return (
    <section id="reports" className="py-12 lg:py-16 bg-white border-b border-border-subtle">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-emerald-deep font-bold bg-emerald-tint px-2.5 py-1 rounded-full border border-emerald/25">
              Live SQLite Reporting
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-charcoal-deep tracking-tight mt-2">
              Inventory &amp; Party Ledger Reports
            </h2>
            <p className="text-xs sm:text-sm text-charcoal-muted mt-1">
              Real-time stock valuation, reorder alerts, movement audit trails, and Dr/Cr party
              statements computed directly from database records.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start">
            <CsvExportButton
              onClick={handleExportActiveReport}
              disabled={!canExport}
              label="Export CSV"
            />
            <button
              type="button"
              onClick={() => void refreshActiveReport()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-charcoal-deep border border-slate-200"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh Report
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-border-subtle pb-3">
          {[
            { id: 'stock_summary' as const, label: 'Current Stock Summary', icon: BarChart3 },
            { id: 'low_stock' as const, label: 'Low Stock / Reorder Report', icon: AlertTriangle },
            { id: 'stock_movements' as const, label: 'Stock Movement Ledger', icon: History },
            { id: 'ledger_statement' as const, label: 'Party / Ledger Statement', icon: BookText },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveReport(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  activeReport === tab.id
                    ? 'bg-charcoal-deep text-white shadow-sm'
                    : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {error && (
          <ErrorAlert
            title="Report Query Failed"
            message={error}
            onRetry={() => void refreshActiveReport()}
          />
        )}

        {/* REPORT 1: CURRENT STOCK SUMMARY */}
        {activeReport === 'stock_summary' && (
          <div className="space-y-4">
            {loading && !stockSummary ? (
              <KpiSkeleton count={4} />
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 font-mono-numbers">
                <div className="p-4 rounded-xl bg-[#FAF9F6] border border-border-subtle">
                  <span className="text-[10px] font-mono uppercase text-charcoal-muted">Active SKUs</span>
                  <div className="text-xl font-extrabold font-mono text-charcoal-deep mt-1">
                    {stockSummary?.summary.totalItems ?? 0}
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-[#FAF9F6] border border-border-subtle">
                  <span className="text-[10px] font-mono uppercase text-charcoal-muted">Total Units</span>
                  <div className="text-xl font-extrabold font-mono text-charcoal-deep mt-1">
                    {stockSummary?.summary.totalUnits ?? 0}
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-[#FAF9F6] border border-border-subtle">
                  <span className="text-[10px] font-mono uppercase text-charcoal-muted">Stock Valuation</span>
                  <div className="text-xl font-extrabold font-mono text-emerald-deep mt-1">
                    {formatINR(stockSummary?.summary.totalStockValue ?? 0)}
                  </div>
                </div>
                <div className="p-4 rounded-xl bg-[#FAF9F6] border border-border-subtle">
                  <span className="text-[10px] font-mono uppercase text-charcoal-muted">Low Stock SKUs</span>
                  <div className="text-xl font-extrabold font-mono text-amber-deep mt-1">
                    {stockSummary?.summary.lowStockCount ?? 0}
                  </div>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search by SKU, item name, or HSN..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                />
              </div>

              {summaryCategories.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  {summaryCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                        categoryFilter === cat
                          ? 'bg-emerald text-white'
                          : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-border-subtle overflow-hidden bg-white">
              {loading && !stockSummary ? (
                <TableSkeleton rows={5} columns={7} label="Loading stock summary..." />
              ) : !stockSummary || stockSummary.items.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    compact
                    icon={<BarChart3 className="w-5 h-5" />}
                    title="No Stock Summary Records"
                    description="No inventory items match the current search/filter criteria. Add items in Masters or post a Purchase voucher."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 font-mono text-[10px] uppercase text-charcoal-muted border-b border-border-subtle">
                      <tr>
                        <th className="px-4 py-3">SKU &amp; Item</th>
                        <th className="px-4 py-3">Godown</th>
                        <th className="px-4 py-3 text-right">Opening</th>
                        <th className="px-4 py-3 text-right">In / Out</th>
                        <th className="px-4 py-3 text-right">Closing</th>
                        <th className="px-4 py-3 text-center">Health</th>
                        <th className="px-4 py-3 text-right">Stock Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono text-[11px] font-mono-numbers">
                      {stockSummary.items.map((row) => (
                        <tr key={row.id} className={row.isLowStock ? 'bg-amber-tint/40' : 'hover:bg-slate-50/70'}>
                          <td className="px-4 py-3">
                            <div className="font-sans font-bold text-charcoal-deep">{row.itemName}</div>
                            <span className="text-[10px] text-emerald-deep">
                              {row.sku} {row.hsnSac ? `• HSN ${row.hsnSac}` : ''}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-sans">{row.godownName || '—'}</td>
                          <td className="px-4 py-3 text-right">{row.openingStock}</td>
                          <td className="px-4 py-3 text-right">
                            +{row.totalIn} / -{row.totalOut}
                          </td>
                          <td className="px-4 py-3 text-right font-bold">
                            {row.currentStock} {row.uom}
                            <span className="block text-[10px] font-normal text-charcoal-light">
                              ROP {row.reorderLevel}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-center">
                            <StatusBadge
                              variant={row.currentStock <= 0 ? 'danger' : row.isLowStock ? 'warning' : 'success'}
                              label={row.currentStock <= 0 ? 'Out' : row.isLowStock ? 'Low Stock' : 'Healthy'}
                            />
                          </td>
                          <td className="px-4 py-3 text-right font-bold">{formatINR(row.stockValue)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* REPORT 2: LOW STOCK / REORDER REPORT */}
        {activeReport === 'low_stock' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search SKU or product name..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(['ALL', 'OUT_OF_STOCK', 'CRITICAL', 'REORDER'] as const).map((sev) => (
                  <button
                    key={sev}
                    type="button"
                    onClick={() => setSeverityFilter(sev)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold ${
                      severityFilter === sev
                        ? 'bg-charcoal-deep text-white'
                        : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                    }`}
                  >
                    {sev}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-border-subtle overflow-hidden bg-white">
              {loading && !lowStock ? (
                <TableSkeleton rows={4} columns={7} label="Loading low-stock reorder report..." />
              ) : filteredLowStockItems.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    compact
                    icon={<AlertTriangle className="w-5 h-5" />}
                    title="No Low-Stock SKUs Flagged"
                    description="All matching SKUs are currently above their configured reorder thresholds."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 font-mono text-[10px] uppercase text-charcoal-muted border-b border-border-subtle">
                      <tr>
                        <th className="px-4 py-3">SKU &amp; Item</th>
                        <th className="px-4 py-3 text-right">On Hand</th>
                        <th className="px-4 py-3 text-right">Reorder Lvl</th>
                        <th className="px-4 py-3 text-right">Shortfall</th>
                        <th className="px-4 py-3 text-center">Severity</th>
                        <th className="px-4 py-3 text-right">Suggested Order</th>
                        <th className="px-4 py-3 text-right">Est. Cost</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono text-[11px] font-mono-numbers">
                      {filteredLowStockItems.map((row) => (
                        <tr key={row.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="px-4 py-3">
                            <div className="font-sans font-bold text-charcoal-deep">{row.itemName}</div>
                            <span className="text-[10px] text-emerald-deep">{row.sku}</span>
                          </td>
                          <td className="px-4 py-3 text-right font-bold">
                            {row.currentStock} {row.uom}
                          </td>
                          <td className="px-4 py-3 text-right">{row.reorderLevel}</td>
                          <td className="px-4 py-3 text-right text-rose-600 font-bold">{row.shortfall}</td>
                          <td className="px-4 py-3 text-center">
                            <StatusBadge
                              variant={row.severity === 'REORDER' ? 'warning' : 'danger'}
                              label={row.severity}
                            />
                          </td>
                          <td className="px-4 py-3 text-right font-bold text-emerald-deep">
                            +{row.suggestedOrderQty} {row.uom}
                          </td>
                          <td className="px-4 py-3 text-right font-bold">
                            {formatINR(row.estimatedOrderValue)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* REPORT 3: STOCK MOVEMENT LEDGER */}
        {activeReport === 'stock_movements' && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 items-center justify-between">
              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Filter by exact SKU..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {(['ALL', 'IN', 'OUT', 'TRANSFER', 'ADJUSTMENT'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setMovementTypeFilter(m)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono font-bold transition-colors ${
                      movementTypeFilter === m
                        ? 'bg-emerald text-white shadow-sm'
                        : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-border-subtle overflow-hidden bg-white">
              {loading && !movementLedger ? (
                <TableSkeleton rows={5} columns={6} label="Loading stock movement ledger..." />
              ) : !movementLedger || movementLedger.movements.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    compact
                    icon={<History className="w-5 h-5" />}
                    title="No Stock Movements Found"
                    description="Post a Sales, Purchase, or Stock Journal voucher to record immutable inventory movements."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 font-mono text-[10px] uppercase text-charcoal-muted border-b border-border-subtle">
                      <tr>
                        <th className="px-4 py-3">Timestamp</th>
                        <th className="px-4 py-3">SKU &amp; Item</th>
                        <th className="px-4 py-3">Type</th>
                        <th className="px-4 py-3 text-right">Qty</th>
                        <th className="px-4 py-3">Godown Route</th>
                        <th className="px-4 py-3">Reference</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono text-[11px] font-mono-numbers">
                      {movementLedger.movements.map((m) => (
                        <tr key={m.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="px-4 py-3 text-charcoal-muted whitespace-nowrap">
                            {new Date(m.moved_at).toLocaleString('en-IN')}
                          </td>
                          <td className="px-4 py-3">
                            <span className="font-bold text-charcoal-deep font-sans">{m.item_name}</span>
                            <span className="block text-[10px] text-emerald-deep">{m.sku}</span>
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge
                              variant={
                                m.movement_type === 'IN'
                                  ? 'success'
                                  : m.movement_type === 'OUT'
                                  ? 'danger'
                                  : 'info'
                              }
                              label={m.movement_type}
                            />
                          </td>
                          <td className="px-4 py-3 text-right font-bold">
                            {m.quantity} {m.uom}
                          </td>
                          <td className="px-4 py-3 font-sans">
                            {m.source_godown_name || '—'} → {m.destination_godown_name || '—'}
                          </td>
                          <td className="px-4 py-3">
                            {m.reference_type} {m.reference_id ? `#${m.reference_id}` : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* REPORT 4: PARTY / LEDGER STATEMENT */}
        {activeReport === 'ledger_statement' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-bold text-charcoal-deep">Select Ledger:</label>
              <select
                value={selectedLedgerId}
                onChange={(e) => setSelectedLedgerId(Number(e.target.value))}
                className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs min-w-[260px]"
              >
                {ledgers.length === 0 && <option value={0}>No ledgers available</option>}
                {ledgers.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.ledger_name} ({l.ledger_group})
                  </option>
                ))}
              </select>
            </div>

            {loading && !ledgerStatement ? (
              <div className="space-y-4">
                <KpiSkeleton count={4} />
                <TableSkeleton rows={4} columns={5} label="Loading party ledger statement..." />
              </div>
            ) : !ledgerStatement ? (
              <EmptyState
                compact
                icon={<BookText className="w-5 h-5" />}
                title="No Ledger Selected"
                description="Create or select a ledger account to view chronological Dr/Cr voucher transactions."
              />
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 font-mono-numbers">
                  <div className="p-4 rounded-xl bg-[#FAF9F6] border border-border-subtle">
                    <span className="text-[10px] font-mono uppercase text-charcoal-muted">Opening Balance</span>
                    <div className="text-lg font-extrabold font-mono text-charcoal-deep mt-1">
                      {formatINR(ledgerStatement.summary.openingBalance)}{' '}
                      {ledgerStatement.summary.openingBalanceType}
                    </div>
                  </div>
                  <div className="p-4 rounded-xl bg-[#FAF9F6] border border-border-subtle">
                    <span className="text-[10px] font-mono uppercase text-charcoal-muted">Total Debit</span>
                    <div className="text-lg font-extrabold font-mono text-charcoal-deep mt-1">
                      {formatINR(ledgerStatement.summary.totalDebit)}
                    </div>
                  </div>
                  <div className="p-4 rounded-xl bg-[#FAF9F6] border border-border-subtle">
                    <span className="text-[10px] font-mono uppercase text-charcoal-muted">Total Credit</span>
                    <div className="text-lg font-extrabold font-mono text-charcoal-deep mt-1">
                      {formatINR(ledgerStatement.summary.totalCredit)}
                    </div>
                  </div>
                  <div className="p-4 rounded-xl bg-[#FAF9F6] border border-border-subtle">
                    <span className="text-[10px] font-mono uppercase text-charcoal-muted">Closing Balance</span>
                    <div className="text-lg font-extrabold font-mono text-emerald-deep mt-1">
                      {formatINR(ledgerStatement.summary.closingBalance)}{' '}
                      {ledgerStatement.summary.closingBalanceType}
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-border-subtle overflow-hidden bg-white">
                  {ledgerStatement.entries.length === 0 ? (
                    <div className="p-4">
                      <EmptyState
                        compact
                        icon={<BookText className="w-5 h-5" />}
                        title="No Posted Entries"
                        description={`No vouchers have been posted against ${ledgerStatement.ledger.ledgerName} yet.`}
                      />
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 bg-slate-50 font-mono text-[10px] uppercase text-charcoal-muted border-b border-border-subtle">
                          <tr>
                            <th className="px-4 py-3">Date</th>
                            <th className="px-4 py-3">Voucher Type / No</th>
                            <th className="px-4 py-3 text-right">Debit (₹)</th>
                            <th className="px-4 py-3 text-right">Credit (₹)</th>
                            <th className="px-4 py-3 text-right">Running Balance</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono text-[11px] font-mono-numbers">
                          {ledgerStatement.entries.map((e) => (
                            <tr key={e.voucherId} className="hover:bg-slate-50/70 transition-colors">
                              <td className="px-4 py-3 whitespace-nowrap">{e.voucherDate}</td>
                              <td className="px-4 py-3">
                                <span className="font-bold text-charcoal-deep">{e.voucherNumber}</span>
                                <span className="block text-[10px] text-emerald-deep">
                                  {e.voucherType}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-right">
                                {e.debit > 0 ? formatINR(e.debit) : '—'}
                              </td>
                              <td className="px-4 py-3 text-right">
                                {e.credit > 0 ? formatINR(e.credit) : '—'}
                              </td>
                              <td className="px-4 py-3 text-right font-bold">
                                {formatINR(e.balanceAmount)} {e.balanceType}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
