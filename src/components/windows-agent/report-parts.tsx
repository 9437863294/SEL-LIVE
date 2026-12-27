'use client';

/** What every report shares: the recorded days of a period, the notes above them, paging and Excel. */

import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Pager } from '@/components/shared/pager';
import { todayWorkDate } from '@/lib/windows-agent';
import { departmentNames, toReportDay, type ReportDay } from '@/lib/windows-agent-reports';
import { fetchDailyActivity } from '@/lib/windows-agent-service';
import type { PeriodPreset, PeriodState } from './filters';
import { useWindowsAgent, useWindowsAgentAction, useWindowsAgentQuery } from './hooks';
import { LimitNotice, LoadFailed, ScopeNotice, dayLabel } from './ui';

/** Person-days read at once: about 160 people for a month. */
export const DAY_LIMIT = 5000;

/** The period every report opens on. */
export const DEFAULT_PERIOD: Exclude<PeriodPreset, 'custom'> = '7d';

export interface ReportDays {
  days: ReportDay[];
  /** Nothing to show yet. */
  loading: boolean;
  error: Error | null;
  refresh: () => void;
}

/** The recorded days of the period, of the people this viewer may see. */
export function useReportDays(period: PeriodState, allowed: boolean): ReportDays {
  const { scope, directoryById, settings, loading } = useWindowsAgent();
  const query = useWindowsAgentQuery(
    'Loading recorded days',
    () => fetchDailyActivity({ scope, fromDate: period.from, toDate: period.to, max: DAY_LIMIT }),
    [JSON.stringify(scope), period.from, period.to],
    { enabled: allowed && !loading },
  );

  const days = useMemo(() => {
    const today = todayWorkDate();
    return (query.data ?? []).map((row) => {
      const person = directoryById.get(row.userId);
      return toReportDay(row, {
        name: row.userName || person?.name || row.userId,
        department: row.departmentName || person?.departmentName || null,
        today,
        minimumFullDaySeconds: settings.minimumFullDaySeconds,
      });
    });
  }, [query.data, directoryById, settings.minimumFullDaySeconds]);

  return { days, loading: query.loading, error: query.error, refresh: query.refresh };
}

/** What to know before reading the figures: whose they are, what failed, what was left out. */
export function ReportNotices({ report }: { report: ReportDays }) {
  const { scope } = useWindowsAgent();
  return (
    <>
      <ScopeNotice scope={scope} />
      {report.error ? <LoadFailed error={report.error} onRetry={report.refresh} /> : null}
      <LimitNotice shown={report.days.length} limit={DAY_LIMIT} what="recorded days" />
    </>
  );
}

export const periodText = (period: Pick<PeriodState, 'from' | 'to'>): string =>
  period.from === period.to ? dayLabel(period.from) : `${dayLabel(period.from)} to ${dayLabel(period.to)}`;

/* ── filters ─────────────────────────────────────────────────────────────────────────────────── */

export const ALL = 'all';

export function DepartmentFilter({ days, value, onChange }: { days: readonly ReportDay[]; value: string; onChange: (value: string) => void }) {
  const names = useMemo(() => {
    const present = departmentNames(days);
    // The chosen one stays on the list when a new period has nobody from it.
    return value === ALL || present.includes(value) ? present : [value, ...present];
  }, [days, value]);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label="Department" className="text-left [&>span]:truncate sm:max-w-[16rem]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All departments</SelectItem>
        {names.map((name) => (
          <SelectItem key={name} value={name}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Whether any of the texts holds what was typed. */
export function matches(needle: string, ...texts: string[]): boolean {
  const wanted = needle.trim().toLowerCase();
  return !wanted || texts.some((text) => text.toLowerCase().includes(wanted));
}

/* ── long lists ──────────────────────────────────────────────────────────────────────────────── */

const PAGE_SIZE = 100;

/** One page of a list; `resetOn` changing (a filter, a period) goes back to the first. */
export function usePaged<T>(rows: readonly T[], resetOn: string): { visible: T[]; pager: React.ReactNode } {
  const [state, setState] = useState({ resetOn, page: 1 });
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = state.resetOn === resetOn ? Math.min(state.page, pages) : 1;
  return {
    visible: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    pager:
      pages > 1 ? <Pager page={page} pages={pages} total={rows.length} pageSize={PAGE_SIZE} onPage={(next) => setState({ resetOn, page: next })} /> : undefined,
  };
}

/* ── Excel ───────────────────────────────────────────────────────────────────────────────────── */

export function ExportButton({ rows, onExport }: { rows: number; onExport: () => Promise<void> }) {
  const { run, pending } = useWindowsAgentAction();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-9"
      disabled={pending || rows === 0}
      onClick={() => void run('Excel file made', onExport, `${rows.toLocaleString('en-IN')} ${rows === 1 ? 'row' : 'rows'}, as filtered on this page.`)}
    >
      <Download className="mr-2 h-4 w-4" aria-hidden />
      Export
    </Button>
  );
}

/** The figures above a report: nothing when it could not be read, so a zero always means none. */
export function ReportFigures({ report, children }: { report: { loading: boolean; error: Error | null }; children: React.ReactNode }) {
  if (report.error) return null;
  return report.loading ? <Skeleton className="h-40 rounded-xl" /> : <>{children}</>;
}
