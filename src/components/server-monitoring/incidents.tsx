'use client';

/** Server Monitoring › Incidents: from the first sign to the lesson learnt. An alert that clears does not close one. */

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Link2, Loader2, Pencil, Plus, Printer, Siren, Unlink, UserPlus } from 'lucide-react';

import { EmptyState, FactGrid, SectionTitle } from '@/components/application-update-status/ui';
import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { FormDialog } from '@/components/shared/form-dialog';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { count, moment, span } from '@/lib/server-monitoring/format';
import { LINKS, PRIORITIES, STEPS, type Incident, type IncidentStatus, type LinkKind, type Priority } from '@/lib/server-monitoring/ops/incidents';
import type { IncidentRow, IncidentView, IncidentsView } from '@/lib/server-monitoring/ops/views';
import { MONITORING_ROOT, rightForPath } from '@/lib/server-monitoring/permissions';
import { parseIst, toIstInput } from '@/lib/server-monitoring/time';
import { cn } from '@/lib/utils';

import { Address, Block, Field, LINK, ListView, Nowrap, Pick } from './app-parts';
import { monitoringPut, useMonitoringRights, useViewState } from './api';
import { Figure, FigureStrip } from './figures';
import { PersonDialog } from './people';
import { PlainScreen } from './plain';

