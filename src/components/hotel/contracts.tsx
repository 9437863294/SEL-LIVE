'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { FileText, Handshake, Plus, ShieldCheck } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FormDialog } from '@/components/shared/form-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import type { FormValues } from '@/lib/hotel/forms';
import { addDays, CLAIM_STATUSES, daysBetween, type AmcContract, type HotelVendor, type RepairStatus, type WarrantyClaim } from '@/lib/hotel/types';
import { useHotelQuery } from './api';
import { day, DaysLeft, Empty, Facts, Files, moment, money, RecordDialog, RecordHistoryPanel, RepairStatusBadge, StateBadge, StepDialog, Strip } from './kit';
import { HOME, MiniTable, Page, TextLink, useOpenId } from './page';
import { useHotel } from './provider';
import { Register, type Filter } from './register';

/** "Ending within" — a dashboard card may ask for its own number of days. */
function withinFilter<T extends { daysLeft: number }>(asked: string | null): Filter<T> {
  const days = [...new Set([7, 15, 30, 60, 90, ...(asked && Number(asked) > 0 ? [Number(asked)] : [])])].sort((a, b) => a - b);
  return { key: 'within', label: 'Ending', options: [...days.map((count) => ({ value: String(count), label: `Within ${count} days` })), { value: 'expired', label: 'Expired' }], test: (row, value) => (value === 'expired' ? row.daysLeft < 0 : row.daysLeft >= 0 && row.daysLeft <= Number(value)) };
}
const leftStrip = (rows: { daysLeft: number }[], label: string) => <Strip items={[{ label, value: rows.length }, { label: 'In force', value: rows.filter((row) => row.daysLeft >= 0).length }, { label: 'Ending in 30 days', value: rows.filter((row) => row.daysLeft >= 0 && row.daysLeft <= 30).length, tone: 'warning' }, { label: 'Expired', value: rows.filter((row) => row.daysLeft < 0).length }]} />;

/* ── warranties ── */

interface WarrantyRow { id: string; code: string; name: string; categoryId: string; hotelId: string; hotel: string; provider: string | null; start: string | null; expiry: string; terms: string | null; components: string | null; exclusions: string | null; daysLeft: number; claims: number }

