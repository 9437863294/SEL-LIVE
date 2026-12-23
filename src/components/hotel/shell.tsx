'use client';

import { Suspense, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowLeftRight, BarChart3, BedDouble, Boxes, Building2, CalendarClock, CheckCheck, ClipboardCheck, Handshake, Hotel, LayoutDashboard, Package, Plus, QrCode, Search, Settings2, ShieldCheck, FileText, Trash2, Wrench } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ModuleShell, type ModuleNavGroup } from '@/components/shared/module-shell';
import type { HotelAction } from '@/lib/hotel/access';
import type { AssetStatus, RepairStatus } from '@/lib/hotel/types';
import { hotelGet, useHotelQuery } from './api';
import { AssetStatusBadge, LoadError, Picker, RepairStatusBadge } from './kit';
import { HOME } from './page';
import { HotelProvider, useHotelState, type HotelValue } from './provider';
import { ScanDialog } from './qr';

/** Pages left out here show a person their own work, so the page itself decides what to list. */
const PAGE_RIGHT: [string, HotelAction][] = [
  ['/properties', 'properties.view'], ['/rooms', 'properties.view'], ['/assets', 'assets.view'], ['/inventory', 'stock.view'], ['/transfers', 'transfers.view'], ['/warranties', 'contracts.view'], ['/amc', 'contracts.view'], ['/vendors', 'vendors.view'], ['/disposal', 'disposal.view'], ['/reports', 'reports.view'], ['/settings', 'settings.view'],
];

export function HotelShell({ children }: { children: ReactNode }) {
  return <Suspense fallback={null}><HotelProvider><Frame>{children}</Frame></HotelProvider></Suspense>;
}

function Frame({ children }: { children: ReactNode }) {
  const { loading, error, value } = useHotelState();
  const pathname = usePathname() ?? HOME;
  const waiting = useHotelQuery<{ waiting: number }>(value ? value.at('approvals?view=waiting') : null);
  const can = (action: HotelAction) => value?.can(action, null) ?? false;
  const item = (id: string, path: string, label: string, icon: typeof Hotel, tone: ModuleNavGroup['items'][number]['tone'], visible: boolean, extra: Partial<ModuleNavGroup['items'][number]> = {}) => ({ id, href: `${HOME}${path}`, label, icon, tone, visible, ...extra });
  const groups: ModuleNavGroup[] = [
    { id: 'overview', items: [
      item('dashboard', '/dashboard', 'Dashboard', LayoutDashboard, 'blue', true, { match: (path) => path === HOME || path === `${HOME}/dashboard` }),
      item('approvals', '/approvals', 'Approvals', CheckCheck, 'amber', true, { badge: waiting.data?.waiting ?? null }),
    ] },
    { id: 'hotels', label: 'Hotels', items: [item('properties', '/properties', 'Properties', Building2, 'indigo', can('properties.view')), item('rooms', '/rooms', 'Rooms', BedDouble, 'violet', can('properties.view'))] },
    { id: 'assets', label: 'Assets', items: [
      item('assets', '/assets', 'Asset register', Package, 'teal', can('assets.view')), item('transfers', '/transfers', 'Transfers', ArrowLeftRight, 'cyan', can('transfers.view')),
      item('verification', '/verification', 'Verification', ClipboardCheck, 'emerald', true), item('disposal', '/disposal', 'Disposal', Trash2, 'rose', can('disposal.view')),
    ] },
    { id: 'care', label: 'Repairs and maintenance', items: [
      item('repairs', '/repairs', 'Repairs', Wrench, 'orange', true), item('maintenance', '/maintenance', 'Preventive maintenance', CalendarClock, 'sky', true),
      item('warranties', '/warranties', 'Warranties', ShieldCheck, 'emerald', can('contracts.view')), item('amc', '/amc', 'AMC contracts', FileText, 'purple', can('contracts.view')), item('vendors', '/vendors', 'Vendors', Handshake, 'amber', can('vendors.view')),
    ] },
    { id: 'stock', label: 'Stock', items: [item('inventory', '/inventory', 'Inventory', Boxes, 'lime', can('stock.view'))] },
    { id: 'more', label: 'General', items: [item('reports', '/reports', 'Reports', BarChart3, 'indigo', can('reports.view')), item('settings', '/settings', 'Settings', Settings2, 'slate', can('settings.view'))] },
  ];
  const needed = PAGE_RIGHT.find(([path]) => pathname === `${HOME}${path}` || pathname.startsWith(`${HOME}${path}/`));
  return (
    <ModuleShell
      title="Hotel Management"
      subtitle={value?.hotelId ? value.hotelName(value.hotelId) : 'All hotels'}
      icon={Hotel}
      groups={groups}
      gate={{ loading: loading || (!value && !error), allowed: !value || value.rights.moduleAccess, deniedMessage: 'You are not on the team of any hotel. Ask an administrator for access to Hotel Management.', pageAllowed: !value || !needed || can(needed[1]) }}
      mobileTabs={[
        { href: `${HOME}/dashboard`, label: 'Home', icon: LayoutDashboard, match: (path) => path === HOME || path === `${HOME}/dashboard` },
        { href: `${HOME}/repairs`, label: 'Repairs', icon: Wrench },
        ...(can('assets.view') ? [{ href: `${HOME}/assets`, label: 'Assets', icon: Package }] : []),
        ...(can('stock.view') ? [{ href: `${HOME}/inventory`, label: 'Stock', icon: Boxes }] : []),
      ]}
    >
      {error ? <LoadError message={error} retry={() => window.location.reload()} /> : value ? <><TopBar hotel={value} />{children}</> : null}
    </ModuleShell>
  );
}

