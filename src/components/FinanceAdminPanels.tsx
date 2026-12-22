import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { Building2, Download, Eye, EyeOff, FileText, Paperclip, Pencil, Printer, ShieldCheck, Trash2, Upload, X } from 'lucide-react';
import { COMPANY_COLOR_PRESETS } from './PlatformPanels';
import {
  downloadCsv,
  formatDdMmYyyy,
  formatMoney,
  formatMonthLabel,
  formatNumeric,
  formatShortDate,
  getStatusLabelStyle,
} from '../lib/format';
import {
  formatEatDate,
  formatEatDateTime,
  getEatPresetRange,
  getEatTodayIso,
  type EatRangePreset,
} from '../lib/eatTime';
import { TransactionDateField } from './TransactionDateField';
import {
  PANEL_PERMISSION_MODULES,
  PRIMARY_ROLES,
  buildFinancialStatementSummary,
  buildMonthlyOwedMatrix,
  canManageMidAdminPermissions,
  getRoleDescription,
  isBranchAdminRole,
  isCompanyOwnerOrAdminRole,
  isLoanExpired,
  isPlatformAdminRole,
  isRootMandateRole,
  parseAssignedBranchIds,
  parseMidAdminPermissions,
  resolveAuditDeleteMode,
  roundMoney,
  verifyTrialBalance,
  type CrudAction,
  type MidAdminPermissions,
} from '../lib/loanEngine';
import { CompanyLetterhead } from './CompanyLetterhead';
import {
  LANGUAGE_OPTIONS,
  getCurrenciesForLanguage,
  getDefaultCurrencyForLanguage,
  normalizeLanguage,
  t,
  type SupportedLanguage,
} from '../lib/i18n';
import type {
  Branch,
  Company,
  Employee,
  NavPanelId,
  OfficeReportId,
  SystemSettings,
  UserProfile,
  WorkspaceData,
} from '../types/lrms';

interface PanelCommonProps {
  data: WorkspaceData;
  companies: Company[];
  allCompaniesForIntercompany: Company[];
  branches: Branch[];
  currentUser: UserProfile;
  pendingUsers?: UserProfile[];
  selectedCompanyId: number | 'ALL';
  selectedBranchId?: number | 'ALL';
  settings: SystemSettings | null;
  apiCall: (url: string, method: string, body?: unknown) => Promise<unknown>;
  onNavigate: (panel: NavPanelId) => void;
}

/* ============================================================================
 * 1. CASHBOOK, OFFICE EXPENSES & TRANSFERS
 * ============================================================================ */
const OFFICE_EXPENSE_CATEGORIES = [
  'Office Supplies & Stationery',
  'Rent & Utilities',
  'Branch Utilities & Security',
  'Salaries & Allowances',
  'Transport & Fuel',
  'Airtime & Internet',
  'Maintenance & Repairs',
  'MATUMIZI BENKI-[KITUO]',
  'MATUMIZI BENKI-[MKURUGENZI]',
  'Other Office Expense',
] as const;

