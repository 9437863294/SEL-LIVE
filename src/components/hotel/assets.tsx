'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeftRight, MoreHorizontal, Package, Pencil, Plus, QrCode, Upload, Wrench } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import { useToast } from '@/hooks/use-toast';
import { customFieldDefs, formFields, type FormValues } from '@/lib/hotel/forms';
import { IMPORT_COLUMNS } from '@/lib/hotel/import-columns';
import { ASSET_STATUS_LABEL, ASSET_STATUSES, CONDITIONS, daysBetween, GONE_STATUSES, MANUAL_ASSET_STATUSES, TRACKING_LABEL, type AssetCategory, type AssetTransfer, type Coverage, type DisposalRequest, type HistoryEntry, type HotelAsset, type HotelRepair, type WarrantyClaim, type WorkOrder } from '@/lib/hotel/types';
import { exportWorkbook } from '@/lib/report-excel';
import { errorText, hotelSend, useHotelQuery } from './api';
import { AssetStatusBadge, ConditionBadge, day, DaysLeft, Empty, Facts, Files, FormFields, History, HotelField, LoadError, Loading, moment, money, number, Panel, Picker, RepairStatusBadge, StateBadge, StepDialog, Strip, useForm, type AssetRow } from './kit';
import { HOME, LinkButton, MiniTable, Page, TextLink } from './page';
import { useHotel } from './provider';
import { LabelsDialog } from './qr';
import { Register, type Column } from './register';

