'use client';

import { useMemo, useState } from 'react';
import { TrendingUp } from 'lucide-react';
import type { DailyRequisitionEntry } from '@/lib/types';
import { useAuthorization } from '@/hooks/useAuthorization';
import { changePct, isCancelled, monthToDate } from '@/lib/daily-requisition-report-hub';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { InfoTip } from '@/components/shared/info-tip';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { TableCard } from '@/components/shared/table-card';
import { BtToolbar, ToolbarSelect } from '@/components/bill-tracking/bt-toolbar';
import { dailyPageContainerClass } from '@/components/daily-requisition/module-shell';
import {
  EXCEL_MONEY,
  ExportExcelButton,
  REPORT_ROW,
  REPORT_TABLE,
  ReportAccessDenied,
  ReportHeaderCard,
  ReportLoadError,
  ReportSkeleton,
  ValueBar,
  dateKeyOf,
  inDateRange,
  inr,
  inrWhole,
  localDateKey,
  round2,
  totalsOf,
  useReportExport,
  useRequisitionReportData,
} from '../_components/report-kit';

/** yyyy-MM of a local day. (`toISOString` gives the UTC day — for an Indian midnight on the 1st, the month before.) */
const monthKeyOf = (d: Date): string => localDateKey(d).slice(0, 7);

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const d = new Date(Number(y), Number(m) - 1, 1);
  return d.toLocaleString('en-IN', { month: 'short', year: '2-digit' });
}

const DESCRIPTION =
  'How many requisitions were received each month and for how much, by reception date, over the last 6, 12 or 24 months. Cancelled ones are left out.';

const DEFAULT_SPAN = '6';
const SPAN_OPTIONS = [
  { value: '6', label: 'Last 6 months' },
  { value: '12', label: 'Last 12 months' },
  { value: '24', label: 'Last 24 months' },
];

