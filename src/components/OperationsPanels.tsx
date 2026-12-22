import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, CheckCircle2, History } from 'lucide-react';
import {
  formatHumanDate,
  formatMoney,
  formatMonthLabel,
  formatNumeric,
  formatShortDate,
  getStatusLabelStyle,
} from '../lib/format';
import {
  allocateRepayment,
  computeLiveRepaymentPreview,
  findNextInstallmentForLoan,
} from '../lib/loanEngine';
import {
  formatCustomerChoiceLabel,
  SearchableCustomerSelect,
} from './SearchableCustomerSelect';
import { TransactionDateField } from './TransactionDateField';
import { getEatTodayIso, shiftIsoDate } from '../lib/eatTime';
import type {
  Branch,
  Company,
  Customer,
  LoanApplication,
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
 * 1. ALERTS & MATURITY NOTIFICATIONS PANEL (Missing Operational Panel)
 * ============================================================================ */
export function AlertsPanel({ data, companies, onNavigate }: PanelCommonProps) {
  const today = data.eatToday || getEatTodayIso();
  const thirtyDaysOut = shiftIsoDate(today, 30);

  const overdueSchedules = data.schedules.filter(
    (s) => s.status !== 'PAID' && s.dueDate < today,
  );
  const maturingSoon = data.loans.filter(
    (l) =>
      (l.status === 'ACTIVE' || l.status === 'IN_ARREARS') &&
      l.maturityDate >= today &&
      l.maturityDate <= thirtyDaysOut,
  );
  const returnedApps = data.applications.filter(
    (a) => a.status === 'RETURNED_FOR_CORRECTION',
  );
  const pendingApprovalApps = data.applications.filter(
    (a) => a.status === 'ASSESSMENT_COMPLETE',
  );

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">Operational Exception Radar</p>
        <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
          Alerts, Overdue Installments &amp; Maturity Notices
        </h1>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Overdue Installments</p>
          <p className="text-xl font-semibold text-red-700 font-mono tabular-nums mt-1">
            {overdueSchedules.length}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('collections')}
            className="text-xs font-medium text-slate-700 hover:text-slate-900 mt-2 cursor-pointer"
          >
            Open Collections Workbench →
          </button>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Maturing Within 30 Days</p>
          <p className="text-xl font-semibold text-amber-700 font-mono tabular-nums mt-1">
            {maturingSoon.length}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('monitoring')}
            className="text-xs font-medium text-slate-700 hover:text-slate-900 mt-2 cursor-pointer"
          >
            Review Loan Monitoring →
          </button>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Active Recorded Loans</p>
          <p className="text-xl font-semibold text-emerald-700 font-mono tabular-nums mt-1">
            {data.loans.filter((l) => l.status === 'ACTIVE' || l.status === 'IN_ARREARS').length}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('loans-manage')}
            className="text-xs font-medium text-slate-700 hover:text-slate-900 mt-2 cursor-pointer"
          >
            View Active Loans →
          </button>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Returned for Correction</p>
          <p className="text-xl font-semibold text-amber-700 font-mono tabular-nums mt-1">
            {returnedApps.length}
          </p>
          <button
            type="button"
            onClick={() => onNavigate('loans-manage')}
            className="text-xs font-medium text-slate-700 hover:text-slate-900 mt-2 cursor-pointer"
          >
            Open Loan Applications →
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">
            Overdue Schedule Exceptions
          </h2>
        </div>
        {overdueSchedules.length === 0 ? (
          <p className="p-6 text-xs text-slate-500">No overdue installments found for this scope.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Loan Ref</th>
                  <th className="py-2.5 px-4">Customer</th>
                  <th className="py-2.5 px-4">Installment</th>
                  <th className="py-2.5 px-4">Due Date</th>
                  <th className="py-2.5 px-4 text-right">Amount Due</th>
                  <th className="py-2.5 px-4">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overdueSchedules.slice(0, 15).map((sched) => {
                  const loan = data.loans.find((l) => l.id === sched.loanId);
                  const cust = data.customers.find((c) => c.id === loan?.customerId);
                  const comp = companies.find((c) => c.id === sched.companyId);
                  const unpaid =
                    Number(sched.totalDue) -
                    (Number(sched.principalPaid) + Number(sched.interestPaid));
                  return (
                    <tr key={sched.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                        {loan?.loanNumber ?? `#${sched.loanId}`}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">
                        {cust ? `${cust.firstName} ${cust.lastName}` : '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600">
                        #{sched.installmentNumber}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-red-700">{sched.dueDate}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                        {formatMoney(unpaid, comp?.currency)}
                      </td>
                      <td className="py-2.5 px-4">
                        <button
                          type="button"
                          onClick={() => onNavigate('repayments')}
                          className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                        >
                          Collect Payment
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ============================================================================
 * 2. CUSTOMER MANAGEMENT & KYC PROFILE PANEL
 * ============================================================================ */
export function CustomersPanel({
  data,
  companies,
  branches,
  currentUser,
  selectedCompanyId,
  apiCall,
}: PanelCommonProps) {
  const isLoanOfficer = currentUser.role === 'Loan Officer';
  const defaultCompanyId =
    selectedCompanyId === 'ALL' ? companies[0]?.id ?? 1 : selectedCompanyId;
  const [companyId, setCompanyId] = useState<number>(defaultCompanyId);
  const companyBranches = branches.filter((b) => b.companyId === companyId);
  const [branchId, setBranchId] = useState<number>(companyBranches[0]?.id ?? branches[0]?.id ?? 1);
  const [search, setSearch] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [form, setForm] = useState({
    firstName: '',
    middleName: '',
    lastName: '',
    dateOfBirth: '1990-05-14',
    gender: 'Female',
    nationalId: '',
    phone: '',
    altPhone: '',
    address: '',
    occupation: '',
    employerInfo: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
    guarantorName: '',
    guarantorPhone: '',
    guarantorNationalId: '',
    guarantorRelation: '',
    documentNotes: '',
  });
  const [docForm, setDocForm] = useState({ docType: 'National ID Card', docReference: '', notes: '' });
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [crossBranchMatches, setCrossBranchMatches] = useState<
    Array<{
      id: number;
      customerNumber: string;
      fullName: string;
      nationalId: string;
      phone: string;
      status: string;
      branchId: number;
      branchName: string;
      branchCode: string;
    }>
  >([]);
  const [transferModal, setTransferModal] = useState<{
    customer: Customer;
    targetBranchId: number;
  } | null>(null);

  useEffect(() => {
    if (!showForm) {
      setCrossBranchMatches([]);
      return;
    }
    const nid = form.nationalId.trim();
    const phone = form.phone.trim();
    const fullName = `${form.firstName} ${form.middleName} ${form.lastName}`.trim();
    if (nid.length < 4 && phone.replace(/\D+/g, '').length < 6 && fullName.length < 5) {
      setCrossBranchMatches([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          companyId: String(companyId),
          branchId: String(branchId),
          nationalId: nid,
          phone,
          name: fullName,
        });
        const res = (await apiCall(`/api/customers/check-branch?${params.toString()}`, 'GET')) as {
          matches?: typeof crossBranchMatches;
        };
        setCrossBranchMatches(res.matches ?? []);
      } catch {
        // Non-blocking live check
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [showForm, companyId, branchId, form.nationalId, form.phone, form.firstName, form.middleName, form.lastName, apiCall]);

  async function handleTransferBranch(e: FormEvent) {
    e.preventDefault();
    if (!transferModal) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      const targetBr = branches.find((b) => b.id === transferModal.targetBranchId);
      const res = (await apiCall(`/api/customers/${transferModal.customer.id}/transfer-branch`, 'POST', {
        targetBranchId: transferModal.targetBranchId,
      })) as { freshCustomer?: Customer };
      setFeedback({
        type: 'ok',
        msg: `Customer transferred to ${targetBr?.branchName ?? 'new branch'} as fresh customer ${res.freshCustomer?.customerNumber ?? ''}. All old loans & financial statements remain safely in the previous branch.`,
      });
      setTransferModal(null);
      setSelectedCustomer(null);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Branch transfer failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  const filteredCustomers = data.customers.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      `${c.firstName} ${c.middleName} ${c.lastName}`.toLowerCase().includes(q) ||
      c.customerNumber.toLowerCase().includes(q) ||
      c.nationalId.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q)
    );
  });

  async function handleCreateCustomer(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall('/api/customers', 'POST', {
        ...form,
        companyId,
        branchId,
      });
      setFeedback({ type: 'ok', msg: 'Customer registered with unique ID and verified against duplicates.' });
      setShowForm(false);
      setForm({
        ...form,
        firstName: '',
        middleName: '',
        lastName: '',
        nationalId: '',
        phone: '',
        address: '',
        occupation: '',
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Registration failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddDoc(e: FormEvent) {
    e.preventDefault();
    if (!selectedCustomer) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/customers/${selectedCustomer.id}/documents`, 'POST', {
        ...docForm,
        verified: true,
      });
      setDocForm({ docType: 'National ID Card', docReference: '', notes: '' });
      setFeedback({ type: 'ok', msg: 'KYC document recorded.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Could not attach document.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteCustomer(cust: Customer) {
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/customers/${cust.id}`, 'DELETE');
      if (selectedCustomer?.id === cust.id) {
        setSelectedCustomer(null);
      }
      setFeedback({ type: 'ok', msg: `Deleted draft customer ${cust.customerNumber}.` });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Delete failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">Customer Intake &amp; KYC Registry</p>
          <h1 className="text-xl font-semibold text-slate-900 mt-0.5">Customer Management</h1>
        </div>
        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 cursor-pointer whitespace-nowrap"
        >
          {showForm ? 'Close Registration Form' : 'Register New Customer'}
        </button>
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

      {showForm && (
        <form
          onSubmit={handleCreateCustomer}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Manual Customer Registration (Cross-Branch Duplicate Check Active)
            </h2>
          </div>

          {crossBranchMatches.length > 0 && (
            <div
              role="alert"
              className="p-3.5 rounded-md bg-amber-50 border border-amber-300 text-xs text-amber-900 space-y-1.5"
            >
              <p className="font-bold">
                Status: This customer is already registered in another branch!
              </p>
              <ul className="space-y-1">
                {crossBranchMatches.map((m) => (
                  <li key={m.id} className="font-mono">
                    {m.fullName} ({m.customerNumber}) — already registered at{' '}
                    <span className="font-bold underline">{m.branchName}</span> · ID: {m.nationalId} · Tel: {m.phone} · Status: {m.status}
                  </li>
                ))}
              </ul>
              <p className="text-[11px] text-amber-800">
                To keep branch financial statements clean, please use &ldquo;Transfer Branch&rdquo; from the existing branch instead of creating a duplicate.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-company">
                Company
              </label>
              <select
                id="cust-company"
                value={companyId}
                onChange={(e) => {
                  const cid = Number(e.target.value);
                  setCompanyId(cid);
                  const firstBr = branches.find((b) => b.companyId === cid);
                  if (firstBr) setBranchId(firstBr.id);
                }}
                className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
              >
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.companyName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-branch">
                Branch
              </label>
              <select
                id="cust-branch"
                value={branchId}
                onChange={(e) => setBranchId(Number(e.target.value))}
                className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
              >
                {branches
                  .filter((b) => b.companyId === companyId)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.branchName}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-nid">
                National ID / Passport *
              </label>
              <input
                id="cust-nid"
                required
                value={form.nationalId}
                onChange={(e) => setForm({ ...form, nationalId: e.target.value })}
                placeholder="e.g. NID-920411-405"
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-fname">
                First Name *
              </label>
              <input
                id="cust-fname"
                required
                value={form.firstName}
                onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-mname">
                Middle Name
              </label>
              <input
                id="cust-mname"
                value={form.middleName}
                onChange={(e) => setForm({ ...form, middleName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-lname">
                Last Name *
              </label>
              <input
                id="cust-lname"
                required
                value={form.lastName}
                onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-dob">
                Date of Birth
              </label>
              <input
                id="cust-dob"
                type="date"
                value={form.dateOfBirth}
                onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-gender">
                Gender
              </label>
              <select
                id="cust-gender"
                value={form.gender}
                onChange={(e) => setForm({ ...form, gender: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
              >
                <option value="Female">Female</option>
                <option value="Male">Male</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-phone">
                Primary Phone *
              </label>
              <input
                id="cust-phone"
                required
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-addr">
                Residential Address *
              </label>
              <input
                id="cust-addr"
                required
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-occ">
                Occupation / Business *
              </label>
              <input
                id="cust-occ"
                required
                value={form.occupation}
                onChange={(e) => setForm({ ...form, occupation: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-emp">
                Work Station / Employer
              </label>
              <input
                id="cust-emp"
                placeholder="e.g. Singida HC / Self-Employed"
                value={form.employerInfo}
                onChange={(e) => setForm({ ...form, employerInfo: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-gname">
                Guarantor Full Name
              </label>
              <input
                id="cust-gname"
                value={form.guarantorName}
                onChange={(e) => setForm({ ...form, guarantorName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-gphone">
                Guarantor Phone
              </label>
              <input
                id="cust-gphone"
                value={form.guarantorPhone}
                onChange={(e) => setForm({ ...form, guarantorPhone: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="cust-gnid">
                Guarantor National ID
              </label>
              <input
                id="cust-gnid"
                value={form.guarantorNationalId}
                onChange={(e) => setForm({ ...form, guarantorNationalId: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Saving...' : 'Save Customer Record'}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className={`${selectedCustomer ? 'xl:col-span-7' : 'xl:col-span-12'} bg-white border border-slate-200 rounded-lg overflow-hidden`}>
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-slate-900">
              Customer Directory ({filteredCustomers.length})
            </h2>
            <input
              type="search"
              aria-label="Search customers"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ID, national ID, name, or phone..."
              className="px-3 py-1.5 text-xs border border-slate-200 rounded-md w-full sm:w-64"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Customer ID</th>
                  <th className="py-2.5 px-4">Full Name</th>
                  <th className="py-2.5 px-4">National ID</th>
                  <th className="py-2.5 px-4">Phone</th>
                  <th className="py-2.5 px-4">Branch</th>
                  <th className="py-2.5 px-4">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCustomers.map((c) => {
                  const br = branches.find((b) => b.id === c.branchId);
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                        {c.customerNumber}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-800">
                        {c.firstName} {c.middleName} {c.lastName}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">{c.nationalId}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">{c.phone}</td>
                      <td className="py-2.5 px-4 text-slate-600">{br?.branchCode ?? '—'}</td>
                      <td className="py-2.5 px-4 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => setSelectedCustomer(c)}
                          className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                        >
                          View Profile
                        </button>
                        {!isLoanOfficer &&
                          c.status !== 'TRANSFERRED' &&
                          branches.filter((b) => b.companyId === c.companyId && b.id !== c.branchId).length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const firstTarget = branches.find(
                                  (b) => b.companyId === c.companyId && b.id !== c.branchId,
                                );
                                if (firstTarget) {
                                  setTransferModal({ customer: c, targetBranchId: firstTarget.id });
                                }
                              }}
                              className="text-xs font-medium text-amber-700 hover:underline cursor-pointer"
                            >
                              Transfer Branch
                            </button>
                          )}
                        {!isLoanOfficer &&
                          !data.loans.some((l) => l.customerId === c.id) &&
                          !data.applications.some((a) => a.customerId === c.id) && (
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => handleDeleteCustomer(c)}
                              aria-label={`Delete customer ${c.firstName} ${c.lastName}`}
                              className="text-xs font-medium text-red-700 hover:underline cursor-pointer"
                            >
                              Delete
                            </button>
                          )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {selectedCustomer && (
          <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-5">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <p className="text-xs font-mono text-slate-500">{selectedCustomer.customerNumber}</p>
                <h3 className="text-base font-semibold text-slate-900">
                  {selectedCustomer.firstName} {selectedCustomer.lastName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {selectedCustomer.occupation} · Registered {selectedCustomer.registrationDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCustomer(null)}
                className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-slate-500 block">National ID</span>
                <span className="font-mono font-medium text-slate-900">{selectedCustomer.nationalId}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Phone</span>
                <span className="font-mono font-medium text-slate-900">{selectedCustomer.phone}</span>
              </div>
              <div className="col-span-2">
                <span className="text-slate-500 block">Address</span>
                <span className="text-slate-800">{selectedCustomer.address}</span>
              </div>
              <div className="col-span-2">
                <span className="text-slate-500 block">Guarantor</span>
                <span className="text-slate-800">
                  {selectedCustomer.guarantorName || 'None listed'}
                  {selectedCustomer.guarantorPhone ? ` · ${selectedCustomer.guarantorPhone}` : ''}
                </span>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-4">
              <h4 className="text-xs font-semibold text-slate-900 mb-2">
                Loan History ({data.loans.filter((l) => l.customerId === selectedCustomer.id).length})
              </h4>
              <ul className="space-y-2 text-xs">
                {data.loans
                  .filter((l) => l.customerId === selectedCustomer.id)
                  .map((l) => (
                    <li
                      key={l.id}
                      className="flex items-center justify-between py-1.5 border-b border-slate-100"
                    >
                      <span className="font-mono text-slate-800">{l.loanNumber}</span>
                      <span className="font-mono tabular-nums text-slate-700">
                        Bal: {formatMoney(l.outstandingBalance)}
                      </span>
                      <span className={getStatusLabelStyle(l.status)}>{l.status}</span>
                    </li>
                  ))}
              </ul>
            </div>

            <div className="border-t border-slate-200 pt-4 space-y-3">
              <h4 className="text-xs font-semibold text-slate-900">
                Supporting KYC Documents
              </h4>
              <ul className="space-y-1.5 text-xs">
                {data.customerDocuments
                  .filter((d) => d.customerId === selectedCustomer.id)
                  .map((d) => (
                    <li key={d.id} className="flex items-center justify-between text-slate-700">
                      <span>
                        {d.docType} <span className="font-mono text-slate-500">({d.docReference})</span>
                      </span>
                      <span className="text-emerald-700 font-medium">
                        {d.verified ? 'Verified' : 'Pending'}
                      </span>
                    </li>
                  ))}
              </ul>
              <form onSubmit={handleAddDoc} className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2">
                <input
                  required
                  placeholder="Doc Type"
                  value={docForm.docType}
                  onChange={(e) => setDocForm({ ...docForm, docType: e.target.value })}
                  className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
                />
                <input
                  required
                  placeholder="Ref #"
                  value={docForm.docReference}
                  onChange={(e) => setDocForm({ ...docForm, docReference: e.target.value })}
                  className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
                >
                  Attach Doc
                </button>
              </form>
            </div>
          </div>
        )}
      </div>

      {/* Transfer Customer Between Branches Modal */}
      {transferModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleTransferBranch}
            className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-md p-6 space-y-4 text-xs"
          >
            <div className="border-b border-slate-200 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">Transfer Customer to Another Branch</h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {transferModal.customer.firstName} {transferModal.customer.lastName} ({transferModal.customer.customerNumber})
              </p>
            </div>
            <div className="p-3 rounded-md bg-sky-50 border border-sky-200 text-sky-900 leading-relaxed">
              All historical loans, repayments, and financial statements for this customer will{' '}
              <strong>remain strictly in the current branch</strong>. In the destination branch, a fresh
              customer profile will be created with zero loans so financial statements are never mixed.
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="transfer-target-branch">
                Select Destination Branch
              </label>
              <select
                id="transfer-target-branch"
                required
                value={transferModal.targetBranchId}
                onChange={(e) =>
                  setTransferModal({ ...transferModal, targetBranchId: Number(e.target.value) })
                }
                className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
              >
                {branches
                  .filter(
                    (b) =>
                      b.companyId === transferModal.customer.companyId &&
                      b.id !== transferModal.customer.branchId,
                  )
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.branchName} ({b.branchCode})
                    </option>
                  ))}
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setTransferModal(null)}
                className="px-3.5 py-2 border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Transferring...' : 'Confirm Transfer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 3. LOAN PRODUCTS & MANUAL LOAN APPLICATIONS PANEL
 * ============================================================================ */
export function LoanManagementPanel({
  data,
  companies,
  selectedCompanyId,
  apiCall,
  onNavigate,
}: PanelCommonProps) {
  const [tab, setTab] = useState<'applications' | 'products'>('applications');
  const defaultCompanyId =
    selectedCompanyId === 'ALL' ? companies[0]?.id ?? 1 : selectedCompanyId;
  const [companyId, setCompanyId] = useState<number>(defaultCompanyId);

  const [prodForm, setProdForm] = useState({
    productCode: '',
    productName: '',
    interestMethod: 'REDUCING_BALANCE',
    interestRate: '16',
    defaultTerm: '12',
    repaymentFrequency: 'MONTHLY',
    gracePeriodDays: '0',
    processingFeeRate: '2',
    lateFeeRate: '1.5',
  });

  const [editingApp, setEditingApp] = useState<LoanApplication | null>(null);
  const [editPrincipal, setEditPrincipal] = useState('');
  const [editTerm, setEditTerm] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingApp) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/applications/${editingApp.id}`, 'PATCH', {
        principalRequested: editPrincipal,
        termCount: Number(editTerm),
      });
      setEditingApp(null);
      setFeedback({
        type: 'ok',
        msg: 'Application updated. Any prior approval was automatically invalidated for re-verification.',
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Update failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateProduct(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall('/api/products', 'POST', { ...prodForm, companyId });
      setFeedback({ type: 'ok', msg: 'Loan product configured and active.' });
      setProdForm({ ...prodForm, productCode: '', productName: '' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to create product.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">Loan Origination &amp; Product Rules</p>
          <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
            Loan Products &amp; Applications
          </h1>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
          <button
            type="button"
            onClick={() => setTab('applications')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
              tab === 'applications' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Loan Applications ({data.applications.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('products')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
              tab === 'products' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            Loan Products ({data.products.length})
          </button>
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

      {tab === 'applications' ? (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Create New Customer Loan
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                All new customer registration, KYC details, and loan applications are unified inside Process Loan → Part A &amp; Part B.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('process-loan')}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5"
            >
              <span>Process New Loan</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {editingApp && (
            <form
              onSubmit={handleSaveEdit}
              className="bg-amber-50/60 border border-amber-200 rounded-lg p-5 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-semibold text-slate-900">
                  Edit Application {editingApp.applicationNumber}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingApp(null)}
                  className="text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <p className="text-amber-800">
                Blueprint Rule 2.3: Any material change to principal or term on an approved
                application invalidates the existing approval and returns it for re-review.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="number"
                  step="0.01"
                  value={editPrincipal}
                  onChange={(e) => setEditPrincipal(e.target.value)}
                  className="px-3 py-2 border border-slate-200 rounded-md bg-white font-mono"
                />
                <input
                  type="number"
                  value={editTerm}
                  onChange={(e) => setEditTerm(e.target.value)}
                  className="px-3 py-2 border border-slate-200 rounded-md bg-white font-mono"
                />
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 cursor-pointer"
                >
                  Save Material Change
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">Loan Application Register</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Application #</th>
                    <th className="py-2.5 px-4">Borrower</th>
                    <th className="py-2.5 px-4 text-right">Requested</th>
                    <th className="py-2.5 px-4 text-right">Approved</th>
                    <th className="py-2.5 px-4">Terms</th>
                    <th className="py-2.5 px-4">Officer</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.applications.map((a) => {
                    const cust = data.customers.find((c) => c.id === a.customerId);
                    const comp = companies.find((c) => c.id === a.companyId);
                    return (
                      <tr key={a.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                          {a.applicationNumber}
                        </td>
                        <td className="py-2.5 px-4 text-slate-800">
                          {cust ? `${cust.firstName} ${cust.lastName}` : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {formatMoney(a.principalRequested, comp?.currency)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {a.approvedAmount ? formatMoney(a.approvedAmount, comp?.currency) : '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-600">
                          {a.termCount} × {a.repaymentFrequency} ({a.interestRate}%)
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">{a.createdByName}</td>
                        <td className={`py-2.5 px-4 ${getStatusLabelStyle(a.status)}`}>
                          {a.status.replace(/_/g, ' ')}
                        </td>
                        <td className="py-2.5 px-4">
                          {a.status !== 'DISBURSED' && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingApp(a);
                                setEditPrincipal(a.principalRequested);
                                setEditTerm(String(a.termCount));
                              }}
                              className="text-blue-700 hover:underline font-medium cursor-pointer"
                            >
                              Edit
                            </button>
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
      ) : (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateProduct}
            className="bg-white border border-slate-200 rounded-lg p-6 space-y-4 text-xs"
          >
            <h2 className="text-sm font-semibold text-slate-900">Configure New Loan Product</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <input
                required
                placeholder="Product Code (e.g. APX-AGR6)"
                value={prodForm.productCode}
                onChange={(e) => setProdForm({ ...prodForm, productCode: e.target.value })}
                className="px-3 py-2 border border-slate-200 rounded-md"
              />
              <input
                required
                placeholder="Product Name"
                value={prodForm.productName}
                onChange={(e) => setProdForm({ ...prodForm, productName: e.target.value })}
                className="px-3 py-2 border border-slate-200 rounded-md"
              />
              <select
                value={prodForm.interestMethod}
                onChange={(e) => setProdForm({ ...prodForm, interestMethod: e.target.value })}
                className="px-3 py-2 border border-slate-200 rounded-md bg-white"
              >
                <option value="REDUCING_BALANCE">Reducing Balance</option>
                <option value="FLAT">Flat Interest</option>
              </select>
              <select
                value={prodForm.repaymentFrequency}
                onChange={(e) => setProdForm({ ...prodForm, repaymentFrequency: e.target.value })}
                className="px-3 py-2 border border-slate-200 rounded-md bg-white"
              >
                <option value="MONTHLY">Monthly</option>
                <option value="WEEKLY">Weekly</option>
                <option value="DAILY">Daily</option>
              </select>
              <input
                type="number"
                step="0.1"
                placeholder="Annual Rate %"
                value={prodForm.interestRate}
                onChange={(e) => setProdForm({ ...prodForm, interestRate: e.target.value })}
                className="px-3 py-2 border border-slate-200 rounded-md font-mono"
              />
              <input
                type="number"
                placeholder="Default Term"
                value={prodForm.defaultTerm}
                onChange={(e) => setProdForm({ ...prodForm, defaultTerm: e.target.value })}
                className="px-3 py-2 border border-slate-200 rounded-md font-mono"
              />
              <input
                type="number"
                step="0.1"
                placeholder="Processing Fee %"
                value={prodForm.processingFeeRate}
                onChange={(e) => setProdForm({ ...prodForm, processingFeeRate: e.target.value })}
                className="px-3 py-2 border border-slate-200 rounded-md font-mono"
              />
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 cursor-pointer"
              >
                Save Loan Product
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Code</th>
                  <th className="py-2.5 px-4">Product Name</th>
                  <th className="py-2.5 px-4">Method</th>
                  <th className="py-2.5 px-4 text-right">Rate</th>
                  <th className="py-2.5 px-4 text-right">Term</th>
                  <th className="py-2.5 px-4">Frequency</th>
                  <th className="py-2.5 px-4 text-right">Fee %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.products.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900">{p.productCode}</td>
                    <td className="py-2.5 px-4 text-slate-800">{p.productName}</td>
                    <td className="py-2.5 px-4 text-slate-600">{p.interestMethod.replace('_', ' ')}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{p.interestRate}%</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{p.defaultTerm}</td>
                    <td className="py-2.5 px-4 text-slate-600">{p.repaymentFrequency}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">{p.processingFeeRate}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 4. LOAN ASSESSMENT PANEL
 * ============================================================================ */
export function AssessmentPanel({ data, companies, apiCall }: PanelCommonProps) {
  const queue = data.applications.filter(
    (a) => a.status === 'SUBMITTED' || a.status === 'RETURNED_FOR_CORRECTION',
  );
  const [selectedId, setSelectedId] = useState<number>(queue[0]?.id ?? 0);
  const [income, setIncome] = useState('4500');
  const [obligations, setObligations] = useState('1200');
  const [score, setScore] = useState('82');
  const [idVerified, setIdVerified] = useState(true);
  const [secVerified, setSecVerified] = useState(true);
  const [recommendation, setRecommendation] = useState('RECOMMEND_APPROVAL');
  const [findings, setFindings] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const activeId = selectedId || queue[0]?.id || 0;
  const activeApp = data.applications.find((a) => a.id === activeId);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeApp) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/applications/${activeApp.id}/assess`, 'POST', {
        identityVerified: idVerified,
        securityVerified: secVerified,
        affordabilityScore: Number(score),
        monthlyIncome: Number(income),
        monthlyObligations: Number(obligations),
        findings,
        recommendation,
      });
      setFindings('');
      setFeedback({ type: 'ok', msg: `Assessment saved for ${activeApp.applicationNumber}.` });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Assessment failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">Underwriting &amp; Verification</p>
        <h1 className="text-xl font-semibold text-slate-900 mt-0.5">Loan Assessment Desk</h1>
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
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              Pending Verification Queue ({queue.length})
            </h2>
          </div>
          {queue.length === 0 ? (
            <p className="p-6 text-xs text-slate-500">All submitted applications have been assessed.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {queue.map((a) => {
                const cust = data.customers.find((c) => c.id === a.customerId);
                const comp = companies.find((c) => c.id === a.companyId);
                const selected = a.id === activeId;
                return (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(a.id)}
                      className={`w-full text-left px-5 py-3.5 transition-colors cursor-pointer ${
                        selected ? 'bg-slate-900 text-white' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-semibold">{a.applicationNumber}</span>
                        <span className="font-mono tabular-nums">
                          {formatMoney(a.principalRequested, comp?.currency)}
                        </span>
                      </div>
                      <p className={`text-xs mt-1 ${selected ? 'text-slate-300' : 'text-slate-600'}`}>
                        {cust ? `${cust.firstName} ${cust.lastName}` : '—'} · {a.purpose}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-6">
          {!activeApp ? (
            <p className="text-xs text-slate-500">Select an application from the verification queue.</p>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4 text-xs">
              <div className="border-b border-slate-200 pb-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  Assess {activeApp.applicationNumber}
                </h2>
                <p className="text-slate-500 mt-0.5">
                  Collateral Summary: {activeApp.collateralSummary || 'Unsecured / Guarantor'}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1" htmlFor="ass-inc">
                    Verified Monthly Income
                  </label>
                  <input
                    id="ass-inc"
                    type="number"
                    required
                    value={income}
                    onChange={(e) => setIncome(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1" htmlFor="ass-obl">
                    Monthly Obligations
                  </label>
                  <input
                    id="ass-obl"
                    type="number"
                    required
                    value={obligations}
                    onChange={(e) => setObligations(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1" htmlFor="ass-score">
                    Affordability Score (0-100)
                  </label>
                  <input
                    id="ass-score"
                    type="number"
                    min="0"
                    max="100"
                    required
                    value={score}
                    onChange={(e) => setScore(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-6 py-1">
                <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={idVerified}
                    onChange={(e) => setIdVerified(e.target.checked)}
                  />
                  <span>Customer National ID &amp; KYC Verified</span>
                </label>
                <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={secVerified}
                    onChange={(e) => setSecVerified(e.target.checked)}
                  />
                  <span>Collateral &amp; Guarantor Verified</span>
                </label>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1" htmlFor="ass-rec">
                  Assessment Recommendation
                </label>
                <select
                  id="ass-rec"
                  value={recommendation}
                  onChange={(e) => setRecommendation(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
                >
                  <option value="RECOMMEND_APPROVAL">Recommend Approval</option>
                  <option value="RETURN_CORRECTION">Return for Correction</option>
                  <option value="RECOMMEND_REJECT">Recommend Rejection</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1" htmlFor="ass-find">
                  Underwriting Findings *
                </label>
                <textarea
                  id="ass-find"
                  required
                  rows={3}
                  value={findings}
                  onChange={(e) => setFindings(e.target.value)}
                  placeholder="Document cashflow verification, site visit notes, and risk conditions..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-md"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 cursor-pointer"
                >
                  {submitting ? 'Saving...' : 'Submit Assessment Record'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 5. SINGLE-APPROVER DECISION DESK
 * ============================================================================ */
export function ApprovalPanel({ data, companies, currentUser, apiCall }: PanelCommonProps) {
  const pending = data.applications.filter(
    (a) => a.status === 'ASSESSMENT_COMPLETE' || a.status === 'SUBMITTED',
  );
  const [selectedId, setSelectedId] = useState<number>(pending[0]?.id ?? 0);
  const activeApp = data.applications.find((a) => a.id === (selectedId || pending[0]?.id));
  const [approvedAmount, setApprovedAmount] = useState('');
  const [reason, setReason] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const isSoleCompanyOwner =
    (currentUser.role === 'Company Owner' ||
      currentUser.role === 'root_mandate' ||
      currentUser.role === 'Company Admin') &&
    data.users.filter((u) => u.status === 'ACTIVE').length <= 1;
  const isCreatorBlocked = activeApp
    ? activeApp.createdByUid === currentUser.uid && !isSoleCompanyOwner
    : false;

  async function decide(decision: 'APPROVE' | 'REJECT' | 'RETURN_FOR_CORRECTION') {
    if (!activeApp) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/applications/${activeApp.id}/approve`, 'POST', {
        decision,
        approvedAmount: approvedAmount || activeApp.principalRequested,
        reason,
      });
      setReason('');
      setApprovedAmount('');
      setFeedback({ type: 'ok', msg: `Decision (${decision}) recorded and audited.` });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Approval action failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">Single Authorized Approver Control</p>
        <h1 className="text-xl font-semibold text-slate-900 mt-0.5">Loan Approval Desk</h1>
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
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              Applications Awaiting Decision ({pending.length})
            </h2>
          </div>
          {pending.length === 0 ? (
            <p className="p-6 text-xs text-slate-500">No applications awaiting final approval.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {pending.map((a) => {
                const cust = data.customers.find((c) => c.id === a.customerId);
                const comp = companies.find((c) => c.id === a.companyId);
                const active = a.id === activeApp?.id;
                return (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(a.id);
                        setApprovedAmount(a.principalRequested);
                      }}
                      className={`w-full text-left px-5 py-3.5 cursor-pointer ${
                        active ? 'bg-slate-900 text-white' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex justify-between text-xs">
                        <span className="font-mono font-semibold">{a.applicationNumber}</span>
                        <span className="font-mono tabular-nums">
                          {formatMoney(a.principalRequested, comp?.currency)}
                        </span>
                      </div>
                      <p className={`text-xs mt-1 ${active ? 'text-slate-300' : 'text-slate-600'}`}>
                        {cust ? `${cust.firstName} ${cust.lastName}` : '—'} · Created by {a.createdByName}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
          {!activeApp ? (
            <p className="text-xs text-slate-500">Select an application to review.</p>
          ) : (
            <>
              <div className="border-b border-slate-200 pb-3 flex items-start justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Final Decision: {activeApp.applicationNumber}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Originator: {activeApp.createdByName} · Requested:{' '}
                    <span className="font-mono">{activeApp.principalRequested}</span>
                  </p>
                </div>
                <span className={`text-xs ${getStatusLabelStyle(activeApp.status)}`}>
                  {activeApp.status.replace(/_/g, ' ')}
                </span>
              </div>

              {isCreatorBlocked && (
                <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-800">
                  Self-Approval Restriction Active: You created this application ({activeApp.createdByName}), so backend policy blocks you from approving it.
                </div>
              )}

              {currentUser.role === 'Loan Officer' ? (
                <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900">
                  Final loan approval decisions are restricted from the Loan Officer role. Only a Company Owner, Approving Officer, or Authorized Manager may approve, reject, or return applications.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1" htmlFor="appr-amt">
                        Authorized Approved Amount
                      </label>
                      <input
                        id="appr-amt"
                        type="number"
                        step="0.01"
                        value={approvedAmount || activeApp.principalRequested}
                        onChange={(e) => setApprovedAmount(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-700 mb-1" htmlFor="appr-reason">
                        Mandatory Decision Reason *
                      </label>
                      <input
                        id="appr-reason"
                        required
                        placeholder="Record approval conditions or rejection reason..."
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-200 rounded-md"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3 pt-2">
                    <button
                      type="button"
                      disabled={submitting || !reason.trim()}
                      onClick={() => decide('APPROVE')}
                      className="px-4 py-2 text-xs font-medium bg-emerald-700 text-white rounded-md hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                    >
                      Approve Application
                    </button>
                    <button
                      type="button"
                      disabled={submitting || !reason.trim()}
                      onClick={() => decide('RETURN_FOR_CORRECTION')}
                      className="px-4 py-2 text-xs font-medium bg-amber-600 text-white rounded-md hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                    >
                      Return for Correction
                    </button>
                    <button
                      type="button"
                      disabled={submitting || !reason.trim()}
                      onClick={() => decide('REJECT')}
                      className="px-4 py-2 text-xs font-medium bg-red-700 text-white rounded-md hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                    >
                      Reject Application
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Preserved Approval Decision History */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">
            Preserved Approval Decision History
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Application</th>
                <th className="py-2.5 px-4">Approver</th>
                <th className="py-2.5 px-4">Decision</th>
                <th className="py-2.5 px-4 text-right">Approved Amount</th>
                <th className="py-2.5 px-4">Validity</th>
                <th className="py-2.5 px-4">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.approvals.map((ap) => {
                const appRow = data.applications.find((a) => a.id === ap.applicationId);
                return (
                  <tr key={ap.id}>
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                      {appRow?.applicationNumber ?? `#${ap.applicationId}`}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{ap.approverName}</td>
                    <td className={`py-2.5 px-4 ${getStatusLabelStyle(ap.decision)}`}>{ap.decision}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatMoney(ap.approvedAmount)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">
                      {ap.isValid ? 'Valid' : 'Invalidated by Edit'}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">{ap.reason}</td>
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
 * 6. DISBURSEMENT PANEL
 * ============================================================================ */
export function DisbursementPanel({ data, companies, apiCall }: PanelCommonProps) {
  const readyApps = data.applications.filter((a) => a.status === 'APPROVED');
  const [selectedAppId, setSelectedAppId] = useState<number>(readyApps[0]?.id ?? 0);
  const activeApp = data.applications.find((a) => a.id === (selectedAppId || readyApps[0]?.id));
  const companyAccounts = activeApp
    ? data.cashAccounts.filter((acc) => acc.companyId === activeApp.companyId)
    : data.cashAccounts;

  const [cashAccountId, setCashAccountId] = useState<number>(companyAccounts[0]?.id ?? 0);
  const [method, setMethod] = useState('Bank Transfer');
  const [reference, setReference] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleDisburse(e: FormEvent) {
    e.preventDefault();
    if (!activeApp) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/applications/${activeApp.id}/disburse`, 'POST', {
        cashAccountId: cashAccountId || companyAccounts[0]?.id,
        method,
        reference,
        transactionDate: data.eatToday || getEatTodayIso(),
        disbursedDate: data.eatToday || getEatTodayIso(),
      });
      setReference('');
      setFeedback({
        type: 'ok',
        msg: `Disbursement confirmed for ${activeApp.applicationNumber}. Loan account activated and schedule generated.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Disbursement failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">Cashier &amp; Treasury Release</p>
        <h1 className="text-xl font-semibold text-slate-900 mt-0.5">Loan Disbursement</h1>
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
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              Approved &amp; Ready for Release ({readyApps.length})
            </h2>
          </div>
          {readyApps.length === 0 ? (
            <p className="p-6 text-xs text-slate-500">No approved applications pending disbursement.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {readyApps.map((a) => {
                const cust = data.customers.find((c) => c.id === a.customerId);
                const comp = companies.find((c) => c.id === a.companyId);
                const active = a.id === activeApp?.id;
                return (
                  <li key={a.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAppId(a.id);
                        const firstAcct = data.cashAccounts.find((ac) => ac.companyId === a.companyId);
                        if (firstAcct) setCashAccountId(firstAcct.id);
                      }}
                      className={`w-full text-left px-5 py-3.5 cursor-pointer ${
                        active ? 'bg-slate-900 text-white' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex justify-between text-xs">
                        <span className="font-mono font-semibold">{a.applicationNumber}</span>
                        <span className="font-mono tabular-nums">
                          {formatMoney(a.approvedAmount ?? a.principalRequested, comp?.currency)}
                        </span>
                      </div>
                      <p className={`text-xs mt-1 ${active ? 'text-slate-300' : 'text-slate-600'}`}>
                        {cust ? `${cust.firstName} ${cust.lastName}` : '—'}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-6">
          {!activeApp ? (
            <p className="text-xs text-slate-500">
              Disbursement requires an application in APPROVED status. Unapproved or rejected
              applications are blocked by policy.
            </p>
          ) : (
            <form onSubmit={handleDisburse} className="space-y-4 text-xs">
              <div className="border-b border-slate-200 pb-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  Confirm Funds Release: {activeApp.applicationNumber}
                </h2>
                <p className="text-slate-500 mt-0.5 font-mono">
                  Authorized Principal: {activeApp.approvedAmount ?? activeApp.principalRequested}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1" htmlFor="disb-acct">
                    Source Cash / Bank Account
                  </label>
                  <select
                    id="disb-acct"
                    value={cashAccountId || companyAccounts[0]?.id || ''}
                    onChange={(e) => setCashAccountId(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
                  >
                    {companyAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.accountName} ({formatMoney(acc.balance, acc.currency)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1" htmlFor="disb-method">
                    Payment Method
                  </label>
                  <select
                    id="disb-method"
                    value={method}
                    onChange={(e) => setMethod(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
                  >
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Cash">Cash</option>
                    <option value="Mobile Money">Mobile Money</option>
                    <option value="Cheque">Cheque</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1" htmlFor="disb-ref">
                    Payment / Voucher Reference *
                  </label>
                  <input
                    id="disb-ref"
                    required
                    placeholder="e.g. WIRE-20261213-004"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 cursor-pointer"
                >
                  {submitting ? 'Disbursing...' : 'Confirm Disbursement & Activate Loan'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Confirmed Disbursement Register</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Txn #</th>
                <th className="py-2.5 px-4">Loan #</th>
                <th className="py-2.5 px-4">Date</th>
                <th className="py-2.5 px-4">Method / Ref</th>
                <th className="py-2.5 px-4 text-right">Amount</th>
                <th className="py-2.5 px-4">Cashier</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.disbursements.map((d) => {
                const loan = data.loans.find((l) => l.id === d.loanId);
                const comp = companies.find((c) => c.id === d.companyId);
                return (
                  <tr key={d.id}>
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                      {d.transactionNumber}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-700">{loan?.loanNumber ?? '—'}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600">{d.disbursedDate}</td>
                    <td className="py-2.5 px-4 text-slate-600">
                      {d.method} · <span className="font-mono">{d.reference}</span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                      {formatMoney(d.amount, comp?.currency)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">{d.disbursedByName}</td>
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
 * 7. REPAYMENT MANAGEMENT & CONTROLLED REVERSALS PANEL
 * ============================================================================ */
export function RepaymentsPanel({
  data,
  companies,
  currentUser,
  apiCall,
  onNavigate,
  onOpenReceipt,
}: PanelCommonProps & { onOpenReceipt?: (repaymentId: number) => void }) {
  const isLoanOfficer = currentUser.role === 'Loan Officer';
  const openLoans = data.loans.filter(
    (l) => l.status !== 'CLOSED' && Number(l.outstandingBalance) > 0.01,
  );
  const eligibleCustomerIds = new Set(openLoans.map((l) => l.customerId));
  const eligibleCustomers = data.customers.filter((c) => eligibleCustomerIds.has(c.id));

  const [pendingCustomerId, setPendingCustomerId] = useState<number | ''>(
    eligibleCustomers[0]?.id ?? '',
  );
  const [proceededCustomerId, setProceededCustomerId] = useState<number | null>(
    eligibleCustomers[0]?.id ?? null,
  );

  const customerOpenLoans = openLoans.filter((l) => l.customerId === proceededCustomerId);
  const [selectedLoanId, setSelectedLoanId] = useState<number>(
    customerOpenLoans[0]?.id ?? openLoans[0]?.id ?? 0,
  );
  const activeLoan =
    customerOpenLoans.find((l) => l.id === selectedLoanId) ?? customerOpenLoans[0] ?? null;

  const activeCustomer = activeLoan
    ? data.customers.find((c) => c.id === activeLoan.customerId) ?? null
    : null;
  const activeCompany = activeLoan
    ? companies.find((c) => c.id === activeLoan.companyId) ?? null
    : null;
  const currency = activeCompany?.currency ?? 'USD';

  const companyAccounts = activeLoan
    ? data.cashAccounts.filter((a) => a.companyId === activeLoan.companyId)
    : data.cashAccounts;

  const activeLoanSchedules = activeLoan
    ? data.schedules.filter((s) => s.loanId === activeLoan.id)
    : [];
  const nextInstallment = findNextInstallmentForLoan(activeLoanSchedules);

  const eatToday = data.eatToday || getEatTodayIso();
  const [amount, setAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(eatToday);
  const [backdateReason, setBackdateReason] = useState('');
  const [cashAccountId, setCashAccountId] = useState<number>(companyAccounts[0]?.id ?? 0);
  const [method, setMethod] = useState('Cash');
  const [reference, setReference] = useState('RCP-DESK-001');
  const [reversingId, setReversingId] = useState<number | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Sync suggested installment amount and cash account whenever active loan changes
  useEffect(() => {
    if (!activeLoan) return;
    const suggested = nextInstallment
      ? Math.min(nextInstallment.remainingDue, Number(activeLoan.outstandingBalance))
      : Number(activeLoan.outstandingBalance);
    setAmount(suggested > 0 ? String(Number(suggested.toFixed(2))) : '');
    const acct = data.cashAccounts.find((a) => a.companyId === activeLoan.companyId);
    if (acct) setCashAccountId(acct.id);
    setReference(`PAY-${activeLoan.loanNumber}-${paymentDate.replace(/-/g, '')}`);
  }, [activeLoan?.id]);

  const previewAlloc = activeLoan
    ? allocateRepayment({
        paymentAmount: Number(amount) || 0,
        remainingInterest: Number(activeLoan.interestTotal) - Number(activeLoan.interestPaid),
        remainingPrincipal: Number(activeLoan.principal) - Number(activeLoan.principalPaid),
      })
    : null;

  const liveBalancePreview = activeLoan
    ? computeLiveRepaymentPreview({
        currentOutstanding: activeLoan.outstandingBalance,
        enteredAmount: amount,
      })
    : null;

  const activeLoanHistory = activeLoan
    ? data.repayments
        .filter((r) => r.loanId === activeLoan.id && !r.isReversed)
        .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate) || b.id - a.id)
    : [];
  const activeLoanTotalPaid = activeLoan
    ? Number(activeLoan.principalPaid) + Number(activeLoan.interestPaid)
    : 0;

  function handleProceedCustomer() {
    if (!pendingCustomerId) return;
    setProceededCustomerId(pendingCustomerId);
    const firstLoan = openLoans.find((l) => l.customerId === pendingCustomerId);
    if (firstLoan) setSelectedLoanId(firstLoan.id);
    setFeedback(null);
  }

  async function handlePostPayment(e: FormEvent) {
    e.preventDefault();
    if (!activeLoan) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/loans/${activeLoan.id}/repayments`, 'POST', {
        amount: Number(amount),
        cashAccountId: cashAccountId || companyAccounts[0]?.id,
        method,
        reference: reference.trim() || `PAY-${activeLoan.loanNumber}`,
        paymentDate,
        transactionDate: paymentDate,
        backdateReason,
      });
      setBackdateReason('');
      setFeedback({
        type: 'ok',
        msg: `Repayment of ${formatMoney(amount, currency)} recorded for ${activeLoan.loanNumber} and receipt issued.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Repayment failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReverse(e: FormEvent) {
    e.preventDefault();
    if (!reversingId) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/repayments/${reversingId}/reverse`, 'POST', {
        reason: reversalReason,
      });
      setReversingId(null);
      setReversalReason('');
      setFeedback({
        type: 'ok',
        msg: 'Controlled reversal posted. Original receipt preserved and ledger balances restored.',
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Reversal failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">Customer Loan Payment &amp; Installment Collection</p>
          <h1 className="text-xl font-semibold text-slate-900 mt-0.5 uppercase tracking-tight">
            Customer Loan Payment
          </h1>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('documents')}
          className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
        >
          Print Receipts &amp; Statements
        </button>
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

      {/* Step 1: Searchable Customer Selector + Proceed to Payment */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <h2 className="text-xs font-bold uppercase tracking-wide text-slate-800">
            Select Borrower Account
          </h2>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            {eligibleCustomers.length} borrowers with active balances
          </span>
        </div>

        {eligibleCustomers.length === 0 ? (
          <p className="text-xs text-slate-500">
            No active loans with outstanding balances require payment at this time.
          </p>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="flex-1 max-w-lg">
              <SearchableCustomerSelect
                id="payment-customer-search"
                label="Customer Name"
                customers={eligibleCustomers}
                value={pendingCustomerId}
                onChange={(val) => {
                  if (typeof val === 'number') setPendingCustomerId(val);
                }}
                placeholder="Select Customer Name"
                searchPlaceholder="Search by name or check no..."
              />
            </div>
            <button
              type="button"
              disabled={!pendingCustomerId}
              onClick={handleProceedCustomer}
              className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>Proceed to Payment</span>
            </button>
          </div>
        )}
      </div>

      {/* Step 2: Active Borrower Loan Payment Desk + Inline Repayment History */}
      {proceededCustomerId && activeLoan && activeCustomer && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-6">
          {/* Client & Active Loan KPI Strip */}
          <div className="bg-slate-50 border border-slate-200 rounded-md p-4 grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                Client
              </span>
              <span className="font-bold text-slate-900 mt-0.5 block">
                {[activeCustomer.firstName, activeCustomer.middleName, activeCustomer.lastName]
                  .filter(Boolean)
                  .join(' ')
                  .toUpperCase()}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                Loan Amount
              </span>
              <span className="font-mono tabular-nums font-bold text-slate-900 mt-0.5 block">
                {formatMoney(activeLoan.principal, currency)}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                Monthly Installment
              </span>
              <span className="font-mono tabular-nums font-bold text-slate-900 mt-0.5 block">
                {formatMoney(
                  nextInstallment?.totalDue ??
                    Number(activeLoan.totalPayable) / Math.max(1, activeLoan.termCount),
                  currency,
                )}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                Balance Remaining
              </span>
              <span className="font-mono tabular-nums font-bold text-red-700 mt-0.5 block">
                {formatMoney(activeLoan.outstandingBalance, currency)}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 block">
                Status
              </span>
              <span className={`mt-0.5 inline-block font-semibold ${getStatusLabelStyle(activeLoan.status)}`}>
                {activeLoan.status.replace('_', ' ')}
              </span>
            </div>
          </div>

          <form onSubmit={handlePostPayment} className="space-y-4 text-xs max-w-2xl">
            <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 sm:gap-4">
              <label className="sm:col-span-4 font-medium text-slate-700">Customer Name</label>
              <div className="sm:col-span-8">
                <input
                  readOnly
                  value={formatCustomerChoiceLabel(activeCustomer)}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md bg-slate-100 text-slate-700 font-medium"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 sm:gap-4">
              <label htmlFor="pay-loan-type" className="sm:col-span-4 font-medium text-slate-700">
                Loan Type / Account
              </label>
              <div className="sm:col-span-8">
                <select
                  id="pay-loan-type"
                  value={activeLoan.id}
                  onChange={(e) => setSelectedLoanId(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white text-slate-900"
                >
                  {customerOpenLoans.map((ln) => {
                    const prod = data.products.find((p) => p.id === ln.productId);
                    return (
                      <option key={ln.id} value={ln.id}>
                        {prod?.productName ?? 'Loan'} — {ln.loanNumber} (Bal:{' '}
                        {formatMoney(ln.outstandingBalance, currency)})
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 sm:gap-4">
              <label htmlFor="pay-month" className="sm:col-span-4 font-medium text-slate-700">
                Monthly Repayment
              </label>
              <div className="sm:col-span-8">
                <input
                  id="pay-month"
                  readOnly
                  value={
                    nextInstallment
                      ? `${formatMonthLabel(nextInstallment.dueDate, 'upper-dash')} (Installment #${nextInstallment.installmentNumber})`
                      : formatMonthLabel(paymentDate, 'upper-dash')
                  }
                  className="w-full px-3 py-2 border border-slate-200 rounded-md bg-slate-100 text-slate-700 font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 sm:gap-4">
              <label htmlFor="rep-amt" className="sm:col-span-4 font-medium text-slate-700">
                Amount ({currency}) *
              </label>
              <div className="sm:col-span-8">
                <input
                  id="rep-amt"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono tabular-nums text-slate-900"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 sm:gap-4">
              <label htmlFor="live-loan-bal" className="sm:col-span-4 font-medium text-slate-700">
                Loan Balance (After Payment)
              </label>
              <div className="sm:col-span-8 flex items-center gap-3">
                <input
                  id="live-loan-bal"
                  readOnly
                  value={formatNumeric(liveBalancePreview?.remainingBalance ?? 0, 2)}
                  className="flex-1 px-3 py-2 border border-slate-200 rounded-md bg-slate-100 font-mono tabular-nums font-semibold text-slate-900"
                />
                {liveBalancePreview && (
                  <span
                    className={`text-[11px] font-bold uppercase tracking-wide whitespace-nowrap ${
                      liveBalancePreview.statusLabel === 'SETTLED'
                        ? 'text-emerald-700'
                        : 'text-red-700'
                    }`}
                  >
                    {liveBalancePreview.statusLabel}
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 items-start gap-2 sm:gap-4">
              <div className="sm:col-span-4 font-medium text-slate-700 pt-2">
                Transaction Date (EAT) *
              </div>
              <div className="sm:col-span-8">
                <TransactionDateField
                  label=""
                  eatToday={eatToday}
                  userRole={currentUser.role}
                  value={paymentDate}
                  onChange={setPaymentDate}
                  reason={backdateReason}
                  onReasonChange={setBackdateReason}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 sm:gap-4">
              <label htmlFor="rep-method" className="sm:col-span-4 font-medium text-slate-700">
                Received via *
              </label>
              <div className="sm:col-span-4">
                <select
                  id="rep-method"
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="Cash">Cash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Mobile Money">Mobile Money</option>
                </select>
              </div>
              <div className="sm:col-span-4">
                <select
                  id="rep-acct"
                  aria-label="Receiving Cash or Bank Account"
                  value={cashAccountId || companyAccounts[0]?.id || ''}
                  onChange={(e) => setCashAccountId(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  {companyAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.accountName}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2 sm:gap-4">
              <label htmlFor="rep-ref" className="sm:col-span-4 font-medium text-slate-700">
                Voucher / Ref # *
              </label>
              <div className="sm:col-span-8">
                <input
                  id="rep-ref"
                  required
                  placeholder="e.g. TILL-RCP-8821"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>

            {previewAlloc && Number(amount) > 0 && (
              <div className="pt-1 text-xs font-mono tabular-nums">
                <span className={previewAlloc.valid ? 'text-slate-600' : 'text-red-700'}>
                  {previewAlloc.valid
                    ? `Allocation → Interest: ${formatMoney(previewAlloc.interestAllocated, currency)} · Principal: ${formatMoney(previewAlloc.principalAllocated, currency)}`
                    : previewAlloc.error}
                </span>
              </div>
            )}

            <div className="pt-3 border-t border-slate-200">
              <button
                type="submit"
                disabled={submitting || (previewAlloc ? !previewAlloc.valid : false)}
                className="px-6 py-2.5 bg-slate-900 text-white font-semibold rounded-md hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{submitting ? 'Submitting...' : 'Submit Repayment'}</span>
              </button>
            </div>
          </form>

          {/* Inline Loan Repayment History */}
          <div className="border-t border-slate-200 pt-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-slate-600" />
                <h3 className="text-xs font-bold uppercase tracking-wide text-slate-900">
                  Repayment History
                </h3>
                <span className="text-xs font-mono text-slate-500">
                  TOTAL PAID: {formatMoney(activeLoanTotalPaid, currency)}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">#</th>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3 text-right">Amount ({currency})</th>
                    <th className="py-2.5 px-3">Method</th>
                    <th className="py-2.5 px-3">Processed By</th>
                    <th className="py-2.5 px-3">Receipt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeLoanHistory.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-4 px-3 text-slate-500">
                        No repayments posted yet for loan {activeLoan.loanNumber}.
                      </td>
                    </tr>
                  ) : (
                    activeLoanHistory.map((r, idx) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono text-slate-500">{idx + 1}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-700">
                          {formatHumanDate(r.paymentDate)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                          {formatNumeric(r.amount, 0)}
                        </td>
                        <td className="py-2.5 px-3 font-mono uppercase text-emerald-700 font-medium">
                          {r.method}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">{r.receivedByName}</td>
                        <td className="py-2.5 px-3">
                          {onOpenReceipt ? (
                            <button
                              type="button"
                              onClick={() => onOpenReceipt(r.id)}
                              className="font-mono text-sky-700 hover:underline cursor-pointer"
                            >
                              {r.receiptNumber}
                            </button>
                          ) : (
                            <span className="font-mono text-slate-600">{r.receiptNumber}</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {reversingId !== null && (
        <form
          onSubmit={handleReverse}
          className="bg-red-50/70 border border-red-200 rounded-lg p-5 space-y-3 text-xs"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-red-900">
              Controlled Payment Reversal (Preserves Original Record)
            </h3>
            <button
              type="button"
              onClick={() => setReversingId(null)}
              className="text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
          </div>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              required
              placeholder="Mandatory audit reason for reversal..."
              value={reversalReason}
              onChange={(e) => setReversalReason(e.target.value)}
              className="flex-1 px-3 py-2 border border-red-200 rounded-md bg-white"
            />
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 bg-red-700 text-white font-medium rounded-md hover:bg-red-800 cursor-pointer whitespace-nowrap"
            >
              Confirm Reversal
            </button>
          </div>
        </form>
      )}

      {!isLoanOfficer && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">
              Branch Repayment Ledger &amp; Controlled Reversals
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Receipt #</th>
                  <th className="py-2.5 px-4">Loan #</th>
                  <th className="py-2.5 px-4">Date</th>
                  <th className="py-2.5 px-4 text-right">Amount</th>
                  <th className="py-2.5 px-4 text-right">Principal</th>
                  <th className="py-2.5 px-4 text-right">Interest</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.repayments.map((r) => {
                  const loan = data.loans.find((l) => l.id === r.loanId);
                  const comp = companies.find((c) => c.id === r.companyId);
                  return (
                    <tr key={r.id} className={r.isReversed ? 'bg-red-50/40' : ''}>
                      <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                        {onOpenReceipt ? (
                          <button
                            type="button"
                            onClick={() => onOpenReceipt(r.id)}
                            className="text-sky-700 hover:underline cursor-pointer"
                          >
                            {r.receiptNumber}
                          </button>
                        ) : (
                          r.receiptNumber
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-700">{loan?.loanNumber ?? '—'}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">{formatShortDate(r.paymentDate)}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium">
                        {formatMoney(r.amount, comp?.currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                        {formatMoney(r.principalAllocated, comp?.currency)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                        {formatMoney(r.interestAllocated, comp?.currency)}
                      </td>
                      <td className="py-2.5 px-4">
                        {r.isReversed ? (
                          <span className="text-red-700 font-medium">
                            Reversed ({r.reversalReason})
                          </span>
                        ) : (
                          <span className="text-emerald-700 font-medium">Posted</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        {!r.isReversed ? (
                          <button
                            type="button"
                            onClick={() => setReversingId(r.id)}
                            className="text-red-700 hover:underline font-medium cursor-pointer"
                          >
                            Reverse
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
