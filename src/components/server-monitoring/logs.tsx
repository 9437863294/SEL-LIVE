'use client';

/** Server Monitoring › Logs: a search of Google Cloud's log, by fields. */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Bookmark, Download, ExternalLink, Loader2, RefreshCw, ScrollText, Search, SlidersHorizontal, TimerReset, Trash2 } from 'lucide-react';

import { ErrorNotice } from '@/components/application-update-status/ui';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { EMPTY_SEARCH, LOG_KINDS, LOG_RANGES, SEVERITY_LEVELS, readSearch, writeSearch, type LogSearch } from '@/lib/server-monitoring/app/log-query';
import type { LogRow, LogsView, SavedSearch } from '@/lib/server-monitoring/app/views';
import { count, period } from '@/lib/server-monitoring/format';
import { MONITORING_ROOT } from '@/lib/server-monitoring/permissions';
import { IST_OFFSET_MS, toIstInput } from '@/lib/server-monitoring/time';

import { Identities, Pick, named } from './app-parts';
import { monitoringGet, monitoringPut, useMonitoring, useMonitoringRights } from './api';
import { LogList, severityName } from './log-list';
import { MonitoringHeader, Notice, Waiting } from './screen';

const ROOT = `${MONITORING_ROOT}/logs`;
const EVERY_SECONDS = 30;
const MORE: Array<{ key: keyof LogSearch; label: string; placeholder: string }> = [
  { key: 'route', label: 'Route', placeholder: '/expenses/[id]' },
  { key: 'status', label: 'Answer', placeholder: '404 or 5xx' },
  { key: 'errorType', label: 'Error type', placeholder: 'TypeError' },
  { key: 'revision', label: 'Version', placeholder: 'Name of the revision' },
  { key: 'trace', label: 'Trace ID', placeholder: '32 digits and letters' },
  { key: 'request', label: 'Request ID', placeholder: 'insertId of the entry' },
];

