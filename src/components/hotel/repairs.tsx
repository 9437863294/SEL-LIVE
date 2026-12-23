'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { LayoutGrid, List, Plus, Wrench, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { isOpenRepair, isOverdueRepair, REPAIR_FLOW, type RepairAction } from '@/lib/hotel/domain';
import { formFields, type FieldDef, type FormValues } from '@/lib/hotel/forms';
import { PRIORITIES, REPAIR_STATUS_LABEL, REPAIR_STATUSES, type HistoryEntry, type HotelApproval, type HotelRepair, type RepairStatus } from '@/lib/hotel/types';
import { cn } from '@/lib/utils';
import { HotelApiError, hotelSend, useHotelQuery } from './api';
import { AssetStatusBadge, Empty, Facts, Files, FormFields, History, HotelField, LoadError, Loading, moment, money, noteField, number, Panel, Picker, PriorityBadge, RepairStatusBadge, StepDialog, Strip, Tick, useForm, useOptions, type AssetRow } from './kit';
import { HOME, LinkButton, MiniTable, Page, TextLink } from './page';
import { placeColumns, placeFilters } from './places';
import { useHotel } from './provider';
import { ScanButton } from './qr';
import { Register, type Column } from './register';
import type { StockRow } from './inventory';

type Row = Omit<HotelRepair, 'events'> & { hotel: string; location: string };
const BOARD: [string, RepairStatus[]][] = [['Reported', ['reported', 'reopened']], ['Assigned', ['assigned']], ['Inspection', ['inspection']], ['Waiting', ['awaiting_approval', 'awaiting_parts', 'awaiting_vendor']], ['In repair', ['under_repair', 'testing']], ['To verify', ['repaired', 'awaiting_verification']]];
const now = () => new Date().toISOString();

