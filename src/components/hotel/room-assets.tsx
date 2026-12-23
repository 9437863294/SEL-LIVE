'use client';

/** Putting assets in a room from the room itself: several new ones in one table, any detail to hand. */

import { useId, useState } from 'react';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FormDialog } from '@/components/shared/form-dialog';
import { useToast } from '@/hooks/use-toast';
import { customFieldDefs, formFields, type FormValues } from '@/lib/hotel/forms';
import { CONDITIONS } from '@/lib/hotel/types';
import { cn } from '@/lib/utils';
import { hotelSend, newId } from './api';
import { FormFields, Picker, useForm, useOptions } from './kit';
import { useHotel } from './provider';

export interface AssetDraft { name: string; categoryId: string | null; subcategory?: string | null; count: number }
interface Line { key: string; count: string; open: boolean; values: FormValues }
/** The fields that are columns of the table; the room itself is the location. */
const COLUMNS = ['categoryId', 'name', 'quantity', 'condition', 'serialNumber'];
const MOST = 50;
const GRID = 'sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_5rem_minmax(0,1fr)_minmax(0,1.1fr)_auto]';
const line = (draft?: AssetDraft): Line => ({ key: newId(), count: String(draft?.count ?? 1), open: false, values: { condition: 'New', custom: {}, name: draft?.name ?? '', categoryId: draft?.categoryId ?? null, subcategory: draft?.subcategory ?? null } });

