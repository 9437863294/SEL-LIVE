'use client';

/** Calls dialled from the work directory, per employee, over a period. */

import { useMemo, useState } from 'react';
import { Download, PhoneCall } from 'lucide-react';

import { HrAccessDenied, HrBarList, HrDataList, HrLoader, type HrListColumn } from '@/components/hr/hr-ui';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { FilterBar } from '@/components/shared/filter-bar';
import { InfoTip } from '@/components/shared/info-tip';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { hasPermission } from '@/lib/access-control';
import { WINDOWS_AGENT_RESOURCES, WINDOWS_AGENT_ROUTES, formatSeconds } from '@/lib/windows-agent';
import { canExportReports } from '@/lib/windows-agent-permissions';
import { fetchWorkCallsReport, type WorkCallsReportRow } from '@/lib/windows-agent-service';
import type { WorkContactType } from '@/lib/work-calls-model';
import { EXCEL_DURATION, excelDuration, exportRegister } from './export';
import { PeriodFilter, daysBetween, usePeriod } from './filters';
import { useWindowsAgent, useWindowsAgentAction, useWindowsAgentQuery } from './hooks';
import { AgentHeader, Duration, EmptyRows, LoadFailed, MeasurementNotice, Notice, PersonCell, ScopeNotice, Value } from './ui';
import { CONTACT_TYPE_LABELS } from './work-contact-types';

/** The longest period the server adds up in one go. */
const MAX_DAYS = 92;

type Row = WorkCallsReportRow & { id: string };

const CONFIRMED_NOTE = 'The phone cannot tell the app that a call connected or how long it lasted. After dialling, the person is asked whether the call happened, and only a call they confirm carries time. These durations are confirmed by the employee, not measured.';

/** Dialled, and then said not to have connected. */
const notConnected = (row: WorkCallsReportRow) => Math.max(0, row.calls - row.completed - row.notConfirmed);

