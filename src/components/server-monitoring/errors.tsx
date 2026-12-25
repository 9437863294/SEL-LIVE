'use client';

/** Server Monitoring › Errors: what went wrong, the same fault as one line, and who looks after it. */

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { Bug, Loader2, Search, UserPlus } from 'lucide-react';

import { EmptyState, ErrorNotice, FactGrid, SectionTitle } from '@/components/application-update-status/ui';
import { ClampedText } from '@/components/shared/clamped-text';
import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { FormDialog } from '@/components/shared/form-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { ERROR_SOURCES, ERROR_STATUSES, SEVERITIES, type ErrorStatus } from '@/lib/server-monitoring/app/errors';
import type { ErrorDetail, ErrorSummary, ErrorsView } from '@/lib/server-monitoring/app/views';
import { count, moment } from '@/lib/server-monitoring/format';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';
import type { RevisionInfo } from '@/lib/server-monitoring/types';

import { Address, ERROR_TONE, LINK, ListView, Pick, SEVERITY_TONE, named, useErrorHref } from './app-parts';
import { around, monitoringGet, monitoringPut, useMonitoringRights, useViewState } from './api';
import { StackedChart } from './charts';
import { Figure, FigureStrip } from './figures';
import { MonitoringScreen, Notice } from './screen';

const NOTE_MAX = 1000;
const RANK = { critical: 3, error: 2, warning: 1 };

function List({ data }: { data: ErrorsView }) {
  const view = useViewState();
  const href = useErrorHref();
  const [status, owner, severity] = [view.param('status'), view.param('module'), view.param('severity')];
  const rows = useMemo(() => data.rows.filter((row) => (!status || row.status === status) && (!owner || row.module === owner) && (!severity || row.severity === severity)), [data.rows, status, owner, severity]);
  const total = data.rows.reduce((sum, row) => sum + row.n, 0);
  const worst = data.rows.filter((row) => row.severity === 'critical' && row.status === 'open').length;
  const columns: Array<ListColumn<ErrorSummary>> = [
    { header: 'Error', mobile: 'title', cell: (row) => <CellLink href={href(row.id)} className={LINK}><ClampedText lines={2} text={row.text} /></CellLink> },
    { header: 'Type', className: 'hidden 2xl:table-cell', cell: (row) => row.type },
    { header: 'Severity', cell: (row) => <StatusBadge tone={SEVERITY_TONE[row.severity]}>{SEVERITIES[row.severity]}</StatusBadge> },
    { header: 'Status', mobile: 'aside', cell: (row) => <StatusBadge tone={ERROR_TONE[row.status]}>{ERROR_STATUSES[row.status]}</StatusBadge> },
    { header: 'Module', cell: (row) => row.module || 'Not known' },
    { header: 'Route', cell: (row) => (row.route ? <Address>{row.route}</Address> : 'Not known') },
    { header: 'Times', align: 'right', cell: (row) => count(row.n) },
    { header: 'Requests', align: 'right', className: 'hidden 2xl:table-cell', cell: (row) => count(row.requests) },
    { header: 'First seen', className: 'hidden 2xl:table-cell', mobile: 'omit', cell: (row) => <span className="whitespace-nowrap">{moment(row.firstSeen)}</span> },
    { header: 'Last seen', cell: (row) => <span className="whitespace-nowrap">{moment(row.lastSeen)}</span> },
    { header: 'Assigned to', cell: (row) => row.assignee ?? 'Nobody' },
  ];
  return (
    <>
      <FigureStrip label="Errors in the period" columns={4}>
        <Figure label="Open" value={count(data.counts.open)} tone={worst ? 'critical' : 'plain'} detail={worst ? `${count(worst)} from Google Cloud itself` : undefined} info="Different errors, not how often they happened." />
        <Figure label="Resolved" value={count(data.counts.resolved)} />
        <Figure label="Ignored" value={count(data.counts.ignored)} />
        <Figure label="Times in the period" value={count(total)} />
      </FigureStrip>
      {data.more ? <Notice tone="amber">More kinds of error happened than are listed: the {count(data.rows.length)} seen last are shown. Choose a shorter period for the rest.</Notice> : null}
      <StackedChart title="Errors over time" info="Every time an error happened, whatever its status." range={data.meta.range} rows={data.points} format={count} series={[{ label: 'Errors', colour: 'red', value: (p) => (p.measured ? p.n : null) }]} />
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info="Errors that differ only in a number, a name or a date are one line. Critical comes from Google Cloud, such as a server out of memory; Error was not caught or left a request failed; Warning was caught and written to the log.">Errors</SectionTitle>
        <ListView
          rows={rows}
          columns={columns}
          textOf={(row) => `${row.text} ${row.type} ${row.route} ${row.module} ${row.assignee ?? ''}`}
          orders={[{ value: 'n', label: 'Most often', by: (row) => row.n }, { value: 'severity', label: 'Most serious', by: (row) => RANK[row.severity] * 1e9 + row.n }, { value: 'last', label: 'Newest', by: (row) => row.lastSeen }, { value: 'first', label: 'First seen last', by: (row) => row.firstSeen }]}
          search="Search errors"
          activeCount={[status, owner, severity].filter(Boolean).length}
          onClear={() => view.change({ status: null, module: null, severity: null })}
          filters={
            <>
              <Pick label="Status" all="Any status" value={status} onChange={(value) => view.change({ status: value })} options={Object.entries(ERROR_STATUSES).map(([value, label]) => ({ value, label }))} className="sm:w-[9rem]" />
              <Pick label="Severity" all="Any severity" value={severity} onChange={(value) => view.change({ severity: value })} options={Object.entries(SEVERITIES).map(([value, label]) => ({ value, label }))} className="sm:w-[9rem]" />
              <Pick label="Module" all="All modules" value={owner} onChange={(value) => view.change({ module: value })} options={named(data.modules)} />
            </>
          }
          empty="No error in this period"
          cardHref={(row) => href(row.id)}
        />
      </section>
    </>
  );
}

