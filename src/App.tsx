import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { Bell, Building2, Clock, LogOut, Menu, ShieldAlert } from 'lucide-react';
import {
  PendingVerificationError,
  auth,
  authFetch,
  logOut,
  loginWithUsernamePassword,
  signInWithEmailPassword,
  signInWithGoogle,
  signUpWithEmailPassword,
} from './lib/firebase';
import {
  isBranchAdminRole,
  isPlatformAdminRole,
  parseAssignedBranchIds,
} from './lib/loanEngine';
import { getEatTodayIso } from './lib/eatTime';
import { normalizeLanguage, t } from './lib/i18n';
import { AuthGate, type ExternalCompanyRegistrationInput } from './components/AuthGate';
import { PendingSubscriptionScreen } from './components/PendingSubscriptionScreen';
import { SidebarNav } from './components/SidebarNav';
import { TopMenuBar, type DocumentMode } from './components/TopMenuBar';
import { DashboardPanel } from './components/DashboardPanel';
import {
  AdvertisedCustomersPanel,
  CustomerPlanCalculatorPanel,
  LoanCalculatorPanel,
  MessagesPanel,
  ProcessLoanPanel,
} from './components/CalculatorAndPipelinePanels';
import {
  AlertsPanel,
  DisbursementPanel,
  LoanManagementPanel,
  RepaymentsPanel,
} from './components/OperationsPanels';
import {
  CollateralPanel,
  CollectionsPanel,
  CustomerLoansReportPanel,
  CustomerStatementPanel,
  DocumentsPanel,
  MonitoringPanel,
} from './components/PortfolioPanels';
import {
  AuditPanel,
  BranchesPanel,
  CompaniesPanel,
  EmployeesAccessPanel,
  FinancePanel,
  ReconciliationPanel,
  ReportsPanel,
  SettingsPanel,
} from './components/FinanceAdminPanels';
import {
  DataRecoveryPanel,
  MyProfilePanel,
  SubscriptionsPanel,
} from './components/PlatformPanels';
import type {
  Branch,
  Company,
  LoanApplicationPrefill,
  NavPanelId,
  OfficeReportId,
  PendingSubscriptionInfo,
  SystemSettings,
  UserProfile,
  WorkspaceData,
} from './types/lrms';

const PANEL_TITLES: Record<NavPanelId, string> = {
  dashboard: 'Executive Dashboard',
  alerts: 'Alerts & Maturity Notices',
  customers: 'Process Loan & Customers',
  'plan-calculator': 'Customer Plan Calculator',
  'loan-calculator': 'Loan Calculator',
  'process-loan': 'Process Loan & Customers',
  'advertised-customers': 'Advertised Customer Leads',
  'loans-manage': 'Loan Products & Register',
  assessment: 'Process Loan & Customers',
  approval: 'Loan Products & Register',
  disbursement: 'Disbursement Records',
  repayments: 'Loan Payment & Reversals',
  monitoring: 'Loan Monitoring',
  collateral: 'Collateral & Guarantors',
  collections: 'Collections & Arrears',
  documents: 'Payment Receipts & Documents',
  'customer-loans-report': 'Customer Loans Report',
  'customer-statement': 'Customer Statement',
  finance: 'Office Transaction',
  reconciliation: 'Treasury & Trial Balance',
  reports: 'Office Reports',
  messages: 'Message Center',
  companies: 'Company Management',
  branches: 'Branch Management',
  'employees-access': 'Employees & Access Control',
  audit: 'Audit Trail',
  settings: 'System Settings & Backup',
  subscriptions: 'Subscriptions & Payment Accounts',
  'data-recovery': 'Data Recovery Center',
  profile: 'My Profile & Password',
};

