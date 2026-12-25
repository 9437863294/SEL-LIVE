'use client';

/**
 * What the Daily Requisition reports share, so the seven of them read the same:
 *
 * - Money: whole rupees on KPI tiles and chart labels, to the paisa in tables — as the entry sheet
 *   shows amounts, so a part payment's paise reconcile (paid + outstanding = net) on screen.
 * - A requisition's date as a local yyyy-MM-dd. The entry sheet and the importer store a Firestore
 *   Timestamp: `String(timestamp)` dropped those entries from every date range, and `toISOString()`
 *   gives the UTC day — a day (and on the 1st, a month) early for an Indian midnight.
 * - Paid and still due, always through `paidOf` / `balanceOf` (src/lib/requisition-progress.ts),
 *   the one reading Daily Requisition and Bank Balance share — so a requisition part paid through a
 *   voucher counts here exactly as it does on the entry sheet and in the cheque register.
 * - The loading, access-denied, could-not-load, KPI-row and chip-strip frames.
 * - The redesigned report's parts, as on the Entry Sheet: one header card with the totals, a Period
 *   filter (the Entry Sheet's presets or a range of your own), and tight striped table rows.
 * - Reading the requisitions (`useRequisitionReportData`) and exporting them (`useReportExport`), both
 *   of which say so when they fail: an empty report means there is nothing, never that a read failed.
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { Timestamp, collection, getDocs } from 'firebase/firestore';
import { AlertTriangle, Download, RefreshCw, ShieldAlert, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { BtToolbar, ToolbarDate, ToolbarSelect } from '@/components/bill-tracking/bt-toolbar';
import { InfoTip } from '@/components/shared/info-tip';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import {
  DailyStatStrip,
  dailyPageContainerClass,
  dailySurfaceCardClass,
  type DailyStat,
} from '@/components/daily-requisition/module-shell';
import { useToast } from '@/hooks/use-toast';
import { readReportRange } from '@/lib/daily-requisition-report-hub';
import { DR_DATE_PRESETS, resolveDatePreset, type DRDatePreset } from '@/lib/daily-requisition-settings';
import { db } from '@/lib/firebase';
import { exportWorkbook, type ExcelSheet } from '@/lib/report-excel';
import type { DailyRequisitionEntry } from '@/lib/types';
import { cn } from '@/lib/utils';
import { recordExport } from './hub-parts';

// The totals themselves are a plain library, so they are tested; the reports take them from here.
export { addTo, emptyTotals, groupTotals, totalsOf, type GroupTotals, type RequisitionTotals } from '@/lib/daily-requisition-report-totals';

/* ── Money ────────────────────────────────────────────────────────────────────────────────── */

const INR_WHOLE = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const INR_EXACT = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** ₹12,34,568 — whole rupees, for KPI tiles and chart labels. */
export const inrWhole = (value: number | null | undefined): string => INR_WHOLE.format(Number(value) || 0);

/** ₹12,34,567.89 — to the paisa, for tables. */
export const inr = (value: number | null | undefined): string => INR_EXACT.format(Number(value) || 0);

/** Sums of floats drift (0.1 + 0.2); exports get the figure to the paisa. */
export const round2 = (value: number): number => Math.round((Number(value) || 0) * 100) / 100;

/** A part as a share of a total, "12.3%"; "0.0%" when the total is nothing. */
export const pctOf = (part: number, total: number): string =>
  total > 0 ? `${((part / total) * 100).toFixed(1)}%` : '0.0%';

/* ── Dates ────────────────────────────────────────────────────────────────────────────────── */

const pad2 = (n: number) => String(n).padStart(2, '0');

