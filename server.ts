import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { createServer as createViteServer } from 'vite';
import { db } from './src/db/index.ts';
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
  deletedRecords,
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
  loginHistory,
  messages,
  paymentSettings,
  repayments,
  subscriptionPlans,
  systemSettings,
  transfers,
  users,
} from './src/db/schema.ts';
import { ensureWorkspaceSeeded } from './src/db/seed.ts';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  hashPassword,
  signPendingSubscriptionToken,
  signSessionToken,
  verifyPassword,
  verifyPendingSubscriptionToken,
} from './src/lib/authCrypto.ts';
import {
  PANEL_PERMISSION_MODULES,
  allocatePaymentAcrossSchedules,
  allocateRepayment,
  canApproveApplication,
  canDisburseApplication,
  canManageMidAdminPermissions,
  canPerformSensitiveAction,
  generateRepaymentSchedule,
  hasMidAdminPermission,
  isBranchAdminRole,
  isCompanyOwnerOrAdminRole,
  isPlatformAdminRole,
  isRootMandateRole,
  isRootMandateUser,
  parseAssignedBranchIds,
  resolveAuditDeleteMode,
  roundMoney,
  type CriticalActionType,
  type CrudAction,
  type InterestMethod,
  type RepaymentFrequency,
} from './src/lib/loanEngine.ts';
import {
  EAT_TIMEZONE,
  getEatTodayIso,
  isValidIsoDate,
  resolveFinancialTransactionDate,
  type ResolvedTransactionDateSuccess,
} from './src/lib/eatTime.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '5mb' }));

const ALLOWED_RECEIPT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

const ALLOWED_PHOTO_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

function validateDataUrlAttachment(
  dataUrl: unknown,
  mime: unknown,
  allowedMimes: Set<string>,
  maxDecodedBytes: number,
  label: string,
): { ok: true; mime: string; dataUrl: string } | { ok: false; error: string } {
  const cleanUrl = typeof dataUrl === 'string' ? dataUrl.trim() : '';
  if (!cleanUrl) return { ok: true, mime: '', dataUrl: '' };

  const match = cleanUrl.match(/^data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    return { ok: false, error: `Invalid ${label} format. Please upload a valid image or PDF file.` };
  }
  const detectedMime = match[1].toLowerCase();
  const declaredMime = typeof mime === 'string' && mime.trim() ? mime.trim().toLowerCase() : detectedMime;
  if (detectedMime !== declaredMime || !allowedMimes.has(detectedMime)) {
    return { ok: false, error: `Unsupported ${label} file type (${detectedMime}).` };
  }
  const decodedSize = Math.floor((match[2].length * 3) / 4);
  if (decodedSize > maxDecodedBytes) {
    return {
      ok: false,
      error: `${label} exceeds the ${Math.round(maxDecodedBytes / (1024 * 1024))}MB size limit.`,
    };
  }
  return { ok: true, mime: detectedMime, dataUrl: cleanUrl };
}

function sanitizeUser<T extends { passwordHash?: string | null }>(u: T): Omit<T, 'passwordHash'> {
  const { passwordHash: _omitted, ...safe } = u;
  return safe;
}

async function getOrSyncUser(req: AuthRequest) {
  const uid = req.user!.uid;
  const email = (req.user!.email ?? `${uid}@user.local`).trim();
  const normalizedEmail = email.toLowerCase();
  const displayName = (req.user!.name ?? email.split('@')[0]).trim();

  const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
  if (existing.length > 0) {
    const updated = await db
      .update(users)
      .set({ email, displayName, lastLoginAt: new Date() })
      .where(eq(users.uid, uid))
      .returning();
    return updated[0];
  }

  // Match pre-invited staff/Loan Officer profile by email before creating a new user row
  const preInvited = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${normalizedEmail}`)
    .limit(1);

  if (preInvited.length > 0) {
    const bound = await db
      .update(users)
      .set({ uid, email, displayName, lastLoginAt: new Date() })
      .where(eq(users.id, preInvited[0].id))
      .returning();

    await db.insert(loginHistory).values({
      userId: bound[0].id,
      email,
      eventType: `SIGN_IN_${bound[0].status}`,
      ipAddress: req.ip ?? '127.0.0.1',
    });

    return bound[0];
  }

  // External self-registrants start as Prospective Owner; ROOT_MANDATE is managed via username/password account.
  const inserted = await db
    .insert(users)
    .values({
      uid,
      email,
      displayName,
      role: 'Prospective Owner',
      companyId: null,
      branchId: null,
      status: 'ACTIVE',
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: { email, displayName, lastLoginAt: new Date() },
    })
    .returning();

  await db.insert(loginHistory).values({
    userId: inserted[0].id,
    email,
    eventType: 'GOOGLE_SIGN_IN',
    ipAddress: req.ip ?? '127.0.0.1',
  });

  return inserted[0];
}

function resolveCompanyScope(
  user: typeof users.$inferSelect,
  requestedCompanyId?: string | number | null,
): { allowed: boolean; companyId: number | null; error?: string } {
  if (isPlatformAdminRole(user.role)) {
    if (
      requestedCompanyId === undefined ||
      requestedCompanyId === null ||
      requestedCompanyId === '' ||
      requestedCompanyId === 'ALL'
    ) {
      return { allowed: true, companyId: null };
    }
    const parsed = Number(requestedCompanyId);
    return Number.isFinite(parsed)
      ? { allowed: true, companyId: parsed }
      : { allowed: false, companyId: null, error: 'Invalid company filter.' };
  }

  if (!user.companyId) {
    return { allowed: false, companyId: null, error: 'User is not assigned to a company.' };
  }
  if (
    requestedCompanyId !== undefined &&
    requestedCompanyId !== null &&
    requestedCompanyId !== '' &&
    requestedCompanyId !== 'ALL' &&
    Number(requestedCompanyId) !== user.companyId
  ) {
    return {
      allowed: false,
      companyId: user.companyId,
      error: 'Cross-company access denied by backend isolation policy.',
    };
  }
  return { allowed: true, companyId: user.companyId };
}

function assertWriteRole(user: typeof users.$inferSelect): string | null {
  if (user.status === 'PENDING_APPROVAL') {
    return 'Account access is awaiting approval from root_mandate.';
  }
  if (user.status !== 'ACTIVE') return 'User account is suspended.';
  if (user.role === 'Prospective Owner') {
    return 'Please register your company first to activate operational access.';
  }
  if (user.role === 'Auditor' || user.role === 'Report Officer') {
    return `${user.role} access is read-only and cannot modify operational records.`;
  }
  return null;
}

async function enforceTransactionDate(params: {
  user: typeof users.$inferSelect;
  companyId: number | null;
  branchId: number | null;
  entityType: string;
  body: Record<string, unknown>;
  legacyDateField?: string;
  res: express.Response;
}): Promise<ResolvedTransactionDateSuccess | null> {
  const { user, companyId, branchId, entityType, body, legacyDateField, res } = params;
  const requestedRaw =
    (typeof body.transactionDate === 'string' ? body.transactionDate : undefined) ??
    (legacyDateField && typeof body[legacyDateField] === 'string'
      ? (body[legacyDateField] as string)
      : undefined);
  const backdateReason =
    (typeof body.backdateReason === 'string' ? body.backdateReason : undefined) ??
    (typeof body.dateChangeReason === 'string' ? body.dateChangeReason : undefined);

  const resolved = resolveFinancialTransactionDate({
    serverNow: new Date(),
    userRole: user.role,
    requestedDate: requestedRaw,
    backdateReason,
    isOfflineOutbox: Boolean(body.isOfflineOutbox),
    deviceCreatedAt:
      typeof body.deviceCreatedAt === 'string' ? body.deviceCreatedAt : undefined,
    offlineBusinessDate:
      typeof body.offlineBusinessDate === 'string' ? body.offlineBusinessDate : undefined,
  });

  if (!resolved.ok) {
    if (resolved.auditFlag) {
      try {
        await db.insert(auditLogs).values({
          companyId,
          branchId,
          userId: user.id,
          actorEmail: user.username || user.email,
          action: resolved.auditFlag,
          entityType,
          recordId: resolved.requestedDate || resolved.eatToday,
          afterValue: JSON.stringify({
            role: user.role,
            requestedDate: resolved.requestedDate,
            eatToday: resolved.eatToday,
            reason: backdateReason ?? '',
            error: resolved.error,
            clockFlag: resolved.clockFlag?.reason ?? null,
          }),
        });
      } catch (auditErr) {
        console.error('Failed to log rejected date attempt:', auditErr);
      }
    }
    res.status(resolved.status).json({
      error: resolved.error,
      code: resolved.auditFlag ?? 'INVALID_TRANSACTION_DATE',
      eatToday: resolved.eatToday,
    });
    return null;
  }

  if (resolved.clockFlag) {
    try {
      await db.insert(auditLogs).values({
        companyId,
        branchId,
        userId: user.id,
        actorEmail: user.username || user.email,
        action: 'CLOCK_SKEW_FLAGGED',
        entityType,
        recordId: resolved.businessDate,
        afterValue: JSON.stringify({
          role: user.role,
          isFuture: resolved.clockFlag.isFuture,
          skewMinutes: resolved.clockFlag.skewMinutes,
          reason: resolved.clockFlag.reason,
          deviceCreatedAt: resolved.deviceCreatedAt?.toISOString() ?? null,
          serverReceivedAt: resolved.serverReceivedAt.toISOString(),
          effectiveBusinessDate: resolved.businessDate,
          isOfflineOutbox: Boolean(body.isOfflineOutbox),
        }),
      });
    } catch (auditErr) {
      console.error('Failed to log clock skew flag:', auditErr);
    }
  }

  return resolved;
}

async function recordBackdateAuditIfNeeded(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  params: {
    dateCtx: ResolvedTransactionDateSuccess;
    user: typeof users.$inferSelect;
    companyId: number | null;
    branchId: number | null;
    entityType: string;
    recordId: string;
  },
) {
  const { dateCtx, user, companyId, branchId, entityType, recordId } = params;
  if (!dateCtx.isBackdated || !dateCtx.backdateAudit) return;
  await tx.insert(auditLogs).values({
    companyId,
    branchId,
    userId: user.id,
    actorEmail: user.username || user.email,
    action: 'TRANSACTION_BACKDATED',
    entityType,
    recordId,
    beforeValue: JSON.stringify({ businessDate: dateCtx.backdateAudit.oldDate }),
    afterValue: JSON.stringify({
      oldDate: dateCtx.backdateAudit.oldDate,
      newDate: dateCtx.backdateAudit.newDate,
      user: user.displayName || user.username || user.email,
      actorEmail: user.email,
      role: user.role,
      reason: dateCtx.backdateAudit.reason,
      changedAt: dateCtx.backdateAudit.changedAt,
      submittedAt: dateCtx.occurredAt.toISOString(),
      isBackdated: true,
    }),
  });
}

async function assertSensitiveAction(
  user: typeof users.$inferSelect,
  action: CriticalActionType,
  res: express.Response,
  recordId = 'CONTROL',
  moduleId?: string,
): Promise<boolean> {
  const check = canPerformSensitiveAction(user, action, moduleId);
  if (check.allowed) return true;

  try {
    await db.insert(auditLogs).values({
      companyId: user.companyId,
      branchId: user.branchId,
      userId: user.id,
      actorEmail: user.email,
      action: `BLOCKED_${action}`,
      entityType: 'SECURITY_POLICY',
      recordId,
      afterValue: JSON.stringify({ role: user.role, status: user.status, moduleId, reason: check.reason }),
    });
  } catch (e) {
    console.error('Failed to record blocked action audit log:', e);
  }

  res.status(403).json({ error: check.reason });
  return false;
}

async function assertMidAdminCrud(
  user: typeof users.$inferSelect,
  moduleId: string,
  action: CrudAction,
  res: express.Response,
): Promise<boolean> {
  if (hasMidAdminPermission(user, moduleId, action)) return true;
  const reason = `Mid Admin requires explicit ${action} permission on "${moduleId}" granted by Company Admin, Superadmin, or root_mandate.`;
  try {
    await db.insert(auditLogs).values({
      companyId: user.companyId,
      branchId: user.branchId,
      userId: user.id,
      actorEmail: user.email,
      action: `BLOCKED_MID_ADMIN_${action}`,
      entityType: 'SECURITY_POLICY',
      recordId: moduleId,
      afterValue: JSON.stringify({ role: user.role, moduleId, action }),
    });
  } catch (e) {
    console.error('Failed to log blocked Mid Admin CRUD action:', e);
  }
  res.status(403).json({ error: reason });
  return false;
}

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Username or email + password login (used by ROOT_MANDATE and credential-enabled staff)
app.post('/api/auth/login', async (req, res) => {
  try {
    const rawId = typeof req.body?.identifier === 'string'
      ? req.body.identifier.trim()
      : typeof req.body?.email === 'string'
        ? req.body.email.trim()
        : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawId || !password) {
      res.status(400).json({ error: 'Username/email and password are required.' });
      return;
    }

    const lowered = rawId.toLowerCase();
    const matched = await db
      .select()
      .from(users)
      .where(
        or(
          sql`lower(${users.username}) = ${lowered}`,
          sql`lower(${users.email}) = ${lowered}`,
        ),
      )
      .limit(1);

    const account = matched[0];
    if (!account || !account.passwordHash || !verifyPassword(password, account.passwordHash)) {
      await db.insert(loginHistory).values({
        userId: account?.id ?? null,
        email: rawId,
        eventType: 'PASSWORD_LOGIN_FAILED',
        ipAddress: req.ip ?? '127.0.0.1',
      });
      res.status(401).json({ error: 'Invalid username/email or password.' });
      return;
    }

    // Build pending subscription verification response (only after password verified!)
    if (!isPlatformAdminRole(account.role) && account.companyId) {
      const [comp] = await db
        .select()
        .from(companies)
        .where(eq(companies.id, account.companyId))
        .limit(1);

      const isPendingCompany =
        comp &&
        comp.status !== 'DELETED' &&
        comp.status !== 'SUSPENDED' &&
        account.status !== 'SUSPENDED' &&
        (account.status === 'PENDING_APPROVAL' ||
          comp.status === 'PENDING_APPROVAL' ||
          comp.subscriptionStatus === 'PENDING_PAYMENT');

      if (isPendingCompany && comp) {
        const pendingSubscription = await buildPendingSubscriptionPayload(account, comp);
        res.status(403).json({
          code: 'PENDING_COMPANY_VERIFICATION',
          error: `${comp.companyName} is awaiting payment verification and activation by ROOT_MANDATE.`,
          pendingSubscription,
        });
        return;
      }

      if (account.status !== 'ACTIVE') {
        res.status(403).json({
          error:
            account.status === 'PENDING_APPROVAL'
              ? 'Your account is awaiting approval and activation by ROOT_MANDATE.'
              : 'Your account has been suspended.',
        });
        return;
      }

      if (comp && comp.status !== 'ACTIVE') {
        res.status(403).json({
          error: `${comp.companyName} is currently ${comp.status.toLowerCase()}. Please contact ROOT_MANDATE.`,
        });
        return;
      }
    } else if (account.status !== 'ACTIVE') {
      res.status(403).json({
        error:
          account.status === 'PENDING_APPROVAL'
            ? 'Your account is awaiting approval and activation by ROOT_MANDATE.'
            : 'Your account has been suspended.',
      });
      return;
    }

    const [updated] = await db
      .update(users)
      .set({ lastLoginAt: new Date() })
      .where(eq(users.id, account.id))
      .returning();

    await db.insert(loginHistory).values({
      userId: updated.id,
      email: updated.username || updated.email,
      eventType: 'PASSWORD_LOGIN_SUCCESS',
      ipAddress: req.ip ?? '127.0.0.1',
    });

    const token = signSessionToken({
      uid: updated.uid,
      username: updated.username || '',
      email: updated.email,
      name: updated.displayName || updated.username || updated.email,
    });

    res.json({ token, user: sanitizeUser(updated) });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Failed to sign in.' });
  }
});

app.post('/api/auth/logout', (_req, res) => {
  res.json({ ok: true });
});

function isValidHexColor(color: unknown): string {
  const s = typeof color === 'string' ? color.trim() : '';
  return /^#[0-9A-Fa-f]{6}$/.test(s) ? s.toUpperCase() : '#0F2D59';
}

function addDaysIso(baseDateIso: string, days: number): string {
  const d = new Date(`${baseDateIso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return baseDateIso;
  d.setUTCDate(d.getUTCDate() + Math.max(1, Math.round(days)));
  return d.toISOString().slice(0, 10);
}

function validateReceiptAttachment(
  receiptName: unknown,
  receiptMime: unknown,
  receiptDataUrl: unknown,
): { ok: true; name: string; mime: string; dataUrl: string } | { ok: false; error: string } {
  const dataUrl = typeof receiptDataUrl === 'string' ? receiptDataUrl.trim() : '';
  if (!dataUrl) {
    return { ok: true, name: '', mime: '', dataUrl: '' };
  }
  const match = dataUrl.match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    return { ok: false, error: 'Payment receipt must be a valid image or PDF file.' };
  }
  const detectedMime = match[1].toLowerCase();
  const allowedMimes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/pdf'];
  if (!allowedMimes.includes(detectedMime)) {
    return { ok: false, error: 'Allowed receipt formats: PNG, JPG, WEBP, or PDF.' };
  }
  if (dataUrl.length > 2_900_000) {
    return { ok: false, error: 'Payment receipt file must be 2MB or smaller.' };
  }
  return {
    ok: true,
    name: String(receiptName || 'payment-receipt').trim().slice(0, 160),
    mime: typeof receiptMime === 'string' && receiptMime.trim() ? receiptMime.trim() : detectedMime,
    dataUrl,
  };
}

async function buildPendingSubscriptionPayload(
  account: { id: number; displayName: string; username: string | null; email: string; companyId: number | null },
  comp: {
    id: number;
    companyName: string;
    companyCode: string;
    currency: string;
    subscriptionPeriodLabel: string;
    subscriptionAmount: string;
    subscriptionTransactionId: string;
    subscriptionReceiptName: string;
    status: string;
  },
) {
  const [payment] = await db
    .select({
      providerName: paymentSettings.providerName,
      accountName: paymentSettings.accountName,
      accountNumber: paymentSettings.accountNumber,
      instructions: paymentSettings.instructions,
    })
    .from(paymentSettings)
    .orderBy(desc(paymentSettings.id))
    .limit(1);

  const pendingToken = signPendingSubscriptionToken({
    userId: account.id,
    companyId: comp.id,
    email: account.email,
  });

  return {
    pendingToken,
    companyId: comp.id,
    companyName: comp.companyName,
    companyCode: comp.companyCode,
    currency: comp.currency || 'TZS',
    planTier: comp.subscriptionPeriodLabel || 'Subscription Plan',
    planAmount: comp.subscriptionAmount || '0',
    transactionId: comp.subscriptionTransactionId || '',
    receiptName: comp.subscriptionReceiptName || '',
    approvalStatus: comp.status || 'PENDING_APPROVAL',
    userName: account.displayName || account.username || account.email,
    username: account.username || '',
    email: account.email,
    paymentSettings: payment ?? null,
  };
}

// Scoped token endpoint: allows a pending company admin to update payment ref / receipt while awaiting approval
app.post('/api/public/pending-subscription/update-payment', async (req, res) => {
  try {
    const authHeader = req.headers.authorization || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const bodyToken = typeof req.body?.pendingToken === 'string' ? req.body.pendingToken.trim() : '';
    const rawToken = bearerToken || bodyToken;
    const tokenPayload = verifyPendingSubscriptionToken(rawToken);
    if (!tokenPayload) {
      res.status(401).json({ error: 'Verification session expired. Please sign in again to update your payment reference.' });
      return;
    }

    const cleanTxId = String(req.body?.transactionId || '').trim().slice(0, 120);
    if (!cleanTxId) {
      res.status(400).json({ error: 'Payment Transaction ID / Receipt # is required.' });
      return;
    }

    const receiptCheck = validateReceiptAttachment(
      req.body?.receiptName,
      req.body?.receiptMime,
      req.body?.receiptDataUrl,
    );
    if (!receiptCheck.ok) {
      res.status(400).json({ error: receiptCheck.error });
      return;
    }

    const [account] = await db
      .select()
      .from(users)
      .where(and(eq(users.id, tokenPayload.userId), eq(users.companyId, tokenPayload.companyId)))
      .limit(1);
    if (!account || account.status === 'SUSPENDED') {
      res.status(403).json({ error: 'Account is not permitted to update this subscription.' });
      return;
    }

    const [comp] = await db
      .select()
      .from(companies)
      .where(eq(companies.id, tokenPayload.companyId))
      .limit(1);
    if (
      !comp ||
      comp.status === 'DELETED' ||
      comp.status === 'SUSPENDED' ||
      (comp.status !== 'PENDING_APPROVAL' && comp.subscriptionStatus !== 'PENDING_PAYMENT')
    ) {
      res.status(400).json({ error: 'This company is no longer pending payment verification.' });
      return;
    }

    const updateFields: Record<string, unknown> = {
      subscriptionTransactionId: cleanTxId,
      subscriptionStatus: 'PENDING_PAYMENT',
    };
    if (receiptCheck.dataUrl) {
      updateFields.subscriptionReceiptName = receiptCheck.name;
      updateFields.subscriptionReceiptMime = receiptCheck.mime;
      updateFields.subscriptionReceiptDataUrl = receiptCheck.dataUrl;
    }

    const [updatedComp] = await db
      .update(companies)
      .set(updateFields)
      .where(eq(companies.id, comp.id))
      .returning();

    await db.insert(auditLogs).values({
      companyId: comp.id,
      branchId: account.branchId ?? null,
      userId: account.id,
      actorEmail: account.email,
      action: 'SUBSCRIPTION_PAYMENT_REF_UPDATED',
      entityType: 'COMPANY',
      recordId: comp.companyCode,
      beforeValue: JSON.stringify({ transactionId: comp.subscriptionTransactionId }),
      afterValue: JSON.stringify({
        transactionId: cleanTxId,
        receiptUpdated: Boolean(receiptCheck.dataUrl),
      }),
    });

    const pendingSubscription = await buildPendingSubscriptionPayload(account, updatedComp);
    res.json({
      message: 'Payment reference updated successfully. Your company remains queued for verification.',
      pendingSubscription,
    });
  } catch (error) {
    console.error('Update pending payment ref error:', error);
    res.status(500).json({ error: 'Failed to update payment reference.' });
  }
});

// Public endpoint: active subscription periods & payment account instructions for external registration
app.get('/api/public/subscriptions', async (_req, res) => {
  try {
    const plans = await db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.isActive, true))
      .orderBy(subscriptionPlans.durationDays, subscriptionPlans.id);
    const [payment] = await db
      .select({
        id: paymentSettings.id,
        providerName: paymentSettings.providerName,
        accountName: paymentSettings.accountName,
        accountNumber: paymentSettings.accountNumber,
        instructions: paymentSettings.instructions,
      })
      .from(paymentSettings)
      .orderBy(desc(paymentSettings.id))
      .limit(1);
    res.json({ plans, paymentSettings: payment ?? null });
  } catch (error) {
    console.error('Public subscriptions error:', error);
    res.status(500).json({ error: 'Failed to load subscription plans.' });
  }
});

// Public endpoint: register a new lending company with subscription payment proof (awaits root_mandate activation)
app.post('/api/public/register-company', async (req, res) => {
  try {
    const {
      adminName,
      username,
      email,
      password,
      companyCode,
      companyName,
      currency,
      branchName,
      location,
      phone,
      openingFloat,
      subscriptionPlanId,
      transactionId,
      receiptName,
      receiptMime,
      receiptDataUrl,
    } = req.body ?? {};

    const cleanAdminName = String(adminName || '').trim();
    const cleanEmail = String(email || '').trim().toLowerCase();
    const rawUsername = typeof username === 'string' ? username.trim().toLowerCase() : '';
    const cleanUsername = rawUsername || cleanEmail;
    const rawPassword = typeof password === 'string' ? password : '';
    const cleanName = String(companyName || '').trim();
    const cleanCode = String(companyCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    const cleanLocation = String(location || '').trim();
    const cleanTxId = String(transactionId || '').trim();

    if (!cleanAdminName || !cleanEmail.includes('@')) {
      res.status(400).json({ error: 'Admin full name and valid email address are required.' });
      return;
    }
    if (rawUsername && (rawUsername.length < 3 || rawUsername.length > 40 || !/^[a-z0-9._-]+$/.test(rawUsername))) {
      res.status(400).json({
        error: 'Username must be 3–40 characters using only letters, numbers, dots, underscores, or hyphens.',
      });
      return;
    }
    if (rawPassword.length < 6) {
      res.status(400).json({ error: 'Admin password must be at least 6 characters.' });
      return;
    }
    if (cleanCode.length < 2 || !cleanName || !cleanLocation) {
      res.status(400).json({ error: 'Company name, code (min 2 chars), and city/location are required.' });
      return;
    }
    if (!subscriptionPlanId) {
      res.status(400).json({ error: 'Please select a subscription period.' });
      return;
    }
    if (!cleanTxId) {
      res.status(400).json({ error: 'Please enter the payment Transaction ID.' });
      return;
    }

    const receiptCheck = validateReceiptAttachment(receiptName, receiptMime, receiptDataUrl);
    if (!receiptCheck.ok) {
      res.status(400).json({ error: receiptCheck.error });
      return;
    }
    if (!receiptCheck.dataUrl) {
      res.status(400).json({ error: 'Please upload your payment receipt (image or PDF).' });
      return;
    }

    const [plan] = await db
      .select()
      .from(subscriptionPlans)
      .where(and(eq(subscriptionPlans.id, Number(subscriptionPlanId)), eq(subscriptionPlans.isActive, true)))
      .limit(1);
    if (!plan) {
      res.status(400).json({ error: 'Selected subscription plan is no longer available.' });
      return;
    }

    const existingCompany = await db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.companyCode, cleanCode))
      .limit(1);
    if (existingCompany.length > 0) {
      res.status(409).json({ error: `Company code ${cleanCode} is already registered.` });
      return;
    }

    const existingUser = await db
      .select({ id: users.id, email: users.email, username: users.username })
      .from(users)
      .where(
        or(
          sql`lower(${users.email}) = ${cleanEmail}`,
          sql`lower(${users.username}) = ${cleanUsername}`,
        ),
      )
      .limit(1);
    if (existingUser.length > 0) {
      const dupUsername = existingUser[0].username?.toLowerCase() === cleanUsername && rawUsername;
      res.status(409).json({
        error: dupUsername
          ? `Username "${rawUsername}" is already taken. Please choose another username.`
          : 'An account with this email address already exists.',
      });
      return;
    }

    const cleanCurrency = String(currency || 'TZS').trim().toUpperCase();
    const hqCode = `${cleanCode}-HQ`;
    const hqName = String(branchName || `${cleanName} HQ`).trim();
    const initialFloat = Math.max(0, roundMoney(Number(openingFloat ?? 0)));
    const hashed = hashPassword(rawPassword);
    const ownerUid = `owner_${cleanCode.toLowerCase()}_${Date.now()}`;

    const result = await db.transaction(async (tx) => {
      const [company] = await tx
        .insert(companies)
        .values({
          companyCode: cleanCode,
          companyName: cleanName,
          currency: cleanCurrency,
          address: cleanLocation,
          phone: String(phone || '').trim(),
          email: cleanEmail,
          ownerUid,
          ownerEmail: cleanEmail,
          themeColor: '#0F2D59',
          subscriptionPlanId: plan.id,
          subscriptionPeriodLabel: `${plan.planName} (${plan.durationDays} days)`,
          subscriptionAmount: plan.price,
          subscriptionTransactionId: cleanTxId,
          subscriptionReceiptName: receiptCheck.name,
          subscriptionReceiptMime: receiptCheck.mime,
          subscriptionReceiptDataUrl: receiptCheck.dataUrl,
          subscriptionStartsAt: '',
          subscriptionEndsAt: '',
          subscriptionStatus: 'PENDING_PAYMENT',
          status: 'PENDING_APPROVAL',
        })
        .returning();

      const [hqBranch] = await tx
        .insert(branches)
        .values({
          companyId: company.id,
          branchCode: hqCode,
          branchName: hqName,
          location: cleanLocation,
          phone: String(phone || '').trim(),
          managerName: cleanAdminName,
          status: 'ACTIVE',
        })
        .returning();

      await tx.insert(cashAccounts).values([
        {
          companyId: company.id,
          branchId: hqBranch.id,
          accountCode: `1010-${hqCode}`,
          accountName: `${hqName} Vault Cash`,
          accountType: 'VAULT_CASH',
          currency: cleanCurrency,
          balance: initialFloat.toFixed(2),
        },
        {
          companyId: company.id,
          branchId: hqBranch.id,
          accountCode: `1020-${hqCode}-BANK`,
          accountName: `${hqName} Bank Account`,
          accountType: 'BANK_ACCOUNT',
          currency: cleanCurrency,
          balance: initialFloat.toFixed(2),
        },
      ]);

      await tx.insert(loanProducts).values({
        companyId: company.id,
        productCode: `${cleanCode}-STD12`,
        productName: 'Standard Business Loan (12M)',
        interestMethod: 'FLAT',
        interestRate: '30.00',
        defaultTerm: 12,
        repaymentFrequency: 'MONTHLY',
        gracePeriodDays: 0,
        processingFeeRate: '0.00',
        lateFeeRate: '0.00',
        earlySettlementPenaltyRate: '0.00',
        status: 'ACTIVE',
      });

      await tx.insert(systemSettings).values({
        companyId: company.id,
        customerIdPrefix: `${cleanCode}-C`,
        loanIdPrefix: `${cleanCode}-LN`,
        receiptPrefix: `${cleanCode}-RCP`,
        defaultInterestMethod: 'FLAT',
        allowOverpayment: false,
        inactivityTimeoutMinutes: 30,
      });

      const [ownerUser] = await tx
        .insert(users)
        .values({
          uid: ownerUid,
          username: cleanUsername,
          email: cleanEmail,
          passwordHash: hashed,
          displayName: cleanAdminName,
          companyId: company.id,
          branchId: hqBranch.id,
          role: 'Company Admin',
          status: 'PENDING_APPROVAL',
        })
        .returning();

      await tx.insert(employees).values({
        companyId: company.id,
        branchId: hqBranch.id,
        employeeCode: `${cleanCode}-EMP-001`,
        fullName: cleanAdminName,
        email: cleanEmail,
        phone: String(phone || '').trim(),
        jobTitle: 'Company Admin (Owner)',
        role: 'Company Admin',
        status: 'PENDING_APPROVAL',
        hiredDate: getEatTodayIso(),
      });

      await tx.insert(auditLogs).values({
        companyId: company.id,
        branchId: hqBranch.id,
        userId: ownerUser.id,
        actorEmail: cleanEmail,
        action: 'COMPANY_REGISTRATION_SUBMITTED',
        entityType: 'COMPANY',
        recordId: cleanCode,
        afterValue: JSON.stringify({
          companyName: cleanName,
          plan: plan.planName,
          durationDays: plan.durationDays,
          transactionId: cleanTxId,
          status: 'PENDING_APPROVAL',
        }),
      });

      return { companyCode: company.companyCode, companyName: company.companyName, status: company.status };
    });

    res.status(201).json({
      message:
        'Company registration submitted! ROOT_MANDATE will verify your payment receipt and Transaction ID, then activate your company so you can sign in.',
      ...result,
    });
  } catch (error) {
    console.error('Public register company error:', error);
    res.status(500).json({ error: 'Failed to submit company registration.' });
  }
});

// My Profile: update current user's password (and optional display name)
app.post('/api/profile/password', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const { currentPassword, newPassword, displayName } = req.body ?? {};
    const nextPass = typeof newPassword === 'string' ? newPassword : '';

    if (nextPass.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }

    if (user.passwordHash) {
      if (typeof currentPassword !== 'string' || !currentPassword) {
        res.status(400).json({ error: 'Current password is required.' });
        return;
      }
      if (!verifyPassword(currentPassword, user.passwordHash)) {
        res.status(401).json({ error: 'Current password is incorrect.' });
        return;
      }
    }

    const nextHash = hashPassword(nextPass);
    const nextName =
      typeof displayName === 'string' && displayName.trim() ? displayName.trim() : user.displayName;

    const [updated] = await db
      .update(users)
      .set({
        passwordHash: nextHash,
        displayName: nextName,
      })
      .where(eq(users.id, user.id))
      .returning();

    await db.insert(auditLogs).values({
      companyId: user.companyId,
      branchId: user.branchId,
      userId: user.id,
      actorEmail: user.username || user.email,
      action: 'PROFILE_PASSWORD_UPDATED',
      entityType: 'USER',
      recordId: user.username || user.email,
      afterValue: JSON.stringify({ updatedAt: new Date().toISOString() }),
    });

    res.json({ user: sanitizeUser(updated), message: 'Password updated successfully.' });
  } catch (error) {
    console.error('Update password error:', error);
    res.status(500).json({ error: 'Failed to update password.' });
  }
});

