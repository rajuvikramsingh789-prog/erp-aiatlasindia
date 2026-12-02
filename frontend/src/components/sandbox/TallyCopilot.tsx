import React, { useState } from 'react';
import {
  Bot,
  Send,
  Sparkles,
  Copy,
  Check,
  MessageSquare,
  Mail,
  Table,
  BarChart3,
  ExternalLink,
  Clock,
  ArrowUpRight,
  Database,
} from 'lucide-react';
import type { CopilotQueryResponse } from '../../types/erp';
import { describeApiTarget } from '../../config/env';
import { queryTallyCopilot, type BackendHealth } from '../../utils/api';
import { copyToClipboard, exportToCsv, formatINR } from '../../utils/formatters';
import { CsvExportButton, EmptyState, ErrorAlert, TableSkeleton } from '../common/ErpUi';

interface TallyCopilotProps {
  backendHealth?: BackendHealth | null;
}

const QUICK_PROMPTS = [
  {
    label: 'Executive ERP Summary',
    query: 'Give an executive overview and summary across vouchers, ledgers, and inventory',
  },
  {
    label: 'Overdue Receivables > ₹50K (>45d)',
    query: 'Show overdue receivables above ₹50,000 for more than 45 days',
  },
  {
    label: 'GST Output vs Input Tax',
    query: 'Show GST output vs input tax summary across vouchers',
  },
  {
    label: 'GSTR-2B ITC Mismatches',
    query: 'Check GSTR-2B ITC mismatches and missing vendor invoices',
  },
  {
    label: 'Stock Burn & Reorder Audit',
    query: 'Audit stock burn rate, reorder points, and insufficient movement history',
  },
  {
    label: 'Cash & Bank Balances',
    query: 'Show Cash and Bank ledger balances',
  },
  {
    label: 'Draft Payment Reminder',
    query: 'Draft a polite payment reminder WhatsApp/email for highest overdue debtor',
  },
];

