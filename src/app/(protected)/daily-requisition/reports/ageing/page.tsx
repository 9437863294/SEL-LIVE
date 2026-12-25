'use client';

import { useMemo, useState } from 'react';
import { Clock } from 'lucide-react';
import { useAuthorization } from '@/hooks/useAuthorization';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { BtToolbar, ToolbarSearch, ToolbarSelect } from '@/components/bill-tracking/bt-toolbar';
import type { DailyRequisitionEntry } from '@/lib/types';
import { HUB_AGEING, HUB_BACKLOG_DAYS, ageInDays, ageingBucketOf } from '@/lib/daily-requisition-report-hub';
import { balanceOf, paidOf } from '@/lib/requisition-progress';
import { DAILY_STATUS_TONE, dailyPageContainerClass } from '@/components/daily-requisition/module-shell';
import {
  CellName,
  ChipStrip,
  EXCEL_MONEY,
  ExportExcelButton,
  REPORT_ROW,
  REPORT_TABLE,
  ReportAccessDenied,
  ReportHeaderCard,
  ReportLoadError,
  ReportSkeleton,
  dateKeyOf,
  formatDay,
  inr,
  inrWhole,
  localDateKey,
  pctOf,
  round2,
  useReportExport,
  useRequisitionReportData,
} from '../_components/report-kit';

/** Settled: nothing more will be paid. Partially Paid stays open — its balance is what ages. */
const CLOSED_STATUSES: readonly string[] = ['Paid', 'Cancelled'];

interface AgeBracket {
  label: string;
  tone: StatusTone;
}

/** The hub's brackets (`HUB_AGEING`), so its card and this report count the same requisitions. */
const TONES: readonly StatusTone[] = ['success', 'info', 'warning', 'danger'];
const BRACKETS: AgeBracket[] = HUB_AGEING.map((bucket, index) => ({ label: `${bucket.label} days`, tone: TONES[index] }));
/** An open requisition without a reception date has no age, rather than an age of 0. */
const NO_DATE: AgeBracket = { label: 'No date', tone: 'neutral' };

interface AgeingRow {
  entry: DailyRequisitionEntry;
  /** Days since the reception date; null when it has none. */
  age: number | null;
  bracket: AgeBracket;
  /** What is still to pay — the net, less any part payment. */
  outstanding: number;
}