// Subscription Plans & Payment Account Management (root_mandate / Superadmin)
app.get('/api/subscriptions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const plans = isPlatformAdminRole(user.role)
      ? await db.select().from(subscriptionPlans).orderBy(subscriptionPlans.durationDays, subscriptionPlans.id)
      : await db
          .select()
          .from(subscriptionPlans)
          .where(eq(subscriptionPlans.isActive, true))
          .orderBy(subscriptionPlans.durationDays, subscriptionPlans.id);
    const [payment] = await db
      .select()
      .from(paymentSettings)
      .orderBy(desc(paymentSettings.id))
      .limit(1);
    res.json({ plans, paymentSettings: payment ?? null });
  } catch (error) {
    console.error('Get subscriptions error:', error);
    res.status(500).json({ error: 'Failed to load subscription configuration.' });
  }
});

app.post('/api/subscriptions/plans', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    if (!isPlatformAdminRole(user.role)) {
      res.status(403).json({ error: 'Only root_mandate or Superadmin can manage subscription periods.' });
      return;
    }
    const { planName, durationDays, price, currency, description, isActive } = req.body ?? {};
    if (!String(planName || '').trim() || Number(durationDays) < 1) {
      res.status(400).json({ error: 'Plan name and duration (days >= 1) are required.' });
      return;
    }
    const [created] = await db
      .insert(subscriptionPlans)
      .values({
        planName: String(planName).trim(),
        durationDays: Math.max(1, Math.round(Number(durationDays))),
        price: Math.max(0, roundMoney(Number(price ?? 0))).toFixed(2),
        currency: String(currency || 'TZS').trim().toUpperCase(),
        description: String(description || '').trim(),
        isActive: isActive !== false,
      })
      .returning();

    await db.insert(auditLogs).values({
      userId: user.id,
      actorEmail: user.username || user.email,
      action: 'SUBSCRIPTION_PLAN_CREATED',
      entityType: 'SUBSCRIPTION_PLAN',
      recordId: String(created.id),
      afterValue: JSON.stringify(created),
    });

    res.status(201).json({ plan: created });
  } catch (error) {
    console.error('Create subscription plan error:', error);
    res.status(500).json({ error: 'Failed to create subscription plan.' });
  }
});

app.patch('/api/subscriptions/plans/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    if (!isPlatformAdminRole(user.role)) {
      res.status(403).json({ error: 'Only root_mandate or Superadmin can update subscription periods.' });
      return;
    }
    const id = Number(req.params.id);
    const [existing] = await db.select().from(subscriptionPlans).where(eq(subscriptionPlans.id, id));
    if (!existing) {
      res.status(404).json({ error: 'Subscription plan not found.' });
      return;
    }
    const { planName, durationDays, price, currency, description, isActive } = req.body ?? {};
    const [updated] = await db
      .update(subscriptionPlans)
      .set({
        planName: planName !== undefined ? String(planName).trim() || existing.planName : existing.planName,
        durationDays:
          durationDays !== undefined
            ? Math.max(1, Math.round(Number(durationDays)))
            : existing.durationDays,
        price:
          price !== undefined
            ? Math.max(0, roundMoney(Number(price))).toFixed(2)
            : existing.price,
        currency: currency !== undefined ? String(currency).trim().toUpperCase() || existing.currency : existing.currency,
        description: description !== undefined ? String(description).trim() : existing.description,
        isActive: isActive !== undefined ? Boolean(isActive) : existing.isActive,
      })
      .where(eq(subscriptionPlans.id, id))
      .returning();

    res.json({ plan: updated });
  } catch (error) {
    console.error('Update subscription plan error:', error);
    res.status(500).json({ error: 'Failed to update subscription plan.' });
  }
});

app.delete('/api/subscriptions/plans/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    if (!isPlatformAdminRole(user.role)) {
      res.status(403).json({ error: 'Only root_mandate or Superadmin can delete subscription periods.' });
      return;
    }
    const id = Number(req.params.id);
    await db.delete(subscriptionPlans).where(eq(subscriptionPlans.id, id));
    res.json({ deletedId: id });
  } catch (error) {
    console.error('Delete subscription plan error:', error);
    res.status(500).json({ error: 'Failed to delete subscription plan.' });
  }
});

app.put('/api/subscriptions/payment-settings', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    if (!isPlatformAdminRole(user.role)) {
      res.status(403).json({ error: 'Only root_mandate or Superadmin can update payment account details.' });
      return;
    }
    const { providerName, accountName, accountNumber, instructions } = req.body ?? {};
    if (!String(accountNumber || '').trim()) {
      res.status(400).json({ error: 'Payment account number is required.' });
      return;
    }
    const [existing] = await db
      .select()
      .from(paymentSettings)
      .orderBy(desc(paymentSettings.id))
      .limit(1);

    const updated = existing
      ? (
          await db
            .update(paymentSettings)
            .set({
              providerName: String(providerName || existing.providerName).trim(),
              accountName: String(accountName || existing.accountName).trim(),
              accountNumber: String(accountNumber).trim(),
              instructions: String(instructions ?? existing.instructions).trim(),
              updatedBy: user.username || user.email,
              updatedAt: new Date(),
            })
            .where(eq(paymentSettings.id, existing.id))
            .returning()
        )[0]
      : (
          await db
            .insert(paymentSettings)
            .values({
              providerName: String(providerName || 'Bank / Mobile Money').trim(),
              accountName: String(accountName || 'Meridian Ledger Platform').trim(),
              accountNumber: String(accountNumber).trim(),
              instructions: String(instructions || '').trim(),
              updatedBy: user.username || user.email,
            })
            .returning()
        )[0];

    await db.insert(auditLogs).values({
      userId: user.id,
      actorEmail: user.username || user.email,
      action: 'PAYMENT_ACCOUNT_UPDATED',
      entityType: 'PAYMENT_SETTINGS',
      recordId: String(updated.id),
      afterValue: JSON.stringify({
        providerName: updated.providerName,
        accountName: updated.accountName,
        accountNumber: updated.accountNumber,
      }),
    });

    res.json({ paymentSettings: updated });
  } catch (error) {
    console.error('Update payment settings error:', error);
    res.status(500).json({ error: 'Failed to update payment account details.' });
  }
});

// Bootstrap user, companies, branches, settings
app.get('/api/bootstrap', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    await ensureWorkspaceSeeded(user.uid, user.email);

    const allCompanies = (await db.select().from(companies).orderBy(companies.id)).filter(
      (c) => c.status !== 'DELETED',
    );
    const visibleCompanies = isPlatformAdminRole(user.role)
      ? allCompanies
      : allCompanies.filter((c) => c.id === user.companyId);

    const activeCompanyIds = new Set(allCompanies.map((c) => c.id));
    const allBranches = (await db.select().from(branches).orderBy(branches.id)).filter(
      (b) => b.status !== 'DELETED' && activeCompanyIds.has(b.companyId),
    );
    const allowedBranchIdsForBoot = isBranchAdminRole(user.role)
      ? parseAssignedBranchIds(user.assignedBranchIds, user.branchId)
      : null;
    const visibleBranches = isPlatformAdminRole(user.role)
      ? allBranches
      : allowedBranchIdsForBoot && allowedBranchIdsForBoot.length > 0
        ? allBranches.filter(
            (b) => b.companyId === user.companyId && allowedBranchIdsForBoot.includes(b.id),
          )
        : allBranches.filter((b) => b.companyId === user.companyId);

    const settingsRows = user.companyId
      ? await db.select().from(systemSettings).where(eq(systemSettings.companyId, user.companyId)).limit(1)
      : await db.select().from(systemSettings).where(isNull(systemSettings.companyId)).limit(1);
    const fallbackSettings =
      settingsRows.length > 0
        ? settingsRows
        : await db.select().from(systemSettings).limit(1);

    const pendingUsers = isPlatformAdminRole(user.role)
      ? await db.select().from(users).where(eq(users.status, 'PENDING_APPROVAL')).orderBy(desc(users.id))
      : user.companyId
        ? await db
            .select()
            .from(users)
            .where(and(eq(users.companyId, user.companyId), eq(users.status, 'PENDING_APPROVAL')))
            .orderBy(desc(users.id))
        : [];

    res.json({
      user: sanitizeUser(user),
      companies: visibleCompanies,
      allCompaniesForIntercompany: isPlatformAdminRole(user.role) ? allCompanies : visibleCompanies,
      branches: visibleBranches,
      settings: fallbackSettings[0] ?? null,
      pendingUsers: pendingUsers.map(sanitizeUser),
    });
  } catch (error) {
    console.error('Bootstrap failed:', error);
    res.status(500).json({ error: 'Failed to load workspace bootstrap.' });
  }
});

// Scoped workspace snapshot
app.get('/api/workspace', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    if (user.status === 'PENDING_APPROVAL') {
      res.status(403).json({
        code: 'PENDING_ROOT_APPROVAL',
        error: 'Your Loan Officer account is awaiting approval from root_mandate before entering the system.',
      });
      return;
    }
    if (user.status !== 'ACTIVE') {
      res.status(403).json({
        code: 'ACCOUNT_SUSPENDED',
        error: 'Your account has been suspended by administration.',
      });
      return;
    }
    if (user.role === 'Prospective Owner' && !user.companyId) {
      res.status(403).json({
        code: 'NEEDS_COMPANY_REGISTRATION',
        error: 'Register your company to activate your Company Owner workspace.',
      });
      return;
    }

    const scope = resolveCompanyScope(user, req.query.companyId as string | undefined);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const branchParam = req.query.branchId ? Number(req.query.branchId) : null;
    const branchAdminAllowedIds = isBranchAdminRole(user.role)
      ? parseAssignedBranchIds(user.assignedBranchIds, user.branchId)
      : null;
    const effectiveBranchIds: number[] | null = isBranchAdminRole(user.role)
      ? branchParam && branchAdminAllowedIds?.includes(branchParam)
        ? [branchParam]
        : branchAdminAllowedIds && branchAdminAllowedIds.length > 0
          ? branchAdminAllowedIds
          : user.branchId
            ? [user.branchId]
            : null
      : user.role === 'Loan Officer' || user.role === 'Cashier'
        ? user.branchId
          ? [user.branchId]
          : branchParam
            ? [branchParam]
            : null
        : branchParam
          ? [branchParam]
          : null;

    const cid = scope.companyId;
    const allCompanyStatusRows = await db
      .select({ id: companies.id, status: companies.status })
      .from(companies);
    const activeCompanyIdSet = new Set(
      allCompanyStatusRows.filter((c) => c.status !== 'DELETED').map((c) => c.id),
    );
    const allBranchStatusRows = await db
      .select({ id: branches.id, companyId: branches.companyId, status: branches.status })
      .from(branches);
    const activeBranchIdSet = new Set(
      allBranchStatusRows
        .filter((b) => b.status !== 'DELETED' && activeCompanyIdSet.has(b.companyId))
        .map((b) => b.id),
    );

    const [
      customerRows,
      docRows,
      collateralRows,
      productRows,
      appRows,
      assessmentRows,
      approvalRows,
      loanRows,
      scheduleRows,
      disbRows,
      repayRows,
      accountRows,
      expenseRows,
      transferRows,
      jeRows,
      jlRows,
      collectionRows,
      empRows,
      deptRows,
      userRows,
      auditRows,
      advertisedRows,
      messageRows,
    ] = await Promise.all([
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(customers)
              .where(and(eq(customers.companyId, cid), inArray(customers.branchId, effectiveBranchIds)))
              .orderBy(desc(customers.id))
          : db.select().from(customers).where(eq(customers.companyId, cid)).orderBy(desc(customers.id))
        : db.select().from(customers).orderBy(desc(customers.id)),
      cid
        ? db.select().from(customerDocuments).where(eq(customerDocuments.companyId, cid))
        : db.select().from(customerDocuments),
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(collaterals)
              .where(and(eq(collaterals.companyId, cid), inArray(collaterals.branchId, effectiveBranchIds)))
              .orderBy(desc(collaterals.id))
          : db.select().from(collaterals).where(eq(collaterals.companyId, cid)).orderBy(desc(collaterals.id))
        : db.select().from(collaterals).orderBy(desc(collaterals.id)),
      cid
        ? db.select().from(loanProducts).where(eq(loanProducts.companyId, cid)).orderBy(loanProducts.id)
        : db.select().from(loanProducts).orderBy(loanProducts.id),
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(loanApplications)
              .where(
                and(
                  eq(loanApplications.companyId, cid),
                  inArray(loanApplications.branchId, effectiveBranchIds),
                ),
              )
              .orderBy(desc(loanApplications.id))
          : db
              .select()
              .from(loanApplications)
              .where(eq(loanApplications.companyId, cid))
              .orderBy(desc(loanApplications.id))
        : db.select().from(loanApplications).orderBy(desc(loanApplications.id)),
      cid
        ? db.select().from(loanAssessments).where(eq(loanAssessments.companyId, cid)).orderBy(desc(loanAssessments.id))
        : db.select().from(loanAssessments).orderBy(desc(loanAssessments.id)),
      cid
        ? db.select().from(loanApprovals).where(eq(loanApprovals.companyId, cid)).orderBy(desc(loanApprovals.id))
        : db.select().from(loanApprovals).orderBy(desc(loanApprovals.id)),
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(loans)
              .where(and(eq(loans.companyId, cid), inArray(loans.branchId, effectiveBranchIds)))
              .orderBy(desc(loans.id))
          : db.select().from(loans).where(eq(loans.companyId, cid)).orderBy(desc(loans.id))
        : db.select().from(loans).orderBy(desc(loans.id)),
      cid
        ? db.select().from(loanSchedules).where(eq(loanSchedules.companyId, cid)).orderBy(loanSchedules.installmentNumber)
        : db.select().from(loanSchedules).orderBy(loanSchedules.installmentNumber),
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(disbursements)
              .where(and(eq(disbursements.companyId, cid), inArray(disbursements.branchId, effectiveBranchIds)))
              .orderBy(desc(disbursements.id))
          : db.select().from(disbursements).where(eq(disbursements.companyId, cid)).orderBy(desc(disbursements.id))
        : db.select().from(disbursements).orderBy(desc(disbursements.id)),
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(repayments)
              .where(and(eq(repayments.companyId, cid), inArray(repayments.branchId, effectiveBranchIds)))
              .orderBy(desc(repayments.id))
          : db.select().from(repayments).where(eq(repayments.companyId, cid)).orderBy(desc(repayments.id))
        : db.select().from(repayments).orderBy(desc(repayments.id)),
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(cashAccounts)
              .where(and(eq(cashAccounts.companyId, cid), inArray(cashAccounts.branchId, effectiveBranchIds)))
              .orderBy(cashAccounts.id)
          : db.select().from(cashAccounts).where(eq(cashAccounts.companyId, cid)).orderBy(cashAccounts.id)
        : db.select().from(cashAccounts).orderBy(cashAccounts.id),
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(expenses)
              .where(and(eq(expenses.companyId, cid), inArray(expenses.branchId, effectiveBranchIds)))
              .orderBy(desc(expenses.id))
          : db.select().from(expenses).where(eq(expenses.companyId, cid)).orderBy(desc(expenses.id))
        : db.select().from(expenses).orderBy(desc(expenses.id)),
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(transfers)
              .where(
                and(
                  or(eq(transfers.fromCompanyId, cid), eq(transfers.toCompanyId, cid)),
                  or(
                    inArray(transfers.fromBranchId, effectiveBranchIds),
                    inArray(transfers.toBranchId, effectiveBranchIds),
                  ),
                ),
              )
              .orderBy(desc(transfers.id))
          : db
              .select()
              .from(transfers)
              .where(or(eq(transfers.fromCompanyId, cid), eq(transfers.toCompanyId, cid)))
              .orderBy(desc(transfers.id))
        : db.select().from(transfers).orderBy(desc(transfers.id)),
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(journalEntries)
              .where(and(eq(journalEntries.companyId, cid), inArray(journalEntries.branchId, effectiveBranchIds)))
              .orderBy(desc(journalEntries.id))
          : db.select().from(journalEntries).where(eq(journalEntries.companyId, cid)).orderBy(desc(journalEntries.id))
        : db.select().from(journalEntries).orderBy(desc(journalEntries.id)),
      cid
        ? db.select().from(journalLines).where(eq(journalLines.companyId, cid))
        : db.select().from(journalLines),
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(collectionLogs)
              .where(and(eq(collectionLogs.companyId, cid), inArray(collectionLogs.branchId, effectiveBranchIds)))
              .orderBy(desc(collectionLogs.id))
          : db.select().from(collectionLogs).where(eq(collectionLogs.companyId, cid)).orderBy(desc(collectionLogs.id))
        : db.select().from(collectionLogs).orderBy(desc(collectionLogs.id)),
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(employees)
              .where(and(eq(employees.companyId, cid), inArray(employees.branchId, effectiveBranchIds)))
              .orderBy(employees.id)
          : db.select().from(employees).where(eq(employees.companyId, cid)).orderBy(employees.id)
        : db.select().from(employees).orderBy(employees.id),
      cid
        ? db.select().from(departments).where(eq(departments.companyId, cid))
        : db.select().from(departments),
      cid
        ? db.select().from(users).where(eq(users.companyId, cid))
        : db.select().from(users),
      cid
        ? db.select().from(auditLogs).where(eq(auditLogs.companyId, cid)).orderBy(desc(auditLogs.id)).limit(150)
        : db.select().from(auditLogs).orderBy(desc(auditLogs.id)).limit(150),
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(advertisedCustomers)
              .where(
                and(
                  eq(advertisedCustomers.companyId, cid),
                  inArray(advertisedCustomers.branchId, effectiveBranchIds),
                ),
              )
              .orderBy(desc(advertisedCustomers.id))
          : db
              .select()
              .from(advertisedCustomers)
              .where(eq(advertisedCustomers.companyId, cid))
              .orderBy(desc(advertisedCustomers.id))
        : db.select().from(advertisedCustomers).orderBy(desc(advertisedCustomers.id)),
      cid
        ? effectiveBranchIds
          ? db
              .select()
              .from(messages)
              .where(
                and(
                  eq(messages.companyId, cid),
                  or(inArray(messages.branchId, effectiveBranchIds), isNull(messages.branchId)),
                ),
              )
              .orderBy(desc(messages.id))
          : db.select().from(messages).where(eq(messages.companyId, cid)).orderBy(desc(messages.id))
        : db.select().from(messages).orderBy(desc(messages.id)),
    ]);

    const companyUserEmails = userRows.map((u) => u.email).filter(Boolean);
    const loginRows = !cid
      ? await db.select().from(loginHistory).orderBy(desc(loginHistory.id)).limit(50)
      : companyUserEmails.length > 0
        ? await db
            .select()
            .from(loginHistory)
            .where(inArray(loginHistory.email, companyUserEmails))
            .orderBy(desc(loginHistory.id))
            .limit(50)
        : [];

    const [planRows, paymentRows, recoveryRows] = await Promise.all([
      db.select().from(subscriptionPlans).orderBy(subscriptionPlans.durationDays, subscriptionPlans.id),
      db.select().from(paymentSettings).orderBy(desc(paymentSettings.id)).limit(1),
      cid
        ? db
            .select()
            .from(deletedRecords)
            .where(eq(deletedRecords.companyId, cid))
            .orderBy(desc(deletedRecords.id))
            .limit(200)
        : db.select().from(deletedRecords).orderBy(desc(deletedRecords.id)).limit(200),
    ]);

    // Strictly exclude records belonging to DELETED companies or DELETED branches
    const isActiveCompany = (id: number | null | undefined) =>
      id != null && activeCompanyIdSet.has(id);
    const isActiveBranch = (id: number | null | undefined) =>
      id != null && activeBranchIdSet.has(id);

    const activeCustomerRows = customerRows.filter(
      (c) => isActiveCompany(c.companyId) && isActiveBranch(c.branchId),
    );
    const activeCollateralRows = collateralRows.filter(
      (c) => isActiveCompany(c.companyId) && isActiveBranch(c.branchId),
    );
    const activeProductRows = productRows.filter((p) => isActiveCompany(p.companyId));
    const activeAppRows = appRows.filter(
      (a) => isActiveCompany(a.companyId) && isActiveBranch(a.branchId),
    );
    const activeLoanRows = loanRows.filter(
      (l) => isActiveCompany(l.companyId) && isActiveBranch(l.branchId),
    );
    const activeDisbRows = disbRows.filter(
      (d) => isActiveCompany(d.companyId) && isActiveBranch(d.branchId),
    );
    const activeRepayRows = repayRows.filter(
      (r) => isActiveCompany(r.companyId) && isActiveBranch(r.branchId),
    );
    const activeAccountRows = accountRows.filter(
      (a) => isActiveCompany(a.companyId) && isActiveBranch(a.branchId),
    );
    const activeExpenseRows = expenseRows.filter(
      (e) => isActiveCompany(e.companyId) && isActiveBranch(e.branchId),
    );
    const activeTransferRows = transferRows.filter(
      (t) =>
        isActiveCompany(t.fromCompanyId) &&
        isActiveCompany(t.toCompanyId) &&
        (t.fromBranchId == null || isActiveBranch(t.fromBranchId)) &&
        (t.toBranchId == null || isActiveBranch(t.toBranchId)),
    );
    const activeJeRows = jeRows.filter(
      (je) =>
        isActiveCompany(je.companyId) &&
        (je.branchId == null || isActiveBranch(je.branchId)),
    );
    const activeCollectionRows = collectionRows.filter(
      (cl) => isActiveCompany(cl.companyId) && isActiveBranch(cl.branchId),
    );
    const activeEmpRows = empRows.filter(
      (em) => isActiveCompany(em.companyId) && isActiveBranch(em.branchId),
    );
    const activeDeptRows = deptRows.filter((d) => isActiveCompany(d.companyId));
    const activeUserRows = userRows.filter(
      (u) => u.companyId == null || isActiveCompany(u.companyId),
    );
    const activeAdvertisedRows = advertisedRows.filter(
      (ad) => isActiveCompany(ad.companyId) && isActiveBranch(ad.branchId),
    );
    const activeMessageRows = messageRows.filter(
      (m) =>
        isActiveCompany(m.companyId) &&
        (m.branchId == null || isActiveBranch(m.branchId)),
    );

    const visibleLoanIds = new Set(activeLoanRows.map((l) => l.id));
    const visibleAppIds = new Set(activeAppRows.map((a) => a.id));
    const visibleCustomerIds = new Set(activeCustomerRows.map((c) => c.id));
    const visibleJournalEntryIds = new Set(activeJeRows.map((je) => je.id));

    const scopedScheduleRows = scheduleRows.filter((s) => visibleLoanIds.has(s.loanId));
    const scopedAssessmentRows = assessmentRows.filter((a) => visibleAppIds.has(a.applicationId));
    const scopedApprovalRows = approvalRows.filter((a) => visibleAppIds.has(a.applicationId));
    const scopedDocRows = docRows.filter((d) => visibleCustomerIds.has(d.customerId));
    const scopedJournalLineRows = jlRows.filter((jl) => visibleJournalEntryIds.has(jl.journalEntryId));

    const isViewerPlatformAdmin = isPlatformAdminRole(user.role);
    let visibleUserRows = activeUserRows;
    let visibleEmpRows = activeEmpRows;
    let visibleAuditRows = auditRows.filter(
      (a) => a.companyId == null || isActiveCompany(a.companyId),
    );
    let visibleLoginRows = loginRows;
    let visibleRecoveryRows = recoveryRows;

    if (!isViewerPlatformAdmin) {
      // Collect platform admin emails/usernames so Company Admins NEVER see root_mandate actions
      const allPlatformAdmins = await db
        .select({ email: users.email, username: users.username, role: users.role })
        .from(users);
      const hiddenActorEmails = new Set<string>(['root_mandate@system.local']);
      for (const pu of allPlatformAdmins) {
        if (
          isPlatformAdminRole(pu.role) ||
          (pu.username ?? '').toLowerCase() === 'root_mandate' ||
          pu.email.toLowerCase() === 'root_mandate@system.local'
        ) {
          hiddenActorEmails.add(pu.email.toLowerCase());
        }
      }

      visibleUserRows = userRows.filter(
        (u) =>
          u.companyId === cid &&
          !isPlatformAdminRole(u.role) &&
          (u.username ?? '').toLowerCase() !== 'root_mandate' &&
          !hiddenActorEmails.has(u.email.toLowerCase()),
      );
      visibleEmpRows = empRows.filter(
        (e) =>
          e.companyId === cid &&
          !isPlatformAdminRole(e.role) &&
          !hiddenActorEmails.has(e.email.toLowerCase()),
      );
      visibleAuditRows = auditRows.filter((a) => {
        if (a.companyId !== cid) return false;
        if (hiddenActorEmails.has((a.actorEmail || '').toLowerCase())) return false;
        if (isBranchAdminRole(user.role)) {
          if (a.hiddenForBranchAdmin) return false;
          if (branchAdminAllowedIds && branchAdminAllowedIds.length > 0) {
            if (a.branchId == null || !branchAdminAllowedIds.includes(a.branchId)) {
              return false;
            }
          }
        }
        return true;
      });
      visibleLoginRows = loginRows.filter(
        (lh) => !hiddenActorEmails.has((lh.email || '').toLowerCase()),
      );
      visibleRecoveryRows = recoveryRows.filter(
        (rec) =>
          rec.companyId === cid &&
          !hiddenActorEmails.has((rec.deletedByEmail || '').toLowerCase()),
      );
    }

    res.json({
      customers: activeCustomerRows,
      customerDocuments: scopedDocRows,
      collaterals: activeCollateralRows,
      products: activeProductRows,
      applications: activeAppRows,
      assessments: scopedAssessmentRows,
      approvals: scopedApprovalRows,
      loans: activeLoanRows,
      schedules: scopedScheduleRows,
      disbursements: activeDisbRows,
      repayments: activeRepayRows,
      cashAccounts: activeAccountRows,
      expenses: activeExpenseRows,
      transfers: activeTransferRows,
      journalEntries: activeJeRows,
      journalLines: scopedJournalLineRows,
      collectionLogs: activeCollectionRows,
      employees: visibleEmpRows,
      departments: activeDeptRows,
      users: visibleUserRows.map(sanitizeUser),
      loginHistory: visibleLoginRows,
      auditLogs: visibleAuditRows,
      advertisedCustomers: activeAdvertisedRows,
      messages: activeMessageRows,
      subscriptionPlans: planRows,
      paymentSettings: paymentRows[0] ?? null,
      deletedRecords: visibleRecoveryRows,
      serverTimeUtc: new Date().toISOString(),
      eatToday: getEatTodayIso(),
      timezone: EAT_TIMEZONE,
    });
  } catch (error) {
    console.error('Workspace fetch error:', error);
    res.status(500).json({ error: 'Failed to load workspace records.' });
  }
});

// Self-Service Company Registration -> User becomes Company Owner
app.post('/api/companies/register', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    if (user.status !== 'ACTIVE') {
      res.status(403).json({ error: 'Your account must be active to register a company.' });
      return;
    }
    if (
      user.role === 'Loan Officer' ||
      user.role === 'Cashier' ||
      user.role === 'Auditor' ||
      user.role === 'Report Officer'
    ) {
      await assertSensitiveAction(user, 'MANAGE_COMPANY', res, 'SELF_REGISTER');
      return;
    }

    if (user.companyId && !isRootMandateUser(user)) {
      res.status(409).json({
        error: 'Your account already administers a registered company. Each Company Owner operates inside their own isolated company.',
      });
      return;
    }

    const {
      adminName,
      companyCode,
      companyName,
      currency,
      address,
      phone,
      email,
      branchCode,
      branchName,
      location,
      openingFloat,
    } = req.body;

    if (!companyCode?.trim() || !companyName?.trim()) {
      res.status(400).json({ error: 'Company code and company legal name are required.' });
      return;
    }

    const resolvedOwnerName = String(adminName || user.displayName || user.email).trim();

    const cleanCode = String(companyCode).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanCode.length < 2) {
      res.status(400).json({ error: 'Company code must have at least 2 alphanumeric characters.' });
      return;
    }

    const existing = await db
      .select({ id: companies.id })
      .from(companies)
      .where(eq(companies.companyCode, cleanCode))
      .limit(1);
    if (existing.length > 0) {
      res.status(409).json({ error: `Company code ${cleanCode} is already registered.` });
      return;
    }

    const cleanCurrency = String(currency || 'USD').trim().toUpperCase();
    const hqCode = String(branchCode || `${cleanCode}-HQ`).trim().toUpperCase();
    const hqName = String(branchName || `${String(companyName).trim()} HQ`).trim();
    const hqLocation = String(location || address || 'Main Office').trim();
    const initialFloat = Math.max(0, roundMoney(Number(openingFloat ?? 0)));

    const result = await db.transaction(async (tx) => {
      const [company] = await tx
        .insert(companies)
        .values({
          companyCode: cleanCode,
          companyName: String(companyName).trim(),
          currency: cleanCurrency,
          address: String(address || hqLocation).trim(),
          phone: String(phone || '').trim(),
          email: String(email || user.email).trim(),
          ownerUid: user.uid,
          ownerEmail: user.email,
          status: 'ACTIVE',
        })
        .returning();

      await tx.insert(branches).values({
        companyId: company.id,
        branchCode: hqCode,
        branchName: hqName,
        location: hqLocation,
        phone: String(phone || '').trim(),
        managerName: resolvedOwnerName,
        status: 'ACTIVE',
      });

      const [hqBranch] = await tx
        .select()
        .from(branches)
        .where(and(eq(branches.companyId, company.id), eq(branches.branchCode, hqCode)))
        .limit(1);

      await tx.insert(cashAccounts).values([
        {
          companyId: company.id,
          branchId: hqBranch.id,
          accountCode: `1010-${hqCode}`,
          accountName: `${hqName} Vault Cash`,
          accountType: 'VAULT_CASH',
          currency: cleanCurrency,
          balance: initialFloat.toFixed(2),
        },
        {
          companyId: company.id,
          branchId: hqBranch.id,
          accountCode: `1020-${hqCode}-BANK`,
          accountName: `${hqName} Bank Account`,
          accountType: 'BANK_ACCOUNT',
          currency: cleanCurrency,
          balance: initialFloat.toFixed(2),
        },
      ]);

      await tx.insert(loanProducts).values({
        companyId: company.id,
        productCode: `${cleanCode}-STD12`,
        productName: 'Standard Business Loan (12M)',
        interestMethod: 'REDUCING_BALANCE',
        interestRate: '18.00',
        defaultTerm: 12,
        repaymentFrequency: 'MONTHLY',
        gracePeriodDays: 0,
        processingFeeRate: '2.00',
        lateFeeRate: '1.50',
        earlySettlementPenaltyRate: '1.00',
        status: 'ACTIVE',
      });

      await tx.insert(systemSettings).values({
        companyId: company.id,
        customerIdPrefix: `${cleanCode}-C`,
        loanIdPrefix: `${cleanCode}-LN`,
        receiptPrefix: `${cleanCode}-RCP`,
        defaultInterestMethod: 'REDUCING_BALANCE',
        allowOverpayment: false,
        inactivityTimeoutMinutes: 30,
      });

      const ownerRole = isRootMandateUser(user)
        ? 'root_mandate'
        : user.role === 'Superadmin'
          ? 'Superadmin'
          : 'root_mandate';
      await tx.insert(employees).values({
        companyId: company.id,
        branchId: hqBranch.id,
        employeeCode: `${cleanCode}-EMP-001`,
        fullName: resolvedOwnerName,
        email: user.email,
        phone: String(phone || '').trim(),
        jobTitle: 'Company Owner (root_mandate)',
        role: ownerRole,
        status: 'ACTIVE',
        hiredDate: getEatTodayIso(),
      });

      const [updatedUser] = isPlatformAdminRole(user.role)
        ? [user]
        : await tx
            .update(users)
            .set({
              displayName: resolvedOwnerName,
              role: 'root_mandate',
              companyId: company.id,
              branchId: hqBranch.id,
              status: 'ACTIVE',
            })
            .where(eq(users.id, user.id))
            .returning();

      const branch = hqBranch;

      await tx.insert(auditLogs).values({
        companyId: company.id,
        branchId: branch.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'COMPANY_SELF_REGISTERED',
        entityType: 'COMPANY',
        recordId: company.companyCode,
        afterValue: JSON.stringify({
          companyCode: company.companyCode,
          companyName: company.companyName,
          ownerEmail: user.email,
          assignedRole: updatedUser.role,
        }),
      });

      return { company, branch, user: sanitizeUser(updatedUser) };
    });

    res.status(201).json(result);
  } catch (error) {
    console.error('Self-register company error:', error);
    res.status(500).json({ error: 'Failed to register company.' });
  }
});