export function RepairsScreen() {
  const hotel = useHotel();
  const router = useRouter();
  const { data, error, loading, reload } = useHotelQuery<{ rows: Row[] }>(hotel.at('repairs'));
  const [board, setBoard] = useState(false);
  const [mine, setMine] = useState(false);
  const columns: Column<Row>[] = [
    { key: 'number', header: 'Number', value: (row) => row.number }, { key: 'equipment', header: 'Equipment', value: (row) => row.equipmentName }, { key: 'asset', header: 'Asset code', value: (row) => row.assetCode },
    { key: 'status', header: 'Status', mobile: 'aside', value: (row) => REPAIR_STATUS_LABEL[row.status], cell: (row) => <RepairStatusBadge status={row.status} /> },
    ...(hotel.hotelId ? [] : [{ key: 'hotel', header: 'Hotel', value: (row) => row.hotel } satisfies Column<Row>]), ...placeColumns<Row>(hotel, (row) => row.locationId), { key: 'problem', header: 'Problem', value: (row) => row.problem, cell: (row) => <span className="block max-w-xs truncate">{row.problem}</span> },
    { key: 'priority', header: 'Priority', value: (row) => row.priority, cell: (row) => <PriorityBadge priority={row.priority} /> }, { key: 'technician', header: 'Technician', value: (row) => row.assignedToName }, { key: 'reported', header: 'Reported', type: 'date', value: (row) => row.reportedAt },
    { key: 'target', header: 'Due', value: (row) => row.targetAt, cell: (row) => <span className={cn(isOverdueRepair(row, now()) && 'font-medium text-rose-600')}>{moment(row.targetAt)}</span> }, { key: 'cost', header: 'Cost', type: 'money', value: (row) => row.totalCost }, { key: 'category', header: 'Category', value: (row) => hotel.categoryName(row.categoryId), extra: true }, { key: 'vendor', header: 'Vendor', value: (row) => hotel.vendorName(row.vendorId), extra: true }, { key: 'closed', header: 'Closed', type: 'date', value: (row) => row.closedAt, extra: true },
  ];
  const technicians = [...new Map((data?.rows ?? []).filter((row) => row.assignedToId).map((row) => [row.assignedToId as string, row.assignedToName as string]))].map(([value, label]) => ({ value, label }));
  const onBoard = (data?.rows ?? []).filter((row) => isOpenRepair(row) && (!mine || row.assignedToId === hotel.me.id));
  return (
    <Page title="Repairs" icon={Wrench} actions={<><Button variant="outline" onClick={() => setBoard(!board)}>{board ? <List className="mr-2 h-4 w-4" aria-hidden="true" /> : <LayoutGrid className="mr-2 h-4 w-4" aria-hidden="true" />}{board ? 'List' : 'Board'}</Button>{hotel.can('repairs.create') && <LinkButton icon={Plus} href={`${HOME}/repairs/new`}>Raise complaint</LinkButton>}</>}>
      {board ? (loading ? <Loading /> : error ? <LoadError message={error} retry={reload} /> : <>
        <div className="mb-3"><Tick checked={mine} onChange={setMine} label="Only repairs assigned to me" /></div>
        <div className="flex min-w-0 gap-3 overflow-x-auto pb-3">{BOARD.map(([title, statuses]) => {
          const cards = onBoard.filter((row) => statuses.includes(row.status)).sort((a, b) => a.targetAt.localeCompare(b.targetAt));
          return (
            <section key={title} aria-label={title} className="w-72 shrink-0 rounded-lg bg-muted/50 p-2">
              <h2 className="mb-2 px-1 text-sm font-semibold">{title} <span className="font-normal text-muted-foreground">{cards.length}</span></h2>
              <div className="space-y-2">{cards.map((row) => (
                <Link key={row.id} href={`${HOME}/repairs/${row.id}`} className="block rounded-md border bg-card p-3 hover:border-primary">
                  <span className="flex items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{row.number}</span><PriorityBadge priority={row.priority} /></span>
                  <span className="mt-1 block truncate text-sm font-medium">{row.equipmentName}</span>
                  <span className="block truncate text-xs text-muted-foreground">{row.location || row.hotel}</span>
                  <span className="mt-1 line-clamp-2 text-xs">{row.problem}</span>
                  <span className="mt-2 flex items-center justify-between gap-2 text-xs"><span className="truncate">{row.assignedToName ?? 'Nobody assigned'}</span><span className={cn('shrink-0', isOverdueRepair(row, now()) ? 'font-medium text-rose-600' : 'text-muted-foreground')}>{isOverdueRepair(row, now()) ? 'Overdue' : moment(row.targetAt)}</span></span>
                </Link>
              ))}{!cards.length && <p className="px-1 py-4 text-xs text-muted-foreground">None.</p>}</div>
            </section>
          );
        })}</div>
      </>) : (
        <Register<Row>
          page="repairs" rows={data?.rows ?? null} loading={loading} error={error} retry={reload} columns={columns} empty="No complaints yet." exportName="Repairs" canExport={hotel.can('reports.export')} href={(row) => `${HOME}/repairs/${row.id}`} onOpen={(row) => router.push(`${HOME}/repairs/${row.id}`)}
          search={(row) => `${row.number} ${row.equipmentName} ${row.assetCode ?? ''} ${row.problem} ${row.location} ${row.assignedToName ?? ''}`} searchPlaceholder="Number, equipment, room…"
          above={(shown) => <Strip items={[{ label: 'Complaints', value: shown.length }, { label: 'Open', value: shown.filter(isOpenRepair).length }, { label: 'Overdue', value: shown.filter((row) => isOverdueRepair(row, now())).length, tone: 'danger' }, { label: 'Not assigned', value: shown.filter((row) => isOpenRepair(row) && !row.assignedToId).length }, { label: 'Cost', value: money(shown.reduce((all, row) => all + row.totalCost, 0)) }]} />}
          filters={[
            { key: 'status', label: 'Status', options: REPAIR_STATUSES.map((status) => ({ value: status, label: REPAIR_STATUS_LABEL[status] })), test: (row, value) => row.status === value },
            { key: 'open', label: 'Stage', options: [{ value: '1', label: 'Open' }, { value: '0', label: 'Finished' }], test: (row, value) => isOpenRepair(row) === (value === '1') },
            { key: 'overdue', label: 'Target', options: [{ value: '1', label: 'Overdue' }], test: (row) => isOverdueRepair(row, now()) },
            ...placeFilters<Row>(hotel, (row) => row.locationId),
            { key: 'priority', label: 'Priority', options: PRIORITIES.map((priority) => ({ value: priority, label: priority })), test: (row, value) => row.priority === value },
            { key: 'technician', label: 'Technician', options: technicians, test: (row, value) => row.assignedToId === value },
            { key: 'category', label: 'Category', options: hotel.categories.map((category) => ({ value: category.id, label: category.name })), test: (row, value) => row.categoryId === value },
            { key: 'mine', label: 'Work', options: [{ value: '1', label: 'Assigned to me' }], test: (row) => row.assignedToId === hotel.me.id },
            { key: 'raised', label: 'Raised', options: [{ value: '1', label: 'By me' }], test: (row) => row.createdById === hotel.me.id },
          ]}
        />
      )}
    </Page>
  );
}

