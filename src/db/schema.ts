import {
  boolean,
  date,
  integer,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const companies = pgTable('companies', {
  id: serial('id').primaryKey(),
  companyCode: text('company_code').notNull().unique(),
  companyName: text('company_name').notNull(),
  currency: text('currency').notNull().default('USD'),
  language: text('language').notNull().default('en'),
  address: text('address').notNull().default(''),
  phone: text('phone').notNull().default(''),
  email: text('email').notNull().default(''),
  ownerUid: text('owner_uid'),
  ownerEmail: text('owner_email'),
  themeColor: text('theme_color').notNull().default('#0F2D59'),
  subscriptionPlanId: integer('subscription_plan_id'),
  subscriptionPeriodLabel: text('subscription_period_label').notNull().default(''),
  subscriptionAmount: numeric('subscription_amount', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  subscriptionTransactionId: text('subscription_transaction_id').notNull().default(''),
  subscriptionReceiptName: text('subscription_receipt_name').notNull().default(''),
  subscriptionReceiptMime: text('subscription_receipt_mime').notNull().default(''),
  subscriptionReceiptDataUrl: text('subscription_receipt_data_url').notNull().default(''),
  subscriptionStartsAt: text('subscription_starts_at').notNull().default(''),
  subscriptionEndsAt: text('subscription_ends_at').notNull().default(''),
  subscriptionStatus: text('subscription_status').notNull().default('ACTIVE'),
  activeOwedMonth: text('active_owed_month').notNull().default('2026-12'),
  closedOwedMonths: text('closed_owed_months').notNull().default('[]'),
  owedMonthEndDay: integer('owed_month_end_day').notNull().default(31),
  status: text('status').notNull().default('ACTIVE'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const branches = pgTable('branches', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchCode: text('branch_code').notNull(),
  branchName: text('branch_name').notNull(),
  location: text('location').notNull(),
  phone: text('phone').notNull().default(''),
  managerName: text('manager_name').notNull().default(''),
  status: text('status').notNull().default('ACTIVE'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const departments = pgTable('departments', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  username: text('username').notNull().default(''),
  email: text('email').notNull(),
  passwordHash: text('password_hash').notNull().default(''),
  displayName: text('display_name').notNull().default(''),
  companyId: integer('company_id').references(() => companies.id),
  branchId: integer('branch_id').references(() => branches.id),
  assignedBranchIds: text('assigned_branch_ids').notNull().default('[]'),
  role: text('role').notNull().default('root_mandate'),
  permissions: text('permissions').notNull().default('{}'),
  status: text('status').notNull().default('ACTIVE'),
  approvedByRootEmail: text('approved_by_root_email'),
  approvedByRootAt: timestamp('approved_by_root_at', { withTimezone: true }),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }).defaultNow().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const employees = pgTable('employees', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  assignedBranchIds: text('assigned_branch_ids').notNull().default('[]'),
  departmentId: integer('department_id').references(() => departments.id),
  employeeCode: text('employee_code').notNull(),
  fullName: text('full_name').notNull(),
  email: text('email').notNull(),
  phone: text('phone').notNull().default(''),
  jobTitle: text('job_title').notNull(),
  role: text('role').notNull(),
  status: text('status').notNull().default('ACTIVE'),
  hiredDate: text('hired_date').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const loginHistory = pgTable('login_history', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  email: text('email').notNull(),
  eventType: text('event_type').notNull(),
  ipAddress: text('ip_address').notNull().default('127.0.0.1'),
  timestamp: timestamp('timestamp', { withTimezone: true }).defaultNow().notNull(),
});

export const customers = pgTable('customers', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  customerNumber: text('customer_number').notNull(),
  firstName: text('first_name').notNull(),
  middleName: text('middle_name').notNull().default(''),
  lastName: text('last_name').notNull(),
  dateOfBirth: text('date_of_birth').notNull(),
  gender: text('gender').notNull(),
  nationalId: text('national_id').notNull(),
  phone: text('phone').notNull(),
  altPhone: text('alt_phone').notNull().default(''),
  address: text('address').notNull(),
  ward: text('ward').notNull().default(''),
  district: text('district').notNull().default(''),
  occupation: text('occupation').notNull(),
  employerInfo: text('employer_info').notNull().default(''),
  department: text('department').notNull().default(''),
  loanPurpose: text('loan_purpose').notNull().default(''),
  bankName: text('bank_name').notNull().default(''),
  bankAccountNumber: text('bank_account_number').notNull().default(''),
  photoDataUrl: text('photo_data_url').notNull().default(''),
  emergencyContactName: text('emergency_contact_name').notNull().default(''),
  emergencyContactPhone: text('emergency_contact_phone').notNull().default(''),
  guarantorName: text('guarantor_name').notNull().default(''),
  guarantorPhone: text('guarantor_phone').notNull().default(''),
  guarantorNationalId: text('guarantor_national_id').notNull().default(''),
  guarantorRelation: text('guarantor_relation').notNull().default(''),
  documentNotes: text('document_notes').notNull().default(''),
  registeredBy: text('registered_by').notNull(),
  registrationDate: text('registration_date').notNull(),
  transferredFromBranchId: integer('transferred_from_branch_id'),
  transferredToBranchId: integer('transferred_to_branch_id'),
  transferredFromCustomerId: integer('transferred_from_customer_id'),
  transferredAt: text('transferred_at').notNull().default(''),
  status: text('status').notNull().default('ACTIVE'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const customerDocuments = pgTable('customer_documents', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  customerId: integer('customer_id')
    .references(() => customers.id)
    .notNull(),
  docType: text('doc_type').notNull(),
  docReference: text('doc_reference').notNull(),
  verified: boolean('verified').notNull().default(false),
  notes: text('notes').notNull().default(''),
  uploadedBy: text('uploaded_by').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const loanProducts = pgTable('loan_products', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  productCode: text('product_code').notNull(),
  productName: text('product_name').notNull(),
  interestMethod: text('interest_method').notNull(), // FLAT | REDUCING_BALANCE
  interestRate: numeric('interest_rate', { precision: 6, scale: 2 }).notNull(),
  defaultTerm: integer('default_term').notNull(),
  repaymentFrequency: text('repayment_frequency').notNull(), // DAILY | WEEKLY | MONTHLY
  gracePeriodDays: integer('grace_period_days').notNull().default(0),
  processingFeeRate: numeric('processing_fee_rate', { precision: 6, scale: 2 })
    .notNull()
    .default('2.00'),
  lateFeeRate: numeric('late_fee_rate', { precision: 6, scale: 2 })
    .notNull()
    .default('1.50'),
  earlySettlementPenaltyRate: numeric('early_settlement_penalty_rate', {
    precision: 6,
    scale: 2,
  })
    .notNull()
    .default('0.00'),
  status: text('status').notNull().default('ACTIVE'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const loanApplications = pgTable('loan_applications', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  customerId: integer('customer_id')
    .references(() => customers.id)
    .notNull(),
  productId: integer('product_id')
    .references(() => loanProducts.id)
    .notNull(),
  applicationNumber: text('application_number').notNull(),
  applicationDate: text('application_date').notNull(),
  principalRequested: numeric('principal_requested', {
    precision: 14,
    scale: 2,
  }).notNull(),
  approvedAmount: numeric('approved_amount', { precision: 14, scale: 2 }),
  interestMethod: text('interest_method').notNull(),
  interestRate: numeric('interest_rate', { precision: 6, scale: 2 }).notNull(),
  termCount: integer('term_count').notNull(),
  repaymentFrequency: text('repayment_frequency').notNull(),
  processingFee: numeric('processing_fee', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  purpose: text('purpose').notNull(),
  collateralSummary: text('collateral_summary').notNull().default(''),
  guarantorName: text('guarantor_name').notNull().default(''),
  guarantorPhone: text('guarantor_phone').notNull().default(''),
  createdByUid: text('created_by_uid').notNull(),
  createdByName: text('created_by_name').notNull(),
  status: text('status').notNull().default('SUBMITTED'), // SUBMITTED | ASSESSMENT_COMPLETE | RETURNED_FOR_CORRECTION | APPROVED | REJECTED | DISBURSED
  firstPaymentDate: text('first_payment_date'),
  submittedAt: timestamp('submitted_at', { withTimezone: true }).defaultNow(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow(),
  businessDate: date('business_date', { mode: 'string' }),
  originalBusinessDate: date('original_business_date', { mode: 'string' }),
  dateSource: text('date_source').notNull().default('LEGACY'),
  isBackdated: boolean('is_backdated').notNull().default(false),
  backdateReason: text('backdate_reason'),
  deviceCreatedAt: timestamp('device_created_at', { withTimezone: true }),
  serverReceivedAt: timestamp('server_received_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const loanAssessments = pgTable('loan_assessments', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  applicationId: integer('application_id')
    .references(() => loanApplications.id)
    .notNull(),
  assessorUid: text('assessor_uid').notNull(),
  assessorName: text('assessor_name').notNull(),
  identityVerified: boolean('identity_verified').notNull().default(true),
  affordabilityScore: integer('affordability_score').notNull().default(75),
  monthlyIncome: numeric('monthly_income', { precision: 14, scale: 2 }).notNull(),
  monthlyObligations: numeric('monthly_obligations', {
    precision: 14,
    scale: 2,
  }).notNull(),
  securityVerified: boolean('security_verified').notNull().default(true),
  findings: text('findings').notNull(),
  recommendation: text('recommendation').notNull(), // RECOMMEND_APPROVAL | RECOMMEND_REJECT | RETURN_CORRECTION
  assessedAt: timestamp('assessed_at', { withTimezone: true }).defaultNow().notNull(),
});

export const loanApprovals = pgTable('loan_approvals', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  applicationId: integer('application_id')
    .references(() => loanApplications.id)
    .notNull(),
  approverUid: text('approver_uid').notNull(),
  approverName: text('approver_name').notNull(),
  decision: text('decision').notNull(), // APPROVE | REJECT | RETURN_FOR_CORRECTION
  approvedAmount: numeric('approved_amount', {
    precision: 14,
    scale: 2,
  }).notNull(),
  reason: text('reason').notNull(),
  isValid: boolean('is_valid').notNull().default(true),
  decidedAt: timestamp('decided_at', { withTimezone: true }).defaultNow().notNull(),
});

export const collaterals = pgTable('collaterals', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  customerId: integer('customer_id')
    .references(() => customers.id)
    .notNull(),
  loanApplicationId: integer('loan_application_id').references(
    () => loanApplications.id,
  ),
  assetType: text('asset_type').notNull(),
  description: text('description').notNull(),
  serialOrTitleRef: text('serial_or_title_ref').notNull(),
  appraisedValue: numeric('appraised_value', {
    precision: 14,
    scale: 2,
  }).notNull(),
  status: text('status').notNull().default('PLEDGED'), // PLEDGED | VERIFIED | RELEASED | SEIZED
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const loans = pgTable('loans', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  customerId: integer('customer_id')
    .references(() => customers.id)
    .notNull(),
  productId: integer('product_id')
    .references(() => loanProducts.id)
    .notNull(),
  applicationId: integer('application_id')
    .references(() => loanApplications.id)
    .notNull()
    .unique(),
  loanNumber: text('loan_number').notNull(),
  principal: numeric('principal', { precision: 14, scale: 2 }).notNull(),
  interestTotal: numeric('interest_total', { precision: 14, scale: 2 }).notNull(),
  feesTotal: numeric('fees_total', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  totalPayable: numeric('total_payable', { precision: 14, scale: 2 }).notNull(),
  principalPaid: numeric('principal_paid', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  interestPaid: numeric('interest_paid', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  feesPaid: numeric('fees_paid', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  outstandingBalance: numeric('outstanding_balance', {
    precision: 14,
    scale: 2,
  }).notNull(),
  interestMethod: text('interest_method').notNull(),
  interestRate: numeric('interest_rate', { precision: 6, scale: 2 }).notNull(),
  termCount: integer('term_count').notNull(),
  repaymentFrequency: text('repayment_frequency').notNull(),
  disbursedDate: text('disbursed_date').notNull(),
  firstPaymentDate: text('first_payment_date'),
  maturityDate: text('maturity_date').notNull(),
  status: text('status').notNull().default('ACTIVE'), // ACTIVE | IN_ARREARS | PAID_OFF | CLOSED
  submittedAt: timestamp('submitted_at', { withTimezone: true }).defaultNow(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow(),
  businessDate: date('business_date', { mode: 'string' }),
  originalBusinessDate: date('original_business_date', { mode: 'string' }),
  dateSource: text('date_source').notNull().default('LEGACY'),
  isBackdated: boolean('is_backdated').notNull().default(false),
  backdateReason: text('backdate_reason'),
  deviceCreatedAt: timestamp('device_created_at', { withTimezone: true }),
  serverReceivedAt: timestamp('server_received_at', { withTimezone: true }),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const loanSchedules = pgTable('loan_schedules', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  loanId: integer('loan_id')
    .references(() => loans.id)
    .notNull(),
  installmentNumber: integer('installment_number').notNull(),
  dueDate: text('due_date').notNull(),
  principalDue: numeric('principal_due', { precision: 14, scale: 2 }).notNull(),
  interestDue: numeric('interest_due', { precision: 14, scale: 2 }).notNull(),
  totalDue: numeric('total_due', { precision: 14, scale: 2 }).notNull(),
  principalPaid: numeric('principal_paid', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  interestPaid: numeric('interest_paid', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  status: text('status').notNull().default('PENDING'), // PENDING | PARTIAL | PAID | OVERDUE
});

export const cashAccounts = pgTable('cash_accounts', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchId: integer('branch_id').references(() => branches.id),
  accountCode: text('account_code').notNull(),
  accountName: text('account_name').notNull(),
  accountType: text('account_type').notNull(), // VAULT_CASH | BANK_ACCOUNT | MOBILE_MONEY
  currency: text('currency').notNull().default('USD'),
  balance: numeric('balance', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  status: text('status').notNull().default('ACTIVE'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const disbursements = pgTable('disbursements', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  loanId: integer('loan_id')
    .references(() => loans.id)
    .notNull(),
  cashAccountId: integer('cash_account_id')
    .references(() => cashAccounts.id)
    .notNull(),
  transactionNumber: text('transaction_number').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  method: text('method').notNull(),
  reference: text('reference').notNull(),
  disbursedByUid: text('disbursed_by_uid').notNull(),
  disbursedByName: text('disbursed_by_name').notNull(),
  disbursedDate: text('disbursed_date').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow(),
  businessDate: date('business_date', { mode: 'string' }),
  originalBusinessDate: date('original_business_date', { mode: 'string' }),
  dateSource: text('date_source').notNull().default('LEGACY'),
  isBackdated: boolean('is_backdated').notNull().default(false),
  backdateReason: text('backdate_reason'),
  deviceCreatedAt: timestamp('device_created_at', { withTimezone: true }),
  serverReceivedAt: timestamp('server_received_at', { withTimezone: true }),
  status: text('status').notNull().default('CONFIRMED'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const repayments = pgTable('repayments', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  loanId: integer('loan_id')
    .references(() => loans.id)
    .notNull(),
  cashAccountId: integer('cash_account_id')
    .references(() => cashAccounts.id)
    .notNull(),
  receiptNumber: text('receipt_number').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  principalAllocated: numeric('principal_allocated', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  interestAllocated: numeric('interest_allocated', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  feesAllocated: numeric('fees_allocated', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  method: text('method').notNull(),
  reference: text('reference').notNull(),
  receivedByUid: text('received_by_uid').notNull(),
  receivedByName: text('received_by_name').notNull(),
  paymentDate: text('payment_date').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow(),
  businessDate: date('business_date', { mode: 'string' }),
  originalBusinessDate: date('original_business_date', { mode: 'string' }),
  dateSource: text('date_source').notNull().default('LEGACY'),
  isBackdated: boolean('is_backdated').notNull().default(false),
  backdateReason: text('backdate_reason'),
  deviceCreatedAt: timestamp('device_created_at', { withTimezone: true }),
  serverReceivedAt: timestamp('server_received_at', { withTimezone: true }),
  isReversed: boolean('is_reversed').notNull().default(false),
  reversesRepaymentId: integer('reverses_repayment_id'),
  reversalReason: text('reversal_reason'),
  reversedByName: text('reversed_by_name'),
  reversedAt: timestamp('reversed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const expenses = pgTable('expenses', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  cashAccountId: integer('cash_account_id')
    .references(() => cashAccounts.id)
    .notNull(),
  voucherNumber: text('voucher_number').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  expenseDate: text('expense_date').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow(),
  businessDate: date('business_date', { mode: 'string' }),
  originalBusinessDate: date('original_business_date', { mode: 'string' }),
  dateSource: text('date_source').notNull().default('LEGACY'),
  isBackdated: boolean('is_backdated').notNull().default(false),
  backdateReason: text('backdate_reason'),
  deviceCreatedAt: timestamp('device_created_at', { withTimezone: true }),
  serverReceivedAt: timestamp('server_received_at', { withTimezone: true }),
  recordedByName: text('recorded_by_name').notNull(),
  receiptName: text('receipt_name').notNull().default(''),
  receiptMime: text('receipt_mime').notNull().default(''),
  receiptDataUrl: text('receipt_data_url').notNull().default(''),
  status: text('status').notNull().default('POSTED'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const transfers = pgTable('transfers', {
  id: serial('id').primaryKey(),
  fromCompanyId: integer('from_company_id')
    .references(() => companies.id)
    .notNull(),
  toCompanyId: integer('to_company_id')
    .references(() => companies.id)
    .notNull(),
  fromBranchId: integer('from_branch_id').references(() => branches.id),
  toBranchId: integer('to_branch_id').references(() => branches.id),
  fromAccountId: integer('from_account_id')
    .references(() => cashAccounts.id)
    .notNull(),
  toAccountId: integer('to_account_id')
    .references(() => cashAccounts.id)
    .notNull(),
  transferNumber: text('transfer_number').notNull(),
  transferType: text('transfer_type').notNull(), // BRANCH_TRANSFER | INTERCOMPANY_TRANSFER
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
  reference: text('reference').notNull(),
  notes: text('notes').notNull().default(''),
  authorizedByName: text('authorized_by_name').notNull(),
  receiptName: text('receipt_name').notNull().default(''),
  receiptMime: text('receipt_mime').notNull().default(''),
  receiptDataUrl: text('receipt_data_url').notNull().default(''),
  transferDate: text('transfer_date').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow(),
  businessDate: date('business_date', { mode: 'string' }),
  originalBusinessDate: date('original_business_date', { mode: 'string' }),
  dateSource: text('date_source').notNull().default('LEGACY'),
  isBackdated: boolean('is_backdated').notNull().default(false),
  backdateReason: text('backdate_reason'),
  deviceCreatedAt: timestamp('device_created_at', { withTimezone: true }),
  serverReceivedAt: timestamp('server_received_at', { withTimezone: true }),
  status: text('status').notNull().default('COMPLETED'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const journalEntries = pgTable('journal_entries', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchId: integer('branch_id').references(() => branches.id),
  entryNumber: text('entry_number').notNull(),
  entryDate: text('entry_date').notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow(),
  businessDate: date('business_date', { mode: 'string' }),
  originalBusinessDate: date('original_business_date', { mode: 'string' }),
  dateSource: text('date_source').notNull().default('LEGACY'),
  isBackdated: boolean('is_backdated').notNull().default(false),
  backdateReason: text('backdate_reason'),
  sourceType: text('source_type').notNull(),
  sourceId: integer('source_id').notNull(),
  memo: text('memo').notNull(),
  createdByName: text('created_by_name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const journalLines = pgTable('journal_lines', {
  id: serial('id').primaryKey(),
  journalEntryId: integer('journal_entry_id')
    .references(() => journalEntries.id)
    .notNull(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  accountCode: text('account_code').notNull(),
  accountName: text('account_name').notNull(),
  accountCategory: text('account_category').notNull(),
  debit: numeric('debit', { precision: 14, scale: 2 }).notNull().default('0.00'),
  credit: numeric('credit', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
});

export const collectionLogs = pgTable('collection_logs', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  loanId: integer('loan_id')
    .references(() => loans.id)
    .notNull(),
  customerId: integer('customer_id')
    .references(() => customers.id)
    .notNull(),
  contactMethod: text('contact_method').notNull(), // CALL | SMS | FIELD_VISIT | NOTICE
  outcome: text('outcome').notNull(),
  promiseToPayDate: text('promise_to_pay_date').notNull().default(''),
  promiseAmount: numeric('promise_amount', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  notes: text('notes').notNull(),
  officerName: text('officer_name').notNull(),
  loggedAt: timestamp('logged_at', { withTimezone: true }).defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id').references(() => companies.id),
  branchId: integer('branch_id').references(() => branches.id),
  userId: integer('user_id').references(() => users.id),
  actorEmail: text('actor_email').notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  recordId: text('record_id').notNull(),
  beforeValue: text('before_value'),
  afterValue: text('after_value'),
  hiddenForBranchAdmin: boolean('hidden_for_branch_admin').notNull().default(false),
  branchDeletedByEmail: text('branch_deleted_by_email'),
  branchDeletedAt: timestamp('branch_deleted_at', { withTimezone: true }),
  timestamp: timestamp('timestamp', { withTimezone: true }).defaultNow().notNull(),
});

export const systemSettings = pgTable('system_settings', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id').references(() => companies.id),
  customerIdPrefix: text('customer_id_prefix').notNull().default('CUST'),
  loanIdPrefix: text('loan_id_prefix').notNull().default('LN'),
  receiptPrefix: text('receipt_prefix').notNull().default('RCP'),
  defaultInterestMethod: text('default_interest_method')
    .notNull()
    .default('REDUCING_BALANCE'),
  allowOverpayment: boolean('allow_overpayment').notNull().default(false),
  inactivityTimeoutMinutes: integer('inactivity_timeout_minutes')
    .notNull()
    .default(30),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const advertisedCustomers = pgTable('advertised_customers', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchId: integer('branch_id')
    .references(() => branches.id)
    .notNull(),
  fullName: text('full_name').notNull(),
  phone: text('phone').notNull(),
  nationalId: text('national_id').notNull().default(''),
  occupation: text('occupation').notNull().default(''),
  campaignSource: text('campaign_source').notNull().default('Walk-In / Referral'),
  requestedAmount: numeric('requested_amount', { precision: 14, scale: 2 })
    .notNull()
    .default('0.00'),
  assignedOfficer: text('assigned_officer').notNull().default(''),
  followUpDate: text('follow_up_date').notNull().default(''),
  notes: text('notes').notNull().default(''),
  status: text('status').notNull().default('NEW'), // NEW | CONTACTED | QUALIFIED | CONVERTED | DECLINED
  convertedCustomerId: integer('converted_customer_id').references(() => customers.id),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const messages = pgTable('messages', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id')
    .references(() => companies.id)
    .notNull(),
  branchId: integer('branch_id').references(() => branches.id),
  senderEmail: text('sender_email').notNull(),
  senderName: text('sender_name').notNull(),
  recipientType: text('recipient_type').notNull().default('STAFF'), // STAFF | CUSTOMER | BRANCH
  recipientName: text('recipient_name').notNull(),
  recipientAddress: text('recipient_address').notNull().default(''),
  customerId: integer('customer_id').references(() => customers.id),
  loanId: integer('loan_id').references(() => loans.id),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  channel: text('channel').notNull().default('INTERNAL'), // INTERNAL | SMS | EMAIL
  isRead: boolean('is_read').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const subscriptionPlans = pgTable('subscription_plans', {
  id: serial('id').primaryKey(),
  planName: text('plan_name').notNull(),
  durationDays: integer('duration_days').notNull().default(30),
  price: numeric('price', { precision: 14, scale: 2 }).notNull().default('0.00'),
  currency: text('currency').notNull().default('TZS'),
  description: text('description').notNull().default(''),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const paymentSettings = pgTable('payment_settings', {
  id: serial('id').primaryKey(),
  providerName: text('provider_name').notNull().default('Bank / Mobile Money'),
  accountName: text('account_name').notNull().default('Meridian Ledger Platform'),
  accountNumber: text('account_number').notNull().default(''),
  instructions: text('instructions').notNull().default(''),
  updatedBy: text('updated_by').notNull().default('ROOT_MANDATE'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const deletedRecords = pgTable('deleted_records', {
  id: serial('id').primaryKey(),
  companyId: integer('company_id'),
  branchId: integer('branch_id'),
  entityType: text('entity_type').notNull(), // COMPANY | BRANCH | CUSTOMER | EMPLOYEE | PRODUCT | EXPENSE
  entityId: integer('entity_id').notNull(),
  recordLabel: text('record_label').notNull(),
  snapshotJson: text('snapshot_json').notNull(),
  deletedByEmail: text('deleted_by_email').notNull(),
  deletedByName: text('deleted_by_name').notNull(),
  deletedAt: timestamp('deleted_at', { withTimezone: true }).defaultNow().notNull(),
});

export const dataMigrations = pgTable('data_migrations', {
  id: serial('id').primaryKey(),
  migrationKey: text('migration_key').notNull().unique(),
  status: text('status').notNull().default('APPLIED'),
  summaryJson: text('summary_json').notNull().default('{}'),
  appliedAt: timestamp('applied_at', { withTimezone: true }).defaultNow().notNull(),
});
