'use client';

/** Server Monitoring › Security & Audit: what changed in Google Cloud, who was turned away, and what was looked into. */

import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';

import { EmptyState, ErrorNotice, FactGrid } from '@/components/application-update-status/ui';
import { DataList, type ListColumn } from '@/components/shared/data-list';
import { FormDialog } from '@/components/shared/form-dialog';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { count, moment, percent } from '@/lib/server-monitoring/format';
import { REVIEWS, SECURITY_KINDS, type Review, type SecurityEvent, type SecuritySeverity } from '@/lib/server-monitoring/ops/security';
import type { SecurityView } from '@/lib/server-monitoring/ops/views';

import { Address, Block, Field, Identities, LINK, ListView, Nowrap, Pick } from './app-parts';
import { monitoringPut, useMonitoring, useMonitoringRights, useViewState } from './api';
import { TrendChart } from './charts';
import { Figure, FigureStrip } from './figures';
import { MonitoringHeader, Notice, PeriodControls, Waiting } from './screen';

const SEVERITY: Record<SecuritySeverity, { label: string; tone: StatusTone }> = { critical: { label: 'Critical', tone: 'danger' }, warning: { label: 'Warning', tone: 'warning' }, info: { label: 'Information', tone: 'info' } };
const REVIEW: Record<Review, StatusTone> = { open: 'warning', reviewed: 'success', dismissed: 'neutral' };
const options = (names: Record<string, string>) => Object.entries(names).map(([value, label]) => ({ value, label }));

function ReviewDialog({ event, onClose, onSaved }: { event: SecurityEvent; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [review, setReview] = useState<Review>(event.review);
  const [note, setNote] = useState(event.note);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await monitoringPut('security', { id: event.id, review, note });
      toast({ title: 'Saved' });
      onSaved();
    } catch (error) {
      toast({ title: 'Could not save', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
      setBusy(false);
    }
  };
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={event.action} submitting={busy} submitDisabled={review === event.review && note === event.note} onSubmit={(submitted) => { submitted.preventDefault(); void save(); }}>
      <div className="flex flex-col gap-4">
        <FactGrid facts={[['What', SECURITY_KINDS[event.kind]], ['When', moment(event.at)], ['Where', event.source], ['Service', event.service || 'Not known'], ['On', <Address key="on">{event.resource || 'Not known'}</Address>], ...(event.source === 'Google Cloud' ? [['Name in Google Cloud', <Address key="name">{event.action}</Address>] as [string, React.ReactNode]] : []), ...(event.actor ? [['Who', <Address key="who">{event.actor}</Address>] as [string, React.ReactNode]] : []), ...(event.reviewedBy ? [['Looked into by', event.reviewedBy] as [string, string], ['Looked into on', moment(event.reviewedAt)] as [string, string]] : [])]} />
        <Field label="Status" id="sm-review">
          <Pick id="sm-review" label="Status" value={review} onChange={(value) => setReview(value as Review)} options={options(REVIEWS)} className="sm:w-full" />
        </Field>
        <Field label="Note" id="sm-review-note">
          <Textarea id="sm-review-note" rows={3} maxLength={500} value={note} onChange={(typed) => setNote(typed.target.value)} />
        </Field>
      </div>
    </FormDialog>
  );
}

const DENIED: Array<ListColumn<SecurityView['denied'][number] & { id: string }>> = [
  { header: 'Address', mobile: 'title', cell: (row) => <Address>{row.route}</Address> },
  { header: 'Method', cell: (row) => row.method },
  { header: 'Module', cell: (row) => row.module },
  { header: 'Turned away', align: 'right', mobile: 'aside', cell: (row) => count(row.n) },
  { header: 'Of its requests', align: 'right', cell: (row) => percent(row.share, 1) },
];

