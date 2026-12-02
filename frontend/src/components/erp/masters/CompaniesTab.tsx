import React, { useState } from 'react';
import { Building2, CheckCircle2, Edit3, Plus, X } from 'lucide-react';
import type { CompanyMaster } from '../../../types/erp';
import { EmptyState, StatusBadge, TableSkeleton } from '../../common/ErpUi';
import { INITIAL_COMPANY_FORM, type CompanyFormState } from './useMastersData';

interface CompaniesTabProps {
  loading: boolean;
  companies: CompanyMaster[];
  onSaveCompany: (form: CompanyFormState) => Promise<boolean>;
  onActivateCompany: (companyId: number) => Promise<boolean>;
}

export const CompaniesTab: React.FC<CompaniesTabProps> = ({
  loading,
  companies,
  onSaveCompany,
  onActivateCompany,
}) => {
  const [form, setForm] = useState<CompanyFormState>(INITIAL_COMPANY_FORM);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSaveCompany(form);
    if (ok) {
      setForm(INITIAL_COMPANY_FORM);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <form
        onSubmit={handleSubmit}
        className="lg:col-span-5 p-5 rounded-2xl bg-[#FAF9F6] border border-border-subtle space-y-3 text-xs self-start"
      >
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-sm text-charcoal-deep">
            {form.id ? 'Edit Company Profile' : 'Register Company'}
          </h3>
          {form.id && (
            <button
              type="button"
              onClick={() => setForm(INITIAL_COMPANY_FORM)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-charcoal-muted hover:text-charcoal-deep"
            >
              <X className="w-3.5 h-3.5" /> Cancel
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="font-semibold block mb-1">Company Code</label>
            <input
              type="text"
              placeholder="Auto-slug if blank"
              value={form.companyCode}
              onChange={(e) => setForm({ ...form, companyCode: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono"
            />
          </div>
          <div>
            <label className="font-semibold block mb-1">GSTIN</label>
            <input
              type="text"
              placeholder="15-char GSTIN"
              value={form.gstin}
              onChange={(e) => setForm({ ...form, gstin: e.target.value })}
              className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono uppercase"
            />
          </div>
        </div>
        <div>
          <label className="font-semibold block mb-1">Registered Company Name *</label>
          <input
            type="text"
            required
            value={form.companyName}
            onChange={(e) => setForm({ ...form, companyName: e.target.value })}
            placeholder="Exact legal / Tally company name"
            className="w-full px-3 py-2 rounded-lg bg-white border border-slate-200"
          />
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
        <label className="flex items-center gap-2 pt-1 cursor-pointer">
          <input
            type="checkbox"
            checked={form.allowNegativeStock}
            onChange={(e) => setForm({ ...form, allowNegativeStock: e.target.checked })}
            className="rounded border-slate-300 text-emerald"
          />
          <span className="font-semibold text-charcoal-deep">
            Allow Negative Stock Policy (default: blocked)
          </span>
        </label>
        <button
          type="submit"
          className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald text-white font-bold hover:bg-emerald-deep shadow-sm"
        >
          <Plus className="w-4 h-4" />
          {form.id ? 'Update Company' : 'Save Company'}
        </button>
      </form>

      <div className="lg:col-span-7 rounded-2xl border border-border-subtle overflow-hidden bg-white">
        {loading && companies.length === 0 ? (
          <TableSkeleton rows={3} columns={4} label="Loading companies..." />
        ) : companies.length === 0 ? (
          <div className="p-4">
            <EmptyState
              compact
              icon={<Building2 className="w-5 h-5" />}
              title="No Companies Configured"
              description="Register your legal Indian company on the left or import company masters via Tally XML/JSON."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 font-mono text-[10px] uppercase text-charcoal-muted border-b border-border-subtle">
                <tr>
                  <th className="px-4 py-3">Company</th>
                  <th className="px-4 py-3">GSTIN</th>
                  <th className="px-4 py-3">Stock Policy</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {companies.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-bold text-charcoal-deep flex items-center gap-2">
                        <span>{c.name}</span>
                        {c.is_active === 1 && <StatusBadge variant="success" label="Active" />}
                      </div>
                      <span className="text-[10px] font-mono text-charcoal-muted">
                        {c.company_code} {c.state_name ? `• ${c.state_name}` : ''}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">{c.gstin || '—'}</td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        variant={c.allow_negative_stock === 1 ? 'warning' : 'neutral'}
                        label={c.allow_negative_stock === 1 ? 'Neg. Allowed' : 'Neg. Blocked'}
                      />
                    </td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          setForm({
                            id: c.id,
                            companyCode: c.company_code,
                            companyName: c.name,
                            gstin: c.gstin,
                            city: c.city,
                            stateName: c.state_name,
                            bankName: c.bank_name,
                            bankAccountNo: c.bank_account_no,
                            bankIfsc: c.bank_ifsc,
                            upiId: c.upi_id,
                            allowNegativeStock: c.allow_negative_stock === 1,
                          })
                        }
                        className="text-emerald-deep hover:underline font-semibold inline-flex items-center gap-1"
                      >
                        <Edit3 className="w-3 h-3" /> Edit
                      </button>
                      {c.is_active !== 1 && (
                        <button
                          type="button"
                          onClick={() => void onActivateCompany(c.id)}
                          className="text-amber-deep hover:underline font-semibold inline-flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Set Active
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
