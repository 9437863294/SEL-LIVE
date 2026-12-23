'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Boxes, Plus } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { FormDialog } from '@/components/shared/form-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import type { HotelAction } from '@/lib/hotel/access';
import { openQuantity, STOCK_FLOW, type StockAction } from '@/lib/hotel/domain';
import type { FieldDef, FormValues } from '@/lib/hotel/forms';
import { addDays, MOVEMENT_LABEL, STOCK_DOC_LABEL, type LedgerEntry, type StockDocType, type StockDocument, type StockItem } from '@/lib/hotel/types';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { HotelApiError, hotelSend, useHotelQuery } from './api';
import { blankLine, day, Empty, Facts, Files, FormFields, HotelField, LinesEditor, moment, money, number, noteField, Picker, RecordDialog, RecordHistoryPanel, sendLines, StateBadge, StepDialog, Strip, Tick, useForm, type LineDraft } from './kit';
import { HOME, MiniTable, Page, TextLink, useOpenId } from './page';
import { placeColumns, placeFilters } from './places';
import { useHotel } from './provider';
import { Register, type Column } from './register';

const BASE = `${HOME}/inventory`;
export interface StockRow { id: string; hotelId: string; hotel: string; storeId: string; store: string; itemId: string; onHand: number; reserved: number; available: number; averageCost: number; value: number; lastMovementAt: string; lastIssueAt: string | null; level: 'out' | 'minimum' | 'reorder' | null; opening: number; received: number; issued: number; returned: number; transferIn: number; transferOut: number; damaged: number; adjusted: number }
interface Summary { rows: StockRow[] }

