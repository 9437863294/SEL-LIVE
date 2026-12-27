'use client';

/** One line per department for a period, listed by name: a measurement, not a league table (§19). */

import { useMemo } from 'react';
import { Building2 } from 'lucide-react';

import { HrAccessDenied, HrDataList, HrLoader, type HrListColumn } from '@/components/hr/hr-ui';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { FilterBar } from '@/components/shared/filter-bar';
import { InfoTip } from '@/components/shared/info-tip';
import { TableCard } from '@/components/shared/table-card';
import { hasPermission } from '@/lib/access-control';
import { WINDOWS_AGENT_RESOURCES, WINDOWS_AGENT_ROUTES, formatSeconds } from '@/lib/windows-agent';
import { canExport } from '@/lib/windows-agent-permissions';
import { NO_DEPARTMENT, attendanceFigures, clockLabel, departmentRows, type DepartmentReportRow } from '@/lib/windows-agent-reports';
import { EXCEL_DURATION, excelDuration, exportRegister } from './export';
import { PeriodFilter, usePeriod } from './filters';
import { useWindowsAgent } from './hooks';
import { DEFAULT_PERIOD, ExportButton, ReportFigures, ReportNotices, periodText, useReportDays } from './report-parts';
import { ActivityBar, AgentHeader, Duration, EmptyRows, MeasurementNotice, Value } from './ui';

