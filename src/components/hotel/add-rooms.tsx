'use client';

/** Adding rooms, as many as needed: a table with a row for each, which a range can fill. */

import { memo, useCallback, useId, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FormDialog } from '@/components/shared/form-dialog';
import { useToast } from '@/hooks/use-toast';
import { expandRooms } from '@/lib/hotel/domain';
import { LOCATION_PARENTS } from '@/lib/hotel/types';
import { cn } from '@/lib/utils';
import { errorText, hotelSend, newId } from './api';
import { HotelField, Picker, useForm, type Option } from './kit';
import { useHotel } from './provider';

interface RoomLine { key: string; name: string; parentId: string | null; roomTypeId: string | null }
const MOST = 300;
const GRID = 'sm:grid-cols-[2rem_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1.2fr)_2.25rem]';
const blank = (like?: RoomLine): RoomLine => ({ key: newId(), name: '', parentId: like?.parentId ?? null, roomTypeId: like?.roomTypeId ?? null });

/** One room. Kept from redrawing while another row is typed in: there can be hundreds. */
const Row = memo(function Row({ line, position, floors, types, error, note, focus, change, remove, next }: { line: RoomLine; position: number; floors: Option[]; types: Option[]; error?: string; note?: string; focus: boolean; change: (key: string, patch: Partial<RoomLine>) => void; remove: (key: string) => void; next: () => void }) {
  const id = `room-${line.key}`;
  return (
    <div className={cn('grid grid-cols-[minmax(0,1fr)_2.25rem] items-start gap-2 rounded-md border p-3 sm:rounded-none sm:border-0 sm:p-0', GRID)}>
      <span className="hidden h-10 items-center text-xs tabular-nums text-muted-foreground sm:flex">{position}</span>
      <div className="min-w-0">
        <Label htmlFor={id} className="sm:sr-only">Room number {position}</Label>
        <Input id={id} autoFocus={focus} autoComplete="off" value={line.name} aria-invalid={Boolean(error)} className={cn('mt-1 sm:mt-0', error && 'border-rose-500')} onChange={(event) => change(line.key, { name: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); next(); } }} />
        {(error || note) && <p role={error ? 'alert' : 'status'} className={cn('mt-1 text-xs', error ? 'text-rose-600' : 'text-amber-700')}>{error ?? note}</p>}
      </div>
      <div className="col-span-2 min-w-0 sm:col-span-1"><Label htmlFor={`${id}-floor`} className="sm:sr-only">Floor or building</Label><div className="mt-1 sm:mt-0"><Picker id={`${id}-floor`} value={line.parentId} options={floors} onChange={(parentId) => change(line.key, { parentId })} /></div></div>
      <div className="col-span-2 min-w-0 sm:col-span-1"><Label htmlFor={`${id}-type`} className="sm:sr-only">Room type</Label><div className="mt-1 sm:mt-0"><Picker id={`${id}-type`} value={line.roomTypeId} options={types} onChange={(roomTypeId) => change(line.key, { roomTypeId })} /></div></div>
      <Button type="button" variant="ghost" size="icon" aria-label={`Remove room ${line.name || position}`} className="col-start-2 row-start-1 mt-6 h-10 w-9 sm:col-start-auto sm:row-start-auto sm:mt-0" onClick={() => remove(line.key)}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
    </div>
  );
});