function CompanySelfRegistrationGate({
  userEmail,
  initialValues,
  initialError,
  onRegister,
  onSignOut,
}: {
  userEmail: string;
  initialValues?: Partial<ExternalCompanyRegistrationInput> | null;
  initialError?: string | null;
  onRegister: (payload: Record<string, unknown>) => Promise<void>;
  onSignOut: () => void;
}) {
  const [form, setForm] = useState({
    adminName: initialValues?.adminName ?? '',
    companyCode: initialValues?.companyCode ?? '',
    companyName: initialValues?.companyName ?? '',
    currency: initialValues?.currency ?? 'TZS',
    branchName: initialValues?.branchName ?? 'Headquarters Branch',
    location: initialValues?.location ?? '',
    address: '',
    phone: initialValues?.phone ?? '',
    openingFloat: initialValues?.openingFloat ?? '50000',
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await onRegister({ ...form, email: userEmail });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Company registration failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <div className="w-full max-w-xl bg-white border border-slate-200 rounded-lg shadow-xs overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-md bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-slate-900">
                Register Your Company
              </h1>
              <p className="text-xs text-slate-500">
                Signed in as {userEmail} · You will become the Company Owner
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md cursor-pointer"
          >
            Sign Out
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-xs">
          {error && (
            <div role="alert" className="p-3 rounded-md bg-red-50 border border-red-200 text-red-700">
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="onb-code" className="block font-medium text-slate-700 mb-1">
                Company Code *
              </label>
              <input
                id="onb-code"
                required
                placeholder="e.g. KLM"
                value={form.companyCode}
                onChange={(e) => setForm({ ...form, companyCode: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
              />
            </div>
            <div>
              <label htmlFor="onb-curr" className="block font-medium text-slate-700 mb-1">
                Operating Currency *
              </label>
              <select
                id="onb-curr"
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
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
              <label htmlFor="onb-name" className="block font-medium text-slate-700 mb-1">
                Company Legal Name *
              </label>
              <input
                id="onb-name"
                required
                placeholder="e.g. Kilimanjaro Microfinance Ltd"
                value={form.companyName}
                onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="onb-branch" className="block font-medium text-slate-700 mb-1">
                First HQ Branch Name
              </label>
              <input
                id="onb-branch"
                value={form.branchName}
                onChange={(e) => setForm({ ...form, branchName: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="onb-loc" className="block font-medium text-slate-700 mb-1">
                City / Branch Location
              </label>
              <input
                id="onb-loc"
                placeholder="e.g. Dar es Salaam"
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="onb-phone" className="block font-medium text-slate-700 mb-1">
                Office Phone
              </label>
              <input
                id="onb-phone"
                placeholder="+255..."
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="onb-float" className="block font-medium text-slate-700 mb-1">
                Opening Teller &amp; Bank Float
              </label>
              <input
                id="onb-float"
                type="number"
                min="0"
                step="100"
                value={form.openingFloat}
                onChange={(e) => setForm({ ...form, openingFloat: e.target.value })}
                className="w-full px-3 py-2 border border-slate-200 rounded-md font-mono"
              />
            </div>
          </div>

          <p className="text-[11px] text-slate-500">
            Once registered, you can add Loan Officers and branch staff inside Administration → Employees &amp; Access. Any new Loan Officer will await root_mandate approval before signing in.
          </p>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 bg-slate-900 text-white font-medium rounded-md hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
          >
            {submitting ? 'Provisioning Company Tenant...' : 'Register Company & Enter as Company Owner'}
          </button>
        </form>
      </div>
    </div>
  );
}

export default function App() {
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [customUser, setCustomUser] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [pendingSubscription, setPendingSubscription] =
    useState<PendingSubscriptionInfo | null>(null);

  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [allCompaniesForIntercompany, setAllCompaniesForIntercompany] = useState<Company[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [pendingUsers, setPendingUsers] = useState<UserProfile[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [workspaceData, setWorkspaceData] = useState<WorkspaceData | null>(null);
  const [workspaceGate, setWorkspaceGate] = useState<{ code: string; message: string } | null>(null);

  const [selectedCompanyId, setSelectedCompanyId] = useState<number | 'ALL'>('ALL');
  const [selectedBranchId, setSelectedBranchId] = useState<number | 'ALL'>('ALL');
  const [activePanel, setActivePanel] = useState<NavPanelId>('dashboard');
  const [activeReport, setActiveReport] = useState<OfficeReportId>('loans-report');
  const [activeDocMode, setActiveDocMode] = useState<DocumentMode>('statement');
  const [targetLoanId, setTargetLoanId] = useState<number | null>(null);
  const [targetReceiptId, setTargetReceiptId] = useState<number | null>(null);
  const [prefillApp, setPrefillApp] = useState<LoanApplicationPrefill | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const pendingHomepageRegRef = useRef<ExternalCompanyRegistrationInput | null>(null);
  const [prefillRegState, setPrefillRegState] =
    useState<Partial<ExternalCompanyRegistrationInput> | null>(null);
  const [registrationGateError, setRegistrationGateError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4500);
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFbUser(user);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  const loadWorkspace = useCallback(
    async (compScope: number | 'ALL', branchScope: number | 'ALL') => {
      setWorkspaceLoading(true);
      setWorkspaceError(null);
      setWorkspaceGate(null);
      try {
        let bootRes = await authFetch('/api/bootstrap');
        let bootJson = await bootRes.json();
        if (!bootRes.ok) {
          throw new Error(bootJson.error || 'Failed to load user bootstrap.');
        }

        const pendingReg = pendingHomepageRegRef.current;
        if (pendingReg) {
          pendingHomepageRegRef.current = null;
          if (!bootJson.user.companyId && bootJson.user.role === 'Prospective Owner') {
            const regRes = await authFetch('/api/companies/register', {
              method: 'POST',
              body: JSON.stringify({
                adminName: pendingReg.adminName,
                companyCode: pendingReg.companyCode,
                companyName: pendingReg.companyName,
                currency: pendingReg.currency,
                branchName: pendingReg.branchName,
                location: pendingReg.location,
                phone: pendingReg.phone,
                openingFloat: pendingReg.openingFloat,
                email: bootJson.user.email,
              }),
            });
            const regJson = await regRes.json();
            if (!regRes.ok) {
              setPrefillRegState(pendingReg);
              setRegistrationGateError(regJson.error || 'Company registration failed.');
            } else {
              setPrefillRegState(null);
              setRegistrationGateError(null);
              bootRes = await authFetch('/api/bootstrap');
              bootJson = await bootRes.json();
              if (!bootRes.ok) {
                throw new Error(bootJson.error || 'Failed to refresh company bootstrap.');
              }
            }
          }
        }

        const user: UserProfile = bootJson.user;
        setCurrentUser(user);
        setCompanies(bootJson.companies);
        setAllCompaniesForIntercompany(bootJson.allCompaniesForIntercompany);
        setBranches(bootJson.branches);
        setPendingUsers(bootJson.pendingUsers ?? []);
        setSettings(bootJson.settings);

        const effectiveComp =
          !isPlatformAdminRole(user.role) && user.companyId
            ? user.companyId
            : compScope;
        if (effectiveComp !== compScope) {
          setSelectedCompanyId(effectiveComp);
        }

        const qs = new URLSearchParams();
        qs.set('companyId', String(effectiveComp));
        if (branchScope !== 'ALL') qs.set('branchId', String(branchScope));

        const wsRes = await authFetch(`/api/workspace?${qs.toString()}`);
        const wsJson = await wsRes.json();
        if (!wsRes.ok) {
          if (
            wsRes.status === 403 &&
            (wsJson.code === 'PENDING_ROOT_APPROVAL' ||
              wsJson.code === 'NEEDS_COMPANY_REGISTRATION' ||
              wsJson.code === 'ACCOUNT_SUSPENDED')
          ) {
            setWorkspaceGate({
              code: wsJson.code,
              message: wsJson.error || 'Access restricted.',
            });
            setWorkspaceData(null);
            return;
          }
          throw new Error(wsJson.error || 'Failed to load workspace records.');
        }
        setWorkspaceData(wsJson);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : 'Unable to load workspace.');
      } finally {
        setWorkspaceLoading(false);
      }
    },
    [],
  );

  const isAuthenticated = Boolean(fbUser || customUser);

  useEffect(() => {
    if (isAuthenticated) {
      loadWorkspace(selectedCompanyId, selectedBranchId);
    } else {
      setWorkspaceData(null);
      setCurrentUser(null);
      setWorkspaceGate(null);
    }
  }, [isAuthenticated, selectedCompanyId, selectedBranchId, loadWorkspace]);

  async function handleSignInGoogle() {
    setAuthLoading(true);
    setAuthError(null);
    pendingHomepageRegRef.current = null;
    setCustomUser(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleSignInEmail(identifier: string, password: string) {
    setAuthLoading(true);
    setAuthError(null);
    pendingHomepageRegRef.current = null;
    const trimmed = identifier.trim();
    try {
      const resp = await loginWithUsernamePassword(trimmed, password);
      setPendingSubscription(null);
      setCustomUser(resp.user as unknown as UserProfile);
      return;
    } catch (dbErr) {
      if (dbErr instanceof PendingVerificationError) {
        setCustomUser(null);
        setAuthError(null);
        setPendingSubscription(dbErr.pendingSubscription as unknown as PendingSubscriptionInfo);
        return;
      }
      // Only fall back to Firebase Auth when the user entered an email address
      if (!trimmed.includes('@')) {
        setAuthError(dbErr instanceof Error ? dbErr.message : 'Invalid username or password.');
        return;
      }
      try {
        setCustomUser(null);
        setPendingSubscription(null);
        await signInWithEmailPassword(trimmed, password);
      } catch (fbErr) {
        setAuthError(
          fbErr instanceof Error
            ? fbErr.message
            : dbErr instanceof Error
              ? dbErr.message
              : 'Sign-In failed.',
        );
      }
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleRegisterWithEmail(input: ExternalCompanyRegistrationInput) {
    setAuthLoading(true);
    setAuthError(null);
    pendingHomepageRegRef.current = input;
    try {
      await signUpWithEmailPassword(input.email, input.password, input.adminName);
    } catch (err) {
      pendingHomepageRegRef.current = null;
      setAuthError(err instanceof Error ? err.message : 'Account registration failed.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleRegisterWithGoogle(input: ExternalCompanyRegistrationInput) {
    setAuthLoading(true);
    setAuthError(null);
    pendingHomepageRegRef.current = input;
    try {
      await signInWithGoogle();
    } catch (err) {
      pendingHomepageRegRef.current = null;
      setAuthError(err instanceof Error ? err.message : 'Google registration failed.');
    } finally {
      setAuthLoading(false);
    }
  }

  async function apiCall(url: string, method: string, body?: unknown) {
    const res = await authFetch(url, {
      method,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const json = await res.json();
    if (!res.ok) {
      throw new Error(json.error || `Request failed (${res.status})`);
    }
    if (method !== 'GET') {
      await loadWorkspace(selectedCompanyId, selectedBranchId);
    }
    return json;
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-xs text-slate-500">
        Initializing secure session...
      </div>
    );
  }

  if (!isAuthenticated) {
    if (pendingSubscription) {
      return (
        <PendingSubscriptionScreen
          info={pendingSubscription}
          onUpdated={(updated) => setPendingSubscription(updated)}
          onBackToSignIn={() => {
            setPendingSubscription(null);
            setAuthError(null);
          }}
        />
      );
    }
    return (
      <AuthGate
        onSignInGoogle={handleSignInGoogle}
        onSignInEmail={handleSignInEmail}
        onRegisterWithEmail={handleRegisterWithEmail}
        onRegisterWithGoogle={handleRegisterWithGoogle}
        loading={authLoading}
        error={authError}
      />
    );
  }

  if (workspaceGate?.code === 'NEEDS_COMPANY_REGISTRATION' && currentUser) {
    return (
      <CompanySelfRegistrationGate
        userEmail={currentUser.email}
        initialValues={prefillRegState}
        initialError={registrationGateError}
        onRegister={async (payload) => {
          await apiCall('/api/companies/register', 'POST', payload);
          setPrefillRegState(null);
          setRegistrationGateError(null);
        }}
        onSignOut={() => logOut()}
      />
    );
  }

  if (workspaceGate?.code === 'PENDING_ROOT_APPROVAL' || workspaceGate?.code === 'ACCOUNT_SUSPENDED') {
    const isPending = workspaceGate.code === 'PENDING_ROOT_APPROVAL';
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-7 space-y-5 text-center">
          <div className="w-11 h-11 rounded-md bg-amber-100 text-amber-800 flex items-center justify-center mx-auto">
            {isPending ? <Clock className="w-5 h-5" /> : <ShieldAlert className="w-5 h-5 text-red-700" />}
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base font-semibold text-slate-900">
              {isPending ? 'Awaiting root_mandate Access Approval' : 'Account Access Suspended'}
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">{workspaceGate.message}</p>
          </div>
          {currentUser && (
            <div className="bg-slate-50 border border-slate-200 rounded-md p-3 text-left text-xs space-y-1">
              <p>
                <span className="text-slate-500">Signed-in Email:</span>{' '}
                <span className="font-mono text-slate-900">{currentUser.email}</span>
              </p>
              <p>
                <span className="text-slate-500">Assigned Role:</span>{' '}
                <span className="font-medium text-slate-900">{currentUser.role}</span>
              </p>
              <p>
                <span className="text-slate-500">Account Status:</span>{' '}
                <span className="font-mono font-semibold text-amber-700">{currentUser.status}</span>
              </p>
            </div>
          )}
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => loadWorkspace(selectedCompanyId, selectedBranchId)}
              className="px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 cursor-pointer"
            >
              Refresh Status
            </button>
            <button
              type="button"
              onClick={() => logOut()}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const scopedBranches =
    selectedCompanyId === 'ALL'
      ? branches
      : branches.filter((b) => b.companyId === selectedCompanyId);

  const overdueSchedCount =
    workspaceData?.schedules.filter(
      (s) => s.status !== 'PAID' && s.dueDate < (workspaceData?.eatToday || getEatTodayIso()),
    ).length ?? 0;
  const overdueLoansCount =
    workspaceData?.loans.filter((l) => l.status === 'IN_ARREARS').length ?? 0;
  const unreadMessagesCount =
    workspaceData?.messages.filter((m) => !m.isRead).length ?? 0;
  const alertCount = overdueSchedCount;
  const pendingRootApprovalsCount = pendingUsers.filter((u) => u.status === 'PENDING_APPROVAL').length;
  const pendingCompanyCount = companies.filter(
    (c) => c.status === 'PENDING_APPROVAL' || c.subscriptionStatus === 'PENDING_PAYMENT',
  ).length;

  const activeCompanyObj =
    selectedCompanyId === 'ALL'
      ? undefined
      : companies.find((c) => c.id === selectedCompanyId);
  const activeCompanyName = activeCompanyObj
    ? activeCompanyObj.companyName
    : selectedCompanyId === 'ALL'
      ? 'All Companies'
      : 'Company';
  const activeCompanyThemeColor = activeCompanyObj?.themeColor || '#0F2D59';
  const activeCompanyLanguage = normalizeLanguage(activeCompanyObj?.language ?? companies[0]?.language);
  const assignedBranchIds = isBranchAdminRole(currentUser?.role)
    ? parseAssignedBranchIds(currentUser?.assignedBranchIds, currentUser?.branchId)
    : currentUser?.branchId
      ? [currentUser.branchId]
      : [];
  const isMultiBranchAdmin =
    isBranchAdminRole(currentUser?.role) && assignedBranchIds.length > 1;
  const isSingleBranchLocked =
    currentUser?.role === 'Loan Officer' ||
    currentUser?.role === 'Cashier' ||
    (isBranchAdminRole(currentUser?.role) && !isMultiBranchAdmin);
  const selectableBranches = isMultiBranchAdmin
    ? scopedBranches.filter((b) => assignedBranchIds.includes(b.id))
    : isSingleBranchLocked && currentUser?.branchId
      ? scopedBranches.filter((b) => b.id === currentUser.branchId)
      : scopedBranches;

  function handleOpenReport(reportId: OfficeReportId) {
    setActiveReport(reportId);
    setActivePanel('reports');
  }

  function handleOpenDocument(mode: DocumentMode) {
    setActiveDocMode(mode);
    setActivePanel('documents');
  }

  function handleOpenReceipt(repaymentId: number) {
    setTargetReceiptId(repaymentId);
    setActiveDocMode('receipt');
    setActivePanel('documents');
  }

  function handleOpenLoanContract(loanId: number) {
    setTargetLoanId(loanId);
    setActiveDocMode('contract');
    setActivePanel('documents');
  }

  function handleInspectLoanMonitoring(loanId: number) {
    setTargetLoanId(loanId);
    setActivePanel('monitoring');
  }

  function handleStartLoanFromCalculator(prefill: LoanApplicationPrefill) {
    setPrefillApp(prefill);
    setActivePanel('process-loan');
  }

  const panelProps =
    workspaceData && currentUser
      ? {
          data: workspaceData,
          companies,
          allCompaniesForIntercompany,
          branches,
          currentUser,
          pendingUsers,
          selectedCompanyId,
          settings,
          apiCall,
          onNavigate: setActivePanel,
        }
      : null;

  const isLoanOfficer = currentUser?.role === 'Loan Officer';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {!isLoanOfficer && (
        <SidebarNav
          activePanel={activePanel}
          onSelect={setActivePanel}
          currentUserRole={currentUser?.role}
          pendingRootApprovalsCount={pendingRootApprovalsCount}
          pendingCompanyCount={pendingCompanyCount}
          accentColor={activeCompanyThemeColor}
          language={activeCompanyLanguage}
          mobileOpen={mobileNavOpen}
          onCloseMobile={() => setMobileNavOpen(false)}
        />
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            {!isLoanOfficer && (
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-md border border-slate-200"
              >
                <Menu className="w-4 h-4" />
              </button>
            )}
            <div className="text-xs text-slate-500 truncate">
              <span className="font-medium text-slate-900">{activeCompanyName}</span>
              <span className="mx-2" aria-hidden="true">
                /
              </span>
              <span>{PANEL_TITLES[activePanel]}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <select
              aria-label="Select company scope"
              value={selectedCompanyId}
              disabled={!isPlatformAdminRole(currentUser?.role)}
              onChange={(e) => {
                const val = e.target.value === 'ALL' ? 'ALL' : Number(e.target.value);
                setSelectedCompanyId(val);
                setSelectedBranchId('ALL');
              }}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-800 max-w-44 truncate"
            >
              {isPlatformAdminRole(currentUser?.role) && (
                <option value="ALL">All Companies (Central)</option>
              )}
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.companyCode} — {c.companyName}
                </option>
              ))}
            </select>

            <select
              aria-label="Select branch filter"
              value={isSingleBranchLocked && currentUser?.branchId ? currentUser.branchId : selectedBranchId}
              disabled={isSingleBranchLocked}
              onChange={(e) =>
                setSelectedBranchId(e.target.value === 'ALL' ? 'ALL' : Number(e.target.value))
              }
              className="hidden sm:block px-2.5 py-1.5 text-xs border border-slate-200 rounded-md bg-white text-slate-800 max-w-44 truncate disabled:opacity-75 disabled:bg-slate-50"
            >
              {!isSingleBranchLocked && (
                <option value="ALL">
                  {isMultiBranchAdmin
                    ? 'All My Branches'
                    : t(activeCompanyLanguage, 'allBranches')}
                </option>
              )}
              {selectableBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.branchCode} — {b.branchName}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setActivePanel('alerts')}
              aria-label={`View alerts (${alertCount})`}
              className="relative p-2 text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md cursor-pointer"
            >
              <Bell
                className={`w-3.5 h-3.5 ${alertCount > 0 ? 'animate-beam' : ''}`}
                style={alertCount > 0 ? { color: activeCompanyThemeColor } : undefined}
              />
              {alertCount > 0 && (
                <>
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: activeCompanyThemeColor }}
                    className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full animate-beam"
                  />
                  <span className="sr-only">{alertCount} active alerts</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActivePanel('profile')}
              title="Open My Profile & Password"
              className="flex flex-col text-right text-[11px] leading-tight px-2 py-1 rounded-md hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <span className="font-medium text-slate-900 truncate max-w-36">
                {currentUser?.displayName || fbUser?.email || 'ROOT_MANDATE'}
              </span>
              <span className="text-slate-500">
                {currentUser?.role === 'Super Administrator' || currentUser?.role === 'root_mandate'
                  ? 'ROOT_MANDATE'
                  : currentUser?.role === 'Company Owner'
                    ? 'Company Admin (Owner)'
                    : currentUser?.role ?? 'Staff'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCustomUser(null);
                setWorkspaceData(null);
                setCurrentUser(null);
                void logOut();
              }}
              aria-label="Sign out"
              className="p-2 text-slate-600 hover:text-red-700 border border-slate-200 rounded-md cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </header>

        <TopMenuBar
          activePanel={activePanel}
          activeReport={activeReport}
          activeDocMode={activeDocMode}
          unreadMessagesCount={unreadMessagesCount}
          alertCount={alertCount}
          pendingApprovalsCount={0}
          overdueLoansCount={overdueLoansCount}
          currentUserRole={currentUser?.role}
          accentColor={activeCompanyThemeColor}
          language={activeCompanyLanguage}
          onSelectPanel={setActivePanel}
          onOpenDocument={handleOpenDocument}
          onOpenReport={handleOpenReport}
        />

        {/* Workspace Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {workspaceError && (
            <div
              role="alert"
              className="mb-6 p-4 rounded-md bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between"
            >
              <span>{workspaceError}</span>
              <button
                type="button"
                onClick={() => loadWorkspace(selectedCompanyId, selectedBranchId)}
                className="font-semibold underline cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {workspaceLoading && !workspaceData ? (
            <div className="space-y-4">
              <div className="h-8 w-64 bg-slate-200/70 rounded animate-pulse" />
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
                ))}
              </div>
              <div className="h-64 bg-white border border-slate-200 rounded-lg animate-pulse" />
            </div>
          ) : panelProps ? (
            <>
              {activePanel === 'dashboard' && (
                <DashboardPanel {...panelProps} onOpenReport={handleOpenReport} />
              )}
              {activePanel === 'alerts' && <AlertsPanel {...panelProps} />}
              {activePanel === 'customers' && (
                <ProcessLoanPanel {...panelProps} prefill={prefillApp} />
              )}
              {activePanel === 'plan-calculator' && (
                <CustomerPlanCalculatorPanel
                  {...panelProps}
                  onStartLoanApplication={handleStartLoanFromCalculator}
                />
              )}
              {activePanel === 'loan-calculator' && (
                <LoanCalculatorPanel
                  {...panelProps}
                  onStartLoanApplication={handleStartLoanFromCalculator}
                />
              )}
              {activePanel === 'process-loan' && (
                <ProcessLoanPanel {...panelProps} prefill={prefillApp} />
              )}
              {activePanel === 'advertised-customers' && (
                <AdvertisedCustomersPanel {...panelProps} />
              )}
              {activePanel === 'loans-manage' && <LoanManagementPanel {...panelProps} />}
              {activePanel === 'assessment' && (
                <ProcessLoanPanel {...panelProps} prefill={prefillApp} />
              )}
              {activePanel === 'approval' && <LoanManagementPanel {...panelProps} />}
              {activePanel === 'disbursement' && <DisbursementPanel {...panelProps} />}
              {activePanel === 'repayments' && (
                <RepaymentsPanel {...panelProps} onOpenReceipt={handleOpenReceipt} />
              )}
              {activePanel === 'monitoring' && (
                <MonitoringPanel {...panelProps} initialLoanId={targetLoanId} />
              )}
              {activePanel === 'collateral' && <CollateralPanel {...panelProps} />}
              {activePanel === 'collections' && <CollectionsPanel {...panelProps} />}
              {activePanel === 'documents' && (
                <DocumentsPanel
                  {...panelProps}
                  initialDocMode={activeDocMode}
                  initialLoanId={targetLoanId}
                  initialReceiptId={targetReceiptId}
                />
              )}
              {activePanel === 'customer-loans-report' && (
                <CustomerLoansReportPanel
                  {...panelProps}
                  onOpenLoanContract={handleOpenLoanContract}
                />
              )}
              {activePanel === 'customer-statement' && (
                <CustomerStatementPanel {...panelProps} onOpenReceipt={handleOpenReceipt} />
              )}
              {activePanel === 'finance' && (
                <FinancePanel {...panelProps} selectedBranchId={selectedBranchId} />
              )}
              {activePanel === 'reconciliation' && <ReconciliationPanel {...panelProps} />}
              {activePanel === 'reports' && (
                <ReportsPanel
                  {...panelProps}
                  selectedReport={activeReport}
                  onSelectReport={setActiveReport}
                  onInspectLoan={handleInspectLoanMonitoring}
                />
              )}
              {activePanel === 'messages' && <MessagesPanel {...panelProps} />}
              {activePanel === 'companies' && <CompaniesPanel {...panelProps} />}
              {activePanel === 'branches' && <BranchesPanel {...panelProps} />}
              {activePanel === 'employees-access' && <EmployeesAccessPanel {...panelProps} />}
              {activePanel === 'audit' && <AuditPanel {...panelProps} />}
              {activePanel === 'settings' && <SettingsPanel {...panelProps} />}
              {activePanel === 'subscriptions' && (
                <SubscriptionsPanel
                  plans={workspaceData?.subscriptionPlans ?? []}
                  paymentSettings={workspaceData?.paymentSettings ?? null}
                  companies={companies}
                  currentUserRole={currentUser?.role}
                  onRefresh={() => loadWorkspace(selectedCompanyId, selectedBranchId)}
                  notify={notify}
                />
              )}
              {activePanel === 'data-recovery' && (
                <DataRecoveryPanel
                  records={workspaceData?.deletedRecords ?? []}
                  companies={companies}
                  onRefresh={() => loadWorkspace(selectedCompanyId, selectedBranchId)}
                  notify={notify}
                />
              )}
              {activePanel === 'profile' && (
                <MyProfilePanel
                  currentUser={currentUser}
                  companies={companies}
                  branches={branches}
                  onUpdated={(updated) => {
                    setCurrentUser(updated);
                    void loadWorkspace(selectedCompanyId, selectedBranchId);
                  }}
                  notify={notify}
                />
              )}
            </>
          ) : null}
        </main>

        {toast && (
          <div
            role="status"
            aria-live="polite"
            className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-lg shadow-lg text-xs font-medium flex items-center gap-3 border max-w-sm ${
              toast.type === 'error'
                ? 'bg-red-50 text-red-800 border-red-200'
                : 'bg-emerald-50 text-emerald-900 border-emerald-200'
            }`}
          >
            <span>{toast.msg}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-current opacity-60 hover:opacity-100 cursor-pointer font-bold"
              aria-label="Dismiss notification"
            >
              ×
            </button>
          </div>
        )}

        <footer className="border-t border-slate-200 bg-white px-6 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 no-print">
          <span>Meridian Ledger · Multi-Company Loan Record Management System</span>
          <span>
            Active Scope: {activeCompanyName} · Direct Manual Loan Records &amp; Double-Entry Controls
          </span>
        </footer>
      </div>
    </div>
  );
}
