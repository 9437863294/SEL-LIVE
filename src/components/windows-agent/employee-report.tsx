'use client';

/**
 * One line per person for a period. Listed by name and never by hours: computer time is not a
 * measure of a person's work, and an ordered list of it would read as one (§19).
 */

import { useMemo, useState } from 'react';
import { Users } from 'lucide-react';

import { HrAccessDenied, HrDataList, HrLoader, type HrListColumn } from '@/components/hr/hr-ui';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { FilterBar } from '@/components/shared/filter-bar';
import { TableCard } from '@/components/shared/table-card';
import { hasPermission } from '@/lib/access-control';
import { WINDOWS_AGENT_RESOURCES, WINDOWS_AGENT_ROUTES, formatSeconds, todayWorkDate } from '@/lib/windows-agent';
import { canExport } from '@/lib/windows-agent-permissions';
import { clockLabel, employeeRows, type EmployeeReportRow } from '@/lib/windows-agent-reports';
import { EXCEL_DURATION, excelDuration, exportRegister } from './export';
import { PeriodFilter, usePeriod } from './filters';
import { useWindowsAgent } from './hooks';
import { ALL, DEFAULT_PERIOD, DepartmentFilter, ExportButton, ReportFigures, ReportNotices, matches, periodText, usePaged, useReportDays } from './report-parts';
import { AgentHeader, Duration, EmptyRows, MeasurementNotice, PersonCell, Value } from './ui';

