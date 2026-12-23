'use client';

/** Adding rooms, as many as needed: a table with a row for each, which a range can fill. */

import { memo, useCallback, useId, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FormDialog } from '@/components/shared/form-dialog';
import { useToast } from '@/hooks/use-toast';
import { expandRooms, partOf, roomKey } from '@/lib/hotel/domain';
import { cn } from '@/lib/utils';
import { errorText, hotelSend, newId } from './api';
import { HotelField, Picker, useForm, type Option } from './kit';
import { isBuilding, isFloor, LocationDialog, placesUnder } from './places';
import { useHotel } from './provider';

/** Every room is on a floor, and every floor in a building. */
interface Spot { building: string | null; floor: string | null }
interface RoomLine extends Spot { key: string; name: string; roomTypeId: string | null }
interface Floors { of: (building: string | null) => Option[]; buildingOf: (floor: string) => string | null }
const MOST = 300;
const GRID = 'sm:grid-cols-[2rem_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.3fr)_minmax(0,1.2fr)_2.25rem]';
const blank = (like?: RoomLine): RoomLine => ({ key: newId(), name: '', building: like?.building ?? null, floor: like?.floor ?? null, roomTypeId: like?.roomTypeId ?? null });

/** One room. Kept from redrawing while another row is typed in: there can be hundreds. */
const Row = memo(function Row({ line, position, buildings, floors, types, error, floorError, note, focus, change, remove, next }: { line: RoomLine; position: number; buildings: Option[]; floors: Floors; types: Option[]; error?: string; floorError?: string; note?: string; focus: boolean; change: (key: string, patch: Partial<RoomLine>) => void; remove: (key: string) => void; next: () => void }) {
  const id = `room-${line.key}`;
  return (
    <div className={cn('grid grid-cols-[minmax(0,1fr)_2.25rem] items-start gap-2 rounded-md border p-3 sm:rounded-none sm:border-0 sm:p-0', GRID)}>
      <span className="hidden h-10 items-center text-xs tabular-nums text-muted-foreground sm:flex">{position}</span>
      <div className="min-w-0">
        <Label htmlFor={id} className="sm:sr-only">Room number {position}</Label>
        <Input id={id} autoFocus={focus} autoComplete="off" value={line.name} aria-invalid={Boolean(error)} className={cn('mt-1 sm:mt-0', error && 'border-rose-500')} onChange={(event) => change(line.key, { name: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); next(); } }} />
        {(error || note) && <p role={error ? 'alert' : 'status'} className={cn('mt-1 text-xs', error ? 'text-rose-600' : 'text-amber-700')}>{error ?? note}</p>}
      </div>
      <div className="col-span-2 min-w-0 sm:col-span-1"><Label htmlFor={`${id}-building`} className="sm:sr-only">Building</Label><div className="mt-1 sm:mt-0"><Picker id={`${id}-building`} value={line.building} options={buildings} onChange={(building) => change(line.key, { building, floor: null })} /></div></div>
      <div className="col-span-2 min-w-0 sm:col-span-1"><Label htmlFor={`${id}-floor`} className="sm:sr-only">Floor</Label><div className="mt-1 sm:mt-0"><Picker id={`${id}-floor`} value={line.floor} options={floors.of(line.building)} invalid={Boolean(floorError)} onChange={(floor) => change(line.key, { floor, ...(floor ? { building: floors.buildingOf(floor) } : {}) })} /></div>{floorError && <p role="alert" className="mt-1 text-xs text-rose-600">{floorError}</p>}</div>
      <div className="col-span-2 min-w-0 sm:col-span-1"><Label htmlFor={`${id}-type`} className="sm:sr-only">Room type</Label><div className="mt-1 sm:mt-0"><Picker id={`${id}-type`} value={line.roomTypeId} options={types} onChange={(roomTypeId) => change(line.key, { roomTypeId })} /></div></div>
      <Button type="button" variant="ghost" size="icon" aria-label={`Remove room ${line.name || position}`} className="col-start-2 row-start-1 mt-6 h-10 w-9 sm:col-start-auto sm:row-start-auto sm:mt-0" onClick={() => remove(line.key)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
    </div>
  );
});

