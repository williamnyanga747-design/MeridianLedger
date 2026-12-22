export type InterestMethod = 'FLAT' | 'REDUCING_BALANCE';
export type RepaymentFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY';
export type RepaymentRoundingMode = 'THOUSANDS_HUNDREDS' | 'EXACT';

export interface ScheduleInstallment {
  installmentNumber: number;
  dueDate: string;
  principalDue: number;
  interestDue: number;
  totalDue: number;
}

export interface LoanScheduleSummary {
  principal: number;
  interestTotal: number;
  processingFee: number;
  totalPayable: number;
  maturityDate: string;
  roundingMode: RepaymentRoundingMode;
  installments: ScheduleInstallment[];
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Rounds repayment installment amounts:
 * - Regular installments: nearest 1,000 (maelfu). If the raw installment is under 1,000,
 *   rounds to nearest 100 (min 100) so payments never collapse to zero.
 * - Final installment: rounded to nearest 100 (mamoja/mamia), including when remaining
 *   amount is below 1,000 (min 100 if positive).
 */
export function roundRepaymentAmount(amount: number, isFinal = false): number {
  const safe = Math.max(0, roundMoney(amount));
  if (safe <= 0.009) return 0;
  if (isFinal || safe < 1000) {
    return Math.max(100, Math.round(safe / 100) * 100);
  }
  return Math.round(safe / 1000) * 1000;
}

export function addPeriodToIsoDate(
  startIso: string,
  periodIndex: number,
  frequency: RepaymentFrequency,
  gracePeriodDays = 0,
): string {
  const parts = startIso.split('-').map(Number);
  const base = new Date(Date.UTC(parts[0] || 2026, (parts[1] || 1) - 1, parts[2] || 1));
  if (gracePeriodDays > 0) {
    base.setUTCDate(base.getUTCDate() + gracePeriodDays);
  }
  if (frequency === 'DAILY') {
    base.setUTCDate(base.getUTCDate() + periodIndex);
  } else if (frequency === 'WEEKLY') {
    base.setUTCDate(base.getUTCDate() + periodIndex * 7);
  } else {
    base.setUTCMonth(base.getUTCMonth() + periodIndex);
  }
  return base.toISOString().slice(0, 10);
}

export function generateRepaymentSchedule(params: {
  principal: number;
  annualInterestRatePct: number;
  termCount: number;
  frequency: RepaymentFrequency;
  interestMethod: InterestMethod;
  disbursedDate: string;
  gracePeriodDays?: number;
  processingFeeRatePct?: number;
  roundingMode?: RepaymentRoundingMode;
  firstPaymentOnStartDate?: boolean;
}): LoanScheduleSummary {
  const principal = roundMoney(params.principal);
  const termCount = Math.max(1, Math.floor(params.termCount));
  const ratePct = Math.max(0, params.annualInterestRatePct);
  const graceDays = Math.max(0, params.gracePeriodDays ?? 0);
  const processingFee = roundMoney(principal * ((params.processingFeeRatePct ?? 0) / 100));
  const roundingMode: RepaymentRoundingMode = params.roundingMode ?? 'THOUSANDS_HUNDREDS';

  const periodsPerYear =
    params.frequency === 'DAILY' ? 365 : params.frequency === 'WEEKLY' ? 52 : 12;
  const periodicRate = ratePct / 100 / periodsPerYear;

  const rawInstallments: ScheduleInstallment[] = [];
  let rawTotalInterest = 0;

  if (params.interestMethod === 'FLAT') {
    // Flat rate is applied directly to principal for the loan term
    // (e.g., 500,000 at 30% flat => 150,000 interest => 650,000 total payable).
    rawTotalInterest = roundMoney(principal * (ratePct / 100));
    const basePrincipal = roundMoney(principal / termCount);
    const baseInterest = roundMoney(rawTotalInterest / termCount);

    let allocatedPrincipal = 0;
    let allocatedInterest = 0;

    for (let i = 1; i <= termCount; i++) {
      const isLast = i === termCount;
      const pDue = isLast ? roundMoney(principal - allocatedPrincipal) : basePrincipal;
      const iDue = isLast ? roundMoney(rawTotalInterest - allocatedInterest) : baseInterest;
      allocatedPrincipal = roundMoney(allocatedPrincipal + pDue);
      allocatedInterest = roundMoney(allocatedInterest + iDue);

      const periodOffset = params.firstPaymentOnStartDate ? i - 1 : i;
      rawInstallments.push({
        installmentNumber: i,
        dueDate: addPeriodToIsoDate(params.disbursedDate, periodOffset, params.frequency, graceDays),
        principalDue: pDue,
        interestDue: iDue,
        totalDue: roundMoney(pDue + iDue),
      });
    }
  } else {
    // Reducing balance annuity (or equal principal if rate is 0)
    let remainingPrincipal = principal;
    let pmt = 0;
    if (periodicRate === 0) {
      pmt = roundMoney(principal / termCount);
    } else {
      const factor = Math.pow(1 + periodicRate, termCount);
      pmt = roundMoney((principal * periodicRate * factor) / (factor - 1));
    }

    for (let i = 1; i <= termCount; i++) {
      const isLast = i === termCount;
      const interestDue = roundMoney(remainingPrincipal * periodicRate);
      let principalDue = isLast
        ? roundMoney(remainingPrincipal)
        : roundMoney(pmt - interestDue);
      if (principalDue < 0) principalDue = 0;
      if (principalDue > remainingPrincipal) principalDue = roundMoney(remainingPrincipal);

      remainingPrincipal = roundMoney(remainingPrincipal - principalDue);
      rawTotalInterest = roundMoney(rawTotalInterest + interestDue);

      const periodOffset = params.firstPaymentOnStartDate ? i - 1 : i;
      rawInstallments.push({
        installmentNumber: i,
        dueDate: addPeriodToIsoDate(params.disbursedDate, periodOffset, params.frequency, graceDays),
        principalDue,
        interestDue,
        totalDue: roundMoney(principalDue + interestDue),
      });
    }
  }

  let installments: ScheduleInstallment[] = rawInstallments;
  let totalInterest = rawTotalInterest;

  if (roundingMode === 'THOUSANDS_HUNDREDS') {
    installments = [];
    let remPrincipal = principal;
    let remInterest = rawTotalInterest;
    let roundedInterestSum = 0;

    for (let i = 1; i <= termCount; i++) {
      const raw = rawInstallments[i - 1];
      const isLast = i === termCount;

      if (!isLast) {
        const remTotalBefore = roundMoney(remPrincipal + remInterest);
        if (remTotalBefore <= 0) {
          installments.push({
            installmentNumber: i,
            dueDate: raw.dueDate,
            principalDue: 0,
            interestDue: 0,
            totalDue: 0,
          });
          continue;
        }

        let targetTotal = roundRepaymentAmount(raw.totalDue, false);
        if (targetTotal > remTotalBefore) {
          targetTotal =
            remTotalBefore >= 1000
              ? Math.floor(remTotalBefore / 1000) * 1000
              : Math.floor(remTotalBefore / 100) * 100;
        }

        const expectedInt =
          params.interestMethod === 'REDUCING_BALANCE'
            ? roundMoney(remPrincipal * periodicRate)
            : roundMoney(raw.interestDue);
        let iDue = Math.min(expectedInt, targetTotal);
        if (params.interestMethod === 'FLAT') {
          iDue = Math.min(remInterest, iDue);
        }
        let pDue = roundMoney(targetTotal - iDue);

        if (pDue > remPrincipal) {
          pDue = roundMoney(remPrincipal);
          iDue = Math.max(0, roundMoney(targetTotal - pDue));
        }
        if (pDue < 0) {
          pDue = 0;
          iDue = targetTotal;
        }

        remPrincipal = roundMoney(remPrincipal - pDue);
        remInterest = Math.max(0, roundMoney(remInterest - iDue));
        roundedInterestSum = roundMoney(roundedInterestSum + iDue);

        installments.push({
          installmentNumber: i,
          dueDate: raw.dueDate,
          principalDue: pDue,
          interestDue: iDue,
          totalDue: roundMoney(pDue + iDue),
        });
      } else {
        // Final installment: keep exact remaining principal; round total to nearest 100
        // (and when remaining total is < 1,000, strictly round to 100s with min 100 if > 0).
        const pDue = roundMoney(remPrincipal);
        const rawLastTotal = roundMoney(pDue + remInterest);
        let targetLastTotal = roundRepaymentAmount(rawLastTotal, true);
        if (targetLastTotal < pDue) {
          targetLastTotal = Math.ceil(pDue / 100) * 100;
        }
        const iDue = Math.max(0, roundMoney(targetLastTotal - pDue));
        roundedInterestSum = roundMoney(roundedInterestSum + iDue);

        installments.push({
          installmentNumber: i,
          dueDate: raw.dueDate,
          principalDue: pDue,
          interestDue: iDue,
          totalDue: roundMoney(pDue + iDue),
        });
      }
    }

    totalInterest = roundedInterestSum;
  }

  const maturityDate =
    installments[installments.length - 1]?.dueDate ?? params.disbursedDate;

  return {
    principal,
    interestTotal: totalInterest,
    processingFee,
    totalPayable: roundMoney(principal + totalInterest),
    maturityDate,
    roundingMode,
    installments,
  };
}

export interface PaymentAllocationInput {
  paymentAmount: number;
  remainingInterest: number;
  remainingPrincipal: number;
  remainingFees?: number;
  allowOverpayment?: boolean;
}

export interface PaymentAllocationResult {
  valid: boolean;
  error?: string;
  feesAllocated: number;
  interestAllocated: number;
  principalAllocated: number;
  totalAllocated: number;
  newOutstandingBalance: number;
  eligibleForClosure: boolean;
}

export function allocateRepayment(input: PaymentAllocationInput): PaymentAllocationResult {
  const amount = roundMoney(input.paymentAmount);
  const remFees = Math.max(0, roundMoney(input.remainingFees ?? 0));
  const remInt = Math.max(0, roundMoney(input.remainingInterest));
  const remPrin = Math.max(0, roundMoney(input.remainingPrincipal));
  const totalOutstanding = roundMoney(remFees + remInt + remPrin);

  if (amount <= 0) {
    return {
      valid: false,
      error: 'Payment amount must be greater than zero.',
      feesAllocated: 0,
      interestAllocated: 0,
      principalAllocated: 0,
      totalAllocated: 0,
      newOutstandingBalance: totalOutstanding,
      eligibleForClosure: totalOutstanding === 0,
    };
  }

  if (!input.allowOverpayment && amount > roundMoney(totalOutstanding + 0.01)) {
    return {
      valid: false,
      error: `Payment (${amount.toFixed(2)}) exceeds outstanding loan balance (${totalOutstanding.toFixed(2)}).`,
      feesAllocated: 0,
      interestAllocated: 0,
      principalAllocated: 0,
      totalAllocated: 0,
      newOutstandingBalance: totalOutstanding,
      eligibleForClosure: false,
    };
  }

  let left = amount;
  const feesAllocated = roundMoney(Math.min(left, remFees));
  left = roundMoney(left - feesAllocated);

  const interestAllocated = roundMoney(Math.min(left, remInt));
  left = roundMoney(left - interestAllocated);

  const principalAllocated = roundMoney(Math.min(left, remPrin));
  const totalAllocated = roundMoney(feesAllocated + interestAllocated + principalAllocated);
  const newOutstandingBalance = Math.max(0, roundMoney(totalOutstanding - totalAllocated));

  return {
    valid: true,
    feesAllocated,
    interestAllocated,
    principalAllocated,
    totalAllocated,
    newOutstandingBalance,
    eligibleForClosure: newOutstandingBalance === 0,
  };
}

export interface ScheduleAllocationRow {
  id: number;
  installmentNumber: number;
  dueDate: string;
  principalDue: string | number;
  interestDue: string | number;
  principalPaid: string | number;
  interestPaid: string | number;
}

export interface ScheduleAllocationUpdate {
  id: number;
  installmentNumber: number;
  dueDate: string;
  addInterest: number;
  addPrincipal: number;
  nextInterestPaid: number;
  nextPrincipalPaid: number;
  status: 'PENDING' | 'PARTIAL' | 'PAID';
}

/**
 * Allocates a payment strictly installment-by-installment (waterfall):
 * settles Installment #1's interest and principal BEFORE touching Installment #2.
 * Prevents a single installment payment (e.g., 130,000) from wiping future months' interest
 * and distorting future installments down (e.g., from 130,000 to 100,000).
 */
export function allocatePaymentAcrossSchedules(params: {
  paymentAmount: number;
  schedules: ScheduleAllocationRow[];
}): {
  interestAllocated: number;
  principalAllocated: number;
  totalAllocated: number;
  remainingUnallocated: number;
  updates: ScheduleAllocationUpdate[];
} {
  let rem = roundMoney(Math.max(0, Number(params.paymentAmount || 0)));
  let totalInt = 0;
  let totalPrin = 0;
  const sorted = params.schedules
    .slice()
    .sort((a, b) => a.installmentNumber - b.installmentNumber);

  const updates: ScheduleAllocationUpdate[] = [];
  for (const s of sorted) {
    if (rem <= 0.009) break;
    const intDue = Number(s.interestDue || 0);
    const prinDue = Number(s.principalDue || 0);
    const curIntPaid = Number(s.interestPaid || 0);
    const curPrinPaid = Number(s.principalPaid || 0);

    const intLeft = Math.max(0, roundMoney(intDue - curIntPaid));
    const prinLeft = Math.max(0, roundMoney(prinDue - curPrinPaid));
    if (intLeft <= 0.009 && prinLeft <= 0.009) continue;

    const addInterest = roundMoney(Math.min(rem, intLeft));
    rem = roundMoney(rem - addInterest);

    const addPrincipal = roundMoney(Math.min(rem, prinLeft));
    rem = roundMoney(rem - addPrincipal);

    if (addInterest <= 0 && addPrincipal <= 0) continue;

    totalInt = roundMoney(totalInt + addInterest);
    totalPrin = roundMoney(totalPrin + addPrincipal);

    const nextInterestPaid = roundMoney(curIntPaid + addInterest);
    const nextPrincipalPaid = roundMoney(curPrinPaid + addPrincipal);
    const done =
      nextInterestPaid >= intDue - 0.01 &&
      nextPrincipalPaid >= prinDue - 0.01;

    updates.push({
      id: s.id,
      installmentNumber: s.installmentNumber,
      dueDate: s.dueDate,
      addInterest,
      addPrincipal,
      nextInterestPaid,
      nextPrincipalPaid,
      status: done ? 'PAID' : 'PARTIAL',
    });
  }

  return {
    interestAllocated: totalInt,
    principalAllocated: totalPrin,
    totalAllocated: roundMoney(totalInt + totalPrin),
    remainingUnallocated: rem,
    updates,
  };
}

export const ROOT_MANDATE_EMAIL = 'globaltradecore@gmail.com';

export const PRIMARY_ROLES = [
  'root_mandate',
  'Superadmin',
  'Company Admin',
  'Mid Admin',
  'Branch Admin',
  'Loan Officer',
] as const;

export type PrimaryRole = (typeof PRIMARY_ROLES)[number];

export type CrudAction = 'CREATE' | 'READ' | 'UPDATE' | 'DELETE';

export const PANEL_PERMISSION_MODULES = [
  { id: 'customers', label: 'Customers (Process Loan)' },
  { id: 'process-loan', label: 'Process Loan / Applications' },
  { id: 'loans-manage', label: 'Loan Products & Register' },
  { id: 'approval', label: 'Loan Approval' },
  { id: 'disbursement', label: 'Loan Disbursement' },
  { id: 'repayments', label: 'Loan Repayments' },
  { id: 'finance', label: 'Office Transactions & Transfers' },
  { id: 'reports', label: 'Office & Customer Reports' },
  { id: 'branches', label: 'Branches Management' },
  { id: 'employees-access', label: 'Staff & Access Control' },
  { id: 'audit', label: 'Audit Trail' },
  { id: 'settings', label: 'System Settings & Backup' },
] as const;

export type PanelPermissionModuleId = (typeof PANEL_PERMISSION_MODULES)[number]['id'];
export type MidAdminPermissions = Partial<Record<string, CrudAction[]>>;

export function parseMidAdminPermissions(raw?: string | null): MidAdminPermissions {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const validActions = new Set<CrudAction>(['CREATE', 'READ', 'UPDATE', 'DELETE']);
    const result: MidAdminPermissions = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v)) {
        result[k] = v
          .map((a) => String(a).toUpperCase() as CrudAction)
          .filter((a) => validActions.has(a));
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function isRootMandateRole(role?: string | null): boolean {
  return role === 'root_mandate' || role === 'Super Administrator';
}

export function isPlatformAdminRole(role?: string | null): boolean {
  return role === 'root_mandate' || role === 'Superadmin' || role === 'Super Administrator';
}

export function isCompanyOwnerOrAdminRole(role?: string | null): boolean {
  return (
    role === 'root_mandate' ||
    role === 'Superadmin' ||
    role === 'Super Administrator' ||
    role === 'Company Admin' ||
    role === 'Company Owner' ||
    role === 'Company Administrator'
  );
}

export function isBranchAdminRole(role?: string | null): boolean {
  return role === 'Branch Admin' || role === 'Branch Manager';
}

export function parseAssignedBranchIds(
  raw?: string | number[] | null,
  fallbackBranchId?: number | null,
): number[] {
  const result: number[] = [];
  const pushValid = (val: unknown) => {
    const n = Number(val);
    if (Number.isInteger(n) && n > 0 && !result.includes(n)) {
      result.push(n);
    }
  };
  if (Array.isArray(raw)) {
    for (const item of raw) pushValid(item);
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const item of parsed) pushValid(item);
      }
    } catch {
      // Ignore malformed JSON and fall back cleanly
    }
  }
  if (fallbackBranchId != null) {
    pushValid(fallbackBranchId);
  }
  return result;
}

