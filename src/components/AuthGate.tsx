import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  Layers,
  Lock,
  Receipt,
  ShieldCheck,
  Sparkles,
  Users,
  Zap,
  Calculator,
  GitBranch,
  BarChart3,
  KeyRound,
  LogIn,
  Upload,
  CreditCard,
} from 'lucide-react';
import type { PaymentSettings, SubscriptionPlan } from '../types/lrms';

export interface ExternalCompanyRegistrationInput {
  adminName: string;
  username: string;
  email: string;
  password: string;
  companyCode: string;
  companyName: string;
  currency: string;
  branchName: string;
  location: string;
  phone: string;
  openingFloat: string;
  subscriptionPlanId?: number;
  transactionId?: string;
  receiptName?: string;
  receiptMime?: string;
  receiptDataUrl?: string;
}

interface AuthGateProps {
  onSignInGoogle: () => Promise<void>;
  onSignInEmail: (identifier: string, password: string) => Promise<void>;
  onRegisterWithEmail: (input: ExternalCompanyRegistrationInput) => Promise<void>;
  onRegisterWithGoogle: (input: ExternalCompanyRegistrationInput) => Promise<void>;
  loading: boolean;
  error: string | null;
}

type HomeView =
  | 'overview'
  | 'capabilities'
  | 'how-it-works'
  | 'company-control'
  | 'register'
  | 'signin';

const HASH_TO_VIEW: Record<string, HomeView> = {
  '': 'overview',
  '#overview': 'overview',
  '#top': 'overview',
  '#capabilities': 'capabilities',
  '#how-it-works': 'how-it-works',
  '#company-control': 'company-control',
  '#register': 'register',
  '#signin': 'signin',
};

function readViewFromHash(): HomeView {
  if (typeof window === 'undefined') return 'overview';
  return HASH_TO_VIEW[window.location.hash.toLowerCase()] ?? 'overview';
}

const NAV_ITEMS: Array<{ id: HomeView; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'capabilities', label: 'Capabilities' },
  { id: 'how-it-works', label: 'How It Works' },
  { id: 'company-control', label: 'Company Control' },
  { id: 'register', label: 'Register Company' },
];

const CAPABILITY_CARDS = [
  {
    icon: Zap,
    title: 'Direct Manual Loan Recording',
    description:
      'Staff record walk-in office loan agreements once. Submitting posts straight into Active Loans, Repayment Schedules, Disbursements, and every report — no waiting queues.',
    accent: 'from-emerald-500 to-teal-600',
    tint: 'bg-emerald-50 border-emerald-200/80',
    iconBg: 'bg-emerald-100 text-emerald-700',
  },
  {
    icon: Building2,
    title: 'Strict Single-Company Isolation',
    description:
      'Every lending company receives its own private workspace separated at the database level. Borrowers, cash tills, branches, and financial statements stay fully isolated.',
    accent: 'from-sky-500 to-blue-600',
    tint: 'bg-sky-50 border-sky-200/80',
    iconBg: 'bg-sky-100 text-sky-700',
  },
  {
    icon: Calculator,
    title: '1,000 / 100 Schedule Rounding',
    description:
      'Preview full amortization schedules before saving. Regular installments round cleanly to thousands (1,000) while final remainder balances settle to hundreds (100).',
    accent: 'from-amber-500 to-orange-500',
    tint: 'bg-amber-50 border-amber-200/80',
    iconBg: 'bg-amber-100 text-amber-700',
  },
  {
    icon: Users,
    title: '6-Tier Role & CRUD Governance',
    description:
      'Operate cleanly with root_mandate, Superadmin, Company Admin, Mid Admin (explicit panel CRUD permissions), Branch Admin, and Loan Officer accounts.',
    accent: 'from-indigo-500 to-violet-600',
    tint: 'bg-indigo-50 border-indigo-200/80',
    iconBg: 'bg-indigo-100 text-indigo-700',
  },
  {
    icon: Receipt,
    title: 'Receipt Vault & Customer KYC',
    description:
      'Attach office expense receipts (images or PDFs) with an in-page viewer, store borrower photographs, guarantors, collateral assets, and supporting files.',
    accent: 'from-cyan-500 to-sky-600',
    tint: 'bg-cyan-50 border-cyan-200/80',
    iconBg: 'bg-cyan-100 text-cyan-700',
  },
  {
    icon: FileSpreadsheet,
    title: 'Instant Financial & Portfolio Reports',
    description:
      'Generate Loans Issued (with monthly installment), Loan Collection Statements (with collected-by staff), Loans Owed matrix, and balanced double-entry statements.',
    accent: 'from-rose-500 to-pink-600',
    tint: 'bg-rose-50 border-rose-200/80',
    iconBg: 'bg-rose-100 text-rose-700',
  },
];

const WORKFLOW_STEPS = [
  {
    step: '01',
    title: 'Register Your Company & Admin',
    summary:
      'Create your company profile with legal name, unique code, operating currency, Head Office branch, and opening cash/bank float.',
    bullets: [
      'Instant isolated company tenant creation',
      'Automatic teller cash till & bank settlement account',
      'Starter loan product & numbering policies ready',
    ],
    badgeClass: 'from-sky-500 to-cyan-500',
    borderClass: 'border-sky-200',
    bgClass: 'bg-sky-50/70',
  },
  {
    step: '02',
    title: 'Configure Branches & Staff Roles',
    summary:
      'Open branches under your company, assign Branch Admins, Loan Officers, and optional Mid Admins with explicit panel-by-panel permissions.',
    bullets: [
      'Strict per-branch cash account separation',
      'Granular Create / Read / Update / Delete gates for Mid Admins',
      'Full login history and immutable audit trail',
    ],
    badgeClass: 'from-amber-500 to-orange-500',
    borderClass: 'border-amber-200',
    bgClass: 'bg-amber-50/70',
  },
  {
    step: '03',
    title: 'Record Manual Loans & Collect Daily',
    summary:
      'Capture manual office loan forms, verify the amortization schedule preview, and save straight into active records, ledgers, and live reports.',
    bullets: [
      'Direct posting to Active Loans & Repayment Schedules',
      'Balanced double-entry journal lines on every transaction',
      'Real-time collections, receipts, arrears & printable statements',
    ],
    badgeClass: 'from-emerald-500 to-teal-500',
    borderClass: 'border-emerald-200',
    bgClass: 'bg-emerald-50/70',
  },
];

