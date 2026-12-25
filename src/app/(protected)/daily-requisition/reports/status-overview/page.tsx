'use client';

import { useMemo } from 'react';
import { BarChart3, Workflow } from 'lucide-react';
import type { DailyRequisitionEntry } from '@/lib/types';
import { balanceOf, paidOf } from '@/lib/requisition-progress';
import { pipelineKeyOf, pipelineOf, placeSteps, stepWorkLabel, type PipelinePosition } from '@/lib/daily-requisition-flow';
import { isCancelled } from '@/lib/daily-requisition-report-hub';
import { useAuthorization } from '@/hooks/useAuthorization';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { DAILY_STATUS_TONE, dailyPageContainerClass } from '@/components/daily-requisition/module-shell';
import { useDailyRequisitionWorkflowSteps } from '@/components/daily-requisition/nav';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import {
  EXCEL_MONEY,
  ExportExcelButton,
  REPORT_ROW,
  REPORT_TABLE,
  ReportAccessDenied,
  ReportHeaderCard,
  ReportLoadError,
  ReportPeriodFilter,
  ReportSkeleton,
  addTo,
  dateKeyOf,
  emptyTotals,
  inDateRange,
  inr,
  inrWhole,
  pctOf,
  rangeSuffix,
  round2,
  totalsOf,
  useReportDepartment,
  useReportExport,
  useReportPeriod,
  useRequisitionReportData,
  type RequisitionTotals,
} from '../_components/report-kit';

/** The pipeline, furthest along first. A status found in the data but not here is listed after it. */
const STATUS_LIST = [
  'Paid',
  'Partially Paid',
  'Received for Payment',
  'Verified',
  'Received',
  'Needs Review',
  'Pending',
  'Cancelled',
] as const;

const STATUS_GRADIENT: Record<string, string> = {
  Paid: 'from-emerald-500 to-teal-500',
  'Partially Paid': 'from-violet-500 to-purple-500',
  'Received for Payment': 'from-sky-500 to-blue-500',
  Verified: 'from-cyan-500 to-sky-400',
  Received: 'from-blue-500 to-indigo-500',
  'Needs Review': 'from-orange-400 to-amber-500',
  Pending: 'from-amber-400 to-yellow-500',
};
const OTHER_GRADIENT = 'from-slate-400 to-slate-500';

/** Each workflow position's bar, by the work done there. */
const ROLE_GRADIENT: Record<PipelinePosition['role'], string> = {
  verification: 'from-sky-500 to-blue-500',
  receiving: 'from-amber-400 to-yellow-500',
  gst: 'from-cyan-500 to-sky-400',
  payment: 'from-violet-500 to-purple-500',
};
/** What kind of place each is. */
const ROLE_CAPTION: Record<PipelinePosition['role'], string> = {
  verification: 'Approval step',
  receiving: 'Finance · receiving',
  gst: 'Finance · sending for payment',
  payment: 'Payment page',
};

const DESCRIPTION =
  'Where requisitions are in the workflow, and by status: count, net amount, paid and outstanding. By reception date. Cancelled ones have a row of their own and are in no total.';