export function resolveAuditDeleteMode(
  role?: string | null,
): 'PERMANENT' | 'HIDE_FOR_BRANCH' | 'DENIED' {
  if (isCompanyOwnerOrAdminRole(role)) return 'PERMANENT';
  if (isBranchAdminRole(role)) return 'HIDE_FOR_BRANCH';
  return 'DENIED';
}

export function isMidAdminRole(role?: string | null): boolean {
  return role === 'Mid Admin';
}

export function hasMidAdminPermission(
  user: { role?: string | null; permissions?: string | null; status?: string | null },
  moduleId: string,
  action: CrudAction,
): boolean {
  if (user.status && user.status !== 'ACTIVE') return false;
  if (!isMidAdminRole(user.role)) return true;
  const perms = parseMidAdminPermissions(user.permissions);
  const actions = perms[moduleId] ?? [];
  return actions.includes(action);
}

export function getRoleDescription(role: string): string {
  switch (role) {
    case 'root_mandate':
    case 'Super Administrator':
      return 'Mmiliki wa kampuni / mfumo (udhibiti kamili na idhini ya mwisho)';
    case 'Superadmin':
      return 'Msaidizi mkuu wa root_mandate';
    case 'Company Admin':
    case 'Company Owner':
    case 'Company Administrator':
      return 'Admin mkuu wa kampuni';
    case 'Mid Admin':
      return 'Msaidizi wa admin mkuu (CRUD hadi apewe permission)';
    case 'Branch Admin':
    case 'Branch Manager':
      return 'Msaidizi wa admin ndani ya tawi (branch)';
    case 'Loan Officer':
      return 'Majukumu yote ya kila siku ndani ya ofisi za tawi';
    default:
      return role;
  }
}

