'use client';

/** Server Monitoring › Reports: chosen, read here, and taken away as PDF, Excel or CSV. */

import { useState } from 'react';
import Link from 'next/link';
import { Download, FileSpreadsheet, FileText, Loader2, Printer } from 'lucide-react';

import { ErrorNotice } from '@/components/application-update-status/ui';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { REPORT_TYPES, isReportType, type Report } from '@/lib/server-monitoring/ops/reports';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';
import type { RangePreset } from '@/lib/server-monitoring/time';

import { Pick } from './app-parts';
import { monitoringGet, useMonitoring, useMonitoringRights, useViewState } from './api';
import { csvLine, download } from './download';
import { ReportBody, reportMeta } from './report-body';
import { MonitoringHeader, PeriodControls, Waiting } from './screen';

const ROOT = `${MONITORING_ROOT}/reports`;
const AUDIENCES = [
  { value: 'management', label: 'For management' },
  { value: 'technical', label: 'Technical' },
];

function csvOf(report: Report): string {
  const lines: string[] = [csvLine([report.title]), ...reportMeta(report).map(({ label, value }) => csvLine([label, value])), ''];
  for (const line of report.summary) lines.push(csvLine([line]));
  for (const section of report.sections) {
    lines.push('', csvLine([section.title]), ...section.text.map((line) => csvLine([line])), ...section.figures.map((figure) => csvLine([figure.label, figure.value, figure.note ?? ''])));
    for (const table of section.tables) lines.push('', csvLine([table.title]), csvLine(table.columns.map((column) => column.label)), ...table.rows.map((row) => csvLine(row.map((cell) => cell ?? 'No data'))));
  }
  if (report.missing.length) lines.push('', csvLine(['Not in this report', report.missing.join('; ')]));
  lines.push('', csvLine(['Sources', report.sources.join(', ')]));
  // The mark lets Excel read it as UTF-8.
  return `\uFEFF${lines.join('\r\n')}`;
}

export default function ReportsScreen() {
  const view = useViewState();
  const { rights } = useMonitoringRights();
  const { toast } = useToast();
  const [busy, setBusy] = useState<'excel' | 'csv' | null>(null);
  const asked = view.param('type');
  const type = isReportType(asked) ? asked : 'daily-health';
  const audience = view.param('audience') === 'technical' ? 'technical' : 'management';
  // Until a period is chosen, the one the report is usually made for.
  const own = view.param('range') !== '';
  const usual: RangePreset = REPORT_TYPES[type].usual;
  const shown = own ? view : { ...view, range: usual, query: new URLSearchParams({ range: usual, ...(view.service ? { service: view.service } : {}) }).toString() };
  const query = `type=${type}&audience=${audience}&${shown.query}`;
  const { data, error, loading, reload } = useMonitoring<Report>(`report?${query}`);
  const take = async (format: 'excel' | 'csv') => {
    setBusy(format);
    try {
      const { report, workbook } = await monitoringGet<{ report: Report; workbook?: string }>(`report-export?${query}&format=${format}`);
      const name = `${report.title} ${report.period}`.replace(/[\\/:*?"<>|]+/g, '-');
      if (format === 'csv') download(`${name}.csv`, 'text/csv;charset=utf-8', csvOf(report));
      else download(`${name}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', Uint8Array.from(atob(workbook ?? ''), (sign) => sign.charCodeAt(0)));
    } catch (failure) {
      toast({ title: 'Export failed', description: failure instanceof Error ? failure.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };
  const icon = (format: 'excel' | 'csv', Icon: typeof Download) => (busy === format ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Icon className="mr-1.5 h-4 w-4" />);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <MonitoringHeader title="Reports" icon={FileText} crumbs={[{ label: 'Reports' }]} actions={<PeriodControls view={shown} meta={null} loading={loading} reload={reload} pickService={false} refreshes={false} />} />
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Pick label="Report" value={type} onChange={(value) => view.change({ type: value, range: null, from: null, to: null })} options={Object.entries(REPORT_TYPES).map(([value, { title }]) => ({ value, label: title }))} className="w-full sm:w-[17rem]" />
        <Pick label="Written for" value={audience} onChange={(value) => view.change({ audience: value })} options={AUDIENCES} className="w-full sm:w-[12rem]" />
        {rights.reportsExport ? (
          <div className="flex min-w-0 flex-wrap gap-2 sm:ml-auto">
            <Button asChild size="sm" variant="outline" className="h-9">
              <Link href={`${ROOT}/print?${query}`} target="_blank" rel="noopener">
                <Printer className="mr-1.5 h-4 w-4" />
                Print or PDF
              </Link>
            </Button>
            <Button size="sm" variant="outline" className="h-9" disabled={busy !== null || !data} onClick={() => void take('excel')}>
              {icon('excel', FileSpreadsheet)}
              Excel
            </Button>
            <Button size="sm" variant="outline" className="h-9" disabled={busy !== null || !data} onClick={() => void take('csv')}>
              {icon('csv', Download)}
              CSV
            </Button>
          </div>
        ) : null}
      </div>
      {error ? <ErrorNotice message={error} onRetry={reload} /> : null}
      {data && !loading ? (
        <article className="keep-light min-w-0 rounded-xl border bg-white p-4 text-slate-900 shadow-sm sm:p-6">
          <h2 className="text-lg font-bold">{data.title}</h2>
          <dl className="mb-5 mt-1 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600">
            {reportMeta(data).map(({ label, value }) => (
              <div key={label} className="flex gap-1">
                <dt className="font-semibold">{label}:</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <ReportBody report={data} />
        </article>
      ) : error && !loading ? null : (
        <Waiting />
      )}
    </div>
  );
}
