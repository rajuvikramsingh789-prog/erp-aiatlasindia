import React, { useCallback, useEffect, useState } from 'react';
import {
  X,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  History,
  RefreshCw,
  Search,
  CalendarCheck2,
} from 'lucide-react';
import {
  fetchAuditActivity,
  fetchSyncLogs,
  submitAuditBooking,
  type AiAuditLogEntry,
  type AuditBookingResponse,
  type TallySyncLogEntry,
} from '../../utils/api';
import { exportToCsv } from '../../utils/formatters';
import { CsvExportButton, EmptyState, ErrorAlert, StatusBadge, TableSkeleton } from './ErpUi';

export type AuditModalTab = 'trail' | 'book';

interface AuditModalProps {
  isOpen: boolean;
  initialTab?: AuditModalTab;
  onClose: () => void;
}

export const AuditModal: React.FC<AuditModalProps> = ({
  isOpen,
  initialTab = 'trail',
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<AuditModalTab>(initialTab);
  const [auditLogs, setAuditLogs] = useState<AiAuditLogEntry[]>([]);
  const [syncLogs, setSyncLogs] = useState<TallySyncLogEntry[]>([]);
  const [trailLoading, setTrailLoading] = useState(false);
  const [trailError, setTrailError] = useState<string | null>(null);
  const [moduleFilter, setModuleFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');

  const [bookingResult, setBookingResult] = useState<AuditBookingResponse | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [formData, setFormData] = useState({
    fullName: '',
    companyName: '',
    role: 'Financial Controller / CA',
    erpSystem: 'TallyPrime 4.x / 5.x',
    primaryGoal: 'Automate Invoice Entry to Tally Vouchers',
    phone: '',
    email: '',
  });

  const loadAuditTrail = useCallback(async () => {
    setTrailLoading(true);
    setTrailError(null);
    try {
      const [activityRes, syncRes] = await Promise.all([fetchAuditActivity(), fetchSyncLogs()]);
      setAuditLogs(activityRes);
      setSyncLogs(syncRes);
    } catch (err) {
      setTrailError(err instanceof Error ? err.message : 'Unable to load audit trail from backend API');
    } finally {
      setTrailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || activeTab !== 'trail') return;
    let mounted = true;
    Promise.all([fetchAuditActivity(), fetchSyncLogs()])
      .then(([activityRes, syncRes]) => {
        if (!mounted) return;
        setAuditLogs(activityRes);
        setSyncLogs(syncRes);
        setTrailError(null);
      })
      .catch((err) => {
        if (mounted) {
          setTrailError(err instanceof Error ? err.message : 'Unable to load audit trail from backend API');
        }
      })
      .finally(() => {
        if (mounted) setTrailLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [activeTab, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const result = await submitAuditBooking(formData);
      setBookingResult(result);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to submit audit request to backend API');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReset = () => {
    setBookingResult(null);
    setSubmitError(null);
    onClose();
  };

  const modules = Array.from(new Set(['ALL', ...auditLogs.map((l) => l.module).filter(Boolean)]));
  const normalizedSearch = searchTerm.trim().toLowerCase();
  const filteredAuditLogs = auditLogs.filter((log) => {
    if (moduleFilter !== 'ALL' && log.module !== moduleFilter) return false;
    if (!normalizedSearch) return true;
    return (
      log.module.toLowerCase().includes(normalizedSearch) ||
      log.action.toLowerCase().includes(normalizedSearch) ||
      log.summary.toLowerCase().includes(normalizedSearch) ||
      (log.referenced_entity_id || '').toLowerCase().includes(normalizedSearch) ||
      (log.prompt_or_input || '').toLowerCase().includes(normalizedSearch)
    );
  });

  const handleExportAuditCsv = () => {
    exportToCsv(
      `erp_audit_trail_${new Date().toISOString().slice(0, 10)}.csv`,
      ['Timestamp', 'Module', 'Action', 'Entity Type', 'Entity ID', 'Input', 'Summary', 'Latency (ms)'],
      filteredAuditLogs.map((l) => [
        l.created_at,
        l.module,
        l.action,
        l.referenced_entity_type || '',
        l.referenced_entity_id || '',
        l.prompt_or_input || '',
        l.summary,
        l.execution_ms ?? '',
      ])
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-charcoal-deep/70 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="ERP Audit Trail and Architecture Assessment"
    >
      <div className="bg-white rounded-2xl max-w-4xl w-full p-5 sm:p-6 shadow-2xl border border-border-subtle relative max-h-[92vh] overflow-y-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border-subtle">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('trail')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                activeTab === 'trail'
                  ? 'bg-emerald text-white shadow-sm'
                  : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Live Audit Trail ({auditLogs.length + syncLogs.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('book')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors ${
                activeTab === 'book'
                  ? 'bg-charcoal-deep text-white shadow-sm'
                  : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
              }`}
            >
              <CalendarCheck2 className="w-3.5 h-3.5" />
              Book ERP AI Audit
            </button>
          </div>

          <button
            onClick={onClose}
            className="text-slate-400 hover:text-charcoal-deep font-bold p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {activeTab === 'trail' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-charcoal-deep">
                  AI &amp; Accounting Audit Log (<code className="font-mono text-xs">ai_audit_logs</code> &amp;{' '}
                  <code className="font-mono text-xs">tally_sync_logs</code>)
                </h3>
                <p className="text-xs text-charcoal-muted mt-0.5">
                  Every Copilot query, voucher confirmation, ingestion run, and Tally sync event recorded in SQLite.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <CsvExportButton
                  onClick={handleExportAuditCsv}
                  disabled={filteredAuditLogs.length === 0}
                  label="Export Audit CSV"
                />
                <button
                  type="button"
                  onClick={() => void loadAuditTrail()}
                  disabled={trailLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-charcoal-deep"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${trailLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>
            </div>

            {trailError && (
              <ErrorAlert
                title="Audit Trail Unavailable"
                message={trailError}
                onRetry={() => void loadAuditTrail()}
              />
            )}

            <div className="flex flex-col sm:flex-row gap-2 sm:items-center justify-between">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search summary, entity ID, or action..."
                  className="w-full pl-8 pr-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {modules.map((mod) => (
                  <button
                    key={mod}
                    type="button"
                    onClick={() => setModuleFilter(mod)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold ${
                      moduleFilter === mod
                        ? 'bg-charcoal-deep text-white'
                        : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
                    }`}
                  >
                    {mod}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-border-subtle overflow-hidden">
              {trailLoading && auditLogs.length === 0 ? (
                <TableSkeleton rows={5} columns={5} label="Loading audit trail..." />
              ) : filteredAuditLogs.length === 0 ? (
                <div className="p-4">
                  <EmptyState
                    compact
                    icon={<History className="w-5 h-5" />}
                    title="No Matching Audit Entries"
                    description="Execute an AI Copilot query, draft & confirm a voucher, post an entry, or import CSV/Tally data to generate auditable log entries."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-slate-50 font-mono text-[10px] uppercase text-charcoal-muted border-b border-border-subtle">
                      <tr>
                        <th className="px-3.5 py-2.5">Timestamp</th>
                        <th className="px-3.5 py-2.5">Module / Action</th>
                        <th className="px-3.5 py-2.5">Entity Ref</th>
                        <th className="px-3.5 py-2.5">Summary</th>
                        <th className="px-3.5 py-2.5 text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-[11px] font-mono-numbers">
                      {filteredAuditLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-slate-50/70">
                          <td className="px-3.5 py-2.5 font-mono text-charcoal-muted whitespace-nowrap">
                            {new Date(log.created_at).toLocaleString('en-IN')}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <StatusBadge variant="info" label={log.module} />
                            <span className="block font-mono text-[10px] text-charcoal-muted mt-0.5">
                              {log.action}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 font-mono text-charcoal-deep">
                            {log.referenced_entity_type
                              ? `${log.referenced_entity_type}#${log.referenced_entity_id || '—'}`
                              : '—'}
                          </td>
                          <td className="px-3.5 py-2.5 font-sans text-charcoal-deep max-w-md">
                            {log.summary}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono text-charcoal-muted">
                            {log.execution_ms ? `${log.execution_ms}ms` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {syncLogs.length > 0 && (
              <div className="rounded-xl border border-border-subtle overflow-hidden">
                <div className="bg-slate-50 px-3.5 py-2 border-b border-border-subtle text-xs font-bold text-charcoal-deep flex items-center justify-between">
                  <span>Recent Tally Sync Batches (`tally_sync_logs`)</span>
                  <span className="font-mono text-[10px] text-charcoal-muted">{syncLogs.length} job(s)</span>
                </div>
                <div className="overflow-x-auto max-h-[180px] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50/70 font-mono text-[10px] uppercase text-charcoal-muted border-b border-border-subtle">
                      <tr>
                        <th className="px-3.5 py-2">Direction</th>
                        <th className="px-3.5 py-2">Entity</th>
                        <th className="px-3.5 py-2">Status</th>
                        <th className="px-3.5 py-2 text-right">OK / Failed</th>
                        <th className="px-3.5 py-2">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono text-[11px] font-mono-numbers">
                      {syncLogs.map((s) => (
                        <tr key={s.id}>
                          <td className="px-3.5 py-2">{s.sync_direction}</td>
                          <td className="px-3.5 py-2">{s.entity_type}</td>
                          <td className="px-3.5 py-2">
                            <StatusBadge
                              variant={
                                s.status === 'success' || s.status === 'completed'
                                  ? 'success'
                                  : s.status === 'failed'
                                  ? 'danger'
                                  : 'warning'
                              }
                              label={s.status}
                            />
                          </td>
                          <td className="px-3.5 py-2 text-right">
                            {s.records_processed} / {s.records_failed}
                          </td>
                          <td className="px-3.5 py-2 font-sans text-rose-700">{s.error_message || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : !bookingResult ? (
          <div className="max-w-lg mx-auto">
            <div className="mb-5">
              <span className="text-[10px] font-mono uppercase tracking-widest text-emerald-deep font-bold bg-emerald-tint px-2.5 py-1 rounded border border-emerald/20">
                Tailored Indian SME Assessment
              </span>
              <h3 className="text-xl font-bold text-charcoal-deep mt-2">
                Book a Free ERP AI Architecture Audit
              </h3>
              <p className="text-xs text-charcoal-muted mt-1">
                Our Indian ERP AI architects will analyze your Tally/SAP voucher volume and outline a
                48-hour pilot roadmap for your accounting team.
              </p>
            </div>

            {submitError && (
              <div className="mb-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{submitError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-charcoal-deep block mb-1">Your Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="Full name"
                    value={formData.fullName}
                    onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="font-semibold text-charcoal-deep block mb-1">
                    Company Name &amp; City *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Registered company & city"
                    value={formData.companyName}
                    onChange={(e) => setFormData({ ...formData, companyName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 focus:bg-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-charcoal-deep block mb-1">
                    Your Role / Designation
                  </label>
                  <select
                    value={formData.role}
                    onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 focus:bg-white"
                  >
                    <option>Financial Controller / CA</option>
                    <option>Managing Director / Owner</option>
                    <option>Supply Chain / Warehouse Head</option>
                    <option>Senior Accountant</option>
                    <option>IT / ERP Administrator</option>
                  </select>
                </div>

                <div>
                  <label className="font-semibold text-charcoal-deep block mb-1">
                    Primary Accounting / ERP Stack
                  </label>
                  <select
                    value={formData.erpSystem}
                    onChange={(e) => setFormData({ ...formData, erpSystem: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 focus:bg-white"
                  >
                    <option>TallyPrime 4.x / 5.x</option>
                    <option>Tally.ERP 9</option>
                    <option>SAP Business One</option>
                    <option>Zoho Books / Inventory</option>
                    <option>Marg ERP 9+</option>
                    <option>Busy Accounting</option>
                    <option>Custom In-House ERP</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="font-semibold text-charcoal-deep block mb-1">
                  Primary Automation Priority
                </label>
                <select
                  value={formData.primaryGoal}
                  onChange={(e) => setFormData({ ...formData, primaryGoal: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 focus:bg-white"
                >
                  <option>Automate Invoice Entry to Tally Vouchers</option>
                  <option>Autonomous Overdue Receivables Recovery (WhatsApp/Email)</option>
                  <option>Prevent Dead Stock &amp; Festive Demand Spike Forecasting</option>
                  <option>Automate GSTR-2B Reconciliation &amp; Claim Maximum ITC</option>
                  <option>Full Multi-Location AI Inventory &amp; Ledger Suite</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold text-charcoal-deep block mb-1">
                    WhatsApp / Mobile Number *
                  </label>
                  <input
                    type="tel"
                    required
                    placeholder="+91 98XXX XXXXX"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 focus:bg-white font-mono"
                  />
                </div>

                <div>
                  <label className="font-semibold text-charcoal-deep block mb-1">
                    Business Email Address *
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="name@company.com"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 focus:bg-white"
                  />
                </div>
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-xs sm:text-sm font-bold bg-emerald text-white hover:bg-emerald-deep disabled:opacity-60 shadow-md shadow-emerald/25 transition-all"
                >
                  <Sparkles className="w-4 h-4 text-amber-subtle" />
                  <span>
                    {isSubmitting
                      ? 'Registering Audit Request...'
                      : 'Generate AI Readiness Score & Schedule Audit'}
                  </span>
                </button>
              </div>

              <p className="text-[11px] text-charcoal-light text-center font-mono">
                Confidential. Persisted directly to backend SQLite storage.
              </p>
            </form>
          </div>
        ) : (
          <div className="max-w-lg mx-auto space-y-5 text-center py-2">
            <div className="w-14 h-14 rounded-2xl bg-emerald-tint border border-emerald/30 flex items-center justify-center text-emerald mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <div>
              <span className="text-[11px] font-mono uppercase tracking-widest text-emerald-deep font-bold bg-emerald-tint px-2.5 py-1 rounded">
                Diagnostic Complete • Ref {bookingResult.bookingRef}
              </span>
              <h3 className="text-xl font-bold text-charcoal-deep mt-2">
                ERP AI Readiness Score: <span className="text-emerald">{bookingResult.readinessScore} / 100</span>
              </h3>
              <p className="text-xs text-charcoal-muted mt-1 max-w-sm mx-auto">
                Thank you, <strong className="text-charcoal-deep">{bookingResult.fullName}</strong>! Your
                profile indicates high operational compatibility with the{' '}
                <strong className="text-emerald-deep">{bookingResult.erpSystem}</strong> autonomous XML
                bridge.
              </p>
            </div>

            <div className="bg-slate-50 rounded-xl p-4 border border-slate-200 text-left text-xs space-y-2 font-mono text-[11px]">
              <div className="flex justify-between">
                <span className="text-slate-400">Booking Reference:</span>
                <span className="font-bold text-emerald-deep">{bookingResult.bookingRef}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Target Tenant:</span>
                <span className="font-bold text-charcoal-deep">{bookingResult.companyName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Primary Objective:</span>
                <span className="font-bold text-emerald text-right max-w-[230px]">
                  {bookingResult.primaryGoal}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Storage Status:</span>
                <span className="font-bold text-emerald-deep">Persisted in SQLite DB</span>
              </div>
            </div>

            <button
              onClick={handleReset}
              className="w-full px-5 py-3 rounded-xl text-xs sm:text-sm font-bold bg-charcoal-deep text-white hover:bg-black transition-all"
            >
              Return to Live Workspace
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
