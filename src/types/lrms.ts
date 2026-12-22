export type NavPanelId =
  | 'dashboard'
  | 'alerts'
  | 'customers'
  | 'plan-calculator'
  | 'loan-calculator'
  | 'process-loan'
  | 'advertised-customers'
  | 'loans-manage'
  | 'assessment'
  | 'approval'
  | 'disbursement'
  | 'repayments'
  | 'monitoring'
  | 'collateral'
  | 'collections'
  | 'documents'
  | 'customer-loans-report'
  | 'customer-statement'
  | 'finance'
  | 'reconciliation'
  | 'reports'
  | 'messages'
  | 'companies'
  | 'branches'
  | 'subscriptions'
  | 'employees-access'
  | 'data-recovery'
  | 'profile'
  | 'audit'
  | 'settings';

export type OfficeReportId =
  | 'transaction-statement'
  | 'loan-collection-statement'
  | 'bank-transfer-expenses'
  | 'money-transfer-statement'
  | 'loans-issued'
  | 'loans-report'
  | 'hazina-loans-report'
  | 'expired-loans'
  | 'completed-customer'
  | 'loans-owed'
  | 'repayment-schedule'
  | 'expenses-statement'
  | 'bank-charges-statement'
  | 'financial-statement';

export interface LoanApplicationPrefill {
  principalRequested: string;
  termCount: string;
  interestRate: string;
  interestMethod: 'FLAT' | 'REDUCING_BALANCE';
  repaymentFrequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  purpose?: string;
}

export interface Company {
  id: number;
  companyCode: string;
  companyName: string;
  currency: string;
  language?: string;
  address: string;
  phone: string;
  email: string;
  ownerUid?: string | null;
  ownerEmail?: string | null;
  themeColor?: string;
  subscriptionPlanId?: number | null;
  subscriptionPeriodLabel?: string;
  subscriptionAmount?: string;
  subscriptionTransactionId?: string;
  subscriptionReceiptName?: string;
  subscriptionReceiptMime?: string;
  subscriptionReceiptDataUrl?: string;
  subscriptionStartsAt?: string;
  subscriptionEndsAt?: string;
  subscriptionStatus?: string;
  activeOwedMonth?: string;
  closedOwedMonths?: string;
  owedMonthEndDay?: number;
  status: string;
}

export interface SubscriptionPlan {
  id: number;
  planName: string;
  durationDays: number;
  price: string;
  currency: string;
  description: string;
  isActive: boolean;
  createdAt?: string;
}

export interface PaymentSettings {
  id: number;
  providerName: string;
  accountName: string;
  accountNumber: string;
  instructions: string;
  updatedBy: string;
  updatedAt?: string;
}

export interface PendingSubscriptionInfo {
  pendingToken: string;
  companyId: number;
  companyName: string;
  companyCode: string;
  currency: string;
  planTier: string;
  planAmount: string;
  transactionId: string;
  receiptName: string;
  approvalStatus: string;
  userName: string;
  username: string;
  email: string;
  paymentSettings: {
    providerName: string;
    accountName: string;
    accountNumber: string;
    instructions: string;
  } | null;
}

export interface DeletedRecord {
  id: number;
  companyId: number | null;
  branchId: number | null;
  entityType: string;
  entityId: number;
  recordLabel: string;
  snapshotJson: string;
  deletedByEmail: string;
  deletedByName: string;
  deletedAt: string;
}

export interface Branch {
  id: number;
  companyId: number;
  branchCode: string;
  branchName: string;
  location: string;
  phone: string;
  managerName: string;
  status: string;
}

export interface UserProfile {
  id: number;
  uid: string;
  username?: string;
  email: string;
  displayName: string;
  companyId: number | null;
  branchId: number | null;
  assignedBranchIds?: string;
  role: string;
  permissions?: string;
  status: string;
  approvedByRootEmail?: string | null;
  approvedByRootAt?: string | null;
  lastLoginAt: string;
}

export interface Customer {
  id: number;
  companyId: number;
  branchId: number;
  customerNumber: string;
  firstName: string;
  middleName: string;
  lastName: string;
  dateOfBirth: string;
  gender: string;
  nationalId: string;
  phone: string;
  altPhone: string;
  address: string;
  ward?: string;
  district?: string;
  occupation: string;
  employerInfo: string;
  department?: string;
  loanPurpose?: string;
  bankName?: string;
  bankAccountNumber?: string;
  photoDataUrl?: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  guarantorName: string;
  guarantorPhone: string;
  guarantorNationalId: string;
  guarantorRelation: string;
  documentNotes: string;
  registeredBy: string;
  registrationDate: string;
  transferredFromBranchId?: number | null;
  transferredToBranchId?: number | null;
  transferredFromCustomerId?: number | null;
  transferredAt?: string | null;
  status: string;
}

export interface CustomerDocument {
  id: number;
  companyId: number;
  customerId: number;
  docType: string;
  docReference: string;
  verified: boolean;
  notes: string;
  uploadedBy: string;
}