interface Person {
  id: string;
  code: string;
  name: string;
  designation: string;
}
function AssignDialog({ open, onOpenChange, onPick, busy }: { open: boolean; onOpenChange: (open: boolean) => void; onPick: (person: Person) => void; busy: boolean }) {
  const [words, setWords] = useState('');
  const [found, setFound] = useState<{ words: string; people: Person[]; error: string | null }>({ words: '', people: [], error: null });
  const [turn, setTurn] = useState(0);
  const asked = words.trim();
  useEffect(() => {
    if (asked.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      monitoringGet<{ people: Person[] }>(`people?q=${encodeURIComponent(asked)}`, controller.signal)
        .then(({ people }) => setFound({ words: asked, people, error: null }))
        .catch((error: unknown) => !controller.signal.aborted && setFound({ words: asked, people: [], error: error instanceof Error ? error.message : 'The search failed.' }));
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [asked, turn]);
  const waiting = asked.length >= 2 && found.words !== asked;
  return (
    <FormDialog open={open} onOpenChange={onOpenChange} title="Assign the error" size="sm" footer={<Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>}>
      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input autoFocus aria-label="Name or employee number" placeholder="Name or employee number" className="pl-8" value={words} onChange={(event) => setWords(event.target.value)} />
        </div>
        {found.error && !waiting ? <ErrorNotice message={found.error} onRetry={() => setTurn((value) => value + 1)} /> : null}
        {asked.length < 2 ? (
          <p className="text-sm text-muted-foreground">Type at least two letters.</p>
        ) : waiting ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Searching</p>
        ) : found.people.length ? (
          <ul className="max-h-72 divide-y overflow-y-auto rounded-lg border">
            {found.people.map((person) => (
              <li key={person.id}>
                <button type="button" disabled={busy} onClick={() => onPick(person)} className="w-full px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:opacity-60">
                  {[person.code, person.name, person.designation].filter(Boolean).join(' · ')}
                </button>
              </li>
            ))}
          </ul>
        ) : found.error ? null : (
          <p className="text-sm text-muted-foreground">Nobody found.</p>
        )}
      </div>
    </FormDialog>
  );
}

const DEPLOYMENTS: Array<ListColumn<RevisionInfo & { id: string }>> = [
  { header: 'Version', mobile: 'title', cell: (row) => <span className="break-all font-medium">{row.name}</span> },
  { header: 'Deployed', cell: (row) => moment(row.createdAt) },
];

function Detail({ data, reload }: { data: ErrorDetail; reload: () => void }) {
  const { toast } = useToast();
  const { rights } = useMonitoringRights();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const { group, summary, canManage, total } = data;
  const save = async (change: { status?: ErrorStatus; assignee?: string | null; note?: string }, done: string) => {
    setBusy(true);
    try {
      await monitoringPut('error', { id: group.id, ...change });
      toast({ title: done });
      if (change.note) setNote('');
      setAssigning(false);
      reload();
    } catch (error) {
      toast({ title: 'Could not save', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Card className="min-w-0">
        <CardContent className="flex flex-col gap-4 p-4 sm:p-5">
          <SectionTitle actions={<StatusBadge tone={ERROR_TONE[group.status]}>{ERROR_STATUSES[group.status]}</StatusBadge>}>{group.type}</SectionTitle>
          <p className="break-words text-sm text-foreground">{group.text}</p>
          <FactGrid
            facts={[
              ['Severity', SEVERITIES[summary.severity]],
              ['How it was found', ERROR_SOURCES[group.source]],
              ['Module', group.module || 'Not known'],
              ['Route', group.route ? <Address key="route">{`${group.method ?? ''} ${group.route}`.trim()}</Address> : 'Not known'],
              ['Times in the period', count(summary.n)],
              ['Requests in the period', count(summary.requests)],
              ['Times in all', count(total.n)],
              ['First seen', moment(group.firstSeen)],
              ['Last seen', moment(group.lastSeen)],
              ['First in version', group.firstRevision ?? 'Not known'],
              ['Last in version', group.lastRevision ?? 'Not known'],
              ['Came back after being resolved', group.reopened ? `${group.reopened === 1 ? 'Once' : `${count(group.reopened)} times`}, last ${moment(group.reopenedAt)}` : 'Never'],
              ['Assigned to', group.assignee?.name ?? 'Nobody'],
            ]}
          />
          <div className="flex flex-wrap gap-2">
            {canManage
              ? (['open', 'resolved', 'ignored'] as const)
                  .filter((status) => status !== group.status)
                  .map((status) => (
                    <Button key={status} size="sm" variant={status === 'resolved' ? 'default' : 'outline'} disabled={busy} onClick={() => void save({ status }, `Marked ${ERROR_STATUSES[status].toLowerCase()}`)}>
                      {{ open: 'Open again', resolved: 'Resolve', ignored: 'Ignore' }[status]}
                    </Button>
                  ))
              : null}
            {canManage ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setAssigning(true)}>
                <UserPlus className="mr-1.5 h-4 w-4" />
                {group.assignee ? 'Assign to someone else' : 'Assign'}
              </Button>
            ) : null}
            {canManage && group.assignee ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void save({ assignee: null }, 'Assignment removed')}>
                Remove assignment
              </Button>
            ) : null}
            {group.trace && rights.traces ? (
              <Button asChild size="sm" variant="outline">
                <Link href={`${MONITORING_ROOT}/traces?trace=${group.trace}`}>Trace of the last one</Link>
              </Button>
            ) : null}
            {group.route && rights.logs ? (
              <Button asChild size="sm" variant="outline">
                <Link href={`${MONITORING_ROOT}/logs?${new URLSearchParams({ ...around(group.lastSeen), route: group.route })}`}>Logs of this route</Link>
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>
      <StackedChart title="Over time" range={data.meta.range} rows={data.points} format={count} series={[{ label: 'Times', colour: 'red', value: (p) => (p.measured ? p.n : null) }]} />
      {group.stack.length ? (
        <section className="flex min-w-0 flex-col gap-2">
          <SectionTitle info="Of the last time it happened. Folders of the server and anything secret are taken out.">Where in the code</SectionTitle>
          <pre className="overflow-x-auto rounded-xl border bg-card p-3 text-xs leading-relaxed text-foreground">{group.stack.join('\n')}</pre>
        </section>
      ) : null}
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle info="Versions deployed in the 24 hours before the error was first seen. That one came before the other does not show that it caused it.">Deployed just before</SectionTitle>
        <DataList rows={data.deployments.map((revision) => ({ ...revision, id: revision.name }))} columns={DEPLOYMENTS} dense empty={<EmptyState title="Nothing was deployed in the 24 hours before it was first seen" />} />
      </section>
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle>Notes</SectionTitle>
        {data.notes.length ? (
          <ul className="divide-y rounded-xl border bg-card">
            {[...data.notes].reverse().map((item) => (
              <li key={item.id} className="px-4 py-3">
                <p className="text-xs text-muted-foreground">
                  {item.by}, {moment(item.at)}
                </p>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">{item.text}</p>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No note yet" />
        )}
        {canManage ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (note.trim()) void save({ note }, 'Note added');
            }}
          >
            <Textarea aria-label="New note" placeholder="What was found, what was done" rows={3} maxLength={NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} />
            <Button type="submit" size="sm" className="self-start" disabled={busy || !note.trim()}>
              Add note
            </Button>
          </form>
        ) : null}
      </section>
      {assigning ? <AssignDialog open onOpenChange={setAssigning} busy={busy} onPick={(person) => void save({ assignee: person.id }, `Assigned to ${person.name}`)} /> : null}
    </>
  );
}

export default function ErrorsScreen() {
  const view = useViewState();
  const [turn, setTurn] = useState(0);
  const id = view.param('error');
  if (id) {
    return (
      <MonitoringScreen<ErrorDetail> key={id} section="error" extra={`error=${encodeURIComponent(id)}${turn ? `&turn=${turn}` : ''}`} title="Error" icon={Bug} crumbs={[{ label: 'Errors', href: view.without('error') }]} backFallback={view.without('error')} pickService={false}>
        {(data) => <Detail data={data} reload={() => setTurn((value) => value + 1)} />}
      </MonitoringScreen>
    );
  }
  return (
    <MonitoringScreen<ErrorsView> key="list" section="errors" title="Errors" icon={Bug} crumbs={[{ label: 'Errors' }]}>
      {(data) => <List data={data} />}
    </MonitoringScreen>
  );
}
