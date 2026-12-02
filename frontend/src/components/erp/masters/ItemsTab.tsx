import React, { useState } from 'react';
import { Edit3, Package, Plus, Search, Trash2, X } from 'lucide-react';
import type { CompanyMaster, GodownMaster, InventoryItemMaster } from '../../../types/erp';
import { exportToCsv, formatINR } from '../../../utils/formatters';
import { CsvExportButton, EmptyState, StatusBadge, TableSkeleton } from '../../common/ErpUi';
import { INITIAL_ITEM_FORM, type ItemFormState } from './useMastersData';

interface ItemsTabProps {
  loading?: boolean;
  activeCompany: CompanyMaster | null;
  items: InventoryItemMaster[];
  godowns: GodownMaster[];
  onSaveItem: (form: ItemFormState) => Promise<boolean>;
  onDeleteItem: (id: number) => Promise<boolean>;
}

export const ItemsTab: React.FC<ItemsTabProps> = ({
  loading = false,
  activeCompany,
  items,
  godowns,
  onSaveItem,
  onDeleteItem,
}) => {
  const [form, setForm] = useState<ItemFormState>(INITIAL_ITEM_FORM);
  const [editingSku, setEditingSku] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSaveItem(form);
    if (ok) {
      setForm(INITIAL_ITEM_FORM);
      setEditingSku(null);
    }
  };

  const categories = Array.from(new Set(['All', ...items.map((i) => i.category).filter(Boolean)]));
  const q = searchTerm.trim().toLowerCase();
  const visibleItems = items.filter((item) => {
    if (categoryFilter !== 'All' && item.category !== categoryFilter) return false;
    if (!q) return true;
    return (
      item.sku.toLowerCase().includes(q) ||
      item.item_name.toLowerCase().includes(q) ||
      (item.hsn_sac || '').toLowerCase().includes(q)
    );
  });

  const handleExport = () => {
    exportToCsv(
      `inventory_items_${new Date().toISOString().slice(0, 10)}.csv`,
      ['SKU', 'Item Name', 'Category', 'HSN/SAC', 'UOM', 'GST %', 'Stock On Hand', 'Reorder Level', 'Unit Cost', 'Sell Price', 'Godown'],
      visibleItems.map((i) => [
        i.sku,
        i.item_name,
        i.category,
        i.hsn_sac,
        i.uom,
        i.tax_rate,
        i.current_stock,
        i.reorder_level,
        i.unit_cost,
        i.selling_price,
        i.godown_name,
      ])
    );
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <form
        onSubmit={handleSubmit}
        className="lg:col-span-4 p-5 rounded-2xl bg-[#FAF9F6] border border-border-subtle space-y-3 text-xs self-start"
      >
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-sm text-charcoal-deep">
            {editingSku ? `Update ${editingSku}` : 'Add / Update Inventory Item'}
          </h3>
          {editingSku && (
            <button
              type="button"
              onClick={() => {
                setForm(INITIAL_ITEM_FORM);
                setEditingSku(null);
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-charcoal-muted hover:text-charcoal-deep"
            >
              <X className="w-3.5 h-3.5" /> Cancel
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="font-semibold block mb-1">SKU *</label>
            <input
              type="text"
              required
              value={form.sku}
              onChange={(e) => setForm({ ...form, sku: e.target.value })}
              placeholder="SKU-001"
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono uppercase"
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">HSN / SAC</label>
            <input
              type="text"
              value={form.hsnSac}
              onChange={(e) => setForm({ ...form, hsnSac: e.target.value })}
              placeholder="8-digit HSN"
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
            />
          </div>
        </div>
        <div>
          <label className="font-semibold block mb-1">Item Name *</label>
          <input
            type="text"
            required
            value={form.itemName}
            onChange={(e) => setForm({ ...form, itemName: e.target.value })}
            className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200"
          />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="font-semibold block mb-1">UOM</label>
            <input
              type="text"
              value={form.uom}
              onChange={(e) => setForm({ ...form, uom: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono uppercase"
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">GST %</label>
            <input
              type="number"
              value={form.taxRate}
              onChange={(e) => setForm({ ...form, taxRate: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">Reorder Lvl</label>
            <input
              type="number"
              value={form.reorderLevel}
              onChange={(e) => setForm({ ...form, reorderLevel: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
            />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="font-semibold block mb-1">Unit Cost</label>
            <input
              type="number"
              step="0.01"
              value={form.unitCost}
              onChange={(e) => setForm({ ...form, unitCost: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">Sell Price</label>
            <input
              type="number"
              step="0.01"
              value={form.sellingPrice}
              onChange={(e) => setForm({ ...form, sellingPrice: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">Opening Qty</label>
            <input
              type="number"
              step="0.01"
              value={form.openingStock}
              onChange={(e) => setForm({ ...form, openingStock: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="font-semibold block mb-1">Godown</label>
            <select
              value={form.godownName}
              onChange={(e) => setForm({ ...form, godownName: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200"
            >
              <option value="">Unassigned</option>
              {godowns.map((g) => (
                <option key={g.id} value={g.name}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="font-semibold block mb-1">Category</label>
            <input
              type="text"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={!activeCompany}
          className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald text-white font-bold hover:bg-emerald-deep disabled:opacity-50 shadow-sm"
        >
          <Plus className="w-4 h-4" /> Save Inventory Item
        </button>
      </form>

      <div className="lg:col-span-8 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search SKU, item name, or HSN..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
            />
          </div>
          <CsvExportButton
            onClick={handleExport}
            disabled={visibleItems.length === 0}
            label={`Export CSV (${visibleItems.length})`}
          />
        </div>

        {categories.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {categories.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategoryFilter(c)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                  categoryFilter === c
                    ? 'bg-charcoal-deep text-white'
                    : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        )}

        <div className="rounded-2xl border border-border-subtle overflow-hidden bg-white">
          {loading && items.length === 0 ? (
            <TableSkeleton rows={5} columns={7} label="Loading inventory items..." />
          ) : visibleItems.length === 0 ? (
            <div className="p-4">
              <EmptyState
                compact
                icon={<Package className="w-5 h-5" />}
                title="No Inventory Items Found"
                description={
                  q
                    ? `No SKUs match "${searchTerm}".`
                    : 'Add an inventory item on the left or import via CSV/JSON/Tally XML.'
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 font-mono text-[10px] uppercase text-charcoal-muted border-b border-border-subtle">
                  <tr>
                    <th className="px-4 py-3">SKU &amp; Item</th>
                    <th className="px-4 py-3">HSN</th>
                    <th className="px-4 py-3 text-right">GST %</th>
                    <th className="px-4 py-3 text-right">Stock</th>
                    <th className="px-4 py-3 text-center">Status</th>
                    <th className="px-4 py-3 text-right">Cost</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono text-[11px] font-mono-numbers">
                  {visibleItems.map((item) => {
                    const isOut = item.current_stock <= 0;
                    const isLow = item.reorder_level > 0 && item.current_stock <= item.reorder_level;
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-4 py-3">
                          <div className="font-sans font-bold text-charcoal-deep">{item.item_name}</div>
                          <span className="text-[10px] text-emerald-deep">
                            {item.sku} {item.godown_name ? `• ${item.godown_name}` : ''}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-charcoal-muted">{item.hsn_sac || '—'}</td>
                        <td className="px-4 py-3 text-right">{item.tax_rate}%</td>
                        <td className="px-4 py-3 text-right font-bold">
                          {item.current_stock} {item.uom}
                          <span className="block text-[10px] font-normal text-charcoal-light">
                            ROP {item.reorder_level}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <StatusBadge
                            variant={isOut ? 'danger' : isLow ? 'warning' : 'success'}
                            label={isOut ? 'Out' : isLow ? 'Low Stock' : 'In Stock'}
                          />
                        </td>
                        <td className="px-4 py-3 text-right">{formatINR(item.unit_cost)}</td>
                        <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSku(item.sku);
                              setForm({
                                sku: item.sku,
                                itemName: item.item_name,
                                category: item.category,
                                hsnSac: item.hsn_sac,
                                uom: item.uom,
                                taxRate: item.tax_rate,
                                unitCost: item.unit_cost,
                                sellingPrice: item.selling_price,
                                reorderLevel: item.reorder_level,
                                safetyStock: item.safety_stock,
                                leadTimeDays: item.lead_time_days,
                                openingStock: item.opening_stock,
                                monthlyVelocity: item.monthly_velocity,
                                godownName: item.godown_name,
                                storageBin: item.storage_bin,
                              });
                            }}
                            className="text-emerald-deep hover:underline font-sans font-semibold inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3 h-3" /> Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteItem(item.id)}
                            className="text-rose-600 hover:underline inline-flex items-center"
                            aria-label="Delete inventory item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
