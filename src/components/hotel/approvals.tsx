'use client';

import { useState } from 'react';
import { CheckCheck } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { FormDialog } from '@/components/shared/form-dialog';
import { APPROVAL_KINDS, APPROVAL_LABEL, type ApprovalKind, type HotelApproval } from '@/lib/hotel/types';
import { useHotelQuery } from './api';
import { day, Empty, Facts, moment, money, noteField, StateBadge, StepDialog, words } from './kit';
import { HOME, MiniTable, Page, TextLink, useOpenId } from './page';
import { useHotel } from './provider';
import { Register } from './register';

type Row = HotelApproval & { canDecide: boolean; waitingWith: string[] };
const VIEWS = [['waiting', 'Waiting for me'], ['mine', 'Raised by me'], ['all', 'All pending'], ['done', 'Decided']] as const;
type View = (typeof VIEWS)[number][0];

const link = (kind: ApprovalKind, id: string) => `${HOME}${kind === 'repair' ? `/repairs/${id}` : kind === 'transfer' ? `/transfers?id=${id}` : kind === 'verification' ? `/verification?id=${id}` : kind === 'disposal' ? `/disposal?id=${id}` : `/inventory?view=${kind === 'adjustment' ? 'adjustments' : 'requests'}&id=${id}`}`;

export function ApprovalsScreen() {
  const hotel = useHotel();
  const [open, setOpen] = useOpenId();
  const [view, setView] = useState<View>('waiting');
  const { data, error, loading, reload } = useHotelQuery<{ rows: Row[]; waiting: number }>(hotel.at(`approvals?view=${view}`));
  // A notification may point at a request that has been decided since.
  const listed = data?.rows.find((entry) => entry.id === open);
  const elsewhere = Boolean(open && data && !listed);
  const pending = useHotelQuery<{ rows: Row[] }>(elsewhere ? 'approvals?view=all' : null);
  const decided = useHotelQuery<{ rows: Row[] }>(elsewhere ? 'approvals?view=done' : null);
  const row = listed ?? [...(pending.data?.rows ?? []), ...(decided.data?.rows ?? [])].find((entry) => entry.id === open);
  const looking = elsewhere && (pending.loading || decided.loading);
  return (
    <Page title="Approvals" icon={CheckCheck}>
      <div role="group" aria-label="Which requests" className="mb-3 flex gap-2 overflow-x-auto pb-1">{VIEWS.map(([key, label]) => <Button key={key} type="button" size="sm" className="shrink-0" variant={view === key ? 'default' : 'outline'} aria-pressed={view === key} onClick={() => setView(key)}>{label}{key === 'waiting' && data ? ` (${data.waiting})` : ''}</Button>)}</div>
      <Register<Row>
        page="approvals" rows={data?.rows ?? null} loading={loading} error={error} retry={reload} exportName="Approvals" onOpen={(entry) => setOpen(entry.id)}
        empty={view === 'waiting' ? 'Nothing is waiting for you.' : view === 'mine' ? 'You have raised no requests.' : 'None.'}
        search={(entry) => `${entry.recordRef} ${entry.title} ${entry.requestedByName} ${APPROVAL_LABEL[entry.kind]} ${hotel.hotelName(entry.hotelId)}`} searchPlaceholder="Number, title, person…"
        filters={[{ key: 'kind', label: 'Kind', options: APPROVAL_KINDS.map((kind) => ({ value: kind, label: APPROVAL_LABEL[kind] })), test: (entry, value) => entry.kind === value }]}
        columns={[
          { key: 'ref', header: 'Number', value: (entry) => entry.recordRef, cell: (entry) => <button type="button" className="font-medium text-primary hover:underline" onClick={() => setOpen(entry.id)}>{entry.recordRef}</button> }, { key: 'kind', header: 'Kind', value: (entry) => APPROVAL_LABEL[entry.kind] }, { key: 'title', header: 'Request', value: (entry) => entry.title, cell: (entry) => <span className="block max-w-sm truncate">{entry.title}</span> }, { key: 'hotel', header: 'Hotel', value: (entry) => hotel.hotelName(entry.hotelId) },
          { key: 'amount', header: 'Amount', type: 'money', value: (entry) => entry.amount || null }, { key: 'by', header: 'Requested by', value: (entry) => entry.requestedByName }, { key: 'at', header: 'Requested', type: 'date', value: (entry) => entry.createdAt }, { key: 'level', header: 'Level', value: (entry) => (entry.status === 'pending' ? entry.levels[entry.level]?.name : null) },
          { key: 'status', header: 'Status', mobile: 'aside', value: (entry) => words(entry.status), cell: (entry) => <StateBadge state={entry.status} /> },
        ]}
      />
      {open && !loading && !looking && (row ? <DecideDialog key={row.updatedAt} row={row} onClose={() => setOpen(null)} reload={async () => { await Promise.all([reload(), pending.reload(), decided.reload()]); setOpen(null); }} /> : <FormDialog open onOpenChange={() => setOpen(null)} title="Request"><Empty>That request was not found, or is not yours to see.</Empty></FormDialog>)}
    </Page>
  );
}