/** The section's pages, on one line under the title; each shows only where it is allowed. */
function Sections() {
  const pathname = usePathname() ?? '';
  const view = useSearchParams()?.get('view');
  const here = pathname === BASE ? (view === 'requests' ? 'requests' : view === 'items' ? 'items' : '') : view === 'adjustments' ? '/adjustments' : pathname.slice(BASE.length);
  const links: [string, string, string][] = [['', 'Stock', BASE], ['requests', 'Requests', `${BASE}?view=requests`], ['/receipts', 'Receipts', `${BASE}/receipts`], ['/issues', 'Issues', `${BASE}/issues`], ['/returns', 'Returns', `${BASE}/returns`], ['/adjustments', 'Adjustments', `${BASE}/adjustments`], ['/ledger', 'Ledger', `${BASE}/ledger`], ['items', 'Items', `${BASE}?view=items`]];
  return <nav aria-label="Inventory" className="mb-4 flex gap-1 overflow-x-auto border-b">{links.map(([key, label, href]) => <Link key={key} href={href} aria-current={here === key ? 'page' : undefined} className={cn('whitespace-nowrap border-b-2 px-3 py-2 text-sm', here === key ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>{label}</Link>)}</nav>;
}

export function InventoryScreen() {
  const view = useSearchParams()?.get('view');
  if (view === 'requests') return <DocumentsScreen kind="requests" />;
  if (view === 'adjustments') return <DocumentsScreen kind="adjustments" />;
  if (view === 'items') return <ItemsScreen />;
  return <StockScreen />;
}

function StockScreen() {
  const hotel = useHotel();
  const { data, error, loading, reload } = useHotelQuery<Summary>(hotel.at('stock'));
  const [entry, setEntry] = useState<StockDocType | null>(null);
  const low = new Set((data?.rows ?? []).filter((row) => row.level).map((row) => `${row.hotelId}|${row.itemId}`)).size;
  const item = (row: StockRow) => hotel.itemOf(row.itemId);
  const LEVEL = { out: ['Out of stock', 'danger'], minimum: ['Below minimum', 'danger'], reorder: ['Reorder', 'warning'] } as const;
  const bucket = (key: keyof StockRow & string, header: string): Column<StockRow> => ({ key, header, type: 'number', value: (row) => row[key] as number, extra: true });
  return (
    <Page title="Inventory" icon={Boxes} actions={<>
      {hotel.can('stock.adjust') && <Button variant="outline" onClick={() => setEntry('opening')}>Opening stock</Button>}
      {hotel.can('stock.issue') && <Button variant="outline" onClick={() => setEntry('reservation')}>Reserve</Button>}
      {hotel.can('stock.receive') && <Button onClick={() => setEntry('receipt')}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Receive stock</Button>}
    </>}>
      <Sections />
      <Register<StockRow>
        page="stock" rows={data?.rows ?? null} loading={loading} error={error} retry={reload} empty="No stock yet. Add items and a store, then enter opening stock or a receipt." exportName="Stock" canExport={hotel.can('reports.export')}
        search={(row) => `${item(row)?.name ?? ''} ${item(row)?.code ?? ''} ${row.store} ${row.hotel}`} searchPlaceholder="Item, code, store…"
        href={(row) => `${BASE}/ledger?itemId=${row.itemId}&hotel=${row.hotelId}`}
        filters={[
          { key: 'store', label: 'Store', options: hotel.locations.filter((place) => place.type === 'store' && (!hotel.hotelId || place.hotelId === hotel.hotelId)).map((place) => ({ value: place.id, label: `${hotel.hotelId ? '' : `${hotel.hotelName(place.hotelId)} › `}${hotel.place(place.id)}` })), test: (row, value) => row.storeId === value },
          { key: 'group', label: 'Group', options: [...new Set(hotel.items.map((entry) => entry.group))].sort().map((group) => ({ value: group, label: group })), test: (row, value) => item(row)?.group === value },
          { key: 'low', label: 'Level', options: [{ value: '1', label: 'Low stock' }], test: (row) => Boolean(row.level) },
        ]}
        above={(shown) => <Strip items={[{ label: 'Lines', value: shown.length }, { label: 'Stock value', value: money(shown.reduce((all, row) => all + row.value, 0)) }, { label: 'Reserved', value: number(shown.reduce((all, row) => all + row.reserved, 0)) }, { label: 'Items low', value: low, tone: low ? 'warning' : undefined }]} />}
        columns={[
          { key: 'item', header: 'Item', value: (row) => item(row)?.name ?? '' }, { key: 'code', header: 'Code', value: (row) => item(row)?.code }, { key: 'group', header: 'Group', value: (row) => item(row)?.group, extra: true },
          ...(hotel.hotelId ? [] : [{ key: 'hotel', header: 'Hotel', value: (row: StockRow) => row.hotel }]), { key: 'store', header: 'Store', value: (row) => row.store },
          { key: 'onHand', header: 'On hand', type: 'number', value: (row) => row.onHand }, { key: 'reserved', header: 'Reserved', type: 'number', value: (row) => row.reserved }, { key: 'available', header: 'Available', type: 'number', value: (row) => row.available }, { key: 'unit', header: 'Unit', value: (row) => item(row)?.unit },
          { key: 'level', header: 'Level', mobile: 'aside', value: (row) => (row.level ? LEVEL[row.level][0] : 'Enough'), cell: (row) => <StatusBadge tone={row.level ? LEVEL[row.level][1] : 'success'}>{row.level ? LEVEL[row.level][0] : 'Enough'}</StatusBadge> },
          { key: 'averageCost', header: 'Average cost', type: 'money', value: (row) => row.averageCost }, { key: 'value', header: 'Value', type: 'money', value: (row) => row.value },
          bucket('opening', 'Opening'), bucket('received', 'Received'), bucket('issued', 'Issued'), bucket('returned', 'Returned'), bucket('transferIn', 'Transferred in'), bucket('transferOut', 'Transferred out'), bucket('damaged', 'Damaged'), bucket('adjusted', 'Adjusted'),
          { key: 'lastIssueAt', header: 'Last issued', type: 'date', value: (row) => row.lastIssueAt, extra: true },
        ]}
      />
      {entry && <EntryDialog type={entry} onClose={() => setEntry(null)} onDone={reload} />}
    </Page>
  );
}

/* ── items ── */

function ItemsScreen() {
  const hotel = useHotel();
  const [dialog, setDialog] = useState<StockItem | 'new' | null>(null);
  const edit = hotel.can('stock.edit', null);
  return (
    <Page title="Stock items" icon={Boxes} back={BASE} path={[{ label: 'Inventory', href: BASE }]} actions={edit && <Button onClick={() => setDialog('new')}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add item</Button>}>
      <Sections />
      <Register<StockItem>
        page="items" rows={hotel.items} loading={false} error={null} empty="No stock items yet." exportName="Stock items" canExport={hotel.can('reports.export')} onOpen={edit ? setDialog : undefined}
        search={(row) => `${row.code} ${row.name} ${row.group}`}
        filters={[{ key: 'group', label: 'Group', options: [...new Set(hotel.items.map((entry) => entry.group))].sort().map((group) => ({ value: group, label: group })), test: (row, value) => row.group === value }]}
        columns={[
          { key: 'name', header: 'Item', value: (row) => row.name }, { key: 'code', header: 'Code', value: (row) => row.code }, { key: 'group', header: 'Group', value: (row) => row.group }, { key: 'unit', header: 'Unit', value: (row) => row.unit }, { key: 'minimumLevel', header: 'Minimum', type: 'number', value: (row) => row.minimumLevel }, { key: 'reorderLevel', header: 'Reorder at', type: 'number', value: (row) => row.reorderLevel }, { key: 'reorderQuantity', header: 'Reorder quantity', type: 'number', value: (row) => row.reorderQuantity }, { key: 'standardRate', header: 'Standard rate', type: 'money', value: (row) => row.standardRate }, { key: 'vendor', header: 'Preferred supplier', value: (row) => hotel.vendorName(row.preferredVendorId) }, { key: 'active', header: 'Status', mobile: 'aside', value: (row) => (row.active ? 'Active' : 'Inactive'), cell: (row) => <StatusBadge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Active' : 'Inactive'}</StatusBadge> },
        ]}
      />
      {dialog && <RecordDialog form="item" title={dialog === 'new' ? 'Add stock item' : `Edit ${dialog.name}`} path="items" record={dialog === 'new' ? null : (dialog as unknown as FormValues)} hotelId={hotel.hotelId} onClose={() => setDialog(null)} onSaved={hotel.reload} />}
    </Page>
  );
}

/* ── making an entry ── */

const STORE: FieldDef = { key: 'storeId', label: 'Store', type: 'select', required: true };
const REASON: FieldDef = { key: 'reason', label: 'Reason', type: 'textarea', required: true, wide: true };
const REMARKS: FieldDef = { key: 'remarks', label: 'Remarks', type: 'textarea', wide: true };
const FILES: FieldDef = { key: 'files', label: 'Documents', type: 'files', wide: true };
const DATE: FieldDef = { key: 'date', label: 'Date', type: 'date', required: true };
const ENTRY_FIELDS: Record<StockDocType, FieldDef[]> = {
  opening: [DATE, REMARKS],
  receipt: [DATE, { key: 'vendorId', label: 'Supplier', type: 'vendor' }, { key: 'poReference', label: 'Purchase order no.', type: 'text' }, { key: 'invoiceNumber', label: 'Invoice no.', type: 'text' }, { key: 'invoiceAmount', label: 'Invoice amount', type: 'money', min: 0 }, { key: 'paymentReference', label: 'Payment reference', type: 'text' }, REMARKS, FILES],
  issue: [DATE, { key: 'locationId', label: 'For room or place', type: 'location' }, { key: 'issuedToUserId', label: 'Handed to', type: 'user' }, REMARKS, FILES],
  return: [DATE, { key: 'locationId', label: 'From room or place', type: 'location' }, { key: 'issuedToUserId', label: 'Returned by', type: 'user' }, REASON],
  damage: [DATE, REASON, { ...FILES, label: 'Photos' }],
  adjustment: [REASON, FILES],
  requisition: [{ key: 'locationId', label: 'For room or place', type: 'location' }, { ...REASON, label: 'What it is needed for' }],
  purchase_requisition: [{ key: 'vendorId', label: 'Suggested supplier', type: 'vendor' }, { ...REASON, label: 'What it is needed for' }, FILES],
  stock_transfer: [{ ...REASON, label: 'Why it is needed' }],
  reservation: [{ key: 'locationId', label: 'For room or place', type: 'location' }, { ...REASON, label: 'Reserved for' }],
};
const TITLE: Record<StockDocType, string> = { opening: 'Enter opening stock', receipt: 'Receive stock', issue: 'Issue stock', return: 'Return stock', damage: 'Record damaged stock', adjustment: 'Adjust stock', requisition: 'Request material', purchase_requisition: 'Raise a purchase requisition', stock_transfer: 'Transfer stock', reservation: 'Reserve stock' };
const OUTWARD: StockDocType[] = ['issue', 'damage', 'stock_transfer', 'reservation'];
const REQUESTS: StockDocType[] = ['requisition', 'purchase_requisition', 'stock_transfer'];

export function EntryDialog({ type, source, onClose, onDone }: { type: StockDocType; /** The approved request this answers. */ source?: StockDocument; onClose: () => void; onDone: () => void | Promise<void> }) {
  const hotel = useHotel();
  const [at, setAt] = useState(source?.hotelId ?? hotel.hotelId);
  const stock = useHotelQuery<Summary>(at ? `stock?hotelId=${at}` : null);
  const stores = hotel.locations.filter((place) => place.type === 'store' && place.active && place.hotelId === at);
  const { values, errors, set, busy, submit } = useForm({ date: hotel.today, storeId: source?.storeId ?? (stores.length === 1 ? stores[0].id : null), vendorId: source?.vendorId, poReference: source?.poReference, locationId: source?.locationId, reason: null });
  const [lines, setLines] = useState<LineDraft[]>(source ? source.lines.filter((line) => openQuantity(line) > 0).map((line) => ({ itemId: line.itemId, quantity: String(openQuantity(line)), rate: line.rate === null ? '' : String(line.rate), note: '' })) : [blankLine()]);
  const [separate, setSeparate] = useState<boolean | null>(null);
  const request = REQUESTS.includes(type);
  // Somebody storing at one hotel may ask any other hotel's store for stock.
  const targets = hotel.locations.filter((place) => place.type === 'store' && place.active && place.id !== values.storeId);
  const choices = stores.map((store) => ({ value: store.id, label: hotel.place(store.id) }));
  const save = async (draft = false) => {
    const result = await submit(async (clientRequestId) => {
      try {
        return await hotelSend<{ document: StockDocument }>('POST', 'stock/documents', { ...values, type, hotelId: at, sourceDocId: source?.id ?? null, lines: sendLines(lines), draft, confirmDuplicate: separate === true, clientRequestId });
      } catch (error) {
        if (error instanceof HotelApiError && error.code === 'duplicate_receipt') setSeparate(false);
        throw error;
      }
    }, draft ? 'Draft saved' : request || type === 'adjustment' ? 'Sent' : 'Recorded');
    if (result) { await onDone(); onClose(); }
  };
  const held = (itemId: string) => stock.data?.rows.find((row) => row.itemId === itemId && row.storeId === values.storeId)?.available ?? (stock.data && values.storeId ? 0 : null);
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={source ? `${TITLE[type]} for ${source.number}` : TITLE[type]} size="xl" sheet submitting={busy} submitDisabled={!at} submitLabel={request ? 'Send request' : 'Save'} onSubmit={() => save()}>
      {!hotel.hotelId && !source && <div className="max-w-md"><HotelField value={at} onChange={(id) => { setAt(id); set('storeId', null); }} /></div>}
      {at && !stores.length && !(request && type !== 'stock_transfer') && <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">This hotel has no store yet. <TextLink href={`${HOME}/properties/${at}`}>Add one under its places</TextLink>.</div>}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <StoreField label={type === 'stock_transfer' ? 'From store' : 'Store'} optional={request && type !== 'stock_transfer'} value={values.storeId as string | null} onChange={(id) => set('storeId', id)} options={choices} error={errors.storeId} />
        {type === 'stock_transfer' && <StoreField label="To store" value={(values.toStoreId as string) ?? null} onChange={(id) => set('toStoreId', id)} error={errors.toStoreId} options={targets.map((store) => ({ value: store.id, label: `${hotel.hotelName(store.hotelId)} › ${hotel.place(store.id)}` }))} />}
      </div>
      <LinesEditor lines={lines} onChange={setLines} withRate={['receipt', 'opening', 'purchase_requisition', 'adjustment'].includes(type)} signed={type === 'adjustment'} fixed={Boolean(source)} available={OUTWARD.includes(type) || type === 'adjustment' ? held : undefined} />
      <FormFields fields={ENTRY_FIELDS[type].filter((field) => field !== STORE)} values={values} errors={errors} onChange={set} hotelId={at} />
      {separate !== null && <Tick checked={separate} onChange={setSeparate} label="This is a separate receipt" />}
      {request && !source && <Button type="button" variant="ghost" size="sm" disabled={busy || !at} onClick={() => void save(true)}>Save as draft</Button>}
    </FormDialog>
  );
}
function StoreField({ label, value, onChange, options, error, optional }: { label: string; value: string | null; onChange: (id: string | null) => void; options: { value: string; label: string }[]; error?: string; optional?: boolean }) {
  const id = `store-${label.replaceAll(' ', '-')}`;
  return <div className="min-w-0 space-y-1.5"><label htmlFor={id} className="text-sm font-medium">{label}{!optional && <span className="text-rose-600" aria-hidden="true"> *</span>}</label><Picker id={id} value={value} onChange={onChange} options={options} invalid={Boolean(error)} clearable={optional} />{error && <p role="alert" className="text-xs text-rose-600">{error}</p>}</div>;
}

/* ── entries and requests ── */

const KINDS = {
  requests: { title: 'Material and purchase requests', types: ['requisition', 'purchase_requisition', 'stock_transfer'], add: [['requisition', 'stock.request'], ['purchase_requisition', 'stock.request'], ['stock_transfer', 'stock.request']] },
  receipts: { title: 'Goods receipts', types: ['receipt', 'opening'], add: [['receipt', 'stock.receive']] },
  issues: { title: 'Stock issues', types: ['issue', 'reservation'], add: [['issue', 'stock.issue'], ['reservation', 'stock.issue']] },
  returns: { title: 'Stock returns', types: ['return'], add: [['return', 'stock.receive']] },
  adjustments: { title: 'Adjustments and damage', types: ['adjustment', 'damage'], add: [['adjustment', 'stock.adjust'], ['damage', 'stock.adjust']] },
} as const satisfies Record<string, { title: string; types: readonly StockDocType[]; add: readonly (readonly [StockDocType, HotelAction])[] }>;

export function DocumentsScreen({ kind }: { kind: keyof typeof KINDS }) {
  const hotel = useHotel();
  const params = useSearchParams();
  const { title, types, add } = KINDS[kind];
  const wanted = params?.get('new');
  const { data, error, loading, reload } = useHotelQuery<{ rows: StockDocument[] }>(hotel.at(`stock/documents?types=${types.join(',')}`));
  const [entry, setEntry] = useState<StockDocType | null>(wanted ? ((types as readonly string[]).includes(wanted) ? (wanted as StockDocType) : types[0]) : null);
  const [open, setOpen] = useOpenId();
  const row = data?.rows.find((document) => document.id === open);
  const store = (id: string | null) => (id ? (hotel.index.get(id)?.name ?? '') : '');
  const names = (document: StockDocument) => document.lines.map((line) => hotel.itemOf(line.itemId)?.name ?? '').join(', ');
  return (
    <Page title={title} icon={Boxes} back={BASE} path={[{ label: 'Inventory', href: BASE }]} actions={add.filter(([, right]) => hotel.can(right)).map(([type], index, all) => <Button key={type} variant={index === 0 || all.length === 1 ? 'default' : 'outline'} onClick={() => setEntry(type)}>{TITLE[type]}</Button>)}>
      <Sections />
      <Register<StockDocument>
        page={`stock-${kind}`} rows={data?.rows ?? null} loading={loading} error={error} retry={reload} empty="Nothing recorded yet." exportName={title} canExport={hotel.can('reports.export')} onOpen={(document) => setOpen(document.id)}
        search={(document) => `${document.number} ${names(document)} ${document.reason ?? ''} ${document.invoiceNumber ?? ''} ${document.poReference ?? ''} ${hotel.vendorName(document.vendorId)} ${document.createdByName}`}
        filters={[
          ...(types.length > 1 ? [{ key: 'type', label: 'Kind', options: types.map((type) => ({ value: type, label: STOCK_DOC_LABEL[type] })), test: (document: StockDocument, value: string) => document.type === value }] : []),
          { key: 'status', label: 'Status', options: [...new Set((data?.rows ?? []).map((document) => document.status))].map((status) => ({ value: status, label: status.replaceAll('_', ' ') })), test: (document, value) => document.status === value },
          ...(kind === 'issues' || kind === 'returns' ? placeFilters<StockDocument>(hotel, (document) => document.locationId) : []),
        ]}
        columns={[
          { key: 'number', header: 'Number', value: (document) => document.number, cell: (document) => <button type="button" className="font-medium text-primary hover:underline" onClick={() => setOpen(document.id)}>{document.number}</button> },
          { key: 'date', header: 'Date', type: 'date', value: (document) => document.date }, ...(types.length > 1 ? [{ key: 'type', header: 'Kind', value: (document: StockDocument) => STOCK_DOC_LABEL[document.type] }] : []),
          ...(hotel.hotelId ? [] : [{ key: 'hotel', header: 'Hotel', value: (document: StockDocument) => hotel.hotelName(document.hotelId) }]), { key: 'store', header: 'Store', value: (document) => store(document.storeId) },
          { key: 'items', header: 'Items', value: names, cell: (document) => <span className="block max-w-xs truncate">{names(document)}</span> },
          ...(kind === 'receipts' ? [{ key: 'vendor', header: 'Supplier', value: (document: StockDocument) => hotel.vendorName(document.vendorId) }, { key: 'invoice', header: 'Invoice', value: (document: StockDocument) => document.invoiceNumber }] : []),
          ...(kind === 'issues' || kind === 'returns' ? [...placeColumns<StockDocument>(hotel, (document) => document.locationId), { key: 'person', header: 'Person', value: (document: StockDocument) => hotel.userName(document.issuedToUserId) }] : []),
          { key: 'value', header: 'Value', type: 'money', value: (document) => document.value }, { key: 'reason', header: 'Reason', value: (document) => document.reason, extra: true }, { key: 'by', header: 'Entered by', value: (document) => document.createdByName, extra: true },
          { key: 'status', header: 'Status', mobile: 'aside', value: (document) => document.status.replaceAll('_', ' '), cell: (document) => <StateBadge state={document.status} /> },
        ]}
      />
      {entry && <EntryDialog type={entry} onClose={() => setEntry(null)} onDone={reload} />}
      {open && !loading && (row ? <DocumentDialog key={row.updatedAt} document={row} onClose={() => setOpen(null)} reload={reload} /> : data && <FormDialog open onOpenChange={() => setOpen(null)} title="Stock entry"><Empty>That entry was not found, or belongs to a hotel that is not shown.</Empty></FormDialog>)}
    </Page>
  );
}

function DocumentDialog({ document, onClose, reload }: { document: StockDocument; onClose: () => void; reload: () => Promise<void> }) {
  const hotel = useHotel();
  const [step, setStep] = useState<StockAction | 'reverse' | 'release' | 'answer' | null>(null);
  const [lines, setLines] = useState<LineDraft[]>(document.lines.map((line) => ({ itemId: line.itemId, quantity: String(document.status === 'draft' || document.status === 'rejected' ? line.quantity : openQuantity(line)), rate: line.rate === null ? '' : String(line.rate), note: line.note ?? '' })));
  const can = (action: HotelAction, at: string | null = document.hotelId) => hotel.can(action, at);
  const mine = document.createdById === hotel.me.id;
  const request = REQUESTS.includes(document.type);
  const from = (action: StockAction) => (STOCK_FLOW[action].from as readonly string[]).includes(document.status);
  const answer = document.type === 'requisition' && ['approved', 'partially_issued'].includes(document.status) && can('stock.issue') ? 'issue' : document.type === 'purchase_requisition' && ['approved', 'ordered', 'partially_received'].includes(document.status) && can('stock.receive') ? 'receipt' : null;
  const transfer = document.type === 'stock_transfer';
  const steps: [StockAction | 'reverse' | 'release', string][] = [
    ...(request ? ([
      from('submit') && can('stock.request') ? ['submit', 'Send request'] : null,
      document.type === 'purchase_requisition' && from('order') && can('stock.receive') ? ['order', 'Mark ordered'] : null,
      transfer && from('dispatch') && can('stock.issue') ? ['dispatch', 'Dispatch'] : null,
      transfer && ['dispatched', 'partially_received'].includes(document.status) && can('stock.receive', document.toHotelId) ? ['receive', 'Receive'] : null,
      transfer && from('settle') && can('stock.approve') ? ['settle', 'Close with difference'] : null,
      from('cancel') && (mine || can('stock.approve')) ? ['cancel', 'Cancel request'] : null,
    ].filter(Boolean) as [StockAction, string][]) : []),
    ...(document.status === 'posted' && !document.repairId && can('stock.adjust') ? [['reverse', 'Reverse'] as ['reverse', string]] : []),
    ...(document.type === 'reservation' && document.status === 'approved' && can('stock.issue') ? [['release', 'Release reservation'] as ['release', string]] : []),
  ];
  if (step === 'answer' && answer) return <EntryDialog type={answer} source={document} onClose={onClose} onDone={reload} />;
  if (step && step !== 'answer') {
    const fields: FieldDef[] = step === 'submit' ? [{ ...REASON, label: 'What it is needed for' }] : step === 'order' ? [{ key: 'poReference', label: 'Purchase order no.', type: 'text', required: true }, { key: 'vendorId', label: 'Supplier', type: 'vendor' }] : ['cancel', 'reverse'].includes(step) ? [noteField()] : step === 'settle' ? [noteField('What happened to the rest')] : [noteField('Note', false)];
    const editing = step === 'submit' || step === 'receive';
    return <StepDialog title={`${steps.find(([key]) => key === step)?.[1] ?? ''} ${document.number}`} submitLabel={steps.find(([key]) => key === step)?.[1]} destructive={['cancel', 'reverse', 'settle'].includes(step)} size={editing ? 'xl' : 'md'} path={`stock/documents/${document.id}`} body={() => ({ action: step, ...(editing ? { lines: sendLines(lines) } : {}) })} defaults={{ reason: document.reason, vendorId: document.vendorId, poReference: document.poReference }} fields={fields} hotelId={document.hotelId} onClose={() => setStep(null)} onDone={reload}>{editing && <LinesEditor lines={lines} onChange={setLines} fixed={step === 'receive'} />}</StepDialog>;
  }
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={`${STOCK_DOC_LABEL[document.type]} ${document.number}`} size="xl" footer={<div className="flex flex-wrap justify-end gap-2">{steps.map(([key, label]) => <Button key={key} type="button" variant={['cancel', 'reverse', 'settle'].includes(key) ? 'outline' : 'default'} onClick={() => setStep(key)}>{label}</Button>)}{answer && <Button type="button" onClick={() => setStep('answer')}>{answer === 'issue' ? 'Issue material' : 'Receive goods'}</Button>}<Button type="button" variant="outline" onClick={onClose}>Close</Button></div>}>
      <Facts items={[
        ['Status', <StateBadge key="s" state={document.status} />], ['Date', day(document.date)], ['Hotel', hotel.hotelName(document.hotelId)], [transfer ? 'From store' : 'Store', document.storeId ? hotel.place(document.storeId) : null],
        ...(transfer ? [['To store', `${hotel.hotelName(document.toHotelId)} › ${hotel.index.get(document.toStoreId ?? '')?.name ?? ''}`], ['Dispatched', document.dispatchedAt ? `${moment(document.dispatchedAt)}, ${document.dispatchedByName}` : null], ['Received', document.receivedAt ? `${moment(document.receivedAt)}, ${document.receivedByName}` : null]] as [string, React.ReactNode][] : []),
        ['Supplier', hotel.vendorName(document.vendorId)], ['Purchase order', document.poReference], ['Invoice', document.invoiceNumber], ['Invoice amount', document.invoiceAmount === null ? null : money(document.invoiceAmount)], ['Payment reference', document.paymentReference], ['Room or place', hotel.place(document.locationId)], ['Person', hotel.userName(document.issuedToUserId)], ['Against', document.repairId ? <TextLink key="r" href={`${HOME}/repairs/${document.repairId}`}>{document.sourceNumber}</TextLink> : document.sourceNumber], ['Entered by', document.automatic ? 'Raised automatically' : document.createdByName], ['Cost centre', hotel.hotels.find((entry) => entry.id === document.hotelId)?.costCenter], ['Reason', document.reason], ['Remarks', document.remarks],
      ].filter(([label, value]) => value || label === 'Status') as [string, React.ReactNode][]} />
      <MiniTable rows={document.lines} keyOf={(line) => line.itemId} columns={[
        { header: 'Item', cell: (line) => hotel.itemOf(line.itemId)?.name ?? 'Item' }, { header: 'Quantity', right: true, cell: (line) => `${number(line.quantity)} ${hotel.itemOf(line.itemId)?.unit ?? ''}` },
        ...(request ? [{ header: document.type === 'requisition' ? 'Issued' : 'Received', right: true, cell: (line: StockDocument['lines'][number]) => number(line.doneQuantity) }, { header: 'Not received', right: true, cell: (line: StockDocument['lines'][number]) => number(line.shortQuantity) }] : []),
        { header: 'Rate', right: true, cell: (line) => money(line.rate) }, { header: 'Value', right: true, cell: (line) => money(Math.abs(line.quantity) * (line.rate ?? 0)) }, { header: 'Note', cell: (line) => line.note ?? '—' },
      ]} />
      {document.files.length > 0 && <Files files={document.files} />}
      <details><summary className="cursor-pointer text-sm font-medium">History</summary><div className="mt-3"><RecordHistoryPanel recordId={document.id} /></div></details>
    </FormDialog>
  );
}

/* ── ledger ── */

export function LedgerScreen() {
  const params = useSearchParams();
  return <Ledger key={params?.toString()} />;
}
function Ledger() {
  const hotel = useHotel();
  const params = useSearchParams();
  const [itemId, setItem] = useState<string | null>(params?.get('itemId') ?? null);
  const [period, setPeriod] = useState({ from: addDays(hotel.today, -30), to: hotel.today });
  const path = itemId ? `items/${itemId}/ledger` : `stock/ledger?from=${period.from}&to=${period.to}`;
  const { data, error, loading, reload } = useHotelQuery<{ rows: LedgerEntry[] }>(hotel.at(path));
  const item = itemId ? hotel.itemOf(itemId) : null;
  return (
    <Page title={item ? `Ledger of ${item.name}` : 'Stock ledger'} icon={Boxes} back={BASE} path={[{ label: 'Inventory', href: BASE }]}>
      <Sections />
      <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="space-y-1.5"><label className="text-sm font-medium" htmlFor="ledger-item">Item</label><Picker id="ledger-item" value={itemId} onChange={setItem} placeholder="Every item" options={hotel.items.map((entry) => ({ value: entry.id, label: entry.name, hint: entry.code }))} /></div>
        {!itemId && <div className="grid grid-cols-2 gap-3 sm:col-span-2 sm:max-w-md">{(['from', 'to'] as const).map((key) => <div key={key} className="space-y-1.5"><label className="text-sm font-medium" htmlFor={`ledger-${key}`}>{key === 'from' ? 'From' : 'Until'}</label><Input id={`ledger-${key}`} type="date" value={period[key]} max={hotel.today} onChange={(event) => event.target.value && setPeriod({ ...period, [key]: event.target.value })} /></div>)}</div>}
      </div>
      <Register<LedgerEntry>
        page="ledger" rows={data?.rows ?? null} loading={loading} error={error} retry={reload} empty="No movements in this period." exportName="Stock ledger" canExport={hotel.can('reports.export')}
        search={(row) => `${row.documentNo} ${hotel.itemOf(row.itemId)?.name ?? ''} ${row.note ?? ''} ${row.byName}`}
        filters={[{ key: 'type', label: 'Movement', options: Object.entries(MOVEMENT_LABEL).map(([value, label]) => ({ value, label })), test: (row, value) => row.type === value }]}
        columns={[
          { key: 'at', header: 'Time', value: (row) => row.at, cell: (row) => moment(row.at) }, { key: 'item', header: 'Item', value: (row) => hotel.itemOf(row.itemId)?.name }, { key: 'type', header: 'Movement', value: (row) => `${MOVEMENT_LABEL[row.type]}${row.reversalOf ? ' (reversal)' : ''}` },
          ...(hotel.hotelId ? [] : [{ key: 'hotel', header: 'Hotel', value: (row: LedgerEntry) => hotel.hotelName(row.hotelId) }]), { key: 'store', header: 'Store', value: (row) => hotel.index.get(row.storeId)?.name },
          { key: 'quantity', header: 'Change', type: 'number', value: (row) => row.quantity, cell: (row) => <span className={cn('tabular-nums', row.quantity < 0 && 'text-rose-600')}>{row.quantity > 0 ? '+' : ''}{number(row.quantity)}</span> }, { key: 'reservedChange', header: 'Reserved change', type: 'number', value: (row) => row.reservedChange, extra: true },
          { key: 'balanceAfter', header: 'Balance', type: 'number', value: (row) => row.balanceAfter }, { key: 'rate', header: 'Rate', type: 'money', value: (row) => row.rate }, { key: 'value', header: 'Value', type: 'money', value: (row) => row.value }, { key: 'documentNo', header: 'Entry', value: (row) => row.documentNo, cell: (row) => (row.repairId ? <TextLink href={`${HOME}/repairs/${row.repairId}`}>{row.documentNo}</TextLink> : row.documentNo) }, { key: 'note', header: 'Note', value: (row) => row.note, extra: true }, { key: 'by', header: 'By', value: (row) => row.byName },
        ]}
      />
    </Page>
  );
}
