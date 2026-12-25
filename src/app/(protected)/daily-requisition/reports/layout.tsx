import { Suspense, type ReactNode } from 'react';
import { ReportSkeleton } from './_components/report-kit';

/**
 * The Daily Requisition reports read the range the Reports hub opened them with from their address
 * (`?from=…&to=…`, see `useReportPeriod`), which needs a Suspense boundary above them.
 */
export default function DailyRequisitionReportsLayout({ children }: { children: ReactNode }) {
  return <Suspense fallback={<ReportSkeleton />}>{children}</Suspense>;
}
