import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateClockSkew,
  formatEatDateTime,
  getEatDayUtcBounds,
  getEatPresetRange,
  isBackdateAllowedRole,
  isInstantInEatDay,
  resolveFinancialTransactionDate,
  toEatBusinessDate,
} from './eatTime.ts';

test('1. Transaction at 00:30 EAT (21:30 UTC previous day) belongs to the new EAT day', () => {
  const utcInstant = new Date('2026-12-19T21:30:00.000Z'); // 2026-12-20 00:30 EAT
  assert.equal(toEatBusinessDate(utcInstant), '2026-12-20');
  assert.equal(isInstantInEatDay(utcInstant, '2026-12-20'), true);
  assert.equal(isInstantInEatDay(utcInstant, '2026-12-19'), false);
  assert.equal(formatEatDateTime(utcInstant), '20/12/2026, 00:30 EAT');

  const res = resolveFinancialTransactionDate({
    serverNow: utcInstant,
    userRole: 'Loan Officer',
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.businessDate, '2026-12-20');
    assert.equal(res.eatToday, '2026-12-20');
    assert.equal(res.dateSource, 'SERVER_ONLINE');
    assert.equal(res.isBackdated, false);
  }
});

test('2. Transaction at 23:30 EAT (20:30 UTC same day) stays within exact EAT day bounds', () => {
  const utcInstant = new Date('2026-12-20T20:30:00.000Z'); // 2026-12-20 23:30 EAT
  const bounds = getEatDayUtcBounds('2026-12-20');
  assert.equal(bounds.startUtcIso, '2026-12-19T21:00:00.000Z');
  assert.equal(bounds.endUtcIso, '2026-12-20T21:00:00.000Z');

  assert.equal(toEatBusinessDate(utcInstant), '2026-12-20');
  assert.equal(isInstantInEatDay(utcInstant, '2026-12-20'), true);
  assert.equal(isInstantInEatDay(new Date('2026-12-20T21:00:00.000Z'), '2026-12-20'), false);
  assert.equal(isInstantInEatDay(new Date('2026-12-20T21:00:00.000Z'), '2026-12-21'), true);
  assert.equal(formatEatDateTime(utcInstant), '20/12/2026, 23:30 EAT');
});

test('3. Month-end rollover: 31 Dec 2026 23:30 EAT vs 01 Jan 2027 00:30 EAT', () => {
  const dec31Late = new Date('2026-12-31T20:30:00.000Z'); // 2026-12-31 23:30 EAT
  const jan01Early = new Date('2026-12-31T21:30:00.000Z'); // 2027-01-01 00:30 EAT

  assert.equal(toEatBusinessDate(dec31Late), '2026-12-31');
  assert.equal(toEatBusinessDate(jan01Early), '2027-01-01');

  const decMonth = getEatPresetRange('THIS_MONTH', dec31Late);
  assert.equal(decMonth.dateFrom, '2026-12-01');
  assert.equal(decMonth.dateTo, '2026-12-31');
  assert.equal(decMonth.startUtcIso, '2026-11-30T21:00:00.000Z');
  assert.equal(decMonth.endUtcIso, '2026-12-31T21:00:00.000Z');

  const janMonth = getEatPresetRange('THIS_MONTH', jan01Early);
  assert.equal(janMonth.dateFrom, '2027-01-01');
  assert.equal(janMonth.dateTo, '2027-01-31');
  assert.equal(janMonth.startUtcIso, '2026-12-31T21:00:00.000Z');
  assert.equal(janMonth.endUtcIso, '2027-01-31T21:00:00.000Z');

  const febLeap = getEatPresetRange('THIS_MONTH', new Date('2028-02-15T10:00:00.000Z'));
  assert.equal(febLeap.dateTo, '2028-02-29');

  const febNonLeap = getEatPresetRange('THIS_MONTH', new Date('2027-02-15T10:00:00.000Z'));
  assert.equal(febNonLeap.dateTo, '2027-02-28');
});

test('4. Offline outbox transaction synced the next day preserves original offline EAT date', () => {
  const createdOfflineUtc = '2026-12-19T19:45:00.000Z'; // 2026-12-19 22:45 EAT
  const syncedNextDayUtc = new Date('2026-12-20T09:15:00.000Z'); // 2026-12-20 12:15 EAT

  const res = resolveFinancialTransactionDate({
    serverNow: syncedNextDayUtc,
    userRole: 'Loan Officer',
    isOfflineOutbox: true,
    deviceCreatedAt: createdOfflineUtc,
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.businessDate, '2026-12-19');
    assert.equal(res.dateSource, 'OFFLINE_OUTBOX');
    assert.equal(res.deviceCreatedAt?.toISOString(), createdOfflineUtc);
    assert.equal(res.serverReceivedAt.toISOString(), syncedNextDayUtc.toISOString());
    assert.equal(res.occurredAt.toISOString(), createdOfflineUtc);
  }
});

