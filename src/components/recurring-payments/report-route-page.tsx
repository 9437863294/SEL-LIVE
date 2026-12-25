'use client';

import { Suspense, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { ReportLoading } from './report-ui';
import CashFlowReport from './route-reports/cash-flow-report';
import ExpenseReport from './route-reports/expense-report';
import OverdueReport from './route-reports/overdue-report';
import UpcomingReport from './route-reports/upcoming-report';

export type ReportKind = 'upcoming' | 'overdue' | 'expenses' | 'cash-flow';

const REPORTS = {
  upcoming: UpcomingReport,
  overdue: OverdueReport,
  expenses: ExpenseReport,
  'cash-flow': CashFlowReport,
} as const;

/**
 * The query string sets the filters a report opens with (`days`, `from`, `to`, `status`, `category`,
 * `vendor`, `project`, `department`, `owner`…), so a figure pressed elsewhere arrives on the rows it
 * counted; after that the filters are the reader's own. Keyed by the query, because a link to the
 * same report with other filters — the sidebar's plain "Upcoming" from `?days=7` — does not remount
 * the page by itself and would keep the old ones.
 */
function ReportRouteView({ kind }: { kind: ReportKind }) {
  const query = useSearchParams()?.toString() ?? '';
  const params = useMemo(() => new URLSearchParams(query), [query]);
  const Report = REPORTS[kind];
  return <Report key={query} params={params} />;
}

/** Suspense boundary for the query-string read — see the note on the payment register. */
export default function RecurringReportRoutePage({ kind }: { kind: ReportKind }) {
  return (
    <Suspense fallback={<ReportLoading />}>
      <ReportRouteView kind={kind} />
    </Suspense>
  );
}
