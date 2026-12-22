import { count, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  advertisedCustomers,
  auditLogs,
  branches,
  cashAccounts,
  collaterals,
  collectionLogs,
  companies,
  customerDocuments,
  customers,
  dataMigrations,
  departments,
  disbursements,
  employees,
  expenses,
  journalEntries,
  journalLines,
  loanApplications,
  loanApprovals,
  loanAssessments,
  loanProducts,
  loanSchedules,
  loans,
  messages,
  repayments,
  systemSettings,
  transfers,
} from './schema.ts';
import { generateRepaymentSchedule } from '../lib/loanEngine.ts';

export async function ensureWorkspaceSeeded(actorUid: string, actorEmail: string) {
  const [seededMarker] = await db
    .select({ id: dataMigrations.id })
    .from(dataMigrations)
    .where(eq(dataMigrations.migrationKey, 'initial_seed_v1'))
    .limit(1);
  if (seededMarker) {
    await ensureSupplementalSeeded(actorEmail);
    return;
  }

  const existing = await db.select({ value: count() }).from(companies);
  if ((existing[0]?.value ?? 0) > 0) {
    await db
      .insert(dataMigrations)
      .values({
        migrationKey: 'initial_seed_v1',
        status: 'APPLIED',
        summaryJson: JSON.stringify({ note: 'Marked existing workspace as already seeded' }),
      })
      .onConflictDoNothing();
    await ensureSupplementalSeeded(actorEmail);
    return;
  }

  await db.transaction(async (tx) => {
    const doubleCheck = await tx.select({ value: count() }).from(companies);
    if ((doubleCheck[0]?.value ?? 0) > 0) return;

    await tx
      .insert(dataMigrations)
      .values({
        migrationKey: 'initial_seed_v1',
        status: 'APPLIED',
        summaryJson: JSON.stringify({ note: 'Initial demo workspace seeded once' }),
      })
      .onConflictDoNothing();

    // 1. Companies
    const insertedCompanies = await tx
      .insert(companies)
      .values([
        {
          companyCode: 'APX',
          companyName: 'Apex Microfinance Ltd',
          currency: 'USD',
          address: '140 Lombard Square, Suite 400',
          phone: '+1 (555) 230-8810',
          email: 'ops@apexmicrofinance.example',
          status: 'ACTIVE',
        },
        {
          companyCode: 'HCC',
          companyName: 'Horizon Community Credit',
          currency: 'USD',
          address: '820 Harbor Boulevard, Floor 3',
          phone: '+1 (555) 491-2204',
          email: 'treasury@horizoncredit.example',
          status: 'ACTIVE',
        },
        {
          companyCode: 'CEC',
          companyName: 'Crestline Enterprise Capital',
          currency: 'GBP',
          address: '24 Bishopsgate Terrace, London',
          phone: '+44 20 7946 0921',
          email: 'lending@crestlinecapital.example',
          status: 'ACTIVE',
        },
      ])
      .returning();

    const [apx, hcc, cec] = insertedCompanies;

    // 2. Branches
    const insertedBranches = await tx
      .insert(branches)
      .values([
        {
          companyId: apx.id,
          branchCode: 'APX-HQ',
          branchName: 'Central Downtown Branch',
          location: '140 Lombard Square',
          phone: '+1 (555) 230-8811',
          managerName: 'Elena Vance',
          status: 'ACTIVE',
        },
        {
          companyId: apx.id,
          branchCode: 'APX-WM',
          branchName: 'Westside Market Branch',
          location: '48 Commerce Avenue',
          phone: '+1 (555) 230-8825',
          managerName: 'Marcus Reid',
          status: 'ACTIVE',
        },
        {
          companyId: hcc.id,
          branchCode: 'HCC-NG',
          branchName: 'Northgate Hub',
          location: '19 Northgate Plaza',
          phone: '+1 (555) 491-2210',
          managerName: 'Nadia Okafor',
          status: 'ACTIVE',
        },
        {
          companyId: hcc.id,
          branchCode: 'HCC-HB',
          branchName: 'Harbor District Branch',
          location: '820 Harbor Boulevard',
          phone: '+1 (555) 491-2230',
          managerName: 'David Chen',
          status: 'ACTIVE',
        },
        {
          companyId: cec.id,
          branchCode: 'CEC-LDN',
          branchName: 'Canary Main Office',
          location: '24 Bishopsgate Terrace',
          phone: '+44 20 7946 0922',
          managerName: 'Clara Whittaker',
          status: 'ACTIVE',
        },
      ])
      .returning();

    const [apxHq, apxWm, hccNg, hccHb, cecLdn] = insertedBranches;

    // 3. Departments
    const insertedDepts = await tx
      .insert(departments)
      .values([
        { companyId: apx.id, name: 'Credit & Origination', description: 'Customer intake and manual loan applications' },
        { companyId: apx.id, name: 'Risk & Approval', description: 'Verification, underwriting, and final approval' },
        { companyId: apx.id, name: 'Treasury & Cash', description: 'Disbursements, repayments, and reconciliation' },
        { companyId: hcc.id, name: 'Community Lending', description: 'Branch lending operations' },
        { companyId: cec.id, name: 'SME Underwriting', description: 'Commercial microfinance credit desk' },
      ])
      .returning();

    // 4. Employees
    await tx.insert(employees).values([
      {
        companyId: apx.id,
        branchId: apxHq.id,
        departmentId: insertedDepts[0].id,
        employeeCode: 'APX-EMP-001',
        fullName: 'Samuel Brooks',
        email: 's.brooks@apexmicrofinance.example',
        phone: '+1 555-201-4401',
        jobTitle: 'Senior Loan Officer',
        role: 'Loan Officer',
        status: 'ACTIVE',
        hiredDate: '2024-03-11',
      },
      {
        companyId: apx.id,
        branchId: apxHq.id,
        departmentId: insertedDepts[1].id,
        employeeCode: 'APX-EMP-002',
        fullName: 'Priya Nair',
        email: 'p.nair@apexmicrofinance.example',
        phone: '+1 555-201-4402',
        jobTitle: 'Credit Assessment Lead',
        role: 'Assessment Officer',
        status: 'ACTIVE',
        hiredDate: '2024-05-19',
      },
      {
        companyId: apx.id,
        branchId: apxHq.id,
        departmentId: insertedDepts[1].id,
        employeeCode: 'APX-EMP-003',
        fullName: 'Elena Vance',
        email: 'e.vance@apexmicrofinance.example',
        phone: '+1 555-201-4403',
        jobTitle: 'Chief Approving Officer',
        role: 'Approving Officer',
        status: 'ACTIVE',
        hiredDate: '2023-09-04',
      },
      {
        companyId: apx.id,
        branchId: apxWm.id,
        departmentId: insertedDepts[2].id,
        employeeCode: 'APX-EMP-004',
        fullName: 'Daniel Ortiz',
        email: 'd.ortiz@apexmicrofinance.example',
        phone: '+1 555-201-4404',
        jobTitle: 'Head Teller & Cashier',
        role: 'Cashier',
        status: 'ACTIVE',
        hiredDate: '2025-01-15',
      },
      {
        companyId: hcc.id,
        branchId: hccNg.id,
        departmentId: insertedDepts[3].id,
        employeeCode: 'HCC-EMP-001',
        fullName: 'Nadia Okafor',
        email: 'n.okafor@horizoncredit.example',
        phone: '+1 555-491-2211',
        jobTitle: 'Branch Manager',
        role: 'Branch Manager',
        status: 'ACTIVE',
        hiredDate: '2024-02-01',
      },
      {
        companyId: cec.id,
        branchId: cecLdn.id,
        departmentId: insertedDepts[4].id,
        employeeCode: 'CEC-EMP-001',
        fullName: 'Clara Whittaker',
        email: 'c.whittaker@crestlinecapital.example',
        phone: '+44 20 7946 0925',
        jobTitle: 'Company Manager',
        role: 'Company Manager',
        status: 'ACTIVE',
        hiredDate: '2024-06-10',
      },
    ]);

    // 5. Cash & Bank Accounts
    const insertedAccounts = await tx
      .insert(cashAccounts)
      .values([
        {
          companyId: apx.id,
          branchId: apxHq.id,
          accountCode: '1010-APX-HQ',
          accountName: 'Downtown Vault & Teller Cash',
          accountType: 'VAULT_CASH',
          currency: 'USD',
          balance: '148500.00',
        },
        {
          companyId: apx.id,
          branchId: apxHq.id,
          accountCode: '1020-APX-BANK',
          accountName: 'Apex Operating Reserve Bank',
          accountType: 'BANK_ACCOUNT',
          currency: 'USD',
          balance: '420000.00',
        },
        {
          companyId: apx.id,
          branchId: apxWm.id,
          accountCode: '1012-APX-WM',
          accountName: 'Westside Vault Cash',
          accountType: 'VAULT_CASH',
          currency: 'USD',
          balance: '64250.00',
        },
        {
          companyId: hcc.id,
          branchId: hccNg.id,
          accountCode: '1010-HCC-NG',
          accountName: 'Northgate Operating Cash',
          accountType: 'VAULT_CASH',
          currency: 'USD',
          balance: '95400.00',
        },
        {
          companyId: hcc.id,
          branchId: hccHb.id,
          accountCode: '1020-HCC-HB',
          accountName: 'Horizon Settlement Bank',
          accountType: 'BANK_ACCOUNT',
          currency: 'USD',
          balance: '215000.00',
        },
        {
          companyId: cec.id,
          branchId: cecLdn.id,
          accountCode: '1010-CEC-LDN',
          accountName: 'Crestline Sterling Reserve',
          accountType: 'BANK_ACCOUNT',
          currency: 'GBP',
          balance: '310000.00',
        },
      ])
      .returning();

    const [apxVault, apxBank, apxWmTill, hccCash, , cecBank] = insertedAccounts;

    // 6. Loan Products
    const insertedProducts = await tx
      .insert(loanProducts)
      .values([
        {
          companyId: apx.id,
          productCode: 'APX-WC12',
          productName: 'SME Working Capital (12M)',
          interestMethod: 'REDUCING_BALANCE',
          interestRate: '18.00',
          defaultTerm: 12,
          repaymentFrequency: 'MONTHLY',
          gracePeriodDays: 0,
          processingFeeRate: '2.00',
          lateFeeRate: '1.50',
          earlySettlementPenaltyRate: '1.00',
        },
        {
          companyId: apx.id,
          productCode: 'APX-TRD8',
          productName: 'Market Trader Weekly Micro-Loan',
          interestMethod: 'FLAT',
          interestRate: '14.00',
          defaultTerm: 16,
          repaymentFrequency: 'WEEKLY',
          gracePeriodDays: 3,
          processingFeeRate: '1.50',
          lateFeeRate: '2.00',
          earlySettlementPenaltyRate: '0.00',
        },
        {
          companyId: hcc.id,
          productCode: 'HCC-COM6',
          productName: 'Community Artisans Facility',
          interestMethod: 'FLAT',
          interestRate: '15.00',
          defaultTerm: 6,
          repaymentFrequency: 'MONTHLY',
          gracePeriodDays: 0,
          processingFeeRate: '2.00',
          lateFeeRate: '1.50',
          earlySettlementPenaltyRate: '0.00',
        },
        {
          companyId: cec.id,
          productCode: 'CEC-AST24',
          productName: 'Asset-Backed Equipment Finance',
          interestMethod: 'REDUCING_BALANCE',
          interestRate: '12.50',
          defaultTerm: 12,
          repaymentFrequency: 'MONTHLY',
          gracePeriodDays: 0,
          processingFeeRate: '1.50',
          lateFeeRate: '1.00',
          earlySettlementPenaltyRate: '1.50',
        },
      ])
      .returning();

    const [apxSmeProd, apxTraderProd, hccArtProd, cecAssetProd] = insertedProducts;

    // 7. Customers
    const insertedCustomers = await tx
      .insert(customers)
      .values([
        {
          companyId: apx.id,
          branchId: apxHq.id,
          customerNumber: 'APX-CUST-0001',
          firstName: 'Grace',
          middleName: 'Anne',
          lastName: 'Mwangi',
          dateOfBirth: '1988-04-12',
          gender: 'Female',
          nationalId: 'NID-880412-901',
          phone: '+1 555-801-1102',
          altPhone: '+1 555-801-1103',
          address: '412 Maple Grove Ave, Apt 4B',
          occupation: 'Wholesale Textiles Owner',
          employerInfo: 'Mwangi Fabrics & Supply',
          emergencyContactName: 'Peter Mwangi',
          emergencyContactPhone: '+1 555-801-9920',
          guarantorName: 'Hannah Sterling',
          guarantorPhone: '+1 555-802-4411',
          guarantorNationalId: 'NID-820911-304',
          guarantorRelation: 'Business Partner',
          documentNotes: 'National ID, Business Permit & 6-mo Bank Statements verified.',
          registeredBy: 'Samuel Brooks',
          registrationDate: '2026-08-05',
        },
        {
          companyId: apx.id,
          branchId: apxWm.id,
          customerNumber: 'APX-CUST-0002',
          firstName: 'Victor',
          middleName: '',
          lastName: 'Alvarez',
          dateOfBirth: '1983-11-22',
          gender: 'Male',
          nationalId: 'NID-831122-442',
          phone: '+1 555-803-5521',
          altPhone: '',
          address: '89 Westside Stall Corridor',
          occupation: 'Fresh Produce Distributor',
          employerInfo: 'Alvarez Cold-Chain Logistics',
          emergencyContactName: 'Sofia Alvarez',
          emergencyContactPhone: '+1 555-803-5522',
          guarantorName: 'Mateo Rivera',
          guarantorPhone: '+1 555-804-1190',
          guarantorNationalId: 'NID-790302-118',
          guarantorRelation: 'Cousin',
          documentNotes: 'National ID & Vehicle Logbook copied.',
          registeredBy: 'Samuel Brooks',
          registrationDate: '2026-09-14',
        },
        {
          companyId: apx.id,
          branchId: apxHq.id,
          customerNumber: 'APX-CUST-0003',
          firstName: 'Lydia',
          middleName: 'Mae',
          lastName: 'Kowalski',
          dateOfBirth: '1991-07-08',
          gender: 'Female',
          nationalId: 'NID-910708-773',
          phone: '+1 555-809-3310',
          altPhone: '',
          address: '15 Pinecrest Lane',
          occupation: 'Artisanal Bakery Owner',
          employerInfo: 'Kowalski Hearth Bakery',
          emergencyContactName: 'Tomasz Kowalski',
          emergencyContactPhone: '+1 555-809-3311',
          guarantorName: 'Claire Bennett',
          guarantorPhone: '+1 555-809-7701',
          guarantorNationalId: 'NID-870115-219',
          guarantorRelation: 'Supplier',
          documentNotes: 'National ID & Lease Agreement on file.',
          registeredBy: 'Samuel Brooks',
          registrationDate: '2026-11-18',
        },
        {
          companyId: hcc.id,
          branchId: hccNg.id,
          customerNumber: 'HCC-CUST-0001',
          firstName: 'Ibrahim',
          middleName: '',
          lastName: 'Diallo',
          dateOfBirth: '1986-02-19',
          gender: 'Male',
          nationalId: 'NID-860219-610',
          phone: '+1 555-912-3044',
          altPhone: '',
          address: '204 Northgate Terrace',
          occupation: 'Metal Fabrication Shop',
          employerInfo: 'Diallo Welding Works',
          emergencyContactName: 'Amina Diallo',
          emergencyContactPhone: '+1 555-912-3045',
          guarantorName: 'Kofi Mensah',
          guarantorPhone: '+1 555-914-8820',
          guarantorNationalId: 'NID-840510-550',
          guarantorRelation: 'Guild Chair',
          documentNotes: 'ID & Shop Registration verified.',
          registeredBy: 'Nadia Okafor',
          registrationDate: '2026-09-01',
        },
        {
          companyId: cec.id,
          branchId: cecLdn.id,
          customerNumber: 'CEC-CUST-0001',
          firstName: 'Arthur',
          middleName: 'James',
          lastName: 'Pendleton',
          dateOfBirth: '1979-09-30',
          gender: 'Male',
          nationalId: 'UK-NI-790930-A',
          phone: '+44 7700 900412',
          altPhone: '',
          address: '11 Wharfside Mews, Docklands',
          occupation: 'Print & Packaging Director',
          employerInfo: 'Pendleton Press Ltd',
          emergencyContactName: 'Margaret Pendleton',
          emergencyContactPhone: '+44 7700 900413',
          guarantorName: 'Graham Holt',
          guarantorPhone: '+44 7700 900890',
          guarantorNationalId: 'UK-NI-751204-B',
          guarantorRelation: 'Co-Director',
          documentNotes: 'Passport, Companies House filing & Equipment Invoice verified.',
          registeredBy: 'Clara Whittaker',
          registrationDate: '2026-10-02',
        },
      ])
      .returning();

    const [custGrace, custVictor, custLydia, custIbrahim, custArthur] = insertedCustomers;

    await tx.insert(customerDocuments).values([
      {
        companyId: apx.id,
        customerId: custGrace.id,
        docType: 'National ID Card',
        docReference: 'NID-880412-901',
        verified: true,
        notes: 'Original sighted at Central Downtown intake desk',
        uploadedBy: 'Samuel Brooks',
      },
      {
        companyId: apx.id,
        customerId: custGrace.id,
        docType: 'Trade License',
        docReference: 'TL-2026-4419',
        verified: true,
        notes: 'Valid through Dec 2027',
        uploadedBy: 'Samuel Brooks',
      },
      {
        companyId: apx.id,
        customerId: custVictor.id,
        docType: 'Vehicle Logbook',
        docReference: 'VLB-883920-K',
        verified: true,
        notes: 'Refrigerated delivery van lien registered',
        uploadedBy: 'Samuel Brooks',
      },
    ]);

    // 8. Loan Applications across all workflow states
    const insertedApps = await tx
      .insert(loanApplications)
      .values([
        {
          companyId: apx.id,
          branchId: apxHq.id,
          customerId: custGrace.id,
          productId: apxSmeProd.id,
          applicationNumber: 'APX-APP-2026-001',
          applicationDate: '2026-08-10',
          principalRequested: '15000.00',
          approvedAmount: '15000.00',
          interestMethod: 'REDUCING_BALANCE',
          interestRate: '18.00',
          termCount: 12,
          repaymentFrequency: 'MONTHLY',
          processingFee: '300.00',
          purpose: 'Seasonal inventory restock for wholesale fabrics',
          collateralSummary: 'Commercial Warehouse Stock Lien ($24,000)',
          guarantorName: 'Hannah Sterling',
          guarantorPhone: '+1 555-802-4411',
          createdByUid: 'seed-loan-officer-1',
          createdByName: 'Samuel Brooks',
          status: 'DISBURSED',
        },
        {
          companyId: apx.id,
          branchId: apxWm.id,
          customerId: custVictor.id,
          productId: apxTraderProd.id,
          applicationNumber: 'APX-APP-2026-002',
          applicationDate: '2026-09-16',
          principalRequested: '6400.00',
          approvedAmount: '6400.00',
          interestMethod: 'FLAT',
          interestRate: '14.00',
          termCount: 16,
          repaymentFrequency: 'WEEKLY',
          processingFee: '96.00',
          purpose: 'Refrigerated van maintenance & produce crate expansion',
          collateralSummary: '2022 Ford Transit Van Title ($18,500)',
          guarantorName: 'Mateo Rivera',
          guarantorPhone: '+1 555-804-1190',
          createdByUid: 'seed-loan-officer-1',
          createdByName: 'Samuel Brooks',
          status: 'DISBURSED',
        },
        {
          companyId: apx.id,
          branchId: apxHq.id,
          customerId: custLydia.id,
          productId: apxSmeProd.id,
          applicationNumber: 'APX-APP-2026-003',
          applicationDate: '2026-12-08',
          principalRequested: '9500.00',
          approvedAmount: '9000.00',
          interestMethod: 'REDUCING_BALANCE',
          interestRate: '18.00',
          termCount: 12,
          repaymentFrequency: 'MONTHLY',
          processingFee: '180.00',
          purpose: 'Double-deck commercial convection oven',
          collateralSummary: 'Bakery Equipment Chattel Mortgage ($14,200)',
          guarantorName: 'Claire Bennett',
          guarantorPhone: '+1 555-809-7701',
          createdByUid: 'seed-loan-officer-1',
          createdByName: 'Samuel Brooks',
          status: 'APPROVED',
        },
        {
          companyId: apx.id,
          branchId: apxHq.id,
          customerId: custGrace.id,
          productId: apxTraderProd.id,
          applicationNumber: 'APX-APP-2026-004',
          applicationDate: '2026-12-11',
          principalRequested: '4200.00',
          approvedAmount: null,
          interestMethod: 'FLAT',
          interestRate: '14.00',
          termCount: 12,
          repaymentFrequency: 'WEEKLY',
          processingFee: '63.00',
          purpose: 'Short-term holiday freight bridge',
          collateralSummary: 'Personal Guarantor + Inventory',
          guarantorName: 'Hannah Sterling',
          guarantorPhone: '+1 555-802-4411',
          createdByUid: 'seed-loan-officer-1',
          createdByName: 'Samuel Brooks',
          status: 'ASSESSMENT_COMPLETE',
        },
        {
          companyId: apx.id,
          branchId: apxWm.id,
          customerId: custVictor.id,
          productId: apxSmeProd.id,
          applicationNumber: 'APX-APP-2026-005',
          applicationDate: '2026-12-12',
          principalRequested: '5000.00',
          approvedAmount: null,
          interestMethod: 'REDUCING_BALANCE',
          interestRate: '18.00',
          termCount: 12,
          repaymentFrequency: 'MONTHLY',
          processingFee: '100.00',
          purpose: 'Cold storage depot deposit',
          collateralSummary: 'Cold storage lease deposit',
          guarantorName: 'Mateo Rivera',
          guarantorPhone: '+1 555-804-1190',
          createdByUid: 'seed-loan-officer-1',
          createdByName: 'Samuel Brooks',
          status: 'SUBMITTED',
        },
        {
          companyId: hcc.id,
          branchId: hccNg.id,
          customerId: custIbrahim.id,
          productId: hccArtProd.id,
          applicationNumber: 'HCC-APP-2026-001',
          applicationDate: '2026-09-10',
          principalRequested: '8000.00',
          approvedAmount: '8000.00',
          interestMethod: 'FLAT',
          interestRate: '15.00',
          termCount: 6,
          repaymentFrequency: 'MONTHLY',
          processingFee: '160.00',
          purpose: 'TIG welding inverter & steel stock',
          collateralSummary: 'Workshop Machinery Lien ($13,000)',
          guarantorName: 'Kofi Mensah',
          guarantorPhone: '+1 555-914-8820',
          createdByUid: 'seed-hcc-officer-1',
          createdByName: 'Nadia Okafor',
          status: 'DISBURSED',
        },
        {
          companyId: cec.id,
          branchId: cecLdn.id,
          customerId: custArthur.id,
          productId: cecAssetProd.id,
          applicationNumber: 'CEC-APP-2026-001',
          applicationDate: '2026-10-05',
          principalRequested: '24000.00',
          approvedAmount: '24000.00',
          interestMethod: 'REDUCING_BALANCE',
          interestRate: '12.50',
          termCount: 12,
          repaymentFrequency: 'MONTHLY',
          processingFee: '360.00',
          purpose: 'Digital die-cutting press acquisition',
          collateralSummary: 'First Charge on Press Equipment (£36,000)',
          guarantorName: 'Graham Holt',
          guarantorPhone: '+44 7700 900890',
          createdByUid: 'seed-cec-officer-1',
          createdByName: 'Clara Whittaker',
          status: 'DISBURSED',
        },
      ])
      .returning();

    const [appGrace1, appVictor1, appLydia, appGrace2, , appIbrahim, appArthur] = insertedApps;

    // 9. Assessments & Approvals
    await tx.insert(loanAssessments).values([
      {
        companyId: apx.id,
        applicationId: appGrace1.id,
        assessorUid: 'seed-assessor-1',
        assessorName: 'Priya Nair',
        identityVerified: true,
        affordabilityScore: 88,
        monthlyIncome: '5800.00',
        monthlyObligations: '1650.00',
        securityVerified: true,
        findings: 'Strong wholesale cashflow with 3.5x debt-service coverage.',
        recommendation: 'RECOMMEND_APPROVAL',
      },
      {
        companyId: apx.id,
        applicationId: appLydia.id,
        assessorUid: 'seed-assessor-1',
        assessorName: 'Priya Nair',
        identityVerified: true,
        affordabilityScore: 81,
        monthlyIncome: '4100.00',
        monthlyObligations: '1200.00',
        securityVerified: true,
        findings: 'Recommended $9,000 cap aligned with 85% equipment invoice value.',
        recommendation: 'RECOMMEND_APPROVAL',
      },
      {
        companyId: apx.id,
        applicationId: appGrace2.id,
        assessorUid: 'seed-assessor-1',
        assessorName: 'Priya Nair',
        identityVerified: true,
        affordabilityScore: 84,
        monthlyIncome: '5800.00',
        monthlyObligations: '2950.00',
        securityVerified: true,
        findings: 'Combined exposure manageable within company single-obligor cap.',
        recommendation: 'RECOMMEND_APPROVAL',
      },
    ]);

    await tx.insert(loanApprovals).values([
      {
        companyId: apx.id,
        applicationId: appGrace1.id,
        approverUid: 'seed-approver-1',
        approverName: 'Elena Vance',
        decision: 'APPROVE',
        approvedAmount: '15000.00',
        reason: 'Verified wholesaler with clean prior ledger and sufficient collateral.',
        isValid: true,
      },
      {
        companyId: apx.id,
        applicationId: appVictor1.id,
        approverUid: 'seed-approver-1',
        approverName: 'Elena Vance',
        decision: 'APPROVE',
        approvedAmount: '6400.00',
        reason: 'Approved against refrigerated vehicle lien.',
        isValid: true,
      },
      {
        companyId: apx.id,
        applicationId: appLydia.id,
        approverUid: 'seed-approver-1',
        approverName: 'Elena Vance',
        decision: 'APPROVE',
        approvedAmount: '9000.00',
        reason: 'Approved at $9,000 per assessment recommendation. Ready for Cashier disbursement.',
        isValid: true,
      },
      {
        companyId: hcc.id,
        applicationId: appIbrahim.id,
        approverUid: 'seed-hcc-approver',
        approverName: 'David Chen',
        decision: 'APPROVE',
        approvedAmount: '8000.00',
        reason: 'Guild guarantee & shop machinery verified.',
        isValid: true,
      },
      {
        companyId: cec.id,
        applicationId: appArthur.id,
        approverUid: 'seed-cec-approver',
        approverName: 'Henrik Lindqvist',
        decision: 'APPROVE',
        approvedAmount: '24000.00',
        reason: 'Asset-backed facility approved subject to first equipment charge.',
        isValid: true,
      },
    ]);

    // 10. Collateral Registry
    await tx.insert(collaterals).values([
      {
        companyId: apx.id,
        branchId: apxHq.id,
        customerId: custGrace.id,
        loanApplicationId: appGrace1.id,
        assetType: 'Commercial Inventory Lien',
        description: 'Bonded warehouse textile bales (42 pallets)',
        serialOrTitleRef: 'WH-LIEN-99210',
        appraisedValue: '24000.00',
        status: 'VERIFIED',
      },
      {
        companyId: apx.id,
        branchId: apxWm.id,
        customerId: custVictor.id,
        loanApplicationId: appVictor1.id,
        assetType: 'Motor Vehicle Title',
        description: '2022 Ford Transit Refrigerated Van',
        serialOrTitleRef: 'VIN-1FTBW2CM4NKA821',
        appraisedValue: '18500.00',
        status: 'VERIFIED',
      },
      {
        companyId: apx.id,
        branchId: apxHq.id,
        customerId: custLydia.id,
        loanApplicationId: appLydia.id,
        assetType: 'Industrial Equipment',
        description: 'Bongard Double-Deck Convection Oven',
        serialOrTitleRef: 'EQ-BG-2026-119',
        appraisedValue: '14200.00',
        status: 'PLEDGED',
      },
      {
        companyId: hcc.id,
        branchId: hccNg.id,
        customerId: custIbrahim.id,
        loanApplicationId: appIbrahim.id,
        assetType: 'Workshop Machinery',
        description: 'Miller Dynasty TIG Welder & Hydraulic Shear',
        serialOrTitleRef: 'SN-MLR-77312',
        appraisedValue: '13000.00',
        status: 'VERIFIED',
      },
      {
        companyId: cec.id,
        branchId: cecLdn.id,
        customerId: custArthur.id,
        loanApplicationId: appArthur.id,
        assetType: 'Fixed Asset Charge',
        description: 'Heidelberg Die-Cutting Press Unit',
        serialOrTitleRef: 'UK-CH-449021',
        appraisedValue: '36000.00',
        status: 'VERIFIED',
      },
    ]);

    // 11. Active Loans, Schedules, Disbursements, Repayments, and Balanced Double-Entry Journals
    // Loan 1: Grace Mwangi (Active, 3 installments paid)
    const schedGrace = generateRepaymentSchedule({
      principal: 15000,
      annualInterestRatePct: 18,
      termCount: 12,
      frequency: 'MONTHLY',
      interestMethod: 'REDUCING_BALANCE',
      disbursedDate: '2026-08-15',
      processingFeeRatePct: 2,
    });

    const gracePaidPrincipal =
      schedGrace.installments[0].principalDue +
      schedGrace.installments[1].principalDue +
      schedGrace.installments[2].principalDue;
    const gracePaidInterest =
      schedGrace.installments[0].interestDue +
      schedGrace.installments[1].interestDue +
      schedGrace.installments[2].interestDue;
    const graceOutstanding = Number(
      (schedGrace.totalPayable - (gracePaidPrincipal + gracePaidInterest)).toFixed(2),
    );

    const [loanGrace] = await tx
      .insert(loans)
      .values({
        companyId: apx.id,
        branchId: apxHq.id,
        customerId: custGrace.id,
        productId: apxSmeProd.id,
        applicationId: appGrace1.id,
        loanNumber: 'APX-LN-2026-0001',
        principal: '15000.00',
        interestTotal: schedGrace.interestTotal.toFixed(2),
        feesTotal: '300.00',
        totalPayable: schedGrace.totalPayable.toFixed(2),
        principalPaid: gracePaidPrincipal.toFixed(2),
        interestPaid: gracePaidInterest.toFixed(2),
        feesPaid: '300.00',
        outstandingBalance: graceOutstanding.toFixed(2),
        interestMethod: 'REDUCING_BALANCE',
        interestRate: '18.00',
        termCount: 12,
        repaymentFrequency: 'MONTHLY',
        disbursedDate: '2026-08-15',
        maturityDate: schedGrace.maturityDate,
        status: 'ACTIVE',
      })
      .returning();

    await tx.insert(loanSchedules).values(
      schedGrace.installments.map((inst, idx) => ({
        companyId: apx.id,
        loanId: loanGrace.id,
        installmentNumber: inst.installmentNumber,
        dueDate: inst.dueDate,
        principalDue: inst.principalDue.toFixed(2),
        interestDue: inst.interestDue.toFixed(2),
        totalDue: inst.totalDue.toFixed(2),
        principalPaid: idx < 3 ? inst.principalDue.toFixed(2) : '0.00',
        interestPaid: idx < 3 ? inst.interestDue.toFixed(2) : '0.00',
        status: idx < 3 ? 'PAID' : 'PENDING',
      })),
    );

    const [disbGrace] = await tx
      .insert(disbursements)
      .values({
        companyId: apx.id,
        branchId: apxHq.id,
        loanId: loanGrace.id,
        cashAccountId: apxBank.id,
        transactionNumber: 'APX-DSB-0001',
        amount: '15000.00',
        method: 'Bank Transfer',
        reference: 'WIRE-20260815-8821',
        disbursedByUid: 'seed-cashier-1',
        disbursedByName: 'Daniel Ortiz',
        disbursedDate: '2026-08-15',
        status: 'CONFIRMED',
      })
      .returning();

    const [jeDisbGrace] = await tx
      .insert(journalEntries)
      .values({
        companyId: apx.id,
        branchId: apxHq.id,
        entryNumber: 'JE-APX-0001',
        entryDate: '2026-08-15',
        sourceType: 'DISBURSEMENT',
        sourceId: disbGrace.id,
        memo: 'Disbursement of APX-LN-2026-0001 to Grace Mwangi',
        createdByName: 'Daniel Ortiz',
      })
      .returning();

    await tx.insert(journalLines).values([
      {
        journalEntryId: jeDisbGrace.id,
        companyId: apx.id,
        accountCode: '1200',
        accountName: 'Loans Receivable',
        accountCategory: 'ASSET',
        debit: '15000.00',
        credit: '0.00',
      },
      {
        journalEntryId: jeDisbGrace.id,
        companyId: apx.id,
        accountCode: '1020',
        accountName: 'Apex Operating Reserve Bank',
        accountCategory: 'ASSET',
        debit: '0.00',
        credit: '15000.00',
      },
    ]);

    const repAmtGrace = Number(
      (
        schedGrace.installments[0].totalDue +
        schedGrace.installments[1].totalDue +
        schedGrace.installments[2].totalDue
      ).toFixed(2),
    );

    const [repGrace] = await tx
      .insert(repayments)
      .values({
        companyId: apx.id,
        branchId: apxHq.id,
        loanId: loanGrace.id,
        cashAccountId: apxBank.id,
        receiptNumber: 'APX-RCP-0001',
        amount: repAmtGrace.toFixed(2),
        principalAllocated: gracePaidPrincipal.toFixed(2),
        interestAllocated: gracePaidInterest.toFixed(2),
        feesAllocated: '0.00',
        method: 'Bank Transfer',
        reference: 'ACH-20261115-019',
        receivedByUid: 'seed-cashier-1',
        receivedByName: 'Daniel Ortiz',
        paymentDate: '2026-11-15',
        isReversed: false,
      })
      .returning();

    const [jeRepGrace] = await tx
      .insert(journalEntries)
      .values({
        companyId: apx.id,
        branchId: apxHq.id,
        entryNumber: 'JE-APX-0002',
        entryDate: '2026-11-15',
        sourceType: 'REPAYMENT',
        sourceId: repGrace.id,
        memo: 'Installments 1-3 repayment for APX-LN-2026-0001',
        createdByName: 'Daniel Ortiz',
      })
      .returning();

    await tx.insert(journalLines).values([
      {
        journalEntryId: jeRepGrace.id,
        companyId: apx.id,
        accountCode: '1020',
        accountName: 'Apex Operating Reserve Bank',
        accountCategory: 'ASSET',
        debit: repAmtGrace.toFixed(2),
        credit: '0.00',
      },
      {
        journalEntryId: jeRepGrace.id,
        companyId: apx.id,
        accountCode: '1200',
        accountName: 'Loans Receivable',
        accountCategory: 'ASSET',
        debit: '0.00',
        credit: gracePaidPrincipal.toFixed(2),
      },
      {
        journalEntryId: jeRepGrace.id,
        companyId: apx.id,
        accountCode: '4100',
        accountName: 'Loan Interest Income',
        accountCategory: 'INCOME',
        debit: '0.00',
        credit: gracePaidInterest.toFixed(2),
      },
    ]);

    // Loan 2: Victor Alvarez (IN_ARREARS — has overdue installments for Collections Workbench & Arrears Aging!)
    const schedVictor = generateRepaymentSchedule({
      principal: 6400,
      annualInterestRatePct: 14,
      termCount: 16,
      frequency: 'WEEKLY',
      interestMethod: 'FLAT',
      disbursedDate: '2026-09-20',
      gracePeriodDays: 3,
      processingFeeRatePct: 1.5,
    });

    const victorPaidP = schedVictor.installments[0].principalDue + schedVictor.installments[1].principalDue;
    const victorPaidI = schedVictor.installments[0].interestDue + schedVictor.installments[1].interestDue;
    const victorOut = Number((schedVictor.totalPayable - (victorPaidP + victorPaidI)).toFixed(2));

    const [loanVictor] = await tx
      .insert(loans)
      .values({
        companyId: apx.id,
        branchId: apxWm.id,
        customerId: custVictor.id,
        productId: apxTraderProd.id,
        applicationId: appVictor1.id,
        loanNumber: 'APX-LN-2026-0002',
        principal: '6400.00',
        interestTotal: schedVictor.interestTotal.toFixed(2),
        feesTotal: '96.00',
        totalPayable: schedVictor.totalPayable.toFixed(2),
        principalPaid: victorPaidP.toFixed(2),
        interestPaid: victorPaidI.toFixed(2),
        feesPaid: '96.00',
        outstandingBalance: victorOut.toFixed(2),
        interestMethod: 'FLAT',
        interestRate: '14.00',
        termCount: 16,
        repaymentFrequency: 'WEEKLY',
        disbursedDate: '2026-09-20',
        maturityDate: schedVictor.maturityDate,
        status: 'IN_ARREARS',
      })
      .returning();

    await tx.insert(loanSchedules).values(
      schedVictor.installments.map((inst, idx) => ({
        companyId: apx.id,
        loanId: loanVictor.id,
        installmentNumber: inst.installmentNumber,
        dueDate: inst.dueDate,
        principalDue: inst.principalDue.toFixed(2),
        interestDue: inst.interestDue.toFixed(2),
        totalDue: inst.totalDue.toFixed(2),
        principalPaid: idx < 2 ? inst.principalDue.toFixed(2) : '0.00',
        interestPaid: idx < 2 ? inst.interestDue.toFixed(2) : '0.00',
        status: idx < 2 ? 'PAID' : inst.dueDate < '2026-12-13' ? 'OVERDUE' : 'PENDING',
      })),
    );

    await tx.insert(disbursements).values({
      companyId: apx.id,
      branchId: apxWm.id,
      loanId: loanVictor.id,
      cashAccountId: apxWmTill.id,
      transactionNumber: 'APX-DSB-0002',
      amount: '6400.00',
      method: 'Cash',
      reference: 'TILL-WM-0920',
      disbursedByUid: 'seed-cashier-1',
      disbursedByName: 'Daniel Ortiz',
      disbursedDate: '2026-09-20',
      status: 'CONFIRMED',
    });

    await tx.insert(collectionLogs).values([
      {
        companyId: apx.id,
        branchId: apxWm.id,
        loanId: loanVictor.id,
        customerId: custVictor.id,
        contactMethod: 'CALL',
        outcome: 'Promise to Pay Secured',
        promiseToPayDate: '2026-12-18',
        promiseAmount: '850.00',
        notes: 'Spoke with Victor Alvarez; delayed wholesale buyer settlement cleared Friday.',
        officerName: 'Marcus Reid',
      },
      {
        companyId: apx.id,
        branchId: apxWm.id,
        loanId: loanVictor.id,
        customerId: custVictor.id,
        contactMethod: 'SMS',
        outcome: 'Reminder Dispatched',
        promiseToPayDate: '',
        promiseAmount: '0.00',
        notes: 'Automated overdue installment notice sent to primary phone.',
        officerName: 'Samuel Brooks',
      },
    ]);

    // Loan 3: Company B (HCC) Active Loan
    const schedIbrahim = generateRepaymentSchedule({
      principal: 8000,
      annualInterestRatePct: 15,
      termCount: 6,
      frequency: 'MONTHLY',
      interestMethod: 'FLAT',
      disbursedDate: '2026-09-15',
      processingFeeRatePct: 2,
    });

    const [loanIbrahim] = await tx
      .insert(loans)
      .values({
        companyId: hcc.id,
        branchId: hccNg.id,
        customerId: custIbrahim.id,
        productId: hccArtProd.id,
        applicationId: appIbrahim.id,
        loanNumber: 'HCC-LN-2026-0001',
        principal: '8000.00',
        interestTotal: schedIbrahim.interestTotal.toFixed(2),
        feesTotal: '160.00',
        totalPayable: schedIbrahim.totalPayable.toFixed(2),
        principalPaid: schedIbrahim.installments[0].principalDue.toFixed(2),
        interestPaid: schedIbrahim.installments[0].interestDue.toFixed(2),
        feesPaid: '160.00',
        outstandingBalance: (
          schedIbrahim.totalPayable - schedIbrahim.installments[0].totalDue
        ).toFixed(2),
        interestMethod: 'FLAT',
        interestRate: '15.00',
        termCount: 6,
        repaymentFrequency: 'MONTHLY',
        disbursedDate: '2026-09-15',
        maturityDate: schedIbrahim.maturityDate,
        status: 'ACTIVE',
      })
      .returning();

    await tx.insert(loanSchedules).values(
      schedIbrahim.installments.map((inst, idx) => ({
        companyId: hcc.id,
        loanId: loanIbrahim.id,
        installmentNumber: inst.installmentNumber,
        dueDate: inst.dueDate,
        principalDue: inst.principalDue.toFixed(2),
        interestDue: inst.interestDue.toFixed(2),
        totalDue: inst.totalDue.toFixed(2),
        principalPaid: idx === 0 ? inst.principalDue.toFixed(2) : '0.00',
        interestPaid: idx === 0 ? inst.interestDue.toFixed(2) : '0.00',
        status: idx === 0 ? 'PAID' : 'PENDING',
      })),
    );

    await tx.insert(disbursements).values({
      companyId: hcc.id,
      branchId: hccNg.id,
      loanId: loanIbrahim.id,
      cashAccountId: hccCash.id,
      transactionNumber: 'HCC-DSB-0001',
      amount: '8000.00',
      method: 'Mobile Money',
      reference: 'MOMO-HCC-9102',
      disbursedByUid: 'seed-hcc-cashier',
      disbursedByName: 'Nadia Okafor',
      disbursedDate: '2026-09-15',
      status: 'CONFIRMED',
    });

    // Loan 4: Company C (CEC) Active Loan
    const schedArthur = generateRepaymentSchedule({
      principal: 24000,
      annualInterestRatePct: 12.5,
      termCount: 12,
      frequency: 'MONTHLY',
      interestMethod: 'REDUCING_BALANCE',
      disbursedDate: '2026-10-10',
      processingFeeRatePct: 1.5,
    });

    const [loanArthur] = await tx
      .insert(loans)
      .values({
        companyId: cec.id,
        branchId: cecLdn.id,
        customerId: custArthur.id,
        productId: cecAssetProd.id,
        applicationId: appArthur.id,
        loanNumber: 'CEC-LN-2026-0001',
        principal: '24000.00',
        interestTotal: schedArthur.interestTotal.toFixed(2),
        feesTotal: '360.00',
        totalPayable: schedArthur.totalPayable.toFixed(2),
        principalPaid: '0.00',
        interestPaid: '0.00',
        feesPaid: '360.00',
        outstandingBalance: schedArthur.totalPayable.toFixed(2),
        interestMethod: 'REDUCING_BALANCE',
        interestRate: '12.50',
        termCount: 12,
        repaymentFrequency: 'MONTHLY',
        disbursedDate: '2026-10-10',
        maturityDate: schedArthur.maturityDate,
        status: 'ACTIVE',
      })
      .returning();

    await tx.insert(loanSchedules).values(
      schedArthur.installments.map((inst) => ({
        companyId: cec.id,
        loanId: loanArthur.id,
        installmentNumber: inst.installmentNumber,
        dueDate: inst.dueDate,
        principalDue: inst.principalDue.toFixed(2),
        interestDue: inst.interestDue.toFixed(2),
        totalDue: inst.totalDue.toFixed(2),
        principalPaid: '0.00',
        interestPaid: '0.00',
        status: 'PENDING',
      })),
    );

    await tx.insert(disbursements).values({
      companyId: cec.id,
      branchId: cecLdn.id,
      loanId: loanArthur.id,
      cashAccountId: cecBank.id,
      transactionNumber: 'CEC-DSB-0001',
      amount: '24000.00',
      method: 'Bank Transfer',
      reference: 'CHAPS-20261010-441',
      disbursedByUid: 'seed-cec-cashier',
      disbursedByName: 'Clara Whittaker',
      disbursedDate: '2026-10-10',
      status: 'CONFIRMED',
    });

    // 12. Expenses & Transfers
    const [exp1] = await tx
      .insert(expenses)
      .values({
        companyId: apx.id,
        branchId: apxHq.id,
        cashAccountId: apxVault.id,
        voucherNumber: 'APX-EXP-0041',
        category: 'Branch Utilities & Security',
        description: 'Monthly armored courier & vault monitoring fee',
        amount: '420.00',
        expenseDate: '2026-12-13',
        recordedByName: 'Daniel Ortiz',
        status: 'POSTED',
      })
      .returning();

    const [jeExp1] = await tx
      .insert(journalEntries)
      .values({
        companyId: apx.id,
        branchId: apxHq.id,
        entryNumber: 'JE-APX-0003',
        entryDate: '2026-12-13',
        sourceType: 'EXPENSE',
        sourceId: exp1.id,
        memo: 'Expense voucher APX-EXP-0041',
        createdByName: 'Daniel Ortiz',
      })
      .returning();

    await tx.insert(journalLines).values([
      {
        journalEntryId: jeExp1.id,
        companyId: apx.id,
        accountCode: '5100',
        accountName: 'Branch Operating Expenses',
        accountCategory: 'EXPENSE',
        debit: '420.00',
        credit: '0.00',
      },
      {
        journalEntryId: jeExp1.id,
        companyId: apx.id,
        accountCode: '1010',
        accountName: 'Downtown Vault & Teller Cash',
        accountCategory: 'ASSET',
        debit: '0.00',
        credit: '420.00',
      },
    ]);

    await tx.insert(transfers).values([
      {
        fromCompanyId: apx.id,
        toCompanyId: apx.id,
        fromBranchId: apxHq.id,
        toBranchId: apxWm.id,
        fromAccountId: apxVault.id,
        toAccountId: apxWmTill.id,
        transferNumber: 'TRF-APX-0019',
        transferType: 'BRANCH_TRANSFER',
        amount: '10000.00',
        reference: 'VAULT-REPLENISH-1213',
        notes: 'Weekly Westside teller till float replenishment',
        authorizedByName: 'Elena Vance',
        transferDate: '2026-12-13',
        status: 'COMPLETED',
      },
      {
        fromCompanyId: apx.id,
        toCompanyId: hcc.id,
        fromBranchId: apxHq.id,
        toBranchId: hccNg.id,
        fromAccountId: apxBank.id,
        toAccountId: hccCash.id,
        transferNumber: 'ICT-2026-0004',
        transferType: 'INTERCOMPANY_TRANSFER',
        amount: '25000.00',
        reference: 'ICT-LIQ-POOL-04',
        notes: 'Linked intercompany liquidity facility settlement',
        authorizedByName: 'Central Treasury Desk',
        transferDate: '2026-12-12',
        status: 'COMPLETED',
      },
    ]);

    // 13. System Settings & Audit Trail
    await tx.insert(systemSettings).values({
      companyId: null,
      customerIdPrefix: 'CUST',
      loanIdPrefix: 'LN',
      receiptPrefix: 'RCP',
      defaultInterestMethod: 'REDUCING_BALANCE',
      allowOverpayment: false,
      inactivityTimeoutMinutes: 30,
    });

    await tx.insert(auditLogs).values([
      {
        companyId: apx.id,
        branchId: apxHq.id,
        actorEmail,
        action: 'WORKSPACE_INITIALIZED',
        entityType: 'COMPANY',
        recordId: String(apx.id),
        beforeValue: null,
        afterValue: JSON.stringify({ seededBy: actorUid, companies: 3, branches: 5 }),
      },
      {
        companyId: apx.id,
        branchId: apxHq.id,
        actorEmail: 'e.vance@apexmicrofinance.example',
        action: 'APPLICATION_APPROVED',
        entityType: 'LOAN_APPLICATION',
        recordId: appLydia.applicationNumber,
        beforeValue: JSON.stringify({ status: 'ASSESSMENT_COMPLETE', approvedAmount: null }),
        afterValue: JSON.stringify({ status: 'APPROVED', approvedAmount: '9000.00' }),
      },
      {
        companyId: apx.id,
        branchId: apxHq.id,
        actorEmail: 'd.ortiz@apexmicrofinance.example',
        action: 'LOAN_DISBURSED',
        entityType: 'LOAN',
        recordId: loanGrace.loanNumber,
        beforeValue: JSON.stringify({ status: 'APPROVED', balance: '0.00' }),
        afterValue: JSON.stringify({ status: 'ACTIVE', principal: '15000.00' }),
      },
      {
        companyId: apx.id,
        branchId: apxHq.id,
        actorEmail: 'd.ortiz@apexmicrofinance.example',
        action: 'REPAYMENT_POSTED',
        entityType: 'REPAYMENT',
        recordId: repGrace.receiptNumber,
        beforeValue: JSON.stringify({ outstandingBalance: schedGrace.totalPayable.toFixed(2) }),
        afterValue: JSON.stringify({ outstandingBalance: graceOutstanding.toFixed(2) }),
      },
    ]);
  });

  await ensureSupplementalSeeded(actorEmail);
}

