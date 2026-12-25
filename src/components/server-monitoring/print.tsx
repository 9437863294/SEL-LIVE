'use client';

/** The printed report and the printed incident, on the company's letterhead. "Save as PDF" is a choice of the print window. */

import { useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { Printer } from 'lucide-react';

import { ErrorNotice } from '@/components/application-update-status/ui';
import { LetterheadPage, type LetterheadMeta } from '@/components/shared/company-letterhead';
import { Button } from '@/components/ui/button';
import { moment, span } from '@/lib/server-monitoring/format';
import { LINKS, PRIORITIES, STEPS, type LinkKind } from '@/lib/server-monitoring/ops/incidents';
import type { Report } from '@/lib/server-monitoring/ops/reports';
import type { IncidentView } from '@/lib/server-monitoring/ops/views';

import { useMonitoring } from './api';
import { ReportBody, reportMeta } from './report-body';
import { Waiting } from './screen';

function Sheet({ title, meta, children }: { title: string; meta: LetterheadMeta[]; children: React.ReactNode }) {
  return (
    <div className="keep-light min-h-screen bg-white p-4 text-slate-900 sm:p-8 print:p-0">
      <div className="mx-auto mb-4 flex max-w-5xl justify-end print:hidden">
        <Button size="sm" onClick={() => window.print()}>
          <Printer className="mr-1.5 h-4 w-4" />
          Print or save as PDF
        </Button>
      </div>
      <LetterheadPage title={title} meta={meta} className="mx-auto max-w-5xl print:max-w-none">
        <div className="mt-4">{children}</div>
      </LetterheadPage>
    </div>
  );
}
const Missing = ({ error, reload }: { error: string | null; reload: () => void }) => <div className="p-6">{error ? <ErrorNotice message={error} onRetry={reload} /> : <Waiting />}</div>;

export function ReportPrint() {
  const params = useSearchParams();
  const path = useMemo(() => {
    const query = new URLSearchParams(params.toString());
    query.set('format', 'print');
    return `report-export?${query}`;
  }, [params]);
  const { data, error, reload } = useMonitoring<{ report: Report }>(path);
  if (!data) return <Missing error={error} reload={reload} />;
  return (
    <Sheet title={data.report.title} meta={reportMeta(data.report)}>
      <ReportBody report={data.report} />
    </Sheet>
  );
}

const Part = ({ title, children }: { title: string; children: string }) => (
  <section className="break-inside-avoid">
    <h3 className="mb-1 text-sm font-bold">{title}</h3>
    <p className="whitespace-pre-wrap break-words text-sm">{children || 'Not written yet'}</p>
  </section>
);
export function IncidentPrint() {
  const id = useSearchParams().get('incident') ?? '';
  const { data, error, reload } = useMonitoring<IncidentView>(`incident-export?incident=${encodeURIComponent(id)}`);
  if (!data) return <Missing error={error} reload={reload} />;
  const { incident, now } = data;
  const links = (Object.keys(LINKS) as LinkKind[]).filter((kind) => incident.links[kind]?.length);
  return (
    <Sheet
      title={`Incident INC-${incident.number}`}
      meta={[
        { label: 'Priority', value: PRIORITIES[incident.priority] },
        { label: 'Status', value: STEPS[incident.status] },
        { label: 'Began', value: moment(incident.startedAt) },
        { label: 'Resolved', value: incident.resolvedAt === null ? 'Not yet' : moment(incident.resolvedAt) },
        { label: 'Lasted', value: span(((incident.resolvedAt ?? now) - incident.startedAt) / 60_000) },
        { label: 'Owner', value: incident.owner?.name ?? 'Nobody' },
        { label: 'Team', value: incident.team || 'Not set' },
        { label: 'Service', value: incident.service || 'Not set' },
        { label: 'Module', value: incident.module || 'Not set' },
      ]}
    >
      <div className="flex flex-col gap-5">
        <h2 className="text-base font-bold">{incident.title}</h2>
        <Part title="What happened">{incident.description}</Part>
        <Part title="How it was resolved">{incident.summary}</Part>
        <Part title="Root cause">{incident.rootCause}</Part>
        <Part title="What prevents it next time">{incident.prevention}</Part>
        {links.length ? (
          <section>
            <h3 className="mb-1 text-sm font-bold">Linked with it</h3>
            <ul className="text-xs">
              {links.flatMap((kind) => incident.links[kind].map((value) => <li key={`${kind}${value}`} className="break-all">{LINKS[kind]}: {value}</li>))}
            </ul>
          </section>
        ) : null}
        <section>
          <h3 className="mb-1 text-sm font-bold">Timeline</h3>
          <table className="w-full border-collapse text-xs">
            <tbody>
              {incident.timeline.map((entry) => (
                <tr key={entry.id} className="break-inside-avoid align-top">
                  <td className="w-40 border-b border-slate-200 py-1 pr-3 text-slate-600">{moment(entry.at)}</td>
                  <td className="whitespace-pre-wrap break-words border-b border-slate-200 py-1 pr-3">{entry.text}</td>
                  <td className="w-36 border-b border-slate-200 py-1 text-slate-600">{entry.by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </Sheet>
  );
}
