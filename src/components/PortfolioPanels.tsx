import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Download, Eye, FileText, Printer } from 'lucide-react';
import {
  downloadCsv,
  formatDdMmYyyy,
  formatMoney,
  formatMonthLabel,
  formatNumeric,
  getStatusLabelStyle,
} from '../lib/format';
import { getEatTodayIso } from '../lib/eatTime';
import {
  buildGroupedCustomerStatement,
  computeArrearsAgingDays,
  getAgingBucket,
  roundMoney,
} from '../lib/loanEngine';
import { CompanyLetterhead } from './CompanyLetterhead';
import { SearchableCustomerSelect } from './SearchableCustomerSelect';
import type {
  Branch,
  Company,
  Loan,
  NavPanelId,
  UserProfile,
  WorkspaceData,
} from '../types/lrms';

interface PanelCommonProps {
  data: WorkspaceData;
  companies: Company[];
  branches: Branch[];
  currentUser: UserProfile;
  selectedCompanyId: number | 'ALL';
  apiCall: (url: string, method: string, body?: unknown) => Promise<unknown>;
  onNavigate: (panel: NavPanelId) => void;
}

/* ============================================================================
 * 1. LOAN MONITORING, SCHEDULES & CLOSURE
 * ============================================================================ */
export function MonitoringPanel({
  data,
  companies,
  currentUser,
  apiCall,
  initialLoanId = null,
}: PanelCommonProps & { initialLoanId?: number | null }) {
  const isLoanOfficer = currentUser.role === 'Loan Officer';
  const [selectedLoan, setSelectedLoan] = useState<Loan | null>(
    (initialLoanId ? data.loans.find((l) => l.id === initialLoanId) : null) ??
      data.loans[0] ??
      null,
  );
  const [filterStatus, setFilterStatus] = useState<'ALL' | 'ACTIVE' | 'IN_ARREARS' | 'PAID_OFF' | 'CLOSED'>('ALL');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (initialLoanId) {
      const target = data.loans.find((l) => l.id === initialLoanId);
      if (target) setSelectedLoan(target);
    }
  }, [initialLoanId, data.loans]);

  const visibleLoans = data.loans.filter(
    (l) => filterStatus === 'ALL' || l.status === filterStatus,
  );
  const activeLoan = selectedLoan
    ? data.loans.find((l) => l.id === selectedLoan.id) ?? visibleLoans[0] ?? null
    : visibleLoans[0] ?? null;

  const loanSched = activeLoan
    ? data.schedules.filter((s) => s.loanId === activeLoan.id)
    : [];

  async function handleCloseLoan(loanId: number) {
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/loans/${loanId}/close`, 'POST', {});
      setFeedback({ type: 'ok', msg: 'Loan closed and linked pledged collateral released.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Closure failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">Portfolio Surveillance &amp; Closure</p>
          <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
            Loan Monitoring &amp; Schedules
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
          {(['ALL', 'ACTIVE', 'IN_ARREARS', 'PAID_OFF', 'CLOSED'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setFilterStatus(st)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                filterStatus === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {st.replace('_', ' ')}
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
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              Loan Accounts ({visibleLoans.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Loan #</th>
                  <th className="py-2.5 px-4">Borrower</th>
                  <th className="py-2.5 px-4 text-right">Outstanding</th>
                  <th className="py-2.5 px-4">Maturity</th>
                  <th className="py-2.5 px-4">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleLoans.map((l) => {
                  const cust = data.customers.find((c) => c.id === l.customerId);
                  const comp = companies.find((c) => c.id === l.companyId);
                  const isSel = activeLoan?.id === l.id;
                  return (
                    <tr
                      key={l.id}
                      onClick={() => setSelectedLoan(l)}
                      className={`cursor-pointer ${isSel ? 'bg-slate-900 text-white' : 'hover:bg-slate-50'}`}
                    >
                      <td className="py-2.5 px-4 font-mono font-medium">{l.loanNumber}</td>
                      <td className="py-2.5 px-4">
                        {cust ? `${cust.firstName} ${cust.lastName}` : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium">
                        {formatMoney(l.outstandingBalance, comp?.currency)}
                      </td>
                      <td className="py-2.5 px-4 font-mono">{l.maturityDate}</td>
                      <td className={`py-2.5 px-4 ${isSel ? 'text-white' : getStatusLabelStyle(l.status)}`}>
                        {l.status.replace('_', ' ')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          {!activeLoan ? (
            <p className="text-xs text-slate-500">Select a loan account to inspect its schedule.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <p className="text-xs font-mono text-slate-500">{activeLoan.loanNumber}</p>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Amortization Schedule ({loanSched.length} Installments)
                  </h3>
                </div>
                {Number(activeLoan.outstandingBalance) <= 0.01 &&
                  activeLoan.status !== 'CLOSED' &&
                  !isLoanOfficer && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleCloseLoan(activeLoan.id)}
                      className="px-3 py-1.5 text-xs font-medium bg-emerald-700 text-white rounded-md hover:bg-emerald-800 cursor-pointer"
                    >
                      Close Settled Loan
                    </button>
                  )}
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs bg-slate-50 p-3 rounded-md border border-slate-200">
                <div>
                  <span className="text-slate-500 block">Principal</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatMoney(activeLoan.principal)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Paid to Date</span>
                  <span className="font-mono font-semibold text-emerald-700">
                    {formatMoney(Number(activeLoan.principalPaid) + Number(activeLoan.interestPaid))}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Outstanding</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatMoney(activeLoan.outstandingBalance)}
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto max-h-80">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                      <th className="py-2 px-2">#</th>
                      <th className="py-2 px-2">Due Date</th>
                      <th className="py-2 px-2 text-right">Principal</th>
                      <th className="py-2 px-2 text-right">Interest</th>
                      <th className="py-2 px-2 text-right">Total Due</th>
                      <th className="py-2 px-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {loanSched.map((s) => (
                      <tr key={s.id}>
                        <td className="py-2 px-2 font-mono">{s.installmentNumber}</td>
                        <td className="py-2 px-2 font-mono text-slate-600">{s.dueDate}</td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums">
                          {formatMoney(s.principalDue)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums">
                          {formatMoney(s.interestDue)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums font-medium">
                          {formatMoney(s.totalDue)}
                        </td>
                        <td className={`py-2 px-2 ${getStatusLabelStyle(s.status)}`}>{s.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. COLLATERAL & GUARANTOR REGISTRY (Missing Operational Panel #1)
 * ============================================================================ */
export function CollateralPanel({
  data,
  companies,
  branches,
  selectedCompanyId,
  apiCall,
}: PanelCommonProps) {
  const defaultCompanyId =
    selectedCompanyId === 'ALL' ? companies[0]?.id ?? 1 : selectedCompanyId;
  const [companyId, setCompanyId] = useState<number>(defaultCompanyId);
  const compBranches = branches.filter((b) => b.companyId === companyId);
  const compCustomers = data.customers.filter((c) => c.companyId === companyId);
  const compApps = data.applications.filter((a) => a.companyId === companyId);

  const [form, setForm] = useState({
    branchId: compBranches[0]?.id ?? 1,
    customerId: compCustomers[0]?.id ?? 0,
    loanApplicationId: '',
    assetType: 'Motor Vehicle Title',
    description: '',
    serialOrTitleRef: '',
    appraisedValue: '',
  });
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleAddCollateral(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall('/api/collaterals', 'POST', {
        ...form,
        companyId,
        branchId: Number(form.branchId || compBranches[0]?.id),
        customerId: Number(form.customerId || compCustomers[0]?.id),
        loanApplicationId: form.loanApplicationId ? Number(form.loanApplicationId) : null,
      });
      setForm({ ...form, description: '', serialOrTitleRef: '', appraisedValue: '' });
      setFeedback({ type: 'ok', msg: 'Collateral asset registered and valued.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to save collateral.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function updateStatus(id: number, status: string) {
    setFeedback(null);
    try {
      await apiCall(`/api/collaterals/${id}`, 'PATCH', { status });
      setFeedback({ type: 'ok', msg: `Collateral status updated to ${status}.` });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Status update failed.' });
    }
  }

  const totalPledgedValue = data.collaterals
    .filter((c) => c.status !== 'RELEASED')
    .reduce((sum, c) => sum + Number(c.appraisedValue), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">Security Valuation &amp; Lien Coverage</p>
          <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
            Collateral &amp; Guarantor Registry
          </h1>
        </div>
        <div className="text-xs font-mono tabular-nums text-slate-700 bg-white border border-slate-200 px-3.5 py-2 rounded-md">
          Active Pledged Coverage: {formatMoney(totalPledgedValue)}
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

      <form
        onSubmit={handleAddCollateral}
        className="bg-white border border-slate-200 rounded-lg p-6 space-y-4 text-xs"
      >
        <h2 className="text-sm font-semibold text-slate-900">Register Pledged Collateral Asset</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <select
            value={companyId}
            onChange={(e) => {
              const cid = Number(e.target.value);
              setCompanyId(cid);
              const br = branches.find((b) => b.companyId === cid);
              const cu = data.customers.find((c) => c.companyId === cid);
              setForm({ ...form, branchId: br?.id ?? 1, customerId: cu?.id ?? 0 });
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
            value={form.customerId || compCustomers[0]?.id || ''}
            onChange={(e) => setForm({ ...form, customerId: Number(e.target.value) })}
            className="px-3 py-2 border border-slate-200 rounded-md bg-white"
          >
            {compCustomers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.customerNumber} — {c.firstName} {c.lastName}
              </option>
            ))}
          </select>
          <select
            value={form.loanApplicationId}
            onChange={(e) => setForm({ ...form, loanApplicationId: e.target.value })}
            className="px-3 py-2 border border-slate-200 rounded-md bg-white"
          >
            <option value="">Link Application (Optional)</option>
            {compApps.map((a) => (
              <option key={a.id} value={a.id}>
                {a.applicationNumber}
              </option>
            ))}
          </select>
          <select
            value={form.assetType}
            onChange={(e) => setForm({ ...form, assetType: e.target.value })}
            className="px-3 py-2 border border-slate-200 rounded-md bg-white"
          >
            <option value="Motor Vehicle Title">Motor Vehicle Title</option>
            <option value="Land / Property Deed">Land / Property Deed</option>
            <option value="Industrial Equipment">Industrial Equipment</option>
            <option value="Commercial Inventory Lien">Commercial Inventory Lien</option>
            <option value="Fixed Deposit Lien">Fixed Deposit Lien</option>
          </select>
          <input
            required
            placeholder="Asset Description"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="sm:col-span-2 px-3 py-2 border border-slate-200 rounded-md"
          />
          <input
            required
            placeholder="Serial / Title / Deed Ref #"
            value={form.serialOrTitleRef}
            onChange={(e) => setForm({ ...form, serialOrTitleRef: e.target.value })}
            className="px-3 py-2 border border-slate-200 rounded-md font-mono"
          />
          <div className="flex gap-2">
            <input
              required
              type="number"
              min="1"
              step="0.01"
              placeholder="Appraised Value"
              value={form.appraisedValue}
              onChange={(e) => setForm({ ...form, appraisedValue: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
            />
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              Add Asset
            </button>
          </div>
        </div>
      </form>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Pledged Collateral Ledger</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Asset &amp; Ref</th>
                  <th className="py-2.5 px-4">Borrower</th>
                  <th className="py-2.5 px-4 text-right">Appraised Value</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Update</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.collaterals.map((col) => {
                  const cust = data.customers.find((c) => c.id === col.customerId);
                  const comp = companies.find((c) => c.id === col.companyId);
                  return (
                    <tr key={col.id}>
                      <td className="py-2.5 px-4">
                        <p className="font-medium text-slate-900">{col.description}</p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {col.assetType} · {col.serialOrTitleRef}
                        </p>
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">
                        {cust ? `${cust.firstName} ${cust.lastName}` : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium">
                        {formatMoney(col.appraisedValue, comp?.currency)}
                      </td>
                      <td className={`py-2.5 px-4 ${getStatusLabelStyle(col.status)}`}>
                        {col.status}
                      </td>
                      <td className="py-2.5 px-4">
                        <select
                          aria-label={`Update status for ${col.serialOrTitleRef}`}
                          value={col.status}
                          onChange={(e) => updateStatus(col.id, e.target.value)}
                          className="px-2 py-1 border border-slate-200 rounded bg-white text-xs"
                        >
                          <option value="PLEDGED">PLEDGED</option>
                          <option value="VERIFIED">VERIFIED</option>
                          <option value="RELEASED">RELEASED</option>
                          <option value="SEIZED">SEIZED</option>
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-4 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Guarantor Exposure Directory</h2>
          </div>
          <ul className="divide-y divide-slate-100 text-xs">
            {data.customers
              .filter((c) => c.guarantorName)
              .map((c) => {
                const activeBal = data.loans
                  .filter((l) => l.customerId === c.id && l.status !== 'CLOSED')
                  .reduce((s, l) => s + Number(l.outstandingBalance), 0);
                return (
                  <li key={c.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-slate-900">{c.guarantorName}</p>
                      <p className="text-[11px] text-slate-500">
                        Guarantees {c.firstName} {c.lastName} ({c.guarantorRelation || 'Guarantor'})
                      </p>
                    </div>
                    <span className="font-mono tabular-nums font-medium text-slate-900">
                      {formatMoney(activeBal)}
                    </span>
                  </li>
                );
              })}
          </ul>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 3. COLLECTIONS & ARREARS RECOVERY WORKBENCH (Missing Operational Panel #2)
 * ============================================================================ */
export function CollectionsPanel({ data, companies, apiCall }: PanelCommonProps) {
  const today = data.eatToday || getEatTodayIso();
  const activeLoans = data.loans.filter((l) => l.status === 'ACTIVE' || l.status === 'IN_ARREARS');

  const loansWithAging = activeLoans.map((loan) => {
    const overdueInsts = data.schedules.filter(
      (s) => s.loanId === loan.id && s.status !== 'PAID' && s.dueDate < today,
    );
    const earliest = overdueInsts.sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0]?.dueDate ?? null;
    const daysOverdue = computeArrearsAgingDays(earliest, today);
    const bucket = getAgingBucket(daysOverdue);
    const arrearsAmount = overdueInsts.reduce(
      (s, i) => s + (Number(i.totalDue) - (Number(i.principalPaid) + Number(i.interestPaid))),
      0,
    );
    return { loan, daysOverdue, bucket, arrearsAmount };
  });

  const buckets = ['CURRENT', '1-30 DAYS', '31-60 DAYS', '61-90 DAYS', '90+ DAYS'] as const;
  const overdueList = loansWithAging.filter((x) => x.daysOverdue > 0 || x.loan.status === 'IN_ARREARS');

  const [selectedLoanId, setSelectedLoanId] = useState<number>(overdueList[0]?.loan.id ?? activeLoans[0]?.id ?? 0);
  const [contactMethod, setContactMethod] = useState('CALL');
  const [outcome, setOutcome] = useState('Promise to Pay Secured');
  const [promiseDate, setPromiseDate] = useState('2026-12-20');
  const [promiseAmount, setPromiseAmount] = useState('');
  const [notes, setNotes] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleLogContact(e: FormEvent) {
    e.preventDefault();
    if (!selectedLoanId) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall('/api/collections', 'POST', {
        loanId: selectedLoanId,
        contactMethod,
        outcome,
        promiseToPayDate: promiseDate,
        promiseAmount: Number(promiseAmount || 0),
        notes,
      });
      setNotes('');
      setPromiseAmount('');
      setFeedback({ type: 'ok', msg: 'Collection recovery activity recorded.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to log activity.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">Arrears Aging &amp; Recovery Actions</p>
        <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
          Collections &amp; Arrears Recovery Workbench
        </h1>
      </div>

      {/* Arrears Aging Buckets */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {buckets.map((b) => {
          const matching = loansWithAging.filter((x) => x.bucket === b);
          const totalBal = matching.reduce((s, x) => s + Number(x.loan.outstandingBalance), 0);
          return (
            <div key={b} className="bg-white border border-slate-200 rounded-lg p-4">
              <p className="text-[11px] font-semibold text-slate-500">{b}</p>
              <p className="text-base font-semibold text-slate-900 font-mono tabular-nums mt-1">
                {formatMoney(totalBal)}
              </p>
              <p className="text-xs text-slate-500 mt-0.5">{matching.length} accounts</p>
            </div>
          );
        })}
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
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              Overdue &amp; Watchlist Accounts ({overdueList.length})
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Loan #</th>
                  <th className="py-2.5 px-4">Borrower</th>
                  <th className="py-2.5 px-4 text-right">Days Past Due</th>
                  <th className="py-2.5 px-4 text-right">Arrears Due</th>
                  <th className="py-2.5 px-4">Aging Bucket</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overdueList.map(({ loan, daysOverdue, bucket, arrearsAmount }) => {
                  const cust = data.customers.find((c) => c.id === loan.customerId);
                  const comp = companies.find((c) => c.id === loan.companyId);
                  return (
                    <tr
                      key={loan.id}
                      onClick={() => setSelectedLoanId(loan.id)}
                      className={`cursor-pointer ${
                        selectedLoanId === loan.id ? 'bg-slate-900 text-white' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2.5 px-4 font-mono font-medium">{loan.loanNumber}</td>
                      <td className="py-2.5 px-4">
                        {cust ? `${cust.firstName} ${cust.lastName} (${cust.phone})` : '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {daysOverdue}d
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium">
                        {formatMoney(arrearsAmount, comp?.currency)}
                      </td>
                      <td className="py-2.5 px-4 font-mono">{bucket}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">Log Recovery Outreach</h2>
          <form onSubmit={handleLogContact} className="space-y-3">
            <select
              value={selectedLoanId}
              onChange={(e) => setSelectedLoanId(Number(e.target.value))}
              className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
            >
              {activeLoans.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.loanNumber} (Bal: {l.outstandingBalance})
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-3">
              <select
                value={contactMethod}
                onChange={(e) => setContactMethod(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-md bg-white"
              >
                <option value="CALL">Phone Call</option>
                <option value="SMS">SMS Reminder</option>
                <option value="FIELD_VISIT">Field Visit</option>
                <option value="NOTICE">Demand Notice</option>
              </select>
              <input
                required
                placeholder="Outcome"
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="date"
                value={promiseDate}
                onChange={(e) => setPromiseDate(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-md"
              />
              <input
                type="number"
                step="0.01"
                placeholder="Promise Amount"
                value={promiseAmount}
                onChange={(e) => setPromiseAmount(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-md font-mono"
              />
            </div>
            <textarea
              required
              rows={2}
              placeholder="Collection call notes & follow-up commitment..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-md"
            />
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 cursor-pointer"
            >
              Save Collection Activity
            </button>
          </form>

          <div className="border-t border-slate-200 pt-3">
            <h3 className="font-semibold text-slate-900 mb-2">Recent Outreach History</h3>
            <ul className="space-y-2 max-h-56 overflow-y-auto">
              {data.collectionLogs.map((log) => (
                <li key={log.id} className="pb-2 border-b border-slate-100">
                  <div className="flex justify-between font-medium text-slate-800">
                    <span>
                      {log.contactMethod} · {log.outcome}
                    </span>
                    <span className="text-slate-500">{log.officerName}</span>
                  </div>
                  <p className="text-slate-600 mt-0.5">{log.notes}</p>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 4. PRINTABLE DOCUMENTS, CONTRACTS & RECEIPTS CENTER (Missing Panel #4)
 * ============================================================================ */
export function DocumentsPanel({
  data,
  companies,
  branches,
  initialDocMode = 'statement',
  initialLoanId = null,
  initialReceiptId = null,
}: PanelCommonProps & {
  initialDocMode?: 'statement' | 'contract' | 'receipt' | 'closing';
  initialLoanId?: number | null;
  initialReceiptId?: number | null;
}) {
  const [docMode, setDocMode] = useState<'statement' | 'contract' | 'receipt' | 'closing'>(
    initialDocMode,
  );
  const [selectedLoanId, setSelectedLoanId] = useState<number>(
    initialLoanId ?? data.loans[0]?.id ?? 0,
  );
  const [selectedReceiptId, setSelectedReceiptId] = useState<number>(
    initialReceiptId ?? 0,
  );
  const [receiptCustomerId, setReceiptCustomerId] = useState<number | ''>(() => {
    if (initialReceiptId) {
      const r = data.repayments.find((rep) => rep.id === initialReceiptId);
      const l = data.loans.find((ln) => ln.id === r?.loanId);
      return l?.customerId ?? '';
    }
    return '';
  });

  useEffect(() => {
    setDocMode(initialDocMode);
  }, [initialDocMode]);

  useEffect(() => {
    if (initialLoanId) setSelectedLoanId(initialLoanId);
  }, [initialLoanId]);

  useEffect(() => {
    if (initialReceiptId) {
      setSelectedReceiptId(initialReceiptId);
      const r = data.repayments.find((rep) => rep.id === initialReceiptId);
      const l = data.loans.find((ln) => ln.id === r?.loanId);
      if (l?.customerId) setReceiptCustomerId(l.customerId);
    }
  }, [initialReceiptId, data.repayments, data.loans]);

  const loan = data.loans.find((l) => l.id === selectedLoanId) ?? data.loans[0];
  const loanCust = data.customers.find((c) => c.id === loan?.customerId);
  const loanComp = companies.find((c) => c.id === loan?.companyId);
  const loanBranch = branches.find((b) => b.id === loan?.branchId);
  const loanSched = data.schedules.filter((s) => s.loanId === loan?.id);
  const loanReps = data.repayments.filter((r) => r.loanId === loan?.id);

  // Receipt 3-step lookups
  const receiptCustomer =
    typeof receiptCustomerId === 'number'
      ? data.customers.find((c) => c.id === receiptCustomerId) ?? null
      : null;
  const receiptCustomerLoans = receiptCustomer
    ? data.loans.filter((l) => l.customerId === receiptCustomer.id)
    : [];
  const receiptCustomerLoanIds = new Set(receiptCustomerLoans.map((l) => l.id));
  const receiptCustomerBranch =
    receiptCustomer && receiptCustomerLoans[0]
      ? branches.find((b) => b.id === receiptCustomerLoans[0].branchId)
      : receiptCustomer
        ? branches.find((b) => b.id === receiptCustomer.branchId)
        : null;
  const customerRepayments = receiptCustomer
    ? data.repayments
        .filter((r) => receiptCustomerLoanIds.has(r.loanId) && !r.isReversed)
        .sort((a, b) => a.paymentDate.localeCompare(b.paymentDate) || a.id - b.id)
    : [];

  const receipt = selectedReceiptId
    ? data.repayments.find((r) => r.id === selectedReceiptId) ?? null
    : null;
  const recLoan = receipt ? data.loans.find((l) => l.id === receipt.loanId) : null;
  const recCust = recLoan ? data.customers.find((c) => c.id === recLoan.customerId) : null;
  const recComp = receipt ? companies.find((c) => c.id === receipt.companyId) : null;
  const recBranch = receipt
    ? branches.find((b) => b.id === receipt.branchId) ??
      (recLoan ? branches.find((b) => b.id === recLoan.branchId) : null)
    : null;

  // Compute remaining loan balance immediately after this receipt
  const remainingAfterReceipt = (() => {
    if (!receipt || !recLoan) return 0;
    const paidUpToThisReceipt = data.repayments
      .filter(
        (r) =>
          r.loanId === recLoan.id &&
          !r.isReversed &&
          (r.paymentDate < receipt.paymentDate ||
            (r.paymentDate === receipt.paymentDate && r.id <= receipt.id)),
      )
      .reduce((s, r) => s + Number(r.amount || 0), 0);
    return Math.max(0, roundMoney(Number(recLoan.totalPayable || 0) - paidUpToThisReceipt));
  })();

  const receiptMonthLabel = receipt ? formatMonthLabel(receipt.paymentDate).toUpperCase() : '';
  const recCurrency = recComp?.currency || 'Tsh';
  const recDisplayNumber = receipt?.receiptNumber.replace(/\D/g, '') || receipt?.receiptNumber || '';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 no-print">
        <div>
          <p className="text-xs font-medium text-slate-500">Customer Statements, Contracts &amp; Receipts</p>
          <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
            Printable Documents Center
          </h1>
        </div>
        {docMode !== 'receipt' && (
          <button
            type="button"
            onClick={() => window.print()}
            className="px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 flex items-center gap-2 cursor-pointer w-fit"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Document</span>
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 no-print">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
          {(
            [
              ['statement', 'Loan Statement'],
              ['contract', 'Loan Contract'],
              ['receipt', 'Payment Receipt'],
              ['closing', 'Daily Closing Sheet'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setDocMode(id);
                if (id !== 'receipt') setSelectedReceiptId(0);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded cursor-pointer ${
                docMode === id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {docMode !== 'receipt' && docMode !== 'closing' ? (
          <select
            value={loan?.id ?? ''}
            onChange={(e) => setSelectedLoanId(Number(e.target.value))}
            className="px-3 py-2 text-xs border border-slate-200 rounded-md bg-white"
          >
            {data.loans.map((l) => (
              <option key={l.id} value={l.id}>
                {l.loanNumber}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {docMode === 'receipt' ? (
        receipt ? (
          /* Step 3: Formal Swahili STAKABADHI YA FEDHA */
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setSelectedReceiptId(0)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 hover:underline cursor-pointer no-print"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to repayment list</span>
            </button>

            <div className="bg-white border border-slate-300 rounded-sm shadow-xs max-w-4xl mx-auto overflow-hidden print-only-surface">
              {/* Formal Letterhead */}
              <div className="px-6 sm:px-10 pt-7 pb-5 flex flex-col sm:flex-row items-center justify-center gap-5 border-b-2 border-[#7A1C1C]">
                <div className="flex flex-col items-center shrink-0">
                  <div
                    className="w-16 h-16 rounded-full border-2 flex items-center justify-center bg-white"
                    style={{ borderColor: recComp?.themeColor || '#1E5B88' }}
                  >
                    <svg viewBox="0 0 40 40" className="w-10 h-10" fill="none" aria-hidden="true">
                      <circle
                        cx="20"
                        cy="20"
                        r="16"
                        stroke={recComp?.themeColor || '#1E5B88'}
                        strokeWidth="1.6"
                        strokeDasharray="3 2"
                      />
                      <path
                        d="M11 26L17.5 19.5L22 23.5L29 14"
                        stroke="#15803D"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M24.5 14H29V18.5"
                        stroke="#15803D"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </div>
                  <span className="text-[10px] font-bold tracking-wider text-slate-700 font-mono mt-1 uppercase">
                    {(recComp?.companyCode || 'CO').slice(0, 8)}
                  </span>
                </div>
                <div className="text-center sm:text-left space-y-0.5">
                  <h2
                    className="text-xl sm:text-2xl font-extrabold uppercase tracking-tight"
                    style={{ color: recComp?.themeColor || '#1E5B88' }}
                  >
                    {recComp?.companyName || 'MICROFINANCE COMPANY LIMITED'}
                  </h2>
                  <p className="text-xs font-bold uppercase text-slate-900">
                    {recComp?.address || 'P.O. BOX — TANZANIA'}
                  </p>
                  <p className="text-xs text-slate-800">
                    Mobile: {recComp?.phone || '—'}; Email: {recComp?.email || '—'}
                  </p>
                </div>
              </div>

              {/* Swahili Receipt Body */}
              <div className="px-6 sm:px-10 py-8 space-y-6 text-sm text-slate-900">
                <div className="relative flex items-center justify-center">
                  <h3 className="text-base sm:text-lg font-extrabold uppercase underline underline-offset-4 tracking-wide text-slate-950">
                    STAKABADHI YA FEDHA
                  </h3>
                  <span className="absolute right-0 top-0 text-sm font-bold font-mono text-slate-950">
                    {recDisplayNumber || receipt.receiptNumber}
                  </span>
                </div>

                <div className="space-y-5 pt-2">
                  <div className="flex flex-wrap items-baseline gap-x-6 gap-y-3">
                    <p>
                      Jina la Mteja :{' '}
                      <span className="font-bold uppercase underline underline-offset-4 px-2">
                        {recCust
                          ? [recCust.firstName, recCust.middleName, recCust.lastName]
                              .filter(Boolean)
                              .join(' ')
                          : '—'}
                      </span>
                    </p>
                    <p>
                      Tawi la :{' '}
                      <span className="font-bold uppercase underline underline-offset-4 px-2">
                        {recBranch?.branchName || 'HEAD OFFICE'}
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-baseline gap-x-6 gap-y-3">
                    <p>
                      Nimepokea{' '}
                      <span className="font-bold underline underline-offset-4 px-2 font-mono">
                        {recCurrency} &nbsp;{formatNumeric(Math.round(Number(receipt.amount || 0)), 0)} /=
                      </span>
                    </p>
                    <p>
                      Kwa malipo ya{' '}
                      <span className="font-bold underline underline-offset-4 px-2">
                        marejesho ya mkopo wa Mwezi {receiptMonthLabel}
                      </span>
                    </p>
                  </div>

                  <p>
                    Deni la mkopo lililobakia ni{' '}
                    <span className="font-bold underline underline-offset-4 px-2 font-mono">
                      {recCurrency} &nbsp;{formatNumeric(Math.round(remainingAfterReceipt), 0)} /=
                    </span>
                  </p>

                  <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-4 pt-3">
                    <p>
                      Jina la muhudumu:{' '}
                      <span className="font-bold uppercase pl-2">
                        {receipt.receivedByName || '—'}
                      </span>
                    </p>
                    <p className="flex items-baseline gap-2">
                      <span>Saini :</span>
                      <span className="inline-block w-40 border-b border-slate-900" aria-hidden="true" />
                    </p>
                    <p>
                      Tarehe:{' '}
                      <span className="font-bold font-mono pl-1">
                        {formatDdMmYyyy(receipt.paymentDate)}
                      </span>
                    </p>
                  </div>
                </div>
              </div>

              {/* Footer PRINT Action */}
              <div className="px-6 sm:px-10 py-3 border-t border-slate-200 flex justify-end no-print">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-6 py-1.5 text-xs font-semibold uppercase tracking-wide text-slate-800 bg-white border border-slate-400 rounded-xs hover:bg-slate-50 cursor-pointer"
                >
                  PRINT
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* Step 1 & Step 2: CUSTOMER LOAN PAYMENT RECEIPT */
          <div className="bg-white border border-slate-200 rounded-md p-6 sm:p-8 space-y-6 shadow-xs">
            <div className="border-b border-slate-300 pb-3">
              <h2 className="text-sm sm:text-base font-extrabold uppercase tracking-wide text-slate-950">
                CUSTOMER LOAN PAYMENT RECEIPT
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-3 max-w-2xl">
              <label
                htmlFor="receipt-customer-select"
                className="sm:col-span-4 text-xs font-medium text-slate-700"
              >
                Customer Name
              </label>
              <div className="sm:col-span-8">
                <SearchableCustomerSelect
                  id="receipt-customer-select"
                  customers={data.customers}
                  value={receiptCustomerId}
                  onChange={(val) => {
                    if (typeof val === 'number') {
                      setReceiptCustomerId(val);
                    } else {
                      setReceiptCustomerId('');
                    }
                    setSelectedReceiptId(0);
                  }}
                  placeholder="Select Customer Name"
                  searchPlaceholder="Search by name or check no..."
                />
              </div>
            </div>

            {receiptCustomer && (
              <div className="space-y-4 pt-2">
                <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2 text-xs text-slate-900">
                  <p>
                    Check No :{' '}
                    <span className="font-bold underline underline-offset-4 font-mono">
                      {receiptCustomer.nationalId || receiptCustomer.customerNumber}
                    </span>
                  </p>
                  <p>
                    Branch :{' '}
                    <span className="font-bold underline underline-offset-4 uppercase">
                      {receiptCustomerBranch?.branchName || 'HEAD OFFICE'}
                    </span>
                  </p>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-xs">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#77ECE7] text-slate-900 font-bold">
                        <th className="py-2.5 px-4 border-b border-slate-200 w-16">No.</th>
                        <th className="py-2.5 px-4 border-b border-slate-200">Date</th>
                        <th className="py-2.5 px-4 border-b border-slate-200">Description</th>
                        <th className="py-2.5 px-4 border-b border-slate-200 text-right">Amount</th>
                        <th className="py-2.5 px-4 border-b border-slate-200">Receipt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {customerRepayments.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 px-4 text-center text-slate-500">
                            No posted loan payments recorded for this customer yet.
                          </td>
                        </tr>
                      ) : (
                        customerRepayments.map((r, idx) => (
                          <tr key={r.id} className="hover:bg-slate-50/80">
                            <td className="py-2.5 px-4 text-slate-800">{idx + 1}</td>
                            <td className="py-2.5 px-4 font-mono text-slate-800">
                              {formatDdMmYyyy(r.paymentDate)}
                            </td>
                            <td className="py-2.5 px-4 text-slate-800">Loan payment</td>
                            <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-950">
                              {formatNumeric(Math.round(Number(r.amount || 0)), 0)}
                            </td>
                            <td className="py-2.5 px-4">
                              <button
                                type="button"
                                onClick={() => setSelectedReceiptId(r.id)}
                                className="font-mono font-bold text-sky-700 hover:text-sky-900 hover:underline cursor-pointer"
                              >
                                {r.receiptNumber.replace(/\D/g, '') || r.receiptNumber}
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )
      ) : (
      <div className="bg-white border border-slate-200 rounded-lg p-8 print-only-surface space-y-6 text-xs">
        {docMode === 'statement' && loan && (
          <>
            <div className="flex justify-between items-start border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {loanComp?.companyName} — Customer Loan Statement
                </h2>
                <p className="text-slate-500 mt-0.5">
                  Branch: {loanBranch?.branchName} · Generated {data.eatToday || getEatTodayIso()}
                </p>
              </div>
              <div className="text-right font-mono">
                <p className="font-semibold text-slate-900">{loan.loanNumber}</p>
                <p className="text-slate-500">Status: {loan.status}</p>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <span className="text-slate-500 block">Borrower</span>
                <span className="font-semibold text-slate-900">
                  {loanCust?.firstName} {loanCust?.lastName} ({loanCust?.customerNumber})
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Principal</span>
                <span className="font-mono font-semibold">{formatMoney(loan.principal, loanComp?.currency)}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Total Payable</span>
                <span className="font-mono font-semibold">{formatMoney(loan.totalPayable, loanComp?.currency)}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Current Balance</span>
                <span className="font-mono font-semibold">{formatMoney(loan.outstandingBalance, loanComp?.currency)}</span>
              </div>
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 mb-2">Repayment History</h3>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2">Receipt</th>
                    <th className="py-2">Date</th>
                    <th className="py-2">Method</th>
                    <th className="py-2 text-right">Principal</th>
                    <th className="py-2 text-right">Interest</th>
                    <th className="py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loanReps.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 font-mono">{r.receiptNumber}</td>
                      <td className="py-2 font-mono">{r.paymentDate}</td>
                      <td className="py-2">{r.method}</td>
                      <td className="py-2 text-right font-mono">{formatMoney(r.principalAllocated, loanComp?.currency)}</td>
                      <td className="py-2 text-right font-mono">{formatMoney(r.interestAllocated, loanComp?.currency)}</td>
                      <td className="py-2 text-right font-mono font-semibold">
                        {formatMoney(r.amount, loanComp?.currency)} {r.isReversed ? '(REV)' : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {docMode === 'contract' && loan && (
          <>
            <div className="border-b border-slate-200 pb-4">
              <h2 className="text-base font-bold text-slate-900">
                {loanComp?.companyName} — Microfinance Credit Agreement
              </h2>
              <p className="text-slate-500 mt-0.5">
                Contract Reference: {loan.loanNumber} · Originated at {loanBranch?.branchName}
              </p>
            </div>
            <p className="leading-relaxed text-slate-700">
              This Loan Agreement is executed between <strong>{loanComp?.companyName}</strong> (&ldquo;Lender&rdquo;)
              and <strong>{loanCust?.firstName} {loanCust?.lastName}</strong> (Customer ID{' '}
              <span className="font-mono">{loanCust?.customerNumber}</span>, National ID{' '}
              <span className="font-mono">{loanCust?.nationalId}</span>) (&ldquo;Borrower&rdquo;), guaranteed by{' '}
              <strong>{loanCust?.guarantorName || 'Authorized Surety'}</strong>.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 bg-slate-50 p-4 rounded border border-slate-200">
              <div>
                <span className="text-slate-500 block">Approved Principal</span>
                <span className="font-mono font-semibold">{formatMoney(loan.principal, loanComp?.currency)}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Interest Method &amp; Rate</span>
                <span className="font-mono font-semibold">{loan.interestMethod} @ {loan.interestRate}%</span>
              </div>
              <div>
                <span className="text-slate-500 block">Maturity Date</span>
                <span className="font-mono font-semibold">{loan.maturityDate}</span>
              </div>
            </div>
            <div>
              <h3 className="font-semibold text-slate-900 mb-2">Contractual Repayment Schedule</h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
                {loanSched.slice(0, 12).map((s) => (
                  <div key={s.id} className="p-2 border border-slate-200 rounded">
                    #{s.installmentNumber} · {s.dueDate}: {formatMoney(s.totalDue, loanComp?.currency)}
                  </div>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-12 pt-10">
              <div className="border-t border-slate-400 pt-2">Borrower Signature &amp; Date</div>
              <div className="border-t border-slate-400 pt-2">Authorized Branch Officer &amp; Stamp</div>
            </div>
          </>
        )}

        {docMode === 'closing' && (
          <div className="space-y-4">
            <div className="border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">
                Daily Branch Closing &amp; Cash Summary Sheet
              </h2>
              <p className="text-slate-500">Business Date (EAT): {data.eatToday || getEatTodayIso()}</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="p-3 border border-slate-200 rounded">
                <span className="text-slate-500 block">Total Cash &amp; Bank Float</span>
                <span className="font-mono text-sm font-semibold">
                  {formatMoney(data.cashAccounts.reduce((s, a) => s + Number(a.balance), 0))}
                </span>
              </div>
              <div className="p-3 border border-slate-200 rounded">
                <span className="text-slate-500 block">Active Collections Today</span>
                <span className="font-mono text-sm font-semibold">
                  {formatMoney(
                    data.repayments
                      .filter((r) => !r.isReversed && (r.businessDate || r.paymentDate) === (data.eatToday || getEatTodayIso()))
                      .reduce((s, r) => s + Number(r.amount), 0),
                  )}
                </span>
              </div>
              <div className="p-3 border border-slate-200 rounded">
                <span className="text-slate-500 block">Posted Expenses Today</span>
                <span className="font-mono text-sm font-semibold">
                  {formatMoney(
                    data.expenses
                      .filter(
                        (e) =>
                          (e.businessDate || e.expenseDate) === (data.eatToday || getEatTodayIso()) &&
                          !e.category.toLowerCase().includes('income'),
                      )
                      .reduce((s, e) => s + Number(e.amount), 0),
                  )}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 5. CUSTOMER LOANS REPORT + INLINE REPAYMENT SCHEDULES DRILL-DOWN
 * ============================================================================ */
export function CustomerLoansReportPanel({
  data,
  companies,
  branches,
  selectedCompanyId,
  onOpenLoanContract,
}: PanelCommonProps & { onOpenLoanContract?: (loanId: number) => void }) {
  const [customerId, setCustomerId] = useState<number | 'ALL'>(
    data.customers[0]?.id ?? 'ALL',
  );
  const [drilldownLoanId, setDrilldownLoanId] = useState<number | null>(null);

  const selectedCustomer =
    typeof customerId === 'number'
      ? data.customers.find((c) => c.id === customerId) ?? null
      : null;

  const filteredLoans = data.loans.filter(
    (l) => customerId === 'ALL' || l.customerId === customerId,
  );

  const drilldownLoan = drilldownLoanId
    ? data.loans.find((l) => l.id === drilldownLoanId) ?? null
    : null;
  const drilldownCust = drilldownLoan
    ? data.customers.find((c) => c.id === drilldownLoan.customerId) ?? null
    : null;
  const drilldownBranch = drilldownLoan
    ? branches.find((b) => b.id === drilldownLoan.branchId) ?? null
    : null;
  const drilldownComp = drilldownLoan
    ? companies.find((c) => c.id === drilldownLoan.companyId) ?? null
    : null;
  const drilldownSchedules = drilldownLoan
    ? data.schedules
        .filter((s) => s.loanId === drilldownLoan.id)
        .sort((a, b) => a.installmentNumber - b.installmentNumber)
    : [];

  const headerCompany =
    (selectedCustomer
      ? companies.find((c) => c.id === selectedCustomer.companyId)
      : null) ??
    (selectedCompanyId !== 'ALL'
      ? companies.find((c) => c.id === selectedCompanyId)
      : companies[0]) ??
    null;

  const headerBranch = selectedCustomer
    ? branches.find((b) => b.id === selectedCustomer.branchId) ?? null
    : null;

  const totalPrincipal = roundMoney(
    filteredLoans.reduce((s, l) => s + Number(l.principal || 0), 0),
  );
  const totalInterest = roundMoney(
    filteredLoans.reduce((s, l) => s + Number(l.interestTotal || 0), 0),
  );
  const totalPenalty = roundMoney(
    filteredLoans.reduce((s, l) => s + Number(l.feesTotal || 0), 0),
  );
  const totalAmount = roundMoney(
    filteredLoans.reduce((s, l) => s + Number(l.totalPayable || 0), 0),
  );
  const totalPaid = roundMoney(
    filteredLoans.reduce(
      (s, l) =>
        s + Number(l.principalPaid || 0) + Number(l.interestPaid || 0) + Number(l.feesPaid || 0),
      0,
    ),
  );
  const totalOutstanding = roundMoney(
    filteredLoans.reduce((s, l) => s + Number(l.outstandingBalance || 0), 0),
  );

  // Drill-down: Inline LOAN REPAYMENT SCHEDULES view
  if (drilldownLoan && drilldownCust) {
    const schedPrinTotal = roundMoney(
      drilldownSchedules.reduce((s, row) => s + Number(row.principalDue || 0), 0),
    );
    const schedIntTotal = roundMoney(
      drilldownSchedules.reduce((s, row) => s + Number(row.interestDue || 0), 0),
    );
    const schedDueTotal = roundMoney(
      drilldownSchedules.reduce((s, row) => s + Number(row.totalDue || 0), 0),
    );
    const schedPaidTotal = roundMoney(
      drilldownSchedules.reduce(
        (s, row) => s + Number(row.principalPaid || 0) + Number(row.interestPaid || 0),
        0,
      ),
    );
    const schedOutTotal = Math.max(0, roundMoney(schedDueTotal - schedPaidTotal));

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 no-print">
          <button
            type="button"
            onClick={() => setDrilldownLoanId(null)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to loan outstanding</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  `repayment-schedule-${drilldownLoan.loanNumber}.csv`,
                  [
                    'Installment Month',
                    'Principal Repayment',
                    'Interest Repayment',
                    'Penalty Repayment',
                    'Total',
                    'Paid',
                    'Out',
                  ],
                  drilldownSchedules.map((s) => {
                    const paid = Number(s.principalPaid) + Number(s.interestPaid);
                    const out = Math.max(0, Number(s.totalDue) - paid);
                    return [
                      formatMonthLabel(s.dueDate, 'title-slash'),
                      s.principalDue,
                      s.interestDue,
                      '0.00',
                      s.totalDue,
                      paid.toFixed(2),
                      out.toFixed(2),
                    ];
                  }),
                )
              }
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>PRINT</span>
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden print-only-surface">
          <CompanyLetterhead
            company={drilldownComp}
            branch={drilldownBranch}
            reportTitle="LOAN REPAYMENT SCHEDULES"
            subtitle={`LOAN ACCOUNT: ${drilldownLoan.loanNumber}`}
          />

          <div className="px-6 py-3 border-b border-slate-200 bg-slate-50/50 flex flex-wrap gap-x-6 gap-y-1 text-xs">
            <p>
              Customer Name:{' '}
              <strong className="underline underline-offset-2 uppercase">
                {[drilldownCust.firstName, drilldownCust.middleName, drilldownCust.lastName]
                  .filter(Boolean)
                  .join(' ')}
              </strong>
            </p>
            <p>
              NIDA / ID:{' '}
              <strong className="underline underline-offset-2 font-mono">
                {drilldownCust.nationalId || drilldownCust.customerNumber}
              </strong>
            </p>
            <p>
              Branch:{' '}
              <strong className="underline underline-offset-2 uppercase">
                {drilldownBranch?.branchName ?? '—'}
              </strong>
            </p>
            <p>
              Work Station:{' '}
              <strong className="underline underline-offset-2 uppercase">
                {drilldownCust.employerInfo || drilldownCust.occupation || '—'}
              </strong>
            </p>
          </div>

          <div className="overflow-x-auto p-6 pt-4">
            <table className="w-full text-left border-collapse text-xs border border-slate-200">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-100 text-[11px] font-bold text-slate-800">
                  <th className="py-2.5 px-3 border-r border-slate-200">Installment Month</th>
                  <th className="py-2.5 px-3 text-right border-r border-slate-200">
                    Principal Repayment
                  </th>
                  <th className="py-2.5 px-3 text-right border-r border-slate-200">
                    Interest Repayment
                  </th>
                  <th className="py-2.5 px-3 text-right border-r border-slate-200">
                    Penalty Repayment
                  </th>
                  <th className="py-2.5 px-3 text-right border-r border-slate-200">Total</th>
                  <th className="py-2.5 px-3 text-right border-r border-slate-200">Paid</th>
                  <th className="py-2.5 px-3 text-right">Out</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {drilldownSchedules.map((s) => {
                  const paid = roundMoney(Number(s.principalPaid || 0) + Number(s.interestPaid || 0));
                  const out = Math.max(0, roundMoney(Number(s.totalDue || 0) - paid));
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 bg-sky-50/70 font-mono text-slate-900 border-r border-slate-200">
                        {formatMonthLabel(s.dueDate, 'title-slash')}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-slate-200">
                        {formatNumeric(s.principalDue, 0)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-slate-200">
                        {formatNumeric(s.interestDue, 0)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-slate-200">
                        0
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium border-r border-slate-200">
                        {formatNumeric(s.totalDue, 0)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-slate-200">
                        {formatNumeric(paid, 0)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                          out > 0.01 ? 'bg-rose-100/80 text-rose-900' : 'text-slate-400'
                        }`}
                      >
                        {out > 0.01 ? formatNumeric(out, 0) : ''}
                      </td>
                    </tr>
                  );
                })}
                <tr className="bg-amber-100/80 font-bold text-slate-900 border-t-2 border-slate-300">
                  <td className="py-2.5 px-3 border-r border-amber-200">TOTAL</td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-amber-200">
                    {formatNumeric(schedPrinTotal, 0)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-amber-200">
                    {formatNumeric(schedIntTotal, 0)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-amber-200">
                    0
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-amber-200">
                    {formatNumeric(schedDueTotal, 0)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-amber-200">
                    {formatNumeric(schedPaidTotal, 0)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    {formatNumeric(schedOutTotal, 0)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Selector Card */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <p className="text-xs font-medium text-slate-500">Customer Loan Portfolio &amp; Schedules</p>
            <h1 className="text-base font-bold uppercase tracking-tight text-slate-900">
              Customer Loan Outstanding
            </h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  `customer-loan-outstanding-${data.eatToday || getEatTodayIso()}.csv`,
                  [
                    'No',
                    'Loan Type',
                    'Loan ID',
                    'Loan Amount',
                    'Interest Amount',
                    'Penalty Amount',
                    'Total Amount',
                    'Paid Amount',
                    'Outstanding Balance',
                    'Status',
                  ],
                  filteredLoans.map((l, idx) => {
                    const prod = data.products.find((p) => p.id === l.productId);
                    const paid =
                      Number(l.principalPaid) + Number(l.interestPaid) + Number(l.feesPaid);
                    return [
                      idx + 1,
                      prod?.productName ?? 'Loan',
                      l.loanNumber,
                      l.principal,
                      l.interestTotal,
                      l.feesTotal,
                      l.totalPayable,
                      paid.toFixed(2),
                      l.outstandingBalance,
                      Number(l.outstandingBalance) <= 0.01 ? 'Completed' : l.status,
                    ];
                  }),
                )
              }
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>PRINT</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <span className="text-xs font-medium text-slate-700 shrink-0 w-32">Customer Name</span>
          <div className="max-w-md w-full">
            <SearchableCustomerSelect
              id="outstanding-customer-select"
              customers={data.customers}
              value={customerId}
              onChange={(val) => {
                setCustomerId(val);
                setDrilldownLoanId(null);
              }}
              allowAll
              allLabel="All Customers"
              placeholder="Select Customer Name"
            />
          </div>
        </div>
      </div>

      {/* Printable Report Sheet */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden print-only-surface">
        <CompanyLetterhead
          company={headerCompany}
          branch={headerBranch}
          branchLabel={
            headerBranch
              ? `${headerBranch.branchName} BRANCH`
              : customerId === 'ALL'
                ? 'ALL SCOPED BRANCHES'
                : undefined
          }
          reportTitle="CUSTOMER LOAN OUTSTANDING"
        />

        {selectedCustomer && (
          <div className="px-6 py-3 border-b border-slate-200 bg-slate-50/50 flex flex-wrap gap-x-6 gap-y-1 text-xs">
            <p>
              Customer Name:{' '}
              <strong className="underline underline-offset-2 uppercase">
                {[
                  selectedCustomer.firstName,
                  selectedCustomer.middleName,
                  selectedCustomer.lastName,
                ]
                  .filter(Boolean)
                  .join(' ')}
              </strong>
            </p>
            <p>
              Check No:{' '}
              <strong className="underline underline-offset-2 font-mono">
                {selectedCustomer.nationalId || selectedCustomer.customerNumber}
              </strong>
            </p>
            <p>
              Branch:{' '}
              <strong className="underline underline-offset-2 uppercase">
                {headerBranch?.branchName ?? '—'}
              </strong>
            </p>
          </div>
        )}

        <div className="overflow-x-auto p-6 pt-4">
          <table className="w-full text-left border-collapse text-xs border border-slate-200">
            <thead>
              <tr className="border-b border-slate-300 bg-teal-100/80 text-[11px] font-bold text-slate-900">
                <th className="py-2.5 px-3 border-r border-teal-200">No</th>
                <th className="py-2.5 px-3 border-r border-teal-200">Loan Type</th>
                <th className="py-2.5 px-3 border-r border-teal-200">Loan ID</th>
                <th className="py-2.5 px-3 text-right border-r border-teal-200">Loan amount</th>
                <th className="py-2.5 px-3 text-right border-r border-teal-200">Interest Amount</th>
                <th className="py-2.5 px-3 text-right border-r border-teal-200">Penalty Amount</th>
                <th className="py-2.5 px-3 text-right border-r border-teal-200">Total Amount</th>
                <th className="py-2.5 px-3 text-right border-r border-teal-200">Paid Amount</th>
                <th className="py-2.5 px-3 text-right border-r border-teal-200">
                  Outstanding Balance
                </th>
                <th className="py-2.5 px-3 border-r border-teal-200 no-print">
                  Repayment Schedules
                </th>
                <th className="py-2.5 px-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredLoans.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-6 px-4 text-slate-500 text-center">
                    No loans recorded for this selection.
                  </td>
                </tr>
              ) : (
                filteredLoans.map((l, idx) => {
                  const prod = data.products.find((p) => p.id === l.productId);
                  const paid = roundMoney(
                    Number(l.principalPaid || 0) +
                      Number(l.interestPaid || 0) +
                      Number(l.feesPaid || 0),
                  );
                  const outBal = roundMoney(Number(l.outstandingBalance || 0));
                  const isSettled = outBal <= 0.01 || l.status === 'CLOSED' || l.status === 'PAID_OFF';
                  return (
                    <tr key={l.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 font-mono text-slate-700 border-r border-slate-200">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3 text-slate-900 border-r border-slate-200">
                        {prod?.productName ?? 'Loan'}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-medium text-slate-900 border-r border-slate-200">
                        {l.loanNumber}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-slate-200">
                        {formatNumeric(l.principal, 0)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-slate-200">
                        {formatNumeric(l.interestTotal, 0)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-slate-200">
                        {formatNumeric(l.feesTotal, 0)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-slate-200">
                        {formatNumeric(l.totalPayable, 0)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-slate-200">
                        {formatNumeric(paid, 0)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold border-r border-slate-200 ${
                          outBal > 0.01 ? 'bg-rose-100/70 text-rose-900' : 'text-slate-500'
                        }`}
                      >
                        {outBal > 0.01 ? formatNumeric(outBal, 0) : '-'}
                      </td>
                      <td className="py-2 px-3 border-r border-slate-200 no-print">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDrilldownLoanId(l.id)}
                            className="px-2.5 py-1 text-[11px] font-medium bg-emerald-600 text-white rounded hover:bg-emerald-700 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <Eye className="w-3 h-3" />
                            <span>View</span>
                          </button>
                          {onOpenLoanContract && (
                            <button
                              type="button"
                              onClick={() => onOpenLoanContract(l.id)}
                              className="px-2.5 py-1 text-[11px] font-medium bg-teal-600 text-white rounded hover:bg-teal-700 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <FileText className="w-3 h-3" />
                              <span>Form</span>
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        {isSettled ? (
                          <span className="text-emerald-700 font-semibold">Completed</span>
                        ) : (
                          <span className={getStatusLabelStyle(l.status)}>
                            {l.status.replace('_', ' ')}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
              {filteredLoans.length > 0 && (
                <tr className="bg-amber-100/80 font-bold text-slate-900 border-t-2 border-slate-300">
                  <td colSpan={3} className="py-2.5 px-3 border-r border-amber-200">
                    TOTAL
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-amber-200">
                    {formatNumeric(totalPrincipal, 0)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-amber-200">
                    {formatNumeric(totalInterest, 0)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-amber-200">
                    {formatNumeric(totalPenalty, 0)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-amber-200">
                    {formatNumeric(totalAmount, 0)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-amber-200">
                    {formatNumeric(totalPaid, 0)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums border-r border-amber-200">
                    {formatNumeric(totalOutstanding, 0)}
                  </td>
                  <td colSpan={2} />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 6. CUSTOMER STATEMENT (Grouped Per-Loan Chronological Statement + Receipt Links)
 * ============================================================================ */
export function CustomerStatementPanel({
  data,
  companies,
  branches,
  onOpenReceipt,
}: PanelCommonProps & { onOpenReceipt?: (repaymentId: number) => void }) {
  const [customerId, setCustomerId] = useState<number>(data.customers[0]?.id ?? 0);
  const cust =
    data.customers.find((c) => c.id === customerId) ?? data.customers[0] ?? null;
  const comp = companies.find((c) => c.id === cust?.companyId) ?? companies[0] ?? null;
  const br = branches.find((b) => b.id === cust?.branchId) ?? null;

  const custLoans = cust ? data.loans.filter((l) => l.customerId === cust.id) : [];
  const { entries } = buildGroupedCustomerStatement({
    loans: custLoans,
    repayments: data.repayments,
    products: data.products,
  });

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <p className="text-xs font-medium text-slate-500">
              Borrower Account History &amp; Chronological Loan Ledger
            </p>
            <h1 className="text-base font-bold uppercase tracking-tight text-slate-900">
              Customer Statement
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!cust}
              onClick={() =>
                cust &&
                downloadCsv(
                  `customer-statement-${cust.customerNumber}.csv`,
                  ['Date', 'Receipt No', 'Description', 'Loan Type', 'Loan ID', 'Loan', 'Paid', 'Balance'],
                  entries.map((r) => [
                    formatDdMmYyyy(r.date),
                    r.receiptNo,
                    r.description,
                    r.loanType,
                    r.loanNumber,
                    r.loanDebit > 0 ? r.loanDebit.toFixed(2) : '',
                    r.paidCredit > 0 ? r.paidCredit.toFixed(2) : '',
                    r.loanRunningBalance.toFixed(2),
                  ]),
                )
              }
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Statement</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <span className="text-xs font-medium text-slate-700 shrink-0 w-32">Customer Name</span>
          <div className="max-w-md w-full">
            <SearchableCustomerSelect
              id="statement-customer-select"
              customers={data.customers}
              value={cust?.id ?? ''}
              onChange={(val) => {
                if (typeof val === 'number') setCustomerId(val);
              }}
              placeholder="Select Customer Name"
              searchPlaceholder="Search by name or ID..."
            />
          </div>
        </div>
      </div>

      {cust && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden print-only-surface">
          <CompanyLetterhead
            company={comp}
            branch={br}
            reportTitle="CUSTOMER STATEMENT"
          />

          <div className="px-6 py-3 border-b border-slate-200 bg-slate-50/50 flex flex-wrap gap-x-6 gap-y-1 text-xs">
            <p>
              Customer Name:{' '}
              <strong className="uppercase">
                {[cust.firstName, cust.middleName, cust.lastName].filter(Boolean).join(' ')}
              </strong>
            </p>
            <p>
              Customer ID: <strong className="font-mono">{cust.customerNumber}</strong>
            </p>
            <p>
              National ID: <strong className="font-mono">{cust.nationalId}</strong>
            </p>
            <p>
              Branch: <strong className="uppercase">{br?.branchName ?? '—'}</strong>
            </p>
          </div>

          <div className="overflow-x-auto p-6 pt-4">
            <table className="w-full text-left border-collapse text-xs border border-slate-200">
              <thead>
                <tr className="border-b border-slate-300 bg-sky-700/80 text-[11px] font-bold text-white">
                  <th className="py-2.5 px-3 border-r border-sky-600">Date</th>
                  <th className="py-2.5 px-3 border-r border-sky-600">Receipt No</th>
                  <th className="py-2.5 px-3 border-r border-sky-600">Description</th>
                  <th className="py-2.5 px-3 border-r border-sky-600">Loan Type</th>
                  <th className="py-2.5 px-3 border-r border-sky-600">Loan ID</th>
                  <th className="py-2.5 px-3 text-right border-r border-sky-600">Loan</th>
                  <th className="py-2.5 px-3 text-right border-r border-sky-600">Paid</th>
                  <th className="py-2.5 px-3 text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {entries.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-6 px-4 text-slate-500 text-center">
                      No financial movements recorded for this customer yet.
                    </td>
                  </tr>
                ) : (
                  entries.map((row, idx) => {
                    const isOrig = row.kind === 'LOAN_ORIGINATION';
                    const isZeroBal = row.loanRunningBalance <= 0.01 && !isOrig;
                    return (
                      <tr
                        key={`${row.loanId}-${row.receiptNo}-${idx}`}
                        className={isOrig ? 'bg-sky-50/70 font-semibold' : 'hover:bg-slate-50'}
                      >
                        <td className="py-2.5 px-3 font-mono text-slate-700 border-r border-slate-200">
                          {formatDdMmYyyy(row.date)}
                        </td>
                        <td className="py-2.5 px-3 font-mono border-r border-slate-200">
                          {row.repaymentId && onOpenReceipt && !row.isReversed ? (
                            <button
                              type="button"
                              onClick={() => onOpenReceipt(row.repaymentId!)}
                              className="text-sky-700 hover:underline font-medium cursor-pointer"
                            >
                              {row.receiptNo}
                            </button>
                          ) : (
                            <span className="text-slate-900">{row.receiptNo}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-800 border-r border-slate-200">
                          {row.description}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 border-r border-slate-200">
                          {row.loanType}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-700 border-r border-slate-200">
                          {row.loanNumber}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-sky-700 border-r border-slate-200">
                          {row.loanDebit > 0 ? formatNumeric(row.loanDebit, 0) : ''}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 font-semibold border-r border-slate-200">
                          {row.paidCredit > 0 ? formatNumeric(row.paidCredit, 0) : ''}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                            isZeroBal ? 'text-red-600' : 'text-slate-900'
                          }`}
                        >
                          {formatNumeric(row.loanRunningBalance, 0)}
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
    </div>
  );
}