/* ── raising a complaint ── */

export function NewRepairScreen() {
  const hotel = useHotel();
  const router = useRouter();
  const params = useSearchParams();
  const place = params?.get('location') ?? null;
  const [at, setAt] = useState(place ? (hotel.index.get(place)?.hotelId ?? hotel.hotelId) : hotel.hotelId);
  const assets = useHotelQuery<{ rows: AssetRow[] }>(at && hotel.can('assets.view', at) ? `assets?hotelId=${at}` : null);
  const { values, errors, set, setValues, busy, submit } = useForm({ priority: 'Normal', locationId: place, assetId: params?.get('asset') ?? null, photos: [], breakdownAt: now() });
  const [open, setOpen] = useState<{ message: string; repairId: string } | null>(null);
  const linked = (assets.data?.rows ?? []).find((row) => row.id === values.assetId);
  const fields = formFields('repair', hotel.settings.fields);
  const choose = (id: string | null) => {
    const asset = (assets.data?.rows ?? []).find((row) => row.id === id);
    setOpen(null);
    setValues((old) => ({ ...old, assetId: id, ...(asset ? { equipmentName: asset.name, locationId: asset.locationId ?? old.locationId } : {}) }));
  };
  const change = (key: string, value: unknown) => (key === 'assetId' ? choose(value as string | null) : set(key, value));
  // The asset a link named arrives before the register does; its name and place are filled in as it is shown.
  const shown = linked ? { ...values, equipmentName: values.equipmentName ?? linked.name, locationId: values.locationId ?? linked.locationId } : values;
  const send = async (allowDuplicate = false) => {
    const result = await submit(async (clientRequestId) => {
      try {
        return await hotelSend<{ repair: HotelRepair }>('POST', 'repairs', { ...Object.fromEntries(fields.map((field) => [field.key, shown[field.key as keyof typeof shown]])), hotelId: at, allowDuplicate, clientRequestId });
      } catch (error) {
        if (error instanceof HotelApiError && error.code === 'open_complaint') setOpen({ message: error.message, repairId: String(error.details.repairId) });
        throw error;
      }
    }, 'Complaint raised');
    if (result) router.push(`${HOME}/repairs/${result.repair.id}`);
  };
  return (
    <Page title="Raise a complaint" icon={Wrench} back={`${HOME}/repairs`} path={[{ label: 'Repairs', href: `${HOME}/repairs` }]} actions={<ScanButton onFound={(id) => { const found = (assets.data?.rows ?? []).find((row) => row.id === id); if (found) choose(id); else router.push(`${HOME}/repairs/new?asset=${id}`); }}>Scan asset</ScanButton>}>
      <form className="max-w-3xl space-y-4" onSubmit={(event) => { event.preventDefault(); if (!busy) void send(); }}>
        {!hotel.hotelId && <div className="max-w-md"><HotelField value={at} onChange={(id) => { setAt(id); setValues((old) => ({ ...old, assetId: null, locationId: null })); }} /></div>}
        <Panel><FormFields fields={fields} values={shown} errors={errors} onChange={change} hotelId={at} /></Panel>
        {open && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"><span>{open.message}</span><TextLink href={`${HOME}/repairs/${open.repairId}`}>Open it</TextLink><Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void send(true)}>This is a separate fault</Button></div>}
        <div className="flex justify-end"><Button type="submit" disabled={busy || !at}>{busy ? 'Sending…' : 'Raise complaint'}</Button></div>
      </form>
    </Page>
  );
}

/* ── one repair ── */

interface Part { itemId: string; storeId: string; planned: number; issued: number; returned: number; reserved: number; cost: number; name: string; unit: string; store: string }
interface Detail { repair: HotelRepair; hotel: string; location: string; asset: { id: string; code: string; name: string; status: AssetRow['status']; repairCount: number; repairCost: number; purchasePrice: number | null; categoryId: string } | null; parts: Part[]; approval: HotelApproval | null; history: HistoryEntry[]; actions: RepairAction[] }
interface PartLine { itemId: string | null; storeId: string | null; quantity: string }

const text = (key: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, type: 'textarea', wide: true, ...extra });
const cost = (key: string, label: string): FieldDef => ({ key, label, type: 'money', min: 0 });
const STEP_FIELDS: Partial<Record<RepairAction, FieldDef[]>> = {
  assign: [{ key: 'technicianId', label: 'Technician', type: 'user', required: true }, { key: 'targetAt', label: 'To be finished by', type: 'datetime' }, noteField('Note', false)],
  estimate: [text('findings', 'What you found', { required: true }), text('rootCause', 'Cause of failure', { required: true }), cost('estimatedCost', 'Estimated cost'), { key: 'external', label: 'An outside vendor will repair it', type: 'bool' }, { key: 'vendorId', label: 'Vendor', type: 'vendor' }, { key: 'photos', label: 'Photos before the repair', type: 'files', wide: true }],
  submit: [cost('labour', 'Labour'), cost('transport', 'Transport'), cost('other', 'Other expenses'), cost('tax', 'Tax'), text('remarks', 'What was done'), { key: 'serviceTypes', label: 'Services done', type: 'tags', wide: true, help: 'One per line. Each keeps its own history on the asset.' }, { key: 'afterPhotos', label: 'Photos after the repair', type: 'files', wide: true }, { key: 'vendorBillNumber', label: 'Vendor bill no.', type: 'text' }, { key: 'paymentReference', label: 'Payment reference', type: 'text' }, { key: 'vendorBill', label: 'Vendor bill', type: 'files', wide: true }, { key: 'repairWarrantyUntil', label: 'Repair warranty until', type: 'date' }, { key: 'nextServiceDate', label: 'Next service on', type: 'date' }],
  verify: [{ key: 'serviceQuality', label: 'Quality of the work (1 to 5)', type: 'number', min: 1, max: 5 }, noteField('Note', false)],
  test_failed: [noteField('What the test showed')], send_back: [noteField('What still needs doing')], reopen: [noteField('What is wrong again')], beyond_repair: [noteField('Why it is not worth repairing')], cancel: [noteField()],
};
const QUIET: RepairAction[] = ['cancel', 'beyond_repair', 'send_back', 'test_failed', 'return_parts', 'assign'];