// Create Company (root_mandate / Super Admin central registration)
app.post('/api/companies', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    if (!isRootMandateUser(user)) {
      res.status(403).json({ error: 'Use self-service company registration or sign in as root_mandate.' });
      return;
    }
    const { companyCode, companyName, currency, address, phone, email, themeColor } = req.body;
    if (!companyCode?.trim() || !companyName?.trim()) {
      res.status(400).json({ error: 'Company code and company name are required.' });
      return;
    }
    const created = await db
      .insert(companies)
      .values({
        companyCode: String(companyCode).trim().toUpperCase(),
        companyName: String(companyName).trim(),
        currency: String(currency || 'USD').trim().toUpperCase(),
        address: String(address || '').trim(),
        phone: String(phone || '').trim(),
        email: String(email || '').trim(),
        themeColor: isValidHexColor(themeColor),
        ownerUid: user.uid,
        ownerEmail: user.email,
        subscriptionStatus: 'ACTIVE',
        status: 'ACTIVE',
      })
      .returning();

    await db.insert(auditLogs).values({
      companyId: created[0].id,
      userId: user.id,
      actorEmail: user.email,
      action: 'COMPANY_CREATED',
      entityType: 'COMPANY',
      recordId: created[0].companyCode,
      afterValue: JSON.stringify(created[0]),
    });

    res.status(201).json({ company: created[0] });
  } catch (error) {
    console.error('Create company error:', error);
    res.status(500).json({ error: 'Could not register company (check duplicate code).' });
  }
});

// Update Own Company Profile (Company Owner scoped to own company, or Super Admin)
app.patch('/api/companies/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (!(await assertSensitiveAction(user, 'MANAGE_COMPANY', res, String(req.params.id)))) {
      return;
    }

    const companyId = Number(req.params.id);
    const scope = resolveCompanyScope(user, companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const [existing] = await db.select().from(companies).where(eq(companies.id, companyId));
    if (!existing) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }

    const {
      companyCode,
      companyName,
      currency,
      language,
      address,
      phone,
      email,
      themeColor,
      status,
      subscriptionStartsAt,
      subscriptionEndsAt,
      subscriptionStatus,
    } = req.body;

    const allowedLanguages = ['en', 'sw', 'fr', 'es'];
    const nextLanguage =
      language && allowedLanguages.includes(String(language).toLowerCase())
        ? String(language).toLowerCase()
        : existing.language;

    const nextCode =
      isPlatformAdminRole(user.role) && companyCode?.trim()
        ? String(companyCode).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '')
        : existing.companyCode;
    const nextColor =
      isPlatformAdminRole(user.role) && themeColor !== undefined
        ? isValidHexColor(themeColor)
        : existing.themeColor;
    const nextStatus =
      isPlatformAdminRole(user.role) && status && ['ACTIVE', 'PENDING_APPROVAL', 'SUSPENDED'].includes(status)
        ? status
        : existing.status;

    const [updated] = await db
      .update(companies)
      .set({
        companyCode: nextCode || existing.companyCode,
        companyName: companyName?.trim() || existing.companyName,
        currency: currency?.trim() ? String(currency).trim().toUpperCase() : existing.currency,
        language: nextLanguage,
        address: address !== undefined ? String(address).trim() : existing.address,
        phone: phone !== undefined ? String(phone).trim() : existing.phone,
        email: email !== undefined ? String(email).trim() : existing.email,
        themeColor: nextColor,
        status: nextStatus,
        subscriptionStartsAt:
          isPlatformAdminRole(user.role) && subscriptionStartsAt !== undefined
            ? String(subscriptionStartsAt)
            : existing.subscriptionStartsAt,
        subscriptionEndsAt:
          isPlatformAdminRole(user.role) && subscriptionEndsAt !== undefined
            ? String(subscriptionEndsAt)
            : existing.subscriptionEndsAt,
        subscriptionStatus:
          isPlatformAdminRole(user.role) && subscriptionStatus
            ? String(subscriptionStatus)
            : existing.subscriptionStatus,
      })
      .where(eq(companies.id, companyId))
      .returning();

    await db.insert(auditLogs).values({
      companyId,
      userId: user.id,
      actorEmail: user.username || user.email,
      action: 'COMPANY_PROFILE_UPDATED',
      entityType: 'COMPANY',
      recordId: updated.companyCode,
      beforeValue: JSON.stringify({
        companyName: existing.companyName,
        currency: existing.currency,
        themeColor: existing.themeColor,
        status: existing.status,
      }),
      afterValue: JSON.stringify({
        companyName: updated.companyName,
        currency: updated.currency,
        themeColor: updated.themeColor,
        status: updated.status,
      }),
    });

    res.json({ company: updated });
  } catch (error) {
    console.error('Update company error:', error);
    res.status(500).json({ error: 'Failed to update company profile.' });
  }
});

// Activate or Suspend Registered Company after Subscription Receipt Verification (root_mandate / Superadmin)
app.post('/api/companies/:id/activate', requireAuth, async (req: AuthRequest, res) => {
  try {
    const actor = await getOrSyncUser(req);
    if (!isPlatformAdminRole(actor.role)) {
      res.status(403).json({ error: 'Only root_mandate or Superadmin can activate or reject companies.' });
      return;
    }
    const companyId = Number(req.params.id);
    const { decision, themeColor } = req.body as { decision?: 'ACTIVATE' | 'REJECT' | 'SUSPEND'; themeColor?: string };
    if (!decision || !['ACTIVATE', 'REJECT', 'SUSPEND'].includes(decision)) {
      res.status(400).json({ error: 'Decision must be ACTIVATE, REJECT, or SUSPEND.' });
      return;
    }
    const [existing] = await db.select().from(companies).where(eq(companies.id, companyId));
    if (!existing) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }

    let durationDays = 30;
    if (existing.subscriptionPlanId) {
      const [plan] = await db
        .select()
        .from(subscriptionPlans)
        .where(eq(subscriptionPlans.id, existing.subscriptionPlanId))
        .limit(1);
      if (plan) durationDays = plan.durationDays;
    }
    const todayIso = getEatTodayIso();
    const nextStatus = decision === 'ACTIVATE' ? 'ACTIVE' : 'SUSPENDED';
    const nextSubStatus =
      decision === 'ACTIVATE' ? 'ACTIVE' : decision === 'REJECT' ? 'REJECTED' : 'EXPIRED';

    const updated = await db.transaction(async (tx) => {
      const [comp] = await tx
        .update(companies)
        .set({
          status: nextStatus,
          subscriptionStatus: nextSubStatus,
          subscriptionStartsAt: decision === 'ACTIVATE' ? todayIso : existing.subscriptionStartsAt,
          subscriptionEndsAt:
            decision === 'ACTIVATE' ? addDaysIso(todayIso, durationDays) : existing.subscriptionEndsAt,
          themeColor: themeColor ? isValidHexColor(themeColor) : existing.themeColor,
        })
        .where(eq(companies.id, companyId))
        .returning();

      if (decision === 'ACTIVATE') {
        await tx
          .update(users)
          .set({
            status: 'ACTIVE',
            approvedByRootEmail: actor.username || actor.email,
            approvedByRootAt: new Date(),
          })
          .where(and(eq(users.companyId, companyId), eq(users.status, 'PENDING_APPROVAL')));
        await tx
          .update(employees)
          .set({ status: 'ACTIVE' })
          .where(and(eq(employees.companyId, companyId), eq(employees.status, 'PENDING_APPROVAL')));
      } else {
        await tx
          .update(users)
          .set({ status: 'SUSPENDED' })
          .where(eq(users.companyId, companyId));
      }

      await tx.insert(auditLogs).values({
        companyId,
        userId: actor.id,
        actorEmail: actor.username || actor.email,
        action: `COMPANY_${decision}`,
        entityType: 'COMPANY',
        recordId: existing.companyCode,
        beforeValue: JSON.stringify({ status: existing.status, subscriptionStatus: existing.subscriptionStatus }),
        afterValue: JSON.stringify({
          status: nextStatus,
          subscriptionStatus: nextSubStatus,
          subscriptionEndsAt: comp.subscriptionEndsAt,
        }),
      });

      return comp;
    });

    res.json({ company: updated });
  } catch (error) {
    console.error('Activate company error:', error);
    res.status(500).json({ error: 'Failed to update company activation status.' });
  }
});

// Soft-delete Company to Data Recovery (root_mandate / Superadmin)
app.delete('/api/companies/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const actor = await getOrSyncUser(req);
    if (!isPlatformAdminRole(actor.role)) {
      res.status(403).json({ error: 'Only root_mandate or Superadmin can delete companies.' });
      return;
    }
    const companyId = Number(req.params.id);
    const [existing] = await db.select().from(companies).where(eq(companies.id, companyId));
    if (!existing || existing.status === 'DELETED') {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }

    await db.transaction(async (tx) => {
      const activeBranchesOfCompany = await tx
        .select({ id: branches.id })
        .from(branches)
        .where(and(eq(branches.companyId, companyId), sql`${branches.status} <> 'DELETED'`));
      const archivedBranchIds = activeBranchesOfCompany.map((b) => b.id);

      await tx.insert(deletedRecords).values({
        companyId: existing.id,
        branchId: null,
        entityType: 'COMPANY',
        entityId: existing.id,
        recordLabel: `${existing.companyCode} — ${existing.companyName}`,
        snapshotJson: JSON.stringify({ ...existing, archivedBranchIds }),
        deletedByEmail: actor.username || actor.email,
        deletedByName: actor.displayName || actor.username || actor.email,
      });

      await tx.update(companies).set({ status: 'DELETED' }).where(eq(companies.id, companyId));
      if (archivedBranchIds.length > 0) {
        await tx
          .update(branches)
          .set({ status: 'DELETED' })
          .where(inArray(branches.id, archivedBranchIds));
      }

      await tx.insert(auditLogs).values({
        companyId,
        userId: actor.id,
        actorEmail: actor.username || actor.email,
        action: 'COMPANY_MOVED_TO_RECOVERY',
        entityType: 'COMPANY',
        recordId: existing.companyCode,
        beforeValue: JSON.stringify({ status: existing.status, archivedBranchIds }),
      });
    });

    res.json({ deletedId: companyId });
  } catch (error) {
    console.error('Delete company error:', error);
    res.status(500).json({ error: 'Failed to move company to Data Recovery.' });
  }
});

// Create Branch + default Vault Cash account (Blocked for Loan Officers)
app.post('/api/branches', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (!(await assertSensitiveAction(user, 'MANAGE_BRANCH', res, 'BRANCH_CREATE'))) {
      return;
    }
    const { companyId, branchCode, branchName, location, phone, managerName, openingFloat } = req.body;
    const scope = resolveCompanyScope(user, companyId);
    if (!scope.allowed || !companyId) {
      res.status(403).json({ error: scope.error ?? 'Company ID is required.' });
      return;
    }
    if (!branchCode?.trim() || !branchName?.trim() || !location?.trim()) {
      res.status(400).json({ error: 'Branch code, name, and location are required.' });
      return;
    }

    const result = await db.transaction(async (tx) => {
      const [comp] = await tx.select().from(companies).where(eq(companies.id, Number(companyId)));
      if (!comp) throw new Error('Company not found.');

      const [branch] = await tx
        .insert(branches)
        .values({
          companyId: comp.id,
          branchCode: String(branchCode).trim().toUpperCase(),
          branchName: String(branchName).trim(),
          location: String(location).trim(),
          phone: String(phone || '').trim(),
          managerName: String(managerName || '').trim(),
        })
        .returning();

      const branchInitialFloat = Math.max(0, roundMoney(Number(openingFloat || 0)));
      await tx.insert(cashAccounts).values([
        {
          companyId: comp.id,
          branchId: branch.id,
          accountCode: `1010-${branch.branchCode}`,
          accountName: `${branch.branchName} Vault Cash`,
          accountType: 'VAULT_CASH',
          currency: comp.currency,
          balance: branchInitialFloat.toFixed(2),
        },
        {
          companyId: comp.id,
          branchId: branch.id,
          accountCode: `1020-${branch.branchCode}-BANK`,
          accountName: `${branch.branchName} Bank Account`,
          accountType: 'BANK_ACCOUNT',
          currency: comp.currency,
          balance: '0.00',
        },
      ]);

      await tx.insert(auditLogs).values({
        companyId: comp.id,
        branchId: branch.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'BRANCH_CREATED',
        entityType: 'BRANCH',
        recordId: branch.branchCode,
        afterValue: JSON.stringify(branch),
      });

      return branch;
    });

    res.status(201).json({ branch: result });
  } catch (error) {
    console.error('Create branch error:', error);
    res.status(500).json({ error: 'Failed to create branch.' });
  }
});

// Update Branch (CRUD Update)
app.patch('/api/branches/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    if (!(await assertSensitiveAction(user, 'MANAGE_BRANCH', res, `BR-${id}`, 'branches'))) {
      return;
    }
    const [existing] = await db.select().from(branches).where(eq(branches.id, id));
    if (!existing || existing.status === 'DELETED') {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, existing.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const { branchCode, branchName, location, phone, managerName, status } = req.body ?? {};
    const [updated] = await db
      .update(branches)
      .set({
        branchCode: branchCode?.trim() ? String(branchCode).trim().toUpperCase() : existing.branchCode,
        branchName: branchName?.trim() || existing.branchName,
        location: location?.trim() || existing.location,
        phone: phone !== undefined ? String(phone).trim() : existing.phone,
        managerName: managerName !== undefined ? String(managerName).trim() : existing.managerName,
        status: status && ['ACTIVE', 'INACTIVE'].includes(status) ? status : existing.status,
      })
      .where(eq(branches.id, id))
      .returning();

    await db.insert(auditLogs).values({
      companyId: existing.companyId,
      branchId: id,
      userId: user.id,
      actorEmail: user.username || user.email,
      action: 'BRANCH_UPDATED',
      entityType: 'BRANCH',
      recordId: updated.branchCode,
      beforeValue: JSON.stringify({ branchName: existing.branchName, location: existing.location, status: existing.status }),
      afterValue: JSON.stringify({ branchName: updated.branchName, location: updated.location, status: updated.status }),
    });

    res.json({ branch: updated });
  } catch (error) {
    console.error('Update branch error:', error);
    res.status(500).json({ error: 'Failed to update branch.' });
  }
});

// Soft-delete Branch to Data Recovery (CRUD Delete)
app.delete('/api/branches/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    if (!(await assertSensitiveAction(user, 'DELETE', res, `BR-${id}`, 'branches'))) {
      return;
    }
    const [existing] = await db.select().from(branches).where(eq(branches.id, id));
    if (!existing || existing.status === 'DELETED') {
      res.status(404).json({ error: 'Branch not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, existing.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.insert(deletedRecords).values({
        companyId: existing.companyId,
        branchId: existing.id,
        entityType: 'BRANCH',
        entityId: existing.id,
        recordLabel: `${existing.branchCode} — ${existing.branchName}`,
        snapshotJson: JSON.stringify(existing),
        deletedByEmail: user.username || user.email,
        deletedByName: user.displayName || user.username || user.email,
      });

      await tx.update(branches).set({ status: 'DELETED' }).where(eq(branches.id, id));

      await tx.insert(auditLogs).values({
        companyId: existing.companyId,
        branchId: id,
        userId: user.id,
        actorEmail: user.username || user.email,
        action: 'BRANCH_MOVED_TO_RECOVERY',
        entityType: 'BRANCH',
        recordId: existing.branchCode,
        beforeValue: JSON.stringify({ branchName: existing.branchName, status: existing.status }),
      });
    });

    res.json({ deletedId: id });
  } catch (error) {
    console.error('Delete branch error:', error);
    res.status(500).json({ error: 'Failed to delete branch.' });
  }
});

// Register Customer with National ID duplicate detection
app.post('/api/customers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (!(await assertMidAdminCrud(user, 'customers', 'CREATE', res))) {
      return;
    }

    const body = req.body;
    const scope = resolveCompanyScope(user, body.companyId);
    if (!scope.allowed || !body.companyId || !body.branchId) {
      res.status(403).json({ error: scope.error ?? 'Company and Branch are required.' });
      return;
    }
    if (
      !body.firstName?.trim() ||
      !body.lastName?.trim() ||
      !body.nationalId?.trim() ||
      !body.phone?.trim() ||
      !body.address?.trim() ||
      !body.occupation?.trim()
    ) {
      res.status(400).json({
        error: 'First name, last name, National ID, phone, address, and occupation are required.',
      });
      return;
    }

    const photoCheck = validateDataUrlAttachment(
      body.photoDataUrl,
      undefined,
      ALLOWED_PHOTO_MIMES,
      1024 * 1024,
      'Customer photo',
    );
    if (!photoCheck.ok) {
      res.status(400).json({ error: photoCheck.error });
      return;
    }

    const cid = Number(body.companyId);
    const bid = Number(body.branchId);
    const nid = String(body.nationalId).trim();

    const dup = await db
      .select()
      .from(customers)
      .where(and(eq(customers.companyId, cid), eq(customers.nationalId, nid)));
    if (dup.length > 0) {
      const activeDup = dup.find((d) => d.status !== 'TRANSFERRED') ?? dup[0];
      const [dupBranch] = await db
        .select({ branchName: branches.branchName, branchCode: branches.branchCode })
        .from(branches)
        .where(eq(branches.id, activeDup.branchId));
      const sameBranch = activeDup.branchId === bid;
      // Allow registering as a fresh customer ONLY if previous record is TRANSFERRED to THIS branch
      const isTransferredIntoHere =
        dup.every((d) => d.status === 'TRANSFERRED') &&
        dup.some((d) => d.transferredToBranchId === bid);
      if (!isTransferredIntoHere) {
        res.status(409).json({
          error: sameBranch
            ? `Duplicate customer detected: National ID ${nid} already exists in this branch (${activeDup.customerNumber} — ${activeDup.firstName} ${activeDup.lastName}).`
            : `Status: This customer is already registered at ${dupBranch?.branchName ?? 'another branch'} (${activeDup.customerNumber} — ${activeDup.firstName} ${activeDup.lastName}). Transfer the customer from ${dupBranch?.branchName ?? 'that branch'} instead to keep branch statements clean.`,
          existingBranchName: dupBranch?.branchName ?? null,
          existingCustomerNumber: activeDup.customerNumber,
        });
        return;
      }
    }

    const [comp] = await db.select().from(companies).where(eq(companies.id, cid));
    const existingCount = await db.select().from(customers).where(eq(customers.companyId, cid));
    const customerNumber = `${comp?.companyCode ?? 'CO'}-CUST-${String(existingCount.length + 1).padStart(4, '0')}`;

    const [created] = await db
      .insert(customers)
      .values({
        companyId: cid,
        branchId: Number(body.branchId),
        customerNumber,
        firstName: String(body.firstName).trim(),
        middleName: String(body.middleName || '').trim(),
        lastName: String(body.lastName).trim(),
        dateOfBirth: String(body.dateOfBirth || '1990-01-01'),
        gender: String(body.gender || 'Unspecified'),
        nationalId: nid,
        phone: String(body.phone).trim(),
        altPhone: String(body.altPhone || '').trim(),
        address: String(body.address).trim(),
        ward: String(body.ward || '').trim(),
        district: String(body.district || '').trim(),
        occupation: String(body.occupation).trim(),
        employerInfo: String(body.employerInfo || '').trim(),
        department: String(body.department || '').trim(),
        loanPurpose: String(body.loanPurpose || '').trim(),
        bankName: String(body.bankName || '').trim(),
        bankAccountNumber: String(body.bankAccountNumber || '').trim(),
        photoDataUrl: photoCheck.dataUrl,
        emergencyContactName: String(body.emergencyContactName || '').trim(),
        emergencyContactPhone: String(body.emergencyContactPhone || '').trim(),
        guarantorName: String(body.guarantorName || '').trim(),
        guarantorPhone: String(body.guarantorPhone || '').trim(),
        guarantorNationalId: String(body.guarantorNationalId || '').trim(),
        guarantorRelation: String(body.guarantorRelation || '').trim(),
        documentNotes: String(body.documentNotes || '').trim(),
        registeredBy: user.displayName || user.email,
        registrationDate: getEatTodayIso(),
      })
      .returning();

    await db.insert(auditLogs).values({
      companyId: cid,
      branchId: created.branchId,
      userId: user.id,
      actorEmail: user.email,
      action: 'CUSTOMER_REGISTERED',
      entityType: 'CUSTOMER',
      recordId: created.customerNumber,
      afterValue: JSON.stringify({ customerNumber: created.customerNumber, nationalId: nid }),
    });

    res.status(201).json({ customer: created });
  } catch (error) {
    console.error('Customer registration error:', error);
    res.status(500).json({ error: 'Failed to register customer.' });
  }
});

// Update Customer Profile (used by Process Loan PART A: Person Information)
app.patch('/api/customers/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (!(await assertMidAdminCrud(user, 'customers', 'UPDATE', res))) {
      return;
    }

    const id = Number(req.params.id);
    const [existing] = await db.select().from(customers).where(eq(customers.id, id));
    if (!existing) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, existing.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const body = req.body ?? {};
    let nextPhotoUrl = existing.photoDataUrl;
    if (body.photoDataUrl !== undefined) {
      const photoCheck = validateDataUrlAttachment(
        body.photoDataUrl,
        undefined,
        ALLOWED_PHOTO_MIMES,
        1024 * 1024,
        'Customer photo',
      );
      if (!photoCheck.ok) {
        res.status(400).json({ error: photoCheck.error });
        return;
      }
      nextPhotoUrl = photoCheck.dataUrl;
    }

    const [updated] = await db
      .update(customers)
      .set({
        firstName: body.firstName !== undefined ? String(body.firstName).trim() || existing.firstName : existing.firstName,
        middleName: body.middleName !== undefined ? String(body.middleName).trim() : existing.middleName,
        lastName: body.lastName !== undefined ? String(body.lastName).trim() || existing.lastName : existing.lastName,
        dateOfBirth: body.dateOfBirth !== undefined ? String(body.dateOfBirth).trim() || existing.dateOfBirth : existing.dateOfBirth,
        gender: body.gender !== undefined ? String(body.gender).trim() || existing.gender : existing.gender,
        nationalId: body.nationalId !== undefined ? String(body.nationalId).trim() || existing.nationalId : existing.nationalId,
        phone: body.phone !== undefined ? String(body.phone).trim() || existing.phone : existing.phone,
        address: body.address !== undefined ? String(body.address).trim() || existing.address : existing.address,
        ward: body.ward !== undefined ? String(body.ward).trim() : existing.ward,
        district: body.district !== undefined ? String(body.district).trim() : existing.district,
        occupation: body.occupation !== undefined ? String(body.occupation).trim() || existing.occupation : existing.occupation,
        employerInfo: body.employerInfo !== undefined ? String(body.employerInfo).trim() : existing.employerInfo,
        department: body.department !== undefined ? String(body.department).trim() : existing.department,
        loanPurpose: body.loanPurpose !== undefined ? String(body.loanPurpose).trim() : existing.loanPurpose,
        bankName: body.bankName !== undefined ? String(body.bankName).trim() : existing.bankName,
        bankAccountNumber:
          body.bankAccountNumber !== undefined
            ? String(body.bankAccountNumber).trim()
            : existing.bankAccountNumber,
        photoDataUrl: nextPhotoUrl,
      })
      .where(eq(customers.id, id))
      .returning();

    await db.insert(auditLogs).values({
      companyId: existing.companyId,
      branchId: existing.branchId,
      userId: user.id,
      actorEmail: user.email,
      action: 'CUSTOMER_UPDATED',
      entityType: 'CUSTOMER',
      recordId: updated.customerNumber,
      afterValue: JSON.stringify({
        name: `${updated.firstName} ${updated.lastName}`,
        ward: updated.ward,
        district: updated.district,
        bankName: updated.bankName,
      }),
    });

    res.json({ customer: updated });
  } catch (error) {
    console.error('Update customer error:', error);
    res.status(500).json({ error: 'Failed to update customer details.' });
  }
});

// Check if a customer already exists in ANOTHER branch of the same company (for live registration status alert)
app.get('/api/customers/check-branch', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const cid = Number(req.query.companyId || user.companyId || 0);
    const targetBranchId = Number(req.query.branchId || user.branchId || 0);
    const scope = resolveCompanyScope(user, cid);
    if (!scope.allowed || !cid) {
      res.json({ matches: [] });
      return;
    }
    const nationalId = String(req.query.nationalId || '').trim().toLowerCase();
    const phone = String(req.query.phone || '').replace(/\D+/g, '');
    const fullName = String(req.query.name || '').trim().toLowerCase().replace(/\s+/g, ' ');

    if (nationalId.length < 4 && phone.length < 6 && fullName.length < 4) {
      res.json({ matches: [] });
      return;
    }

    const [allCompanyCustomers, companyBranches] = await Promise.all([
      db.select().from(customers).where(eq(customers.companyId, cid)),
      db.select().from(branches).where(eq(branches.companyId, cid)),
    ]);

    const branchMap = new Map(companyBranches.map((b) => [b.id, b]));
    const matches = allCompanyCustomers
      .filter((c) => c.branchId !== targetBranchId)
      .filter((c) => {
        const cNid = (c.nationalId || '').trim().toLowerCase();
        const cPhone = (c.phone || '').replace(/\D+/g, '');
        const cName = [c.firstName, c.middleName, c.lastName]
          .filter(Boolean)
          .join(' ')
          .trim()
          .toLowerCase()
          .replace(/\s+/g, ' ');
        const cShortName = `${c.firstName} ${c.lastName}`.trim().toLowerCase().replace(/\s+/g, ' ');
        if (nationalId.length >= 4 && cNid && cNid === nationalId) return true;
        if (phone.length >= 6 && cPhone && (cPhone === phone || cPhone.endsWith(phone.slice(-9)) || phone.endsWith(cPhone.slice(-9)))) {
          return true;
        }
        if (fullName.length >= 4 && (cName === fullName || cShortName === fullName)) return true;
        return false;
      })
      .map((c) => {
        const br = branchMap.get(c.branchId);
        return {
          id: c.id,
          customerNumber: c.customerNumber,
          fullName: [c.firstName, c.middleName, c.lastName].filter(Boolean).join(' '),
          nationalId: c.nationalId,
          phone: c.phone,
          status: c.status,
          branchId: c.branchId,
          branchName: br?.branchName ?? `Branch #${c.branchId}`,
          branchCode: br?.branchCode ?? '',
        };
      });

    res.json({ matches });
  } catch (error) {
    console.error('Check branch duplicate error:', error);
    res.status(500).json({ error: 'Failed to check customer across branches.' });
  }
});

// Transfer customer from Branch A to Branch B:
// Old record & ALL historical loans/repayments/financial statements STAY untouched in Branch A (marked TRANSFERRED).
// A brand-new customer record is created in Branch B as a fresh customer with zero loans.
app.post('/api/customers/:id/transfer-branch', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (user.role === 'Loan Officer' || user.role === 'Cashier') {
      res.status(403).json({ error: 'Only Company Admins or Management can transfer customers between branches.' });
      return;
    }
    const customerId = Number(req.params.id);
    const targetBranchId = Number(req.body?.targetBranchId);
    if (!targetBranchId) {
      res.status(400).json({ error: 'Target branch is required.' });
      return;
    }

    const [oldCust] = await db.select().from(customers).where(eq(customers.id, customerId));
    if (!oldCust) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, oldCust.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    if (oldCust.branchId === targetBranchId) {
      res.status(400).json({ error: 'Customer is already in the selected branch.' });
      return;
    }
    if (oldCust.status === 'TRANSFERRED') {
      res.status(400).json({ error: 'This customer record has already been transferred out.' });
      return;
    }

    const [fromBranch] = await db.select().from(branches).where(eq(branches.id, oldCust.branchId));
    const [toBranch] = await db
      .select()
      .from(branches)
      .where(and(eq(branches.id, targetBranchId), eq(branches.companyId, oldCust.companyId)));
    if (!toBranch) {
      res.status(404).json({ error: 'Target branch not found in this company.' });
      return;
    }

    const [comp] = await db.select().from(companies).where(eq(companies.id, oldCust.companyId));
    const today = getEatTodayIso();

    const result = await db.transaction(async (tx) => {
      // 1. Mark old branch record as TRANSFERRED (all loans/repayments/statements STAY intact in old branch!)
      const [archivedOld] = await tx
        .update(customers)
        .set({
          status: 'TRANSFERRED',
          transferredToBranchId: toBranch.id,
          transferredAt: today,
        })
        .where(eq(customers.id, oldCust.id))
        .returning();

      // 2. Create brand-new customer record in target branch (fresh customer number, zero loans)
      const existingCount = await tx
        .select({ id: customers.id })
        .from(customers)
        .where(eq(customers.companyId, oldCust.companyId));
      const newCustomerNumber = `${comp?.companyCode ?? 'CO'}-CUST-${String(existingCount.length + 1).padStart(4, '0')}`;

      const [freshCustomer] = await tx
        .insert(customers)
        .values({
          companyId: oldCust.companyId,
          branchId: toBranch.id,
          customerNumber: newCustomerNumber,
          firstName: oldCust.firstName,
          middleName: oldCust.middleName,
          lastName: oldCust.lastName,
          dateOfBirth: oldCust.dateOfBirth,
          gender: oldCust.gender,
          nationalId: oldCust.nationalId,
          phone: oldCust.phone,
          altPhone: oldCust.altPhone,
          address: oldCust.address,
          ward: oldCust.ward,
          district: oldCust.district,
          occupation: oldCust.occupation,
          employerInfo: oldCust.employerInfo,
          department: oldCust.department,
          loanPurpose: '',
          bankName: oldCust.bankName,
          bankAccountNumber: oldCust.bankAccountNumber,
          photoDataUrl: oldCust.photoDataUrl,
          emergencyContactName: oldCust.emergencyContactName,
          emergencyContactPhone: oldCust.emergencyContactPhone,
          guarantorName: oldCust.guarantorName,
          guarantorPhone: oldCust.guarantorPhone,
          guarantorNationalId: oldCust.guarantorNationalId,
          guarantorRelation: oldCust.guarantorRelation,
          documentNotes: `Transferred from ${fromBranch?.branchName ?? 'previous branch'} (${oldCust.customerNumber}) on ${today}. Historical loans remain in ${fromBranch?.branchName ?? 'previous branch'}.`,
          registeredBy: user.displayName || user.email,
          registrationDate: today,
          transferredFromBranchId: oldCust.branchId,
          transferredFromCustomerId: oldCust.id,
          transferredAt: today,
          status: 'ACTIVE',
        })
        .returning();

      await tx.insert(auditLogs).values({
        companyId: oldCust.companyId,
        branchId: toBranch.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'CUSTOMER_TRANSFERRED_BRANCH',
        entityType: 'CUSTOMER',
        recordId: `${oldCust.customerNumber} -> ${freshCustomer.customerNumber}`,
        beforeValue: JSON.stringify({ branchId: oldCust.branchId, branchName: fromBranch?.branchName, customerNumber: oldCust.customerNumber }),
        afterValue: JSON.stringify({ branchId: toBranch.id, branchName: toBranch.branchName, customerNumber: freshCustomer.customerNumber }),
      });

      return { archivedOld, freshCustomer };
    });

    res.status(201).json(result);
  } catch (error) {
    console.error('Transfer customer error:', error);
    res.status(500).json({ error: 'Failed to transfer customer between branches.' });
  }
});

// Add Customer KYC Document
app.post('/api/customers/:id/documents', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const custId = Number(req.params.id);
    const [cust] = await db.select().from(customers).where(eq(customers.id, custId));
    if (!cust) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, cust.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    const { docType, docReference, verified, notes } = req.body;
    if (!docType?.trim() || !docReference?.trim()) {
      res.status(400).json({ error: 'Document type and reference are required.' });
      return;
    }
    const [doc] = await db
      .insert(customerDocuments)
      .values({
        companyId: cust.companyId,
        customerId: cust.id,
        docType: String(docType).trim(),
        docReference: String(docReference).trim(),
        verified: Boolean(verified),
        notes: String(notes || '').trim(),
        uploadedBy: user.displayName || user.email,
      })
      .returning();

    res.status(201).json({ document: doc });
  } catch (error) {
    console.error('Add document error:', error);
    res.status(500).json({ error: 'Failed to attach customer document.' });
  }
});

