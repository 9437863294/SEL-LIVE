'use client';

/**
 * Where the time went, by program (§20). This ranks software, which is a fact about the estate, and
 * never the people using it.
 *
 * The hours are the time a program was in front, whether or not anybody was typing: the daily
 * rollup keeps one figure per program and that is what it holds. So they are called that here, and
 * not "active".
 */

import { useMemo, useState } from 'react';
import { MonitorSmartphone } from 'lucide-react';

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { HrAccessDenied, HrDataList, HrLoader, type HrListColumn } from '@/components/hr/hr-ui';
import { ShareChart } from '@/components/server-monitoring/charts';
import { Figure, FigureStrip } from '@/components/server-monitoring/figures';
import { FilterBar } from '@/components/shared/filter-bar';
import { TableCard } from '@/components/shared/table-card';
import { hasPermission } from '@/lib/access-control';
import { APP_CATEGORIES, WINDOWS_AGENT_RESOURCES, WINDOWS_AGENT_ROUTES, formatSeconds } from '@/lib/windows-agent';
import { canExport } from '@/lib/windows-agent-permissions';
import { applicationRows, type ApplicationReportRow } from '@/lib/windows-agent-reports';
import { fetchAppCatalog } from '@/lib/windows-agent-service';
import { EXCEL_DURATION, excelDuration, exportRegister } from './export';
import { PeriodFilter, usePeriod } from './filters';
import { useWindowsAgent, useWindowsAgentQuery } from './hooks';
import { ALL, DEFAULT_PERIOD, ExportButton, ReportFigures, ReportNotices, matches, periodText, usePaged, useReportDays } from './report-parts';
import { AgentHeader, CategoryBadge, Duration, EmptyRows, MeasurementNotice, Notice, categoryLabel } from './ui';

