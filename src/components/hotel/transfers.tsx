'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowLeftRight, Plus, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FormDialog } from '@/components/shared/form-dialog';
import { TRANSFER_FLOW, type TransferAction } from '@/lib/hotel/domain';
import { CONDITIONS, type AssetTransfer, type Condition } from '@/lib/hotel/types';
import { hotelSend, useHotelQuery } from './api';
import { day, Empty, Facts, Files, FormFields, HotelField, LoadError, Loading, moment, noteField, Picker, RecordHistoryPanel, StateBadge, StepDialog, Strip, Tick, useForm, useOptions, words } from './kit';
import { HOME, MiniTable, Page, TextLink, useOpenId } from './page';
import { useHotel } from './provider';
import { ScanButton } from './qr';
import { Register } from './register';

type Row = AssetTransfer & { fromLabel: string; toLabel: string };
const OPEN = ['requested', 'approved', 'dispatched', 'in_transit', 'received', 'discrepancy'];

export function TransfersScreen() {
  const hotel = useHotel();
  const params = useSearchParams();
  const { data, error, loading, reload } = useHotelQuery<{ rows: Row[] }>(hotel.at('transfers'));
  const [adding, setAdding] = useState(params?.get('new') === '1');
  const [open, setOpen] = useOpenId();
  const row = data?.rows.find((entry) => entry.id === open);
  return (
    <Page title="Asset transfers" icon={ArrowLeftRight} actions={hotel.can('transfers.create') && <Button onClick={() => setAdding(true)}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />New transfer</Button>}>
      <Register<Row>
        page="transfers" rows={data?.rows ?? null} loading={loading} error={error} retry={reload} empty="No transfers yet." exportName="Asset transfers" canExport={hotel.can('reports.export')} onOpen={(entry) => setOpen(entry.id)}
        search={(entry) => `${entry.number} ${entry.fromLabel} ${entry.toLabel} ${entry.reason} ${entry.lines.map((line) => `${line.code} ${line.name}`).join(' ')}`} searchPlaceholder="Number, asset, place…"
        filters={[{ key: 'status', label: 'Status', options: ['draft', ...OPEN, 'completed', 'rejected', 'cancelled'].map((status) => ({ value: status, label: words(status) })), test: (entry, value) => entry.status === value }, { key: 'open', label: 'Stage', options: [{ value: '1', label: 'Pending' }], test: (entry) => OPEN.includes(entry.status) }]}
        above={(shown) => <Strip items={[{ label: 'Transfers', value: shown.length }, { label: 'To approve', value: shown.filter((entry) => entry.status === 'requested').length }, { label: 'On the way', value: shown.filter((entry) => ['dispatched', 'in_transit'].includes(entry.status)).length }, { label: 'With a difference', value: shown.filter((entry) => entry.status === 'discrepancy').length, tone: 'danger' }]} />}
        columns={[
          { key: 'number', header: 'Number', value: (entry) => entry.number, cell: (entry) => <button type="button" className="font-medium text-primary hover:underline" onClick={() => setOpen(entry.id)}>{entry.number}</button> }, { key: 'date', header: 'Raised', type: 'date', value: (entry) => entry.createdAt },
          { key: 'assets', header: 'Assets', value: (entry) => entry.lines.map((line) => line.code).join(', '), cell: (entry) => <span className="block max-w-xs truncate">{entry.lines.length === 1 ? `${entry.lines[0].code} ${entry.lines[0].name}` : `${entry.lines.length} assets`}</span> },
          { key: 'from', header: 'From', value: (entry) => entry.fromLabel }, { key: 'to', header: 'To', value: (entry) => entry.toLabel }, { key: 'reason', header: 'Reason', value: (entry) => entry.reason, extra: true }, { key: 'by', header: 'Requested by', value: (entry) => entry.createdByName }, { key: 'dispatched', header: 'Dispatched', type: 'date', value: (entry) => entry.dispatchedAt, extra: true }, { key: 'received', header: 'Received', type: 'date', value: (entry) => entry.receivedAt, extra: true },
          { key: 'status', header: 'Status', mobile: 'aside', value: (entry) => words(entry.status), cell: (entry) => <StateBadge state={entry.status} /> },
        ]}
      />
      {adding && <NewTransfer first={(params?.get('assets') ?? '').split(',').filter(Boolean)} onClose={() => setAdding(false)} onDone={reload} />}
      {open && !loading && (row ? <TransferDialog key={row.updatedAt} row={row} onClose={() => setOpen(null)} reload={reload} /> : data && <FormDialog open onOpenChange={() => setOpen(null)} title="Transfer"><Empty>That transfer was not found, or belongs to a hotel that is not shown.</Empty></FormDialog>)}
    </Page>
  );
}