async function ensureSupplementalSeeded(actorEmail: string) {
  const [suppMarker] = await db
    .select({ id: dataMigrations.id })
    .from(dataMigrations)
    .where(eq(dataMigrations.migrationKey, 'supplemental_seed_v1'))
    .limit(1);
  if (suppMarker) {
    return;
  }

  const advCount = await db.select({ value: count() }).from(advertisedCustomers);
  if ((advCount[0]?.value ?? 0) > 0) {
    await db
      .insert(dataMigrations)
      .values({
        migrationKey: 'supplemental_seed_v1',
        status: 'APPLIED',
        summaryJson: JSON.stringify({ note: 'Marked supplemental seed already present' }),
      })
      .onConflictDoNothing();
    return;
  }

  await db.transaction(async (tx) => {
    const doubleCheck = await tx.select({ value: count() }).from(advertisedCustomers);
    if ((doubleCheck[0]?.value ?? 0) > 0) return;

    await tx
      .insert(dataMigrations)
      .values({
        migrationKey: 'supplemental_seed_v1',
        status: 'APPLIED',
        summaryJson: JSON.stringify({ note: 'Supplemental demo data seeded once' }),
      })
      .onConflictDoNothing();

    const allCompanies = await tx.select().from(companies).orderBy(companies.id);
    const apx = allCompanies.find((c) => c.companyCode === 'APX') ?? allCompanies[0];
    const hcc = allCompanies.find((c) => c.companyCode === 'HCC') ?? allCompanies[0];
    if (!apx) return;

    const allBranches = await tx.select().from(branches).orderBy(branches.id);
    const apxHq = allBranches.find((b) => b.companyId === apx.id) ?? allBranches[0];
    const apxWm = allBranches.filter((b) => b.companyId === apx.id)[1] ?? apxHq;
    const hccNg = allBranches.find((b) => b.companyId === hcc.id) ?? apxHq;

    const allCustomers = await tx.select().from(customers).where(eq(customers.companyId, apx.id));
    const custGrace = allCustomers[0];
    const custVictor = allCustomers[1] ?? custGrace;

    const allProducts = await tx.select().from(loanProducts).where(eq(loanProducts.companyId, apx.id));
    const apxSmeProd = allProducts[0];
    const apxBank =
      (await tx.select().from(cashAccounts).where(eq(cashAccounts.companyId, apx.id)))[1] ??
      (await tx.select().from(cashAccounts).where(eq(cashAccounts.companyId, apx.id)))[0];

    // 1. Advertised Customers / Marketing Leads
    await tx.insert(advertisedCustomers).values([
      {
        companyId: apx.id,
        branchId: apxHq.id,
        fullName: 'Miriam Karanja',
        phone: '+1 555-844-1902',
        nationalId: 'NID-900315-218',
        occupation: 'Pharmacy Retailer',
        campaignSource: 'Radio & Market Outreach',
        requestedAmount: '7500.00',
        assignedOfficer: 'Samuel Brooks',
        followUpDate: '2026-12-15',
        notes: 'Interested in 12-month SME working capital facility; bringing trade license on Monday.',
        status: 'QUALIFIED',
      },
      {
        companyId: apx.id,
        branchId: apxWm.id,
        fullName: 'Jonas Lindholm',
        phone: '+1 555-844-3310',
        nationalId: 'NID-870821-664',
        occupation: 'Hardware Merchant',
        campaignSource: 'Referral from Existing Client',
        requestedAmount: '4500.00',
        assignedOfficer: 'Marcus Reid',
        followUpDate: '2026-12-14',
        notes: 'Requested affordability check via Customer Plan Calculator.',
        status: 'CONTACTED',
      },
      {
        companyId: hcc.id,
        branchId: hccNg.id,
        fullName: 'Fatima Al-Mansoor',
        phone: '+1 555-922-7801',
        nationalId: '',
        occupation: 'Tailoring Studio',
        campaignSource: 'Community Flyers',
        requestedAmount: '3200.00',
        assignedOfficer: 'Nadia Okafor',
        followUpDate: '2026-12-16',
        notes: 'Walk-in inquiry for sewing machine expansion.',
        status: 'NEW',
      },
    ]);

    // 2. Internal Staff Memos & Customer SMS Messages
    await tx.insert(messages).values([
      {
        companyId: apx.id,
        branchId: apxHq.id,
        senderEmail: 'e.vance@apexmicrofinance.example',
        senderName: 'Elena Vance',
        recipientType: 'BRANCH',
        recipientName: 'Central Downtown Branch',
        recipientAddress: 'APX-HQ Desk',
        subject: 'End-of-Day Cash Reconciliation Cutoff (17:00)',
        body: 'All tellers must complete physical till verification and post bank transfer fee vouchers before 17:00 today.',
        channel: 'INTERNAL',
        isRead: false,
      },
      {
        companyId: apx.id,
        branchId: apxWm.id,
        senderEmail: actorEmail,
        senderName: 'Samuel Brooks',
        recipientType: 'CUSTOMER',
        recipientName: custVictor ? `${custVictor.firstName} ${custVictor.lastName}` : 'Victor Alvarez',
        recipientAddress: custVictor?.phone ?? '+1 555-803-5521',
        customerId: custVictor?.id ?? null,
        subject: 'Overdue Installment Reminder — APX-LN-2026-0002',
        body: 'Dear Victor, please remit your overdue weekly installment at Westside Market Branch or via Bank Transfer referencing APX-LN-2026-0002.',
        channel: 'SMS',
        isRead: true,
      },
      {
        companyId: apx.id,
        branchId: apxHq.id,
        senderEmail: 'p.nair@apexmicrofinance.example',
        senderName: 'Priya Nair',
        recipientType: 'STAFF',
        recipientName: 'Approving Officer Desk',
        recipientAddress: 'e.vance@apexmicrofinance.example',
        subject: 'Assessment Completed for APX-APP-2026-004',
        body: 'Credit assessment and affordability verification finished for Grace Mwangi holiday freight bridge application ($4,200). Ready for final decision.',
        channel: 'INTERNAL',
        isRead: false,
      },
    ]);

    // 3. Bank Charges & Bank Transfer Expenses for Reports + Financial Statement
    if (apxBank) {
      const [bankTransferExp] = await tx
        .insert(expenses)
        .values([
          {
            companyId: apx.id,
            branchId: apxHq.id,
            cashAccountId: apxBank.id,
            voucherNumber: 'APX-EXP-0042',
            category: 'Bank Transfer Charges',
            description: 'ACH / Wire batch settlement transfer fee',
            amount: '45.00',
            expenseDate: '2026-12-13',
            recordedByName: 'Daniel Ortiz',
            status: 'POSTED',
          },
          {
            companyId: apx.id,
            branchId: apxWm.id,
            cashAccountId: apxBank.id,
            voucherNumber: 'APX-EXP-0043',
            category: 'Bank Charges',
            description: 'Monthly corporate reserve account maintenance fee',
            amount: '28.00',
            expenseDate: '2026-12-13',
            recordedByName: 'Daniel Ortiz',
            status: 'POSTED',
          },
          {
            companyId: apx.id,
            branchId: apxHq.id,
            cashAccountId: apxBank.id,
            voucherNumber: 'APX-INC-0001',
            category: 'Office Income - Commission',
            description: 'Appraisal & documentation service fee collected',
            amount: '180.00',
            expenseDate: '2026-12-13',
            recordedByName: 'Daniel Ortiz',
            status: 'POSTED',
          },
        ])
        .returning();

      const [jeFees] = await tx
        .insert(journalEntries)
        .values({
          companyId: apx.id,
          branchId: apxHq.id,
          entryNumber: 'JE-APX-0004',
          entryDate: '2026-12-13',
          sourceType: 'EXPENSE',
          sourceId: bankTransferExp.id,
          memo: 'Bank charges & transfer fees posted (2026-12-13)',
          createdByName: 'Daniel Ortiz',
        })
        .returning();

      await tx.insert(journalLines).values([
        {
          journalEntryId: jeFees.id,
          companyId: apx.id,
          accountCode: '5200',
          accountName: 'Bank & Transfer Charges',
          accountCategory: 'EXPENSE',
          debit: '73.00',
          credit: '0.00',
        },
        {
          journalEntryId: jeFees.id,
          companyId: apx.id,
          accountCode: apxBank.accountCode,
          accountName: apxBank.accountName,
          accountCategory: 'ASSET',
          debit: '0.00',
          credit: '73.00',
        },
      ]);
    }

    // 4. Add a Completed Settled Loan + an Expired Loan + Today Disbursement & Repayment so all 4 Dashboard Today Panels and all 14 Reports are populated
    if (custGrace && apxSmeProd && apxBank) {
      const [appCompleted, appExpired, appToday] = await tx
        .insert(loanApplications)
        .values([
          {
            companyId: apx.id,
            branchId: apxHq.id,
            customerId: custGrace.id,
            productId: apxSmeProd.id,
            applicationNumber: 'APX-APP-2026-006',
            applicationDate: '2026-02-01',
            principalRequested: '4000.00',
            approvedAmount: '4000.00',
            interestMethod: 'FLAT',
            interestRate: '12.00',
            termCount: 6,
            repaymentFrequency: 'MONTHLY',
            processingFee: '80.00',
            purpose: 'Completed early-cycle textile batch',
            collateralSummary: 'Settled Guarantee',
            guarantorName: custGrace.guarantorName,
            guarantorPhone: custGrace.guarantorPhone,
            createdByUid: 'seed-loan-officer-1',
            createdByName: 'Samuel Brooks',
            status: 'DISBURSED',
          },
          {
            companyId: apx.id,
            branchId: apxWm.id,
            customerId: custVictor.id,
            productId: apxSmeProd.id,
            applicationNumber: 'APX-APP-2026-007',
            applicationDate: '2026-05-10',
            principalRequested: '2500.00',
            approvedAmount: '2500.00',
            interestMethod: 'FLAT',
            interestRate: '14.00',
            termCount: 6,
            repaymentFrequency: 'MONTHLY',
            processingFee: '50.00',
            purpose: 'Produce crate restock (Matured Nov 2026)',
            collateralSummary: 'Vehicle Lien',
            guarantorName: custVictor.guarantorName,
            guarantorPhone: custVictor.guarantorPhone,
            createdByUid: 'seed-loan-officer-1',
            createdByName: 'Samuel Brooks',
            status: 'DISBURSED',
          },
          {
            companyId: apx.id,
            branchId: apxHq.id,
            customerId: custGrace.id,
            productId: apxSmeProd.id,
            applicationNumber: 'APX-APP-2026-008',
            applicationDate: '2026-12-13',
            principalRequested: '3500.00',
            approvedAmount: '3500.00',
            interestMethod: 'REDUCING_BALANCE',
            interestRate: '18.00',
            termCount: 6,
            repaymentFrequency: 'MONTHLY',
            processingFee: '70.00',
            purpose: 'Year-end retail expansion facility',
            collateralSummary: 'Warehouse Inventory',
            guarantorName: custGrace.guarantorName,
            guarantorPhone: custGrace.guarantorPhone,
            createdByUid: 'seed-loan-officer-1',
            createdByName: 'Samuel Brooks',
            status: 'DISBURSED',
          },
        ])
        .returning();

      // Completed loan
      const schedDone = generateRepaymentSchedule({
        principal: 4000,
        annualInterestRatePct: 12,
        termCount: 6,
        frequency: 'MONTHLY',
        interestMethod: 'FLAT',
        disbursedDate: '2026-02-05',
      });
      const [loanDone] = await tx
        .insert(loans)
        .values({
          companyId: apx.id,
          branchId: apxHq.id,
          customerId: custGrace.id,
          productId: apxSmeProd.id,
          applicationId: appCompleted.id,
          loanNumber: 'APX-LN-2026-0003',
          principal: '4000.00',
          interestTotal: schedDone.interestTotal.toFixed(2),
          feesTotal: '80.00',
          totalPayable: schedDone.totalPayable.toFixed(2),
          principalPaid: '4000.00',
          interestPaid: schedDone.interestTotal.toFixed(2),
          feesPaid: '80.00',
          outstandingBalance: '0.00',
          interestMethod: 'FLAT',
          interestRate: '12.00',
          termCount: 6,
          repaymentFrequency: 'MONTHLY',
          disbursedDate: '2026-02-05',
          maturityDate: schedDone.maturityDate,
          status: 'CLOSED',
          closedAt: new Date('2026-08-05T14:00:00Z'),
        })
        .returning();

      // Expired loan (matured 2026-11-15 with remaining balance)
      const [loanExp] = await tx
        .insert(loans)
        .values({
          companyId: apx.id,
          branchId: apxWm.id,
          customerId: custVictor.id,
          productId: apxSmeProd.id,
          applicationId: appExpired.id,
          loanNumber: 'APX-LN-2026-0004',
          principal: '2500.00',
          interestTotal: '175.00',
          feesTotal: '50.00',
          totalPayable: '2725.00',
          principalPaid: '1900.00',
          interestPaid: '175.00',
          feesPaid: '50.00',
          outstandingBalance: '600.00',
          interestMethod: 'FLAT',
          interestRate: '14.00',
          termCount: 6,
          repaymentFrequency: 'MONTHLY',
          disbursedDate: '2026-05-15',
          maturityDate: '2026-11-15',
          status: 'IN_ARREARS',
        })
        .returning();

      // Today's new loan disbursement (2026-12-13)
      const schedToday = generateRepaymentSchedule({
        principal: 3500,
        annualInterestRatePct: 18,
        termCount: 6,
        frequency: 'MONTHLY',
        interestMethod: 'REDUCING_BALANCE',
        disbursedDate: '2026-12-13',
      });
      const [loanToday] = await tx
        .insert(loans)
        .values({
          companyId: apx.id,
          branchId: apxHq.id,
          customerId: custGrace.id,
          productId: apxSmeProd.id,
          applicationId: appToday.id,
          loanNumber: 'APX-LN-2026-0005',
          principal: '3500.00',
          interestTotal: schedToday.interestTotal.toFixed(2),
          feesTotal: '70.00',
          totalPayable: schedToday.totalPayable.toFixed(2),
          principalPaid: '0.00',
          interestPaid: '0.00',
          feesPaid: '70.00',
          outstandingBalance: schedToday.totalPayable.toFixed(2),
          interestMethod: 'REDUCING_BALANCE',
          interestRate: '18.00',
          termCount: 6,
          repaymentFrequency: 'MONTHLY',
          disbursedDate: '2026-12-13',
          maturityDate: schedToday.maturityDate,
          status: 'ACTIVE',
        })
        .returning();

      await tx.insert(disbursements).values({
        companyId: apx.id,
        branchId: apxHq.id,
        loanId: loanToday.id,
        cashAccountId: apxBank.id,
        transactionNumber: 'APX-DSB-0005',
        amount: '3500.00',
        method: 'Bank Transfer',
        reference: 'WIRE-20261213-114',
        disbursedByUid: 'seed-cashier-1',
        disbursedByName: 'Daniel Ortiz',
        disbursedDate: '2026-12-13',
        status: 'CONFIRMED',
      });

      // Today's repayment (2026-12-13)
      await tx.insert(repayments).values({
        companyId: apx.id,
        branchId: apxWm.id,
        loanId: loanExp.id,
        cashAccountId: apxBank.id,
        receiptNumber: 'APX-RCP-0002',
        amount: '650.00',
        principalAllocated: '575.00',
        interestAllocated: '75.00',
        feesAllocated: '0.00',
        method: 'Cash',
        reference: 'TILL-WM-1213-01',
        receivedByUid: 'seed-cashier-1',
        receivedByName: 'Daniel Ortiz',
        paymentDate: '2026-12-13',
        isReversed: false,
      });

      // Avoid unused variable warning on loanDone
      void loanDone;
    }
  });
}

