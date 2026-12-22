import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  ImagePlus,
  Mail,
  Megaphone,
  Printer,
  Search,
  Send,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  downloadCsv,
  formatMoney,
  formatShortDate,
  getStatusLabelStyle,
} from '../lib/format';
import { formatEatDate, getEatTodayIso } from '../lib/eatTime';
import { TransactionDateField } from './TransactionDateField';
import {
  calculateAffordabilityPlan,
  generateRepaymentSchedule,
  isCompanyOwnerOrAdminRole,
  isPlatformAdminRole,
  isRootMandateRole,
  roundMoney,
  type InterestMethod,
  type RepaymentFrequency,
} from '../lib/loanEngine';
import { LoanAmortizationPreview } from './LoanAmortizationPreview';
import type {
  AdvertisedCustomer,
  Branch,
  Company,
  Customer,
  Loan,
  LoanApplicationPrefill,
  NavPanelId,
  UserProfile,
  WorkspaceData,
} from '../types/lrms';

interface CommonProps {
  data: WorkspaceData;
  companies: Company[];
  branches: Branch[];
  currentUser: UserProfile;
  selectedCompanyId: number | 'ALL';
  apiCall: (url: string, method: string, body?: unknown) => Promise<unknown>;
  onNavigate: (panel: NavPanelId) => void;
}

/* ============================================================================
 * 1. CUSTOMER PLAN CALCULATOR (Affordability & Term Comparison)
 * ============================================================================ */