export function EmployeeReport() {
  const { viewer, loading } = useWindowsAgent();
  const allowed = hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.reports, 'View');

  const period = usePeriod(DEFAULT_PERIOD);
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState(ALL);

  const report = useReportDays(period, allowed);
  const everybody = useMemo(() => employeeRows(report.days, todayWorkDate()), [report.days]);
  const rows = useMemo(
    () => everybody.filter((row) => (department === ALL || row.department === department) && matches(search, row.name, row.department)),
    [everybody, department, search],
  );
  const { visible, pager } = usePaged(rows, `${period.from}|${period.to}|${department}|${search}`);

  if (loading) return <HrLoader label="Loading the employee report" />;
  if (!allowed) return <HrAccessDenied what="the employee report" />;

  const total = (pick: (row: EmployeeReportRow) => number) => rows.reduce((sum, row) => sum + pick(row), 0);

  const columns: HrListColumn<EmployeeReportRow>[] = [
    { header: 'Employee', mobile: 'title', cell: (row) => <PersonCell name={row.name} href={WINDOWS_AGENT_ROUTES.user(row.userId)} /> },
    { header: 'Department', mobile: 'detail', cell: (row) => row.department },
    { header: 'Days present', align: 'right', mobile: 'detail', className: 'tabular-nums', cell: (row) => row.daysPresent },
    { header: 'Average first in', align: 'right', mobile: 'detail', className: 'whitespace-nowrap tabular-nums', cell: (row) => clockLabel(row.averageFirstIn) },
    { header: 'Average last out', align: 'right', mobile: 'detail', className: 'whitespace-nowrap tabular-nums', cell: (row) => clockLabel(row.averageLastOut) },
    { header: 'Late days', align: 'right', mobile: 'detail', className: 'tabular-nums', cell: (row) => <Value>{row.lateDays || null}</Value> },
    { header: 'No sign-out', align: 'right', mobile: 'detail', className: 'tabular-nums', cell: (row) => <Value>{row.noSignOutDays || null}</Value> },
    { header: 'Signed in', align: 'right', mobile: 'detail', className: 'whitespace-nowrap', cell: (row) => <Duration seconds={row.sessionSeconds} /> },
    { header: 'Active', align: 'right', mobile: 'detail', className: 'whitespace-nowrap', cell: (row) => <Duration seconds={row.activeSeconds} /> },
    { header: 'Active a day', align: 'right', mobile: 'detail', className: 'whitespace-nowrap', cell: (row) => <Duration seconds={row.activePerDaySeconds} /> },
  ];

  const exportExcel = () =>
    exportRegister({
      file: `employees-${period.from}-to-${period.to}`,
      title: 'Employees',
      columns: [
        { header: 'Employee', key: 'name', width: 28 },
        { header: 'Department', key: 'department', width: 24 },
        { header: 'Days present', key: 'days', width: 13 },
        { header: 'Average first in', key: 'firstIn', width: 20 },
        { header: 'Average last out', key: 'lastOut', width: 22 },
        { header: 'Late days', key: 'late', width: 11 },
        { header: 'Days without sign-out', key: 'noSignOut', width: 20 },
        { header: 'Signed in', key: 'session', width: 12, numFmt: EXCEL_DURATION },
        { header: 'Active', key: 'active', width: 12, numFmt: EXCEL_DURATION },
        { header: 'Active a day', key: 'perDay', width: 13, numFmt: EXCEL_DURATION },
      ],
      rows: rows.map((row) => ({
        name: row.name,
        department: row.department,
        days: row.daysPresent,
        firstIn: row.averageFirstIn === null ? '' : clockLabel(row.averageFirstIn),
        lastOut: row.averageLastOut === null ? '' : clockLabel(row.averageLastOut),
        late: row.lateDays,
        noSignOut: row.noSignOutDays,
        session: excelDuration(row.sessionSeconds),
        active: excelDuration(row.activeSeconds),
        perDay: excelDuration(row.activePerDaySeconds),
      })),
      covers: { Period: periodText(period), Department: department === ALL ? 'All' : department, Search: search.trim() || 'None' },
      madeBy: viewer.userName,
      note: 'Listed by name. Today is left out of the average last sign-out, because it is not over.',
    });

  return (
    <div className="space-y-4">
      <AgentHeader
        title="Employees"
        icon={Users}
        crumbs={[{ label: 'Reports', href: WINDOWS_AGENT_ROUTES.reports }]}
        backFallback={WINDOWS_AGENT_ROUTES.reports}
        actions={canExport(viewer, WINDOWS_AGENT_RESOURCES.reports) ? <ExportButton rows={rows.length} onExport={exportExcel} /> : null}
      />
      <ReportNotices report={report} />

      <ReportFigures report={report}>
        <FigureStrip label="Employees in this period" columns={4}>
          <Figure label="People" value={rows.length} detail="who signed in at least once" />
          <Figure label="Person-days" value={total((row) => row.daysPresent)} />
          <Figure label="Late days" value={total((row) => row.lateDays)} detail={`${total((row) => row.noSignOutDays)} without a sign-out`} />
          <Figure label="Active" value={formatSeconds(total((row) => row.activeSeconds))} detail={`${formatSeconds(total((row) => row.sessionSeconds))} signed in`} />
        </FigureStrip>
      </ReportFigures>

      <TableCard
        title="By employee"
        count={rows.length}
        total={everybody.length}
        noun="employee"
        descriptionAs="info"
        description="Averages are over the days a person signed in, not over the calendar, so leave does not lower them. Today is left out of the average last sign-out. People are listed by name on purpose: this is not a ranking."
        toolbar={
          <FilterBar
            search={{ value: search, onChange: setSearch, placeholder: 'Name or department' }}
            activeCount={(department !== ALL ? 1 : 0) + (period.preset !== DEFAULT_PERIOD ? 1 : 0)}
            onClear={() => {
              setSearch('');
              setDepartment(ALL);
              period.setPreset(DEFAULT_PERIOD);
            }}
          >
            <PeriodFilter period={period} />
            <DepartmentFilter days={report.days} value={department} onChange={setDepartment} />
          </FilterBar>
        }
        footer={pager}
      >
        {report.loading ? (
          <HrLoader />
        ) : (
          <HrDataList
            rows={visible}
            columns={columns}
            dense
            frameless
            cardHref={(row) => WINDOWS_AGENT_ROUTES.user(row.userId)}
            empty={
              report.error ? (
                <EmptyRows title="Not loaded" />
              ) : everybody.length ? (
                <EmptyRows title="Nobody matches these filters">Clear a filter or the search to see more.</EmptyRows>
              ) : (
                <EmptyRows title="Nothing recorded in this period">Nobody you can see signed in on a company computer on these days.</EmptyRows>
              )
            }
          />
        )}
      </TableCard>

      <MeasurementNotice />
    </div>
  );
}
