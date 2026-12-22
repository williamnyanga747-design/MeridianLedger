import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { Customer } from '../types/lrms';

interface SearchableCustomerSelectProps {
  id?: string;
  label?: string;
  customers: Customer[];
  value: number | 'ALL' | '';
  onChange: (value: number | 'ALL') => void;
  allowAll?: boolean;
  allLabel?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  className?: string;
}

export function formatCustomerChoiceLabel(c: Customer): string {
  const fullName = [c.firstName, c.middleName, c.lastName]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();
  const ref = c.nationalId || c.customerNumber;
  return `${fullName} -[${ref}]`;
}

export function SearchableCustomerSelect({
  id = 'customer-combobox',
  label,
  customers,
  value,
  onChange,
  allowAll = false,
  allLabel = 'All Customers',
  placeholder = 'Select Customer Name',
  searchPlaceholder = 'Search by name, check no, phone, or ID...',
  className = '',
}: SearchableCustomerSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery('');
    }
  }, [open]);

  const sortedCustomers = useMemo(
    () =>
      [...customers].sort((a, b) =>
        `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`),
      ),
    [customers],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sortedCustomers;
    return sortedCustomers.filter((c) => {
      const full = `${c.firstName} ${c.middleName} ${c.lastName}`.toLowerCase();
      return (
        full.includes(q) ||
        c.nationalId.toLowerCase().includes(q) ||
        c.customerNumber.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
      );
    });
  }, [sortedCustomers, query]);

  const selectedCustomer =
    typeof value === 'number' ? customers.find((c) => c.id === value) ?? null : null;

  const buttonDisplay =
    value === 'ALL' && allowAll
      ? `${allLabel} (${customers.length})`
      : selectedCustomer
        ? formatCustomerChoiceLabel(selectedCustomer)
        : placeholder;

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label htmlFor={id} className="block text-xs font-medium text-slate-700 mb-1">
          {label}
        </label>
      )}
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="w-full min-w-[260px] flex items-center justify-between gap-2 px-3 py-2 text-xs text-left bg-white border border-slate-300 rounded-md hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/20 cursor-pointer"
      >
        <span className={`truncate ${selectedCustomer || value === 'ALL' ? 'font-medium text-slate-900' : 'text-slate-500'}`}>
          {buttonDisplay}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Customer list"
          className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-300 rounded-md shadow-lg z-50 overflow-hidden"
        >
          <div className="p-2 border-b border-slate-200 bg-slate-50 flex items-center gap-2">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              ref={inputRef}
              type="search"
              aria-label="Search customer"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full text-xs bg-transparent focus:outline-none text-slate-900"
            />
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
            {allowAll && (
              <button
                type="button"
                role="option"
                aria-selected={value === 'ALL'}
                onClick={() => {
                  onChange('ALL');
                  setOpen(false);
                }}
                className={`w-full text-left px-3 py-2 text-xs cursor-pointer ${
                  value === 'ALL'
                    ? 'bg-slate-900 text-white font-medium'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {allLabel} ({customers.length})
              </button>
            )}

            {filtered.length === 0 ? (
              <p className="px-3 py-4 text-xs text-slate-500 text-center">
                No matching customers found.
              </p>
            ) : (
              filtered.map((c) => {
                const isSelected = value === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChange(c.id);
                      setOpen(false);
                    }}
                    className={`w-full text-left px-3 py-2 text-xs cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-slate-900 text-white font-medium'
                        : 'text-slate-800 hover:bg-slate-100'
                    }`}
                  >
                    <div className="truncate">{formatCustomerChoiceLabel(c)}</div>
                    <div
                      className={`text-[11px] font-mono ${
                        isSelected ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      {c.customerNumber} · {c.phone}
                      {c.employerInfo ? ` · ${c.employerInfo}` : ''}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
