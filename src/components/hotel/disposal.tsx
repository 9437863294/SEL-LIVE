'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { FormDialog } from '@/components/shared/form-dialog';
import type { DisposalRequest } from '@/lib/hotel/types';
import { useHotelQuery } from './api';
import { ConditionBadge, day, Empty, Facts, Files, money, noteField, Panel, RecordDialog, RecordHistoryPanel, shortMoney, StateBadge, StepDialog, Strip, words } from './kit';
import { HOME, Page, TextLink, useOpenId } from './page';
import { useHotel } from './provider';
import { Register } from './register';

type Row = DisposalRequest & { hotel: string };
const total = (rows: Row[], pick: (row: Row) => number | null) => rows.reduce((sum, row) => sum + (pick(row) ?? 0), 0);

export function DisposalScreen() {
  const hotel = useHotel();
  const params = useSearchParams();
  const { data, error, loading, reload } = useHotelQuery<{ rows: Row[] }>(hotel.at('disposals'));
  const [adding, setAdding] = useState(params?.get('new') === '1');
  const [open, setOpen] = useOpenId();
  const row = data?.rows.find((entry) => entry.id === open);
  const asset = params?.get('asset') ?? null;
  return (
    <Page title="Disposal and replacement" icon={Trash2} actions={hotel.can('disposal.create') && <Button onClick={() => setAdding(true)}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />New request</Button>}>
      <Register<Row>
        page="disposal" rows={data?.rows ?? null} loading={loading} error={error} retry={reload} empty="No disposal or replacement has been requested." exportName="Disposals" canExport={hotel.can('reports.export')} onOpen={(entry) => setOpen(entry.id)}
        search={(entry) => `${entry.number} ${entry.assetCode} ${entry.assetName} ${entry.reason} ${entry.buyer ?? ''} ${entry.hotel}`} searchPlaceholder="Number, asset, reason…"
        filters={[{ key: 'status', label: 'Status', options: ['requested', 'approved', 'completed', 'rejected', 'cancelled'].map((status) => ({ value: status, label: words(status) })), test: (entry, value) => entry.status === value }, { key: 'kind', label: 'Request', options: ['Disposal', 'Replacement'].map((kind) => ({ value: kind, label: kind })), test: (entry, value) => entry.kind === value }]}
        above={(shown) => { const done = shown.filter((entry) => entry.status === 'completed'); return <Strip items={[{ label: 'Requests', value: shown.length }, { label: 'To authorise', value: shown.filter((entry) => entry.status === 'requested').length }, { label: 'To carry out', value: shown.filter((entry) => entry.status === 'approved').length }, { label: 'Disposed, at cost', value: shortMoney(total(done, (entry) => entry.purchaseValue)) }, { label: 'Proceeds', value: shortMoney(total(done, (entry) => entry.proceeds)) }]} />; }}
        columns={[
          { key: 'number', header: 'Number', value: (entry) => entry.number, cell: (entry) => <button type="button" className="font-medium text-primary hover:underline" onClick={() => setOpen(entry.id)}>{entry.number}</button> }, { key: 'date', header: 'Requested', type: 'date', value: (entry) => entry.createdAt },
          { key: 'code', header: 'Asset code', value: (entry) => entry.assetCode }, { key: 'asset', header: 'Asset', value: (entry) => entry.assetName }, { key: 'hotel', header: 'Hotel', value: (entry) => entry.hotel, extra: Boolean(hotel.hotelId) }, { key: 'kind', header: 'Request', value: (entry) => entry.kind }, { key: 'method', header: 'Method', value: (entry) => entry.method },
          { key: 'cost', header: 'Purchase value', type: 'money', value: (entry) => entry.purchaseValue }, { key: 'repairs', header: 'Repair cost', type: 'money', value: (entry) => entry.repairCost }, { key: 'replacement', header: 'Replacement cost', type: 'money', value: (entry) => entry.replacementCost, extra: true }, { key: 'proceeds', header: 'Proceeds', type: 'money', value: (entry) => entry.proceeds }, { key: 'by', header: 'Requested by', value: (entry) => entry.createdByName, extra: true }, { key: 'disposed', header: 'Disposed on', type: 'date', value: (entry) => entry.disposedOn },
          { key: 'status', header: 'Status', mobile: 'aside', value: (entry) => words(entry.status), cell: (entry) => <StateBadge state={entry.status} /> },
        ]}
      />
      {adding && <RecordDialog form="disposal" title="Dispose of or replace an asset" path="disposals" hotelId={hotel.hotelId} pickHotel defaults={{ assetId: asset, kind: 'Disposal', files: [] }} onClose={() => setAdding(false)} onSaved={reload} />}
      {open && !loading && (row ? <DisposalDialog key={row.updatedAt} row={row} onClose={() => setOpen(null)} reload={reload} /> : data && <FormDialog open onOpenChange={() => setOpen(null)} title="Request"><Empty>That request was not found, or belongs to a hotel that is not shown.</Empty></FormDialog>)}
    </Page>
  );
}

