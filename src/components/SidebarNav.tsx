import {
  Building,
  Building2,
  CreditCard,
  History,
  Lock,
  RotateCcw,
  Settings,
  UserCircle2,
  X,
} from 'lucide-react';
import { isPlatformAdminRole } from '../lib/loanEngine';
import { t, type SupportedLanguage } from '../lib/i18n';
import type { NavPanelId } from '../types/lrms';

interface SidebarNavProps {
  activePanel: NavPanelId;
  onSelect: (panel: NavPanelId) => void;
  currentUserRole?: string;
  pendingRootApprovalsCount?: number;
  pendingCompanyCount?: number;
  accentColor?: string;
  language?: SupportedLanguage;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

interface NavGroup {
  label: string;
  items: Array<{
    id: NavPanelId;
    label: string;
    icon: typeof Building2;
    badge?: number;
  }>;
}

export function SidebarNav({
  activePanel,
  onSelect,
  currentUserRole,
  pendingRootApprovalsCount = 0,
  pendingCompanyCount = 0,
  accentColor = '#0F2D59',
  language = 'en',
  mobileOpen,
  onCloseMobile,
}: SidebarNavProps) {
  const isLoanOfficer = currentUserRole === 'Loan Officer';
  const isPlatformAdmin = isPlatformAdminRole(currentUserRole);

  const adminItems: NavGroup['items'] = [
    ...(isPlatformAdmin
      ? [
          {
            id: 'subscriptions' as NavPanelId,
            label: t(language, 'subscriptionsPlans'),
            icon: CreditCard,
            badge: pendingCompanyCount,
          },
        ]
      : []),
    { id: 'companies', label: t(language, 'companies'), icon: Building2 },
    { id: 'branches', label: t(language, 'branches'), icon: Building },
    {
      id: 'employees-access',
      label: t(language, 'employeesAccess'),
      icon: Lock,
      badge: isPlatformAdmin ? pendingRootApprovalsCount : 0,
    },
    ...(!isLoanOfficer
      ? [
          { id: 'data-recovery' as NavPanelId, label: t(language, 'dataRecovery'), icon: RotateCcw },
          { id: 'audit' as NavPanelId, label: t(language, 'auditTrail'), icon: History },
          { id: 'settings' as NavPanelId, label: t(language, 'settingsBackup'), icon: Settings },
        ]
      : []),
    { id: 'profile', label: t(language, 'myProfile'), icon: UserCircle2 },
  ];

  const groups: NavGroup[] = [
    {
      label: t(language, 'admin'),
      items: adminItems,
    },
  ];

  const navContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-64 select-none">
      <div className="px-4 py-4 border-b border-slate-200 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div
            className="w-7 h-7 rounded-md text-white flex items-center justify-center shrink-0 transition-colors"
            style={{ backgroundColor: accentColor }}
          >
            <Building2 className="w-4 h-4" />
          </div>
          <span className="text-sm font-semibold text-slate-900 tracking-tight whitespace-nowrap">
            Meridian Ledger
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <nav aria-label="Administration modules" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {groups.map((group) => (
          <div key={group.label}>
            <p className="px-2.5 mb-1.5 text-[11px] font-semibold text-slate-400 tracking-wide">
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activePanel === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(item.id);
                        onCloseMobile();
                      }}
                      style={active ? { backgroundColor: accentColor } : undefined}
                      className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        active
                          ? 'text-white'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-white' : 'text-slate-400'}`} />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.badge !== undefined && item.badge > 0 && (
                        <span
                          className={`text-[11px] font-mono tabular-nums ml-2 shrink-0 ${
                            active ? 'text-amber-300' : 'text-amber-700'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0">{navContent}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{navContent}</div>
        </div>
      )}
    </>
  );
}