const ROLE_TIERS = [
  {
    role: 'root_mandate',
    scope: 'Platform System Owner',
    detail: 'Highest authority overseeing global platform configuration, security policies, company approvals, and master audit controls.',
    color: 'border-l-amber-500 bg-amber-50/60',
    pill: 'bg-amber-100 text-amber-800 border-amber-200',
  },
  {
    role: 'Superadmin',
    scope: 'Platform Deputy',
    detail: 'Assists root_mandate with multi-company supervision, compliance monitoring, and operational support across authorized organizations.',
    color: 'border-l-orange-500 bg-orange-50/60',
    pill: 'bg-orange-100 text-orange-800 border-orange-200',
  },
  {
    role: 'Company Admin',
    scope: 'Company Owner / Head',
    detail: 'Full operational ownership inside a single registered company: branches, loan products, staff, finance, reversals, and backups.',
    color: 'border-l-sky-600 bg-sky-50/60',
    pill: 'bg-sky-100 text-sky-800 border-sky-200',
  },
  {
    role: 'Mid Admin',
    scope: 'Delegated Company Assistant',
    detail: 'Supports Company Admin on assigned panels only. Every Create, Update, and Delete action requires explicit permission granted by leadership.',
    color: 'border-l-indigo-500 bg-indigo-50/60',
    pill: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  },
  {
    role: 'Branch Admin',
    scope: 'Branch Supervisor',
    detail: 'Leads daily operations inside one assigned branch including cash tills, teller reconciliations, customer portfolio, and branch reports.',
    color: 'border-l-cyan-600 bg-cyan-50/60',
    pill: 'bg-cyan-100 text-cyan-800 border-cyan-200',
  },
  {
    role: 'Loan Officer',
    scope: 'Frontline Branch Operations',
    detail: 'Registers borrowers, records manual loan agreements directly into active ledgers, captures repayments, and logs follow-ups without delete rights.',
    color: 'border-l-emerald-600 bg-emerald-50/60',
    pill: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  },
];