export function WarrantiesScreen() {
  const hotel = useHotel();
  const params = useSearchParams();
  const { data, error, loading, reload } = useHotelQuery<{ rows: WarrantyRow[]; claims: WarrantyClaim[] }>(hotel.at('warranties'));
  const [claim, setClaim] = useState<WarrantyClaim | 'new' | null>(params?.get('claim') === '1' ? 'new' : null);
  const name = (id: string) => data?.rows.find((row) => row.id === id)?.name ?? '';
  const shared = { loading, error, retry: reload, canExport: hotel.can('reports.export') };
  return (
    <Page title="Warranties" icon={ShieldCheck} actions={hotel.can('contracts.edit') && <Button onClick={() => setClaim('new')}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Raise claim</Button>}>
      <Tabs defaultValue="warranties">
        <TabsList><TabsTrigger value="warranties">Warranties</TabsTrigger><TabsTrigger value="claims">Claims</TabsTrigger></TabsList>
        <TabsContent value="warranties">
          <Register<WarrantyRow> {...shared} page="warranties" rows={data?.rows ?? null} empty="No asset has a warranty recorded." exportName="Warranties" href={(row) => `${HOME}/assets/${row.id}`} search={(row) => `${row.code} ${row.name} ${row.provider ?? ''} ${row.hotel}`} above={(shown) => leftStrip(shown, 'Warranties')}
            filters={[withinFilter<WarrantyRow>(params?.get('within') ?? null), { key: 'category', label: 'Category', options: hotel.categories.map((category) => ({ value: category.id, label: category.name })), test: (row, value) => row.categoryId === value }]}
            columns={[{ key: 'code', header: 'Asset code', value: (row) => row.code }, { key: 'name', header: 'Asset', value: (row) => row.name }, { key: 'category', header: 'Category', value: (row) => hotel.categoryName(row.categoryId) }, ...(hotel.hotelId ? [] : [{ key: 'hotel', header: 'Hotel', value: (row: WarrantyRow) => row.hotel }]), { key: 'provider', header: 'Provider', value: (row) => row.provider }, { key: 'start', header: 'From', type: 'date', value: (row) => row.start }, { key: 'expiry', header: 'Until', type: 'date', value: (row) => row.expiry }, { key: 'claims', header: 'Claims', type: 'number', value: (row) => row.claims }, { key: 'components', header: 'Covered components', value: (row) => row.components, extra: true }, { key: 'exclusions', header: 'Exclusions', value: (row) => row.exclusions, extra: true }, { key: 'left', header: 'Remaining', mobile: 'aside', value: (row) => row.daysLeft, cell: (row) => <DaysLeft days={row.daysLeft} /> }]} />
        </TabsContent>
        <TabsContent value="claims">
          <Register<WarrantyClaim> {...shared} page="claims" rows={data?.claims ?? null} empty="No claims yet." exportName="Warranty claims" onOpen={(row) => hotel.can('contracts.edit', row.hotelId) && setClaim(row)} search={(row) => `${row.assetCode} ${row.claimNumber ?? ''} ${row.description}`}
            filters={[{ key: 'status', label: 'Status', options: CLAIM_STATUSES.map((status) => ({ value: status, label: status })), test: (row, value) => row.status === value }]}
            columns={[{ key: 'asset', header: 'Asset code', value: (row) => row.assetCode, cell: (row) => <TextLink href={`${HOME}/assets/${row.assetId}`}>{row.assetCode}</TextLink> }, { key: 'name', header: 'Asset', value: (row) => name(row.assetId) }, { key: 'date', header: 'Claimed on', type: 'date', value: (row) => row.claimDate }, { key: 'number', header: 'Claim number', value: (row) => row.claimNumber }, { key: 'description', header: 'Claim', value: (row) => row.description }, { key: 'outcome', header: 'Outcome', value: (row) => row.outcome }, { key: 'status', header: 'Status', mobile: 'aside', value: (row) => row.status, cell: (row) => <StatusBadge tone={row.status === 'Settled' ? 'success' : row.status === 'Rejected' ? 'danger' : 'info'}>{row.status}</StatusBadge> }]} />
        </TabsContent>
      </Tabs>
      {claim && <RecordDialog form="claim" title={claim === 'new' ? 'Raise warranty claim' : `Claim on ${claim.assetCode}`} path="claims" record={claim === 'new' ? null : (claim as unknown as FormValues)} defaults={{ assetId: params?.get('asset') ?? null, claimDate: hotel.today, status: 'Raised' }} hotelId={claim === 'new' ? hotel.hotelId : claim.hotelId} pickHotel onClose={() => setClaim(null)} onSaved={reload} />}
    </Page>
  );
}

/* ── AMC ── */

type AmcRow = AmcContract & { vendor: string; hotel: string; daysLeft: number; covered: number; done: number; pending: number };

