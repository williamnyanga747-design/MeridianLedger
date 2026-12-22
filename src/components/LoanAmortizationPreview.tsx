import { useState } from 'react';
import { ChevronDown, ChevronUp, Info } from 'lucide-react';
import { formatDdMmYyyy, formatMoney, formatNumeric } from '../lib/format';
import {
  generateRepaymentSchedule,
  roundMoney,
  type InterestMethod,
  type RepaymentFrequency,
} from '../lib/loanEngine';

interface LoanAmortizationPreviewProps {
  principal: number;
  annualInterestRatePct: number;
  termCount: number;
  frequency: RepaymentFrequency;
  interestMethod: InterestMethod;
  processingFeeRatePct?: number;
  gracePeriodDays?: number;
  currency?: string;
  startDate?: string;
  firstPaymentOnStartDate?: boolean;
  onChangeInterestMethod?: (method: InterestMethod) => void;
  onChangeFrequency?: (freq: RepaymentFrequency) => void;
}

export function LoanAmortizationPreview({
  principal,
  annualInterestRatePct,
  termCount,
  frequency,
  interestMethod,
  processingFeeRatePct = 0,
  gracePeriodDays = 0,
  currency = 'TZS',
  startDate = '2026-12-18',
  firstPaymentOnStartDate = false,
  onChangeInterestMethod,
  onChangeFrequency,
}: LoanAmortizationPreviewProps) {
  const [expanded, setExpanded] = useState(true);

  const safePrincipal = Math.max(0, Number.isFinite(principal) ? principal : 0);
  const safeRate = Math.max(0, Number.isFinite(annualInterestRatePct) ? annualInterestRatePct : 0);
  const safeTerm = Math.max(1, Math.min(360, Math.floor(termCount) || 1));

  const flatSchedule = generateRepaymentSchedule({
    principal: safePrincipal,
    annualInterestRatePct: safeRate,
    termCount: safeTerm,
    frequency,
    interestMethod: 'FLAT',
    disbursedDate: startDate,
    gracePeriodDays,
    processingFeeRatePct,
    roundingMode: 'THOUSANDS_HUNDREDS',
    firstPaymentOnStartDate,
  });

  const reducingSchedule = generateRepaymentSchedule({
    principal: safePrincipal,
    annualInterestRatePct: safeRate,
    termCount: safeTerm,
    frequency,
    interestMethod: 'REDUCING_BALANCE',
    disbursedDate: startDate,
    gracePeriodDays,
    processingFeeRatePct,
    roundingMode: 'THOUSANDS_HUNDREDS',
    firstPaymentOnStartDate,
  });

  const activeSchedule = interestMethod === 'FLAT' ? flatSchedule : reducingSchedule;
  const firstInst = activeSchedule.installments[0]?.totalDue ?? 0;
  const lastInst =
    activeSchedule.installments[activeSchedule.installments.length - 1]?.totalDue ?? 0;
  const netDisbursement = Math.max(0, roundMoney(safePrincipal - activeSchedule.processingFee));

  let runningBalance = activeSchedule.totalPayable;

  return (
    <div className="border border-slate-200 rounded-lg bg-slate-50/60 overflow-hidden text-xs">
      {/* Header */}
      <div className="px-4 py-3 bg-white border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold text-slate-900">
            Pre-Submission Amortization Review
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
            <Info className="w-3 h-3 text-sky-600 shrink-0" />
            <span>
              Method: <strong>{interestMethod === 'FLAT' ? 'Flat Rate' : 'Reducing Balance'}</strong> ·
              Installments rounded to <strong>1,000</strong>; final or under-1,000 rounded to <strong>100</strong>.
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onChangeFrequency && (
            <select
              aria-label="Repayment Frequency"
              value={frequency}
              onChange={(e) => onChangeFrequency(e.target.value as RepaymentFrequency)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-800"
            >
              <option value="MONTHLY">Monthly</option>
              <option value="WEEKLY">Weekly</option>
              <option value="DAILY">Daily</option>
            </select>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
          >
            <span>{expanded ? 'Hide Schedule' : 'Show Full Schedule'}</span>
            {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Deductions & Summary KPI Strip */}
      <div className="px-4 py-3 bg-white border-b border-slate-200 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-[11px]">
        <div>
          <span className="text-slate-500 block">Principal Requested</span>
          <span className="font-mono font-semibold text-slate-900 tabular-nums">
            {formatMoney(activeSchedule.principal, currency)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Processing Fee ({processingFeeRatePct}%)</span>
          <span className="font-mono font-semibold text-amber-700 tabular-nums">
            {formatMoney(activeSchedule.processingFee, currency)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Net Disbursement</span>
          <span className="font-mono font-semibold text-sky-700 tabular-nums">
            {formatMoney(netDisbursement, currency)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Regular Installment</span>
          <span className="font-mono font-semibold text-slate-900 tabular-nums">
            {formatMoney(firstInst, currency)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Final Installment</span>
          <span className="font-mono font-semibold text-slate-900 tabular-nums">
            {formatMoney(lastInst, currency)}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Total Payable (P+I)</span>
          <span className="font-mono font-semibold text-emerald-700 tabular-nums">
            {formatMoney(activeSchedule.totalPayable, currency)}
          </span>
        </div>
      </div>

      {/* Full Amortization Table */}
      {expanded && (
        <div className="overflow-x-auto max-h-72 bg-white">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-semibold text-slate-700">
                <th className="py-2 px-3">#</th>
                <th className="py-2 px-3">Due Date</th>
                <th className="py-2 px-3 text-right">Principal</th>
                <th className="py-2 px-3 text-right">Interest</th>
                <th className="py-2 px-3 text-right">Installment Due</th>
                <th className="py-2 px-3 text-right">Remaining Balance</th>
                <th className="py-2 px-3">Rounding Basis</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {activeSchedule.installments.map((row) => {
                const isLast = row.installmentNumber === activeSchedule.installments.length;
                runningBalance = Math.max(0, roundMoney(runningBalance - row.totalDue));
                const isHundredsBasis = row.totalDue > 0 && row.totalDue % 1000 !== 0;
                return (
                  <tr
                    key={row.installmentNumber}
                    className={isLast ? 'bg-amber-50/50 font-medium' : 'hover:bg-slate-50/70'}
                  >
                    <td className="py-1.5 px-3 font-mono text-slate-700">
                      {row.installmentNumber}
                    </td>
                    <td className="py-1.5 px-3 font-mono text-slate-600">
                      {formatDdMmYyyy(row.dueDate)}
                    </td>
                    <td className="py-1.5 px-3 text-right font-mono tabular-nums">
                      {formatNumeric(row.principalDue, 0)}
                    </td>
                    <td className="py-1.5 px-3 text-right font-mono tabular-nums">
                      {formatNumeric(row.interestDue, 0)}
                    </td>
                    <td className="py-1.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {formatNumeric(row.totalDue, 0)}
                    </td>
                    <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {formatNumeric(runningBalance, 0)}
                    </td>
                    <td className="py-1.5 px-3 text-[11px] text-slate-500">
                      {isLast
                        ? isHundredsBasis
                          ? 'Final (100s)'
                          : 'Final (1,000s)'
                        : row.totalDue < 1000
                          ? '100s (< 1,000)'
                          : '1,000s'}
                    </td>
                  </tr>
                );
              })}
              <tr className="bg-amber-100/70 font-bold text-slate-900 border-t border-slate-300">
                <td colSpan={2} className="py-2 px-3">
                  TOTAL ({activeSchedule.installments.length} installments)
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums">
                  {formatNumeric(activeSchedule.principal, 0)}
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums">
                  {formatNumeric(activeSchedule.interestTotal, 0)}
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums">
                  {formatNumeric(activeSchedule.totalPayable, 0)}
                </td>
                <td className="py-2 px-3 text-right font-mono tabular-nums">0</td>
                <td className="py-2 px-3 text-[11px] font-normal text-slate-700">
                  Matures {formatDdMmYyyy(activeSchedule.maturityDate)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