test('4b. Future or suspiciously skewed device clock is flagged without silently setting a future business date', () => {
  const serverNow = new Date('2026-12-20T10:00:00.000Z'); // 13:00 EAT
  const futureDevice = '2026-12-21T15:00:00.000Z';

  const skew = evaluateClockSkew(futureDevice, serverNow);
  assert.equal(skew.flagged, true);
  assert.equal(skew.isFuture, true);

  const res = resolveFinancialTransactionDate({
    serverNow,
    userRole: 'Loan Officer',
    isOfflineOutbox: true,
    deviceCreatedAt: futureDevice,
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.businessDate, '2026-12-20'); // Never silently accepts future date
    assert.equal(res.clockFlag?.flagged, true);
    assert.equal(res.clockFlag?.isFuture, true);
  }
});

test('5. Non-admin roles (including Branch Admin, Superadmin, Loan Officer, Retailer, Wholesaler, Store Manager, Agent) cannot backdate', () => {
  const serverNow = new Date('2026-12-20T10:00:00.000Z');
  const blockedRoles = [
    'Superadmin',
    'Mid Admin',
    'Branch Admin',
    'Branch Manager',
    'Loan Officer',
    'Cashier',
    'Auditor',
    'Retailer',
    'Wholesaler',
    'Store Manager',
    'Agent',
  ];

  for (const role of blockedRoles) {
    assert.equal(isBackdateAllowedRole(role), false, `${role} must NOT be allowed to backdate`);
    const res = resolveFinancialTransactionDate({
      serverNow,
      userRole: role,
      requestedDate: '2026-12-18',
      backdateReason: 'Attempting unauthorized backdate',
    });
    assert.equal(res.ok, false, `${role} backdate must be rejected`);
    if (!res.ok) {
      assert.equal(res.status, 403);
      assert.equal(res.auditFlag, 'UNAUTHORIZED_BACKDATE_ATTEMPT');
    }
  }
});

test('6. Company Admin and root_mandate backdating without a reason is rejected (400); with reason succeeds and preserves real submitted_at', () => {
  const serverNow = new Date('2026-12-20T10:00:00.000Z');

  for (const role of ['Company Admin', 'root_mandate']) {
    assert.equal(isBackdateAllowedRole(role), true);

    const noReason = resolveFinancialTransactionDate({
      serverNow,
      userRole: role,
      requestedDate: '2026-12-18',
      backdateReason: '   ',
    });
    assert.equal(noReason.ok, false);
    if (!noReason.ok) {
      assert.equal(noReason.status, 400);
      assert.equal(noReason.auditFlag, 'MISSING_BACKDATE_REASON');
    }

    const withReason = resolveFinancialTransactionDate({
      serverNow,
      userRole: role,
      requestedDate: '2026-12-18',
      backdateReason: 'Manual cash receipt entered late after field trip',
    });
    assert.equal(withReason.ok, true);
    if (withReason.ok) {
      assert.equal(withReason.businessDate, '2026-12-18');
      assert.equal(withReason.originalBusinessDate, '2026-12-20');
      assert.equal(withReason.occurredAt.toISOString(), serverNow.toISOString()); // Never changes submitted_at!
      assert.equal(withReason.isBackdated, true);
      assert.equal(withReason.dateSource, 'ADMIN_BACKDATE');
      assert.equal(withReason.backdateAudit?.oldDate, '2026-12-20');
      assert.equal(withReason.backdateAudit?.newDate, '2026-12-18');
      assert.equal(withReason.backdateAudit?.reason, 'Manual cash receipt entered late after field trip');
    }
  }
});

test('7. Nobody — including Company Admin and root_mandate — may select a future transaction date (400)', () => {
  const serverNow = new Date('2026-12-20T10:00:00.000Z'); // 2026-12-20 13:00 EAT
  for (const role of ['root_mandate', 'Company Admin', 'Loan Officer', 'Branch Admin']) {
    const res = resolveFinancialTransactionDate({
      serverNow,
      userRole: role,
      requestedDate: '2026-12-25',
      backdateReason: 'Trying future date',
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.status, 400);
      assert.equal(res.auditFlag, 'FUTURE_TRANSACTION_DATE_ATTEMPT');
    }
  }
});

test('8. Today/Yesterday/This Week EAT presets respect EAT midnight boundaries', () => {
  const earlyEat = new Date('2026-12-19T22:00:00.000Z'); // 2026-12-20 01:00 EAT (Sunday)
  const today = getEatPresetRange('TODAY', earlyEat);
  assert.equal(today.dateFrom, '2026-12-20');
  assert.equal(today.dateTo, '2026-12-20');

  const yesterday = getEatPresetRange('YESTERDAY', earlyEat);
  assert.equal(yesterday.dateFrom, '2026-12-19');
  assert.equal(yesterday.dateTo, '2026-12-19');

  const thisWeek = getEatPresetRange('THIS_WEEK', earlyEat);
  assert.equal(thisWeek.dateFrom, '2026-12-14'); // Monday
  assert.equal(thisWeek.dateTo, '2026-12-20');   // Sunday
});
