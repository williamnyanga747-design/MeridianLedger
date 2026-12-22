export const EAT_TIMEZONE = 'Africa/Dar_es_Salaam';
export const EAT_OFFSET_HOURS = 3;
export const EAT_OFFSET_MS = EAT_OFFSET_HOURS * 60 * 60 * 1000;
export const CLOCK_SKEW_FUTURE_MINUTES = 10;
export const CLOCK_SKEW_ONLINE_PAST_HOURS = 24;
export const CLOCK_SKEW_OFFLINE_PAST_DAYS = 30;

export type DateSource = 'SERVER_ONLINE' | 'OFFLINE_OUTBOX' | 'ADMIN_BACKDATE' | 'LEGACY';
export type EatRangePreset = 'TODAY' | 'YESTERDAY' | 'THIS_WEEK' | 'THIS_MONTH';

export interface EatDayUtcBounds {
  dateIso: string;
  startUtc: Date;
  endUtc: Date;
  startUtcIso: string;
  endUtcIso: string;
}

export interface EatPresetRange {
  preset: EatRangePreset;
  dateFrom: string;
  dateTo: string;
  startUtc: Date;
  endUtc: Date;
  startUtcIso: string;
  endUtcIso: string;
}

export interface ClockSkewResult {
  flagged: boolean;
  isFuture: boolean;
  skewMinutes: number | null;
  reason: string | null;
  deviceCreatedAt: Date | null;
}

export interface ResolvedTransactionDateSuccess {
  ok: true;
  occurredAt: Date;
  businessDate: string;
  originalBusinessDate: string | null;
  dateSource: DateSource;
  isBackdated: boolean;
  backdateReason: string | null;
  deviceCreatedAt: Date | null;
  serverReceivedAt: Date;
  eatToday: string;
  clockFlag: ClockSkewResult | null;
  backdateAudit: {
    oldDate: string;
    newDate: string;
    reason: string;
    changedAt: string;
  } | null;
}

export interface ResolvedTransactionDateError {
  ok: false;
  status: 400 | 403;
  error: string;
  auditFlag?: 'UNAUTHORIZED_BACKDATE_ATTEMPT' | 'FUTURE_TRANSACTION_DATE_ATTEMPT' | 'MISSING_BACKDATE_REASON';
  eatToday: string;
  requestedDate: string;
  clockFlag: ClockSkewResult | null;
}

export type ResolvedTransactionDateResult =
  | ResolvedTransactionDateSuccess
  | ResolvedTransactionDateError;