export function AmcScreen() {
  const hotel = useHotel();
  const params = useSearchParams();
  const { data, error, loading, reload } = useHotelQuery<{ rows: AmcRow[] }>(hotel.at('contracts'));
  const [dialog, setDialog] = useState<AmcRow | 'new' | null>(null);
  const [open, setOpen] = useOpenId();
  const row = data?.rows.find((entry) => entry.id === open);
  return (
    <Page title="AMC contracts" icon={FileText} actions={hotel.can('contracts.edit') && <Button onClick={() => setDialog('new')}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add contract</Button>}>
      <Register<AmcRow> page="amc" rows={data?.rows ?? null} loading={loading} error={error} retry={reload} empty="No contracts yet." exportName="AMC contracts" canExport={hotel.can('reports.export')} onOpen={(entry) => setOpen(entry.id)} search={(entry) => `${entry.number} ${entry.vendor} ${entry.hotel}`} above={(shown) => leftStrip(shown, 'Contracts')} filters={[withinFilter<AmcRow>(params?.get('within') ?? null)]}
        columns={[{ key: 'number', header: 'Contract', value: (entry) => entry.number, cell: (entry) => <button type="button" className="font-medium text-primary hover:underline" onClick={() => setOpen(entry.id)}>{entry.number}</button> }, { key: 'vendor', header: 'Service provider', value: (entry) => entry.vendor }, ...(hotel.hotelId ? [] : [{ key: 'hotel', header: 'Hotel', value: (entry: AmcRow) => entry.hotel }]), { key: 'start', header: 'From', type: 'date', value: (entry) => entry.startDate }, { key: 'end', header: 'Until', type: 'date', value: (entry) => entry.endDate }, { key: 'value', header: 'Value', type: 'money', value: (entry) => entry.value }, { key: 'covered', header: 'Assets covered', type: 'number', value: (entry) => entry.covered }, { key: 'done', header: 'Visits made', type: 'number', value: (entry) => entry.done }, { key: 'pending', header: 'Visits pending', type: 'number', value: (entry) => entry.pending }, { key: 'left', header: 'Remaining', mobile: 'aside', value: (entry) => entry.daysLeft, cell: (entry) => <DaysLeft days={entry.daysLeft} /> }]} />
      {dialog && <RecordDialog form="amc" title={dialog === 'new' ? 'Add AMC contract' : `Edit ${dialog.number}`} path="contracts" record={dialog === 'new' ? null : (dialog as unknown as FormValues)} hotelId={dialog === 'new' ? hotel.hotelId : dialog.hotelId} pickHotel onClose={() => setDialog(null)} onSaved={reload} />}
      {open && !dialog && !loading && (row ? <AmcDialog key={row.updatedAt} row={row} onClose={() => setOpen(null)} onEdit={() => setDialog(row)} reload={reload} /> : data && <FormDialog open onOpenChange={() => setOpen(null)} title="AMC contract"><Empty>That contract was not found, or belongs to a hotel that is not shown.</Empty></FormDialog>)}
    </Page>
  );
}

