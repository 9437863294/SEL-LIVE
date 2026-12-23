'use client';

/** The module's shared pieces: formats, badges, pickers, files, the form drawn from its definition. */

import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { Camera, Check, ChevronsUpDown, FileText, Loader2, Paperclip, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge, type StatusTone } from '@/components/shared/status-badge';
import { useToast } from '@/hooks/use-toast';
import { formFields, type FieldDef, type FormKey, type FormValues } from '@/lib/hotel/forms';
import { isWithin, locationChain } from '@/lib/hotel/domain';
import { ASSET_STATUS_LABEL, GONE_STATUSES, LOCATION_PARENTS, REPAIR_STATUS_LABEL, type AssetStatus, type FileRef, type HistoryEntry, type LocationType, type RepairStatus } from '@/lib/hotel/types';
import { cn } from '@/lib/utils';
import { errorText, fileBlob, HotelApiError, hotelSend, newId, openFile, uploadFile, useHotelQuery } from './api';
import { useHotel } from './provider';

/* ── formats ── */

export const money = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
/** ₹12.4 L, for cards where the whole figure does not fit. */
export const shortMoney = (value: number) => (Math.abs(value) >= 1e7 ? `₹${(value / 1e7).toFixed(2)} Cr` : Math.abs(value) >= 1e5 ? `₹${(value / 1e5).toFixed(2)} L` : money(Math.round(value)));
export const number = (value: number | null | undefined) => (value === null || value === undefined ? '—' : value.toLocaleString('en-IN', { maximumFractionDigits: 3 }));
export const day = (value: string | null | undefined) => {
  if (!value) return '—';
  const at = new Date(value.length === 10 ? `${value}T00:00:00+05:30` : value);
  return Number.isNaN(at.getTime()) ? '—' : at.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
};
export const moment = (value: string | null | undefined) => (value ? `${day(value)}, ${new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}` : '—');
export const hours = (minutes: number) => `${Math.round(minutes / 6) / 10} h`;
export const words = (value: string) => { const text = value.replaceAll('_', ' '); return text.charAt(0).toUpperCase() + text.slice(1); };

/* ── badges ── */

const ASSET_TONE: Record<AssetStatus, StatusTone> = { working: 'success', faulty: 'danger', under_repair: 'warning', in_store: 'info', awaiting_installation: 'info', in_transit: 'progress', missing: 'danger', awaiting_disposal: 'warning', disposed: 'neutral', retired: 'neutral' };
export const AssetStatusBadge = ({ status }: { status: AssetStatus }) => <StatusBadge tone={ASSET_TONE[status]} dot>{ASSET_STATUS_LABEL[status]}</StatusBadge>;
const REPAIR_TONE: Record<RepairStatus, StatusTone> = { reported: 'danger', assigned: 'info', inspection: 'progress', awaiting_approval: 'warning', awaiting_parts: 'warning', awaiting_vendor: 'warning', under_repair: 'progress', testing: 'progress', repaired: 'success', awaiting_verification: 'warning', closed: 'success', reopened: 'danger', beyond_repair: 'neutral', cancelled: 'neutral' };
export const RepairStatusBadge = ({ status }: { status: RepairStatus }) => <StatusBadge tone={REPAIR_TONE[status]}>{REPAIR_STATUS_LABEL[status]}</StatusBadge>;
const CONDITION_TONE: Record<string, StatusTone> = { New: 'success', Good: 'success', Fair: 'info', Poor: 'warning', Damaged: 'danger', Unusable: 'danger' };
export const ConditionBadge = ({ condition }: { condition: string }) => <StatusBadge tone={CONDITION_TONE[condition] ?? 'neutral'}>{condition}</StatusBadge>;
export const PriorityBadge = ({ priority }: { priority: string }) => <StatusBadge tone={priority === 'Critical' || priority === 'Urgent' ? 'danger' : priority === 'High' ? 'warning' : 'neutral'}>{priority}</StatusBadge>;
const STATE_TONE: Record<string, StatusTone> = { draft: 'neutral', requested: 'warning', approved: 'info', ordered: 'progress', partially_received: 'warning', partially_issued: 'warning', dispatched: 'progress', in_transit: 'progress', received: 'info', discrepancy: 'danger', completed: 'success', posted: 'success', reversed: 'neutral', released: 'neutral', cancelled: 'neutral', rejected: 'danger', pending: 'warning', open: 'info', submitted: 'warning', scheduled: 'info', in_progress: 'progress', verified: 'success', skipped: 'neutral' };
export const StateBadge = ({ state }: { state: string }) => <StatusBadge tone={STATE_TONE[state] ?? 'neutral'}>{words(state)}</StatusBadge>;
export const DaysLeft = ({ days }: { days: number }) => <StatusBadge tone={days < 0 ? 'neutral' : days <= 15 ? 'danger' : days <= 60 ? 'warning' : 'success'}>{days < 0 ? 'Expired' : days === 0 ? 'Today' : `${days} days`}</StatusBadge>;

