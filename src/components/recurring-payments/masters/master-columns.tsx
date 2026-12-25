'use client';

import { useCallback, useState, type ReactNode } from 'react';
import { AlertTriangle, Columns3 } from 'lucide-react';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { currency, maskAccount } from '@/lib/recurring-payments';
import { formatDay } from '@/lib/recurring-payments-analytics';
import { cn } from '@/lib/utils';
import { masterScope } from './master-utils';
import type { MasterRow } from './use-masters-overview';

/** The masters register's columns between the pinned title and the pinned actions. */
export interface MasterColumn {
  key: string;
  label: string;
  align?: 'right';
  /** Shown until the user picks otherwise. */
  usual?: boolean;
  cell: (row: MasterRow, today: string) => ReactNode;
}

function Clipped({ text, className }: { text?: string; className?: string }) {
  if (!text) return <span className="text-muted-foreground">—</span>;
  return <span className={cn('block truncate', className)} title={text}>{text}</span>;
}

/** An amount nobody entered is not a cost of ₹0. */
const money = (value: number) => (value > 0 ? currency(value) : <span className="text-muted-foreground">Not set</span>);

export const MASTER_COLUMNS: readonly MasterColumn[] = [
  { key: 'vendor', label: 'Vendor', usual: true, cell: ({ master }) => <Clipped text={master.vendorName} className="max-w-[8rem] 2xl:max-w-[14rem]" /> },
  { key: 'frequency', label: 'Frequency', usual: true, cell: ({ master }) => master.frequency },
  {
    key: 'nextDue',
    label: 'Next due',
    usual: true,
    cell: ({ nextDue }, today) =>
      nextDue && nextDue < today ? (
        <span className="inline-flex items-center gap-1 text-rose-700"><AlertTriangle className="h-3.5 w-3.5" aria-label="Past due" />{formatDay(nextDue)}</span>
      ) : (
        formatDay(nextDue)
      ),
  },
  { key: 'amount', label: 'Amount', align: 'right', usual: true, cell: ({ master }) => money(Number(master.amount || 0)) },
  { key: 'monthly', label: 'Monthly cost', align: 'right', usual: true, cell: ({ monthlyCost }) => money(monthlyCost) },
  { key: 'owner', label: 'Owner', usual: true, cell: ({ ownerName }) => <Clipped text={ownerName || 'Unassigned'} className="max-w-[7rem] 2xl:max-w-[12rem]" /> },
  { key: 'status', label: 'Status', usual: true, cell: ({ master }) => <StatusBadge status={master.status} /> },
  { key: 'issue', label: 'Needs attention', cell: ({ issue, sendIssue }) => <Clipped text={[issue, sendIssue].filter(Boolean).join('. ')} className="max-w-[16rem]" /> },
  { key: 'category', label: 'Category', cell: ({ master }) => <Clipped text={master.category} className="max-w-[12rem]" /> },
  { key: 'scope', label: 'Project or branch', cell: ({ master }) => <Clipped text={masterScope(master)} className="max-w-[14rem]" /> },
  { key: 'department', label: 'Department', cell: ({ master }) => <Clipped text={master.department} className="max-w-[12rem]" /> },
  { key: 'costCentre', label: 'Cost centre', cell: ({ master }) => <Clipped text={master.costCentre} className="max-w-[10rem]" /> },
  { key: 'ledger', label: 'Ledger', cell: ({ master }) => <Clipped text={master.ledger} className="max-w-[10rem]" /> },
  { key: 'bookedDepartment', label: 'Department in Expenses', cell: ({ bookedDepartment }) => <Clipped text={bookedDepartment} className="max-w-[12rem]" /> },
  { key: 'headOfAccount', label: 'Head of account', cell: ({ booking }) => <Clipped text={booking?.headOfAccount} className="max-w-[12rem]" /> },
  { key: 'subHeadOfAccount', label: 'Sub-head of account', cell: ({ booking }) => <Clipped text={booking?.subHeadOfAccount} className="max-w-[12rem]" /> },
  { key: 'account', label: 'Account', cell: ({ master }) => maskAccount(master.accountNumber) || <span className="text-muted-foreground">—</span> },
  { key: 'amountType', label: 'Amount type', cell: ({ master }) => master.amountType || 'Fixed' },
  { key: 'yearly', label: 'Yearly cost', align: 'right', cell: ({ monthlyCost }) => money(monthlyCost * 12) },
  { key: 'outstanding', label: 'Outstanding', align: 'right', cell: ({ outstanding }) => currency(outstanding) },
  { key: 'overdue', label: 'Overdue payments', align: 'right', cell: ({ overdueCount }) => overdueCount },
  { key: 'lastBill', label: 'Last bill', align: 'right', cell: ({ lastBill }) => (lastBill === null ? <span className="text-muted-foreground">None yet</span> : currency(lastBill)) },
  { key: 'startDate', label: 'Start date', cell: ({ master }) => formatDay(master.startDate) },
  { key: 'endDate', label: 'End date', cell: ({ master }) => (master.endDate ? formatDay(master.endDate) : 'No end date') },
  { key: 'automatic', label: 'Automatic generation', cell: ({ master }) => (master.autoGenerationEnabled === false ? 'Off' : 'On') },
];

const USUAL = MASTER_COLUMNS.filter((column) => column.usual).map((column) => column.key);
const STORAGE_KEY = 'rp-master-columns';

function storedColumns(): string[] {
  if (typeof window === 'undefined') return USUAL;
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null');
    const known = Array.isArray(saved) ? saved.filter((key): key is string => MASTER_COLUMNS.some((column) => column.key === key)) : [];
    return known.length ? known : USUAL;
  } catch {
    return USUAL;
  }
}

/** Which columns this browser shows, remembered between visits. */
export function useMasterColumns() {
  const [shown, setShown] = useState<string[]>(storedColumns);
  const save = useCallback((next: string[]) => {
    setShown(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Private browsing: the choice lasts until the page is left.
    }
  }, []);
  return {
    columns: MASTER_COLUMNS.filter((column) => shown.includes(column.key)),
    isShown: (key: string) => shown.includes(key),
    toggle: (key: string) => save(shown.includes(key) ? shown.filter((item) => item !== key) : [...shown, key]),
    reset: () => save(USUAL),
    changed: shown.length !== USUAL.length || shown.some((key) => !USUAL.includes(key)),
  };
}

export function MasterColumnPicker({ control }: { control: ReturnType<typeof useMasterColumns> }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" className="gap-1.5 max-sm:hidden">
          <Columns3 className="h-4 w-4" aria-hidden="true" />
          Columns
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[60vh] w-56 overflow-y-auto">
        <DropdownMenuLabel>Columns shown</DropdownMenuLabel>
        {MASTER_COLUMNS.map((column) => (
          <DropdownMenuCheckboxItem
            key={column.key}
            checked={control.isShown(column.key)}
            onCheckedChange={() => control.toggle(column.key)}
            // Stays open, so several can be ticked in one go.
            onSelect={(event) => event.preventDefault()}
          >
            {column.label}
          </DropdownMenuCheckboxItem>
        ))}
        {control.changed && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={control.reset}>Back to the usual columns</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