function AmcDialog({ row, onClose, onEdit, reload }: { row: AmcRow; onClose: () => void; onEdit: () => void; reload: () => Promise<void> }) {
  const hotel = useHotel();
  const [step, setStep] = useState<{ action: 'renew' } | { action: 'visit'; index: number; status: 'completed' | 'missed' | 'pending' } | null>(null);
  const edit = hotel.can('contracts.edit', row.hotelId);
  if (step) return step.action === 'renew'
    ? <StepDialog title={`Renew ${row.number}`} submitLabel="Renew" path={`contracts/${row.id}`} body={{ action: 'renew' }} hotelId={row.hotelId} defaults={{ startDate: addDays(row.endDate, 1), endDate: addDays(row.endDate, daysBetween(row.startDate, row.endDate) + 1), value: row.value }} fields={[{ key: 'startDate', label: 'New period from', type: 'date', required: true }, { key: 'endDate', label: 'Until', type: 'date', required: true }, { key: 'value', label: 'Contract value', type: 'money', min: 0 }, { key: 'note', label: 'Note', type: 'textarea', wide: true }]} onClose={() => setStep(null)} onDone={reload} />
    : <StepDialog title={`Visit due ${day(row.visits[step.index].date)}`} submitLabel={step.status === 'completed' ? 'Record visit' : step.status === 'missed' ? 'Mark missed' : 'Mark pending'} path={`contracts/${row.id}`} body={step} hotelId={row.hotelId} defaults={{ doneOn: hotel.today }} fields={[...(step.status === 'completed' ? [{ key: 'doneOn', label: 'Visited on', type: 'date' as const, required: true }] : []), { key: 'note', label: 'Note', type: 'textarea', wide: true }]} onClose={() => setStep(null)} onDone={reload} />;
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={`AMC ${row.number}`} size="xl" footer={<div className="flex flex-wrap justify-end gap-2">{edit && <Button type="button" variant="outline" onClick={onEdit}>Edit</Button>}{edit && <Button type="button" onClick={() => setStep({ action: 'renew' })}>Renew</Button>}<Button type="button" variant="outline" onClick={onClose}>Close</Button></div>}>
      <Facts items={[['Service provider', <TextLink key="v" href={`${HOME}/vendors?id=${row.vendorId}`}>{row.vendor}</TextLink>], ['Hotel', row.hotel], ['From', day(row.startDate)], ['Until', day(row.endDate)], ['Remaining', <DaysLeft key="d" days={row.daysLeft} />], ['Value', money(row.value)], ['Response time', row.responseHours === null ? null : `${row.responseHours} hours`], ['Payment reference', row.paymentReference as string | null], ['Assets covered', row.covered], ['Categories covered', row.categoryIds.map(hotel.categoryName).join(', ')], ['Covered components', row.coveredComponents], ['Exclusions', row.exclusions], ['Terms', row.terms]]} />
      <div><p className="mb-1 text-sm font-medium">Service visits</p><MiniTable rows={row.visits} empty="No visits are planned." keyOf={(_, index) => String(index)} columns={[{ header: 'Planned', cell: (visit) => day(visit.date) }, { header: 'Made on', cell: (visit) => day(visit.doneOn) }, { header: 'Status', cell: (visit) => <StateBadge state={visit.status === 'missed' ? 'rejected' : visit.status} /> }, { header: 'Note', cell: (visit) => visit.note ?? '—' }, ...(edit ? [{ header: 'Record', cell: (visit: AmcRow['visits'][number], index: number) => <span className="flex gap-1">{visit.status === 'pending' ? <><Button type="button" size="sm" variant="outline" onClick={() => setStep({ action: 'visit', index, status: 'completed' })}>Made</Button><Button type="button" size="sm" variant="ghost" onClick={() => setStep({ action: 'visit', index, status: 'missed' })}>Missed</Button></> : <Button type="button" size="sm" variant="ghost" onClick={() => setStep({ action: 'visit', index, status: 'pending' })}>Undo</Button>}</span> }] : [])]} /></div>
      {row.renewals.length > 0 && <div><p className="mb-1 text-sm font-medium">Earlier periods</p><MiniTable rows={row.renewals} keyOf={(period) => period.at} columns={[{ header: 'From', cell: (period) => day(period.startDate) }, { header: 'Until', cell: (period) => day(period.endDate) }, { header: 'Value', right: true, cell: (period) => money(period.value) }, { header: 'Renewed by', cell: (period) => period.byName }]} /></div>}
      {row.files?.length > 0 && <Files files={row.files} />}
      <details><summary className="cursor-pointer text-sm font-medium">History</summary><div className="mt-3"><RecordHistoryPanel recordId={row.id} /></div></details>
    </FormDialog>
  );
}

/* ── vendors ── */

type VendorRow = HotelVendor & {
  performance: { jobs: number; completed: number; responseHours: number | null; completionHours: number | null; totalCost: number; averageCost: number | null; repeatComplaints: number; quality: number | null; onTimePercent: number | null };
  contracts: { id: string; number: string; endDate: string; hotelId: string }[];
  repairs: { id: string; number: string; equipmentName: string; status: RepairStatus; totalCost: number; vendorBillNumber: string | null; paymentReference: string | null; reportedAt: string }[];
};

