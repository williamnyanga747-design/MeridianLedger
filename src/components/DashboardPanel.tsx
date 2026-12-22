import { useState, type CSSProperties } from 'react';
import { ArrowRight, Banknote, ChevronDown, ChevronUp, Receipt, Send, Wallet } from 'lucide-react';
import { formatMoney } from '../lib/format';
import { getEatTodayIso } from '../lib/eatTime';
import { normalizeLanguage, t } from '../lib/i18n';
import { isBranchAdminRole } from '../lib/loanEngine';
import type {
  Branch,
  Company,
  NavPanelId,
  OfficeReportId,
  UserProfile,
  WorkspaceData,
} from '../types/lrms';

interface DashboardPanelProps {
  data: WorkspaceData;
  companies: Company[];
  branches: Branch[];
  currentUser: UserProfile;
  selectedCompanyId: number | 'ALL';
  onNavigate: (panel: NavPanelId) => void;
  onOpenReport: (reportId: OfficeReportId) => void;
}

export function DashboardPanel({
  data,
  companies,
  branches,
  currentUser,
  selectedCompanyId,
  onNavigate,
  onOpenReport,
}: DashboardPanelProps) {
  const todayIso = data.eatToday || getEatTodayIso();
  const [collapsedCards, setCollapsedCards] = useState<Record<string, boolean>>({});
  const toggleCard = (key: string) =>
    setCollapsedCards((prev) => ({ ...prev, [key]: !prev[key] }));

  const activeCompany =
    selectedCompanyId === 'ALL'
      ? companies[0] ?? null
      : companies.find((c) => c.id === selectedCompanyId) ?? companies[0] ?? null;
  const currency = activeCompany?.currency ?? 'USD';
  const lang = normalizeLanguage(activeCompany?.language);
  const themeColor = activeCompany?.themeColor || '#0F2D59';

  // Defense-in-depth strict branch scoping for Loan Officer, Cashier, and Branch Admin
  const isBranchScopedStaff =
    currentUser.role === 'Loan Officer' ||
    currentUser.role === 'Cashier' ||
    isBranchAdminRole(currentUser.role);
  const lockedBranchId = isBranchScopedStaff ? currentUser.branchId : null;

  const loans = lockedBranchId
    ? data.loans.filter((l) => l.branchId === lockedBranchId)
    : data.loans;
  const disbursements = lockedBranchId
    ? data.disbursements.filter((d) => d.branchId === lockedBranchId)
    : data.disbursements;
  const repayments = lockedBranchId
    ? data.repayments.filter((r) => r.branchId === lockedBranchId)
    : data.repayments;
  const expenses = lockedBranchId
    ? data.expenses.filter((e) => e.branchId === lockedBranchId)
    : data.expenses;
  const transfers = lockedBranchId
    ? data.transfers.filter((tr) => tr.fromBranchId === lockedBranchId || tr.toBranchId === lockedBranchId)
    : data.transfers;
  const customers = lockedBranchId
    ? data.customers.filter((c) => c.branchId === lockedBranchId)
    : data.customers;
  const cashAccounts = lockedBranchId
    ? data.cashAccounts.filter((a) => a.branchId === lockedBranchId)
    : data.cashAccounts;

  const activeLoans = loans.filter(
    (l) => l.status === 'ACTIVE' || l.status === 'IN_ARREARS',
  );
  const recordedTodayCount = loans.filter((l) => (l.businessDate || l.disbursedDate) === todayIso).length;
  const overdueLoans = loans.filter((l) => l.status === 'IN_ARREARS');

  const disbursedTodayItems = disbursements.filter((d) => (d.businessDate || d.disbursedDate) === todayIso);
  const disbursedToday = disbursedTodayItems.reduce((sum, d) => sum + Number(d.amount), 0);

  const collectedTodayItems = repayments.filter((r) => !r.isReversed && (r.businessDate || r.paymentDate) === todayIso);
  const collectedToday = collectedTodayItems.reduce((sum, r) => sum + Number(r.amount), 0);

  const expensesTodayItems = expenses.filter(
    (e) => (e.businessDate || e.expenseDate) === todayIso && !e.category.toLowerCase().includes('income'),
  );
  const expensesToday = expensesTodayItems.reduce((sum, e) => sum + Number(e.amount), 0);

  const transfersTodayItems = transfers.filter((tr) => (tr.businessDate || tr.transferDate) === todayIso);
  const transfersToday = transfersTodayItems.reduce((sum, tr) => sum + Number(tr.amount), 0);

  const totalOutstandingPortfolio = activeLoans.reduce(
    (sum, l) => sum + Number(l.outstandingBalance),
    0,
  );
  const totalCashPosition = cashAccounts.reduce(
    (sum, a) => sum + Number(a.balance),
    0,
  );

  const scopedBranches = lockedBranchId
    ? branches.filter((b) => b.id === lockedBranchId)
    : selectedCompanyId === 'ALL'
      ? branches
      : branches.filter((b) => b.companyId === selectedCompanyId);

  const todaySummaryCards: Array<{
    key: string;
    title: string;
    reportId: OfficeReportId;
    icon: typeof Wallet;
    amount: number;
    count: number;
  }> = [
    {
      key: 'loan-processed',
      title: t(lang, 'todayLoanProcessed'),
      reportId: 'loans-issued',
      icon: Wallet,
      amount: disbursedToday,
      count: disbursedTodayItems.length,
    },
    {
      key: 'expenses-cost',
      title: t(lang, 'todayExpensesCost'),
      reportId: 'expenses-statement',
      icon: Receipt,
      amount: expensesToday,
      count: expensesTodayItems.length,
    },
    {
      key: 'repayment',
      title: t(lang, 'todayRepayment'),
      reportId: 'loan-collection-statement',
      icon: Banknote,
      amount: collectedToday,
      count: collectedTodayItems.length,
    },
    {
      key: 'transfer',
      title: t(lang, 'todayTransfer'),
      reportId: 'money-transfer-statement',
      icon: Send,
      amount: transfersToday,
      count: transfersTodayItems.length,
    },
  ];

  const kpis = [
    {
      label: selectedCompanyId === 'ALL' ? t(lang, 'kpiCompanies') : t(lang, 'kpiBranches'),
      value:
        selectedCompanyId === 'ALL'
          ? String(companies.length)
          : String(scopedBranches.length),
      sub:
        selectedCompanyId === 'ALL'
          ? `${scopedBranches.length} ${t(lang, 'totalBranches')}`
          : scopedBranches[0]?.branchName ?? activeCompany?.companyCode ?? 'Active unit',
    },
    {
      label: t(lang, 'kpiActiveLoans'),
      value: String(activeLoans.length),
      sub: `${overdueLoans.length} ${t(lang, 'inArrears')}`,
    },
    {
      label: t(lang, 'kpiOutstanding'),
      value: formatMoney(totalOutstandingPortfolio, currency),
      sub: `${customers.length} ${t(lang, 'registeredBorrowers')}`,
    },
    {
      label: t(lang, 'kpiRecordedToday'),
      value: String(recordedTodayCount),
      sub: `${loans.length} ${t(lang, 'totalPostedLoans')}`,
    },
    {
      label: t(lang, 'kpiDisbursedToday'),
      value: formatMoney(disbursedToday, currency),
      sub: `${disbursements.length} ${t(lang, 'totalDisbursements')}`,
    },
    {
      label: t(lang, 'kpiReceivedToday'),
      value: formatMoney(collectedToday, currency),
      sub: `${repayments.filter((r) => !r.isReversed).length} ${t(lang, 'activeReceipts')}`,
    },
    {
      label: t(lang, 'kpiExpensesToday'),
      value: formatMoney(expensesToday, currency),
      sub: `${expenses.length} ${t(lang, 'postedVouchers')}`,
    },
    {
      label: t(lang, 'kpiCashBank'),
      value: formatMoney(totalCashPosition, currency),
      sub: `${formatMoney(transfersToday, currency)} ${t(lang, 'transferredToday')}`,
    },
  ];

  const pipelineStages: Array<{
    stage: string;
    count: number;
    panel: NavPanelId;
    detail: string;
  }> = [
    {
      stage: t(lang, 'queueActiveLoans'),
      count: activeLoans.length,
      panel: 'loans-manage',
      detail: t(lang, 'postedToLedger'),
    },
    {
      stage: t(lang, 'queueNewToday'),
      count: recordedTodayCount,
      panel: 'process-loan',
      detail: t(lang, 'recordedViaProcess'),
    },
    {
      stage: t(lang, 'queueReceipts'),
      count: repayments.filter((r) => !r.isReversed).length,
      panel: 'repayments',
      detail: t(lang, 'postedRepayments'),
    },
    {
      stage: t(lang, 'queueArrears'),
      count: overdueLoans.length,
      panel: 'collections',
      detail: t(lang, 'followUpRequired'),
    },
  ];

  const beamStyle: CSSProperties = {
    backgroundColor: '#FFFFFF',
    color: themeColor,
    ['--beam-color' as string]: `${themeColor}99`,
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {lockedBranchId
              ? `${scopedBranches[0]?.branchName ?? t(lang, 'myBranch')} · ${activeCompany?.companyName ?? ''}`
              : selectedCompanyId === 'ALL'
                ? t(lang, 'dashboardSubtitleAll')
                : `${activeCompany?.companyName ?? 'Company'} Operations`}
          </p>
          <h1 className="text-xl font-semibold text-slate-900 mt-0.5">
            {t(lang, 'dashboardTitle')}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('customers')}
            className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            {t(lang, 'registerCustomer')}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('process-loan')}
            style={{ backgroundColor: themeColor }}
            className="px-3.5 py-2 text-xs font-medium text-white rounded-md hover:opacity-90 transition-opacity cursor-pointer whitespace-nowrap"
          >
            {t(lang, 'processLoan')}
          </button>
        </div>
      </div>

      {/* Today Amount-Only Cards — Beaming company-colored alert ONLY when activity count > 0 */}
      <section aria-label="Today operational summary" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
        {todaySummaryCards.map((card) => {
          const Icon = card.icon;
          const isCollapsed = Boolean(collapsedCards[card.key]);
          const hasActivity = card.count > 0;

          return (
            <div
              key={card.key}
              className="bg-white border border-slate-200 rounded-md overflow-hidden shadow-xs flex flex-col"
            >
              <button
                type="button"
                onClick={() => toggleCard(card.key)}
                aria-expanded={!isCollapsed}
                style={{ backgroundColor: themeColor }}
                className="w-full px-3 py-3 text-white flex items-center justify-between gap-1.5 hover:opacity-95 transition-opacity cursor-pointer text-left"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <Icon className="w-3.5 h-3.5 text-white shrink-0" />
                  <h2 className="text-[11px] font-bold tracking-tight uppercase truncate">
                    {card.title}
                  </h2>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {hasActivity && (
                    <span
                      style={beamStyle}
                      className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-sm leading-none animate-beam"
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: themeColor }}
                      />
                      {t(lang, 'newAlert')}
                    </span>
                  )}
                  {isCollapsed ? (
                    <ChevronDown className="w-4 h-4 text-white/90" />
                  ) : (
                    <ChevronUp className="w-4 h-4 text-white/90" />
                  )}
                </div>
              </button>

              {!isCollapsed && (
                <button
                  type="button"
                  onClick={() => onOpenReport(card.reportId)}
                  className="w-full px-4 py-5 text-center hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                    {formatMoney(card.amount, currency)}
                  </p>
                  {hasActivity && (
                    <p
                      className="text-xs font-semibold font-mono mt-1"
                      style={{ color: themeColor }}
                    >
                      [{card.count}] {t(lang, 'transactions')}
                    </p>
                  )}
                </button>
              )}
            </div>
          );
        })}
      </section>

      {/* KPI Grid */}
      <section aria-label="Key performance indicators" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpis.map((kpi) => (
          <div
            key={kpi.label}
            className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between"
          >
            <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
            <p className="text-xl font-semibold text-slate-900 font-mono tabular-nums mt-2">
              {kpi.value}
            </p>
            <p className="text-xs text-slate-500 mt-1.5">{kpi.sub}</p>
          </div>
        ))}
      </section>

      {/* Loan Lifecycle Queue Strip */}
      <section aria-label="Workflow queues" className="bg-white border border-slate-200 rounded-lg">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            {t(lang, 'activeQueues')}
          </h2>
          <span className="text-xs text-slate-500">
            {t(lang, 'clickStage')}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          {pipelineStages.map((item) => (
            <button
              key={item.stage}
              type="button"
              onClick={() => onNavigate(item.panel)}
              className="p-4 text-left hover:bg-slate-50 transition-colors cursor-pointer flex items-center justify-between group"
            >
              <div>
                <p className="text-xs font-medium text-slate-500">{item.stage}</p>
                <p className="text-lg font-semibold text-slate-900 font-mono tabular-nums mt-1">
                  {item.count}
                </p>
                <p className="text-xs text-slate-500 mt-0.5">{item.detail}</p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-slate-900 transition-colors shrink-0" />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
