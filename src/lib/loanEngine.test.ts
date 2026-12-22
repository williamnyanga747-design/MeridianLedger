import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocatePaymentAcrossSchedules,
  allocateRepayment,
  buildFinancialStatementSummary,
  calculateAffordabilityPlan,
  canApproveApplication,
  canDisburseApplication,
  computeArrearsAgingDays,
  generateRepaymentSchedule,
  getAgingBucket,
  isLoanExpired,
  parseAssignedBranchIds,
  resolveAuditDeleteMode,
  roundMoney,
  roundRepaymentAmount,
  verifyTrialBalance,
} from './loanEngine';

test('flat interest schedule sums principal and interest accurately', () => {
  const result = generateRepaymentSchedule({
    principal: 12000,
    annualInterestRatePct: 12,
    termCount: 12,
    frequency: 'MONTHLY',
    interestMethod: 'FLAT',
    disbursedDate: '2026-01-01',
    processingFeeRatePct: 2,
    roundingMode: 'EXACT',
  });

  assert.equal(result.installments.length, 12);
  assert.equal(result.interestTotal, 1440);
  assert.equal(result.processingFee, 240);
  assert.equal(result.totalPayable, 13440);
  assert.equal(result.maturityDate, '2027-01-01');

  const principalSum = roundMoney(
    result.installments.reduce((acc, item) => acc + item.principalDue, 0),
  );
  const interestSum = roundMoney(
    result.installments.reduce((acc, item) => acc + item.interestDue, 0),
  );
  assert.equal(principalSum, 12000);
  assert.equal(interestSum, 1440);
});

test('flat interest applies directly to principal (500,000 @ 30% => 650,000) and honors firstPaymentOnStartDate', () => {
  const fiveMonth = generateRepaymentSchedule({
    principal: 500000,
    annualInterestRatePct: 30,
    termCount: 5,
    frequency: 'MONTHLY',
    interestMethod: 'FLAT',
    disbursedDate: '2027-01-01',
    firstPaymentOnStartDate: true,
    roundingMode: 'EXACT',
  });
  assert.equal(fiveMonth.interestTotal, 150000);
  assert.equal(fiveMonth.totalPayable, 650000);
  assert.equal(fiveMonth.installments[0].dueDate, '2027-01-01');
  assert.equal(fiveMonth.installments[1].dueDate, '2027-02-01');
  assert.equal(fiveMonth.installments[4].dueDate, '2027-05-01');
  assert.equal(fiveMonth.maturityDate, '2027-05-01');

  const sevenMonthRounded = generateRepaymentSchedule({
    principal: 500000,
    annualInterestRatePct: 30,
    termCount: 7,
    frequency: 'MONTHLY',
    interestMethod: 'FLAT',
    disbursedDate: '2027-01-01',
    firstPaymentOnStartDate: true,
    roundingMode: 'THOUSANDS_HUNDREDS',
  });
  assert.equal(sevenMonthRounded.interestTotal, 150000);
  assert.equal(sevenMonthRounded.totalPayable, 650000);
  assert.equal(sevenMonthRounded.installments[0].dueDate, '2027-01-01');
  assert.equal(sevenMonthRounded.installments[0].totalDue, 93000);
  assert.equal(sevenMonthRounded.installments[6].totalDue, 92000);
});

test('reducing-balance schedule amortizes principal down to zero', () => {
  const result = generateRepaymentSchedule({
    principal: 10000,
    annualInterestRatePct: 18,
    termCount: 6,
    frequency: 'MONTHLY',
    interestMethod: 'REDUCING_BALANCE',
    disbursedDate: '2026-03-15',
  });

  assert.equal(result.installments.length, 6);
  const principalSum = roundMoney(
    result.installments.reduce((acc, item) => acc + item.principalDue, 0),
  );
  assert.equal(principalSum, 10000);
  assert.ok(result.installments[0].interestDue > result.installments[5].interestDue);
});

