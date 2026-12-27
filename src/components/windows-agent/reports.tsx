'use client';

/** The Reports page: the period at a glance, then the reports themselves. */

import { useMemo } from 'react';
import Link from 'next/link';
import { BarChart3, Building2, CalendarClock, ChevronRight, MonitorSmartphone, PhoneCall, Users, type LucideIcon } from 'lucide-react';

import { Card } from '@/components/ui/card';
import { HrAccessDenied, HrLoader } from '@/components/hr/hr-ui';
import { StackedChart, type Series } from '@/components/server-monitoring/charts';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { FilterBar } from '@/components/shared/filter-bar';
import { hasPermission } from '@/lib/access-control';
import { WINDOWS_AGENT_RESOURCES, WINDOWS_AGENT_ROUTES, formatSeconds } from '@/lib/windows-agent';
import { canViewAttendance } from '@/lib/windows-agent-permissions';
import { attendanceFigures, totalsPerDay, type DayTotals } from '@/lib/windows-agent-reports';
import { DailyHoursChart } from './charts';
import { PeriodFilter, usePeriod } from './filters';
import { useWindowsAgent } from './hooks';
import { DEFAULT_PERIOD, ReportNotices, useReportDays } from './report-parts';
import { AgentHeader, MeasurementNotice } from './ui';

type ChartDay = DayTotals & { t: number };

const PEOPLE: readonly Series<ChartDay>[] = [
  { label: 'On time', colour: 's1', value: (day) => day.onTime },
  { label: 'Late', colour: 's2', value: (day) => day.late },
];
const startOfDay = (day: string) => Date.parse(`${day}T00:00:00+05:30`);

export function ReportsHub() {
  const { viewer, loading } = useWindowsAgent();
  const allowed = hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.reports, 'View');

  const period = usePeriod(DEFAULT_PERIOD);
  const report = useReportDays(period, allowed);
  const figures = useMemo(() => attendanceFigures(report.days), [report.days]);
  const days = useMemo<ChartDay[]>(() => totalsPerDay(report.days, period.from, period.to).map((day) => ({ ...day, t: startOfDay(day.day) })), [report.days, period.from, period.to]);

  if (loading) return <HrLoader label="Loading reports" />;
  if (!allowed) return <HrAccessDenied what="Windows Agent reports" />;

  const from = startOfDay(period.from);
  const to = startOfDay(period.to) + 86_400_000;

  const reports: { href: string; icon: LucideIcon; title: string; says: string; visible: boolean }[] = [
    { href: WINDOWS_AGENT_ROUTES.attendanceReport, icon: CalendarClock, title: 'Attendance', says: 'Sign-in, sign-out and hours, a row per person per day', visible: canViewAttendance(viewer) },
    { href: `${WINDOWS_AGENT_ROUTES.reports}/employees`, icon: Users, title: 'Employees', says: 'Days present, average times and hours, a row per person', visible: true },
    {
      href: WINDOWS_AGENT_ROUTES.applicationReport,
      icon: MonitorSmartphone,
      title: 'Application use',
      says: 'Time in front, by program and category',
      visible: hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.applications, 'View'),
    },
    { href: WINDOWS_AGENT_ROUTES.departmentReport, icon: Building2, title: 'Departments', says: 'People, days and hours, a row per department', visible: true },
    { href: WINDOWS_AGENT_ROUTES.workCallsReport, icon: PhoneCall, title: 'Work calls', says: 'Calls made from the work directory, a row per person', visible: true },
  ];

  return (
    <div className="space-y-4">
      <AgentHeader title="Reports" icon={BarChart3} />
      <FilterBar activeCount={period.preset !== DEFAULT_PERIOD ? 1 : 0} onClear={() => period.setPreset(DEFAULT_PERIOD)}>
        <PeriodFilter period={period} />
      </FilterBar>
      <ReportNotices report={report} />

      {report.loading ? (
        <HrLoader />
      ) : report.error ? null : (
        <>
          <FigureStrip label="This period" columns={6}>
            <Figure label="People" value={figures.people} detail="who signed in at least once" />
            <Figure label="Person-days" value={figures.days} />
            <Figure label="On time" value={figures.onTime} detail="person-days" />
            <Figure label="Late" value={figures.late} detail="person-days" info="A first sign-in after the workday start and its grace, both set in Policies. Only the first sign-in of the day counts." />
            <Figure label="Signed in" value={formatSeconds(figures.sessionSeconds)} />
            <Figure label="Active" value={formatSeconds(figures.activeSeconds)} detail="keyboard or mouse in use" />
          </FigureStrip>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <DailyHoursChart title="Hours a day" info="The hours of everybody you can see, added up. Active, idle and locked together make the time signed in." days={days} />
            <StackedChart
              title="People a day"
              info="Everybody whose first sign-in of the day was recorded. A day without a bar is one nobody signed in on."
              range={{ preset: 'custom', from, to, grain: 'day', previous: { from: from - (to - from), to: from } }}
              rows={days}
              series={PEOPLE}
              format={(value) => (value ?? 0).toLocaleString('en-IN')}
              empty="Nobody signed in in this period"
            />
          </div>
        </>
      )}

      <Card className="overflow-hidden">
        <h2 className="border-b px-4 py-3 text-[15px] font-semibold tracking-tight sm:px-5">All reports</h2>
        <ul className="divide-y">
          {reports
            .filter((entry) => entry.visible)
            .map((entry) => (
              <li key={entry.href}>
                <Link href={entry.href} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5">
                  <entry.icon className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                  <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
                    <span className="block text-sm font-medium sm:w-36 sm:shrink-0">{entry.title}</span>
                    <span className="block text-xs text-muted-foreground sm:truncate">{entry.says}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
        </ul>
      </Card>

      <MeasurementNotice />
    </div>
  );
}