export type CriticalActionType =
  | 'DELETE'
  | 'REVERSE_PAYMENT'
  | 'MANAGE_COMPANY'
  | 'MANAGE_BRANCH'
  | 'MANAGE_STAFF'
  | 'ROOT_APPROVE'
  | 'TREASURY_TRANSFER'
  | 'CLOSE_LOAN'
  | 'APPROVE_LOAN'
  | 'SETTINGS_BACKUP'
  | 'VIEW_AUDIT'
  | 'MANAGE_PERMISSIONS';

export function isRootMandateUser(user: { role?: string | null; email?: string | null }): boolean {
  return isRootMandateRole(user.role);
}

export function canManageMidAdminPermissions(user: {
  role?: string | null;
  status?: string | null;
}): boolean {
  if (user.status && user.status !== 'ACTIVE') return false;
  return isCompanyOwnerOrAdminRole(user.role);
}

export function canPerformSensitiveAction(
  user: { role?: string | null; email?: string | null; status?: string | null; permissions?: string | null },
  action: CriticalActionType,
  moduleId?: string,
): { allowed: boolean; reason?: string } {
  if (user.status && user.status !== 'ACTIVE') {
    return {
      allowed: false,
      reason:
        user.status === 'PENDING_APPROVAL'
          ? 'Account access is awaiting root_mandate approval.'
          : 'User account is suspended.',
    };
  }

  const role = user.role ?? '';

  if (action === 'ROOT_APPROVE') {
    if (isPlatformAdminRole(role)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: 'Only root_mandate or Superadmin can approve pending staff access.',
    };
  }

  if (action === 'MANAGE_PERMISSIONS') {
    if (isCompanyOwnerOrAdminRole(role)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: 'Only root_mandate, Superadmin, or Company Admin can grant Mid Admin permissions.',
    };
  }

  if (isRootMandateRole(role) || role === 'Superadmin') {
    return { allowed: true };
  }

  if (role === 'Loan Officer') {
    if (action === 'TREASURY_TRANSFER') {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason:
        'Loan Officer role is restricted from delete actions and privileged admin controls.',
    };
  }

  if (role === 'Mid Admin') {
    const actionModuleMap: Record<CriticalActionType, { mod: string; crud: CrudAction }> = {
      DELETE: { mod: moduleId ?? 'customers', crud: 'DELETE' },
      REVERSE_PAYMENT: { mod: 'repayments', crud: 'UPDATE' },
      MANAGE_COMPANY: { mod: 'settings', crud: 'UPDATE' },
      MANAGE_BRANCH: { mod: 'branches', crud: 'CREATE' },
      MANAGE_STAFF: { mod: 'employees-access', crud: 'CREATE' },
      ROOT_APPROVE: { mod: 'employees-access', crud: 'UPDATE' },
      TREASURY_TRANSFER: { mod: 'finance', crud: 'CREATE' },
      CLOSE_LOAN: { mod: 'loans-manage', crud: 'UPDATE' },
      APPROVE_LOAN: { mod: 'approval', crud: 'UPDATE' },
      SETTINGS_BACKUP: { mod: 'settings', crud: 'READ' },
      VIEW_AUDIT: { mod: 'audit', crud: 'READ' },
      MANAGE_PERMISSIONS: { mod: 'employees-access', crud: 'UPDATE' },
    };
    const required = actionModuleMap[action];
    if (hasMidAdminPermission(user, required.mod, required.crud)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `Mid Admin requires explicit ${required.crud} permission on "${required.mod}" granted by Company Admin, Superadmin, or root_mandate.`,
    };
  }

  if (role === 'Auditor') {
    if (action === 'VIEW_AUDIT' || action === 'SETTINGS_BACKUP') {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: 'Auditor access is read-only and cannot modify records.',
    };
  }

  if (role === 'Report Officer' || role === 'Prospective Owner') {
    return {
      allowed: false,
      reason: `${role} does not have permission for this control action.`,
    };
  }

  if (role === 'Company Admin' || role === 'Company Owner' || role === 'Company Administrator') {
    return { allowed: true };
  }

  if (role === 'Company Manager' || role === 'Branch Admin' || role === 'Branch Manager') {
    const managerAllowed: CriticalActionType[] = [
      'MANAGE_BRANCH',
      'APPROVE_LOAN',
      'TREASURY_TRANSFER',
      'CLOSE_LOAN',
      'VIEW_AUDIT',
    ];
    if (managerAllowed.includes(action)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `${role} is not authorized for ${action.toLowerCase().replace(/_/g, ' ')}.`,
    };
  }

  if (role === 'Approving Officer' && action === 'APPROVE_LOAN') {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: `${role || 'User'} is not authorized to perform this sensitive action.`,
  };
}

