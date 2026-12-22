const MONTH_ABBR = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTH_TITLE = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatMoney(amount: string | number | null | undefined, currency = 'USD'): string {
  const num = Number(amount ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  const formatted = safe.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (currency === 'GBP') return `£${formatted}`;
  if (currency === 'EUR') return `€${formatted}`;
  if (currency === 'USD') return `$${formatted}`;
  return `${currency} ${formatted}`;
}

export function formatNumeric(amount: string | number | null | undefined, decimals = 0): string {
  const num = Number(amount ?? 0);
  const safe = Number.isFinite(num) ? num : 0;
  return safe.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatShortDate(value: string | null | undefined): string {
  if (!value) return '—';
  return value.slice(0, 10);
}

export function formatDdMmYyyy(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const clean = isoDate.slice(0, 10);
  const [y, m, d] = clean.split('-');
  if (!y || !m || !d) return clean;
  return `${d}/${m}/${y}`;
}

export function formatHumanDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const clean = isoDate.slice(0, 10);
  const [y, m, d] = clean.split('-');
  const mi = Number(m) - 1;
  if (!y || Number.isNaN(mi) || mi < 0 || mi > 11 || !d) return clean;
  return `${d} ${MONTH_TITLE[mi]} ${y}`;
}

export function formatMonthLabel(
  isoOrYm: string | null | undefined,
  style: 'upper-dash' | 'title-slash' = 'upper-dash',
): string {
  if (!isoOrYm) return '—';
  const [y, m] = isoOrYm.slice(0, 7).split('-');
  const mi = Number(m) - 1;
  if (!y || Number.isNaN(mi) || mi < 0 || mi > 11) return isoOrYm;
  return style === 'upper-dash' ? `${MONTH_ABBR[mi]}-${y}` : `${MONTH_TITLE[mi]}/${y}`;
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escapeCell = (cell: string | number) => {
    const str = String(cell ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent = [
    headers.map(escapeCell).join(','),
    ...rows.map((r) => r.map(escapeCell).join(',')),
  ].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function getStatusLabelStyle(status: string): string {
  switch (status) {
    case 'ACTIVE':
    case 'APPROVED':
    case 'PAID':
    case 'CONFIRMED':
    case 'VERIFIED':
    case 'COMPLETED':
    case 'POSTED':
    case 'RECOMMEND_APPROVAL':
    case 'APPROVE':
    case 'CLOSED':
    case 'PAID_OFF':
    case 'RELEASED':
      return 'text-emerald-700 font-medium';
    case 'SUBMITTED':
    case 'ASSESSMENT_COMPLETE':
    case 'PENDING':
    case 'PARTIAL':
    case 'PLEDGED':
    case 'RETURNED_FOR_CORRECTION':
    case 'RETURN_FOR_CORRECTION':
    case 'RETURN_CORRECTION':
      return 'text-amber-700 font-medium';
    case 'REJECTED':
    case 'REJECT':
    case 'IN_ARREARS':
    case 'OVERDUE':
    case 'SEIZED':
    case 'SUSPENDED':
      return 'text-red-700 font-medium';
    default:
      return 'text-slate-600 font-medium';
  }
}