test('payment allocation settles fees, then interest, then principal, and flags closure', () => {
  const partial = allocateRepayment({
    paymentAmount: 500,
    remainingFees: 50,
    remainingInterest: 200,
    remainingPrincipal: 1000,
  });
  assert.equal(partial.valid, true);
  assert.equal(partial.feesAllocated, 50);
  assert.equal(partial.interestAllocated, 200);
  assert.equal(partial.principalAllocated, 250);
  assert.equal(partial.newOutstandingBalance, 750);
  assert.equal(partial.eligibleForClosure, false);

  const finalPayoff = allocateRepayment({
    paymentAmount: 750,
    remainingFees: 0,
    remainingInterest: 0,
    remainingPrincipal: 750,
  });
  assert.equal(finalPayoff.valid, true);
  assert.equal(finalPayoff.newOutstandingBalance, 0);
  assert.equal(finalPayoff.eligibleForClosure, true);
});

test('overpayment is rejected when policy disallows overpayment', () => {
  const res = allocateRepayment({
    paymentAmount: 1500,
    remainingFees: 0,
    remainingInterest: 100,
    remainingPrincipal: 1000,
    allowOverpayment: false,
  });
  assert.equal(res.valid, false);
  assert.ok(res.error?.includes('exceeds'));
});

test('single-approver control blocks self-approval and cross-company approval', () => {
  const selfAttempt = canApproveApplication({
    createdByUid: 'user-1',
    approverUid: 'user-1',
    approverRole: 'Approving Officer',
    applicationCompanyId: 1,
    approverCompanyId: 1,
    applicationStatus: 'ASSESSMENT_COMPLETE',
  });
  assert.equal(selfAttempt.allowed, false);

  const crossCompanyAttempt = canApproveApplication({
    createdByUid: 'user-1',
    approverUid: 'user-2',
    approverRole: 'Company Manager',
    applicationCompanyId: 1,
    approverCompanyId: 2,
    applicationStatus: 'ASSESSMENT_COMPLETE',
  });
  assert.equal(crossCompanyAttempt.allowed, false);

  const validAttempt = canApproveApplication({
    createdByUid: 'user-1',
    approverUid: 'user-2',
    approverRole: 'Approving Officer',
    applicationCompanyId: 1,
    approverCompanyId: 1,
    applicationStatus: 'ASSESSMENT_COMPLETE',
  });
  assert.equal(validAttempt.allowed, true);
});

test('disbursement is blocked for unapproved or rejected applications', () => {
  const blocked = canDisburseApplication({
    applicationStatus: 'REJECTED',
    hasValidApproval: false,
    userRole: 'Cashier',
  });
  assert.equal(blocked.allowed, false);

  const allowed = canDisburseApplication({
    applicationStatus: 'APPROVED',
    hasValidApproval: true,
    userRole: 'Cashier',
  });
  assert.equal(allowed.allowed, true);
});

test('arrears aging and trial balance checks behave deterministically', () => {
  const days = computeArrearsAgingDays('2026-10-01', '2026-11-15');
  assert.equal(days, 45);
  assert.equal(getAgingBucket(days), '31-60 DAYS');
  assert.equal(getAgingBucket(0), 'CURRENT');

  const tb = verifyTrialBalance([
    { debit: 10000, credit: 0 },
    { debit: 0, credit: 10000 },
    { debit: 1200, credit: 0 },
    { debit: 0, credit: 1200 },
  ]);
  assert.equal(tb.balanced, true);
  assert.equal(tb.totalDebits, 11200);
});

test('customer plan calculator reverse-solves eligible principal from income & DSR', () => {
  const flatPlan = calculateAffordabilityPlan({
    monthlyIncome: 5000,
    monthlyObligations: 1000,
    debtServiceRatioPct: 40,
    annualInterestRatePct: 12,
    termCount: 12,
    frequency: 'MONTHLY',
    interestMethod: 'FLAT',
    processingFeeRatePct: 2,
  });
  // Disposable = 4000, 40% DSR => 1600/mo; 12m flat @ 12% => 1600*12 / 1.12 = 17142.86
  assert.equal(flatPlan.monthlyDisposableIncome, 4000);
  assert.equal(flatPlan.maxAffordableMonthlyPayment, 1600);
  assert.equal(flatPlan.maxEligiblePrincipal, 17142.86);

  const reducingPlan = calculateAffordabilityPlan({
    monthlyIncome: 5000,
    monthlyObligations: 1000,
    debtServiceRatioPct: 40,
    annualInterestRatePct: 18,
    termCount: 12,
    frequency: 'MONTHLY',
    interestMethod: 'REDUCING_BALANCE',
  });
  assert.ok(reducingPlan.maxEligiblePrincipal > 17000 && reducingPlan.maxEligiblePrincipal < 18000);
});

