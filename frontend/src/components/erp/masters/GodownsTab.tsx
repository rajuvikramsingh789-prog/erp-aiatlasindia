import React, { useState } from 'react';
import { Edit3, Plus, Search, Trash2, Warehouse, X } from 'lucide-react';
import type { CompanyMaster, GodownMaster } from '../../../types/erp';
import { EmptyState, StatusBadge, TableSkeleton } from '../../common/ErpUi';
import { INITIAL_GODOWN_FORM, type GodownFormState } from './useMastersData';

interface GodownsTabProps {
  loading?: boolean;
  activeCompany: CompanyMaster | null;
  godowns: GodownMaster[];
  onSaveGodown: (form: GodownFormState) => Promise<boolean>;
  onDeleteGodown: (id: number) => Promise<boolean>;
}

export const GodownsTab: React.FC<GodownsTabProps> = ({
  loading = false,
  activeCompany,
  godowns,
  onSaveGodown,
  onDeleteGodown,
}) => {
  const [form, setForm] = useState<GodownFormState>(INITIAL_GODOWN_FORM);
  const [searchTerm, setSearchTerm] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSaveGodown(form);
    if (ok) {
      setForm(INITIAL_GODOWN_FORM);
    }
  };

  const q = searchTerm.trim().toLowerCase();
  const visibleGodowns = q
    ? godowns.filter(
        (g) =>
          g.name.toLowerCase().includes(q) ||
          g.godown_code.toLowerCase().includes(q) ||
          (g.city || '').toLowerCase().includes(q)
      )
    : godowns;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <form
        onSubmit={handleSubmit}
        className="lg:col-span-4 p-5 rounded-2xl bg-[#FAF9F6] border border-border-subtle space-y-3 text-xs self-start"
      >
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-sm text-charcoal-deep">
            {form.id ? 'Edit Godown' : 'Create Godown'}
          </h3>
          {form.id && (
            <button
              type="button"
              onClick={() => setForm(INITIAL_GODOWN_FORM)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-charcoal-muted hover:text-charcoal-deep"
            >
              <X className="w-3.5 h-3.5" /> Cancel
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="font-semibold block mb-1">Code</label>
            <input
              type="text"
              value={form.godownCode}
              onChange={(e) => setForm({ ...form, godownCode: e.target.value })}
              placeholder="Auto-slug"
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">Godown Name *</label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200"
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="font-semibold block mb-1">City</label>
            <input
              type="text"
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200"
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">State</label>
            <input
              type="text"
              value={form.stateName}
              onChange={(e) => setForm({ ...form, stateName: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200"
            />
          </div>
        </div>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={form.isPrimary}
            onChange={(e) => setForm({ ...form, isPrimary: e.target.checked })}
            className="rounded border-slate-300 text-emerald"
          />
          <span className="font-semibold">Primary Warehouse</span>
        </label>
        <button
          type="submit"
          disabled={!activeCompany}
          className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald text-white font-bold hover:bg-emerald-deep disabled:opacity-50 shadow-sm"
        >
          <Plus className="w-4 h-4" /> {form.id ? 'Update Godown' : 'Save Godown'}
        </button>
      </form>

      <div className="lg:col-span-8 space-y-3">
        <div className="relative max-w-xs">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search godown name, code, city..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
          />
        </div>

        <div className="rounded-2xl border border-border-subtle overflow-hidden bg-white">
          {loading && godowns.length === 0 ? (
            <TableSkeleton rows={3} columns={4} label="Loading godowns..." />
          ) : visibleGodowns.length === 0 ? (
            <div className="p-4">
              <EmptyState
                compact
                icon={<Warehouse className="w-5 h-5" />}
                title="No Godowns Found"
                description={
                  q
                    ? `No godowns match "${searchTerm}".`
                    : 'Define your warehouses on the left or import Godown masters from Tally XML.'
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 font-mono text-[10px] uppercase text-charcoal-muted border-b border-border-subtle">
                  <tr>
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Location</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleGodowns.map((g) => (
                    <tr key={g.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3 font-mono text-[11px]">{g.godown_code}</td>
                      <td className="px-4 py-3 font-bold text-charcoal-deep">
                        <span className="mr-2">{g.name}</span>
                        {g.is_primary === 1 && <StatusBadge variant="success" label="Primary" />}
                      </td>
                      <td className="px-4 py-3 text-charcoal-muted">
                        {[g.city, g.state_name].filter(Boolean).join(', ') || '—'}
                      </td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            setForm({
                              id: g.id,
                              godownCode: g.godown_code,
                              name: g.name,
                              city: g.city,
                              stateName: g.state_name,
                              address: g.address,
                              isPrimary: g.is_primary === 1,
                            })
                          }
                          className="text-emerald-deep hover:underline font-semibold inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteGodown(g.id)}
                          className="text-rose-600 hover:underline inline-flex items-center"
                          aria-label="Delete godown"
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