export default function MonthlyTrendReportPage() {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can('View', 'Daily Requisition.Reports') || can('View', 'Daily Requisition.Entry Sheet');
  const canExport = can('Export', 'Daily Requisition.Reports') || can('Export', 'Daily Requisition.Entry Sheet') || canView;

  const { entries, departmentNames, projectNames, isLoading, failed, retry } = useRequisitionReportData(!isAuthLoading && canView);
  const { isExporting, exportSheets } = useReportExport();

  // Bill Tracking's filter toolbar, as on the Bill Register: how many months, and whose.
  const [span, setSpan] = useState(DEFAULT_SPAN);
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [projectFilter, setProjectFilter] = useState('');

  // The months count back from the month the page opened in (oldest → newest).
  const [today] = useState(() => new Date());
  const months = useMemo(() => {
    const length = Number(span);
    return Array.from({ length }, (_, i) => monthKeyOf(new Date(today.getFullYear(), today.getMonth() - (length - 1 - i), 1)));
  }, [span, today]);

  const currentMonth = months[months.length - 1];

  // Only what the requisitions carry, so no choice comes up empty.
  const departmentOptions = useMemo(
    () =>
      [...new Set(entries.map((e) => e.departmentId).filter(Boolean))]
        .map((id) => ({ value: id, label: departmentNames[id] || id }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [entries, departmentNames]
  );
  const projectOptions = useMemo(
    () =>
      [...new Set(entries.map((e) => e.projectId).filter(Boolean))]
        .map((id) => ({ value: id, label: projectNames[id] || id }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [entries, projectNames]
  );

  const filtered = useMemo(
    () =>
      entries.filter(
        (e) =>
          !isCancelled(e.status) &&
          (!departmentFilter || e.departmentId === departmentFilter) &&
          (!projectFilter || e.projectId === projectFilter)
      ),
    [entries, departmentFilter, projectFilter]
  );
  const activeFilterCount = [departmentFilter, projectFilter].filter(Boolean).length;
  const clearFilters = () => {
    setSpan(DEFAULT_SPAN);
    setDepartmentFilter('');
    setProjectFilter('');
  };

  const trends = useMemo(() => {
    const byMonth = new Map<string, DailyRequisitionEntry[]>();
    for (const e of filtered) {
      // `date` is a Firestore Timestamp on entries from the entry sheet and the importer.
      const month = dateKeyOf(e.date).slice(0, 7);
      if (!month) continue;
      const list = byMonth.get(month);
      if (list) list.push(e);
      else byMonth.set(month, [e]);
    }
    return months.map((m) => {
      const monthEntries = byMonth.get(m) ?? [];
      const count = monthEntries.length;
      const totalGross = monthEntries.reduce((s, e) => s + Number(e.grossAmount || 0), 0);
      const totalNet = monthEntries.reduce((s, e) => s + Number(e.netAmount || 0), 0);
      const avgNet = count > 0 ? totalNet / count : 0;
      return { month: m, count, totalGross, totalNet, avgNet };
    });
  }, [months, filtered]);

  const maxCount = useMemo(() => trends.reduce((mx, r) => Math.max(mx, r.count), 0), [trends]);
  const maxNet = useMemo(() => trends.reduce((mx, r) => Math.max(mx, r.totalNet), 0), [trends]);

  // This month so far against the same days of last month: a part month against a whole one always
  // looks like a fall.
  const compare = useMemo(() => monthToDate(localDateKey(today)), [today]);
  const { current: monthSoFar, previous: monthBefore } = compare;
  const [soFar, before] = useMemo(() => {
    const within = (range: { from: string; to: string }) =>
      totalsOf(filtered.filter((e) => inDateRange(dateKeyOf(e.date), range.from, range.to)));
    return [within(monthSoFar), within(monthBefore)];
  }, [filtered, monthSoFar, monthBefore]);
  const pctChange = changePct(soFar.net, before.net);

  const exportExcel = () => {
    if (!canExport) return;
    void exportSheets(`daily-requisition-monthly-trend-${span}-months.xlsx`, [
      {
        name: 'Monthly Trend',
        columns: [
          { header: 'Month', key: 'month', width: 14 },
          { header: 'Count', key: 'count', width: 10 },
          { header: 'Total Gross (INR)', key: 'totalGross', width: 22, numFmt: EXCEL_MONEY },
          { header: 'Total Net (INR)', key: 'totalNet', width: 20, numFmt: EXCEL_MONEY },
          { header: 'Avg Net (INR)', key: 'avgNet', width: 18, numFmt: EXCEL_MONEY },
        ],
        rows: trends.map((r) => ({
          month: r.month,
          count: r.count,
          totalGross: round2(r.totalGross),
          totalNet: round2(r.totalNet),
          avgNet: round2(r.avgNet),
        })),
      },
    ]);
  };

  if (isAuthLoading || (isLoading && canView)) return <ReportSkeleton panel />;

  if (!canView) return <ReportAccessDenied title="Monthly Trend" />;

  if (failed) return <ReportLoadError title="Monthly Trend" onRetry={retry} />;

  return (
    <div className={`${dailyPageContainerClass} space-y-3`}>
      <ReportHeaderCard
        icon={TrendingUp}
        title="Monthly Trend"
        description={DESCRIPTION}
        actions={canExport ? <ExportExcelButton onClick={exportExcel} busy={isExporting} /> : null}
        stats={[
          { label: 'Received this month', value: soFar.count.toLocaleString('en-IN'), hint: `${before.count.toLocaleString('en-IN')} on ${compare.previousLabel}` },
          { label: 'Net this month', value: inrWhole(soFar.net), hint: `${formatMonthLabel(currentMonth)} to date` },
          { label: 'Net, same days last month', value: inrWhole(before.net), hint: compare.previousLabel },
          {
            label: 'Change',
            value: pctChange !== null ? `${pctChange > 0 ? '+' : ''}${pctChange.toFixed(1)}%` : '—',
            hint: pctChange !== null ? `Net against ${compare.previousLabel}` : `Nothing on ${compare.previousLabel}`,
          },
        ]}
      />

      <BtToolbar
        controls={
          <>
            <ToolbarSelect label="Months" value={span} onChange={setSpan} options={SPAN_OPTIONS} showAll={false} />
            <ToolbarSelect label="Department" value={departmentFilter} onChange={setDepartmentFilter} options={departmentOptions} allLabel="All departments" />
            <ToolbarSelect label="Project" value={projectFilter} onChange={setProjectFilter} options={projectOptions} allLabel="All projects" />
          </>
        }
        activeCount={activeFilterCount}
        onClear={clearFilters}
      />

      {/* Month-by-month bar visualisation */}
      <Card className="overflow-hidden shadow-sm">
        <CardHeader>
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-violet-500" />
            <CardTitle className="text-base">{span}-Month Trend</CardTitle>
            <InfoTip label={`About “${span}-Month Trend”`}>
              Two bars a month, count (violet) and net amount (cyan), each as a share of its own highest month. This month is still running.
            </InfoTip>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {trends.map((row) => (
            <div key={row.month} className="space-y-1.5">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span
                  className={`w-16 shrink-0 font-semibold ${
                    row.month === currentMonth ? 'text-violet-600' : 'text-slate-500'
                  }`}
                >
                  {formatMonthLabel(row.month)}
                </span>
                <div className="flex min-w-0 flex-wrap justify-end gap-x-3 text-muted-foreground">
                  <span>{row.count} entries</span>
                  <span className="tabular-nums">{inrWhole(row.totalNet)}</span>
                </div>
              </div>
              {/* Count bar */}
              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full bg-gradient-to-r from-violet-500 to-purple-500 transition-all duration-500"
                  style={{ width: `${maxCount > 0 ? (row.count / maxCount) * 100 : 0}%` }}
                />
              </div>
              {/* Net amount bar */}
              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full bg-gradient-to-r from-cyan-500 to-sky-500 transition-all duration-500"
                  style={{ width: `${maxNet > 0 ? (row.totalNet / maxNet) * 100 : 0}%` }}
                />
              </div>
            </div>
          ))}
          <div className="flex flex-wrap gap-4 pt-1 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-violet-500" /> Count
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full bg-cyan-500" /> Net Amount
            </span>
          </div>
        </CardContent>
      </Card>

      {/* Summary table */}
      <TableCard
        title="Month-by-Month Summary"
        description={`Gross, net, and average net per entry for the last ${span} months.`}
        descriptionAs="info"
        scroll="natural"
      >
          {trends.every((r) => r.count === 0) ? (
            <div className="px-4 py-10 text-center text-muted-foreground">
              {activeFilterCount > 0
                ? `No requisition matches these filters in the last ${span} months.`
                : `No requisition data found for the last ${span} months.`}
            </div>
          ) : (
              <Table className={REPORT_TABLE}>
                <TableHeader>
                  <TableRow>
                    <TableHead>Month</TableHead>
                    <TableHead className="text-right">Count</TableHead>
                    <TableHead className="text-right">Total Gross</TableHead>
                    <TableHead className="text-right">Total Net</TableHead>
                    <TableHead className="text-right">Avg Net</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {trends.map((row) => (
                    <TableRow
                      key={row.month}
                      className={REPORT_ROW}
                    >
                      <TableCell className="whitespace-nowrap font-medium">
                        {formatMonthLabel(row.month)}
                        {row.month === currentMonth && (
                          <Badge variant="info" className="ml-2">
                            to date
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{row.count}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(row.totalGross)}</TableCell>
                      <TableCell className="text-right font-medium">
                        <ValueBar value={inr(row.totalNet)} share={maxNet > 0 ? row.totalNet / maxNet : 0} barClassName="from-cyan-500 to-sky-500" />
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">
                        {row.count > 0 ? inr(row.avgNet) : '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
          )}
      </TableCard>
    </div>
  );
}