export function canApproveApplication(params: {
  createdByUid: string;
  approverUid: string;
  approverRole: string;
  applicationCompanyId: number;
  approverCompanyId: number | null;
  applicationStatus: string;
  allowSoleOwnerOverride?: boolean;
  approverPermissions?: string | null;
}): { allowed: boolean; reason?: string } {
  const allowedRoles = [
    'root_mandate',
    'Superadmin',
    'Super Administrator',
    'Company Admin',
    'Company Owner',
    'Company Administrator',
    'Company Manager',
    'Branch Admin',
    'Branch Manager',
    'Approving Officer',
    'Mid Admin',
  ];
  if (!allowedRoles.includes(params.approverRole)) {
    return { allowed: false, reason: 'User role is not authorized to approve loans.' };
  }
  if (
    params.approverRole === 'Mid Admin' &&
    !hasMidAdminPermission(
      { role: params.approverRole, permissions: params.approverPermissions, status: 'ACTIVE' },
      'approval',
      'UPDATE',
    )
  ) {
    return {
      allowed: false,
      reason: 'Mid Admin requires UPDATE permission on Loan Approval to approve applications.',
    };
  }
  const canSelfApproveAsSoleOwner =
    params.allowSoleOwnerOverride === true &&
    (params.approverRole === 'Company Owner' ||
      params.approverRole === 'root_mandate' ||
      params.approverRole === 'Company Admin');
  if (params.createdByUid === params.approverUid && !canSelfApproveAsSoleOwner) {
    return {
      allowed: false,
      reason: 'Single-approver control: the loan creator cannot approve their own application.',
    };
  }
  if (
    !isPlatformAdminRole(params.approverRole) &&
    params.approverCompanyId !== params.applicationCompanyId
  ) {
    return {
      allowed: false,
      reason: 'Cross-company isolation: cannot approve another company’s loan application.',
    };
  }
  if (params.applicationStatus === 'APPROVED' || params.applicationStatus === 'DISBURSED') {
    return {
      allowed: false,
      reason: `Application is already in ${params.applicationStatus} state.`,
    };
  }
  return { allowed: true };
}