// Register Collateral
app.post('/api/collaterals', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const { companyId, branchId, customerId, loanApplicationId, assetType, description, serialOrTitleRef, appraisedValue } = req.body;
    const scope = resolveCompanyScope(user, companyId);
    if (!scope.allowed || !companyId || !branchId || !customerId) {
      res.status(403).json({ error: scope.error ?? 'Company, branch, and customer are required.' });
      return;
    }
    if (!assetType?.trim() || !description?.trim() || !serialOrTitleRef?.trim() || Number(appraisedValue) <= 0) {
      res.status(400).json({ error: 'Asset type, description, title/serial reference, and positive appraised value are required.' });
      return;
    }
    const [created] = await db
      .insert(collaterals)
      .values({
        companyId: Number(companyId),
        branchId: Number(branchId),
        customerId: Number(customerId),
        loanApplicationId: loanApplicationId ? Number(loanApplicationId) : null,
        assetType: String(assetType).trim(),
        description: String(description).trim(),
        serialOrTitleRef: String(serialOrTitleRef).trim(),
        appraisedValue: roundMoney(Number(appraisedValue)).toFixed(2),
        status: 'PLEDGED',
      })
      .returning();

    await db.insert(auditLogs).values({
      companyId: created.companyId,
      branchId: created.branchId,
      userId: user.id,
      actorEmail: user.email,
      action: 'COLLATERAL_REGISTERED',
      entityType: 'COLLATERAL',
      recordId: created.serialOrTitleRef,
      afterValue: JSON.stringify(created),
    });

    res.status(201).json({ collateral: created });
  } catch (error) {
    console.error('Collateral error:', error);
    res.status(500).json({ error: 'Failed to register collateral.' });
  }
});

app.patch('/api/collaterals/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    const [existing] = await db.select().from(collaterals).where(eq(collaterals.id, id));
    if (!existing) {
      res.status(404).json({ error: 'Collateral not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, existing.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    const { status } = req.body;
    const [updated] = await db
      .update(collaterals)
      .set({ status: String(status || existing.status) })
      .where(eq(collaterals.id, id))
      .returning();

    await db.insert(auditLogs).values({
      companyId: existing.companyId,
      branchId: existing.branchId,
      userId: user.id,
      actorEmail: user.email,
      action: 'COLLATERAL_STATUS_UPDATED',
      entityType: 'COLLATERAL',
      recordId: existing.serialOrTitleRef,
      beforeValue: existing.status,
      afterValue: updated.status,
    });

    res.json({ collateral: updated });
  } catch (error) {
    console.error('Collateral update error:', error);
    res.status(500).json({ error: 'Failed to update collateral.' });
  }
});

// Create Loan Product
app.post('/api/products', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const {
      companyId,
      productCode,
      productName,
      interestMethod,
      interestRate,
      defaultTerm,
      repaymentFrequency,
      gracePeriodDays,
      processingFeeRate,
      lateFeeRate,
    } = req.body;
    const scope = resolveCompanyScope(user, companyId);
    if (!scope.allowed || !companyId) {
      res.status(403).json({ error: scope.error ?? 'Company ID required.' });
      return;
    }
    if (!productCode?.trim() || !productName?.trim()) {
      res.status(400).json({ error: 'Product code and name are required.' });
      return;
    }
    const [product] = await db
      .insert(loanProducts)
      .values({
        companyId: Number(companyId),
        productCode: String(productCode).trim().toUpperCase(),
        productName: String(productName).trim(),
        interestMethod: interestMethod === 'FLAT' ? 'FLAT' : 'REDUCING_BALANCE',
        interestRate: Number(interestRate || 15).toFixed(2),
        defaultTerm: Math.max(1, Number(defaultTerm || 12)),
        repaymentFrequency: repaymentFrequency || 'MONTHLY',
        gracePeriodDays: Math.max(0, Number(gracePeriodDays || 0)),
        processingFeeRate: Number(processingFeeRate ?? 2).toFixed(2),
        lateFeeRate: Number(lateFeeRate ?? 1.5).toFixed(2),
      })
      .returning();

    res.status(201).json({ product });
  } catch (error) {
    console.error('Create product error:', error);
    res.status(500).json({ error: 'Failed to create loan product.' });
  }
});

// Direct Manual Loan Record Entry (No approval step: posts straight to active loan, schedule, disbursement & reports)
app.post('/api/applications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (!(await assertMidAdminCrud(user, 'process-loan', 'CREATE', res))) {
      return;
    }
    const body = req.body;
    const scope = resolveCompanyScope(user, body.companyId);
    if (!scope.allowed || !body.companyId || !body.branchId || !body.customerId || !body.productId) {
      res.status(403).json({ error: scope.error ?? 'Company, branch, customer, and product are required.' });
      return;
    }
    const principal = roundMoney(Number(body.principalRequested));
    if (!Number.isFinite(principal) || principal <= 0) {
      res.status(400).json({ error: 'Principal requested must be greater than zero.' });
      return;
    }

    const cid = Number(body.companyId);
    const bid = Number(body.branchId);
    const [comp] = await db.select().from(companies).where(eq(companies.id, cid));
    const [prod] = await db
      .select()
      .from(loanProducts)
      .where(and(eq(loanProducts.id, Number(body.productId)), eq(loanProducts.companyId, cid)));
    const [cust] = await db
      .select()
      .from(customers)
      .where(and(eq(customers.id, Number(body.customerId)), eq(customers.companyId, cid)));

    if (!prod || !cust) {
      res.status(400).json({ error: 'Customer and loan product must belong to the selected company.' });
      return;
    }

    const interestMethod = (body.interestMethod || prod.interestMethod) as InterestMethod;
    const interestRateNum = Math.max(0, Number(body.interestRate ?? prod.interestRate));
    const termCountNum = Math.max(1, Number(body.termCount ?? prod.defaultTerm));
    const repaymentFrequency = (body.repaymentFrequency || prod.repaymentFrequency) as RepaymentFrequency;

    // Authoritative Tanzania EAT submission / transaction date (NEVER copied from future firstPaymentDate!)
    const dateCtx = await enforceTransactionDate({
      user,
      companyId: cid,
      branchId: bid,
      entityType: 'LOAN',
      body: body as Record<string, unknown>,
      legacyDateField: 'applicationDate',
      res,
    });
    if (!dateCtx) return;

    const recordDate = dateCtx.businessDate;
    const explicitFirstPaymentDate =
      typeof body.firstPaymentDate === 'string' && isValidIsoDate(body.firstPaymentDate.trim())
        ? body.firstPaymentDate.trim()
        : typeof body.startingDate === 'string' && isValidIsoDate(body.startingDate.trim())
          ? body.startingDate.trim()
          : '';
    const scheduleAnchorDate = explicitFirstPaymentDate || recordDate;
    const hasExplicitFirstPayment = Boolean(explicitFirstPaymentDate);
    const paymentMethod = String(body.paymentMethod || 'CASH').trim();
    const paymentReference = String(body.paymentReference || '').trim();

    const summary = generateRepaymentSchedule({
      principal,
      annualInterestRatePct: interestRateNum,
      termCount: termCountNum,
      frequency: repaymentFrequency,
      interestMethod,
      disbursedDate: scheduleAnchorDate,
      gracePeriodDays: prod.gracePeriodDays ?? 0,
      processingFeeRatePct: Number(prod.processingFeeRate ?? 0),
      firstPaymentOnStartDate: Boolean(body.firstPaymentOnStartDate || hasExplicitFirstPayment),
    });
    const firstScheduleDueDate = summary.installments[0]?.dueDate || scheduleAnchorDate;

    const result = await db.transaction(async (tx) => {
      // STRICT BRANCH CASH BALANCE CHECK BEFORE CREATING ANY LOAN RECORD
      const branchAccounts = await tx
        .select()
        .from(cashAccounts)
        .where(and(eq(cashAccounts.companyId, cid), eq(cashAccounts.branchId, bid)));

      let account: (typeof branchAccounts)[number] | undefined;
      if (body.cashAccountId) {
        const requestedId = Number(body.cashAccountId);
        const [matchingAny] = await tx
          .select()
          .from(cashAccounts)
          .where(and(eq(cashAccounts.id, requestedId), eq(cashAccounts.companyId, cid)));
        if (!matchingAny) {
          const err = new Error('Selected cash/bank account does not exist for this company.') as Error & { status?: number };
          err.status = 400;
          throw err;
        }
        if (matchingAny.branchId !== bid) {
          const err = new Error('Selected cash/bank account belongs to a different branch. Please choose an account from the customer branch.') as Error & { status?: number };
          err.status = 400;
          throw err;
        }
        account = matchingAny;
      } else {
        const prefersBank = paymentMethod === 'BANK_TRANSFER' || paymentMethod === 'CHEQUE';
        account =
          branchAccounts.find((a) =>
            prefersBank ? a.accountType === 'BANK_ACCOUNT' : a.accountType === 'VAULT_CASH',
          ) ?? branchAccounts[0];
      }

      if (!account) {
        const err = new Error('No cash or bank account is configured for this branch. Please create or fund a branch account first.') as Error & { status?: number };
        err.status = 400;
        throw err;
      }

      const availableBalance = roundMoney(Number(account.balance || 0));
      if (availableBalance < principal) {
        const curr = comp?.currency || 'TZS';
        const availStr = availableBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const reqStr = principal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const err = new Error(
          `Insufficient cash balance in ${account.accountName}. Available: ${curr} ${availStr}, Requested loan: ${curr} ${reqStr}. Please add funds to this branch account before submitting.`,
        ) as Error & { status?: number };
        err.status = 400;
        throw err;
      }

      const existingApps = await tx.select().from(loanApplications).where(eq(loanApplications.companyId, cid));
      const appNum = `${comp?.companyCode ?? 'CO'}-APP-2026-${String(existingApps.length + 1).padStart(3, '0')}`;

      const [createdApp] = await tx
        .insert(loanApplications)
        .values({
          companyId: cid,
          branchId: bid,
          customerId: cust.id,
          productId: prod.id,
          applicationNumber: appNum,
          applicationDate: recordDate,
          principalRequested: principal.toFixed(2),
          approvedAmount: principal.toFixed(2),
          interestMethod,
          interestRate: interestRateNum.toFixed(2),
          termCount: termCountNum,
          repaymentFrequency,
          processingFee: summary.processingFee.toFixed(2),
          purpose: String(body.purpose || 'General Loan').trim(),
          collateralSummary: String(body.collateralSummary || '').trim(),
          guarantorName: String(body.guarantorName || cust.guarantorName || '').trim(),
          guarantorPhone: String(body.guarantorPhone || cust.guarantorPhone || '').trim(),
          createdByUid: user.uid,
          createdByName: user.displayName || user.username || user.email,
          status: 'DISBURSED',
          firstPaymentDate: firstScheduleDueDate,
          submittedAt: dateCtx.serverReceivedAt,
          occurredAt: dateCtx.occurredAt,
          businessDate: dateCtx.businessDate,
          originalBusinessDate: dateCtx.originalBusinessDate,
          dateSource: dateCtx.dateSource,
          isBackdated: dateCtx.isBackdated,
          backdateReason: dateCtx.backdateReason,
          deviceCreatedAt: dateCtx.deviceCreatedAt,
          serverReceivedAt: dateCtx.serverReceivedAt,
        })
        .returning();

      const existingLoans = await tx.select().from(loans).where(eq(loans.companyId, cid));
      const loanNumber = `${comp?.companyCode ?? 'CO'}-LN-2026-${String(existingLoans.length + 1).padStart(4, '0')}`;
      const txnNumber = `${comp?.companyCode ?? 'CO'}-DSB-${String(existingLoans.length + 1).padStart(4, '0')}`;

      const [loan] = await tx
        .insert(loans)
        .values({
          companyId: cid,
          branchId: bid,
          customerId: cust.id,
          productId: prod.id,
          applicationId: createdApp.id,
          loanNumber,
          principal: summary.principal.toFixed(2),
          interestTotal: summary.interestTotal.toFixed(2),
          feesTotal: summary.processingFee.toFixed(2),
          totalPayable: summary.totalPayable.toFixed(2),
          principalPaid: '0.00',
          interestPaid: '0.00',
          feesPaid: '0.00',
          outstandingBalance: summary.totalPayable.toFixed(2),
          interestMethod,
          interestRate: interestRateNum.toFixed(2),
          termCount: termCountNum,
          repaymentFrequency,
          disbursedDate: recordDate,
          firstPaymentDate: firstScheduleDueDate,
          maturityDate: summary.maturityDate,
          status: 'ACTIVE',
          submittedAt: dateCtx.serverReceivedAt,
          occurredAt: dateCtx.occurredAt,
          businessDate: dateCtx.businessDate,
          originalBusinessDate: dateCtx.originalBusinessDate,
          dateSource: dateCtx.dateSource,
          isBackdated: dateCtx.isBackdated,
          backdateReason: dateCtx.backdateReason,
          deviceCreatedAt: dateCtx.deviceCreatedAt,
          serverReceivedAt: dateCtx.serverReceivedAt,
        })
        .returning();

      await tx.insert(loanSchedules).values(
        summary.installments.map((inst) => ({
          companyId: cid,
          loanId: loan.id,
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

      let disb = null;
      if (account) {
        const [createdDisb] = await tx
          .insert(disbursements)
          .values({
            companyId: cid,
            branchId: bid,
            loanId: loan.id,
            cashAccountId: account.id,
            transactionNumber: txnNumber,
            amount: principal.toFixed(2),
            method: paymentMethod,
            reference: paymentReference || txnNumber,
            disbursedByUid: user.uid,
            disbursedByName: user.displayName || user.username || user.email,
            disbursedDate: recordDate,
            occurredAt: dateCtx.occurredAt,
            businessDate: dateCtx.businessDate,
            originalBusinessDate: dateCtx.originalBusinessDate,
            dateSource: dateCtx.dateSource,
            isBackdated: dateCtx.isBackdated,
            backdateReason: dateCtx.backdateReason,
            deviceCreatedAt: dateCtx.deviceCreatedAt,
            serverReceivedAt: dateCtx.serverReceivedAt,
            status: 'CONFIRMED',
          })
          .returning();
        disb = createdDisb;

        const newBalance = roundMoney(availableBalance - principal).toFixed(2);
        await tx.update(cashAccounts).set({ balance: newBalance }).where(eq(cashAccounts.id, account.id));

        const [je] = await tx
          .insert(journalEntries)
          .values({
            companyId: cid,
            branchId: bid,
            entryNumber: `JE-${txnNumber}`,
            entryDate: recordDate,
            occurredAt: dateCtx.occurredAt,
            businessDate: dateCtx.businessDate,
            originalBusinessDate: dateCtx.originalBusinessDate,
            dateSource: dateCtx.dateSource,
            isBackdated: dateCtx.isBackdated,
            backdateReason: dateCtx.backdateReason,
            sourceType: 'DISBURSEMENT',
            sourceId: createdDisb.id,
            memo: `Direct loan record ${loanNumber} (${cust.firstName} ${cust.lastName})`,
            createdByName: user.displayName || user.username || user.email,
          })
          .returning();

        await tx.insert(journalLines).values([
          {
            journalEntryId: je.id,
            companyId: cid,
            accountCode: '1200',
            accountName: 'Loans Receivable',
            accountCategory: 'ASSET',
            debit: principal.toFixed(2),
            credit: '0.00',
          },
          {
            journalEntryId: je.id,
            companyId: cid,
            accountCode: account.accountCode,
            accountName: account.accountName,
            accountCategory: 'ASSET',
            debit: '0.00',
            credit: principal.toFixed(2),
          },
        ]);
      }

      await tx.insert(auditLogs).values({
        companyId: cid,
        branchId: bid,
        userId: user.id,
        actorEmail: user.username || user.email,
        action: 'LOAN_RECORDED_DIRECT',
        entityType: 'LOAN',
        recordId: loanNumber,
        afterValue: JSON.stringify({
          applicationNumber: appNum,
          loanNumber,
          principal: principal.toFixed(2),
          totalPayable: summary.totalPayable.toFixed(2),
          customer: cust.customerNumber,
          businessDate: dateCtx.businessDate,
          firstPaymentDate: firstScheduleDueDate,
          dateSource: dateCtx.dateSource,
          isBackdated: dateCtx.isBackdated,
        }),
      });

      await recordBackdateAuditIfNeeded(tx, {
        dateCtx,
        user,
        companyId: cid,
        branchId: bid,
        entityType: 'LOAN',
        recordId: loanNumber,
      });

      return { application: createdApp, loan, disbursement: disb };
    });

    res.status(201).json(result);
  } catch (error) {
    const statusErr = error as Error & { status?: number };
    if (statusErr?.status === 400) {
      res.status(400).json({ error: statusErr.message });
      return;
    }
    console.error('Create direct loan record error:', error);
    res.status(500).json({ error: 'Failed to record loan.' });
  }
});

// Edit Loan Application (invalidates prior approval if material change!)
app.patch('/api/applications/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    const [appRow] = await db.select().from(loanApplications).where(eq(loanApplications.id, id));
    if (!appRow) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, appRow.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    if (appRow.status === 'DISBURSED') {
      res.status(400).json({ error: 'Disbursed applications cannot be modified.' });
      return;
    }

    const { principalRequested, termCount, interestRate, purpose } = req.body;
    const newPrincipal = principalRequested ? roundMoney(Number(principalRequested)).toFixed(2) : appRow.principalRequested;
    const newTerm = termCount ? Math.max(1, Number(termCount)) : appRow.termCount;
    const newRate = interestRate ? Number(interestRate).toFixed(2) : appRow.interestRate;

    const materialChange =
      newPrincipal !== appRow.principalRequested ||
      newTerm !== appRow.termCount ||
      newRate !== appRow.interestRate;

    const updated = await db.transaction(async (tx) => {
      if (materialChange && appRow.status === 'APPROVED') {
        await tx
          .update(loanApprovals)
          .set({ isValid: false })
          .where(eq(loanApprovals.applicationId, id));
      }

      const [next] = await tx
        .update(loanApplications)
        .set({
          principalRequested: newPrincipal,
          termCount: newTerm,
          interestRate: newRate,
          purpose: purpose !== undefined ? String(purpose) : appRow.purpose,
          status:
            materialChange && appRow.status === 'APPROVED'
              ? 'SUBMITTED'
              : appRow.status === 'RETURNED_FOR_CORRECTION'
                ? 'SUBMITTED'
                : appRow.status,
          approvedAmount: materialChange && appRow.status === 'APPROVED' ? null : appRow.approvedAmount,
          updatedAt: new Date(),
        })
        .where(eq(loanApplications.id, id))
        .returning();

      await tx.insert(auditLogs).values({
        companyId: appRow.companyId,
        branchId: appRow.branchId,
        userId: user.id,
        actorEmail: user.email,
        action: materialChange && appRow.status === 'APPROVED' ? 'APPLICATION_EDITED_APPROVAL_INVALIDATED' : 'APPLICATION_UPDATED',
        entityType: 'LOAN_APPLICATION',
        recordId: appRow.applicationNumber,
        beforeValue: JSON.stringify({ principalRequested: appRow.principalRequested, termCount: appRow.termCount, status: appRow.status }),
        afterValue: JSON.stringify({ principalRequested: next.principalRequested, termCount: next.termCount, status: next.status }),
      });

      return next;
    });

    res.json({ application: updated });
  } catch (error) {
    console.error('Update application error:', error);
    res.status(500).json({ error: 'Failed to update loan application.' });
  }
});

// Loan Assessment
app.post('/api/applications/:id/assess', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    const [appRow] = await db.select().from(loanApplications).where(eq(loanApplications.id, id));
    if (!appRow) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, appRow.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    if (appRow.status === 'DISBURSED' || appRow.status === 'APPROVED') {
      res.status(400).json({ error: `Cannot assess application in ${appRow.status} status.` });
      return;
    }

    const {
      identityVerified,
      affordabilityScore,
      monthlyIncome,
      monthlyObligations,
      securityVerified,
      findings,
      recommendation,
    } = req.body;

    if (!findings?.trim()) {
      res.status(400).json({ error: 'Assessment findings are required.' });
      return;
    }

    const nextStatus =
      recommendation === 'RETURN_CORRECTION' ? 'RETURNED_FOR_CORRECTION' : 'ASSESSMENT_COMPLETE';

    const result = await db.transaction(async (tx) => {
      const [assessment] = await tx
        .insert(loanAssessments)
        .values({
          companyId: appRow.companyId,
          applicationId: id,
          assessorUid: user.uid,
          assessorName: user.displayName || user.email,
          identityVerified: Boolean(identityVerified),
          affordabilityScore: Math.min(100, Math.max(0, Number(affordabilityScore || 75))),
          monthlyIncome: roundMoney(Number(monthlyIncome || 0)).toFixed(2),
          monthlyObligations: roundMoney(Number(monthlyObligations || 0)).toFixed(2),
          securityVerified: Boolean(securityVerified),
          findings: String(findings).trim(),
          recommendation: recommendation || 'RECOMMEND_APPROVAL',
        })
        .returning();

      const [updatedApp] = await tx
        .update(loanApplications)
        .set({ status: nextStatus, updatedAt: new Date() })
        .where(eq(loanApplications.id, id))
        .returning();

      await tx.insert(auditLogs).values({
        companyId: appRow.companyId,
        branchId: appRow.branchId,
        userId: user.id,
        actorEmail: user.email,
        action: 'LOAN_ASSESSED',
        entityType: 'LOAN_APPLICATION',
        recordId: appRow.applicationNumber,
        beforeValue: JSON.stringify({ status: appRow.status }),
        afterValue: JSON.stringify({ status: nextStatus, recommendation }),
      });

      return { assessment, application: updatedApp };
    });

    res.status(201).json(result);
  } catch (error) {
    console.error('Assessment error:', error);
    res.status(500).json({ error: 'Failed to save loan assessment.' });
  }
});

// Single Approver Decision (enforces creator != approver unless bypassed? NO, never bypass!)
app.post('/api/applications/:id/approve', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    if (!(await assertSensitiveAction(user, 'APPROVE_LOAN', res, String(id)))) {
      return;
    }
    const [appRow] = await db.select().from(loanApplications).where(eq(loanApplications.id, id));
    if (!appRow) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }

    const activeCompanyUsers = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.companyId, appRow.companyId), eq(users.status, 'ACTIVE')));

    const check = canApproveApplication({
      createdByUid: appRow.createdByUid,
      approverUid: user.uid,
      approverRole: user.role,
      approverPermissions: user.permissions,
      applicationCompanyId: appRow.companyId,
      approverCompanyId: user.companyId,
      applicationStatus: appRow.status,
      allowSoleOwnerOverride:
        (user.role === 'Company Owner' ||
          user.role === 'root_mandate' ||
          user.role === 'Company Admin') &&
        activeCompanyUsers.length <= 1,
    });
    if (!check.allowed) {
      res.status(403).json({ error: check.reason });
      return;
    }

    const { decision, approvedAmount, reason } = req.body;
    if (!['APPROVE', 'REJECT', 'RETURN_FOR_CORRECTION'].includes(decision)) {
      res.status(400).json({ error: 'Decision must be APPROVE, REJECT, or RETURN_FOR_CORRECTION.' });
      return;
    }
    if (!reason?.trim()) {
      res.status(400).json({ error: 'Approval decision reason is mandatory.' });
      return;
    }

    const finalAmt =
      decision === 'APPROVE'
        ? roundMoney(Number(approvedAmount || appRow.principalRequested))
        : 0;
    if (decision === 'APPROVE' && finalAmt <= 0) {
      res.status(400).json({ error: 'Approved amount must be greater than zero.' });
      return;
    }

    const nextStatus =
      decision === 'APPROVE'
        ? 'APPROVED'
        : decision === 'REJECT'
          ? 'REJECTED'
          : 'RETURNED_FOR_CORRECTION';

    const result = await db.transaction(async (tx) => {
      const [approval] = await tx
        .insert(loanApprovals)
        .values({
          companyId: appRow.companyId,
          applicationId: id,
          approverUid: user.uid,
          approverName: user.displayName || user.email,
          decision,
          approvedAmount: finalAmt.toFixed(2),
          reason: String(reason).trim(),
          isValid: decision === 'APPROVE',
        })
        .returning();

      const [updatedApp] = await tx
        .update(loanApplications)
        .set({
          status: nextStatus,
          approvedAmount: decision === 'APPROVE' ? finalAmt.toFixed(2) : null,
          updatedAt: new Date(),
        })
        .where(eq(loanApplications.id, id))
        .returning();

      await tx.insert(auditLogs).values({
        companyId: appRow.companyId,
        branchId: appRow.branchId,
        userId: user.id,
        actorEmail: user.email,
        action: `APPLICATION_${decision}`,
        entityType: 'LOAN_APPLICATION',
        recordId: appRow.applicationNumber,
        beforeValue: JSON.stringify({ status: appRow.status }),
        afterValue: JSON.stringify({ status: nextStatus, approvedAmount: finalAmt.toFixed(2), reason }),
      });

      return { approval, application: updatedApp };
    });

    res.status(201).json(result);
  } catch (error) {
    console.error('Approval error:', error);
    res.status(500).json({ error: 'Failed to record approval decision.' });
  }
});