export default function AgeingReportPage() {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canView = can('View', 'Daily Requisition.Reports') || can('View', 'Daily Requisition.Entry Sheet');

  const { entries, departmentNames, isLoading, failed, retry } = useRequisitionReportData(!isAuthLoading && canView);
  const { isExporting, exportSheets } = useReportExport();
  // Every row ages against the same day: the one the page opened on.
  const [todayKey] = useState(() => localDateKey(new Date()));

  // Bill Tracking's filter toolbar, as on the Bill Register. Filters narrow the table, its totals,
  // the figures above it and the export alike.
  const [search, setSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [bracketFilter, setBracketFilter] = useState('');

  const openRows = useMemo(
    (): AgeingRow[] =>
      entries
        .filter((e) => !CLOSED_STATUSES.includes(e.status))
        .map((e) => {
          // From the reception date, as the hub and the dashboard count it: `createdAt` is when the
          // entry was typed in, which for a back-dated or imported one is another day altogether.
          const age = ageInDays(dateKeyOf(e.date), todayKey);
          return { entry: e, age, bracket: age === null ? NO_DATE : BRACKETS[ageingBucketOf(age)], outstanding: balanceOf(e) };
        })
        .sort((a, b) => (b.age ?? -1) - (a.age ?? -1) || b.outstanding - a.outstanding),
    [entries, todayKey]
  );
  const undated = openRows.some((r) => r.age === null);
  const brackets = undated ? [...BRACKETS, NO_DATE] : BRACKETS;

  const deptName = (id: string) => (id ? departmentNames[id] || id : '—');

  // Only what the open requisitions carry, so no choice comes up empty.
  const departmentOptions = useMemo(
    () =>
      [...new Set(openRows.map((r) => r.entry.departmentId).filter(Boolean))]
        .map((id) => ({ value: id, label: departmentNames[id] || id }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [openRows, departmentNames]
  );
  const statusOptions = useMemo(
    () => [...new Set(openRows.map((r) => r.entry.status).filter(Boolean))].sort().map((status) => ({ value: status, label: status })),
    [openRows]
  );

  const needle = search.trim().toLowerCase();
  const rows = useMemo(
    () =>
      openRows.filter(
        (r) =>
          (!departmentFilter || r.entry.departmentId === departmentFilter) &&
          (!statusFilter || r.entry.status === statusFilter) &&
          (!bracketFilter || r.bracket.label === bracketFilter) &&
          (!needle ||
            [r.entry.receptionNo, r.entry.partyName, departmentNames[r.entry.departmentId], r.entry.status]
              .some((text) => String(text ?? '').toLowerCase().includes(needle)))
      ),
    [openRows, departmentFilter, statusFilter, bracketFilter, needle, departmentNames]
  );
  const activeFilterCount = [needle, departmentFilter, statusFilter, bracketFilter].filter(Boolean).length;
  const clearFilters = () => {
    setSearch('');
    setDepartmentFilter('');
    setStatusFilter('');
    setBracketFilter('');
  };

  const summary = useMemo(() => {
    const byBracket = new Map(
      [...BRACKETS, NO_DATE].map((b): [string, { count: number; outstanding: number }] => [b.label, { count: 0, outstanding: 0 }])
    );
    let outstanding = 0;
    let net = 0;
    let partPaid = 0;
    let critical = 0;
    let criticalOutstanding = 0;
    let ageSum = 0;
    let dated = 0;
    for (const r of rows) {
      const bucket = byBracket.get(r.bracket.label);
      if (bucket) {
        bucket.count += 1;
        bucket.outstanding += r.outstanding;
      }
      outstanding += r.outstanding;
      net += Number(r.entry.netAmount) || 0;
      if (r.entry.status === 'Partially Paid') partPaid += 1;
      if (r.age === null) continue;
      if (r.age > HUB_BACKLOG_DAYS) {
        critical += 1;
        criticalOutstanding += r.outstanding;
      }
      dated += 1;
      ageSum += r.age;
    }
    return {
      byBracket,
      outstanding,
      net,
      partPaid,
      critical,
      criticalOutstanding,
      avgAge: dated > 0 ? Math.round(ageSum / dated) : 0,
      oldestAge: rows[0]?.age ?? 0,
    };
  }, [rows]);

  const exportExcel = () => {
    if (rows.length === 0) return;
    void exportSheets(`ageing-report-${todayKey}.xlsx`, [
      {
        name: 'Ageing Report',
        columns: [
          { header: 'Reception No', key: 'receptionNo', width: 18 },
          { header: 'Party Name', key: 'partyName', width: 26 },
          { header: 'Department', key: 'department', width: 22 },
          { header: 'Status', key: 'status', width: 22 },
          { header: 'Reception Date', key: 'date', width: 16 },
          { header: 'Age (days)', key: 'age', width: 12 },
          { header: 'Net Amount (INR)', key: 'netAmount', width: 18, numFmt: EXCEL_MONEY },
          { header: 'Paid (INR)', key: 'paid', width: 16, numFmt: EXCEL_MONEY },
          { header: 'Outstanding (INR)', key: 'outstanding', width: 18, numFmt: EXCEL_MONEY },
          { header: 'Age Bracket', key: 'bracket', width: 14 },
        ],
        rows: rows.map((r) => ({
          receptionNo: r.entry.receptionNo,
          partyName: r.entry.partyName,
          department: deptName(r.entry.departmentId),
          status: r.entry.status,
          date: dateKeyOf(r.entry.date) || 'Not recorded',
          age: r.age ?? '',
          netAmount: round2(Number(r.entry.netAmount)),
          paid: round2(paidOf(r.entry)),
          outstanding: round2(r.outstanding),
          bracket: r.bracket.label,
        })),
      },
    ]);
  };

  if (isAuthLoading || (isLoading && canView)) return <ReportSkeleton strip />;

  if (!canView) return <ReportAccessDenied title="Ageing Report" />;

  if (failed) return <ReportLoadError title="Ageing Report" onRetry={retry} />;

  return (
    <div className={`${dailyPageContainerClass} space-y-3`}>
      <ReportHeaderCard
        icon={Clock}
        title="Ageing Report"
        description="Everything open today, oldest first, by days since the reception date. Paid and cancelled ones are left out; a part paid one stays for its balance. Always as of today, so there is no date filter."
        actions={<ExportExcelButton onClick={exportExcel} busy={isExporting} disabled={rows.length === 0} />}
        stats={[
          {
            label: 'Open requisitions',
            value: rows.length.toLocaleString('en-IN'),
            hint: summary.partPaid > 0 ? `${summary.partPaid.toLocaleString('en-IN')} part paid` : 'None part paid',
          },
          {
            label: 'Outstanding',
            value: inrWhole(summary.outstanding),
            hint: `of ${inrWhole(summary.net)} net`,
            tone: summary.outstanding > 0 ? 'text-amber-700' : undefined,
          },
          {
            label: `Over ${HUB_BACKLOG_DAYS} days`,
            value: summary.critical.toLocaleString('en-IN'),
            hint: rows.length > 0 ? `${pctOf(summary.critical, rows.length)} of open · ${inrWhole(summary.criticalOutstanding)}` : undefined,
            tone: summary.critical > 0 ? 'text-rose-700' : undefined,
          },
          { label: 'Average age', value: `${summary.avgAge.toLocaleString('en-IN')} days`, hint: `Oldest ${summary.oldestAge.toLocaleString('en-IN')} days` },
        ]}
      />

      <BtToolbar
        search={
          <ToolbarSearch
            className="flex-1 sm:w-64 sm:flex-none"
            value={search}
            onChange={setSearch}
            placeholder="Search reception no, party, department…"
          />
        }
        controls={
          <>
            <ToolbarSelect label="Department" value={departmentFilter} onChange={setDepartmentFilter} options={departmentOptions} allLabel="All departments" />
            <ToolbarSelect label="Status" value={statusFilter} onChange={setStatusFilter} options={statusOptions} />
            <ToolbarSelect label="Age" value={bracketFilter} onChange={setBracketFilter} options={brackets.map((b) => ({ value: b.label, label: b.label }))} allLabel="Any age" />
          </>
        }
        activeCount={activeFilterCount}
        onClear={clearFilters}
        summary={activeFilterCount > 0 ? `${rows.length.toLocaleString('en-IN')} of ${openRows.length.toLocaleString('en-IN')} open` : undefined}
      />

      <ChipStrip
        label="Open requisitions by age"
        chips={brackets.map((b) => {
          const bucket = summary.byBracket.get(b.label);
          return { key: b.label, label: b.label, count: bucket?.count ?? 0, tone: b.tone, hint: inrWhole(bucket?.outstanding ?? 0) };
        })}
      />

      {/* Ageing table */}
      <TableCard
        title="Open Requisitions"
        description="Oldest first. Age is the days from the reception date to today; Outstanding is the net less any part payment."
        descriptionAs="info"
        count={rows.length}
      >
          {rows.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-muted-foreground">
              {openRows.length > 0
                ? 'No open requisition matches these filters.'
                : 'No open requisitions found — everything is up to date.'}
            </div>
          ) : (
              <Table className={REPORT_TABLE}>
                <TableHeader>
                  <TableRow>
                    <TableHead className="min-w-[120px]">Reception No</TableHead>
                    <TableHead className="min-w-[160px]">Party</TableHead>
                    <TableHead className="min-w-[130px]">Department</TableHead>
                    <TableHead className="min-w-[160px]">Status</TableHead>
                    <TableHead className="min-w-[120px]">Reception Date</TableHead>
                    <TableHead className="text-right min-w-[90px]">Age (days)</TableHead>
                    <TableHead className="text-right min-w-[120px]">Net Amount</TableHead>
                    <TableHead className="text-right min-w-[120px]">Outstanding</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map(({ entry: e, age, bracket, outstanding }) => (
                    <TableRow key={e.id} className={REPORT_ROW}>
                      <TableCell className="whitespace-nowrap font-mono">{e.receptionNo}</TableCell>
                      <TableCell className="font-medium">
                        <CellName text={e.partyName || '—'} />
                      </TableCell>
                      <TableCell>
                        <CellName text={deptName(e.departmentId)} className="max-w-[180px]" />
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <StatusBadge status={e.status} tone={DAILY_STATUS_TONE[e.status]}>{e.status}</StatusBadge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{formatDay(e.date)}</TableCell>
                      <TableCell className="text-right">
                        <Badge variant={bracket.tone} className="tabular-nums">
                          {age ?? '—'}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(e.netAmount)}</TableCell>
                      <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">{inr(outstanding)}</TableCell>
                    </TableRow>
                  ))}
                  {/* Totals row */}
                  <TableRow className="bg-muted/50 font-medium">
                    <TableCell colSpan={6}>Total ({rows.length} open)</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(summary.net)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{inr(summary.outstanding)}</TableCell>
                  </TableRow>
                </TableBody>
              </Table>
          )}
      </TableCard>
    </div>
  );
}
