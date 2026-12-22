import { CalendarClock, Lock, ShieldAlert } from 'lucide-react';
import { formatEatDate, isBackdateAllowedRole } from '../lib/eatTime';

interface TransactionDateFieldProps {
  label?: string;
  eatToday: string;
  userRole: string;
  value: string;
  onChange: (nextDate: string) => void;
  reason: string;
  onReasonChange: (nextReason: string) => void;
  className?: string;
}

export function TransactionDateField({
  label = 'Transaction Date (EAT)',
  eatToday,
  userRole,
  value,
  onChange,
  reason,
  onReasonChange,
  className = '',
}: TransactionDateFieldProps) {
  const canBackdate = isBackdateAllowedRole(userRole);
  const effectiveValue = value || eatToday;
  const isBackdated = effectiveValue < eatToday;

  if (!canBackdate) {
    return (
      <div className={className}>
        <label className="block text-xs font-semibold text-slate-600 mb-1">
          {label}
        </label>
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700">
          <span className="inline-flex items-center gap-1.5 font-medium tabular-nums">
            <CalendarClock className="w-3.5 h-3.5 text-slate-500" />
            {formatEatDate(eatToday, 'dmy')} · Today (EAT)
          </span>
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
            <Lock className="w-3 h-3" />
            Locked
          </span>
        </div>
        <p className="mt-1 text-[11px] text-slate-500">
          Server time (Africa/Dar_es_Salaam). Only Company Admin and root_mandate may backdate.
        </p>
      </div>
    );
  }

  return (
    <div className={`space-y-2 ${className}`}>
      <div>
        <label className="block text-xs font-semibold text-slate-600 mb-1">
          {label}
        </label>
        <input
          type="date"
          value={effectiveValue}
          max={eatToday}
          onChange={(e) => {
            const next = e.target.value;
            if (next && next > eatToday) {
              onChange(eatToday);
              return;
            }
            onChange(next || eatToday);
          }}
          className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500"
        />
        <p className="mt-1 text-[11px] text-slate-500">
          Default: Today {formatEatDate(eatToday, 'dmy')} (EAT). Past dates only — future transaction dates are blocked.
        </p>
      </div>

      {isBackdated && (
        <div className="p-2.5 rounded-lg border border-amber-300 bg-amber-50 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            Backdated to {formatEatDate(effectiveValue, 'dmy')} — real submission timestamp remains unchanged in Audit Trail.
          </div>
          <input
            type="text"
            required
            value={reason}
            onChange={(e) => onReasonChange(e.target.value)}
            placeholder="Required reason for backdating this transaction..."
            className="w-full px-2.5 py-1.5 rounded border border-amber-300 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
        </div>
      )}
    </div>
  );
}