test('expired loan detection and financial statement summary aggregate accurately', () => {
  assert.equal(
    isLoanExpired({ maturityDate: '2026-11-30', outstandingBalance: '450.00', status: 'IN_ARREARS' }, '2026-12-13'),
    true,
  );
  assert.equal(
    isLoanExpired({ maturityDate: '2026-11-30', outstandingBalance: '0.00', status: 'PAID_OFF' }, '2026-12-13'),
    false,
  );
  assert.equal(
    isLoanExpired({ maturityDate: '2027-03-01', outstandingBalance: '5000.00', status: 'ACTIVE' }, '2026-12-13'),
    false,
  );

  const fs = buildFinancialStatementSummary({
    loans: [
      { interestPaid: '900.00', feesPaid: '200.00', principal: '10000.00', principalPaid: '4000.00', status: 'ACTIVE' },
      { interestPaid: '300.00', feesPaid: '100.00', principal: '5000.00', principalPaid: '5000.00', status: 'CLOSED' },
    ],
    repayments: [],
    expenses: [
      { category: 'Branch Utilities & Security', amount: '400.00' },
      { category: 'Bank Transfer Charges', amount: '45.00' },
      { category: 'Bank Charges', amount: '30.00' },
      { category: 'Office Income - Commission', amount: '125.00' },
    ],
    cashAccounts: [{ balance: '50000.00' }, { balance: '25000.00' }],
  });

  assert.equal(fs.interestIncome, 1200);
  assert.equal(fs.feeIncome, 300);
  assert.equal(fs.otherOperatingIncome, 125);
  assert.equal(fs.totalRevenue, 1625);
  assert.equal(fs.operatingExpenses, 400);
  assert.equal(fs.bankTransferExpenses, 45);
  assert.equal(fs.bankCharges, 30);
  assert.equal(fs.totalExpenses, 475);
  assert.equal(fs.netOperatingIncome, 1150);
  assert.equal(fs.totalCashAndBank, 75000);
  assert.equal(fs.loansReceivable, 6000);
  assert.equal(fs.totalAssets, 81000);
});

import {
  canPerformSensitiveAction,
  isRootMandateUser,
} from './loanEngine';

test('Loan Officer is blocked from delete and critical control actions while allowed daily disbursement', () => {
  const officer = { role: 'Loan Officer', email: 'officer@company.com', status: 'ACTIVE' };
  assert.equal(canPerformSensitiveAction(officer, 'DELETE').allowed, false);
  assert.equal(canPerformSensitiveAction(officer, 'REVERSE_PAYMENT').allowed, false);
  assert.equal(canPerformSensitiveAction(officer, 'MANAGE_COMPANY').allowed, false);
  assert.equal(canPerformSensitiveAction(officer, 'MANAGE_BRANCH').allowed, false);
  assert.equal(canPerformSensitiveAction(officer, 'MANAGE_STAFF').allowed, false);
  assert.equal(canPerformSensitiveAction(officer, 'ROOT_APPROVE').allowed, false);
  assert.equal(canPerformSensitiveAction(officer, 'TREASURY_TRANSFER').allowed, true);
  assert.equal(canPerformSensitiveAction(officer, 'CLOSE_LOAN').allowed, false);
  assert.equal(canPerformSensitiveAction(officer, 'APPROVE_LOAN').allowed, false);
  assert.equal(canPerformSensitiveAction(officer, 'SETTINGS_BACKUP').allowed, false);

  const disb = canDisburseApplication({
    applicationStatus: 'APPROVED',
    hasValidApproval: true,
    userRole: 'Loan Officer',
  });
  assert.equal(disb.allowed, true);
});