/** A moment's local calendar day, yyyy-MM-dd. */
export const localDateKey = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** A Firestore Timestamp, Date, millis or date string as a Date; null when there is none. */
export function toJsDate(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') return Number.isFinite(value) ? new Date(value) : null;
  if (typeof value === 'string') {
    const text = value.trim();
    // A bare day is that day here; `new Date('2026-09-01')` would read it as UTC midnight.
    const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (day) return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  // A Timestamp that lost its prototype on the way (serialised, or another SDK copy).
  const maybe = value as { toDate?: () => Date; seconds?: number };
  if (typeof maybe.toDate === 'function') return maybe.toDate();
  if (typeof maybe.seconds === 'number') return new Date(maybe.seconds * 1000);
  return null;
}

/** A requisition's date as a local yyyy-MM-dd, or '' when it has none. */
export function dateKeyOf(value: unknown): string {
  const d = toJsDate(value);
  return d ? localDateKey(d) : '';
}

/** Whether a yyyy-MM-dd falls in an optional, inclusive from / to range. Undated rows only match no range. */
export function inDateRange(key: string, from: string, to: string): boolean {
  if (!from && !to) return true;
  if (!key) return false;
  return (!from || key >= from) && (!to || key <= to);
}

/** "01 Sep 2026", or an em dash. */
export function formatDay(value: unknown): string {
  const d = toJsDate(value);
  return d ? d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
}

/* ── Reading the requisitions ──────────────────────────────────────────────────────────────── */

export interface RequisitionReportData {
  entries: DailyRequisitionEntry[];
  /** Department and project names by id; empty when they could not be read (ids then show). */
  departmentNames: Record<string, string>;
  projectNames: Record<string, string>;
}

const NO_DATA: RequisitionReportData = { entries: [], departmentNames: {}, projectNames: {} };

/**
 * Every requisition, with the department and project names they point at. Pass the report's own view
 * permission once it is known: nothing is read before that. `failed` when the requisitions could not
 * be read — show `ReportLoadError`, not an empty report — and `retry` reads them again.
 */
export function useRequisitionReportData(enabled: boolean): RequisitionReportData & { isLoading: boolean; failed: boolean; retry: () => void } {
  const [data, setData] = useState<RequisitionReportData | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    // Names are a nicety: without them a report falls back to the id.
    const names = (name: string, nameOf: (data: Record<string, unknown>) => unknown) =>
      getDocs(collection(db, name))
        .then((snap) => Object.fromEntries(snap.docs.map((d) => [d.id, String(nameOf(d.data()) || d.id)])))
        .catch(() => ({}) as Record<string, string>);
    Promise.all([
      getDocs(collection(db, 'dailyRequisitions')),
      names('departments', (d) => d.name),
      names('projects', (d) => d.projectName || d.name),
    ])
      .then(([snap, departmentNames, projectNames]) => {
        if (!active) return;
        setData({ entries: snap.docs.map((d) => ({ id: d.id, ...d.data() }) as DailyRequisitionEntry), departmentNames, projectNames });
        setFailed(false);
      })
      .catch((error) => {
        console.error('Could not read the daily requisitions', error);
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [enabled, attempt]);

  const retry = useCallback(() => {
    setFailed(false);
    setAttempt((n) => n + 1);
  }, []);

  return { ...(data ?? NO_DATA), isLoading: data === null && !failed, failed: data === null && failed, retry };
}

/** The report could not be read: its header, what happened, and a way to try again. */
export function ReportLoadError({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <div className={dailyPageContainerClass}>
      <PageHeader eyebrow="Daily Requisition" title={title} backHref="/daily-requisition/reports" />
      <Card className={dailySurfaceCardClass}>
        <CardContent className="flex flex-col items-center gap-3 p-8 text-center" role="alert">
          <AlertTriangle className="h-10 w-10 text-amber-600" aria-hidden="true" />
          <p className="font-medium">The requisitions could not be read.</p>
          <p className="max-w-md text-sm text-muted-foreground">
            This is not an empty report. Check your connection and try again; if it keeps failing, your access may have changed.
          </p>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={onRetry}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}

/* ── Exporting ────────────────────────────────────────────────────────────────────────────── */

/** An amount column's Excel format: a number Excel can add up, shown to the paisa. */
export const EXCEL_MONEY = '#,##0.00';

/**
 * A report's Excel export: one at a time, noted for the hub's "Recently exported" only once the file
 * is made, and a message when it could not be.
 */
export function useReportExport(): { isExporting: boolean; exportSheets: (filename: string, sheets: ExcelSheet[]) => Promise<void> } {
  const { toast } = useToast();
  const [isExporting, setIsExporting] = useState(false);
  const exportSheets = async (filename: string, sheets: ExcelSheet[]) => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      await exportWorkbook(filename, sheets);
      recordExport(window.location.pathname);
      toast({ title: 'Exported', description: filename });
    } catch (error) {
      console.error('Could not export the report', error);
      toast({ title: 'Could not export', description: 'The Excel file was not made. Try again.', variant: 'destructive' });
    } finally {
      setIsExporting(false);
    }
  };
  return { isExporting, exportSheets };
}

/** "2026-04-01-to-2026-12-24", or "all-time", for an export's file name. */
export const rangeSuffix = (from: string, to: string): string => (from || to ? `${from || 'start'}-to-${to || 'today'}` : 'all-time');

/* ── Period ───────────────────────────────────────────────────────────────────────────────── */

export type ReportPeriod = DRDatePreset | 'custom';

/** The Entry Sheet's date presets, then a range of your own. "All time" is the select's empty choice. */
const PERIOD_OPTIONS = [
  ...DR_DATE_PRESETS.filter((preset) => preset.value !== 'all'),
  { value: 'custom', label: 'Custom range' },
];

export interface ReportPeriodState {
  period: ReportPeriod;
  setPeriod: (period: ReportPeriod) => void;
  customFrom: string;
  setCustomFrom: (value: string) => void;
  customTo: string;
  setCustomTo: (value: string) => void;
  /** The period as an inclusive yyyy-MM-dd range; both empty for all time. */
  dateFrom: string;
  dateTo: string;
  /** "This month", "01 Sep 2026 – 30 Sep 2026", "All time". */
  label: string;
  /** Back to all time. */
  clear: () => void;
}

/**
 * A report's period: a preset, or a from / to of your own. Opened from the Reports hub it starts on
 * the hub's range (`reportRangeQuery`), so the card's figure and the report agree; opened any other
 * way, on `initial`.
 */
export function useReportPeriod(initial: ReportPeriod = 'all'): ReportPeriodState {
  const params = useSearchParams();
  const [carried] = useState(() => readReportRange((name) => params.get(name)));
  const [period, setPeriod] = useState<ReportPeriod>(carried ? (carried.from || carried.to ? 'custom' : 'all') : initial);
  const [customFrom, setCustomFrom] = useState(carried?.from ?? '');
  const [customTo, setCustomTo] = useState(carried?.to ?? '');

  const { dateFrom, dateTo } = useMemo(() => {
    if (period === 'custom') return { dateFrom: customFrom, dateTo: customTo };
    const range = resolveDatePreset(period);
    return range ? { dateFrom: localDateKey(range.from), dateTo: localDateKey(range.to) } : { dateFrom: '', dateTo: '' };
  }, [period, customFrom, customTo]);

  const label =
    period !== 'custom'
      ? (DR_DATE_PRESETS.find((preset) => preset.value === period)?.label ?? 'All time')
      : dateFrom && dateTo
        ? `${formatDay(dateFrom)} – ${formatDay(dateTo)}`
        : dateFrom
          ? `From ${formatDay(dateFrom)}`
          : dateTo
            ? `Until ${formatDay(dateTo)}`
            : 'All time';

  const clear = () => {
    setPeriod('all');
    setCustomFrom('');
    setCustomTo('');
  };

  return { period, setPeriod, customFrom, setCustomFrom, customTo, setCustomTo, dateFrom, dateTo, label, clear };
}

/* ── Department ───────────────────────────────────────────────────────────────────────────── */

/** The filter's choice for requisitions with no department on them. */
const NO_DEPARTMENT = '__none__';

export interface ReportDepartmentState {
  value: string;
  setValue: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  /** Whether a requisition is in the department chosen; every one is until one is chosen. */
  matches: (entry: DailyRequisitionEntry) => boolean;
  /** The department chosen, by name; '' for all. */
  label: string;
}

/** A report's department filter: only the departments its requisitions carry, so no choice comes up empty. */
export function useReportDepartment(entries: readonly DailyRequisitionEntry[], names: Record<string, string>): ReportDepartmentState {
  const [value, setValue] = useState('');
  const options = useMemo(() => {
    const ids = new Set(entries.map((e) => e.departmentId || ''));
    return [
      ...[...ids]
        .filter(Boolean)
        .map((id) => ({ value: id, label: names[id] || id }))
        .sort((a, b) => a.label.localeCompare(b.label)),
      ...(ids.has('') ? [{ value: NO_DEPARTMENT, label: '(No department)' }] : []),
    ];
  }, [entries, names]);
  const matches = useCallback(
    (entry: DailyRequisitionEntry) => !value || (entry.departmentId || NO_DEPARTMENT) === value,
    [value],
  );
  return { value, setValue, options, matches, label: value ? (options.find((o) => o.value === value)?.label ?? '') : '' };
}

/**
 * The filter row under the header card — Bill Tracking's filter toolbar, as on the Bill Register:
 * Period, its own From / To when custom, Department when the report has one, any `children` controls,
 * and Clear.
 */
export function ReportPeriodFilter({
  state,
  department,
  children,
}: {
  state: ReportPeriodState;
  department?: ReportDepartmentState;
  children?: ReactNode;
}) {
  return (
    <BtToolbar
      controls={
        <>
          <ToolbarSelect
            label="Period"
            value={state.period === 'all' ? '' : state.period}
            onChange={(value) => state.setPeriod((value || 'all') as ReportPeriod)}
            options={PERIOD_OPTIONS}
            allLabel="All time"
          />
          {state.period === 'custom' ? (
            <>
              <ToolbarDate label="From" value={state.customFrom} onChange={state.setCustomFrom} />
              <ToolbarDate label="To" value={state.customTo} onChange={state.setCustomTo} />
            </>
          ) : null}
          {department ? (
            <ToolbarSelect label="Department" value={department.value} onChange={department.setValue} options={department.options} allLabel="All departments" />
          ) : null}
          {children}
        </>
      }
      activeCount={(state.period !== 'all' ? 1 : 0) + (department?.value ? 1 : 0)}
      onClear={() => {
        state.clear();
        department?.setValue('');
      }}
    />
  );
}

/* ── The redesigned report's frame ────────────────────────────────────────────────────────── */

/**
 * One card, as on the Entry Sheet: the report — back, icon, title, its actions, with what it shows
 * behind an (i) beside the title — then its totals as a strip of figures.
 */
export function ReportHeaderCard({
  icon,
  title,
  description,
  actions,
  stats,
}: {
  icon: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  stats: DailyStat[];
}) {
  return (
    <section className="overflow-hidden rounded-xl border bg-card shadow-sm">
      {/* A `space-y-*` parent: globals.css then drops the header's own bottom margin. */}
      <div className="space-y-0 px-4 py-3 sm:px-5 sm:py-4">
        <PageHeader
          eyebrow="Daily Requisition"
          icon={icon}
          title={title}
          badge={description ? <InfoTip label={`About ${typeof title === 'string' ? title : 'this report'}`}>{description}</InfoTip> : undefined}
          backHref="/daily-requisition/reports"
          actions={actions}
        />
      </div>
      <DailyStatStrip flush items={stats} />
    </section>
  );
}

/** The header card's export button (see `useReportExport`). */
export function ExportExcelButton({ onClick, busy, disabled = false }: { onClick: () => void; busy: boolean; disabled?: boolean }) {
  return (
    <Button
      size="sm"
      variant="outline"
      className="gap-1.5"
      onClick={onClick}
      disabled={busy || disabled}
    >
      <Download className="h-4 w-4" />
      {busy ? 'Exporting…' : 'Export Excel'}
    </Button>
  );
}

/** A report table's rhythm: the app's compact table density, whatever the Table rows setting. */
export const REPORT_TABLE = '[--table-cell-py:0.375rem] [--table-head-h:2.25rem]';

/** A report table's row: striped like the module's registers. A totals row keeps its own fill. */
export const REPORT_ROW = 'border-slate-100 even:bg-slate-50 hover:bg-emerald-50';

/** A name in a report table, on one line: cut short with "…", the whole of it on hover. */
export function CellName({ text, className }: { text: string; className?: string }) {
  return (
    <span className={cn('block max-w-[260px] truncate', className)} title={text}>
      {text}
    </span>
  );
}

/** A count or amount with a small bar beside it — on the same line, so the row stays one line tall. */
export function ValueBar({ value, share, barClassName }: { value: ReactNode; share: number; barClassName: string }) {
  return (
    <div className="flex items-center justify-end gap-2">
      <div className="h-1.5 w-20 shrink-0 rounded-full bg-slate-100" aria-hidden="true">
        <div className={cn('h-1.5 rounded-full bg-gradient-to-r', barClassName)} style={{ width: `${Math.max(0, Math.min(share, 1)) * 100}%` }} />
      </div>
      <span className="whitespace-nowrap tabular-nums">{value}</span>
    </div>
  );
}

/* ── Frames ───────────────────────────────────────────────────────────────────────────────── */

/** The one row of KPI tiles above a report's table: one column on a phone, then two, then four. */
export function KpiRow({ children }: { children: ReactNode }) {
  return <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">{children}</div>;
}

export interface Chip {
  key: string;
  label: string;
  count: number;
  tone?: StatusTone;
  /** A muted figure after the chip, e.g. the amount behind the count. */
  hint?: string;
}

/** Counts per status or bucket as one wrapping line of chips — the compact stand-in for a card each. */
export function ChipStrip({ label, chips }: { label: string; chips: Chip[] }) {
  return (
    <ul aria-label={label} className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
      {chips.map((chip) => (
        <li key={chip.key} className={cn('flex min-w-0 items-center gap-1.5', chip.count === 0 && 'opacity-60')}>
          <StatusBadge status={chip.label} tone={chip.tone} dot>
            {chip.label}
            <span className="font-semibold tabular-nums">{chip.count}</span>
          </StatusBadge>
          {chip.hint ? <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">{chip.hint}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** While permissions or the report's data load. */
export function ReportSkeleton({
  filters = true,
  strip = false,
  panel = false,
}: {
  /** A filter bar under the header. */
  filters?: boolean;
  /** A chip strip under the KPI row. */
  strip?: boolean;
  /** A chart or breakdown card before the table. */
  panel?: boolean;
}) {
  return (
    <div className={dailyPageContainerClass} aria-busy="true">
      <div className="mb-5 flex items-start gap-3">
        <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-6 w-full max-w-xs" />
          <Skeleton className="h-4 w-full max-w-lg" />
        </div>
      </div>
      {filters && <Skeleton className="mb-4 h-10 w-full rounded-xl" />}
      <KpiRow>
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[74px] rounded-xl" />
        ))}
      </KpiRow>
      {strip && <Skeleton className="mb-4 h-6 w-full max-w-2xl rounded-full" />}
      {panel && <Skeleton className="mb-4 h-56 w-full rounded-2xl" />}
      <Skeleton className="h-80 w-full rounded-2xl" />
    </div>
  );
}

/** The standard Access Denied card. */
export function AccessDeniedCard({ message = 'You do not have permission to view this report.' }: { message?: string }) {
  return (
    <Card className={dailySurfaceCardClass}>
      <CardHeader>
        <CardTitle>Access Denied</CardTitle>
        <CardDescription>{message}</CardDescription>
      </CardHeader>
      <CardContent className="flex justify-center p-8">
        <ShieldAlert className="h-16 w-16 text-destructive" aria-hidden="true" />
      </CardContent>
    </Card>
  );
}

/** No permission: the report's header, back to Daily Requisition, over the Access Denied card. */
export function ReportAccessDenied({ title, description, message }: { title: string; description?: string; message?: string }) {
  return (
    <div className={dailyPageContainerClass}>
      <PageHeader
        eyebrow="Daily Requisition"
        title={title}
        description={description}
        backHref="/daily-requisition"
        backLabel="Back to Daily Requisition"
      />
      <AccessDeniedCard message={message} />
    </div>
  );
}
