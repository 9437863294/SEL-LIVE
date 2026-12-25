'use client';

/**
 * The frame every report opens in: access, loading and error states, the letterhead for print, the
 * header with Excel and Print, and a switcher to any other report.
 */

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { FileSpreadsheet, Loader2, Printer } from 'lucide-react';
import { CompanyLetterhead } from '@/components/shared/company-letterhead';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { exportWorkbook, type ExcelSheet } from '@/lib/report-excel';
import { recurringDateOnly } from '@/lib/recurring-payments';
import { RP_REPORT_GROUPS, RP_REPORTS, rpReportById, rpReportHref } from './report-catalogue';
import { ReportAccessDenied, ReportErrorBanner, ReportLoading } from './report-ui';
import { rememberReport } from './reports/recent-reports';

function ReportSwitcher({ current }: { current: string }) {
  const router = useRouter();
  return (
    <Select value={current} onValueChange={(id) => router.push(rpReportHref(id))}>
      <SelectTrigger className="w-full sm:w-60" aria-label="Open another report">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {RP_REPORT_GROUPS.map((group) => (
          <SelectGroup key={group.name}>
            <SelectLabel>{group.name}</SelectLabel>
            {RP_REPORTS.filter((report) => report.group === group.name).map((report) => (
              <SelectItem key={report.id} value={report.id}>{report.title}</SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

export function ReportFrame({
  id,
  loading = false,
  error = false,
  sheets,
  period,
  actions,
  children,
}: {
  /** The report's id in `report-catalogue.ts`; its title and icon come from there. */
  id: string;
  loading?: boolean;
  /** A read was refused or failed. Shown above the report, never as an empty table. */
  error?: boolean;
  /** The Excel workbook, built when the button is pressed: exactly the rows on screen, all pages. */
  sheets?: () => ExcelSheet[];
  /** What the figures cover ("FY 2026-27 · All projects"): printed under the letterhead. */
  period?: string;
  /** Extra header buttons, before Excel and Print. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const { can, isLoading } = useAuthorization();
  // Upcoming and Overdue are sidebar pages as well, open to whoever may see payments: the same rows the
  // register shows them. Opened there, a report has no reports page to go back to.
  const isSidebarPage = !(usePathname() || '').startsWith('/recurring-payments/reports');
  const canSeeReports = can('View', 'Recurring Payments.Reports');
  const { toast } = useToast();
  const [exporting, setExporting] = useState(false);
  const report = rpReportById(id);
  const title = report?.title ?? 'Report';
  // The reports page lists the last few opened first, however they were reached.
  useEffect(() => rememberReport(id), [id]);

  async function exportExcel() {
    if (!sheets) return;
    setExporting(true);
    try {
      await exportWorkbook(`recurring-payments-${id}-${recurringDateOnly(new Date())}.xlsx`, sheets());
    } catch {
      toast({ title: 'The Excel file could not be made', variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  }

  if (loading || isLoading) return <ReportLoading />;
  if (!canSeeReports && !(isSidebarPage && can('View', 'Recurring Payments.Payments'))) return <ReportAccessDenied />;

  return (
    <div className="space-y-4">
      {/* The company letterhead heads the printed report; the screen keeps the page header. */}
      <div className="hidden print:block">
        <CompanyLetterhead className="mb-2" title={title} />
        {period && <p className="mb-4 text-center text-xs">{period}</p>}
      </div>
      <PageHeader
        className="print:hidden"
        icon={report?.icon}
        backHref={isSidebarPage ? undefined : '/recurring-payments/reports'}
        backLabel="Back to reports"
        breadcrumbs={[
          { label: 'Recurring Payments', href: '/recurring-payments' },
          ...(isSidebarPage ? [] : [{ label: 'Reports', href: '/recurring-payments/reports' }, ...(report ? [{ label: report.group }] : [])]),
        ]}
        title={title}
        actions={
          <>
            {canSeeReports && !isSidebarPage && <ReportSwitcher current={id} />}
            {actions}
            {sheets && can('Export', 'Recurring Payments.Reports') && (
              <Button variant="outline" onClick={exportExcel} disabled={exporting}>
                {exporting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />}
                Excel
              </Button>
            )}
            <Button variant="outline" onClick={() => window.print()}>
              <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
              Print
            </Button>
          </>
        }
      />
      {error && <ReportErrorBanner />}
      {children}
    </div>
  );
}