/** A spreadsheet runs a cell that begins like a formula; a quote in front keeps it text. */
const cell = (value: unknown) => {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};
function download(name: string, type: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
const csvOf = (rows: readonly LogRow[]) =>
  `\uFEFF${[['Time (India)', 'Severity', 'Kind', 'Entry', 'Service', 'Version', 'Method', 'Route', 'Module', 'Answer', 'Took (ms)', 'Trace ID'], ...rows.map((row) => [new Date(row.at + IST_OFFSET_MS).toISOString().slice(0, 23).replace('T', ' '), severityName(row.severity), row.kind, row.text, row.service, row.version, row.method, row.route, row.module, row.status, row.ms, row.trace])].map((line) => line.map(cell).join(',')).join('\r\n')}`;

function Field({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

/** The search as typed; it is asked for when Search is pressed, not at every key. */
function SearchForm({ asked, services, modules, onSearch }: { asked: LogSearch; services: readonly string[]; modules: readonly string[]; onSearch: (search: LogSearch) => void }) {
  const [draft, setDraft] = useState(asked);
  const extra = MORE.some(({ key }) => asked[key]) || Boolean(asked.module || asked.service);
  const [more, setMore] = useState(extra);
  const set = (key: keyof LogSearch, value: string) => setDraft((held) => ({ ...held, [key]: value }));
  const read = readSearch(new URLSearchParams(writeSearch(draft)));
  const problem = typeof read === 'string' ? read : null;
  const setRange = (range: string) => setDraft((held) => ({ ...held, range: range as LogSearch['range'], ...(range === 'custom' && !held.from ? { from: toIstInput(Date.now() - 3_600_000), to: toIstInput(Date.now()) } : {}) }));
  return (
    <Card className="min-w-0">
      <CardContent className="p-3 sm:p-4">
        <form
          className="flex min-w-0 flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!problem) onSearch(draft);
          }}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="relative min-w-0 basis-full sm:flex-1 sm:basis-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input aria-label="Text in the entry" placeholder="Text in the entry" className="h-9 pl-8" maxLength={200} value={draft.text} onChange={(event) => set('text', event.target.value)} />
            </div>
            <Pick label="Period" value={draft.range} onChange={setRange} options={Object.entries(LOG_RANGES).map(([value, label]) => ({ value, label }))} className="flex-1 basis-[30%] sm:w-[10.5rem] sm:flex-none sm:basis-auto" />
            <Pick label="Kind of log" value={draft.kind} onChange={(value) => set('kind', value)} options={Object.entries(LOG_KINDS).map(([value, label]) => ({ value, label }))} className="flex-1 basis-[30%] sm:w-[10.5rem] sm:flex-none sm:basis-auto" />
            <Pick label="Severity" all="Any severity" value={draft.severity} onChange={(value) => set('severity', value)} options={SEVERITY_LEVELS.map((level) => ({ value: level, label: level === 'EMERGENCY' ? severityName(level) : `${severityName(level)} or worse` }))} className="flex-1 basis-[30%] sm:w-[11rem] sm:flex-none sm:basis-auto" />
            <Button type="button" size="sm" variant="outline" className="h-9 max-sm:flex-1 max-sm:basis-[45%]" aria-expanded={more} onClick={() => setMore(!more)}>
              <SlidersHorizontal className="mr-1.5 h-4 w-4" />
              More
            </Button>
            <Button type="submit" size="sm" className="h-9 max-sm:flex-1 max-sm:basis-[45%]" disabled={problem !== null}>
              Search
            </Button>
          </div>
          {draft.range === 'custom' ? (
            <div className="grid grid-cols-1 gap-2 sm:max-w-md sm:grid-cols-2">
              <Field label="From (India time)" id="log-from">
                <Input id="log-from" type="datetime-local" className="h-9" value={draft.from} max={draft.to} onChange={(event) => set('from', event.target.value)} />
              </Field>
              <Field label="To (India time)" id="log-to">
                <Input id="log-to" type="datetime-local" className="h-9" value={draft.to} min={draft.from} onChange={(event) => set('to', event.target.value)} />
              </Field>
            </div>
          ) : null}
          {more ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <Field label="Module" id="log-module">
                <Pick id="log-module" label="Module" all="Any module" value={draft.module} onChange={(value) => set('module', value)} options={named(modules)} className="w-full" />
              </Field>
              <Field label="Service" id="log-service">
                <Pick id="log-service" label="Service" all="Any service" value={draft.service} onChange={(value) => set('service', value)} options={named(draft.service && !services.includes(draft.service) ? [draft.service, ...services] : services)} className="w-full" />
              </Field>
              {MORE.map(({ key, label, placeholder }) => (
                <Field key={key} label={label} id={`log-${key}`}>
                  <Input id={`log-${key}`} className="h-9" placeholder={placeholder} value={draft[key]} onChange={(event) => set(key, event.target.value)} />
                </Field>
              ))}
            </div>
          ) : null}
          {problem ? (
            <p className="text-xs font-medium text-red-700" role="alert">
              {problem}
            </p>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}

function Saved({ current, onOpen }: { current: string; onOpen: (search: string) => void }) {
  const { toast } = useToast();
  const loaded = useMonitoring<{ searches: SavedSearch[] }>('searches');
  const [held, setHeld] = useState<SavedSearch[] | null>(null);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const searches = held ?? loaded.data?.searches ?? [];
  const put = async (body: object, done: string) => {
    setBusy(true);
    try {
      setHeld((await monitoringPut<{ searches: SavedSearch[] }>('searches', body)).searches);
      toast({ title: done });
      setNaming(false);
      setName('');
    } catch (error) {
      toast({ title: 'remove' in body ? 'Could not remove' : 'Could not save', description: error instanceof Error ? error.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant="outline" className="h-9 max-sm:w-9 max-sm:px-0" aria-label="Saved searches">
            <Bookmark className="h-4 w-4 sm:mr-1.5" />
            <span className="max-sm:sr-only">Saved</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-h-80 w-64 overflow-y-auto">
          {searches.map((item) => (
            <div key={item.id} className="flex items-center">
              <DropdownMenuItem className="min-w-0 flex-1" onSelect={() => onOpen(item.search)}>
                <span className="truncate">{item.name}</span>
              </DropdownMenuItem>
              <DropdownMenuItem aria-label={`Remove ${item.name}`} disabled={busy} onSelect={() => void put({ remove: item.id }, 'Search removed')}>
                <Trash2 className="h-4 w-4" />
              </DropdownMenuItem>
            </div>
          ))}
          {loaded.error && !held ? <DropdownMenuItem onSelect={(event) => { event.preventDefault(); loaded.reload(); }}>Saved searches could not be loaded. Try again</DropdownMenuItem> : null}
          {searches.length || loaded.error ? <DropdownMenuSeparator /> : null}
          <DropdownMenuItem onSelect={() => setNaming(true)}>Save the search shown…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <FormDialog open={naming} onOpenChange={setNaming} title="Save the search shown" size="sm" submitLabel="Save" submitting={busy} submitDisabled={!name.trim()} onSubmit={(event) => { event.preventDefault(); void put({ name, search: current }, 'Search saved'); }}>
        <Field label="Name" id="log-name">
          <Input id="log-name" autoFocus maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
        </Field>
        {searches.some((item) => item.name.toLowerCase() === name.trim().toLowerCase()) ? <p className="mt-2 text-xs font-medium text-amber-800">This replaces the saved search of the same name.</p> : null}
      </FormDialog>
    </>
  );
}

export default function LogsScreen() {
  const params = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();
  const { rights } = useMonitoringRights();
  const read = useMemo(() => readSearch(new URLSearchParams(params.toString())), [params]);
  const search = typeof read === 'string' ? EMPTY_SEARCH : read;
  const text = writeSearch(search);
  const [reveal, setReveal] = useState(false);
  const [auto, setAuto] = useState(false);
  // A period that has ended brings nothing new; and every look at identities is audited, so none happens by itself.
  const still = search.range === 'custom' || reveal;
  const polling = auto && !still;
  const path = `logs?${text}${reveal ? '&reveal=1' : ''}`;
  const { data, error, loading, reload } = useMonitoring<LogsView>(path, polling ? EVERY_SECONDS : null);
  const [older, setOlder] = useState<{ of: LogsView | null; rows: LogRow[]; next: string | null }>({ of: null, rows: [], next: null });
  const [busy, setBusy] = useState<'more' | 'export' | null>(null);
  const latest = useRef(path);
  useEffect(() => {
    latest.current = path;
  }, [path]);

  // Older pages belong to the answer they were turned from.
  const extra = older.of === data ? older : { rows: [], next: data?.next ?? null };
  const rows = [...(data?.rows ?? []), ...extra.rows];
  const open = (next: string) => router.replace(next ? `${ROOT}?${next}` : ROOT, { scroll: false });

  const loadMore = async () => {
    if (!data || !extra.next) return;
    setBusy('more');
    // While pages are turned, a refresh would throw them away.
    setAuto(false);
    try {
      const view = await monitoringGet<LogsView>(`${path}&page=${encodeURIComponent(extra.next)}&at=${data.now}`);
      if (latest.current === path) setOlder({ of: data, rows: [...extra.rows, ...view.rows], next: view.next });
    } catch (failure) {
      toast({ title: 'Could not load more', description: failure instanceof Error ? failure.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };
  const take = async (format: 'csv' | 'json') => {
    setBusy('export');
    try {
      const result = await monitoringGet<{ rows: LogRow[]; more: boolean }>(`logs-export?${text}&format=${format}${reveal ? '&reveal=1' : ''}`);
      const name = `sel-live-logs-${toIstInput(Date.now()).replace(/[T:]/g, '-')}`;
      if (format === 'csv') download(`${name}.csv`, 'text/csv;charset=utf-8', csvOf(result.rows));
      else download(`${name}.json`, 'application/json', JSON.stringify(result.rows.map((row) => row.detail), null, 2));
      toast({ title: 'Export ready', description: `${count(result.rows.length)} entries${result.more ? ': the newest only. Choose a shorter period for the rest' : ''}.` });
    } catch (failure) {
      toast({ title: 'Export failed', description: failure instanceof Error ? failure.message : 'Please try again.', variant: 'destructive' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <MonitoringHeader
        title="Logs"
        icon={ScrollText}
        crumbs={[{ label: 'Logs' }]}
        actions={
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {rights.sensitive ? <Identities on={reveal} onChange={setReveal} /> : null}
            <Saved current={text} onOpen={open} />
            {data?.mayExport ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" className="h-9 max-sm:w-9 max-sm:px-0" aria-label="Export" disabled={busy !== null}>
                    {busy === 'export' ? <Loader2 className="h-4 w-4 animate-spin sm:mr-1.5" /> : <Download className="h-4 w-4 sm:mr-1.5" />}
                    <span className="max-sm:sr-only">Export</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => void take('csv')}>CSV</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void take('json')}>JSON</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            <Button size="sm" variant={polling ? 'default' : 'outline'} className="h-9 max-sm:w-9 max-sm:px-0" aria-pressed={polling} aria-label="Auto refresh" title={`Auto refresh, every ${EVERY_SECONDS} seconds`} onClick={() => setAuto(!polling)} disabled={still}>
              <TimerReset className="h-4 w-4 sm:mr-1.5" />
              <span className="max-sm:sr-only">Auto</span>
            </Button>
            <Button size="sm" variant="outline" className="h-9 w-9 px-0" aria-label="Refresh now" title="Refresh now" onClick={reload} disabled={loading}>
              <RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
            </Button>
          </div>
        }
      />
      <SearchForm key={text} asked={search} services={data?.services.map((service) => service.name) ?? (search.service ? [search.service] : [])} modules={data?.modules ?? (search.module ? [search.module] : [])} onSearch={(next) => (writeSearch(next) === text ? reload() : open(writeSearch(next)))} />
      {typeof read === 'string' ? <Notice tone="amber">The address held a search that is not valid, so the usual one is shown. {read}</Notice> : null}
      {error ? <ErrorNotice message={error} onRetry={reload} /> : null}
      {!data ? (
        error ? null : <Waiting />
      ) : (
        <section className="flex min-w-0 flex-col gap-2" aria-busy={loading}>
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>{period(data.from, data.to)}</span>
            <span>{extra.next ? `Newest ${count(rows.length)}` : `${count(rows.length)} in all`}</span>
            {data.link ? (
              <a href={data.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-primary underline-offset-2 hover:underline">
                Same search in Google Cloud
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            ) : null}
            <InfoTip label="About the log">
              <p>Read from Google Cloud Logging when you search; nothing of it is stored here. Google keeps it for 30 days unless the project says otherwise.</p>
              <p className="mt-2">Passwords, keys, email addresses, phone numbers and what addresses were asked for are always taken out. IP addresses and user IDs are hidden unless you may see them and ask for it.</p>
            </InfoTip>
          </div>
          <LogList rows={rows} empty="Nothing in the log matches" />
          {extra.next ? (
            <Button size="sm" variant="outline" className="self-center" disabled={busy !== null} onClick={() => void loadMore()}>
              {busy === 'more' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              Load older entries
            </Button>
          ) : null}
        </section>
      )}
    </div>
  );
}