function DecideDialog({ row, onClose, reload }: { row: Row; onClose: () => void; reload: () => Promise<void> }) {
  const hotel = useHotel();
  const [decision, setDecision] = useState<boolean | null>(null);
  if (decision !== null) return <StepDialog title={`${decision ? 'Approve' : 'Reject'} ${row.recordRef}`} submitLabel={decision ? 'Approve' : 'Reject'} destructive={!decision} path={`approvals/${row.id}`} body={{ approve: decision }} hotelId={row.hotelId} fields={[noteField(decision ? 'Remarks' : 'Reason', !decision)]} onClose={() => setDecision(null)} onDone={reload} />;
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={`${APPROVAL_LABEL[row.kind]} ${row.recordRef}`} size="lg" footer={<div className="flex flex-wrap justify-end gap-2">{row.canDecide && <><Button type="button" onClick={() => setDecision(true)}>Approve</Button><Button type="button" variant="destructive" onClick={() => setDecision(false)}>Reject</Button></>}<Button type="button" variant="outline" onClick={onClose}>Close</Button></div>}>
      <p className="break-words text-sm font-medium">{row.title}</p>
      <Facts items={[['Status', <StateBadge key="s" state={row.status} />], ['Hotel', hotel.hotelName(row.hotelId)], ['Amount', row.amount ? money(row.amount) : null], ['Requested', `${day(row.createdAt)}, ${row.requestedByName}`], ...(row.status === 'pending' ? [['Waiting with', row.waitingWith.map(hotel.userName).filter(Boolean).join(', ') || 'Anyone who may approve']] as [string, string][] : []), ['Record', <TextLink key="r" href={link(row.kind, row.recordId)}>Open {row.recordRef}</TextLink>]]} />
      {row.status === 'pending' && !row.canDecide && row.requestedById === hotel.me.id && <p className="text-sm text-muted-foreground">You raised this request, so it waits for someone else.</p>}
      <MiniTable rows={row.levels} keyOf={(_, index) => String(index)} columns={[{ header: 'Level', cell: (level) => level.name }, { header: 'Decision', cell: (_, index) => { const made = row.decisions.find((entry) => entry.level === index); return made ? words(made.decision) : index === row.level && row.status === 'pending' ? 'Waiting' : '—'; } }, { header: 'By', cell: (_, index) => row.decisions.find((entry) => entry.level === index)?.byName ?? '—' }, { header: 'When', cell: (_, index) => moment(row.decisions.find((entry) => entry.level === index)?.at) }, { header: 'Remarks', cell: (_, index) => row.decisions.find((entry) => entry.level === index)?.note ?? '—' }]} />
    </FormDialog>
  );
}