export function WorkCallsReport() {
  const { viewer, scope, directoryById, loading } = useWindowsAgent();
  const { run, pending } = useWindowsAgentAction();
  const period = usePeriod('7d');
  const [search, setSearch] = useState('');

  const allowed = hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.reports, 'View');
  const tooLong = daysBetween(period.from, period.to).length > MAX_DAYS;
  const report = useWindowsAgentQuery('Loading work calls', () => fetchWorkCallsReport(period.from, period.to), [period.from, period.to], {
    enabled: allowed && !loading && !tooLong,
  });

  const people = useMemo(
    () =>
      (report.data?.rows ?? []).map((row): Row => ({
        ...row,
        id: row.userId,
        // HR knows the department of people whose account carries none.
        departmentName: row.departmentName ?? directoryById.get(row.userId)?.departmentName ?? null,
      })),
    [report.data, directoryById],
  );

  const rows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return needle ? people.filter((row) => row.userName.toLowerCase().includes(needle) || (row.departmentName ?? '').toLowerCase().includes(needle)) : people;
  }, [people, search]);

  const totals = useMemo(() => {
    const byType = new Map<WorkContactType, { calls: number; seconds: number }>();
    for (const row of rows) {
      for (const entry of row.byType) {
        const sum = byType.get(entry.contactType) ?? { calls: 0, seconds: 0 };
        byType.set(entry.contactType, { calls: sum.calls + entry.calls, seconds: sum.seconds + entry.seconds });
      }
    }
    const add = (pick: (row: Row) => number) => rows.reduce((sum, row) => sum + pick(row), 0);
    return {
      calls: add((row) => row.calls),
      completed: add((row) => row.completed),
      notConfirmed: add((row) => row.notConfirmed),
      seconds: add((row) => row.totalSeconds),
      byType: [...byType].sort((left, right) => right[1].seconds - left[1].seconds),
    };
  }, [rows]);

  if (loading) return <HrLoader label="Loading work calls" />;
  if (!allowed) return <HrAccessDenied what="the work calls report" />;

  const columns: HrListColumn<Row>[] = [
    { header: 'Employee', mobile: 'title', cell: (row) => <PersonCell name={row.userName} href={WINDOWS_AGENT_ROUTES.user(row.userId)} /> },
    { header: 'Department', mobile: 'detail', cell: (row) => <Value>{row.departmentName}</Value> },
    { header: 'Dialled', align: 'right', mobile: 'detail', cell: (row) => <span className="tabular-nums">{row.calls}</span> },
    { header: 'Confirmed', align: 'right', mobile: 'detail', cell: (row) => <span className="tabular-nums">{row.completed}</span> },
    { header: 'Not connected', align: 'right', className: 'hidden lg:table-cell', mobile: 'detail', cell: (row) => <span className="tabular-nums">{notConnected(row)}</span> },
    { header: 'Not confirmed', align: 'right', mobile: 'detail', cell: (row) => <span className="tabular-nums">{row.notConfirmed}</span> },
    { header: 'Time on calls', align: 'right', mobile: 'detail', cell: (row) => <Duration seconds={row.totalSeconds} /> },
    { header: 'Average call', align: 'right', className: 'hidden lg:table-cell', mobile: 'detail', cell: (row) => (row.completed ? <Duration seconds={row.totalSeconds / row.completed} /> : <Value />) },
  ];

  const download = () =>
    run('Excel file ready', () =>
      exportRegister({
        file: `sel-live-work-calls-${period.from}-to-${period.to}`,
        title: 'Work calls',
        columns: [
          { header: 'Employee', key: 'employee', width: 28 },
          { header: 'Department', key: 'department', width: 24 },
          { header: 'Dialled', key: 'calls', width: 10 },
          { header: 'Confirmed', key: 'completed', width: 12 },
          { header: 'Not connected', key: 'notConnected', width: 15 },
          { header: 'Not confirmed', key: 'notConfirmed', width: 15 },
          { header: 'Time on calls', key: 'time', width: 14, numFmt: EXCEL_DURATION },
          { header: 'Average call', key: 'average', width: 14, numFmt: EXCEL_DURATION },
        ],
        rows: rows.map((row) => ({
          employee: row.userName,
          department: row.departmentName ?? '',
          calls: row.calls,
          completed: row.completed,
          notConnected: notConnected(row),
          notConfirmed: row.notConfirmed,
          time: excelDuration(row.totalSeconds),
          average: row.completed ? excelDuration(row.totalSeconds / row.completed) : null,
        })),
        covers: { Period: `${period.from} to ${period.to}`, Search: search.trim() || 'None' },
        madeBy: viewer.userName,
        note: report.data?.truncated ? `${CONFIRMED_NOTE} The period holds more calls than can be added up at once, so the oldest are missing.` : CONFIRMED_NOTE,
      }),
    );

  return (
    <div className="space-y-4">
      <AgentHeader title="Work calls" icon={PhoneCall} crumbs={[{ label: 'Reports', href: WINDOWS_AGENT_ROUTES.reports }]} backFallback={WINDOWS_AGENT_ROUTES.reports} />

      <ScopeNotice scope={scope} />
      {report.error ? <LoadFailed error={report.error} onRetry={report.refresh} /> : null}
      {tooLong ? <Notice title={`Choose ${MAX_DAYS} days or fewer`}>A longer period cannot be added up at once.</Notice> : null}
      {report.data?.truncated ? <Notice title="The oldest calls of this period are not counted">It holds more calls than can be added up at once. Choose a shorter period to count them all.</Notice> : null}

      {report.data ? (
        <FigureStrip label="Work calls in this period" columns={5}>
          <Figure label="People" value={rows.length.toLocaleString('en-IN')} />
          <Figure label="Dialled" value={totals.calls.toLocaleString('en-IN')} />
          <Figure label="Confirmed" value={totals.completed.toLocaleString('en-IN')} tone="healthy" />
          <Figure label="Not confirmed" value={totals.notConfirmed.toLocaleString('en-IN')} info="The person never said whether the call happened, or the time they gave was over four hours. Neither counts as time." />
          <Figure label="Time on calls" value={formatSeconds(totals.seconds)} info={CONFIRMED_NOTE} />
        </FigureStrip>
      ) : null}

      <TableCard
        title="By employee"
        icon={PhoneCall}
        count={report.data ? rows.length : undefined}
        total={report.data ? people.length : undefined}
        noun="employee"
        descriptionAs="info"
        description={`Calls dialled from the Work calls page. ${CONFIRMED_NOTE}`}
        toolbar={
          <FilterBar
            search={{ value: search, onChange: setSearch, placeholder: 'Name or department' }}
            activeCount={period.preset === '7d' ? 0 : 1}
            onClear={() => {
              setSearch('');
              period.setPreset('7d');
            }}
            actions={
              canExportReports(viewer) ? (
                <Button variant="outline" size="sm" onClick={download} disabled={!rows.length || pending}>
                  <Download className="mr-2 h-4 w-4" aria-hidden />
                  Export
                </Button>
              ) : null
            }
          >
            <PeriodFilter period={period} />
          </FilterBar>
        }
      >
        {report.loading ? (
          <HrLoader />
        ) : report.data ? (
          <HrDataList
            rows={rows}
            columns={columns}
            dense
            frameless
            empty={
              people.length ? (
                <EmptyRows title="Nobody matches">Clear the search to see everyone.</EmptyRows>
              ) : (
                <EmptyRows title="No calls in this period">Calls appear here once people dial from the Work calls page.</EmptyRows>
              )
            }
          />
        ) : (
          <EmptyRows title="No figures to show">{tooLong ? 'Choose a shorter period.' : 'The calls could not be loaded.'}</EmptyRows>
        )}
      </TableCard>

      {totals.byType.length ? (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-1.5">
              <CardTitle className="text-base">Who was called</CardTitle>
              <InfoTip label="About who was called">Confirmed time by the type each contact has in the work directory. A number dialled without a contact counts as Other.</InfoTip>
            </div>
          </CardHeader>
          <CardContent>
            <HrBarList
              rows={totals.byType.map(([type, sum]) => ({ label: CONTACT_TYPE_LABELS[type] ?? type, value: sum.seconds, hint: `${sum.calls} ${sum.calls === 1 ? 'call' : 'calls'}` }))}
              valueLabel={(value) => formatSeconds(value)}
              tone="emerald"
            />
          </CardContent>
        </Card>
      ) : null}

      <MeasurementNotice />
    </div>
  );
}