export function AssetsScreen() {
  const hotel = useHotel();
  const router = useRouter();
  const { data, error, loading, reload } = useHotelQuery<{ rows: AssetRow[] }>(hotel.at('assets'));
  const [labels, setLabels] = useState<AssetRow[] | null>(null);
  const [importing, setImporting] = useState(false);
  const create = hotel.can('assets.create');
  const columns: Column<AssetRow>[] = [
    { key: 'code', header: 'Asset code', value: (row) => row.code },
    { key: 'name', header: 'Asset', value: (row) => row.name },
    { key: 'status', header: 'Status', value: (row) => ASSET_STATUS_LABEL[row.status], cell: (row) => <AssetStatusBadge status={row.status} />, mobile: 'aside' },
    { key: 'category', header: 'Category', value: (row) => row.category },
    { key: 'subcategory', header: 'Subcategory', value: (row) => row.subcategory, extra: true },
    ...(hotel.hotelId ? [] : [{ key: 'hotel', header: 'Hotel', value: (row: AssetRow) => row.hotel }]),
    { key: 'location', header: 'Location', value: (row) => row.location },
    { key: 'condition', header: 'Condition', value: (row) => row.condition, cell: (row) => <ConditionBadge condition={row.condition} /> },
    { key: 'brand', header: 'Brand', value: (row) => row.brand },
    { key: 'model', header: 'Model', value: (row) => row.model, extra: true },
    { key: 'serialNumber', header: 'Serial number', value: (row) => row.serialNumber },
    { key: 'quantity', header: 'Quantity', type: 'number', value: (row) => row.quantity },
    { key: 'purchaseDate', header: 'Bought on', type: 'date', value: (row) => row.purchaseDate, extra: true },
    { key: 'purchasePrice', header: 'Purchase price', type: 'money', value: (row) => row.purchasePrice },
    { key: 'vendor', header: 'Supplier', value: (row) => hotel.vendorName(row.vendorId), extra: true },
    { key: 'warrantyExpiry', header: 'Warranty until', type: 'date', value: (row) => row.warrantyExpiry, extra: true },
    { key: 'responsible', header: 'Responsible', value: (row) => hotel.userName(row.responsibleUserId), extra: true },
    { key: 'repairCount', header: 'Repairs', type: 'number', value: (row) => row.repairCount, extra: true },
    { key: 'repairCost', header: 'Repair cost', type: 'money', value: (row) => row.repairCost, extra: true },
    { key: 'nextServiceDate', header: 'Next service', type: 'date', value: (row) => row.nextServiceDate, extra: true },
    { key: 'attention', header: 'Needs attention', value: (row) => row.attention.join(', ') },
  ];
  return (
    <Page title="Asset register" icon={Package} actions={create && <><Button variant="outline" onClick={() => setImporting(true)}><Upload className="mr-2 h-4 w-4" aria-hidden="true" />Import</Button><LinkButton icon={Plus} href={`${HOME}/assets/new`}>Register asset</LinkButton></>}>
      <Register<AssetRow>
        page="assets" rows={data?.rows ?? null} loading={loading} error={error} retry={reload} columns={columns} exportName="Asset register" canExport={hotel.can('assets.export')} empty="No assets are registered yet."
        search={(row) => `${row.code} ${row.name} ${row.category} ${row.subcategory ?? ''} ${row.brand ?? ''} ${row.model ?? ''} ${row.serialNumber ?? ''} ${row.location} ${row.hotel}`} searchPlaceholder="Code, name, serial, brand, place…"
        href={(row) => `${HOME}/assets/${row.id}`} onOpen={(row) => router.push(`${HOME}/assets/${row.id}`)}
        filters={[
          { key: 'status', label: 'Status', options: [{ value: 'held', label: 'All in use' }, ...ASSET_STATUSES.map((status) => ({ value: status, label: ASSET_STATUS_LABEL[status] }))], test: (row, value) => (value === 'held' ? !GONE_STATUSES.includes(row.status) : row.status === value) },
          { key: 'category', label: 'Category', options: hotel.categories.map((category) => ({ value: category.id, label: category.name })), test: (row, value) => row.categoryId === value },
          { key: 'condition', label: 'Condition', options: CONDITIONS.map((condition) => ({ value: condition, label: condition })), test: (row, value) => row.condition === value },
          { key: 'location', label: 'Place', options: hotel.locations.filter((place) => ['building', 'floor', 'department', 'store'].includes(place.type) && (hotel.hotelId ? place.hotelId === hotel.hotelId : true) && hotel.hotels.some((entry) => entry.id === place.hotelId)).map((place) => ({ value: place.id, label: `${hotel.hotelId ? '' : `${hotel.hotelName(place.hotelId)} › `}${hotel.place(place.id)}` })), test: (row, value) => { for (let at = row.locationId ? hotel.index.get(row.locationId) : undefined, guard = 0; at && guard < 10; at = at.parentId ? hotel.index.get(at.parentId) : undefined, guard += 1) if (at.id === value) return true; return false; } },
          { key: 'attention', label: 'Attention', options: [{ value: 'serial', label: 'Duplicate serial number' }, { value: 'replace', label: 'Assess for replacement' }], test: (row, value) => row.attention.some((entry) => entry.startsWith(value === 'serial' ? 'Duplicate' : 'Assess')) },
        ]}
        above={(shown) => <Strip items={[{ label: 'Assets', value: number(shown.reduce((all, row) => all + row.quantity, 0)) }, { label: 'Purchase value', value: money(shown.reduce((all, row) => all + (row.purchasePrice ?? 0), 0)) }, { label: 'Not working', value: number(shown.filter((row) => ['faulty', 'under_repair'].includes(row.status)).length) }, { label: 'Repair cost so far', value: money(shown.reduce((all, row) => all + row.repairCost, 0)) }]} />}
        bulk={(selected) => <>
          <Button size="sm" variant="outline" onClick={() => setLabels(selected)}><QrCode className="mr-2 h-4 w-4" aria-hidden="true" />Print labels</Button>
          {hotel.can('transfers.create') && new Set(selected.map((row) => row.hotelId)).size === 1 && selected.every((row) => !row.busy) && <Button size="sm" variant="outline" onClick={() => router.push(`${HOME}/transfers?new=1&hotel=${selected[0].hotelId}&assets=${selected.slice(0, 100).map((row) => row.id).join(',')}`)}><ArrowLeftRight className="mr-2 h-4 w-4" aria-hidden="true" />Transfer</Button>}
        </>}
      />
      {labels && <LabelsDialog assets={labels} onClose={() => setLabels(null)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} onDone={reload} />}
    </Page>
  );
}

/* ── register and edit ── */