export const TallyCopilot: React.FC<TallyCopilotProps> = ({ backendHealth }) => {
  const [activeQueryIndex, setActiveQueryIndex] = useState<number>(-1);
  const [customInput, setCustomInput] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastAttemptedQuery, setLastAttemptedQuery] = useState<string | null>(null);
  const [copiedAction, setCopiedAction] = useState<boolean>(false);
  const [showAllCitations, setShowAllCitations] = useState<boolean>(false);
  const [activeQuery, setActiveQuery] = useState<CopilotQueryResponse | null>(null);

  const runCopilotQuery = async (queryText: string, presetIdx?: number) => {
    setIsLoading(true);
    setErrorMsg(null);
    setShowAllCitations(false);
    setLastAttemptedQuery(queryText);
    setActiveQueryIndex(typeof presetIdx === 'number' ? presetIdx : -1);
    try {
      const result = await queryTallyCopilot(queryText);
      setActiveQuery(result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to query backend API');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customInput.trim() || isLoading) return;
    const queryText = customInput.trim();
    setCustomInput('');
    void runCopilotQuery(queryText);
  };

  const handleCopyText = async (text: string) => {
    const success = await copyToClipboard(text);
    if (success) {
      setCopiedAction(true);
      setTimeout(() => setCopiedAction(false), 2200);
    }
  };

  const renderSvgColumnChart = (metrics: { label: string; q3: number; q4: number; unit: string }[]) => {
    const moneyMetrics = metrics.filter((m) => m.unit === '₹');
    if (moneyMetrics.length === 0) return null;
    const maxVal = Math.max(...moneyMetrics.flatMap((m) => [m.q3, m.q4]), 1);

    return (
      <div className="bg-[#FAF9F6] rounded-xl border border-border-subtle p-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[11px] font-mono font-bold uppercase text-charcoal-muted">
            Q3 vs Q4 Financial Comparison (₹)
          </span>
          <span className="text-[10px] font-mono text-emerald-deep">SVG Telemetry Chart</span>
        </div>
        <svg viewBox="0 0 540 165" className="w-full h-40 overflow-visible" role="img" aria-label="Q3 vs Q4 financial bar chart">
          {[0, 0.25, 0.5, 0.75, 1].map((step) => {
            const y = 130 - step * 110;
            return (
              <g key={step}>
                <line x1="36" y1={y} x2="525" y2={y} stroke="#E2E8F0" strokeDasharray="3 3" />
                <text x="30" y={y + 3} textAnchor="end" className="fill-slate-400 text-[9px] font-mono">
                  {Math.round((maxVal * step) / 100000)}L
                </text>
              </g>
            );
          })}
          {moneyMetrics.map((m, idx) => {
            const groupX = 72 + idx * 155;
            const q3H = Math.max(4, (m.q3 / maxVal) * 110);
            const q4H = Math.max(4, (m.q4 / maxVal) * 110);
            return (
              <g key={m.label}>
                <rect x={groupX} y={130 - q3H} width="32" height={q3H} rx="4" fill="#94A3B8" />
                <rect x={groupX + 38} y={130 - q4H} width="32" height={q4H} rx="4" fill="#0F766E" />
                <text x={groupX + 16} y={125 - q3H} textAnchor="middle" className="fill-slate-600 text-[9px] font-mono">
                  {formatINR(m.q3, true)}
                </text>
                <text x={groupX + 54} y={125 - q4H} textAnchor="middle" className="fill-emerald-800 font-bold text-[9px] font-mono">
                  {formatINR(m.q4, true)}
                </text>
                <text x={groupX + 35} y="148" textAnchor="middle" className="fill-slate-700 font-semibold text-[10px]">
                  {m.label.replace('Gross ', '').replace(' (COGS)', '')}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    );
  };

  const companyLabel = backendHealth?.company?.companyName || 'No Company Configured';

  return (
    <div className="bg-white rounded-2xl border border-border-subtle shadow-card overflow-hidden">
      <div className="bg-slate-50 border-b border-border-subtle px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-emerald text-white flex items-center justify-center font-bold text-xs shadow-sm">
            T
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-xs sm:text-sm text-charcoal-deep">
                Tally Copilot ({companyLabel})
              </span>
              <span
                className={`w-2 h-2 rounded-full ${
                  backendHealth ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                }`}
              ></span>
            </div>
            <p className="text-[11px] text-charcoal-light font-mono">
              API: {describeApiTarget()} | SQLite Live Query Engine
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono px-2.5 py-1 rounded bg-white border border-slate-200 text-charcoal-muted flex items-center gap-1.5 shadow-sm">
            <Database className="w-3 h-3 text-emerald" />
            {activeQuery?.executionMs !== undefined
              ? `SQLite Query (${activeQuery.executionMs}ms)`
              : `${backendHealth?.counts?.debtorCount ?? 0} Debtors • ${backendHealth?.counts?.skuCount ?? 0} SKUs`}
          </span>
        </div>
      </div>

      <div className="p-4 sm:p-5 bg-[#FCFBFA] border-b border-border-subtle">
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-xs font-bold text-charcoal-deep uppercase tracking-wider font-mono flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-amber" /> Query Prompts:
          </span>
          <span className="text-[11px] text-charcoal-light">Executes directly against SQLite</span>
        </div>

        <div className="flex flex-wrap gap-2">
          {QUICK_PROMPTS.map((pill, idx) => (
            <button
              key={pill.label}
              onClick={() => void runCopilotQuery(pill.query, idx)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all duration-200 flex items-center gap-1.5 ${
                activeQueryIndex === idx
                  ? 'bg-emerald text-white shadow-sm shadow-emerald/30 border border-emerald'
                  : 'bg-white text-charcoal-deep hover:text-emerald hover:border-emerald/40 border border-border-subtle shadow-sm'
              }`}
            >
              <span>{pill.label}</span>
              <ArrowUpRight className="w-3 h-3 opacity-70" />
            </button>
          ))}
        </div>
      </div>

      <div className="p-4 sm:p-6 space-y-6 min-h-[360px] max-h-[640px] overflow-y-auto">
        {errorMsg && (
          <ErrorAlert
            title="Copilot Query Failed"
            message={errorMsg}
            onRetry={lastAttemptedQuery ? () => void runCopilotQuery(lastAttemptedQuery) : undefined}
          />
        )}

        {!activeQuery && !isLoading && !errorMsg && (
          <EmptyState
            icon={<Bot className="w-6 h-6" />}
            title="Ready to Query Synced Tally Ledgers"
            description="Select a query prompt above or type a natural-language question below. All figures, dates, and totals are computed from your live SQLite database."
          />
        )}

        {activeQuery && (
          <div className="flex items-start gap-3 justify-end">
            <div className="max-w-2xl bg-charcoal-deep text-white rounded-2xl rounded-tr-none px-4 py-3 shadow-sm text-xs sm:text-sm">
              <p className="font-medium text-slate-100">{activeQuery.query}</p>
              <div className="mt-1 flex items-center justify-end gap-1.5 text-[10px] text-slate-400 font-mono">
                <Clock className="w-3 h-3" />
                <span>{activeQuery.timestamp}</span>
              </div>
            </div>
          </div>
        )}

        {isLoading ? (
          <div className="rounded-xl border border-border-subtle overflow-hidden">
            <TableSkeleton rows={4} columns={5} label="Running parameterized SQLite aggregation..." />
          </div>
        ) : (
          activeQuery && (
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-xl bg-emerald text-white flex-shrink-0 flex items-center justify-center shadow-sm">
                <Bot className="w-4 h-4" />
              </div>

              <div className="flex-1 space-y-4">
                <div className="bg-emerald-tint/60 rounded-xl p-4 border border-emerald/20 text-xs sm:text-sm text-charcoal-deep space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-emerald-deep text-xs font-mono uppercase tracking-wider flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber" /> Grounded Database Synthesis
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {activeQuery.dateRange && (activeQuery.dateRange.minDate || activeQuery.dateRange.maxDate) && (
                        <span className="text-[10px] font-mono text-charcoal-deep bg-white px-2 py-0.5 rounded border border-emerald/20">
                          Dates: {activeQuery.dateRange.minDate || '—'} → {activeQuery.dateRange.maxDate || '—'}
                        </span>
                      )}
                      <span className="text-[10px] font-mono text-emerald-deep bg-white px-2 py-0.5 rounded border border-emerald/20">
                        {activeQuery.citations?.length ?? 0} Source Record(s)
                      </span>
                    </div>
                  </div>
                  <p className="leading-relaxed font-normal text-charcoal-deep">{activeQuery.aiSummary}</p>

                  {activeQuery.aggregates && activeQuery.aggregates.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                      {activeQuery.aggregates.map((agg) => (
                        <div key={agg.label} className="bg-white rounded-lg px-2.5 py-2 border border-emerald/20">
                          <span className="block text-[10px] font-mono text-charcoal-light uppercase">
                            {agg.label}
                          </span>
                          <span className="text-xs font-mono font-bold text-charcoal-deep">{agg.value}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {activeQuery.queryPlan && (
                    <div className="pt-2 border-t border-emerald/15 text-[10px] font-mono text-emerald-deep/90 space-y-1">
                      {activeQuery.sourceTables && activeQuery.sourceTables.length > 0 && (
                        <div>
                          <span className="font-bold">Tables Queried:</span>{' '}
                          <span>{activeQuery.sourceTables.join(', ')}</span>
                        </div>
                      )}
                      <div>
                        <span className="font-bold">Parameterized SQL:</span>{' '}
                        <code className="bg-white/80 px-1.5 py-0.5 rounded break-all">{activeQuery.queryPlan}</code>
                        {activeQuery.queryParams && activeQuery.queryParams.length > 0 && (
                          <span className="ml-2 text-charcoal-muted">
                            Params: {JSON.stringify(activeQuery.queryParams)}
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {activeQuery.citations && activeQuery.citations.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex flex-wrap gap-1.5">
                        {(showAllCitations
                          ? activeQuery.citations
                          : activeQuery.citations.slice(0, 8)
                        ).map((c, cIdx) => (
                          <span
                            key={cIdx}
                            className="px-2 py-0.5 rounded bg-white border border-emerald/20 text-[10px] font-mono text-charcoal-deep"
                          >
                            {c.entityType}#{c.id}: {c.label}
                            {c.date ? ` • ${c.date}` : ''}
                            {typeof c.amount === 'number' ? ` • ${formatINR(c.amount)}` : ''}
                          </span>
                        ))}
                      </div>
                      {activeQuery.citations.length > 8 && (
                        <button
                          type="button"
                          onClick={() => setShowAllCitations((v) => !v)}
                          className="text-[10px] font-mono font-bold text-emerald-deep underline hover:text-emerald"
                        >
                          {showAllCitations
                            ? 'Show fewer citations'
                            : `View all ${activeQuery.citations.length} cited source records`}
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {activeQuery.type === 'table' && activeQuery.tableData && (
                  <div className="rounded-xl border border-border-subtle overflow-hidden shadow-sm bg-white">
                    <div className="px-4 py-2.5 bg-slate-50 border-b border-border-subtle flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-charcoal-deep flex items-center gap-1.5 font-mono">
                        <Table className="w-3.5 h-3.5 text-emerald" /> {activeQuery.pillLabel}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-charcoal-light font-mono">
                          {activeQuery.tableData.rows.length} Records Returned
                        </span>
                        <CsvExportButton
                          onClick={() =>
                            exportToCsv(
                              `copilot_${activeQuery.category}_${new Date().toISOString().slice(0, 10)}.csv`,
                              activeQuery.tableData!.headers,
                              [
                                ...activeQuery.tableData!.rows,
                                ...(activeQuery.tableData!.totalRow ? [activeQuery.tableData!.totalRow] : []),
                              ]
                            )
                          }
                          label="Export CSV"
                        />
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="bg-slate-100/70 text-charcoal-muted font-mono uppercase text-[10px] tracking-wider border-b border-border-subtle">
                            {activeQuery.tableData.headers.map((hdr, hIdx) => (
                              <th key={hIdx} className="px-4 py-2.5 font-semibold">
                                {hdr}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono text-[11px] font-mono-numbers">
                          {activeQuery.tableData.rows.map((row, rIdx) => (
                            <tr key={rIdx} className="hover:bg-slate-50/70 transition-colors">
                              {row.map((cell, cIdx) => {
                                const isLastCol = cIdx === row.length - 1;
                                if (isLastCol && activeQuery.category === 'receivables') {
                                  return (
                                    <td key={cIdx} className="px-4 py-3">
                                      <button
                                        onClick={() =>
                                          void runCopilotQuery(
                                            `Draft a polite payment reminder WhatsApp/email for ${String(row[0]).split(' (')[0]}`,
                                            2
                                          )
                                        }
                                        className="px-2.5 py-1 rounded-md bg-emerald-tint hover:bg-emerald text-emerald-deep hover:text-white font-sans font-bold text-[10px] border border-emerald/30 transition-colors"
                                      >
                                        Draft Reminder
                                      </button>
                                    </td>
                                  );
                                }
                                return (
                                  <td
                                    key={cIdx}
                                    className={`px-4 py-3 ${
                                      cIdx === 0
                                        ? 'font-semibold text-charcoal-deep font-sans'
                                        : cIdx === 2
                                        ? 'font-bold text-rose-600'
                                        : cIdx === 4
                                        ? 'text-amber-deep font-semibold'
                                        : 'text-charcoal-muted'
                                    }`}
                                  >
                                    {cell}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                          {activeQuery.tableData.totalRow && (
                            <tr className="bg-slate-100/90 font-bold text-charcoal-deep border-t-2 border-slate-300">
                              {activeQuery.tableData.totalRow.map((val, tIdx) => (
                                <td
                                  key={tIdx}
                                  className={`px-4 py-2.5 ${
                                    tIdx === 0
                                      ? 'font-sans'
                                      : tIdx === 2
                                      ? 'text-rose-600'
                                      : 'text-charcoal-muted'
                                  }`}
                                >
                                  {val}
                                </td>
                              ))}
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {activeQuery.type === 'chart' && activeQuery.chartData && (
                  <div className="rounded-xl border border-border-subtle bg-white p-5 shadow-sm space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border-subtle">
                      <span className="font-bold text-xs sm:text-sm text-charcoal-deep flex items-center gap-2">
                        <BarChart3 className="w-4 h-4 text-emerald" />
                        {activeQuery.chartData.title}
                      </span>
                      <div className="flex items-center gap-3 text-xs font-mono">
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-3 h-3 rounded bg-slate-400"></span> Q3
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span className="w-3 h-3 rounded bg-emerald"></span> Q4
                        </span>
                      </div>
                    </div>

                    {renderSvgColumnChart(activeQuery.chartData.metrics)}

                    <div className="space-y-4 pt-1">
                      {activeQuery.chartData.metrics.map((metric, mIdx) => {
                        const maxVal = Math.max(metric.q3, metric.q4, 1) * 1.15;
                        const q3Pct = (metric.q3 / maxVal) * 100;
                        const q4Pct = (metric.q4 / maxVal) * 100;
                        const diff = metric.q4 - metric.q3;
                        const pctDiff = metric.q3 > 0 ? ((diff / metric.q3) * 100).toFixed(1) : '0.0';

                        return (
                          <div key={mIdx} className="space-y-1.5 text-xs">
                            <div className="flex justify-between items-center">
                              <span className="font-medium text-charcoal-deep font-sans">{metric.label}</span>
                              <div className="flex items-center gap-2 font-mono text-[11px]">
                                <span className="text-charcoal-light">
                                  Q3: {metric.unit === '₹' ? formatINR(metric.q3) : `${metric.q3} ${metric.unit}`}
                                </span>
                                <span className="font-bold text-emerald">
                                  Q4: {metric.unit === '₹' ? formatINR(metric.q4) : `${metric.q4} ${metric.unit}`}
                                </span>
                                <span
                                  className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${
                                    diff >= 0
                                      ? 'bg-emerald-tint text-emerald-deep'
                                      : 'bg-rose-50 text-rose-600'
                                  }`}
                                >
                                  {diff >= 0 ? `+${pctDiff}%` : `${pctDiff}%`}
                                </span>
                              </div>
                            </div>

                            <div className="h-4 bg-slate-100 rounded-md overflow-hidden relative flex flex-col justify-center gap-0.5 p-0.5">
                              <div
                                className="h-1.5 bg-slate-400 rounded-full transition-all duration-500"
                                style={{ width: `${q3Pct}%` }}
                              />
                              <div
                                className="h-1.5 bg-emerald rounded-full transition-all duration-500 shadow-sm"
                                style={{ width: `${q4Pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="p-3 bg-amber-tint/60 rounded-lg border border-amber/20 text-xs text-amber-deep">
                      <p className="font-semibold">{activeQuery.chartData.notes}</p>
                    </div>
                  </div>
                )}

                {activeQuery.type === 'action_card' && activeQuery.actionTemplate && (
                  <div className="rounded-xl border border-emerald/30 bg-emerald-tint/20 p-4 sm:p-5 shadow-sm space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-emerald/20">
                      <div className="flex items-center gap-2 text-xs font-bold text-emerald-deep">
                        <MessageSquare className="w-4 h-4 text-emerald" />
                        <span>WhatsApp &amp; Email Follow-Up Draft</span>
                      </div>
                      <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-white text-emerald font-semibold border border-emerald/20">
                        Amount: {formatINR(activeQuery.actionTemplate.amount)} (
                        {activeQuery.actionTemplate.daysOverdue} Days Overdue)
                      </span>
                    </div>

                    <div className="bg-white rounded-xl p-4 border border-border-subtle shadow-sm space-y-2">
                      <div className="flex items-center justify-between text-xs pb-2 border-b border-slate-100">
                        <span className="font-semibold text-charcoal-muted">Recipient:</span>
                        <span className="font-mono text-charcoal-deep font-bold">
                          {activeQuery.actionTemplate.recipient}
                        </span>
                      </div>

                      <div className="pt-2 text-charcoal-deep whitespace-pre-line leading-relaxed bg-slate-50 p-3 rounded-lg border border-slate-200/60 font-mono text-[11px]">
                        {activeQuery.actionTemplate.body}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        onClick={() => void handleCopyText(activeQuery.actionTemplate!.body)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-emerald text-white hover:bg-emerald-deep shadow-sm transition-all"
                      >
                        {copiedAction ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-white" />
                            Copied to Clipboard!
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy Message Text
                          </>
                        )}
                      </button>

                      {activeQuery.actionTemplate.phone && (
                        <a
                          href={`https://wa.me/${activeQuery.actionTemplate.phone.replace(/\D/g, '')}?text=${encodeURIComponent(activeQuery.actionTemplate.body)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold bg-[#25D366] text-white hover:bg-[#20ba5a] shadow-sm transition-colors"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          Open WhatsApp Web
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}

                      <a
                        href={`mailto:?subject=${encodeURIComponent(activeQuery.actionTemplate.subject || 'Payment Reminder')}&body=${encodeURIComponent(activeQuery.actionTemplate.body)}`}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-white text-charcoal-deep hover:bg-slate-100 border border-border-subtle transition-colors"
                      >
                        <Mail className="w-3.5 h-3.5 text-charcoal-light" />
                        Open Email Draft
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )
        )}
      </div>

      <div className="p-4 bg-slate-50 border-t border-border-subtle">
        <form onSubmit={handleCustomSubmit} className="flex items-center gap-2">
          <div className="relative flex-1">
            <input
              type="text"
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
              placeholder="Ask about overdue debtors, GSTR-2B ITC, SKU margin, or slow-moving stock..."
              className="w-full px-4 py-2.5 pl-10 rounded-xl text-xs sm:text-sm bg-white border border-border-subtle focus:outline-none focus:ring-2 focus:ring-emerald/40 focus:border-emerald transition-all"
            />
            <Bot className="w-4 h-4 text-emerald absolute left-3.5 top-3" />
          </div>

          <button
            type="submit"
            disabled={!customInput.trim() || isLoading}
            className="px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-emerald text-white hover:bg-emerald-deep disabled:opacity-50 disabled:cursor-not-allowed shadow-sm transition-all flex items-center gap-1.5"
          >
            <span>Query</span>
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>
        <p className="mt-2 text-[11px] text-charcoal-light font-mono text-center sm:text-left">
          Backed by SQLite Ledger Cache &amp; Tally Connector. Zero external cloud ledger exposure.
        </p>
      </div>
    </div>
  );
};