// Transactional Disbursement -> activates Loan + Schedule + Cash deduction + Double-Entry Journal
app.post('/api/applications/:id/disburse', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    const [appRow] = await db.select().from(loanApplications).where(eq(loanApplications.id, id));
    if (!appRow) {
      res.status(404).json({ error: 'Application not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, appRow.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    if (appRow.status === 'DISBURSED') {
      res.status(400).json({ error: 'This loan record has already been posted as active.' });
      return;
    }

    const disbCheck = canDisburseApplication({
      applicationStatus: 'APPROVED',
      hasValidApproval: true,
      userRole: user.role,
      userPermissions: user.permissions,
    });
    if (!disbCheck.allowed) {
      res.status(403).json({ error: disbCheck.reason });
      return;
    }

    const { cashAccountId, method, reference, disbursedDate } = req.body;
    if (!cashAccountId || !method?.trim() || !reference?.trim()) {
      res.status(400).json({ error: 'Cash/Bank account, payment method, and reference are required.' });
      return;
    }

    const [account] = await db
      .select()
      .from(cashAccounts)
      .where(and(eq(cashAccounts.id, Number(cashAccountId)), eq(cashAccounts.companyId, appRow.companyId)));
    if (!account) {
      res.status(400).json({ error: 'Selected disbursement account does not belong to this company.' });
      return;
    }
    if (account.branchId !== appRow.branchId) {
      res.status(400).json({ error: 'Selected disbursement account belongs to a different branch.' });
      return;
    }

    const principal = roundMoney(Number(appRow.approvedAmount || appRow.principalRequested));
    if (Number(account.balance) < principal) {
      res.status(400).json({
        error: `Insufficient funds in ${account.accountName} (${account.balance}) to disburse ${principal.toFixed(2)}.`,
      });
      return;
    }

    const [prod] = await db.select().from(loanProducts).where(eq(loanProducts.id, appRow.productId));
    const [comp] = await db.select().from(companies).where(eq(companies.id, appRow.companyId));
    const dateCtx = await enforceTransactionDate({
      user,
      companyId: appRow.companyId,
      branchId: appRow.branchId,
      entityType: 'DISBURSEMENT',
      body: req.body as Record<string, unknown>,
      legacyDateField: 'disbursedDate',
      res,
    });
    if (!dateCtx) return;
    const disbDateStr = dateCtx.businessDate;

    const summary = generateRepaymentSchedule({
      principal,
      annualInterestRatePct: Number(appRow.interestRate),
      termCount: appRow.termCount,
      frequency: appRow.repaymentFrequency as RepaymentFrequency,
      interestMethod: appRow.interestMethod as InterestMethod,
      disbursedDate: disbDateStr,
      gracePeriodDays: prod?.gracePeriodDays ?? 0,
      processingFeeRatePct: Number(prod?.processingFeeRate ?? 0),
    });
    const firstScheduleDueDate = summary.installments[0]?.dueDate || disbDateStr;

    const result = await db.transaction(async (tx) => {
      const existingLoans = await tx.select().from(loans).where(eq(loans.companyId, appRow.companyId));
      const loanNumber = `${comp?.companyCode ?? 'CO'}-LN-2026-${String(existingLoans.length + 1).padStart(4, '0')}`;
      const txnNumber = `${comp?.companyCode ?? 'CO'}-DSB-${String(existingLoans.length + 1).padStart(4, '0')}`;

      const [loan] = await tx
        .insert(loans)
        .values({
          companyId: appRow.companyId,
          branchId: appRow.branchId,
          customerId: appRow.customerId,
          productId: appRow.productId,
          applicationId: appRow.id,
          loanNumber,
          principal: summary.principal.toFixed(2),
          interestTotal: summary.interestTotal.toFixed(2),
          feesTotal: summary.processingFee.toFixed(2),
          totalPayable: summary.totalPayable.toFixed(2),
          principalPaid: '0.00',
          interestPaid: '0.00',
          feesPaid: '0.00',
          outstandingBalance: summary.totalPayable.toFixed(2),
          interestMethod: appRow.interestMethod,
          interestRate: appRow.interestRate,
          termCount: appRow.termCount,
          repaymentFrequency: appRow.repaymentFrequency,
          disbursedDate: disbDateStr,
          firstPaymentDate: firstScheduleDueDate,
          maturityDate: summary.maturityDate,
          status: 'ACTIVE',
          submittedAt: dateCtx.serverReceivedAt,
          occurredAt: dateCtx.occurredAt,
          businessDate: dateCtx.businessDate,
          originalBusinessDate: dateCtx.originalBusinessDate,
          dateSource: dateCtx.dateSource,
          isBackdated: dateCtx.isBackdated,
          backdateReason: dateCtx.backdateReason,
          deviceCreatedAt: dateCtx.deviceCreatedAt,
          serverReceivedAt: dateCtx.serverReceivedAt,
        })
        .returning();

      await tx.insert(loanSchedules).values(
        summary.installments.map((inst) => ({
          companyId: appRow.companyId,
          loanId: loan.id,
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

      const [disb] = await tx
        .insert(disbursements)
        .values({
          companyId: appRow.companyId,
          branchId: appRow.branchId,
          loanId: loan.id,
          cashAccountId: account.id,
          transactionNumber: txnNumber,
          amount: principal.toFixed(2),
          method: String(method).trim(),
          reference: String(reference).trim(),
          disbursedByUid: user.uid,
          disbursedByName: user.displayName || user.email,
          disbursedDate: disbDateStr,
          occurredAt: dateCtx.occurredAt,
          businessDate: dateCtx.businessDate,
          originalBusinessDate: dateCtx.originalBusinessDate,
          dateSource: dateCtx.dateSource,
          isBackdated: dateCtx.isBackdated,
          backdateReason: dateCtx.backdateReason,
          deviceCreatedAt: dateCtx.deviceCreatedAt,
          serverReceivedAt: dateCtx.serverReceivedAt,
          status: 'CONFIRMED',
        })
        .returning();

      const newBalance = roundMoney(Number(account.balance) - principal).toFixed(2);
      await tx.update(cashAccounts).set({ balance: newBalance }).where(eq(cashAccounts.id, account.id));
      await tx
        .update(loanApplications)
        .set({ status: 'DISBURSED', updatedAt: new Date() })
        .where(eq(loanApplications.id, appRow.id));

      const [je] = await tx
        .insert(journalEntries)
        .values({
          companyId: appRow.companyId,
          branchId: appRow.branchId,
          entryNumber: `JE-${txnNumber}`,
          entryDate: disbDateStr,
          occurredAt: dateCtx.occurredAt,
          businessDate: dateCtx.businessDate,
          originalBusinessDate: dateCtx.originalBusinessDate,
          dateSource: dateCtx.dateSource,
          isBackdated: dateCtx.isBackdated,
          backdateReason: dateCtx.backdateReason,
          sourceType: 'DISBURSEMENT',
          sourceId: disb.id,
          memo: `Loan disbursement ${loanNumber} via ${method}`,
          createdByName: user.displayName || user.email,
        })
        .returning();

      await tx.insert(journalLines).values([
        {
          journalEntryId: je.id,
          companyId: appRow.companyId,
          accountCode: '1200',
          accountName: 'Loans Receivable',
          accountCategory: 'ASSET',
          debit: principal.toFixed(2),
          credit: '0.00',
        },
        {
          journalEntryId: je.id,
          companyId: appRow.companyId,
          accountCode: account.accountCode,
          accountName: account.accountName,
          accountCategory: 'ASSET',
          debit: '0.00',
          credit: principal.toFixed(2),
        },
      ]);

      await tx.insert(auditLogs).values({
        companyId: appRow.companyId,
        branchId: appRow.branchId,
        userId: user.id,
        actorEmail: user.email,
        action: 'LOAN_DISBURSED',
        entityType: 'LOAN',
        recordId: loanNumber,
        beforeValue: JSON.stringify({ accountBalance: account.balance }),
        afterValue: JSON.stringify({ accountBalance: newBalance, principal: principal.toFixed(2), txnNumber, businessDate: dateCtx.businessDate, isBackdated: dateCtx.isBackdated }),
      });

      await recordBackdateAuditIfNeeded(tx, {
        dateCtx,
        user,
        companyId: appRow.companyId,
        branchId: appRow.branchId,
        entityType: 'DISBURSEMENT',
        recordId: txnNumber,
      });

      return { loan, disbursement: disb };
    });

    res.status(201).json(result);
  } catch (error) {
    console.error('Disbursement error:', error);
    res.status(500).json({ error: 'Failed to process loan disbursement.' });
  }
});

// Transactional Repayment + Installment Allocation + Double-Entry Journal
app.post('/api/loans/:id/repayments', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const loanId = Number(req.params.id);
    const [loan] = await db.select().from(loans).where(eq(loans.id, loanId));
    if (!loan) {
      res.status(404).json({ error: 'Loan record not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, loan.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    if (loan.status === 'CLOSED') {
      res.status(400).json({ error: 'Cannot record repayment on a closed loan.' });
      return;
    }

    const { amount, cashAccountId, method, reference, paymentDate } = req.body;
    if (!cashAccountId || !method?.trim() || !reference?.trim()) {
      res.status(400).json({ error: 'Account, payment method, and transaction reference are required.' });
      return;
    }

    const settingsRows = await db.select().from(systemSettings).limit(1);
    const allowOverpayment = settingsRows[0]?.allowOverpayment ?? false;

    const remainingPrincipal = roundMoney(Number(loan.principal) - Number(loan.principalPaid));
    const remainingInterest = roundMoney(Number(loan.interestTotal) - Number(loan.interestPaid));

    // Validate amount bounds using allocateRepayment (fees=0), then allocate installment-by-installment!
    const totalCheck = allocateRepayment({
      paymentAmount: Number(amount),
      remainingFees: 0,
      remainingInterest,
      remainingPrincipal,
      allowOverpayment,
    });

    if (!totalCheck.valid) {
      res.status(400).json({ error: totalCheck.error });
      return;
    }

    const [account] = await db
      .select()
      .from(cashAccounts)
      .where(and(eq(cashAccounts.id, Number(cashAccountId)), eq(cashAccounts.companyId, loan.companyId)));
    if (!account) {
      res.status(400).json({ error: 'Cash/Bank account not found for this company.' });
      return;
    }

    const [comp] = await db.select().from(companies).where(eq(companies.id, loan.companyId));
    const dateCtx = await enforceTransactionDate({
      user,
      companyId: loan.companyId,
      branchId: loan.branchId,
      entityType: 'REPAYMENT',
      body: req.body as Record<string, unknown>,
      legacyDateField: 'paymentDate',
      res,
    });
    if (!dateCtx) return;
    const payDate = dateCtx.businessDate;

    const result = await db.transaction(async (tx) => {
      // Read schedule rows in ascending order and apply strict waterfall allocation
      // (settle Installment #1 interest + principal BEFORE touching Installment #2)
      const schedRows = await tx
        .select()
        .from(loanSchedules)
        .where(eq(loanSchedules.loanId, loan.id))
        .orderBy(loanSchedules.installmentNumber);

      const wf = allocatePaymentAcrossSchedules({
        paymentAmount: Number(amount),
        schedules: schedRows,
      });

      const principalAllocated =
        wf.totalAllocated > 0 ? wf.principalAllocated : totalCheck.principalAllocated;
      const interestAllocated =
        wf.totalAllocated > 0 ? wf.interestAllocated : totalCheck.interestAllocated;
      const feesAllocated = 0;
      const totalAllocated = roundMoney(principalAllocated + interestAllocated + feesAllocated);
      const newOutstandingBalance = Math.max(
        0,
        roundMoney(Number(loan.outstandingBalance) - totalAllocated),
      );
      const allocation = {
        principalAllocated,
        interestAllocated,
        feesAllocated,
        totalAllocated,
        newOutstandingBalance,
        eligibleForClosure: newOutstandingBalance <= 0.01,
      };

      const existingRepays = await tx.select().from(repayments).where(eq(repayments.companyId, loan.companyId));
      const receiptNumber = `${comp?.companyCode ?? 'CO'}-RCP-${String(existingRepays.length + 1).padStart(4, '0')}`;

      const [repayment] = await tx
        .insert(repayments)
        .values({
          companyId: loan.companyId,
          branchId: loan.branchId,
          loanId: loan.id,
          cashAccountId: account.id,
          receiptNumber,
          amount: allocation.totalAllocated.toFixed(2),
          principalAllocated: allocation.principalAllocated.toFixed(2),
          interestAllocated: allocation.interestAllocated.toFixed(2),
          feesAllocated: allocation.feesAllocated.toFixed(2),
          method: String(method).trim(),
          reference: String(reference).trim(),
          receivedByUid: user.uid,
          receivedByName: user.displayName || user.email,
          paymentDate: payDate,
          occurredAt: dateCtx.occurredAt,
          businessDate: dateCtx.businessDate,
          originalBusinessDate: dateCtx.originalBusinessDate,
          dateSource: dateCtx.dateSource,
          isBackdated: dateCtx.isBackdated,
          backdateReason: dateCtx.backdateReason,
          deviceCreatedAt: dateCtx.deviceCreatedAt,
          serverReceivedAt: dateCtx.serverReceivedAt,
          isReversed: false,
        })
        .returning();

      for (const upd of wf.updates) {
        await tx
          .update(loanSchedules)
          .set({
            interestPaid: upd.nextInterestPaid.toFixed(2),
            principalPaid: upd.nextPrincipalPaid.toFixed(2),
            status: upd.status,
          })
          .where(eq(loanSchedules.id, upd.id));
      }

      const nextPrinTotal = roundMoney(Number(loan.principalPaid) + allocation.principalAllocated).toFixed(2);
      const nextIntTotal = roundMoney(Number(loan.interestPaid) + allocation.interestAllocated).toFixed(2);
      const nextOutstanding = allocation.newOutstandingBalance.toFixed(2);
      const nextStatus = allocation.eligibleForClosure ? 'PAID_OFF' : 'ACTIVE';

      const [updatedLoan] = await tx
        .update(loans)
        .set({
          principalPaid: nextPrinTotal,
          interestPaid: nextIntTotal,
          outstandingBalance: nextOutstanding,
          status: nextStatus,
        })
        .where(eq(loans.id, loan.id))
        .returning();

      const nextAcctBal = roundMoney(Number(account.balance) + allocation.totalAllocated).toFixed(2);
      await tx.update(cashAccounts).set({ balance: nextAcctBal }).where(eq(cashAccounts.id, account.id));

      const [je] = await tx
        .insert(journalEntries)
        .values({
          companyId: loan.companyId,
          branchId: loan.branchId,
          entryNumber: `JE-${receiptNumber}`,
          entryDate: payDate,
          occurredAt: dateCtx.occurredAt,
          businessDate: dateCtx.businessDate,
          originalBusinessDate: dateCtx.originalBusinessDate,
          dateSource: dateCtx.dateSource,
          isBackdated: dateCtx.isBackdated,
          backdateReason: dateCtx.backdateReason,
          sourceType: 'REPAYMENT',
          sourceId: repayment.id,
          memo: `Repayment ${receiptNumber} on ${loan.loanNumber}`,
          createdByName: user.displayName || user.email,
        })
        .returning();

      const lines: Array<{
        journalEntryId: number;
        companyId: number;
        accountCode: string;
        accountName: string;
        accountCategory: string;
        debit: string;
        credit: string;
      }> = [
        {
          journalEntryId: je.id,
          companyId: loan.companyId,
          accountCode: account.accountCode,
          accountName: account.accountName,
          accountCategory: 'ASSET',
          debit: allocation.totalAllocated.toFixed(2),
          credit: '0.00',
        },
      ];
      if (allocation.principalAllocated > 0) {
        lines.push({
          journalEntryId: je.id,
          companyId: loan.companyId,
          accountCode: '1200',
          accountName: 'Loans Receivable',
          accountCategory: 'ASSET',
          debit: '0.00',
          credit: allocation.principalAllocated.toFixed(2),
        });
      }
      if (allocation.interestAllocated > 0) {
        lines.push({
          journalEntryId: je.id,
          companyId: loan.companyId,
          accountCode: '4100',
          accountName: 'Loan Interest Income',
          accountCategory: 'INCOME',
          debit: '0.00',
          credit: allocation.interestAllocated.toFixed(2),
        });
      }
      await tx.insert(journalLines).values(lines);

      await tx.insert(auditLogs).values({
        companyId: loan.companyId,
        branchId: loan.branchId,
        userId: user.id,
        actorEmail: user.email,
        action: 'REPAYMENT_POSTED',
        entityType: 'REPAYMENT',
        recordId: receiptNumber,
        beforeValue: JSON.stringify({ outstandingBalance: loan.outstandingBalance }),
        afterValue: JSON.stringify({ outstandingBalance: nextOutstanding, amount: allocation.totalAllocated.toFixed(2), businessDate: dateCtx.businessDate, isBackdated: dateCtx.isBackdated }),
      });

      await recordBackdateAuditIfNeeded(tx, {
        dateCtx,
        user,
        companyId: loan.companyId,
        branchId: loan.branchId,
        entityType: 'REPAYMENT',
        recordId: receiptNumber,
      });

      return { repayment, loan: updatedLoan };
    });

    res.status(201).json(result);
  } catch (error) {
    console.error('Repayment error:', error);
    res.status(500).json({ error: 'Failed to record repayment.' });
  }
});

// Controlled Payment Reversal (never deletes!)
app.post('/api/repayments/:id/reverse', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    if (!(await assertSensitiveAction(user, 'REVERSE_PAYMENT', res, String(id)))) {
      return;
    }
    const [orig] = await db.select().from(repayments).where(eq(repayments.id, id));
    if (!orig) {
      res.status(404).json({ error: 'Repayment record not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, orig.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    if (orig.isReversed) {
      res.status(400).json({ error: 'This payment has already been reversed.' });
      return;
    }
    const { reason } = req.body;
    if (!reason?.trim()) {
      res.status(400).json({ error: 'Reversal reason is mandatory for audit compliance.' });
      return;
    }

    const [loan] = await db.select().from(loans).where(eq(loans.id, orig.loanId));
    const [account] = await db.select().from(cashAccounts).where(eq(cashAccounts.id, orig.cashAccountId));

    const result = await db.transaction(async (tx) => {
      const [marked] = await tx
        .update(repayments)
        .set({
          isReversed: true,
          reversalReason: String(reason).trim(),
          reversedByName: user.displayName || user.email,
          reversedAt: new Date(),
        })
        .where(eq(repayments.id, orig.id))
        .returning();

      const nextPrinPaid = Math.max(
        0,
        roundMoney(Number(loan.principalPaid) - Number(orig.principalAllocated)),
      ).toFixed(2);
      const nextIntPaid = Math.max(
        0,
        roundMoney(Number(loan.interestPaid) - Number(orig.interestAllocated)),
      ).toFixed(2);
      const nextOutstanding = roundMoney(
        Number(loan.outstandingBalance) + Number(orig.amount),
      ).toFixed(2);

      const [updatedLoan] = await tx
        .update(loans)
        .set({
          principalPaid: nextPrinPaid,
          interestPaid: nextIntPaid,
          outstandingBalance: nextOutstanding,
          status: 'ACTIVE',
        })
        .where(eq(loans.id, loan.id))
        .returning();

      // Roll back schedule payments from last paid installment backwards
      const schedRows = await tx
        .select()
        .from(loanSchedules)
        .where(eq(loanSchedules.loanId, loan.id))
        .orderBy(desc(loanSchedules.installmentNumber));

      let revIntPool = Number(orig.interestAllocated);
      let revPrinPool = Number(orig.principalAllocated);

      for (const s of schedRows) {
        if (revIntPool <= 0 && revPrinPool <= 0) break;
        const paidI = Number(s.interestPaid);
        const paidP = Number(s.principalPaid);
        if (paidI <= 0 && paidP <= 0) continue;

        const subI = roundMoney(Math.min(revIntPool, paidI));
        const subP = roundMoney(Math.min(revPrinPool, paidP));
        revIntPool = roundMoney(revIntPool - subI);
        revPrinPool = roundMoney(revPrinPool - subP);

        const nI = roundMoney(paidI - subI);
        const nP = roundMoney(paidP - subP);
        await tx
          .update(loanSchedules)
          .set({
            interestPaid: nI.toFixed(2),
            principalPaid: nP.toFixed(2),
            status: nI === 0 && nP === 0 ? 'PENDING' : 'PARTIAL',
          })
          .where(eq(loanSchedules.id, s.id));
      }

      const nextAcctBal = roundMoney(Number(account.balance) - Number(orig.amount)).toFixed(2);
      await tx.update(cashAccounts).set({ balance: nextAcctBal }).where(eq(cashAccounts.id, account.id));

      const [je] = await tx
        .insert(journalEntries)
        .values({
          companyId: loan.companyId,
          branchId: loan.branchId,
          entryNumber: `JE-REV-${orig.receiptNumber}`,
          entryDate: getEatTodayIso(),
          occurredAt: new Date(),
          businessDate: getEatTodayIso(),
          dateSource: 'SERVER_ONLINE',
          sourceType: 'REVERSAL',
          sourceId: orig.id,
          memo: `Reversal of ${orig.receiptNumber}: ${reason}`,
          createdByName: user.displayName || user.email,
        })
        .returning();

      const revLines: Array<{
        journalEntryId: number;
        companyId: number;
        accountCode: string;
        accountName: string;
        accountCategory: string;
        debit: string;
        credit: string;
      }> = [
        {
          journalEntryId: je.id,
          companyId: loan.companyId,
          accountCode: account.accountCode,
          accountName: account.accountName,
          accountCategory: 'ASSET',
          debit: '0.00',
          credit: orig.amount,
        },
      ];
      if (Number(orig.principalAllocated) > 0) {
        revLines.push({
          journalEntryId: je.id,
          companyId: loan.companyId,
          accountCode: '1200',
          accountName: 'Loans Receivable',
          accountCategory: 'ASSET',
          debit: orig.principalAllocated,
          credit: '0.00',
        });
      }
      if (Number(orig.interestAllocated) > 0) {
        revLines.push({
          journalEntryId: je.id,
          companyId: loan.companyId,
          accountCode: '4100',
          accountName: 'Loan Interest Income',
          accountCategory: 'INCOME',
          debit: orig.interestAllocated,
          credit: '0.00',
        });
      }
      await tx.insert(journalLines).values(revLines);

      await tx.insert(auditLogs).values({
        companyId: loan.companyId,
        branchId: loan.branchId,
        userId: user.id,
        actorEmail: user.email,
        action: 'REPAYMENT_REVERSED',
        entityType: 'REPAYMENT',
        recordId: orig.receiptNumber,
        beforeValue: JSON.stringify({ outstandingBalance: loan.outstandingBalance, isReversed: false }),
        afterValue: JSON.stringify({ outstandingBalance: nextOutstanding, isReversed: true, reason }),
      });

      return { repayment: marked, loan: updatedLoan };
    });

    res.json(result);
  } catch (error) {
    console.error('Reversal error:', error);
    res.status(500).json({ error: 'Failed to reverse repayment.' });
  }
});

// Close fully paid loan + release collateral
app.post('/api/loans/:id/close', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const loanId = Number(req.params.id);
    if (!(await assertSensitiveAction(user, 'CLOSE_LOAN', res, String(loanId)))) {
      return;
    }
    const [loan] = await db.select().from(loans).where(eq(loans.id, loanId));
    if (!loan) {
      res.status(404).json({ error: 'Loan not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, loan.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    if (Number(loan.outstandingBalance) > 0.01) {
      res.status(400).json({ error: 'Loan cannot be closed while an outstanding balance remains.' });
      return;
    }

    const updated = await db.transaction(async (tx) => {
      const [closed] = await tx
        .update(loans)
        .set({ status: 'CLOSED', closedAt: new Date() })
        .where(eq(loans.id, loan.id))
        .returning();

      await tx
        .update(collaterals)
        .set({ status: 'RELEASED' })
        .where(eq(collaterals.loanApplicationId, loan.applicationId));

      await tx.insert(auditLogs).values({
        companyId: loan.companyId,
        branchId: loan.branchId,
        userId: user.id,
        actorEmail: user.email,
        action: 'LOAN_CLOSED',
        entityType: 'LOAN',
        recordId: loan.loanNumber,
        beforeValue: JSON.stringify({ status: loan.status }),
        afterValue: JSON.stringify({ status: 'CLOSED' }),
      });

      return closed;
    });

    res.json({ loan: updated });
  } catch (error) {
    console.error('Close loan error:', error);
    res.status(500).json({ error: 'Failed to close loan.' });
  }
});

// Record Office Transaction (Office Expense, Bank Charge, Bank Transfer Expense, or Office Income)
// Admin: Move a mistaken loan to Data Recovery (refund cash/bank, reverse GL, remove schedules/disbursement/app so Loan Officer can re-enter)
app.delete('/api/loans/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (!isCompanyOwnerOrAdminRole(user.role) && !isRootMandateRole(user.role) && !isPlatformAdminRole(user.role)) {
      res.status(403).json({ error: 'Only Company Admin, Company Owner, or root_mandate can remove a mistaken loan for recovery.' });
      return;
    }

    const loanId = Number(req.params.id);
    if (!loanId || Number.isNaN(loanId)) {
      res.status(400).json({ error: 'Invalid loan ID.' });
      return;
    }

    const [loan] = await db.select().from(loans).where(eq(loans.id, loanId));
    if (!loan) {
      res.status(404).json({ error: 'Loan record not found.' });
      return;
    }

    const scope = resolveCompanyScope(user, loan.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const activeRepays = await db
      .select({ id: repayments.id, receiptNumber: repayments.receiptNumber })
      .from(repayments)
      .where(and(eq(repayments.loanId, loan.id), eq(repayments.isReversed, false)));
    if (activeRepays.length > 0) {
      res.status(400).json({
        error: `This loan has ${activeRepays.length} active repayment receipt(s) (${activeRepays.map((r) => r.receiptNumber).slice(0, 3).join(', ')}). Reverse all repayments first before moving the loan to Data Recovery.`,
      });
      return;
    }

    const reason = String((req.body as { reason?: string } | undefined)?.reason || '').trim() || 'Mistaken entry removed for re-entry';
    const todayIso = getEatTodayIso();
    const nowUtc = new Date();

    const summary = await db.transaction(async (tx) => {
      const [cust] = await tx.select().from(customers).where(eq(customers.id, loan.customerId));
      const [appRow] = await tx.select().from(loanApplications).where(eq(loanApplications.id, loan.applicationId));
      const schedRows = await tx.select().from(loanSchedules).where(eq(loanSchedules.loanId, loan.id));
      const disbRows = await tx.select().from(disbursements).where(eq(disbursements.loanId, loan.id));
      const assessRows = appRow
        ? await tx.select().from(loanAssessments).where(eq(loanAssessments.applicationId, appRow.id))
        : [];
      const approvalRows = appRow
        ? await tx.select().from(loanApprovals).where(eq(loanApprovals.applicationId, appRow.id))
        : [];

      const custName = cust ? [cust.firstName, cust.lastName].filter(Boolean).join(' ') : 'Unknown';
      const label = `${loan.loanNumber} — ${custName} (${loan.principal})`;

      const refunds: Array<{ cashAccountId: number; accountCode: string; amount: string }> = [];
      let totalRefunded = 0;

      for (const d of disbRows) {
        const amt = roundMoney(Number(d.amount || 0));
        if (amt <= 0) continue;
        const [acc] = await tx.select().from(cashAccounts).where(eq(cashAccounts.id, d.cashAccountId));
        if (acc) {
          const nextBal = roundMoney(Number(acc.balance || 0) + amt).toFixed(2);
          await tx.update(cashAccounts).set({ balance: nextBal }).where(eq(cashAccounts.id, acc.id));
          totalRefunded = roundMoney(totalRefunded + amt);
          refunds.push({ cashAccountId: acc.id, accountCode: acc.accountCode, amount: amt.toFixed(2) });

          const [je] = await tx
            .insert(journalEntries)
            .values({
              companyId: loan.companyId,
              branchId: loan.branchId,
              entryNumber: `JE-LREC-${loan.loanNumber}-${Date.now().toString().slice(-4)}`,
              entryDate: todayIso,
              occurredAt: nowUtc,
              businessDate: todayIso,
              dateSource: 'SERVER',
              isBackdated: false,
              sourceType: 'LOAN_RECOVERY_REVERSAL',
              sourceId: loan.id,
              memo: `Loan ${loan.loanNumber} moved to Data Recovery (refund ${amt.toFixed(2)} to ${acc.accountCode}): ${reason}`,
              createdByName: user.displayName || user.username || user.email,
            })
            .returning();

          await tx.insert(journalLines).values([
            {
              journalEntryId: je.id,
              companyId: loan.companyId,
              accountCode: acc.accountCode,
              accountName: acc.accountName,
              accountCategory: 'ASSET',
              debit: amt.toFixed(2),
              credit: '0.00',
            },
            {
              journalEntryId: je.id,
              companyId: loan.companyId,
              accountCode: '1200',
              accountName: 'Loans Receivable',
              accountCategory: 'ASSET',
              debit: '0.00',
              credit: amt.toFixed(2),
            },
          ]);
        }
      }

      await tx.insert(deletedRecords).values({
        companyId: loan.companyId,
        branchId: loan.branchId,
        entityType: 'LOAN',
        entityId: loan.id,
        recordLabel: label,
        snapshotJson: JSON.stringify({
          loan,
          application: appRow ?? null,
          schedules: schedRows,
          disbursements: disbRows,
          assessments: assessRows,
          approvals: approvalRows,
          refunds,
          reason,
        }),
        deletedByEmail: user.username || user.email,
        deletedByName: user.displayName || user.username || user.email,
      });

      // Remove linked records in FK-safe order so the Loan Officer can re-enter cleanly
      await tx.delete(collectionLogs).where(eq(collectionLogs.loanId, loan.id));
      await tx.delete(repayments).where(eq(repayments.loanId, loan.id));
      await tx.delete(loanSchedules).where(eq(loanSchedules.loanId, loan.id));
      await tx.delete(disbursements).where(eq(disbursements.loanId, loan.id));
      await tx.delete(loans).where(eq(loans.id, loan.id));

      if (appRow) {
        await tx
          .update(collaterals)
          .set({ loanApplicationId: null })
          .where(eq(collaterals.loanApplicationId, appRow.id));
        await tx.delete(loanAssessments).where(eq(loanAssessments.applicationId, appRow.id));
        await tx.delete(loanApprovals).where(eq(loanApprovals.applicationId, appRow.id));
        await tx.delete(loanApplications).where(eq(loanApplications.id, appRow.id));
      }

      await tx.insert(auditLogs).values({
        companyId: loan.companyId,
        branchId: loan.branchId,
        userId: user.id,
        actorEmail: user.username || user.email,
        action: 'LOAN_MOVED_TO_RECOVERY',
        entityType: 'LOAN',
        recordId: loan.loanNumber,
        beforeValue: JSON.stringify({
          loanNumber: loan.loanNumber,
          principal: loan.principal,
          totalPayable: loan.totalPayable,
          outstandingBalance: loan.outstandingBalance,
          businessDate: loan.businessDate || loan.disbursedDate,
          status: loan.status,
        }),
        afterValue: JSON.stringify({
          status: 'MOVED_TO_RECOVERY',
          totalRefunded: totalRefunded.toFixed(2),
          refunds,
          reason,
        }),
      });

      return { loanNumber: loan.loanNumber, totalRefunded: totalRefunded.toFixed(2), refunds };
    });

    res.json({ recovered: true, ...summary });
  } catch (error) {
    console.error('Move loan to recovery error:', error);
    res.status(500).json({ error: 'Failed to move loan to Data Recovery.' });
  }
});

app.post('/api/expenses', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (!(await assertMidAdminCrud(user, 'finance', 'CREATE', res))) {
      return;
    }
    const {
      companyId,
      branchId,
      cashAccountId,
      transactionType,
      category,
      description,
      amount,
      expenseDate,
      receiptName,
      receiptMime,
      receiptDataUrl,
    } = req.body;
    const scope = resolveCompanyScope(user, companyId);
    if (!scope.allowed || !companyId || !branchId || !cashAccountId) {
      res.status(403).json({ error: scope.error ?? 'Company, branch, and account are required.' });
      return;
    }
    const receiptCheck = validateDataUrlAttachment(
      receiptDataUrl,
      receiptMime,
      ALLOWED_RECEIPT_MIMES,
      2 * 1024 * 1024,
      'Receipt attachment',
    );
    if (!receiptCheck.ok) {
      res.status(400).json({ error: receiptCheck.error });
      return;
    }
    const safeReceiptName = String(receiptName || '').trim().replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120);

    const amt = roundMoney(Number(amount));
    if (amt <= 0 || !category?.trim() || !description?.trim()) {
      res.status(400).json({ error: 'Category, description, and positive amount are required.' });
      return;
    }
    const [account] = await db
      .select()
      .from(cashAccounts)
      .where(and(eq(cashAccounts.id, Number(cashAccountId)), eq(cashAccounts.companyId, Number(companyId))));
    if (!account) {
      res.status(400).json({ error: 'Account does not belong to selected company.' });
      return;
    }
    if (account.branchId !== Number(branchId)) {
      res.status(400).json({
        error: 'Selected account belongs to a different branch. Each branch can only use its own Vault Cash and Bank Account.',
      });
      return;
    }

    const isIncome = transactionType === 'OFFICE_INCOME' || String(category).toLowerCase().includes('income');
    if (!isIncome && Number(account.balance) < amt) {
      res.status(400).json({ error: 'Insufficient balance in selected cash/bank account.' });
      return;
    }

    const effectiveCategory =
      transactionType === 'BANK_CHARGE'
        ? 'Bank Charges'
        : transactionType === 'BANK_TRANSFER_EXPENSE'
          ? 'Bank Transfer Charges'
          : transactionType === 'OFFICE_INCOME' && !String(category).toLowerCase().includes('income')
            ? `Office Income - ${String(category).trim()}`
            : String(category).trim();

    const [comp] = await db.select().from(companies).where(eq(companies.id, Number(companyId)));
    const existingExp = await db.select().from(expenses).where(eq(expenses.companyId, Number(companyId)));
    const voucherNumber = `${comp?.companyCode ?? 'CO'}-${isIncome ? 'INC' : 'EXP'}-${String(existingExp.length + 1).padStart(4, '0')}`;
    const dateCtx = await enforceTransactionDate({
      user,
      companyId: Number(companyId),
      branchId: Number(branchId),
      entityType: 'EXPENSE',
      body: req.body as Record<string, unknown>,
      legacyDateField: 'expenseDate',
      res,
    });
    if (!dateCtx) return;
    const expDate = dateCtx.businessDate;

    const created = await db.transaction(async (tx) => {
      const [exp] = await tx
        .insert(expenses)
        .values({
          companyId: Number(companyId),
          branchId: Number(branchId),
          cashAccountId: account.id,
          voucherNumber,
          category: effectiveCategory,
          description: String(description).trim(),
          amount: amt.toFixed(2),
          expenseDate: expDate,
          occurredAt: dateCtx.occurredAt,
          businessDate: dateCtx.businessDate,
          originalBusinessDate: dateCtx.originalBusinessDate,
          dateSource: dateCtx.dateSource,
          isBackdated: dateCtx.isBackdated,
          backdateReason: dateCtx.backdateReason,
          deviceCreatedAt: dateCtx.deviceCreatedAt,
          serverReceivedAt: dateCtx.serverReceivedAt,
          recordedByName: user.displayName || user.email,
          receiptName: receiptCheck.dataUrl ? safeReceiptName || 'receipt' : '',
          receiptMime: receiptCheck.mime,
          receiptDataUrl: receiptCheck.dataUrl,
        })
        .returning();

      const nextBal = isIncome
        ? roundMoney(Number(account.balance) + amt).toFixed(2)
        : roundMoney(Number(account.balance) - amt).toFixed(2);
      await tx.update(cashAccounts).set({ balance: nextBal }).where(eq(cashAccounts.id, account.id));

      const [je] = await tx
        .insert(journalEntries)
        .values({
          companyId: Number(companyId),
          branchId: Number(branchId),
          entryNumber: `JE-${voucherNumber}`,
          entryDate: expDate,
          occurredAt: dateCtx.occurredAt,
          businessDate: dateCtx.businessDate,
          originalBusinessDate: dateCtx.originalBusinessDate,
          dateSource: dateCtx.dateSource,
          isBackdated: dateCtx.isBackdated,
          backdateReason: dateCtx.backdateReason,
          sourceType: isIncome ? 'OFFICE_INCOME' : 'EXPENSE',
          sourceId: exp.id,
          memo: `${effectiveCategory}: ${description}`,
          createdByName: user.displayName || user.email,
        })
        .returning();

      if (isIncome) {
        await tx.insert(journalLines).values([
          {
            journalEntryId: je.id,
            companyId: Number(companyId),
            accountCode: account.accountCode,
            accountName: account.accountName,
            accountCategory: 'ASSET',
            debit: amt.toFixed(2),
            credit: '0.00',
          },
          {
            journalEntryId: je.id,
            companyId: Number(companyId),
            accountCode: '4200',
            accountName: 'Other Operating Income',
            accountCategory: 'INCOME',
            debit: '0.00',
            credit: amt.toFixed(2),
          },
        ]);
      } else {
        const expAcctCode =
          transactionType === 'BANK_CHARGE' || transactionType === 'BANK_TRANSFER_EXPENSE'
            ? '5200'
            : '5100';
        const expAcctName =
          transactionType === 'BANK_TRANSFER_EXPENSE'
            ? 'Bank Transfer Charges'
            : transactionType === 'BANK_CHARGE'
              ? 'Bank Charges'
              : 'Branch Operating Expenses';

        await tx.insert(journalLines).values([
          {
            journalEntryId: je.id,
            companyId: Number(companyId),
            accountCode: expAcctCode,
            accountName: expAcctName,
            accountCategory: 'EXPENSE',
            debit: amt.toFixed(2),
            credit: '0.00',
          },
          {
            journalEntryId: je.id,
            companyId: Number(companyId),
            accountCode: account.accountCode,
            accountName: account.accountName,
            accountCategory: 'ASSET',
            debit: '0.00',
            credit: amt.toFixed(2),
          },
        ]);
      }

      await tx.insert(auditLogs).values({
        companyId: Number(companyId),
        branchId: Number(branchId),
        userId: user.id,
        actorEmail: user.email,
        action: isIncome ? 'OFFICE_INCOME_POSTED' : 'EXPENSE_POSTED',
        entityType: 'EXPENSE',
        recordId: voucherNumber,
        afterValue: JSON.stringify({ amount: amt.toFixed(2), category: effectiveCategory, businessDate: dateCtx.businessDate, isBackdated: dateCtx.isBackdated }),
      });

      await recordBackdateAuditIfNeeded(tx, {
        dateCtx,
        user,
        companyId: Number(companyId),
        branchId: Number(branchId),
        entityType: 'EXPENSE',
        recordId: voucherNumber,
      });

      return exp;
    });

    res.status(201).json({ expense: created });
  } catch (error) {
    console.error('Expense error:', error);
    res.status(500).json({ error: 'Failed to post office transaction.' });
  }
});