export function canDisburseApplication(params: {
  applicationStatus: string;
  hasValidApproval: boolean;
  userRole: string;
  userPermissions?: string | null;
}): { allowed: boolean; reason?: string } {
  const allowedRoles = [
    'root_mandate',
    'Superadmin',
    'Super Administrator',
    'Company Admin',
    'Company Owner',
    'Company Administrator',
    'Branch Admin',
    'Branch Manager',
    'Cashier',
    'Loan Officer',
    'Mid Admin',
  ];
  if (!allowedRoles.includes(params.userRole)) {
    return { allowed: false, reason: 'User role is not authorized to disburse approved funds.' };
  }
  if (
    params.userRole === 'Mid Admin' &&
    !hasMidAdminPermission(
      { role: params.userRole, permissions: params.userPermissions, status: 'ACTIVE' },
      'disbursement',
      'CREATE',
    )
  ) {
    return {
      allowed: false,
      reason: 'Mid Admin requires CREATE permission on Loan Disbursement to release funds.',
    };
  }
  if (params.applicationStatus !== 'APPROVED' || !params.hasValidApproval) {
    return {
      allowed: false,
      reason: 'Disbursement blocked: application must hold a valid final approval first.',
    };
  }
  return { allowed: true };
}

export function computeArrearsAgingDays(earliestOverdueDueDate: string | null, asOfIso: string): number {
  if (!earliestOverdueDueDate) return 0;
  const due = new Date(`${earliestOverdueDueDate}T00:00:00Z`).getTime();
  const ref = new Date(`${asOfIso}T00:00:00Z`).getTime();
  if (Number.isNaN(due) || Number.isNaN(ref) || ref <= due) return 0;
  return Math.floor((ref - due) / (1000 * 60 * 60 * 24));
}