export interface Collateral {
  id: number;
  companyId: number;
  branchId: number;
  customerId: number;
  loanApplicationId: number | null;
  assetType: string;
  description: string;
  serialOrTitleRef: string;
  appraisedValue: string;
  status: string;
}

export interface LoanProduct {
  id: number;
  companyId: number;
  productCode: string;
  productName: string;
  interestMethod: string;
  interestRate: string;
  defaultTerm: number;
  repaymentFrequency: string;
  gracePeriodDays: number;
  processingFeeRate: string;
  lateFeeRate: string;
  status: string;
}

export interface LoanApplication {
  id: number;
  companyId: number;
  branchId: number;
  customerId: number;
  productId: number;
  applicationNumber: string;
  applicationDate: string;
  principalRequested: string;
  approvedAmount: string | null;
  interestMethod: string;
  interestRate: string;
  termCount: number;
  repaymentFrequency: string;
  processingFee: string;
  purpose: string;
  collateralSummary: string;
  guarantorName: string;
  guarantorPhone: string;
  createdByUid: string;
  createdByName: string;
  status: string;
  firstPaymentDate?: string | null;
  submittedAt?: string | null;
  occurredAt?: string | null;
  businessDate?: string | null;
  originalBusinessDate?: string | null;
  dateSource?: string | null;
  isBackdated?: boolean;
  backdateReason?: string | null;
  deviceCreatedAt?: string | null;
  serverReceivedAt?: string | null;
  createdAt?: string;
}

export interface LoanAssessment {
  id: number;
  companyId: number;
  applicationId: number;
  assessorUid: string;
  assessorName: string;
  identityVerified: boolean;
  affordabilityScore: number;
  monthlyIncome: string;
  monthlyObligations: string;
  securityVerified: boolean;
  findings: string;
  recommendation: string;
  assessedAt: string;
}

export interface LoanApproval {
  id: number;
  companyId: number;
  applicationId: number;
  approverUid: string;
  approverName: string;
  decision: string;
  approvedAmount: string;
  reason: string;
  isValid: boolean;
  decidedAt: string;
}

export interface Loan {
  id: number;
  companyId: number;
  branchId: number;
  customerId: number;
  productId: number;
  applicationId: number;
  loanNumber: string;
  principal: string;
  interestTotal: string;
  feesTotal: string;
  totalPayable: string;
  principalPaid: string;
  interestPaid: string;
  feesPaid: string;
  outstandingBalance: string;
  interestMethod: string;
  interestRate: string;
  termCount: number;
  repaymentFrequency: string;
  disbursedDate: string;
  firstPaymentDate?: string | null;
  maturityDate: string;
  status: string;
  submittedAt?: string | null;
  occurredAt?: string | null;
  businessDate?: string | null;
  originalBusinessDate?: string | null;
  dateSource?: string | null;
  isBackdated?: boolean;
  backdateReason?: string | null;
  deviceCreatedAt?: string | null;
  serverReceivedAt?: string | null;
  createdAt?: string;
}

export interface LoanSchedule {
  id: number;
  companyId: number;
  loanId: number;
  installmentNumber: number;
  dueDate: string;
  principalDue: string;
  interestDue: string;
  totalDue: string;
  principalPaid: string;
  interestPaid: string;
  status: string;
}

export interface CashAccount {
  id: number;
  companyId: number;
  branchId: number | null;
  accountCode: string;
  accountName: string;
  accountType: string;
  currency: string;
  balance: string;
  status: string;
}

export interface Disbursement {
  id: number;
  companyId: number;
  branchId: number;
  loanId: number;
  cashAccountId: number;
  transactionNumber: string;
  amount: string;
  method: string;
  reference: string;
  disbursedByName: string;
  disbursedDate: string;
  occurredAt?: string | null;
  businessDate?: string | null;
  originalBusinessDate?: string | null;
  dateSource?: string | null;
  isBackdated?: boolean;
  backdateReason?: string | null;
  deviceCreatedAt?: string | null;
  serverReceivedAt?: string | null;
  status: string;
  createdAt?: string;
}

export interface Repayment {
  id: number;
  companyId: number;
  branchId: number;
  loanId: number;
  cashAccountId: number;
  receiptNumber: string;
  amount: string;
  principalAllocated: string;
  interestAllocated: string;
  feesAllocated: string;
  method: string;
  reference: string;
  receivedByName: string;
  paymentDate: string;
  occurredAt?: string | null;
  businessDate?: string | null;
  originalBusinessDate?: string | null;
  dateSource?: string | null;
  isBackdated?: boolean;
  backdateReason?: string | null;
  deviceCreatedAt?: string | null;
  serverReceivedAt?: string | null;
  isReversed: boolean;
  reversalReason: string | null;
  reversedByName: string | null;
  createdAt?: string;
}

