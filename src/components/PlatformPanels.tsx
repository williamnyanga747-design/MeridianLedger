import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Eye,
  KeyRound,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  UserCircle2,
  X,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import { isPlatformAdminRole } from '../lib/loanEngine';
import type {
  Branch,
  Company,
  DeletedRecord,
  PaymentSettings,
  SubscriptionPlan,
  UserProfile,
} from '../types/lrms';

export const COMPANY_COLOR_PRESETS = [
  { label: 'Deep Navy', hex: '#0F2D59' },
  { label: 'Royal Blue', hex: '#1D4ED8' },
  { label: 'Ocean Teal', hex: '#0F766E' },
  { label: 'Emerald', hex: '#047857' },
  { label: 'Slate Cyan', hex: '#0E7490' },
  { label: 'Indigo', hex: '#4338CA' },
  { label: 'Burgundy', hex: '#881337' },
  { label: 'Amber Bronze', hex: '#B45309' },
];

/* ============================================================
 * SUBSCRIPTIONS & PAYMENT ACCOUNT PANEL (root_mandate / Superadmin)
 * ============================================================ */
interface SubscriptionsPanelProps {
  plans: SubscriptionPlan[];
  paymentSettings: PaymentSettings | null;
  companies: Company[];
  currentUserRole?: string;
  onRefresh: () => Promise<void>;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

export function SubscriptionsPanel({
  plans,
  paymentSettings,
  companies,
  currentUserRole,
  onRefresh,
  notify,
}: SubscriptionsPanelProps) {
  const isPlatformAdmin = isPlatformAdminRole(currentUserRole);
  const [busy, setBusy] = useState(false);

  const [payForm, setPayForm] = useState({
    providerName: paymentSettings?.providerName ?? 'CRDB Bank / M-Pesa',
    accountName: paymentSettings?.accountName ?? 'Meridian Ledger Platform',
    accountNumber: paymentSettings?.accountNumber ?? '',
    instructions: paymentSettings?.instructions ?? '',
  });

  const [planForm, setPlanForm] = useState({
    planName: '',
    durationDays: '30',
    price: '50000',
    currency: 'TZS',
    description: '',
    isActive: true,
  });

  const [editingPlanId, setEditingPlanId] = useState<number | null>(null);
  const [receiptModal, setReceiptModal] = useState<Company | null>(null);
  const [selectedColors, setSelectedColors] = useState<Record<number, string>>({});

  const pendingCompanies = companies.filter(
    (c) => c.status === 'PENDING_APPROVAL' || c.subscriptionStatus === 'PENDING_PAYMENT',
  );

  async function savePaymentSettings(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await authFetch('/api/subscriptions/payment-settings', {
        method: 'PUT',
        body: JSON.stringify(payForm),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data?.error || 'Failed to update payment account details.', 'error');
        return;
      }
      notify('Payment account details saved.');
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function submitPlan(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const url = editingPlanId
        ? `/api/subscriptions/plans/${editingPlanId}`
        : '/api/subscriptions/plans';
      const method = editingPlanId ? 'PATCH' : 'POST';
      const res = await authFetch(url, {
        method,
        body: JSON.stringify({
          ...planForm,
          durationDays: Number(planForm.durationDays),
          price: Number(planForm.price),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data?.error || 'Failed to save subscription period.', 'error');
        return;
      }
      notify(editingPlanId ? 'Subscription period updated.' : 'Subscription period added.');
      setEditingPlanId(null);
      setPlanForm({
        planName: '',
        durationDays: '30',
        price: '50000',
        currency: 'TZS',
        description: '',
        isActive: true,
      });
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function togglePlanActive(plan: SubscriptionPlan) {
    const res = await authFetch(`/api/subscriptions/plans/${plan.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !plan.isActive }),
    });
    if (!res.ok) {
      notify('Failed to update plan status.', 'error');
      return;
    }
    notify(`Plan "${plan.planName}" ${plan.isActive ? 'disabled' : 'enabled'}.`);
    await onRefresh();
  }

  async function deletePlan(plan: SubscriptionPlan) {
    const res = await authFetch(`/api/subscriptions/plans/${plan.id}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      notify('Failed to delete subscription plan.', 'error');
      return;
    }
    notify(`Plan "${plan.planName}" deleted.`);
    await onRefresh();
  }

  async function handleCompanyDecision(company: Company, decision: 'ACTIVATE' | 'REJECT') {
    setBusy(true);
    try {
      const res = await authFetch(`/api/companies/${company.id}/activate`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          themeColor: selectedColors[company.id] ?? company.themeColor ?? '#0F2D59',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data?.error || 'Failed to process company decision.', 'error');
        return;
      }
      notify(
        decision === 'ACTIVATE'
          ? `${company.companyName} activated! Owner can now sign in to their isolated workspace.`
          : `${company.companyName} registration rejected.`,
      );
      await onRefresh();
    } finally {
      setBusy(false);
    }
  }

  if (!isPlatformAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-center">
        <CreditCard className="w-8 h-8 text-slate-400 mx-auto mb-2" />
        <h2 className="text-sm font-semibold text-slate-900">Restricted to ROOT_MANDATE</h2>
        <p className="text-xs text-slate-500 mt-1">
          Only platform ownership can configure subscription periods and payment account numbers.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">
          Subscriptions, Payment Accounts &amp; Company Activation
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Configure subscription periods and your receiving account number. Verify incoming payment
          receipts and Transaction IDs before activating registered companies.
        </p>
      </div>

      {/* Pending Company Payment Verifications */}
      <div className="bg-white border border-amber-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 bg-amber-50 border-b border-amber-200 flex items-center justify-between">
          <h3 className="text-xs font-bold text-amber-900 uppercase tracking-wide">
            Pending Company Activations ({pendingCompanies.length})
          </h3>
          <span className="text-[11px] text-amber-800">
            Verify receipt &amp; Transaction ID before activating login access
          </span>
        </div>

        {pendingCompanies.length === 0 ? (
          <p className="px-4 py-6 text-xs text-slate-500 text-center">
            No pending company registrations awaiting payment verification.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Company</th>
                  <th className="px-3 py-2 text-left font-semibold">Owner</th>
                  <th className="px-3 py-2 text-left font-semibold">Plan / Amount</th>
                  <th className="px-3 py-2 text-left font-semibold">Transaction ID</th>
                  <th className="px-3 py-2 text-left font-semibold">Receipt</th>
                  <th className="px-3 py-2 text-left font-semibold">System Color</th>
                  <th className="px-3 py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pendingCompanies.map((comp) => (
                  <tr key={comp.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5">
                      <p className="font-semibold text-slate-900">{comp.companyName}</p>
                      <p className="text-[11px] font-mono text-slate-500">{comp.companyCode}</p>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">{comp.ownerEmail || comp.email}</td>
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-slate-900">
                        {comp.subscriptionPeriodLabel || 'Standard'}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500">
                        {Number(comp.subscriptionAmount || 0).toLocaleString()}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-900">
                      {comp.subscriptionTransactionId || '—'}
                    </td>
                    <td className="px-3 py-2.5">
                      {comp.subscriptionReceiptDataUrl ? (
                        <button
                          type="button"
                          onClick={() => setReceiptModal(comp)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 font-medium cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View Receipt</span>
                        </button>
                      ) : (
                        <span className="text-slate-400">No file</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        type="color"
                        aria-label={`System color for ${comp.companyName}`}
                        value={selectedColors[comp.id] ?? comp.themeColor ?? '#0F2D59'}
                        onChange={(e) =>
                          setSelectedColors((prev) => ({ ...prev, [comp.id]: e.target.value }))
                        }
                        className="w-8 h-7 rounded border border-slate-200 cursor-pointer"
                      />
                    </td>
                    <td className="px-3 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleCompanyDecision(comp, 'ACTIVATE')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Activate</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleCompanyDecision(comp, 'REJECT')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Payment Account Settings */}
      <form
        onSubmit={savePaymentSettings}
        className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            Receiving Payment Account Number (Shown on Homepage Registration)
          </h3>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Account Details</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Bank / Mobile Money Provider *
            </label>
            <input
              type="text"
              required
              value={payForm.providerName}
              onChange={(e) => setPayForm({ ...payForm, providerName: e.target.value })}
              placeholder="e.g. CRDB Bank / M-Pesa / Tigo Pesa"
              className="w-full px-3 py-2 border border-slate-200 rounded-md"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Account Holder Name *</label>
            <input
              type="text"
              required
              value={payForm.accountName}
              onChange={(e) => setPayForm({ ...payForm, accountName: e.target.value })}
              placeholder="e.g. Meridian Ledger Ltd"
              className="w-full px-3 py-2 border border-slate-200 rounded-md"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Account / Lipa Number *
            </label>
            <input
              type="text"
              required
              value={payForm.accountNumber}
              onChange={(e) => setPayForm({ ...payForm, accountNumber: e.target.value })}
              placeholder="e.g. 0150-XXXX-XXXX"
              className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono font-semibold"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block font-medium text-slate-700 mb-1">Payment Instructions</label>
            <textarea
              rows={2}
              value={payForm.instructions}
              onChange={(e) => setPayForm({ ...payForm, instructions: e.target.value })}
              placeholder="Instructions shown to new companies before they upload their payment receipt..."
              className="w-full px-3 py-2 border border-slate-200 rounded-md"
            />
          </div>
        </div>
      </form>

      {/* Subscription Periods CRUD */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <form
          onSubmit={submitPlan}
          className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs h-fit"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              {editingPlanId ? 'Edit Subscription Period' : 'Add Subscription Period'}
            </h3>
            {editingPlanId && (
              <button
                type="button"
                onClick={() => {
                  setEditingPlanId(null);
                  setPlanForm({
                    planName: '',
                    durationDays: '30',
                    price: '50000',
                    currency: 'TZS',
                    description: '',
                    isActive: true,
                  });
                }}
                className="text-[11px] text-slate-500 hover:underline cursor-pointer"
              >
                Cancel
              </button>
            )}
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Plan Name *</label>
            <input
              type="text"
              required
              placeholder="e.g. Quarterly Plan (3 Months)"
              value={planForm.planName}
              onChange={(e) => setPlanForm({ ...planForm, planName: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 rounded-md"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Duration (Days) *</label>
              <input
                type="number"
                min="1"
                required
                value={planForm.durationDays}
                onChange={(e) => setPlanForm({ ...planForm, durationDays: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Currency *</label>
              <select
                value={planForm.currency}
                onChange={(e) => setPlanForm({ ...planForm, currency: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
              >
                <option value="TZS">TZS</option>
                <option value="USD">USD</option>
                <option value="KES">KES</option>
                <option value="UGX">UGX</option>
                <option value="GBP">GBP</option>
                <option value="EUR">EUR</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Subscription Price *</label>
            <input
              type="number"
              min="0"
              step="100"
              required
              value={planForm.price}
              onChange={(e) => setPlanForm({ ...planForm, price: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Description</label>
            <textarea
              rows={2}
              value={planForm.description}
              onChange={(e) => setPlanForm({ ...planForm, description: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 rounded-md"
            />
          </div>
          <label className="flex items-center gap-2 text-slate-700">
            <input
              type="checkbox"
              checked={planForm.isActive}
              onChange={(e) => setPlanForm({ ...planForm, isActive: e.target.checked })}
            />
            <span>Active (visible on registration homepage)</span>
          </label>
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 px-3 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{editingPlanId ? 'Update Period' : 'Create Subscription Period'}</span>
          </button>
        </form>

        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Configured Subscription Periods ({plans.length})
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Plan</th>
                  <th className="px-3 py-2 text-left font-semibold">Duration</th>
                  <th className="px-3 py-2 text-right font-semibold">Price</th>
                  <th className="px-3 py-2 text-left font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {plans.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5">
                      <p className="font-semibold text-slate-900">{p.planName}</p>
                      <p className="text-[11px] text-slate-500">{p.description || '—'}</p>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-700">{p.durationDays} days</td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900">
                      {p.currency} {Number(p.price).toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => togglePlanActive(p)}
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer ${
                          p.isActive
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {p.isActive ? 'ACTIVE' : 'HIDDEN'}
                      </button>
                    </td>
                    <td className="px-3 py-2.5 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPlanId(p.id);
                          setPlanForm({
                            planName: p.planName,
                            durationDays: String(p.durationDays),
                            price: String(p.price),
                            currency: p.currency,
                            description: p.description,
                            isActive: p.isActive,
                          });
                        }}
                        className="text-sky-700 hover:underline font-medium cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => deletePlan(p)}
                        className="text-red-600 hover:underline font-medium cursor-pointer"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Receipt Preview Modal */}
      {receiptModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-2xl w-full overflow-hidden shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Payment Receipt — {receiptModal.companyName}
                </h3>
                <p className="text-[11px] text-slate-500 font-mono">
                  TX ID: {receiptModal.subscriptionTransactionId} · File:{' '}
                  {receiptModal.subscriptionReceiptName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceiptModal(null)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 max-h-[70vh] overflow-auto bg-slate-50 flex items-center justify-center">
              {receiptModal.subscriptionReceiptMime?.includes('pdf') ? (
                <iframe
                  src={receiptModal.subscriptionReceiptDataUrl}
                  title="Payment Receipt PDF"
                  className="w-full h-[60vh] border border-slate-200 rounded"
                />
              ) : (
                <img
                  src={receiptModal.subscriptionReceiptDataUrl}
                  alt="Company subscription payment receipt"
                  className="max-w-full max-h-[60vh] rounded border border-slate-200 object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================
 * MY PROFILE PANEL (Password & Display Name Update)
 * ============================================================ */
interface MyProfilePanelProps {
  currentUser: UserProfile | null;
  companies: Company[];
  branches: Branch[];
  onUpdated: (user: UserProfile) => void;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

export function MyProfilePanel({
  currentUser,
  companies,
  branches,
  onUpdated,
  notify,
}: MyProfilePanelProps) {
  const [displayName, setDisplayName] = useState(currentUser?.displayName ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const company = companies.find((c) => c.id === currentUser?.companyId);
  const branch = branches.find((b) => b.id === currentUser?.branchId);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (newPassword.length < 8) {
      notify('New password must be at least 8 characters long.', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      notify('New password and confirmation do not match.', 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await authFetch('/api/profile/password', {
        method: 'POST',
        body: JSON.stringify({
          displayName,
          currentPassword,
          newPassword,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data?.error || 'Could not update password.', 'error');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      if (data.user) onUpdated(data.user);
      notify('Password updated successfully!');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">My Profile &amp; Security</h2>
        <p className="text-xs text-slate-500 mt-0.5">
          View your account assignment and update your login password securely.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
        <div className="flex items-center gap-3 sm:col-span-2 pb-3 border-b border-slate-100">
          <div className="w-11 h-11 rounded-full bg-slate-900 text-white flex items-center justify-center shrink-0">
            <UserCircle2 className="w-6 h-6" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900">
              {currentUser?.displayName || currentUser?.username || currentUser?.email}
            </p>
            <p className="text-[11px] font-mono text-slate-500">
              {currentUser?.username || currentUser?.email} · {currentUser?.role}
            </p>
          </div>
        </div>
        <div>
          <span className="text-slate-500 block">Assigned Company</span>
          <span className="font-semibold text-slate-900">
            {company ? `${company.companyCode} — ${company.companyName}` : 'Central Platform (All)'}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Assigned Branch</span>
          <span className="font-semibold text-slate-900">
            {branch ? `${branch.branchCode} — ${branch.branchName}` : 'All Branches'}
          </span>
        </div>
        <div>
          <span className="text-slate-500 block">Email</span>
          <span className="font-mono text-slate-900">{currentUser?.email}</span>
        </div>
        <div>
          <span className="text-slate-500 block">Status</span>
          <span className="font-mono font-bold text-emerald-700">{currentUser?.status}</span>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
        <div className="flex items-center gap-2 text-slate-900">
          <KeyRound className="w-4 h-4 text-slate-700" />
          <h3 className="text-sm font-semibold">Update Profile Name &amp; Password</h3>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="sm:col-span-2">
            <label className="block font-medium text-slate-700 mb-1">Display Name</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 border border-slate-200 rounded-md"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block font-medium text-slate-700 mb-1">
              Current Password (required for password accounts)
            </label>
            <input
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Enter current password"
              className="w-full px-3 py-2 border border-slate-200 rounded-md"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">New Password (min 8 chars) *</label>
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Enter new strong password"
              className="w-full px-3 py-2 border border-slate-200 rounded-md"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Confirm New Password *</label>
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repeat new password"
              className="w-full px-3 py-2 border border-slate-200 rounded-md"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-semibold cursor-pointer disabled:opacity-50"
        >
          {saving ? 'Updating Password...' : 'Save New Password'}
        </button>
      </form>
    </div>
  );
}

/* ============================================================
 * DATA RECOVERY PANEL (Restore & Permanent Delete per Company)
 * ============================================================ */
interface DataRecoveryPanelProps {
  records: DeletedRecord[];
  companies: Company[];
  onRefresh: () => Promise<void>;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

export function DataRecoveryPanel({
  records,
  companies,
  onRefresh,
  notify,
}: DataRecoveryPanelProps) {
  const [filterType, setFilterType] = useState('ALL');
  const [query, setQuery] = useState('');
  const [inspectRecord, setInspectRecord] = useState<DeletedRecord | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<DeletedRecord | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const filtered = records.filter((rec) => {
    if (filterType !== 'ALL' && rec.entityType !== filterType) return false;
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      return (
        rec.recordLabel.toLowerCase().includes(q) ||
        rec.entityType.toLowerCase().includes(q) ||
        rec.deletedByEmail.toLowerCase().includes(q)
      );
    }
    return true;
  });

  async function handleRestore(rec: DeletedRecord) {
    setBusyId(rec.id);
    try {
      const res = await authFetch(`/api/recovery/${rec.id}/restore`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data?.error || 'Could not restore record.', 'error');
        return;
      }
      notify(`Restored ${rec.entityType}: ${rec.recordLabel}`);
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handlePermanentDelete(rec: DeletedRecord) {
    setBusyId(rec.id);
    try {
      const res = await authFetch(`/api/recovery/${rec.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(data?.error || 'Could not permanently delete record.', 'error');
        return;
      }
      setConfirmDelete(null);
      notify(data?.message || `Permanently deleted ${rec.entityType}: ${rec.recordLabel}`);
      await onRefresh();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">Data Recovery Vault</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Deleted companies, branches, customers, staff, and mistaken loan records are archived per company.
            Restore any item safely or permanently purge it.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="px-2.5 py-2 border border-slate-200 rounded-md bg-white"
          >
            <option value="ALL">All Types ({records.length})</option>
            <option value="LOAN">Loans</option>
            <option value="COMPANY">Companies</option>
            <option value="BRANCH">Branches</option>
            <option value="CUSTOMER">Customers</option>
            <option value="EMPLOYEE">Employees</option>
          </select>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search deleted items..."
            className="px-3 py-2 border border-slate-200 rounded-md w-52"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {filtered.length === 0 ? (
          <p className="px-4 py-10 text-xs text-slate-500 text-center">
            No deleted records found in Data Recovery for this company scope.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 text-left font-semibold">Type</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Record Label</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Company</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Deleted By</th>
                  <th className="px-3 py-2.5 text-left font-semibold">Deleted At</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((rec) => {
                  const comp = companies.find((c) => c.id === rec.companyId);
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5">
                        <span className="px-2 py-0.5 rounded font-mono text-[10px] font-bold bg-slate-100 text-slate-700">
                          {rec.entityType}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-900">{rec.recordLabel}</td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {comp ? `${comp.companyCode} — ${comp.companyName}` : `Company #${rec.companyId ?? '—'}`}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{rec.deletedByName || rec.deletedByEmail}</td>
                      <td className="px-3 py-2.5 font-mono text-slate-500">
                        {String(rec.deletedAt).slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="px-3 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setInspectRecord(rec)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>View</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === rec.id}
                          onClick={() => handleRestore(rec)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Restore</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === rec.id}
                          onClick={() => setConfirmDelete(rec)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-red-600 hover:bg-red-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Permanent Delete</span>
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

      {/* Snapshot Viewer Modal */}
      {inspectRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-xl w-full overflow-hidden shadow-xl">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Archived Snapshot — {inspectRecord.recordLabel}
              </h3>
              <button
                type="button"
                onClick={() => setInspectRecord(null)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="p-4 text-[11px] font-mono bg-slate-900 text-emerald-300 overflow-auto max-h-96">
              {(() => {
                try {
                  return JSON.stringify(JSON.parse(inspectRecord.snapshotJson), null, 2);
                } catch {
                  return inspectRecord.snapshotJson;
                }
              })()}
            </pre>
          </div>
        </div>
      )}

      {/* Permanent Delete Confirmation Modal */}
      {confirmDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-red-700">Confirm Permanent Delete</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              This will permanently remove{' '}
              <span className="font-semibold text-slate-900">{confirmDelete.recordLabel}</span> (
              {confirmDelete.entityType}){' '}
              {confirmDelete.entityType === 'COMPANY'
                ? 'along with ALL its branches, customers, loans, repayment schedules, disbursements, payments, expenses, transfers, cash/bank accounts, and staff records.'
                : 'from Data Recovery.'}{' '}
              This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="px-4 py-2 rounded-md border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === confirmDelete.id}
                onClick={() => handlePermanentDelete(confirmDelete)}
                className="px-4 py-2 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {busyId === confirmDelete.id ? 'Deleting...' : 'Yes, Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