test('Company Owner has full company authority except root_mandate approval', () => {
  const owner = { role: 'Company Owner', email: 'owner@company.com', status: 'ACTIVE' };
  assert.equal(canPerformSensitiveAction(owner, 'DELETE').allowed, true);
  assert.equal(canPerformSensitiveAction(owner, 'REVERSE_PAYMENT').allowed, true);
  assert.equal(canPerformSensitiveAction(owner, 'MANAGE_STAFF').allowed, true);
  assert.equal(canPerformSensitiveAction(owner, 'CLOSE_LOAN').allowed, true);
  assert.equal(canPerformSensitiveAction(owner, 'ROOT_APPROVE').allowed, false);

  const rootAdmin = { role: 'Super Administrator', email: 'globaltradecore@gmail.com', status: 'ACTIVE' };
  assert.equal(isRootMandateUser(rootAdmin), true);
  assert.equal(canPerformSensitiveAction(rootAdmin, 'ROOT_APPROVE').allowed, true);

  const pendingOfficer = { role: 'Loan Officer', email: 'pending@company.com', status: 'PENDING_APPROVAL' };
  assert.equal(canPerformSensitiveAction(pendingOfficer, 'DELETE').allowed, false);

  const soleOwnerOwnCompany = canApproveApplication({
    createdByUid: 'owner-uid',
    approverUid: 'owner-uid',
    approverRole: 'Company Owner',
    applicationCompanyId: 7,
    approverCompanyId: 7,
    applicationStatus: 'ASSESSMENT_COMPLETE',
    allowSoleOwnerOverride: true,
  });
  assert.equal(soleOwnerOwnCompany.allowed, true);

  const soleOwnerOtherCompany = canApproveApplication({
    createdByUid: 'owner-uid',
    approverUid: 'owner-uid',
    approverRole: 'Company Owner',
    applicationCompanyId: 8,
    approverCompanyId: 7,
    applicationStatus: 'ASSESSMENT_COMPLETE',
    allowSoleOwnerOverride: true,
  });
  assert.equal(soleOwnerOtherCompany.allowed, false);
});

import {
  buildGroupedCustomerStatement,
  buildMonthlyOwedMatrix,
  computeLiveRepaymentPreview,
  findNextInstallmentForLoan,
} from './loanEngine';

test('live repayment preview tracks OUTSTANDING, SETTLED, and OVERPAYMENT states', () => {
  const partial = computeLiveRepaymentPreview({
    currentOutstanding: 1145100,
    enteredAmount: 260000,
  });
  assert.equal(partial.remainingBalance, 885100);
  assert.equal(partial.statusLabel, 'OUTSTANDING');

  const settled = computeLiveRepaymentPreview({
    currentOutstanding: 260000,
    enteredAmount: 260000,
  });
  assert.equal(settled.remainingBalance, 0);
  assert.equal(settled.statusLabel, 'SETTLED');

  const over = computeLiveRepaymentPreview({
    currentOutstanding: 100000,
    enteredAmount: 150000,
  });
  assert.equal(over.remainingBalance, 0);
  assert.equal(over.statusLabel, 'OVERPAYMENT');
});

test('findNextInstallmentForLoan picks earliest unpaid or partially paid installment', () => {
  const next = findNextInstallmentForLoan([
    {
      installmentNumber: 1,
      dueDate: '2026-10-15',
      totalDue: '260000',
      principalPaid: '200000',
      interestPaid: '60000',
      status: 'PAID',
    },
    {
      installmentNumber: 2,
      dueDate: '2026-11-15',
      totalDue: '260000',
      principalPaid: '100000',
      interestPaid: '0',
      status: 'PARTIAL',
    },
    {
      installmentNumber: 3,
      dueDate: '2026-12-15',
      totalDue: '260000',
      principalPaid: '0',
      interestPaid: '0',
      status: 'PENDING',
    },
  ]);

  assert.ok(next);
  assert.equal(next.installmentNumber, 2);
  assert.equal(next.monthYm, '2026-11');
  assert.equal(next.alreadyPaid, 100000);
  assert.equal(next.remainingDue, 160000);
});

