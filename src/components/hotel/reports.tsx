'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { BarChart3, Columns3, Download, Printer } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { CellLink, DataList, type ListColumn } from '@/components/shared/data-list';
import { FilterBar } from '@/components/shared/filter-bar';
import { Pager } from '@/components/shared/pager';
import { useToast } from '@/hooks/use-toast';
import { TRANSFER_FLOW } from '@/lib/hotel/domain';
import { defaultPeriod, REPORTS, type ReportColumn, type ReportDef, type ReportFilter, type ReportResult, type ReportRow } from '@/lib/hotel/reports';
import { ASSET_STATUS_LABEL, ASSET_STATUSES, CONDITIONS, REPAIR_STATUS_LABEL, REPAIR_STATUSES, VERIFY_LABEL, VERIFY_RESULTS } from '@/lib/hotel/types';
import { openPrintWindow } from '@/lib/open-print-window';
import { exportWorkbook } from '@/lib/report-excel';
import { errorText, useHotelQuery } from './api';
import { day, Empty, LoadError, Loading, money, number, Panel, Picker, Strip, useAssetOptions, useOptions, words, type Option } from './kit';
import { HOME, Page } from './page';
import { isBuilding, isFloor, placesUnder } from './places';
import { useHotel } from './provider';
import { recall, remember, SavedViews } from './register';

const GROUPS = ['Assets', 'Repairs', 'Maintenance', 'Stock', 'Control'] as const;
const PAGE = `${HOME}/reports`;
/** The address carries the whole report — which one, its filters, its hotel — so it can be sent to someone. */
const KEYS: Record<Exclude<ReportFilter, 'dates'>, { key: string; label: string }> = { building: { key: 'buildingId', label: 'Building' }, floor: { key: 'floorId', label: 'Floor' }, room: { key: 'roomId', label: 'Room' }, category: { key: 'categoryId', label: 'Category' }, asset: { key: 'assetId', label: 'Asset' }, vendor: { key: 'vendorId', label: 'Vendor' }, technician: { key: 'technicianId', label: 'Technician' }, condition: { key: 'condition', label: 'Condition' }, status: { key: 'status', label: 'Status' } };

const statuses = (report: ReportDef): Option[] => {
  if (report.id === 'transfers') return [...new Set(['draft', 'requested', ...Object.values(TRANSFER_FLOW).flatMap((step) => step.from as readonly string[]), 'completed', 'rejected', 'cancelled'])].map((status) => ({ value: status, label: words(status) }));
  if (report.id === 'verification') return VERIFY_RESULTS.map((result) => ({ value: result, label: VERIFY_LABEL[result] }));
  if (report.id === 'disposal') return ['requested', 'approved', 'completed', 'rejected', 'cancelled'].map((status) => ({ value: status, label: words(status) }));
  if (report.group === 'Repairs') return REPAIR_STATUSES.map((status) => ({ value: status, label: REPAIR_STATUS_LABEL[status] }));
  return ASSET_STATUSES.map((status) => ({ value: status, label: ASSET_STATUS_LABEL[status] }));
};
const show = (column: ReportColumn, value: string | number | null | undefined): string => (value === null || value === undefined || value === '' ? '—' : column.type === 'money' ? money(Number(value)) : column.type === 'number' ? number(Number(value)) : column.type === 'percent' ? `${number(Number(value))}%` : column.type === 'date' ? day(String(value)) : String(value));

export function ReportsScreen() {
  const wanted = useSearchParams()?.get('report');
  const report = REPORTS.find((entry) => entry.id === wanted);
  return report ? <ReportView key={report.id} report={report} /> : <ReportList />;
}

function ReportList() {
  const router = useRouter();
  return (
    <Page title="Reports" icon={BarChart3} actions={<SavedViews page="reports" query="" onApply={(query) => router.push(`${PAGE}?${query}`)} />}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {GROUPS.map((group) => (
          <Panel key={group} title={group}>
            <ul className="-mx-2">{REPORTS.filter((report) => report.group === group).map((report) => <li key={report.id}><Link href={`${PAGE}?report=${report.id}`} className="block rounded-md px-2 py-2 text-sm hover:bg-muted">{report.title}</Link></li>)}</ul>
          </Panel>
        ))}
      </div>
    </Page>
  );
}