interface Free { id: string; code: string; name: string; quantity: number; tracking: string; condition: Condition; locationId: string | null; atVendorId: string | null }
/** `to` opens it ready to bring assets to that place. */
export function NewTransfer({ first = [], to, onClose, onDone }: { first?: string[]; to?: { hotelId: string; locationId: string }; onClose: () => void; onDone: (transfer: AssetTransfer) => void | Promise<void> }) {
  const hotel = useHotel();
  const [from, setFrom] = useState(hotel.hotelId ?? to?.hotelId ?? null);
  const { data, error, loading, reload } = useHotelQuery<{ rows: Free[] }>(from ? `transfers/available?hotelId=${from}` : null);
  const [picked, setPicked] = useState<{ assetId: string; quantity: string; condition: string }[]>(first.map((assetId) => ({ assetId, quantity: '', condition: '' })));
  const [kind, setKind] = useState<'location' | 'vendor'>('location');
  const [target, setTarget] = useState<string | null>(to?.hotelId ?? hotel.hotelId);
  const { values, errors, set, busy, submit } = useForm({ locationId: to?.locationId ?? null, photos: [], documents: [] });
  const options = useOptions(target);
  const free = new Map((data?.rows ?? []).map((asset) => [asset.id, asset]));
  const chosen = picked.filter((line) => free.has(line.assetId));
  const lost = data ? picked.length - chosen.length : 0;
  const add = (assetId: string) => setPicked((old) => (old.some((line) => line.assetId === assetId) ? old : [...old, { assetId, quantity: '', condition: '' }]));
  const change = (assetId: string, patch: Partial<(typeof picked)[number]>) => setPicked(picked.map((line) => (line.assetId === assetId ? { ...line, ...patch } : line)));
  const save = async (draft: boolean) => {
    const result = await submit((clientRequestId) => hotelSend<{ transfer: AssetTransfer }>('POST', 'transfers', {
      lines: chosen.map((line) => { const asset = free.get(line.assetId)!; return { assetId: line.assetId, quantity: Number(line.quantity || asset.quantity), condition: line.condition || asset.condition }; }),
      to: kind === 'vendor' ? { kind, vendorId: values.vendorId } : { kind, locationId: values.locationId }, reason: values.reason, photos: values.photos, documents: values.documents, draft, clientRequestId,
    }), draft ? 'Draft saved' : 'Transfer requested');
    if (result) { await onDone(result.transfer); onClose(); }
  };
  const hotels = [...hotel.hotels.filter((entry) => entry.active), ...hotel.otherHotels].map((entry) => ({ value: entry.id, label: entry.name, hint: entry.code }));
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title="New transfer" size="xl" sheet submitting={busy} submitLabel="Request transfer" submitDisabled={!chosen.length} onSubmit={() => save(false)}>
      {!hotel.hotelId && <div className="max-w-md"><HotelField value={from} onChange={(id) => { setFrom(id); if (!to) setTarget(id); setPicked([]); }} /></div>}
      {from && (loading ? <Loading /> : error ? <LoadError message={error} retry={reload} /> : (
        <div className="space-y-3">
          <Label htmlFor="transfer-asset">Assets</Label>
          <div className="flex gap-2"><div className="min-w-0 flex-1"><Picker id="transfer-asset" value={null} placeholder="Add an asset" options={(data?.rows ?? []).filter((asset) => !picked.some((line) => line.assetId === asset.id) && !(to && !asset.atVendorId && asset.locationId === to.locationId)).map((asset) => ({ value: asset.id, label: `${asset.code} ${asset.name}`, hint: asset.atVendorId ? `With ${hotel.vendorName(asset.atVendorId)}` : hotel.place(asset.locationId) }))} onChange={(id) => id && add(id)} /></div><ScanButton onFound={add} /></div>
          {lost > 0 && <p className="text-sm text-amber-700">{lost} of the chosen assets cannot be transferred now: already on a transfer or disposal, or missing.</p>}
          {chosen.map((line) => {
            const asset = free.get(line.assetId)!;
            return (
              <div key={line.assetId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_8rem_10rem_auto]">
                <div className="min-w-0"><p className="truncate text-sm font-medium">{asset.code} {asset.name}</p><p className="truncate text-xs text-muted-foreground">{asset.atVendorId ? `With ${hotel.vendorName(asset.atVendorId)}` : hotel.place(asset.locationId) || 'No place yet'}</p></div>
                <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${asset.code}`} className="sm:order-last" onClick={() => setPicked(picked.filter((entry) => entry.assetId !== line.assetId))}><X className="h-4 w-4" aria-hidden="true" /></Button>
                {asset.tracking === 'quantity' ? <Input aria-label={`Quantity of ${asset.code}`} type="number" min={1} max={asset.quantity} value={line.quantity || String(asset.quantity)} onChange={(event) => change(line.assetId, { quantity: event.target.value })} /> : <span className="hidden sm:block" />}
                <Picker value={line.condition || asset.condition} clearable={false} options={CONDITIONS.map((condition) => ({ value: condition, label: condition }))} onChange={(condition) => condition && change(line.assetId, { condition })} />
              </div>
            );
          })}
        </div>
      ))}
      <fieldset className="space-y-3"><legend className="mb-2 text-sm font-medium">Send to</legend>
        <div className="flex gap-2">{([['location', 'A hotel'], ['vendor', 'A vendor']] as const).map(([key, label]) => <Button key={key} type="button" size="sm" variant={kind === key ? 'default' : 'outline'} aria-pressed={kind === key} onClick={() => setKind(key)}>{label}</Button>)}</div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {kind === 'location' ? <>
            <div className="space-y-1.5"><Label htmlFor="to-hotel">Hotel</Label><Picker id="to-hotel" clearable={false} value={target} options={hotels} onChange={(id) => { setTarget(id); set('locationId', null); }} /></div>
            <div className="space-y-1.5"><Label htmlFor="to-place">Room, area or store</Label><Picker id="to-place" clearable={false} disabled={!target} value={(values.locationId as string) ?? null} options={options.locations} onChange={(id) => set('locationId', id)} invalid={Boolean(errors.to)} />{target && !options.locations.length && <p className="text-xs text-muted-foreground">This hotel has no places yet.</p>}</div>
          </> : <div className="space-y-1.5"><Label htmlFor="to-vendor">Vendor</Label><Picker id="to-vendor" clearable={false} value={(values.vendorId as string) ?? null} options={options.vendors} onChange={(id) => set('vendorId', id)} invalid={Boolean(errors.to)} /></div>}
        </div>
        {errors.to && <p role="alert" className="text-xs text-rose-600">{errors.to}</p>}
      </fieldset>
      <FormFields fields={[{ key: 'reason', label: 'Reason', type: 'textarea', required: true, wide: true }, { key: 'photos', label: 'Photos before sending', type: 'files' }, { key: 'documents', label: 'Documents', type: 'files' }]} values={values} errors={errors} onChange={set} hotelId={from} />
      <Button type="button" variant="ghost" size="sm" disabled={busy || !chosen.length} onClick={() => void save(true)}>Save as draft</Button>
    </FormDialog>
  );
}

function TransferDialog({ row, onClose, reload }: { row: Row; onClose: () => void; reload: () => Promise<void> }) {
  const hotel = useHotel();
  const [step, setStep] = useState<TransferAction | null>(null);
  const [arrived, setArrived] = useState(row.lines.map((line) => ({ assetId: line.assetId, received: true, quantity: String(line.quantity), condition: line.conditionBefore as string, note: '' })));
  const receiver = row.to.hotelId ?? row.hotelId;
  const allowed: Record<TransferAction, boolean> = { submit: hotel.can('transfers.create', row.hotelId), cancel: row.createdById === hotel.me.id || hotel.can('transfers.approve', row.hotelId), dispatch: hotel.can('transfers.dispatch', row.hotelId), transit: hotel.can('transfers.dispatch', row.hotelId), receive: hotel.can('transfers.receive', receiver), complete: hotel.can('transfers.receive', receiver), resolve: hotel.can('transfers.approve', row.hotelId) };
  const steps = (Object.keys(TRANSFER_FLOW) as TransferAction[]).filter((action) => allowed[action] && (TRANSFER_FLOW[action].from as readonly string[]).includes(row.status));
  if (step) {
    const change = (index: number, patch: Partial<(typeof arrived)[number]>) => setArrived(arrived.map((line, at) => (at === index ? { ...line, ...patch } : line)));
    return (
      <StepDialog title={`${TRANSFER_FLOW[step].label} ${row.number}`} submitLabel={TRANSFER_FLOW[step].label} destructive={step === 'cancel'} size={step === 'receive' ? 'xl' : 'md'} hotelId={receiver} path={`transfers/${row.id}`} body={() => ({ action: step, ...(step === 'receive' ? { lines: arrived } : {}) })} onClose={() => setStep(null)} onDone={reload} defaults={{ photos: [], documents: [] }}
        fields={[noteField(step === 'receive' ? 'What did not arrive as sent' : step === 'resolve' ? 'How the difference was settled' : step === 'cancel' ? 'Reason' : 'Note', step === 'cancel' || step === 'resolve'), ...(step === 'dispatch' || step === 'receive' ? [{ key: 'photos', label: 'Photos', type: 'files' as const }, { key: 'documents', label: 'Documents', type: 'files' as const }] : [])]}>
        {step === 'receive' && <div className="space-y-2">{row.lines.map((line, index) => (
          <div key={line.assetId} className="space-y-2 rounded-md border p-3">
            <Tick checked={arrived[index].received} onChange={(received) => change(index, { received })} label={`${line.code} ${line.name}`} />
            {arrived[index].received && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{line.quantity > 1 && <Input aria-label="Quantity received" type="number" min={0} max={line.quantity} value={arrived[index].quantity} onChange={(event) => change(index, { quantity: event.target.value })} />}<Picker value={arrived[index].condition} clearable={false} options={CONDITIONS.map((condition) => ({ value: condition, label: condition }))} onChange={(condition) => condition && change(index, { condition })} /></div>}
            <Input aria-label={`Note on ${line.code}`} placeholder="Note" value={arrived[index].note} onChange={(event) => change(index, { note: event.target.value })} />
          </div>
        ))}</div>}
      </StepDialog>
    );
  }
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={`Transfer ${row.number}`} size="xl" footer={<div className="flex flex-wrap justify-end gap-2">{steps.map((action) => <Button key={action} type="button" variant={action === 'cancel' ? 'outline' : 'default'} onClick={() => setStep(action)}>{TRANSFER_FLOW[action].label}</Button>)}<Button type="button" variant="outline" onClick={onClose}>Close</Button></div>}>
      <Facts items={[['Status', <StateBadge key="s" state={row.status} />], ['From', row.fromLabel], ['To', row.toLabel], ['Raised', `${day(row.createdAt)}, ${row.createdByName}`], ['Approved by', row.approvedByName], ['Dispatched', row.dispatchedAt ? `${moment(row.dispatchedAt)}, ${row.dispatchedByName}` : null], ['Received', row.receivedAt ? `${moment(row.receivedAt)}, ${row.receivedByName}` : null], ['Completed', row.completedAt ? moment(row.completedAt) : null], ['Reason', row.reason], ['Difference', row.discrepancyNote]]} />
      <MiniTable rows={row.lines} keyOf={(line) => line.assetId} columns={[{ header: 'Code', cell: (line) => <TextLink href={`${HOME}/assets/${line.assetId}`}>{line.code}</TextLink> }, { header: 'Asset', cell: (line) => line.name }, { header: 'From', cell: (line) => hotel.place(line.fromLocationId) || '—' }, { header: 'Sent', right: true, cell: (line) => line.quantity }, { header: 'Received', right: true, cell: (line) => (line.received === null ? '—' : (line.receivedQuantity ?? 0)) }, { header: 'Condition sent', cell: (line) => line.conditionBefore }, { header: 'Condition received', cell: (line) => line.conditionAfter ?? '—' }, { header: 'Note', cell: (line) => line.note ?? '—' }]} />
      {(row.photos.length > 0 || row.documents.length > 0) && <Files files={[...row.photos, ...row.documents]} />}
      <details><summary className="cursor-pointer text-sm font-medium">History</summary><div className="mt-3"><RecordHistoryPanel recordId={row.id} /></div></details>
    </FormDialog>
  );
}