test('buildGroupedCustomerStatement groups loans chronologically and skips reversed credits', () => {
  const statement = buildGroupedCustomerStatement({
    loans: [
      {
        id: 10,
        loanNumber: 'SNG-71052',
        productId: 1,
        disbursedDate: '2026-01-10',
        totalPayable: '1300000',
      },
      {
        id: 11,
        loanNumber: 'SNG-75448',
        productId: 1,
        disbursedDate: '2026-05-10',
        totalPayable: '2080000',
      },
    ],
    repayments: [
      {
        id: 1,
        loanId: 10,
        receiptNumber: 'RCP-101',
        paymentDate: '2026-02-10',
        amount: '1300000',
        method: 'BANK',
        isReversed: false,
      },
      {
        id: 2,
        loanId: 11,
        receiptNumber: 'RCP-201',
        paymentDate: '2026-06-10',
        amount: '260000',
        method: 'CASH',
        isReversed: true,
      },
      {
        id: 3,
        loanId: 11,
        receiptNumber: 'RCP-202',
        paymentDate: '2026-06-11',
        amount: '500000',
        method: 'BANK',
        isReversed: false,
      },
    ],
    products: [{ id: 1, productName: 'Maendeleo' }],
  });

  assert.equal(statement.entries.length, 5);
  assert.equal(statement.entries[0].kind, 'LOAN_ORIGINATION');
  assert.equal(statement.entries[1].loanRunningBalance, 0);
  assert.equal(statement.entries[3].isReversed, true);
  assert.equal(statement.entries[3].paidCredit, 0);
  assert.equal(statement.entries[3].loanRunningBalance, 2080000);
  assert.equal(statement.entries[4].loanRunningBalance, 1580000);
  assert.equal(statement.cumulativeOutstanding, 1580000);
});

test('buildMonthlyOwedMatrix computes multi-month Paid and Out matrix cells sorted by name', () => {
  const matrix = buildMonthlyOwedMatrix({
    startMonthYm: '2026-12',
    monthCount: 3,
    loans: [
      {
        id: 5,
        loanNumber: 'SNG-9002',
        customerId: 2,
        outstandingBalance: '300000',
        status: 'ACTIVE',
      },
      {
        id: 6,
        loanNumber: 'SNG-9001',
        customerId: 1,
        outstandingBalance: '0',
        status: 'CLOSED',
      },
    ],
    customers: [
      {
        id: 1,
        firstName: 'Zed',
        lastName: 'Closed',
        nationalId: 'NID-1',
        customerNumber: 'C-1',
      },
      {
        id: 2,
        firstName: 'Afra',
        middleName: 'Mshema',
        lastName: 'Alfred',
        nationalId: '12317373',
        customerNumber: 'C-2',
      },
    ],
    schedules: [
      {
        loanId: 5,
        dueDate: '2026-12-15',
        totalDue: '100000',
        principalPaid: '25000',
        interestPaid: '0',
      },
      {
        loanId: 5,
        dueDate: '2027-01-15',
        totalDue: '100000',
        principalPaid: '0',
        interestPaid: '0',
      },
    ],
  });

  assert.deepEqual(matrix.months, ['2026-12', '2027-01', '2027-02']);
  assert.equal(matrix.rows.length, 1);
  assert.equal(matrix.rows[0].customerName, 'Afra Mshema Alfred');
  assert.deepEqual(matrix.rows[0].cells, [
    { monthYm: '2026-12', paid: 25000, out: 75000 },
    { monthYm: '2027-01', paid: 0, out: 100000 },
    { monthYm: '2027-02', paid: 0, out: 0 },
  ]);
});