export function VendorsScreen() {
  const hotel = useHotel();
  const { data, error, loading, reload } = useHotelQuery<{ rows: VendorRow[] }>('vendors');
  const [dialog, setDialog] = useState<VendorRow | 'new' | null>(null);
  const [open, setOpen] = useOpenId();
  const row = data?.rows.find((entry) => entry.id === open);
  const edit = hotel.can('vendors.edit', null);
  const after = async () => { await Promise.all([reload(), hotel.reload()]); };
  const record = (vendor: VendorRow): FormValues => ({ ...vendor, serviceCategories: vendor.profile?.serviceCategories ?? [], hotelIds: vendor.profile?.hotelIds ?? [], contractDetails: vendor.profile?.contractDetails, rating: vendor.profile?.rating });
  const categories = [...new Set((data?.rows ?? []).flatMap((entry) => entry.profile?.serviceCategories ?? []))].sort();
  return (
    <Page title="Service vendors" icon={Handshake} actions={edit && <Button onClick={() => setDialog('new')}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add vendor</Button>}>
      <Register<VendorRow> page="vendors" rows={data?.rows ?? null} loading={loading} error={error} retry={reload} empty="No vendors yet." exportName="Service vendors" canExport={hotel.can('reports.export')} onOpen={(entry) => setOpen(entry.id)} search={(entry) => `${entry.name} ${entry.code} ${entry.contactPerson ?? ''} ${entry.phone ?? ''} ${entry.gstin ?? ''} ${(entry.profile?.serviceCategories ?? []).join(' ')}`}
        filters={[{ key: 'service', label: 'Service', options: categories.map((name) => ({ value: name, label: name })), test: (entry, value) => Boolean(entry.profile?.serviceCategories.includes(value)) }, { key: 'used', label: 'Used', options: [{ value: '1', label: 'With repairs or contracts' }], test: (entry) => entry.performance.jobs > 0 || entry.contracts.length > 0 }]}
        columns={[{ key: 'name', header: 'Vendor', value: (entry) => entry.name, cell: (entry) => <button type="button" className="font-medium text-primary hover:underline" onClick={() => setOpen(entry.id)}>{entry.name}</button> }, { key: 'code', header: 'Code', value: (entry) => entry.code }, { key: 'contact', header: 'Contact', value: (entry) => entry.contactPerson }, { key: 'phone', header: 'Mobile', value: (entry) => entry.phone }, { key: 'services', header: 'Services', value: (entry) => (entry.profile?.serviceCategories ?? []).join(', ') }, { key: 'rating', header: 'Rating', type: 'number', value: (entry) => entry.profile?.rating }, { key: 'jobs', header: 'Repairs', type: 'number', value: (entry) => entry.performance.jobs }, { key: 'ontime', header: 'On time', type: 'number', value: (entry) => entry.performance.onTimePercent, cell: (entry) => (entry.performance.onTimePercent === null ? '—' : `${entry.performance.onTimePercent}%`) }, { key: 'cost', header: 'Total cost', type: 'money', value: (entry) => entry.performance.totalCost }, { key: 'repeat', header: 'Repeat complaints', type: 'number', value: (entry) => entry.performance.repeatComplaints, extra: true }, { key: 'gstin', header: 'GSTIN', value: (entry) => entry.gstin, extra: true }]} />
      {dialog && <RecordDialog form="vendor" title={dialog === 'new' ? 'Add service vendor' : `Edit ${dialog.name}`} path="vendors" record={dialog === 'new' ? null : record(dialog)} hotelId={null} onClose={() => setDialog(null)} onSaved={after} />}
      {open && !dialog && !loading && (row ? <VendorDialog row={row} edit={edit} onClose={() => setOpen(null)} onEdit={() => setDialog(row)} reload={after} /> : data && <FormDialog open onOpenChange={() => setOpen(null)} title="Vendor"><Empty>That vendor was not found.</Empty></FormDialog>)}
    </Page>
  );
}