function TopBar({ hotel }: { hotel: HotelValue }) {
  const [scan, setScan] = useState(false);
  const [search, setSearch] = useState(false);
  const router = useRouter();
  const quick = ([
    ['repairs.create', 'Raise a complaint', '/repairs/new'], ['assets.create', 'Register an asset', '/assets/new'], ['transfers.create', 'Transfer assets', '/transfers?new=1'], ['stock.receive', 'Receive stock', '/inventory/receipts?new=1'], ['stock.issue', 'Issue stock', '/inventory/issues?new=1'], ['stock.request', 'Request material', '/inventory?view=requests&new=requisition'],
  ] as [HotelAction, string, string][]).filter(([action]) => hotel.can(action));
  return (
    <div className="mb-4 flex items-center gap-2 print:hidden">
      {hotel.hotels.length > 1 && <div className="min-w-0 flex-1 sm:max-w-64"><Picker value={hotel.hotelId} onChange={hotel.setHotel} placeholder="All hotels" options={hotel.hotels.map((entry) => ({ value: entry.id, label: entry.name, hint: entry.code }))} /></div>}
      <Button variant="outline" className="shrink-0 sm:min-w-56 sm:justify-start sm:text-muted-foreground" aria-label="Search assets and repairs" onClick={() => setSearch(true)}><Search className="h-4 w-4 sm:mr-2" aria-hidden="true" /><span className="hidden sm:inline">Search assets, repairs…</span></Button>
      {hotel.can('assets.view', null) && <Button variant="outline" className="shrink-0" aria-label="Scan a QR code" onClick={() => setScan(true)}><QrCode className="h-4 w-4 sm:mr-2" aria-hidden="true" /><span className="hidden sm:inline">Scan</span></Button>}
      {quick.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button className="ml-auto shrink-0" aria-label="New"><Plus className="h-4 w-4 sm:mr-2" aria-hidden="true" /><span className="hidden sm:inline">New</span></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">{quick.map(([, label, path]) => <DropdownMenuItem key={path} onSelect={() => router.push(`${HOME}${path}`)}>{label}</DropdownMenuItem>)}</DropdownMenuContent>
        </DropdownMenu>
      )}
      {scan && <ScanDialog onClose={() => setScan(false)} />}
      {search && <SearchDialog onClose={() => setSearch(false)} />}
    </div>
  );
}

interface Found { assets: { id: string; code: string; name: string; serialNumber: string | null; status: AssetStatus; hotel: string; location: string }[]; repairs: { id: string; number: string; name: string; status: RepairStatus; hotel: string }[] }
function SearchDialog({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; data: Found | null; error: string | null }>({ query: '', data: null, error: null });
  const text = query.trim();
  useEffect(() => {
    if (text.length < 2) return;
    let gone = false;
    const timer = setTimeout(() => {
      hotelGet<Found>(`search?q=${encodeURIComponent(text)}`).then((data) => !gone && setFound({ query: text, data, error: null })).catch((error: Error) => !gone && setFound({ query: text, data: null, error: error.message }));
    }, 250);
    return () => { gone = true; clearTimeout(timer); };
  }, [text]);
  const row = 'flex min-w-0 items-center justify-between gap-3 rounded-md px-2 py-2 hover:bg-muted';
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="gap-4">
        <DialogHeader><DialogTitle>Search</DialogTitle></DialogHeader>
        <Input autoFocus aria-label="Search" placeholder="Code, name, serial number, brand, repair number…" value={query} onChange={(event) => setQuery(event.target.value)} />
        <div className="max-h-[55vh] min-h-24 overflow-y-auto" aria-live="polite">
          {text.length < 2 ? <p className="text-sm text-muted-foreground">Type at least two letters.</p> : found.error && found.query === text ? <LoadError message={found.error} /> : !found.data || found.query !== text ? <p className="text-sm text-muted-foreground">Searching…</p> : !found.data.assets.length && !found.data.repairs.length ? <p className="text-sm text-muted-foreground">Nothing found.</p> : (
            <>
              {found.data.assets.map((asset) => <Link key={asset.id} href={`${HOME}/assets/${asset.id}`} onClick={onClose} className={row}><span className="min-w-0"><span className="block truncate text-sm font-medium">{asset.code} {asset.name}</span><span className="block truncate text-xs text-muted-foreground">{[asset.hotel, asset.location, asset.serialNumber].filter(Boolean).join(' · ')}</span></span><AssetStatusBadge status={asset.status} /></Link>)}
              {found.data.repairs.map((repair) => <Link key={repair.id} href={`${HOME}/repairs/${repair.id}`} onClick={onClose} className={row}><span className="min-w-0"><span className="block truncate text-sm font-medium">{repair.number} {repair.name}</span><span className="block truncate text-xs text-muted-foreground">{repair.hotel}</span></span><RepairStatusBadge status={repair.status} /></Link>)}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
