import React, { useState } from 'react';
import { BookOpen, Building2, Package, RefreshCw, Warehouse } from 'lucide-react';
import { ErrorAlert } from '../common/ErpUi';
import { CompaniesTab } from './masters/CompaniesTab';
import { GodownsTab } from './masters/GodownsTab';
import { ItemsTab } from './masters/ItemsTab';
import { LedgersTab } from './masters/LedgersTab';
import { useMastersData } from './masters/useMastersData';

interface MastersConsoleProps {
  onDataChanged?: () => Promise<void>;
}

export const MastersConsole: React.FC<MastersConsoleProps> = ({ onDataChanged }) => {
  const [tab, setTab] = useState<'companies' | 'ledgers' | 'items' | 'godowns'>('companies');
  const {
    loading,
    error,
    companies,
    activeCompany,
    ledgers,
    ledgerGroupFilter,
    setLedgerGroupFilter,
    items,
    godowns,
    loadAll,
    saveCompany,
    activateCompany,
    saveLedger,
    removeLedger,
    saveItem,
    removeItem,
    saveGodown,
    removeGodown,
  } = useMastersData(onDataChanged);

  return (
    <section id="masters" className="py-12 lg:py-16 bg-white border-b border-border-subtle">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <span className="text-[11px] font-mono uppercase tracking-wider text-emerald-deep font-bold bg-emerald-tint px-2.5 py-1 rounded-full border border-emerald/20">
              Relational Master Data
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-charcoal-deep tracking-tight mt-2">
              ERP Master Management
            </h2>
            <p className="text-xs sm:text-sm text-charcoal-muted mt-1">
              Manage Companies, Chart of Accounts Ledgers, Inventory Items, and Godowns directly in
              SQLite.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-charcoal-deep"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh Masters
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-border-subtle pb-3">
          {[
            { id: 'companies' as const, label: `Companies (${companies.length})`, icon: Building2 },
            { id: 'ledgers' as const, label: `Ledgers (${ledgers.length})`, icon: BookOpen },
            { id: 'items' as const, label: `Inventory Items (${items.length})`, icon: Package },
            { id: 'godowns' as const, label: `Godowns (${godowns.length})`, icon: Warehouse },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
                  tab === item.id
                    ? 'bg-emerald text-white shadow-sm'
                    : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {error && (
          <ErrorAlert
            title="Failed to Load / Save Masters"
            message={error}
            onRetry={() => void loadAll()}
          />
        )}

        {tab === 'companies' && (
          <CompaniesTab
            loading={loading}
            companies={companies}
            onSaveCompany={saveCompany}
            onActivateCompany={activateCompany}
          />
        )}

        {tab === 'ledgers' && (
          <LedgersTab
            loading={loading}
            activeCompany={activeCompany}
            ledgers={ledgers}
            ledgerGroupFilter={ledgerGroupFilter}
            onFilterChange={setLedgerGroupFilter}
            onSaveLedger={saveLedger}
            onDeleteLedger={removeLedger}
          />
        )}

        {tab === 'items' && (
          <ItemsTab
            loading={loading}
            activeCompany={activeCompany}
            items={items}
            godowns={godowns}
            onSaveItem={saveItem}
            onDeleteItem={removeItem}
          />
        )}

        {tab === 'godowns' && (
          <GodownsTab
            loading={loading}
            activeCompany={activeCompany}
            godowns={godowns}
            onSaveGodown={saveGodown}
            onDeleteGodown={removeGodown}
          />
        )}
      </div>
    </section>
  );
};