export function RoomAssetsDialog({ hotelId, locationId, roomName, first, onClose, onSaved }: { hotelId: string; locationId: string; roomName: string; /** What to start with, such as the items the room is short of. */ first?: AssetDraft[]; onClose: () => void; onSaved: () => void | Promise<void> }) {
  const hotel = useHotel();
  const { toast } = useToast();
  const base = useId();
  const { categories } = useOptions(hotelId);
  const [lines, setLines] = useState<Line[]>(() => (first?.length ? first.slice(0, MOST).map((draft) => line(draft)) : [line()]));
  const [sent, setSent] = useState<string[]>([]);
  const { errors, clear, busy, submit } = useForm({});
  const fields = formFields('asset', hotel.settings.fields);
  const label = (key: string, fallback: string) => fields.find((field) => field.key === key)?.label ?? fallback;
  const rest = fields.filter((field) => ![...COLUMNS, 'locationId'].includes(field.key));

  const failures = (key: string) => {
    const prefix = `lines.${sent.indexOf(key)}.`;
    return Object.fromEntries(Object.entries(errors).filter(([name]) => name.startsWith(prefix)).map(([name, message]) => [name.slice(prefix.length), message]));
  };
  const change = (key: string, field: string, value: unknown) => {
    setLines((old) => old.map((entry) => (entry.key !== key ? entry : field === 'count' ? { ...entry, count: String(value) } : { ...entry, values: { ...entry.values, [field]: value } })));
    clear(`lines.${sent.indexOf(key)}.${field}`);
  };
  const pieces = lines.reduce((total, entry) => total + Math.max(0, Math.floor(Number(entry.count) || 0)), 0);
  const save = async () => {
    setSent(lines.map((entry) => entry.key));
    const result = await submit((clientRequestId) => hotelSend<{ count: number; duplicateSerials: number }>('POST', 'assets/several', { hotelId, locationId, lines: lines.map((entry) => ({ ...entry.values, count: entry.count })), clientRequestId }));
    if (!result) return;
    toast({ title: `${pieces} item${pieces === 1 ? '' : 's'} added to room ${roomName}`, description: result.duplicateSerials ? 'A serial number is already on another asset: please review it.' : undefined });
    await onSaved();
    onClose();
  };
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={`Add assets to room ${roomName}`} size="2xl" sheet submitting={busy} submitDisabled={!lines.length || !pieces} submitLabel={pieces ? `Add ${pieces} item${pieces === 1 ? '' : 's'}` : 'Add'} onSubmit={save}>
      <div aria-hidden="true" className={cn('hidden gap-2 text-xs font-medium text-muted-foreground sm:grid', GRID)}><span>{label('categoryId', 'Category')} *</span><span>{label('name', 'Asset name')} *</span><span>How many *</span><span>{label('condition', 'Condition')} *</span><span>{label('serialNumber', 'Serial number')}</span><span className="w-[8.25rem]" /></div>
      <div className="space-y-3 sm:space-y-2">
        {lines.map((entry, index) => {
          const id = `${base}-${entry.key}`;
          const problem = failures(entry.key);
          const category = hotel.categories.find((candidate) => candidate.id === entry.values.categoryId);
          const custom = customFieldDefs(category?.customFields ?? []);
          const more = Object.keys(problem).some((key) => !['categoryId', 'name', 'count', 'condition', 'serialNumber'].includes(key));
          const demanded = rest.some((field) => field.required) || custom.some((field) => field.required);
          const open = entry.open || more;
          // Each cell carries its own label: shown on a phone, read out on a desktop.
          const cell = (key: string, text: string, control: React.ReactNode, className?: string) => <div className={cn('min-w-0 space-y-1 sm:space-y-0', className)}><Label htmlFor={`${id}-${key}`} className="sm:sr-only">{text}</Label>{control}{problem[key] && <p role="alert" className="pt-1 text-xs text-rose-600">{problem[key]}</p>}</div>;
          return (
            <section key={entry.key} aria-label={`Item ${index + 1}`} className="rounded-md border p-3 sm:border-0 sm:p-0">
              <div className={cn('grid grid-cols-2 items-start gap-2', GRID)}>
                {cell('categoryId', label('categoryId', 'Category'), <Picker id={`${id}-categoryId`} clearable={false} value={(entry.values.categoryId as string) ?? null} options={categories} invalid={Boolean(problem.categoryId)} onChange={(value) => { change(entry.key, 'categoryId', value); change(entry.key, 'custom', {}); }} />, 'col-span-2 sm:col-span-1')}
                {cell('name', label('name', 'Asset name'), <Input id={`${id}-name`} autoComplete="off" value={String(entry.values.name ?? '')} aria-invalid={Boolean(problem.name)} onChange={(event) => change(entry.key, 'name', event.target.value)} />, 'col-span-2 sm:col-span-1')}
                {cell('count', 'How many', <Input id={`${id}-count`} type="number" min={1} step={1} value={entry.count} aria-invalid={Boolean(problem.count)} onChange={(event) => change(entry.key, 'count', event.target.value)} />)}
                {cell('condition', label('condition', 'Condition'), <Picker id={`${id}-condition`} clearable={false} value={(entry.values.condition as string) ?? null} options={CONDITIONS.map((condition) => ({ value: condition, label: condition }))} invalid={Boolean(problem.condition)} onChange={(value) => change(entry.key, 'condition', value)} />)}
                {cell('serialNumber', label('serialNumber', 'Serial number'), <Input id={`${id}-serialNumber`} autoComplete="off" value={String(entry.values.serialNumber ?? '')} aria-invalid={Boolean(problem.serialNumber)} onChange={(event) => change(entry.key, 'serialNumber', event.target.value)} />, 'col-span-2 sm:col-span-1')}
                <div className="col-span-2 flex justify-end sm:col-span-1 sm:w-[8.25rem]">
                  <Button type="button" variant="ghost" className="px-2" aria-expanded={open} onClick={() => setLines(lines.map((other) => (other.key === entry.key ? { ...other, open: !open } : other)))}>Details{demanded && <span className="text-rose-600">&nbsp;*</span>}<ChevronDown className={cn('ml-1 h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden="true" /></Button>
                  <Button type="button" variant="ghost" size="icon" className="w-9" aria-label={`Remove item ${index + 1}`} disabled={lines.length === 1} onClick={() => setLines(lines.filter((other) => other.key !== entry.key))}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
                </div>
              </div>
              {open && <div className="mt-3 space-y-6 rounded-md border bg-muted/30 p-3">
                <FormFields fields={rest} values={entry.values} errors={problem} hotelId={hotelId} onChange={(key, value) => change(entry.key, key, value)} />
                {custom.length > 0 && <FormFields fields={custom} values={(entry.values.custom as FormValues) ?? {}} errors={Object.fromEntries(Object.entries(problem).filter(([key]) => key.startsWith('custom.')).map(([key, message]) => [key.slice(7), message]))} hotelId={hotelId} onChange={(key, value) => { change(entry.key, 'custom', { ...(entry.values.custom as FormValues), [key]: value }); clear(`lines.${sent.indexOf(entry.key)}.custom.${key}`); }} />}
              </div>}
            </section>
          );
        })}
      </div>
      <Button type="button" variant="outline" size="sm" className="self-start" disabled={lines.length >= MOST} onClick={() => setLines([...lines, line()])}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add another item</Button>
    </FormDialog>
  );
}
