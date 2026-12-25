'use client';

/**
 * The reports, as a page to choose from: the ones opened last, then every report under its group,
 * one line each, with a search across them. The list is `report-catalogue.ts`, so a report added
 * there shows up here and in each report's own switcher.
 */

import { useState } from 'react';
import Link from 'next/link';
import { BarChart3, ChevronRight } from 'lucide-react';
import { SearchInput } from '@/components/shared/filter-bar';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { useAuthorization } from '@/hooks/useAuthorization';
import { cn } from '@/lib/utils';
import { RP_REPORT_GROUPS, RP_REPORTS, rpReportById, rpReportHref, type RpReport, type RpReportGroup } from './report-catalogue';
import { ReportAccessDenied, ReportLoading } from './report-ui';
import { rememberReport, useRecentReports } from './reports/recent-reports';

const GROUP_CHIPS: Record<RpReportGroup, string> = {
  'Plan ahead': 'bg-cyan-50 text-cyan-600',
  Spend: 'bg-emerald-50 text-emerald-600',
  Control: 'bg-amber-50 text-amber-600',
  'Payments & tax': 'bg-indigo-50 text-indigo-600',
  Workflow: 'bg-violet-50 text-violet-600',
};

function ReportLine({ report }: { report: RpReport }) {
  const Icon = report.icon;
  return (
    <li>
      <Link
        href={rpReportHref(report.id)}
        onClick={() => rememberReport(report.id)}
        className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2 transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none sm:px-5 md:grid-cols-[auto_minmax(0,14rem)_minmax(0,1fr)_auto]"
      >
        <span className={cn('flex h-7 w-7 items-center justify-center rounded-md', GROUP_CHIPS[report.group])} aria-hidden="true">
          <Icon className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-foreground group-hover:text-primary">{report.title}</span>
          {/* Below `md` the description sits under the name; from `md` it has a column. */}
          <span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground md:hidden">{report.description}</span>
        </span>
        <span className="hidden truncate text-xs text-muted-foreground md:block" title={report.description}>{report.description}</span>
        <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
      </Link>
    </li>
  );
}

export default function RecurringReportsHome() {
  const { can, isLoading } = useAuthorization();
  const [search, setSearch] = useState('');
  const recentIds = useRecentReports();

  if (isLoading) return <ReportLoading />;
  if (!can('View', 'Recurring Payments.Reports')) return <ReportAccessDenied />;

  const needle = search.trim().toLowerCase();
  const matches = RP_REPORTS.filter((report) => !needle || `${report.title} ${report.description} ${report.group}`.toLowerCase().includes(needle));
  const sections = RP_REPORT_GROUPS.map((group) => ({ ...group, items: matches.filter((report) => report.group === group.name) })).filter((group) => group.items.length > 0);
  // A stored id may name a report that has since been taken out of the catalogue.
  const recent = recentIds.map(rpReportById).filter((report): report is RpReport => Boolean(report));

  return (
    <div className="space-y-4">
      <PageHeader
        icon={BarChart3}
        breadcrumbs={[{ label: 'Recurring Payments', href: '/recurring-payments' }]}
        title="Reports"
        actions={<SearchInput className="w-full sm:w-72" value={search} onChange={setSearch} placeholder="Search reports…" />}
      />

      {!needle && recent.length > 0 && (
        <nav aria-label="Recently opened reports" className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Recently opened</span>
          {recent.map((report) => (
            <Button key={report.id} asChild variant="outline" size="sm" className="gap-1.5">
              <Link href={rpReportHref(report.id)} onClick={() => rememberReport(report.id)}>
                <report.icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                {report.title}
              </Link>
            </Button>
          ))}
        </nav>
      )}

      <section aria-label="All reports" className="min-w-0 overflow-hidden rounded-xl border bg-card shadow-sm">
        {sections.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm text-muted-foreground">No report matches “{search.trim()}”.</p>
            <Button variant="outline" size="sm" className="mt-3" onClick={() => setSearch('')}>Clear search</Button>
          </div>
        ) : (
          sections.map((group) => (
            <div key={group.name} className="border-t first:border-t-0">
              <h2 className="flex items-baseline gap-2 border-b bg-muted px-4 py-1.5 sm:px-5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{group.name}</span>
                <span className="hidden truncate text-[11px] font-normal text-muted-foreground sm:inline">{group.hint}</span>
              </h2>
              <ul className="divide-y">
                {group.items.map((report) => <ReportLine key={report.id} report={report} />)}
              </ul>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