export default function StatusOverviewReportPage() {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can('View', 'Daily Requisition.Reports') || can('View', 'Daily Requisition.Entry Sheet');
  const canExport = can('Export', 'Daily Requisition.Reports') || can('Export', 'Daily Requisition.Entry Sheet') || canView;

  const { entries, departmentNames, isLoading, failed, retry } = useRequisitionReportData(!isAuthLoading && canView);
  const { isExporting, exportSheets } = useReportExport();
  const period = useReportPeriod();
  const { dateFrom, dateTo } = period;
  const department = useReportDepartment(entries, departmentNames);
  const inDepartment = department.matches;

  const filtered = useMemo(
    () => entries.filter((e) => inDateRange(dateKeyOf(e.date), dateFrom, dateTo) && inDepartment(e)),
    [entries, dateFrom, dateTo, inDepartment]
  );

  // Every pipeline status, then any other status the data holds — so no entry goes uncounted.
  const stats = useMemo(() => {
    const map = new Map(STATUS_LIST.map((s): [string, RequisitionTotals] => [s, emptyTotals()]));
    for (const e of filtered) {
      const status = e.status || 'Pending';
      let totals = map.get(status);
      if (!totals) {
        totals = emptyTotals();
        map.set(status, totals);
      }
      addTo(totals, e);
    }
    return map;
  }, [filtered]);

  // Cancelled last, under the total it is not part of.
  const statuses = useMemo(() => Array.from(stats.keys()).filter((s) => s !== 'Cancelled'), [stats]);
  const cancelled = stats.get('Cancelled') ?? emptyTotals();
  const grand = useMemo(() => totalsOf(filtered), [filtered]);

  /**
   * Where each requisition is in the workflow as configured: the approval step holding it, else the
   * finance work its status is at, else the payment page — then paid. Cancelled ones are nowhere in
   * it. A Pending requisition still with an approver is counted at that step, not at Finance.
   */
  const { steps } = useDailyRequisitionWorkflowSteps();
  const byStep = useMemo(() => {
    const placed = placeSteps(steps);
    const keyOf = (e: DailyRequisitionEntry) => {
      const status = e.status || 'Pending';
      return status === 'Paid' ? 'paid' : (pipelineKeyOf(placed, e) ?? status);
    };
    const positions = steps.length ? pipelineOf(steps) : [];
    const rows = new Map<string, { name: string; caption: string; gradient: string; totals: RequisitionTotals }>();
    for (const position of positions) {
      const p = position.stepIndex !== null ? placed[position.stepIndex] : null;
      const name = p && position.role !== 'verification' && p.roles.length > 1 ? `${p.step.name} · ${stepWorkLabel(p.step, position.role)}` : position.stepName;
      rows.set(position.key, { name, caption: ROLE_CAPTION[position.role], gradient: ROLE_GRADIENT[position.role], totals: emptyTotals() });
    }
    rows.set('paid', { name: 'Paid', caption: 'Paid in full', gradient: STATUS_GRADIENT.Paid, totals: emptyTotals() });
    for (const e of filtered) {
      if (isCancelled(e.status)) continue;
      const key = keyOf(e);
      let row = rows.get(key);
      if (!row) {
        row = { name: e.status || 'Pending', caption: 'Not at a configured step', gradient: OTHER_GRADIENT, totals: emptyTotals() };
        rows.set(key, row);
      }
      addTo(row.totals, e);
    }
    return { rows, keyOf };
  }, [steps, filtered]);
  const paidInFull = stats.get('Paid')?.count ?? 0;

  const exportExcel = () => {
    if (!canExport) return;
    const share = (net: number) => (grand.net > 0 ? Number(((net / grand.net) * 100).toFixed(1)) : 0);
    const figures = (t: RequisitionTotals) => ({
      count: t.count,
      totalNet: round2(t.net),
      paid: round2(t.paid),
      outstanding: round2(t.outstanding),
    });
    const figureColumns = [
      { header: 'Count', key: 'count', width: 10 },
      { header: 'Total Net Amount (INR)', key: 'totalNet', width: 24, numFmt: EXCEL_MONEY },
      { header: 'Paid (INR)', key: 'paid', width: 18, numFmt: EXCEL_MONEY },
      { header: 'Outstanding (INR)', key: 'outstanding', width: 20, numFmt: EXCEL_MONEY },
      { header: '% of Net', key: 'pct', width: 12 },
    ];
    const grandRow = { ...figures(grand), pct: grand.net > 0 ? 100 : 0 };
    const entryRow = (e: DailyRequisitionEntry) => ({
      date: dateKeyOf(e.date),
      receptionNo: e.receptionNo || '',
      partyName: e.partyName || '',
      department: e.departmentId ? departmentNames[e.departmentId] || e.departmentId : '',
      status: e.status || 'Pending',
      step: isCancelled(e.status) ? '' : (byStep.rows.get(byStep.keyOf(e))?.name ?? ''),
      grossAmount: round2(Number(e.grossAmount)),
      netAmount: round2(Number(e.netAmount)),
      paid: round2(paidOf(e)),
      outstanding: round2(balanceOf(e)),
    });
    const entryColumns = [
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Reception No', key: 'receptionNo', width: 18 },
      { header: 'Party', key: 'partyName', width: 28 },
      { header: 'Department', key: 'department', width: 22 },
      { header: 'Status', key: 'status', width: 20 },
      { header: 'Workflow step', key: 'step', width: 30 },
      { header: 'Gross Amount', key: 'grossAmount', width: 18, numFmt: EXCEL_MONEY },
      { header: 'Net Amount', key: 'netAmount', width: 16, numFmt: EXCEL_MONEY },
      { header: 'Paid', key: 'paid', width: 16, numFmt: EXCEL_MONEY },
      { header: 'Outstanding', key: 'outstanding', width: 16, numFmt: EXCEL_MONEY },
    ];
    const live = filtered.filter((e) => !isCancelled(e.status));
    const gone = filtered.filter((e) => isCancelled(e.status));
    void exportSheets(`status-overview-${rangeSuffix(dateFrom, dateTo)}.xlsx`, [
      {
        name: 'By Workflow Step',
        columns: [{ header: 'Workflow step', key: 'step', width: 34 }, { header: 'Kind', key: 'kind', width: 26 }, ...figureColumns],
        rows: [
          ...[...byStep.rows.values()].map((row) => ({ step: row.name, kind: row.caption, ...figures(row.totals), pct: share(row.totals.net) })),
          { step: 'Total', ...grandRow },
        ],
      },
      {
        name: 'Status Overview',
        columns: [{ header: 'Status', key: 'status', width: 30 }, ...figureColumns],
        rows: [
          ...statuses.map((s) => {
            const row = stats.get(s) ?? emptyTotals();
            return { status: s, ...figures(row), pct: share(row.net) };
          }),
          { status: 'Total', ...grandRow },
          { status: 'Cancelled (not in the total)', ...figures(cancelled) },
        ],
      },
      { name: 'All Entries', columns: entryColumns, rows: live.map(entryRow) },
      // On a sheet of their own, so the sheet above adds up to the totals.
      ...(gone.length ? [{ name: 'Cancelled', columns: entryColumns, rows: gone.map(entryRow) }] : []),
    ]);
  };

  if (isAuthLoading || (isLoading && canView)) return <ReportSkeleton />;

  if (!canView) return <ReportAccessDenied title="Status Overview" />;

  if (failed) return <ReportLoadError title="Status Overview" onRetry={retry} />;

  const nothing = grand.count === 0 && cancelled.count === 0;

  return (
    <div className={`${dailyPageContainerClass} space-y-3`}>
      <ReportHeaderCard
        icon={BarChart3}
        title="Status Overview"
        description={DESCRIPTION}
        actions={canExport ? <ExportExcelButton onClick={exportExcel} busy={isExporting} /> : null}
        stats={[
          { label: 'Entries', value: grand.count.toLocaleString('en-IN'), hint: department.label ? `${period.label} · ${department.label}` : period.label },
          { label: 'Net amount', value: inrWhole(grand.net), hint: `Gross ${inrWhole(grand.gross)}` },
          {
            label: 'Paid',
            value: inrWhole(grand.paid),
            hint: `${paidInFull.toLocaleString('en-IN')} paid in full`,
            tone: grand.paid > 0 ? 'text-emerald-700' : undefined,
          },
          {
            label: 'Outstanding',
            value: inrWhole(grand.outstanding),
            hint: grand.partPaid > 0 ? `${grand.partPaid.toLocaleString('en-IN')} part paid` : 'Still to pay',
            tone: grand.outstanding > 0 ? 'text-amber-700' : undefined,
          },
        ]}
      />

      <ReportPeriodFilter state={period} department={department} />

      {/* Where they are: the workflow as configured, step by step */}
      <TableCard
        icon={Workflow}
        title="Summary by Workflow Step"
        description="Where each requisition is now: the approval step holding it, the finance step working it, or payment. Cancelled ones are not in the workflow."
        descriptionAs="info"
        scroll="natural"
      >
        {grand.count === 0 ? (
          <div className="px-4 py-10 text-center text-muted-foreground">No data found for the selected period.</div>
        ) : (
          <Table className={REPORT_TABLE}>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-[14rem]">Workflow step</TableHead>
                <TableHead className="min-w-[11rem]">Kind</TableHead>
                <TableHead className="text-right">Count</TableHead>
                <TableHead className="text-right">Total Net Amount</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Outstanding</TableHead>
                <TableHead className="text-right">% of Net</TableHead>
                <TableHead className="min-w-[8rem]">Distribution</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...byStep.rows.entries()].map(([key, row], index) => {
                const pct = grand.net > 0 ? (row.totals.net / grand.net) * 100 : 0;
                return (
                  <TableRow key={key} className={REPORT_ROW}>
                    <TableCell className="font-medium">{key === 'paid' ? row.name : `${index + 1}. ${row.name}`}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{row.caption}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{row.totals.count}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(row.totals.net)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(row.totals.paid)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(row.totals.outstanding)}</TableCell>
                    <TableCell className="text-right tabular-nums">{pctOf(row.totals.net, grand.net)}</TableCell>
                    <TableCell>
                      <div className="h-2 w-full rounded-full bg-slate-100">
                        <div className={`h-2 rounded-full bg-gradient-to-r ${row.gradient} transition-all duration-500`} style={{ width: `${pct}%` }} />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              <TableRow className="bg-muted/50 font-medium">
                <TableCell colSpan={2}>Total</TableCell>
                <TableCell className="text-right tabular-nums">{grand.count}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(grand.net)}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(grand.paid)}</TableCell>
                <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(grand.outstanding)}</TableCell>
                <TableCell className="text-right tabular-nums">{grand.net > 0 ? '100%' : '—'}</TableCell>
                <TableCell />
              </TableRow>
            </TableBody>
          </Table>
        )}
      </TableCard>

      {/* Summary table */}
      <TableCard icon={BarChart3} title="Summary by Status" description="Each status's share of the net amount. Cancelled is shown under the total: it is not part of it." descriptionAs="info" scroll="natural">
          {nothing ? (
            <div className="px-4 py-10 text-center text-muted-foreground">
              No data found for the selected period.
            </div>
          ) : (
              <Table className={REPORT_TABLE}>
                <TableHeader>
                  <TableRow>
                    <TableHead className="min-w-[11rem]">Status</TableHead>
                    <TableHead className="text-right">Count</TableHead>
                    <TableHead className="text-right">Total Net Amount</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead className="text-right">Outstanding</TableHead>
                    <TableHead className="text-right">% of Net</TableHead>
                    <TableHead className="min-w-[8rem]">Distribution</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {statuses.map((s) => {
                    const row = stats.get(s) ?? emptyTotals();
                    const pct = grand.net > 0 ? (row.net / grand.net) * 100 : 0;
                    return (
                      <TableRow key={s} className={REPORT_ROW}>
                        <TableCell className="whitespace-nowrap">
                          <StatusBadge status={s} tone={DAILY_STATUS_TONE[s]}>{s}</StatusBadge>
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{row.count}</TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(row.net)}</TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(row.paid)}</TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(row.outstanding)}</TableCell>
                        <TableCell className="text-right tabular-nums">{pctOf(row.net, grand.net)}</TableCell>
                        <TableCell>
                          <div className="h-2 w-full rounded-full bg-slate-100">
                            <div
                              className={`h-2 rounded-full bg-gradient-to-r ${STATUS_GRADIENT[s] ?? OTHER_GRADIENT} transition-all duration-500`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {/* Totals row */}
                  <TableRow className="bg-muted/50 font-medium">
                    <TableCell>Total</TableCell>
                    <TableCell className="text-right tabular-nums">{grand.count}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(grand.net)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(grand.paid)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(grand.outstanding)}</TableCell>
                    <TableCell className="text-right tabular-nums">{grand.net > 0 ? '100%' : '—'}</TableCell>
                    <TableCell />
                  </TableRow>
                  {/* Outside the total: nothing is payable on these. */}
                  <TableRow className="text-muted-foreground">
                    <TableCell className="whitespace-nowrap">
                      <StatusBadge status="Cancelled" tone={DAILY_STATUS_TONE.Cancelled}>Cancelled</StatusBadge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{cancelled.count}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(cancelled.net)}</TableCell>
                    <TableCell className="text-right">—</TableCell>
                    <TableCell className="text-right">—</TableCell>
                    <TableCell className="text-right">—</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">Not in the total</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
          )}
      </TableCard>
    </div>
  );
}