test('allocatePaymentAcrossSchedules closes installment #1 fully without reducing future installments from 130,000 to 100,000', () => {
  const wf = allocatePaymentAcrossSchedules({
    paymentAmount: 130000,
    schedules: [
      { id: 1, installmentNumber: 1, dueDate: '2027-01-20', principalDue: '100000', interestDue: '30000', principalPaid: '0', interestPaid: '0' },
      { id: 2, installmentNumber: 2, dueDate: '2027-02-20', principalDue: '100000', interestDue: '30000', principalPaid: '0', interestPaid: '0' },
      { id: 3, installmentNumber: 3, dueDate: '2027-03-20', principalDue: '100000', interestDue: '30000', principalPaid: '0', interestPaid: '0' },
      { id: 4, installmentNumber: 4, dueDate: '2027-04-20', principalDue: '100000', interestDue: '30000', principalPaid: '0', interestPaid: '0' },
      { id: 5, installmentNumber: 5, dueDate: '2027-05-20', principalDue: '100000', interestDue: '30000', principalPaid: '0', interestPaid: '0' },
    ],
  });

  assert.equal(wf.interestAllocated, 30000);
  assert.equal(wf.principalAllocated, 100000);
  assert.equal(wf.totalAllocated, 130000);
  assert.equal(wf.updates.length, 1);
  assert.equal(wf.updates[0].id, 1);
  assert.equal(wf.updates[0].status, 'PAID');

  // Verify buildMonthlyOwedMatrix places the loan ONLY in JAN-2027 cohort (NOT DEC-2026)
  const decMatrix = buildMonthlyOwedMatrix({
    startMonthYm: '2026-12',
    monthCount: 3,
    cohortMonthYm: '2026-12',
    includeEarlierCohorts: true,
    loans: [{ id: 14, loanNumber: 'WCL-LN-2026-0001', customerId: 14, outstandingBalance: '520000', status: 'ACTIVE' }],
    customers: [{ id: 14, firstName: 'William', lastName: 'Peter', nationalId: '123', customerNumber: 'C-14' }],
    schedules: [
      { loanId: 14, dueDate: '2027-01-20', totalDue: '130000', principalPaid: '100000', interestPaid: '30000' },
      { loanId: 14, dueDate: '2027-02-20', totalDue: '130000', principalPaid: '0', interestPaid: '0' },
    ],
  });
  assert.equal(decMatrix.rows.length, 0);

  const janMatrix = buildMonthlyOwedMatrix({
    startMonthYm: '2027-01',
    monthCount: 3,
    cohortMonthYm: '2027-01',
    loans: [{ id: 14, loanNumber: 'WCL-LN-2026-0001', customerId: 14, outstandingBalance: '520000', status: 'ACTIVE' }],
    customers: [{ id: 14, firstName: 'William', lastName: 'Peter', nationalId: '123', customerNumber: 'C-14' }],
    schedules: [
      { loanId: 14, dueDate: '2027-01-20', totalDue: '130000', principalPaid: '100000', interestPaid: '30000' },
      { loanId: 14, dueDate: '2027-02-20', totalDue: '130000', principalPaid: '0', interestPaid: '0' },
    ],
  });
  assert.equal(janMatrix.rows.length, 1);
  assert.deepEqual(janMatrix.rows[0].cells, [
    { monthYm: '2027-01', paid: 130000, out: 0 },
    { monthYm: '2027-02', paid: 0, out: 130000 },
    { monthYm: '2027-03', paid: 0, out: 0 },
  ]);
});

test('roundRepaymentAmount rounds regular installments to 1,000s and sub-1,000 or final to 100s', () => {
  assert.equal(roundRepaymentAmount(108333.33, false), 108000);
  assert.equal(roundRepaymentAmount(301686.26, false), 302000);
  assert.equal(roundRepaymentAmount(640, false), 600);
  assert.equal(roundRepaymentAmount(460, true), 500);
  assert.equal(roundRepaymentAmount(40, true), 100);
  assert.equal(roundRepaymentAmount(31540, true), 31500);
  assert.equal(roundRepaymentAmount(0, true), 0);
});

test('default schedule rounds regular installments to 1,000s and final installment to 100s while keeping exact principal', () => {
  const flatRounded = generateRepaymentSchedule({
    principal: 1000000,
    annualInterestRatePct: 30,
    termCount: 7,
    frequency: 'MONTHLY',
    interestMethod: 'FLAT',
    disbursedDate: '2026-12-18',
  });
  for (let i = 0; i < flatRounded.installments.length - 1; i++) {
    assert.equal(flatRounded.installments[i].totalDue % 1000, 0);
  }
  const lastFlat = flatRounded.installments[flatRounded.installments.length - 1];
  assert.equal(lastFlat.totalDue % 100, 0);
  assert.equal(
    roundMoney(flatRounded.installments.reduce((s, r) => s + r.principalDue, 0)),
    1000000,
  );
  assert.equal(
    roundMoney(flatRounded.installments.reduce((s, r) => s + r.totalDue, 0)),
    flatRounded.totalPayable,
  );

  const reducingRounded = generateRepaymentSchedule({
    principal: 3000000,
    annualInterestRatePct: 36,
    termCount: 12,
    frequency: 'MONTHLY',
    interestMethod: 'REDUCING_BALANCE',
    disbursedDate: '2026-12-18',
  });
  for (let i = 0; i < reducingRounded.installments.length - 1; i++) {
    assert.equal(reducingRounded.installments[i].totalDue % 1000, 0);
  }
  const lastRed = reducingRounded.installments[reducingRounded.installments.length - 1];
  assert.equal(lastRed.totalDue % 100, 0);
  assert.equal(
    roundMoney(reducingRounded.installments.reduce((s, r) => s + r.principalDue, 0)),
    3000000,
  );
  assert.equal(
    roundMoney(reducingRounded.installments.reduce((s, r) => s + r.totalDue, 0)),
    reducingRounded.totalPayable,
  );

  // Small loan whose installments are under 1,000 rounds to 100s
  const subThousandFinal = generateRepaymentSchedule({
    principal: 9500,
    annualInterestRatePct: 0,
    termCount: 10,
    frequency: 'MONTHLY',
    interestMethod: 'FLAT',
    disbursedDate: '2026-12-18',
  });
  const lastSmall = subThousandFinal.installments[subThousandFinal.installments.length - 1];
  assert.ok(lastSmall.totalDue < 1000);
  assert.equal(lastSmall.totalDue % 100, 0);
});