export function AddRoomsDialog({ hotelId, parentId = null, onClose, onSaved }: { hotelId: string | null; parentId?: string | null; onClose: () => void; onSaved?: () => void | Promise<void> }) {
  const hotel = useHotel();
  const { toast } = useToast();
  const base = useId();
  const [at, setAt] = useState(hotelId);
  const [lines, setLines] = useState<RoomLine[]>(() => { const first = { ...blank(), parentId }; return [first, blank(first), blank(first)]; });
  const [fill, setFill] = useState<{ from: string; to: string; parentId: string | null; roomTypeId: string | null; error: string | null }>({ from: '', to: '', parentId, roomTypeId: null, error: null });
  const [added, setAdded] = useState<string | null>(null);
  // Which row each line of the last save came from, so an answer finds its row after others are removed.
  const [sent, setSent] = useState<string[]>([]);
  const { errors, clear, busy, submit } = useForm({});
  // Kept between keystrokes: the memoised rows compare them by identity.
  const floors = useMemo(() => hotel.locations.filter((place) => place.active && place.hotelId === at && LOCATION_PARENTS.room.includes(place.type)).map((place): Option => ({ value: place.id, label: hotel.place(place.id) })).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })), [hotel, at]);
  const types = useMemo(() => hotel.roomTypes.filter((type) => type.active).map((type): Option => ({ value: type.id, label: type.name })), [hotel]);

  const change = useCallback((key: string, patch: Partial<RoomLine>) => {
    setLines((old) => old.map((line) => (line.key === key ? { ...line, ...patch } : line)));
    const position = sent.indexOf(key);
    if (position >= 0) for (const [field, own] of [['name', 'rooms'], ['parentId', 'parentId'], ['roomTypeId', 'roomTypeId']]) if (field in patch) clear(`lines.${position}.${own}`);
  }, [sent, clear]);
  const remove = useCallback((key: string) => setLines((old) => (old.length === 1 ? [blank(old[0])] : old.filter((line) => line.key !== key))), []);
  const add = useCallback(() => { const key = newId(); setAdded(key); setLines((old) => (old.length >= MOST ? old : [...old, { ...blank(old.at(-1)), key }])); }, []);

  const run = () => {
    const from = fill.from.trim();
    const to = fill.to.trim() || from;
    const stop = (error: string) => setFill({ ...fill, error });
    if (!/^[A-Za-z-]*\d+$/.test(from) || !/^[A-Za-z-]*\d+$/.test(to)) return stop('Enter the first and last room number, such as 201 and 220.');
    let names: string[];
    try { names = from === to ? [from] : expandRooms(`${from}-${to}`); } catch { return stop('The last number must come after the first, at most 300 rooms on.'); }
    if (names.length === 1 && from !== to) return stop('Both numbers must start with the same letters.');
    const kept = lines.filter((line) => line.name.trim());
    if (kept.length + names.length > MOST) return stop(`Add at most ${MOST} rooms at a time.`);
    setAdded(null);
    setLines([...kept, ...names.map((name) => ({ key: newId(), name, parentId: fill.parentId, roomTypeId: fill.roomTypeId }))]);
    setFill({ ...fill, from: '', to: '', error: null });
  };

  // What will happen to each row, said while it is typed.
  const taken = new Set(hotel.locations.filter((place) => place.hotelId === at && place.type === 'room').map((place) => place.name.toLowerCase()));
  const seen = new Set<string>();
  const notes = new Map<string, string>();
  let count = 0;
  for (const line of lines) {
    let names: string[] = [];
    try { names = expandRooms(line.name); } catch { /* the server's answer explains a bad range */ }
    let repeats = 0;
    let there = 0;
    for (const name of names.map((entry) => entry.toLowerCase())) { if (taken.has(name)) there += 1; else if (seen.has(name)) repeats += 1; else { seen.add(name); count += 1; } }
    if (there || repeats) notes.set(line.key, names.length === 1 ? (there ? 'This hotel has it already; it will be skipped.' : 'Listed twice; the second is skipped.') : `${there + repeats} of ${names.length} exist or are listed twice; those are skipped.`);
    else if (names.length > 1) notes.set(line.key, `${names.length} rooms`);
  }
  const save = async () => {
    const used = lines.filter((line) => line.name.trim());
    setSent(used.map((line) => line.key));
    const result = await submit((clientRequestId) => hotelSend<{ added: number; skipped: number }>('POST', 'rooms', { hotelId: at, lines: used.map((line) => ({ rooms: line.name, parentId: line.parentId, roomTypeId: line.roomTypeId })), clientRequestId }));
    if (!result) return;
    toast({ title: `${result.added} room${result.added === 1 ? '' : 's'} added`, description: result.skipped ? `${result.skipped} already there and skipped.` : undefined });
    try { await hotel.reload(); await onSaved?.(); } catch (error) { toast({ title: 'Saved, but the list did not refresh', description: errorText(error), variant: 'destructive' }); }
    onClose();
  };
  const field = (key: string) => `${base}-${key}`;
  const failure = (key: string) => { const position = sent.indexOf(key); return position < 0 ? undefined : errors[`lines.${position}.rooms`] ?? errors[`lines.${position}.parentId`] ?? errors[`lines.${position}.roomTypeId`]; };
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title="Add rooms" size="xl" sheet submitting={busy} submitDisabled={!at || !count} submitLabel={count ? `Add ${count} room${count === 1 ? '' : 's'}` : 'Add rooms'} onSubmit={save}>
      {!hotelId && <div className="max-w-md"><HotelField value={at} onChange={(id) => { setAt(id); setFill({ ...fill, parentId: null }); setLines(lines.map((line) => ({ ...line, parentId: null }))); }} /></div>}
      {at && <>
        <fieldset className="min-w-0 rounded-lg border bg-muted/40 p-3">
          <legend className="px-1 text-sm font-medium">Fill a whole floor</legend>
          <div className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[6rem_6rem_minmax(0,1fr)_minmax(0,1fr)_auto]" onKeyDown={(event) => { if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); run(); } }}>
            <div className="space-y-1"><Label htmlFor={field('from')}>From</Label><Input id={field('from')} autoComplete="off" placeholder="201" value={fill.from} onChange={(event) => setFill({ ...fill, from: event.target.value, error: null })} /></div>
            <div className="space-y-1"><Label htmlFor={field('to')}>To</Label><Input id={field('to')} autoComplete="off" placeholder="220" value={fill.to} onChange={(event) => setFill({ ...fill, to: event.target.value, error: null })} /></div>
            <div className="min-w-0 space-y-1"><Label htmlFor={field('floor')}>Floor or building</Label><Picker id={field('floor')} value={fill.parentId} options={floors} onChange={(id) => setFill({ ...fill, parentId: id })} /></div>
            <div className="min-w-0 space-y-1"><Label htmlFor={field('type')}>Room type</Label><Picker id={field('type')} value={fill.roomTypeId} options={types} onChange={(id) => setFill({ ...fill, roomTypeId: id })} /></div>
            <Button type="button" variant="outline" className="col-span-2 sm:col-span-1" disabled={!fill.from.trim()} onClick={run}>Fill rows</Button>
          </div>
          {fill.error && <p role="alert" className="mt-2 text-xs text-rose-600">{fill.error}</p>}
          {!floors.length && <p className="mt-2 text-xs text-muted-foreground">This hotel has no floors or buildings yet. Rooms can be added now and placed on a floor later.</p>}
        </fieldset>
        <div className="space-y-2">
          <div aria-hidden="true" className={cn('hidden gap-2 text-xs font-medium text-muted-foreground sm:grid', GRID)}><span>#</span><span>Room number *</span><span>Floor or building</span><span>Room type</span><span /></div>
          {lines.map((line, index) => <Row key={line.key} line={line} position={index + 1} floors={floors} types={types} error={failure(line.key)} note={notes.get(line.key)} focus={line.key === added} change={change} remove={remove} next={add} />)}
          <Button type="button" variant="outline" size="sm" disabled={lines.length >= MOST} onClick={add}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add another room</Button>
        </div>
      </>}
    </FormDialog>
  );
}