function ReportView({ report }: { report: ReportDef }) {
  const hotel = useHotel();
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useToast();
  const [at, setAt] = useState(1);
  const [size, setSize] = useState(50);
  const [hidden, setHidden] = useState<string[]>(() => recall(`hotel:report:${report.id}:hidden`, []));
  const options = useOptions(hotel.hotelId);
  const assets = useAssetOptions(hotel.hotelId, report.filters.includes('asset'));
  const usual = defaultPeriod(report, hotel.today);
  const dated = report.filters.includes('dates');
  const from = params?.get('from') || usual.from;
  const to = params?.get('to') || usual.to;
  const own = report.filters.filter((filter): filter is Exclude<ReportFilter, 'dates'> => filter !== 'dates');
  const chosen = own.map((filter) => [KEYS[filter].key, params?.get(KEYS[filter].key) ?? ''] as const).filter(([, value]) => value);

  const { data, error, loading, reload } = useHotelQuery<ReportResult & { title: string; totals: Record<string, number>; from: string; to: string; canExport: boolean }>(hotel.at(`reports/${report.id}?${new URLSearchParams([...(dated ? [['from', from], ['to', to]] : []), ...chosen.map(([key, value]) => [key, value])])}`));

  const change = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params?.toString());
    for (const [key, value] of Object.entries(patch)) if (value) next.set(key, value); else next.delete(key);
    setAt(1);
    router.replace(`${PAGE}?${next}`, { scroll: false });
  };
  const [building, floor] = [params?.get('buildingId'), params?.get('floorId')];
  const choices: Record<Exclude<ReportFilter, 'dates'>, readonly Option[]> = { building: placesUnder(hotel, hotel.hotelId, isBuilding, null), floor: placesUnder(hotel, hotel.hotelId, isFloor, building), room: placesUnder(hotel, hotel.hotelId, (place) => place.type === 'room', floor || building), category: options.categories, asset: assets, vendor: options.vendors, technician: options.users, condition: CONDITIONS.map((condition) => ({ value: condition, label: condition })), status: statuses(report) };

  const columns = data?.columns ?? [];
  const visible = columns.filter((column) => !hidden.includes(column.key));
  const rows = (data?.rows ?? []).map((row, index) => ({ ...row, id: String(index) }) as ReportRow & { id: string });
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.min(at, pages);
  const totals = visible.filter((column) => column.total && data);
  const list: ListColumn<ReportRow & { id: string }>[] = visible.map((column, index) => ({ header: column.label, align: column.type === 'text' || column.type === 'date' ? 'left' : 'right', mobile: index === 0 ? 'title' : 'detail', className: 'whitespace-nowrap', cell: (row) => (index === 0 && row._href ? <CellLink href={row._href}>{show(column, row[column.key])}</CellLink> : show(column, row[column.key])) }));
  const conditions = [{ label: 'Hotel', value: hotel.hotelId ? hotel.hotelName(hotel.hotelId) : 'All hotels' }, ...(dated ? [{ label: 'Period', value: `${day(from)} to ${day(to)}` }] : []), ...own.flatMap((filter) => { const value = params?.get(KEYS[filter].key); return value ? [{ label: KEYS[filter].label, value: choices[filter].find((option) => option.value === value)?.label ?? value }] : []; })];

  const excel = async () => {
    if (!data) return;
    const line = (row: Record<string, string | number | null | undefined>) => Object.fromEntries(visible.map((column) => [column.key, row[column.key] ?? '']));
    try {
      await exportWorkbook(`${report.title} ${data.to}.xlsx`, [
        { name: report.title.slice(0, 31), columns: visible.map((column) => ({ header: column.label, key: column.key, width: column.type === 'text' ? 26 : 16, ...(column.type === 'money' ? { numFmt: '#,##0.00' } : {}) })), rows: [...rows.map(line), ...(totals.length ? [{ ...line(data.totals), ...(visible[0].total ? {} : { [visible[0].key]: 'Total' }) }] : [])] },
        { name: 'Filters', columns: [{ header: 'Filter', key: 'label', width: 18 }, { header: 'Value', key: 'value', width: 44 }], rows: [...conditions, { label: 'Taken on', value: day(hotel.today) }, { label: 'Taken by', value: hotel.me.name }] },
      ]);
    } catch (caught) { toast({ title: 'The file was not made', description: errorText(caught), variant: 'destructive' }); }
  };
  const print = () => {
    if (!data) return;
    const opened = openPrintWindow({
      title: report.title, subtitle: conditions[0].value, meta: conditions.slice(1),
      columns: visible.map((column) => ({ key: column.key, label: column.label, align: column.type === 'text' || column.type === 'date' ? 'left' : 'right' })),
      rows: rows.map((row) => Object.fromEntries(visible.map((column) => [column.key, show(column, row[column.key])]))),
      ...(totals.length ? { totals: { ...(visible[0].total ? {} : { [visible[0].key]: 'Total' }), ...Object.fromEntries(totals.map((column) => [column.key, show(column, data.totals[column.key])])) } } : {}),
      generatedOn: day(hotel.today), generatedBy: hotel.me.name,
    });
    if (!opened) toast({ title: 'The print window was blocked', description: 'Allow pop-ups for this site, then try again.', variant: 'destructive' });
  };

  return (
    <Page title={report.title} icon={BarChart3} back={PAGE} path={[{ label: 'Reports', href: PAGE }]}>
      <div className="space-y-3">
        <FilterBar
          activeCount={chosen.length}
          onClear={() => router.replace(`${PAGE}?report=${report.id}`, { scroll: false })}
          summary={data ? `${rows.length.toLocaleString('en-IN')} row${rows.length === 1 ? '' : 's'}` : undefined}
          actions={<>
            <SavedViews page="reports" query={new URLSearchParams([...(params ? [...params.entries()] : [])]).toString()} onApply={(query) => router.push(`${PAGE}?${query}`)} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" size="icon" aria-label="Columns" title="Columns"><Columns3 className="h-4 w-4" aria-hidden="true" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">{columns.map((column, index) => <DropdownMenuCheckboxItem key={column.key} disabled={index === 0} checked={!hidden.includes(column.key)} onSelect={(event) => event.preventDefault()} onCheckedChange={(on) => { const next = on ? hidden.filter((key) => key !== column.key) : [...hidden, column.key]; setHidden(next); remember(`hotel:report:${report.id}:hidden`, next); }}>{column.label}</DropdownMenuCheckboxItem>)}</DropdownMenuContent>
            </DropdownMenu>
            {data?.canExport && <Button variant="outline" size="icon" disabled={!rows.length} aria-label="Download as Excel" title="Download as Excel" onClick={() => void excel()}><Download className="h-4 w-4" aria-hidden="true" /></Button>}
            {data?.canExport && <Button variant="outline" disabled={!rows.length} title="Print, or save as PDF" onClick={print}><Printer className="mr-2 h-4 w-4" aria-hidden="true" />PDF</Button>}
          </>}
        >
          {dated && <Input type="date" aria-label="From" title="From" value={from} max={to} onChange={(event) => event.target.value && change({ from: event.target.value })} />}
          {dated && <Input type="date" aria-label="To" title="To" value={to} min={from} onChange={(event) => event.target.value && change({ to: event.target.value })} />}
          {own.map((filter) => <div key={filter} className="min-w-0 sm:w-44"><Picker value={params?.get(KEYS[filter].key) || null} placeholder={`${KEYS[filter].label}: all`} options={choices[filter]} onChange={(value) => change({ ...(filter === 'building' ? { floorId: null, roomId: null } : filter === 'floor' ? { roomId: null } : {}), [KEYS[filter].key]: value })} /></div>)}
        </FilterBar>
        {loading ? <Loading /> : error ? <LoadError message={error} retry={reload} /> : data && (
          <>
            {totals.length > 0 && rows.length > 0 && <Strip items={totals.slice(0, 6).map((column) => ({ label: column.label, value: show(column, data.totals[column.key]) }))} />}
            <DataList rows={rows.slice((page - 1) * size, page * size)} columns={list} dense empty={<Empty>Nothing to report for these filters.</Empty>} />
            <Pager page={page} pages={pages} total={rows.length} pageSize={size} onPage={setAt} onPageSize={setSize} />
          </>
        )}
      </div>
    </Page>
  );
}