function AssetForm({ asset, hotelId, defaults, onDone, onCancel }: { asset?: HotelAsset; hotelId: string | null; defaults?: FormValues; onDone: (asset: HotelAsset, message: string) => void; onCancel: () => void }) {
  const hotel = useHotel();
  const [at, setAt] = useState(hotelId);
  const [copies, setCopies] = useState('1');
  const form = useForm(asset ? { ...asset, reason: '' } : { quantity: 1, condition: 'New', custom: {}, ...defaults });
  const { values, errors, set, busy, submit } = form;
  const category = hotel.categories.find((entry) => entry.id === values.categoryId);
  const fields = formFields('asset', hotel.settings.fields).filter((field) => !(field.key === 'quantity' && category && category.tracking !== 'quantity'));
  const custom = customFieldDefs(category?.customFields ?? []);
  const manual = asset && !asset.openRepairIds.length && !asset.activeTransferId && !asset.activeDisposalId;
  const save = async () => {
    const quantity = category?.tracking === 'quantity' ? values.quantity : 1;
    const result = await submit((clientRequestId) => hotelSend<{ asset: HotelAsset; count?: number; duplicateSerials?: number }>(asset ? 'PATCH' : 'POST', asset ? `assets/${asset.id}` : 'assets', {
      ...Object.fromEntries(fields.map((field) => [field.key, values[field.key]])), quantity, custom: values.custom, clientRequestId,
      ...(asset ? { reason: values.reason, status: values.status, expectedUpdatedAt: asset.updatedAt } : { hotelId: at, copies: Number(copies) || 1 }),
    }));
    if (result) onDone(result.asset, asset ? 'Asset saved' : `${result.count && result.count > 1 ? `${result.count} assets` : result.asset.code} registered${result.duplicateSerials ? '. The serial number is already on another asset: please review it' : ''}`);
  };
  return (
    <form className="space-y-6" onSubmit={(event) => { event.preventDefault(); if (!busy) void save(); }}>
      {!asset && !hotelId && <div className="max-w-md"><HotelField value={at} onChange={(id) => { setAt(id); set('locationId', null); }} /></div>}
      <Panel><FormFields fields={fields} values={values} errors={errors} onChange={set} hotelId={at} />
        {category && <p className="mt-3 text-xs text-muted-foreground">{TRACKING_LABEL[category.tracking]}.</p>}
      </Panel>
      {custom.length > 0 && <Panel><FormFields fields={custom} values={(values.custom as FormValues) ?? {}} errors={Object.fromEntries(Object.entries(errors).map(([key, message]) => [key.replace(/^custom\./, ''), message]))} onChange={(key, value) => set('custom', { ...(values.custom as FormValues), [key]: value })} hotelId={at} /></Panel>}
      {!asset && category?.tracking !== 'quantity' && <Panel><div className="max-w-xs space-y-1.5"><div className="flex items-center gap-1.5"><Label htmlFor="copies">How many identical pieces</Label><InfoTip>Each one gets its own code. Fill in their serial numbers afterwards.</InfoTip></div><Input id="copies" type="number" min={1} max={100} value={copies} onChange={(event) => setCopies(event.target.value)} /></div></Panel>}
      {asset && <Panel><FormFields values={values} errors={errors} onChange={set} hotelId={at} fields={[{ key: 'reason', label: 'Reason for the change', type: 'textarea', wide: true, help: 'Needed when the price, quantity, serial number or status changes.' }]} />
        {manual && <div className="mt-4 max-w-xs space-y-1.5"><Label htmlFor="status">Status</Label><Picker id="status" clearable={false} value={String(values.status)} onChange={(value) => set('status', value)} options={[...new Set([asset.status, ...MANUAL_ASSET_STATUSES])].map((status) => ({ value: status, label: ASSET_STATUS_LABEL[status] }))} /></div>}
      </Panel>}
      <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button><Button type="submit" disabled={busy || !at}>{busy ? 'Saving…' : 'Save'}</Button></div>
    </form>
  );
}

export function NewAssetScreen() {
  const hotel = useHotel();
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useToast();
  const location = params?.get('location') ?? null;
  const at = location ? (hotel.index.get(location)?.hotelId ?? hotel.hotelId) : hotel.hotelId;
  return (
    <Page title="Register an asset" icon={Package} back={`${HOME}/assets`} path={[{ label: 'Asset register', href: `${HOME}/assets` }]}>
      {hotel.can('assets.create', at) ? <AssetForm key={at ?? 'any'} hotelId={at} defaults={{ locationId: location, categoryId: params?.get('category') ?? null }} onCancel={() => router.push(`${HOME}/assets`)} onDone={(asset, message) => { toast({ title: message }); router.push(`${HOME}/assets/${asset.id}`); }} /> : <Empty>You are not allowed to register assets here.</Empty>}
    </Page>
  );
}