export function FinancePanel({
  data,
  companies,
  branches,
  currentUser,
  selectedCompanyId,
  selectedBranchId = 'ALL',
  apiCall,
}: PanelCommonProps) {
  const companyId =
    selectedCompanyId === 'ALL' ? companies[0]?.id ?? 1 : selectedCompanyId;
  const activeCompanyObj = companies.find((c) => c.id === companyId);
  const compBranches = branches.filter((b) => b.companyId === companyId);
  const compAccounts = data.cashAccounts.filter((a) => a.companyId === companyId);

  const isHqBranch = (b: Branch) =>
    /hq|head/i.test(b.branchCode) || /hq|head\s*office/i.test(b.branchName);

  const activeBranchObj =
    (typeof selectedBranchId === 'number'
      ? compBranches.find((b) => b.id === selectedBranchId)
      : undefined) ||
    compBranches.find((b) => b.id === currentUser.branchId) ||
    compBranches.find(isHqBranch) ||
    compBranches[0];
  const activeBranchId = activeBranchObj?.id ?? 0;

  const isBankAcc = (a: (typeof compAccounts)[number]) =>
    a.accountType === 'BANK_ACCOUNT' || a.accountType === 'MOBILE_MONEY';
  const isCashAcc = (a: (typeof compAccounts)[number]) =>
    a.accountType === 'TELLER_TILL' || a.accountType === 'VAULT_CASH';

  // Strict branch independence: each branch sees ONLY its own Vault Cash & Bank Account
  const branchAccounts = compAccounts.filter((a) => a.branchId === activeBranchId);
  const visibleStripAccounts =
    typeof selectedBranchId === 'number'
      ? compAccounts.filter((a) => a.branchId === selectedBranchId)
      : compAccounts;
  const officeCashBalance = roundMoney(
    branchAccounts.filter(isCashAcc).reduce((s, a) => s + Number(a.balance || 0), 0),
  );
  const officeBankBalance = roundMoney(
    branchAccounts.filter(isBankAcc).reduce((s, a) => s + Number(a.balance || 0), 0),
  );

  // Destination branches for "Transfer to Branch": HQ Branch first, then all other branches in company
  const destinationBranches = [...compBranches]
    .filter((b) => b.id !== activeBranchId)
    .sort((a, b) => Number(isHqBranch(b)) - Number(isHqBranch(a)) || a.branchName.localeCompare(b.branchName));

  const todayIso = data.eatToday || getEatTodayIso();

  const [expForm, setExpForm] = useState({
    cashAccountId: compAccounts[0]?.id ?? 0,
    transactionType: 'OFFICE_EXPENSE' as
      | 'OFFICE_EXPENSE'
      | 'BANK_CHARGE'
      | 'BANK_TRANSFER_EXPENSE'
      | 'OFFICE_INCOME',
    transferMode: 'BANK_TO_CASH' as 'BANK_TO_CASH' | 'CASH_TO_BANK' | 'TRANSFER_TO_BRANCH',
    targetBranchId: 0,
    category: OFFICE_EXPENSE_CATEGORIES[0] as string,
    description: '',
    amount: '',
    receiptName: '',
    receiptMime: '',
    receiptDataUrl: '',
    transactionDate: todayIso,
    backdateReason: '',
  });
  const [viewingReceipt, setViewingReceipt] = useState<{
    voucherNumber: string;
    name: string;
    mime: string;
    dataUrl: string;
  } | null>(null);

  const [adjForm, setAdjForm] = useState({
    mode: 'NYONGEZA' as 'NYONGEZA' | 'SET_BANK_BALANCE',
    cashAccountId: compAccounts[0]?.id ?? 0,
    amount: '',
    notes: '',
    transactionDate: todayIso,
    backdateReason: '',
  });
  const canAdjustFunds =
    currentUser.role !== 'Loan Officer' &&
    currentUser.role !== 'Cashier' &&
    currentUser.role !== 'Auditor';

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [adjBranchId, setAdjBranchId] = useState<number>(activeBranchId);
  const effectiveAdjBranchId =
    typeof selectedBranchId === 'number' ? selectedBranchId : adjBranchId || activeBranchId;
  const adjBranchAccounts = compAccounts.filter((a) => a.branchId === effectiveAdjBranchId);

  useEffect(() => {
    setAdjBranchId(activeBranchId);
  }, [activeBranchId]);

  useEffect(() => {
    const defaultAcc = branchAccounts[0];
    if (defaultAcc && !branchAccounts.some((a) => a.id === expForm.cashAccountId)) {
      setExpForm((prev) => ({ ...prev, cashAccountId: defaultAcc.id }));
    }
    const defaultAdjAcc = adjBranchAccounts[0];
    if (defaultAdjAcc && !adjBranchAccounts.some((a) => a.id === adjForm.cashAccountId)) {
      setAdjForm((prev) => ({ ...prev, cashAccountId: defaultAdjAcc.id }));
    }
    if (
      expForm.transferMode === 'TRANSFER_TO_BRANCH' &&
      !destinationBranches.some((b) => b.id === expForm.targetBranchId)
    ) {
      setExpForm((prev) => ({ ...prev, targetBranchId: destinationBranches[0]?.id ?? 0 }));
    }
  }, [companyId, activeBranchId, effectiveAdjBranchId, compAccounts.length, destinationBranches.length]);

  function handleReceiptFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      setFeedback({ type: 'err', msg: 'Please upload a receipt image (PNG, JPG, WebP, GIF) or PDF.' });
      e.target.value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setFeedback({ type: 'err', msg: 'Receipt file must be 2MB or smaller.' });
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setExpForm((prev) => ({
        ...prev,
        receiptName: file.name,
        receiptMime: file.type,
        receiptDataUrl: typeof reader.result === 'string' ? reader.result : '',
      }));
      setFeedback(null);
    };
    reader.readAsDataURL(file);
  }

  async function handleExpense(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      if (expForm.transactionType === 'BANK_TRANSFER_EXPENSE') {
        const chosenTargetBranchId =
          expForm.transferMode === 'TRANSFER_TO_BRANCH'
            ? Number(expForm.targetBranchId || destinationBranches[0]?.id || 0)
            : undefined;
        if (expForm.transferMode === 'TRANSFER_TO_BRANCH' && !chosenTargetBranchId) {
          setFeedback({ type: 'err', msg: 'No destination branch available to transfer to.' });
          setSubmitting(false);
          return;
        }
        await apiCall('/api/transfers', 'POST', {
          transferMode: expForm.transferMode,
          companyId,
          sourceBranchId: activeBranchId,
          targetBranchId: chosenTargetBranchId,
          amount: expForm.amount,
          reference: expForm.description.trim() || undefined,
          notes: expForm.description.trim() || undefined,
          receiptName: expForm.receiptName,
          receiptMime: expForm.receiptMime,
          receiptDataUrl: expForm.receiptDataUrl,
          transferDate: expForm.transactionDate || todayIso,
          transactionDate: expForm.transactionDate || todayIso,
          backdateReason: expForm.backdateReason,
        });
        setExpForm((prev) => ({
          ...prev,
          description: '',
          amount: '',
          receiptName: '',
          receiptMime: '',
          receiptDataUrl: '',
          transactionDate: todayIso,
          backdateReason: '',
        }));
        const modeMsg =
          expForm.transferMode === 'BANK_TO_CASH'
            ? 'Bank to Cash transfer posted — Bank decreased and Cash increased.'
            : expForm.transferMode === 'CASH_TO_BANK'
              ? 'Cash to Bank transfer posted — Cash decreased and Bank increased.'
              : 'Branch transfer posted — deducted from source Bank and credited directly to destination branch Bank Account.';
        setFeedback({ type: 'ok', msg: modeMsg });
      } else {
        const selectedAccountId = Number(expForm.cashAccountId || branchAccounts[0]?.id || 0);
        if (!selectedAccountId) {
          setFeedback({ type: 'err', msg: 'Selected branch has no cash or bank account yet.' });
          setSubmitting(false);
          return;
        }
        await apiCall('/api/expenses', 'POST', {
          companyId,
          branchId: activeBranchId,
          cashAccountId: selectedAccountId,
          transactionType: expForm.transactionType,
          category: expForm.category,
          description: expForm.description,
          amount: expForm.amount,
          receiptName: expForm.receiptName,
          receiptMime: expForm.receiptMime,
          receiptDataUrl: expForm.receiptDataUrl,
          expenseDate: expForm.transactionDate || todayIso,
          transactionDate: expForm.transactionDate || todayIso,
          backdateReason: expForm.backdateReason,
        });
        setExpForm((prev) => ({
          ...prev,
          description: '',
          amount: '',
          receiptName: '',
          receiptMime: '',
          receiptDataUrl: '',
          transactionDate: todayIso,
          backdateReason: '',
        }));
        setFeedback({ type: 'ok', msg: 'Office transaction posted to cashbook and general ledger.' });
      }
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Transaction failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAdjustFunds(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const targetAcc = adjBranchAccounts.find((a) => a.id === Number(adjForm.cashAccountId)) || adjBranchAccounts[0];
      if (!targetAcc) {
        setFeedback({ type: 'err', msg: 'Selected branch has no cash or bank account yet.' });
        setSubmitting(false);
        return;
      }
      const targetBranchName = compBranches.find((b) => b.id === effectiveAdjBranchId)?.branchName || 'Selected Branch';
      await apiCall('/api/cash-accounts/adjust', 'POST', {
        mode: adjForm.mode,
        companyId,
        branchId: effectiveAdjBranchId,
        cashAccountId: targetAcc.id,
        amount: adjForm.amount,
        notes: adjForm.notes,
        transactionDate: adjForm.transactionDate || todayIso,
        backdateReason: adjForm.backdateReason,
      });
      setAdjForm((prev) => ({
        ...prev,
        amount: '',
        notes: '',
        transactionDate: todayIso,
        backdateReason: '',
      }));
      setFeedback({
        type: 'ok',
        msg:
          adjForm.mode === 'NYONGEZA'
            ? `Nyongeza added strictly to ${targetBranchName} — ${targetAcc.accountName}.`
            : `Balance updated strictly for ${targetBranchName} — ${targetAcc.accountName}.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Balance update failed.' });
    } finally {
      setSubmitting(false);
    }
  }

  const isTransferVoucher = expForm.transactionType === 'BANK_TRANSFER_EXPENSE';

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">
          Office Expenses, Bank Charges, Commission Income &amp; Cash Transfers
        </p>
        <h1 className="text-xl font-semibold text-slate-900 mt-0.5">Office Transaction</h1>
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

      {/* Cash Accounts Strip (strictly scoped to selected branch) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {visibleStripAccounts.map((acc) => {
          const accBranch = branches.find((b) => b.id === acc.branchId);
          return (
            <div key={acc.id} className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex justify-between text-[11px] font-mono text-slate-500">
                <span>{accBranch ? accBranch.branchCode : acc.accountCode}</span>
                <span>{acc.accountType === 'TELLER_TILL' ? 'VAULT CASH' : acc.accountType.replace('_', ' ')}</span>
              </div>
              <p className="text-xs font-semibold text-slate-900 mt-1">
                {acc.accountName.replace(/Teller Till/gi, 'Vault Cash').replace(/Teller Cash/gi, 'Vault Cash')}
              </p>
              <p className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-2">
                {formatMoney(acc.balance, acc.currency)}
              </p>
            </div>
          );
        })}
        {visibleStripAccounts.length === 0 && (
          <div className="sm:col-span-2 lg:col-span-3 bg-white border border-dashed border-slate-300 rounded-lg p-4 text-xs text-slate-500">
            No active branch cash or bank accounts available in this scope.
          </div>
        )}
      </div>

      {/* Company Admin: Add Nyongeza (Top-Up) or Set Bank Balance */}
      {canAdjustFunds && (
        <form
          onSubmit={handleAdjustFunds}
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Nyongeza (Capital Top-Up) &amp; Account Balance
              </h2>
              <p className="text-[11px] text-slate-500">
                Add top-up funds (NYONGEZA) or set/zero any Branch Vault Cash or Bank account balance directly.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() =>
                  setAdjForm((prev) => ({
                    ...prev,
                    mode: 'NYONGEZA',
                    cashAccountId: prev.cashAccountId || compAccounts[0]?.id || 0,
                  }))
                }
                className={`px-3 py-1 rounded text-xs font-medium cursor-pointer ${
                  adjForm.mode === 'NYONGEZA' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Add Nyongeza
              </button>
              <button
                type="button"
                onClick={() =>
                  setAdjForm((prev) => ({
                    ...prev,
                    mode: 'SET_BANK_BALANCE',
                    cashAccountId: prev.cashAccountId || compAccounts[0]?.id || 0,
                  }))
                }
                className={`px-3 py-1 rounded text-xs font-medium cursor-pointer ${
                  adjForm.mode === 'SET_BANK_BALANCE' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                Set Account Balance
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            {selectedBranchId === 'ALL' && compBranches.length > 1 && (
              <select
                aria-label="Target Branch for Nyongeza or Balance Reset"
                value={effectiveAdjBranchId || ''}
                onChange={(e) => {
                  const nextBrId = Number(e.target.value);
                  setAdjBranchId(nextBrId);
                  const firstOfBranch = compAccounts.find((a) => a.branchId === nextBrId);
                  setAdjForm((prev) => ({ ...prev, cashAccountId: firstOfBranch?.id || 0 }));
                }}
                className="sm:col-span-3 px-3 py-2 border border-slate-200 rounded-md bg-white font-medium"
              >
                {compBranches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.branchCode} — {b.branchName}
                  </option>
                ))}
              </select>
            )}
            <select
              aria-label="Target Account for Nyongeza or Balance Reset"
              value={adjForm.cashAccountId || adjBranchAccounts[0]?.id || ''}
              onChange={(e) => setAdjForm({ ...adjForm, cashAccountId: Number(e.target.value) })}
              className={`${
                selectedBranchId === 'ALL' && compBranches.length > 1 ? 'sm:col-span-3' : 'sm:col-span-4'
              } px-3 py-2 border border-slate-200 rounded-md bg-white`}
            >
              {adjBranchAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.accountName} ({formatMoney(a.balance, a.currency)})
                </option>
              ))}
            </select>
            <input
              required
              type="number"
              step="0.01"
              min={adjForm.mode === 'NYONGEZA' ? '0.01' : '0'}
              placeholder={adjForm.mode === 'NYONGEZA' ? 'Nyongeza amount' : 'New balance (0 to clear)'}
              value={adjForm.amount}
              onChange={(e) => setAdjForm({ ...adjForm, amount: e.target.value })}
              className="sm:col-span-3 px-3 py-2 border border-slate-200 rounded-md font-mono"
            />
            <input
              placeholder={adjForm.mode === 'NYONGEZA' ? 'Source / note (e.g. Owner top-up)' : 'Note / reason (e.g. Clear opening float)'}
              value={adjForm.notes}
              onChange={(e) => setAdjForm({ ...adjForm, notes: e.target.value })}
              className={`${
                selectedBranchId === 'ALL' && compBranches.length > 1 ? 'sm:col-span-2' : 'sm:col-span-3'
              } px-3 py-2 border border-slate-200 rounded-md`}
            />
            <button
              type="submit"
              disabled={submitting || adjBranchAccounts.length === 0}
              className="sm:col-span-2 px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {adjForm.mode === 'NYONGEZA' ? 'Add Nyongeza' : 'Save Balance'}
            </button>
          </div>
          <TransactionDateField
            label="Adjustment Date (EAT)"
            eatToday={todayIso}
            userRole={currentUser.role}
            value={adjForm.transactionDate || todayIso}
            onChange={(nextDate) => setAdjForm((prev) => ({ ...prev, transactionDate: nextDate }))}
            reason={adjForm.backdateReason}
            onReasonChange={(nextReason) => setAdjForm((prev) => ({ ...prev, backdateReason: nextReason }))}
            className="pt-1"
          />
        </form>
      )}

      <div className="max-w-3xl">
        <form onSubmit={handleExpense} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">Record Office Transaction Voucher</h2>
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2">
              <label htmlFor="office-tx-type" className="sm:col-span-4 font-medium text-slate-700">
                Transaction type
              </label>
              <select
                id="office-tx-type"
                aria-label="Transaction Type"
                value={expForm.transactionType}
                onChange={(e) => {
                  const transactionType = e.target.value as typeof expForm.transactionType;
                  const categoryMap: Record<typeof transactionType, string> = {
                    OFFICE_EXPENSE: OFFICE_EXPENSE_CATEGORIES[0],
                    BANK_CHARGE: 'Bank Charges',
                    BANK_TRANSFER_EXPENSE: 'Bank Transfer Charges',
                    OFFICE_INCOME: 'Office Income - Commission',
                  };
                  setExpForm((prev) => ({
                    ...prev,
                    transactionType,
                    category: categoryMap[transactionType],
                    targetBranchId: prev.targetBranchId || destinationBranches[0]?.id || 0,
                  }));
                }}
                className="sm:col-span-8 px-3 py-2 border border-slate-200 rounded-md bg-white"
              >
                <option value="OFFICE_EXPENSE">Expenses</option>
                <option value="BANK_CHARGE">Bank Charges</option>
                <option value="BANK_TRANSFER_EXPENSE">Bank Transfer Expense</option>
                <option value="OFFICE_INCOME">Office Income / Commission</option>
              </select>
            </div>

            {expForm.transactionType === 'OFFICE_EXPENSE' && (
              <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2">
                <label htmlFor="office-exp-category" className="sm:col-span-4 font-medium text-slate-700">
                  Expense Category
                </label>
                <select
                  id="office-exp-category"
                  aria-label="Expense Category"
                  value={expForm.category}
                  onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
                  className="sm:col-span-8 px-3 py-2 border border-slate-200 rounded-md bg-white"
                >
                  {OFFICE_EXPENSE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {isTransferVoucher && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2">
                  <label htmlFor="office-trf-mode" className="sm:col-span-4 font-medium text-slate-700">
                    Transfer Type
                  </label>
                  <select
                    id="office-trf-mode"
                    aria-label="Transfer Type"
                    value={expForm.transferMode}
                    onChange={(e) =>
                      setExpForm({
                        ...expForm,
                        transferMode: e.target.value as typeof expForm.transferMode,
                        targetBranchId: expForm.targetBranchId || destinationBranches[0]?.id || 0,
                      })
                    }
                    className="sm:col-span-8 px-3 py-2 border border-emerald-500 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  >
                    <option value="BANK_TO_CASH">Bank to Cash</option>
                    <option value="CASH_TO_BANK">Cash to Bank</option>
                    <option value="TRANSFER_TO_BRANCH">Transfer to Branch</option>
                  </select>
                </div>

                {expForm.transferMode === 'TRANSFER_TO_BRANCH' && (
                  <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2">
                    <label htmlFor="office-target-branch" className="sm:col-span-4 font-medium text-slate-700">
                      Transfer to Branch
                    </label>
                    <select
                      id="office-target-branch"
                      aria-label="Transfer to Branch"
                      value={expForm.targetBranchId || destinationBranches[0]?.id || ''}
                      onChange={(e) =>
                        setExpForm({ ...expForm, targetBranchId: Number(e.target.value) })
                      }
                      className="sm:col-span-8 px-3 py-2 border border-emerald-500 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    >
                      {destinationBranches.length === 0 ? (
                        <option value="">No other branches available</option>
                      ) : (
                        destinationBranches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.branchName.toUpperCase()}
                            {isHqBranch(b) ? ' (HQ BRANCH)' : ''}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2">
                  <label htmlFor="office-deduct-from" className="sm:col-span-4 font-medium text-slate-700">
                    Deduct from
                  </label>
                  <select
                    id="office-deduct-from"
                    aria-label="Deduct from"
                    disabled
                    value={expForm.transferMode === 'CASH_TO_BANK' ? 'CASH' : 'BANK'}
                    className="sm:col-span-8 px-3 py-2 border border-slate-200 rounded-md bg-slate-50 text-slate-700"
                  >
                    <option value="BANK">Bank</option>
                    <option value="CASH">Cash</option>
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2">
                  <span className="sm:col-span-4 font-medium text-slate-700">Credit to</span>
                  <div className="sm:col-span-8 px-3 py-2 border border-slate-200 rounded-md bg-slate-50 text-slate-700 font-medium">
                    {expForm.transferMode === 'BANK_TO_CASH'
                      ? 'Cash (Balance Cash increases)'
                      : expForm.transferMode === 'CASH_TO_BANK'
                        ? 'Bank (Balance Benki increases)'
                        : (() => {
                            const tgt = destinationBranches.find(
                              (b) => b.id === (expForm.targetBranchId || destinationBranches[0]?.id),
                            );
                            return tgt
                              ? `${tgt.branchName.toUpperCase()} Bank Account (Direct)`
                              : 'Destination Branch Bank Account (Direct)';
                          })()}
                  </div>
                </div>
              </>
            )}

            {!isTransferVoucher && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2">
                  <label htmlFor="office-account" className="sm:col-span-4 font-medium text-slate-700">
                    Deduct / Credit Account
                  </label>
                  <select
                    id="office-account"
                    aria-label="Cash or Bank Account"
                    value={expForm.cashAccountId || branchAccounts[0]?.id || ''}
                    onChange={(e) => setExpForm({ ...expForm, cashAccountId: Number(e.target.value) })}
                    className="sm:col-span-8 px-3 py-2 border border-slate-200 rounded-md bg-white"
                  >
                    {branchAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.accountName} ({formatMoney(a.balance, a.currency)})
                      </option>
                    ))}
                  </select>
                </div>

                {expForm.transactionType !== 'OFFICE_EXPENSE' && (
                  <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2">
                    <label htmlFor="office-cat-input" className="sm:col-span-4 font-medium text-slate-700">
                      Category
                    </label>
                    <input
                      id="office-cat-input"
                      required
                      placeholder="Category"
                      value={expForm.category}
                      onChange={(e) => setExpForm({ ...expForm, category: e.target.value })}
                      className="sm:col-span-8 px-3 py-2 border border-slate-200 rounded-md"
                    />
                  </div>
                )}
              </>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2">
              <label htmlFor="office-amount" className="sm:col-span-4 font-medium text-slate-700">
                Amount
              </label>
              <input
                id="office-amount"
                required
                type="number"
                step="0.01"
                min="0.01"
                placeholder="0"
                value={expForm.amount}
                onChange={(e) => setExpForm({ ...expForm, amount: e.target.value })}
                className="sm:col-span-8 px-3 py-2 border border-slate-200 rounded-md font-mono"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 items-center gap-2">
              <label htmlFor="office-desc" className="sm:col-span-4 font-medium text-slate-700">
                {isTransferVoucher ? 'Reference / Note' : 'Description'}
              </label>
              <input
                id="office-desc"
                required={!isTransferVoucher}
                placeholder={isTransferVoucher ? 'Optional transfer note or reference...' : 'Voucher description...'}
                value={expForm.description}
                onChange={(e) => setExpForm({ ...expForm, description: e.target.value })}
                className="sm:col-span-8 px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>

            <TransactionDateField
              label="Voucher Date (EAT)"
              eatToday={todayIso}
              userRole={currentUser.role}
              value={expForm.transactionDate || todayIso}
              onChange={(nextDate) => setExpForm((prev) => ({ ...prev, transactionDate: nextDate }))}
              reason={expForm.backdateReason}
              onReasonChange={(nextReason) => setExpForm((prev) => ({ ...prev, backdateReason: nextReason }))}
            />

            <div className="border border-dashed border-slate-300 rounded-md p-3 bg-slate-50/70 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="office-receipt-upload"
                  className="font-medium text-slate-700 flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5 text-slate-500" />
                  <span>Upload Receipt (Image or PDF, max 2MB)</span>
                </label>
                <label
                  htmlFor="office-receipt-upload"
                  className="px-2.5 py-1 bg-white border border-slate-300 rounded text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  Choose File
                </label>
                <input
                  id="office-receipt-upload"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
                  onChange={handleReceiptFileChange}
                  className="sr-only"
                />
              </div>
              {expForm.receiptDataUrl ? (
                <div className="flex items-center justify-between gap-3 bg-white border border-slate-200 rounded p-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {expForm.receiptMime.startsWith('image/') ? (
                      <img
                        src={expForm.receiptDataUrl}
                        alt={expForm.receiptName || 'Receipt preview'}
                        className="w-10 h-10 object-cover rounded border border-slate-200 shrink-0"
                      />
                    ) : (
                      <FileText className="w-8 h-8 text-sky-600 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800 truncate">{expForm.receiptName}</p>
                      <p className="text-[10px] text-slate-500 uppercase">{expForm.receiptMime}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setExpForm((prev) => ({
                        ...prev,
                        receiptName: '',
                        receiptMime: '',
                        receiptDataUrl: '',
                      }))
                    }
                    className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                    aria-label="Remove uploaded receipt"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  {isTransferVoucher
                    ? 'Attach bank deposit slip or transfer receipt (risiti).'
                    : 'Attach payment slip, bank deposit receipt, or expense voucher scan.'}
                </p>
              )}
            </div>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            {isTransferVoucher ? 'Post Transfer' : 'Post Office Transaction'}
          </button>
        </form>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Recent Expenses &amp; Transfers</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Ref #</th>
                <th className="py-2.5 px-4">Type</th>
                <th className="py-2.5 px-4">Date</th>
                <th className="py-2.5 px-4">Details</th>
                <th className="py-2.5 px-4">Receipt</th>
                <th className="py-2.5 px-4 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.transfers.map((t) => (
                <tr key={`t-${t.id}`}>
                  <td className="py-2.5 px-4 font-mono font-medium text-slate-900">{t.transferNumber}</td>
                  <td className="py-2.5 px-4 text-slate-700">{t.transferType.replace('_', ' ')}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-600">{t.transferDate}</td>
                  <td className="py-2.5 px-4 text-slate-600">{t.notes || t.reference}</td>
                  <td className="py-2.5 px-4">
                    {t.receiptDataUrl ? (
                      <button
                        type="button"
                        onClick={() =>
                          setViewingReceipt({
                            voucherNumber: t.transferNumber,
                            name: t.receiptName || 'Transfer Receipt',
                            mime: t.receiptMime || 'image/png',
                            dataUrl: t.receiptDataUrl!,
                          })
                        }
                        className="inline-flex items-center gap-1 text-sky-700 hover:underline font-medium cursor-pointer"
                      >
                        <Paperclip className="w-3 h-3" />
                        <span>View</span>
                      </button>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium">
                    {formatMoney(t.amount)}
                  </td>
                </tr>
              ))}
              {data.expenses.map((ex) => {
                const isInc = ex.category.toLowerCase().includes('income');
                return (
                  <tr key={`e-${ex.id}`}>
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900">{ex.voucherNumber}</td>
                    <td className="py-2.5 px-4 text-slate-700">{ex.category}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600">{ex.expenseDate}</td>
                    <td className="py-2.5 px-4 text-slate-600">{ex.description}</td>
                    <td className="py-2.5 px-4">
                      {ex.receiptDataUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            setViewingReceipt({
                              voucherNumber: ex.voucherNumber,
                              name: ex.receiptName || 'Receipt',
                              mime: ex.receiptMime || 'image/png',
                              dataUrl: ex.receiptDataUrl!,
                            })
                          }
                          className="inline-flex items-center gap-1 text-sky-700 hover:underline font-medium cursor-pointer"
                        >
                          <Paperclip className="w-3 h-3" />
                          <span>View</span>
                        </button>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className={`py-2.5 px-4 text-right font-mono tabular-nums font-medium ${isInc ? 'text-emerald-700' : 'text-red-700'}`}>
                      {isInc ? '+' : '-'}{formatMoney(ex.amount)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {viewingReceipt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Receipt Preview"
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-lg border border-slate-200 max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-mono text-slate-500">{viewingReceipt.voucherNumber}</p>
                <p className="text-sm font-semibold text-slate-900 truncate">{viewingReceipt.name}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={viewingReceipt.dataUrl}
                  download={viewingReceipt.name}
                  className="px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-800 rounded hover:bg-slate-200 inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
                <button
                  type="button"
                  onClick={() => setViewingReceipt(null)}
                  className="p-1.5 text-slate-500 hover:bg-slate-100 rounded cursor-pointer"
                  aria-label="Close receipt preview"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 overflow-auto flex-1 flex items-center justify-center bg-slate-50">
              {viewingReceipt.mime === 'application/pdf' ? (
                <iframe
                  title={viewingReceipt.name}
                  src={viewingReceipt.dataUrl}
                  className="w-full h-[60vh] border border-slate-200 rounded bg-white"
                />
              ) : (
                <img
                  src={viewingReceipt.dataUrl}
                  alt={viewingReceipt.name}
                  className="max-w-full max-h-[65vh] object-contain rounded border border-slate-200 bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 2. TREASURY RECONCILIATION & DOUBLE-ENTRY TRIAL BALANCE (Missing Panel #3)
 * ============================================================================ */
export function ReconciliationPanel({ data }: PanelCommonProps) {
  const [selectedAcctId, setSelectedAcctId] = useState<number>(data.cashAccounts[0]?.id ?? 0);
  const [physicalCount, setPhysicalCount] = useState('');

  const activeAcct = data.cashAccounts.find((a) => a.id === (selectedAcctId || data.cashAccounts[0]?.id));
  const variance =
    activeAcct && physicalCount !== ''
      ? Number(physicalCount) - Number(activeAcct.balance)
      : null;

  const tb = verifyTrialBalance(
    data.journalLines.map((jl) => ({
      debit: Number(jl.debit),
      credit: Number(jl.credit),
    })),
  );

  // Aggregate Trial Balance by Account Code
  const accountRollup = new Map<
    string,
    { code: string; name: string; category: string; debit: number; credit: number }
  >();
  for (const jl of data.journalLines) {
    const cur = accountRollup.get(jl.accountCode) ?? {
      code: jl.accountCode,
      name: jl.accountName,
      category: jl.accountCategory,
      debit: 0,
      credit: 0,
    };
    cur.debit += Number(jl.debit);
    cur.credit += Number(jl.credit);
    accountRollup.set(jl.accountCode, cur);
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">Double-Entry Controls &amp; Teller Cash Check</p>
        <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
          Treasury Reconciliation &amp; Trial Balance
        </h1>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">Daily Teller Cash Reconciliation</h2>
          <select
            value={activeAcct?.id ?? ''}
            onChange={(e) => {
              setSelectedAcctId(Number(e.target.value));
              setPhysicalCount('');
            }}
            className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
          >
            {data.cashAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.accountCode} — {a.accountName}
              </option>
            ))}
          </select>

          {activeAcct && (
            <div className="space-y-3">
              <div className="flex justify-between py-2 border-b border-slate-100">
                <span className="text-slate-600">System Ledger Balance</span>
                <span className="font-mono font-semibold text-slate-900">
                  {formatMoney(activeAcct.balance, activeAcct.currency)}
                </span>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1" htmlFor="phys-count">
                  Physical Cash / Bank Statement Closing Balance
                </label>
                <input
                  id="phys-count"
                  type="number"
                  step="0.01"
                  value={physicalCount}
                  onChange={(e) => setPhysicalCount(e.target.value)}
                  placeholder="Enter verified closing amount..."
                  className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
                />
              </div>
              {variance !== null && (
                <div
                  className={`p-3 rounded-md border font-mono ${
                    Math.abs(variance) < 0.01
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-200 text-amber-800'
                  }`}
                >
                  {Math.abs(variance) < 0.01
                    ? 'RECONCILED: Zero variance between physical count and ledger.'
                    : `VARIANCE DETECTED: ${formatMoney(variance, activeAcct.currency)}`}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Double-Entry Trial Balance</h2>
            <span
              className={`text-xs font-mono font-semibold ${
                tb.balanced ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {tb.balanced ? 'BALANCED' : 'OUT OF BALANCE'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Account Code</th>
                  <th className="py-2.5 px-4">Account Name</th>
                  <th className="py-2.5 px-4">Category</th>
                  <th className="py-2.5 px-4 text-right">Debit</th>
                  <th className="py-2.5 px-4 text-right">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {Array.from(accountRollup.values()).map((row) => (
                  <tr key={row.code}>
                    <td className="py-2.5 px-4 font-mono text-slate-900">{row.code}</td>
                    <td className="py-2.5 px-4 text-slate-800">{row.name}</td>
                    <td className="py-2.5 px-4 text-slate-500">{row.category}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatMoney(row.debit)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {formatMoney(row.credit)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-semibold border-t border-slate-200">
                  <td className="py-2.5 px-4" colSpan={3}>
                    Trial Balance Totals
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    {formatMoney(tb.totalDebits)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                    {formatMoney(tb.totalCredits)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">General Ledger Journal Entries</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Entry #</th>
                <th className="py-2.5 px-4">Date</th>
                <th className="py-2.5 px-4">Source</th>
                <th className="py-2.5 px-4">Memo</th>
                <th className="py-2.5 px-4">Posted By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.journalEntries.map((je) => (
                <tr key={je.id}>
                  <td className="py-2.5 px-4 font-mono font-medium text-slate-900">{je.entryNumber}</td>
                  <td className="py-2.5 px-4 font-mono text-slate-600">{je.entryDate}</td>
                  <td className="py-2.5 px-4 text-slate-700">{je.sourceType}</td>
                  <td className="py-2.5 px-4 text-slate-600">{je.memo}</td>
                  <td className="py-2.5 px-4 text-slate-600">{je.createdByName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 3. OFFICE REPORTS (All 14 Screenshot Reports + Branch & Date Filters + CSV/Print)
 * ============================================================================ */
const OFFICE_REPORT_LIST: Array<{ id: OfficeReportId; label: string }> = [
  { id: 'transaction-statement', label: 'Transaction Statement' },
  { id: 'loan-collection-statement', label: 'Loan Collection Statement' },
  { id: 'bank-transfer-expenses', label: 'Bank Transfer Expenses' },
  { id: 'money-transfer-statement', label: 'Money Transfer Statement' },
  { id: 'loans-issued', label: 'Loans Issued' },
  { id: 'loans-report', label: 'Loans Report' },
  { id: 'hazina-loans-report', label: 'Hazina Loans Report' },
  { id: 'expired-loans', label: 'Expired Loans' },
  { id: 'completed-customer', label: 'Completed Customer' },
  { id: 'loans-owed', label: 'Loans Owed' },
  { id: 'repayment-schedule', label: 'Repayment Schedule' },
  { id: 'expenses-statement', label: 'Expenses Statement' },
  { id: 'bank-charges-statement', label: 'Bank Charges Statement' },
  { id: 'financial-statement', label: 'Financial Statement' },
];

export function ReportsPanel({
  data,
  companies,
  branches,
  currentUser,
  selectedCompanyId,
  selectedReport = 'loans-report',
  apiCall,
  onSelectReport,
  onInspectLoan,
}: PanelCommonProps & {
  selectedReport?: OfficeReportId;
  onSelectReport?: (reportId: OfficeReportId) => void;
  onInspectLoan?: (loanId: number) => void;
}) {
  const [reportId, setReportId] = useState<OfficeReportId>(selectedReport);
  const [branchFilter, setBranchFilter] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState('2026-01-01');
  const [dateTo, setDateTo] = useState('2026-12-31');
  const managedCompanyId = selectedCompanyId === 'ALL' ? companies[0]?.id : selectedCompanyId;
  const managedCompany = companies.find((c) => c.id === managedCompanyId);
  const [targetMonth, setTargetMonth] = useState(
    managedCompany?.activeOwedMonth && /^\d{4}-\d{2}$/.test(managedCompany.activeOwedMonth)
      ? managedCompany.activeOwedMonth
      : '2026-12',
  );
  const [monthEndDayDraft, setMonthEndDayDraft] = useState<string>(
    String(managedCompany?.owedMonthEndDay ?? 31),
  );
  const [periodFeedback, setPeriodFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [periodBusy, setPeriodBusy] = useState(false);
  const [selectedLoanIds, setSelectedLoanIds] = useState<number[]>([]);
  const canRecoverLoan =
    isCompanyOwnerOrAdminRole(currentUser.role) ||
    isRootMandateRole(currentUser.role) ||
    isPlatformAdminRole(currentUser.role);
  const [recoverTarget, setRecoverTarget] = useState<{ id: number; loanNumber: string; principal: string; currency: string } | null>(null);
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
        msg: `Loan ${res.loanNumber} moved to Data Recovery (refunded ${formatMoney(res.totalRefunded, recoverTarget.currency)}). Loan Officer can now re-enter the corrected loan.`,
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

  useEffect(() => {
    setReportId(selectedReport);
  }, [selectedReport]);

  useEffect(() => {
    if (managedCompany?.activeOwedMonth && /^\d{4}-\d{2}$/.test(managedCompany.activeOwedMonth)) {
      setTargetMonth(managedCompany.activeOwedMonth);
    }
    if (managedCompany?.owedMonthEndDay) {
      setMonthEndDayDraft(String(managedCompany.owedMonthEndDay));
    }
  }, [managedCompany?.id, managedCompany?.activeOwedMonth, managedCompany?.owedMonthEndDay]);

  const canManageOwedPeriod =
    currentUser.role !== 'Loan Officer' &&
    currentUser.role !== 'Cashier' &&
    currentUser.role !== 'Auditor';

  const closedMonthsList: string[] = (() => {
    try {
      const parsed = JSON.parse(managedCompany?.closedOwedMonths || '[]');
      return Array.isArray(parsed) ? parsed.filter((m): m is string => typeof m === 'string') : [];
    } catch {
      return [];
    }
  })();

  function toggleSelectLoan(id: number) {
    setSelectedLoanIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function handleOwedPeriodAction(
    action: 'CLOSE_AND_NEXT' | 'SET_MONTH' | 'REOPEN_MONTH' | 'SAVE_SETTINGS',
    monthOverride?: string,
  ) {
    if (!managedCompany) return;
    setPeriodBusy(true);
    setPeriodFeedback(null);
    try {
      const res = (await apiCall(`/api/companies/${managedCompany.id}/owed-period`, 'PATCH', {
        action,
        targetMonth: monthOverride || targetMonth,
        owedMonthEndDay: Number(monthEndDayDraft) || 31,
      })) as { company?: Company };
      if (res?.company?.activeOwedMonth) {
        setTargetMonth(res.company.activeOwedMonth);
      }
      setPeriodFeedback({
        type: 'ok',
        msg:
          action === 'CLOSE_AND_NEXT'
            ? `Month closed and new Loans Owed period (${res?.company?.activeOwedMonth}) opened.`
            : action === 'REOPEN_MONTH'
              ? `Period ${monthOverride || targetMonth} reopened.`
              : `Loans Owed period settings saved.`,
      });
    } catch (err) {
      setPeriodFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to update Loans Owed period.',
      });
    } finally {
      setPeriodBusy(false);
    }
  }

  function changeReport(id: OfficeReportId) {
    setReportId(id);
    onSelectReport?.(id);
  }

  const scopedBranches =
    selectedCompanyId === 'ALL'
      ? branches
      : branches.filter((b) => b.companyId === selectedCompanyId);

  const matchBranch = (branchId: number | null | undefined) =>
    branchFilter === 'ALL' || branchId === Number(branchFilter);

  const matchDate = (d: string) => d >= dateFrom && d <= dateTo;

  const activeCompanyObj =
    selectedCompanyId === 'ALL'
      ? companies.length === 1
        ? companies[0]
        : null
      : companies.find((c) => c.id === selectedCompanyId) ?? companies[0] ?? null;

  const activeBranchObj =
    branchFilter === 'ALL'
      ? null
      : branches.find((b) => b.id === Number(branchFilter)) ?? null;

  const activeReportMeta =
    OFFICE_REPORT_LIST.find((r) => r.id === reportId) ?? OFFICE_REPORT_LIST[0];

  const finSummary = buildFinancialStatementSummary({
    loans: data.loans.filter((l) => matchBranch(l.branchId)),
    repayments: data.repayments.filter((r) => matchBranch(r.branchId)),
    expenses: data.expenses.filter((e) => matchBranch(e.branchId) && matchDate(e.expenseDate)),
    cashAccounts: data.cashAccounts.filter(
      (a) => branchFilter === 'ALL' || a.branchId === Number(branchFilter) || a.branchId === null,
    ),
  });

  function buildReport(): { headers: string[]; rows: Array<Array<string | number>> } {
    const today = data.eatToday || getEatTodayIso();
    switch (reportId) {
      case 'transaction-statement': {
        const txns: Array<[string, string, string, string, string, string]> = [];
        for (const d of data.disbursements.filter((x) => matchBranch(x.branchId) && matchDate(x.disbursedDate))) {
          const br = branches.find((b) => b.id === d.branchId);
          txns.push([d.disbursedDate, d.transactionNumber, 'DISBURSEMENT', br?.branchName ?? '—', d.method, `-${d.amount}`]);
        }
        for (const r of data.repayments.filter((x) => matchBranch(x.branchId) && matchDate(x.paymentDate))) {
          const br = branches.find((b) => b.id === r.branchId);
          txns.push([r.paymentDate, r.receiptNumber, r.isReversed ? 'REVERSAL' : 'REPAYMENT', br?.branchName ?? '—', r.method, r.isReversed ? `-${r.amount}` : `+${r.amount}`]);
        }
        for (const ex of data.expenses.filter((x) => matchBranch(x.branchId) && matchDate(x.expenseDate))) {
          const br = branches.find((b) => b.id === ex.branchId);
          const isInc = ex.category.toLowerCase().includes('income');
          txns.push([ex.expenseDate, ex.voucherNumber, ex.category, br?.branchName ?? '—', ex.description, `${isInc ? '+' : '-'}${ex.amount}`]);
        }
        for (const tr of data.transfers.filter((x) => (matchBranch(x.fromBranchId) || matchBranch(x.toBranchId)) && matchDate(x.transferDate))) {
          txns.push([tr.transferDate, tr.transferNumber, tr.transferType, 'Treasury', tr.reference, tr.amount]);
        }
        txns.sort((a, b) => b[0].localeCompare(a[0]));
        return {
          headers: ['Date', 'Ref #', 'Type', 'Branch', 'Details / Method', 'Amount'],
          rows: txns,
        };
      }
      case 'loan-collection-statement':
        return {
          headers: ['Receipt #', 'Date', 'Loan #', 'Borrower', 'Branch', 'Principal', 'Interest', 'Total Paid', 'Status', 'Collected By'],
          rows: data.repayments
            .filter((r) => matchBranch(r.branchId) && matchDate(r.paymentDate))
            .map((r) => {
              const ln = data.loans.find((l) => l.id === r.loanId);
              const cust = data.customers.find((c) => c.id === ln?.customerId);
              const br = branches.find((b) => b.id === r.branchId);
              return [
                r.receiptNumber,
                r.paymentDate,
                ln?.loanNumber ?? `#${r.loanId}`,
                cust ? `${cust.firstName} ${cust.lastName}` : '—',
                br?.branchName ?? '—',
                r.principalAllocated,
                r.interestAllocated,
                r.amount,
                r.isReversed ? 'REVERSED' : 'COLLECTED',
                r.receivedByName || '—',
              ];
            }),
        };
      case 'bank-transfer-expenses':
        return {
          headers: ['Voucher #', 'Date', 'Branch', 'Category', 'Description', 'Amount', 'Recorded By'],
          rows: data.expenses
            .filter(
              (e) =>
                matchBranch(e.branchId) &&
                matchDate(e.expenseDate) &&
                e.category.toLowerCase().includes('transfer'),
            )
            .map((e) => {
              const br = branches.find((b) => b.id === e.branchId);
              return [
                e.voucherNumber,
                e.expenseDate,
                br?.branchName ?? '—',
                e.category,
                e.description,
                e.amount,
                e.recordedByName,
              ];
            }),
        };
      case 'money-transfer-statement':
        return {
          headers: ['Transfer #', 'Date', 'Type', 'From Account', 'To Account', 'Reference', 'Amount', 'Authorized By'],
          rows: data.transfers
            .filter((t) => (matchBranch(t.fromBranchId) || matchBranch(t.toBranchId)) && matchDate(t.transferDate))
            .map((t) => {
              const fromAcc = data.cashAccounts.find((a) => a.id === t.fromAccountId);
              const toAcc = data.cashAccounts.find((a) => a.id === t.toAccountId);
              return [
                t.transferNumber,
                t.transferDate,
                t.transferType.replace('_', ' '),
                fromAcc?.accountName ?? `#${t.fromAccountId}`,
                toAcc?.accountName ?? `#${t.toAccountId}`,
                t.reference,
                t.amount,
                t.authorizedByName,
              ];
            }),
        };
      case 'loans-issued':
        return {
          headers: ['Disb #', 'Date', 'Loan #', 'Borrower', 'Branch', 'Method', 'Amount', 'Cashier'],
          rows: data.disbursements
            .filter((d) => matchBranch(d.branchId) && matchDate(d.disbursedDate))
            .map((d) => {
              const ln = data.loans.find((l) => l.id === d.loanId);
              const cust = data.customers.find((c) => c.id === ln?.customerId);
              const br = branches.find((b) => b.id === d.branchId);
              return [
                d.transactionNumber,
                d.disbursedDate,
                ln?.loanNumber ?? `#${d.loanId}`,
                cust ? `${cust.firstName} ${cust.lastName}` : '—',
                br?.branchName ?? '—',
                d.method,
                d.amount,
                d.disbursedByName,
              ];
            }),
        };
      case 'hazina-loans-report': {
        const rows = data.loans
          .filter((l) => {
            if (!matchBranch(l.branchId) || !matchDate(l.disbursedDate)) return false;
            const prod = data.products.find((p) => p.id === l.productId);
            return (
              prod?.productName.toLowerCase().includes('hazina') ||
              prod?.productName.toLowerCase().includes('treasury') ||
              l.interestMethod === 'REDUCING_BALANCE'
            );
          })
          .map((l) => {
            const cust = data.customers.find((c) => c.id === l.customerId);
            const prod = data.products.find((p) => p.id === l.productId);
            const br = branches.find((b) => b.id === l.branchId);
            return [
              l.loanNumber,
              cust ? `${cust.firstName} ${cust.lastName}` : '—',
              prod?.productName ?? 'Hazina Product',
              br?.branchName ?? '—',
              l.principal,
              l.outstandingBalance,
              l.status,
            ];
          });
        return {
          headers: ['Loan #', 'Borrower', 'Product', 'Branch', 'Principal', 'Outstanding', 'Status'],
          rows,
        };
      }
      case 'expired-loans':
        return {
          headers: ['Loan #', 'Borrower', 'Phone', 'Branch', 'Maturity Date', 'Outstanding', 'Status'],
          rows: data.loans
            .filter((l) => matchBranch(l.branchId) && isLoanExpired(l, today))
            .map((l) => {
              const cust = data.customers.find((c) => c.id === l.customerId);
              const br = branches.find((b) => b.id === l.branchId);
              return [
                l.loanNumber,
                cust ? `${cust.firstName} ${cust.lastName}` : '—',
                cust?.phone ?? '—',
                br?.branchName ?? '—',
                l.maturityDate,
                l.outstandingBalance,
                l.status,
              ];
            }),
        };
      case 'completed-customer':
        return {
          headers: ['Customer ID', 'Customer Name', 'National ID', 'Loan #', 'Principal', 'Total Paid', 'Status'],
          rows: data.loans
            .filter(
              (l) =>
                matchBranch(l.branchId) &&
                (l.status === 'CLOSED' || l.status === 'PAID_OFF'),
            )
            .map((l) => {
              const cust = data.customers.find((c) => c.id === l.customerId);
              const paid = Number(l.principalPaid) + Number(l.interestPaid);
              return [
                cust?.customerNumber ?? '—',
                cust ? `${cust.firstName} ${cust.lastName}` : '—',
                cust?.nationalId ?? '—',
                l.loanNumber,
                l.principal,
                paid.toFixed(2),
                l.status,
              ];
            }),
        };
      case 'loans-owed':
        return {
          headers: ['Loan #', 'Borrower', 'Branch', 'Total Payable', 'Paid', 'Balance Owed', 'Maturity', 'Status'],
          rows: data.loans
            .filter(
              (l) =>
                matchBranch(l.branchId) &&
                Number(l.outstandingBalance) > 0.01 &&
                l.status !== 'CLOSED',
            )
            .map((l) => {
              const cust = data.customers.find((c) => c.id === l.customerId);
              const br = branches.find((b) => b.id === l.branchId);
              const paid = Number(l.principalPaid) + Number(l.interestPaid);
              return [
                l.loanNumber,
                cust ? `${cust.firstName} ${cust.lastName}` : '—',
                br?.branchName ?? '—',
                l.totalPayable,
                paid.toFixed(2),
                l.outstandingBalance,
                l.maturityDate,
                l.status,
              ];
            }),
        };
      case 'repayment-schedule':
        return {
          headers: ['Loan #', 'Borrower', 'Inst #', 'Due Date', 'Principal Due', 'Interest Due', 'Total Due', 'Status'],
          rows: data.schedules
            .filter((s) => {
              const ln = data.loans.find((l) => l.id === s.loanId);
              return (ln ? matchBranch(ln.branchId) : true) && matchDate(s.dueDate);
            })
            .slice(0, 120)
            .map((s) => {
              const ln = data.loans.find((l) => l.id === s.loanId);
              const cust = data.customers.find((c) => c.id === ln?.customerId);
              return [
                ln?.loanNumber ?? `#${s.loanId}`,
                cust ? `${cust.firstName} ${cust.lastName}` : '—',
                s.installmentNumber,
                s.dueDate,
                s.principalDue,
                s.interestDue,
                s.totalDue,
                s.status,
              ];
            }),
        };
      case 'expenses-statement':
        return {
          headers: ['Voucher #', 'Date', 'Branch', 'Category', 'Description', 'Amount', 'Officer'],
          rows: data.expenses
            .filter(
              (e) =>
                matchBranch(e.branchId) &&
                matchDate(e.expenseDate) &&
                !e.category.toLowerCase().includes('income'),
            )
            .map((e) => {
              const br = branches.find((b) => b.id === e.branchId);
              return [
                e.voucherNumber,
                e.expenseDate,
                br?.branchName ?? '—',
                e.category,
                e.description,
                e.amount,
                e.recordedByName,
              ];
            }),
        };
      case 'bank-charges-statement':
        return {
          headers: ['Voucher #', 'Date', 'Branch', 'Category', 'Description', 'Charge Amount', 'Officer'],
          rows: data.expenses
            .filter(
              (e) =>
                matchBranch(e.branchId) &&
                matchDate(e.expenseDate) &&
                e.category.toLowerCase().includes('bank charge'),
            )
            .map((e) => {
              const br = branches.find((b) => b.id === e.branchId);
              return [
                e.voucherNumber,
                e.expenseDate,
                br?.branchName ?? '—',
                e.category,
                e.description,
                e.amount,
                e.recordedByName,
              ];
            }),
        };
      case 'financial-statement':
        return {
          headers: ['Statement Line Item', 'Classification', 'Amount'],
          rows: [
            ['Interest Earned on Loans', 'Revenue', finSummary.interestIncome.toFixed(2)],
            ['Loan Processing & Fee Income', 'Revenue', finSummary.feeIncome.toFixed(2)],
            ['Other Office Commission Income', 'Revenue', finSummary.otherOperatingIncome.toFixed(2)],
            ['Total Operating Revenue', 'Revenue Subtotal', finSummary.totalRevenue.toFixed(2)],
            ['Branch Operating Expenses', 'Expense', finSummary.operatingExpenses.toFixed(2)],
            ['Bank Charges', 'Expense', finSummary.bankCharges.toFixed(2)],
            ['Bank Transfer Expenses', 'Expense', finSummary.bankTransferExpenses.toFixed(2)],
            ['Total Operating Expenses', 'Expense Subtotal', finSummary.totalExpenses.toFixed(2)],
            ['Net Operating Income (P&L)', 'Net Surplus / (Deficit)', finSummary.netOperatingIncome.toFixed(2)],
            ['Cash & Bank Balances', 'Asset', finSummary.totalCashAndBank.toFixed(2)],
            ['Loans Receivable (Principal)', 'Asset', finSummary.loansReceivable.toFixed(2)],
            ['Total Assets', 'Balance Sheet Total', finSummary.totalAssets.toFixed(2)],
          ],
        };
      case 'loans-report':
      default:
        return {
          headers: ['Loan #', 'Borrower', 'Branch', 'Disbursed', 'Principal', 'Total Payable', 'Outstanding', 'Status'],
          rows: data.loans
            .filter((l) => matchBranch(l.branchId) && matchDate(l.disbursedDate))
            .map((l) => {
              const cust = data.customers.find((c) => c.id === l.customerId);
              const br = branches.find((b) => b.id === l.branchId);
              return [
                l.loanNumber,
                cust ? `${cust.firstName} ${cust.lastName}` : '—',
                br?.branchName ?? '—',
                l.disbursedDate,
                l.principal,
                l.totalPayable,
                l.outstandingBalance,
                l.status,
              ];
            }),
        };
    }
  }

  const issuedLoans = data.loans
    .filter((l) => matchBranch(l.branchId) && matchDate(l.disbursedDate))
    .slice()
    .sort((a, b) => a.disbursedDate.localeCompare(b.disbursedDate) || a.id - b.id);

  const standardLoansReport = data.loans
    .filter((l) => matchBranch(l.branchId) && matchDate(l.disbursedDate))
    .slice()
    .sort((a, b) => {
      const ca = data.customers.find((c) => c.id === a.customerId);
      const cb = data.customers.find((c) => c.id === b.customerId);
      const na = ca ? `${ca.firstName} ${ca.lastName}` : '';
      const nb = cb ? `${cb.firstName} ${cb.lastName}` : '';
      return na.localeCompare(nb);
    });

  const owedMatrix = buildMonthlyOwedMatrix({
    startMonthYm: targetMonth,
    monthCount: 7,
    loans: data.loans.filter((l) => matchBranch(l.branchId)),
    customers: data.customers,
    schedules: data.schedules,
    repayments: data.repayments,
  });

  const activeOwedPeriodYm =
    managedCompany?.activeOwedMonth && /^\d{4}-\d{2}$/.test(managedCompany.activeOwedMonth)
      ? managedCompany.activeOwedMonth
      : targetMonth;

  // All periods sorted strictly newest-first so newly opened period (e.g. JAN-2027) sits ABOVE closed (DEC-2026)
  const orderedOwedPeriods: Array<{ ym: string; status: 'OPEN' | 'CLOSED' }> = (() => {
    const map = new Map<string, 'OPEN' | 'CLOSED'>();
    for (const cm of closedMonthsList) {
      if (/^\d{4}-\d{2}$/.test(cm)) map.set(cm, 'CLOSED');
    }
    if (/^\d{4}-\d{2}$/.test(activeOwedPeriodYm)) {
      map.set(activeOwedPeriodYm, 'OPEN');
    }
    return Array.from(map.entries())
      .map(([ym, status]) => ({ ym, status }))
      .sort((a, b) => b.ym.localeCompare(a.ym));
  })();

  const report = buildReport();

  function handleExportCsv() {
    if (reportId === 'loans-issued') {
      downloadCsv(
        `monthly-loans-issued-${dateFrom}-to-${dateTo}.csv`,
        [
          'S/N',
          'Date',
          'Name',
          'Check No.',
          'Mobile No.',
          'Work Station',
          'Loan ID',
          'Rate Type',
          'Starting Month',
          'Loaned Amount (Principal)',
          'Period',
          'Interest Rate %',
          'Interest Amount',
          'Total Amount (P+I)',
          'Monthly Installment',
        ],
        issuedLoans.map((l, idx) => {
          const cust = data.customers.find((c) => c.id === l.customerId);
          const firstSched = data.schedules
            .filter((s) => s.loanId === l.id)
            .sort((a, b) => a.installmentNumber - b.installmentNumber)[0];
          const monthlyInst = firstSched
            ? Number(firstSched.totalDue)
            : roundMoney(Number(l.totalPayable || 0) / Math.max(1, l.termCount || 1));
          const fullName = cust
            ? [cust.firstName, cust.middleName, cust.lastName].filter(Boolean).join(' ')
            : '—';
          return [
            idx + 1,
            formatDdMmYyyy(l.disbursedDate),
            fullName,
            cust?.nationalId || cust?.customerNumber || '—',
            cust?.phone || '—',
            cust?.employerInfo || cust?.occupation || '—',
            l.loanNumber,
            l.interestMethod === 'FLAT' ? 'Flat' : 'Reducing',
            formatMonthLabel(firstSched?.dueDate || l.disbursedDate, 'title-slash'),
            l.principal,
            l.termCount,
            `${Number(l.interestRate)} %`,
            l.interestTotal,
            l.totalPayable,
            monthlyInst.toFixed(2),
          ];
        }),
      );
      return;
    }

    if (reportId === 'loans-report') {
      downloadCsv(
        `loan-report-${dateFrom}-to-${dateTo}.csv`,
        [
          'S/N',
          'Name',
          'Check No.',
          'Mobile No.',
          'Loan Type',
          'Loan Amount',
          'Interest Amount',
          'Total',
          'Paid Amount',
          'Balance',
        ],
        standardLoansReport.map((l, idx) => {
          const cust = data.customers.find((c) => c.id === l.customerId);
          const prod = data.products.find((p) => p.id === l.productId);
          const fullName = cust
            ? [cust.firstName, cust.middleName, cust.lastName].filter(Boolean).join(' ')
            : '—';
          const paid = roundMoney(
            Number(l.principalPaid || 0) + Number(l.interestPaid || 0) + Number(l.feesPaid || 0),
          );
          return [
            idx + 1,
            fullName,
            cust?.nationalId || cust?.customerNumber || '—',
            cust?.phone || '—',
            prod?.productName || 'Loan',
            l.principal,
            l.interestTotal,
            l.totalPayable,
            paid.toFixed(2),
            l.outstandingBalance,
          ];
        }),
      );
      return;
    }

    if (reportId === 'loans-owed') {
      const headers = [
        'S/N',
        'Name',
        'Check No',
        'Loan ID',
        ...owedMatrix.months.flatMap((m) => [
          `${formatMonthLabel(m, 'upper-dash')} Paid`,
          `${formatMonthLabel(m, 'upper-dash')} Out`,
        ]),
      ];
      const rows = owedMatrix.rows.map((r, idx) => [
        idx + 1,
        r.customerName,
        r.checkNumber,
        r.loanNumber,
        ...r.cells.flatMap((c) => [c.paid.toFixed(2), c.out.toFixed(2)]),
      ]);
      downloadCsv(`loans-owed-matrix-${targetMonth}.csv`, headers, rows);
      return;
    }

    downloadCsv(`${reportId}-${dateTo}.csv`, report.headers, report.rows);
  }

  const letterheadTitle =
    reportId === 'loans-issued'
      ? `MONTHLY LOAN ISSUED FROM ${formatDdMmYyyy(dateFrom)} TO ${formatDdMmYyyy(dateTo)}`
      : reportId === 'loans-report'
        ? 'LOAN REPORT'
        : reportId === 'loans-owed'
          ? 'CASH REPAYMENT LOANS OWED REPORT'
          : activeReportMeta.label.toUpperCase();

  const letterheadSubtitle =
    reportId === 'loans-owed'
      ? formatMonthLabel(targetMonth, 'upper-dash')
      : reportId === 'loans-issued'
        ? undefined
        : `FROM ${formatDdMmYyyy(dateFrom)} TO ${formatDdMmYyyy(dateTo)}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 no-print">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Office Operational &amp; Financial Statements (14 Reports)
          </p>
          <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
            {activeReportMeta.label}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV / Excel</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print / PDF</span>
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 no-print text-xs">
        <div className="flex flex-wrap gap-1.5">
          {OFFICE_REPORT_LIST.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => changeReport(item.id)}
              className={`px-2.5 py-1.5 rounded font-medium cursor-pointer whitespace-nowrap ${
                reportId === item.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
          <select
            aria-label="Filter report by branch"
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-200 rounded-md bg-white"
          >
            <option value="ALL">All Scoped Branches</option>
            {scopedBranches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.branchCode} — {b.branchName}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-2 sm:ml-auto">
            {reportId === 'loans-owed' ? (
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5">
                  <span className="text-slate-600 font-medium">Period:</span>
                  <input
                    type="month"
                    aria-label="Target Month"
                    value={targetMonth}
                    onChange={(e) => setTargetMonth(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-200 rounded-md"
                  />
                </label>
                {canManageOwedPeriod && managedCompany && (
                  <>
                    <label className="flex items-center gap-1.5">
                      <span className="text-slate-600 font-medium">Month-End Day:</span>
                      <input
                        type="number"
                        min={1}
                        max={31}
                        aria-label="Month-End Closing Day"
                        value={monthEndDayDraft}
                        onChange={(e) => setMonthEndDayDraft(e.target.value)}
                        className="w-16 px-2 py-1.5 border border-slate-200 rounded-md font-mono"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={periodBusy}
                      onClick={() => handleOwedPeriodAction('SAVE_SETTINGS')}
                      className="px-2.5 py-1.5 border border-slate-300 bg-white text-slate-800 rounded-md font-medium hover:bg-slate-50 cursor-pointer"
                    >
                      Save Day
                    </button>
                    <button
                      type="button"
                      disabled={periodBusy}
                      onClick={() => handleOwedPeriodAction('CLOSE_AND_NEXT')}
                      className="px-3 py-1.5 bg-[#0B4F6C] text-white rounded-md font-medium hover:opacity-95 disabled:opacity-50 cursor-pointer"
                    >
                      Close {formatMonthLabel(`${managedCompany.activeOwedMonth || targetMonth}-01`, 'upper-dash')} &amp; Open Next
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                {(['TODAY', 'YESTERDAY', 'THIS_WEEK', 'THIS_MONTH'] as EatRangePreset[]).map((preset) => {
                  const presetLabel =
                    preset === 'TODAY'
                      ? 'Today'
                      : preset === 'YESTERDAY'
                        ? 'Yesterday'
                        : preset === 'THIS_WEEK'
                          ? 'This Week'
                          : 'This Month';
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        const r = getEatPresetRange(preset, data.serverTimeUtc || new Date());
                        setDateFrom(r.dateFrom);
                        setDateTo(r.dateTo);
                      }}
                      className="px-2 py-1 text-[11px] font-medium rounded border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      {presetLabel}
                    </button>
                  );
                })}
                <input
                  type="date"
                  aria-label="Date from"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-md"
                />
                <span className="text-slate-400">to</span>
                <input
                  type="date"
                  aria-label="Date to"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-200 rounded-md"
                />
                <span className="text-[10px] font-medium text-slate-500">EAT</span>
              </div>
            )}
          </div>
        </div>
        {reportId === 'loans-owed' && (
          <div className="pt-2 border-t border-slate-100 space-y-2.5">
            {periodFeedback && (
              <div
                role="alert"
                className={`px-3 py-2 rounded border text-xs ${
                  periodFeedback.type === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                {periodFeedback.msg}
              </div>
            )}
            <div className="border border-slate-200 rounded-md overflow-hidden bg-slate-50/50">
              <div className="px-3 py-1.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between text-[11px] font-bold uppercase tracking-wide text-slate-700">
                <span>Loans Owed Periods (Newest Open First)</span>
                <span className="font-mono font-normal text-slate-500">
                  {orderedOwedPeriods.length} period{orderedOwedPeriods.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="divide-y divide-slate-200 max-h-48 overflow-y-auto">
                {orderedOwedPeriods.map((p) => {
                  const isSelected = targetMonth === p.ym;
                  const isOpen = p.status === 'OPEN';
                  return (
                    <div
                      key={p.ym}
                      className={`px-3 py-2 flex items-center justify-between gap-3 text-xs ${
                        isSelected
                          ? 'bg-sky-50'
                          : isOpen
                            ? 'bg-white'
                            : 'bg-slate-50/80'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setTargetMonth(p.ym)}
                        className="flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border ${
                            isOpen
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
                              : 'bg-amber-100 text-amber-800 border-amber-300'
                          }`}
                        >
                          {p.status}
                        </span>
                        <span className="font-mono font-bold text-slate-900">
                          {formatMonthLabel(`${p.ym}-01`, 'upper-dash')}
                        </span>
                        {isSelected && (
                          <span className="text-[10px] font-semibold text-sky-700">
                            • Viewing
                          </span>
                        )}
                      </button>
                      <div className="flex items-center gap-2">
                        {!isOpen && canManageOwedPeriod && (
                          <button
                            type="button"
                            disabled={periodBusy}
                            onClick={() => handleOwedPeriodAction('REOPEN_MONTH', p.ym)}
                            className="px-2 py-0.5 text-[11px] font-semibold text-sky-700 border border-sky-200 bg-white rounded hover:bg-sky-50 cursor-pointer"
                          >
                            Reopen
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {reportId === 'financial-statement' && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500">Total Revenue</p>
            <p className="text-lg font-semibold text-emerald-700 font-mono tabular-nums mt-1">
              {formatMoney(finSummary.totalRevenue)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500">Total Operating Expenses</p>
            <p className="text-lg font-semibold text-red-700 font-mono tabular-nums mt-1">
              {formatMoney(finSummary.totalExpenses)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500">Net Operating Income</p>
            <p className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-1">
              {formatMoney(finSummary.netOperatingIncome)}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <p className="text-xs text-slate-500">Total Cash &amp; Loan Assets</p>
            <p className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-1">
              {formatMoney(finSummary.totalAssets)}
            </p>
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden print-only-surface">
        {reportId === 'financial-statement' ? (
          <div
            className="text-white px-5 py-2.5 text-xs font-bold uppercase tracking-wider"
            style={{ backgroundColor: activeCompanyObj?.themeColor || '#6EC1D4' }}
          >
            FINANCIAL STATEMENT
          </div>
        ) : (
          <>
            <CompanyLetterhead
              company={activeCompanyObj}
              consolidatedTitle={selectedCompanyId === 'ALL' ? 'CONSOLIDATED MULTI-COMPANY' : undefined}
              branch={activeBranchObj}
              branchLabel={activeBranchObj ? `${activeBranchObj.branchName} BRANCH` : 'ALL SCOPED BRANCHES'}
              reportTitle={letterheadTitle}
              subtitle={letterheadSubtitle}
            />

            <div className="px-6 py-2 bg-slate-50/50 border-b border-slate-200 flex flex-wrap justify-between gap-2 text-[11px] text-slate-500">
              <span>Prepared By: {currentUser.email}</span>
              <span>Report Date: {formatDdMmYyyy(dateTo)}</span>
            </div>
          </>
        )}

        {/* Flagship Report #0: Formal Financial Statement (Matching Reference Layout) */}
        {reportId === 'financial-statement' ? (
          (() => {
            const cur = activeCompanyObj?.currency || 'TZS';
            const fmtDash = (val: number) =>
              Math.abs(val) < 0.005 ? '—' : formatNumeric(Math.round(val), 0);

            // Real data aggregation scoped to selected branch & date range
            const cashAccountsScoped = data.cashAccounts.filter((a) => matchBranch(a.branchId));
            const balanceCash = roundMoney(
              cashAccountsScoped
                .filter((a) => a.accountType === 'TELLER_TILL' || a.accountType === 'VAULT_CASH')
                .reduce((s, a) => s + Number(a.balance || 0), 0),
            );
            const balanceBenki = roundMoney(
              cashAccountsScoped
                .filter((a) => a.accountType === 'BANK_ACCOUNT' || a.accountType === 'MOBILE_MONEY')
                .reduce((s, a) => s + Number(a.balance || 0), 0),
            );
            const closingTotal = roundMoney(balanceCash + balanceBenki);

            const mapato = roundMoney(
              data.repayments
                .filter((r) => !r.isReversed && matchBranch(r.branchId) && matchDate(r.paymentDate))
                .reduce((s, r) => s + Number(r.amount || 0), 0),
            );
            const scopedExp = data.expenses.filter(
              (e) => matchBranch(e.branchId) && matchDate(e.expenseDate),
            );
            const nyongeza = roundMoney(
              scopedExp
                .filter((e) => e.category.toLowerCase().includes('income') || e.category.toLowerCase().includes('topup') || e.category.toLowerCase().includes('nyongeza'))
                .reduce((s, e) => s + Number(e.amount || 0), 0),
            );
            const hazina = roundMoney(
              data.transfers
                .filter(
                  (t) =>
                    matchDate(t.transferDate) &&
                    t.fromBranchId !== t.toBranchId &&
                    matchBranch(t.toBranchId),
                )
                .reduce((s, t) => s + Number(t.amount || 0), 0),
            );

            const fomu = roundMoney(
              data.disbursements
                .filter((d) => matchBranch(d.branchId) && matchDate(d.disbursedDate))
                .reduce((s, d) => s + Number(d.amount || 0), 0),
            );
            const matumiziBenkiKituo = roundMoney(
              scopedExp
                .filter((e) => e.category.toLowerCase().includes('kituo') || e.category.toLowerCase().includes('branch bank'))
                .reduce((s, e) => s + Number(e.amount || 0), 0),
            );
            const matumiziBenkiMkurugenzi = roundMoney(
              scopedExp
                .filter((e) => e.category.toLowerCase().includes('mkurugenzi') || e.category.toLowerCase().includes('director') || e.category.toLowerCase().includes('transfer'))
                .reduce((s, e) => s + Number(e.amount || 0), 0),
            );
            const makatoBank = roundMoney(
              scopedExp
                .filter((e) => e.category.toLowerCase().includes('bank charge') || e.category.toLowerCase().includes('makato'))
                .reduce((s, e) => s + Number(e.amount || 0), 0),
            );
            const matumiziOfisini = roundMoney(
              scopedExp
                .filter((e) => {
                  const cat = e.category.toLowerCase();
                  return (
                    !cat.includes('income') &&
                    !cat.includes('topup') &&
                    !cat.includes('nyongeza') &&
                    !cat.includes('kituo') &&
                    !cat.includes('branch bank') &&
                    !cat.includes('mkurugenzi') &&
                    !cat.includes('director') &&
                    !cat.includes('transfer') &&
                    !cat.includes('bank charge') &&
                    !cat.includes('makato')
                  );
                })
                .reduce((s, e) => s + Number(e.amount || 0), 0),
            );

            const totalOutflows = roundMoney(
              fomu + matumiziOfisini + matumiziBenkiKituo + matumiziBenkiMkurugenzi + makatoBank,
            );
            const openingBalance = roundMoney(closingTotal + totalOutflows - (mapato + nyongeza + hazina));
            const totalInflows = roundMoney(openingBalance + mapato + nyongeza + hazina);

            return (
              <div className="p-5 sm:p-8 space-y-6 bg-white">
                {/* Formal Letterhead */}
                <div className="text-center space-y-1.5 pb-4 border-b-2 border-[#7A1C1C]">
                  <div className="flex items-center justify-center gap-3">
                    <div
                      className="w-11 h-11 rounded-lg text-white flex items-center justify-center shadow-xs shrink-0"
                      style={{ backgroundColor: activeCompanyObj?.themeColor || '#0F2D59' }}
                    >
                      <Building2 className="w-6 h-6" />
                    </div>
                    <h2
                      className="text-xl sm:text-2xl font-extrabold uppercase tracking-tight"
                      style={{ color: activeCompanyObj?.themeColor || '#1E5B88' }}
                    >
                      {activeCompanyObj?.companyName || 'CONSOLIDATED MULTI-COMPANY'}
                    </h2>
                  </div>
                  <p className="text-xs font-semibold text-slate-800 uppercase">
                    {activeCompanyObj?.address || 'P.O. BOX — TANZANIA'}
                  </p>
                  <p className="text-[11px] text-slate-700">
                    Mobile: {activeCompanyObj?.phone || '—'} · Email:{' '}
                    {activeCompanyObj?.email || currentUser.email}
                  </p>
                </div>

                {/* Centered Underlined Subheading */}
                <div className="text-center space-y-1">
                  <p className="text-xs font-bold uppercase underline underline-offset-4 text-slate-900">
                    {activeBranchObj ? `${activeBranchObj.branchName} BRANCH` : 'ALL BRANCHES'}
                  </p>
                  <p className="text-xs sm:text-sm font-bold uppercase underline underline-offset-4 text-slate-900">
                    FINANCIAL STATEMENT — {formatDdMmYyyy(dateFrom)} TO {formatDdMmYyyy(dateTo)}
                  </p>
                </div>

                {/* Two-Column Formal Statement Table */}
                <div className="max-w-4xl mx-auto border border-slate-300 overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b-2 border-slate-400 bg-slate-50">
                        <th className="py-2.5 px-4 text-left font-bold text-slate-900 border-r border-slate-200">
                          Particular
                        </th>
                        <th className="py-2.5 px-4 text-right font-bold text-slate-900 w-52">
                          Amount ({cur})
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b border-slate-200 bg-white">
                        <td className="py-2.5 px-4 font-bold text-slate-900 border-r border-slate-200">
                          Opening Balance
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900">
                          {fmtDash(openingBalance)}
                        </td>
                      </tr>
                      <tr className="border-b border-slate-200 bg-slate-50/40">
                        <td className="py-2.5 px-4 text-slate-800 border-r border-slate-200">MAPATO</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                          {fmtDash(mapato)}
                        </td>
                      </tr>
                      <tr className="border-b border-slate-200 bg-white">
                        <td className="py-2.5 px-4 text-slate-800 border-r border-slate-200">NYONGEZA</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                          {fmtDash(nyongeza)}
                        </td>
                      </tr>
                      <tr className="border-b border-slate-300 bg-slate-50/40">
                        <td className="py-2.5 px-4 text-slate-800 border-r border-slate-200">HAZINA</td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                          {fmtDash(hazina)}
                        </td>
                      </tr>
                      <tr className="border-b-2 border-slate-400 bg-slate-100/70">
                        <td className="py-2.5 px-4 border-r border-slate-200" />
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900 underline decoration-double underline-offset-4">
                          {fmtDash(totalInflows)}
                        </td>
                      </tr>

                      <tr className="border-b border-slate-200 bg-white">
                        <td className="py-2.5 px-4 font-bold text-slate-900 border-r border-slate-200">
                          FOMU
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900">
                          {fmtDash(fomu)}
                        </td>
                      </tr>
                      <tr className="border-b border-slate-200 bg-slate-50/40">
                        <td className="py-2.5 px-4 text-slate-800 border-r border-slate-200">
                          MATUMIZI OFISINI
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                          {fmtDash(matumiziOfisini)}
                        </td>
                      </tr>
                      <tr className="border-b border-slate-200 bg-white">
                        <td className="py-2.5 px-4 text-slate-800 border-r border-slate-200">
                          MATUMIZI BENKI-[KITUO]
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                          {fmtDash(matumiziBenkiKituo)}
                        </td>
                      </tr>
                      <tr className="border-b border-slate-200 bg-slate-50/40">
                        <td className="py-2.5 px-4 text-slate-800 border-r border-slate-200">
                          MATUMIZI BENKI-[MKURUGENZI]
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                          {fmtDash(matumiziBenkiMkurugenzi)}
                        </td>
                      </tr>
                      <tr className="border-b border-slate-300 bg-white">
                        <td className="py-2.5 px-4 font-bold text-slate-900 border-r border-slate-200">
                          MAKATO BANK
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900">
                          {fmtDash(makatoBank)}
                        </td>
                      </tr>
                      <tr className="border-b-2 border-slate-400 bg-slate-100/70">
                        <td className="py-2.5 px-4 border-r border-slate-200" />
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900 underline decoration-double underline-offset-4">
                          {fmtDash(totalOutflows)}
                        </td>
                      </tr>

                      <tr className="border-b border-slate-200 bg-white">
                        <td className="py-2.5 px-4 text-slate-800 border-r border-slate-200">
                          BALANCE CASH
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                          {fmtDash(balanceCash)}
                        </td>
                      </tr>
                      <tr className="border-b border-slate-300 bg-slate-50/40">
                        <td className="py-2.5 px-4 text-slate-800 border-r border-slate-200">
                          BALANCE BENKI
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                          {fmtDash(balanceBenki)}
                        </td>
                      </tr>
                      <tr className="bg-slate-100/70">
                        <td className="py-2.5 px-4 border-r border-slate-200" />
                        <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-slate-900 underline decoration-double underline-offset-4">
                          {fmtDash(closingTotal)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Opening Balance Derivation Note */}
                {Math.abs(openingBalance) >= 0.005 && (
                  <p className="max-w-4xl mx-auto text-[11px] text-slate-500 no-print">
                    Note: Opening Balance ({fmtDash(openingBalance)}) is derived automatically as{' '}
                    <span className="font-mono">Closing ({fmtDash(closingTotal)}) + Outflows ({fmtDash(totalOutflows)}) − Inflows ({fmtDash(mapato + nyongeza + hazina)})</span>.
                    To adjust or clear a branch&apos;s Vault Cash / Bank starting balance, use{' '}
                    <strong className="text-slate-700">Office Transactions → Set Account Balance</strong>.
                  </p>
                )}

                {/* Footer Action Bar */}
                <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-3 pt-2 no-print">
                  <button
                    type="button"
                    onClick={() => {
                      const el = document.querySelector('input[type="date"]') as HTMLInputElement | null;
                      el?.focus();
                    }}
                    className="text-xs font-medium text-sky-700 hover:underline cursor-pointer"
                  >
                    &larr; Change date range
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="px-4 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 rounded cursor-pointer"
                    >
                      SAVE PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="px-4 py-1.5 border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 rounded cursor-pointer"
                    >
                      PRINT
                    </button>
                  </div>
                </div>
              </div>
            );
          })()
        ) : /* Flagship Report #1: Monthly Loan Issued */
        reportId === 'loans-issued' ? (
          <div className="overflow-x-auto p-4 sm:p-6 space-y-3">
            {recoverMsg && (
              <div
                role="alert"
                className={`p-2.5 rounded-md border text-xs no-print ${
                  recoverMsg.type === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                {recoverMsg.msg}
              </div>
            )}
            <table className="w-full text-left border-collapse text-xs border border-slate-200">
              <thead>
                <tr className="border-b border-slate-300 bg-teal-100/80 text-[11px] font-bold text-slate-900">
                  <th className="py-2.5 px-2.5 border-r border-teal-200">S/N</th>
                  <th className="py-2.5 px-2.5 border-r border-teal-200">Date</th>
                  <th className="py-2.5 px-2.5 border-r border-teal-200">Name</th>
                  <th className="py-2.5 px-2.5 border-r border-teal-200">Check No.</th>
                  <th className="py-2.5 px-2.5 border-r border-teal-200">Mobile No.</th>
                  <th className="py-2.5 px-2.5 border-r border-teal-200">Work Station</th>
                  <th className="py-2.5 px-2.5 border-r border-teal-200">Loan ID</th>
                  <th className="py-2.5 px-2.5 border-r border-teal-200">Rate Type</th>
                  <th className="py-2.5 px-2.5 border-r border-teal-200">Starting Month</th>
                  <th className="py-2.5 px-2.5 text-right border-r border-teal-200">
                    Loaned Amount (Principal)
                  </th>
                  <th className="py-2.5 px-2.5 text-center border-r border-teal-200">Period</th>
                  <th className="py-2.5 px-2.5 text-right border-r border-teal-200">Interest Rate %</th>
                  <th className="py-2.5 px-2.5 text-right border-r border-teal-200">Interest Amount</th>
                  <th className="py-2.5 px-2.5 text-right border-r border-teal-200">Total Amount (P+I)</th>
                  <th className="py-2.5 px-2.5 text-right border-r border-teal-200">Monthly Installment</th>
                  {canRecoverLoan && <th className="py-2.5 px-2.5 text-center no-print">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {issuedLoans.length === 0 ? (
                  <tr>
                    <td colSpan={canRecoverLoan ? 16 : 15} className="py-6 px-4 text-center text-slate-500">
                      No loans issued within the selected date range and branch filter.
                    </td>
                  </tr>
                ) : (
                  issuedLoans.map((l, idx) => {
                    const cust = data.customers.find((c) => c.id === l.customerId);
                    const firstSched = data.schedules
                      .filter((s) => s.loanId === l.id)
                      .sort((a, b) => a.installmentNumber - b.installmentNumber)[0];
                    const monthlyInst = firstSched
                      ? Number(firstSched.totalDue)
                      : roundMoney(Number(l.totalPayable || 0) / Math.max(1, l.termCount || 1));
                    const fullName = cust
                      ? [cust.firstName, cust.middleName, cust.lastName].filter(Boolean).join(' ')
                      : '—';
                    return (
                      <tr key={l.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-2.5 font-mono text-slate-700 border-r border-slate-200">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-2.5 font-mono border-r border-slate-200 whitespace-nowrap">
                          {onInspectLoan ? (
                            <button
                              type="button"
                              onClick={() => onInspectLoan(l.id)}
                              className="text-sky-700 hover:underline cursor-pointer"
                            >
                              {formatEatDate(l.businessDate || l.disbursedDate, 'dmy')}
                            </button>
                          ) : (
                            formatEatDate(l.businessDate || l.disbursedDate, 'dmy')
                          )}
                          {l.isBackdated && (
                            <span
                              title={l.backdateReason || 'Backdated by Admin'}
                              className="ml-1 px-1 py-0.5 text-[9px] font-semibold rounded bg-amber-100 text-amber-800 border border-amber-200"
                            >
                              Backdated
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-2.5 uppercase text-slate-900 border-r border-slate-200 whitespace-nowrap">
                          {fullName}
                        </td>
                        <td className="py-2 px-2.5 font-mono text-slate-700 border-r border-slate-200">
                          {cust?.nationalId || cust?.customerNumber || '—'}
                        </td>
                        <td className="py-2 px-2.5 font-mono text-slate-700 border-r border-slate-200">
                          {cust?.phone || '—'}
                        </td>
                        <td className="py-2 px-2.5 uppercase text-slate-700 border-r border-slate-200">
                          {cust?.employerInfo || cust?.occupation || '—'}
                        </td>
                        <td className="py-2 px-2.5 font-mono border-r border-slate-200 whitespace-nowrap">
                          {onInspectLoan ? (
                            <button
                              type="button"
                              onClick={() => onInspectLoan(l.id)}
                              className="text-sky-700 hover:underline font-medium cursor-pointer"
                            >
                              {l.loanNumber}
                            </button>
                          ) : (
                            l.loanNumber
                          )}
                        </td>
                        <td className="py-2 px-2.5 text-slate-700 border-r border-slate-200">
                          {l.interestMethod === 'FLAT' ? 'Flat' : 'Reducing'}
                        </td>
                        <td className="py-2 px-2.5 font-mono text-slate-700 border-r border-slate-200">
                          {formatMonthLabel(firstSched?.dueDate || l.disbursedDate, 'title-slash')}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums border-r border-slate-200">
                          {formatNumeric(l.principal, 0)}
                        </td>
                        <td className="py-2 px-2.5 text-center font-mono border-r border-slate-200">
                          {l.termCount}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono border-r border-slate-200">
                          {Number(l.interestRate)} %
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums border-r border-slate-200">
                          {formatNumeric(l.interestTotal, 0)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums font-medium text-slate-900 border-r border-slate-200">
                          {formatNumeric(l.totalPayable, 0)}
                        </td>
                        <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold text-sky-800 border-r border-slate-200">
                          {formatNumeric(monthlyInst, 0)}
                        </td>
                        {canRecoverLoan && (
                          <td className="py-2 px-2.5 text-center no-print whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                const loanComp = companies.find((c) => c.id === l.companyId);
                                setRecoverTarget({
                                  id: l.id,
                                  loanNumber: l.loanNumber,
                                  principal: String(l.principal),
                                  currency: loanComp?.currency || 'TZS',
                                });
                                setRecoverReason('');
                                setRecoverMsg(null);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Recover
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
                {issuedLoans.length > 0 && (
                  <tr className="bg-amber-100/80 font-bold text-slate-900 border-t-2 border-slate-300">
                    <td colSpan={9} className="py-2.5 px-2.5 border-r border-amber-200">
                      TOTAL
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums border-r border-amber-200">
                      {formatNumeric(
                        issuedLoans.reduce((s, l) => s + Number(l.principal || 0), 0),
                        0,
                      )}
                    </td>
                    <td colSpan={2} className="border-r border-amber-200" />
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums border-r border-amber-200">
                      {formatNumeric(
                        issuedLoans.reduce((s, l) => s + Number(l.interestTotal || 0), 0),
                        0,
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums border-r border-amber-200">
                      {formatNumeric(
                        issuedLoans.reduce((s, l) => s + Number(l.totalPayable || 0), 0),
                        0,
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums">
                      {formatNumeric(
                        issuedLoans.reduce((s, l) => {
                          const first = data.schedules
                            .filter((sc) => sc.loanId === l.id)
                            .sort((a, b) => a.installmentNumber - b.installmentNumber)[0];
                          return (
                            s +
                            (first
                              ? Number(first.totalDue)
                              : roundMoney(Number(l.totalPayable || 0) / Math.max(1, l.termCount || 1)))
                          );
                        }, 0),
                        0,
                      )}
                    </td>
                    {canRecoverLoan && <td className="no-print" />}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ) : reportId === 'loans-report' ? (
          /* Flagship Report #2: Loan Report */
          <div className="overflow-x-auto p-4 sm:p-6">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-y-2 border-slate-900 bg-white text-[11px] font-bold text-slate-900">
                  <th className="py-2.5 px-3">S/N</th>
                  <th className="py-2.5 px-3">Name</th>
                  <th className="py-2.5 px-3">Check No.</th>
                  <th className="py-2.5 px-3">Mobile No.</th>
                  <th className="py-2.5 px-3">Loan Type</th>
                  <th className="py-2.5 px-3 text-right">Loan Amount</th>
                  <th className="py-2.5 px-3 text-right">Interest Amount</th>
                  <th className="py-2.5 px-3 text-right">Total</th>
                  <th className="py-2.5 px-3 text-right">Paid Amount</th>
                  <th className="py-2.5 px-3 text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {standardLoansReport.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-6 px-4 text-center text-slate-500">
                      No loans match the selected period and branch filter.
                    </td>
                  </tr>
                ) : (
                  standardLoansReport.map((l, idx) => {
                    const cust = data.customers.find((c) => c.id === l.customerId);
                    const prod = data.products.find((p) => p.id === l.productId);
                    const fullName = cust
                      ? [cust.firstName, cust.middleName, cust.lastName].filter(Boolean).join(' ')
                      : '—';
                    const paid = roundMoney(
                      Number(l.principalPaid || 0) +
                        Number(l.interestPaid || 0) +
                        Number(l.feesPaid || 0),
                    );
                    return (
                      <tr key={l.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-mono text-slate-700">{idx + 1}</td>
                        <td className="py-2.5 px-3 uppercase text-slate-900">
                          {onInspectLoan ? (
                            <button
                              type="button"
                              onClick={() => onInspectLoan(l.id)}
                              className="hover:underline text-left cursor-pointer"
                            >
                              {fullName}
                            </button>
                          ) : (
                            fullName
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-700">
                          {cust?.nationalId || cust?.customerNumber || '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-700">
                          {cust?.phone || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700">
                          {prod?.productName || 'Loan'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatNumeric(l.principal, 0)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatNumeric(l.interestTotal, 0)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium">
                          {formatNumeric(l.totalPayable, 0)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                          {paid > 0.01 ? formatNumeric(paid, 0) : ''}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatNumeric(l.outstandingBalance, 0)}
                        </td>
                      </tr>
                    );
                  })
                )}
                {standardLoansReport.length > 0 && (
                  <tr className="bg-amber-100/80 font-bold text-slate-900 border-t-2 border-slate-900">
                    <td colSpan={5} className="py-2.5 px-3">
                      TOTAL
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatNumeric(
                        standardLoansReport.reduce((s, l) => s + Number(l.principal || 0), 0),
                        0,
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatNumeric(
                        standardLoansReport.reduce((s, l) => s + Number(l.interestTotal || 0), 0),
                        0,
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatNumeric(
                        standardLoansReport.reduce((s, l) => s + Number(l.totalPayable || 0), 0),
                        0,
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatNumeric(
                        standardLoansReport.reduce(
                          (s, l) =>
                            s +
                            Number(l.principalPaid || 0) +
                            Number(l.interestPaid || 0) +
                            Number(l.feesPaid || 0),
                          0,
                        ),
                        0,
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {formatNumeric(
                        standardLoansReport.reduce(
                          (s, l) => s + Number(l.outstandingBalance || 0),
                          0,
                        ),
                        0,
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ) : reportId === 'completed-customer' ? (
          /* Completed Loans Report (Matching Screenshot 142656) */
          (() => {
            const completedLoans = data.loans.filter(
              (l) =>
                matchBranch(l.branchId) &&
                (l.status === 'CLOSED' || l.status === 'PAID_OFF' || Number(l.outstandingBalance) <= 0.01),
            );
            const activeBranchHeading =
              branchFilter === 'ALL'
                ? 'ALL BRANCHES'
                : (branches.find((b) => String(b.id) === branchFilter)?.branchName || 'BRANCH').toUpperCase();
            return (
              <div className="p-4 sm:p-6 space-y-4">
                <div className="text-center space-y-1">
                  <p className="text-xs font-bold uppercase underline underline-offset-4 text-slate-900">
                    {activeBranchHeading}
                  </p>
                  <p className="text-xs font-bold uppercase underline underline-offset-4 text-slate-900">
                    COMPLETED LOANS — PENDING APPROVAL
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <span className="text-xs font-bold uppercase underline underline-offset-4 text-slate-900">
                      {formatMonthLabel(`${targetMonth}-01`, 'upper-dash').replace('-', ' ')}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                      {completedLoans.length} LOANS
                    </span>
                  </div>
                </div>
                <div className="overflow-x-auto border border-slate-300 rounded-xs">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#0B4F6C] text-white text-[11px] font-bold">
                        <th className="py-2.5 px-2.5 border-r border-white/15 text-center">S/N</th>
                        <th className="py-2.5 px-3 border-r border-white/15">Client Name</th>
                        <th className="py-2.5 px-3 border-r border-white/15">Check No</th>
                        <th className="py-2.5 px-3 border-r border-white/15">Loan ID</th>
                        <th className="py-2.5 px-2.5 border-r border-white/15">Office</th>
                        <th className="py-2.5 px-2.5 border-r border-white/15">Loan Date</th>
                        <th className="py-2.5 px-2.5 border-r border-white/15">Completed</th>
                        <th className="py-2.5 px-2 border-r border-white/15 text-center">Months</th>
                        <th className="py-2.5 px-2.5 border-r border-white/15 text-right">Loaned Amt</th>
                        <th className="py-2.5 px-2.5 border-r border-white/15 text-right">Interest</th>
                        <th className="py-2.5 px-2.5 border-r border-white/15 text-right">Total Repay</th>
                        <th className="py-2.5 px-2.5 border-r border-white/15 text-right">Total Paid</th>
                        <th className="py-2.5 px-2 border-r border-white/15 text-center">Status</th>
                        <th className="py-2.5 px-2.5 border-r border-white/15">Mobile</th>
                        <th className="py-2.5 px-2.5 text-center">Select</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {completedLoans.length === 0 ? (
                        <tr>
                          <td colSpan={15} className="py-8 px-4 text-center text-slate-500">
                            No completed loans found for the selected branch scope.
                          </td>
                        </tr>
                      ) : (
                        completedLoans.map((l, idx) => {
                          const cust = data.customers.find((c) => c.id === l.customerId);
                          const br = branches.find((b) => b.id === l.branchId);
                          const totalPaid = roundMoney(
                            Number(l.principalPaid || 0) +
                              Number(l.interestPaid || 0) +
                              Number(l.feesPaid || 0),
                          );
                          const lastRep = data.repayments
                            .filter((r) => r.loanId === l.id && !r.isReversed)
                            .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate))[0];
                          const fullName = cust
                            ? [cust.firstName, cust.middleName, cust.lastName].filter(Boolean).join(' ')
                            : '—';
                          return (
                            <tr key={l.id} className="hover:bg-slate-50/70">
                              <td className="py-2 px-2.5 text-center font-mono text-slate-700 border-r border-slate-200">
                                {idx + 1}
                              </td>
                              <td className="py-2 px-3 uppercase font-medium text-slate-900 border-r border-slate-200 whitespace-nowrap">
                                {fullName}
                              </td>
                              <td className="py-2 px-3 font-mono text-slate-700 border-r border-slate-200">
                                {cust?.nationalId || cust?.customerNumber || '—'}
                              </td>
                              <td className="py-2 px-3 font-mono border-r border-slate-200 whitespace-nowrap">
                                {onInspectLoan ? (
                                  <button
                                    type="button"
                                    onClick={() => onInspectLoan(l.id)}
                                    className="text-sky-700 hover:underline cursor-pointer"
                                  >
                                    {l.loanNumber}
                                  </button>
                                ) : (
                                  l.loanNumber
                                )}
                              </td>
                              <td className="py-2 px-2.5 uppercase text-slate-700 border-r border-slate-200 whitespace-nowrap">
                                {br?.branchName || '—'}
                              </td>
                              <td className="py-2 px-2.5 font-mono text-slate-700 border-r border-slate-200 whitespace-nowrap">
                                {formatDdMmYyyy(l.disbursedDate)}
                              </td>
                              <td className="py-2 px-2.5 font-mono text-slate-700 border-r border-slate-200 whitespace-nowrap">
                                {lastRep ? formatDdMmYyyy(lastRep.paymentDate) : formatDdMmYyyy(l.maturityDate)}
                              </td>
                              <td className="py-2 px-2 text-center font-mono text-slate-700 border-r border-slate-200">
                                {l.termCount}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums border-r border-slate-200">
                                {formatNumeric(l.principal, 0)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums border-r border-slate-200">
                                {formatNumeric(l.interestTotal, 0)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums border-r border-slate-200">
                                {formatNumeric(l.totalPayable, 0)}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono tabular-nums font-medium border-r border-slate-200">
                                {formatNumeric(totalPaid, 0)}
                              </td>
                              <td className="py-2 px-2 text-center font-bold text-emerald-600 border-r border-slate-200">
                                ✓✓
                              </td>
                              <td className="py-2 px-2.5 font-mono text-slate-700 border-r border-slate-200 whitespace-nowrap">
                                {cust?.phone || '—'}
                              </td>
                              <td className="py-2 px-2.5 text-center">
                                <input
                                  type="checkbox"
                                  aria-label={`Select loan ${l.loanNumber}`}
                                  checked={selectedLoanIds.includes(l.id)}
                                  onChange={() => toggleSelectLoan(l.id)}
                                  className="w-3.5 h-3.5 accent-[#0B4F6C] cursor-pointer"
                                />
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()
        ) : reportId === 'loans-owed' ? (
          /* Flagship Report #3: Stacked Per-Period Loans Owed Matrices (Newest OPEN on top, CLOSED below) */
          (() => {
            const periodsToRender =
              orderedOwedPeriods.length > 0
                ? orderedOwedPeriods
                : [
                    {
                      ym: targetMonth,
                      status: closedMonthsList.includes(targetMonth)
                        ? ('CLOSED' as const)
                        : ('OPEN' as const),
                    },
                  ];
            const oldestPeriodYm = periodsToRender[periodsToRender.length - 1]?.ym;
            const branchLoans = data.loans.filter((l) => matchBranch(l.branchId));

            return (
              <div className="p-4 sm:p-6 space-y-8">
                {periodsToRender.map((period, pIdx) => {
                  const isClosedPeriod = period.status === 'CLOSED';
                  const isOldest = period.ym === oldestPeriodYm;
                  const periodMatrix = buildMonthlyOwedMatrix({
                    startMonthYm: period.ym,
                    monthCount: 7,
                    loans: branchLoans,
                    customers: data.customers,
                    schedules: data.schedules,
                    cohortMonthYm: period.ym,
                    includeEarlierCohorts: isOldest,
                  });

                  return (
                    <div
                      key={period.ym}
                      className={`overflow-x-auto space-y-3 ${
                        pIdx > 0 ? 'pt-6 border-t-2 border-amber-500' : ''
                      }`}
                    >
                      <div className="text-center flex items-center justify-center gap-2">
                        <span className="text-xs font-bold uppercase underline underline-offset-4 text-slate-900">
                          {formatMonthLabel(`${period.ym}-01`, 'upper-dash')}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded border ${
                            isClosedPeriod
                              ? 'bg-amber-100 text-amber-800 border-amber-300'
                              : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          }`}
                        >
                          {period.status}
                        </span>
                      </div>
                      <table className="w-full text-left border-collapse text-xs border border-slate-300">
                        <thead>
                          <tr className="bg-slate-50 text-[11px] font-bold text-slate-900 border-b border-slate-300">
                            <th rowSpan={2} className="py-2 px-2.5 border-r border-slate-300 text-center">
                              S/N
                            </th>
                            <th rowSpan={2} className="py-2 px-3 border-r border-slate-300">
                              Name
                            </th>
                            <th rowSpan={2} className="py-2 px-3 border-r border-slate-300">
                              Check No
                            </th>
                            <th rowSpan={2} className="py-2 px-3 border-r border-slate-300">
                              Loan ID
                            </th>
                            {periodMatrix.months.map((m) => (
                              <th
                                key={m}
                                colSpan={2}
                                className="py-1.5 px-2 text-center border-r border-slate-300 uppercase"
                              >
                                {formatMonthLabel(m, 'upper-dash')}
                              </th>
                            ))}
                            <th rowSpan={2} className="py-2 px-2.5 text-right border-r border-slate-300">Total Paid</th>
                            <th rowSpan={2} className="py-2 px-2.5 text-right border-r border-slate-300">Loaned Amount</th>
                            <th rowSpan={2} className="py-2 px-2.5 text-right border-r border-slate-300">Total Amount</th>
                            <th rowSpan={2} className="py-2 px-2.5 text-right border-r border-slate-300">Balance</th>
                            <th rowSpan={2} className="py-2 px-2.5 border-r border-slate-300">Mobile No</th>
                            <th rowSpan={2} className="py-2 px-2.5 text-center bg-[#0B4F6C] text-white">Select</th>
                          </tr>
                          <tr className="text-[11px] font-bold border-b border-slate-300">
                            {periodMatrix.months
                              .map((m) => (
                                <th
                                  key={`${m}-paid`}
                                  className="py-1 px-2 text-center bg-emerald-600 text-white border-r border-slate-300"
                                >
                                  Paid
                                </th>
                              ))
                              .flatMap((paidEl, idx) => [
                                paidEl,
                                <th
                                  key={`${periodMatrix.months[idx]}-out`}
                                  className="py-1 px-2 text-center bg-slate-50 text-slate-800 border-r border-slate-300"
                                >
                                  Out
                                </th>,
                              ])}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {periodMatrix.rows.length === 0 ? (
                            <tr>
                              <td
                                colSpan={10 + periodMatrix.months.length * 2}
                                className="py-5 px-4 text-center text-slate-500"
                              >
                                No loans starting in {formatMonthLabel(`${period.ym}-01`, 'upper-dash')}.
                              </td>
                            </tr>
                          ) : (
                            periodMatrix.rows.map((row, idx) => {
                              const loanObj = data.loans.find((l) => l.id === row.loanId);
                              const custObj = data.customers.find((c) => c.id === row.customerId);
                              const totalPaid = loanObj
                                ? roundMoney(
                                    Number(loanObj.principalPaid || 0) +
                                      Number(loanObj.interestPaid || 0) +
                                      Number(loanObj.feesPaid || 0),
                                  )
                                : 0;
                              const loanedAmt = loanObj ? Number(loanObj.principal || 0) : 0;
                              const totalAmt = loanObj ? Number(loanObj.totalPayable || 0) : 0;
                              const balanceAmt = loanObj ? Number(loanObj.outstandingBalance || 0) : 0;
                              const isSettled = balanceAmt <= 0.01;
                              return (
                                <tr key={`${period.ym}-${row.loanId}`} className="hover:bg-slate-50/70">
                                  <td className="py-2 px-2.5 text-center font-mono text-slate-700 border-r border-slate-200">
                                    {idx + 1}
                                  </td>
                                  <td className="py-2 px-3 uppercase text-slate-900 border-r border-slate-200 whitespace-nowrap">
                                    {row.customerName}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-slate-700 border-r border-slate-200">
                                    {row.checkNumber}
                                  </td>
                                  <td className="py-2 px-3 font-mono border-r border-slate-200 whitespace-nowrap">
                                    {onInspectLoan ? (
                                      <button
                                        type="button"
                                        onClick={() => onInspectLoan(row.loanId)}
                                        className="text-sky-700 hover:underline cursor-pointer"
                                      >
                                        {row.loanNumber}
                                      </button>
                                    ) : (
                                      row.loanNumber
                                    )}
                                  </td>
                                  {row.cells.flatMap((cell) => {
                                    const hasSched = data.schedules.some(
                                      (s) =>
                                        s.loanId === row.loanId &&
                                        s.dueDate.slice(0, 7) === cell.monthYm,
                                    );
                                    const isPastOrClosedMonth =
                                      closedMonthsList.includes(cell.monthYm) ||
                                      cell.monthYm < activeOwedPeriodYm;
                                    const isPaidOffCell =
                                      cell.out <= 0.01 && (hasSched || cell.paid > 0.01);
                                    return [
                                      <td
                                        key={`${period.ym}-${row.loanId}-${cell.monthYm}-paid`}
                                        className="py-2 px-2 text-right font-mono tabular-nums font-bold text-slate-900 border-r border-slate-200"
                                      >
                                        {cell.paid > 0.01 ? formatNumeric(cell.paid, 0) : ''}
                                      </td>,
                                      <td
                                        key={`${period.ym}-${row.loanId}-${cell.monthYm}-out`}
                                        className={`py-2 px-2 font-mono tabular-nums border-r border-slate-200 ${
                                          cell.out > 0.01 && isPastOrClosedMonth
                                            ? 'bg-[#8B3A2B] text-white font-semibold text-right'
                                            : cell.out > 0.01
                                              ? 'text-slate-900 text-right'
                                              : 'text-center'
                                        }`}
                                      >
                                        {cell.out > 0.01 ? (
                                          formatNumeric(cell.out, 0)
                                        ) : isPaidOffCell ? (
                                          <span className="text-emerald-600 font-bold text-sm">✓</span>
                                        ) : (
                                          ''
                                        )}
                                      </td>,
                                    ];
                                  })}
                                  <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-900 border-r border-slate-200">
                                    {totalPaid > 0.01 ? formatNumeric(totalPaid, 0) : ''}
                                  </td>
                                  <td className="py-2 px-2.5 text-right font-mono tabular-nums border-r border-slate-200">
                                    {formatNumeric(loanedAmt, 0)}
                                  </td>
                                  <td className="py-2 px-2.5 text-right font-mono tabular-nums border-r border-slate-200">
                                    {formatNumeric(totalAmt, 0)}
                                  </td>
                                  <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold border-r border-slate-200">
                                    {isSettled ? (
                                      <span className="text-emerald-600 font-bold">✓✓</span>
                                    ) : (
                                      formatNumeric(balanceAmt, 0)
                                    )}
                                  </td>
                                  <td className="py-2 px-2.5 font-mono text-slate-700 border-r border-slate-200 whitespace-nowrap">
                                    {custObj?.phone || '—'}
                                  </td>
                                  <td className="py-2 px-2.5 text-center">
                                    <input
                                      type="checkbox"
                                      aria-label={`Select owed loan ${row.loanNumber}`}
                                      checked={selectedLoanIds.includes(row.loanId)}
                                      onChange={() => toggleSelectLoan(row.loanId)}
                                      className="w-3.5 h-3.5 accent-[#0B4F6C] cursor-pointer"
                                    />
                                  </td>
                                </tr>
                              );
                            })
                          )}
                          {periodMatrix.rows.length > 0 && (
                            <tr className="bg-amber-100/80 font-bold text-slate-900 border-t-2 border-slate-300">
                              <td colSpan={4} className="py-2.5 px-3 border-r border-amber-200">
                                GRAND TOTAL
                              </td>
                              {periodMatrix.months.flatMap((m, mi) => {
                                const monthPaid = roundMoney(
                                  periodMatrix.rows.reduce((s, r) => s + (r.cells[mi]?.paid ?? 0), 0),
                                );
                                const monthOut = roundMoney(
                                  periodMatrix.rows.reduce((s, r) => s + (r.cells[mi]?.out ?? 0), 0),
                                );
                                return [
                                  <td
                                    key={`tot-${period.ym}-${m}-paid`}
                                    className="py-2.5 px-2 text-right font-mono tabular-nums border-r border-amber-200"
                                  >
                                    {monthPaid > 0.01 ? formatNumeric(monthPaid, 0) : '0'}
                                  </td>,
                                  <td
                                    key={`tot-${period.ym}-${m}-out`}
                                    className="py-2.5 px-2 text-right font-mono tabular-nums border-r border-amber-200"
                                  >
                                    {monthOut > 0.01 ? formatNumeric(monthOut, 0) : '0'}
                                  </td>,
                                ];
                              })}
                              <td className="py-2.5 px-2.5 text-right font-mono tabular-nums border-r border-amber-200">
                                {formatNumeric(
                                  periodMatrix.rows.reduce((s, r) => {
                                    const l = data.loans.find((x) => x.id === r.loanId);
                                    return s + (l ? Number(l.principalPaid || 0) + Number(l.interestPaid || 0) + Number(l.feesPaid || 0) : 0);
                                  }, 0),
                                  0,
                                )}
                              </td>
                              <td className="py-2.5 px-2.5 text-right font-mono tabular-nums border-r border-amber-200">
                                {formatNumeric(
                                  periodMatrix.rows.reduce((s, r) => s + Number(data.loans.find((x) => x.id === r.loanId)?.principal || 0), 0),
                                  0,
                                )}
                              </td>
                              <td className="py-2.5 px-2.5 text-right font-mono tabular-nums border-r border-amber-200">
                                {formatNumeric(
                                  periodMatrix.rows.reduce((s, r) => s + Number(data.loans.find((x) => x.id === r.loanId)?.totalPayable || 0), 0),
                                  0,
                                )}
                              </td>
                              <td className="py-2.5 px-2.5 text-right font-mono tabular-nums border-r border-amber-200">
                                {formatNumeric(
                                  periodMatrix.rows.reduce((s, r) => s + Number(data.loans.find((x) => x.id === r.loanId)?.outstandingBalance || 0), 0),
                                  0,
                                )}
                              </td>
                              <td colSpan={2} />
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  );
                })}
              </div>
            );
          })()
        ) : (
          /* Standard Operational & Accounting Statements */
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  {report.headers.map((h) => (
                    <th key={h} className="py-2.5 px-4">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.rows.length === 0 ? (
                  <tr>
                    <td colSpan={report.headers.length} className="py-6 px-4 text-slate-500">
                      No records match the selected reporting period and branch filter.
                    </td>
                  </tr>
                ) : (
                  report.rows.map((row, idx) => (
                    <tr key={idx}>
                      {row.map((cell, ci) => (
                        <td key={ci} className="py-2.5 px-4 font-mono tabular-nums text-slate-800">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {recoverTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="report-recover-loan-title"
        >
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4 shadow-xl text-xs">
            <div>
              <h3 id="report-recover-loan-title" className="text-sm font-semibold text-slate-900">
                Move Mistaken Loan to Data Recovery
              </h3>
              <p className="text-slate-600 mt-1">
                Loan <strong className="font-mono">{recoverTarget.loanNumber}</strong> (
                {formatMoney(recoverTarget.principal, recoverTarget.currency)}) will be removed from
                Active Loans, Reports, and Schedules, and the disbursed cash/bank balance will be
                refunded automatically so the Loan Officer can re-enter it cleanly. You can restore
                it anytime from Data Recovery.
              </p>
            </div>
            <div>
              <label htmlFor="report-recover-reason" className="block font-medium text-slate-700 mb-1">
                Reason for removing / correcting (optional)
              </label>
              <input
                id="report-recover-reason"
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
 * 4. COMPANIES & BRANCHES MANAGEMENT
 * ============================================================================ */
export function CompaniesPanel({ companies, currentUser, apiCall }: PanelCommonProps) {
  const isLoanOfficer = currentUser.role === 'Loan Officer';
  const isRootMandate = isPlatformAdminRole(currentUser.role);
  const myCompany = !isRootMandate && currentUser.companyId ? companies[0] ?? null : null;

  const [form, setForm] = useState({
    companyCode: '',
    companyName: '',
    currency: 'TZS',
    address: '',
    phone: '',
    email: currentUser.email,
    branchName: '',
    location: '',
    openingFloat: '0',
    themeColor: '#0F2D59',
  });
  const [editForm, setEditForm] = useState({
    companyName: myCompany?.companyName ?? '',
    currency: myCompany?.currency ?? 'TZS',
    address: myCompany?.address ?? '',
    phone: myCompany?.phone ?? '',
    email: myCompany?.email ?? currentUser.email,
  });
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [companyEditModal, setCompanyEditModal] = useState({
    companyCode: '',
    companyName: '',
    currency: 'TZS',
    address: '',
    phone: '',
    email: '',
    themeColor: '#0F2D59',
    status: 'ACTIVE',
    subscriptionEndsAt: '',
  });
  const [confirmDeleteCompany, setConfirmDeleteCompany] = useState<Company | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall('/api/companies', 'POST', form);
      setForm({
        companyCode: '',
        companyName: '',
        currency: 'TZS',
        address: '',
        phone: '',
        email: currentUser.email,
        branchName: '',
        location: '',
        openingFloat: '0',
        themeColor: '#0F2D59',
      });
      setFeedback({
        type: 'ok',
        msg: 'Company created with selected system color.',
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to create company.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateOwnCompany(e: FormEvent) {
    e.preventDefault();
    if (!myCompany) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/companies/${myCompany.id}`, 'PATCH', editForm);
      setFeedback({ type: 'ok', msg: 'Your company profile has been updated.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to update company profile.' });
    } finally {
      setSubmitting(false);
    }
  }

  function openEditCompany(c: Company) {
    setEditingCompany(c);
    setCompanyEditModal({
      companyCode: c.companyCode,
      companyName: c.companyName,
      currency: c.currency,
      address: c.address || '',
      phone: c.phone || '',
      email: c.email || '',
      themeColor: c.themeColor || '#0F2D59',
      status: c.status,
      subscriptionEndsAt: c.subscriptionEndsAt || '',
    });
  }

  async function handleSaveCompanyModal(e: FormEvent) {
    e.preventDefault();
    if (!editingCompany) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/companies/${editingCompany.id}`, 'PATCH', companyEditModal);
      setEditingCompany(null);
      setFeedback({ type: 'ok', msg: `Updated ${companyEditModal.companyName} and system color.` });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to update company.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteCompany(c: Company) {
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/companies/${c.id}`, 'DELETE');
      setConfirmDeleteCompany(null);
      setFeedback({
        type: 'ok',
        msg: `${c.companyName} moved to Data Recovery. You can restore or permanently delete it there.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to delete company.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">Multi-Company Ownership, System Colors &amp; Tenant CRUD</p>
        <h1 className="text-xl font-semibold text-slate-900 mt-0.5">Company Management</h1>
      </div>

      {feedback && (
        <div role="alert" className={`p-3 rounded-md border text-xs ${feedback.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'}`}>
          {feedback.msg}
        </div>
      )}

      {isLoanOfficer ? (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-xs text-amber-900">
          Company registration and ownership controls are restricted from the Loan Officer role.
        </div>
      ) : myCompany ? (
        <form onSubmit={handleUpdateOwnCompany} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Manage Your Company Profile ({myCompany.companyCode})
            </h2>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
              <span
                className="w-3 h-3 rounded-full border border-slate-300"
                style={{ backgroundColor: myCompany.themeColor || '#0F2D59' }}
              />
              Assigned Theme Color
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input required placeholder="Company Legal Name *" value={editForm.companyName} onChange={(e) => setEditForm({ ...editForm, companyName: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <select aria-label="Company currency" value={editForm.currency} onChange={(e) => setEditForm({ ...editForm, currency: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md bg-white">
              <option value="TZS">TZS</option>
              <option value="USD">USD</option>
              <option value="KES">KES</option>
              <option value="UGX">UGX</option>
              <option value="GBP">GBP</option>
              <option value="EUR">EUR</option>
            </select>
            <input placeholder="Company Contact Email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <input placeholder="Office Phone" value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <input placeholder="Headquarters Address" value={editForm.address} onChange={(e) => setEditForm({ ...editForm, address: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <button type="submit" disabled={submitting} className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 cursor-pointer">
              {submitting ? 'Saving...' : 'Save Company Profile'}
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">Create New Company (root_mandate)</h2>
            <span className="text-[11px] text-slate-500">
              Assign a custom system color per company
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input required placeholder="Code (e.g. KLM)" value={form.companyCode} onChange={(e) => setForm({ ...form, companyCode: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md font-mono" />
            <input required placeholder="Company Legal Name *" value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <select aria-label="Currency" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md bg-white">
              <option value="TZS">TZS</option>
              <option value="USD">USD</option>
              <option value="KES">KES</option>
              <option value="UGX">UGX</option>
              <option value="GBP">GBP</option>
              <option value="EUR">EUR</option>
            </select>
            <input placeholder="Headquarters Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <input placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <div className="flex items-center gap-2 border border-slate-200 rounded-md px-2.5 py-1.5">
              <span className="text-[11px] font-medium text-slate-600 shrink-0">Color:</span>
              <input
                type="color"
                aria-label="Company system color"
                value={form.themeColor}
                onChange={(e) => setForm({ ...form, themeColor: e.target.value })}
                className="w-7 h-6 rounded border border-slate-200 cursor-pointer shrink-0"
              />
              <div className="flex items-center gap-1 overflow-x-auto">
                {COMPANY_COLOR_PRESETS.slice(0, 5).map((preset) => (
                  <button
                    key={preset.hex}
                    type="button"
                    title={preset.label}
                    onClick={() => setForm({ ...form, themeColor: preset.hex })}
                    className={`w-4 h-4 rounded-full cursor-pointer border ${form.themeColor === preset.hex ? 'border-slate-900 scale-110' : 'border-white'}`}
                    style={{ backgroundColor: preset.hex }}
                  />
                ))}
              </div>
            </div>
          </div>
          <div className="flex justify-end">
            <button type="submit" disabled={submitting} className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 cursor-pointer">
              {submitting ? 'Creating...' : 'Create Company'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
              <th className="py-2.5 px-4">Code</th>
              <th className="py-2.5 px-4">Company Name</th>
              <th className="py-2.5 px-4">Color</th>
              <th className="py-2.5 px-4">Currency</th>
              <th className="py-2.5 px-4">Owner</th>
              <th className="py-2.5 px-4">Subscription</th>
              <th className="py-2.5 px-4">Status</th>
              {!isLoanOfficer && <th className="py-2.5 px-4 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {companies.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50/60">
                <td className="py-2.5 px-4 font-mono font-medium text-slate-900">{c.companyCode}</td>
                <td className="py-2.5 px-4 font-medium text-slate-900">{c.companyName}</td>
                <td className="py-2.5 px-4">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-600">
                    <span
                      className="w-4 h-4 rounded border border-slate-200"
                      style={{ backgroundColor: c.themeColor || '#0F2D59' }}
                    />
                    {c.themeColor || '#0F2D59'}
                  </span>
                </td>
                <td className="py-2.5 px-4 font-mono">{c.currency}</td>
                <td className="py-2.5 px-4 text-slate-700">{c.ownerEmail || 'Central Managed'}</td>
                <td className="py-2.5 px-4 text-[11px] text-slate-600">
                  <span className="block font-medium">{c.subscriptionPeriodLabel || 'Unlimited'}</span>
                  {c.subscriptionEndsAt && <span className="font-mono text-slate-500">Exp: {c.subscriptionEndsAt}</span>}
                </td>
                <td className={`py-2.5 px-4 ${getStatusLabelStyle(c.status)}`}>{c.status}</td>
                {!isLoanOfficer && (
                  <td className="py-2.5 px-4 text-right space-x-2 whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openEditCompany(c)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 font-semibold cursor-pointer"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>Edit</span>
                    </button>
                    {isRootMandate && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCompany(c)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-semibold cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Edit Company Modal (with System Color Selector) */}
      {editingCompany && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCompanyModal}
            className="bg-white rounded-xl max-w-lg w-full p-6 space-y-4 text-xs shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                Edit Company — {editingCompany.companyCode}
              </h3>
              <button type="button" onClick={() => setEditingCompany(null)} className="text-slate-500 hover:text-slate-900 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Company Code</label>
                <input
                  required
                  disabled={!isRootMandate}
                  value={companyEditModal.companyCode}
                  onChange={(e) => setCompanyEditModal({ ...companyEditModal, companyCode: e.target.value.toUpperCase() })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Currency</label>
                <select
                  value={companyEditModal.currency}
                  onChange={(e) => setCompanyEditModal({ ...companyEditModal, currency: e.target.value })}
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
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Company Name</label>
                <input
                  required
                  value={companyEditModal.companyName}
                  onChange={(e) => setCompanyEditModal({ ...companyEditModal, companyName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Phone</label>
                <input
                  value={companyEditModal.phone}
                  onChange={(e) => setCompanyEditModal({ ...companyEditModal, phone: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Email</label>
                <input
                  value={companyEditModal.email}
                  onChange={(e) => setCompanyEditModal({ ...companyEditModal, email: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">Address</label>
                <input
                  value={companyEditModal.address}
                  onChange={(e) => setCompanyEditModal({ ...companyEditModal, address: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-md"
                />
              </div>
              {isRootMandate && (
                <>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Status</label>
                    <select
                      value={companyEditModal.status}
                      onChange={(e) => setCompanyEditModal({ ...companyEditModal, status: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
                    >
                      <option value="ACTIVE">ACTIVE</option>
                      <option value="PENDING_APPROVAL">PENDING_APPROVAL</option>
                      <option value="SUSPENDED">SUSPENDED</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Subscription Expiry</label>
                    <input
                      type="date"
                      value={companyEditModal.subscriptionEndsAt}
                      onChange={(e) => setCompanyEditModal({ ...companyEditModal, subscriptionEndsAt: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2 space-y-2 pt-1 border-t border-slate-100">
                    <label className="block font-semibold text-slate-700">
                      Company System Color (Selected by root_mandate)
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="color"
                        value={companyEditModal.themeColor}
                        onChange={(e) => setCompanyEditModal({ ...companyEditModal, themeColor: e.target.value })}
                        className="w-10 h-8 rounded border border-slate-200 cursor-pointer"
                      />
                      <span className="font-mono text-slate-600">{companyEditModal.themeColor}</span>
                      <div className="flex items-center gap-1.5 ml-2">
                        {COMPANY_COLOR_PRESETS.map((preset) => (
                          <button
                            key={preset.hex}
                            type="button"
                            title={preset.label}
                            onClick={() => setCompanyEditModal({ ...companyEditModal, themeColor: preset.hex })}
                            className={`w-6 h-6 rounded-full cursor-pointer border-2 ${companyEditModal.themeColor.toUpperCase() === preset.hex ? 'border-slate-900 scale-110' : 'border-white shadow-xs'}`}
                            style={{ backgroundColor: preset.hex }}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingCompany(null)} className="px-4 py-2 border border-slate-200 rounded-md cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="px-4 py-2 bg-slate-900 text-white font-semibold rounded-md cursor-pointer disabled:opacity-50">
                {submitting ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Company Confirmation Modal */}
      {confirmDeleteCompany && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-red-700">Move Company to Data Recovery?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              <span className="font-semibold text-slate-900">{confirmDeleteCompany.companyName}</span> will be archived into{' '}
              <span className="font-semibold">Data Recovery</span>. You can restore it or permanently delete it later.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDeleteCompany(null)} className="px-4 py-2 border border-slate-200 rounded-md text-xs font-semibold cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleDeleteCompany(confirmDeleteCompany)}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-md text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Move to Recovery
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function BranchesPanel({ companies, branches, currentUser, selectedCompanyId, apiCall }: PanelCommonProps) {
  const isLoanOfficer = currentUser.role === 'Loan Officer';
  const defaultCompanyId = selectedCompanyId === 'ALL' ? companies[0]?.id ?? 1 : selectedCompanyId;
  const [form, setForm] = useState({
    companyId: defaultCompanyId,
    branchCode: '',
    branchName: '',
    location: '',
    phone: '',
    managerName: '',
    openingFloat: '0',
  });
  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [branchEditModal, setBranchEditModal] = useState({
    branchCode: '',
    branchName: '',
    location: '',
    phone: '',
    managerName: '',
    status: 'ACTIVE',
  });
  const [confirmDeleteBranch, setConfirmDeleteBranch] = useState<Branch | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall('/api/branches', 'POST', form);
      setForm({ ...form, branchCode: '', branchName: '', location: '', phone: '', managerName: '' });
      setFeedback({ type: 'ok', msg: 'Branch created with dedicated teller cash account.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to create branch.' });
    } finally {
      setSubmitting(false);
    }
  }

  function openEditBranch(b: Branch) {
    setEditingBranch(b);
    setBranchEditModal({
      branchCode: b.branchCode,
      branchName: b.branchName,
      location: b.location,
      phone: b.phone || '',
      managerName: b.managerName || '',
      status: b.status,
    });
  }

  async function handleSaveBranchModal(e: FormEvent) {
    e.preventDefault();
    if (!editingBranch) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/branches/${editingBranch.id}`, 'PATCH', branchEditModal);
      setEditingBranch(null);
      setFeedback({ type: 'ok', msg: `Branch ${branchEditModal.branchName} updated.` });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to update branch.' });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeleteBranch(b: Branch) {
    setSubmitting(true);
    setFeedback(null);
    try {
      await apiCall(`/api/branches/${b.id}`, 'DELETE');
      setConfirmDeleteBranch(null);
      setFeedback({
        type: 'ok',
        msg: `Branch ${b.branchName} moved to Data Recovery.`,
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to delete branch.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">Branch Network, Cash Tills &amp; Full CRUD</p>
        <h1 className="text-xl font-semibold text-slate-900 mt-0.5">Branch Management</h1>
      </div>

      {feedback && (
        <div role="alert" className={`p-3 rounded-md border text-xs ${feedback.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'}`}>
          {feedback.msg}
        </div>
      )}

      {isLoanOfficer ? (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-xs text-amber-900">
          Creating or modifying company branches is restricted to Company Owners and Administrators.
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">Register New Branch</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select value={form.companyId} onChange={(e) => setForm({ ...form, companyId: Number(e.target.value) })} className="px-3 py-2 border border-slate-200 rounded-md bg-white">
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.companyName}</option>
              ))}
            </select>
            <input required placeholder="Branch Code (e.g. APX-ET)" value={form.branchCode} onChange={(e) => setForm({ ...form, branchCode: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md font-mono" />
            <input required placeholder="Branch Name" value={form.branchName} onChange={(e) => setForm({ ...form, branchName: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <input required placeholder="Location / Address" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <input placeholder="Branch Manager" value={form.managerName} onChange={(e) => setForm({ ...form, managerName: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <button type="submit" disabled={submitting} className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 cursor-pointer">
              Create Branch
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
              <th className="py-2.5 px-4">Code</th>
              <th className="py-2.5 px-4">Branch Name</th>
              <th className="py-2.5 px-4">Company</th>
              <th className="py-2.5 px-4">Location</th>
              <th className="py-2.5 px-4">Manager</th>
              <th className="py-2.5 px-4">Status</th>
              {!isLoanOfficer && <th className="py-2.5 px-4 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {branches.map((b) => {
              const comp = companies.find((c) => c.id === b.companyId);
              return (
                <tr key={b.id} className="hover:bg-slate-50/60">
                  <td className="py-2.5 px-4 font-mono font-medium text-slate-900">{b.branchCode}</td>
                  <td className="py-2.5 px-4 font-medium text-slate-900">{b.branchName}</td>
                  <td className="py-2.5 px-4 text-slate-600">{comp?.companyName ?? '—'}</td>
                  <td className="py-2.5 px-4 text-slate-600">{b.location}</td>
                  <td className="py-2.5 px-4 text-slate-600">{b.managerName || '—'}</td>
                  <td className={`py-2.5 px-4 ${getStatusLabelStyle(b.status)}`}>{b.status}</td>
                  {!isLoanOfficer && (
                    <td className="py-2.5 px-4 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEditBranch(b)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 font-semibold cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteBranch(b)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-semibold cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Edit Branch Modal */}
      {editingBranch && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={handleSaveBranchModal} className="bg-white rounded-xl max-w-md w-full p-6 space-y-3 text-xs shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">Edit Branch — {editingBranch.branchCode}</h3>
              <button type="button" onClick={() => setEditingBranch(null)} className="text-slate-500 hover:text-slate-900 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Branch Code</label>
              <input required value={branchEditModal.branchCode} onChange={(e) => setBranchEditModal({ ...branchEditModal, branchCode: e.target.value.toUpperCase() })} className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Branch Name</label>
              <input required value={branchEditModal.branchName} onChange={(e) => setBranchEditModal({ ...branchEditModal, branchName: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Location</label>
              <input required value={branchEditModal.location} onChange={(e) => setBranchEditModal({ ...branchEditModal, location: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Phone</label>
                <input value={branchEditModal.phone} onChange={(e) => setBranchEditModal({ ...branchEditModal, phone: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md" />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Status</label>
                <select value={branchEditModal.status} onChange={(e) => setBranchEditModal({ ...branchEditModal, status: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white">
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Branch Manager</label>
              <input value={branchEditModal.managerName} onChange={(e) => setBranchEditModal({ ...branchEditModal, managerName: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingBranch(null)} className="px-4 py-2 border border-slate-200 rounded-md cursor-pointer">Cancel</button>
              <button type="submit" disabled={submitting} className="px-4 py-2 bg-slate-900 text-white font-semibold rounded-md cursor-pointer disabled:opacity-50">
                {submitting ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Branch Confirmation Modal */}
      {confirmDeleteBranch && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-red-700">Move Branch to Data Recovery?</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              <span className="font-semibold text-slate-900">{confirmDeleteBranch.branchName}</span> will be moved to{' '}
              <span className="font-semibold">Data Recovery</span> for this company. You can restore it or permanently delete it there.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDeleteBranch(null)} className="px-4 py-2 border border-slate-200 rounded-md text-xs font-semibold cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleDeleteBranch(confirmDeleteBranch)}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-md text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Move to Recovery
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 5. EMPLOYEES, RBAC PERMISSIONS & root_mandate APPROVAL GATE
 * ============================================================================ */
export function EmployeesAccessPanel({
  data,
  companies,
  branches,
  currentUser,
  pendingUsers = [],
  selectedCompanyId,
  apiCall,
}: PanelCommonProps) {
  const isRootMandate = isPlatformAdminRole(currentUser.role);
  const isLoanOfficer = currentUser.role === 'Loan Officer';
  const canManageStaff = canManageMidAdminPermissions(currentUser);

  const allRoles = PRIMARY_ROLES.filter((r) =>
    isRootMandate ? true : r !== 'root_mandate' && r !== 'Superadmin',
  );

  const defaultCompanyId = selectedCompanyId === 'ALL' ? companies[0]?.id ?? 1 : selectedCompanyId;
  const defaultBranchId = branches.find((b) => b.companyId === defaultCompanyId)?.id ?? branches[0]?.id ?? 1;
  const [empForm, setEmpForm] = useState({
    companyId: defaultCompanyId,
    branchId: defaultBranchId,
    assignedBranchIds: [defaultBranchId] as number[],
    fullName: '',
    username: '',
    email: '',
    password: '',
    jobTitle: 'Loan Officer',
    role: 'Loan Officer',
  });
  const [showEmpPassword, setShowEmpPassword] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const midAdminUsers = data.users.filter((u) => u.role === 'Mid Admin');
  const [permUserId, setPermUserId] = useState<number | null>(midAdminUsers[0]?.id ?? null);
  const activePermUser =
    data.users.find((u) => u.id === permUserId && u.role === 'Mid Admin') ?? midAdminUsers[0] ?? null;
  const [permDraft, setPermDraft] = useState<MidAdminPermissions>(() =>
    parseMidAdminPermissions(activePermUser?.permissions),
  );
  const [savingPerms, setSavingPerms] = useState(false);
  const [editEmpModal, setEditEmpModal] = useState<{
    id: number;
    companyId: number;
    branchId: number;
    assignedBranchIds: number[];
    fullName: string;
    email: string;
    phone: string;
    jobTitle: string;
    role: string;
    status: string;
  } | null>(null);
  const [resetPwdModal, setResetPwdModal] = useState<{
    emp: Employee;
    newPassword: string;
    confirmPassword: string;
    showPassword: boolean;
  } | null>(null);
  const [savingEmpAction, setSavingEmpAction] = useState(false);

  useEffect(() => {
    setPermDraft(parseMidAdminPermissions(activePermUser?.permissions));
  }, [activePermUser?.id, activePermUser?.permissions]);

  function toggleMidAdminPerm(moduleId: string, action: CrudAction) {
    setPermDraft((prev) => {
      const current = new Set<CrudAction>(prev[moduleId] ?? []);
      if (current.has(action)) current.delete(action);
      else current.add(action);
      return { ...prev, [moduleId]: Array.from(current) };
    });
  }

  async function handleSavePermissions() {
    if (!activePermUser) return;
    setSavingPerms(true);
    setFeedback(null);
    try {
      await apiCall(`/api/users/${activePermUser.id}/permissions`, 'PATCH', {
        permissions: permDraft,
      });
      setFeedback({
        type: 'ok',
        msg: `Updated Mid Admin CRUD permissions for ${activePermUser.displayName || activePermUser.email}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to save permissions.',
      });
    } finally {
      setSavingPerms(false);
    }
  }

  const pendingQueue = (pendingUsers.length > 0 ? pendingUsers : data.users).filter(
    (u) => u.status === 'PENDING_APPROVAL',
  );

  async function handleSaveEmpEdit(e: FormEvent) {
    e.preventDefault();
    if (!editEmpModal) return;
    setSavingEmpAction(true);
    setFeedback(null);
    try {
      const ids =
        editEmpModal.assignedBranchIds.length > 0
          ? editEmpModal.assignedBranchIds
          : [editEmpModal.branchId];
      await apiCall(`/api/employees/${editEmpModal.id}`, 'PATCH', {
        fullName: editEmpModal.fullName,
        email: editEmpModal.email,
        phone: editEmpModal.phone,
        jobTitle: editEmpModal.jobTitle,
        role: editEmpModal.role,
        branchId: ids[0],
        assignedBranchIds: ids,
        status: editEmpModal.status,
      });
      setFeedback({ type: 'ok', msg: `Updated employee profile for ${editEmpModal.fullName}.` });
      setEditEmpModal(null);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to update employee.' });
    } finally {
      setSavingEmpAction(false);
    }
  }

  async function handleResetEmpPassword(e: FormEvent) {
    e.preventDefault();
    if (!resetPwdModal) return;
    if (resetPwdModal.newPassword.length < 6) {
      setFeedback({ type: 'err', msg: 'Password must be at least 6 characters.' });
      return;
    }
    if (resetPwdModal.newPassword !== resetPwdModal.confirmPassword) {
      setFeedback({ type: 'err', msg: 'Passwords do not match.' });
      return;
    }
    setSavingEmpAction(true);
    setFeedback(null);
    try {
      await apiCall(`/api/employees/${resetPwdModal.emp.id}/reset-password`, 'POST', {
        newPassword: resetPwdModal.newPassword,
      });
      setFeedback({
        type: 'ok',
        msg: `Password reset successfully for ${resetPwdModal.emp.fullName} (${resetPwdModal.emp.email}).`,
      });
      setResetPwdModal(null);
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to reset password.' });
    } finally {
      setSavingEmpAction(false);
    }
  }

  async function handleCreateEmp(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      const assignedIds = isBranchAdminRole(empForm.role)
        ? empForm.assignedBranchIds.length > 0
          ? empForm.assignedBranchIds
          : [empForm.branchId]
        : [empForm.branchId];
      const res = (await apiCall('/api/employees', 'POST', {
        ...empForm,
        branchId: assignedIds[0],
        assignedBranchIds: assignedIds,
      })) as {
        pendingRootApproval?: boolean;
      };
      setEmpForm({ ...empForm, fullName: '', username: '', email: '', password: '' });
      setShowEmpPassword(false);
      setFeedback({
        type: 'ok',
        msg: res?.pendingRootApproval
          ? 'Loan Officer registered in PENDING_APPROVAL state.'
          : 'Employee profile & login credentials created and assigned to branch(es).',
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to create employee.' });
    }
  }

  async function handleRootDecision(userId: number, decision: 'APPROVE' | 'REJECT') {
    setBusyId(userId);
    setFeedback(null);
    try {
      await apiCall(`/api/users/${userId}/root-approve`, 'POST', { decision });
      setFeedback({
        type: 'ok',
        msg:
          decision === 'APPROVE'
            ? 'root_mandate approved access. Loan Officer can now sign in and operate branch tasks.'
            : 'Access request rejected and user suspended.',
      });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Approval action failed.' });
    } finally {
      setBusyId(null);
    }
  }

  async function handleRoleChange(userId: number, role: string, companyId: number | null) {
    setFeedback(null);
    try {
      await apiCall(`/api/users/${userId}/role`, 'PATCH', { role, companyId });
      setFeedback({ type: 'ok', msg: 'User access permissions updated and logged.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to update role.' });
    }
  }

  async function handleDeleteEmployee(empId: number, name: string) {
    setBusyId(empId);
    setFeedback(null);
    try {
      await apiCall(`/api/employees/${empId}`, 'DELETE');
      setFeedback({ type: 'ok', msg: `Removed employee profile for ${name}.` });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to delete employee.' });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">
          {isRootMandate
            ? 'Staff Directory, Loan Officer Onboarding & root_mandate Gate'
            : 'Branch Staff Directory & Multi-Branch Admin Assignments'}
        </p>
        <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
          {isRootMandate ? 'Employees & User Access Control' : 'Staff & Branch Access'}
        </h1>
      </div>

      {feedback && (
        <div role="alert" className={`p-3 rounded-md border text-xs ${feedback.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'}`}>
          {feedback.msg}
        </div>
      )}

      {/* 6-Tier Role Hierarchy Overview — visible ONLY to root_mandate/Superadmin */}
      {isRootMandate && (
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <h2 className="text-xs font-semibold text-slate-900 uppercase tracking-wide mb-3">
            System Role Hierarchy
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {PRIMARY_ROLES.map((r) => (
              <div key={r} className="border border-slate-200 rounded-md p-2.5 bg-slate-50/70">
                <p className="font-semibold text-slate-900">{r}</p>
                <p className="text-[11px] text-slate-600 mt-0.5">{getRoleDescription(r)}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* root_mandate Approval Queue — visible ONLY to root_mandate/Superadmin */}
      {isRootMandate && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-amber-50/60">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              root_mandate Access Approval Queue ({pendingQueue.length})
            </h2>
            <p className="text-[11px] text-slate-600">
              Newly invited Loan Officers require root_mandate approval before they can enter the company workspace.
            </p>
          </div>
          {isRootMandate && (
            <span className="text-[11px] font-mono font-semibold text-emerald-800">
              root_mandate Authorized
            </span>
          )}
        </div>
        {pendingQueue.length === 0 ? (
          <p className="p-4 text-xs text-slate-500">No Loan Officers or staff pending root_mandate approval.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Staff Member</th>
                  <th className="py-2.5 px-4">Company &amp; Branch</th>
                  <th className="py-2.5 px-4">Requested Role</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pendingQueue.map((u) => {
                  const comp = companies.find((c) => c.id === u.companyId);
                  const br = branches.find((b) => b.id === u.branchId);
                  return (
                    <tr key={u.id}>
                      <td className="py-2.5 px-4">
                        <p className="font-medium text-slate-900">{u.displayName}</p>
                        <p className="text-[11px] font-mono text-slate-500">{u.email}</p>
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">
                        {comp?.companyName ?? `Company #${u.companyId}`}
                        {br ? ` · ${br.branchName}` : ''}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{u.role}</td>
                      <td className={`py-2.5 px-4 ${getStatusLabelStyle(u.status)}`}>{u.status}</td>
                      <td className="py-2.5 px-4">
                        {isRootMandate ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busyId === u.id}
                              onClick={() => handleRootDecision(u.id, 'APPROVE')}
                              className="px-3 py-1 bg-emerald-700 text-white font-medium rounded hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                            >
                              Approve Access
                            </button>
                            <button
                              type="button"
                              disabled={busyId === u.id}
                              onClick={() => handleRootDecision(u.id, 'REJECT')}
                              className="px-3 py-1 bg-red-700 text-white font-medium rounded hover:bg-red-800 cursor-pointer disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </div>
                        ) : (
                          <span className="text-amber-700 font-medium">Awaiting root_mandate</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      )}

      {!canManageStaff ? (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-xs text-amber-900">
          {isLoanOfficer
            ? 'Loan Officers can operate daily branch lending tasks, but staff onboarding, role edits, and deletions require Company Owner or root_mandate access.'
            : 'Staff onboarding and access edits require Company Owner or Administrator authorization.'}
        </div>
      ) : (
        <form onSubmit={handleCreateEmp} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Add / Invite Employee or Loan Officer
            </h2>
            <span className="text-[11px] font-medium text-emerald-700">
              Staff added here are active immediately (no root_mandate approval needed)
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              aria-label="Employee company"
              value={empForm.companyId}
              onChange={(e) => {
                const cid = Number(e.target.value);
                const br = branches.find((b) => b.companyId === cid);
                const bid = br?.id ?? 1;
                setEmpForm({ ...empForm, companyId: cid, branchId: bid, assignedBranchIds: [bid] });
              }}
              className="px-3 py-2 border border-slate-200 rounded-md bg-white"
            >
              {companies.map((c) => <option key={c.id} value={c.id}>{c.companyName}</option>)}
            </select>
            <select
              aria-label="Employee branch"
              value={empForm.branchId}
              onChange={(e) => {
                const bid = Number(e.target.value);
                setEmpForm({
                  ...empForm,
                  branchId: bid,
                  assignedBranchIds: empForm.assignedBranchIds.includes(bid)
                    ? empForm.assignedBranchIds
                    : [bid, ...empForm.assignedBranchIds],
                });
              }}
              className="px-3 py-2 border border-slate-200 rounded-md bg-white"
            >
              {branches.filter((b) => b.companyId === empForm.companyId).map((b) => (
                <option key={b.id} value={b.id}>{b.branchName}</option>
              ))}
            </select>
            <select
              aria-label="Employee role"
              value={empForm.role}
              onChange={(e) => setEmpForm({ ...empForm, role: e.target.value, jobTitle: e.target.value })}
              className="px-3 py-2 border border-slate-200 rounded-md bg-white"
            >
              {allRoles.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
            {isBranchAdminRole(empForm.role) && (
              <div className="sm:col-span-3 p-3 rounded-md bg-sky-50/70 border border-sky-200 space-y-2">
                <p className="font-medium text-sky-900">
                  Assigned Branches for Branch Admin (select one or more):
                </p>
                <div className="flex flex-wrap gap-3">
                  {branches
                    .filter((b) => b.companyId === empForm.companyId)
                    .map((b) => {
                      const checked = empForm.assignedBranchIds.includes(b.id);
                      return (
                        <label key={b.id} className="inline-flex items-center gap-1.5 cursor-pointer text-slate-800">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const next = checked
                                ? empForm.assignedBranchIds.filter((x) => x !== b.id)
                                : [...empForm.assignedBranchIds, b.id];
                              setEmpForm({
                                ...empForm,
                                assignedBranchIds: next.length > 0 ? next : [b.id],
                                branchId: next.length > 0 ? next[0] : b.id,
                              });
                            }}
                            className="w-3.5 h-3.5 accent-slate-900"
                          />
                          <span>
                            {b.branchName} ({b.branchCode})
                          </span>
                        </label>
                      );
                    })}
                </div>
              </div>
            )}
            <input required placeholder="Full Name *" value={empForm.fullName} onChange={(e) => setEmpForm({ ...empForm, fullName: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <input required type="email" placeholder="Login / Google Email *" value={empForm.email} onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <input placeholder="Username (optional)" value={empForm.username} onChange={(e) => setEmpForm({ ...empForm, username: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <div className="relative">
              <input
                required
                minLength={6}
                type={showEmpPassword ? 'text' : 'password'}
                placeholder="Login Password (min 6 chars) *"
                aria-label="Employee login password"
                value={empForm.password}
                onChange={(e) => setEmpForm({ ...empForm, password: e.target.value })}
                className="w-full px-3 py-2 pr-9 border border-slate-200 rounded-md"
              />
              <button
                type="button"
                onClick={() => setShowEmpPassword((v) => !v)}
                aria-label={showEmpPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {showEmpPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <input required placeholder="Job Title *" value={empForm.jobTitle} onChange={(e) => setEmpForm({ ...empForm, jobTitle: e.target.value })} className="px-3 py-2 border border-slate-200 rounded-md" />
            <button type="submit" className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 cursor-pointer whitespace-nowrap">Add Staff</button>
          </div>
          <p className="text-[11px] text-slate-500">
            Staff can sign in using their email (or optional username) and password above, or with Google Sign-In. Passwords are stored securely with salted hashing.
          </p>
        </form>
      )}

      <div className="space-y-6">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Employee Profiles ({data.employees.length})</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Code</th>
                  <th className="py-2.5 px-4">Name</th>
                  <th className="py-2.5 px-4">Role</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Branch</th>
                  {!isLoanOfficer && <th className="py-2.5 px-4">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.employees.map((e) => {
                  const br = branches.find((b) => b.id === e.branchId);
                  const isSelf = e.email.toLowerCase() === currentUser.email.toLowerCase();
                  return (
                    <tr key={e.id}>
                      <td className="py-2.5 px-4 font-mono">{e.employeeCode}</td>
                      <td className="py-2.5 px-4">
                        <p className="font-medium text-slate-900">{e.fullName}</p>
                        <p className="text-[11px] font-mono text-slate-500">{e.email}</p>
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{e.role}</td>
                      <td className={`py-2.5 px-4 ${getStatusLabelStyle(e.status)}`}>{e.status}</td>
                      <td className="py-2.5 px-4 text-slate-600">
                        {(() => {
                          const assignedIds = parseAssignedBranchIds(e.assignedBranchIds, e.branchId);
                          const labels = assignedIds
                            .map((id) => branches.find((b) => b.id === id)?.branchCode)
                            .filter(Boolean);
                          return labels.length > 0 ? labels.join(', ') : br?.branchCode ?? '—';
                        })()}
                      </td>
                      {!isLoanOfficer && (
                        <td className="py-2.5 px-4">
                          {canManageStaff ? (
                            <div className="flex items-center gap-2.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditEmpModal({
                                    id: e.id,
                                    companyId: e.companyId,
                                    branchId: e.branchId,
                                    assignedBranchIds: parseAssignedBranchIds(e.assignedBranchIds, e.branchId),
                                    fullName: e.fullName,
                                    email: e.email,
                                    phone: e.phone || '',
                                    jobTitle: e.jobTitle,
                                    role: e.role,
                                    status: e.status,
                                  })
                                }
                                className="text-sky-700 hover:underline font-medium cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setResetPwdModal({
                                    emp: e,
                                    newPassword: '',
                                    confirmPassword: '',
                                    showPassword: false,
                                  })
                                }
                                className="text-amber-700 hover:underline font-medium cursor-pointer"
                              >
                                Reset Password
                              </button>
                              {!isSelf && (
                                <button
                                  type="button"
                                  disabled={busyId === e.id}
                                  onClick={() => handleDeleteEmployee(e.id, e.fullName)}
                                  aria-label={`Delete employee ${e.fullName}`}
                                  className="text-red-700 hover:underline font-medium cursor-pointer"
                                >
                                  Delete
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Edit Employee Modal */}
        {editEmpModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <form
              onSubmit={handleSaveEmpEdit}
              className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-lg p-6 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <h3 className="text-sm font-semibold text-slate-900">Edit Employee Profile</h3>
                <button
                  type="button"
                  onClick={() => setEditEmpModal(null)}
                  className="text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Full Name *</label>
                  <input
                    required
                    value={editEmpModal.fullName}
                    onChange={(ev) => setEditEmpModal({ ...editEmpModal, fullName: ev.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Email *</label>
                  <input
                    required
                    type="email"
                    value={editEmpModal.email}
                    onChange={(ev) => setEditEmpModal({ ...editEmpModal, email: ev.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Phone</label>
                  <input
                    value={editEmpModal.phone}
                    onChange={(ev) => setEditEmpModal({ ...editEmpModal, phone: ev.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Job Title *</label>
                  <input
                    required
                    value={editEmpModal.jobTitle}
                    onChange={(ev) => setEditEmpModal({ ...editEmpModal, jobTitle: ev.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Role</label>
                  <select
                    value={editEmpModal.role}
                    onChange={(ev) => setEditEmpModal({ ...editEmpModal, role: ev.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
                  >
                    {allRoles.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Branch</label>
                  <select
                    value={editEmpModal.branchId}
                    onChange={(ev) => setEditEmpModal({ ...editEmpModal, branchId: Number(ev.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
                  >
                    {branches
                      .filter((b) => b.companyId === editEmpModal.companyId)
                      .map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.branchName}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={editEmpModal.status}
                    onChange={(ev) => setEditEmpModal({ ...editEmpModal, status: ev.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
                  >
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="SUSPENDED">SUSPENDED</option>
                    <option value="INACTIVE">INACTIVE</option>
                  </select>
                </div>
                {isBranchAdminRole(editEmpModal.role) && (
                  <div className="sm:col-span-2 p-3 rounded-md bg-sky-50/70 border border-sky-200 space-y-2">
                    <p className="font-medium text-sky-900">
                      Assigned Branches for Branch Admin (select one or more):
                    </p>
                    <div className="flex flex-wrap gap-3">
                      {branches
                        .filter((b) => b.companyId === editEmpModal.companyId)
                        .map((b) => {
                          const checked = editEmpModal.assignedBranchIds.includes(b.id);
                          return (
                            <label key={b.id} className="inline-flex items-center gap-1.5 cursor-pointer text-slate-800">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  const next = checked
                                    ? editEmpModal.assignedBranchIds.filter((x) => x !== b.id)
                                    : [...editEmpModal.assignedBranchIds, b.id];
                                  setEditEmpModal({
                                    ...editEmpModal,
                                    assignedBranchIds: next.length > 0 ? next : [b.id],
                                    branchId: next.length > 0 ? next[0] : b.id,
                                  });
                                }}
                                className="w-3.5 h-3.5 accent-slate-900"
                              />
                              <span>
                                {b.branchName} ({b.branchCode})
                              </span>
                            </label>
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditEmpModal(null)}
                  className="px-3.5 py-2 border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEmpAction}
                  className="px-4 py-2 bg-slate-900 text-white rounded-md font-medium hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {savingEmpAction ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Reset Employee Password Modal */}
        {resetPwdModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
            <form
              onSubmit={handleResetEmpPassword}
              className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-md p-6 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Reset Employee Password</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {resetPwdModal.emp.fullName} · {resetPwdModal.emp.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setResetPwdModal(null)}
                  className="text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">New Password (min 6 chars) *</label>
                  <div className="relative">
                    <input
                      required
                      minLength={6}
                      type={resetPwdModal.showPassword ? 'text' : 'password'}
                      value={resetPwdModal.newPassword}
                      onChange={(ev) => setResetPwdModal({ ...resetPwdModal, newPassword: ev.target.value })}
                      className="w-full px-3 py-2 pr-9 border border-slate-200 rounded-md"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setResetPwdModal({ ...resetPwdModal, showPassword: !resetPwdModal.showPassword })
                      }
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      {resetPwdModal.showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Confirm New Password *</label>
                  <input
                    required
                    minLength={6}
                    type={resetPwdModal.showPassword ? 'text' : 'password'}
                    value={resetPwdModal.confirmPassword}
                    onChange={(ev) => setResetPwdModal({ ...resetPwdModal, confirmPassword: ev.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-md"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setResetPwdModal(null)}
                  className="px-3.5 py-2 border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEmpAction}
                  className="px-4 py-2 bg-amber-600 text-white rounded-md font-medium hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                >
                  {savingEmpAction ? 'Resetting...' : 'Reset Password'}
                </button>
              </div>
            </form>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">Platform Users &amp; Role Assignment</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-4">Email &amp; Status</th>
                  <th className="py-2.5 px-4">Role</th>
                  <th className="py-2.5 px-4">Company Scope</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.users
                  .filter((u) => (isRootMandate ? true : !isPlatformAdminRole(u.role)))
                  .map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 px-4">
                      <p className="font-medium text-slate-900">{u.email}</p>
                      <p className={`text-[11px] ${getStatusLabelStyle(u.status)}`}>{u.status}</p>
                    </td>
                    <td className="py-2.5 px-4">
                      <select
                        aria-label={`Role for ${u.email}`}
                        disabled={!canManageStaff}
                        value={u.role}
                        onChange={(e) => handleRoleChange(u.id, e.target.value, u.companyId)}
                        className="px-2 py-1 border border-slate-200 rounded bg-white text-xs disabled:opacity-60"
                      >
                        {allRoles.map((r) => <option key={r} value={r}>{r}</option>)}
                        {!allRoles.includes(u.role as (typeof PRIMARY_ROLES)[number]) && (
                          <option value={u.role}>{u.role}</option>
                        )}
                      </select>
                    </td>
                    <td className="py-2.5 px-4">
                      <select
                        aria-label={`Company for ${u.email}`}
                        disabled={!isRootMandate}
                        value={u.companyId ?? ''}
                        onChange={(e) =>
                          handleRoleChange(u.id, u.role, e.target.value ? Number(e.target.value) : null)
                        }
                        className="px-2 py-1 border border-slate-200 rounded bg-white text-xs disabled:opacity-60"
                      >
                        {isRootMandate && <option value="">All Companies (Central)</option>}
                        {companies.map((c) => <option key={c.id} value={c.id}>{c.companyName}</option>)}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Mid Admin Granular CRUD Permissions Matrix */}
      {canManageStaff && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-sky-50/60">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-700 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Mid Admin Panel CRUD Permissions
                </h2>
                <p className="text-[11px] text-slate-600">
                  Mid Admins can only perform Create, Read, Update, or Delete actions on panels explicitly granted below.
                </p>
              </div>
            </div>
            {midAdminUsers.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Select Mid Admin user"
                  value={activePermUser?.id ?? ''}
                  onChange={(e) => setPermUserId(Number(e.target.value))}
                  className="px-2.5 py-1.5 text-xs border border-slate-200 rounded bg-white"
                >
                  {midAdminUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName || u.email} ({u.email})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={savingPerms}
                  onClick={handleSavePermissions}
                  className="px-3.5 py-1.5 text-xs font-medium bg-slate-900 text-white rounded hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {savingPerms ? 'Saving...' : 'Save Permissions'}
                </button>
              </div>
            )}
          </div>
          {midAdminUsers.length === 0 ? (
            <p className="p-4 text-xs text-slate-500">
              No users currently have the <strong>Mid Admin</strong> role. Assign a user as <strong>Mid Admin</strong> above to configure their panel CRUD permissions.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-4">Panel / Module</th>
                    <th className="py-2.5 px-4 text-center">Create (C)</th>
                    <th className="py-2.5 px-4 text-center">Read (R)</th>
                    <th className="py-2.5 px-4 text-center">Update (U)</th>
                    <th className="py-2.5 px-4 text-center">Delete (D)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {PANEL_PERMISSION_MODULES.map((mod) => {
                    const acts = permDraft[mod.id] ?? [];
                    return (
                      <tr key={mod.id} className="hover:bg-slate-50/60">
                        <td className="py-2 px-4 font-medium text-slate-800">{mod.label}</td>
                        {(['CREATE', 'READ', 'UPDATE', 'DELETE'] as const).map((act) => (
                          <td key={act} className="py-2 px-4 text-center">
                            <input
                              type="checkbox"
                              aria-label={`${mod.label} ${act}`}
                              checked={acts.includes(act)}
                              onChange={() => toggleMidAdminPerm(mod.id, act)}
                              className="w-4 h-4 accent-slate-900 cursor-pointer"
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200">
          <h2 className="text-sm font-semibold text-slate-900">Authentication &amp; Login History</h2>
        </div>
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
              <th className="py-2.5 px-4">Email</th>
              <th className="py-2.5 px-4">Event</th>
              <th className="py-2.5 px-4">Timestamp</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.loginHistory.slice(0, 15).map((lh) => (
              <tr key={lh.id}>
                <td className="py-2.5 px-4 text-slate-900">{lh.email}</td>
                <td className="py-2.5 px-4 font-mono text-slate-600">{lh.eventType}</td>
                <td className="py-2.5 px-4 font-mono text-slate-500">{lh.timestamp}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ============================================================================
 * 6. AUDIT TRAIL & SYSTEM SETTINGS + BACKUP
 * ============================================================================ */
export function AuditPanel({ data, currentUser, apiCall }: PanelCommonProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  if (currentUser.role === 'Loan Officer') {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-lg p-6 text-xs text-amber-900">
        System Audit Trail is restricted to Company Owners, Administrators, and Auditors.
      </div>
    );
  }

  const deleteMode = resolveAuditDeleteMode(currentUser.role);
  const canDeleteAudit = deleteMode !== 'DENIED';
  const isCompanyOrRoot = deleteMode === 'PERMANENT';

  async function handleDeleteAuditLog(id: number) {
    setDeletingId(id);
    setFeedback(null);
    try {
      const res = (await apiCall(`/api/audit-logs/${id}`, 'DELETE')) as { message?: string };
      setConfirmDeleteId(null);
      setFeedback({
        type: 'ok',
        msg:
          res?.message ||
          (isCompanyOrRoot
            ? 'Audit entry permanently deleted.'
            : 'Removed from Branch Admin view; Company Admin still sees it until they delete it.'),
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to delete audit entry.',
      });
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">
          {deleteMode === 'HIDE_FOR_BRANCH'
            ? 'Branch Compliance Log (removing hides it from Branch view until Company Admin deletes it)'
            : 'Immutable Compliance Ledger'}
        </p>
        <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
          System Audit Trail ({data.auditLogs.length})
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

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Entity &amp; Ref</th>
                <th className="py-2.5 px-4">Actor</th>
                <th className="py-2.5 px-4">Before</th>
                <th className="py-2.5 px-4">After</th>
                <th className="py-2.5 px-4">Timestamp</th>
                {canDeleteAudit && <th className="py-2.5 px-4 text-right">Delete</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.auditLogs.length === 0 ? (
                <tr>
                  <td colSpan={canDeleteAudit ? 7 : 6} className="py-6 px-4 text-center text-slate-500">
                    No audit log entries available.
                  </td>
                </tr>
              ) : (
                data.auditLogs.map((log) => (
                  <tr key={log.id} className={log.hiddenForBranchAdmin ? 'bg-amber-50/40' : undefined}>
                    <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                      <div>{log.action}</div>
                      {isCompanyOrRoot && log.hiddenForBranchAdmin && (
                        <div className="text-[10px] font-sans font-medium text-amber-700 mt-0.5">
                          Removed by Branch Admin
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-700">
                      {log.entityType} · {log.recordId}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{log.actorEmail}</td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 max-w-xs truncate">
                      {log.beforeValue || '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700 max-w-xs truncate">
                      {log.afterValue || '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">
                      {formatEatDateTime(log.timestamp)}
                    </td>
                    {canDeleteAudit && (
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {confirmDeleteId === log.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deletingId === log.id}
                              onClick={() => handleDeleteAuditLog(log.id)}
                              className="px-2 py-1 text-[11px] font-medium bg-red-700 text-white rounded hover:bg-red-800 disabled:opacity-50 cursor-pointer"
                            >
                              {deletingId === log.id ? 'Deleting...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 text-[11px] font-medium text-slate-600 border border-slate-200 rounded hover:bg-slate-50 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(log.id)}
                            aria-label={`Delete audit entry ${log.action} ${log.recordId}`}
                            className="inline-flex items-center gap-1 text-red-700 hover:underline font-medium cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function SettingsPanel({ settings, companies, selectedCompanyId, currentUser, apiCall }: PanelCommonProps) {
  const activeCompany =
    selectedCompanyId === 'ALL'
      ? companies[0] ?? null
      : companies.find((c) => c.id === selectedCompanyId) ?? companies[0] ?? null;
  const [form, setForm] = useState({
    customerIdPrefix: settings?.customerIdPrefix ?? 'CUST',
    loanIdPrefix: settings?.loanIdPrefix ?? 'LN',
    receiptPrefix: settings?.receiptPrefix ?? 'RCP',
    defaultInterestMethod: settings?.defaultInterestMethod ?? 'REDUCING_BALANCE',
    allowOverpayment: settings?.allowOverpayment ?? false,
    inactivityTimeoutMinutes: settings?.inactivityTimeoutMinutes ?? 30,
  });
  const [langPref, setLangPref] = useState<SupportedLanguage>(normalizeLanguage(activeCompany?.language));
  const [currencyPref, setCurrencyPref] = useState<string>(
    activeCompany?.currency ?? getDefaultCurrencyForLanguage(normalizeLanguage(activeCompany?.language)),
  );
  const [savingLang, setSavingLang] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [backupSummary, setBackupSummary] = useState<string | null>(null);

  useEffect(() => {
    if (activeCompany) {
      const nextLang = normalizeLanguage(activeCompany.language);
      setLangPref(nextLang);
      setCurrencyPref(activeCompany.currency || getDefaultCurrencyForLanguage(nextLang));
    }
  }, [activeCompany?.id, activeCompany?.language, activeCompany?.currency]);

  if (currentUser.role === 'Loan Officer') {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-lg p-6 text-xs text-amber-900">
        System Settings and Database Backup Exports are restricted from the Loan Officer role.
      </div>
    );
  }

  async function handleSaveLanguageCurrency(e: FormEvent) {
    e.preventDefault();
    if (!activeCompany) return;
    setSavingLang(true);
    setFeedback(null);
    try {
      await apiCall(`/api/companies/${activeCompany.id}`, 'PATCH', {
        language: langPref,
        currency: currencyPref,
      });
      setFeedback({
        type: 'ok',
        msg: `Updated ${activeCompany.companyName}: Language = ${LANGUAGE_OPTIONS.find((l) => l.code === langPref)?.label}, Currency = ${currencyPref}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to update language & currency.',
      });
    } finally {
      setSavingLang(false);
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    try {
      await apiCall('/api/settings', 'PATCH', form);
      setFeedback({ type: 'ok', msg: 'System settings saved.' });
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Failed to save settings.' });
    }
  }

  async function handleExportBackup() {
    setFeedback(null);
    try {
      const payload = (await apiCall('/api/backup/export', 'GET')) as {
        exportedAt: string;
        counts: Record<string, number>;
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `meridian-ledger-backup-${getEatTodayIso()}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBackupSummary(
        `Verified snapshot (${payload.exportedAt.slice(0, 19)}Z): ${payload.counts.companies} companies, ${payload.counts.customers} customers, ${payload.counts.loans} loans, ${payload.counts.journalLines} journal lines.`,
      );
    } catch (err) {
      setFeedback({ type: 'err', msg: err instanceof Error ? err.message : 'Backup export failed.' });
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-slate-500">Global Configuration &amp; Recovery</p>
        <h1 className="text-xl font-semibold text-slate-900 mt-0.5">System Settings &amp; Backup</h1>
      </div>

      {feedback && (
        <div role="alert" className={`p-3 rounded-md border text-xs ${feedback.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-red-50 border-red-200 text-red-700'}`}>
          {feedback.msg}
        </div>
      )}

      {activeCompany && (
        <form
          onSubmit={handleSaveLanguageCurrency}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {t(langPref, 'languageAndCurrency')}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {activeCompany.companyName} ({activeCompany.companyCode}) — selecting a language automatically recommends its paired currency.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="set-lang">
                {t(langPref, 'selectLanguage')}
              </label>
              <select
                id="set-lang"
                value={langPref}
                onChange={(e) => {
                  const nextLang = normalizeLanguage(e.target.value);
                  setLangPref(nextLang);
                  setCurrencyPref(getDefaultCurrencyForLanguage(nextLang));
                }}
                className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>
                    {opt.label} ({opt.nativeLabel})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="set-lang-currency">
                {t(langPref, 'selectCurrency')}
              </label>
              <select
                id="set-lang-currency"
                value={currencyPref}
                onChange={(e) => setCurrencyPref(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white font-mono"
              >
                {getCurrenciesForLanguage(langPref).map((cur) => (
                  <option key={cur.code} value={cur.code}>
                    {cur.label}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={savingLang}
              className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              {savingLang ? 'Saving...' : t(langPref, 'savePreferences')}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-6 space-y-4 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">Numbering &amp; Interest Policy</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="set-cust">Customer ID Prefix</label>
              <input id="set-cust" value={form.customerIdPrefix} onChange={(e) => setForm({ ...form, customerIdPrefix: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="set-loan">Loan ID Prefix</label>
              <input id="set-loan" value={form.loanIdPrefix} onChange={(e) => setForm({ ...form, loanIdPrefix: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="set-rcp">Receipt Prefix</label>
              <input id="set-rcp" value={form.receiptPrefix} onChange={(e) => setForm({ ...form, receiptPrefix: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono" />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="set-int">Default Interest Method</label>
              <select id="set-int" value={form.defaultInterestMethod} onChange={(e) => setForm({ ...form, defaultInterestMethod: e.target.value })} className="w-full px-3 py-2 border border-slate-200 rounded-md bg-white">
                <option value="REDUCING_BALANCE">Reducing Balance</option>
                <option value="FLAT">Flat Interest</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1" htmlFor="set-timeout">Inactivity Timeout (mins)</label>
              <input id="set-timeout" type="number" min="5" value={form.inactivityTimeoutMinutes} onChange={(e) => setForm({ ...form, inactivityTimeoutMinutes: Number(e.target.value) })} className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono" />
            </div>
            <label className="flex items-center gap-2 pt-5 cursor-pointer">
              <input type="checkbox" checked={form.allowOverpayment} onChange={(e) => setForm({ ...form, allowOverpayment: e.target.checked })} />
              <span>Allow Policy-Controlled Overpayments</span>
            </label>
          </div>
          <button type="submit" className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 cursor-pointer">
            Save Configuration
          </button>
        </form>

        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4 text-xs">
          <h2 className="text-sm font-semibold text-slate-900">PostgreSQL Database Backup &amp; Recovery Check</h2>
          <p className="text-slate-600 leading-relaxed">
            Download a full encrypted-in-transit JSON ledger snapshot containing companies, branches,
            customers, loan applications, active loans, disbursements, repayments, and double-entry
            journal lines for archival verification.
          </p>
          <button
            type="button"
            onClick={handleExportBackup}
            className="px-4 py-2 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 flex items-center gap-2 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Verified Database Snapshot</span>
          </button>
          {backupSummary && (
            <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono">
              {backupSummary}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
