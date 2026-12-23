'use client';

import { useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ClipboardCheck, Plus, Search } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FormDialog } from '@/components/shared/form-dialog';
import { Pager } from '@/components/shared/pager';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { VERIFY_LABEL, VERIFY_RESULTS, type VerificationSession, type VerifyLine, type VerifyResult } from '@/lib/hotel/types';
import { hotelSend, useHotelQuery } from './api';
import { day, Empty, Facts, Files, FormFields, HotelField, LoadError, Loading, moment, noteField, number, Panel, Picker, PlacePicker, RecordHistoryPanel, StateBadge, StepDialog, Strip, useForm, useOptions, words } from './kit';
import { HOME, MiniTable, Page, TextLink } from './page';
import { useHotel } from './provider';
import { ScanButton } from './qr';
import { Register } from './register';

type Row = Omit<VerificationSession, 'lines' | 'unregistered'> & { hotel: string; total: number; checked: number; differences: number };
const RESULT_TONE: Record<VerifyResult, StatusTone> = { found: 'success', damaged: 'danger', wrong_location: 'warning', missing: 'danger', quantity_mismatch: 'warning', under_repair: 'info' };
const differs = (line: VerifyLine) => line.result !== null && line.result !== 'found' && line.result !== 'under_repair';

/** A session is worked through as a page of its own; its `?id=` is in the address, so Back closes it. */
export function VerificationScreen() {
  const open = useSearchParams()?.get('id');
  return open ? <Session key={open} id={open} /> : <Sessions />;
}

function Sessions() {
  const hotel = useHotel();
  const router = useRouter();
  const params = useSearchParams();
  const { data, error, loading, reload } = useHotelQuery<{ rows: Row[] }>(hotel.at('verifications'));
  const [adding, setAdding] = useState(params?.get('new') === '1');
  const link = (row: Row) => `${HOME}/verification?id=${row.id}`;
  return (
    <Page title="Physical verification" icon={ClipboardCheck} actions={hotel.can('verification.perform') && <Button onClick={() => setAdding(true)}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Start verification</Button>}>
      <Register<Row>
        page="verification" rows={data?.rows ?? null} loading={loading} error={error} retry={reload} empty="No verification has been started." exportName="Physical verifications" canExport={hotel.can('reports.export')} href={link}
        search={(row) => `${row.number} ${row.scopeName} ${row.hotel} ${row.assignedToName ?? ''}`} searchPlaceholder="Number, place, person…"
        filters={[{ key: 'status', label: 'Status', options: ['open', 'submitted', 'approved', 'rejected', 'cancelled'].map((status) => ({ value: status, label: words(status) })), test: (row, value) => row.status === value }, { key: 'kind', label: 'Kind', options: [{ value: 'asset', label: 'Assets' }, { value: 'stock', label: 'Stock' }], test: (row, value) => row.kind === value }]}
        above={(shown) => <Strip items={[{ label: 'Verifications', value: shown.length }, { label: 'Open', value: shown.filter((row) => row.status === 'open').length }, { label: 'To approve', value: shown.filter((row) => row.status === 'submitted').length }, { label: 'Past due', value: shown.filter((row) => row.status === 'open' && row.dueDate && row.dueDate < hotel.today).length, tone: 'danger' }]} />}
        columns={[
          { key: 'number', header: 'Number', value: (row) => row.number }, { key: 'scope', header: 'Place', value: (row) => row.scopeName }, { key: 'hotel', header: 'Hotel', value: (row) => row.hotel, extra: Boolean(hotel.hotelId) }, { key: 'kind', header: 'Kind', value: (row) => (row.kind === 'stock' ? 'Stock' : 'Assets') },
          { key: 'started', header: 'Started', type: 'date', value: (row) => row.createdAt }, { key: 'due', header: 'Due', type: 'date', value: (row) => row.dueDate }, { key: 'person', header: 'Carried out by', value: (row) => row.assignedToName },
          { key: 'total', header: 'Items', type: 'number', value: (row) => row.total }, { key: 'checked', header: 'Checked', type: 'number', value: (row) => row.checked }, { key: 'differences', header: 'Differences', type: 'number', value: (row) => row.differences },
          { key: 'status', header: 'Status', mobile: 'aside', value: (row) => words(row.status), cell: (row) => <StateBadge state={row.status} /> },
        ]}
      />
      {adding && <StartDialog onClose={() => setAdding(false)} onStarted={(id) => router.push(`${HOME}/verification?id=${id}`)} />}
    </Page>
  );
}