export function ApplicationsReport() {
  const { viewer, loading } = useWindowsAgent();
  const allowed = hasPermission(viewer.permissions, WINDOWS_AGENT_RESOURCES.applications, 'View');

  const period = usePeriod(DEFAULT_PERIOD);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>(ALL);

  const report = useReportDays(period, allowed);
  const catalogue = useWindowsAgentQuery('Loading program names', fetchAppCatalog, [], { enabled: allowed && !loading });

  // Shares and the category chart are of everything recorded; the filters only choose what is listed.
  const summary = useMemo(
    () => applicationRows(report.days, new Map((catalogue.data ?? []).map((entry) => [entry.id, entry]))),
    [report.days, catalogue.data],
  );
  const rows = useMemo(
    () => summary.rows.filter((row) => (category === ALL || row.category === category) && matches(search, row.name, row.processKey)),
    [summary, category, search],
  );
  const { visible, pager } = usePaged(rows, `${period.from}|${period.to}|${category}|${search}`);
  const people = useMemo(() => new Set(report.days.filter((day) => Object.keys(day.applications).length > 0).map((day) => day.userId)).size, [report.days]);

  if (loading) return <HrLoader label="Loading application use" />;
  if (!allowed) return <HrAccessDenied what="the application report" />;

  const unclassified = summary.categories.find((entry) => entry.category === 'UNCLASSIFIED');
  const ready = !report.loading && !catalogue.loading;

  const columns: HrListColumn<ApplicationReportRow>[] = [
    { header: 'Application', mobile: 'title', cell: (row) => <span className="font-medium">{row.name}</span> },
    { header: 'Process', className: 'hidden 2xl:table-cell', mobile: 'detail', cell: (row) => <span className="font-mono text-xs text-muted-foreground">{row.processKey}</span> },
    { header: 'Category', mobile: 'aside', cell: (row) => <CategoryBadge category={row.category} /> },
    { header: 'People', align: 'right', mobile: 'detail', className: 'tabular-nums', cell: (row) => row.users },
    { header: 'Time in front', align: 'right', mobile: 'detail', className: 'whitespace-nowrap', cell: (row) => <Duration seconds={row.seconds} /> },
    { header: 'Average a person', align: 'right', mobile: 'detail', className: 'whitespace-nowrap', cell: (row) => <Duration seconds={row.averagePerUserSeconds} /> },
    { header: 'Share of all time', align: 'right', mobile: 'detail', className: 'whitespace-nowrap tabular-nums', cell: (row) => `${row.share}%` },
  ];

  const exportExcel = () =>
    exportRegister({
      file: `applications-${period.from}-to-${period.to}`,
      title: 'Application use',
      columns: [
        { header: 'Application', key: 'name', width: 32 },
        { header: 'Process', key: 'process', width: 26 },
        { header: 'Category', key: 'category', width: 16 },
        { header: 'People', key: 'users', width: 10 },
        { header: 'Time in front', key: 'time', width: 14, numFmt: EXCEL_DURATION },
        { header: 'Average a person', key: 'average', width: 17, numFmt: EXCEL_DURATION },
        { header: 'Share of all time', key: 'share', width: 17, numFmt: '0.0%' },
      ],
      rows: rows.map((row) => ({
        name: row.name,
        process: row.processKey,
        category: categoryLabel(row.category),
        users: row.users,
        time: excelDuration(row.seconds),
        average: excelDuration(row.averagePerUserSeconds),
        share: row.share / 100,
      })),
      covers: {
        Period: periodText(period),
        Category: category === ALL ? 'All' : categoryLabel(category as ApplicationReportRow['category']),
        Search: search.trim() || 'None',
        'All recorded time': formatSeconds(summary.totalSeconds),
      },
      madeBy: viewer.userName,
      note: 'Time in front includes time nobody was typing. Shares are of all recorded program time, whatever the filters.',
    });

  return (
    <div className="space-y-4">
      <AgentHeader
        title="Application use"
        icon={MonitorSmartphone}
        crumbs={[{ label: 'Reports', href: WINDOWS_AGENT_ROUTES.reports }]}
        backFallback={WINDOWS_AGENT_ROUTES.reports}
        actions={canExport(viewer, WINDOWS_AGENT_RESOURCES.applications) ? <ExportButton rows={ready ? rows.length : 0} onExport={exportExcel} /> : null}
      />
      <ReportNotices report={report} />
      {catalogue.error ? <Notice title="The program names could not be loaded">Built-in names and categories are used instead, so a program renamed or reclassified here may look different.</Notice> : null}

      <ReportFigures report={report}>
        <FigureStrip label="Application use in this period" columns={4}>
          <Figure
            label="Time in front"
            value={formatSeconds(summary.totalSeconds)}
            info="The time a program’s window was the one in front, whether or not anybody was typing. A program open behind another window is not counted, and neither is a locked computer."
          />
          <Figure label="Programs" value={summary.rows.length} />
          <Figure label="People" value={people} />
          <Figure label="Unclassified" value={`${unclassified?.share ?? 0}%`} detail="of the time; set on Applications" />
        </FigureStrip>
      </ReportFigures>

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-3">
        <TableCard
          className="xl:col-span-2"
          title="Programs"
          count={rows.length}
          total={summary.rows.length}
          noun="program"
          descriptionAs="info"
          description="Longest in front first. The share is of all recorded time in the period and does not change with the category or the search."
          toolbar={
            <FilterBar
              search={{ value: search, onChange: setSearch, placeholder: 'Program or process' }}
              activeCount={(category !== ALL ? 1 : 0) + (period.preset !== DEFAULT_PERIOD ? 1 : 0)}
              onClear={() => {
                setSearch('');
                setCategory(ALL);
                period.setPreset(DEFAULT_PERIOD);
              }}
            >
              <PeriodFilter period={period} />
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger aria-label="Category" className="text-left">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All categories</SelectItem>
                  {APP_CATEGORIES.map((entry) => (
                    <SelectItem key={entry} value={entry}>
                      {categoryLabel(entry)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FilterBar>
          }
          footer={pager}
        >
          {!ready ? (
            <HrLoader />
          ) : (
            <HrDataList
              rows={visible}
              columns={columns}
              dense
              frameless
              empty={
                report.error ? (
                  <EmptyRows title="Not loaded" />
                ) : summary.rows.length ? (
                  <EmptyRows title="No program matches these filters">Clear a filter or the search to see more.</EmptyRows>
                ) : (
                  <EmptyRows title="No program time in this period" />
                )
              }
            />
          )}
        </TableCard>
        <ShareChart
          title="By category"
          info="A category describes the software, not the person using it. They are set on the Applications page. The shares are of all recorded time, whatever the filters."
          parts={summary.categories.map((entry) => ({ label: categoryLabel(entry.category), value: entry.seconds }))}
          format={(value) => formatSeconds(value)}
          empty={ready ? 'No program time in this period' : 'Loading'}
        />
      </div>

      <MeasurementNotice />
    </div>
  );
}