export function RepairScreen({ repairId }: { repairId: string }) {
  const hotel = useHotel();
  const { data, error, loading, reload } = useHotelQuery<Detail>(`repairs/${repairId}`);
  const [step, setStep] = useState<RepairAction | null>(null);
  const [lines, setLines] = useState<PartLine[]>([]);
  const frame = { icon: Wrench, back: `${HOME}/repairs`, path: [{ label: 'Repairs', href: `${HOME}/repairs` }] };
  if (loading) return <Page title="Repair" {...frame}><Loading /></Page>;
  if (error || !data) return <Page title="Repair" {...frame}><LoadError message={error ?? 'Could not load.'} retry={reload} /></Page>;
  const { repair, asset } = data;
  const overdue = isOverdueRepair(repair, now());
  const begin = (action: RepairAction) => {
    const waiting = data.parts.map((part) => ({ itemId: part.itemId, storeId: part.storeId, quantity: part.planned - part.issued + part.returned })).filter((part) => part.quantity > 0);
    const held = data.parts.map((part) => ({ itemId: part.itemId, storeId: part.storeId, quantity: part.issued - part.returned })).filter((part) => part.quantity > 0);
    setLines(action === 'parts' ? (waiting.length ? waiting : [{ itemId: null, storeId: null, quantity: '' }]).map((part) => ({ ...part, quantity: String(part.quantity) })) : action === 'return_parts' ? held.map((part) => ({ ...part, quantity: '' })) : []);
    setStep(action);
  };
  const defaults: FormValues = step === 'submit' ? { ...repair.costs, serviceTypes: repair.serviceTypes, remarks: repair.technicianRemarks, vendorBillNumber: repair.vendorBillNumber, paymentReference: repair.paymentReference, repairWarrantyUntil: repair.repairWarrantyUntil, nextServiceDate: repair.nextServiceDate, afterPhotos: [], vendorBill: [] } : step === 'estimate' ? { findings: repair.inspectionFindings, rootCause: repair.rootCause, estimatedCost: repair.estimatedCost, external: repair.external, vendorId: repair.vendorId, photos: [] } : step === 'assign' ? { technicianId: repair.assignedToId, targetAt: repair.targetAt } : {};
  const sent = () => lines.filter((line) => line.itemId || line.quantity).map((line) => ({ ...line, quantity: Number(line.quantity) }));
  const services = hotel.categories.find((entry) => entry.id === repair.categoryId)?.serviceTypes ?? [];
  const order = [...data.actions].sort((a, b) => Number(QUIET.includes(b)) - Number(QUIET.includes(a)));
  return (
    <Page title={`${repair.number} ${repair.equipmentName}`} {...frame} badge={<RepairStatusBadge status={repair.status} />} actions={order.map((action) => <Button key={action} variant={QUIET.includes(action) ? 'outline' : 'default'} onClick={() => begin(action)}>{REPAIR_FLOW[action].label}</Button>)}>
      <div className="space-y-4">
        {overdue && <div role="status" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">Overdue since {moment(repair.targetAt)}.</div>}
        {(repair.coverage.warranty || repair.coverage.amc) && isOpenRepair(repair) && <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">Covered: {[repair.coverage.warranty && `warranty until ${repair.coverage.warranty.until}${repair.coverage.warranty.provider ? ` (${repair.coverage.warranty.provider})` : ''}`, repair.coverage.amc && `AMC ${repair.coverage.amc.number} until ${repair.coverage.amc.until}`].filter(Boolean).join('; ')}. Check with the provider before paying for this repair.{repair.coverage.warranty && asset && hotel.can('contracts.edit', repair.hotelId) && <> <Link className="font-medium underline" href={`${HOME}/warranties?claim=1&hotel=${repair.hotelId}&asset=${asset.id}`}>Raise a claim</Link></>}</div>}
        {data.approval?.status === 'pending' && <div role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">Waiting for {data.approval.levels[data.approval.level]?.name ?? 'approval'}: {money(data.approval.amount)}. <Link className="font-medium underline" href={`${HOME}/approvals?id=${data.approval.id}`}>See the approval</Link></div>}
        <Panel title="Complaint"><p className="mb-4 whitespace-pre-wrap text-sm">{repair.problem}</p><Facts items={[
          ['Priority', <PriorityBadge key="p" priority={repair.priority} />], ['Asset', asset ? <TextLink key="a" href={`${HOME}/assets/${asset.id}`}>{asset.code}</TextLink> : 'Not on the register'], ['Asset status', asset ? <AssetStatusBadge key="s" status={asset.status} /> : null], ['Hotel', data.hotel], ['Location', data.location], ['Complaint category', repair.complaintCategory], ['Reported', `${moment(repair.reportedAt)}, ${repair.createdByName}`], ['Broke down', moment(repair.breakdownAt)], ['Technician', repair.assignedToName], ['To be finished by', moment(repair.targetAt)], ['Room', repair.roomBlocked ? 'Blocked until verified' : null], ['Out of use', `${number(Math.round(repair.downtimeMinutes / 6) / 10)} h`], ['Times reopened', repair.reopenCount],
        ]} />{repair.photos.length > 0 && <div className="mt-4"><Files files={repair.photos} /></div>}</Panel>
        {(repair.inspectionFindings || repair.rootCause) && <Panel title="Inspection"><Facts className="sm:grid-cols-2 lg:grid-cols-2" items={[['Findings', repair.inspectionFindings], ['Cause of failure', repair.rootCause], ['Repaired by', repair.external ? hotel.vendorName(repair.vendorId) : 'Own technician'], ['Sent to vendor', repair.vendorSentAt ? moment(repair.vendorSentAt) : null], ['Back from vendor', repair.vendorReturnedAt ? moment(repair.vendorReturnedAt) : null]]} />{repair.external && asset && isOpenRepair(repair) && hotel.can('transfers.create', repair.hotelId) && <p className="mt-3 text-sm"><TextLink href={`${HOME}/transfers?new=1&hotel=${repair.hotelId}&assets=${asset.id}`}>Send the asset to the vendor, or bring it back</TextLink></p>}</Panel>}
        <Panel title="Spare parts"><MiniTable rows={data.parts} empty="None used." keyOf={(part) => `${part.itemId}${part.storeId}`} columns={[{ header: 'Part', cell: (part) => part.name }, { header: 'Store', cell: (part) => part.store }, { header: 'Planned', right: true, cell: (part) => number(part.planned) }, { header: 'Issued', right: true, cell: (part) => number(part.issued) }, { header: 'Returned', right: true, cell: (part) => number(part.returned) }, { header: 'Unit', cell: (part) => part.unit }, { header: 'Cost', right: true, cell: (part) => money(part.cost) }]} /></Panel>
        <Strip items={[{ label: 'Estimate', value: money(repair.estimatedCost) }, { label: 'Approved', value: money(repair.approvedCost) }, { label: 'Spare parts', value: money(repair.partsCost) }, { label: 'Labour', value: money(repair.costs.labour) }, { label: 'Transport', value: money(repair.costs.transport) }, { label: 'Other', value: money(repair.costs.other) }, { label: 'Tax', value: money(repair.costs.tax) }, { label: 'Total', value: money(repair.totalCost), tone: repair.approvedCost !== null && repair.totalCost > repair.approvedCost ? 'danger' : undefined }]} />
        {(repair.completedAt || repair.technicianRemarks) && <Panel title="Completion"><Facts items={[['Started', repair.startedAt ? moment(repair.startedAt) : null], ['Finished', repair.completedAt ? moment(repair.completedAt) : null], ['Services done', repair.serviceTypes.join(', ')], ['Remarks', repair.technicianRemarks], ['Verified by', repair.verifiedByName], ['Verification note', repair.verificationNote], ['Quality', repair.serviceQuality ? `${repair.serviceQuality} of 5` : null], ['Closed', repair.closedAt ? moment(repair.closedAt) : null], ['Repair warranty until', repair.repairWarrantyUntil], ['Next service', repair.nextServiceDate], ['Vendor bill', repair.vendorBillNumber], ['Payment reference', repair.paymentReference], ['Cost centre', hotel.hotels.find((entry) => entry.id === repair.hotelId)?.costCenter]]} /></Panel>}
        {(repair.beforePhotos.length > 0 || repair.afterPhotos.length > 0 || repair.vendorBill.length > 0) && <Panel title="Photos and bills"><div className="space-y-3">{([['Before', repair.beforePhotos], ['After', repair.afterPhotos], ['Vendor bill', repair.vendorBill]] as const).filter(([, files]) => files.length).map(([title, files]) => <div key={title}><p className="mb-1 text-sm font-medium">{title}</p><Files files={files} /></div>)}</div></Panel>}
        <Panel title="Progress"><ol className="space-y-3 border-l pl-4">{[...repair.events].reverse().map((event, index) => <li key={index} className="text-sm"><p className="font-medium">{event.action}</p><p className="text-xs text-muted-foreground">{moment(event.at)} · {event.byName}{event.from !== event.to ? ` · ${REPAIR_STATUS_LABEL[event.to]}` : ''}</p>{event.note && <p className="mt-0.5 break-words">{event.note}</p>}</li>)}</ol></Panel>
        <Panel title="Change history"><History rows={data.history} /></Panel>
      </div>
      {step && (
        <StepDialog key={step} title={REPAIR_FLOW[step].label} destructive={step === 'cancel' || step === 'beyond_repair'} path={`repairs/${repairId}`} hotelId={repair.hotelId} size={['estimate', 'parts', 'return_parts', 'submit'].includes(step) ? 'xl' : 'md'} defaults={defaults} fields={step === 'parts' || step === 'return_parts' ? [noteField('Note', false)] : (STEP_FIELDS[step] ?? [noteField('Note', false)])} body={() => ({ action: step, ...(step === 'estimate' ? { parts: sent() } : step === 'parts' || step === 'return_parts' ? { lines: sent() } : {}) })} onClose={() => setStep(null)} onDone={reload}>
          {step === 'submit' && services.length > 0 && <p className="text-sm text-muted-foreground">Usual services: {services.join(', ')}</p>}
          {['estimate', 'parts', 'return_parts'].includes(step) && <PartsEditor hotelId={repair.hotelId} lines={lines} onChange={setLines} title={step === 'estimate' ? 'Spare parts needed' : step === 'parts' ? 'Parts to issue' : 'Unused parts to return'} fixed={step === 'return_parts'} />}
        </StepDialog>
      )}
    </Page>
  );
}

function PartsEditor({ hotelId, lines, onChange, title, fixed }: { hotelId: string; lines: PartLine[]; onChange: (lines: PartLine[]) => void; title: string; fixed?: boolean }) {
  const { items, stores } = useOptions(hotelId);
  const { can } = useHotel();
  const stock = useHotelQuery<{ rows: StockRow[] }>(can('stock.view', hotelId) ? `stock?hotelId=${hotelId}` : null);
  const change = (index: number, patch: Partial<PartLine>) => onChange(lines.map((line, at) => (at === index ? { ...line, ...patch } : line)));
  return (
    <fieldset className="space-y-2"><legend className="mb-2 text-sm font-medium">{title}</legend>
      {lines.map((line, index) => {
        const held = stock.data?.rows.find((row) => row.itemId === line.itemId && row.storeId === line.storeId);
        return (
          <div key={index} className="grid grid-cols-1 items-end gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_8rem_auto]">
            <div className="min-w-0 space-y-1"><Label htmlFor={`part-${index}`}>Part</Label><Picker id={`part-${index}`} value={line.itemId} options={items} clearable={false} disabled={fixed} onChange={(itemId) => change(index, { itemId, storeId: line.storeId ?? (stores.length === 1 ? stores[0].value : null) })} /></div>
            <div className="min-w-0 space-y-1"><Label htmlFor={`part-store-${index}`}>Store</Label><Picker id={`part-store-${index}`} value={line.storeId} options={stores} clearable={false} disabled={fixed} onChange={(storeId) => change(index, { storeId })} /></div>
            <div className="space-y-1"><Label htmlFor={`part-quantity-${index}`}>Quantity</Label><Input id={`part-quantity-${index}`} type="number" step="any" min={0} inputMode="decimal" value={line.quantity} onChange={(event) => change(index, { quantity: event.target.value })} /></div>
            {!fixed && <Button type="button" variant="ghost" size="icon" aria-label="Remove this part" onClick={() => onChange(lines.filter((_, at) => at !== index))}><X className="h-4 w-4" aria-hidden="true" /></Button>}
            {line.itemId && line.storeId && stock.data && !fixed && <p className="text-xs text-muted-foreground sm:col-span-4">{number(held?.available ?? 0)} available in this store</p>}
          </div>
        );
      })}
      {!fixed && <Button type="button" size="sm" variant="outline" onClick={() => onChange([...lines, { itemId: null, storeId: stores.length === 1 ? stores[0].value : null, quantity: '' }])}>Add part</Button>}
      {fixed && !lines.length && <Empty>No parts are held for this repair.</Empty>}
    </fieldset>
  );
}
