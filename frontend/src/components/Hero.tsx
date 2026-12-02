import React from 'react';
import {
  Bot,
  Sparkles,
  Calculator,
  CheckCircle,
  Clock,
  TrendingUp,
  ShieldCheck,
  Database,
  Server,
  ArrowRight,
  History,
} from 'lucide-react';
import type { BackendHealth } from '../utils/api';
import { isLocalBrowserHost } from '../config/env';
import { ErrorAlert, KpiSkeleton, StatusBadge } from './common/ErpUi';

interface HeroProps {
  backendHealth: BackendHealth | null;
  healthError?: string | null;
  healthLoading?: boolean;
  onRetryHealth?: () => void | Promise<void>;
  onNavigate?: (sectionId: string) => void;
  onExploreSandbox: () => void;
  onExploreCalculator: () => void;
  onOpenAuditTrail?: () => void;
  onOpenAuditModal: () => void;
}

export const Hero: React.FC<HeroProps> = ({
  backendHealth,
  healthError = null,
  healthLoading = false,
  onRetryHealth,
  onNavigate,
  onExploreSandbox,
  onExploreCalculator,
  onOpenAuditTrail,
  onOpenAuditModal,
}) => {
  const isLocalHost = isLocalBrowserHost();
  const isBackendOnline = Boolean(backendHealth);
  const isDbConnected = Boolean(backendHealth && backendHealth.databaseConnected !== false && backendHealth.counts);
  const counts = backendHealth?.counts;
  const isDatabaseEmpty =
    isDbConnected &&
    !backendHealth?.company &&
    (counts?.skuCount ?? 0) === 0 &&
    (counts?.debtorCount ?? 0) === 0 &&
    (counts?.invoiceCount ?? 0) === 0;
  return (
    <section id="overview" className="relative pt-8 pb-14 lg:pt-12 lg:pb-16 overflow-hidden border-b border-border-subtle">
      <div className="absolute inset-0 pointer-events-none opacity-[0.03] bg-[radial-gradient(#0F766E_1px,transparent_1px)] [background-size:24px_24px]" />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        <div className="flex justify-center sm:justify-start">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-tint border border-emerald/25 text-xs font-semibold text-emerald-deep mb-5 shadow-sm">
            <span className="flex h-2 w-2 rounded-full bg-emerald animate-ping" />
            <span className="font-mono text-[11px] uppercase tracking-wider text-emerald-deep font-bold">
              Built for Indian SMEs &amp; Chartered Accountants
            </span>
            <span className="text-charcoal-muted font-normal hidden sm:inline">
              | TallyPrime 4.0+ &amp; SQLite Grounded AI
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-8 items-center">
          <div className="lg:col-span-7 space-y-5 text-center sm:text-left">
            <h1 className="text-3xl sm:text-4xl lg:text-[2.75rem] font-extrabold text-charcoal-deep tracking-tight leading-[1.14]">
              Turn Synced Tally Ledgers &amp; Stock Into{' '}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-emerald-deep via-emerald to-amber">
                Verified Accounting Decisions
              </span>
            </h1>

            <p className="text-sm sm:text-base text-charcoal-muted leading-relaxed max-w-2xl">
              Grounded ERP operations for Indian businesses—automating GSTIN checks, GSTR-2B ITC
              reconciliation, idempotent TallyPrime XML voucher sync, and real{' '}
              <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded text-charcoal-deep">
                stock_movements
              </code>{' '}
              velocity forecasting without hallucinated metrics.
            </p>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
              <button
                onClick={onExploreSandbox}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-xs sm:text-sm font-bold bg-emerald text-white hover:bg-emerald-deep shadow-md shadow-emerald/20 transition-all duration-150"
              >
                <Sparkles className="w-4 h-4 text-amber-subtle" />
                Open AI &amp; Tally Workspace
              </button>

              <button
                onClick={onExploreCalculator}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl text-xs sm:text-sm font-semibold bg-white text-charcoal-deep hover:text-emerald-deep border border-border-subtle hover:border-emerald/40 shadow-card transition-all duration-150"
              >
                <Calculator className="w-4 h-4 text-emerald" />
                SME Working Capital ROI
              </button>

              <button
                onClick={onOpenAuditModal}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-3 rounded-xl text-xs sm:text-sm font-semibold text-amber-deep bg-amber-tint/80 hover:bg-amber-tint border border-amber/30 transition-all duration-150"
              >
                <span>48-Hr Pilot Audit</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="pt-4 border-t border-slate-200/80">
              <p className="text-[11px] font-mono uppercase text-charcoal-muted tracking-wider font-bold mb-2.5">
                Quick Console Navigation &amp; Stack Support
              </p>
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-xs font-medium text-charcoal-deep">
                {onNavigate && (
                  <>
                    <button
                      type="button"
                      onClick={() => onNavigate('masters')}
                      className="px-3 py-1.5 rounded-lg bg-white border border-border-subtle hover:border-emerald shadow-sm font-mono text-[11px] transition-colors"
                    >
                      1. Masters
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('vouchers')}
                      className="px-3 py-1.5 rounded-lg bg-white border border-border-subtle hover:border-emerald shadow-sm font-mono text-[11px] transition-colors"
                    >
                      2. Vouchers
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('reports')}
                      className="px-3 py-1.5 rounded-lg bg-white border border-border-subtle hover:border-emerald shadow-sm font-mono text-[11px] transition-colors"
                    >
                      3. Live Reports
                    </button>
                  </>
                )}
                <span className="px-3 py-1.5 rounded-lg bg-white border border-border-subtle shadow-sm flex items-center gap-1.5 font-mono text-[11px] text-charcoal-muted">
                  <CheckCircle className="w-3.5 h-3.5 text-emerald" /> TallyPrime XML/TDL
                </span>
                <span className="px-3 py-1.5 rounded-lg bg-white border border-border-subtle shadow-sm flex items-center gap-1.5 font-mono text-[11px] text-charcoal-muted">
                  <CheckCircle className="w-3.5 h-3.5 text-emerald" /> Zero-Fake-Data Audit
                </span>
              </div>
            </div>
          </div>

          {/* Live System Telemetry Card (Real state only, zero fake data) */}
          <div className="lg:col-span-5">
            <div className="relative rounded-2xl bg-white p-5 sm:p-6 shadow-elevated border border-border-subtle space-y-4">
              <div className="flex items-center justify-between pb-3.5 border-b border-border-subtle">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-lg bg-emerald-tint flex items-center justify-center border border-emerald/25 text-emerald flex-shrink-0">
                    <Bot className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-xs font-bold text-charcoal-deep truncate">
                      {backendHealth?.company?.companyName ||
                        (isDbConnected ? 'Connected — No Company Configured' : 'Live ERP Runtime Telemetry')}
                    </h2>
                    <p className="text-[11px] text-charcoal-muted font-mono truncate">
                      {backendHealth?.company?.gstin
                        ? `GSTIN: ${backendHealth.company.gstin}`
                        : isDbConnected
                        ? 'Database connected — onboard a company to begin'
                        : isBackendOnline
                        ? 'Backend online — SQLite database disconnected'
                        : 'Backend / database offline'}
                    </p>
                  </div>
                </div>
                <StatusBadge
                  variant={
                    healthLoading
                      ? 'neutral'
                      : isDbConnected
                      ? 'success'
                      : isBackendOnline
                      ? 'danger'
                      : 'warning'
                  }
                  label={
                    healthLoading
                      ? 'Checking...'
                      : isDbConnected
                      ? 'API Online'
                      : isBackendOnline
                      ? 'DB Disconnected'
                      : 'API Offline'
                  }
                />
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-xs space-y-1.5 font-mono text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-charcoal-muted">Storage Engine:</span>
                  <span className={`font-bold ${isDbConnected ? 'text-charcoal-deep' : 'text-rose-700'}`}>
                    {backendHealth?.database || (healthLoading ? 'Connecting...' : 'Not Connected')}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-charcoal-muted">Tally Bridge Target:</span>
                  <span className="font-bold text-charcoal-deep text-right">
                    {isLocalHost
                      ? `${backendHealth?.tallyEndpoint || 'http://127.0.0.1:9000'} (Local Windows Bridge)`
                      : 'On-Premise Windows Agent Required (127.0.0.1:9000 local only)'}
                  </span>
                </div>
              </div>

              {healthLoading && !backendHealth ? (
                <KpiSkeleton count={4} />
              ) : !isDbConnected ? (
                <ErrorAlert
                  title={
                    isBackendOnline
                      ? 'Backend Online — Database Disconnected'
                      : 'Backend Unavailable'
                  }
                  message={
                    healthError ||
                    (isBackendOnline
                      ? 'The Node.js API responded, but the SQLite database query failed.'
                      : 'Could not reach the Node.js ERP backend API server.')
                  }
                  onRetry={onRetryHealth ? () => void onRetryHealth() : undefined}
                />
              ) : (
                <div className="p-3.5 rounded-xl bg-emerald-tint/50 border border-emerald/25 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-emerald-deep flex items-center gap-1.5">
                      <Database className="w-3.5 h-3.5 text-emerald" /> Verified Database Counts
                    </span>
                    <span className="text-[10px] font-mono text-emerald-deep font-bold">
                      {backendHealth?.databaseFile || 'erp_atlas.db'}
                    </span>
                  </div>

                  {isDatabaseEmpty && (
                    <div className="p-2.5 rounded-lg bg-amber-tint/70 border border-amber/30 text-[11px] text-amber-deep">
                      SQLite database is connected cleanly, with 0 records imported yet. Import Tally XML or Excel data in Workspace.
                    </div>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-[11px] font-mono-numbers">
                    <div className="bg-white rounded-lg p-2.5 border border-emerald/20">
                      <span className="block text-[10px] text-charcoal-muted">Debtors</span>
                      <span className="text-sm font-extrabold text-charcoal-deep">
                        {counts?.debtorCount ?? 0}
                      </span>
                    </div>
                    <div className="bg-white rounded-lg p-2.5 border border-emerald/20">
                      <span className="block text-[10px] text-charcoal-muted">SKUs</span>
                      <span className="text-sm font-extrabold text-charcoal-deep">
                        {counts?.skuCount ?? 0}
                      </span>
                    </div>
                    <div className="bg-white rounded-lg p-2.5 border border-emerald/20">
                      <span className="block text-[10px] text-charcoal-muted">Vouchers</span>
                      <span className="text-sm font-extrabold text-charcoal-deep">
                        {counts?.invoiceCount ?? 0}
                      </span>
                    </div>
                    <div className="bg-white rounded-lg p-2.5 border border-emerald/20">
                      <span className="block text-[10px] text-charcoal-muted">Purchase / 2B</span>
                      <span className="text-sm font-extrabold text-charcoal-deep">
                        {counts?.gstrCount ?? 0}
                      </span>
                    </div>
                    <div className="bg-white rounded-lg p-2.5 border border-emerald/20">
                      <span className="block text-[10px] text-charcoal-muted">Godowns</span>
                      <span className="text-sm font-extrabold text-charcoal-deep">
                        {counts?.godownCount ?? 0}
                      </span>
                    </div>
                    <div className="bg-white rounded-lg p-2.5 border border-emerald/20">
                      <span className="block text-[10px] text-charcoal-muted">Stock Moves</span>
                      <span className="text-sm font-extrabold text-charcoal-deep">
                        {counts?.movementCount ?? 0}
                      </span>
                    </div>
                  </div>

                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    {onOpenAuditTrail ? (
                      <button
                        type="button"
                        onClick={onOpenAuditTrail}
                        className="inline-flex items-center gap-1 font-semibold text-emerald-deep hover:underline"
                      >
                        <History className="w-3.5 h-3.5" />
                        Inspect Audit Trail
                      </button>
                    ) : (
                      <span className="text-emerald-deep font-medium">Real DB records only</span>
                    )}
                    <button
                      onClick={onExploreSandbox}
                      className="px-3 py-1 rounded-lg bg-emerald text-white text-[11px] font-bold hover:bg-emerald-deep transition-colors"
                    >
                      Open Workspace →
                    </button>
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-border-subtle flex items-center justify-between text-[11px] text-charcoal-muted">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald" />
                  Role-Gated RBAC + Parameterized SQL
                </span>
                <span className="font-mono flex items-center gap-1">
                  <Server className="w-3 h-3" /> Port 9000
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Core Architecture Capabilities Strip (No fabricated benchmark numbers) */}
        <div className="mt-12 lg:mt-14">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 sm:gap-5">
            <div className="bg-white rounded-2xl p-5 border border-border-subtle shadow-card hover:shadow-card-hover transition-all duration-200">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-deep font-mono">
                  Invoice Review Gate
                </span>
                <Clock className="w-4 h-4 text-emerald" />
              </div>
              <div className="text-lg sm:text-xl font-extrabold text-charcoal-deep font-mono tracking-tight">
                XML Envelope
              </div>
              <p className="text-xs text-charcoal-muted mt-1.5 leading-snug">
                Extracts GST invoices with confidence warnings and generates TallyPrime Purchase XML after approval.
              </p>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-border-subtle shadow-card hover:shadow-card-hover transition-all duration-200">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-deep font-mono">
                  Inventory AI
                </span>
                <TrendingUp className="w-4 h-4 text-amber" />
              </div>
              <div className="text-lg sm:text-xl font-extrabold text-charcoal-deep font-mono tracking-tight">
                Real Velocity ROP
              </div>
              <p className="text-xs text-charcoal-muted mt-1.5 leading-snug">
                Derives daily burn rate and days-of-cover from stock_movements, flagging low-history SKUs.
              </p>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-border-subtle shadow-card hover:shadow-card-hover transition-all duration-200">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-deep font-mono">
                  GST Compliance
                </span>
                <ShieldCheck className="w-4 h-4 text-emerald" />
              </div>
              <div className="text-lg sm:text-xl font-extrabold text-charcoal-deep font-mono tracking-tight">
                GSTIN + 2B ITC
              </div>
              <p className="text-xs text-charcoal-muted mt-1.5 leading-snug">
                Cross-checks supplier GSTIN state codes vs. CGST/IGST regime and surfaces GSTR-2B discrepancies.
              </p>
            </div>

            <div className="bg-white rounded-2xl p-5 border border-border-subtle shadow-card hover:shadow-card-hover transition-all duration-200">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-charcoal-deep font-mono">
                  Idempotent Sync
                </span>
                <Server className="w-4 h-4 text-emerald" />
              </div>
              <div className="text-lg sm:text-xl font-extrabold text-charcoal-deep font-mono tracking-tight">
                Tally GUID Bridge
              </div>
              <p className="text-xs text-charcoal-muted mt-1.5 leading-snug">
                Token-authenticated LAN connector syncing masters &amp; vouchers over Port 9000 with full audit logs.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
