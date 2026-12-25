'use client';

import { useMemo } from 'react';
import { FolderOpen } from 'lucide-react';
import { useAuthorization } from '@/hooks/useAuthorization';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TableCard } from '@/components/shared/table-card';
import { dailyPageContainerClass } from '@/components/daily-requisition/module-shell';
import {
  CellName,
  EXCEL_MONEY,
  ExportExcelButton,
  REPORT_ROW,
  REPORT_TABLE,
  ReportAccessDenied,
  ReportHeaderCard,
  ReportLoadError,
  ReportPeriodFilter,
  ReportSkeleton,
  ValueBar,
  dateKeyOf,
  groupTotals,
  inDateRange,
  inr,
  inrWhole,
  rangeSuffix,
  round2,
  totalsOf,
  useReportDepartment,
  useReportExport,
  useReportPeriod,
  useRequisitionReportData,
} from '../_components/report-kit';

const NO_PROJECT = '__unknown__';

export default function ProjectAnalysisPage() {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can('View', 'Daily Requisition.Reports') || can('View', 'Daily Requisition.Entry Sheet');
  const canExport = can('Export', 'Daily Requisition.Reports') || can('Export', 'Daily Requisition.Entry Sheet') || canView;

  const { entries, departmentNames, projectNames, isLoading, failed, retry } = useRequisitionReportData(!isAuthLoading && canView);
  const { isExporting, exportSheets } = useReportExport();

  // This month when opened on its own; the hub's range when opened from there.
  const period = useReportPeriod('this-month');
  const { dateFrom, dateTo } = period;
  const department = useReportDepartment(entries, departmentNames);
  const inDepartment = department.matches;

  // `date` is a Firestore Timestamp on entries from the entry sheet and the importer.
  const filtered = useMemo(
    () => entries.filter((e) => inDateRange(dateKeyOf(e.date), dateFrom, dateTo) && inDepartment(e)),
    [entries, dateFrom, dateTo, inDepartment]
  );

  const rows = useMemo(
    () =>
      groupTotals(
        filtered,
        (e) => e.projectId || NO_PROJECT,
        (key) => (key === NO_PROJECT ? '(No project)' : projectNames[key] || key)
      ).sort((a, b) => b.count - a.count),
    [filtered, projectNames]
  );

  const totals = useMemo(() => totalsOf(filtered), [filtered]);
  const topProject = rows[0] ?? null;
  const maxCount = rows.reduce((m, r) => Math.max(m, r.count), 0);

  const exportExcel = () => {
    if (!canExport || rows.length === 0) return;
    void exportSheets(`project-analysis-${rangeSuffix(dateFrom, dateTo)}.xlsx`, [
      {
        name: 'Project Analysis',
        columns: [
          { header: 'Project', key: 'name', width: 36 },
          { header: 'Count', key: 'count', width: 10 },
          { header: 'Total Gross (INR)', key: 'totalGross', width: 22, numFmt: EXCEL_MONEY },
          { header: 'Total Net (INR)', key: 'totalNet', width: 20, numFmt: EXCEL_MONEY },
          { header: 'Paid (INR)', key: 'paid', width: 18, numFmt: EXCEL_MONEY },
          { header: 'Outstanding (INR)', key: 'outstanding', width: 20, numFmt: EXCEL_MONEY },
          { header: 'Part Paid', key: 'partPaid', width: 12 },
        ],
        // As on screen: every group, then the total.
        rows: [...rows, { ...totals, name: 'Total' }].map((r) => ({
          name: r.name,
          count: r.count,
          totalGross: round2(r.gross),
          totalNet: round2(r.net),
          paid: round2(r.paid),
          outstanding: round2(r.outstanding),
          partPaid: r.partPaid,
        })),
      },
    ]);
  };

  if (isAuthLoading || (isLoading && canView)) return <ReportSkeleton />;

  if (!canView) return <ReportAccessDenied title="Project Analysis" />;

  if (failed) return <ReportLoadError title="Project Analysis" onRetry={retry} />;

  return (
    <div className={`${dailyPageContainerClass} space-y-3`}>
      <ReportHeaderCard
        icon={FolderOpen}
        title="Project Analysis"
        description="Requisitions grouped by project, by reception date: net, paid and still outstanding. Cancelled ones are left out."
        actions={canExport ? <ExportExcelButton onClick={exportExcel} busy={isExporting} disabled={rows.length === 0} /> : null}
        stats={[
          {
            label: 'Active projects',
            value: rows.length.toLocaleString('en-IN'),
            hint: topProject ? `Top: ${topProject.name} (${topProject.count.toLocaleString('en-IN')})` : undefined,
          },
          { label: 'Entries', value: totals.count.toLocaleString('en-IN'), hint: department.label ? `${period.label} · ${department.label}` : period.label },
          { label: 'Net amount', value: inrWhole(totals.net), hint: `Gross ${inrWhole(totals.gross)}` },
          {
            label: 'Outstanding',
            value: inrWhole(totals.outstanding),
            hint: `${inrWhole(totals.paid)} paid`,
            tone: totals.outstanding > 0 ? 'text-amber-700' : undefined,
          },
        ]}
      />

      <ReportPeriodFilter state={period} department={department} />

      <TableCard icon={FolderOpen} title="Project Breakdown" description="Most requisitions first; the bar compares each with the busiest." descriptionAs="info">
          {rows.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-muted-foreground">
              No requisitions match this period and department.
            </div>
          ) : (
              <Table className={REPORT_TABLE}>
                <TableHeader>
                  <TableRow>
                    <TableHead className="min-w-[10rem]">Project</TableHead>
                    <TableHead className="text-right">Count</TableHead>
                    <TableHead className="text-right">Total Gross</TableHead>
                    <TableHead className="text-right">Total Net</TableHead>
                    <TableHead className="text-right">Paid</TableHead>
                    <TableHead className="text-right">Outstanding</TableHead>
                    <TableHead className="text-right">Part paid</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.key} className={REPORT_ROW}>
                      <TableCell className="font-medium">
                        <CellName text={row.name} />
                      </TableCell>
                      <TableCell className="text-right">
                        <ValueBar
                          value={row.count.toLocaleString('en-IN')}
                          share={maxCount > 0 ? row.count / maxCount : 0}
                          barClassName="from-amber-500 to-orange-500"
                        />
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(row.gross)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">{inr(row.net)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(row.paid)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(row.outstanding)}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.partPaid}</TableCell>
                    </TableRow>
                  ))}
                  {/* Totals row */}
                  <TableRow className="bg-muted/50 font-medium">
                    <TableCell>Total</TableCell>
                    <TableCell className="text-right tabular-nums">{totals.count.toLocaleString('en-IN')}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(totals.gross)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(totals.net)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(totals.paid)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(totals.outstanding)}</TableCell>
                    <TableCell className="text-right tabular-nums">{totals.partPaid}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
          )}
      </TableCard>
    </div>
  );
}