// Branch or Linked Intercompany Transfer
app.post('/api/transfers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (!(await assertSensitiveAction(user, 'TREASURY_TRANSFER', res, 'TRANSFER'))) {
      return;
    }
    const {
      fromAccountId,
      toAccountId,
      amount,
      reference,
      notes,
      transferDate,
      transferMode,
      companyId: reqCompanyId,
      sourceBranchId: reqSourceBranchId,
      targetBranchId: reqTargetBranchId,
      receiptName,
      receiptMime,
      receiptDataUrl,
    } = req.body;
    const receiptCheck = validateDataUrlAttachment(
      receiptDataUrl,
      receiptMime,
      ALLOWED_RECEIPT_MIMES,
      2 * 1024 * 1024,
      'Transfer receipt attachment',
    );
    if (!receiptCheck.ok) {
      res.status(400).json({ error: receiptCheck.error });
      return;
    }
    const safeReceiptName = String(receiptName || '').trim().replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120);
    const amt = roundMoney(Number(amount));
    if (amt <= 0) {
      res.status(400).json({ error: 'A positive transfer amount is required.' });
      return;
    }

    const isBankAccount = (a: typeof cashAccounts.$inferSelect) =>
      a.accountType === 'BANK_ACCOUNT' || a.accountType === 'MOBILE_MONEY';
    const isCashAccount = (a: typeof cashAccounts.$inferSelect) =>
      a.accountType === 'TELLER_TILL' || a.accountType === 'VAULT_CASH';

    let fromAcc: typeof cashAccounts.$inferSelect | undefined;
    let toAcc: typeof cashAccounts.$inferSelect | undefined;
    let resolvedReference = String(reference || '').trim();
    let resolvedNotes = String(notes || '').trim();

    if (
      transferMode === 'BANK_TO_CASH' ||
      transferMode === 'CASH_TO_BANK' ||
      transferMode === 'TRANSFER_TO_BRANCH'
    ) {
      const targetCompanyId = Number(reqCompanyId || user.companyId || 0);
      if (!targetCompanyId) {
        res.status(400).json({ error: 'Active company is required for transfer.' });
        return;
      }
      const modeScope = resolveCompanyScope(user, targetCompanyId);
      if (!modeScope.allowed) {
        res.status(403).json({ error: modeScope.error });
        return;
      }

      const compBranches = await db
        .select()
        .from(branches)
        .where(eq(branches.companyId, targetCompanyId));
      const compAccounts = await db
        .select()
        .from(cashAccounts)
        .where(eq(cashAccounts.companyId, targetCompanyId));

      const sourceBranch =
        compBranches.find((b) => b.id === Number(reqSourceBranchId)) ||
        compBranches.find((b) => b.id === Number(user.branchId)) ||
        compBranches.find(
          (b) => /hq|head/i.test(b.branchCode) || /hq|head\s*office/i.test(b.branchName),
        ) ||
        compBranches[0];

      if (!sourceBranch) {
        res.status(404).json({ error: 'Source branch not found for this company.' });
        return;
      }

      const [compRow] = await db
        .select()
        .from(companies)
        .where(eq(companies.id, targetCompanyId));
      const compCurrency = compRow?.currency || 'TZS';

      const findOrCreateBranchAccount = async (
        branchRow: typeof branches.$inferSelect,
        kind: 'BANK' | 'CASH',
      ) => {
        const existingExact =
          kind === 'BANK'
            ? compAccounts.find((a) => a.branchId === branchRow.id && a.accountType === 'BANK_ACCOUNT') ||
              compAccounts.find((a) => a.branchId === branchRow.id && isBankAccount(a))
            : compAccounts.find((a) => a.branchId === branchRow.id && a.accountType === 'VAULT_CASH') ||
              compAccounts.find((a) => a.branchId === branchRow.id && isCashAccount(a));
        if (existingExact) return existingExact;

        const existingCount = compAccounts.length + Math.floor(Math.random() * 90 + 10);
        const [createdAcc] = await db
          .insert(cashAccounts)
          .values({
            companyId: targetCompanyId,
            branchId: branchRow.id,
            accountCode: kind === 'BANK' ? `1020-${branchRow.branchCode}-${existingCount}` : `1010-${branchRow.branchCode}-${existingCount}`,
            accountName: `${branchRow.branchName} ${kind === 'BANK' ? 'Bank Account' : 'Vault Cash'}`,
            accountType: kind === 'BANK' ? 'BANK_ACCOUNT' : 'VAULT_CASH',
            currency: compCurrency,
            balance: '0.00',
          })
          .returning();
        compAccounts.push(createdAcc);
        return createdAcc;
      };

      if (transferMode === 'BANK_TO_CASH') {
        fromAcc = await findOrCreateBranchAccount(sourceBranch, 'BANK');
        toAcc = await findOrCreateBranchAccount(sourceBranch, 'CASH');
        if (!resolvedReference) resolvedReference = `BANK-TO-CASH-${sourceBranch.branchCode}`;
        if (!resolvedNotes) resolvedNotes = `Bank to Cash transfer (${sourceBranch.branchName})`;
      } else if (transferMode === 'CASH_TO_BANK') {
        fromAcc = await findOrCreateBranchAccount(sourceBranch, 'CASH');
        toAcc = await findOrCreateBranchAccount(sourceBranch, 'BANK');
        if (!resolvedReference) resolvedReference = `CASH-TO-BANK-${sourceBranch.branchCode}`;
        if (!resolvedNotes) resolvedNotes = `Cash to Bank transfer (${sourceBranch.branchName})`;
      } else {
        const targetBranch = compBranches.find((b) => b.id === Number(reqTargetBranchId));
        if (!targetBranch) {
          res.status(400).json({ error: 'Please select a destination branch for transfer.' });
          return;
        }
        if (targetBranch.id === sourceBranch.id) {
          res.status(400).json({ error: 'Destination branch must be different from the source branch.' });
          return;
        }
        fromAcc = await findOrCreateBranchAccount(sourceBranch, 'BANK');
        toAcc = await findOrCreateBranchAccount(targetBranch, 'BANK');
        if (!resolvedReference) resolvedReference = `TRF-${sourceBranch.branchCode}-${targetBranch.branchCode}`;
        if (!resolvedNotes) {
          resolvedNotes = `Transfer from ${sourceBranch.branchName} Bank to ${targetBranch.branchName} Bank`;
        }
      }
    } else {
      if (!fromAccountId || !toAccountId || Number(fromAccountId) === Number(toAccountId) || !resolvedReference) {
        res.status(400).json({ error: 'Distinct source/destination accounts, reference, and positive amount are required.' });
        return;
      }
      const [foundFrom] = await db.select().from(cashAccounts).where(eq(cashAccounts.id, Number(fromAccountId)));
      const [foundTo] = await db.select().from(cashAccounts).where(eq(cashAccounts.id, Number(toAccountId)));
      fromAcc = foundFrom;
      toAcc = foundTo;
    }

    if (!fromAcc || !toAcc) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    if (fromAcc.id === toAcc.id) {
      res.status(400).json({ error: 'Source and destination accounts must be distinct.' });
      return;
    }

    const isIntercompany = fromAcc.companyId !== toAcc.companyId;
    if (isIntercompany && !isPlatformAdminRole(user.role)) {
      res.status(403).json({ error: 'Intercompany transfers require root_mandate or Superadmin authorization.' });
      return;
    }
    const scope = resolveCompanyScope(user, fromAcc.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    if (Number(fromAcc.balance) < amt) {
      res.status(400).json({ error: `Insufficient balance in ${fromAcc.accountName}.` });
      return;
    }

    const resolvedTransferType = isIntercompany
      ? 'INTERCOMPANY_TRANSFER'
      : transferMode === 'BANK_TO_CASH' || transferMode === 'CASH_TO_BANK'
        ? transferMode
        : 'BRANCH_TRANSFER';

    const dateCtx = await enforceTransactionDate({
      user,
      companyId: fromAcc.companyId,
      branchId: fromAcc.branchId,
      entityType: 'TRANSFER',
      body: req.body as Record<string, unknown>,
      legacyDateField: 'transferDate',
      res,
    });
    if (!dateCtx) return;
    const trfDate = dateCtx.businessDate;
    const created = await db.transaction(async (tx) => {
      const allTrfs = await tx.select().from(transfers);
      const transferNumber = `${isIntercompany ? 'ICT' : 'TRF'}-2026-${String(allTrfs.length + 1).padStart(4, '0')}`;

      const [trf] = await tx
        .insert(transfers)
        .values({
          fromCompanyId: fromAcc.companyId,
          toCompanyId: toAcc.companyId,
          fromBranchId: fromAcc.branchId,
          toBranchId: toAcc.branchId,
          fromAccountId: fromAcc.id,
          toAccountId: toAcc.id,
          transferNumber,
          transferType: resolvedTransferType,
          amount: amt.toFixed(2),
          reference: resolvedReference,
          notes: resolvedNotes,
          authorizedByName: user.displayName || user.email,
          receiptName: receiptCheck.dataUrl ? safeReceiptName || 'transfer-receipt' : '',
          receiptMime: receiptCheck.mime,
          receiptDataUrl: receiptCheck.dataUrl,
          transferDate: trfDate,
          occurredAt: dateCtx.occurredAt,
          businessDate: dateCtx.businessDate,
          originalBusinessDate: dateCtx.originalBusinessDate,
          dateSource: dateCtx.dateSource,
          isBackdated: dateCtx.isBackdated,
          backdateReason: dateCtx.backdateReason,
          deviceCreatedAt: dateCtx.deviceCreatedAt,
          serverReceivedAt: dateCtx.serverReceivedAt,
        })
        .returning();

      await tx
        .update(cashAccounts)
        .set({ balance: roundMoney(Number(fromAcc.balance) - amt).toFixed(2) })
        .where(eq(cashAccounts.id, fromAcc.id));
      await tx
        .update(cashAccounts)
        .set({ balance: roundMoney(Number(toAcc.balance) + amt).toFixed(2) })
        .where(eq(cashAccounts.id, toAcc.id));

      if (isIntercompany) {
        const [jeFrom] = await tx
          .insert(journalEntries)
          .values({
            companyId: fromAcc.companyId,
            branchId: fromAcc.branchId,
            entryNumber: `JE-${transferNumber}-OUT`,
            entryDate: trfDate,
            occurredAt: dateCtx.occurredAt,
            businessDate: dateCtx.businessDate,
            originalBusinessDate: dateCtx.originalBusinessDate,
            dateSource: dateCtx.dateSource,
            isBackdated: dateCtx.isBackdated,
            backdateReason: dateCtx.backdateReason,
            sourceType: 'TRANSFER',
            sourceId: trf.id,
            memo: `Intercompany transfer out (${transferNumber})`,
            createdByName: user.displayName || user.email,
          })
          .returning();
        await tx.insert(journalLines).values([
          {
            journalEntryId: jeFrom.id,
            companyId: fromAcc.companyId,
            accountCode: '1350',
            accountName: 'Due From Affiliated Company',
            accountCategory: 'ASSET',
            debit: amt.toFixed(2),
            credit: '0.00',
          },
          {
            journalEntryId: jeFrom.id,
            companyId: fromAcc.companyId,
            accountCode: fromAcc.accountCode,
            accountName: fromAcc.accountName,
            accountCategory: 'ASSET',
            debit: '0.00',
            credit: amt.toFixed(2),
          },
        ]);

        const [jeTo] = await tx
          .insert(journalEntries)
          .values({
            companyId: toAcc.companyId,
            branchId: toAcc.branchId,
            entryNumber: `JE-${transferNumber}-IN`,
            entryDate: trfDate,
            occurredAt: dateCtx.occurredAt,
            businessDate: dateCtx.businessDate,
            originalBusinessDate: dateCtx.originalBusinessDate,
            dateSource: dateCtx.dateSource,
            isBackdated: dateCtx.isBackdated,
            backdateReason: dateCtx.backdateReason,
            sourceType: 'TRANSFER',
            sourceId: trf.id,
            memo: `Intercompany transfer in (${transferNumber})`,
            createdByName: user.displayName || user.email,
          })
          .returning();
        await tx.insert(journalLines).values([
          {
            journalEntryId: jeTo.id,
            companyId: toAcc.companyId,
            accountCode: toAcc.accountCode,
            accountName: toAcc.accountName,
            accountCategory: 'ASSET',
            debit: amt.toFixed(2),
            credit: '0.00',
          },
          {
            journalEntryId: jeTo.id,
            companyId: toAcc.companyId,
            accountCode: '2350',
            accountName: 'Due To Affiliated Company',
            accountCategory: 'LIABILITY',
            debit: '0.00',
            credit: amt.toFixed(2),
          },
        ]);
      } else {
        const [jeSame] = await tx
          .insert(journalEntries)
          .values({
            companyId: fromAcc.companyId,
            branchId: fromAcc.branchId,
            entryNumber: `JE-${transferNumber}`,
            entryDate: trfDate,
            occurredAt: dateCtx.occurredAt,
            businessDate: dateCtx.businessDate,
            originalBusinessDate: dateCtx.originalBusinessDate,
            dateSource: dateCtx.dateSource,
            isBackdated: dateCtx.isBackdated,
            backdateReason: dateCtx.backdateReason,
            sourceType: 'TRANSFER',
            sourceId: trf.id,
            memo: `Branch cash transfer ${transferNumber}`,
            createdByName: user.displayName || user.email,
          })
          .returning();
        await tx.insert(journalLines).values([
          {
            journalEntryId: jeSame.id,
            companyId: fromAcc.companyId,
            accountCode: toAcc.accountCode,
            accountName: toAcc.accountName,
            accountCategory: 'ASSET',
            debit: amt.toFixed(2),
            credit: '0.00',
          },
          {
            journalEntryId: jeSame.id,
            companyId: fromAcc.companyId,
            accountCode: fromAcc.accountCode,
            accountName: fromAcc.accountName,
            accountCategory: 'ASSET',
            debit: '0.00',
            credit: amt.toFixed(2),
          },
        ]);
      }

      await tx.insert(auditLogs).values({
        companyId: fromAcc.companyId,
        branchId: fromAcc.branchId,
        userId: user.id,
        actorEmail: user.email,
        action: isIntercompany ? 'INTERCOMPANY_TRANSFER' : 'BRANCH_TRANSFER',
        entityType: 'TRANSFER',
        recordId: transferNumber,
        afterValue: JSON.stringify({ amount: amt.toFixed(2), from: fromAcc.accountCode, to: toAcc.accountCode, businessDate: dateCtx.businessDate, isBackdated: dateCtx.isBackdated }),
      });

      await recordBackdateAuditIfNeeded(tx, {
        dateCtx,
        user,
        companyId: fromAcc.companyId,
        branchId: fromAcc.branchId,
        entityType: 'TRANSFER',
        recordId: transferNumber,
      });

      return trf;
    });

    res.status(201).json({ transfer: created });
  } catch (error) {
    console.error('Transfer error:', error);
    res.status(500).json({ error: 'Failed to execute transfer.' });
  }
});

// Company Admin: Add Nyongeza (Capital Top-Up) or Set Bank Balance directly
app.post('/api/cash-accounts/adjust', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (user.role === 'Loan Officer' || user.role === 'Cashier' || user.role === 'Auditor') {
      res.status(403).json({ error: 'Only Company Admin, Owner, or root_mandate can add Nyongeza or set Bank Balance.' });
      return;
    }

    const { mode, companyId: reqCompanyId, branchId: reqBranchId, cashAccountId, amount, notes } = req.body as {
      mode?: 'NYONGEZA' | 'SET_BANK_BALANCE';
      companyId?: number;
      branchId?: number;
      cashAccountId?: number;
      amount?: number | string;
      notes?: string;
    };

    const targetCompanyId = Number(reqCompanyId || user.companyId || 0);
    if (!targetCompanyId) {
      res.status(400).json({ error: 'Company scope is required.' });
      return;
    }
    const scope = resolveCompanyScope(user, targetCompanyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const numericAmt = roundMoney(Number(amount));
    if (mode !== 'NYONGEZA' && mode !== 'SET_BANK_BALANCE') {
      res.status(400).json({ error: 'Adjustment mode must be NYONGEZA or SET_BANK_BALANCE.' });
      return;
    }
    if (mode === 'NYONGEZA' && numericAmt <= 0) {
      res.status(400).json({ error: 'Nyongeza amount must be greater than zero.' });
      return;
    }
    if (mode === 'SET_BANK_BALANCE' && numericAmt < 0) {
      res.status(400).json({ error: 'Account balance cannot be negative.' });
      return;
    }

    const compAccounts = await db.select().from(cashAccounts).where(eq(cashAccounts.companyId, targetCompanyId));
    const isBank = (a: typeof cashAccounts.$inferSelect) =>
      a.accountType === 'BANK_ACCOUNT' || a.accountType === 'MOBILE_MONEY';
    const requestedBranchId = reqBranchId ? Number(reqBranchId) : null;
    let targetAcc = cashAccountId
      ? compAccounts.find((a) => a.id === Number(cashAccountId))
      : requestedBranchId
        ? mode === 'SET_BANK_BALANCE'
          ? compAccounts.find((a) => a.branchId === requestedBranchId && isBank(a))
          : compAccounts.find((a) => a.branchId === requestedBranchId)
        : mode === 'SET_BANK_BALANCE'
          ? compAccounts.find(isBank)
          : compAccounts[0];

    if (!targetAcc) {
      res.status(404).json({ error: 'Target cash or bank account not found for this branch.' });
      return;
    }
    if (requestedBranchId && targetAcc.branchId !== requestedBranchId) {
      res.status(400).json({
        error: 'Selected account does not belong to the chosen branch. Please select an account belonging to that branch.',
      });
      return;
    }
    const authoritativeBranchId = Number(targetAcc.branchId || requestedBranchId || 0);
    if (!authoritativeBranchId) {
      res.status(400).json({ error: 'Target account must belong to a specific branch.' });
      return;
    }

    const dateCtx = await enforceTransactionDate({
      user,
      companyId: targetCompanyId,
      branchId: authoritativeBranchId,
      entityType: 'CASH_ADJUSTMENT',
      body: req.body as Record<string, unknown>,
      res,
    });
    if (!dateCtx) return;
    const todayIso = dateCtx.businessDate;
    const memoText = String(notes || '').trim() || (mode === 'NYONGEZA' ? 'Nyongeza (Capital Top-Up)' : 'Account Balance Update');

    const result = await db.transaction(async (tx) => {
      const currentBal = roundMoney(Number(targetAcc!.balance || 0));
      const newBal = mode === 'NYONGEZA' ? roundMoney(currentBal + numericAmt) : numericAmt;
      const delta = roundMoney(newBal - currentBal);

      const [updatedAcc] = await tx
        .update(cashAccounts)
        .set({ balance: newBal.toFixed(2) })
        .where(eq(cashAccounts.id, targetAcc!.id))
        .returning();

      const [comp] = await tx.select().from(companies).where(eq(companies.id, targetCompanyId));

      if (mode === 'NYONGEZA') {
        const existingExp = await tx.select().from(expenses).where(eq(expenses.companyId, targetCompanyId));
        const voucherNumber = `${comp?.companyCode ?? 'CO'}-NYZ-${String(existingExp.length + 1).padStart(4, '0')}`;
        await tx.insert(expenses).values({
          companyId: targetCompanyId,
          branchId: authoritativeBranchId,
          cashAccountId: targetAcc!.id,
          voucherNumber,
          category: 'Nyongeza (Capital Top-Up)',
          description: memoText,
          amount: numericAmt.toFixed(2),
          expenseDate: todayIso,
          occurredAt: dateCtx.occurredAt,
          businessDate: dateCtx.businessDate,
          originalBusinessDate: dateCtx.originalBusinessDate,
          dateSource: dateCtx.dateSource,
          isBackdated: dateCtx.isBackdated,
          backdateReason: dateCtx.backdateReason,
          deviceCreatedAt: dateCtx.deviceCreatedAt,
          serverReceivedAt: dateCtx.serverReceivedAt,
          recordedByName: user.displayName || user.email,
        });

        const [je] = await tx
          .insert(journalEntries)
          .values({
            companyId: targetCompanyId,
            branchId: targetAcc!.branchId,
            entryNumber: `JE-${voucherNumber}`,
            entryDate: todayIso,
            occurredAt: dateCtx.occurredAt,
            businessDate: dateCtx.businessDate,
            originalBusinessDate: dateCtx.originalBusinessDate,
            dateSource: dateCtx.dateSource,
            isBackdated: dateCtx.isBackdated,
            backdateReason: dateCtx.backdateReason,
            sourceType: 'CAPITAL_TOPUP',
            sourceId: updatedAcc.id,
            memo: `Nyongeza: ${memoText}`,
            createdByName: user.displayName || user.email,
          })
          .returning();

        await tx.insert(journalLines).values([
          {
            journalEntryId: je.id,
            companyId: targetCompanyId,
            accountCode: targetAcc!.accountCode,
            accountName: targetAcc!.accountName,
            accountCategory: 'ASSET',
            debit: numericAmt.toFixed(2),
            credit: '0.00',
          },
          {
            journalEntryId: je.id,
            companyId: targetCompanyId,
            accountCode: '3010',
            accountName: 'Owner Capital / Nyongeza',
            accountCategory: 'EQUITY',
            debit: '0.00',
            credit: numericAmt.toFixed(2),
          },
        ]);
      } else if (Math.abs(delta) > 0.005) {
        const absDelta = Math.abs(delta);
        const [je] = await tx
          .insert(journalEntries)
          .values({
            companyId: targetCompanyId,
            branchId: targetAcc!.branchId,
            entryNumber: `JE-BAL-${Date.now().toString().slice(-6)}`,
            entryDate: todayIso,
            occurredAt: dateCtx.occurredAt,
            businessDate: dateCtx.businessDate,
            originalBusinessDate: dateCtx.originalBusinessDate,
            dateSource: dateCtx.dateSource,
            isBackdated: dateCtx.isBackdated,
            backdateReason: dateCtx.backdateReason,
            sourceType: 'BALANCE_ADJUSTMENT',
            sourceId: updatedAcc.id,
            memo: `Account balance set from ${currentBal.toFixed(2)} to ${newBal.toFixed(2)}: ${memoText}`,
            createdByName: user.displayName || user.email,
          })
          .returning();

        await tx.insert(journalLines).values([
          {
            journalEntryId: je.id,
            companyId: targetCompanyId,
            accountCode: targetAcc!.accountCode,
            accountName: targetAcc!.accountName,
            accountCategory: 'ASSET',
            debit: delta > 0 ? absDelta.toFixed(2) : '0.00',
            credit: delta < 0 ? absDelta.toFixed(2) : '0.00',
          },
          {
            journalEntryId: je.id,
            companyId: targetCompanyId,
            accountCode: '3000',
            accountName: 'Opening Balance Equity',
            accountCategory: 'EQUITY',
            debit: delta < 0 ? absDelta.toFixed(2) : '0.00',
            credit: delta > 0 ? absDelta.toFixed(2) : '0.00',
          },
        ]);
      }

      await tx.insert(auditLogs).values({
        companyId: targetCompanyId,
        branchId: targetAcc!.branchId,
        userId: user.id,
        actorEmail: user.email,
        action: mode === 'NYONGEZA' ? 'NYONGEZA_ADDED' : 'BANK_BALANCE_UPDATED',
        entityType: 'CASH_ACCOUNT',
        recordId: targetAcc!.accountCode,
        beforeValue: JSON.stringify({ balance: currentBal.toFixed(2) }),
        afterValue: JSON.stringify({ balance: newBal.toFixed(2), mode, notes: memoText, businessDate: dateCtx.businessDate, isBackdated: dateCtx.isBackdated }),
      });

      await recordBackdateAuditIfNeeded(tx, {
        dateCtx,
        user,
        companyId: targetCompanyId,
        branchId: targetAcc!.branchId,
        entityType: 'CASH_ACCOUNT',
        recordId: targetAcc!.accountCode,
      });

      return updatedAcc;
    });

    res.json({ account: result });
  } catch (error) {
    console.error('Cash account adjustment error:', error);
    res.status(500).json({ error: 'Failed to update cash/bank balance.' });
  }
});

// Company Admin: Open / Close Monthly Loans Owed Reporting Period
app.patch('/api/companies/:id/owed-period', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (user.role === 'Loan Officer' || user.role === 'Cashier' || user.role === 'Auditor') {
      res.status(403).json({ error: 'Only Company Admin, Owner, Branch Admin, or root_mandate can manage Loans Owed periods.' });
      return;
    }

    const companyId = Number(req.params.id);
    const scope = resolveCompanyScope(user, companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const [comp] = await db.select().from(companies).where(eq(companies.id, companyId));
    if (!comp) {
      res.status(404).json({ error: 'Company not found.' });
      return;
    }

    const { action, targetMonth, owedMonthEndDay } = req.body as {
      action?: 'CLOSE_AND_NEXT' | 'SET_MONTH' | 'REOPEN_MONTH' | 'SAVE_SETTINGS';
      targetMonth?: string;
      owedMonthEndDay?: number;
    };

    const currentMonth = /^\d{4}-\d{2}$/.test(comp.activeOwedMonth || '')
      ? comp.activeOwedMonth
      : new Date().toISOString().slice(0, 7);

    let closedList: string[] = [];
    try {
      const parsed = JSON.parse(comp.closedOwedMonths || '[]');
      if (Array.isArray(parsed)) closedList = parsed.filter((m): m is string => typeof m === 'string');
    } catch {
      closedList = [];
    }

    let nextActiveMonth = currentMonth;
    let nextMonthEndDay = comp.owedMonthEndDay || 31;
    if (owedMonthEndDay !== undefined) {
      const dayNum = Math.floor(Number(owedMonthEndDay));
      if (Number.isFinite(dayNum) && dayNum >= 1 && dayNum <= 31) {
        nextMonthEndDay = dayNum;
      }
    }

    if (action === 'CLOSE_AND_NEXT') {
      if (!closedList.includes(currentMonth)) {
        closedList.push(currentMonth);
      }
      closedList.sort((a, b) => b.localeCompare(a));
      const [yy, mm] = currentMonth.split('-').map(Number);
      const nextDt = new Date(Date.UTC(yy, mm, 1));
      nextActiveMonth = nextDt.toISOString().slice(0, 7);
    } else if (action === 'SET_MONTH' && targetMonth && /^\d{4}-\d{2}$/.test(targetMonth)) {
      nextActiveMonth = targetMonth;
    } else if (action === 'REOPEN_MONTH' && targetMonth && /^\d{4}-\d{2}$/.test(targetMonth)) {
      closedList = closedList.filter((m) => m !== targetMonth);
      nextActiveMonth = targetMonth;
    }

    const [updated] = await db
      .update(companies)
      .set({
        activeOwedMonth: nextActiveMonth,
        closedOwedMonths: JSON.stringify(closedList),
        owedMonthEndDay: nextMonthEndDay,
      })
      .where(eq(companies.id, companyId))
      .returning();

    await db.insert(auditLogs).values({
      companyId,
      branchId: user.branchId ?? null,
      userId: user.id,
      actorEmail: user.email,
      action: action === 'CLOSE_AND_NEXT' ? 'LOANS_OWED_MONTH_CLOSED' : 'LOANS_OWED_PERIOD_UPDATED',
      entityType: 'COMPANY',
      recordId: comp.companyCode,
      beforeValue: JSON.stringify({ activeOwedMonth: currentMonth }),
      afterValue: JSON.stringify({ activeOwedMonth: nextActiveMonth, closedOwedMonths: closedList, owedMonthEndDay: nextMonthEndDay }),
    });

    res.json({ company: updated });
  } catch (error) {
    console.error('Owed period error:', error);
    res.status(500).json({ error: 'Failed to update Loans Owed period.' });
  }
});

// Collections Workbench Log
app.post('/api/collections', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const { loanId, contactMethod, outcome, promiseToPayDate, promiseAmount, notes } = req.body;
    const [loan] = await db.select().from(loans).where(eq(loans.id, Number(loanId)));
    if (!loan) {
      res.status(404).json({ error: 'Loan not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, loan.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    if (!outcome?.trim() || !notes?.trim()) {
      res.status(400).json({ error: 'Collection outcome and notes are required.' });
      return;
    }

    const [created] = await db
      .insert(collectionLogs)
      .values({
        companyId: loan.companyId,
        branchId: loan.branchId,
        loanId: loan.id,
        customerId: loan.customerId,
        contactMethod: contactMethod || 'CALL',
        outcome: String(outcome).trim(),
        promiseToPayDate: String(promiseToPayDate || ''),
        promiseAmount: roundMoney(Number(promiseAmount || 0)).toFixed(2),
        notes: String(notes).trim(),
        officerName: user.displayName || user.email,
      })
      .returning();

    res.status(201).json({ collectionLog: created });
  } catch (error) {
    console.error('Collection log error:', error);
    res.status(500).json({ error: 'Failed to save collection follow-up.' });
  }
});

// Advertised Customers / Lead Outreach Pipeline
app.post('/api/advertised-customers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const {
      companyId,
      branchId,
      fullName,
      phone,
      nationalId,
      occupation,
      campaignSource,
      requestedAmount,
      followUpDate,
      notes,
    } = req.body;
    const scope = resolveCompanyScope(user, companyId);
    if (!scope.allowed || !companyId || !branchId) {
      res.status(403).json({ error: scope.error ?? 'Company and branch are required.' });
      return;
    }
    if (!fullName?.trim() || !phone?.trim()) {
      res.status(400).json({ error: 'Prospect full name and phone number are required.' });
      return;
    }
    const [created] = await db
      .insert(advertisedCustomers)
      .values({
        companyId: Number(companyId),
        branchId: Number(branchId),
        fullName: String(fullName).trim(),
        phone: String(phone).trim(),
        nationalId: String(nationalId || '').trim(),
        occupation: String(occupation || '').trim(),
        campaignSource: String(campaignSource || 'Walk-In / Referral').trim(),
        requestedAmount: roundMoney(Number(requestedAmount || 0)).toFixed(2),
        assignedOfficer: user.displayName || user.email,
        followUpDate: String(followUpDate || '2026-12-15'),
        notes: String(notes || '').trim(),
        status: 'NEW',
      })
      .returning();

    await db.insert(auditLogs).values({
      companyId: created.companyId,
      branchId: created.branchId,
      userId: user.id,
      actorEmail: user.email,
      action: 'ADVERTISED_CUSTOMER_CREATED',
      entityType: 'ADVERTISED_CUSTOMER',
      recordId: String(created.id),
      afterValue: JSON.stringify({ fullName: created.fullName, phone: created.phone }),
    });

    res.status(201).json({ advertisedCustomer: created });
  } catch (error) {
    console.error('Create advertised customer error:', error);
    res.status(500).json({ error: 'Failed to save advertised customer lead.' });
  }
});