export function getAgingBucket(daysOverdue: number): 'CURRENT' | '1-30 DAYS' | '31-60 DAYS' | '61-90 DAYS' | '90+ DAYS' {
  if (daysOverdue <= 0) return 'CURRENT';
  if (daysOverdue <= 30) return '1-30 DAYS';
  if (daysOverdue <= 60) return '31-60 DAYS';
  if (daysOverdue <= 90) return '61-90 DAYS';
  return '90+ DAYS';
}

export function verifyTrialBalance(lines: Array<{ debit: number; credit: number }>): {
  totalDebits: number;
  totalCredits: number;
  balanced: boolean;
} {
  let totalDebits = 0;
  let totalCredits = 0;
  for (const line of lines) {
    totalDebits = roundMoney(totalDebits + line.debit);
    totalCredits = roundMoney(totalCredits + line.credit);
  }
  return {
    totalDebits,
    totalCredits,
    balanced: Math.abs(totalDebits - totalCredits) < 0.01,
  };
}

export interface AffordabilityPlanInput {
  monthlyIncome: number;
  monthlyObligations: number;
  debtServiceRatioPct: number;
  annualInterestRatePct: number;
  termCount: number;
  frequency: RepaymentFrequency;
  interestMethod: InterestMethod;
  processingFeeRatePct?: number;
}

export interface AffordabilityPlanResult {
  monthlyDisposableIncome: number;
  maxAffordableMonthlyPayment: number;
  targetInstallmentAmount: number;
  maxEligiblePrincipal: number;
  totalInterest: number;
  processingFee: number;
  totalPayable: number;
  termCount: number;
  frequency: RepaymentFrequency;
}

export function calculateAffordabilityPlan(
  input: AffordabilityPlanInput,
): AffordabilityPlanResult {
  const income = Math.max(0, roundMoney(input.monthlyIncome));
  const obligations = Math.max(0, roundMoney(input.monthlyObligations));
  const dsr = Math.min(90, Math.max(5, input.debtServiceRatioPct)) / 100;
  const termCount = Math.max(1, Math.floor(input.termCount));
  const ratePct = Math.max(0, input.annualInterestRatePct);
  const feeRatePct = Math.max(0, input.processingFeeRatePct ?? 0);

  const disposable = Math.max(0, roundMoney(income - obligations));
  const maxMonthlyPayment = roundMoney(disposable * dsr);

  const periodsPerYear =
    input.frequency === 'DAILY' ? 365 : input.frequency === 'WEEKLY' ? 52 : 12;
  const targetInstallment = roundMoney((maxMonthlyPayment * 12) / periodsPerYear);
  const periodicRate = ratePct / 100 / periodsPerYear;

  let maxPrincipal = 0;
  if (targetInstallment > 0) {
    if (input.interestMethod === 'FLAT') {
      const totalFactor = 1 + ratePct / 100;
      maxPrincipal = roundMoney((targetInstallment * termCount) / totalFactor);
    } else if (periodicRate === 0) {
      maxPrincipal = roundMoney(targetInstallment * termCount);
    } else {
      const factor = Math.pow(1 + periodicRate, termCount);
      maxPrincipal = roundMoney(
        (targetInstallment * (factor - 1)) / (periodicRate * factor),
      );
    }
  }

  const schedule = generateRepaymentSchedule({
    principal: maxPrincipal,
    annualInterestRatePct: ratePct,
    termCount,
    frequency: input.frequency,
    interestMethod: input.interestMethod,
    disbursedDate: '2026-12-13',
    processingFeeRatePct: feeRatePct,
  });

  return {
    monthlyDisposableIncome: disposable,
    maxAffordableMonthlyPayment: maxMonthlyPayment,
    targetInstallmentAmount: targetInstallment,
    maxEligiblePrincipal: maxPrincipal,
    totalInterest: schedule.interestTotal,
    processingFee: schedule.processingFee,
    totalPayable: schedule.totalPayable,
    termCount,
    frequency: input.frequency,
  };
}

export function isLoanExpired(
  loan: { maturityDate: string; outstandingBalance: string | number; status: string },
  asOfIso: string,
): boolean {
  if (loan.status === 'CLOSED' || loan.status === 'PAID_OFF') return false;
  if (Number(loan.outstandingBalance) <= 0.01) return false;
  return loan.maturityDate < asOfIso;
}

export interface FinancialStatementSummary {
  interestIncome: number;
  feeIncome: number;
  otherOperatingIncome: number;
  totalRevenue: number;
  operatingExpenses: number;
  bankCharges: number;
  bankTransferExpenses: number;
  totalExpenses: number;
  netOperatingIncome: number;
  totalCashAndBank: number;
  loansReceivable: number;
  totalAssets: number;
}

