import React, { useState } from 'react';
import { BookOpen, Edit3, Plus, Search, Trash2, X } from 'lucide-react';
import type { BalanceType, CompanyMaster, LedgerGroupType, LedgerMaster } from '../../../types/erp';
import { exportToCsv, formatINR } from '../../../utils/formatters';
import { CsvExportButton, EmptyState, StatusBadge, TableSkeleton } from '../../common/ErpUi';
import { INITIAL_LEDGER_FORM, type LedgerFormState } from './useMastersData';

const LEDGER_GROUPS: LedgerGroupType[] = [
  'Sundry Debtors',
  'Sundry Creditors',
  'Sales',
  'Purchase',
  'Tax/GST',
  'Cash/Bank',
];

interface LedgersTabProps {
  loading?: boolean;
  activeCompany: CompanyMaster | null;
  ledgers: LedgerMaster[];
  ledgerGroupFilter: string;
  onFilterChange: (group: string) => void;
  onSaveLedger: (form: LedgerFormState) => Promise<boolean>;
  onDeleteLedger: (id: number) => Promise<boolean>;
}

export const LedgersTab: React.FC<LedgersTabProps> = ({
  loading = false,
  activeCompany,
  ledgers,
  ledgerGroupFilter,
  onFilterChange,
  onSaveLedger,
  onDeleteLedger,
}) => {
  const [form, setForm] = useState<LedgerFormState>(INITIAL_LEDGER_FORM);
  const [searchTerm, setSearchTerm] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSaveLedger(form);
    if (ok) {
      setForm(INITIAL_LEDGER_FORM);
    }
  };

  const q = searchTerm.trim().toLowerCase();
  const visibleLedgers = q
    ? ledgers.filter(
        (l) =>
          l.ledger_name.toLowerCase().includes(q) ||
          (l.gstin || '').toLowerCase().includes(q) ||
          (l.state_name || '').toLowerCase().includes(q)
      )
    : ledgers;

  const handleExport = () => {
    exportToCsv(
      `ledgers_${new Date().toISOString().slice(0, 10)}.csv`,
      ['Ledger Name', 'Group', 'GSTIN', 'State', 'Opening Balance', 'Type', 'Current Balance', 'Overdue Amount', 'Days Overdue'],
      visibleLedgers.map((l) => [
        l.ledger_name,
        l.ledger_group,
        l.gstin,
        l.state_name,
        l.opening_balance,
        l.opening_balance_type,
        l.current_balance,
        l.overdue_amount,
        l.days_overdue,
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
            {form.id ? 'Edit Ledger' : 'Create Ledger'}
          </h3>
          {form.id && (
            <button
              type="button"
              onClick={() => setForm(INITIAL_LEDGER_FORM)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-charcoal-muted hover:text-charcoal-deep"
            >
              <X className="w-3.5 h-3.5" /> Cancel
            </button>
          )}
        </div>
        <div>
          <label className="font-semibold block mb-1">Ledger Name *</label>
          <input
            type="text"
            required
            value={form.ledgerName}
            onChange={(e) => setForm({ ...form, ledgerName: e.target.value })}
            placeholder="Exact Tally ledger name"
            className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="font-semibold block mb-1">Ledger Group *</label>
            <select
              value={form.ledgerGroup}
              onChange={(e) => setForm({ ...form, ledgerGroup: e.target.value as LedgerGroupType })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200"
            >
              {LEDGER_GROUPS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="font-semibold block mb-1">GSTIN</label>
            <input
              type="text"
              value={form.gstin}
              onChange={(e) => setForm({ ...form, gstin: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono uppercase"
            />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="font-semibold block mb-1">Opening Bal</label>
            <input
              type="number"
              step="0.01"
              value={form.openingBalance}
              onChange={(e) => setForm({ ...form, openingBalance: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">Dr/Cr</label>
            <select
              value={form.openingBalanceType}
              onChange={(e) => setForm({ ...form, openingBalanceType: e.target.value as BalanceType })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
            >
              <option value="Dr">Dr</option>
              <option value="Cr">Cr</option>
            </select>
          </div>
          <div>
            <label className="font-semibold block mb-1">Credit Limit</label>
            <input
              type="number"
              value={form.creditLimit}
              onChange={(e) => setForm({ ...form, creditLimit: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={!activeCompany}
          className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald text-white font-bold hover:bg-emerald-deep disabled:opacity-50 shadow-sm"
        >
          <Plus className="w-4 h-4" />
          {form.id ? 'Update Ledger' : 'Save Ledger'}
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
              placeholder="Search ledger name, GSTIN, state..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
            />
          </div>
          <CsvExportButton
            onClick={handleExport}
            disabled={visibleLedgers.length === 0}
            label={`Export CSV (${visibleLedgers.length})`}
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {['All', ...LEDGER_GROUPS].map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => onFilterChange(g)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                ledgerGroupFilter === g
                  ? 'bg-charcoal-deep text-white shadow-sm'
                  : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
              }`}
            >
              {g}
            </button>
          ))}
        </div>

        <div className="rounded-2xl border border-border-subtle overflow-hidden bg-white">
          {loading && ledgers.length === 0 ? (
            <TableSkeleton rows={5} columns={5} label="Loading ledgers..." />
          ) : visibleLedgers.length === 0 ? (
            <div className="p-4">
              <EmptyState
                compact
                icon={<BookOpen className="w-5 h-5" />}
                title="No Matching Ledgers"
                description={
                  q
                    ? `No ledgers match "${searchTerm}" under group ${ledgerGroupFilter}.`
                    : 'Create a ledger account on the left or import masters via Tally XML/CSV.'
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 font-mono text-[10px] uppercase text-charcoal-muted border-b border-border-subtle">
                  <tr>
                    <th className="px-4 py-3">Ledger Name</th>
                    <th className="px-4 py-3">Group</th>
                    <th className="px-4 py-3">GSTIN</th>
                    <th className="px-4 py-3 text-right">Current Balance</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono text-[11px] font-mono-numbers">
                  {visibleLedgers.map((l) => (
                    <tr key={l.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-4 py-3 font-sans">
                        <div className="font-bold text-charcoal-deep">{l.ledger_name}</div>
                        {l.overdue_amount > 0 && (
                          <span className="text-[10px] font-mono text-rose-600 font-semibold">
                            Overdue {formatINR(l.overdue_amount)} ({l.days_overdue}d)
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge variant="neutral" label={l.ledger_group} />
                      </td>
                      <td className="px-4 py-3 text-charcoal-muted">{l.gstin || '—'}</td>
                      <td className="px-4 py-3 text-right font-bold text-charcoal-deep">
                        {formatINR(l.current_balance)}
                      </td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            setForm({
                              id: l.id,
                              ledgerName: l.ledger_name,
                              ledgerGroup: l.ledger_group,
                              gstin: l.gstin,
                              stateName: l.state_name,
                              city: l.city,
                              contactPerson: l.contact_person,
                              phone: l.phone,
                              creditLimit: l.credit_limit,
                              openingBalance: l.opening_balance,
                              openingBalanceType: l.opening_balance_type,
                            })
                          }
                          className="text-emerald-deep hover:underline font-sans font-semibold inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteLedger(l.id)}
                          className="text-rose-600 hover:underline inline-flex items-center"
                          aria-label="Delete ledger"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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
