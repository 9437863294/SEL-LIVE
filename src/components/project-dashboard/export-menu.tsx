'use client';

/** Export of the Project Dashboard: an Excel workbook, or a printed report the print window saves as a PDF. */

import { Download, FileSpreadsheet, Loader2, Printer } from 'lucide-react';
import { useState } from 'react';

import { useAuth } from '@/components/auth/AuthProvider';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useCompanyProfile, useUiText } from '@/hooks/use-company-profile';
import { useToast } from '@/hooks/use-toast';
import { companyFooterHtml, companyLetterheadHtml } from '@/lib/company-profile';
import { openPrintHtml } from '@/lib/open-print-window';
import { SECTION_NAMES, type DashboardSections, type ProjectChoice } from '@/lib/project-dashboard/figures';
import { projectReport, reportName } from '@/lib/project-dashboard/report';
import { printedReport } from '@/lib/project-dashboard/report-print';
import { reportSheets } from '@/lib/project-dashboard/report-sheets';
import { exportWorkbook } from '@/lib/report-excel';

import type { Sections } from './api';

const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
const NOW = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

export function ExportMenu({ sections, project, readAt, busy }: { sections: Sections; project: ProjectChoice; readAt: number | null; busy: boolean }) {
  const { user } = useAuth();
  const { profile } = useCompanyProfile();
  const { toast } = useToast();
  const t = useUiText();
  const [isMaking, setIsMaking] = useState(false);
  const isEmpty = SECTION_NAMES.every((name) => !sections[name].data);

  /** The files carry the time their figures were read, which can be hours before the click. */
  const asOn = () => new Date(readAt ?? Date.now());
  const report = () => projectReport(Object.fromEntries(SECTION_NAMES.flatMap((name) => (sections[name].data ? [[name, sections[name].data]] : []))) as Partial<DashboardSections>, project, TODAY.format(asOn()), SECTION_NAMES.filter((name) => sections[name].error && sections[name].data));
  const failed = (error: unknown) => {
    console.error('Project Dashboard export failed:', error);
    toast({ title: 'The file could not be made', description: 'Please try again.', variant: 'destructive' });
  };

  const excel = async () => {
    setIsMaking(true);
    try {
      const made = report();
      const today = TODAY.format(asOn());
      await exportWorkbook(`${reportName(made.project, today)}.xlsx`, reportSheets(made, { on: today, by: user?.name ?? '' }));
    } catch (error) {
      failed(error);
    } finally {
      setIsMaking(false);
    }
  };

  const print = () => {
    try {
      const made = report();
      const [today, takenOn, by] = [TODAY.format(asOn()), NOW.format(asOn()), user?.name ?? ''];
      // The report has a heading of its own; only a letterhead designed with a place for the title is given one.
      const title = profile.design.letterhead.mode === 'custom' ? { title: 'Project Dashboard', subtitle: made.project } : {};
      const html = printedReport(made, { letterheadHtml: companyLetterheadHtml(profile, title), footerHtml: companyFooterHtml(profile, { documentTitle: 'Project Dashboard', documentSubtitle: made.project }), today, takenOn, by });
      if (!openPrintHtml(html)) toast({ title: 'Nothing opened to print', description: 'Allow pop-ups for this site, then print again.', variant: 'destructive' });
    } catch (error) {
      failed(error);
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* Half the figures would make a wrong file, so it waits for all of them. The icon alone on a phone, so the bar stays on one line. */}
        <Button type="button" variant="outline" disabled={busy || isEmpty || isMaking} aria-label={t('export')} title={t('export')} className="w-10 px-0 sm:w-auto sm:px-4">
          {isMaking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
          <span className="ml-2 hidden sm:inline">{t('export')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={() => void excel()}>
          <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" /> Excel (.xlsx)
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={print}>
          <Printer className="mr-2 h-4 w-4" aria-hidden="true" /> Print / PDF
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