import {
  canManageMidAdminPermissions,
  hasMidAdminPermission,
  parseMidAdminPermissions,
} from './loanEngine';

test('parseMidAdminPermissions safely handles invalid JSON and strips unknown actions', () => {
  assert.deepEqual(parseMidAdminPermissions(''), {});
  assert.deepEqual(parseMidAdminPermissions('not-json'), {});
  assert.deepEqual(parseMidAdminPermissions('[]'), {});
  const parsed = parseMidAdminPermissions(
    JSON.stringify({
      customers: ['CREATE', 'READ', 'BOGUS'],
      finance: ['UPDATE'],
    }),
  );
  assert.deepEqual(parsed.customers, ['CREATE', 'READ']);
  assert.deepEqual(parsed.finance, ['UPDATE']);
});

test('6-tier role hierarchy enforces Mid Admin explicit CRUD permissions and Branch Admin limits', () => {
  const root = { role: 'root_mandate', email: 'owner@platform.com', status: 'ACTIVE' };
  const superAdmin = { role: 'Superadmin', email: 'super@platform.com', status: 'ACTIVE' };
  const compAdmin = { role: 'Company Admin', email: 'admin@co.com', status: 'ACTIVE' };
  const midNoPerms = {
    role: 'Mid Admin',
    email: 'mid@co.com',
    status: 'ACTIVE',
    permissions: '{}',
  };
  const midWithPerms = {
    role: 'Mid Admin',
    email: 'mid2@co.com',
    status: 'ACTIVE',
    permissions: JSON.stringify({
      customers: ['CREATE', 'READ', 'UPDATE'],
      approval: ['APPROVE' /* ignored */, 'UPDATE'],
      finance: ['CREATE'],
      'employees-access': ['DELETE'],
    }),
  };
  const branchAdmin = { role: 'Branch Admin', email: 'branch@co.com', status: 'ACTIVE' };
  const loanOfficer = { role: 'Loan Officer', email: 'officer@co.com', status: 'ACTIVE' };

  // Permission management authority
  assert.equal(canManageMidAdminPermissions(root), true);
  assert.equal(canManageMidAdminPermissions(superAdmin), true);
  assert.equal(canManageMidAdminPermissions(compAdmin), true);
  assert.equal(canManageMidAdminPermissions(midWithPerms), false);
  assert.equal(canManageMidAdminPermissions(branchAdmin), false);
  assert.equal(canManageMidAdminPermissions(loanOfficer), false);

  // root_mandate & Superadmin have full access
  assert.equal(canPerformSensitiveAction(root, 'DELETE').allowed, true);
  assert.equal(canPerformSensitiveAction(root, 'ROOT_APPROVE').allowed, true);
  assert.equal(canPerformSensitiveAction(superAdmin, 'MANAGE_PERMISSIONS').allowed, true);
  assert.equal(canPerformSensitiveAction(superAdmin, 'ROOT_APPROVE').allowed, true);

  // Company Admin manages own company & permissions, not ROOT_APPROVE
  assert.equal(canPerformSensitiveAction(compAdmin, 'MANAGE_PERMISSIONS').allowed, true);
  assert.equal(canPerformSensitiveAction(compAdmin, 'DELETE').allowed, true);
  assert.equal(canPerformSensitiveAction(compAdmin, 'ROOT_APPROVE').allowed, false);

  // Mid Admin without permissions is blocked from CRUD & sensitive actions
  assert.equal(hasMidAdminPermission(midNoPerms, 'customers', 'CREATE'), false);
  assert.equal(canPerformSensitiveAction(midNoPerms, 'DELETE', 'customers').allowed, false);
  assert.equal(canPerformSensitiveAction(midNoPerms, 'APPROVE_LOAN').allowed, false);
  assert.equal(canPerformSensitiveAction(midNoPerms, 'MANAGE_STAFF').allowed, false);
  assert.equal(canPerformSensitiveAction(midNoPerms, 'MANAGE_PERMISSIONS').allowed, false);

  // Mid Admin with explicit permissions gets ONLY those panel actions
  assert.equal(hasMidAdminPermission(midWithPerms, 'customers', 'CREATE'), true);
  assert.equal(hasMidAdminPermission(midWithPerms, 'customers', 'UPDATE'), true);
  assert.equal(hasMidAdminPermission(midWithPerms, 'customers', 'DELETE'), false);
  assert.equal(canPerformSensitiveAction(midWithPerms, 'APPROVE_LOAN').allowed, true);
  assert.equal(canPerformSensitiveAction(midWithPerms, 'TREASURY_TRANSFER').allowed, true);
  assert.equal(canPerformSensitiveAction(midWithPerms, 'DELETE', 'employees-access').allowed, true);
  assert.equal(canPerformSensitiveAction(midWithPerms, 'MANAGE_STAFF').allowed, false);
  assert.equal(canPerformSensitiveAction(midWithPerms, 'DELETE', 'customers').allowed, false);
  assert.equal(canPerformSensitiveAction(midWithPerms, 'ROOT_APPROVE').allowed, false);

  const midStaffCreator = {
    role: 'Mid Admin',
    email: 'mid3@co.com',
    status: 'ACTIVE',
    permissions: JSON.stringify({ 'employees-access': ['CREATE'] }),
  };
  assert.equal(canPerformSensitiveAction(midStaffCreator, 'MANAGE_STAFF').allowed, true);

  // Branch Admin cannot DELETE, MANAGE_STAFF, or ROOT_APPROVE
  assert.equal(canPerformSensitiveAction(branchAdmin, 'DELETE').allowed, false);
  assert.equal(canPerformSensitiveAction(branchAdmin, 'MANAGE_STAFF').allowed, false);
  assert.equal(canPerformSensitiveAction(branchAdmin, 'ROOT_APPROVE').allowed, false);
  assert.equal(canPerformSensitiveAction(branchAdmin, 'APPROVE_LOAN').allowed, true);
});