export function buildFinancialStatementSummary(params: {
  loans: Array<{
    interestPaid: string | number;
    feesPaid: string | number;
    principal: string | number;
    principalPaid: string | number;
    status: string;
  }>;
  repayments: Array<{
    isReversed: boolean;
    interestAllocated: string | number;
    feesAllocated: string | number;
  }>;
  expenses: Array<{ category: string; amount: string | number; status?: string }>;
  cashAccounts: Array<{ balance: string | number }>;
}): FinancialStatementSummary {
  const interestIncome = roundMoney(
    params.loans.reduce((s, l) => s + Number(l.interestPaid || 0), 0),
  );
  const feeIncome = roundMoney(
    params.loans.reduce((s, l) => s + Number(l.feesPaid || 0), 0),
  );

  let otherOperatingIncome = 0;
  let operatingExpenses = 0;
  let bankCharges = 0;
  let bankTransferExpenses = 0;

  for (const exp of params.expenses) {
    if (exp.status === 'REVERSED') continue;
    const amt = Number(exp.amount || 0);
    const cat = exp.category.toLowerCase();
    if (cat.includes('income')) {
      otherOperatingIncome = roundMoney(otherOperatingIncome + amt);
    } else if (cat.includes('transfer')) {
      bankTransferExpenses = roundMoney(bankTransferExpenses + amt);
    } else if (cat.includes('bank charge')) {
      bankCharges = roundMoney(bankCharges + amt);
    } else {
      operatingExpenses = roundMoney(operatingExpenses + amt);
    }
  }

  const totalRevenue = roundMoney(interestIncome + feeIncome + otherOperatingIncome);
  const totalExpenses = roundMoney(operatingExpenses + bankCharges + bankTransferExpenses);
  const netOperatingIncome = roundMoney(totalRevenue - totalExpenses);

  const totalCashAndBank = roundMoney(
    params.cashAccounts.reduce((s, a) => s + Number(a.balance || 0), 0),
  );
  const loansReceivable = roundMoney(
    params.loans
      .filter((l) => l.status !== 'CLOSED')
      .reduce((s, l) => s + Math.max(0, Number(l.principal || 0) - Number(l.principalPaid || 0)), 0),
  );
  const totalAssets = roundMoney(totalCashAndBank + loansReceivable);

  return {
    interestIncome,
    feeIncome,
    otherOperatingIncome,
    totalRevenue,
    operatingExpenses,
    bankCharges,
    bankTransferExpenses,
    totalExpenses,
    netOperatingIncome,
    totalCashAndBank,
    loansReceivable,
    totalAssets,
  };
}

export interface LiveRepaymentPreview {
  remainingBalance: number;
  statusLabel: 'OUTSTANDING' | 'SETTLED' | 'OVERPAYMENT';
}

export function computeLiveRepaymentPreview(params: {
  currentOutstanding: number | string;
  enteredAmount: number | string;
}): LiveRepaymentPreview {
  const current = Math.max(0, roundMoney(Number(params.currentOutstanding || 0)));
  const paid = Math.max(0, roundMoney(Number(params.enteredAmount || 0)));
  if (paid > roundMoney(current + 0.01)) {
    return {
      remainingBalance: 0,
      statusLabel: 'OVERPAYMENT',
    };
  }
  const rem = Math.max(0, roundMoney(current - paid));
  return {
    remainingBalance: rem,
    statusLabel: rem <= 0.01 ? 'SETTLED' : 'OUTSTANDING',
  };
}

export interface NextInstallmentInfo {
  installmentNumber: number;
  dueDate: string;
  monthYm: string;
  totalDue: number;
  alreadyPaid: number;
  remainingDue: number;
}

export function findNextInstallmentForLoan(
  schedules: Array<{
    installmentNumber: number;
    dueDate: string;
    totalDue: string | number;
    principalPaid: string | number;
    interestPaid: string | number;
    status: string;
  }>,
): NextInstallmentInfo | null {
  if (schedules.length === 0) return null;
  const sorted = [...schedules].sort((a, b) => a.installmentNumber - b.installmentNumber);
  const next = sorted.find((s) => s.status !== 'PAID') ?? sorted[sorted.length - 1];
  const totalDue = roundMoney(Number(next.totalDue || 0));
  const alreadyPaid = roundMoney(Number(next.principalPaid || 0) + Number(next.interestPaid || 0));
  const remainingDue = Math.max(0, roundMoney(totalDue - alreadyPaid));
  return {
    installmentNumber: next.installmentNumber,
    dueDate: next.dueDate,
    monthYm: next.dueDate.slice(0, 7),
    totalDue,
    alreadyPaid,
    remainingDue: remainingDue > 0 ? remainingDue : totalDue,
  };
}

export interface CustomerStatementEntry {
  kind: 'LOAN_ORIGINATION' | 'REPAYMENT';
  date: string;
  receiptNo: string;
  repaymentId: number | null;
  loanId: number;
  loanNumber: string;
  loanType: string;
  description: string;
  loanDebit: number;
  paidCredit: number;
  loanRunningBalance: number;
  isReversed: boolean;
}