const ROOT = `${MONITORING_ROOT}/incidents`;
export const PRIORITY_TONE: Record<Priority, StatusTone> = { p1: 'danger', p2: 'warning', p3: 'info', p4: 'neutral' };
export const STEP_TONE: Record<IncidentStatus, StatusTone> = { new: 'danger', investigating: 'warning', identified: 'warning', fixing: 'info', monitoring: 'info', resolved: 'success' };
const options = (names: Record<string, string>) => Object.entries(names).map(([value, label]) => ({ value, label }));
const failed = (error: unknown) => ({ title: 'Could not save', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' as const });

/** What an incident is about: for a new one, and to correct one. */
function IncidentDialog({ incident, first, link, onClose, onSaved }: { incident?: Incident; first?: { title: string; module: string; startedAt: number | null }; link?: { kind: LinkKind; value: string }; onClose: () => void; onSaved: (incident: Incident) => void }) {
  const { toast } = useToast();
  const [now] = useState(() => Date.now());
  const [draft, setDraft] = useState({
    title: incident?.title ?? first?.title ?? '',
    description: incident?.description ?? '',
    priority: incident?.priority ?? ('p3' as Priority),
    service: incident?.service ?? '',
    module: incident?.module ?? first?.module ?? '',
    team: incident?.team ?? '',
    started: toIstInput(incident?.startedAt ?? first?.startedAt ?? now),
  });
  const [busy, setBusy] = useState(false);
  const set = (next: Partial<typeof draft>) => setDraft((held) => ({ ...held, ...next }));
  const save = async () => {
    setBusy(true);
    try {
      const { started, ...rest } = draft;
      const startedAt = parseIst(started);
      // The field shows whole minutes: an untouched start keeps its seconds.
      const changed = startedAt !== null && (!incident || started !== toIstInput(incident.startedAt));
      const { incident: saved } = await monitoringPut<{ incident: Incident }>('incident', { ...rest, ...(changed ? { startedAt } : {}), ...(incident ? { id: incident.id } : link ? { link } : {}) });
      toast({ title: incident ? 'Saved' : `INC-${saved.number} opened` });
      onSaved(saved);
    } catch (error) {
      toast(failed(error));
      setBusy(false);
    }
  };
  return (
    <FormDialog open size="lg" onOpenChange={(open) => !open && onClose()} title={incident ? 'Edit the incident' : 'Open an incident'} submitLabel={incident ? 'Save' : 'Open'} submitting={busy} submitDisabled={!draft.title.trim() || parseIst(draft.started) === null} onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field id="sm-i-title" label="Title"><Input id="sm-i-title" maxLength={150} value={draft.title} onChange={(event) => set({ title: event.target.value })} /></Field>
        </div>
        <div className="sm:col-span-2">
          <Field id="sm-i-what" label="What happened"><Textarea id="sm-i-what" rows={3} maxLength={2000} value={draft.description} onChange={(event) => set({ description: event.target.value })} /></Field>
        </div>
        <Field id="sm-i-priority" label="Priority"><Pick id="sm-i-priority" label="Priority" className="sm:w-full" value={draft.priority} onChange={(value) => set({ priority: value as Priority })} options={options(PRIORITIES)} /></Field>
        <Field id="sm-i-start" label="Began (India time)"><Input id="sm-i-start" type="datetime-local" className="h-9" value={draft.started} onChange={(event) => set({ started: event.target.value })} /></Field>
        <Field id="sm-i-service" label="Service"><Input id="sm-i-service" className="h-9" maxLength={63} value={draft.service} onChange={(event) => set({ service: event.target.value })} /></Field>
        <Field id="sm-i-module" label="Module"><Input id="sm-i-module" className="h-9" maxLength={60} value={draft.module} onChange={(event) => set({ module: event.target.value })} /></Field>
        <Field id="sm-i-team" label="Team"><Input id="sm-i-team" className="h-9" maxLength={80} value={draft.team} onChange={(event) => set({ team: event.target.value })} /></Field>
        {link ? <p className="self-end text-xs text-muted-foreground">Linked with it: one of the {LINKS[link.kind].toLowerCase()}.</p> : null}
      </div>
    </FormDialog>
  );
}

function List({ data }: { data: IncidentsView }) {
  const view = useViewState();
  const status = view.param('status') || 'active';
  const priority = view.param('priority');
  const href = (id: string) => view.href(ROOT, { incident: id });
  const active = data.rows.filter((row) => row.status !== 'resolved');
  const urgent = active.filter((row) => row.priority === 'p1').length;
  const rows = data.rows.filter((row) => (status === 'all' || (status === 'active' ? row.status !== 'resolved' : row.status === status)) && (!priority || row.priority === priority));
  const columns: Array<ListColumn<IncidentRow>> = [
    { header: 'Number', mobile: 'omit', cell: (row) => <CellLink href={href(row.id)} className={LINK}><Nowrap>INC-{row.number}</Nowrap></CellLink> },
    { header: 'Title', mobile: 'title', cell: (row) => <span className="line-clamp-2 whitespace-normal font-medium">{row.title}</span> },
    { header: 'Priority', mobile: 'aside', cell: (row) => <StatusBadge tone={PRIORITY_TONE[row.priority]}>{PRIORITIES[row.priority]}</StatusBadge> },
    { header: 'Status', cell: (row) => <StatusBadge tone={STEP_TONE[row.status]}>{STEPS[row.status]}</StatusBadge> },
    { header: 'Service', cell: (row) => row.service || 'Not set' },
    { header: 'Module', className: 'hidden 2xl:table-cell', cell: (row) => row.module || 'Not set' },
    { header: 'Owner', cell: (row) => row.owner ?? 'Nobody' },
    { header: 'Began', cell: (row) => <Nowrap>{moment(row.startedAt)}</Nowrap> },
    { header: 'Lasted', align: 'right', cell: (row) => <Nowrap>{span(((row.resolvedAt ?? data.now) - row.startedAt) / 60_000)}</Nowrap> },
  ];
  return (
    <>
      <FigureStrip label="Incidents" columns={4}>
        <Figure label="Going on" value={count(active.length)} />
        <Figure label="P1 Critical" value={count(urgent)} tone={urgent ? 'critical' : 'plain'} says="Look first" />
        <Figure label="Without an owner" value={count(active.filter((row) => !row.owner).length)} />
        <Figure label="Mean time to resolve" value={span(data.resolve)} info="From the beginning to the resolution, of the incidents resolved in the last 90 days." />
      </FigureStrip>
      <Block title="Incidents" info="The newest 500.">
        <ListView
          rows={rows}
          columns={columns}
          textOf={(row) => `INC-${row.number} ${row.title} ${row.service} ${row.module} ${row.team} ${row.owner ?? ''}`}
          search="Search incidents"
          activeCount={[status === 'active' ? '' : status, priority].filter(Boolean).length}
          onClear={() => view.change({ status: null, priority: null })}
          filters={
            <>
              <Pick label="Status" value={status} onChange={(value) => view.change({ status: value === 'active' ? null : value })} options={[{ value: 'active', label: 'Going on' }, ...options(STEPS), { value: 'all', label: 'All incidents' }]} />
              <Pick label="Priority" all="Any priority" value={priority} onChange={(value) => view.change({ priority: value })} options={options(PRIORITIES)} />
            </>
          }
          empty={data.rows.length ? 'No incident is going on' : 'No incident yet'}
          cardHref={(row) => href(row.id)}
        />
      </Block>
    </>
  );
}

const TO_LINK: Record<LinkKind, (value: string) => string> = {
  alerts: (value) => `${MONITORING_ROOT}/alerts?alert=${encodeURIComponent(value)}`,
  errors: (value) => `${MONITORING_ROOT}/errors?error=${encodeURIComponent(value)}`,
  traces: (value) => `${MONITORING_ROOT}/traces?trace=${encodeURIComponent(value)}`,
  deployments: (value) => `${MONITORING_ROOT}/deployments?deployment=${encodeURIComponent(value)}`,
  logs: (value) => `${MONITORING_ROOT}/logs?${value.replace(/^\?/, '')}`,
};
const LINK_HELP: Record<LinkKind, string> = { alerts: 'The ID after “alert=” in the address of the alert.', errors: 'The ID after “error=” in the address of the error.', traces: 'The trace ID: 32 letters and digits.', deployments: 'The name of the version.', logs: 'What stands after the question mark in the address of a log search.' };

function LinkDialog({ busy, onClose, onAdd }: { busy: boolean; onClose: () => void; onAdd: (link: { kind: LinkKind; value: string }) => void }) {
  const [kind, setKind] = useState<LinkKind>('errors');
  const [value, setValue] = useState('');
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title="Link something" submitLabel="Link" submitting={busy} submitDisabled={!value.trim()} onSubmit={(event) => { event.preventDefault(); onAdd({ kind, value: value.trim() }); }}>
      <div className="flex flex-col gap-4">
        <Field id="sm-l-kind" label="Kind"><Pick id="sm-l-kind" label="Kind" className="sm:w-full" value={kind} onChange={(next) => setKind(next as LinkKind)} options={options(LINKS)} /></Field>
        <Field id="sm-l-value" label="ID"><Input id="sm-l-value" maxLength={1000} value={value} onChange={(event) => setValue(event.target.value)} /></Field>
        <p className="text-xs text-muted-foreground">{LINK_HELP[kind]}</p>
      </div>
    </FormDialog>
  );
}

/** What was done and learnt: written while it goes on, and needed to resolve it. */
function Lesson({ incident, canManage, busy, save }: { incident: Incident; canManage: boolean; busy: boolean; save: (change: Record<string, unknown>, done: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState({ summary: incident.summary, rootCause: incident.rootCause, prevention: incident.prevention });
  const dirty = draft.summary !== incident.summary || draft.rootCause !== incident.rootCause || draft.prevention !== incident.prevention;
  const field = (key: keyof typeof draft, label: string) => (
    <Field id={`sm-i-${key}`} label={label}>
      {canManage ? <Textarea id={`sm-i-${key}`} rows={4} maxLength={2000} value={draft[key]} disabled={busy} onChange={(event) => setDraft((held) => ({ ...held, [key]: event.target.value }))} /> : <p id={`sm-i-${key}`} className="whitespace-pre-wrap break-words text-sm">{incident[key] || 'Not written yet'}</p>}
    </Field>
  );
  return (
    <Block title="Resolution" info="How it was resolved is needed before the incident can be marked as resolved. The cause and what prevents it next time may follow.">
      <div className="grid grid-cols-1 gap-4 rounded-xl border bg-card p-4 lg:grid-cols-3">
        {field('summary', 'How it was resolved')}
        {field('rootCause', 'Root cause')}
        {field('prevention', 'What prevents it next time')}
        {canManage ? (
          <Button size="sm" className="justify-self-start" disabled={!dirty || busy} onClick={() => void save(draft, 'Saved')}>
            Save
          </Button>
        ) : null}
      </div>
    </Block>
  );
}

function Detail({ data, reload }: { data: IncidentView; reload: () => void }) {
  const { rights } = useMonitoringRights();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [open, setOpen] = useState<'edit' | 'owner' | 'link' | null>(null);
  const { incident, now } = data;
  const canManage = rights.incidentsManage;
  const resolved = incident.status === 'resolved';
  const save = async (change: Record<string, unknown>, done: string): Promise<boolean> => {
    setBusy(true);
    try {
      await monitoringPut('incident', { id: incident.id, ...change });
      toast({ title: done });
      setOpen(null);
      reload();
      return true;
    } catch (error) {
      toast(failed(error));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const links = (Object.keys(LINKS) as LinkKind[]).flatMap((kind) => (incident.links[kind] ?? []).map((value) => ({ id: `${kind}~${value}`, kind, value })));
  return (
    <>
      <Card className="min-w-0">
        <CardContent className="flex flex-col gap-4 p-4 sm:p-5">
          <SectionTitle actions={<StatusBadge tone={PRIORITY_TONE[incident.priority]}>{PRIORITIES[incident.priority]}</StatusBadge>}>{incident.title}</SectionTitle>
          {incident.description ? <p className="whitespace-pre-wrap break-words text-sm text-foreground">{incident.description}</p> : null}
          <ol className="flex flex-wrap gap-2" aria-label="Steps">
            {(Object.keys(STEPS) as IncidentStatus[]).map((step) => {
              const here = step === incident.status;
              const look = cn('rounded-full border px-3 py-1 text-xs font-semibold', here ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-foreground');
              return (
                <li key={step}>
                  {here || !canManage ? (
                    <span className={cn(look, 'inline-block', !here && 'text-muted-foreground')} aria-current={here ? 'step' : undefined}>
                      {STEPS[step]}
                    </span>
                  ) : (
                    <button type="button" disabled={busy} className={cn(look, 'hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50')} onClick={() => void save({ status: step }, resolved ? 'Opened again' : `Now: ${STEPS[step]}`)}>
                      {STEPS[step]}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
          <FactGrid
            facts={[
              ['Owner', incident.owner?.name ?? 'Nobody'],
              ['Team', incident.team || 'Not set'],
              ['Service', incident.service || 'Not set'],
              ['Module', incident.module || 'Not set'],
              ['Began', moment(incident.startedAt)],
              [resolved ? 'Lasted' : 'Has lasted', span(((incident.resolvedAt ?? now) - incident.startedAt) / 60_000)],
              ['Resolved', incident.resolvedAt === null ? 'Not yet' : moment(incident.resolvedAt)],
              ['Opened by', incident.createdBy],
              ['Opened again', incident.reopened ? `${count(incident.reopened)} ${incident.reopened === 1 ? 'time' : 'times'}` : 'Never'],
            ]}
          />
          <div className="flex flex-wrap gap-2">
            {canManage ? (
              <>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setOpen('edit')}>
                  <Pencil className="mr-1.5 h-4 w-4" />
                  Edit
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setOpen('owner')}>
                  <UserPlus className="mr-1.5 h-4 w-4" />
                  {incident.owner ? 'Give to someone else' : 'Give to someone'}
                </Button>
              </>
            ) : null}
            <Button asChild size="sm" variant="outline">
              <Link href={`${ROOT}/print?incident=${encodeURIComponent(incident.id)}`} target="_blank" rel="noopener">
                <Printer className="mr-1.5 h-4 w-4" />
                Print or save as PDF
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
      <Lesson key={`${incident.summary}|${incident.rootCause}|${incident.prevention}`} incident={incident} canManage={canManage} busy={busy} save={save} />
      <Block
        title="Linked with it"
        actions={
          canManage ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setOpen('link')}>
              <Link2 className="mr-1.5 h-4 w-4" />
              Link something
            </Button>
          ) : null
        }
      >
        <DataList
          rows={links}
          columns={[
            { header: 'Kind', cell: (row) => LINKS[row.kind] },
            { header: 'ID', mobile: 'title', cell: (row) => { const to = TO_LINK[row.kind](row.value); const right = rightForPath(to.split('?')[0]); return right && rights[right] ? <Link className={LINK} href={to}><Address>{row.value}</Address></Link> : <Address>{row.value}</Address>; } },
            ...(canManage ? [{ header: 'Remove', align: 'right' as const, mobile: 'aside' as const, cell: (row: (typeof links)[number]) => <Button size="icon" variant="ghost" className="h-8 w-8" disabled={busy} aria-label={`Remove the link to ${row.value}`} onClick={() => void save({ unlink: { kind: row.kind, value: row.value } }, 'Link removed')}><Unlink className="h-4 w-4" /></Button> }] : []),
          ]}
          dense
          empty={<EmptyState title="Nothing is linked" />}
        />
      </Block>
      <Block title="Timeline">
        {canManage ? (
          <form
            className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end"
            onSubmit={(event) => {
              event.preventDefault();
              void save({ note }, 'Note added').then((saved) => saved && setNote(''));
            }}
          >
            <Textarea aria-label="Note" placeholder="Write a note" rows={2} maxLength={2000} value={note} disabled={busy} onChange={(event) => setNote(event.target.value)} />
            <Button type="submit" size="sm" disabled={busy || !note.trim()} className="self-start sm:self-end">
              {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              Add note
            </Button>
          </form>
        ) : null}
        <Timeline incident={incident} />
      </Block>
      {open === 'edit' ? <IncidentDialog incident={incident} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} /> : null}
      {open === 'owner' ? <PersonDialog title="Give the incident to" open busy={busy} onOpenChange={() => setOpen(null)} onPick={({ id }) => void save({ owner: id }, 'Given')} /> : null}
      {open === 'link' ? <LinkDialog busy={busy} onClose={() => setOpen(null)} onAdd={(link) => void save({ link }, 'Linked')} /> : null}
    </>
  );
}

export function Timeline({ incident, oldestFirst = false }: { incident: Incident; oldestFirst?: boolean }): ReactNode {
  const entries = oldestFirst ? incident.timeline : [...incident.timeline].reverse();
  return (
    <ol className="flex flex-col divide-y rounded-xl border bg-card">
      {entries.map((entry) => (
        <li key={entry.id} className="flex min-w-0 flex-col gap-0.5 px-4 py-2.5 sm:flex-row sm:gap-4">
          <span className="shrink-0 text-xs text-muted-foreground sm:w-44 sm:pt-0.5">{moment(entry.at)}</span>
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-sm">{entry.text}</span>
          <span className="shrink-0 text-xs text-muted-foreground sm:pt-0.5">{entry.by}</span>
        </li>
      ))}
    </ol>
  );
}

export default function IncidentsScreen() {
  const view = useViewState();
  const { rights } = useMonitoringRights();
  const id = view.param('incident');
  if (id) {
    return (
      <PlainScreen<IncidentView> key={id} path={`incident?incident=${encodeURIComponent(id)}`} title={(data) => (data ? `INC-${data.incident.number}` : 'Incident')} icon={Siren} crumbs={[{ label: 'Incidents', href: view.without('incident') }]} backFallback={view.without('incident')}>
        {(data, reload) => <Detail data={data} reload={reload} />}
      </PlainScreen>
    );
  }
  const [kind, value, started] = [view.param('kind'), view.param('value'), Number(view.param('started'))];
  const link = Object.hasOwn(LINKS, kind) && value ? { kind: kind as LinkKind, value } : undefined;
  const none = { new: null, title: null, kind: null, value: null, started: null, module: null };
  return (
    <>
      <PlainScreen<IncidentsView>
        key="list"
        path="incidents"
        title="Incidents"
        icon={Siren}
        crumbs={[{ label: 'Incidents' }]}
        actions={
          rights.incidentsManage ? (
            <Button size="sm" className="h-9" onClick={() => view.change({ new: '1' })}>
              <Plus className="mr-1.5 h-4 w-4" />
              Open an incident
            </Button>
          ) : null
        }
      >
        {(data) => <List data={data} />}
      </PlainScreen>
      {view.param('new') && rights.incidentsManage ? <IncidentDialog first={{ title: view.param('title'), module: view.param('module'), startedAt: started || null }} link={link} onClose={() => view.change(none)} onSaved={(incident) => view.change({ ...none, incident: incident.id })} /> : null}
    </>
  );
}