export function AuthGate({
  onSignInGoogle,
  onSignInEmail,
  onRegisterWithEmail,
  onRegisterWithGoogle,
  loading,
  error,
}: AuthGateProps) {
  const [activeView, setActiveView] = useState<HomeView>(() => readViewFromHash());
  const [localError, setLocalError] = useState<string | null>(null);
  const [subPlans, setSubPlans] = useState<SubscriptionPlan[]>([]);
  const [paySettings, setPaySettings] = useState<PaymentSettings | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState<number | null>(null);
  const [transactionId, setTransactionId] = useState('');
  const [receiptFile, setReceiptFile] = useState<{ name: string; mime: string; dataUrl: string } | null>(null);
  const [submittingReg, setSubmittingReg] = useState(false);
  const [registrationSuccess, setRegistrationSuccess] = useState<{
    companyName: string;
    companyCode: string;
    message: string;
  } | null>(null);

  const [regForm, setRegForm] = useState<ExternalCompanyRegistrationInput>({
    adminName: '',
    username: '',
    email: '',
    password: '',
    companyCode: '',
    companyName: '',
    currency: 'TZS',
    branchName: 'Headquarters Branch',
    location: '',
    phone: '',
    openingFloat: '0',
  });

  const [loginForm, setLoginForm] = useState({
    identifier: '',
    password: '',
  });

  useEffect(() => {
    fetch('/api/public/subscriptions')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        const plans = Array.isArray(data.plans) ? data.plans : [];
        setSubPlans(plans);
        if (plans.length > 0) setSelectedPlanId((prev) => prev ?? plans[0].id);
        setPaySettings(data.paymentSettings ?? null);
      })
      .catch(() => {
        // Non-blocking fallback
      });
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setLocalError(null);
      setActiveView(readViewFromHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  function navigateTo(view: HomeView) {
    setLocalError(null);
    setActiveView(view);
    const nextHash = view === 'overview' ? '#overview' : `#${view}`;
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', nextHash);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function validateCompanyFields(requireEmailPassword: boolean): string | null {
    if (!regForm.companyName.trim()) return 'Company legal name is required.';
    const cleanCode = regForm.companyCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanCode.length < 2) return 'Company code must contain at least 2 letters or digits.';
    if (!regForm.location.trim()) return 'Head office city or branch location is required.';
    if (requireEmailPassword) {
      if (!regForm.adminName.trim()) return 'Admin full name is required.';
      const cleanUser = regForm.username.trim();
      if (!cleanUser || cleanUser.length < 3 || !/^[a-zA-Z0-9._-]+$/.test(cleanUser)) {
        return 'Username must be at least 3 characters (letters, numbers, ., _, or - with no spaces).';
      }
      if (!regForm.email.trim() || !regForm.email.includes('@')) {
        return 'A valid work email address is required.';
      }
      if (regForm.password.length < 6) {
        return 'Password must be at least 6 characters.';
      }
    }
    return null;
  }

  function handleReceiptFileChange(file: File | null) {
    if (!file) {
      setReceiptFile(null);
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setLocalError('Payment receipt must be 2MB or smaller (PNG, JPG, WEBP, or PDF).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLocalError(null);
        setReceiptFile({ name: file.name, mime: file.type || 'image/png', dataUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleEmailRegisterSubmit(e: FormEvent) {
    e.preventDefault();
    setLocalError(null);
    const validationErr = validateCompanyFields(true);
    if (validationErr) {
      setLocalError(validationErr);
      return;
    }
    if (!selectedPlanId) {
      setLocalError('Please select a subscription period.');
      return;
    }
    if (!transactionId.trim()) {
      setLocalError('Please enter the payment Transaction ID.');
      return;
    }
    if (!receiptFile) {
      setLocalError('Please upload your payment receipt (PNG, JPG, WEBP, or PDF).');
      return;
    }
    setSubmittingReg(true);
    try {
      const res = await fetch('/api/public/register-company', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...regForm,
          username: regForm.username.trim().toLowerCase(),
          companyCode: regForm.companyCode.trim().toUpperCase(),
          subscriptionPlanId: selectedPlanId,
          transactionId: transactionId.trim(),
          receiptName: receiptFile.name,
          receiptMime: receiptFile.mime,
          receiptDataUrl: receiptFile.dataUrl,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLocalError(data?.error || 'Could not submit company registration.');
        return;
      }
      setRegistrationSuccess({
        companyName: data.companyName || regForm.companyName,
        companyCode: data.companyCode || regForm.companyCode.toUpperCase(),
        message:
          data.message ||
          'Registration received. ROOT_MANDATE will verify your payment receipt and activate your company.',
      });
    } catch {
      setLocalError('Network error while submitting registration.');
    } finally {
      setSubmittingReg(false);
    }
  }

  async function handleGoogleRegisterClick() {
    setLocalError(null);
    const validationErr = validateCompanyFields(false);
    if (validationErr) {
      setLocalError(validationErr);
      return;
    }
    await onRegisterWithGoogle({
      ...regForm,
      companyCode: regForm.companyCode.trim().toUpperCase(),
      subscriptionPlanId: selectedPlanId ?? undefined,
      transactionId: transactionId.trim(),
      receiptName: receiptFile?.name,
      receiptMime: receiptFile?.mime,
      receiptDataUrl: receiptFile?.dataUrl,
    });
  }

  async function handleSignInSubmit(e: FormEvent) {
    e.preventDefault();
    setLocalError(null);
    if (!loginForm.identifier.trim() || !loginForm.password) {
      setLocalError('Enter your username or email and password.');
      return;
    }
    await onSignInEmail(loginForm.identifier.trim(), loginForm.password);
  }

  const displayedError = localError || error;

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#F0F7FF] via-white to-[#ECFEFF] text-slate-900 flex flex-col">
      {/* Top Color Accent Strip */}
      <div className="h-1 bg-gradient-to-r from-cyan-400 via-sky-500 to-amber-400" />

      {/* Vibrant Deep Navy Header */}
      <header className="bg-gradient-to-r from-[#071A34] via-[#0B2548] to-[#0F3460] text-white border-b border-sky-400/20 shadow-md sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-5 lg:px-10 py-3.5 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => navigateTo('overview')}
            className="flex items-center gap-2.5 text-left cursor-pointer whitespace-nowrap shrink-0 group"
          >
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-cyan-400 to-sky-500 flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform">
              <Layers className="w-5 h-5 text-[#071A34]" />
            </div>
            <div>
              <span
                className="block text-base sm:text-lg font-bold tracking-tight text-white leading-tight"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Meridian Ledger
              </span>
              <span className="block text-[10px] font-medium tracking-wider uppercase text-cyan-300/90 leading-tight">
                Loan Record Platform
              </span>
            </div>
          </button>

          <nav
            aria-label="Homepage sections"
            className="hidden lg:flex items-center gap-1.5 text-xs font-semibold"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`px-3.5 py-2 rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-cyan-400/20 text-cyan-200 ring-1 ring-cyan-300/40 shadow-xs'
                      : 'text-slate-200 hover:text-white hover:bg-white/10'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigateTo('signin')}
              aria-current={activeView === 'signin' ? 'page' : undefined}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-md transition-all cursor-pointer whitespace-nowrap shadow-sm ${
                activeView === 'signin'
                  ? 'bg-amber-400 text-[#071A34] ring-2 ring-amber-200'
                  : 'bg-gradient-to-r from-amber-400 to-amber-500 text-[#071A34] hover:from-amber-300 hover:to-amber-400'
              }`}
            >
              <LogIn className="w-3.5 h-3.5 shrink-0" />
              <span>Sign In</span>
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Scrollable Navigation */}
        <nav
          aria-label="Mobile homepage navigation"
          className="lg:hidden border-t border-white/10 px-4 py-2 flex items-center gap-1.5 overflow-x-auto bg-[#071A34]/60"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`px-3 py-1.5 rounded text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-cyan-400 text-[#071A34]'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Independent View Content */}
      <main className="flex-1 flex flex-col">
        {/* VIEW 1: OVERVIEW (Meridian Ledger Home) */}
        {activeView === 'overview' && (
          <section className="flex-1 flex flex-col justify-start">
            <div className="bg-gradient-to-br from-[#071A34] via-[#0B2D59] to-[#0C4A6E] text-white border-b border-sky-400/20">
              <div className="max-w-7xl mx-auto px-6 lg:px-10 py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
                <div className="lg:col-span-7 space-y-6">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-400/15 border border-cyan-300/30 text-cyan-200 text-xs font-semibold">
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    <span>Multi-Company Microfinance &amp; Loan Record Ledger</span>
                  </div>

                  <h1
                    className="font-bold tracking-tight leading-[1.1] text-white text-balance"
                    style={{ fontSize: 'clamp(2.2rem, 4.2vw, 3.6rem)' }}
                  >
                    Record Manual Loans{' '}
                    <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 via-sky-200 to-amber-300">
                      Directly Into Live Ledgers
                    </span>
                  </h1>

                  <p className="text-base sm:text-lg text-sky-100/90 leading-relaxed max-w-2xl">
                    Built for lending offices where customers apply manually on site. Staff submit
                    completed loan records straight into active portfolios, rounded repayment
                    schedules, cash disbursements, and audited company reports with zero delay.
                  </p>

                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => navigateTo('register')}
                      className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-[#071A34] text-sm font-bold shadow-lg shadow-amber-900/25 transition-all cursor-pointer"
                    >
                      <span>Register Your Company</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateTo('signin')}
                      className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-cyan-400/15 hover:bg-cyan-400/25 text-white border border-cyan-300/40 text-sm font-semibold transition-all cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4 text-cyan-300" />
                      <span>Sign In</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateTo('capabilities')}
                      className="inline-flex items-center gap-1.5 px-4 py-3 rounded-lg text-sky-200 hover:text-white hover:bg-white/10 text-sm font-medium transition-all cursor-pointer"
                    >
                      <span>Explore Capabilities</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Right Highlight Cards Stack */}
                <div className="lg:col-span-5 grid grid-cols-1 gap-4">
                  <div className="rounded-xl bg-white/10 backdrop-blur-xs border border-cyan-300/25 p-5 flex items-start gap-4">
                    <div className="w-10 h-10 rounded-lg bg-emerald-400/20 border border-emerald-300/30 flex items-center justify-center shrink-0">
                      <Zap className="w-5 h-5 text-emerald-300" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-white">Direct-to-Record Workflow</h2>
                      <p className="text-xs text-sky-100/85 mt-1 leading-relaxed">
                        Manual office loans skip approval bottlenecks and immediately populate Active
                        Loans, Disbursements, and every financial statement.
                      </p>
                    </div>
                  </div>

                  <div className="rounded-xl bg-white/10 backdrop-blur-xs border border-cyan-300/25 p-5 flex items-start gap-4">
                    <div className="w-10 h-10 rounded-lg bg-amber-400/20 border border-amber-300/30 flex items-center justify-center shrink-0">
                      <Calculator className="w-5 h-5 text-amber-300" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-white">
                        Amortization Preview &amp; 1,000 / 100 Rounding
                      </h2>
                      <p className="text-xs text-sky-100/85 mt-1 leading-relaxed">
                        Review exact installments before saving. Regular payments round cleanly to
                        1,000 and final remainders settle to 100.
                      </p>
                    </div>
                  </div>

                  <div className="rounded-xl bg-white/10 backdrop-blur-xs border border-cyan-300/25 p-5 flex items-start gap-4">
                    <div className="w-10 h-10 rounded-lg bg-sky-400/20 border border-sky-300/30 flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-5 h-5 text-cyan-300" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-white">
                        Strict Company &amp; Branch Isolation
                      </h2>
                      <p className="text-xs text-sky-100/85 mt-1 leading-relaxed">
                        Each lending company owns an isolated ledger with 6-tier role controls and
                        immutable double-entry audit trails.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Quiet Quick-Links Strip inside Overview */}
            <div className="max-w-7xl w-full mx-auto px-6 lg:px-10 py-10">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <button
                  type="button"
                  onClick={() => navigateTo('capabilities')}
                  className="text-left p-5 rounded-xl bg-white border border-sky-200/80 shadow-xs hover:shadow-md hover:border-sky-400 transition-all cursor-pointer group"
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-sky-700">
                      Capabilities
                    </span>
                    <BarChart3 className="w-4 h-4 text-sky-500 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                  <p className="text-sm font-semibold text-slate-900">
                    Explore Direct Loan, Receipt Vault &amp; Reporting Modules
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('how-it-works')}
                  className="text-left p-5 rounded-xl bg-white border border-amber-200/80 shadow-xs hover:shadow-md hover:border-amber-400 transition-all cursor-pointer group"
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-amber-700">
                      How It Works
                    </span>
                    <GitBranch className="w-4 h-4 text-amber-500 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                  <p className="text-sm font-semibold text-slate-900">
                    3-Step Onboarding From Registration to Daily Collections
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo('company-control')}
                  className="text-left p-5 rounded-xl bg-white border border-emerald-200/80 shadow-xs hover:shadow-md hover:border-emerald-400 transition-all cursor-pointer group"
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                      Company Control
                    </span>
                    <Users className="w-4 h-4 text-emerald-500 group-hover:translate-x-0.5 transition-transform" />
                  </div>
                  <p className="text-sm font-semibold text-slate-900">
                    Inspect the 6-Tier Role Hierarchy &amp; Security Controls
                  </p>
                </button>
              </div>
            </div>
          </section>
        )}

        {/* VIEW 2: CAPABILITIES (Independent Page) */}
        {activeView === 'capabilities' && (
          <section className="max-w-7xl w-full mx-auto px-6 lg:px-10 py-10 lg:py-14 flex-1">
            <div className="rounded-2xl bg-gradient-to-r from-[#0B2548] via-[#0F3460] to-[#0E7490] text-white p-8 lg:p-10 mb-8 shadow-md">
              <p className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                Platform Capabilities
              </p>
              <h1 className="text-2xl sm:text-4xl font-bold tracking-tight mt-2 text-balance">
                Every Module Built for Speed, Accuracy &amp; Accountability
              </h1>
              <p className="text-sm sm:text-base text-sky-100/90 mt-3 max-w-2xl leading-relaxed">
                From manual borrower intake and rounded repayment schedules to receipt uploads and
                double-entry reporting — every tool works cohesively inside your company ledger.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {CAPABILITY_CARDS.map((card) => {
                const Icon = card.icon;
                return (
                  <article
                    key={card.title}
                    className={`rounded-xl border ${card.tint} bg-white overflow-hidden shadow-xs hover:shadow-md transition-shadow flex flex-col`}
                  >
                    <div className={`h-1.5 bg-gradient-to-r ${card.accent}`} />
                    <div className="p-6 space-y-3 flex-1">
                      <div
                        className={`w-10 h-10 rounded-lg ${card.iconBg} flex items-center justify-center`}
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <h2 className="text-base font-bold text-slate-900">{card.title}</h2>
                      <p className="text-sm text-slate-600 leading-relaxed">{card.description}</p>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="mt-10 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-white border border-slate-200 p-6 shadow-xs">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Ready to see how onboarding flows?
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Launch a new lending company in minutes or step through the 3-stage workflow.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => navigateTo('how-it-works')}
                  className="px-4 py-2.5 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-bold cursor-pointer transition-colors"
                >
                  View How It Works
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('register')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#0B2548] hover:bg-[#0F3460] text-white text-xs font-bold cursor-pointer transition-colors"
                >
                  <span>Register Company</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </section>
        )}

        {/* VIEW 3: HOW IT WORKS (Independent Page) */}
        {activeView === 'how-it-works' && (
          <section className="max-w-7xl w-full mx-auto px-6 lg:px-10 py-10 lg:py-14 flex-1">
            <div className="rounded-2xl bg-gradient-to-r from-[#064E3B] via-[#0F766E] to-[#0C4A6E] text-white p-8 lg:p-10 mb-8 shadow-md">
              <p className="text-xs font-bold uppercase tracking-wider text-amber-300">
                Onboarding &amp; Daily Workflow
              </p>
              <h1 className="text-2xl sm:text-4xl font-bold tracking-tight mt-2 text-balance">
                Three Steps From Company Setup to Active Loan Recording
              </h1>
              <p className="text-sm sm:text-base text-emerald-50/90 mt-3 max-w-2xl leading-relaxed">
                Designed around real branch operations: walk-in manual applications go directly into
                active ledgers so officers spend time serving customers instead of chasing queues.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {WORKFLOW_STEPS.map((item) => (
                <article
                  key={item.step}
                  className={`rounded-2xl border ${item.borderClass} ${item.bgClass} p-6 lg:p-7 flex flex-col gap-5 shadow-xs`}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-12 h-12 rounded-xl bg-gradient-to-br ${item.badgeClass} text-white flex items-center justify-center font-mono text-lg font-bold shadow-sm shrink-0`}
                    >
                      {item.step}
                    </div>
                    <h2 className="text-lg font-bold text-slate-900 leading-snug">{item.title}</h2>
                  </div>

                  <p className="text-sm text-slate-700 leading-relaxed">{item.summary}</p>

                  <ul className="space-y-2.5 pt-2 border-t border-slate-900/10">
                    {item.bullets.map((bullet) => (
                      <li key={bullet} className="flex items-start gap-2 text-xs text-slate-800">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>

            <div className="mt-10 rounded-xl bg-gradient-to-r from-sky-900 to-[#0B2548] text-white p-6 lg:p-8 flex flex-wrap items-center justify-between gap-4 shadow-md">
              <div className="space-y-1">
                <h2 className="text-lg font-bold">Start Recording Loans in Your Own Workspace</h2>
                <p className="text-xs sm:text-sm text-sky-200">
                  Register your company as Company Admin or sign in with your authorized credentials.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => navigateTo('register')}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#071A34] text-xs font-bold cursor-pointer transition-colors"
                >
                  <span>Register New Company</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('signin')}
                  className="px-5 py-2.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold cursor-pointer transition-colors"
                >
                  Sign In
                </button>
              </div>
            </div>
          </section>
        )}

        {/* VIEW 4: COMPANY CONTROL (Independent Page) */}
        {activeView === 'company-control' && (
          <section className="max-w-7xl w-full mx-auto px-6 lg:px-10 py-10 lg:py-14 flex-1">
            <div className="rounded-2xl bg-gradient-to-r from-[#1E1B4B] via-[#0B2548] to-[#0C4A6E] text-white p-8 lg:p-10 mb-8 shadow-md">
              <p className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                Governance &amp; Security
              </p>
              <h1 className="text-2xl sm:text-4xl font-bold tracking-tight mt-2 text-balance">
                Six-Tier Role Control &amp; Complete Company Isolation
              </h1>
              <p className="text-sm sm:text-base text-indigo-100/90 mt-3 max-w-2xl leading-relaxed">
                Every request is authorized server-side against PostgreSQL role assignments,
                company boundaries, branch scopes, and granular Mid Admin CRUD permissions.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mb-8">
              {ROLE_TIERS.map((tier) => (
                <article
                  key={tier.role}
                  className={`rounded-xl border border-slate-200 border-l-4 ${tier.color} p-5 shadow-xs space-y-2`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-base font-bold text-slate-900 font-mono">{tier.role}</h2>
                    <span
                      className={`px-2.5 py-0.5 rounded-full border text-[11px] font-semibold ${tier.pill}`}
                    >
                      {tier.scope}
                    </span>
                  </div>
                  <p className="text-sm text-slate-700 leading-relaxed">{tier.detail}</p>
                </article>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <div className="rounded-xl bg-white border border-sky-200 p-5 shadow-xs space-y-2">
                <ShieldCheck className="w-5 h-5 text-sky-600" />
                <h3 className="text-sm font-bold text-slate-900">Protected Passwords &amp; Tokens</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Passwords are stored only as salted cryptographic hashes and session tokens are
                  verified server-side in memory without browser storage exposure.
                </p>
              </div>
              <div className="rounded-xl bg-white border border-emerald-200 p-5 shadow-xs space-y-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                <h3 className="text-sm font-bold text-slate-900">Balanced Double-Entry Ledgers</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Every loan disbursement, repayment, reversal, office expense, and transfer posts
                  debit and credit journal lines linked to the owning company.
                </p>
              </div>
              <div className="rounded-xl bg-white border border-amber-200 p-5 shadow-xs space-y-2">
                <Lock className="w-5 h-5 text-amber-600" />
                <h3 className="text-sm font-bold text-slate-900">Immutable Audit Trail</h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Track who recorded each loan, collected every payment, uploaded receipts, or
                  changed permissions — reversals preserve the original record permanently.
                </p>
              </div>
            </div>
          </section>
        )}

        {/* VIEW 5: REGISTER COMPANY (Independent Page) */}
        {activeView === 'register' && (
          <section className="max-w-5xl w-full mx-auto px-6 lg:px-10 py-10 lg:py-14 flex-1">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left Summary Column */}
              <div className="lg:col-span-5 rounded-2xl bg-gradient-to-br from-[#071A34] via-[#0B2D59] to-[#0E7490] text-white p-7 lg:p-8 shadow-lg space-y-6">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-300">
                    New Company Onboarding
                  </p>
                  <h1 className="text-2xl font-bold tracking-tight mt-2 leading-snug">
                    Launch Your Isolated Lending Workspace
                  </h1>
                  <p className="text-xs sm:text-sm text-sky-100/90 mt-2 leading-relaxed">
                    Registering creates your company, Head Office branch, teller and bank cash
                    accounts, starter loan product, and Company Admin account immediately.
                  </p>
                </div>

                <ul className="space-y-3 text-xs text-sky-50">
                  <li className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                    <span>Complete isolation from all other companies on the platform.</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                    <span>Add Branch Admins, Mid Admins, and Loan Officers anytime.</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                    <span>Direct manual loan entry straight into schedules and reports.</span>
                  </li>
                </ul>

                <div className="pt-4 border-t border-white/15">
                  <p className="text-xs text-sky-200 mb-2">Already have a company or system account?</p>
                  <button
                    type="button"
                    onClick={() => navigateTo('signin')}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-300 hover:text-amber-200 cursor-pointer"
                  >
                    <span>Go to Sign In</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Right Registration Form Card */}
              <div className="lg:col-span-7 bg-white border border-sky-200 rounded-2xl p-6 sm:p-8 shadow-md">
                {registrationSuccess ? (
                  <div className="py-8 text-center space-y-4">
                    <div className="w-14 h-14 mx-auto rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
                      <CheckCircle2 className="w-8 h-8" />
                    </div>
                    <h2 className="text-xl font-bold text-slate-900">
                      Registration Submitted — Awaiting Activation
                    </h2>
                    <p className="text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
                      <span className="font-semibold text-slate-900">
                        {registrationSuccess.companyName} ({registrationSuccess.companyCode})
                      </span>{' '}
                      has been submitted with your subscription payment proof.{' '}
                      {registrationSuccess.message}
                    </p>
                    <div className="pt-3 flex items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setRegistrationSuccess(null);
                          navigateTo('signin');
                        }}
                        className="px-5 py-2.5 rounded-lg bg-[#0B2548] hover:bg-[#0F3460] text-white text-xs font-bold cursor-pointer"
                      >
                        Go to Sign In
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRegistrationSuccess(null);
                          navigateTo('overview');
                        }}
                        className="px-5 py-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Back to Overview
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                {displayedError && (
                  <div
                    role="alert"
                    className="mb-5 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium"
                  >
                    {displayedError}
                  </div>
                )}

                <form onSubmit={handleEmailRegisterSubmit} className="space-y-4 text-xs">
                  <div className="pb-2 border-b border-slate-100">
                    <h2 className="text-lg font-bold text-slate-900">
                      Create Company &amp; Submit Subscription Payment
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Choose a subscription period, pay to the platform account below, and attach
                      your receipt + Transaction ID for <span className="font-mono">ROOT_MANDATE</span> activation.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label htmlFor="reg-admin-name" className="block font-semibold text-slate-700 mb-1">
                        Admin Full Name *
                      </label>
                      <input
                        id="reg-admin-name"
                        type="text"
                        required
                        placeholder="e.g. Asha Mwinyi"
                        value={regForm.adminName}
                        onChange={(e) => setRegForm({ ...regForm, adminName: e.target.value })}
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-username" className="block font-semibold text-slate-700 mb-1">
                        Admin Username *
                      </label>
                      <input
                        id="reg-username"
                        type="text"
                        required
                        minLength={3}
                        autoComplete="username"
                        placeholder="e.g. asha_admin"
                        value={regForm.username}
                        onChange={(e) =>
                          setRegForm({ ...regForm, username: e.target.value.replace(/\s+/g, '') })
                        }
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg font-mono focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-email" className="block font-semibold text-slate-700 mb-1">
                        Admin Email *
                      </label>
                      <input
                        id="reg-email"
                        type="email"
                        required
                        placeholder="admin@company.co.tz"
                        value={regForm.email}
                        onChange={(e) => setRegForm({ ...regForm, email: e.target.value })}
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-password" className="block font-semibold text-slate-700 mb-1">
                        Admin Password *
                      </label>
                      <input
                        id="reg-password"
                        type="password"
                        required
                        minLength={6}
                        placeholder="Minimum 6 characters"
                        value={regForm.password}
                        onChange={(e) => setRegForm({ ...regForm, password: e.target.value })}
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                      />
                    </div>

                    <div className="sm:col-span-2 pt-2 border-t border-slate-100">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-sky-700">
                        Company Details
                      </p>
                    </div>

                    <div className="sm:col-span-2">
                      <label htmlFor="reg-company-name" className="block font-semibold text-slate-700 mb-1">
                        Company Legal Name *
                      </label>
                      <input
                        id="reg-company-name"
                        type="text"
                        required
                        placeholder="e.g. Kilimanjaro Microfinance Ltd"
                        value={regForm.companyName}
                        onChange={(e) => setRegForm({ ...regForm, companyName: e.target.value })}
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-company-code" className="block font-semibold text-slate-700 mb-1">
                        Company Code *
                      </label>
                      <input
                        id="reg-company-code"
                        type="text"
                        required
                        placeholder="e.g. KLM"
                        value={regForm.companyCode}
                        onChange={(e) =>
                          setRegForm({ ...regForm, companyCode: e.target.value.toUpperCase() })
                        }
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg font-mono uppercase focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-currency" className="block font-semibold text-slate-700 mb-1">
                        Currency *
                      </label>
                      <select
                        id="reg-currency"
                        value={regForm.currency}
                        onChange={(e) => setRegForm({ ...regForm, currency: e.target.value })}
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                      >
                        <option value="TZS">TZS — Tanzanian Shilling</option>
                        <option value="USD">USD — US Dollar</option>
                        <option value="KES">KES — Kenyan Shilling</option>
                        <option value="UGX">UGX — Ugandan Shilling</option>
                        <option value="GBP">GBP — British Pound</option>
                        <option value="EUR">EUR — Euro</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="reg-branch" className="block font-semibold text-slate-700 mb-1">
                        Head Office Branch
                      </label>
                      <input
                        id="reg-branch"
                        type="text"
                        value={regForm.branchName}
                        onChange={(e) => setRegForm({ ...regForm, branchName: e.target.value })}
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-location" className="block font-semibold text-slate-700 mb-1">
                        City / Location *
                      </label>
                      <input
                        id="reg-location"
                        type="text"
                        required
                        placeholder="e.g. Dar es Salaam"
                        value={regForm.location}
                        onChange={(e) => setRegForm({ ...regForm, location: e.target.value })}
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-phone" className="block font-semibold text-slate-700 mb-1">
                        Office Phone
                      </label>
                      <input
                        id="reg-phone"
                        type="text"
                        placeholder="+255 7..."
                        value={regForm.phone}
                        onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })}
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="reg-float" className="block font-semibold text-slate-700 mb-1">
                        Opening Teller &amp; Bank Float
                      </label>
                      <input
                        id="reg-float"
                        type="number"
                        min="0"
                        step="100"
                        value={regForm.openingFloat}
                        onChange={(e) => setRegForm({ ...regForm, openingFloat: e.target.value })}
                        className="w-full px-3 py-2.5 border border-slate-200 rounded-lg font-mono tabular-nums focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                      />
                    </div>
                  </div>

                  {/* Subscription Period & Payment Proof */}
                  <div className="pt-3 border-t border-slate-200 space-y-3">
                    <div className="flex items-center gap-2 text-sky-800">
                      <CreditCard className="w-4 h-4 shrink-0" />
                      <p className="text-[11px] font-bold uppercase tracking-wider">
                        Subscription Period &amp; Payment Proof *
                      </p>
                    </div>

                    {subPlans.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {subPlans.map((plan) => {
                          const selected = selectedPlanId === plan.id;
                          return (
                            <button
                              key={plan.id}
                              type="button"
                              onClick={() => setSelectedPlanId(plan.id)}
                              className={`text-left p-3 rounded-xl border transition-all cursor-pointer ${
                                selected
                                  ? 'border-sky-600 bg-sky-50 ring-2 ring-sky-200'
                                  : 'border-slate-200 bg-white hover:border-sky-300'
                              }`}
                            >
                              <p className="font-bold text-slate-900 leading-snug">{plan.planName}</p>
                              <p className="text-[11px] text-slate-500 mt-0.5">{plan.durationDays} days</p>
                              <p className="font-mono font-bold text-sky-800 mt-1.5 tabular-nums">
                                {plan.currency} {Number(plan.price).toLocaleString()}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">
                        No active subscription periods are configured yet. Contact ROOT_MANDATE.
                      </p>
                    )}

                    {paySettings && (
                      <div className="rounded-xl bg-gradient-to-r from-[#071A34] to-[#0F3460] text-white p-4 space-y-1.5">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                          Payment Account Details
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-xs font-semibold text-cyan-200">{paySettings.providerName}</p>
                            <p className="text-xs text-white/90">{paySettings.accountName}</p>
                          </div>
                          <div className="px-3 py-1.5 rounded-lg bg-white/10 border border-white/20 font-mono text-sm font-bold text-amber-300 tracking-wide">
                            {paySettings.accountNumber}
                          </div>
                        </div>
                        {paySettings.instructions && (
                          <p className="text-[11px] text-sky-100/85 pt-1 leading-relaxed">
                            {paySettings.instructions}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="reg-tx-id" className="block font-semibold text-slate-700 mb-1">
                          Payment Transaction ID *
                        </label>
                        <input
                          id="reg-tx-id"
                          type="text"
                          required
                          placeholder="e.g. MP261219.1234.A9876"
                          value={transactionId}
                          onChange={(e) => setTransactionId(e.target.value)}
                          className="w-full px-3 py-2.5 border border-slate-200 rounded-lg font-mono focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                        />
                      </div>
                      <div>
                        <label htmlFor="reg-receipt-file" className="block font-semibold text-slate-700 mb-1">
                          Upload Payment Receipt (Max 2MB) *
                        </label>
                        <label
                          htmlFor="reg-receipt-file"
                          className="w-full px-3 py-2 border border-dashed border-sky-300 bg-sky-50/50 hover:bg-sky-50 rounded-lg flex items-center gap-2 cursor-pointer text-slate-700"
                        >
                          <Upload className="w-4 h-4 text-sky-600 shrink-0" />
                          <span className="truncate">
                            {receiptFile ? receiptFile.name : 'Choose PNG, JPG, or PDF...'}
                          </span>
                          <input
                            id="reg-receipt-file"
                            type="file"
                            accept="image/png,image/jpeg,image/webp,application/pdf"
                            className="sr-only"
                            onChange={(e) => handleReceiptFileChange(e.target.files?.[0] ?? null)}
                          />
                        </label>
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 space-y-2.5">
                    <button
                      type="submit"
                      disabled={loading || submittingReg}
                      className="w-full py-3 px-4 bg-gradient-to-r from-[#0B2548] to-[#0E7490] hover:from-[#0F3460] hover:to-[#0891B2] disabled:opacity-60 text-white text-sm font-bold rounded-lg transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                    >
                      <span>
                        {submittingReg
                          ? 'Submitting Registration & Receipt...'
                          : 'Submit Registration & Payment Proof'}
                      </span>
                      <ArrowRight className="w-4 h-4 shrink-0" />
                    </button>

                    <button
                      type="button"
                      disabled={loading || submittingReg}
                      onClick={handleGoogleRegisterClick}
                      className="w-full py-2.5 px-4 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-800 border border-slate-200 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4 text-sky-600 shrink-0" />
                      <span>Or Register Company with Google</span>
                    </button>
                  </div>
                </form>
                  </>
                )}
              </div>
            </div>
          </section>
        )}

        {/* VIEW 6: SIGN IN (Independent Page) */}
        {activeView === 'signin' && (
          <section className="flex-1 flex items-center justify-center px-6 py-12 lg:py-16">
            <div className="w-full max-w-md bg-white border border-sky-200 rounded-2xl shadow-lg overflow-hidden">
              <div className="bg-gradient-to-r from-[#071A34] via-[#0B2D59] to-[#0E7490] text-white px-7 py-6">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-amber-400/20 border border-amber-300/40 flex items-center justify-center">
                    <Lock className="w-4 h-4 text-amber-300" />
                  </div>
                  <div>
                    <h1 className="text-lg font-bold leading-tight">Authorized Sign In</h1>
                    <p className="text-[11px] text-cyan-200">
                      System Owner, Company Admin &amp; Branch Staff
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-7 space-y-5">
                {displayedError && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 font-medium"
                  >
                    {displayedError}
                  </div>
                )}

                <form onSubmit={handleSignInSubmit} className="space-y-4 text-xs">
                  <div>
                    <label
                      htmlFor="login-identifier"
                      className="block font-semibold text-slate-700 mb-1.5"
                    >
                      Username or Email *
                    </label>
                    <input
                      id="login-identifier"
                      type="text"
                      autoComplete="username"
                      required
                      placeholder="ROOT_MANDATE or admin@company.co.tz"
                      value={loginForm.identifier}
                      onChange={(e) => setLoginForm({ ...loginForm, identifier: e.target.value })}
                      className="w-full px-3.5 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="login-password"
                      className="block font-semibold text-slate-700 mb-1.5"
                    >
                      Password *
                    </label>
                    <input
                      id="login-password"
                      type="password"
                      autoComplete="current-password"
                      required
                      placeholder="Enter your password"
                      value={loginForm.password}
                      onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                      className="w-full px-3.5 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3 px-4 bg-gradient-to-r from-[#0B2548] to-[#0E7490] hover:from-[#0F3460] hover:to-[#0891B2] disabled:opacity-60 text-white text-sm font-bold rounded-lg transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                  >
                    <span>{loading ? 'Signing in...' : 'Sign In to Workspace'}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                </form>

                <div className="relative">
                  <div className="absolute inset-0 flex items-center" aria-hidden="true">
                    <div className="w-full border-t border-slate-200" />
                  </div>
                  <div className="relative flex justify-center">
                    <span className="bg-white px-2.5 text-[11px] font-medium text-slate-400">
                      or continue with
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setLocalError(null);
                    void onSignInGoogle();
                  }}
                  className="w-full py-2.5 px-4 bg-slate-50 hover:bg-slate-100 disabled:opacity-60 text-slate-800 border border-slate-200 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-sky-600 shrink-0" />
                  <span>Sign in with Google</span>
                </button>

                <p className="text-center text-[11px] text-slate-500 pt-2 border-t border-slate-100">
                  New lending company?{' '}
                  <button
                    type="button"
                    onClick={() => navigateTo('register')}
                    className="font-bold text-sky-700 hover:underline cursor-pointer"
                  >
                    Register your company here
                  </button>
                </p>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Vibrant Compact Footer */}
      <footer className="bg-[#071A34] text-sky-200/80 border-t border-sky-400/20 px-6 lg:px-10 py-4">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="font-semibold text-white">
            Meridian Ledger <span className="text-cyan-300 font-normal">· Multi-Company Loan Record Management System</span>
          </span>
          <span>Direct Manual Loan Recording · Strict Company Isolation · Audit Trail</span>
        </div>
      </footer>
    </div>
  );
}