function DisposalDialog({ row, onClose, reload }: { row: Row; onClose: () => void; reload: () => Promise<void> }) {
  const hotel = useHotel();
  const [step, setStep] = useState<'complete' | 'cancel' | null>(null);
  const approver = hotel.can('disposal.approve', row.hotelId);
  if (step === 'complete') return <StepDialog title={`Carry out ${row.number}`} submitLabel="Record disposal" path={`disposals/${row.id}`} body={{ action: 'complete' }} hotelId={row.hotelId} defaults={{ disposedOn: hotel.today, files: [] }} onClose={() => setStep(null)} onDone={reload} fields={[{ key: 'disposedOn', label: 'Disposed on', type: 'date', required: true }, { key: 'proceeds', label: 'Amount received', type: 'money', min: 0 }, { key: 'buyer', label: 'Buyer or receiver', type: 'text', required: row.method === 'Sale' }, { key: 'paymentReference', label: 'Payment or receipt reference', type: 'text', help: 'The receipt itself is entered in accounts; this only refers to it.' }, { key: 'files', label: 'Documents', type: 'files', wide: true }]} />;
  if (step === 'cancel') return <StepDialog title={`Cancel ${row.number}`} submitLabel="Cancel request" destructive path={`disposals/${row.id}`} body={{ action: 'cancel' }} hotelId={row.hotelId} fields={[noteField()]} onClose={() => setStep(null)} onDone={reload} />;
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={`${row.kind} ${row.number}`} size="xl" footer={<div className="flex flex-wrap justify-end gap-2">
      {row.status === 'approved' && approver && <Button type="button" onClick={() => setStep('complete')}>Carry out</Button>}
      {['requested', 'approved'].includes(row.status) && (approver || row.createdById === hotel.me.id) && <Button type="button" variant="outline" onClick={() => setStep('cancel')}>Cancel request</Button>}
      <Button type="button" variant="outline" onClick={onClose}>Close</Button>
    </div>}>
      <Facts items={[['Status', <StateBadge key="s" state={row.status} />], ['Asset', <TextLink key="a" href={`${HOME}/assets/${row.assetId}`}>{row.assetCode} {row.assetName}</TextLink>], ['Hotel', row.hotel], ['Condition', <ConditionBadge key="c" condition={row.condition} />], ['Method', row.method], ['Requested', `${day(row.createdAt)}, ${row.createdByName}`], ['Purchase value', money(row.purchaseValue)], ['Repair cost so far', money(row.repairCost)], ['Salvage value', money(row.salvageValue)], ['Replacement cost', money(row.replacementCost)], ['Disposed on', row.disposedOn ? day(row.disposedOn) : null], ['Amount received', money(row.proceeds)], ['Buyer or receiver', row.buyer], ['Payment reference', row.paymentReference]]} />
      <Panel title="Reason"><p className="whitespace-pre-wrap break-words text-sm">{row.reason}</p></Panel>
      {row.inspectionReport && <Panel title="Inspection report"><p className="whitespace-pre-wrap break-words text-sm">{row.inspectionReport}</p></Panel>}
      {row.files?.length > 0 && <Files files={row.files} />}
      <details><summary className="cursor-pointer text-sm font-medium">History</summary><div className="mt-3"><RecordHistoryPanel recordId={row.id} /></div></details>
    </FormDialog>
  );
}