function StartDialog({ onClose, onStarted }: { onClose: () => void; onStarted: (id: string) => void }) {
  const hotel = useHotel();
  const [at, setAt] = useState(hotel.hotelId);
  const [kind, setKind] = useState<'asset' | 'stock'>('asset');
  const { values, errors, set, busy, submit } = useForm({ assignedToId: hotel.me.id });
  const options = useOptions(at);
  const save = async () => {
    const result = await submit((clientRequestId) => hotelSend<{ session: { id: string } }>('POST', 'verifications', { hotelId: at, kind, locationId: values.locationId, assignedToId: values.assignedToId, dueDate: values.dueDate, clientRequestId }), 'Verification started');
    if (result) onStarted(result.session.id);
  };
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title="Start verification" sheet submitting={busy} submitDisabled={!at || (kind === 'stock' && !values.locationId)} submitLabel="Start" onSubmit={save}>
      {!hotel.hotelId && <HotelField value={at} onChange={(id) => { setAt(id); set('locationId', null); }} />}
      <fieldset><legend className="mb-1.5 text-sm font-medium">What is checked</legend><div className="flex gap-2">{([['asset', 'Assets'], ['stock', 'Stock in a store']] as const).map(([key, label]) => <Button key={key} type="button" size="sm" variant={kind === key ? 'default' : 'outline'} aria-pressed={kind === key} onClick={() => { setKind(key); set('locationId', null); }}>{label}</Button>)}</div></fieldset>
      <div className="space-y-1.5">{kind === 'stock' ? <><Label htmlFor="verify-place">Store</Label><Picker id="verify-place" disabled={!at} value={(values.locationId as string) ?? null} placeholder="Choose the store" options={options.stores} onChange={(id) => set('locationId', id)} invalid={Boolean(errors.locationId)} /></> : <><p className="text-sm font-medium">Where{!values.locationId && <span className="font-normal text-muted-foreground">: the whole hotel</span>}</p><PlacePicker id="verify-place" disabled={!at} hotelId={at} value={(values.locationId as string) ?? null} onChange={(id) => set('locationId', id)} invalid={Boolean(errors.locationId)} /></>}{errors.locationId && <p role="alert" className="text-xs text-rose-600">{errors.locationId}</p>}</div>
      <FormFields fields={[{ key: 'assignedToId', label: 'Carried out by', type: 'user' }, { key: 'dueDate', label: 'To be done by', type: 'date' }]} values={values} errors={errors} onChange={set} hotelId={at} />
    </FormDialog>
  );
}

type View = 'left' | 'differences' | 'all';
const PAGE = 50;

