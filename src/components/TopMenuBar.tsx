import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Briefcase,
  ChevronDown,
  FileSpreadsheet,
  Home,
  Mail,
  ShoppingCart,
} from 'lucide-react';
import type { NavPanelId, OfficeReportId } from '../types/lrms';
import { t, type SupportedLanguage } from '../lib/i18n';

export type DocumentMode = 'statement' | 'contract' | 'receipt' | 'closing';

interface TopMenuBarProps {
  activePanel: NavPanelId;
  activeReport: OfficeReportId;
  activeDocMode: DocumentMode;
  unreadMessagesCount: number;
  alertCount?: number;
  pendingApprovalsCount?: number;
  overdueLoansCount?: number;
  currentUserRole?: string;
  accentColor?: string;
  language?: SupportedLanguage;
  onSelectPanel: (panel: NavPanelId) => void;
  onOpenDocument: (mode: DocumentMode) => void;
  onOpenReport: (reportId: OfficeReportId) => void;
}

type DropdownKey = 'applications' | 'transaction' | 'customer-report' | 'office-reports';

const OFFICE_REPORT_ITEMS: Array<{ id: OfficeReportId; label: string }> = [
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

export function TopMenuBar({
  activePanel,
  activeReport,
  activeDocMode,
  unreadMessagesCount,
  alertCount = 0,
  pendingApprovalsCount = 0,
  overdueLoansCount = 0,
  currentUserRole,
  accentColor = '#0F2D59',
  language = 'en',
  onSelectPanel,
  onOpenDocument,
  onOpenReport,
}: TopMenuBarProps) {
  const [openMenu, setOpenMenu] = useState<DropdownKey | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpenMenu(null);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  function toggleMenu(key: DropdownKey) {
    setOpenMenu((prev) => (prev === key ? null : key));
  }

  const isApplicationsActive =
    activePanel === 'plan-calculator' ||
    activePanel === 'loan-calculator' ||
    activePanel === 'process-loan' ||
    activePanel === 'advertised-customers' ||
    activePanel === 'customers' ||
    activePanel === 'loans-manage' ||
    activePanel === 'approval' ||
    activePanel === 'disbursement' ||
    activePanel === 'alerts';

  const isTransactionActive =
    activePanel === 'repayments' ||
    activePanel === 'finance' ||
    activePanel === 'reconciliation' ||
    activePanel === 'monitoring' ||
    activePanel === 'collateral' ||
    activePanel === 'collections';

  const isCustomerReportActive =
    activePanel === 'documents' ||
    activePanel === 'customer-loans-report' ||
    activePanel === 'customer-statement';

  const isOfficeReportsActive = activePanel === 'reports';

  const triggerClass = (active: boolean) =>
    `inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
      active
        ? 'bg-slate-800 text-white'
        : 'text-slate-200 hover:bg-slate-800/80 hover:text-white'
    }`;

  const menuItemClass = (active = false) =>
    `w-full text-left px-3.5 py-2 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap flex items-center justify-between gap-3 ${
      active
        ? 'bg-slate-800 text-white'
        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
    }`;

  return (
    <nav
      ref={containerRef}
      aria-label="Operational Quick Menu"
      style={{ backgroundColor: accentColor }}
      className="border-b border-black/15 px-4 sm:px-6 py-1.5 no-print transition-colors"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {/* Home */}
        <button
          type="button"
          onClick={() => {
            setOpenMenu(null);
            onSelectPanel('dashboard');
          }}
          className={triggerClass(activePanel === 'dashboard')}
        >
          <Home className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>{t(language, 'home')}</span>
        </button>

        {/* Loan Applications Dropdown */}
        <div className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={openMenu === 'applications'}
            onClick={() => toggleMenu('applications')}
            className={triggerClass(isApplicationsActive)}
          >
            <ShoppingCart className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>{t(language, 'loanApplications')}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>
          {openMenu === 'applications' && (
            <div
              role="menu"
              aria-label="Loan Applications menu"
              className="absolute left-0 top-full mt-1.5 w-64 max-h-[75vh] overflow-y-auto bg-white border border-slate-200 rounded-md shadow-lg py-1.5 px-1.5 z-50"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('plan-calculator');
                }}
                className={menuItemClass(activePanel === 'plan-calculator')}
              >
                <span>Customer Plan Calculator</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('loan-calculator');
                }}
                className={menuItemClass(activePanel === 'loan-calculator')}
              >
                <span>Loan Calculator</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('process-loan');
                }}
                className={menuItemClass(activePanel === 'process-loan' || activePanel === 'customers')}
              >
                <span>Process Loan &amp; Customers</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('advertised-customers');
                }}
                className={menuItemClass(activePanel === 'advertised-customers')}
              >
                <span>Advertised Customer</span>
              </button>

              <div className="my-1 border-t border-slate-100" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('loans-manage');
                }}
                className={menuItemClass(activePanel === 'loans-manage' || activePanel === 'approval')}
              >
                <span>Loan Products &amp; Register</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('disbursement');
                }}
                className={menuItemClass(activePanel === 'disbursement')}
              >
                <span>Disbursement Records</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('alerts');
                }}
                className={menuItemClass(activePanel === 'alerts')}
              >
                <span>Alerts &amp; Maturity</span>
                {alertCount > 0 && (
                  <span className="font-mono tabular-nums text-[11px] text-red-600">
                    {alertCount}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Transaction Dropdown */}
        <div className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={openMenu === 'transaction'}
            onClick={() => toggleMenu('transaction')}
            className={triggerClass(isTransactionActive)}
          >
            <Briefcase className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>{t(language, 'transaction')}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>
          {openMenu === 'transaction' && (
            <div
              role="menu"
              aria-label="Transaction menu"
              className="absolute left-0 top-full mt-1.5 w-60 max-h-[75vh] overflow-y-auto bg-white border border-slate-200 rounded-md shadow-lg py-1.5 px-1.5 z-50"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('repayments');
                }}
                className={menuItemClass(activePanel === 'repayments')}
              >
                <span>Loan Payment</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('finance');
                }}
                className={menuItemClass(activePanel === 'finance')}
              >
                <span>Office Transaction</span>
              </button>

              <div className="my-1 border-t border-slate-100" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('reconciliation');
                }}
                className={menuItemClass(activePanel === 'reconciliation')}
              >
                <span>Treasury &amp; Trial Balance</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('monitoring');
                }}
                className={menuItemClass(activePanel === 'monitoring')}
              >
                <span>Loan Monitoring</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('collateral');
                }}
                className={menuItemClass(activePanel === 'collateral')}
              >
                <span>Collateral &amp; Guarantors</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('collections');
                }}
                className={menuItemClass(activePanel === 'collections')}
              >
                <span>Collections &amp; Arrears</span>
                {overdueLoansCount > 0 && (
                  <span className="font-mono tabular-nums text-[11px] text-amber-600">
                    {overdueLoansCount}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Customer Report Dropdown */}
        <div className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={openMenu === 'customer-report'}
            onClick={() => toggleMenu('customer-report')}
            className={triggerClass(isCustomerReportActive)}
          >
            <BookOpen className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>{t(language, 'customerReport')}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>
          {openMenu === 'customer-report' && (
            <div
              role="menu"
              aria-label="Customer Report menu"
              className="absolute left-0 top-full mt-1.5 w-60 bg-white border border-slate-200 rounded-md shadow-lg py-1.5 px-1.5 z-50"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onOpenDocument('receipt');
                }}
                className={menuItemClass(activePanel === 'documents' && activeDocMode === 'receipt')}
              >
                <span>Payment Receipt</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('customer-loans-report');
                }}
                className={menuItemClass(activePanel === 'customer-loans-report')}
              >
                <span>Customer Loans Report</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectPanel('customer-statement');
                }}
                className={menuItemClass(activePanel === 'customer-statement')}
              >
                <span>Customer Statement</span>
              </button>

              <div className="my-1 border-t border-slate-100" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onOpenDocument('contract');
                }}
                className={menuItemClass(activePanel === 'documents' && activeDocMode !== 'receipt')}
              >
                <span>Loan Contracts &amp; Closing</span>
              </button>
            </div>
          )}
        </div>

        {/* Office Reports Dropdown */}
        <div className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={openMenu === 'office-reports'}
            onClick={() => toggleMenu('office-reports')}
            className={triggerClass(isOfficeReportsActive)}
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>{t(language, 'officeReports')}</span>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          </button>
          {openMenu === 'office-reports' && (
            <div
              role="menu"
              aria-label="Office Reports menu"
              className="absolute left-0 top-full mt-1.5 w-60 max-h-[75vh] overflow-y-auto bg-white border border-slate-200 rounded-md shadow-lg py-1.5 px-1.5 z-50"
            >
              {OFFICE_REPORT_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    onOpenReport(item.id);
                  }}
                  className={menuItemClass(activePanel === 'reports' && activeReport === item.id)}
                >
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Message */}
        <button
          type="button"
          onClick={() => {
            setOpenMenu(null);
            onSelectPanel('messages');
          }}
          className={triggerClass(activePanel === 'messages')}
        >
          <Mail className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>{t(language, 'message')}</span>
          {unreadMessagesCount > 0 && (
            <span className="ml-0.5 font-mono tabular-nums text-[10px] font-bold px-1.5 py-0.5 rounded-sm bg-white text-slate-900 animate-beam">
              {unreadMessagesCount}
            </span>
          )}
        </button>
      </div>
    </nav>
  );
}