/* ── one asset ── */

interface Detail {
  asset: HotelAsset; category?: AssetCategory; path: string; coverage: Coverage; bookValue: number | null; replacementReasons: string[];
  analytics: { lifetimeCost: number; breakdowns: number; averageCost: number; downtimeHours: number; repeatBreakdowns: number; costPercent: number | null };
  repairs: HotelRepair[]; services: { type: string; date: string; detail: string | null; cost: number; link: string | null }[]; workOrders: WorkOrder[]; transfers: AssetTransfer[]; claims: WarrantyClaim[]; disposals: DisposalRequest[]; serialMatches: { id: string; code: string; name: string }[]; history: HistoryEntry[];
}

export function AssetScreen({ assetId }: { assetId: string }) {
  const hotel = useHotel();
  const { toast } = useToast();
  const { data, error, loading, reload } = useHotelQuery<Detail>(`assets/${encodeURIComponent(assetId)}`);
  const [dialog, setDialog] = useState<'edit' | 'label' | 'meter' | 'clear_serial' | 'flag' | 'unflag' | null>(null);
  const frame = { icon: Package, back: `${HOME}/assets`, path: [{ label: 'Asset register', href: `${HOME}/assets` }] };
  if (loading) return <Page title="Asset" {...frame}><Loading /></Page>;
  if (error || !data) return <Page title="Asset" {...frame}><LoadError message={error ?? 'Could not load.'} retry={reload} /></Page>;
  const { asset, category, coverage, analytics } = data;
  const can = (action: Parameters<typeof hotel.can>[0]) => hotel.can(action, asset.hotelId);
  const gone = GONE_STATUSES.includes(asset.status);
  const steps = { meter: ['Record operating hours', [{ key: 'hours', label: 'Meter reading (hours)', type: 'number', required: true, min: 0 }, { key: 'note', label: 'Note', type: 'textarea', wide: true }]], clear_serial: ['Review serial number', [{ key: 'note', label: 'What you found', type: 'textarea', required: true, wide: true }]], flag: ['Flag for replacement', [{ key: 'note', label: 'Reason', type: 'textarea', required: true, wide: true }]], unflag: ['Remove replacement flag', []] } as const;
  if (dialog === 'edit') return <Page title={`Edit ${asset.code}`} {...frame}><AssetForm asset={asset} hotelId={asset.hotelId} onCancel={() => setDialog(null)} onDone={(_, message) => { toast({ title: message }); setDialog(null); void reload(); }} /></Page>;
  const serviceTypes = [...new Set(data.services.map((service) => service.type))];
  const more = [
    can('assets.edit') || can('maintenance.perform') ? ['meter', 'Record operating hours'] : null,
    can('disposal.create') ? (asset.replacementFlag ? ['unflag', 'Remove replacement flag'] : ['flag', 'Flag for replacement']) : null,
  ].filter(Boolean) as ['meter' | 'flag' | 'unflag', string][];
  return (
    <Page title={`${asset.code} ${asset.name}`} {...frame} badge={<AssetStatusBadge status={asset.status} />} actions={<>
      <Button variant="outline" onClick={() => setDialog('label')}><QrCode className="mr-2 h-4 w-4" aria-hidden="true" />Label</Button>
      {!gone && can('assets.edit') && <Button variant="outline" onClick={() => setDialog('edit')}><Pencil className="mr-2 h-4 w-4" aria-hidden="true" />Edit</Button>}
      {!gone && !asset.activeTransferId && !asset.activeDisposalId && asset.status !== 'missing' && can('transfers.create') && <LinkButton variant="outline" icon={ArrowLeftRight} href={`${HOME}/transfers?new=1&hotel=${asset.hotelId}&assets=${asset.id}`}>{asset.atVendorId ? 'Bring back' : 'Transfer'}</LinkButton>}
      {!gone && can('repairs.create') && <LinkButton icon={Wrench} href={`${HOME}/repairs/new?hotel=${asset.hotelId}&asset=${asset.id}`}><span className="sm:hidden">Repair</span><span className="hidden sm:inline">Raise complaint</span></LinkButton>}
      {!gone && (more.length > 0 || can('disposal.create')) && <DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" size="icon" aria-label="More actions"><MoreHorizontal className="h-4 w-4" aria-hidden="true" /></Button></DropdownMenuTrigger><DropdownMenuContent align="end">{more.map(([key, label]) => <DropdownMenuItem key={key} onSelect={() => setDialog(key)}>{label}</DropdownMenuItem>)}{can('disposal.create') && !asset.activeDisposalId && <DropdownMenuItem asChild><Link href={`${HOME}/disposal?new=1&hotel=${asset.hotelId}&asset=${asset.id}`}>Dispose or replace</Link></DropdownMenuItem>}{can('maintenance.edit') && <DropdownMenuItem asChild><Link href={`${HOME}/maintenance?tab=schedules&new=1&hotel=${asset.hotelId}&asset=${asset.id}`}>Schedule maintenance</Link></DropdownMenuItem>}{can('contracts.edit') && asset.warrantyExpiry && <DropdownMenuItem asChild><Link href={`${HOME}/warranties?claim=1&hotel=${asset.hotelId}&asset=${asset.id}`}>Raise warranty claim</Link></DropdownMenuItem>}</DropdownMenuContent></DropdownMenu>}
    </>}>
      <div className="space-y-4">
        {asset.serialReview?.status === 'pending' && <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">Serial number {asset.serialNumber} is also on {data.serialMatches.length ? data.serialMatches.map((match, index) => <span key={match.id}>{index ? ', ' : ''}<Link className="font-medium underline" href={`${HOME}/assets/${match.id}`}>{match.code} {match.name}</Link></span>) : 'another asset'}.{can('assets.edit') && <> <button type="button" className="font-medium underline" onClick={() => setDialog('clear_serial')}>Record what you found</button></>}</div>}
        {(asset.replacementFlag || data.replacementReasons.length > 0) && !gone && <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">Assess for replacement: {asset.replacementFlag?.reason ?? data.replacementReasons.join('; ')}.</div>}
        <Panel><Facts items={[
          ['Hotel', hotel.hotelName(asset.hotelId)], ['Location', asset.atVendorId ? `With ${hotel.vendorName(asset.atVendorId)}` : data.path], ['Exact location', asset.exactLocation], ['Category', category?.name], ['Subcategory', asset.subcategory], ['Brand', asset.brand], ['Model', asset.model], ['Serial number', asset.serialNumber], ['Quantity', `${asset.quantity}${asset.unit ? ` ${asset.unit}` : ''}`], ['Condition', <ConditionBadge key="c" condition={asset.condition} />], ['Responsible employee', hotel.userName(asset.responsibleUserId)], ['Installed on', day(asset.installationDate)], ['Operating hours', number(asset.meterHours)], ['Old code', asset.legacyCode as string | null], ['Last verified', day(asset.lastVerifiedAt)],
          ...(category?.customFields ?? []).map((field): [string, React.ReactNode] => { const value = asset.custom?.[field.key]; return [field.label, field.type === 'date' ? day(value as string) : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value]; }),
        ]} /></Panel>
        <Strip items={[{ label: 'Purchase price', value: money(asset.purchasePrice) }, ...(data.bookValue !== null ? [{ label: 'Book value', value: money(data.bookValue) }] : []), { label: 'Lifetime repair cost', value: money(analytics.lifetimeCost) }, { label: 'Of its price', value: analytics.costPercent === null ? '—' : `${analytics.costPercent}%` }, { label: 'Breakdowns', value: analytics.breakdowns }, { label: 'Repeat breakdowns', value: analytics.repeatBreakdowns }, { label: 'Average repair', value: money(analytics.averageCost) }, { label: 'Out of use', value: `${analytics.downtimeHours} h` }]} />
        <Tabs defaultValue="repairs">
          <div className="overflow-x-auto"><TabsList><TabsTrigger value="repairs">Repairs</TabsTrigger><TabsTrigger value="services">Services</TabsTrigger><TabsTrigger value="cover">Purchase and cover</TabsTrigger><TabsTrigger value="moves">Transfers</TabsTrigger><TabsTrigger value="files">Photos and documents</TabsTrigger><TabsTrigger value="timeline">Timeline</TabsTrigger></TabsList></div>
          <TabsContent value="repairs"><Panel><MiniTable rows={data.repairs} empty="Never repaired." keyOf={(row) => row.id} columns={[{ header: 'Number', cell: (row) => <TextLink href={`${HOME}/repairs/${row.id}`}>{row.number}</TextLink> }, { header: 'Broke down', cell: (row) => moment(row.breakdownAt) }, { header: 'Problem', cell: (row) => row.problem }, { header: 'Cause', cell: (row) => row.rootCause ?? '—' }, { header: 'Repaired by', cell: (row) => (row.external ? hotel.vendorName(row.vendorId) : row.assignedToName) ?? '—' }, { header: 'Out of use', right: true, cell: (row) => `${Math.round(row.downtimeMinutes / 6) / 10} h` }, { header: 'Cost', right: true, cell: (row) => money(row.totalCost) }, { header: 'Status', cell: (row) => <RepairStatusBadge status={row.status} /> }]} /></Panel></TabsContent>
          <TabsContent value="services"><div className="space-y-4">
            {asset.nextServiceDate && <Panel><Facts items={[['Last service', day(asset.lastServiceDate)], ['Next service', day(asset.nextServiceDate)]]} /></Panel>}
            {serviceTypes.map((type) => <Panel key={type} title={type}><MiniTable rows={data.services.filter((service) => service.type === type)} keyOf={(_, index) => String(index)} columns={[{ header: 'Date', cell: (service) => day(service.date) }, { header: 'Details', cell: (service) => (service.link ? <TextLink href={service.link}>{service.detail}</TextLink> : (service.detail ?? '—')) }, { header: 'Cost', right: true, cell: (service) => money(service.cost) }]} /></Panel>)}
            {!serviceTypes.length && <Panel><p className="text-sm text-muted-foreground">No services recorded.</p></Panel>}
            <Panel title="Maintenance tasks"><MiniTable rows={data.workOrders} keyOf={(order) => order.id} columns={[{ header: 'Task', cell: (order) => <TextLink href={`${HOME}/maintenance?id=${order.id}`}>{order.number}</TextLink> }, { header: 'Schedule', cell: (order) => order.scheduleName }, { header: 'Due', cell: (order) => day(order.dueDate) }, { header: 'Status', cell: (order) => <StateBadge state={order.status} /> }]} /></Panel>
          </div></TabsContent>
          <TabsContent value="cover"><div className="space-y-4">
            <Panel title="Purchase"><Facts items={[['Bought on', day(asset.purchaseDate)], ['Supplier', hotel.vendorName(asset.vendorId)], ['Purchase order', asset.poReference], ['Invoice', asset.invoiceNumber], ['Useful life', asset.usefulLifeYears ? `${asset.usefulLifeYears} years` : null]]} /></Panel>
            <Panel title="Warranty"><Facts items={[['Provider', asset.warrantyProvider], ['From', day(asset.warrantyStart)], ['Until', day(asset.warrantyExpiry)], ['Remaining', asset.warrantyExpiry ? <DaysLeft key="d" days={daysBetween(hotel.today, asset.warrantyExpiry)} /> : null], ['Terms', asset.warrantyTerms as string | null], ['Covered components', asset.coveredComponents as string | null], ['Exclusions', asset.warrantyExclusions as string | null], ['AMC', coverage.amc ? <TextLink key="a" href={`${HOME}/amc?id=${coverage.amc.contractId}`}>{coverage.amc.number}, until {day(coverage.amc.until)}</TextLink> : null]]} /></Panel>
            <Panel title="Warranty claims"><MiniTable rows={data.claims} keyOf={(claim) => claim.id} columns={[{ header: 'Date', cell: (claim) => day(claim.claimDate) }, { header: 'Number', cell: (claim) => claim.claimNumber ?? '—' }, { header: 'Claim', cell: (claim) => claim.description }, { header: 'Outcome', cell: (claim) => claim.outcome ?? '—' }, { header: 'Status', cell: (claim) => <StatusBadge>{claim.status}</StatusBadge> }]} /></Panel>
          </div></TabsContent>
          <TabsContent value="moves"><div className="space-y-4">
            <Panel title="Transfers"><MiniTable rows={data.transfers} keyOf={(move) => move.id} columns={[{ header: 'Number', cell: (move) => <TextLink href={`${HOME}/transfers?id=${move.id}`}>{move.number}</TextLink> }, { header: 'Date', cell: (move) => day(move.createdAt) }, { header: 'To', cell: (move) => (move.to.kind === 'vendor' ? hotel.vendorName(move.to.vendorId) : `${hotel.hotelName(move.to.hotelId)} › ${hotel.place(move.to.locationId)}`) }, { header: 'Reason', cell: (move) => move.reason }, { header: 'Status', cell: (move) => <StateBadge state={move.status} /> }]} /></Panel>
            <Panel title="Disposal and replacement"><MiniTable rows={data.disposals} keyOf={(row) => row.id} columns={[{ header: 'Number', cell: (row) => <TextLink href={`${HOME}/disposal?id=${row.id}`}>{row.number}</TextLink> }, { header: 'Request', cell: (row) => row.kind }, { header: 'Reason', cell: (row) => row.reason }, { header: 'Status', cell: (row) => <StateBadge state={row.status} /> }]} /></Panel>
          </div></TabsContent>
          <TabsContent value="files"><Panel><div className="space-y-4">{([['Photographs', asset.photos], ['Invoice', asset.invoiceFiles], ['Documents', asset.documents]] as const).map(([title, files]) => <div key={title}><h3 className="mb-2 text-sm font-medium">{title}</h3><Files files={files} /></div>)}</div></Panel></TabsContent>
          <TabsContent value="timeline"><Panel><History rows={data.history} /></Panel></TabsContent>
        </Tabs>
      </div>
      {dialog === 'label' && <LabelsDialog assets={[{ id: asset.id, code: asset.code, name: asset.name, hotel: hotel.hotelName(asset.hotelId), location: data.path }]} onClose={() => setDialog(null)} />}
      {dialog && dialog !== 'label' && <StepDialog title={steps[dialog][0]} fields={steps[dialog][1]} path={`assets/${asset.id}`} body={{ action: dialog }} hotelId={asset.hotelId} size="sm" onClose={() => setDialog(null)} onDone={reload} />}
    </Page>
  );
}

/* ── import ── */

interface ImportResult { preview: boolean; total: number; ready?: number; created?: number; failed: number; results: { row: number; name: string; errors: string[]; warnings: string[] }[] }

function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void | Promise<void> }) {
  const hotel = useHotel();
  const { toast } = useToast();
  const [at, setAt] = useState(hotel.hotelId);
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [check, setCheck] = useState<ImportResult | null>(null);
  const [fileName, setFileName] = useState('');
  const { submit, busy } = useForm({});
  const fail = (error: unknown) => toast({ title: 'The file could not be used', description: errorText(error), variant: 'destructive' });
  const template = () => exportWorkbook('Asset import template.xlsx', [
    { name: 'Assets', columns: IMPORT_COLUMNS.map((column) => ({ header: column, key: column, width: 20 })), rows: [] },
    { name: 'Categories', columns: [{ header: 'Category', key: 'name', width: 34 }, { header: 'Code', key: 'code', width: 10 }, { header: 'Subcategories', key: 'sub', width: 60 }], rows: hotel.categories.filter((entry) => entry.active).map((entry) => ({ name: entry.name, code: entry.code, sub: entry.subcategories.join(', ') })) },
    { name: 'Locations', columns: [{ header: 'Location', key: 'path', width: 60 }], rows: hotel.locations.filter((place) => place.hotelId === at && place.active).map((place) => ({ path: hotel.place(place.id) })) },
    { name: 'Conditions', columns: [{ header: 'Condition', key: 'name', width: 20 }], rows: CONDITIONS.map((name) => ({ name })) },
  ]).catch(fail);
  const read = async (file: File) => {
    try {
      const { default: ExcelJS } = await import('exceljs');
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(await file.arrayBuffer());
      const sheet = book.getWorksheet('Assets') ?? book.worksheets[0];
      if (!sheet) throw new Error('The file has no sheet.');
      const plain = (value: unknown): unknown => (value instanceof Date ? value.toISOString().slice(0, 10) : value && typeof value === 'object' ? ('result' in value ? plain(value.result) : 'text' in value ? value.text : 'richText' in value ? (value.richText as { text: string }[]).map((part) => part.text).join('') : '') : value);
      const headers = new Map<number, string>();
      sheet.getRow(1).eachCell((cell, column) => { const known = IMPORT_COLUMNS.find((entry) => entry.toLowerCase() === String(plain(cell.value)).trim().toLowerCase()); if (known) headers.set(column, known); });
      if (![...headers.values()].includes('Asset name')) throw new Error('The first row must hold the template’s column names.');
      const found: Record<string, unknown>[] = [];
      let blanks = 0;
      for (let at = 2; at <= sheet.rowCount; at += 1) {
        const row = Object.fromEntries([...headers].map(([column, name]) => [name, plain(sheet.getRow(at).getCell(column).value) ?? '']));
        if (Object.values(row).some((value) => String(value).trim())) {
          // A gap in the sheet would put every later error against the wrong row number.
          if (blanks) throw new Error(`Row ${at - 1} is empty. Remove empty rows between the assets.`);
          found.push(row);
        } else blanks += 1;
      }
      setFileName(file.name);
      setRows(found);
      setCheck(await submit(() => hotelSend<ImportResult>('POST', 'assets/import', { hotelId: at, rows: found, preview: true })));
    } catch (error) { setRows(null); setCheck(null); fail(error); }
  };
  const save = async () => {
    const result = await submit((clientRequestId) => hotelSend<ImportResult>('POST', 'assets/import', { hotelId: at, rows, preview: false, skipFailed: true, clientRequestId }));
    if (result) { toast({ title: `${result.created} assets imported${result.failed ? `, ${result.failed} rows left out` : ''}` }); await onDone(); if (!result.failed) onClose(); else setCheck({ ...result, ready: 0 }); }
  };
  const problems = () => exportWorkbook('Import errors.xlsx', [{ name: 'Errors', columns: [{ header: 'Row', key: '__row', width: 8 }, { header: 'Errors', key: '__errors', width: 60 }, { header: 'Warnings', key: '__warnings', width: 40 }, ...IMPORT_COLUMNS.map((column) => ({ header: column, key: column, width: 20 }))], rows: (check?.results ?? []).filter((entry) => entry.errors.length || entry.warnings.length).map((entry) => ({ __row: entry.row, __errors: entry.errors.join(' '), __warnings: entry.warnings.join(' '), ...(rows?.[entry.row - 2] ?? {}) })) }]).catch(fail);
  const listed = (check?.results ?? []).filter((entry) => entry.errors.length || entry.warnings.length);
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title="Import assets from Excel" size="xl" submitting={busy} onSubmit={save} submitLabel={check?.ready ? `Import ${check.ready} assets` : 'Import'} submitDisabled={!check?.ready}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {!hotel.hotelId && <HotelField value={at} onChange={(id) => { setAt(id); setCheck(null); setRows(null); }} />}
        <div className="flex flex-wrap items-end gap-2"><Button type="button" variant="outline" disabled={!at} onClick={() => void template()}>Download template</Button><Button type="button" variant="outline" disabled={!at || busy} asChild><label htmlFor="import-file" className="cursor-pointer">{busy ? 'Checking…' : fileName ? 'Choose another file' : 'Choose file'}</label></Button><input id="import-file" type="file" className="sr-only" disabled={!at || busy} accept=".xlsx" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void read(file); }} /></div>
      </div>
      {check && <>
        <Strip items={[{ label: fileName, value: `${check.total} rows` }, { label: check.preview ? 'Ready' : 'Imported', value: check.preview ? (check.ready ?? 0) : (check.created ?? 0) }, { label: 'With errors', value: check.failed, tone: check.failed ? 'danger' : undefined }]} />
        {listed.length > 0 && <>
          <div className="flex items-center justify-between gap-2"><p className="text-sm font-medium">Rows to look at</p><Button type="button" size="sm" variant="outline" onClick={() => void problems()}>Download error report</Button></div>
          <div className="max-h-72 overflow-y-auto"><MiniTable rows={listed.slice(0, 200)} keyOf={(entry) => String(entry.row)} columns={[{ header: 'Row', cell: (entry) => entry.row }, { header: 'Asset', cell: (entry) => entry.name || '—' }, { header: 'Errors', cell: (entry) => <span className="text-rose-600">{entry.errors.join(' ') || '—'}</span> }, { header: 'Warnings', cell: (entry) => entry.warnings.join(' ') || '—' }]} /></div>
        </>}
      </>}
    </FormDialog>
  );
}