test('parseAssignedBranchIds deduplicates, ignores invalid values, and preserves fallback branch', () => {
  assert.deepEqual(parseAssignedBranchIds('[2, 5, 2, -1, "abc"]', 1), [2, 5, 1]);
  assert.deepEqual(parseAssignedBranchIds('invalid-json', 4), [4]);
  assert.deepEqual(parseAssignedBranchIds([7, 3, 7], null), [7, 3]);
  assert.deepEqual(parseAssignedBranchIds(null, null), []);
});

test('resolveAuditDeleteMode enforces two-stage delete (Branch Admin hides, Company Admin deletes permanently)', () => {
  assert.equal(resolveAuditDeleteMode('root_mandate'), 'PERMANENT');
  assert.equal(resolveAuditDeleteMode('Company Owner'), 'PERMANENT');
  assert.equal(resolveAuditDeleteMode('Company Admin'), 'PERMANENT');
  assert.equal(resolveAuditDeleteMode('Branch Admin'), 'HIDE_FOR_BRANCH');
  assert.equal(resolveAuditDeleteMode('Branch Manager'), 'HIDE_FOR_BRANCH');
  assert.equal(resolveAuditDeleteMode('Loan Officer'), 'DENIED');
  assert.equal(resolveAuditDeleteMode('Auditor'), 'DENIED');
});