function Session({ id }: { id: string }) {
  const hotel = useHotel();
  const { data, error, loading, reload } = useHotelQuery<{ session: VerificationSession; places: Record<string, string>; canWork: boolean }>(`verifications/${encodeURIComponent(id)}`);
  // The answer to each mark carries the whole session; the newest one wins.
  const [marked, setMarked] = useState<VerificationSession | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(1);
  const [editing, setEditing] = useState<VerifyLine | null>(null);
  const [step, setStep] = useState<'submit' | 'cancel' | 'apply' | 'unregistered' | null>(null);
  const [notListed, setNotListed] = useState<string | null>(null);
  const quick = useForm({});
  const session = marked && data && marked.updatedAt > data.session.updatedAt ? marked : data?.session;
  const lines = useMemo(() => session?.lines ?? [], [session]);
  const back = `${HOME}/verification`;
  if (loading) return <Page title="Physical verification" icon={ClipboardCheck} back={back}><Loading /></Page>;
  if (error || !data || !session) return <Page title="Physical verification" icon={ClipboardCheck} back={back}><LoadError message={error ?? 'That verification was not found.'} retry={reload} /></Page>;

  const working = data.canWork && ['open', 'rejected'].includes(session.status);
  const stock = session.kind === 'stock';
  const left = lines.filter((line) => !line.result);
  const wrong = lines.filter(differs);
  const showing: View = view ?? (working && left.length ? 'left' : wrong.length && !working ? 'differences' : 'all');
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const place = (locationId: string | null) => (locationId && (data.places[locationId] || hotel.place(locationId))) || '';
  const shown = (showing === 'left' ? left : showing === 'differences' ? wrong : lines).filter((line) => { const text = `${line.code} ${line.name} ${place(line.locationId)}`.toLowerCase(); return terms.every((term) => text.includes(term)); });
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const page = Math.min(at, pages);
  const visible = shown.slice((page - 1) * PAGE, page * PAGE);
  const mark = async (marks: Record<string, unknown>[]) => {
    const result = await quick.submit(() => hotelSend<{ session: VerificationSession }>('POST', `verifications/${session.id}`, { action: 'mark', lines: marks }));
    if (result) setMarked((old) => (old && old.updatedAt > result.session.updatedAt ? old : result.session));
    return Boolean(result);
  };
  const scanned = (assetId: string) => { const line = lines.find((entry) => entry.id === assetId); if (line) setEditing(line); else setNotListed(assetId); };
  const done = async () => { setMarked(null); await reload(); };
  const pick = (next: View) => { setView(next); setAt(1); };
  const pending = lines.length - session.applied;

  return (
    <Page title={session.number} icon={ClipboardCheck} back={back} path={[{ label: 'Physical verification', href: back }]} badge={<StateBadge state={session.status} />} actions={<>
      {working && <Button onClick={() => setStep('submit')} disabled={left.length > 0} title={left.length ? `${left.length} not checked yet` : undefined}>Submit</Button>}
      {session.status === 'approved' && !session.appliedAt && hotel.can('verification.approve', session.hotelId) && <Button onClick={() => setStep('apply')}>Apply corrections</Button>}
      {['open', 'submitted', 'rejected'].includes(session.status) && hotel.can('verification.perform', session.hotelId) && <Button variant="outline" onClick={() => setStep('cancel')}>Cancel verification</Button>}
    </>}>
      <div className="space-y-4">
        <Panel><Facts items={[['Place', session.scopeName], ['Kind', stock ? 'Stock' : 'Assets'], ['Started', `${day(session.createdAt)}, ${session.createdByName}`], ['Carried out by', session.assignedToName], ['Due', session.dueDate ? day(session.dueDate) : null], ['Submitted', session.submittedAt ? moment(session.submittedAt) : null], ['Registers corrected', session.appliedAt ? moment(session.appliedAt) : null]]} /></Panel>
        {session.status === 'rejected' && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">The approver sent this back. Correct the lines and submit it again; the reason is in the history.</p>}
        {session.status === 'approved' && !session.appliedAt && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">Approved, but the registers are not corrected yet: {pending} of {lines.length} lines to go.</p>}
        <Strip items={[{ label: 'All items', value: lines.length, active: showing === 'all', onClick: () => pick('all') }, { label: 'Not checked', value: left.length, active: showing === 'left', onClick: () => pick('left') }, { label: 'Differences', value: wrong.length, active: showing === 'differences', onClick: () => pick('differences'), tone: wrong.length ? 'danger' : undefined }, ...(stock ? [] : [{ label: 'Not on the register', value: session.unregistered.length }])]} />
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1 basis-full sm:max-w-sm sm:basis-0"><Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" /><Input aria-label="Search the list" className="pl-8" placeholder="Code, name, place…" value={query} onChange={(event) => { setQuery(event.target.value); setAt(1); }} /></div>
          {working && !stock && <ScanButton onFound={scanned} />}
          {working && !stock && visible.some((line) => !line.result) && <Button type="button" variant="outline" disabled={quick.busy} onClick={() => void mark(visible.filter((line) => !line.result).map((line) => ({ id: line.id, result: 'found' })))}>Mark these {visible.filter((line) => !line.result).length} as found</Button>}
          {working && !stock && <Button type="button" variant="outline" onClick={() => setStep('unregistered')}>Found something not listed</Button>}
        </div>
        {!visible.length ? <Empty>{terms.length ? 'Nothing matches.' : showing === 'left' ? 'Everything is checked.' : showing === 'differences' ? 'No differences.' : 'Nothing to verify.'}</Empty> : (
          <ul className="divide-y rounded-lg border bg-card">
            {visible.map((line) => (
              <li key={line.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
                <div className="min-w-0 flex-1 basis-56"><p className="truncate text-sm font-medium">{line.code} {line.name}</p><p className="truncate text-xs text-muted-foreground">{[stock ? '' : place(line.locationId) || 'No place on the register', line.expected !== 1 || stock ? `${number(line.expected)} expected` : '', line.note].filter(Boolean).join(' · ')}</p></div>
                {line.result && <div className="text-right"><StatusBadge tone={RESULT_TONE[line.result]}>{VERIFY_LABEL[line.result]}</StatusBadge>{(line.result === 'quantity_mismatch' || line.foundLocationId) && <p className="mt-1 text-xs text-muted-foreground">{line.foundLocationId ? place(line.foundLocationId) : `${number(line.found)} found`}</p>}</div>}
                {working && <div className="flex gap-2">{!line.result && !stock && <Button type="button" size="sm" disabled={quick.busy} onClick={() => void mark([{ id: line.id, result: 'found' }])}>Found</Button>}<Button type="button" size="sm" variant="outline" onClick={() => setEditing(line)}>{line.result ? 'Change' : stock ? 'Count' : 'Other…'}</Button></div>}
              </li>
            ))}
          </ul>
        )}
        <Pager page={page} pages={pages} total={shown.length} pageSize={PAGE} onPage={setAt} />
        {session.unregistered.length > 0 && <Panel title="Found, but not on the register"><MiniTable rows={session.unregistered} keyOf={(entry, index) => `${entry.at}${index}`} columns={[{ header: 'What was found', cell: (entry) => entry.description }, { header: 'Where', cell: (entry) => place(entry.locationId) || session.scopeName }, { header: 'Note', cell: (entry) => entry.note ?? '—' }, { header: 'Photos', cell: (entry) => (entry.files.length ? <Files files={entry.files} /> : '—') }, { header: 'By', cell: (entry) => entry.byName }, ...(hotel.can('assets.create', session.hotelId) ? [{ header: 'Register', cell: () => <TextLink href={`${HOME}/assets/new?hotel=${session.hotelId}`}>Register it</TextLink> }] : [])]} /></Panel>}
        <Panel title="History"><RecordHistoryPanel key={session.status} recordId={session.id} /></Panel>
      </div>
      {editing && <MarkDialog key={editing.id} line={editing} stock={stock} hotelId={session.hotelId} busy={quick.busy} onClose={() => setEditing(null)} onSave={async (values) => { if (await mark([{ id: editing.id, ...values }])) setEditing(null); }} />}
      {notListed && <FormDialog open onOpenChange={() => setNotListed(null)} title="Not on this list" size="sm"><p className="text-sm">That asset is registered, but not at {session.scopeName}. <TextLink href={`${HOME}/assets/${notListed}`}>Open the asset</TextLink> to see where it should be, and transfer it if it belongs here.</p></FormDialog>}
      {step === 'submit' && <StepDialog title={`Submit ${session.number}`} submitLabel="Submit" path={`verifications/${session.id}`} body={{ action: 'submit' }} hotelId={session.hotelId} fields={[noteField('Remarks', false)]} onClose={() => setStep(null)} onDone={done}><p className="text-sm">{wrong.length + session.unregistered.length ? `${wrong.length + session.unregistered.length} difference(s) in ${lines.length} items. The registers change only after approval.` : `All ${lines.length} items are as expected.`}</p></StepDialog>}
      {step === 'cancel' && <StepDialog title={`Cancel ${session.number}`} submitLabel="Cancel verification" destructive path={`verifications/${session.id}`} body={{ action: 'cancel' }} hotelId={session.hotelId} fields={[noteField()]} onClose={() => setStep(null)} onDone={done} />}
      {step === 'apply' && <StepDialog title="Apply corrections" path={`verifications/${session.id}`} body={{ action: 'apply' }} hotelId={session.hotelId} fields={[]} onClose={() => setStep(null)} onDone={done}><p className="text-sm">{stock ? 'The differences are posted to the stock ledger as adjustments.' : 'Places, conditions, quantities and missing assets on the register are brought in line with what was found.'}</p></StepDialog>}
      {step === 'unregistered' && <StepDialog title="Found something not listed" submitLabel="Add" path={`verifications/${session.id}`} body={{ action: 'unregistered' }} hotelId={session.hotelId} defaults={{ locationId: session.locationId, files: [] }} fields={[{ key: 'description', label: 'What was found', type: 'text', required: true, wide: true }, { key: 'locationId', label: 'Where', type: 'location', wide: true }, noteField('Note', false), { key: 'files', label: 'Photos', type: 'files', wide: true }]} onClose={() => setStep(null)} onDone={done} />}
    </Page>
  );
}

function MarkDialog({ line, stock, hotelId, busy, onClose, onSave }: { line: VerifyLine; stock: boolean; hotelId: string; busy: boolean; onClose: () => void; onSave: (values: Record<string, unknown>) => Promise<void> }) {
  const [result, setResult] = useState<VerifyResult>(line.result ?? 'found');
  const [found, setFound] = useState(String(line.found ?? line.expected));
  const [foundLocationId, setFoundLocationId] = useState(line.foundLocationId);
  const [note, setNote] = useState(line.note ?? '');
  // Something tracked one by one has no quantity to differ.
  const results = VERIFY_RESULTS.filter((entry) => entry !== 'quantity_mismatch' || line.expected !== 1 || line.result === entry);
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={`${line.code} ${line.name}`} sheet submitting={busy} submitDisabled={(result === 'wrong_location' && !stock && !foundLocationId) || ((stock || result === 'quantity_mismatch') && found === '')} onSubmit={() => onSave(stock ? { found, note } : { result, found, foundLocationId, note })}>
      {!stock && <fieldset><legend className="mb-1.5 text-sm font-medium">What was found</legend><div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{results.map((entry) => <Button key={entry} type="button" variant={result === entry ? 'default' : 'outline'} aria-pressed={result === entry} className="justify-start" onClick={() => setResult(entry)}>{VERIFY_LABEL[entry]}</Button>)}</div></fieldset>}
      {(stock || result === 'quantity_mismatch') && <div className="space-y-1.5"><Label htmlFor="mark-found">Quantity found ({number(line.expected)} expected)</Label><Input id="mark-found" type="number" inputMode="decimal" min={0} step={stock ? 'any' : 1} value={found} onChange={(event) => setFound(event.target.value)} /></div>}
      {!stock && result === 'wrong_location' && <div className="space-y-1.5"><p className="text-sm font-medium">Where it was</p><PlacePicker id="mark-place" hotelId={hotelId} value={foundLocationId} onChange={setFoundLocationId} /></div>}
      <div className="space-y-1.5"><Label htmlFor="mark-note">Note</Label><Input id="mark-note" value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} /></div>
    </FormDialog>
  );
}
