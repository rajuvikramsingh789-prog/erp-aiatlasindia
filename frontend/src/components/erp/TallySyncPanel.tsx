import React, { useCallback, useEffect, useState } from 'react';
import {
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  ShieldCheck,
  Search,
  ArrowRightLeft,
} from 'lucide-react';
import {
  fetchTallySyncDashboard,
  retryVoucherTallySync,
  type TallySyncDashboardResponse,
} from '../../utils/api';
import { exportToCsv } from '../../utils/formatters';
import {
  CsvExportButton,
  EmptyState,
  ErrorAlert,
  KpiSkeleton,
  StatusBadge,
  TableSkeleton,
} from '../common/ErpUi';

export const TallySyncPanel: React.FC = () => {
  const [dashboard, setDashboard] = useState<TallySyncDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [probing, setProbing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'synced' | 'conflict' | 'failed'>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const loadDashboard = useCallback(async (probe = false) => {
    if (probe) setProbing(true);
    else setLoading(true);
    setError(null);
    try {
      setDashboard(await fetchTallySyncDashboard({ probe }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch Tally sync state');
    } finally {
      setLoading(false);
      setProbing(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    fetchTallySyncDashboard()
      .then((res) => {
        if (mounted) {
          setDashboard(res);
          setError(null);
        }
      })
      .catch((err) => {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Unable to fetch Tally sync state');
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const badgeVariantForStatus = (status: string) => {
    switch (status) {
      case 'synced':
        return 'success' as const;
      case 'conflict':
        return 'warning' as const;
      case 'failed':
        return 'danger' as const;
      default:
        return 'neutral' as const;
    }
  };

  const q = searchTerm.trim().toLowerCase();
  const visibleRecords = (dashboard?.records ?? []).filter((rec) => {
    if (statusFilter !== 'all' && rec.sync_status !== statusFilter) return false;
    if (!q) return true;
    return (
      (rec.tally_voucher_number || '').toLowerCase().includes(q) ||
      rec.entity_key.toLowerCase().includes(q) ||
      (rec.tally_guid || '').toLowerCase().includes(q) ||
      rec.entity_type.toLowerCase().includes(q)
    );
  });

  const handleExportSyncCsv = () => {
    exportToCsv(
      `tally_sync_records_${new Date().toISOString().slice(0, 10)}.csv`,
      ['Entity Type', 'Key / Voucher No', 'Tally GUID', 'Direction', 'Status', 'Error', 'Updated'],
      visibleRecords.map((r) => [
        r.entity_type,
        r.tally_voucher_number || r.entity_key,
        r.tally_guid,
        r.direction,
        r.sync_status,
        r.error_message,
        r.updated_at,
      ])
    );
  };

  return (
    <div className="bg-white rounded-2xl border border-border-subtle shadow-card overflow-hidden space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-border-subtle">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-charcoal-deep flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald" />
            TallyPrime Bidirectional Sync Bridge &amp; GUID Audit
          </h3>
          <p className="text-xs text-charcoal-muted mt-0.5">
            Tracks idempotent Tally GUIDs, voucher numbers, conflicts, and sync timestamps across Masters
            and Vouchers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <CsvExportButton
            onClick={handleExportSyncCsv}
            disabled={visibleRecords.length === 0}
            label="Export Sync CSV"
          />
          <button
            type="button"
            onClick={() => void loadDashboard(true)}
            disabled={probing || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-emerald-tint hover:bg-emerald text-emerald-deep hover:text-white border border-emerald/25 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`} />
            {probing ? 'Probing Tally :9000...' : 'Probe Tally Port 9000'}
          </button>

          <button
            type="button"
            onClick={() => void loadDashboard(false)}
            disabled={loading || probing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-charcoal-deep border border-slate-200 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh State
          </button>
        </div>
      </div>

      {dashboard?.tallyServer && (
        <div
          className={`p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 font-mono ${
            dashboard.tallyServer.connected
              ? 'bg-emerald-tint/60 border-emerald/30 text-emerald-deep'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <span>
            Tally XML Listener on API Host ({dashboard.tallyServer.endpoint}):{' '}
            <strong>
              {dashboard.tallyServer.connected
                ? `CONNECTED (${dashboard.tallyServer.latencyMs ?? 0}ms)`
                : `${(dashboard.tallyServer.status || 'offline').toUpperCase()} — ${dashboard.tallyServer.error || 'Unreachable from API host (normal in cloud hosting; use local Windows bridge agent)'}`}
            </strong>
          </span>
          {dashboard.tallyServer.companies.length > 0 && (
            <span>Open Companies: {dashboard.tallyServer.companies.join(', ')}</span>
          )}
        </div>
      )}

      {error && (
        <ErrorAlert
          title="Tally Sync Dashboard Error"
          message={error}
          onRetry={() => void loadDashboard(false)}
        />
      )}

      {loading && !dashboard ? (
        <KpiSkeleton count={4} />
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs font-mono-numbers">
          <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-border-subtle">
            <div className="flex items-center gap-1.5 text-charcoal-muted font-mono text-[10px] uppercase">
              <Clock className="w-3.5 h-3.5" /> Pending Push
            </div>
            <div className="text-xl font-extrabold font-mono text-charcoal-deep mt-1">
              {dashboard?.counts.pending ?? 0}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-border-subtle">
            <div className="flex items-center gap-1.5 text-emerald-deep font-mono text-[10px] uppercase">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald" /> Synced
            </div>
            <div className="text-xl font-extrabold font-mono text-emerald-deep mt-1">
              {dashboard?.counts.synced ?? 0}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-border-subtle">
            <div className="flex items-center gap-1.5 text-amber-deep font-mono text-[10px] uppercase">
              <AlertTriangle className="w-3.5 h-3.5 text-amber" /> Conflicts
            </div>
            <div className="text-xl font-extrabold font-mono text-amber-deep mt-1">
              {dashboard?.counts.conflict ?? 0}
            </div>
          </div>
          <div className="p-3.5 rounded-xl bg-[#FAF9F6] border border-border-subtle">
            <div className="flex items-center gap-1.5 text-rose-700 font-mono text-[10px] uppercase">
              <XCircle className="w-3.5 h-3.5" /> Failed
            </div>
            <div className="text-xl font-extrabold font-mono text-rose-700 mt-1">
              {dashboard?.counts.failed ?? 0}
            </div>
          </div>
        </div>
      )}

      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-charcoal-muted flex flex-wrap items-center justify-between gap-2">
        <span>
          On-Premise Windows Bridge → Cloud HTTPS:{' '}
          <strong className="text-charcoal-deep">
            BACKEND_API_URL=https://erp.aiatlasindia.com TALLY_SYNC_TOKEN=&lt;secret&gt; node tally-connector/src/index.ts --watch
          </strong>
        </span>
        <span>
          {dashboard?.logs?.[0]
            ? `Last Sync Log: ${dashboard.logs[0].sync_direction} (${dashboard.logs[0].status}) • ${dashboard.logs[0].completed_at || dashboard.logs[0].started_at}`
            : 'No bridge sync cycles recorded yet'}{' '}
          | Units: {dashboard?.unitsCount ?? 0}
        </span>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="relative flex-1 max-w-xs">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search key, voucher no, or Tally GUID..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(['all', 'pending', 'synced', 'conflict', 'failed'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold uppercase transition-colors ${
                statusFilter === st
                  ? 'bg-charcoal-deep text-white'
                  : 'bg-slate-100 text-charcoal-muted hover:text-charcoal-deep'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-border-subtle overflow-hidden bg-white">
        {loading && !dashboard ? (
          <TableSkeleton rows={4} columns={6} label="Loading Tally sync records..." />
        ) : visibleRecords.length === 0 ? (
          <div className="p-4">
            <EmptyState
              compact
              icon={<ArrowRightLeft className="w-5 h-5" />}
              title="No Matching Tally Sync Records"
              description="Run the local Tally Sync Bridge or pull XML payloads to populate GUID-tracked sync state."
            />
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 font-mono text-[10px] uppercase text-charcoal-muted border-b border-border-subtle">
                <tr>
                  <th className="px-4 py-2.5">Entity</th>
                  <th className="px-4 py-2.5">Key / Voucher No</th>
                  <th className="px-4 py-2.5">Tally GUID</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Updated</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-[11px] font-mono-numbers">
                {visibleRecords.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-2.5 uppercase font-bold">{rec.entity_type}</td>
                    <td className="px-4 py-2.5">
                      <span className="font-sans font-semibold text-charcoal-deep">
                        {rec.tally_voucher_number || rec.entity_key}
                      </span>
                      {rec.error_message && (
                        <span className="block text-[10px] text-rose-600 font-sans mt-0.5">
                          {rec.error_message}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-charcoal-muted">{rec.tally_guid || '—'}</td>
                    <td className="px-4 py-2.5">
                      <StatusBadge
                        variant={badgeVariantForStatus(rec.sync_status)}
                        label={rec.sync_status}
                      />
                    </td>
                    <td className="px-4 py-2.5 text-charcoal-muted whitespace-nowrap">
                      {new Date(rec.updated_at).toLocaleString('en-IN')}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {(rec.sync_status === 'conflict' || rec.sync_status === 'failed') &&
                      rec.entity_type === 'voucher' &&
                      rec.local_entity_id ? (
                        <button
                          type="button"
                          onClick={() => {
                            void retryVoucherTallySync(rec.local_entity_id!)
                              .then(() => loadDashboard(false))
                              .catch((err) =>
                                setError(err instanceof Error ? err.message : 'Unable to queue retry')
                              );
                          }}
                          className="text-emerald-deep hover:underline font-sans font-bold"
                        >
                          Queue Retry
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {dashboard && dashboard.logs.length > 0 && (
        <div className="rounded-xl border border-border-subtle overflow-hidden">
          <div className="bg-slate-50 px-4 py-2.5 border-b border-border-subtle text-xs font-bold text-charcoal-deep flex items-center justify-between">
            <span>Tally Sync Execution Logs (`tally_sync_logs`)</span>
            <span className="font-mono text-[10px] text-charcoal-muted">
              Latest {dashboard.logs.length} job(s)
            </span>
          </div>
          <div className="overflow-x-auto max-h-[260px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50/90 font-mono text-[10px] uppercase text-charcoal-muted border-b border-border-subtle">
                <tr>
                  <th className="px-4 py-2">Direction</th>
                  <th className="px-4 py-2">Entity</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2 text-right">Processed</th>
                  <th className="px-4 py-2 text-right">Failed</th>
                  <th className="px-4 py-2">Details / Error</th>
                  <th className="px-4 py-2">Started</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-[11px] font-mono-numbers">
                {dashboard.logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-2">{log.sync_direction}</td>
                    <td className="px-4 py-2">{log.entity_type}</td>
                    <td className="px-4 py-2">
                      <StatusBadge
                        variant={
                          log.status === 'success' || log.status === 'completed'
                            ? 'success'
                            : log.status === 'failed'
                            ? 'danger'
                            : 'warning'
                        }
                        label={log.status}
                      />
                    </td>
                    <td className="px-4 py-2 text-right">{log.records_processed}</td>
                    <td className="px-4 py-2 text-right">{log.records_failed}</td>
                    <td className="px-4 py-2 font-sans text-rose-700">{log.error_message || '—'}</td>
                    <td className="px-4 py-2 text-charcoal-muted whitespace-nowrap">
                      {new Date(log.started_at).toLocaleString('en-IN')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