function VendorDialog({ row, edit, onClose, onEdit, reload }: { row: VendorRow; edit: boolean; onClose: () => void; onEdit: () => void; reload: () => Promise<void> }) {
  const hotel = useHotel();
  const [quoting, setQuoting] = useState(false);
  const { performance } = row;
  const spell = (value: number | null) => (value === null ? '—' : `${value} h`);
  if (quoting) return <StepDialog title={`Quotation from ${row.name}`} submitLabel="Save" path={`vendors/${row.id}/quotations`} hotelId={null} defaults={{ date: hotel.today, files: [] }} fields={[{ key: 'reference', label: 'Quotation number', type: 'text', required: true }, { key: 'date', label: 'Date', type: 'date', required: true }, { key: 'amount', label: 'Amount', type: 'money', min: 0 }, { key: 'note', label: 'For', type: 'textarea', wide: true }, { key: 'files', label: 'Documents', type: 'files', wide: true }]} onClose={() => setQuoting(false)} onDone={reload} />;
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={row.name} size="xl" footer={<div className="flex flex-wrap justify-end gap-2">{edit && <Button type="button" variant="outline" onClick={() => setQuoting(true)}>Add quotation</Button>}{edit && <Button type="button" variant="outline" onClick={onEdit}>Edit</Button>}<Button type="button" variant="outline" onClick={onClose}>Close</Button></div>}>
      <Facts items={[['Code', row.code], ['Contact person', row.contactPerson], ['Mobile', row.phone ? <a key="p" className="text-primary hover:underline" href={`tel:${row.phone}`}>{row.phone}</a> : null], ['Email', row.email], ['GSTIN', row.gstin], ['Address', row.address], ['Services', (row.profile?.serviceCategories ?? []).join(', ')], ['Hotels serviced', (row.profile?.hotelIds ?? []).map(hotel.hotelName).filter(Boolean).join(', ')], ['Contract details', row.profile?.contractDetails], ['Rating', row.profile?.rating ? `${row.profile.rating} of 5` : null]]} />
      <Strip items={[{ label: 'Repairs', value: performance.jobs }, { label: 'Finished', value: performance.completed }, { label: 'On time', value: performance.onTimePercent === null ? '—' : `${performance.onTimePercent}%` }, { label: 'Response', value: spell(performance.responseHours) }, { label: 'Time to repair', value: spell(performance.completionHours) }, { label: 'Average cost', value: money(performance.averageCost) }, { label: 'Repeat complaints', value: performance.repeatComplaints }, { label: 'Quality', value: performance.quality ?? '—' }]} />
      <div><p className="mb-1 text-sm font-medium">Repairs and bills</p><MiniTable rows={row.repairs} keyOf={(repair) => repair.id} columns={[{ header: 'Number', cell: (repair) => <TextLink href={`${HOME}/repairs/${repair.id}`}>{repair.number}</TextLink> }, { header: 'Date', cell: (repair) => moment(repair.reportedAt) }, { header: 'Equipment', cell: (repair) => repair.equipmentName }, { header: 'Bill', cell: (repair) => repair.vendorBillNumber ?? '—' }, { header: 'Payment reference', cell: (repair) => repair.paymentReference ?? '—' }, { header: 'Cost', right: true, cell: (repair) => money(repair.totalCost) }, { header: 'Status', cell: (repair) => <RepairStatusBadge status={repair.status} /> }]} /></div>
      <div><p className="mb-1 text-sm font-medium">Contracts</p><MiniTable rows={row.contracts} keyOf={(contract) => contract.id} columns={[{ header: 'Contract', cell: (contract) => <TextLink href={`${HOME}/amc?id=${contract.id}`}>{contract.number}</TextLink> }, { header: 'Hotel', cell: (contract) => hotel.hotelName(contract.hotelId) }, { header: 'Until', cell: (contract) => day(contract.endDate) }]} /></div>
      <div><p className="mb-1 text-sm font-medium">Quotations</p><MiniTable rows={row.profile?.quotations ?? []} keyOf={(quotation) => `${quotation.reference}${quotation.date}`} columns={[{ header: 'Number', cell: (quotation) => quotation.reference }, { header: 'Date', cell: (quotation) => day(quotation.date) }, { header: 'For', cell: (quotation) => quotation.note ?? '—' }, { header: 'Amount', right: true, cell: (quotation) => money(quotation.amount) }, { header: 'Documents', cell: (quotation) => (quotation.files.length ? <Files files={quotation.files} /> : '—') }]} /></div>
      <details><summary className="cursor-pointer text-sm font-medium">History</summary><div className="mt-3"><RecordHistoryPanel recordId={row.id} /></div></details>
    </FormDialog>
  );
}
