'use client';

import { useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Building2, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { StatusBadge } from '@/components/shared/status-badge';
import { DEFAULT_ROLE_ACTIONS } from '@/lib/hotel/access';
import type { FormValues } from '@/lib/hotel/forms';
import { HOTEL_ROLES, LOCATION_LABEL, LOCATION_PARENTS, LOCATION_TYPES, type HotelLocation, type HotelProperty, type HotelRole, type LocationType } from '@/lib/hotel/types';
import { hotelSend } from './api';
import { day, Empty, Facts, money, Panel, Picker, RecordDialog, RecordHistoryPanel, StepDialog, useForm, useOptions } from './kit';
import { HOME, MiniTable, Page, TextLink } from './page';
import { useHotel } from './provider';
import { Register } from './register';

export function PropertiesScreen() {
  const hotel = useHotel();
  const router = useRouter();
  const params = useSearchParams();
  const [adding, setAdding] = useState(params?.get('new') === '1');
  const create = hotel.can('properties.create', null);
  return (
    <Page title="Properties" icon={Building2} actions={create && <Button onClick={() => setAdding(true)}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add hotel</Button>}>
      <Register<HotelProperty>
        page="properties" rows={hotel.hotels} loading={false} error={null} empty="No hotel is set up yet." exportName="Hotels" canExport={hotel.can('reports.export', null)}
        href={(row) => `${HOME}/properties/${row.id}`} onOpen={(row) => router.push(`${HOME}/properties/${row.id}`)}
        search={(row) => `${row.name} ${row.code} ${row.city ?? ''} ${row.state ?? ''}`}
        columns={[
          { key: 'name', header: 'Hotel', value: (row) => row.name }, { key: 'code', header: 'Code', value: (row) => row.code }, { key: 'city', header: 'City', value: (row) => row.city }, { key: 'state', header: 'State', value: (row) => row.state },
          { key: 'manager', header: 'General manager', value: (row) => hotel.userName(row.generalManagerId) }, { key: 'rooms', header: 'Rooms', type: 'number', value: (row) => hotel.locations.filter((place) => place.hotelId === row.id && place.type === 'room' && place.active).length },
          { key: 'team', header: 'Team', type: 'number', value: (row) => new Set(row.members.map((member) => member.userId)).size }, { key: 'active', header: 'Status', value: (row) => (row.active ? 'Active' : 'Inactive'), cell: (row) => <StatusBadge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Active' : 'Inactive'}</StatusBadge> },
        ]}
      />
      {adding && <RecordDialog form="property" title="Add hotel" path="properties" hotelId={null} onClose={() => setAdding(false)} onSaved={async (result) => { await hotel.reload(); router.push(`${HOME}/properties/${(result.property as HotelProperty).id}`); }} />}
    </Page>
  );
}

export function PropertyScreen({ hotelId }: { hotelId: string }) {
  const hotel = useHotel();
  const [editing, setEditing] = useState(false);
  const row = hotel.hotels.find((entry) => entry.id === hotelId);
  if (!row) return <Page title="Hotel" icon={Building2} back={`${HOME}/properties`}><Empty>That hotel was not found, or you do not have access to it.</Empty></Page>;
  const budget = hotel.can('properties.budget', hotelId);
  return (
    <Page title={row.name} icon={Building2} back={`${HOME}/properties`} path={[{ label: 'Properties', href: `${HOME}/properties` }]} badge={!row.active && <StatusBadge tone="neutral">Inactive</StatusBadge>} actions={hotel.can('properties.edit', hotelId) && <Button variant="outline" onClick={() => setEditing(true)}><Pencil className="mr-2 h-4 w-4" aria-hidden="true" />Edit</Button>}>
      <div className="space-y-4">
        <Panel><Facts items={[['Code', row.code], ['City', row.city], ['State', row.state], ['Phone', row.phone], ['Email', row.email], ['GSTIN', row.gstin], ['General manager', hotel.userName(row.generalManagerId)], ['Cost centre', row.costCenter], ['Address', row.address], ['Opened on', day(row.openedOn as string | null)], ['Remarks', row.remarks as string | null]]} /></Panel>
        <Tabs defaultValue="places">
          <TabsList><TabsTrigger value="places">Places</TabsTrigger><TabsTrigger value="team">Team</TabsTrigger>{budget && <TabsTrigger value="budget">Budget</TabsTrigger>}<TabsTrigger value="history">History</TabsTrigger></TabsList>
          <TabsContent value="places"><Places hotelId={hotelId} /></TabsContent>
          <TabsContent value="team"><Team key={row.updatedAt} row={row} /></TabsContent>
          {budget && <TabsContent value="budget"><Budget key={row.updatedAt} row={row} /></TabsContent>}
          <TabsContent value="history"><Panel><RecordHistoryPanel recordId={hotelId} /></Panel></TabsContent>
        </Tabs>
      </div>
      {editing && <RecordDialog form="property" title={`Edit ${row.name}`} path="properties" record={row as unknown as FormValues} hotelId={hotelId} onClose={() => setEditing(false)} onSaved={hotel.reload} />}
    </Page>
  );
}

/* ── places ── */

export function LocationDialog({ hotelId, type, record, parentId, onClose, onSaved }: { hotelId: string; type: LocationType; record?: HotelLocation; parentId?: string | null; onClose: () => void; onSaved?: () => void | Promise<void> }) {
  const { reload } = useHotel();
  return <RecordDialog form="location" size="md" title={`${record ? 'Edit' : 'Add'} ${LOCATION_LABEL[type].toLowerCase()}`} path="locations" record={record as unknown as FormValues} defaults={{ parentId, use: type === 'room' ? 'Guest room' : null }} extra={record ? {} : { type }} omit={type === 'room' ? [] : ['roomTypeId']} hotelId={hotelId} onClose={onClose} onSaved={async () => { await reload(); await onSaved?.(); }} />;
}
export function AddRoomsDialog({ hotelId, parentId, onClose, onSaved }: { hotelId: string; parentId?: string | null; onClose: () => void; onSaved?: () => void | Promise<void> }) {
  const { reload } = useHotel();
  return <StepDialog title="Add rooms" path="rooms" body={{ hotelId }} defaults={{ parentId }} hotelId={hotelId} onClose={onClose} onDone={async () => { await reload(); await onSaved?.(); }} fields={[{ key: 'rooms', label: 'Room numbers', type: 'textarea', required: true, wide: true, help: 'A range such as 201-220, or a list separated by commas. Rooms that exist already are skipped.' }, { key: 'parentId', label: 'Floor or building', type: 'location' }, { key: 'roomTypeId', label: 'Room type', type: 'roomType' }]} />;
}

function Places({ hotelId }: { hotelId: string }) {
  const hotel = useHotel();
  const edit = hotel.can('properties.edit', hotelId);
  const [dialog, setDialog] = useState<{ type: LocationType; record?: HotelLocation; parentId?: string | null } | 'rooms' | null>(null);
  const [inactive, setInactive] = useState(false);
  const places = hotel.locations.filter((place) => place.hotelId === hotelId && (inactive || place.active));
  const shown = new Set(places.map((place) => place.id));
  const under = (parent: string | null) => places.filter((place) => (place.parentId && shown.has(place.parentId) ? place.parentId : null) === parent).sort((a, b) => LOCATION_TYPES.indexOf(a.type) - LOCATION_TYPES.indexOf(b.type) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  const branch = (place: HotelLocation) => {
    const inside = under(place.id);
    const line = (
      <div className="flex min-w-0 items-center gap-2 py-1.5">
        {inside.length > 0 && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />}
        <span className="min-w-0 truncate text-sm font-medium">{place.type === 'room' ? <TextLink href={`${HOME}/rooms/${place.id}`}>{place.name}</TextLink> : place.name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{LOCATION_LABEL[place.type]}{inside.length ? `, ${inside.length} inside` : ''}{place.active ? '' : ', inactive'}</span>
        {edit && (
          <span className="ml-auto flex shrink-0">
            <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Edit ${place.name}`} onClick={(event) => { event.preventDefault(); setDialog({ type: place.type, record: place }); }}><Pencil className="h-3.5 w-3.5" aria-hidden="true" /></Button>
            {adder(place)}
          </span>
        )}
      </div>
    );
    return <li key={place.id}>{inside.length ? <details className="group" open={place.type === 'building'}><summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">{line}</summary><ul className="ml-3 border-l pl-3">{inside.map(branch)}</ul></details> : <div className="pl-6">{line}</div>}</li>;
  };
  const adder = (parent: HotelLocation | null) => {
    const types = LOCATION_TYPES.filter((type) => LOCATION_PARENTS[type].includes(parent?.type ?? null));
    if (!types.length) return null;
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>{parent ? <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`Add inside ${parent.name}`} onClick={(event) => event.preventDefault()}><Plus className="h-4 w-4" aria-hidden="true" /></Button> : <Button size="sm"><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add place</Button>}</DropdownMenuTrigger>
        <DropdownMenuContent align="end">{types.map((type) => <DropdownMenuItem key={type} onSelect={() => setDialog({ type, parentId: parent?.id ?? null })}>{LOCATION_LABEL[type]}</DropdownMenuItem>)}</DropdownMenuContent>
      </DropdownMenu>
    );
  };
  return (
    <Panel title="Buildings, floors, rooms and stores" action={<div className="flex flex-wrap gap-2"><Button size="sm" variant="ghost" onClick={() => setInactive(!inactive)}>{inactive ? 'Hide inactive' : 'Show inactive'}</Button>{edit && <Button size="sm" variant="outline" onClick={() => setDialog('rooms')}>Add many rooms</Button>}{edit && adder(null)}</div>}>
      {places.length ? <ul>{under(null).map(branch)}</ul> : <Empty>No places yet. Start with a building or a floor, then add rooms and a store.</Empty>}
      {dialog === 'rooms' ? <AddRoomsDialog hotelId={hotelId} onClose={() => setDialog(null)} /> : dialog && <LocationDialog hotelId={hotelId} {...dialog} onClose={() => setDialog(null)} />}
    </Panel>
  );
}

/* ── team and budget ── */

function Team({ row }: { row: HotelProperty }) {
  const hotel = useHotel();
  const edit = hotel.can('properties.team', row.id);
  const { users } = useOptions(row.id);
  const [members, setMembers] = useState<{ userId: string | null; role: HotelRole }[]>(row.members);
  const { submit, busy } = useForm({});
  const change = (index: number, patch: Partial<(typeof members)[number]>) => setMembers(members.map((member, at) => (at === index ? { ...member, ...patch } : member)));
  const changed = JSON.stringify(members) !== JSON.stringify(row.members);
  const count = (role: HotelRole) => (hotel.settings.roleActions[role] ?? DEFAULT_ROLE_ACTIONS[role]).length;
  if (!edit) return <Panel title="Team"><MiniTable rows={row.members} keyOf={(member) => `${member.userId}${member.role}`} empty="Nobody is on this hotel's team yet." columns={[{ header: 'Person', cell: (member) => member.userName }, { header: 'Role', cell: (member) => member.role }]} /></Panel>;
  return (
    <Panel title="Team" action={<Button size="sm" disabled={!changed || busy || members.some((member) => !member.userId)} onClick={() => void submit(() => hotelSend('POST', `properties/${row.id}/team`, { members }), 'Team saved').then((result) => (result ? hotel.reload() : undefined))}>Save team</Button>}>
      <div className="space-y-2">
        {members.map((member, index) => (
          <div key={index} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_16rem_auto]">
            <Picker value={member.userId} onChange={(userId) => change(index, { userId })} options={users} placeholder="Choose a person" clearable={false} />
            <div className="col-start-1 sm:col-start-auto"><Picker value={member.role} onChange={(role) => role && change(index, { role: role as HotelRole })} options={HOTEL_ROLES.map((role) => ({ value: role, label: role, hint: `${count(role)} rights` }))} clearable={false} /></div>
            <Button variant="ghost" size="icon" aria-label="Remove from the team" className="col-start-2 row-start-1 sm:col-start-auto sm:row-start-auto" onClick={() => setMembers(members.filter((_, at) => at !== index))}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
          </div>
        ))}
        {!members.length && <p className="text-sm text-muted-foreground">Nobody is on this hotel’s team yet.</p>}
        <Button variant="outline" size="sm" onClick={() => setMembers([...members, { userId: null, role: 'Technician' }])}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add person</Button>
      </div>
    </Panel>
  );
}

function Budget({ row }: { row: HotelProperty }) {
  const { reload, today } = useHotel();
  const [monthly, setMonthly] = useState(row.monthlyBudget === null ? '' : String(row.monthlyBudget));
  const [months, setMonths] = useState<Record<string, string>>(Object.fromEntries(Object.entries(row.budgets).map(([month, value]) => [month, String(value)])));
  const { submit, busy } = useForm({});
  const year = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 4 ? 1 : 0);
  const keys = Array.from({ length: 12 }, (_, index) => { const month = ((index + 3) % 12) + 1; return `${year + (month < 4 ? 1 : 0)}-${String(month).padStart(2, '0')}`; });
  const total = keys.reduce((all, key) => all + Number(months[key] || monthly || 0), 0);
  return (
    <Panel title="Maintenance budget" action={<Button size="sm" disabled={busy} onClick={() => void submit(() => hotelSend('POST', `properties/${row.id}/budget`, { monthlyBudget: monthly, budgets: Object.fromEntries(Object.entries(months).filter(([, value]) => value !== '')) }), 'Budget saved').then((result) => (result ? reload() : undefined))}>Save budget</Button>}>
      <div className="mb-4 max-w-xs space-y-1.5"><Label htmlFor="monthly">Every month (₹)</Label><Input id="monthly" type="number" min={0} value={monthly} onChange={(event) => setMonthly(event.target.value)} /></div>
      <p className="mb-2 text-sm font-medium">Months that differ, {year}–{String(year + 1).slice(2)}</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">{keys.map((key) => <div key={key} className="space-y-1"><Label htmlFor={key} className="text-xs">{new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })}</Label><Input id={key} type="number" min={0} placeholder={monthly || '—'} value={months[key] ?? ''} onChange={(event) => setMonths({ ...months, [key]: event.target.value })} /></div>)}</div>
      <p className="mt-3 text-sm">Year total: <span className="font-semibold tabular-nums">{money(total)}</span></p>
    </Panel>
  );
}
