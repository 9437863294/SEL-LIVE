'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeftRight, BedDouble, Pencil, Plus, Wrench } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FilterBar } from '@/components/shared/filter-bar';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { isWithin, type RoomComparisonLine } from '@/lib/hotel/domain';
import type { HotelAsset, HotelRepair, RoomBlock } from '@/lib/hotel/types';
import { cn } from '@/lib/utils';
import { AddRoomsDialog } from './add-rooms';
import { useHotelQuery } from './api';
import { AssetStatusBadge, ConditionBadge, Empty, Facts, LoadError, Loading, moment, money, Panel, Picker, RecordHistoryPanel, RepairStatusBadge, StepDialog, Strip } from './kit';
import { HOME, LinkButton, MiniTable, Page, TextLink } from './page';
import { isBuilding, isFloor, LocationDialog, placesUnder } from './places';
import { useHotel } from './provider';
import { RoomAssetsDialog, type AssetDraft } from './room-assets';
import { NewTransfer } from './transfers';

interface RoomRow { id: string; name: string; hotelId: string; hotelName: string; floor: string | null; floorId: string | null; building: string | null; roomType: string | null; roomTypeId: string | null; blocked: { reason: string; since: string; byName: string; repairId: string | null } | null; total: number; working: number; faulty: number; missing: number; underRepair: number; excess: number; openComplaints: number }
const STATES = {
  blocked: ['Blocked', (room: RoomRow) => Boolean(room.blocked)], trouble: ['Faulty or under repair', (room: RoomRow) => room.faulty + room.underRepair > 0], missing: ['Items missing', (room: RoomRow) => room.missing > 0], excess: ['Extra items', (room: RoomRow) => room.excess > 0], complaints: ['Open complaints', (room: RoomRow) => room.openComplaints > 0], ok: ['In order', (room: RoomRow) => !room.blocked && !room.faulty && !room.underRepair && !room.missing && !room.openComplaints],
} as const;
type State = keyof typeof STATES;
const look = (room: RoomRow): [string, StatusTone, string] => (room.blocked ? ['Blocked', 'danger', 'border-l-rose-500'] : room.faulty ? ['Faulty item', 'danger', 'border-l-orange-500'] : room.underRepair ? ['Under repair', 'warning', 'border-l-amber-500'] : room.missing ? ['Item missing', 'warning', 'border-l-yellow-500'] : room.openComplaints ? ['Complaint open', 'warning', 'border-l-amber-500'] : ['In order', 'success', 'border-l-emerald-500']);