function Content({ data, reload }: { data: SecurityView; reload: () => void }) {
  const view = useViewState();
  const [opened, setOpened] = useState<SecurityEvent | null>(null);
  const [severity, kind, review, source] = ['severity', 'kind', 'review', 'source'].map((name) => view.param(name));
  const rows = data.rows.filter((row) => (!severity || row.severity === severity) && (!kind || row.kind === kind) && (!review || row.review === review) && (!source || row.source === source));
  const waiting = data.rows.filter((row) => row.review === 'open' && row.severity !== 'info').length;
  const critical = data.rows.filter((row) => row.severity === 'critical').length;
  const columns: Array<ListColumn<SecurityEvent>> = [
    { header: 'Event', mobile: 'title', cell: (row) => <button type="button" className={`text-left ${LINK}`} title={row.action} onClick={() => setOpened(row)}>{row.source === 'Google Cloud' ? row.action.split('.').at(-1) : row.action}</button> },
    { header: 'Severity', mobile: 'aside', cell: (row) => <StatusBadge tone={SEVERITY[row.severity].tone}>{SEVERITY[row.severity].label}</StatusBadge> },
    { header: 'Kind', cell: (row) => SECURITY_KINDS[row.kind] },
    { header: 'When', cell: (row) => <Nowrap>{moment(row.at)}</Nowrap> },
    { header: 'Source', cell: (row) => <Nowrap>{row.source}</Nowrap> },
    { header: 'Service', className: 'hidden 2xl:table-cell', cell: (row) => row.service || 'Not known' },
    { header: 'On', cell: (row) => <span className="line-clamp-2 whitespace-normal break-all lg:min-w-[11rem]" title={row.resource}>{row.resource.split('/').slice(-2).join('/') || 'Not known'}</span> },
    ...(data.sensitive ? [{ header: 'Who', cell: (row: SecurityEvent) => <Address>{row.actor || 'Not known'}</Address> }] : []),
    { header: 'Status', cell: (row) => <StatusBadge tone={REVIEW[row.review]}>{REVIEWS[row.review]}</StatusBadge> },
  ];
  return (
    <>
      {data.error ? <Notice tone="amber">Google Cloud’s audit log could not be read{data.at ? ` since ${moment(data.at)}` : ''}: {data.error}</Notice> : data.at === null ? <Notice tone="blue">Google Cloud’s audit log has not been read yet. It is read with the hourly collection.</Notice> : null}
      {data.more ? <Notice tone="amber">More events than can be shown at once. Choose a shorter period for the older ones.</Notice> : null}
      <FigureStrip label="Security" columns={5}>
        <Figure label="Critical events" value={data.at === null && !data.rows.length ? 'No data' : count(critical)} tone={critical ? 'critical' : 'plain'} says="Look first" />
        <Figure label="To be reviewed" value={data.at === null && !data.rows.length ? 'No data' : count(waiting)} info="Critical events and warnings nobody has looked into." />
        <Figure label="Requests turned away" value={data.points.some((point) => point.measured) ? count(data.points.reduce((sum, point) => sum + point.denied, 0)) : 'No data'} info="Answered with 401 or 403 by the app: no sign-in, one that ran out, or a missing permission." />
        <Figure label="Failed sign-ins" value={count(data.failedSignIns)} info="Counted by the sign-in page. A count, without names. Attacks that do not use the page are not in it." />
        <Figure label="Jobs without the secret" value={data.points.some((point) => point.measured) ? count(data.turnedAway) : 'No data'} info="Calls to the addresses of scheduled jobs that were turned away." />
      </FigureStrip>
      <TrendChart<SecurityView['points'][number]> title="Requests turned away" range={data.range} rows={data.points} format={count} series={[{ label: 'Turned away', colour: 's4', value: (point) => (point.measured ? point.denied : null) }]} />
      <Block title="Events" info="Changes to permissions, service accounts and settings from Google Cloud’s audit log, and from SEL Live the exports, looks at names and changes made in this module. Everything else people do in SEL Live is in Application Update Status.">
        <ListView
          rows={rows}
          columns={columns}
          textOf={(row) => `${row.action} ${row.service} ${row.resource} ${row.actor}`}
          search="Search events"
          activeCount={[severity, kind, review, source].filter(Boolean).length}
          onClear={() => view.change({ severity: null, kind: null, review: null, source: null })}
          filters={
            <>
              <Pick label="Severity" all="Any severity" value={severity} onChange={(value) => view.change({ severity: value })} options={(['critical', 'warning', 'info'] as const).map((value) => ({ value, label: SEVERITY[value].label }))} />
              <Pick label="Kind" all="Any kind" value={kind} onChange={(value) => view.change({ kind: value })} options={options(SECURITY_KINDS)} />
              <Pick label="Source" all="Any source" value={source} onChange={(value) => view.change({ source: value })} options={['Google Cloud', 'SEL Live'].map((value) => ({ value, label: value }))} />
              <Pick label="Status" all="Any status" value={review} onChange={(value) => view.change({ review: value })} options={options(REVIEWS)} />
            </>
          }
          empty="No event in this period"
        />
      </Block>
      <Block title="Where requests were turned away" info="The 50 with the most. An address with far more than the others can be a page asking for what its visitors may not see, or somebody trying doors.">
        <DataList rows={data.denied.map((row) => ({ ...row, id: `${row.method} ${row.route}` }))} columns={DENIED} dense empty={<EmptyState title={data.points.some((point) => point.measured) ? 'Nobody was turned away' : 'No data in this period'} />} />
      </Block>
      {opened ? <ReviewDialog event={opened} onClose={() => setOpened(null)} onSaved={() => { setOpened(null); reload(); }} /> : null}
    </>
  );
}

export default function SecurityScreen() {
  const view = useViewState();
  const { rights } = useMonitoringRights();
  const [reveal, setReveal] = useState(false);
  const { data, error, loading, reload } = useMonitoring<SecurityView>(`security?${view.query}${reveal ? '&reveal=1' : ''}`, view.auto && !reveal ? 120 : null);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <MonitoringHeader title="Security & Audit" icon={ShieldCheck} crumbs={[{ label: 'Security & Audit' }]} actions={<PeriodControls view={view} meta={null} loading={loading} reload={reload} pickService={false} more={rights.sensitive ? <Identities on={reveal} onChange={setReveal} what="Show who did it" /> : null} />} />
      {error ? <ErrorNotice message={error} onRetry={reload} /> : null}
      {data ? <Content data={data} reload={reload} /> : error ? null : <Waiting />}
    </div>
  );
}