app.patch('/api/advertised-customers/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    const [existing] = await db.select().from(advertisedCustomers).where(eq(advertisedCustomers.id, id));
    if (!existing) {
      res.status(404).json({ error: 'Prospect record not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, existing.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    const { status, notes, followUpDate } = req.body;
    const [updated] = await db
      .update(advertisedCustomers)
      .set({
        status: status ? String(status) : existing.status,
        notes: notes !== undefined ? String(notes).trim() : existing.notes,
        followUpDate: followUpDate !== undefined ? String(followUpDate) : existing.followUpDate,
      })
      .where(eq(advertisedCustomers.id, id))
      .returning();

    res.json({ advertisedCustomer: updated });
  } catch (error) {
    console.error('Update advertised customer error:', error);
    res.status(500).json({ error: 'Failed to update prospect.' });
  }
});

app.post('/api/advertised-customers/:id/convert', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    const [lead] = await db.select().from(advertisedCustomers).where(eq(advertisedCustomers.id, id));
    if (!lead) {
      res.status(404).json({ error: 'Advertised prospect not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, lead.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    if (lead.status === 'CONVERTED' && lead.convertedCustomerId) {
      res.status(400).json({ error: 'Prospect is already converted to an official customer.' });
      return;
    }

    const { nationalId, address, occupation, dateOfBirth, gender } = req.body;
    const finalNationalId = String(nationalId || lead.nationalId || '').trim();
    const finalAddress = String(address || '').trim();
    const finalOccupation = String(occupation || lead.occupation || '').trim();

    if (!finalNationalId || !finalAddress || !finalOccupation) {
      res.status(400).json({
        error: 'National ID, residential address, and occupation are required to convert a prospect into a customer.',
      });
      return;
    }

    const dup = await db
      .select()
      .from(customers)
      .where(and(eq(customers.companyId, lead.companyId), eq(customers.nationalId, finalNationalId)));
    if (dup.length > 0) {
      res.status(409).json({
        error: `Duplicate National ID ${finalNationalId} already belongs to ${dup[0].customerNumber}.`,
      });
      return;
    }

    const parts = lead.fullName.trim().split(/\s+/);
    const firstName = parts[0] || lead.fullName;
    const lastName = parts.length > 1 ? parts.slice(1).join(' ') : 'Client';

    const result = await db.transaction(async (tx) => {
      const [comp] = await tx.select().from(companies).where(eq(companies.id, lead.companyId));
      const existingCount = await tx
        .select()
        .from(customers)
        .where(eq(customers.companyId, lead.companyId));
      const customerNumber = `${comp?.companyCode ?? 'CO'}-CUST-${String(existingCount.length + 1).padStart(4, '0')}`;

      const [cust] = await tx
        .insert(customers)
        .values({
          companyId: lead.companyId,
          branchId: lead.branchId,
          customerNumber,
          firstName,
          middleName: '',
          lastName,
          dateOfBirth: String(dateOfBirth || '1990-01-01'),
          gender: String(gender || 'Unspecified'),
          nationalId: finalNationalId,
          phone: lead.phone,
          address: finalAddress,
          occupation: finalOccupation,
          documentNotes: `Converted from advertised lead (${lead.campaignSource})`,
          registeredBy: user.displayName || user.email,
          registrationDate: getEatTodayIso(),
        })
        .returning();

      const [updatedLead] = await tx
        .update(advertisedCustomers)
        .set({
          status: 'CONVERTED',
          nationalId: finalNationalId,
          occupation: finalOccupation,
          convertedCustomerId: cust.id,
        })
        .where(eq(advertisedCustomers.id, lead.id))
        .returning();

      await tx.insert(auditLogs).values({
        companyId: lead.companyId,
        branchId: lead.branchId,
        userId: user.id,
        actorEmail: user.email,
        action: 'PROSPECT_CONVERTED_TO_CUSTOMER',
        entityType: 'CUSTOMER',
        recordId: cust.customerNumber,
        afterValue: JSON.stringify({ leadId: lead.id, customerId: cust.id }),
      });

      return { customer: cust, advertisedCustomer: updatedLead };
    });

    res.status(201).json(result);
  } catch (error) {
    console.error('Convert prospect error:', error);
    res.status(500).json({ error: 'Failed to convert prospect to customer.' });
  }
});

// Message Center (Internal Branch Memos & Customer SMS Reminders)
app.post('/api/messages', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const {
      companyId,
      branchId,
      recipientType,
      recipientName,
      recipientAddress,
      customerId,
      loanId,
      subject,
      body,
      channel,
    } = req.body;

    const scope = resolveCompanyScope(user, companyId);
    if (!scope.allowed || !companyId) {
      res.status(403).json({ error: scope.error ?? 'Company ID is required.' });
      return;
    }
    if (!recipientName?.trim() || !subject?.trim() || !body?.trim()) {
      res.status(400).json({ error: 'Recipient, subject, and message body are required.' });
      return;
    }

    const [created] = await db
      .insert(messages)
      .values({
        companyId: Number(companyId),
        branchId: branchId ? Number(branchId) : null,
        senderEmail: user.email,
        senderName: user.displayName || user.email,
        recipientType: recipientType || 'STAFF',
        recipientName: String(recipientName).trim(),
        recipientAddress: String(recipientAddress || '').trim(),
        customerId: customerId ? Number(customerId) : null,
        loanId: loanId ? Number(loanId) : null,
        subject: String(subject).trim(),
        body: String(body).trim(),
        channel: channel || 'INTERNAL',
        isRead: false,
      })
      .returning();

    await db.insert(auditLogs).values({
      companyId: created.companyId,
      branchId: created.branchId,
      userId: user.id,
      actorEmail: user.email,
      action: created.channel === 'SMS' ? 'CUSTOMER_SMS_DISPATCHED' : 'INTERNAL_MESSAGE_SENT',
      entityType: 'MESSAGE',
      recordId: String(created.id),
      afterValue: JSON.stringify({ recipient: created.recipientName, channel: created.channel }),
    });

    res.status(201).json({ message: created });
  } catch (error) {
    console.error('Send message error:', error);
    res.status(500).json({ error: 'Failed to send message.' });
  }
});

app.patch('/api/messages/:id/read', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const id = Number(req.params.id);
    const [existing] = await db.select().from(messages).where(eq(messages.id, id));
    if (!existing) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, existing.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    const [updated] = await db
      .update(messages)
      .set({ isRead: true })
      .where(eq(messages.id, id))
      .returning();

    res.json({ message: updated });
  } catch (error) {
    console.error('Read message error:', error);
    res.status(500).json({ error: 'Failed to mark message as read.' });
  }
});

// Employee Management & Loan Officer Invitation (Blocked for Loan Officers)
app.post('/api/employees', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (!(await assertSensitiveAction(user, 'MANAGE_STAFF', res, 'EMP_CREATE'))) {
      return;
    }

    const { companyId, branchId, assignedBranchIds, fullName, username, email, password, phone, jobTitle, role, hiredDate } = req.body;
    const scope = resolveCompanyScope(user, companyId);
    if (!scope.allowed || !companyId || !branchId) {
      res.status(403).json({ error: scope.error ?? 'Company and branch are required.' });
      return;
    }
    if (!fullName?.trim() || !email?.trim() || !jobTitle?.trim()) {
      res.status(400).json({ error: 'Full name, email, and job title are required.' });
      return;
    }
    const rawPassword = typeof password === 'string' ? password : '';
    if (rawPassword && rawPassword.length < 6) {
      res.status(400).json({ error: 'Employee password must be at least 6 characters long.' });
      return;
    }
    const cleanUsername = typeof username === 'string' && username.trim() ? username.trim() : null;
    if (cleanUsername) {
      const taken = await db
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(sql`lower(${users.username}) = ${cleanUsername.toLowerCase()}`)
        .limit(1);
      if (taken.length > 0 && taken[0].email.toLowerCase() !== String(email).trim().toLowerCase()) {
        res.status(409).json({ error: `Username "${cleanUsername}" is already taken.` });
        return;
      }
    }

    const targetCompanyId = Number(companyId);
    const targetBranchId = Number(branchId);
    const [branchRow] = await db
      .select()
      .from(branches)
      .where(and(eq(branches.id, targetBranchId), eq(branches.companyId, targetCompanyId)));
    if (!branchRow) {
      res.status(400).json({ error: 'Selected branch does not belong to the target company.' });
      return;
    }

    const targetRole = String(role || 'Loan Officer').trim();
    if (!isPlatformAdminRole(user.role) && isPlatformAdminRole(targetRole)) {
      res.status(403).json({ error: 'Only root_mandate can assign root_mandate or Superadmin access.' });
      return;
    }

    const normEmail = String(email).trim().toLowerCase();
    if (normEmail === 'root_mandate@system.local') {
      res.status(400).json({ error: 'Cannot overwrite the designated root_mandate account.' });
      return;
    }

    // Staff added by Company Admin or root_mandate are active immediately (no root_mandate approval wait)
    const initialStatus = 'ACTIVE';

    const requestedAssigned = parseAssignedBranchIds(assignedBranchIds, targetBranchId);
    const validCompanyBranches = await db
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.companyId, targetCompanyId), inArray(branches.id, requestedAssigned)));
    const validAssignedIds = validCompanyBranches.map((b) => b.id);
    if (validAssignedIds.length === 0) {
      validAssignedIds.push(targetBranchId);
    }
    const assignedBranchIdsJson = JSON.stringify(validAssignedIds);

    const result = await db.transaction(async (tx) => {
      const [comp] = await tx.select().from(companies).where(eq(companies.id, targetCompanyId));
      const existingEmps = await tx
        .select()
        .from(employees)
        .where(eq(employees.companyId, targetCompanyId));
      const employeeCode = `${comp?.companyCode ?? 'CO'}-EMP-${String(existingEmps.length + 1).padStart(3, '0')}`;

      const [emp] = await tx
        .insert(employees)
        .values({
          companyId: targetCompanyId,
          branchId: validAssignedIds[0],
          assignedBranchIds: assignedBranchIdsJson,
          employeeCode,
          fullName: String(fullName).trim(),
          email: normEmail,
          phone: String(phone || '').trim(),
          jobTitle: String(jobTitle).trim(),
          role: targetRole,
          status: initialStatus,
          hiredDate: hiredDate || getEatTodayIso(),
        })
        .returning();

      const existingUser = await tx
        .select()
        .from(users)
        .where(sql`lower(${users.email}) = ${normEmail}`)
        .limit(1);

      const nextPasswordHash = rawPassword ? hashPassword(rawPassword) : undefined;
      if (existingUser.length > 0) {
        await tx
          .update(users)
          .set({
            companyId: targetCompanyId,
            branchId: validAssignedIds[0],
            assignedBranchIds: assignedBranchIdsJson,
            role: targetRole,
            status: initialStatus,
            displayName: String(fullName).trim(),
            ...(cleanUsername ? { username: cleanUsername } : {}),
            ...(nextPasswordHash ? { passwordHash: nextPasswordHash } : {}),
          })
          .where(eq(users.id, existingUser[0].id));
      } else {
        await tx.insert(users).values({
          uid: `pending:${normEmail}`,
          username: cleanUsername ?? '',
          email: normEmail,
          passwordHash: nextPasswordHash ?? '',
          displayName: String(fullName).trim(),
          role: targetRole,
          companyId: targetCompanyId,
          branchId: validAssignedIds[0],
          assignedBranchIds: assignedBranchIdsJson,
          status: initialStatus,
        });
      }

      await tx.insert(auditLogs).values({
        companyId: targetCompanyId,
        branchId: targetBranchId,
        userId: user.id,
        actorEmail: user.email,
        action: 'STAFF_CREATED',
        entityType: 'EMPLOYEE',
        recordId: employeeCode,
        afterValue: JSON.stringify({
          email: normEmail,
          role: targetRole,
          status: initialStatus,
        }),
      });

      return emp;
    });

    res.status(201).json({
      employee: result,
      pendingRootApproval: false,
    });
  } catch (error) {
    console.error('Employee error:', error);
    res.status(500).json({ error: 'Failed to create employee.' });
  }
});

// Edit Employee Profile & Sync Linked User
app.patch('/api/employees/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const actor = await getOrSyncUser(req);
    const writeErr = assertWriteRole(actor);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (actor.role === 'Loan Officer' || actor.role === 'Cashier') {
      res.status(403).json({ error: 'Only administrators can edit employee profiles.' });
      return;
    }
    const empId = Number(req.params.id);
    const [existing] = await db.select().from(employees).where(eq(employees.id, empId));
    if (!existing) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }
    const scope = resolveCompanyScope(actor, existing.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    if (!isPlatformAdminRole(actor.role) && isPlatformAdminRole(existing.role)) {
      res.status(403).json({ error: 'Cannot edit platform administrator profile.' });
      return;
    }

    const { fullName, email, phone, jobTitle, role, branchId, assignedBranchIds, status } = req.body ?? {};
    const nextEmail = email?.trim() ? String(email).trim().toLowerCase() : existing.email;
    const nextFullName = fullName?.trim() || existing.fullName;
    const nextRole =
      role?.trim() && (isPlatformAdminRole(actor.role) || !isPlatformAdminRole(String(role)))
        ? String(role).trim()
        : existing.role;
    const nextBranchId = branchId ? Number(branchId) : existing.branchId;
    const rawAssigned =
      assignedBranchIds !== undefined
        ? parseAssignedBranchIds(assignedBranchIds, nextBranchId)
        : parseAssignedBranchIds(existing.assignedBranchIds, nextBranchId);
    const validBranchRows = await db
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.companyId, existing.companyId), inArray(branches.id, rawAssigned)));
    const validAssignedIds = validBranchRows.map((b) => b.id);
    if (validAssignedIds.length === 0) validAssignedIds.push(existing.branchId);
    const primaryBranchId = validAssignedIds[0];
    const assignedBranchIdsJson = JSON.stringify(validAssignedIds);
    const nextStatus =
      status && ['ACTIVE', 'INACTIVE', 'SUSPENDED'].includes(String(status))
        ? String(status)
        : existing.status;

    const updated = await db.transaction(async (tx) => {
      const [emp] = await tx
        .update(employees)
        .set({
          fullName: nextFullName,
          email: nextEmail,
          phone: phone !== undefined ? String(phone).trim() : existing.phone,
          jobTitle: jobTitle?.trim() || existing.jobTitle,
          role: nextRole,
          branchId: primaryBranchId,
          assignedBranchIds: assignedBranchIdsJson,
          status: nextStatus,
        })
        .where(eq(employees.id, empId))
        .returning();

      const linkedUsers = await tx
        .select()
        .from(users)
        .where(eq(users.email, existing.email.toLowerCase()));
      if (linkedUsers[0]) {
        await tx
          .update(users)
          .set({
            email: nextEmail,
            displayName: nextFullName,
            role: nextRole,
            branchId: primaryBranchId,
            assignedBranchIds: assignedBranchIdsJson,
            status: nextStatus === 'ACTIVE' ? 'ACTIVE' : 'SUSPENDED',
          })
          .where(eq(users.id, linkedUsers[0].id));
      }

      await tx.insert(auditLogs).values({
        companyId: existing.companyId,
        branchId: nextBranchId,
        userId: actor.id,
        actorEmail: actor.email,
        action: 'EMPLOYEE_UPDATED',
        entityType: 'EMPLOYEE',
        recordId: existing.employeeCode,
        afterValue: JSON.stringify({ fullName: nextFullName, email: nextEmail, role: nextRole, status: nextStatus }),
      });

      return emp;
    });

    res.json({ employee: updated });
  } catch (error) {
    console.error('Update employee error:', error);
    res.status(500).json({ error: 'Failed to update employee profile.' });
  }
});

// Admin Reset Employee Password
app.post('/api/employees/:id/reset-password', requireAuth, async (req: AuthRequest, res) => {
  try {
    const actor = await getOrSyncUser(req);
    const writeErr = assertWriteRole(actor);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    if (actor.role === 'Loan Officer' || actor.role === 'Cashier') {
      res.status(403).json({ error: 'Only administrators can reset employee passwords.' });
      return;
    }
    const empId = Number(req.params.id);
    const newPassword = String(req.body?.newPassword || '');
    if (newPassword.length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters.' });
      return;
    }
    const [existing] = await db.select().from(employees).where(eq(employees.id, empId));
    if (!existing) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }
    const scope = resolveCompanyScope(actor, existing.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    if (!isPlatformAdminRole(actor.role) && isPlatformAdminRole(existing.role)) {
      res.status(403).json({ error: 'Cannot reset platform administrator password.' });
      return;
    }

    const normEmail = existing.email.toLowerCase();
    const passwordHash = hashPassword(newPassword);
    const [linkedUser] = await db.select().from(users).where(eq(users.email, normEmail));
    if (linkedUser) {
      await db
        .update(users)
        .set({ passwordHash, status: linkedUser.status === 'PENDING_APPROVAL' ? 'ACTIVE' : linkedUser.status })
        .where(eq(users.id, linkedUser.id));
    } else {
      await db.insert(users).values({
        uid: `staff:${normEmail}`,
        username: '',
        email: normEmail,
        passwordHash,
        displayName: existing.fullName,
        role: existing.role,
        companyId: existing.companyId,
        branchId: existing.branchId,
        status: 'ACTIVE',
      });
    }

    await db.insert(auditLogs).values({
      companyId: existing.companyId,
      branchId: existing.branchId,
      userId: actor.id,
      actorEmail: actor.email,
      action: 'EMPLOYEE_PASSWORD_RESET',
      entityType: 'EMPLOYEE',
      recordId: existing.employeeCode,
      afterValue: JSON.stringify({ email: normEmail }),
    });

    res.json({ ok: true, email: normEmail });
  } catch (error) {
    console.error('Reset employee password error:', error);
    res.status(500).json({ error: 'Failed to reset employee password.' });
  }
});

// root_mandate Exclusive Access Approval Gate for Loan Officers / Staff
app.post('/api/users/:id/root-approve', requireAuth, async (req: AuthRequest, res) => {
  try {
    const actor = await getOrSyncUser(req);
    if (!(await assertSensitiveAction(actor, 'ROOT_APPROVE', res, String(req.params.id)))) {
      return;
    }

    const targetId = Number(req.params.id);
    const { decision } = req.body as { decision?: 'APPROVE' | 'REJECT' };
    if (decision !== 'APPROVE' && decision !== 'REJECT') {
      res.status(400).json({ error: 'Decision must be APPROVE or REJECT.' });
      return;
    }

    const [target] = await db.select().from(users).where(eq(users.id, targetId));
    if (!target) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }
    if (
      isRootMandateUser(target) ||
      (target.username ?? '').toLowerCase() === 'root_mandate'
    ) {
      res.status(400).json({ error: 'Cannot alter root_mandate account status here.' });
      return;
    }

    const nextStatus = decision === 'APPROVE' ? 'ACTIVE' : 'SUSPENDED';

    const updated = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(users)
        .set({
          status: nextStatus,
          approvedByRootEmail: decision === 'APPROVE' ? actor.email : null,
          approvedByRootAt: decision === 'APPROVE' ? new Date() : null,
        })
        .where(eq(users.id, targetId))
        .returning();

      await tx
        .update(employees)
        .set({ status: nextStatus })
        .where(sql`lower(${employees.email}) = ${target.email.toLowerCase()}`);

      await tx.insert(auditLogs).values({
        companyId: target.companyId,
        branchId: target.branchId,
        userId: actor.id,
        actorEmail: actor.email,
        action:
          decision === 'APPROVE'
            ? 'ROOT_MANDATE_ACCESS_APPROVED'
            : 'ROOT_MANDATE_ACCESS_REJECTED',
        entityType: 'USER',
        recordId: target.email,
        beforeValue: JSON.stringify({ status: target.status, role: target.role }),
        afterValue: JSON.stringify({ status: nextStatus, approvedBy: actor.email }),
      });

      return row;
    });

    res.json({ user: sanitizeUser(updated) });
  } catch (error) {
    console.error('Root approve error:', error);
    res.status(500).json({ error: 'Failed to process root_mandate approval.' });
  }
});

// User Role & Access Control Update (Company Owner scoped; only root_mandate approves PENDING_APPROVAL)
app.patch('/api/users/:id/role', requireAuth, async (req: AuthRequest, res) => {
  try {
    const actor = await getOrSyncUser(req);
    if (!(await assertSensitiveAction(actor, 'MANAGE_STAFF', res, String(req.params.id)))) {
      return;
    }
    const targetId = Number(req.params.id);
    const { role, companyId, branchId, assignedBranchIds, status } = req.body;
    const [target] = await db.select().from(users).where(eq(users.id, targetId));
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (
      (isRootMandateUser(target) ||
        (target.username ?? '').toLowerCase() === 'root_mandate') &&
      !isRootMandateUser(actor)
    ) {
      res.status(403).json({ error: 'Cannot modify root_mandate account.' });
      return;
    }

    if (!isPlatformAdminRole(actor.role)) {
      if (!actor.companyId || target.companyId !== actor.companyId) {
        res.status(403).json({ error: 'Cross-company user administration is denied.' });
        return;
      }
      if (isPlatformAdminRole(role)) {
        res.status(403).json({ error: 'Only root_mandate can assign root_mandate or Superadmin access.' });
        return;
      }
      if (companyId !== undefined && Number(companyId) !== actor.companyId) {
        res.status(403).json({ error: 'Cannot reassign staff outside your company.' });
        return;
      }
      if (target.status === 'PENDING_APPROVAL' && status === 'ACTIVE') {
        res.status(403).json({ error: 'PENDING_APPROVAL accounts require root_mandate or Superadmin approval.' });
        return;
      }
    }

    const nextCompanyId =
      companyId === undefined
        ? target.companyId
        : companyId === null || companyId === ''
          ? null
          : Number(companyId);
    let nextBranchId =
      branchId === undefined
        ? target.branchId
        : branchId === null || branchId === ''
          ? null
          : Number(branchId);
    let nextAssignedJson = target.assignedBranchIds || '[]';
    if (assignedBranchIds !== undefined && nextCompanyId) {
      const requested = parseAssignedBranchIds(assignedBranchIds, nextBranchId);
      if (requested.length > 0) {
        const validRows = await db
          .select({ id: branches.id })
          .from(branches)
          .where(and(eq(branches.companyId, nextCompanyId), inArray(branches.id, requested)));
        const validIds = validRows.map((b) => b.id);
        nextAssignedJson = JSON.stringify(validIds);
        if (validIds.length > 0) nextBranchId = validIds[0];
      } else {
        nextAssignedJson = '[]';
      }
    }

    const [updated] = await db
      .update(users)
      .set({
        role: role || target.role,
        companyId: nextCompanyId,
        branchId: nextBranchId,
        assignedBranchIds: nextAssignedJson,
        status: status || target.status,
      })
      .where(eq(users.id, targetId))
      .returning();

    await db
      .update(employees)
      .set({
        role: updated.role,
        status: updated.status,
        ...(assignedBranchIds !== undefined && nextBranchId
          ? { branchId: nextBranchId, assignedBranchIds: nextAssignedJson }
          : {}),
      })
      .where(sql`lower(${employees.email}) = ${updated.email.toLowerCase()}`);

    await db.insert(auditLogs).values({
      companyId: updated.companyId,
      userId: actor.id,
      actorEmail: actor.email,
      action: 'USER_ACCESS_UPDATED',
      entityType: 'USER',
      recordId: updated.email,
      beforeValue: JSON.stringify({ role: target.role, companyId: target.companyId, assignedBranchIds: target.assignedBranchIds, status: target.status }),
      afterValue: JSON.stringify({ role: updated.role, companyId: updated.companyId, assignedBranchIds: updated.assignedBranchIds, status: updated.status }),
    });

    res.json({ user: sanitizeUser(updated) });
  } catch (error) {
    console.error('Role update error:', error);
    res.status(500).json({ error: 'Failed to update user access.' });
  }
});

// Grant / Revoke Mid Admin Granular Panel CRUD Permissions
app.patch('/api/users/:id/permissions', requireAuth, async (req: AuthRequest, res) => {
  try {
    const actor = await getOrSyncUser(req);
    if (!canManageMidAdminPermissions(actor)) {
      res.status(403).json({
        error: 'Only root_mandate, Superadmin, or Company Admin can manage Mid Admin panel permissions.',
      });
      return;
    }

    const targetId = Number(req.params.id);
    const [target] = await db.select().from(users).where(eq(users.id, targetId));
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (!isPlatformAdminRole(actor.role) && target.companyId !== actor.companyId) {
      res.status(403).json({ error: 'Cross-company permission management is denied.' });
      return;
    }

    const rawPerms = req.body?.permissions;
    if (!rawPerms || typeof rawPerms !== 'object' || Array.isArray(rawPerms)) {
      res.status(400).json({ error: 'Permissions must be a panel-to-actions object.' });
      return;
    }

    const allowedModules = new Set<string>(PANEL_PERMISSION_MODULES.map((m) => m.id));
    const allowedActions = new Set<CrudAction>(['CREATE', 'READ', 'UPDATE', 'DELETE']);
    const sanitized: Record<string, CrudAction[]> = {};
    for (const [mod, acts] of Object.entries(rawPerms)) {
      if (!allowedModules.has(mod) || !Array.isArray(acts)) continue;
      const cleanActs = Array.from(
        new Set(
          acts
            .map((a) => String(a).toUpperCase() as CrudAction)
            .filter((a) => allowedActions.has(a)),
        ),
      );
      if (cleanActs.length > 0) sanitized[mod] = cleanActs;
    }

    const jsonPerms = JSON.stringify(sanitized);
    const [updated] = await db
      .update(users)
      .set({ permissions: jsonPerms })
      .where(eq(users.id, targetId))
      .returning();

    await db.insert(auditLogs).values({
      companyId: updated.companyId,
      branchId: updated.branchId,
      userId: actor.id,
      actorEmail: actor.email,
      action: 'MID_ADMIN_PERMISSIONS_UPDATED',
      entityType: 'USER',
      recordId: updated.email,
      beforeValue: target.permissions,
      afterValue: jsonPerms,
    });

    res.json({ user: sanitizeUser(updated) });
  } catch (error) {
    console.error('Update permissions error:', error);
    res.status(500).json({ error: 'Failed to update Mid Admin permissions.' });
  }
});

// DELETE Endpoints — Strictly prohibited for Loan Officer (returns 403 + BLOCKED_DELETE audit)
app.delete('/api/advertised-customers/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    if (!(await assertSensitiveAction(user, 'DELETE', res, `ADV-${id}`))) {
      return;
    }
    const [existing] = await db.select().from(advertisedCustomers).where(eq(advertisedCustomers.id, id));
    if (!existing) {
      res.status(404).json({ error: 'Prospect record not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, existing.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    if (existing.status === 'CONVERTED') {
      res.status(409).json({ error: 'Converted leads are linked to official KYC borrowers and cannot be deleted.' });
      return;
    }
    await db.delete(advertisedCustomers).where(eq(advertisedCustomers.id, id));
    await db.insert(auditLogs).values({
      companyId: existing.companyId,
      branchId: existing.branchId,
      userId: user.id,
      actorEmail: user.email,
      action: 'ADVERTISED_CUSTOMER_DELETED',
      entityType: 'ADVERTISED_CUSTOMER',
      recordId: String(id),
      beforeValue: JSON.stringify({ fullName: existing.fullName, phone: existing.phone }),
    });
    res.json({ deletedId: id });
  } catch (error) {
    console.error('Delete advertised customer error:', error);
    res.status(500).json({ error: 'Failed to delete prospect.' });
  }
});

app.delete('/api/messages/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    if (!(await assertSensitiveAction(user, 'DELETE', res, `MSG-${id}`))) {
      return;
    }
    const [existing] = await db.select().from(messages).where(eq(messages.id, id));
    if (!existing) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, existing.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    await db.delete(messages).where(eq(messages.id, id));
    await db.insert(auditLogs).values({
      companyId: existing.companyId,
      branchId: existing.branchId,
      userId: user.id,
      actorEmail: user.email,
      action: 'MESSAGE_DELETED',
      entityType: 'MESSAGE',
      recordId: String(id),
      beforeValue: JSON.stringify({ subject: existing.subject, recipient: existing.recipientName }),
    });
    res.json({ deletedId: id });
  } catch (error) {
    console.error('Delete message error:', error);
    res.status(500).json({ error: 'Failed to delete message.' });
  }
});

// Two-stage Audit Log Delete: Branch Admin hides only for Branch Admin; Company Admin deletes permanently
app.delete('/api/audit-logs/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const mode = resolveAuditDeleteMode(user.role);
    if (mode === 'DENIED') {
      res.status(403).json({
        error: 'Only Company Admin or Branch Admin can delete audit trail entries.',
      });
      return;
    }

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid audit log ID.' });
      return;
    }

    const [existing] = await db.select().from(auditLogs).where(eq(auditLogs.id, id));
    if (!existing) {
      res.status(404).json({ error: 'Audit log entry not found.' });
      return;
    }

    if (!isPlatformAdminRole(user.role)) {
      if (!user.companyId || existing.companyId !== user.companyId) {
        res.status(403).json({ error: 'Cross-company audit deletion is denied.' });
        return;
      }
    }

    if (mode === 'HIDE_FOR_BRANCH') {
      const allowedBranchIds = parseAssignedBranchIds(user.assignedBranchIds, user.branchId);
      if (
        existing.branchId == null ||
        !allowedBranchIds.includes(existing.branchId)
      ) {
        res.status(403).json({
          error: 'Branch Admin can only remove audit entries from assigned branch(es).',
        });
        return;
      }

      const [updated] = await db
        .update(auditLogs)
        .set({
          hiddenForBranchAdmin: true,
          branchDeletedByEmail: user.email,
          branchDeletedAt: new Date(),
        })
        .where(eq(auditLogs.id, id))
        .returning();

      res.json({
        deletedId: updated.id,
        mode: 'HIDE_FOR_BRANCH',
        message: 'Removed from Branch Admin view. Company Admin still sees this entry until they delete it.',
      });
      return;
    }

    await db.delete(auditLogs).where(eq(auditLogs.id, id));
    res.json({
      deletedId: id,
      mode: 'PERMANENT',
      message: 'Audit trail entry permanently deleted.',
    });
  } catch (error) {
    console.error('Delete audit log error:', error);
    res.status(500).json({ error: 'Failed to delete audit log entry.' });
  }
});

app.delete('/api/employees/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    if (!(await assertSensitiveAction(user, 'DELETE', res, `EMP-${id}`, 'employees-access'))) {
      return;
    }
    const [existing] = await db.select().from(employees).where(eq(employees.id, id));
    if (!existing) {
      res.status(404).json({ error: 'Employee record not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, existing.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }
    if (existing.email.toLowerCase() === user.email.toLowerCase()) {
      res.status(409).json({ error: 'Cannot delete your own active employee profile.' });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.insert(deletedRecords).values({
        companyId: existing.companyId,
        branchId: existing.branchId,
        entityType: 'EMPLOYEE',
        entityId: existing.id,
        recordLabel: `${existing.employeeCode} — ${existing.fullName}`,
        snapshotJson: JSON.stringify(existing),
        deletedByEmail: user.username || user.email,
        deletedByName: user.displayName || user.username || user.email,
      });
      await tx.delete(employees).where(eq(employees.id, id));
      await tx
        .update(users)
        .set({ status: 'SUSPENDED' })
        .where(sql`lower(${users.email}) = ${existing.email.toLowerCase()}`);

      await tx.insert(auditLogs).values({
        companyId: existing.companyId,
        branchId: existing.branchId,
        userId: user.id,
        actorEmail: user.username || user.email,
        action: 'EMPLOYEE_REMOVED',
        entityType: 'EMPLOYEE',
        recordId: existing.employeeCode,
        beforeValue: JSON.stringify({ fullName: existing.fullName, email: existing.email, role: existing.role }),
      });
    });

    res.json({ deletedId: id });
  } catch (error) {
    console.error('Delete employee error:', error);
    res.status(500).json({ error: 'Failed to remove employee.' });
  }
});

app.delete('/api/customers/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const id = Number(req.params.id);
    if (!(await assertSensitiveAction(user, 'DELETE', res, `CUST-${id}`, 'customers'))) {
      return;
    }
    const [existing] = await db.select().from(customers).where(eq(customers.id, id));
    if (!existing) {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    const scope = resolveCompanyScope(user, existing.companyId);
    if (!scope.allowed) {
      res.status(403).json({ error: scope.error });
      return;
    }

    const linkedApps = await db
      .select({ id: loanApplications.id })
      .from(loanApplications)
      .where(eq(loanApplications.customerId, id))
      .limit(1);
    const linkedLoans = await db
      .select({ id: loans.id })
      .from(loans)
      .where(eq(loans.customerId, id))
      .limit(1);
    if (linkedApps.length > 0 || linkedLoans.length > 0) {
      res.status(409).json({
        error: 'Cannot delete a customer with existing loan applications or loan ledger history.',
      });
      return;
    }

    await db.transaction(async (tx) => {
      await tx.insert(deletedRecords).values({
        companyId: existing.companyId,
        branchId: existing.branchId,
        entityType: 'CUSTOMER',
        entityId: existing.id,
        recordLabel: `${existing.customerNumber} — ${existing.firstName} ${existing.lastName}`,
        snapshotJson: JSON.stringify(existing),
        deletedByEmail: user.username || user.email,
        deletedByName: user.displayName || user.username || user.email,
      });
      await tx.delete(customerDocuments).where(eq(customerDocuments.customerId, id));
      await tx.delete(customers).where(eq(customers.id, id));
      await tx.insert(auditLogs).values({
        companyId: existing.companyId,
        branchId: existing.branchId,
        userId: user.id,
        actorEmail: user.username || user.email,
        action: 'CUSTOMER_DRAFT_DELETED',
        entityType: 'CUSTOMER',
        recordId: existing.customerNumber,
        beforeValue: JSON.stringify({ nationalId: existing.nationalId }),
      });
    });

    res.json({ deletedId: id });
  } catch (error) {
    console.error('Delete customer error:', error);
    res.status(500).json({ error: 'Failed to delete draft customer.' });
  }
});