export function RoomsScreen() {
  const params = useSearchParams();
  return <Rooms key={params?.toString()} first={params?.get('state') ?? ''} />;
}
function Rooms({ first }: { first: string }) {
  const hotel = useHotel();
  const { data, error, loading, reload } = useHotelQuery<{ rows: RoomRow[] }>(hotel.at('rooms'));
  const [query, setQuery] = useState('');
  const [state, setState] = useState<State | ''>(first in STATES ? (first as State) : '');
  const [type, setType] = useState('');
  const [building, setBuilding] = useState<string | null>(null);
  const [floor, setFloor] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const rows = data?.rows ?? [];
  const shown = rows.filter((room) => (!state || STATES[state][1](room)) && (!type || room.roomTypeId === type) && (!building || isWithin(room.id, building, hotel.index)) && (!floor || room.floorId === floor) && `${room.name} ${room.floor ?? ''} ${room.building ?? ''} ${room.roomType ?? ''}`.toLowerCase().includes(query.toLowerCase().trim()));
  // Building by building, and inside each floor by floor.
  const groups = new Map<string, Map<string, RoomRow[]>>();
  const order = (a: string | null, b: string | null) => (a ?? '\uffff').localeCompare(b ?? '\uffff', undefined, { numeric: true });
  for (const room of [...shown].sort((a, b) => a.hotelName.localeCompare(b.hotelName) || order(a.building, b.building) || order(a.floor, b.floor))) {
    const outer = [hotel.hotelId ? null : room.hotelName, room.building ?? 'Not in a building'].filter(Boolean).join(' › ');
    const inner = room.floor ?? 'Not on a floor';
    const floors = groups.get(outer) ?? new Map<string, RoomRow[]>();
    groups.set(outer, floors.set(inner, [...(floors.get(inner) ?? []), room]));
  }
  const choose = (value: string, set: (value: string) => void, label: string, options: [string, string][]) => <Select value={value || '__all'} onValueChange={(next) => set(next === '__all' ? '' : next)}><SelectTrigger aria-label={label} className="text-left"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="__all">{label}: all</SelectItem>{options.map(([key, text]) => <SelectItem key={key} value={key}>{text}</SelectItem>)}</SelectContent></Select>;
  return (
    <Page title="Rooms" icon={BedDouble} actions={hotel.can('properties.edit') && <Button onClick={() => setAdding(true)}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add rooms</Button>}>
      {loading ? <Loading /> : error ? <LoadError message={error} retry={reload} /> : (
        <>
          <Strip items={[{ label: 'Rooms', value: rows.length, active: !state, onClick: () => setState('') }, ...(Object.keys(STATES) as State[]).map((key) => ({ label: STATES[key][0], value: rows.filter(STATES[key][1]).length, active: state === key, onClick: () => setState(state === key ? '' : key) }))]} />
          <FilterBar search={{ value: query, onChange: setQuery, placeholder: 'Room number…' }} activeCount={Number(Boolean(type)) + Number(Boolean(building)) + Number(Boolean(floor)) + Number(Boolean(state))} onClear={() => { setQuery(''); setType(''); setBuilding(null); setFloor(null); setState(''); }} summary={`${shown.length} of ${rows.length}`}>
            <div className="min-w-0 sm:w-44"><Picker value={building} placeholder="Building: all" options={placesUnder(hotel, hotel.hotelId, isBuilding, null)} onChange={(id) => { setBuilding(id); setFloor(null); }} /></div><div className="min-w-0 sm:w-44"><Picker value={floor} placeholder="Floor: all" options={placesUnder(hotel, hotel.hotelId, isFloor, building)} onChange={setFloor} /></div>{choose(type, setType, 'Room type', hotel.roomTypes.map((entry) => [entry.id, entry.name]))}
          </FilterBar>
          {!shown.length && <Empty>{rows.length ? 'No room matches these filters.' : hotel.hotelId ? 'No rooms yet.' : 'No rooms yet.'}</Empty>}
          {[...groups].map(([title, floors]) => (
            <section key={title} className="mt-5">
              <h2 className="mb-2 border-b pb-1.5 text-base font-semibold">{title} <span className="text-sm font-normal text-muted-foreground">({[...floors.values()].reduce((all, rooms) => all + rooms.length, 0)})</span></h2>
              {[...floors].map(([name, rooms]) => <section key={name} className="mb-4">
              <h3 className="mb-2 text-sm font-medium">{name} <span className="font-normal text-muted-foreground">({rooms.length})</span></h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
                {rooms.map((room) => {
                  const [label, tone, edge] = look(room);
                  return (
                    <Link key={room.id} href={`${HOME}/rooms/${room.id}`} className={cn('min-w-0 rounded-lg border border-l-4 bg-card p-3 hover:bg-muted', edge)}>
                      <span className="flex items-baseline justify-between gap-2"><span className="truncate text-base font-semibold">{room.name}</span><span className="shrink-0 text-xs tabular-nums text-muted-foreground">{room.working}/{room.total}</span></span>
                      <span className="mb-1.5 block truncate text-xs text-muted-foreground">{room.roomType ?? 'No room type'}</span>
                      <StatusBadge tone={tone}>{label}</StatusBadge>
                    </Link>
                  );
                })}
              </div>
              </section>)}
            </section>
          ))}
        </>
      )}
      {adding && <AddRoomsDialog hotelId={hotel.hotelId} onClose={() => setAdding(false)} onSaved={reload} />}
    </Page>
  );
}