export function DepartmentReport() {
  const { viewer, loading } = useWindowsAgent();
  const allowed = hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.reports, 'View');

  const period = usePeriod(DEFAULT_PERIOD);
  const report = useReportDays(period, allowed);
  const rows = useMemo(() => departmentRows(report.days), [report.days]);
  // Of the days themselves, not of the rows: somebody who changed department is still one person.
  const figures = useMemo(() => attendanceFigures(report.days), [report.days]);

  if (loading) return <HrLoader label="Loading the department report" />;
  if (!allowed) return <HrAccessDenied what="the department report" />;

  const columns: HrListColumn<DepartmentReportRow>[] = [
    {
      header: 'Department',
      mobile: 'title',
      cell: (row) =>
        row.name === NO_DEPARTMENT ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="text-muted-foreground">{NO_DEPARTMENT}</span>
            <InfoTip label="About “No department”">
              These people had no department when the day was recorded: none on their account, none in the HR records that matches the department list, and none on the computer they used. Setting the
              department on the computer or in Access Management places them from then on.
            </InfoTip>
          </span>
        ) : (
          <span className="font-medium">{row.name}</span>
        ),
    },
    { header: 'People', align: 'right', mobile: 'detail', className: 'tabular-nums', cell: (row) => row.people },
    { header: 'Person-days', align: 'right', mobile: 'detail', className: 'tabular-nums', cell: (row) => row.personDays },
    { header: 'Computers', align: 'right', mobile: 'detail', className: 'tabular-nums', cell: (row) => row.devices },
    { header: 'Average first in', align: 'right', mobile: 'detail', className: 'whitespace-nowrap tabular-nums', cell: (row) => clockLabel(row.averageFirstIn) },
    { header: 'Late days', align: 'right', mobile: 'detail', className: 'tabular-nums', cell: (row) => <Value>{row.lateDays || null}</Value> },
    { header: 'Signed in', align: 'right', mobile: 'detail', className: 'whitespace-nowrap', cell: (row) => <Duration seconds={row.sessionSeconds} /> },
    { header: 'Active', align: 'right', mobile: 'detail', className: 'whitespace-nowrap', cell: (row) => <Duration seconds={row.activeSeconds} /> },
    { header: 'Active a person-day', align: 'right', mobile: 'detail', className: 'whitespace-nowrap', cell: (row) => <Duration seconds={row.activePerDaySeconds} /> },
    {
      header: 'Active, idle, locked',
      className: 'hidden w-36 xl:table-cell',
      mobile: 'footer',
      cell: (row) => <ActivityBar activeSeconds={row.activeSeconds} idleSeconds={row.idleSeconds} extendedIdleSeconds={0} lockedSeconds={row.lockedSeconds} className="min-w-[8rem]" />,
    },
  ];

  const exportExcel = () =>
    exportRegister({
      file: `departments-${period.from}-to-${period.to}`,
      title: 'Departments',
      columns: [
        { header: 'Department', key: 'name', width: 28 },
        { header: 'People', key: 'people', width: 10 },
        { header: 'Person-days', key: 'days', width: 13 },
        { header: 'Computers', key: 'devices', width: 12 },
        { header: 'Average first in', key: 'firstIn', width: 18 },
        { header: 'Late days', key: 'late', width: 11 },
        { header: 'Signed in', key: 'session', width: 12, numFmt: EXCEL_DURATION },
        { header: 'Active', key: 'active', width: 12, numFmt: EXCEL_DURATION },
        { header: 'Idle', key: 'idle', width: 12, numFmt: EXCEL_DURATION },
        { header: 'Locked', key: 'locked', width: 12, numFmt: EXCEL_DURATION },
        { header: 'Active a person-day', key: 'perDay', width: 19, numFmt: EXCEL_DURATION },
      ],
      rows: rows.map((row) => ({
        name: row.name,
        people: row.people,
        days: row.personDays,
        devices: row.devices,
        firstIn: row.averageFirstIn === null ? '' : clockLabel(row.averageFirstIn),
        late: row.lateDays,
        session: excelDuration(row.sessionSeconds),
        active: excelDuration(row.activeSeconds),
        idle: excelDuration(row.idleSeconds),
        locked: excelDuration(row.lockedSeconds),
        perDay: excelDuration(row.activePerDaySeconds),
      })),
      covers: { Period: periodText(period) },
      madeBy: viewer.userName,
      note: 'Listed by name, not ranked. A person who changed department counts once in each.',
    });

  const placed = rows.filter((row) => row.name !== NO_DEPARTMENT).length;

  return (
    <div className="space-y-4">
      <AgentHeader
        title="Departments"
        icon={Building2}
        crumbs={[{ label: 'Reports', href: WINDOWS_AGENT_ROUTES.reports }]}
        backFallback={WINDOWS_AGENT_ROUTES.reports}
        actions={canExport(viewer, WINDOWS_AGENT_RESOURCES.reports) ? <ExportButton rows={rows.length} onExport={exportExcel} /> : null}
      />
      <ReportNotices report={report} />

      <ReportFigures report={report}>
        <FigureStrip label="Departments in this period" columns={4}>
          <Figure label="Departments" value={placed} detail={placed === rows.length ? undefined : 'and people without one'} />
          <Figure label="People" value={figures.people} detail={`${figures.days.toLocaleString('en-IN')} person-days`} />
          <Figure label="Signed in" value={formatSeconds(figures.sessionSeconds)} />
          <Figure label="Active" value={formatSeconds(figures.activeSeconds)} />
        </FigureStrip>
      </ReportFigures>

      <TableCard
        title="By department"
        count={rows.length}
        noun="line"
        descriptionAs="info"
        description="Listed by name on purpose. Sorting departments by hours would turn a measurement into a league table, and computer time is not a department’s output: site teams and estimators spend their days very differently. Compare the time a person-day, not the totals."
        toolbar={
          <FilterBar activeCount={period.preset !== DEFAULT_PERIOD ? 1 : 0} onClear={() => period.setPreset(DEFAULT_PERIOD)}>
            <PeriodFilter period={period} />
          </FilterBar>
        }
      >
        {report.loading ? (
          <HrLoader />
        ) : (
          <HrDataList
            rows={rows}
            columns={columns}
            dense
            frameless
            empty={
              report.error ? <EmptyRows title="Not loaded" /> : <EmptyRows title="Nothing recorded in this period">Nobody you can see signed in on a company computer on these days.</EmptyRows>
            }
          />
        )}
      </TableCard>

      <MeasurementNotice />
    </div>
  );
}