export interface Expense {
  id: number;
  companyId: number;
  branchId: number;
  cashAccountId: number;
  voucherNumber: string;
  category: string;
  description: string;
  amount: string;
  expenseDate: string;
  occurredAt?: string | null;
  businessDate?: string | null;
  originalBusinessDate?: string | null;
  dateSource?: string | null;
  isBackdated?: boolean;
  backdateReason?: string | null;
  deviceCreatedAt?: string | null;
  serverReceivedAt?: string | null;
  recordedByName: string;
  receiptName?: string;
  receiptMime?: string;
  receiptDataUrl?: string;
  status: string;
  createdAt?: string;
}

export interface Transfer {
  id: number;
  fromCompanyId: number;
  toCompanyId: number;
  fromBranchId: number | null;
  toBranchId: number | null;
  fromAccountId: number;
  toAccountId: number;
  transferNumber: string;
  transferType: string;
  amount: string;
  reference: string;
  notes: string;
  authorizedByName: string;
  receiptName?: string;
  receiptMime?: string;
  receiptDataUrl?: string;
  transferDate: string;
  occurredAt?: string | null;
  businessDate?: string | null;
  originalBusinessDate?: string | null;
  dateSource?: string | null;
  isBackdated?: boolean;
  backdateReason?: string | null;
  deviceCreatedAt?: string | null;
  serverReceivedAt?: string | null;
  status: string;
  createdAt?: string;
}

export interface JournalEntry {
  id: number;
  companyId: number;
  branchId: number | null;
  entryNumber: string;
  entryDate: string;
  occurredAt?: string | null;
  businessDate?: string | null;
  originalBusinessDate?: string | null;
  dateSource?: string | null;
  isBackdated?: boolean;
  backdateReason?: string | null;
  sourceType: string;
  sourceId: number;
  memo: string;
  createdByName: string;
  createdAt?: string;
}

export interface JournalLine {
  id: number;
  journalEntryId: number;
  companyId: number;
  accountCode: string;
  accountName: string;
  accountCategory: string;
  debit: string;
  credit: string;
}

export interface CollectionLog {
  id: number;
  companyId: number;
  branchId: number;
  loanId: number;
  customerId: number;
  contactMethod: string;
  outcome: string;
  promiseToPayDate: string;
  promiseAmount: string;
  notes: string;
  officerName: string;
  loggedAt: string;
}

export interface Employee {
  id: number;
  companyId: number;
  branchId: number;
  assignedBranchIds?: string;
  employeeCode: string;
  fullName: string;
  email: string;
  phone: string;
  jobTitle: string;
  role: string;
  status: string;
  hiredDate: string;
}

export interface LoginEvent {
  id: number;
  userId: number | null;
  email: string;
  eventType: string;
  ipAddress: string;
  timestamp: string;
}

export interface AuditLog {
  id: number;
  companyId: number | null;
  branchId: number | null;
  actorEmail: string;
  action: string;
  entityType: string;
  recordId: string;
  beforeValue: string | null;
  afterValue: string | null;
  hiddenForBranchAdmin?: boolean;
  branchDeletedByEmail?: string | null;
  branchDeletedAt?: string | null;
  timestamp: string;
}

export interface SystemSettings {
  id: number;
  customerIdPrefix: string;
  loanIdPrefix: string;
  receiptPrefix: string;
  defaultInterestMethod: string;
  allowOverpayment: boolean;
  inactivityTimeoutMinutes: number;
}

export interface AdvertisedCustomer {
  id: number;
  companyId: number;
  branchId: number;
  fullName: string;
  phone: string;
  nationalId: string;
  occupation: string;
  campaignSource: string;
  requestedAmount: string;
  assignedOfficer: string;
  followUpDate: string;
  notes: string;
  status: string;
  convertedCustomerId: number | null;
  createdAt?: string;
}

export interface MessageRecord {
  id: number;
  companyId: number;
  branchId: number | null;
  senderEmail: string;
  senderName: string;
  recipientType: string;
  recipientName: string;
  recipientAddress: string;
  customerId: number | null;
  loanId: number | null;
  subject: string;
  body: string;
  channel: string;
  isRead: boolean;
  sentAt: string;
}

export interface WorkspaceData {
  customers: Customer[];
  customerDocuments: CustomerDocument[];
  collaterals: Collateral[];
  products: LoanProduct[];
  applications: LoanApplication[];
  assessments: LoanAssessment[];
  approvals: LoanApproval[];
  loans: Loan[];
  schedules: LoanSchedule[];
  disbursements: Disbursement[];
  repayments: Repayment[];
  cashAccounts: CashAccount[];
  expenses: Expense[];
  transfers: Transfer[];
  journalEntries: JournalEntry[];
  journalLines: JournalLine[];
  collectionLogs: CollectionLog[];
  advertisedCustomers: AdvertisedCustomer[];
  messages: MessageRecord[];
  employees: Employee[];
  users: UserProfile[];
  loginHistory: LoginEvent[];
  auditLogs: AuditLog[];
  subscriptionPlans?: SubscriptionPlan[];
  paymentSettings?: PaymentSettings | null;
  deletedRecords?: DeletedRecord[];
  serverTimeUtc?: string;
  eatToday?: string;
  timezone?: string;
}
