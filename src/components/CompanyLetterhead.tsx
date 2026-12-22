import type { Branch, Company } from '../types/lrms';

interface CompanyLetterheadProps {
  company?: Company | null;
  consolidatedTitle?: string;
  branch?: Branch | null;
  branchLabel?: string;
  reportTitle: string;
  subtitle?: string;
}

export function CompanyLetterhead({
  company,
  consolidatedTitle,
  branch,
  branchLabel,
  reportTitle,
  subtitle,
}: CompanyLetterheadProps) {
  const displayName = (
    company?.companyName ||
    consolidatedTitle ||
    'MERIDIAN LEDGER MICROFINANCE'
  ).toUpperCase();
  const shortCode = (company?.companyCode || 'ML').slice(0, 4).toUpperCase();
  const resolvedBranchLabel = (
    branchLabel ||
    (branch ? `${branch.branchName} BRANCH` : 'ALL BRANCHES')
  ).toUpperCase();

  return (
    <div className="px-6 pt-6 pb-4 bg-white border-b border-slate-200">
      <div className="flex flex-col sm:flex-row items-center justify-center gap-4 text-center pb-3 border-b-2 border-red-800">
        {/* Clean Company Crest / Emblem */}
        <div className="flex flex-col items-center shrink-0">
          <div className="w-14 h-14 rounded-full border-2 border-sky-700 bg-sky-50/70 flex items-center justify-center">
            <svg
              viewBox="0 0 40 40"
              className="w-9 h-9 text-sky-800"
              fill="none"
              aria-hidden="true"
            >
              <circle cx="20" cy="20" r="16" stroke="currentColor" strokeWidth="1.6" strokeDasharray="3 2" />
              <path
                d="M11 26L17.5 19.5L22 23.5L29 14"
                stroke="#15803D"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M24.5 14H29V18.5"
                stroke="#15803D"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <span className="text-[10px] font-bold tracking-wider text-slate-700 font-mono mt-1">
            {shortCode}
          </span>
        </div>

        {/* Dynamic Company Identity */}
        <div className="space-y-0.5">
          <h2 className="text-lg sm:text-xl font-bold tracking-tight text-sky-800">
            {displayName}
          </h2>
          <p className="text-[11px] font-semibold text-slate-700">
            {company?.address || 'Headquarters Office · Multi-Branch Operations'}
          </p>
          <p className="text-[11px] text-slate-600">
            Mobile: <span className="font-mono">{company?.phone || '—'}</span>
            {' ; '}Email: <span>{company?.email || '—'}</span>
          </p>
        </div>
      </div>

      {/* Centered Branch & Underlined Report Title */}
      <div className="pt-4 text-center space-y-1">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-900 underline underline-offset-4">
          {resolvedBranchLabel}
        </p>
        <h3 className="text-sm font-bold uppercase tracking-wide text-slate-900 underline underline-offset-4">
          {reportTitle}
        </h3>
        {subtitle && (
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-800 underline underline-offset-4 pt-0.5">
            {subtitle}
          </p>
        )}
      </div>
    </div>
  );
}
