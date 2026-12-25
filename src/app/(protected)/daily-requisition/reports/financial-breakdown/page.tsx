'use client';

import { useMemo } from 'react';
import { Wallet } from 'lucide-react';
import { useAuthorization } from '@/hooks/useAuthorization';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TableCard } from '@/components/shared/table-card';
import { SectionHeader } from '@/components/shared/page-header';
import { dailyPageContainerClass } from '@/components/daily-requisition/module-shell';
import { SETTLED_STATUSES, isCancelled } from '@/lib/daily-requisition-report-hub';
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
  dateKeyOf,
  inDateRange,
  inr,
  inrWhole,
  pctOf,
  rangeSuffix,
  round2,
  useReportDepartment,
  useReportExport,
  useReportPeriod,
  useRequisitionReportData,
} from '../_components/report-kit';

export default function FinancialBreakdownReportPage() {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can('View', 'Daily Requisition.Reports') || can('View', 'Daily Requisition.Entry Sheet');

  const { entries, departmentNames, isLoading, failed, retry } = useRequisitionReportData(!isAuthLoading && canView);
  const { isExporting, exportSheets } = useReportExport();
  const period = useReportPeriod();
  const { dateFrom, dateTo } = period;
  const department = useReportDepartment(entries, departmentNames);
  const inDepartment = department.matches;

  const verified = useMemo(
    () => entries.filter((e) => SETTLED_STATUSES.includes(e.status)),
    [entries]
  );

  const filtered = useMemo(
    () => verified.filter((e) => inDateRange(dateKeyOf(e.date), dateFrom, dateTo) && inDepartment(e)),
    [verified, dateFrom, dateTo, inDepartment]
  );
  // Received in the period but not verified yet: named beside the count, so nothing seems lost.
  const unverified = useMemo(
    () =>
      entries.filter(
        (e) => !isCancelled(e.status) && !SETTLED_STATUSES.includes(e.status) && inDateRange(dateKeyOf(e.date), dateFrom, dateTo) && inDepartment(e),
      ).length,
    [entries, dateFrom, dateTo, inDepartment]
  );

  const totals = useMemo(() => {
    const t = {
      gross: 0, net: 0,
      igst: 0, cgst: 0, sgst: 0,
      tds: 0, retention: 0, other: 0,
    };
    filtered.forEach((e) => {
      t.gross += e.grossAmount || 0;
      t.net += e.netAmount || 0;
      t.igst += e.igstAmount || 0;
      t.cgst += e.cgstAmount || 0;
      t.sgst += e.sgstAmount || 0;
      t.tds += e.tdsAmount || 0;
      t.retention += e.retentionAmount || 0;
      t.other += e.otherDeduction || 0;
    });
    return t;
  }, [filtered]);

  // What is taken off the bill. GST is not one of them: a supplier charges it on top of the gross,
  // so gross − net would count it as a negative deduction on every GST bill.
  const gst = totals.igst + totals.cgst + totals.sgst;
  const totalDeductions = totals.tds + totals.retention + totals.other;
  const partPaid = useMemo(() => filtered.filter((e) => e.status === 'Partially Paid').length, [filtered]);

  const componentRows = [
    { label: 'IGST', value: totals.igst, bar: 'from-indigo-400 to-blue-500' },
    { label: 'CGST', value: totals.cgst, bar: 'from-indigo-400 to-blue-500' },
    { label: 'SGST', value: totals.sgst, bar: 'from-indigo-400 to-blue-500' },
    { label: 'TDS', value: totals.tds, bar: 'from-rose-400 to-pink-500' },
    { label: 'Retention', value: totals.retention, bar: 'from-rose-400 to-pink-500' },
    { label: 'Other deductions', value: totals.other, bar: 'from-rose-400 to-pink-500' },
  ];

  const exportExcel = () => {
    if (filtered.length === 0) return;
    const share = (value: number) => pctOf(value, totals.gross);
    void exportSheets(`financial-breakdown-${rangeSuffix(dateFrom, dateTo)}.xlsx`, [
      {
        name: 'Summary',
        columns: [
          { header: 'Component', key: 'label', width: 34 },
          { header: 'Total Amount (INR)', key: 'value', width: 22, numFmt: EXCEL_MONEY },
          { header: '% of Gross', key: 'pct', width: 14 },
        ],
        rows: [
          { label: 'Total gross', value: round2(totals.gross), pct: share(totals.gross) },
          ...componentRows.map((r) => ({ label: r.label, value: round2(r.value), pct: share(r.value) })),
          { label: 'Total GST on the bills', value: round2(gst), pct: share(gst) },
          { label: 'Total deductions (TDS, retention, other)', value: round2(totalDeductions), pct: share(totalDeductions) },
          { label: 'Total net', value: round2(totals.net), pct: share(totals.net) },
        ],
      },
      {
        name: 'Entries',
        columns: [
          { header: 'Date', key: 'date', width: 14 },
          { header: 'Reception No', key: 'receptionNo', width: 18 },
          { header: 'Party Name', key: 'partyName', width: 26 },
          { header: 'Department', key: 'department', width: 22 },
          { header: 'Status', key: 'status', width: 20 },
          ...[
            ['Gross (INR)', 'gross'], ['Net (INR)', 'net'], ['IGST (INR)', 'igst'], ['CGST (INR)', 'cgst'], ['SGST (INR)', 'sgst'],
            ['TDS (INR)', 'tds'], ['Retention (INR)', 'retention'], ['Other (INR)', 'other'],
          ].map(([header, key]) => ({ header, key, width: 16, numFmt: EXCEL_MONEY })),
        ],
        rows: filtered.map((e) => ({
          date: dateKeyOf(e.date),
          receptionNo: e.receptionNo,
          partyName: e.partyName,
          department: e.departmentId ? departmentNames[e.departmentId] || e.departmentId : '',
          status: e.status,
          gross: e.grossAmount || 0,
          net: e.netAmount || 0,
          igst: e.igstAmount || 0,
          cgst: e.cgstAmount || 0,
          sgst: e.sgstAmount || 0,
          tds: e.tdsAmount || 0,
          retention: e.retentionAmount || 0,
          other: e.otherDeduction || 0,
        })),
      },
    ]);
  };

  if (isAuthLoading || (isLoading && canView)) return <ReportSkeleton panel />;

  if (!canView) return <ReportAccessDenied title="Financial Breakdown" />;

  if (failed) return <ReportLoadError title="Financial Breakdown" onRetry={retry} />;

  return (
    <div className={`${dailyPageContainerClass} space-y-3`}>
      <ReportHeaderCard
        icon={Wallet}
        title="Financial Breakdown"
        description="Gross against net, with the GST the bills carry and what was deducted: TDS, retention and other. By reception date, and only requisitions verified and on (Verified, Received for Payment, Partially Paid, Paid): before that, GST and TDS are not settled."
        actions={<ExportExcelButton onClick={exportExcel} busy={isExporting} disabled={filtered.length === 0} />}
        stats={[
          {
            label: 'Verified entries',
            value: filtered.length.toLocaleString('en-IN'),
            hint: [
              period.label,
              department.label,
              partPaid > 0 ? `${partPaid.toLocaleString('en-IN')} part paid` : '',
              unverified > 0 ? `${unverified.toLocaleString('en-IN')} not verified yet` : '',
            ].filter(Boolean).join(' · '),
          },
          { label: 'Total gross', value: inrWhole(totals.gross), hint: `GST ${inrWhole(gst)}` },
          { label: 'Total net', value: inrWhole(totals.net), hint: `${pctOf(totals.net, totals.gross)} of gross`, tone: 'text-emerald-700' },
          {
            label: 'Total deductions',
            value: inrWhole(totalDeductions),
            hint: `TDS, retention, other · ${pctOf(totalDeductions, totals.gross)} of gross`,
            tone: totalDeductions > 0 ? 'text-rose-700' : undefined,
          },
        ]}
      />

      <ReportPeriodFilter state={period} department={department} />

      {/* GST and deductions */}
      <section className="rounded-xl border bg-card px-4 py-3 shadow-sm sm:px-5 sm:py-4">
        <SectionHeader title="GST and deductions" description="Each as a share of total gross. GST (blue) comes on top of the gross; TDS, retention and other (red) are taken off." descriptionAs="info" />
        <div className="space-y-2">
          {componentRows.map((row) => {
            const pct = totals.gross > 0 ? (row.value / totals.gross) * 100 : 0;
            return (
              // A phone gets two lines — label and amount, then the bar and its share; from `sm`
              // one line: label, bar, share, amount.
              <div
                key={row.label}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[140px_minmax(0,1fr)_64px_144px]"
              >
                <span className="min-w-0 truncate text-sm font-medium text-slate-700 sm:order-1">{row.label}</span>
                <span className="whitespace-nowrap text-right text-sm tabular-nums font-medium sm:order-4">{inr(row.value)}</span>
                <div className="h-2 w-full rounded-full bg-slate-100 sm:order-2">
                  <div
                    className={`h-2 rounded-full bg-gradient-to-r ${row.bar} transition-all`}
                    style={{ width: `${Math.min(pct, 100)}%` }}
                  />
                </div>
                <span className="text-right text-xs tabular-nums text-slate-500 sm:order-3">{pctOf(row.value, totals.gross)}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Full detail table */}
      <TableCard
        title="Entry-level Detail"
        description="GST and deductions on each verified requisition."
        descriptionAs="info"
      >
          {filtered.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-muted-foreground">
              No verified requisitions match this period and department.
            </div>
          ) : (
              <Table className={REPORT_TABLE}>
                <TableHeader>
                  <TableRow>
                    <TableHead className="min-w-[120px]">Reception No</TableHead>
                    <TableHead className="min-w-[160px]">Party</TableHead>
                    <TableHead className="min-w-[130px]">Department</TableHead>
                    <TableHead className="text-right min-w-[120px]">Gross</TableHead>
                    <TableHead className="text-right min-w-[120px]">Net</TableHead>
                    <TableHead className="text-right min-w-[100px]">IGST</TableHead>
                    <TableHead className="text-right min-w-[100px]">CGST</TableHead>
                    <TableHead className="text-right min-w-[100px]">SGST</TableHead>
                    <TableHead className="text-right min-w-[100px]">TDS</TableHead>
                    <TableHead className="text-right min-w-[110px]">Retention</TableHead>
                    <TableHead className="text-right min-w-[100px]">Other</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((e) => (
                    <TableRow key={e.id} className={REPORT_ROW}>
                      <TableCell className="whitespace-nowrap font-mono">{e.receptionNo}</TableCell>
                      <TableCell className="font-medium">
                        <CellName text={e.partyName || '—'} className="max-w-[220px]" />
                      </TableCell>
                      <TableCell>
                        <CellName text={e.departmentId ? departmentNames[e.departmentId] || e.departmentId : '—'} className="max-w-[180px]" />
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(e.grossAmount)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(e.netAmount)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(e.igstAmount)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(e.cgstAmount)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(e.sgstAmount)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(e.tdsAmount)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(e.retentionAmount)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(e.otherDeduction)}</TableCell>
                    </TableRow>
                  ))}
                  {/* Totals row */}
                  <TableRow className="bg-muted/50 font-medium">
                    <TableCell colSpan={3}>Total ({filtered.length} entries)</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(totals.gross)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(totals.net)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(totals.igst)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(totals.cgst)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(totals.sgst)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(totals.tds)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(totals.retention)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(totals.other)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
          )}
      </TableCard>
    </div>
  );
}