// Data Recovery: Restore deleted record (scoped to company)
app.post('/api/recovery/:id/restore', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const recoveryId = Number(req.params.id);
    const [rec] = await db.select().from(deletedRecords).where(eq(deletedRecords.id, recoveryId));
    if (!rec) {
      res.status(404).json({ error: 'Deleted record not found.' });
      return;
    }
    if (!isPlatformAdminRole(user.role)) {
      if (!rec.companyId || user.companyId !== rec.companyId) {
        res.status(403).json({ error: 'Cross-company data recovery is denied.' });
        return;
      }
      if (user.role !== 'Company Admin' && !isRootMandateRole(user.role)) {
        res.status(403).json({ error: 'Only Company Admin, Superadmin, or root_mandate can restore records.' });
        return;
      }
    }

    const snap = JSON.parse(rec.snapshotJson) as Record<string, any>;

    await db.transaction(async (tx) => {
      if (rec.entityType === 'COMPANY') {
        await tx
          .update(companies)
          .set({ status: snap.status && snap.status !== 'DELETED' ? snap.status : 'ACTIVE' })
          .where(eq(companies.id, rec.entityId));
        const archivedBranchIds = Array.isArray(snap.archivedBranchIds)
          ? snap.archivedBranchIds.map((id: unknown) => Number(id)).filter((id: number) => id > 0)
          : [];
        if (archivedBranchIds.length > 0) {
          await tx
            .update(branches)
            .set({ status: 'ACTIVE' })
            .where(and(eq(branches.companyId, rec.entityId), inArray(branches.id, archivedBranchIds)));
        }
      } else if (rec.entityType === 'BRANCH') {
        await tx
          .update(branches)
          .set({ status: snap.status && snap.status !== 'DELETED' ? snap.status : 'ACTIVE' })
          .where(eq(branches.id, rec.entityId));
      } else if (rec.entityType === 'CUSTOMER') {
        await tx.insert(customers).values({
          companyId: Number(snap.companyId),
          branchId: Number(snap.branchId),
          customerNumber: String(snap.customerNumber),
          firstName: String(snap.firstName),
          middleName: String(snap.middleName || ''),
          lastName: String(snap.lastName),
          dateOfBirth: String(snap.dateOfBirth || '1990-01-01'),
          gender: String(snap.gender || 'M'),
          nationalId: String(snap.nationalId || ''),
          phone: String(snap.phone || ''),
          altPhone: String(snap.altPhone || ''),
          address: String(snap.address || ''),
          ward: String(snap.ward || ''),
          district: String(snap.district || ''),
          occupation: String(snap.occupation || ''),
          employerInfo: String(snap.employerInfo || ''),
          department: String(snap.department || ''),
          loanPurpose: String(snap.loanPurpose || ''),
          bankName: String(snap.bankName || ''),
          bankAccountNumber: String(snap.bankAccountNumber || ''),
          photoDataUrl: String(snap.photoDataUrl || ''),
          emergencyContactName: String(snap.emergencyContactName || ''),
          emergencyContactPhone: String(snap.emergencyContactPhone || ''),
          guarantorName: String(snap.guarantorName || ''),
          guarantorPhone: String(snap.guarantorPhone || ''),
          guarantorNationalId: String(snap.guarantorNationalId || ''),
          guarantorRelation: String(snap.guarantorRelation || ''),
          documentNotes: String(snap.documentNotes || ''),
          registeredBy: String(snap.registeredBy || user.username || user.email),
          registrationDate: String(snap.registrationDate || getEatTodayIso()),
          status: 'ACTIVE',
        });
      } else if (rec.entityType === 'EMPLOYEE') {
        await tx.insert(employees).values({
          companyId: Number(snap.companyId),
          branchId: Number(snap.branchId),
          departmentId: snap.departmentId ? Number(snap.departmentId) : null,
          employeeCode: String(snap.employeeCode),
          fullName: String(snap.fullName),
          email: String(snap.email),
          phone: String(snap.phone || ''),
          jobTitle: String(snap.jobTitle || 'Staff'),
          role: String(snap.role || 'Loan Officer'),
          status: 'ACTIVE',
          hiredDate: String(snap.hiredDate || getEatTodayIso()),
        });
        await tx
          .update(users)
          .set({ status: 'ACTIVE' })
          .where(sql`lower(${users.email}) = ${String(snap.email || '').toLowerCase()}`);
      } else if (rec.entityType === 'LOAN') {
        const l = snap.loan as Record<string, any>;
        const app = snap.application as Record<string, any> | null;
        const scheds = Array.isArray(snap.schedules) ? snap.schedules : [];
        const disbs = Array.isArray(snap.disbursements) ? snap.disbursements : [];
        const dup = await tx
          .select({ id: loans.id })
          .from(loans)
          .where(and(eq(loans.companyId, Number(l.companyId)), eq(loans.loanNumber, String(l.loanNumber))))
          .limit(1);
        if (dup.length > 0) {
          throw new Error(`CONFLICT: Loan number ${l.loanNumber} already exists.`);
        }

        let restoredAppId: number;
        if (app) {
          const [restoredApp] = await tx
            .insert(loanApplications)
            .values({
              companyId: Number(app.companyId),
              branchId: Number(app.branchId),
              customerId: Number(app.customerId),
              productId: Number(app.productId),
              applicationNumber: String(app.applicationNumber),
              applicationDate: String(app.applicationDate),
              principalRequested: String(app.principalRequested),
              approvedAmount: app.approvedAmount != null ? String(app.approvedAmount) : null,
              interestMethod: String(app.interestMethod),
              interestRate: String(app.interestRate),
              termCount: Number(app.termCount),
              repaymentFrequency: String(app.repaymentFrequency),
              processingFee: String(app.processingFee ?? '0.00'),
              purpose: String(app.purpose ?? ''),
              collateralSummary: String(app.collateralSummary ?? ''),
              guarantorName: String(app.guarantorName ?? ''),
              guarantorPhone: String(app.guarantorPhone ?? ''),
              createdByUid: String(app.createdByUid ?? user.uid),
              createdByName: String(app.createdByName ?? user.displayName ?? user.email),
              status: String(app.status ?? 'DISBURSED'),
              firstPaymentDate: app.firstPaymentDate ? String(app.firstPaymentDate) : null,
              submittedAt: app.submittedAt ? new Date(app.submittedAt) : new Date(),
              occurredAt: app.occurredAt ? new Date(app.occurredAt) : new Date(),
              businessDate: app.businessDate ? String(app.businessDate) : null,
              originalBusinessDate: app.originalBusinessDate ? String(app.originalBusinessDate) : null,
              dateSource: String(app.dateSource ?? 'SERVER'),
              isBackdated: Boolean(app.isBackdated),
              backdateReason: app.backdateReason ? String(app.backdateReason) : null,
            })
            .returning();
          restoredAppId = restoredApp.id;
        } else {
          const [restoredApp] = await tx
            .insert(loanApplications)
            .values({
              companyId: Number(l.companyId),
              branchId: Number(l.branchId),
              customerId: Number(l.customerId),
              productId: Number(l.productId),
              applicationNumber: `REST-${String(l.loanNumber)}`,
              applicationDate: String(l.businessDate || l.disbursedDate || getEatTodayIso()),
              principalRequested: String(l.principal),
              approvedAmount: String(l.principal),
              interestMethod: String(l.interestMethod),
              interestRate: String(l.interestRate),
              termCount: Number(l.termCount),
              repaymentFrequency: String(l.repaymentFrequency),
              processingFee: String(l.feesTotal ?? '0.00'),
              purpose: 'Restored Loan Record',
              createdByUid: user.uid,
              createdByName: user.displayName || user.email,
              status: 'DISBURSED',
              firstPaymentDate: l.firstPaymentDate ? String(l.firstPaymentDate) : null,
              businessDate: l.businessDate ? String(l.businessDate) : null,
              dateSource: 'SERVER',
            })
            .returning();
          restoredAppId = restoredApp.id;
        }

        const [restoredLoan] = await tx
          .insert(loans)
          .values({
            companyId: Number(l.companyId),
            branchId: Number(l.branchId),
            customerId: Number(l.customerId),
            productId: Number(l.productId),
            applicationId: restoredAppId,
            loanNumber: String(l.loanNumber),
            principal: String(l.principal),
            interestTotal: String(l.interestTotal),
            feesTotal: String(l.feesTotal ?? '0.00'),
            totalPayable: String(l.totalPayable),
            principalPaid: String(l.principalPaid ?? '0.00'),
            interestPaid: String(l.interestPaid ?? '0.00'),
            feesPaid: String(l.feesPaid ?? '0.00'),
            outstandingBalance: String(l.outstandingBalance),
            interestMethod: String(l.interestMethod),
            interestRate: String(l.interestRate),
            termCount: Number(l.termCount),
            repaymentFrequency: String(l.repaymentFrequency),
            disbursedDate: String(l.disbursedDate),
            firstPaymentDate: l.firstPaymentDate ? String(l.firstPaymentDate) : null,
            maturityDate: String(l.maturityDate),
            status: String(l.status ?? 'ACTIVE'),
            submittedAt: l.submittedAt ? new Date(l.submittedAt) : new Date(),
            occurredAt: l.occurredAt ? new Date(l.occurredAt) : new Date(),
            businessDate: l.businessDate ? String(l.businessDate) : null,
            originalBusinessDate: l.originalBusinessDate ? String(l.originalBusinessDate) : null,
            dateSource: String(l.dateSource ?? 'SERVER'),
            isBackdated: Boolean(l.isBackdated),
            backdateReason: l.backdateReason ? String(l.backdateReason) : null,
          })
          .returning();

        if (scheds.length > 0) {
          await tx.insert(loanSchedules).values(
            scheds.map((sc: Record<string, any>) => ({
              companyId: Number(sc.companyId),
              loanId: restoredLoan.id,
              installmentNumber: Number(sc.installmentNumber),
              dueDate: String(sc.dueDate),
              principalDue: String(sc.principalDue),
              interestDue: String(sc.interestDue),
              totalDue: String(sc.totalDue),
              principalPaid: String(sc.principalPaid ?? '0.00'),
              interestPaid: String(sc.interestPaid ?? '0.00'),
              status: String(sc.status ?? 'PENDING'),
            })),
          );
        }

        const todayIso = getEatTodayIso();
        const nowUtc = new Date();
        for (const d of disbs) {
          const amt = roundMoney(Number(d.amount || 0));
          const [acc] = await tx.select().from(cashAccounts).where(eq(cashAccounts.id, Number(d.cashAccountId)));
          if (!acc) continue;
          await tx.insert(disbursements).values({
            companyId: Number(d.companyId),
            branchId: Number(d.branchId),
            loanId: restoredLoan.id,
            cashAccountId: acc.id,
            transactionNumber: String(d.transactionNumber),
            amount: String(d.amount),
            method: String(d.method),
            reference: String(d.reference ?? ''),
            disbursedByUid: String(d.disbursedByUid ?? user.uid),
            disbursedByName: String(d.disbursedByName ?? user.displayName ?? user.email),
            disbursedDate: String(d.disbursedDate),
            occurredAt: d.occurredAt ? new Date(d.occurredAt) : nowUtc,
            businessDate: d.businessDate ? String(d.businessDate) : todayIso,
            originalBusinessDate: d.originalBusinessDate ? String(d.originalBusinessDate) : null,
            dateSource: String(d.dateSource ?? 'SERVER'),
            isBackdated: Boolean(d.isBackdated),
            backdateReason: d.backdateReason ? String(d.backdateReason) : null,
            status: String(d.status ?? 'CONFIRMED'),
          });
          if (amt > 0) {
            const nextBal = roundMoney(Number(acc.balance || 0) - amt).toFixed(2);
            await tx.update(cashAccounts).set({ balance: nextBal }).where(eq(cashAccounts.id, acc.id));
            const [je] = await tx
              .insert(journalEntries)
              .values({
                companyId: restoredLoan.companyId,
                branchId: restoredLoan.branchId,
                entryNumber: `JE-LRST-${restoredLoan.loanNumber}-${Date.now().toString().slice(-4)}`,
                entryDate: todayIso,
                occurredAt: nowUtc,
                businessDate: todayIso,
                dateSource: 'SERVER',
                isBackdated: false,
                sourceType: 'LOAN_RESTORE',
                sourceId: restoredLoan.id,
                memo: `Loan ${restoredLoan.loanNumber} restored from Data Recovery`,
                createdByName: user.displayName || user.username || user.email,
              })
              .returning();
            await tx.insert(journalLines).values([
              {
                journalEntryId: je.id,
                companyId: restoredLoan.companyId,
                accountCode: '1200',
                accountName: 'Loans Receivable',
                accountCategory: 'ASSET',
                debit: amt.toFixed(2),
                credit: '0.00',
              },
              {
                journalEntryId: je.id,
                companyId: restoredLoan.companyId,
                accountCode: acc.accountCode,
                accountName: acc.accountName,
                accountCategory: 'ASSET',
                debit: '0.00',
                credit: amt.toFixed(2),
              },
            ]);
          }
        }
      } else {
        throw new Error(`Unsupported recovery type: ${rec.entityType}`);
      }

      await tx.delete(deletedRecords).where(eq(deletedRecords.id, recoveryId));

      await tx.insert(auditLogs).values({
        companyId: rec.companyId,
        branchId: rec.branchId,
        userId: user.id,
        actorEmail: user.username || user.email,
        action: 'RECORD_RESTORED',
        entityType: rec.entityType,
        recordId: rec.recordLabel,
      });
    });

    res.json({ restoredId: recoveryId, entityType: rec.entityType });
  } catch (error) {
    console.error('Restore record error:', error);
    res.status(500).json({ error: 'Failed to restore record from Data Recovery.' });
  }
});

// Data Recovery: Permanent Delete (scoped to company)
app.delete('/api/recovery/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    const writeErr = assertWriteRole(user);
    if (writeErr) {
      res.status(403).json({ error: writeErr });
      return;
    }
    const recoveryId = Number(req.params.id);
    const [rec] = await db.select().from(deletedRecords).where(eq(deletedRecords.id, recoveryId));
    if (!rec) {
      res.status(404).json({ error: 'Deleted record not found.' });
      return;
    }
    if (!isPlatformAdminRole(user.role)) {
      if (!rec.companyId || user.companyId !== rec.companyId) {
        res.status(403).json({ error: 'Cross-company permanent deletion is denied.' });
        return;
      }
      if (user.role !== 'Company Admin' && !isRootMandateRole(user.role)) {
        res.status(403).json({ error: 'Only Company Admin, Superadmin, or root_mandate can permanently delete records.' });
        return;
      }
    }

    let hardDeleted = false;
    let retainedForIntegrity = false;

    await db.transaction(async (tx) => {
      await tx.delete(deletedRecords).where(eq(deletedRecords.id, recoveryId));

      let auditCompanyId: number | null = rec.companyId;
      let auditBranchId: number | null = rec.branchId;

      if (rec.entityType === 'BRANCH') {
        const branchId = rec.entityId;
        const [existingBranch] = await tx
          .select({ id: branches.id })
          .from(branches)
          .where(eq(branches.id, branchId))
          .limit(1);

        if (existingBranch) {
          const branchCashRows = await tx
            .select({ id: cashAccounts.id })
            .from(cashAccounts)
            .where(eq(cashAccounts.branchId, branchId));
          const branchCashIds = branchCashRows.map((a) => a.id);

          const [
            hasLoans,
            hasCustomers,
            hasApps,
            hasCollaterals,
            hasEmployees,
            hasUsers,
            hasDisb,
            hasRepay,
            hasExp,
            hasTrf,
            hasJe,
            hasColLog,
            hasAdv,
            hasMsg,
            hasCashDisb,
            hasCashRepay,
            hasCashExp,
            hasCashTrf,
          ] = await Promise.all([
            tx.select({ id: loans.id }).from(loans).where(eq(loans.branchId, branchId)).limit(1),
            tx.select({ id: customers.id }).from(customers).where(eq(customers.branchId, branchId)).limit(1),
            tx.select({ id: loanApplications.id }).from(loanApplications).where(eq(loanApplications.branchId, branchId)).limit(1),
            tx.select({ id: collaterals.id }).from(collaterals).where(eq(collaterals.branchId, branchId)).limit(1),
            tx.select({ id: employees.id }).from(employees).where(eq(employees.branchId, branchId)).limit(1),
            tx.select({ id: users.id }).from(users).where(eq(users.branchId, branchId)).limit(1),
            tx.select({ id: disbursements.id }).from(disbursements).where(eq(disbursements.branchId, branchId)).limit(1),
            tx.select({ id: repayments.id }).from(repayments).where(eq(repayments.branchId, branchId)).limit(1),
            tx.select({ id: expenses.id }).from(expenses).where(eq(expenses.branchId, branchId)).limit(1),
            tx.select({ id: transfers.id }).from(transfers).where(or(eq(transfers.fromBranchId, branchId), eq(transfers.toBranchId, branchId))).limit(1),
            tx.select({ id: journalEntries.id }).from(journalEntries).where(eq(journalEntries.branchId, branchId)).limit(1),
            tx.select({ id: collectionLogs.id }).from(collectionLogs).where(eq(collectionLogs.branchId, branchId)).limit(1),
            tx.select({ id: advertisedCustomers.id }).from(advertisedCustomers).where(eq(advertisedCustomers.branchId, branchId)).limit(1),
            tx.select({ id: messages.id }).from(messages).where(eq(messages.branchId, branchId)).limit(1),
            branchCashIds.length > 0
              ? tx.select({ id: disbursements.id }).from(disbursements).where(inArray(disbursements.cashAccountId, branchCashIds)).limit(1)
              : Promise.resolve([]),
            branchCashIds.length > 0
              ? tx.select({ id: repayments.id }).from(repayments).where(inArray(repayments.cashAccountId, branchCashIds)).limit(1)
              : Promise.resolve([]),
            branchCashIds.length > 0
              ? tx.select({ id: expenses.id }).from(expenses).where(inArray(expenses.cashAccountId, branchCashIds)).limit(1)
              : Promise.resolve([]),
            branchCashIds.length > 0
              ? tx.select({ id: transfers.id }).from(transfers).where(or(inArray(transfers.fromAccountId, branchCashIds), inArray(transfers.toAccountId, branchCashIds))).limit(1)
              : Promise.resolve([]),
          ]);

          const hasDependencies =
            hasLoans.length > 0 ||
            hasCustomers.length > 0 ||
            hasApps.length > 0 ||
            hasCollaterals.length > 0 ||
            hasEmployees.length > 0 ||
            hasUsers.length > 0 ||
            hasDisb.length > 0 ||
            hasRepay.length > 0 ||
            hasExp.length > 0 ||
            hasTrf.length > 0 ||
            hasJe.length > 0 ||
            hasColLog.length > 0 ||
            hasAdv.length > 0 ||
            hasMsg.length > 0 ||
            hasCashDisb.length > 0 ||
            hasCashRepay.length > 0 ||
            hasCashExp.length > 0 ||
            hasCashTrf.length > 0;

          if (!hasDependencies) {
            // Preserve immutable audit trail entries while releasing the FK reference to this branch
            await tx.update(auditLogs).set({ branchId: null }).where(eq(auditLogs.branchId, branchId));
            await tx.delete(cashAccounts).where(eq(cashAccounts.branchId, branchId));
            await tx.delete(branches).where(eq(branches.id, branchId));
            hardDeleted = true;
            if (auditBranchId === branchId) auditBranchId = null;
          } else {
            retainedForIntegrity = true;
          }
        } else if (auditBranchId === branchId) {
          auditBranchId = null;
        }
      } else if (rec.entityType === 'COMPANY') {
        const companyId = rec.entityId;
        const [existingCompany] = await tx
          .select({ id: companies.id })
          .from(companies)
          .where(eq(companies.id, companyId))
          .limit(1);

        if (existingCompany) {
          // Full FK-safe cascade delete of ALL company data (customers, loans, branches, payments, expenses, accounts, staff)
          const companyUserRows = await tx
            .select({ id: users.id, role: users.role })
            .from(users)
            .where(eq(users.companyId, companyId));
          const nonAdminUserIds = companyUserRows
            .filter((u) => !isPlatformAdminRole(u.role) && !isRootMandateRole(u.role))
            .map((u) => u.id);
          const platformAdminUserIds = companyUserRows
            .filter((u) => isPlatformAdminRole(u.role) || isRootMandateRole(u.role))
            .map((u) => u.id);

          const compBranchIds = (
            await tx.select({ id: branches.id }).from(branches).where(eq(branches.companyId, companyId))
          ).map((b) => b.id);
          const compCashIds = (
            await tx.select({ id: cashAccounts.id }).from(cashAccounts).where(eq(cashAccounts.companyId, companyId))
          ).map((a) => a.id);

          // 1. Null out audit_logs references (keep summary trail, remove customer details linkage)
          await tx
            .update(auditLogs)
            .set({ companyId: null, branchId: null })
            .where(eq(auditLogs.companyId, companyId));
          if (compBranchIds.length > 0) {
            await tx
              .update(auditLogs)
              .set({ branchId: null })
              .where(inArray(auditLogs.branchId, compBranchIds));
          }
          if (nonAdminUserIds.length > 0) {
            await tx
              .update(auditLogs)
              .set({ userId: null })
              .where(inArray(auditLogs.userId, nonAdminUserIds));
            await tx
              .update(loginHistory)
              .set({ userId: null })
              .where(inArray(loginHistory.userId, nonAdminUserIds));
          }
          if (platformAdminUserIds.length > 0) {
            await tx
              .update(users)
              .set({ companyId: null, branchId: null })
              .where(inArray(users.id, platformAdminUserIds));
          }

          // 2. Delete all dependent records in strict FK-safe order
          await tx.delete(deletedRecords).where(eq(deletedRecords.companyId, companyId));
          await tx.delete(journalLines).where(eq(journalLines.companyId, companyId));
          await tx.delete(journalEntries).where(eq(journalEntries.companyId, companyId));
          await tx.delete(collectionLogs).where(eq(collectionLogs.companyId, companyId));
          await tx.delete(messages).where(eq(messages.companyId, companyId));
          await tx.delete(advertisedCustomers).where(eq(advertisedCustomers.companyId, companyId));
          await tx.delete(repayments).where(eq(repayments.companyId, companyId));
          await tx.delete(disbursements).where(eq(disbursements.companyId, companyId));
          if (compCashIds.length > 0) {
            await tx
              .delete(transfers)
              .where(
                or(
                  inArray(transfers.fromAccountId, compCashIds),
                  inArray(transfers.toAccountId, compCashIds),
                ),
              );
          }
          await tx
            .delete(transfers)
            .where(or(eq(transfers.fromCompanyId, companyId), eq(transfers.toCompanyId, companyId)));
          await tx.delete(expenses).where(eq(expenses.companyId, companyId));
          await tx.delete(loanSchedules).where(eq(loanSchedules.companyId, companyId));
          await tx.delete(loans).where(eq(loans.companyId, companyId));
          await tx.delete(loanAssessments).where(eq(loanAssessments.companyId, companyId));
          await tx.delete(loanApprovals).where(eq(loanApprovals.companyId, companyId));
          await tx.delete(collaterals).where(eq(collaterals.companyId, companyId));
          await tx.delete(loanApplications).where(eq(loanApplications.companyId, companyId));
          await tx.delete(customerDocuments).where(eq(customerDocuments.companyId, companyId));
          await tx.delete(customers).where(eq(customers.companyId, companyId));
          await tx.delete(cashAccounts).where(eq(cashAccounts.companyId, companyId));
          await tx.delete(employees).where(eq(employees.companyId, companyId));
          if (nonAdminUserIds.length > 0) {
            await tx.delete(users).where(inArray(users.id, nonAdminUserIds));
          }
          await tx.delete(departments).where(eq(departments.companyId, companyId));
          await tx.delete(loanProducts).where(eq(loanProducts.companyId, companyId));
          await tx.delete(systemSettings).where(eq(systemSettings.companyId, companyId));
          await tx.delete(branches).where(eq(branches.companyId, companyId));
          await tx.delete(companies).where(eq(companies.id, companyId));

          hardDeleted = true;
          auditCompanyId = null;
          auditBranchId = null;
        } else if (auditCompanyId === companyId) {
          auditCompanyId = null;
          auditBranchId = null;
        }
      }

      await tx.insert(auditLogs).values({
        companyId: auditCompanyId,
        branchId: auditBranchId,
        userId: user.id,
        actorEmail: user.username || user.email,
        action: 'RECORD_PERMANENTLY_DELETED',
        entityType: rec.entityType,
        recordId: rec.recordLabel,
        afterValue: JSON.stringify({
          hardDeleted,
          retainedForIntegrity,
        }),
      });
    });

    res.json({
      permanentlyDeletedId: recoveryId,
      hardDeleted,
      retainedForIntegrity,
      message:
        rec.entityType === 'COMPANY' && hardDeleted
          ? `Permanently deleted ${rec.recordLabel} along with all its branches, customers, loans, payments, expenses, accounts, and staff records.`
          : retainedForIntegrity
            ? `Removed ${rec.entityType} (${rec.recordLabel}) from Data Recovery. Historical financial records remain linked, so the underlying row was kept archived to preserve ledger integrity.`
            : `Permanently deleted ${rec.entityType}: ${rec.recordLabel}`,
    });
  } catch (error) {
    console.error('Permanent delete error:', error);
    res.status(500).json({ error: 'Failed to permanently delete record.' });
  }
});

// System Settings (Company Owner / Company Admin / Super Admin; blocked for Loan Officer)
app.patch('/api/settings', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    if (!(await assertSensitiveAction(user, 'SETTINGS_BACKUP', res, 'SETTINGS'))) {
      return;
    }
    const {
      customerIdPrefix,
      loanIdPrefix,
      receiptPrefix,
      defaultInterestMethod,
      allowOverpayment,
      inactivityTimeoutMinutes,
    } = req.body;

    const targetCompanyId = isRootMandateUser(user) ? null : user.companyId;
    const existing = targetCompanyId
      ? await db.select().from(systemSettings).where(eq(systemSettings.companyId, targetCompanyId)).limit(1)
      : await db.select().from(systemSettings).where(isNull(systemSettings.companyId)).limit(1);
    const row = existing[0];
    const [updated] = row
      ? await db
          .update(systemSettings)
          .set({
            customerIdPrefix: customerIdPrefix || row.customerIdPrefix,
            loanIdPrefix: loanIdPrefix || row.loanIdPrefix,
            receiptPrefix: receiptPrefix || row.receiptPrefix,
            defaultInterestMethod: defaultInterestMethod || row.defaultInterestMethod,
            allowOverpayment: allowOverpayment !== undefined ? Boolean(allowOverpayment) : row.allowOverpayment,
            inactivityTimeoutMinutes: Number(inactivityTimeoutMinutes || row.inactivityTimeoutMinutes),
            updatedAt: new Date(),
          })
          .where(eq(systemSettings.id, row.id))
          .returning()
      : await db
          .insert(systemSettings)
          .values({
            companyId: targetCompanyId,
            customerIdPrefix: customerIdPrefix || 'CUST',
            loanIdPrefix: loanIdPrefix || 'LN',
            receiptPrefix: receiptPrefix || 'RCP',
            defaultInterestMethod: defaultInterestMethod || 'REDUCING_BALANCE',
            allowOverpayment: Boolean(allowOverpayment),
            inactivityTimeoutMinutes: Number(inactivityTimeoutMinutes || 30),
          })
          .returning();

    res.json({ settings: updated });
  } catch (error) {
    console.error('Settings error:', error);
    res.status(500).json({ error: 'Failed to save system settings.' });
  }
});

// Backup Snapshot Export & Integrity Check (Scoped for Company Owner; blocked for Loan Officer)
app.get('/api/backup/export', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = await getOrSyncUser(req);
    if (
      user.role !== 'Auditor' &&
      !(await assertSensitiveAction(user, 'SETTINGS_BACKUP', res, 'BACKUP'))
    ) {
      return;
    }
    const cid = !isRootMandateUser(user) ? user.companyId : null;

    const [c, b, cust, apps, ln, disb, rep, je, jl] = await Promise.all([
      cid ? db.select().from(companies).where(eq(companies.id, cid)) : db.select().from(companies),
      cid ? db.select().from(branches).where(eq(branches.companyId, cid)) : db.select().from(branches),
      cid ? db.select().from(customers).where(eq(customers.companyId, cid)) : db.select().from(customers),
      cid
        ? db.select().from(loanApplications).where(eq(loanApplications.companyId, cid))
        : db.select().from(loanApplications),
      cid ? db.select().from(loans).where(eq(loans.companyId, cid)) : db.select().from(loans),
      cid
        ? db.select().from(disbursements).where(eq(disbursements.companyId, cid))
        : db.select().from(disbursements),
      cid ? db.select().from(repayments).where(eq(repayments.companyId, cid)) : db.select().from(repayments),
      cid
        ? db.select().from(journalEntries).where(eq(journalEntries.companyId, cid))
        : db.select().from(journalEntries),
      cid ? db.select().from(journalLines).where(eq(journalLines.companyId, cid)) : db.select().from(journalLines),
    ]);

    await db.insert(auditLogs).values({
      companyId: cid,
      userId: user.id,
      actorEmail: user.email,
      action: 'BACKUP_EXPORTED',
      entityType: 'SYSTEM',
      recordId: getEatTodayIso(),
      afterValue: JSON.stringify({ companies: c.length, loans: ln.length, journalLines: jl.length }),
    });

    res.json({
      exportedAt: new Date().toISOString(),
      exportedBy: user.email,
      counts: {
        companies: c.length,
        branches: b.length,
        customers: cust.length,
        applications: apps.length,
        loans: ln.length,
        disbursements: disb.length,
        repayments: rep.length,
        journalEntries: je.length,
        journalLines: jl.length,
      },
      data: { companies: c, branches: b, customers: cust, applications: apps, loans: ln, disbursements: disb, repayments: rep, journalEntries: je, journalLines: jl },
    });
  } catch (error) {
    console.error('Backup export error:', error);
    res.status(500).json({ error: 'Failed to export database backup.' });
  }
});

async function syncEnvRootMandateIfConfigured() {
  const envPass = process.env.ROOT_MANDATE_PASSWORD;
  if (envPass && envPass.trim()) {
    const envUser = (process.env.ROOT_MANDATE_USERNAME || 'ROOT_MANDATE').trim();
    const hashed = hashPassword(envPass);
    const existing = await db
      .select()
      .from(users)
      .where(sql`lower(${users.username}) = ${envUser.toLowerCase()}`)
      .limit(1);
    if (existing.length > 0) {
      await db
        .update(users)
        .set({ passwordHash: hashed, role: 'root_mandate', status: 'ACTIVE' })
        .where(eq(users.id, existing[0].id));
    } else {
      await db.insert(users).values({
        uid: 'root_mandate_owner',
        username: envUser,
        email: `${envUser.toLowerCase()}@system.local`,
        passwordHash: hashed,
        displayName: envUser,
        role: 'root_mandate',
        status: 'ACTIVE',
      });
    }
  }

  // Ensure starter subscription periods & payment account row exist
  const existingPlans = await db.select({ id: subscriptionPlans.id }).from(subscriptionPlans).limit(1);
  if (existingPlans.length === 0) {
    await db.insert(subscriptionPlans).values([
      {
        planName: 'Monthly Plan (1 Month)',
        durationDays: 30,
        price: '50000.00',
        currency: 'TZS',
        description: 'Full isolated company workspace with unlimited manual loan records for 30 days.',
        isActive: true,
      },
      {
        planName: 'Semi-Annual Plan (6 Months)',
        durationDays: 180,
        price: '270000.00',
        currency: 'TZS',
        description: '6 months access with multi-branch management and priority support.',
        isActive: true,
      },
      {
        planName: 'Annual Plan (12 Months)',
        durationDays: 365,
        price: '500000.00',
        currency: 'TZS',
        description: 'Full year access with complete financial statements, recovery, and audit trail.',
        isActive: true,
      },
    ]);
  }

  const existingPay = await db.select({ id: paymentSettings.id }).from(paymentSettings).limit(1);
  if (existingPay.length === 0) {
    await db.insert(paymentSettings).values({
      providerName: 'CRDB Bank / M-Pesa',
      accountName: 'Meridian Ledger Platform',
      accountNumber: '0150-0000-0000-00',
      instructions:
        'Pay the selected subscription amount to the account above, save your receipt (PNG/JPG/PDF), and enter the Transaction ID when registering your company.',
      updatedBy: 'ROOT_MANDATE',
    });
  }
}

async function ensureCompaniesOwedPeriodColumns() {
  await db.execute(
    sql`ALTER TABLE companies ADD COLUMN IF NOT EXISTS active_owed_month text NOT NULL DEFAULT '2026-12'`,
  );
  await db.execute(
    sql`ALTER TABLE companies ADD COLUMN IF NOT EXISTS closed_owed_months text NOT NULL DEFAULT '[]'`,
  );
  await db.execute(
    sql`ALTER TABLE companies ADD COLUMN IF NOT EXISTS owed_month_end_day integer NOT NULL DEFAULT 31`,
  );
}

async function startServer() {
  try {
    await ensureCompaniesOwedPeriodColumns();
  } catch (err) {
    console.error('Warning: failed to ensure companies owed period columns:', err);
  }
  try {
    await syncEnvRootMandateIfConfigured();
  } catch (err) {
    console.error('Warning: failed to sync env ROOT_MANDATE account:', err);
  }

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(3000, '0.0.0.0', () => {
    console.log('Meridian Ledger server listening on http://0.0.0.0:3000');
  });
}

startServer();