export function isValidIsoDate(value: string | null | undefined): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [y, m, d] = value.split('-').map(Number);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) {
    return false;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function parseInstant(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }
  if (typeof value === 'number') {
    const dt = new Date(value);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const str = String(value).trim();
  if (!str) return null;
  // Date-only strings represent the start of that EAT day.
  if (isValidIsoDate(str)) {
    return getEatDayUtcBounds(str).startUtc;
  }
  const dt = new Date(str);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

const eatDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: EAT_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const eatDateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: EAT_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/**
 * Converts a UTC instant (Date / ISO string / epoch ms) into YYYY-MM-DD in
 * Tanzania time (Africa/Dar_es_Salaam, UTC+3).
 */
export function toEatBusinessDate(instant: Date | string | number): string {
  if (typeof instant === 'string' && isValidIsoDate(instant.trim())) {
    return instant.trim();
  }
  const dt = parseInstant(instant);
  if (!dt) {
    throw new Error('Invalid timestamp supplied to toEatBusinessDate');
  }
  const parts = eatDateFormatter.formatToParts(dt);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  if (y && m && d) {
    return `${y}-${m}-${d}`;
  }
  // Safe UTC+3 arithmetic fallback (Tanzania has no DST)
  const shifted = new Date(dt.getTime() + EAT_OFFSET_MS);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Returns today's calendar date (YYYY-MM-DD) in Africa/Dar_es_Salaam (EAT).
 */
export function getEatTodayIso(now: Date | string | number = new Date()): string {
  return toEatBusinessDate(now);
}

/**
 * Shifts a YYYY-MM-DD date string by `days` calendar days without timezone drift.
 */
export function shiftIsoDate(dateIso: string, days: number): string {
  if (!isValidIsoDate(dateIso)) {
    throw new Error(`Invalid ISO date: ${dateIso}`);
  }
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Returns the exact half-open UTC boundaries [startUtc, endUtc) for a given EAT day.
 * Example: '2026-12-20' EAT => ['2026-12-19T21:00:00.000Z', '2026-12-20T21:00:00.000Z').
 */
export function getEatDayUtcBounds(dateIso: string): EatDayUtcBounds {
  if (!isValidIsoDate(dateIso)) {
    throw new Error(`Invalid ISO date: ${dateIso}`);
  }
  const [y, m, d] = dateIso.split('-').map(Number);
  const startMs = Date.UTC(y, m - 1, d, 0, 0, 0, 0) - EAT_OFFSET_MS;
  const endMs = startMs + 24 * 60 * 60 * 1000;
  const startUtc = new Date(startMs);
  const endUtc = new Date(endMs);
  return {
    dateIso,
    startUtc,
    endUtc,
    startUtcIso: startUtc.toISOString(),
    endUtcIso: endUtc.toISOString(),
  };
}

/**
 * Returns the last calendar day of the month (YYYY-MM-DD) for a given YYYY-MM-DD date.
 */
export function getMonthEndIso(dateIso: string): string {
  if (!isValidIsoDate(dateIso)) {
    throw new Error(`Invalid ISO date: ${dateIso}`);
  }
  const [y, m] = dateIso.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

/**
 * Computes report filter ranges (Today, Yesterday, This Week, This Month) using
 * Tanzania (EAT, Africa/Dar_es_Salaam) day boundaries.
 */
export function getEatPresetRange(
  preset: EatRangePreset,
  now: Date | string | number = new Date(),
): EatPresetRange {
  const today = toEatBusinessDate(now);
  let dateFrom = today;
  let dateTo = today;

  if (preset === 'YESTERDAY') {
    const yesterday = shiftIsoDate(today, -1);
    dateFrom = yesterday;
    dateTo = yesterday;
  } else if (preset === 'THIS_WEEK') {
    const [y, m, d] = today.split('-').map(Number);
    const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sun, 1 = Mon
    const offsetFromMonday = utcDay === 0 ? -6 : 1 - utcDay;
    dateFrom = shiftIsoDate(today, offsetFromMonday);
    dateTo = shiftIsoDate(dateFrom, 6);
  } else if (preset === 'THIS_MONTH') {
    dateFrom = `${today.slice(0, 7)}-01`;
    dateTo = getMonthEndIso(today);
  }

  const startBounds = getEatDayUtcBounds(dateFrom);
  const endBounds = getEatDayUtcBounds(dateTo);

  return {
    preset,
    dateFrom,
    dateTo,
    startUtc: startBounds.startUtc,
    endUtc: endBounds.endUtc,
    startUtcIso: startBounds.startUtcIso,
    endUtcIso: endBounds.endUtcIso,
  };
}

/**
 * Returns true if a UTC instant falls inside the specified EAT calendar day.
 */
export function isInstantInEatDay(instant: Date | string | number, dateIso: string): boolean {
  const dt = parseInstant(instant);
  if (!dt) return false;
  const { startUtc, endUtc } = getEatDayUtcBounds(dateIso);
  const ms = dt.getTime();
  return ms >= startUtc.getTime() && ms < endUtc.getTime();
}

/**
 * Formats any timestamp or ISO date in Africa/Dar_es_Salaam timezone.
 */
export function formatEatDate(
  value: string | Date | null | undefined,
  style: 'iso' | 'dmy' | 'human' = 'dmy',
): string {
  if (!value) return '—';
  let iso: string;
  if (typeof value === 'string' && isValidIsoDate(value.trim())) {
    iso = value.trim();
  } else {
    const dt = parseInstant(value);
    if (!dt) return String(value).slice(0, 10) || '—';
    iso = toEatBusinessDate(dt);
  }
  if (style === 'iso') return iso;
  const [y, m, d] = iso.split('-');
  if (style === 'human') {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mi = Number(m) - 1;
    return `${d} ${months[mi] ?? m} ${y}`;
  }
  return `${d}/${m}/${y}`;
}

/**
 * Formats any UTC timestamp as DD/MM/YYYY, HH:mm EAT in Africa/Dar_es_Salaam.
 */
export function formatEatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  if (typeof value === 'string' && isValidIsoDate(value.trim())) {
    return `${formatEatDate(value.trim(), 'dmy')} (EAT)`;
  }
  const dt = parseInstant(value);
  if (!dt) return String(value) || '—';
  const parts = eatDateTimeFormatter.formatToParts(dt);
  const d = parts.find((p) => p.type === 'day')?.value ?? '';
  const m = parts.find((p) => p.type === 'month')?.value ?? '';
  const y = parts.find((p) => p.type === 'year')?.value ?? '';
  const hr = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const min = parts.find((p) => p.type === 'minute')?.value ?? '00';
  if (d && m && y) {
    return `${d}/${m}/${y}, ${hr}:${min} EAT`;
  }
  return `${formatEatDate(dt, 'dmy')} EAT`;
}

/**
 * Strictly restricts backdating to Company Admin and root_mandate ONLY.
 * Superadmin, Mid Admin, Branch Admin, Loan Officer, Cashier, Retailer,
 * Wholesaler, Store Manager, Agent, and all other roles are NOT permitted.
 */
export function isBackdateAllowedRole(role?: string | null): boolean {
  if (!role) return false;
  const normalized = role.trim().toLowerCase();
  return (
    normalized === 'root_mandate' ||
    normalized === 'company admin' ||
    normalized === 'company_admin' ||
    normalized === 'company administrator' ||
    normalized === 'company owner'
  );
}

/**
 * Detects future or suspiciously skewed client device clocks relative to server time.
 */
export function evaluateClockSkew(
  deviceCreatedAtRaw: string | Date | null | undefined,
  serverNow: Date,
  options?: { isOfflineOutbox?: boolean },
): ClockSkewResult {
  if (!deviceCreatedAtRaw) {
    return {
      flagged: false,
      isFuture: false,
      skewMinutes: null,
      reason: null,
      deviceCreatedAt: null,
    };
  }
  const deviceDt = parseInstant(deviceCreatedAtRaw);
  if (!deviceDt) {
    return {
      flagged: true,
      isFuture: false,
      skewMinutes: null,
      reason: `Unparseable deviceCreatedAt value received: ${String(deviceCreatedAtRaw)}`,
      deviceCreatedAt: null,
    };
  }

  const diffMs = deviceDt.getTime() - serverNow.getTime();
  const skewMinutes = Math.round(diffMs / 60000);

  if (diffMs > CLOCK_SKEW_FUTURE_MINUTES * 60 * 1000) {
    return {
      flagged: true,
      isFuture: true,
      skewMinutes,
      reason: `Device clock is ${skewMinutes} minute(s) ahead of server UTC time (future clock detected).`,
      deviceCreatedAt: deviceDt,
    };
  }

  const maxPastMs = options?.isOfflineOutbox
    ? CLOCK_SKEW_OFFLINE_PAST_DAYS * 24 * 60 * 60 * 1000
    : CLOCK_SKEW_ONLINE_PAST_HOURS * 60 * 60 * 1000;

  if (-diffMs > maxPastMs) {
    const absHours = Math.round(-diffMs / (60 * 60 * 1000));
    return {
      flagged: true,
      isFuture: false,
      skewMinutes,
      reason: options?.isOfflineOutbox
        ? `Offline outbox device timestamp is ${Math.round(absHours / 24)} day(s) older than server sync time.`
        : `Device clock is ${absHours} hour(s) behind server UTC time.`,
      deviceCreatedAt: deviceDt,
    };
  }

  return {
    flagged: false,
    isFuture: false,
    skewMinutes,
    reason: null,
    deviceCreatedAt: deviceDt,
  };
}

/**
 * Authoritative server-side financial transaction date resolver.
 * Enforces Decision 1 (EAT timezone, offline outbox, clock-skew flagging)
 * and Decision 2 (Company Admin / root_mandate past-only backdating with reason,
 * zero future transaction dates for anyone, immutable submitted_at / occurred_at).
 */
export function resolveFinancialTransactionDate(params: {
  serverNow?: Date;
  userRole: string;
  requestedDate?: string | null;
  backdateReason?: string | null;
  isOfflineOutbox?: boolean;
  deviceCreatedAt?: string | Date | null;
  offlineBusinessDate?: string | null;
}): ResolvedTransactionDateResult {
  const serverReceivedAt = params.serverNow ? new Date(params.serverNow.getTime()) : new Date();
  const eatToday = toEatBusinessDate(serverReceivedAt);
  const isOffline = Boolean(params.isOfflineOutbox);

  const clockResult = evaluateClockSkew(params.deviceCreatedAt, serverReceivedAt, {
    isOfflineOutbox: isOffline,
  });
  const clockFlag = clockResult.flagged ? clockResult : null;

  const rawRequested = typeof params.requestedDate === 'string' ? params.requestedDate.trim() : '';
  const trimmedReason = typeof params.backdateReason === 'string' ? params.backdateReason.trim() : '';

  // 1) Offline outbox transaction: preserve original offline EAT business_date,
  //    store device_created_at & server_received_at for audit, never move to sync date.
  if (isOffline) {
    let offlineDate: string | null = null;
    let occurredAt = serverReceivedAt;

    if (clockResult.deviceCreatedAt && !clockResult.isFuture) {
      occurredAt = clockResult.deviceCreatedAt;
      offlineDate = toEatBusinessDate(clockResult.deviceCreatedAt);
    } else if (typeof params.offlineBusinessDate === 'string' && params.offlineBusinessDate.trim()) {
      const candidate = params.offlineBusinessDate.trim();
      if (!isValidIsoDate(candidate)) {
        return {
          ok: false,
          status: 400,
          error: 'Invalid offlineBusinessDate format. Expected YYYY-MM-DD.',
          eatToday,
          requestedDate: candidate,
          clockFlag,
        };
      }
      if (candidate > eatToday) {
        return {
          ok: false,
          status: 400,
          error: 'Future transaction dates are not allowed. Use today or a past date.',
          auditFlag: 'FUTURE_TRANSACTION_DATE_ATTEMPT',
          eatToday,
          requestedDate: candidate,
          clockFlag,
        };
      }
      offlineDate = candidate;
    }

    // If device clock was in the future, do not silently trust a future business date.
    const effectiveBusinessDate =
      offlineDate && offlineDate <= eatToday ? offlineDate : eatToday;

    return {
      ok: true,
      occurredAt,
      businessDate: effectiveBusinessDate,
      originalBusinessDate: effectiveBusinessDate !== eatToday ? eatToday : null,
      dateSource: 'OFFLINE_OUTBOX',
      isBackdated: false,
      backdateReason: null,
      deviceCreatedAt: clockResult.deviceCreatedAt,
      serverReceivedAt,
      eatToday,
      clockFlag,
      backdateAudit: null,
    };
  }

  // 2) Online transaction: server time is always authoritative unless a valid
  //    Admin / root_mandate backdate is explicitly requested with a reason.
  if (!rawRequested || rawRequested === eatToday) {
    return {
      ok: true,
      occurredAt: serverReceivedAt,
      businessDate: eatToday,
      originalBusinessDate: null,
      dateSource: 'SERVER_ONLINE',
      isBackdated: false,
      backdateReason: null,
      deviceCreatedAt: clockResult.deviceCreatedAt,
      serverReceivedAt,
      eatToday,
      clockFlag,
      backdateAudit: null,
    };
  }

  if (!isValidIsoDate(rawRequested)) {
    return {
      ok: false,
      status: 400,
      error: 'Invalid transaction date format. Expected YYYY-MM-DD.',
      eatToday,
      requestedDate: rawRequested,
      clockFlag,
    };
  }

  // Nobody — including Company Admin and root_mandate — may select a future transaction date.
  if (rawRequested > eatToday) {
    return {
      ok: false,
      status: 400,
      error: `Future transaction date (${rawRequested}) is not allowed. Today in Tanzania (EAT) is ${eatToday}. Future due dates are allowed for loans, but not future transaction dates.`,
      auditFlag: 'FUTURE_TRANSACTION_DATE_ATTEMPT',
      eatToday,
      requestedDate: rawRequested,
      clockFlag,
    };
  }

  // Past date requested: ONLY Company Admin and root_mandate are permitted.
  if (!isBackdateAllowedRole(params.userRole)) {
    return {
      ok: false,
      status: 403,
      error: `Only Company Admin and root_mandate may backdate a transaction. Your role (${params.userRole}) must use today's EAT date (${eatToday}).`,
      auditFlag: 'UNAUTHORIZED_BACKDATE_ATTEMPT',
      eatToday,
      requestedDate: rawRequested,
      clockFlag,
    };
  }

  if (!trimmedReason) {
    return {
      ok: false,
      status: 400,
      error: 'A reason is required when selecting a past transaction date (backdating).',
      auditFlag: 'MISSING_BACKDATE_REASON',
      eatToday,
      requestedDate: rawRequested,
      clockFlag,
    };
  }

  // Valid backdate: preserve real system submission timestamp (`occurredAt = serverReceivedAt`)!
  return {
    ok: true,
    occurredAt: serverReceivedAt,
    businessDate: rawRequested,
    originalBusinessDate: eatToday,
    dateSource: 'ADMIN_BACKDATE',
    isBackdated: true,
    backdateReason: trimmedReason,
    deviceCreatedAt: clockResult.deviceCreatedAt,
    serverReceivedAt,
    eatToday,
    clockFlag,
    backdateAudit: {
      oldDate: eatToday,
      newDate: rawRequested,
      reason: trimmedReason,
      changedAt: serverReceivedAt.toISOString(),
    },
  };
}