const COMPARE: Record<RoomComparisonLine['state'], [string, StatusTone]> = { ok: ['As it should be', 'success'], missing: ['Missing', 'danger'], excess: ['More than standard', 'info'], faulty: ['Not working', 'warning'], extra: ['Not on the standard', 'info'] };

export function RoomScreen({ roomId }: { roomId: string }) {
  const hotel = useHotel();
  const { data, error, loading, reload } = useHotelQuery<{ room: RoomRow; path: string; assets: HotelAsset[]; comparison: RoomComparisonLine[]; hasTemplate: boolean; repairs: HotelRepair[]; blocks: RoomBlock[] }>(`rooms/${roomId}`);
  const router = useRouter();
  const [dialog, setDialog] = useState<'edit' | 'block' | 'move' | AssetDraft[] | null>(null);
  const frame = { icon: BedDouble, back: `${HOME}/rooms`, path: [{ label: 'Rooms', href: `${HOME}/rooms` }] };
  if (loading) return <Page title="Room" {...frame}><Loading /></Page>;
  if (error || !data) return <Page title="Room" {...frame}><LoadError message={error ?? 'Could not load.'} retry={reload} /></Page>;
  const { room } = data;
  const [label, tone] = look(room);
  const edit = hotel.can('properties.edit', room.hotelId);
  const record = hotel.index.get(roomId);
  const create = hotel.can('assets.create', room.hotelId);
  const move = hotel.can('transfers.create', room.hotelId);
  const short = data.comparison.filter((line) => line.difference < 0).map((line): AssetDraft => ({ name: line.label, categoryId: line.categoryId, subcategory: line.subcategory, count: -line.difference }));
  return (
    <Page title={`Room ${room.name}`} {...frame} badge={<StatusBadge tone={tone}>{label}</StatusBadge>} actions={<>
      {edit && record && <Button variant="outline" onClick={() => setDialog('edit')}><Pencil className="mr-2 h-4 w-4" aria-hidden="true" />Edit</Button>}
      {edit && <Button variant="outline" onClick={() => setDialog('block')}>{room.blocked ? 'Release room' : 'Block room'}</Button>}
      {create && <Button variant="outline" className="hidden sm:inline-flex" onClick={() => setDialog([])}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add assets</Button>}
      {hotel.can('repairs.create', room.hotelId) && <LinkButton icon={Wrench} href={`${HOME}/repairs/new?hotel=${room.hotelId}&location=${roomId}`}><span className="sm:hidden">Repair</span><span className="hidden sm:inline">Raise complaint</span></LinkButton>}
    </>}>
      <div className="space-y-4">
        {room.blocked && <div role="status" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">Blocked since {moment(room.blocked.since)} by {room.blocked.byName}: {room.blocked.reason}{room.blocked.repairId && <> <Link className="font-medium underline" href={`${HOME}/repairs/${room.blocked.repairId}`}>See the repair</Link></>}</div>}
        <Panel><Facts items={[['Hotel', room.hotelName], ['Building', room.building], ['Floor', room.floor], ['Room type', room.roomType], ['Assets', room.total], ['Working', room.working], ['Faulty', room.faulty], ['Under repair', room.underRepair], ['Missing', room.missing]]} /></Panel>
        <Panel title="Assets in this room" action={(create || move) && <div className="flex flex-wrap gap-2">{move && <Button size="sm" variant="outline" onClick={() => setDialog('move')}><ArrowLeftRight className="mr-2 h-4 w-4" aria-hidden="true" />Move here</Button>}{create && <Button size="sm" onClick={() => setDialog([])}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add assets</Button>}</div>}><MiniTable rows={data.assets} empty="No assets are registered here." keyOf={(asset) => asset.id} columns={[{ header: 'Code', cell: (asset) => <TextLink href={`${HOME}/assets/${asset.id}`}>{asset.code}</TextLink> }, { header: 'Asset', cell: (asset) => asset.name }, { header: 'Category', cell: (asset) => hotel.categoryName(asset.categoryId) }, { header: 'Quantity', right: true, cell: (asset) => asset.quantity }, { header: 'Condition', cell: (asset) => <ConditionBadge condition={asset.condition} /> }, { header: 'Status', cell: (asset) => <AssetStatusBadge status={asset.status} /> }]} /></Panel>
        <Panel title="Against the standard room" action={create && short.length > 0 && <Button size="sm" variant="outline" onClick={() => setDialog(short)}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add what is missing</Button>}>{data.hasTemplate ? <MiniTable rows={data.comparison} keyOf={(_, index) => String(index)} columns={[{ header: 'Item', cell: (line) => line.label }, { header: 'Category', cell: (line) => hotel.categoryName(line.categoryId) }, { header: 'Standard', right: true, cell: (line) => line.expected }, { header: 'Present', right: true, cell: (line) => line.present }, { header: 'Working', right: true, cell: (line) => line.working }, { header: 'Result', cell: (line) => <StatusBadge tone={COMPARE[line.state][1]}>{COMPARE[line.state][0]}</StatusBadge> }]} /> : <p className="text-sm text-muted-foreground">{room.roomTypeId ? 'This room type has no standard list yet.' : 'Give the room a type to compare it with its standard list.'}{hotel.can('settings.edit', null) && <> <TextLink href={`${HOME}/settings?area=room-types`}>Set up room types</TextLink></>}</p>}</Panel>
        <Panel title="Complaints and repairs"><MiniTable rows={data.repairs} empty="None." keyOf={(repair) => repair.id} columns={[{ header: 'Number', cell: (repair) => <TextLink href={`${HOME}/repairs/${repair.id}`}>{repair.number}</TextLink> }, { header: 'Reported', cell: (repair) => moment(repair.reportedAt) }, { header: 'Equipment', cell: (repair) => repair.equipmentName }, { header: 'Problem', cell: (repair) => repair.problem }, { header: 'Cost', right: true, cell: (repair) => money(repair.totalCost) }, { header: 'Status', cell: (repair) => <RepairStatusBadge status={repair.status} /> }]} /></Panel>
        <Panel title="Times out of sale"><MiniTable rows={data.blocks} empty="Never blocked." keyOf={(block) => block.id} columns={[{ header: 'From', cell: (block) => moment(block.from) }, { header: 'Until', cell: (block) => (block.to ? moment(block.to) : 'Still blocked') }, { header: 'Reason', cell: (block) => block.reason }, { header: 'Released by', cell: (block) => block.releasedByName ?? '—' }]} /></Panel>
        <Panel title="History"><RecordHistoryPanel key={room.blocked?.since ?? 'free'} recordId={roomId} /></Panel>
      </div>
      {dialog === 'edit' && record && <LocationDialog hotelId={room.hotelId} type="room" record={record} onClose={() => setDialog(null)} onSaved={reload} />}
      {Array.isArray(dialog) && <RoomAssetsDialog hotelId={room.hotelId} locationId={roomId} roomName={room.name} first={dialog} onClose={() => setDialog(null)} onSaved={reload} />}
      {dialog === 'move' && <NewTransfer to={{ hotelId: room.hotelId, locationId: roomId }} onClose={() => setDialog(null)} onDone={(transfer) => router.push(`${HOME}/transfers?id=${transfer.id}`)} />}
      {dialog === 'block' && <StepDialog title={room.blocked ? 'Release room' : 'Block room'} path={`rooms/${roomId}/block`} body={{ block: !room.blocked }} hotelId={room.hotelId} fields={[{ key: 'reason', label: 'Reason', type: 'textarea', required: true, wide: true }]} onClose={() => setDialog(null)} onDone={reload} />}
    </Page>
  );
}
