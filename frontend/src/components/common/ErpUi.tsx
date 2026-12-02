import React from 'react';
import { AlertCircle, Download, RefreshCw } from 'lucide-react';

export type StatusVariant = 'success' | 'warning' | 'danger' | 'neutral' | 'info';

const BADGE_STYLES: Record<StatusVariant, string> = {
  success: 'bg-emerald-tint text-emerald-deep border-emerald/30',
  warning: 'bg-amber-tint text-amber-deep border-amber/30',
  danger: 'bg-rose-50 text-rose-700 border-rose-200',
  info: 'bg-sky-50 text-sky-800 border-sky-200',
  neutral: 'bg-slate-100 text-charcoal-muted border-slate-200',
};

export const StatusBadge: React.FC<{
  variant: StatusVariant;
  label: string;
  pulse?: boolean;
  title?: string;
}> = ({ variant, label, pulse = false, title }) => (
  <span
    title={title}
    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold border whitespace-nowrap ${
      BADGE_STYLES[variant]
    } ${pulse ? 'animate-pulse' : ''}`}
  >
    {label}
  </span>
);

export const KpiSkeleton: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4" aria-busy="true" aria-label="Loading metrics">
    {Array.from({ length: count }).map((_, idx) => (
      <div
        key={idx}
        className="p-4 rounded-xl bg-white border border-border-subtle animate-pulse space-y-2"
      >
        <div className="h-3 w-20 bg-slate-200 rounded" />
        <div className="h-6 w-28 bg-slate-200 rounded" />
      </div>
    ))}
  </div>
);

export const TableSkeleton: React.FC<{
  rows?: number;
  columns?: number;
  label?: string;
}> = ({ rows = 5, columns = 5, label = 'Loading records...' }) => (
  <div className="p-4 sm:p-5 space-y-3 bg-white" aria-busy="true" aria-label={label}>
    <div className="flex items-center justify-between">
      <div className="h-3 w-36 bg-slate-200 rounded animate-pulse" />
      <span className="text-[11px] font-mono text-charcoal-light">{label}</span>
    </div>
    <div className="space-y-2">
      {Array.from({ length: rows }).map((_, rIdx) => (
        <div
          key={rIdx}
          className="grid gap-3 py-2.5 border-t border-slate-100 animate-pulse"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: columns }).map((__, cIdx) => (
            <div
              key={cIdx}
              className={`h-3.5 bg-slate-200/80 rounded ${cIdx === 0 ? 'w-4/5' : 'w-2/3 ml-auto'}`}
            />
          ))}
        </div>
      ))}
    </div>
  </div>
);

export const EmptyState: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  compact?: boolean;
}> = ({ icon, title, description, action, compact = false }) => (
  <div
    className={`${
      compact ? 'p-6' : 'p-10'
    } rounded-xl border border-dashed border-slate-300 bg-slate-50/80 flex flex-col items-center justify-center text-center space-y-2.5`}
  >
    <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 shadow-sm flex items-center justify-center text-emerald">
      {icon}
    </div>
    <h4 className="text-xs sm:text-sm font-bold text-charcoal-deep">{title}</h4>
    <p className="text-xs text-charcoal-muted max-w-md leading-relaxed">{description}</p>
    {action && <div className="pt-1">{action}</div>}
  </div>
);

export const ErrorAlert: React.FC<{
  title?: string;
  message: string;
  onRetry?: () => void;
}> = ({ title = 'Action Needed', message, onRetry }) => (
  <div
    role="alert"
    className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex flex-wrap items-center justify-between gap-3"
  >
    <div className="flex items-start gap-2.5">
      <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-600 mt-0.5" />
      <div>
        <span className="font-bold block text-rose-900">{title}</span>
        <span>{message}</span>
      </div>
    </div>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-800 font-bold hover:bg-rose-100 transition-colors text-[11px]"
      >
        <RefreshCw className="w-3 h-3" />
        Retry
      </button>
    )}
  </div>
);

export const CsvExportButton: React.FC<{
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}> = ({ onClick, disabled = false, label = 'Export CSV' }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-mono font-bold bg-white border border-slate-200 text-charcoal-deep hover:border-emerald hover:text-emerald-deep disabled:opacity-40 disabled:cursor-not-allowed shadow-sm transition-colors"
  >
    <Download className="w-3.5 h-3.5 text-emerald" />
    <span>{label}</span>
  </button>
);