export function buildGroupedCustomerStatement(params: {
  loans: Array<{
    id: number;
    loanNumber: string;
    productId: number;
    disbursedDate: string;
    totalPayable: string | number;
  }>;
  repayments: Array<{
    id: number;
    loanId: number;
    receiptNumber: string;
    paymentDate: string;
    amount: string | number;
    method: string;
    isReversed: boolean;
  }>;
  products: Array<{ id: number; productName: string }>;
}): { entries: CustomerStatementEntry[]; cumulativeOutstanding: number } {
  const sortedLoans = [...params.loans].sort((a, b) =>
    a.disbursedDate.localeCompare(b.disbursedDate) || a.id - b.id,
  );
  const entries: CustomerStatementEntry[] = [];
  let cumulativeOutstanding = 0;

  for (const loan of sortedLoans) {
    const product = params.products.find((p) => p.id === loan.productId);
    const loanType = product?.productName ?? 'Loan';
    let loanBal = roundMoney(Number(loan.totalPayable || 0));

    entries.push({
      kind: 'LOAN_ORIGINATION',
      date: loan.disbursedDate,
      receiptNo: loan.loanNumber.split('-').pop() || loan.loanNumber,
      repaymentId: null,
      loanId: loan.id,
      loanNumber: loan.loanNumber,
      loanType,
      description: 'Loan Taken and interest',
      loanDebit: loanBal,
      paidCredit: 0,
      loanRunningBalance: loanBal,
      isReversed: false,
    });

    const loanRepayments = params.repayments
      .filter((r) => r.loanId === loan.id)
      .sort((a, b) => a.paymentDate.localeCompare(b.paymentDate) || a.id - b.id);

    for (const rep of loanRepayments) {
      const amt = roundMoney(Number(rep.amount || 0));
      if (rep.isReversed) {
        entries.push({
          kind: 'REPAYMENT',
          date: rep.paymentDate,
          receiptNo: rep.receiptNumber,
          repaymentId: rep.id,
          loanId: loan.id,
          loanNumber: loan.loanNumber,
          loanType,
          description: `Loan payment (${rep.method}) — Reversed`,
          loanDebit: 0,
          paidCredit: 0,
          loanRunningBalance: loanBal,
          isReversed: true,
        });
      } else {
        loanBal = Math.max(0, roundMoney(loanBal - amt));
        entries.push({
          kind: 'REPAYMENT',
          date: rep.paymentDate,
          receiptNo: rep.receiptNumber,
          repaymentId: rep.id,
          loanId: loan.id,
          loanNumber: loan.loanNumber,
          loanType,
          description: 'Loan payment',
          loanDebit: 0,
          paidCredit: amt,
          loanRunningBalance: loanBal,
          isReversed: false,
        });
      }
    }

    cumulativeOutstanding = roundMoney(cumulativeOutstanding + loanBal);
  }

  return { entries, cumulativeOutstanding };
}

export interface MonthlyOwedMatrixCell {
  monthYm: string;
  paid: number;
  out: number;
}

export interface MonthlyOwedMatrixRow {
  loanId: number;
  loanNumber: string;
  customerId: number;
  customerName: string;
  checkNumber: string;
  cells: MonthlyOwedMatrixCell[];
}

export function buildMonthlyOwedMatrix(params: {
  startMonthYm: string;
  monthCount: number;
  loans: Array<{
    id: number;
    loanNumber: string;
    customerId: number;
    outstandingBalance: string | number;
    status: string;
  }>;
  customers: Array<{
    id: number;
    firstName: string;
    middleName?: string;
    lastName: string;
    nationalId: string;
    customerNumber: string;
  }>;
  schedules: Array<{
    loanId: number;
    dueDate: string;
    totalDue: string | number;
    principalPaid: string | number;
    interestPaid: string | number;
  }>;
  repayments?: Array<{
    loanId: number;
    businessDate?: string | null;
    paymentDate: string;
    amount: string | number;
    isReversed?: boolean;
  }>;
  /** Optional: restrict rows to loans whose first installment falls in this YYYY-MM (or earlier if includeEarlierCohorts is true). */
  cohortMonthYm?: string;
  includeEarlierCohorts?: boolean;
}): { months: string[]; rows: MonthlyOwedMatrixRow[] } {
  const [startYearStr, startMonthStr] = params.startMonthYm.split('-');
  const startYear = Number(startYearStr) || 2026;
  const startMonth = (Number(startMonthStr) || 12) - 1;
  const count = Math.max(1, Math.min(12, Math.floor(params.monthCount)));

  const months: string[] = [];
  for (let i = 0; i < count; i++) {
    const dt = new Date(Date.UTC(startYear, startMonth + i, 1));
    months.push(dt.toISOString().slice(0, 7));
  }

  const cohortYm = params.cohortMonthYm;
  const activeOwedLoans = params.loans.filter((l) => {
    const loanScheds = params.schedules.filter((s) => s.loanId === l.id);
    const hasBalance = l.status !== 'CLOSED' && Number(l.outstandingBalance) > 0.01;
    const hasPaidInWindow = loanScheds.some(
      (s) =>
        months.includes(s.dueDate.slice(0, 7)) &&
        (Number(s.principalPaid || 0) + Number(s.interestPaid || 0) > 0.01),
    );
    if (!hasBalance && !hasPaidInWindow) return false;

    if (cohortYm && loanScheds.length > 0) {
      const firstYm = loanScheds
        .map((s) => s.dueDate.slice(0, 7))
        .sort((a, b) => a.localeCompare(b))[0];
      if (params.includeEarlierCohorts) {
        return firstYm <= cohortYm;
      }
      return firstYm === cohortYm;
    }
    return true;
  });

  const rows: MonthlyOwedMatrixRow[] = [];
  for (const loan of activeOwedLoans) {
    const cust = params.customers.find((c) => c.id === loan.customerId);
    const loanSchedules = params.schedules.filter((s) => s.loanId === loan.id);

    const cells: MonthlyOwedMatrixCell[] = months.map((ym) => {
      const matching = loanSchedules.filter((s) => s.dueDate.slice(0, 7) === ym);
      const paid = roundMoney(
        matching.reduce(
          (acc, s) => acc + Number(s.principalPaid || 0) + Number(s.interestPaid || 0),
          0,
        ),
      );
      const due = roundMoney(matching.reduce((acc, s) => acc + Number(s.totalDue || 0), 0));
      const out = Math.max(0, roundMoney(due - paid));
      return { monthYm: ym, paid, out };
    });

    rows.push({
      loanId: loan.id,
      loanNumber: loan.loanNumber,
      customerId: loan.customerId,
      customerName: cust
        ? [cust.firstName, cust.middleName, cust.lastName].filter(Boolean).join(' ')
        : '—',
      checkNumber: cust?.nationalId || cust?.customerNumber || '—',
      cells,
    });
  }

  rows.sort((a, b) => a.customerName.localeCompare(b.customerName));
  return { months, rows };
}


