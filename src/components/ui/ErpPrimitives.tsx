import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200 mb-5 no-print">
      <div className="min-w-0">
        <h1 className="text-[19px] font-semibold tracking-tight text-[#0F1F2E] truncate">
          {title}
        </h1>
        {subtitle && (
          <p className="text-[12.5px] text-slate-500 mt-0.5 truncate">{subtitle}</p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>
      )}
    </div>
  );
}

export function KpiTile({
  label,
  value,
  subtext,
  tone = 'neutral',
  onClick,
}: {
  label: string;
  value: string;
  subtext?: string;
  tone?: 'neutral' | 'positive' | 'negative' | 'warning' | 'accent';
  onClick?: () => void;
}) {
  const valueTone =
    tone === 'positive'
      ? 'text-emerald-700'
      : tone === 'negative'
        ? 'text-red-700'
        : tone === 'warning'
          ? 'text-amber-700'
          : tone === 'accent'
            ? 'text-[#0B5D6B]'
            : 'text-[#0F1F2E]';
  const Wrapper = onClick ? 'button' : 'div';
  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`text-left bg-white border border-slate-200 rounded-md px-4 py-3.5 transition-colors ${
        onClick ? 'hover:border-[#0B5D6B]/50 hover:bg-slate-50/70 cursor-pointer' : ''
      }`}
    >
      <div className="text-[11.5px] font-medium text-slate-500 truncate">{label}</div>
      <div className={`mt-1.5 text-[18px] font-semibold font-mono tabular-nums tracking-tight ${valueTone}`}>
        {value}
      </div>
      {subtext && (
        <div className="mt-1 text-[11px] text-slate-500 truncate">{subtext}</div>
      )}
    </Wrapper>
  );
}

export function StatusText({ status }: { status?: string }) {
  const raw = (status || 'ACTIVE').toUpperCase();
  const label = raw.replace(/_/g, ' ');
  let color = 'text-slate-600';
  if (
    ['FINALISED', 'POSTED', 'PAID', 'MATCHED', 'EXACT MATCH', 'EXACT_MATCH', 'MANUALLY_MATCHED', 'ACTIVE', 'IMPORTED', 'RECONCILED', 'ELIGIBLE', 'BALANCED', 'MANUALLY_RECORDED_FILED'].includes(raw)
  ) {
    color = 'text-emerald-700';
  } else if (
    ['DRAFT', 'PARTIALLY_PAID', 'PARTIAL_MATCH', 'SUGGESTED', 'PENDING', 'PENDING_RECON', 'INTERNAL_DRAFT', 'READY_FOR_FILING', 'LOW STOCK', 'DATE_MISMATCH', 'PENDING_API'].includes(raw)
  ) {
    color = 'text-amber-700';
  } else if (
    ['CANCELLED', 'REVERSED', 'OVERDUE', 'UNMATCHED', 'MISMATCH', 'GSTIN_MISMATCH', 'INVOICE_NO_MISMATCH', 'TAXABLE_MISMATCH', 'GST_MISMATCH', 'MISSING_IN_BOOKS', 'MISSING_IN_2B', 'BLOCKED', 'INELIGIBLE', 'UNBALANCED'].includes(raw)
  ) {
    color = 'text-red-700';
  }
  return <span className={`text-[11.5px] font-semibold whitespace-nowrap ${color}`}>{label}</span>;
}

export function SectionCard({
  title,
  meta,
  actions,
  children,
  className = '',
  noPad = false,
}: {
  title?: string;
  meta?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  noPad?: boolean;
}) {
  return (
    <div className={`bg-white border border-slate-200 rounded-md overflow-hidden ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-200">
          <div className="min-w-0">
            {title && (
              <h2 className="text-[13.5px] font-semibold text-[#0F1F2E] truncate">{title}</h2>
            )}
            {meta && <p className="text-[11.5px] text-slate-500 mt-0.5 truncate">{meta}</p>}
          </div>
          {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
        </div>
      )}
      <div className={noPad ? '' : 'p-4'}>{children}</div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6">
      <div className="text-[14px] font-semibold text-[#0F1F2E]">{title}</div>
      <p className="text-[12.5px] text-slate-500 mt-1 max-w-md">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  destructive = false,
  withReason,
  reasonPlaceholder = 'Enter reason...',
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  withReason?: boolean;
  reasonPlaceholder?: string;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = React.useState('');
  React.useEffect(() => {
    if (open) setReason('');
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 no-print">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-md shadow-xl p-5">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-[15px] font-semibold text-[#0F1F2E]">{title}</h3>
          <button
            type="button"
            onClick={onCancel}
            className="p-1 text-slate-400 hover:text-slate-700"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-[13px] text-slate-600 mt-2 leading-relaxed">{message}</p>
        {withReason && (
          <div className="mt-3">
            <label className="block text-[12px] font-medium text-slate-700 mb-1">
              Reason (recorded in audit trail)
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={reasonPlaceholder}
              className="w-full px-3 py-2 text-[13px] border border-slate-300 rounded-md focus:outline-none focus:border-[#0B5D6B]"
            />
          </div>
        )}
        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-[12.5px] font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(reason.trim() || 'User confirmed')}
            className={`px-4 py-2 text-[12.5px] font-medium text-white rounded-md ${
              destructive
                ? 'bg-red-700 hover:bg-red-800'
                : 'bg-[#0B5D6B] hover:bg-[#084853]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ToastBanner({
  toast,
  onClose,
}: {
  toast: { type: 'success' | 'error' | 'info'; message: string } | null;
  onClose: () => void;
}) {
  if (!toast) return null;
  const Icon =
    toast.type === 'success'
      ? CheckCircle2
      : toast.type === 'error'
        ? AlertTriangle
        : Info;
  const cls =
    toast.type === 'success'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
      : toast.type === 'error'
        ? 'bg-red-50 border-red-200 text-red-900'
        : 'bg-sky-50 border-sky-200 text-sky-900';

  return (
    <div className="fixed bottom-4 right-4 z-50 max-w-md no-print">
      <div className={`flex items-start gap-2.5 px-4 py-3 border rounded-md shadow-lg text-[12.5px] ${cls}`}>
        <Icon className="w-4 h-4 shrink-0 mt-0.5" />
        <div className="flex-1 leading-snug">{toast.message}</div>
        <button type="button" onClick={onClose} className="opacity-70 hover:opacity-100">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

export const btnPrimary =
  'inline-flex items-center gap-1.5 px-3.5 py-2 text-[12.5px] font-medium text-white bg-[#0B5D6B] hover:bg-[#084853] rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed';
export const btnSecondary =
  'inline-flex items-center gap-1.5 px-3.5 py-2 text-[12.5px] font-medium text-[#0F1F2E] bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed';
export const btnDanger =
  'inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-md transition-colors whitespace-nowrap shrink-0';
export const inputCls =
  'w-full px-3 py-2 text-[13px] text-[#0F1F2E] bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0B5D6B] focus:ring-1 focus:ring-[#0B5D6B]';
export const labelCls = 'block text-[11.5px] font-medium text-slate-600 mb-1';