export function AddRoomsDialog({ hotelId, parentId = null, onClose, onSaved }: { hotelId: string | null; /** The building or floor to start from. */ parentId?: string | null; onClose: () => void; onSaved?: () => void | Promise<void> }) {
  const hotel = useHotel();
  const { toast } = useToast();
  const base = useId();
  const [at, setAt] = useState(hotelId);
  // Where to start: the place it was opened from, else the only building there is.
  const start = (id: string | null): Spot => { const own = hotel.locations.filter((place) => place.active && place.hotelId === id && isBuilding(place)); return { building: partOf(parentId, 'building', hotel.index)?.id ?? (own.length === 1 ? own[0].id : null), floor: partOf(parentId, 'floor', hotel.index)?.id ?? null }; };
  const [lines, setLines] = useState<RoomLine[]>(() => { const first = { ...blank(), ...start(hotelId) }; return [first, blank(first), blank(first)]; });
  const [fill, setFill] = useState<Spot & { from: string; to: string; roomTypeId: string | null; error: string | null }>(() => ({ from: '', to: '', ...start(hotelId), roomTypeId: null, error: null }));
  const [creating, setCreating] = useState<'building' | 'floor' | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  // Which row each line of the last save came from, so an answer finds its row after others are removed.
  const [sent, setSent] = useState<string[]>([]);
  const { errors, clear, busy, submit } = useForm({});
  // Kept between keystrokes: the memoised rows compare them by identity.
  const buildings = useMemo(() => (at ? placesUnder(hotel, at, isBuilding, null) : []), [hotel, at]);
  const floors = useMemo((): Floors => {
    const known = new Map<string | null, Option[]>([null, ...buildings.map((building) => building.value)].map((id) => [id, at ? placesUnder(hotel, at, isFloor, id) : []]));
    return { of: (building) => known.get(building) ?? [], buildingOf: (floor) => partOf(floor, 'building', hotel.index)?.id ?? null };
  }, [hotel, at, buildings]);
  const types = useMemo(() => hotel.roomTypes.filter((type) => type.active).map((type): Option => ({ value: type.id, label: type.name })), [hotel]);

  const change = useCallback((key: string, patch: Partial<RoomLine>) => {
    setLines((old) => old.map((line) => (line.key === key ? { ...line, ...patch } : line)));
    const position = sent.indexOf(key);
    if (position >= 0) for (const [field, own] of [['name', 'rooms'], ['floor', 'parentId'], ['roomTypeId', 'roomTypeId']]) if (field in patch) clear(`lines.${position}.${own}`);
  }, [sent, clear]);
  const remove = useCallback((key: string) => setLines((old) => (old.length === 1 ? [blank(old[0])] : old.filter((line) => line.key !== key))), []);
  const add = useCallback(() => { const key = newId(); setAdded(key); setLines((old) => (old.length >= MOST ? old : [...old, { ...blank(old.at(-1)), key }])); }, []);

  const run = () => {
    const from = fill.from.trim();
    const to = fill.to.trim() || from;
    const stop = (error: string) => setFill({ ...fill, error });
    if (!/^[A-Za-z-]*\d+$/.test(from) || !/^[A-Za-z-]*\d+$/.test(to)) return stop('Enter the first and last room number, such as 201 and 220.');
    if (!fill.floor) return stop('Choose the floor these rooms are on.');
    let names: string[];
    try { names = from === to ? [from] : expandRooms(`${from}-${to}`); } catch { return stop('The last number must come after the first, at most 300 rooms on.'); }
    if (names.length === 1 && from !== to) return stop('Both numbers must start with the same letters.');
    const kept = lines.filter((line) => line.name.trim());
    if (kept.length + names.length > MOST) return stop(`Add at most ${MOST} rooms at a time.`);
    setAdded(null);
    setLines([...kept, ...names.map((name) => ({ key: newId(), name, building: fill.building, floor: fill.floor, roomTypeId: fill.roomTypeId }))]);
    setFill({ ...fill, from: '', to: '', error: null });
  };

  // What will happen to each row, said while it is typed.
  const taken = new Set(hotel.locations.filter((place) => place.hotelId === at && place.type === 'room').map((place) => roomKey(place.name, place.parentId, hotel.index)));
  const seen = new Set<string>();
  const notes = new Map<string, string>();
  let count = 0;
  for (const line of lines) {
    let names: string[] = [];
    try { names = expandRooms(line.name); } catch { /* the server's answer explains a bad range */ }
    let repeats = 0;
    let there = 0;
    for (const name of names.map((entry) => roomKey(entry, line.floor ?? line.building, hotel.index))) { if (taken.has(name)) there += 1; else if (seen.has(name)) repeats += 1; else { seen.add(name); count += 1; } }
    if (there || repeats) notes.set(line.key, names.length === 1 ? (there ? 'This building has it already; it will be skipped.' : 'Listed twice; the second is skipped.') : `${there + repeats} of ${names.length} exist or are listed twice; those are skipped.`);
    else if (names.length > 1) notes.set(line.key, `${names.length} rooms`);
  }
  const save = async () => {
    const used = lines.filter((line) => line.name.trim());
    setSent(used.map((line) => line.key));
    const result = await submit((clientRequestId) => hotelSend<{ added: number; skipped: number }>('POST', 'rooms', { hotelId: at, lines: used.map((line) => ({ rooms: line.name, parentId: line.floor, roomTypeId: line.roomTypeId })), clientRequestId }));
    if (!result) return;
    toast({ title: `${result.added} room${result.added === 1 ? '' : 's'} added`, description: result.skipped ? `${result.skipped} already there and skipped.` : undefined });
    try { await hotel.reload(); await onSaved?.(); } catch (error) { toast({ title: 'Saved, but the list did not refresh', description: errorText(error), variant: 'destructive' }); }
    onClose();
  };
  const field = (key: string) => `${base}-${key}`;
  const failure = (key: string, ...own: string[]) => { const position = sent.indexOf(key); return position < 0 ? undefined : own.map((name) => errors[`lines.${position}.${name}`]).find(Boolean); };
  return (
    <>
    <FormDialog open onOpenChange={(open) => !open && onClose()} title="Add rooms" size="2xl" sheet submitting={busy} submitDisabled={!at || !count} submitLabel={count ? `Add ${count} room${count === 1 ? '' : 's'}` : 'Add rooms'} onSubmit={save}>
      {!hotelId && <div className="max-w-md"><HotelField value={at} onChange={(id) => { setAt(id); setFill({ ...fill, ...start(id) }); setLines(lines.map((line) => ({ ...line, ...start(id) }))); }} /></div>}
      {at && <>
        <fieldset className="min-w-0 rounded-lg border bg-muted/40 p-3">
          <legend className="px-1 text-sm font-medium">Fill a whole floor</legend>
          <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[5.5rem_5.5rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]" onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); run(); } }}>
            <div className="space-y-1"><Label htmlFor={field('from')}>From</Label><Input id={field('from')} autoComplete="off" placeholder="201" value={fill.from} onChange={(event) => setFill({ ...fill, from: event.target.value, error: null })} /></div>
            <div className="space-y-1"><Label htmlFor={field('to')}>To</Label><Input id={field('to')} autoComplete="off" placeholder="220" value={fill.to} onChange={(event) => setFill({ ...fill, to: event.target.value, error: null })} /></div>
            <div className="min-w-0 space-y-1"><Label htmlFor={field('building')}>Building</Label><Picker id={field('building')} value={fill.building} options={buildings} onChange={(building) => setFill({ ...fill, building, floor: null, error: null })} /></div>
            <div className="min-w-0 space-y-1"><Label htmlFor={field('floor')}>Floor</Label><Picker id={field('floor')} value={fill.floor} options={floors.of(fill.building)} onChange={(floor) => setFill({ ...fill, floor, building: floor ? floors.buildingOf(floor) : fill.building, error: null })} /></div>
            <div className="col-span-2 min-w-0 space-y-1 sm:col-span-1"><Label htmlFor={field('type')}>Room type</Label><Picker id={field('type')} value={fill.roomTypeId} options={types} onChange={(id) => setFill({ ...fill, roomTypeId: id })} /></div>
            <Button type="button" variant="outline" className="col-span-2 sm:col-span-1" disabled={!fill.from.trim()} onClick={run}>Fill rows</Button>
          </div>
          {fill.error && <p role="alert" className="mt-2 text-xs text-rose-600">{fill.error}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setCreating('building')}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />New building</Button>
            <Button type="button" variant="ghost" size="sm" disabled={!buildings.length} onClick={() => setCreating('floor')}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />New floor</Button>
            {!floors.of(null).length && <p className="text-xs text-amber-700">{buildings.length ? 'Add a floor first: every room is on a floor.' : 'Add a building and its floors first: every room is on a floor.'}</p>}
          </div>
        </fieldset>
        <div className="space-y-2">
          <div aria-hidden="true" className={cn('hidden gap-2 text-xs font-medium text-muted-foreground sm:grid', GRID)}><span>#</span><span>Room number *</span><span>Building</span><span>Floor *</span><span>Room type</span><span /></div>
          {lines.map((line, index) => <Row key={line.key} line={line} position={index + 1} buildings={buildings} floors={floors} types={types} error={failure(line.key, 'rooms', 'roomTypeId')} floorError={failure(line.key, 'parentId')} note={notes.get(line.key)} focus={line.key === added} change={change} remove={remove} next={add} />)}
          <Button type="button" variant="outline" size="sm" disabled={lines.length >= MOST} onClick={add}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add another room</Button>
        </div>
      </>}
    </FormDialog>
    {/* Beside the form, not in it: saving a floor must not submit the rooms. */}
    {creating && at && <LocationDialog hotelId={at} type={creating} parentId={creating === 'floor' ? fill.building : null} onClose={() => setCreating(null)} onSaved={(place) => {
      const spot: Spot = place.type === 'floor' ? { building: place.parentId, floor: place.id } : { building: place.id, floor: null };
      setFill((old) => ({ ...old, ...spot, error: null }));
      // Rows nobody has placed yet follow the new building or floor.
      setLines((old) => old.map((line) => (!line.floor && (!line.building || line.building === spot.building || !line.name.trim()) ? { ...line, ...spot } : line)));
    }} />}
    </>
  );
}