/* ── layout ── */

export function Facts({ items, className }: { items: [string, ReactNode][]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 lg:grid-cols-4', className)}>
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="break-words text-sm font-medium">{value === null || value === undefined || value === '' ? '—' : value}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Panel({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('min-w-0 rounded-lg border bg-card p-4', className)}>
      {(title || action) && <div className="mb-3 flex flex-wrap items-center justify-between gap-2">{title ? <h2 className="text-sm font-semibold">{title}</h2> : <span />}{action}</div>}
      {children}
    </section>
  );
}
/** Figures as one slim strip; each opens its records when it has somewhere to go. */
export function Strip({ items }: { items: { label: string; value: ReactNode; onClick?: () => void; active?: boolean; tone?: 'danger' | 'warning' }[] }) {
  return (
    <div className="mb-4 flex overflow-x-auto rounded-lg border bg-card">
      {items.map((item) => {
        const body = (<><span className={cn('block text-base font-semibold tabular-nums', item.value !== 0 && item.tone === 'danger' && 'text-rose-600', item.value !== 0 && item.tone === 'warning' && 'text-amber-600')}>{item.value}</span><span className="block whitespace-nowrap text-xs text-muted-foreground">{item.label}</span></>);
        const style = cn('min-w-[6.5rem] flex-[1_0_auto] border-r px-3 py-2 text-left last:border-r-0', item.active && 'bg-muted');
        return item.onClick ? <button key={item.label} type="button" aria-pressed={Boolean(item.active)} onClick={item.onClick} className={cn(style, 'hover:bg-muted')}>{body}</button> : <div key={item.label} className={style}>{body}</div>;
      })}
    </div>
  );
}
export const Empty = ({ children }: { children: ReactNode }) => <div className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">{children}</div>;
export function Loading() {
  return <div className="space-y-3" aria-busy="true" aria-label="Loading"><Skeleton className="h-10 w-full" /><Skeleton className="h-24 w-full" /><Skeleton className="h-64 w-full" /></div>;
}
export function LoadError({ message, retry }: { message: string; retry?: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"><span>{message}</span>{retry && <Button size="sm" variant="outline" onClick={retry}>Try again</Button>}</div>;
}

/* ── pickers ── */

export interface Option { value: string; label: string; hint?: string }
const SHOWN = 100;

export function Picker({ value, onChange, options, placeholder = 'Choose…', id, clearable = true, disabled, invalid }: { value: string | null; onChange: (value: string | null) => void; options: readonly Option[]; placeholder?: string; id?: string; clearable?: boolean; disabled?: boolean; invalid?: boolean }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const current = options.find((option) => option.value === value);
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = options.filter((option) => { const text = `${option.label} ${option.hint ?? ''}`.toLowerCase(); return terms.every((term) => text.includes(term)); });
  const pick = (next: string | null) => { onChange(next); setOpen(false); setQuery(''); };
  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open} aria-invalid={invalid} disabled={disabled} className={cn('w-full min-w-0 justify-between font-normal', !current && 'text-muted-foreground', invalid && 'border-rose-500')}>
          <span className="min-w-0 flex-1 truncate text-left">{current?.label ?? placeholder}</span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-64 p-0">
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search…" value={query} onValueChange={setQuery} />
          <CommandList>
            <CommandEmpty>Nothing matches.</CommandEmpty>
            <CommandGroup>
              {clearable && value && !query && <CommandItem value="__clear" onSelect={() => pick(null)}><X className="mr-2 h-4 w-4" aria-hidden="true" />Clear</CommandItem>}
              {found.slice(0, SHOWN).map((option) => (
                <CommandItem key={option.value} value={option.value} onSelect={() => pick(option.value)}>
                  <Check className={cn('mr-2 h-4 w-4 shrink-0', option.value === value ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
                  <span className="min-w-0"><span className="block truncate">{option.label}</span>{option.hint && <span className="block truncate text-xs text-muted-foreground">{option.hint}</span>}</span>
                </CommandItem>
              ))}
              {found.length > SHOWN && <p className="px-2 py-1.5 text-xs text-muted-foreground">{found.length - SHOWN} more — keep typing to narrow the list.</p>}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
/** Several choices as removable chips under a picker. */
export function MultiPicker({ value, onChange, options, id, placeholder = 'Add…' }: { value: string[]; onChange: (value: string[]) => void; options: readonly Option[]; id?: string; placeholder?: string }) {
  return (
    <div className="space-y-2">
      <Picker id={id} value={null} placeholder={placeholder} options={options.filter((option) => !value.includes(option.value))} onChange={(next) => next && onChange([...value, next])} />
      {value.length > 0 && <div className="flex flex-wrap gap-1.5">{value.map((entry) => <Button key={entry} type="button" size="sm" variant="secondary" className="h-7 max-w-full gap-1" onClick={() => onChange(value.filter((other) => other !== entry))}><span className="truncate">{options.find((option) => option.value === entry)?.label ?? 'Removed'}</span><X className="h-3 w-3 shrink-0" aria-label="Remove" /></Button>)}</div>}
    </div>
  );
}

/**
 * Where something is: building, then floor, then the room or other place. Each list holds only what is
 * inside the choice above it; the value is the deepest place chosen. Picking a room straight away fills
 * in its floor and building. `types` limits what may be the answer.
 */
export function PlacePicker({ id, value, onChange, hotelId, types, invalid, disabled }: { id?: string; value: string | null; onChange: (value: string | null) => void; hotelId: string | null; types?: readonly (LocationType | null)[]; invalid?: boolean; disabled?: boolean }) {
  const hotel = useHotel();
  const own = useId();
  const base = id ?? own;
  const chain = locationChain(value, hotel.index);
  const building = chain.find((place) => place.type === 'building')?.id ?? null;
  const floor = chain.find((place) => place.type === 'floor')?.id ?? null;
  const rest = value && value !== building && value !== floor ? value : null;
  const deep = (type: LocationType) => type !== 'building' && type !== 'floor';
  const list = (wanted: (type: LocationType) => boolean, inside: string | null): Option[] => hotel.locations
    .filter((place) => (place.active || place.id === value) && wanted(place.type) && (!hotelId || place.hotelId === hotelId) && (!inside || isWithin(place.id, inside, hotel.index)))
    .map((place) => { const names = locationChain(place.id, hotel.index); return { value: place.id, label: [...(hotelId || inside ? [] : [hotel.hotelName(place.hotelId)]), ...names.slice(inside ? names.findIndex((entry) => entry.id === inside) + 1 : 0).map((entry) => entry.name)].join(' › ') }; })
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  const levels = [
    { key: 'building', label: 'Building', value: building, up: null, options: list((type) => type === 'building', null) },
    ...(!types || types.some((type) => type && type !== 'building') ? [{ key: 'floor', label: 'Floor', value: floor, up: building, options: list((type) => type === 'floor', building) }] : []),
    ...(!types || types.some((type) => type && deep(type)) ? [{ key: 'place', label: 'Room or place', value: rest, up: floor ?? building, options: list((type) => deep(type) && (!types || types.includes(type)), floor ?? building) }] : []),
  ];
  return (
    <div role="group" className={cn('grid grid-cols-1 gap-2', levels.length === 2 && 'sm:grid-cols-2', levels.length === 3 && 'sm:grid-cols-3')}>
      {levels.map((level, index) => (
        <div key={level.key} className="min-w-0 space-y-1">
          <Label htmlFor={index ? `${base}-${level.key}` : base} className="text-xs font-normal text-muted-foreground">{level.label}</Label>
          <Picker id={index ? `${base}-${level.key}` : base} value={level.value} options={level.options} disabled={disabled} invalid={invalid && index === levels.length - 1} placeholder={level.options.length ? 'Choose…' : 'None yet'} onChange={(next) => onChange(next ?? level.up)} />
        </div>
      ))}
    </div>
  );
}

/** The choices of each kind of field, for one hotel. */
export function useOptions(hotelId: string | null) {
  const hotel = useHotel();
  return {
    users: hotel.users.map((user): Option => ({ value: user.id, label: [user.employeeId, user.name].filter(Boolean).join(' · ') })),
    vendors: hotel.vendors.filter((vendor) => vendor.active).map((vendor): Option => ({ value: vendor.id, label: vendor.name, hint: vendor.code })),
    categories: hotel.categories.filter((category) => category.active).map((category): Option => ({ value: category.id, label: category.name })),
    roomTypes: hotel.roomTypes.filter((type) => type.active).map((type): Option => ({ value: type.id, label: type.name })),
    hotels: hotel.hotels.filter((entry) => entry.active).map((entry): Option => ({ value: entry.id, label: entry.name, hint: entry.code })),
    items: hotel.items.filter((item) => item.active).map((item): Option => ({ value: item.id, label: item.name, hint: `${item.code} · ${item.unit}` })),
    locations: hotel.locations.filter((place) => place.active && (!hotelId || place.hotelId === hotelId)).map((place): Option => ({ value: place.id, label: `${hotelId ? '' : `${hotel.hotelName(place.hotelId)} › `}${hotel.place(place.id)}` })).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
    stores: hotel.locations.filter((place) => place.active && place.type === 'store' && (!hotelId || place.hotelId === hotelId)).map((place): Option => ({ value: place.id, label: `${hotelId ? '' : `${hotel.hotelName(place.hotelId)} › `}${hotel.place(place.id)}` })),
  };
}

export interface AssetRow { id: string; code: string; name: string; categoryId: string; category: string; subcategory: string | null; hotelId: string; hotel: string; locationId: string | null; location: string; roomId: string | null; floorId: string | null; brand: string | null; model: string | null; serialNumber: string | null; quantity: number; unit: string | null; purchaseDate: string | null; purchasePrice: number | null; vendorId: string | null; warrantyExpiry: string | null; condition: string; status: AssetStatus; responsibleUserId: string | null; repairCount: number; repairCost: number; nextServiceDate: string | null; busy: 'transfer' | 'disposal' | 'repair' | null; attention: string[]; createdAt: string }
export function useAssetOptions(hotelId: string | null, wanted = true) {
  const { data } = useHotelQuery<{ rows: AssetRow[] }>(wanted ? `assets${hotelId ? `?hotelId=${hotelId}` : ''}` : null);
  return (data?.rows ?? []).filter((asset) => !GONE_STATUSES.includes(asset.status)).map((asset): Option => ({ value: asset.id, label: `${asset.code} ${asset.name}`, hint: [asset.location, asset.serialNumber].filter(Boolean).join(' · ') }));
}

/* ── files ── */

export function Thumbnail({ file, className }: { file: FileRef; className?: string }) {
  const { toast } = useToast();
  const [src, setSrc] = useState<string | null>(null);
  const image = file.contentType.startsWith('image/');
  useEffect(() => {
    if (!image) return;
    let href: string | null = null;
    let gone = false;
    fileBlob(file.id).then((blob) => { if (gone) return; href = URL.createObjectURL(blob); setSrc(href); }).catch(() => undefined);
    return () => { gone = true; if (href) URL.revokeObjectURL(href); };
  }, [file.id, image]);
  return (
    <button type="button" title={file.name} onClick={() => void openFile(file).catch((error) => toast({ title: 'Could not open the file', description: errorText(error), variant: 'destructive' }))} className={cn('flex h-20 w-20 flex-col items-center justify-center overflow-hidden rounded-md border bg-muted text-muted-foreground', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a private blob; the optimiser cannot fetch it */}
      {src ? <img src={src} alt={file.name} className="h-full w-full object-cover" /> : <><FileText className="h-5 w-5" aria-hidden="true" /><span className="mt-1 w-full truncate px-1 text-[10px]">{file.name}</span></>}
    </button>
  );
}
export const Files = ({ files }: { files: readonly FileRef[] | null | undefined }) => (files?.length ? <div className="flex flex-wrap gap-2">{files.map((file) => <Thumbnail key={file.id} file={file} />)}</div> : <p className="text-sm text-muted-foreground">None.</p>);

export function FilesInput({ value, onChange, hotelId, id }: { value: FileRef[]; onChange: (value: FileRef[]) => void; hotelId: string | null; id?: string }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(0);
  const own = useId();
  const inputId = id ?? own;
  const add = async (list: FileList | null) => {
    const files = [...(list ?? [])];
    setBusy(files.length);
    const added: FileRef[] = [];
    for (const file of files) {
      try { added.push(await uploadFile(file, hotelId)); } catch (error) { toast({ title: `${file.name} was not attached`, description: errorText(error), variant: 'destructive' }); }
    }
    onChange([...value, ...added]);
    setBusy(0);
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" asChild><label htmlFor={inputId} className="cursor-pointer">{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Paperclip className="mr-2 h-4 w-4" aria-hidden="true" />}{busy ? 'Attaching…' : 'Attach'}</label></Button>
        <Button type="button" variant="outline" size="sm" className="sm:hidden" asChild><label htmlFor={`${inputId}-camera`} className="cursor-pointer"><Camera className="mr-2 h-4 w-4" aria-hidden="true" />Take photo</label></Button>
        <input id={inputId} type="file" multiple className="sr-only" disabled={busy > 0} accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,application/pdf,.docx,.xlsx" onChange={(event) => { void add(event.target.files); event.target.value = ''; }} />
        <input id={`${inputId}-camera`} type="file" className="sr-only" disabled={busy > 0} accept="image/*" capture="environment" onChange={(event) => { void add(event.target.files); event.target.value = ''; }} />
      </div>
      {value.length > 0 && <div className="flex flex-wrap gap-2">{value.map((file) => <div key={file.id} className="relative"><Thumbnail file={file} /><button type="button" aria-label={`Remove ${file.name}`} className="absolute -right-1.5 -top-1.5 rounded-full border bg-background p-0.5" onClick={() => onChange(value.filter((entry) => entry.id !== file.id))}><X className="h-3 w-3" aria-hidden="true" /></button></div>)}</div>}
    </div>
  );
}

/* ── the form ── */

const localTime = (iso: unknown) => { if (!iso) return ''; const at = new Date(String(iso)); return Number.isNaN(at.getTime()) ? '' : new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

function Control({ field, value, onChange, hotelId, values, id, invalid }: { field: FieldDef; value: unknown; onChange: (value: unknown) => void; hotelId: string | null; values: FormValues; id: string; invalid: boolean }) {
  const hotel = useHotel();
  const options = useOptions(hotelId);
  const assets = useAssetOptions(hotelId, field.type === 'asset' || field.type === 'assets');
  const text = value === null || value === undefined ? '' : String(value);
  const list = Array.isArray(value) ? (value as string[]) : [];
  const box = { id, 'aria-invalid': invalid, className: invalid ? 'border-rose-500' : undefined };
  const one = (choices: readonly Option[]) => <Picker id={id} invalid={invalid} value={text || null} onChange={onChange} options={choices} clearable={!field.required} />;
  switch (field.type) {
    case 'textarea': return <Textarea {...box} rows={3} value={text} onChange={(event) => onChange(event.target.value)} />;
    case 'number': case 'money': return <Input {...box} type="number" step="any" inputMode="decimal" min={field.min} max={field.max} value={text} onChange={(event) => onChange(event.target.value)} />;
    case 'date': return <Input {...box} type="date" value={text} onChange={(event) => onChange(event.target.value)} />;
    case 'datetime': return <Input {...box} type="datetime-local" value={localTime(value)} onChange={(event) => onChange(event.target.value ? new Date(event.target.value).toISOString() : null)} />;
    case 'bool': return <Switch id={id} checked={value === true} onCheckedChange={onChange} />;
    case 'tags': return <Textarea {...box} rows={4} value={list.join('\n')} onChange={(event) => onChange(event.target.value.split('\n'))} />;
    case 'files': return <FilesInput id={id} value={Array.isArray(value) ? (value as FileRef[]) : []} onChange={onChange} hotelId={hotelId} />;
    case 'user': return one(options.users);
    case 'vendor': return one(options.vendors);
    case 'category': return one(options.categories);
    case 'roomType': return one(options.roomTypes);
    case 'location': return <PlacePicker id={id} value={text || null} onChange={onChange} hotelId={hotelId} invalid={invalid} types={field.key === 'parentId' && values.type ? LOCATION_PARENTS[values.type as LocationType] : undefined} />;
    case 'asset': return one(assets);
    case 'assets': return <MultiPicker id={id} value={list} onChange={onChange} options={assets} />;
    case 'categories': return <MultiPicker id={id} value={list} onChange={onChange} options={options.categories} />;
    case 'hotels': return <MultiPicker id={id} value={list} onChange={onChange} options={options.hotels} />;
    case 'subcategory': case 'select': {
      const choices = field.type === 'subcategory' ? (hotel.categories.find((category) => category.id === values.categoryId)?.subcategories ?? []) : (field.options ?? []);
      if (field.type === 'subcategory' || field.open) return <><Input {...box} list={`${id}-list`} value={text} onChange={(event) => onChange(event.target.value)} /><datalist id={`${id}-list`}>{choices.map((choice) => <option key={choice} value={choice} />)}</datalist></>;
      return (
        <Select value={text || undefined} onValueChange={(next) => onChange(next === '__none' ? null : next)}>
          <SelectTrigger id={id} aria-invalid={invalid} className={cn('text-left', invalid && 'border-rose-500')}><SelectValue placeholder="Choose…" /></SelectTrigger>
          <SelectContent>{!field.required && text && <SelectItem value="__none">None</SelectItem>}{choices.map((choice) => <SelectItem key={choice} value={choice}>{choice}</SelectItem>)}</SelectContent>
        </Select>
      );
    }
    default: return <Input {...box} value={text} maxLength={300} type={field.key === 'phone' ? 'tel' : 'text'} onChange={(event) => onChange(event.target.value)} />;
  }
}

/** Fields laid out by section, two to a row; errors sit under their field. */
export function FormFields({ fields, values, errors, onChange, hotelId }: { fields: readonly FieldDef[]; values: FormValues; errors: Record<string, string>; onChange: (key: string, value: unknown) => void; hotelId: string | null }) {
  const base = useId();
  const sections = [...new Set(fields.map((field) => field.section ?? ''))];
  return (
    <div className="space-y-6">
      {sections.map((section) => (
        <fieldset key={section} className="min-w-0">
          {section && <legend className="mb-3 text-sm font-semibold">{section}</legend>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {fields.filter((field) => (field.section ?? '') === section).map((field) => {
              const id = `${base}-${field.key}`;
              const error = errors[field.key];
              return (
                <div key={field.key} className={cn('min-w-0 space-y-1.5', (field.wide || field.type === 'location') && 'sm:col-span-2', field.type === 'bool' && 'flex items-center justify-between gap-3 space-y-0 rounded-md border px-3 py-2')}>
                  <div className="flex items-center gap-1.5"><Label htmlFor={id}>{field.label}{(field.required || (field.key === 'parentId' && (values.type === 'floor' || values.type === 'room'))) && field.type !== 'bool' && <span className="text-rose-600" aria-hidden="true"> *</span>}</Label>{field.help && <InfoTip>{field.help}</InfoTip>}</div>
                  <Control field={field} id={id} value={values[field.key]} values={values} onChange={(value) => onChange(field.key, value)} hotelId={hotelId} invalid={Boolean(error)} />
                  {error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
                </div>
              );
            })}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

/** Form state with the server's field errors put beside their fields. */
export function useForm(initial: FormValues) {
  const [values, setValues] = useState<FormValues>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  // One id for as long as the form is open: pressing Save twice, or again after a lost answer, writes once.
  const [requestId, setRequestId] = useState(newId);
  const clear = useCallback((key: string) => setErrors((old) => { if (!(key in old)) return old; const { [key]: _gone, ...rest } = old; void _gone; return rest; }), []);
  const set = (key: string, value: unknown) => { setValues((old) => ({ ...old, [key]: value })); clear(key); };
  const submit = async <T,>(work: (requestId: string) => Promise<T>, saved?: string): Promise<T | null> => {
    setBusy(true);
    try {
      const result = await work(requestId);
      setErrors({});
      setRequestId(newId());
      if (saved) toast({ title: saved });
      return result;
    } catch (error) {
      if (error instanceof HotelApiError) {
        setErrors(error.fields);
        // A refusal wrote nothing, so the corrected form is a new request.
        if (error.status < 500) setRequestId(newId());
      }
      toast({ title: 'Not saved', description: errorText(error), variant: 'destructive' });
      return null;
    } finally {
      setBusy(false);
    }
  };
  return { values, setValues, errors, clear, set, busy, submit };
}

/** Add or edit a record of one of the module's forms. Mount it only while it is open. */
export function RecordDialog({ form, title, record, path, defaults = {}, extra = {}, hotelId, pickHotel = false, onClose, onSaved, omit = [], size = 'lg' }: { form: FormKey; title: string; record?: FormValues | null; path: string; defaults?: FormValues; /** Sent with the form but not shown on it. */ extra?: FormValues; hotelId: string | null; pickHotel?: boolean; onClose: () => void; onSaved: (result: Record<string, unknown>) => void | Promise<void>; omit?: string[]; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const hotel = useHotel();
  const [at, setAt] = useState(hotelId);
  const fields = formFields(form, hotel.settings.fields).filter((field) => !omit.includes(field.key));
  const { values, errors, set, busy, submit } = useForm(record ? { ...record } : { active: true, ...defaults });
  const save = async () => {
    const body = { ...Object.fromEntries(fields.map((field) => [field.key, values[field.key]])), ...extra, ...(record ? {} : { hotelId: at }) };
    const result = await submit((clientRequestId) => hotelSend<Record<string, unknown>>(record ? 'PATCH' : 'POST', record ? `${path}/${record.id as string}` : path, { ...body, clientRequestId }), 'Saved');
    if (result) { await onSaved(result); onClose(); }
  };
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={title} size={size} onSubmit={save} submitting={busy} sheet submitDisabled={pickHotel && !at}>
      {pickHotel && !record && !hotelId && <HotelField value={at} onChange={setAt} />}
      <FormFields fields={fields} values={values} errors={errors} onChange={set} hotelId={at} />
    </FormDialog>
  );
}
export function HotelField({ value, onChange }: { value: string | null; onChange: (value: string | null) => void }) {
  const { hotels } = useOptions(null);
  const id = useId();
  return <div className="space-y-1.5"><Label htmlFor={id}>Hotel <span className="text-rose-600" aria-hidden="true">*</span></Label><Picker id={id} value={value} onChange={onChange} options={hotels} clearable={false} /></div>;
}

/** One step of a workflow: a few questions, then the action. Mount it only while it is open. */
export function StepDialog({ title, description, fields, defaults = {}, submitLabel, destructive, path, body = {}, method = 'POST', hotelId, onClose, onDone, children, size = 'md' }: { title: string; description?: string; fields: readonly FieldDef[]; defaults?: FormValues; submitLabel?: string; destructive?: boolean; path: string; body?: FormValues | (() => FormValues); method?: 'POST' | 'PATCH'; hotelId: string | null; onClose: () => void; onDone: (result: Record<string, unknown>) => void | Promise<void>; children?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const { values, errors, set, busy, submit } = useForm(defaults);
  const run = async () => {
    const result = await submit((clientRequestId) => hotelSend<Record<string, unknown>>(method, path, { ...values, ...(typeof body === 'function' ? body() : body), clientRequestId }), 'Done');
    if (result) { await onDone(result); onClose(); }
  };
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={title} description={description} size={size} sheet onSubmit={run} submitting={busy} footer={<><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Back</Button><Button type="submit" variant={destructive ? 'destructive' : 'default'} disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}{submitLabel ?? title}</Button></>}>
      {children}
      {fields.length > 0 && <FormFields fields={fields} values={values} errors={errors} onChange={set} hotelId={hotelId} />}
    </FormDialog>
  );
}
export const noteField = (label = 'Reason', required = true): FieldDef => ({ key: 'note', label, type: 'textarea', required, wide: true });

/* ── lines of stock ── */

export interface LineDraft { itemId: string | null; quantity: string; rate: string; note: string }
export const blankLine = (): LineDraft => ({ itemId: null, quantity: '', rate: '', note: '' });
export function LinesEditor({ lines, onChange, withRate, signed, available, fixed }: { lines: LineDraft[]; onChange: (lines: LineDraft[]) => void; withRate?: boolean; signed?: boolean; /** What the chosen store has of an item. */ available?: (itemId: string) => number | null; /** The items are set; only quantities are entered. */ fixed?: boolean }) {
  const { itemOf } = useHotel();
  const { items } = useOptions(null);
  const change = (index: number, patch: Partial<LineDraft>) => onChange(lines.map((line, position) => (position === index ? { ...line, ...patch } : line)));
  return (
    <div className="space-y-3">
      {lines.map((line, index) => {
        const held = line.itemId && available ? available(line.itemId) : null;
        return (
          <div key={index} className="grid grid-cols-2 gap-2 rounded-md border p-3 sm:grid-cols-12 sm:items-end">
            <div className={cn('col-span-2 min-w-0 space-y-1', withRate ? 'sm:col-span-5' : 'sm:col-span-6')}><Label htmlFor={`item-${index}`}>Item</Label>{fixed ? <p id={`item-${index}`} className="truncate py-2 text-sm font-medium">{line.itemId && itemOf(line.itemId)?.name}</p> : <Picker id={`item-${index}`} value={line.itemId} clearable={false} onChange={(itemId) => change(index, { itemId, rate: withRate && itemId ? String(itemOf(itemId)?.standardRate ?? '') : line.rate })} options={items.filter((item) => item.value === line.itemId || !lines.some((other) => other.itemId === item.value))} />}</div>
            <div className="space-y-1 sm:col-span-2"><Label htmlFor={`quantity-${index}`}>{signed ? 'Change (+ or −)' : 'Quantity'}</Label><Input id={`quantity-${index}`} type="number" step="any" inputMode="decimal" min={signed ? undefined : 0} value={line.quantity} onChange={(event) => change(index, { quantity: event.target.value })} /></div>
            {withRate && <div className="space-y-1 sm:col-span-2"><Label htmlFor={`rate-${index}`}>Rate (₹)</Label><Input id={`rate-${index}`} type="number" step="any" inputMode="decimal" min={0} value={line.rate} onChange={(event) => change(index, { rate: event.target.value })} /></div>}
            <div className={cn('min-w-0 space-y-1', withRate ? 'col-span-2 sm:col-span-2' : 'sm:col-span-3')}><Label htmlFor={`note-${index}`}>Note</Label><Input id={`note-${index}`} value={line.note} onChange={(event) => change(index, { note: event.target.value })} /></div>
            {!fixed && <Button type="button" variant="ghost" size="icon" aria-label="Remove this item" disabled={lines.length === 1} onClick={() => onChange(lines.filter((_, position) => position !== index))}><X className="h-4 w-4" aria-hidden="true" /></Button>}
            {line.itemId && <p className="col-span-2 text-xs text-muted-foreground sm:col-span-12">{itemOf(line.itemId)?.unit}{held !== null ? ` · ${number(held)} available` : ''}</p>}
          </div>
        );
      })}
      {!fixed && <Button type="button" variant="outline" size="sm" onClick={() => onChange([...lines, blankLine()])}>Add item</Button>}
    </div>
  );
}
export const sendLines = (lines: LineDraft[]) => lines.filter((line) => line.itemId || line.quantity).map((line) => ({ itemId: line.itemId, quantity: line.quantity, rate: line.rate === '' ? null : line.rate, note: line.note || null }));

/* ── history ── */

const FIELD_NAMES: Record<string, string> = { locationId: 'Location', hotelId: 'Hotel', categoryId: 'Category', vendorId: 'Vendor', assignedToId: 'Technician', technicianId: 'Technician', responsibleUserId: 'Responsible employee', roomTypeId: 'Room type', generalManagerId: 'General manager' };
export function History({ rows }: { rows: readonly HistoryEntry[] }) {
  const hotel = useHotel();
  const show = (field: string, value: unknown): string => {
    if (value === null || value === undefined || value === '') return 'blank';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (Array.isArray(value)) return `${value.length} ${value.length === 1 ? 'entry' : 'entries'}`;
    if (typeof value === 'object') return 'details';
    const text = String(value);
    if (field === 'locationId') return hotel.place(text) || 'a place';
    if (field === 'hotelId') return hotel.hotelName(text) || 'a hotel';
    if (field === 'categoryId') return hotel.categoryName(text) || 'a category';
    if (field === 'vendorId' || field === 'atVendorId') return hotel.vendorName(text) || 'a vendor';
    if (/(UserId|assignedToId|technicianId|ManagerId)$/.test(field)) return hotel.userName(text) || 'a person';
    if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return moment(text);
    return field === 'status' ? words(text) : text;
  };
  if (!rows.length) return <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>;
  return (
    <ol className="space-y-4 border-l pl-4">
      {rows.map((entry) => {
        const changes = entry.changes.filter((change) => change.field !== 'postedCost' && change.field !== 'postedDowntime' && !(/Id$/.test(change.field) && !(change.field in FIELD_NAMES)));
        return (
          <li key={entry.id} className="relative min-w-0 text-sm">
            <span className="absolute -left-[1.3rem] top-1.5 h-2 w-2 rounded-full bg-primary" aria-hidden="true" />
            <p className="font-medium">{entry.action}</p>
            <p className="text-xs text-muted-foreground">{moment(entry.at)} · {[entry.employeeId, entry.userName].filter(Boolean).join(' · ')}</p>
            {entry.reason && <p className="mt-1 break-words">{entry.reason}</p>}
            {changes.length > 0 && <details className="mt-1"><summary className="cursor-pointer text-xs text-muted-foreground">{changes.length} change{changes.length === 1 ? '' : 's'}</summary><ul className="mt-1 space-y-0.5 text-xs">{changes.map((change) => <li key={change.field} className="break-words"><span className="font-medium">{FIELD_NAMES[change.field] ?? words(change.field.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase())}:</span> {show(change.field, change.from)} → {show(change.field, change.to)}</li>)}</ul></details>}
          </li>
        );
      })}
    </ol>
  );
}
export function RecordHistoryPanel({ recordId }: { recordId: string }) {
  const { data, error, loading, reload } = useHotelQuery<{ rows: HistoryEntry[] }>(`history/${encodeURIComponent(recordId)}`);
  return loading ? <Loading /> : error ? <LoadError message={error} retry={reload} /> : <History rows={data?.rows ?? []} />;
}
export const Tick = ({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) => { return <label className="flex items-start gap-2 text-sm"><Checkbox checked={checked} onCheckedChange={(value) => onChange(value === true)} className="mt-0.5" /><span>{label}</span></label>; };
