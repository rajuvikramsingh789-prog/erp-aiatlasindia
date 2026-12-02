import React, { useState } from 'react';
import { Bot, FileText, Package, Sparkles, Building, Server, RefreshCw, Settings, ArrowRightLeft } from 'lucide-react';
import { TallyCopilot } from './TallyCopilot';
import { InvoiceOcrTally } from './InvoiceOcrTally';
import { InventoryPredictor } from './InventoryPredictor';
import { TallySyncPanel } from '../erp/TallySyncPanel';
import { AiVoucherDraftPanel } from '../erp/AiVoucherDraftPanel';
import {
  checkTallyConnectorStatus,
  saveCompanyProfile,
  type BackendHealth,
  type TallyStatusResponse,
} from '../../utils/api';
import { isLocalBrowserHost } from '../../config/env';

interface InteractiveSandboxProps {
  backendHealth?: BackendHealth | null;
  onRefreshHealth?: () => Promise<void>;
}

export const InteractiveSandbox: React.FC<InteractiveSandboxProps> = ({
  backendHealth,
  onRefreshHealth,
}) => {
  const [activeTab, setActiveTab] = useState<'copilot' | 'ocr' | 'inventory' | 'sync' | 'ai_draft'>(
    'copilot'
  );
  const [tallyStatus, setTallyStatus] = useState<TallyStatusResponse | null>(null);
  const [checkingTally, setCheckingTally] = useState(false);
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [companyForm, setCompanyForm] = useState({
    companyName: backendHealth?.company?.companyName || '',
    gstin: backendHealth?.company?.gstin || '',
    stateName: backendHealth?.company?.stateName || '',
    bankName: '',
    bankAccountNo: '',
    bankIfsc: '',
    upiId: '',
  });
  const [companySaveError, setCompanySaveError] = useState<string | null>(null);
  const [savingCompany, setSavingCompany] = useState(false);

  const handleProbeTally = async () => {
    setCheckingTally(true);
    try {
      const status = await checkTallyConnectorStatus();
      setTallyStatus(status);
    } catch (err) {
      setTallyStatus({
        connected: false,
        endpoint: backendHealth?.tallyEndpoint || 'http://127.0.0.1:9000',
        companies: [],
        error: err instanceof Error ? err.message : 'Backend unreachable',
      });
    } finally {
      setCheckingTally(false);
    }
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCompany(true);
    setCompanySaveError(null);
    try {
      await saveCompanyProfile(companyForm);
      if (onRefreshHealth) {
        await onRefreshHealth();
      }
      setCompanyModalOpen(false);
    } catch (err) {
      setCompanySaveError(err instanceof Error ? err.message : 'Failed to save company profile');
    } finally {
      setSavingCompany(false);
    }
  };

  const activeCompanyName = backendHealth?.company?.companyName || 'No Company Configured';
  const activeGstin = backendHealth?.company?.gstin || 'GSTIN not set';
  const isLocalHost = isLocalBrowserHost();

  return (
    <section id="sandbox" className="py-12 lg:py-16 bg-[#F8F7F4] border-y border-border-subtle">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-10">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-tint text-emerald-deep text-xs font-semibold border border-emerald/20 mb-3 shadow-sm">
            <Sparkles className="w-3.5 h-3.5 text-amber" />
            <span className="font-mono uppercase text-[11px] tracking-wider">Live ERP Operations</span>
          </div>
          <h2 className="text-2xl sm:text-3xl md:text-4xl font-extrabold text-charcoal-deep tracking-tight">
            Interactive AI + Tally / ERP Workspace
          </h2>
          <p className="text-sm sm:text-base text-charcoal-muted mt-2.5">
            Query synced Tally ledgers, convert GST invoices into TallyPrime XML vouchers, and monitor
            real SKU inventory levels.
          </p>

          <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-border-subtle text-xs text-charcoal-deep shadow-sm">
            <Building className="w-3.5 h-3.5 text-emerald" />
            <span className="font-medium">Active Company:</span>
            <span className="font-bold font-mono text-emerald-deep">{activeCompanyName}</span>
            <span className="text-slate-300 hidden sm:inline">|</span>
            <span className="font-mono text-slate-500">
              {backendHealth?.counts ? `${backendHealth.counts.skuCount} SKUs • ${activeGstin}` : 'Backend Offline'}
            </span>
            {backendHealth && (
              <>
                <span className="text-slate-300 hidden sm:inline">|</span>
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-deep font-semibold bg-emerald-tint px-2 py-0.5 rounded">
                  <Server className="w-3 h-3" />
                  {backendHealth.database}
                </span>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setCompanyForm((prev) => ({
                  ...prev,
                  companyName: backendHealth?.company?.companyName || prev.companyName,
                  gstin: backendHealth?.company?.gstin || prev.gstin,
                  stateName: backendHealth?.company?.stateName || prev.stateName,
                }));
                setCompanyModalOpen(true);
              }}
              className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-charcoal-deep font-mono text-[11px] transition-colors"
            >
              <Settings className="w-3 h-3" />
              Configure
            </button>
            <button
              type="button"
              onClick={handleProbeTally}
              disabled={checkingTally}
              title={
                isLocalHost
                  ? 'Probe TallyPrime XML Server on http://127.0.0.1:9000'
                  : 'Cloud servers cannot reach your PC localhost:9000 directly — run tally-connector on Windows'
              }
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-tint hover:bg-emerald text-emerald-deep hover:text-white font-mono text-[11px] transition-colors"
            >
              <RefreshCw className={`w-3 h-3 ${checkingTally ? 'animate-spin' : ''}`} />
              {isLocalHost ? 'Test Tally Port 9000' : 'Check Server Tally Bridge'}
            </button>
          </div>

          {tallyStatus && (
            <div
              className={`mt-2 inline-flex items-center gap-2 px-3 py-1 rounded-lg text-[11px] font-mono ${
                tallyStatus.connected
                  ? 'bg-emerald-tint text-emerald-deep border border-emerald/20'
                  : 'bg-amber-tint text-amber-deep border border-amber/20'
              }`}
            >
              <span>
                Tally XML ({tallyStatus.endpoint}):{' '}
                {tallyStatus.connected
                  ? `Connected (${tallyStatus.companies.join(', ') || 'Ready'})`
                  : isLocalHost
                  ? `Offline (${tallyStatus.error || 'Not listening on Port 9000'})`
                  : 'Not directly reachable from cloud — run tally-connector --watch on your Windows Tally PC'}
              </span>
            </div>
          )}
        </div>

        <div className="flex justify-center mb-8">
          <div className="bg-white p-1.5 rounded-2xl border border-border-subtle shadow-sm flex flex-col sm:flex-row gap-1 w-full sm:w-auto">
            <button
              onClick={() => setActiveTab('copilot')}
              className={`flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-xs sm:text-sm font-bold transition-all duration-200 ${
                activeTab === 'copilot'
                  ? 'bg-emerald text-white shadow-md shadow-emerald/20'
                  : 'text-charcoal-muted hover:text-charcoal-deep hover:bg-slate-50'
              }`}
            >
              <Bot className="w-4 h-4" />
              <span>1. Tally Copilot (&quot;Ask Your Books&quot;)</span>
            </button>

            <button
              onClick={() => setActiveTab('ocr')}
              className={`flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-xs sm:text-sm font-bold transition-all duration-200 ${
                activeTab === 'ocr'
                  ? 'bg-emerald text-white shadow-md shadow-emerald/20'
                  : 'text-charcoal-muted hover:text-charcoal-deep hover:bg-slate-50'
              }`}
            >
              <FileText className="w-4 h-4" />
              <span>2. Invoice to Tally Voucher XML</span>
            </button>

            <button
              onClick={() => setActiveTab('inventory')}
              className={`flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-xs sm:text-sm font-bold transition-all duration-200 ${
                activeTab === 'inventory'
                  ? 'bg-emerald text-white shadow-md shadow-emerald/20'
                  : 'text-charcoal-muted hover:text-charcoal-deep hover:bg-slate-50'
              }`}
            >
              <Package className="w-4 h-4" />
              <span>3. AI Inventory &amp; Reorder Predictor</span>
            </button>

            <button
              onClick={() => setActiveTab('sync')}
              className={`flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-xs sm:text-sm font-bold transition-all duration-200 ${
                activeTab === 'sync'
                  ? 'bg-emerald text-white shadow-md shadow-emerald/20'
                  : 'text-charcoal-muted hover:text-charcoal-deep hover:bg-slate-50'
              }`}
            >
              <ArrowRightLeft className="w-4 h-4" />
              <span>4. Tally Sync &amp; GUID Audit</span>
            </button>

            <button
              onClick={() => setActiveTab('ai_draft')}
              className={`flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-xs sm:text-sm font-bold transition-all duration-200 ${
                activeTab === 'ai_draft'
                  ? 'bg-emerald text-white shadow-md shadow-emerald/20'
                  : 'text-charcoal-muted hover:text-charcoal-deep hover:bg-slate-50'
              }`}
            >
              <Sparkles className="w-4 h-4" />
              <span>5. AI Voucher Drafts</span>
            </button>
          </div>
        </div>

        <div className="transition-opacity duration-300">
          {activeTab === 'copilot' && <TallyCopilot backendHealth={backendHealth} />}
          {activeTab === 'ocr' && <InvoiceOcrTally backendHealth={backendHealth} />}
          {activeTab === 'inventory' && (
            <InventoryPredictor backendHealth={backendHealth} onRefreshHealth={onRefreshHealth} />
          )}
          {activeTab === 'sync' && <TallySyncPanel />}
          {activeTab === 'ai_draft' && <AiVoucherDraftPanel onConfirmed={onRefreshHealth} />}
        </div>
      </div>

      {companyModalOpen && (
        <div className="fixed inset-0 z-50 bg-charcoal-deep/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
              <h3 className="font-bold text-base text-charcoal-deep">Configure Company Profile</h3>
              <button
                onClick={() => setCompanyModalOpen(false)}
                className="text-slate-400 hover:text-charcoal-deep font-bold text-sm px-2 py-1"
              >
                ✕
              </button>
            </div>
            {companySaveError && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                {companySaveError}
              </div>
            )}
            <form onSubmit={handleSaveCompany} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-charcoal-deep block mb-1">Registered Company Name *</label>
                <input
                  type="text"
                  required
                  value={companyForm.companyName}
                  onChange={(e) => setCompanyForm({ ...companyForm, companyName: e.target.value })}
                  placeholder="Exact Tally company name"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold text-charcoal-deep block mb-1">GSTIN</label>
                  <input
                    type="text"
                    value={companyForm.gstin}
                    onChange={(e) => setCompanyForm({ ...companyForm, gstin: e.target.value })}
                    placeholder="15-char GSTIN"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-charcoal-deep block mb-1">State</label>
                  <input
                    type="text"
                    value={companyForm.stateName}
                    onChange={(e) => setCompanyForm({ ...companyForm, stateName: e.target.value })}
                    placeholder="e.g. Maharashtra (27)"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold text-charcoal-deep block mb-1">Bank Name</label>
                  <input
                    type="text"
                    value={companyForm.bankName}
                    onChange={(e) => setCompanyForm({ ...companyForm, bankName: e.target.value })}
                    placeholder="Optional (for reminders)"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200"
                  />
                </div>
                <div>
                  <label className="font-semibold text-charcoal-deep block mb-1">Account No</label>
                  <input
                    type="text"
                    value={companyForm.bankAccountNo}
                    onChange={(e) => setCompanyForm({ ...companyForm, bankAccountNo: e.target.value })}
                    placeholder="Optional"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-semibold text-charcoal-deep block mb-1">IFSC Code</label>
                  <input
                    type="text"
                    value={companyForm.bankIfsc}
                    onChange={(e) => setCompanyForm({ ...companyForm, bankIfsc: e.target.value })}
                    placeholder="Optional"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="font-semibold text-charcoal-deep block mb-1">UPI ID</label>
                  <input
                    type="text"
                    value={companyForm.upiId}
                    onChange={(e) => setCompanyForm({ ...companyForm, upiId: e.target.value })}
                    placeholder="Optional"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 font-mono"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCompanyModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-slate-100 text-charcoal-deep font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCompany}
                  className="px-4 py-2 rounded-lg bg-emerald text-white font-bold hover:bg-emerald-deep"
                >
                  {savingCompany ? 'Saving...' : 'Save Company Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
