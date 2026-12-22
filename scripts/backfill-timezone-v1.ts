import dotenv from 'dotenv';
import { eq, sql } from 'drizzle-orm';
import { createPool, db } from '../src/db/index.ts';
import {
  auditLogs,
  dataMigrations,
  disbursements,
  journalEntries,
  loanApplications,
  loans,
} from '../src/db/schema.ts';
import { toEatBusinessDate } from '../src/lib/eatTime.ts';

dotenv.config();
const pool = createPool();

const MIGRATION_KEY = 'timezone_fix_v1';
const APPLY = process.argv.includes('--apply');

interface CheckTotals {
  loanCount: number;
  totalPrincipal: string;
  totalOutstanding: string;
}

async function getLoanTotals(executor: typeof db): Promise<CheckTotals> {
  const res = await executor.execute(sql`
    SELECT
      COUNT(*)::int AS loan_count,
      COALESCE(SUM(principal), 0)::numeric(18,2)::text AS total_principal,
      COALESCE(SUM(outstanding_balance), 0)::numeric(18,2)::text AS total_outstanding
    FROM loans
  `);
  const row = res.rows[0] as {
    loan_count: number;
    total_principal: string;
    total_outstanding: string;
  };
  return {
    loanCount: Number(row.loan_count),
    totalPrincipal: String(row.total_principal),
    totalOutstanding: String(row.total_outstanding),
  };
}