export function CustomerPlanCalculatorPanel({
  data,
  companies,
  selectedCompanyId,
  onStartLoanApplication,
}: CommonProps & {
  onStartLoanApplication: (prefill: LoanApplicationPrefill) => void;
}) {
  const activeCompany =
    selectedCompanyId === 'ALL'
      ? companies[0]
      : companies.find((c) => c.id === selectedCompanyId) ?? companies[0];
  const currency = activeCompany?.currency ?? 'USD';

  const [monthlyIncome, setMonthlyIncome] = useState('2400');
  const [monthlyObligations, setMonthlyObligations] = useState('600');
  const [dsrPct, setDsrPct] = useState('45');
  const [interestRate, setInterestRate] = useState('18');
  const [interestMethod, setInterestMethod] = useState<InterestMethod>('REDUCING_BALANCE');
  const [frequency, setFrequency] = useState<RepaymentFrequency>('MONTHLY');
  const [feeRatePct, setFeeRatePct] = useState('2');
  const [selectedTerm, setSelectedTerm] = useState<number>(12);

  const termOptions = frequency === 'MONTHLY' ? [3, 6, 12, 18] : frequency === 'WEEKLY' ? [12, 24, 36, 52] : [30, 60, 90, 120];

  useEffect(() => {
    if (!termOptions.includes(selectedTerm)) {
      setSelectedTerm(termOptions[2] ?? termOptions[0]);
    }
  }, [frequency]);

  const plans = termOptions.map((termCount) =>
    calculateAffordabilityPlan({
      monthlyIncome: Number(monthlyIncome) || 0,
      monthlyObligations: Number(monthlyObligations) || 0,
      debtServiceRatioPct: Number(dsrPct) || 40,
      annualInterestRatePct: Number(interestRate) || 0,
      termCount,
      frequency,
      interestMethod,
      processingFeeRatePct: Number(feeRatePct) || 0,
    }),
  );

  const activePlan =
    plans.find((p) => p.termCount === selectedTerm) ?? plans[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Borrower Capacity &amp; Debt-Service Modeling
          </p>
          <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
            Customer Plan Calculator
          </h1>
        </div>
        <button
          type="button"
          disabled={activePlan.maxEligiblePrincipal <= 0}
          onClick={() =>
            onStartLoanApplication({
              principalRequested: String(Math.round(activePlan.maxEligiblePrincipal)),
              termCount: String(activePlan.termCount),
              interestRate,
              interestMethod,
              repaymentFrequency: frequency,
              purpose: 'Affordability-Verified Customer Plan',
            })
          }
          className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          Create Application From Plan
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Household Cashflow &amp; Product Rules
            </h2>
            {data.products.length > 0 && (
              <select
                aria-label="Apply loan product preset"
                defaultValue=""
                onChange={(e) => {
                  const p = data.products.find((item) => item.id === Number(e.target.value));
                  if (!p) return;
                  setInterestRate(p.interestRate);
                  setInterestMethod(p.interestMethod as InterestMethod);
                  setFrequency(p.repaymentFrequency as RepaymentFrequency);
                  setFeeRatePct(p.processingFeeRate);
                }}
                className="px-2.5 py-1 border border-slate-200 rounded bg-white text-xs"
              >
                <option value="">Load Product Preset...</option>
                {data.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.productName} ({p.interestRate}%)
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="plan-income">
                Monthly Gross / Net Income
              </label>
              <input
                id="plan-income"
                type="number"
                min="0"
                step="50"
                value={monthlyIncome}
                onChange={(e) => setMonthlyIncome(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="plan-oblig">
                Existing Monthly Obligations
              </label>
              <input
                id="plan-oblig"
                type="number"
                min="0"
                step="50"
                value={monthlyObligations}
                onChange={(e) => setMonthlyObligations(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="plan-dsr">
                Max Debt-Service Ratio (%)
              </label>
              <input
                id="plan-dsr"
                type="number"
                min="10"
                max="80"
                value={dsrPct}
                onChange={(e) => setDsrPct(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="plan-rate">
                Annual Interest Rate (%)
              </label>
              <input
                id="plan-rate"
                type="number"
                min="0"
                step="0.5"
                value={interestRate}
                onChange={(e) => setInterestRate(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="plan-method">
                Interest Method
              </label>
              <select
                id="plan-method"
                value={interestMethod}
                onChange={(e) => setInterestMethod(e.target.value as InterestMethod)}
                className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
              >
                <option value="REDUCING_BALANCE">Reducing Balance</option>
                <option value="FLAT">Flat Rate</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="plan-freq">
                Repayment Frequency
              </label>
              <select
                id="plan-freq"
                value={frequency}
                onChange={(e) => setFrequency(e.target.value as RepaymentFrequency)}
                className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
              >
                <option value="MONTHLY">Monthly</option>
                <option value="WEEKLY">Weekly</option>
                <option value="DAILY">Daily</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="plan-fee">
                Processing Fee (%)
              </label>
              <input
                id="plan-fee"
                type="number"
                min="0"
                step="0.25"
                value={feeRatePct}
                onChange={(e) => setFeeRatePct(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
              />
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-2">
            <div className="flex justify-between">
              <span className="text-slate-600">Net Disposable Monthly Cashflow</span>
              <span className="font-mono font-semibold text-slate-900">
                {formatMoney(activePlan.monthlyDisposableIncome, currency)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-600">Max Affordable Monthly Installment</span>
              <span className="font-mono font-semibold text-emerald-700">
                {formatMoney(activePlan.maxAffordableMonthlyPayment, currency)}
              </span>
            </div>
          </div>
        </div>

        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Eligible Loan Plans Across Terms (Click Row to Select)
            </h2>
            <span className="text-xs font-mono text-slate-500">{frequency}</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Term</th>
                  <th className="py-2.5 px-4 text-right">Target Installment</th>
                  <th className="py-2.5 px-4 text-right">Max Eligible Principal</th>
                  <th className="py-2.5 px-4 text-right">Est. Interest</th>
                  <th className="py-2.5 px-4 text-right">Total Payable</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {plans.map((p) => {
                  const selected = p.termCount === activePlan.termCount;
                  return (
                    <tr
                      key={p.termCount}
                      onClick={() => setSelectedTerm(p.termCount)}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-slate-900 text-white' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-3 px-4 font-mono font-medium">
                        {p.termCount} periods
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatMoney(p.targetInstallmentAmount, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                        {formatMoney(p.maxEligiblePrincipal, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatMoney(p.totalInterest, currency)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                        {formatMoney(p.totalPayable, currency)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="p-5 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
            <div>
              <span className="text-slate-500 block">Selected Plan Term</span>
              <span className="font-mono font-semibold text-slate-900">
                {activePlan.termCount} {frequency.toLowerCase()}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Recommended Principal</span>
              <span className="font-mono font-semibold text-slate-900">
                {formatMoney(activePlan.maxEligiblePrincipal, currency)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Processing Fee</span>
              <span className="font-mono font-semibold text-slate-900">
                {formatMoney(activePlan.processingFee, currency)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Installment Cap</span>
              <span className="font-mono font-semibold text-emerald-700">
                {formatMoney(activePlan.targetInstallmentAmount, currency)}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. LOAN CALCULATOR (Full Amortization Generator & Printable Preview)
 * ============================================================================ */
export function LoanCalculatorPanel({
  data,
  companies,
  selectedCompanyId,
  onStartLoanApplication,
}: CommonProps & {
  onStartLoanApplication: (prefill: LoanApplicationPrefill) => void;
}) {
  const activeCompany =
    selectedCompanyId === 'ALL'
      ? companies[0]
      : companies.find((c) => c.id === selectedCompanyId) ?? companies[0];
  const currency = activeCompany?.currency ?? 'USD';

  const [principal, setPrincipal] = useState('5000');
  const [annualRate, setAnnualRate] = useState('18');
  const [termCount, setTermCount] = useState('12');
  const [frequency, setFrequency] = useState<RepaymentFrequency>('MONTHLY');
  const [interestMethod, setInterestMethod] = useState<InterestMethod>('REDUCING_BALANCE');
  const [graceDays, setGraceDays] = useState('0');
  const [feePct, setFeePct] = useState('2');
  const [startDate, setStartDate] = useState(() => getEatTodayIso());

  const schedule = generateRepaymentSchedule({
    principal: Math.max(1, Number(principal) || 1000),
    annualInterestRatePct: Math.max(0, Number(annualRate) || 0),
    termCount: Math.max(1, Math.min(360, Number(termCount) || 1)),
    frequency,
    interestMethod,
    disbursedDate: startDate || getEatTodayIso(),
    gracePeriodDays: Math.max(0, Number(graceDays) || 0),
    processingFeeRatePct: Math.max(0, Number(feePct) || 0),
  });

  const firstInstallment = schedule.installments[0]?.totalDue ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 no-print">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Flat &amp; Reducing-Balance Schedule Simulator
          </p>
          <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
            Loan Calculator
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              downloadCsv(
                `loan-schedule-${startDate}.csv`,
                ['Installment #', 'Due Date', 'Principal Due', 'Interest Due', 'Total Due'],
                schedule.installments.map((i) => [
                  i.installmentNumber,
                  i.dueDate,
                  i.principalDue.toFixed(2),
                  i.interestDue.toFixed(2),
                  i.totalDue.toFixed(2),
                ]),
              )
            }
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Schedule CSV</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Quote</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onStartLoanApplication({
                principalRequested: principal,
                termCount,
                interestRate: annualRate,
                interestMethod,
                repaymentFrequency: frequency,
                purpose: 'Calculated Loan Quote',
              })
            }
            className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            Start Loan Application
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs no-print">
        <div>
          <label className="block font-medium text-slate-700 mb-1" htmlFor="calc-prod">
            Load Product Template
          </label>
          <select
            id="calc-prod"
            defaultValue=""
            onChange={(e) => {
              const p = data.products.find((item) => item.id === Number(e.target.value));
              if (!p) return;
              setAnnualRate(p.interestRate);
              setTermCount(String(p.defaultTerm));
              setFrequency(p.repaymentFrequency as RepaymentFrequency);
              setInterestMethod(p.interestMethod as InterestMethod);
              setGraceDays(String(p.gracePeriodDays));
              setFeePct(p.processingFeeRate);
            }}
            className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
          >
            <option value="">Custom Parameters</option>
            {data.products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.productName}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1" htmlFor="calc-prin">
            Principal Amount
          </label>
          <input
            id="calc-prin"
            type="number"
            min="1"
            step="50"
            value={principal}
            onChange={(e) => setPrincipal(e.target.value)}
            className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1" htmlFor="calc-rate">
            Annual Interest Rate (%)
          </label>
          <input
            id="calc-rate"
            type="number"
            min="0"
            step="0.5"
            value={annualRate}
            onChange={(e) => setAnnualRate(e.target.value)}
            className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1" htmlFor="calc-term">
            Number of Installments
          </label>
          <input
            id="calc-term"
            type="number"
            min="1"
            max="360"
            value={termCount}
            onChange={(e) => setTermCount(e.target.value)}
            className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
          />
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1" htmlFor="calc-method">
            Interest Method
          </label>
          <select
            id="calc-method"
            value={interestMethod}
            onChange={(e) => setInterestMethod(e.target.value as InterestMethod)}
            className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
          >
            <option value="REDUCING_BALANCE">Reducing Balance</option>
            <option value="FLAT">Flat Interest</option>
          </select>
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1" htmlFor="calc-freq">
            Frequency
          </label>
          <select
            id="calc-freq"
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as RepaymentFrequency)}
            className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
          >
            <option value="MONTHLY">Monthly</option>
            <option value="WEEKLY">Weekly</option>
            <option value="DAILY">Daily</option>
          </select>
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1" htmlFor="calc-fee">
            Processing Fee (%) &amp; Grace Days
          </label>
          <div className="grid grid-cols-2 gap-2">
            <input
              id="calc-fee"
              type="number"
              min="0"
              step="0.25"
              value={feePct}
              onChange={(e) => setFeePct(e.target.value)}
              className="w-full px-2.5 py-2 border border-slate-200 rounded-md font-mono"
            />
            <input
              aria-label="Grace period days"
              type="number"
              min="0"
              value={graceDays}
              onChange={(e) => setGraceDays(e.target.value)}
              className="w-full px-2.5 py-2 border border-slate-200 rounded-md font-mono"
            />
          </div>
        </div>
        <div>
          <label className="block font-medium text-slate-700 mb-1" htmlFor="calc-date">
            Disbursement Date
          </label>
          <input
            id="calc-date"
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">First Installment</p>
          <p className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {formatMoney(firstInstallment, currency)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Total Interest</p>
          <p className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {formatMoney(schedule.interestTotal, currency)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Processing Fee</p>
          <p className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {formatMoney(schedule.processingFee, currency)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Total Payable</p>
          <p className="text-lg font-semibold text-emerald-700 font-mono tabular-nums mt-1">
            {formatMoney(schedule.totalPayable, currency)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Maturity Date</p>
          <p className="text-lg font-semibold text-slate-900 font-mono mt-1">
            {schedule.maturityDate}
          </p>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden print-only-surface">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Simulated Amortization Schedule ({schedule.installments.length} Installments)
            </h2>
            <p className="text-[11px] text-slate-500">
              Repayments rounded to 1,000 (maelfu); final installment / under 1,000 rounded to 100 (mamoja/mamia).
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500">
            {interestMethod} · {annualRate}% p.a.
          </span>
        </div>
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">#</th>
                <th className="py-2.5 px-4">Due Date</th>
                <th className="py-2.5 px-4 text-right">Principal</th>
                <th className="py-2.5 px-4 text-right">Interest</th>
                <th className="py-2.5 px-4 text-right">Total Installment</th>
                <th className="py-2.5 px-4 text-right">Remaining Balance</th>
                <th className="py-2.5 px-4">Rounding Basis</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(() => {
                let remBal = schedule.totalPayable;
                return schedule.installments.map((row) => {
                  const isLast = row.installmentNumber === schedule.installments.length;
                  remBal = Math.max(0, roundMoney(remBal - row.totalDue));
                  const isHundreds = row.totalDue > 0 && row.totalDue % 1000 !== 0;
                  return (
                    <tr
                      key={row.installmentNumber}
                      className={isLast ? 'bg-amber-50/50 font-medium' : 'hover:bg-slate-50/70'}
                    >
                      <td className="py-2 px-4 font-mono">{row.installmentNumber}</td>
                      <td className="py-2 px-4 font-mono text-slate-600">{row.dueDate}</td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums">
                        {formatMoney(row.principalDue, currency)}
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums">
                        {formatMoney(row.interestDue, currency)}
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                        {formatMoney(row.totalDue, currency)}
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-700">
                        {formatMoney(remBal, currency)}
                      </td>
                      <td className="py-2 px-4 text-[11px] text-slate-500">
                        {isLast
                          ? isHundreds
                            ? 'Final (100s)'
                            : 'Final (1,000s)'
                          : row.totalDue < 1000
                            ? '100s (< 1,000)'
                            : '1,000s'}
                      </td>
                    </tr>
                  );
                });
              })()}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 3. PROCESS LOAN DESK (Unified Intake, Stage Pipeline & Quick Actions)
 * ============================================================================ */
const LOAN_PURPOSES = [
  'Agriculture',
  'Business',
  'Education',
  'Emergency',
  'Medical',
  'Personal',
  'Home Improvement',
  'Other',
];

const BANK_OPTIONS = [
  'NMB',
  'CRDB',
  'NBC',
  'Equity',
  'ABSA',
  'Exim',
  'Stanbic',
  'Azania',
  'TCB',
  'M-Pesa',
  'Airtel Money',
  'Tigo Pesa',
  'HaloPesa',
  'Other',
];

const COMMON_TERMS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 18, 24, 36, 48, 60];

const ALLOWED_PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const MAX_PHOTO_BYTES = 1024 * 1024; // 1MB

function ageFromDob(dob: string | undefined): string {
  if (!dob) return '30';
  const year = Number(dob.slice(0, 4));
  if (!Number.isFinite(year) || year < 1900 || year > new Date().getFullYear()) return '30';
  const computed = new Date().getFullYear() - year;
  return String(Math.max(18, Math.min(90, computed)));
}

function dobFromAge(ageStr: string): string {
  const age = Math.max(18, Math.min(90, Number(ageStr) || 30));
  const birthYear = new Date().getFullYear() - age;
  return `${birthYear}-01-01`;
}

function getInitials(firstName: string, lastName: string): string {
  const a = (firstName || '').trim().charAt(0).toUpperCase();
  const b = (lastName || '').trim().charAt(0).toUpperCase();
  return `${a}${b}` || '?';
}

export function ProcessLoanPanel({
  data,
  companies,
  branches,
  selectedCompanyId,
  currentUser,
  apiCall,
  onNavigate,
  prefill,
}: CommonProps & {
  prefill?: LoanApplicationPrefill | null;
}) {
  const defaultCompanyId =
    selectedCompanyId === 'ALL' ? companies[0]?.id ?? 1 : selectedCompanyId;
  const [companyId, setCompanyId] = useState<number>(defaultCompanyId);
  const compBranches = branches.filter((b) => b.companyId === companyId);
  const compCustomers = data.customers.filter((c) => c.companyId === companyId);
  const compProducts = data.products.filter((p) => p.companyId === companyId);
  const activeCurrency = companies.find((c) => c.id === companyId)?.currency ?? 'TZS';

  useEffect(() => {
    if (selectedCompanyId !== 'ALL' && selectedCompanyId !== companyId) {
      setCompanyId(selectedCompanyId);
    }
  }, [selectedCompanyId, companyId]);

  const [step, setStep] = useState<'LIST' | 'PART_A' | 'PART_B'>('LIST');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCustomer, setActiveCustomer] = useState<Customer | null>(null);
  const [isNewCustomer, setIsNewCustomer] = useState(false);

  const [stageFilter, setStageFilter] = useState<
    'ACTIVE_PIPELINE' | 'SUBMITTED' | 'ASSESSMENT_COMPLETE' | 'APPROVED' | 'RETURNED_FOR_CORRECTION'
  >('ACTIVE_PIPELINE');

  const todayIso = data.eatToday || getEatTodayIso();
  const canRecoverLoan =
    isCompanyOwnerOrAdminRole(currentUser.role) ||
    isRootMandateRole(currentUser.role) ||
    isPlatformAdminRole(currentUser.role);
  const [recoverTarget, setRecoverTarget] = useState<Loan | null>(null);
  const [recoverReason, setRecoverReason] = useState('');
  const [recoverBusy, setRecoverBusy] = useState(false);
  const [recoverMsg, setRecoverMsg] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  async function handleConfirmRecoverLoan() {
    if (!recoverTarget) return;
    setRecoverBusy(true);
    setRecoverMsg(null);
    try {
      const res = (await apiCall(`/api/loans/${recoverTarget.id}`, 'DELETE', {
        reason: recoverReason.trim() || 'Mistaken entry removed for re-entry',
      })) as { loanNumber: string; totalRefunded: string };
      setRecoverMsg({
        type: 'ok',
        msg: `Loan ${res.loanNumber} moved to Data Recovery (refunded ${formatMoney(res.totalRefunded, activeCurrency)}). Loan Officer can now re-enter the corrected loan.`,
      });
      setRecoverTarget(null);
      setRecoverReason('');
    } catch (err) {
      setRecoverMsg({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to move loan to Data Recovery.',
      });
      setRecoverTarget(null);
    } finally {
      setRecoverBusy(false);
    }
  }

  const [partA, setPartA] = useState({
    branchId: compBranches[0]?.id ?? 1,
    firstName: '',
    middleName: '',
    lastName: '',
    gender: 'M',
    employerInfo: '',
    address: '',
    ward: '',
    district: '',
    age: '30',
    loanPurpose: 'Business',
    department: '',
    nationalId: '',
    phone: '',
    bankAccountNumber: '',
    bankName: '',
    photoDataUrl: '',
  });
  const [photoDirty, setPhotoDirty] = useState(false);

  const [loanForm, setLoanForm] = useState({
    productId: compProducts[0]?.id ?? 0,
    principalRequested: prefill?.principalRequested ?? '500000',
    termCount: prefill?.termCount ?? '12',
    interestRate: prefill?.interestRate ?? '18',
    interestMethod: (prefill?.interestMethod ??
      (compProducts[0]?.interestMethod as InterestMethod | undefined) ??
      'FLAT') as InterestMethod,
    repaymentFrequency: (prefill?.repaymentFrequency ?? 'MONTHLY') as RepaymentFrequency,
    startingDate: todayIso,
    transactionDate: todayIso,
    backdateReason: '',
    purpose: prefill?.purpose ?? '',
    collateralSummary: '',
    cashAccountId: 0,
    paymentMethod: 'CASH',
    paymentReference: '',
  });

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [savingPartA, setSavingPartA] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (prefill) {
      setLoanForm((prev) => ({
        ...prev,
        principalRequested: prefill.principalRequested,
        termCount: prefill.termCount,
        interestRate: prefill.interestRate,
        interestMethod: prefill.interestMethod,
        repaymentFrequency: prefill.repaymentFrequency,
        purpose: prefill.purpose ?? prev.purpose,
      }));
      setFeedback({
        type: 'ok',
        msg: 'Loan calculator terms loaded. Select a customer or click + New Customer to continue.',
      });
    }
  }, [prefill]);

  const filteredCustomers = compCustomers.filter((c) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    const fullName = `${c.firstName} ${c.middleName || ''} ${c.lastName}`.toLowerCase();
    return (
      fullName.includes(q) ||
      (c.nationalId || '').toLowerCase().includes(q) ||
      (c.phone || '').toLowerCase().includes(q) ||
      (c.employerInfo || '').toLowerCase().includes(q) ||
      (c.address || '').toLowerCase().includes(q) ||
      (c.customerNumber || '').toLowerCase().includes(q)
    );
  });

  function openNewCustomer() {
    setFeedback(null);
    setActiveCustomer(null);
    setIsNewCustomer(true);
    setPhotoDirty(false);
    setPartA({
      branchId: compBranches[0]?.id ?? 1,
      firstName: '',
      middleName: '',
      lastName: '',
      gender: 'M',
      employerInfo: '',
      address: '',
      ward: '',
      district: '',
      age: '30',
      loanPurpose: 'Business',
      department: '',
      nationalId: '',
      phone: '',
      bankAccountNumber: '',
      bankName: '',
      photoDataUrl: '',
    });
    setStep('PART_A');
  }

  function openCustomerPartA(customer: Customer) {
    setFeedback(null);
    setActiveCustomer(customer);
    setIsNewCustomer(false);
    setPhotoDirty(false);
    setPartA({
      branchId: customer.branchId || compBranches[0]?.id || 1,
      firstName: customer.firstName || '',
      middleName: customer.middleName || '',
      lastName: customer.lastName || '',
      gender:
        customer.gender === 'Male' || customer.gender === 'M'
          ? 'M'
          : customer.gender === 'Female' || customer.gender === 'F'
            ? 'F'
            : customer.gender || 'M',
      employerInfo: customer.employerInfo || '',
      address: customer.address || '',
      ward: customer.ward || '',
      district: customer.district || '',
      age: ageFromDob(customer.dateOfBirth),
      loanPurpose: customer.loanPurpose || 'Business',
      department: customer.department || customer.occupation || '',
      nationalId: customer.nationalId || '',
      phone: customer.phone || '',
      bankAccountNumber: customer.bankAccountNumber || '',
      bankName: customer.bankName || '',
      photoDataUrl: customer.photoDataUrl || '',
    });
    setStep('PART_A');
  }

  function handlePhotoSelected(file: File | undefined) {
    if (!file) return;
    if (!ALLOWED_PHOTO_TYPES.includes(file.type)) {
      setFeedback({
        type: 'err',
        msg: 'Only PNG, JPEG, WEBP, or GIF images are allowed for customer photos.',
      });
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setFeedback({
        type: 'err',
        msg: 'Customer photo must be 1MB or smaller.',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPartA((prev) => ({ ...prev, photoDataUrl: reader.result as string }));
        setPhotoDirty(true);
        setFeedback(null);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handlePartANext(e: FormEvent) {
    e.preventDefault();
    if (
      !partA.firstName.trim() ||
      !partA.lastName.trim() ||
      !partA.nationalId.trim() ||
      !partA.phone.trim() ||
      !partA.address.trim()
    ) {
      setFeedback({
        type: 'err',
        msg: 'First Name, Last Name, Check No, Mobile No, and Home Address are required.',
      });
      return;
    }

    setSavingPartA(true);
    setFeedback(null);
    try {
      const basePayload: Record<string, unknown> = {
        firstName: partA.firstName.trim(),
        middleName: partA.middleName.trim(),
        lastName: partA.lastName.trim(),
        gender: partA.gender,
        dateOfBirth: dobFromAge(partA.age),
        employerInfo: partA.employerInfo.trim(),
        address: partA.address.trim(),
        ward: partA.ward.trim(),
        district: partA.district.trim(),
        loanPurpose: partA.loanPurpose,
        department: partA.department.trim(),
        occupation: partA.department.trim() || partA.loanPurpose || 'Employed',
        nationalId: partA.nationalId.trim(),
        phone: partA.phone.trim(),
        bankAccountNumber: partA.bankAccountNumber.trim(),
        bankName: partA.bankName,
      };

      if (isNewCustomer || !activeCustomer) {
        if (partA.photoDataUrl) {
          basePayload.photoDataUrl = partA.photoDataUrl;
        }
        const resp = (await apiCall('/api/customers', 'POST', {
          ...basePayload,
          companyId,
          branchId: Number(partA.branchId || compBranches[0]?.id),
        })) as { customer?: Customer };
        if (resp?.customer) {
          setActiveCustomer(resp.customer);
          setIsNewCustomer(false);
        }
      } else {
        if (photoDirty) {
          basePayload.photoDataUrl = partA.photoDataUrl;
        }
        const resp = (await apiCall(
          `/api/customers/${activeCustomer.id}`,
          'PATCH',
          basePayload,
        )) as { customer?: Customer };
        if (resp?.customer) {
          setActiveCustomer(resp.customer);
        }
      }

      setLoanForm((prev) => ({
        ...prev,
        productId: prev.productId || compProducts[0]?.id || 0,
        purpose: partA.loanPurpose || prev.purpose || 'Business',
      }));
      setPhotoDirty(false);
      setStep('PART_B');
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to save customer information.',
      });
    } finally {
      setSavingPartA(false);
    }
  }

  async function handleLoanSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeCustomer) {
      setFeedback({ type: 'err', msg: 'Please select or create a customer first.' });
      setStep('LIST');
      return;
    }
    const targetProductId = Number(loanForm.productId || compProducts[0]?.id);
    if (!targetProductId) {
      setFeedback({ type: 'err', msg: 'Please configure at least one loan product before submitting.' });
      return;
    }

    const effBranchId = Number(activeCustomer.branchId || partA.branchId || compBranches[0]?.id);
    const branchAccs = data.cashAccounts.filter(
      (a) => a.companyId === companyId && a.branchId === effBranchId,
    );
    const prefersBank =
      loanForm.paymentMethod === 'BANK_TRANSFER' || loanForm.paymentMethod === 'CHEQUE';
    const targetAcc = loanForm.cashAccountId
      ? branchAccs.find((a) => a.id === Number(loanForm.cashAccountId))
      : branchAccs.find((a) =>
          prefersBank ? a.accountType === 'BANK_ACCOUNT' : a.accountType === 'VAULT_CASH',
        ) ?? branchAccs[0];
    const reqPrincipal = Number(loanForm.principalRequested) || 0;
    if (!targetAcc) {
      setFeedback({
        type: 'err',
        msg: 'Hakuna akaunti ya Cash/Bank kwa tawi hili. Tafadhali tengeneza au weka salio kwanza.',
      });
      return;
    }
    if (Number(targetAcc.balance || 0) < reqPrincipal) {
      setFeedback({
        type: 'err',
        msg: `Salio halitoshi kwenye ${targetAcc.accountName}. Salio lililopo: ${formatMoney(targetAcc.balance, activeCurrency)}, mkopo unaoombwa: ${formatMoney(reqPrincipal, activeCurrency)}. Ongeza salio la tawi kwanza kabla ya kusubmit mkopo.`,
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const resp = (await apiCall('/api/applications', 'POST', {
        companyId,
        branchId: Number(activeCustomer.branchId || partA.branchId || compBranches[0]?.id),
        customerId: activeCustomer.id,
        productId: targetProductId,
        principalRequested: loanForm.principalRequested,
        termCount: loanForm.termCount,
        interestRate: loanForm.interestRate,
        interestMethod: loanForm.interestMethod,
        repaymentFrequency: loanForm.repaymentFrequency,
        startingDate: loanForm.startingDate,
        firstPaymentDate: loanForm.startingDate,
        transactionDate: loanForm.transactionDate || todayIso,
        backdateReason: loanForm.backdateReason,
        firstPaymentOnStartDate: Boolean(loanForm.startingDate),
        purpose: partA.loanPurpose || loanForm.purpose || 'General Loan',
        collateralSummary: loanForm.collateralSummary,
        cashAccountId: loanForm.cashAccountId || undefined,
        paymentMethod: loanForm.paymentMethod,
        paymentReference: loanForm.paymentReference,
      })) as { loan?: { loanNumber?: string } };
      setFeedback({
        type: 'ok',
        msg: `Loan ${resp?.loan?.loanNumber ?? ''} recorded directly for ${activeCustomer.firstName} ${activeCustomer.lastName}. Repayment schedule and all system reports are now updated.`,
      });
      setLoanForm((prev) => ({
        ...prev,
        transactionDate: todayIso,
        backdateReason: '',
        collateralSummary: '',
        paymentReference: '',
      }));
      setActiveCustomer(null);
      setIsNewCustomer(false);
      setStep('LIST');
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to save loan record.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  const pipelineApps = data.applications.filter((a) => {
    if (stageFilter === 'ACTIVE_PIPELINE') {
      return (
        a.status === 'SUBMITTED' ||
        a.status === 'ASSESSMENT_COMPLETE' ||
        a.status === 'APPROVED' ||
        a.status === 'RETURNED_FOR_CORRECTION'
      );
    }
    return a.status === stageFilter;
  });

  const selectedProduct = compProducts.find(
    (p) => p.id === (loanForm.productId || compProducts[0]?.id),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Customer Selection, Profile Verification &amp; Loan Origination
          </p>
          <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
            Process Loan Workbench
          </h1>
        </div>

        {/* Step Indicator */}
        <div className="flex items-center gap-1.5 text-[11px] font-medium">
          {(
            [
              ['LIST', '1. Customer List'],
              ['PART_A', '2. Person Info'],
              ['PART_B', '3. Loan Details'],
            ] as const
          ).map(([s, label], idx) => (
            <div key={s} className="flex items-center gap-1.5">
              {idx > 0 && <span className="text-slate-300">→</span>}
              <button
                type="button"
                disabled={s === 'PART_B' && !activeCustomer}
                onClick={() => {
                  if (s === 'LIST') setStep('LIST');
                  else if (s === 'PART_A' && (activeCustomer || isNewCustomer)) setStep('PART_A');
                  else if (s === 'PART_B' && activeCustomer) setStep('PART_B');
                }}
                className={`px-2.5 py-1 rounded border transition-colors ${
                  step === s
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 disabled:opacity-50'
                }`}
              >
                {label}
              </button>
            </div>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          role="alert"
          className={`p-3 rounded-md border text-xs ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      {/* ==================== STEP 1: CUSTOMER LIST ==================== */}
      {step === 'LIST' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden shadow-xs">
          <div className="bg-gradient-to-r from-cyan-400 to-sky-500 px-5 py-3 flex items-center justify-between">
            <h2 className="text-sm font-bold tracking-wide text-slate-900 uppercase">
              Customer List
            </h2>
            <span className="text-xs font-semibold text-slate-900/80">
              {filteredCustomers.length} customer{filteredCustomers.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              {companies.length > 1 && selectedCompanyId === 'ALL' && (
                <select
                  aria-label="Company scope"
                  value={companyId}
                  onChange={(e) => {
                    const cid = Number(e.target.value);
                    setCompanyId(cid);
                    const pr = data.products.find((p) => p.companyId === cid);
                    setLoanForm((prev) => ({ ...prev, productId: pr?.id ?? 0 }));
                  }}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-md bg-white"
                >
                  {companies.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.companyName}
                    </option>
                  ))}
                </select>
              )}
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by name, check no., work station, address, or mobile..."
                  aria-label="Search customers"
                  className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-500"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={openNewCustomer}
              className="px-4 py-2 text-xs font-semibold text-white bg-indigo-500 hover:bg-indigo-600 rounded-md inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>New Customer</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b-2 border-slate-800 bg-slate-50 text-[11px] font-bold text-slate-900">
                  <th className="py-2.5 px-3 border-r border-slate-200 w-12">S/N</th>
                  <th className="py-2.5 px-3 border-r border-slate-200 w-16 text-center">Image</th>
                  <th className="py-2.5 px-3 border-r border-slate-200">Customer Name</th>
                  <th className="py-2.5 px-3 border-r border-slate-200">Check No.</th>
                  <th className="py-2.5 px-3 border-r border-slate-200">Working Station</th>
                  <th className="py-2.5 px-3 border-r border-slate-200">Address</th>
                  <th className="py-2.5 px-3 border-r border-slate-200">Mobile No.</th>
                  <th className="py-2.5 px-3 text-center w-28">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 px-4 text-center text-slate-500">
                      No matching customers found. Click <strong>New Customer</strong> to register a borrower and start a loan.
                    </td>
                  </tr>
                ) : (
                  filteredCustomers.map((c, idx) => {
                    const displayName = `${c.firstName}${c.middleName ? ` ${c.middleName}` : ''} ${c.lastName}`;
                    return (
                      <tr key={c.id} className="hover:bg-sky-50/40 transition-colors">
                        <td className="py-2.5 px-3 border-r border-slate-200 font-mono text-slate-700">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-3 border-r border-slate-200">
                          <div className="flex justify-center">
                            {c.photoDataUrl ? (
                              <img
                                src={c.photoDataUrl}
                                alt={displayName}
                                className="w-8 h-8 rounded-full object-cover border border-slate-200"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-[10px] font-bold text-slate-600">
                                {getInitials(c.firstName, c.lastName)}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 border-r border-slate-200">
                          <button
                            type="button"
                            onClick={() => openCustomerPartA(c)}
                            className="text-sky-600 hover:text-sky-800 hover:underline font-medium text-left cursor-pointer"
                          >
                            {displayName}
                          </button>
                        </td>
                        <td className="py-2.5 px-3 border-r border-slate-200 font-mono text-slate-700">
                          {c.nationalId || '-'}
                        </td>
                        <td className="py-2.5 px-3 border-r border-slate-200 text-slate-700">
                          {c.employerInfo || '-'}
                        </td>
                        <td className="py-2.5 px-3 border-r border-slate-200 text-slate-700">
                          {c.address || '-'}
                        </td>
                        <td className="py-2.5 px-3 border-r border-slate-200 font-mono text-slate-700">
                          {c.phone || '-'}
                        </td>
                        <td className="py-2 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => openCustomerPartA(c)}
                            className="px-3 py-1.5 text-[11px] font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded cursor-pointer leading-tight"
                          >
                            Process Loan
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ==================== STEP 2: PART A - PERSON INFORMATION ==================== */}
      {step === 'PART_A' && (
        <form
          onSubmit={handlePartANext}
          className="bg-white border border-slate-200 rounded-lg p-6 shadow-xs space-y-5 text-xs"
        >
          <div className="border-b-2 border-slate-800 pb-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-sm font-semibold tracking-wide text-slate-900 uppercase">
              Part A: Person Information
            </h2>
            <span className="text-[11px] text-slate-500">
              {isNewCustomer
                ? 'Registering New Customer'
                : `Editing Profile: ${activeCustomer?.customerNumber ?? ''}`}
            </span>
          </div>

          {/* Photo upload + Branch */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-3.5 bg-slate-50 border border-slate-200 rounded-md">
            <div className="flex items-center gap-3">
              {partA.photoDataUrl ? (
                <img
                  src={partA.photoDataUrl}
                  alt="Customer preview"
                  className="w-14 h-14 rounded-full object-cover border border-slate-300"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-white border border-slate-300 flex items-center justify-center text-sm font-bold text-slate-500">
                  {getInitials(partA.firstName, partA.lastName)}
                </div>
              )}
              <div className="space-y-1">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 rounded text-[11px] font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>{partA.photoDataUrl ? 'Change Photo' : 'Upload Photo (optional)'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    onChange={(e) => handlePhotoSelected(e.target.files?.[0])}
                  />
                </label>
                {partA.photoDataUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      setPartA((prev) => ({ ...prev, photoDataUrl: '' }));
                      setPhotoDirty(true);
                    }}
                    className="ml-2 inline-flex items-center gap-1 text-[11px] text-red-600 hover:underline cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Remove</span>
                  </button>
                )}
                <p className="text-[10px] text-slate-500">PNG, JPG, WEBP or GIF (max 1MB)</p>
              </div>
            </div>

            {isNewCustomer && compBranches.length > 0 && (
              <div className="sm:ml-auto w-full sm:w-56">
                <label className="block text-[11px] font-medium text-slate-700 mb-1" htmlFor="parta-branch">
                  Originating Branch
                </label>
                <select
                  id="parta-branch"
                  value={partA.branchId}
                  onChange={(e) => setPartA((prev) => ({ ...prev, branchId: Number(e.target.value) }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
                >
                  {compBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.branchName}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-fn">
                First Name *
              </label>
              <input
                id="parta-fn"
                required
                value={partA.firstName}
                onChange={(e) => setPartA((prev) => ({ ...prev, firstName: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-sky-500/30"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-mn">
                Middle Name
              </label>
              <input
                id="parta-mn"
                value={partA.middleName}
                onChange={(e) => setPartA((prev) => ({ ...prev, middleName: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-sky-500/30"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-ln">
                Last Name *
              </label>
              <input
                id="parta-ln"
                required
                value={partA.lastName}
                onChange={(e) => setPartA((prev) => ({ ...prev, lastName: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-sky-500/30"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-gender">
                Gender
              </label>
              <select
                id="parta-gender"
                value={partA.gender}
                onChange={(e) => setPartA((prev) => ({ ...prev, gender: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="M">M</option>
                <option value="F">F</option>
                <option value="Other">Other</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-ws">
                Work Station
              </label>
              <input
                id="parta-ws"
                value={partA.employerInfo}
                onChange={(e) => setPartA((prev) => ({ ...prev, employerInfo: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-addr">
                Home Address *
              </label>
              <input
                id="parta-addr"
                required
                value={partA.address}
                onChange={(e) => setPartA((prev) => ({ ...prev, address: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-ward">
                Ward
              </label>
              <input
                id="parta-ward"
                value={partA.ward}
                onChange={(e) => setPartA((prev) => ({ ...prev, ward: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-dist">
                District
              </label>
              <input
                id="parta-dist"
                value={partA.district}
                onChange={(e) => setPartA((prev) => ({ ...prev, district: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-age">
                Age
              </label>
              <select
                id="parta-age"
                value={partA.age}
                onChange={(e) => setPartA((prev) => ({ ...prev, age: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                {Array.from({ length: 73 }, (_, i) => 18 + i).map((age) => (
                  <option key={age} value={String(age)}>
                    {age}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-purpose">
                Purpose
              </label>
              <select
                id="parta-purpose"
                value={partA.loanPurpose}
                onChange={(e) => setPartA((prev) => ({ ...prev, loanPurpose: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                {LOAN_PURPOSES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-dept">
                Department
              </label>
              <input
                id="parta-dept"
                value={partA.department}
                onChange={(e) => setPartA((prev) => ({ ...prev, department: e.target.value }))}
                placeholder="e.g. Education, Health, Retail, Administration"
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-check">
                Check No *
              </label>
              <input
                id="parta-check"
                required
                value={partA.nationalId}
                onChange={(e) => setPartA((prev) => ({ ...prev, nationalId: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-phone">
                Mobile No *
              </label>
              <input
                id="parta-phone"
                required
                value={partA.phone}
                onChange={(e) => setPartA((prev) => ({ ...prev, phone: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-acct">
                Account No
              </label>
              <input
                id="parta-acct"
                placeholder="Bank Account number"
                value={partA.bankAccountNumber}
                onChange={(e) =>
                  setPartA((prev) => ({ ...prev, bankAccountNumber: e.target.value }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="parta-bank">
                Bank Name
              </label>
              <select
                id="parta-bank"
                value={partA.bankName}
                onChange={(e) => setPartA((prev) => ({ ...prev, bankName: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="">Select bank name</option>
                {BANK_OPTIONS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => {
                setFeedback(null);
                setStep('LIST');
              }}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Customer List</span>
            </button>

            <button
              type="submit"
              disabled={savingPartA}
              className="px-5 py-2 text-xs font-bold text-white bg-sky-500 hover:bg-sky-600 rounded inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              <span>{savingPartA ? 'Saving...' : 'NEXT >>>'}</span>
              {!savingPartA && <ArrowRight className="w-3.5 h-3.5" />}
            </button>
          </div>
        </form>
      )}

      {/* ==================== STEP 3: PART B - LOAN DETAILS ==================== */}
      {step === 'PART_B' && activeCustomer && (
        <form
          onSubmit={handleLoanSubmit}
          className="bg-white border border-slate-200 rounded-lg p-6 shadow-xs space-y-5 text-xs"
        >
          <div className="border-b-2 border-slate-800 pb-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-sm font-semibold tracking-wide text-slate-900 uppercase">
              Part B: Loan Details
            </h2>
            <span className="text-[11px] font-mono text-slate-500">
              {activeCustomer.customerNumber}
            </span>
          </div>

          {/* Selected Customer Banner */}
          <div className="flex flex-wrap items-center gap-4 p-3.5 bg-sky-50/70 border border-sky-200 rounded-md">
            {activeCustomer.photoDataUrl ? (
              <img
                src={activeCustomer.photoDataUrl}
                alt={activeCustomer.firstName}
                className="w-11 h-11 rounded-full object-cover border border-sky-300"
              />
            ) : (
              <div className="w-11 h-11 rounded-full bg-white border border-sky-300 flex items-center justify-center text-xs font-bold text-sky-800">
                {getInitials(activeCustomer.firstName, activeCustomer.lastName)}
              </div>
            )}
            <div className="flex-1 min-w-[200px]">
              <p className="text-sm font-semibold text-slate-900">
                {activeCustomer.firstName} {activeCustomer.middleName} {activeCustomer.lastName}
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                <span>Check No: <strong className="font-mono">{activeCustomer.nationalId || '-'}</strong></span>
                <span>Station: <strong>{activeCustomer.employerInfo || '-'}</strong></span>
                <span>Mobile: <strong className="font-mono">{activeCustomer.phone || '-'}</strong></span>
                {activeCustomer.bankName && (
                  <span>
                    Bank: <strong>{activeCustomer.bankName}</strong>
                    {activeCustomer.bankAccountNumber ? ` (${activeCustomer.bankAccountNumber})` : ''}
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="partb-amt">
                Amount ({activeCurrency}) *
              </label>
              <input
                id="partb-amt"
                required
                type="number"
                min="1"
                step="0.01"
                value={loanForm.principalRequested}
                onChange={(e) =>
                  setLoanForm((prev) => ({ ...prev, principalRequested: e.target.value }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="partb-rate">
                Interest per annum (%) *
              </label>
              <input
                id="partb-rate"
                required
                type="number"
                min="0"
                step="0.25"
                value={loanForm.interestRate}
                onChange={(e) =>
                  setLoanForm((prev) => ({ ...prev, interestRate: e.target.value }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="partb-type">
                Loan type *
              </label>
              <select
                id="partb-type"
                value={loanForm.productId || compProducts[0]?.id || ''}
                onChange={(e) => {
                  const pid = Number(e.target.value);
                  const p = compProducts.find((item) => item.id === pid);
                  setLoanForm((prev) => ({
                    ...prev,
                    productId: pid,
                    interestRate: p?.interestRate ?? prev.interestRate,
                    termCount: String(p?.defaultTerm ?? prev.termCount),
                    interestMethod:
                      (p?.interestMethod as InterestMethod) ?? prev.interestMethod,
                    repaymentFrequency:
                      (p?.repaymentFrequency as RepaymentFrequency) ?? prev.repaymentFrequency,
                  }));
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                {compProducts.length === 0 && <option value="">No products configured</option>}
                {compProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.productName} ({p.interestRate}%)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="partb-period">
                Period (Installments) *
              </label>
              <div className="flex gap-2">
                <input
                  id="partb-period"
                  required
                  type="number"
                  min="1"
                  max="360"
                  value={loanForm.termCount}
                  onChange={(e) =>
                    setLoanForm((prev) => ({ ...prev, termCount: e.target.value }))
                  }
                  className="w-24 px-3 py-2 border border-slate-300 rounded font-mono"
                />
                <select
                  aria-label="Quick select period"
                  value={
                    COMMON_TERMS.includes(Number(loanForm.termCount)) ? loanForm.termCount : ''
                  }
                  onChange={(e) => {
                    if (e.target.value) {
                      setLoanForm((prev) => ({ ...prev, termCount: e.target.value }));
                    }
                  }}
                  className="flex-1 px-2.5 py-2 border border-slate-300 rounded bg-white"
                >
                  <option value="">Custom...</option>
                  {COMMON_TERMS.map((t) => (
                    <option key={t} value={String(t)}>
                      {t} {loanForm.repaymentFrequency === 'MONTHLY' ? 'months' : 'periods'}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="partb-ratetype">
                Rate type *
              </label>
              <select
                id="partb-ratetype"
                value={loanForm.interestMethod}
                onChange={(e) =>
                  setLoanForm((prev) => ({
                    ...prev,
                    interestMethod: e.target.value as InterestMethod,
                  }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="REDUCING_BALANCE">Reducing Balance</option>
                <option value="FLAT">Flat Interest Rate</option>
              </select>
            </div>

            <TransactionDateField
              label="Loan Submission Date (EAT)"
              eatToday={todayIso}
              userRole={currentUser.role}
              value={loanForm.transactionDate || todayIso}
              onChange={(nextDate) =>
                setLoanForm((prev) => ({ ...prev, transactionDate: nextDate }))
              }
              reason={loanForm.backdateReason}
              onReasonChange={(nextReason) =>
                setLoanForm((prev) => ({ ...prev, backdateReason: nextReason }))
              }
            />

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="partb-start">
                First Payment Date / Starting Month
              </label>
              <input
                id="partb-start"
                type="date"
                value={loanForm.startingDate}
                onChange={(e) =>
                  setLoanForm((prev) => ({ ...prev, startingDate: e.target.value }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                Schedule anchor only — future dates allowed without changing the submission date.
              </p>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="partb-method">
                Payment Method
              </label>
              <select
                id="partb-method"
                value={loanForm.paymentMethod}
                onChange={(e) =>
                  setLoanForm((prev) => ({ ...prev, paymentMethod: e.target.value }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="CASH">Cash</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
                <option value="MOBILE_MONEY">Mobile Money</option>
                <option value="CHEQUE">Cheque</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="partb-cashacc">
                Cash / Bank Account (Branch)
              </label>
              <select
                id="partb-cashacc"
                value={loanForm.cashAccountId || ''}
                onChange={(e) =>
                  setLoanForm((prev) => ({ ...prev, cashAccountId: Number(e.target.value) || 0 }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="">Auto-select branch default</option>
                {data.cashAccounts
                  .filter(
                    (a) =>
                      a.companyId === companyId &&
                      a.branchId ===
                        Number(activeCustomer?.branchId || partA.branchId || compBranches[0]?.id),
                  )
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountName} ({formatMoney(a.balance, activeCurrency)})
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="partb-ref">
                Reference # (optional)
              </label>
              <input
                id="partb-ref"
                placeholder="Voucher / receipt / bank ref"
                value={loanForm.paymentReference}
                onChange={(e) =>
                  setLoanForm((prev) => ({ ...prev, paymentReference: e.target.value }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block font-medium text-slate-700 mb-1" htmlFor="partb-coll">
                Collateral / Security Summary (optional)
              </label>
              <input
                id="partb-coll"
                placeholder="e.g. Salary check-off, logbook, land title deed, guarantor agreement"
                value={loanForm.collateralSummary}
                onChange={(e) =>
                  setLoanForm((prev) => ({ ...prev, collateralSummary: e.target.value }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded"
              />
            </div>
          </div>

          <LoanAmortizationPreview
            principal={Number(loanForm.principalRequested) || 0}
            annualInterestRatePct={Number(loanForm.interestRate) || 0}
            termCount={Number(loanForm.termCount) || 1}
            frequency={loanForm.repaymentFrequency}
            interestMethod={loanForm.interestMethod}
            startDate={loanForm.startingDate || todayIso}
            firstPaymentOnStartDate={true}
            processingFeeRatePct={Number(selectedProduct?.processingFeeRate ?? 0) || 0}
            gracePeriodDays={selectedProduct?.gracePeriodDays ?? 0}
            currency={activeCurrency}
            onChangeInterestMethod={(method) =>
              setLoanForm((prev) => ({ ...prev, interestMethod: method }))
            }
            onChangeFrequency={(freq) =>
              setLoanForm((prev) => ({ ...prev, repaymentFrequency: freq }))
            }
          />

          {(() => {
            const effBranchId = Number(
              activeCustomer?.branchId || partA.branchId || compBranches[0]?.id,
            );
            const branchAccs = data.cashAccounts.filter(
              (a) => a.companyId === companyId && a.branchId === effBranchId,
            );
            const prefersBank =
              loanForm.paymentMethod === 'BANK_TRANSFER' || loanForm.paymentMethod === 'CHEQUE';
            const selectedAcc = loanForm.cashAccountId
              ? branchAccs.find((a) => a.id === Number(loanForm.cashAccountId))
              : branchAccs.find((a) =>
                  prefersBank ? a.accountType === 'BANK_ACCOUNT' : a.accountType === 'VAULT_CASH',
                ) ?? branchAccs[0];
            const avail = Number(selectedAcc?.balance ?? 0);
            const reqAmt = Number(loanForm.principalRequested) || 0;
            const insufficient = !selectedAcc || avail < reqAmt;
            return (
              <div className="space-y-3">
                <div
                  role={insufficient ? 'alert' : undefined}
                  className={`px-3.5 py-2.5 rounded-md border text-xs flex flex-wrap items-center justify-between gap-2 ${
                    insufficient
                      ? 'bg-red-50 border-red-300 text-red-800'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}
                >
                  <div>
                    <span className="font-semibold">
                      {selectedAcc
                        ? `${selectedAcc.accountName} Available Balance:`
                        : 'No Branch Cash Account Found:'}
                    </span>{' '}
                    <span className="font-mono font-bold tabular-nums">
                      {formatMoney(avail, activeCurrency)}
                    </span>
                  </div>
                  <div className="font-medium">
                    {!selectedAcc
                      ? 'Create or fund a branch cash/bank account before submitting.'
                      : insufficient
                        ? `Insufficient balance for ${formatMoney(reqAmt, activeCurrency)} loan — top up cash first.`
                        : `Sufficient to disburse ${formatMoney(reqAmt, activeCurrency)}.`}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setFeedback(null);
                      setStep('PART_A');
                    }}
                    className="px-4 py-2 text-xs font-bold text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>&lt;&lt;&lt; BACK</span>
                  </button>

                  <button
                    type="submit"
                    disabled={submitting || compProducts.length === 0 || insufficient || reqAmt <= 0}
                    className="px-5 py-2 bg-emerald-600 text-white font-semibold rounded hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                  >
                    {submitting
                      ? 'Saving Record...'
                      : insufficient
                        ? 'Insufficient Cash Balance — Cannot Submit'
                        : 'Confirm Amortization & Save Active Loan Record'}
                  </button>
                </div>
              </div>
            );
          })()}
        </form>
      )}

      {/* ==================== RECORDED ACTIVE LOANS (Direct Records — No Approval Gate) ==================== */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Recently Recorded Active Loans ({data.loans.filter((l) => l.companyId === companyId).length})
            </h2>
            <p className="text-[11px] text-slate-500">
              All manual loans saved here go directly into active records, repayment schedules, and system reports.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="text-xs font-medium text-sky-700 hover:underline cursor-pointer"
          >
            Open Office Reports →
          </button>
        </div>
        {recoverMsg && (
          <div
            role="alert"
            className={`mx-5 mt-3 p-2.5 rounded-md border text-xs ${
              recoverMsg.type === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            {recoverMsg.msg}
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Loan ID</th>
                <th className="py-2.5 px-4">Customer</th>
                <th className="py-2.5 px-4">Branch</th>
                <th className="py-2.5 px-4 text-right">Principal</th>
                <th className="py-2.5 px-4 text-right">Balance</th>
                <th className="py-2.5 px-4">Date Recorded</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.loans.filter((l) => l.companyId === companyId).length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 px-4 text-slate-500">
                    No recorded loans yet for this company. Select a customer above to record a loan.
                  </td>
                </tr>
              ) : (
                data.loans
                  .filter((l) => l.companyId === companyId)
                  .slice(0, 15)
                  .map((loan) => {
                    const cust = data.customers.find((c) => c.id === loan.customerId);
                    const br = branches.find((b) => b.id === loan.branchId);
                    return (
                      <tr key={loan.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                          {loan.loanNumber}
                        </td>
                        <td className="py-2.5 px-4 text-slate-800">
                          {cust ? `${cust.firstName} ${cust.lastName}` : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">{br?.branchName ?? '—'}</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium">
                          {formatMoney(loan.principal, activeCurrency)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                          {formatMoney(loan.outstandingBalance, activeCurrency)}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-600">
                          {formatEatDate(loan.businessDate || loan.disbursedDate, 'dmy')}
                          {loan.isBackdated && (
                            <span className="ml-1.5 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-100 text-amber-800 border border-amber-200">
                              Backdated
                            </span>
                          )}
                        </td>
                        <td className={`py-2.5 px-4 ${getStatusLabelStyle(loan.status)}`}>
                          {loan.status.replace(/_/g, ' ')}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => onNavigate('repayments')}
                              className="text-xs font-medium text-teal-700 hover:underline cursor-pointer whitespace-nowrap"
                            >
                              Record Payment →
                            </button>
                            {canRecoverLoan && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRecoverTarget(loan);
                                  setRecoverReason('');
                                  setRecoverMsg(null);
                                }}
                                className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:underline cursor-pointer whitespace-nowrap"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Recover
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {pipelineApps.length > 0 && (
        <div className="bg-amber-50/60 border border-amber-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3 border-b border-amber-200 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-amber-900">
              Legacy Pending Applications ({pipelineApps.length})
            </h3>
            <span className="text-[11px] text-amber-800">
              Post directly into Active Loans via Disbursement Records
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <tbody className="divide-y divide-amber-100">
                {pipelineApps.map((app) => {
                  const cust = data.customers.find((c) => c.id === app.customerId);
                  return (
                    <tr key={app.id}>
                      <td className="py-2 px-4 font-mono font-medium text-slate-900">
                        {app.applicationNumber}
                      </td>
                      <td className="py-2 px-4 text-slate-800">
                        {cust ? `${cust.firstName} ${cust.lastName}` : '—'}
                      </td>
                      <td className="py-2 px-4 font-mono text-right">
                        {formatMoney(app.approvedAmount ?? app.principalRequested, activeCurrency)}
                      </td>
                      <td className="py-2 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onNavigate('disbursement')}
                          className="text-xs font-medium text-sky-700 hover:underline cursor-pointer"
                        >
                          Post to Active Loans →
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {recoverTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="recover-loan-title"
        >
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4 shadow-xl text-xs">
            <div>
              <h3 id="recover-loan-title" className="text-sm font-semibold text-slate-900">
                Move Mistaken Loan to Data Recovery
              </h3>
              <p className="text-slate-600 mt-1">
                Loan <strong className="font-mono">{recoverTarget.loanNumber}</strong> (
                {formatMoney(recoverTarget.principal, activeCurrency)}) will be removed from Active
                Loans, Reports, and Schedules, and the disbursed cash/bank balance will be refunded
                automatically so the Loan Officer can re-enter it cleanly. You can still restore it
                from Data Recovery.
              </p>
            </div>
            <div>
              <label htmlFor="recover-loan-reason" className="block font-medium text-slate-700 mb-1">
                Reason for removing / correcting (optional)
              </label>
              <input
                id="recover-loan-reason"
                type="text"
                value={recoverReason}
                onChange={(e) => setRecoverReason(e.target.value)}
                placeholder="e.g. Wrong amount or wrong customer selected"
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRecoverTarget(null)}
                disabled={recoverBusy}
                className="px-3 py-2 border border-slate-200 rounded-md font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRecoverLoan}
                disabled={recoverBusy}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-md font-semibold cursor-pointer disabled:opacity-50"
              >
                {recoverBusy ? 'Moving...' : 'Move to Data Recovery'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 4. ADVERTISED CUSTOMER (Lead Outreach & Prospect-to-Customer Conversion)
 * ============================================================================ */
export function AdvertisedCustomersPanel({
  data,
  companies,
  branches,
  currentUser,
  selectedCompanyId,
  apiCall,
}: CommonProps) {
  const isLoanOfficer = currentUser.role === 'Loan Officer';
  const defaultCompanyId =
    selectedCompanyId === 'ALL' ? companies[0]?.id ?? 1 : selectedCompanyId;
  const [companyId, setCompanyId] = useState<number>(defaultCompanyId);
  const compBranches = branches.filter((b) => b.companyId === companyId);

  const [form, setForm] = useState({
    branchId: compBranches[0]?.id ?? 1,
    fullName: '',
    phone: '',
    nationalId: '',
    occupation: '',
    campaignSource: 'Field Marketing / Flyer',
    requestedAmount: '',
    followUpDate: getEatTodayIso(),
    notes: '',
  });
  const [convertingLead, setConvertingLead] = useState<AdvertisedCustomer | null>(null);
  const [convertForm, setConvertForm] = useState({
    nationalId: '',
    address: '',
    occupation: '',
  });
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleCreateLead(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall('/api/advertised-customers', 'POST', {
        ...form,
        companyId,
        branchId: Number(form.branchId || compBranches[0]?.id),
      });
      setForm({
        ...form,
        fullName: '',
        phone: '',
        nationalId: '',
        occupation: '',
        requestedAmount: '',
        notes: '',
      });
      setFeedback({ type: 'ok', msg: 'Advertised prospect saved for branch follow-up.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to save prospect.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStatusUpdate(id: number, status: string) {
    setFeedback(null);
    try {
      await apiCall(`/api/advertised-customers/${id}`, 'PATCH', { status });
      setFeedback({ type: 'ok', msg: `Prospect status updated to ${status}.` });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to update status.',
      });
    }
  }

  async function handleConvert(e: FormEvent) {
    e.preventDefault();
    if (!convertingLead) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/advertised-customers/${convertingLead.id}/convert`, 'POST', convertForm);
      setConvertingLead(null);
      setConvertForm({ nationalId: '', address: '', occupation: '' });
      setFeedback({
        type: 'ok',
        msg: 'Prospect converted into an official KYC customer record.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Conversion failed.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteLead(id: number, name: string) {
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/advertised-customers/${id}`, 'DELETE');
      setFeedback({ type: 'ok', msg: `Deleted advertised prospect "${name}".` });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to delete prospect.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">
          Field Marketing Leads &amp; Borrower Onboarding Pipeline
        </p>
        <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
          Advertised Customer Leads
        </h1>
      </div>

      {feedback && (
        <div
          role="alert"
          className={`p-3 rounded-md border text-xs ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      <form
        onSubmit={handleCreateLead}
        className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs"
      >
        <div className="flex items-center gap-2">
          <Megaphone className="w-4 h-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-900">
            Capture Advertised Prospect
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <select
            aria-label="Company"
            value={companyId}
            onChange={(e) => {
              const cid = Number(e.target.value);
              setCompanyId(cid);
              const br = branches.find((b) => b.companyId === cid);
              setForm({ ...form, branchId: br?.id ?? 1 });
            }}
            className="px-3 py-2 border border-slate-200 rounded-md bg-white"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.companyName}
              </option>
            ))}
          </select>
          <select
            aria-label="Branch"
            value={form.branchId}
            onChange={(e) => setForm({ ...form, branchId: Number(e.target.value) })}
            className="px-3 py-2 border border-slate-200 rounded-md bg-white"
          >
            {compBranches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.branchName}
              </option>
            ))}
          </select>
          <input
            required
            placeholder="Prospect Full Name *"
            value={form.fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            className="px-3 py-2 border border-slate-200 rounded-md"
          />
          <input
            required
            placeholder="Phone Number *"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            className="px-3 py-2 border border-slate-200 rounded-md font-mono"
          />
          <input
            placeholder="Campaign / Referral Source"
            value={form.campaignSource}
            onChange={(e) => setForm({ ...form, campaignSource: e.target.value })}
            className="px-3 py-2 border border-slate-200 rounded-md"
          />
          <input
            placeholder="Occupation / Trade"
            value={form.occupation}
            onChange={(e) => setForm({ ...form, occupation: e.target.value })}
            className="px-3 py-2 border border-slate-200 rounded-md"
          />
          <input
            type="number"
            min="0"
            step="50"
            placeholder="Estimated Loan Interest ($)"
            value={form.requestedAmount}
            onChange={(e) => setForm({ ...form, requestedAmount: e.target.value })}
            className="px-3 py-2 border border-slate-200 rounded-md font-mono"
          />
          <input
            type="date"
            aria-label="Follow-up date"
            value={form.followUpDate}
            onChange={(e) => setForm({ ...form, followUpDate: e.target.value })}
            className="px-3 py-2 border border-slate-200 rounded-md font-mono"
          />
          <input
            placeholder="Outreach notes..."
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            className="sm:col-span-3 px-3 py-2 border border-slate-200 rounded-md"
          />
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {submitting ? 'Saving...' : 'Save Prospect Lead'}
          </button>
        </div>
      </form>

      {convertingLead && (
        <form
          onSubmit={handleConvert}
          className="bg-amber-50/70 border border-amber-200 rounded-lg p-5 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-slate-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4" />
              <span>Convert Prospect &ldquo;{convertingLead.fullName}&rdquo; to Customer</span>
            </h3>
            <button
              type="button"
              onClick={() => setConvertingLead(null)}
              className="text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              required
              placeholder="National ID / Passport *"
              value={convertForm.nationalId}
              onChange={(e) => setConvertForm({ ...convertForm, nationalId: e.target.value })}
              className="px-3 py-2 border border-slate-200 rounded-md bg-white font-mono"
            />
            <input
              required
              placeholder="Residential Address *"
              value={convertForm.address}
              onChange={(e) => setConvertForm({ ...convertForm, address: e.target.value })}
              className="px-3 py-2 border border-slate-200 rounded-md bg-white"
            />
            <input
              required
              placeholder="Occupation *"
              value={convertForm.occupation}
              onChange={(e) => setConvertForm({ ...convertForm, occupation: e.target.value })}
              className="px-3 py-2 border border-slate-200 rounded-md bg-white"
            />
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 cursor-pointer"
            >
              Confirm KYC Conversion
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">
            Outreach Prospects ({data.advertisedCustomers.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Prospect</th>
                <th className="py-2.5 px-4">Branch &amp; Source</th>
                <th className="py-2.5 px-4 text-right">Target Loan</th>
                <th className="py-2.5 px-4">Follow-Up</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Convert</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.advertisedCustomers.map((lead) => {
                const br = branches.find((b) => b.id === lead.branchId);
                const comp = companies.find((c) => c.id === lead.companyId);
                return (
                  <tr key={lead.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4">
                      <p className="font-medium text-slate-900">{lead.fullName}</p>
                      <p className="text-[11px] font-mono text-slate-500">
                        {lead.phone} · {lead.occupation || 'Prospect'}
                      </p>
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">
                      <p>{br?.branchName ?? '—'}</p>
                      <p className="text-[11px] text-slate-500">{lead.campaignSource}</p>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium">
                      {formatMoney(lead.requestedAmount, comp?.currency)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600">
                      {lead.followUpDate || '—'}
                    </td>
                    <td className="py-2.5 px-4">
                      <select
                        aria-label={`Status for ${lead.fullName}`}
                        disabled={lead.status === 'CONVERTED'}
                        value={lead.status}
                        onChange={(e) => handleStatusUpdate(lead.id, e.target.value)}
                        className="px-2 py-1 border border-slate-200 rounded bg-white text-xs"
                      >
                        <option value="NEW">NEW</option>
                        <option value="CONTACTED">CONTACTED</option>
                        <option value="QUALIFIED">QUALIFIED</option>
                        <option value="CONVERTED">CONVERTED</option>
                        <option value="ARCHIVED">ARCHIVED</option>
                      </select>
                    </td>
                    <td className="py-2.5 px-4">
                      {lead.status === 'CONVERTED' ? (
                        <span className="text-emerald-700 font-medium inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Customer #{lead.convertedCustomerId}</span>
                        </span>
                      ) : (
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              setConvertingLead(lead);
                              setConvertForm({
                                nationalId: lead.nationalId || '',
                                address: '',
                                occupation: lead.occupation || '',
                              });
                            }}
                            className="text-xs font-medium text-sky-700 hover:underline cursor-pointer whitespace-nowrap"
                          >
                            Convert to Customer
                          </button>
                          {!isLoanOfficer && (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => handleDeleteLead(lead.id, lead.fullName)}
                              aria-label={`Delete lead ${lead.fullName}`}
                              className="text-xs font-medium text-red-700 hover:underline cursor-pointer"
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 5. MESSAGE CENTER (Internal Branch Notices & Borrower SMS Reminders)
 * ============================================================================ */
export function MessagesPanel({
  data,
  companies,
  branches,
  currentUser,
  selectedCompanyId,
  apiCall,
}: CommonProps) {
  const isLoanOfficer = currentUser.role === 'Loan Officer';
  const defaultCompanyId =
    selectedCompanyId === 'ALL' ? companies[0]?.id ?? 1 : selectedCompanyId;
  const [companyId, setCompanyId] = useState<number>(defaultCompanyId);
  const compBranches = branches.filter((b) => b.companyId === companyId);
  const compCustomers = data.customers.filter((c) => c.companyId === companyId);

  const [filter, setFilter] = useState<'ALL' | 'UNREAD' | 'INTERNAL' | 'SMS'>('ALL');
  const [form, setForm] = useState({
    branchId: compBranches[0]?.id ?? 1,
    channel: 'INTERNAL' as 'INTERNAL' | 'SMS',
    recipientType: 'STAFF' as 'STAFF' | 'CUSTOMER',
    customerId: '',
    recipientName: '',
    recipientAddress: '',
    subject: '',
    body: '',
  });
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const visibleMessages = data.messages.filter((m) => {
    if (filter === 'UNREAD') return !m.isRead;
    if (filter === 'INTERNAL') return m.channel === 'INTERNAL';
    if (filter === 'SMS') return m.channel === 'SMS';
    return true;
  });

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall('/api/messages', 'POST', {
        ...form,
        companyId,
        branchId: Number(form.branchId || compBranches[0]?.id),
        customerId: form.customerId ? Number(form.customerId) : null,
      });
      setForm({
        ...form,
        subject: '',
        body: '',
        recipientName: '',
        recipientAddress: '',
        customerId: '',
      });
      setFeedback({ type: 'ok', msg: 'Message dispatched and logged in branch communications.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to send message.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function markRead(id: number) {
    try {
      await apiCall(`/api/messages/${id}/read`, 'PATCH', {});
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Could not update read state.',
      });
    }
  }

  async function handleDeleteMessage(id: number, subject: string) {
    try {
      await apiCall(`/api/messages/${id}`, 'DELETE');
      setFeedback({ type: 'ok', msg: `Deleted message "${subject}".` });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Delete failed.',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Internal Branch Memos &amp; Customer Payment SMS Notices
          </p>
          <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
            Message Center
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
          {(
            [
              ['ALL', `All (${data.messages.length})`],
              ['UNREAD', `Unread (${data.messages.filter((m) => !m.isRead).length})`],
              ['INTERNAL', 'Staff Memos'],
              ['SMS', 'Customer SMS'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                filter === id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div
          role="alert"
          className={`p-3 rounded-md border text-xs ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <form
          onSubmit={handleSend}
          className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs h-fit"
        >
          <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Send className="w-4 h-4 text-slate-500" />
            <span>Compose Dispatch</span>
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <select
              aria-label="Company"
              value={companyId}
              onChange={(e) => {
                const cid = Number(e.target.value);
                setCompanyId(cid);
                const br = branches.find((b) => b.companyId === cid);
                setForm({ ...form, branchId: br?.id ?? 1, customerId: '' });
              }}
              className="px-3 py-2 border border-slate-200 rounded-md bg-white"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.companyName}
                </option>
              ))}
            </select>
            <select
              aria-label="Channel"
              value={form.channel}
              onChange={(e) => {
                const channel = e.target.value as 'INTERNAL' | 'SMS';
                setForm({
                  ...form,
                  channel,
                  recipientType: channel === 'SMS' ? 'CUSTOMER' : 'STAFF',
                });
              }}
              className="px-3 py-2 border border-slate-200 rounded-md bg-white"
            >
              <option value="INTERNAL">Internal Branch Memo</option>
              <option value="SMS">Borrower SMS Reminder</option>
            </select>
          </div>

          {form.channel === 'SMS' && (
            <select
              aria-label="Select customer borrower"
              value={form.customerId}
              onChange={(e) => {
                const cid = e.target.value;
                const cust = compCustomers.find((c) => c.id === Number(cid));
                setForm({
                  ...form,
                  customerId: cid,
                  recipientName: cust ? `${cust.firstName} ${cust.lastName}` : '',
                  recipientAddress: cust?.phone ?? '',
                });
              }}
              className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
            >
              <option value="">Select Registered Borrower (Optional)...</option>
              {compCustomers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.customerNumber} — {c.firstName} {c.lastName} ({c.phone})
                </option>
              ))}
            </select>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              required
              placeholder="Recipient Name *"
              value={form.recipientName}
              onChange={(e) => setForm({ ...form, recipientName: e.target.value })}
              className="px-3 py-2 border border-slate-200 rounded-md"
            />
            <input
              placeholder={form.channel === 'SMS' ? 'Phone (+255...)' : 'Department / Role'}
              value={form.recipientAddress}
              onChange={(e) => setForm({ ...form, recipientAddress: e.target.value })}
              className="px-3 py-2 border border-slate-200 rounded-md font-mono"
            />
          </div>
          <input
            required
            placeholder="Subject *"
            value={form.subject}
            onChange={(e) => setForm({ ...form, subject: e.target.value })}
            className="w-full px-3 py-2 border border-slate-200 rounded-md"
          />
          <textarea
            required
            rows={4}
            placeholder="Write message or SMS notice..."
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
            className="w-full px-3 py-2 border border-slate-200 rounded-md"
          />
          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            {submitting ? 'Sending...' : 'Send Message'}
          </button>
        </form>

        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Mail className="w-4 h-4 text-slate-500" />
              <span>Communication Log ({visibleMessages.length})</span>
            </h2>
          </div>
          <ul className="divide-y divide-slate-100 text-xs">
            {visibleMessages.length === 0 ? (
              <li className="p-6 text-slate-500">No messages match this filter.</li>
            ) : (
              visibleMessages.map((msg) => {
                const br = branches.find((b) => b.id === msg.branchId);
                return (
                  <li
                    key={msg.id}
                    className={`p-4 space-y-2 ${!msg.isRead ? 'bg-slate-50/80' : ''}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {msg.subject}
                          {!msg.isRead && (
                            <span className="ml-2 text-[11px] font-medium text-sky-700">
                              Unread
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          From {msg.senderName} → To {msg.recipientName}{' '}
                          {msg.recipientAddress ? `(${msg.recipientAddress})` : ''} ·{' '}
                          {msg.channel} {br ? `· ${br.branchName}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono text-[11px] text-slate-500">
                          {formatShortDate(msg.sentAt)}
                        </span>
                        {!msg.isRead && (
                          <button
                            type="button"
                            onClick={() => markRead(msg.id)}
                            className="text-xs font-medium text-sky-700 hover:underline cursor-pointer"
                          >
                            Mark Read
                          </button>
                        )}
                        {!isLoanOfficer && (
                          <button
                            type="button"
                            onClick={() => handleDeleteMessage(msg.id, msg.subject)}
                            aria-label={`Delete message ${msg.subject}`}
                            className="text-xs font-medium text-red-700 hover:underline cursor-pointer"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-slate-700 leading-relaxed">{msg.body}</p>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      </div>
    </div>
  );
}