async function inspectMigration() {
  const existingMarker = await db
    .select()
    .from(dataMigrations)
    .where(eq(dataMigrations.migrationKey, MIGRATION_KEY));

  if (existingMarker.length > 0) {
    console.log(JSON.stringify({
      migrationKey: MIGRATION_KEY,
      status: 'ALREADY_APPLIED',
      appliedAt: existingMarker[0].appliedAt,
      message: 'Idempotent check: timezone_fix_v1 has already been applied. No dates were shifted.',
      summary: JSON.parse(existingMarker[0].summaryJson || '{}'),
    }, null, 2));
    return;
  }

  const beforeTotals = await getLoanTotals(db);

  // Pull all loans with their application date, real created_at, and first schedule due_date
  const loanRowsRes = await db.execute(sql`
    SELECT
      l.id,
      l.company_id,
      l.branch_id,
      l.application_id,
      l.loan_number,
      l.disbursed_date,
      l.principal::text,
      l.outstanding_balance::text,
      l.created_at,
      l.date_source,
      a.application_date,
      (SELECT MIN(s.due_date) FROM loan_schedules s WHERE s.loan_id = l.id) AS first_due_date
    FROM loans l
    LEFT JOIN loan_applications a ON a.id = l.application_id
    ORDER BY l.id
  `);

  const rows = loanRowsRes.rows as Array<{
    id: number;
    company_id: number;
    branch_id: number;
    application_id: number;
    loan_number: string;
    disbursed_date: string;
    principal: string;
    outstanding_balance: string;
    created_at: string | Date | null;
    date_source: string;
    application_date: string | null;
    first_due_date: string | null;
  }>;

  const toFix: Array<{
    id: number;
    companyId: number;
    branchId: number;
    applicationId: number;
    loanNumber: string;
    oldDate: string;
    newDate: string;
    firstDueDate: string;
    createdAtUtc: string;
    reason: string;
  }> = [];

  const manualReview: Array<{
    id: number;
    loanNumber: string;
    disbursedDate: string;
    firstDueDate: string | null;
    createdAtEat: string | null;
    reason: string;
  }> = [];

  for (const r of rows) {
    if (!r.created_at) {
      manualReview.push({
        id: r.id,
        loanNumber: r.loan_number,
        disbursedDate: r.disbursed_date,
        firstDueDate: r.first_due_date,
        createdAtEat: null,
        reason: 'Missing reliable created_at/submitted_at timestamp — left unchanged for manual review.',
      });
      continue;
    }

    const createdAtUtc = new Date(r.created_at).toISOString();
    const createdAtEat = toEatBusinessDate(r.created_at);

    // Fix ONLY loans clearly hit by the bug where the system copied the future
    // first repayment due date into disbursed_date & application_date (disbursed_date > createdAtEat
    // AND matches first_due_date). Older/seeded loans with earlier manual dates are NOT guessed!
    const matchesFutureFirstDue =
      Boolean(r.first_due_date) &&
      r.disbursed_date === r.first_due_date &&
      r.disbursed_date > createdAtEat;

    if (matchesFutureFirstDue && r.first_due_date) {
      toFix.push({
        id: r.id,
        companyId: r.company_id,
        branchId: r.branch_id,
        applicationId: r.application_id,
        loanNumber: r.loan_number,
        oldDate: r.disbursed_date,
        newDate: createdAtEat,
        firstDueDate: r.first_due_date,
        createdAtUtc,
        reason: 'System previously copied future firstPaymentDate into loan submission/disbursement date.',
      });
    } else if (r.disbursed_date !== createdAtEat) {
      manualReview.push({
        id: r.id,
        loanNumber: r.loan_number,
        disbursedDate: r.disbursed_date,
        firstDueDate: r.first_due_date,
        createdAtEat,
        reason: 'Historical/seeded loan date differs from created_at import timestamp and does not match future first_due_date — preserved untouched for manual review.',
      });
    }
  }

  const dryRunReport = {
    migrationKey: MIGRATION_KEY,
    mode: APPLY ? 'APPLY' : 'DRY_RUN',
    totalLoansChecked: rows.length,
    loansToChange: toFix.length,
    loansManualReview: manualReview.length,
    totalsBefore: beforeTotals,
    examplesToChange: toFix.map((x) => ({
      loanNumber: x.loanNumber,
      oldDate: x.oldDate,
      newDate: x.newDate,
      preservedFirstDueDate: x.firstDueDate,
      preservedSubmittedAtUtc: x.createdAtUtc,
    })),
    manualReviewList: manualReview,
  };

  if (!APPLY) {
    console.log(JSON.stringify(dryRunReport, null, 2));
    return;
  }

  // Execute safely inside a SINGLE database transaction with automatic rollback on verification mismatch
  const appliedSummary = await db.transaction(async (tx) => {
    // 1. Preserve original created_at into submitted_at / occurred_at for all legacy rows
    //    (because PostgreSQL assigned column default now() when adding those columns)
    await tx.execute(sql`
      UPDATE loans
      SET submitted_at = created_at,
          occurred_at = created_at,
          business_date = COALESCE(business_date, NULLIF(disbursed_date, '')::date),
          first_payment_date = COALESCE(first_payment_date, (SELECT MIN(s.due_date) FROM loan_schedules s WHERE s.loan_id = loans.id))
      WHERE date_source = 'LEGACY'
    `);
    await tx.execute(sql`
      UPDATE loan_applications
      SET submitted_at = created_at,
          occurred_at = created_at,
          business_date = COALESCE(business_date, NULLIF(application_date, '')::date),
          first_payment_date = COALESCE(first_payment_date, (SELECT MIN(s.due_date) FROM loan_schedules s JOIN loans l ON l.id = s.loan_id WHERE l.application_id = loan_applications.id))
      WHERE date_source = 'LEGACY'
    `);
    await tx.execute(sql`
      UPDATE disbursements
      SET occurred_at = created_at,
          business_date = COALESCE(business_date, NULLIF(disbursed_date, '')::date)
      WHERE date_source = 'LEGACY'
    `);
    await tx.execute(sql`
      UPDATE repayments
      SET occurred_at = created_at,
          business_date = COALESCE(business_date, NULLIF(payment_date, '')::date)
      WHERE date_source = 'LEGACY'
    `);
    await tx.execute(sql`
      UPDATE expenses
      SET occurred_at = created_at,
          business_date = COALESCE(business_date, NULLIF(expense_date, '')::date)
      WHERE date_source = 'LEGACY'
    `);
    await tx.execute(sql`
      UPDATE transfers
      SET occurred_at = created_at,
          business_date = COALESCE(business_date, NULLIF(transfer_date, '')::date)
      WHERE date_source = 'LEGACY'
    `);
    await tx.execute(sql`
      UPDATE journal_entries
      SET occurred_at = created_at,
          business_date = COALESCE(business_date, NULLIF(entry_date, '')::date)
      WHERE date_source = 'LEGACY'
    `);

    // 2. Safely fix only the affected loans whose system-generated submission date matched future first_due_date
    for (const item of toFix) {
      await tx
        .update(loans)
        .set({
          originalBusinessDate: item.oldDate,
          disbursedDate: item.newDate,
          businessDate: item.newDate,
          firstPaymentDate: item.firstDueDate,
          dateSource: 'SERVER_ONLINE',
        })
        .where(eq(loans.id, item.id));

      await tx
        .update(loanApplications)
        .set({
          originalBusinessDate: item.oldDate,
          applicationDate: item.newDate,
          businessDate: item.newDate,
          firstPaymentDate: item.firstDueDate,
          dateSource: 'SERVER_ONLINE',
        })
        .where(eq(loanApplications.id, item.applicationId));

      const linkedDisbs = await tx
        .select()
        .from(disbursements)
        .where(eq(disbursements.loanId, item.id));

      for (const d of linkedDisbs) {
        if (d.disbursedDate === item.oldDate) {
          await tx
            .update(disbursements)
            .set({
              originalBusinessDate: item.oldDate,
              disbursedDate: item.newDate,
              businessDate: item.newDate,
              dateSource: 'SERVER_ONLINE',
            })
            .where(eq(disbursements.id, d.id));

          await tx
            .update(journalEntries)
            .set({
              originalBusinessDate: item.oldDate,
              entryDate: item.newDate,
              businessDate: item.newDate,
              dateSource: 'SERVER_ONLINE',
            })
            .where(
              sql`source_type = 'DISBURSEMENT' AND source_id = ${d.id} AND entry_date = ${item.oldDate}`,
            );
        }
      }

      await tx.insert(auditLogs).values({
        companyId: item.companyId,
        branchId: item.branchId,
        actorEmail: 'SYSTEM_MIGRATION',
        action: 'TIMEZONE_BACKFILL_CORRECTED',
        entityType: 'LOAN',
        recordId: item.loanNumber,
        beforeValue: JSON.stringify({
          originalBusinessDate: item.oldDate,
          firstDueDate: item.firstDueDate,
        }),
        afterValue: JSON.stringify({
          migrationKey: MIGRATION_KEY,
          newBusinessDate: item.newDate,
          preservedFirstDueDate: item.firstDueDate,
          preservedSubmittedAtUtc: item.createdAtUtc,
          reason: item.reason,
        }),
      });
    }

    // 3. Post-migration integrity verification — rollback transaction if ANYTHING changed!
    const afterRes = await tx.execute(sql`
      SELECT
        COUNT(*)::int AS loan_count,
        COALESCE(SUM(principal), 0)::numeric(18,2)::text AS total_principal,
        COALESCE(SUM(outstanding_balance), 0)::numeric(18,2)::text AS total_outstanding
      FROM loans
    `);
    const afterRow = afterRes.rows[0] as {
      loan_count: number;
      total_principal: string;
      total_outstanding: string;
    };
    const afterTotals: CheckTotals = {
      loanCount: Number(afterRow.loan_count),
      totalPrincipal: String(afterRow.total_principal),
      totalOutstanding: String(afterRow.total_outstanding),
    };

    if (
      afterTotals.loanCount !== beforeTotals.loanCount ||
      afterTotals.totalPrincipal !== beforeTotals.totalPrincipal ||
      afterTotals.totalOutstanding !== beforeTotals.totalOutstanding
    ) {
      throw new Error(
        `VERIFICATION FAILED — rolling back ${MIGRATION_KEY}! Before: ${JSON.stringify(beforeTotals)} | After: ${JSON.stringify(afterTotals)}`,
      );
    }

    const summary = {
      ...dryRunReport,
      status: 'APPLIED',
      totalsAfter: afterTotals,
      verificationPassed: true,
    };

    await tx.insert(dataMigrations).values({
      migrationKey: MIGRATION_KEY,
      status: 'APPLIED',
      summaryJson: JSON.stringify(summary),
    });

    await tx.insert(auditLogs).values({
      actorEmail: 'SYSTEM_MIGRATION',
      action: 'MIGRATION_APPLIED',
      entityType: 'SYSTEM',
      recordId: MIGRATION_KEY,
      afterValue: JSON.stringify({
        totalLoansChecked: rows.length,
        loansChanged: toFix.length,
        loansManualReview: manualReview.length,
        totalsBefore: beforeTotals,
        totalsAfter: afterTotals,
      }),
    });

    return summary;
  });

  console.log(JSON.stringify(appliedSummary, null, 2));
}

inspectMigration()
  .catch((err) => {
    console.error('Migration aborted:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
