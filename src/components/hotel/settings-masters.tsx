'use client';

/** Settings › Asset categories and Room types: the lists the register is built on. */

import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { StatusBadge } from '@/components/shared/status-badge';
import type { FieldDef } from '@/lib/hotel/forms';
import { TRACKING_LABEL, TRACKING_MODES, type AssetCategory, type CustomField, type RoomType, type TemplateLine, type TrackingMode } from '@/lib/hotel/types';
import { hotelSend } from './api';
import { FormFields, Picker, Tick, useForm, useOptions } from './kit';
import { useHotel } from './provider';
import { Register } from './register';
import { AreaPage } from './settings';

const ActiveBadge = ({ active }: { active: boolean }) => <StatusBadge tone={active ? 'success' : 'neutral'}>{active ? 'Active' : 'Off'}</StatusBadge>;
const activeFilter = { key: 'active', label: 'State', options: [{ value: '1', label: 'Active' }, { value: '0', label: 'Off' }], test: (row: { active: boolean }, value: string) => row.active === (value === '1') };

/* ── categories ── */

export function CategoriesArea() {
  const hotel = useHotel();
  const [open, setOpen] = useState<AssetCategory | 'new' | null>(null);
  return (
    <AreaPage area="categories" actions={hotel.can('settings.edit', null) && <Button onClick={() => setOpen('new')}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add category</Button>}>
      <Register<AssetCategory>
        page="categories" rows={hotel.categories} loading={false} error={null} empty="No categories." exportName="Asset categories" onOpen={setOpen}
        search={(row) => `${row.name} ${row.code} ${row.subcategories.join(' ')}`} filters={[{ key: 'tracking', label: 'Tracking', options: TRACKING_MODES.map((mode) => ({ value: mode, label: TRACKING_LABEL[mode] })), test: (row, value) => row.tracking === value }, activeFilter]}
        columns={[
          { key: 'name', header: 'Category', value: (row) => row.name, cell: (row) => <button type="button" className="font-medium text-primary hover:underline" onClick={() => setOpen(row)}>{row.name}</button> }, { key: 'code', header: 'Code', value: (row) => row.code }, { key: 'tracking', header: 'Tracking', value: (row) => TRACKING_LABEL[row.tracking] },
          { key: 'subcategories', header: 'Subcategories', type: 'number', value: (row) => row.subcategories.length }, { key: 'fields', header: 'Own fields', type: 'number', value: (row) => row.customFields.length }, { key: 'life', header: 'Useful life, years', type: 'number', value: (row) => row.usefulLifeYears },
          { key: 'active', header: 'State', mobile: 'aside', value: (row) => (row.active ? 'Active' : 'Off'), cell: (row) => <ActiveBadge active={row.active} /> },
        ]}
      />
      {open && <CategoryDialog category={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </AreaPage>
  );
}

const TYPES: { value: CustomField['type']; label: string }[] = [{ value: 'text', label: 'Text' }, { value: 'textarea', label: 'Long text' }, { value: 'number', label: 'Number' }, { value: 'date', label: 'Date' }, { value: 'select', label: 'List of choices' }, { value: 'bool', label: 'Yes or no' }];
function CategoryDialog({ category, onClose }: { category: AssetCategory | null; onClose: () => void }) {
  const hotel = useHotel();
  const { values, errors, set, busy, submit } = useForm(category ? { ...category } : { active: true, subcategories: [], serviceTypes: [] });
  const [tracking, setTracking] = useState<TrackingMode>(category?.tracking ?? 'individual');
  // Choices are typed one to a line and split when saved, so a new line can be started.
  const [own, setOwn] = useState(() => (category?.customFields ?? []).map((field) => ({ ...field, choices: (field.options ?? []).join('\n') })));
  const canEdit = hotel.can('settings.edit', null);
  const change = (index: number, patch: Partial<(typeof own)[number]>) => setOwn(own.map((field, at) => (at === index ? { ...field, ...patch } : field)));
  const fields: FieldDef[] = [
    { key: 'name', label: 'Category', type: 'text', required: true }, { key: 'code', label: 'Code', type: 'text', required: true, max: 6, help: 'Two to six letters or digits; part of every asset code. Codes already given do not change.' },
    { key: 'subcategories', label: 'Subcategories', type: 'tags', help: 'One to a line.' }, { key: 'serviceTypes', label: 'Services and repairs', type: 'tags', help: 'One to a line, such as Gas refill. Each keeps its own history on the asset.' },
    { key: 'usefulLifeYears', label: 'Useful life, years', type: 'number', min: 1 }, { key: 'salvagePercent', label: 'Salvage value, % of price', type: 'number', min: 0, max: 100 }, { key: 'active', label: 'Active', type: 'bool' },
  ];
  const save = async () => {
    const result = await submit((clientRequestId) => hotelSend(category ? 'PATCH' : 'POST', category ? `categories/${category.id}` : 'categories', { ...Object.fromEntries(fields.map((field) => [field.key, values[field.key]])), tracking, customFields: own.filter((field) => field.label.trim()).map(({ choices, ...field }) => ({ ...field, options: choices.split('\n') })), clientRequestId }), 'Category saved');
    if (result) { await hotel.reload(); onClose(); }
  };
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={category ? category.name : 'Add category'} size="xl" sheet submitting={busy} onSubmit={canEdit ? save : undefined}>
      <fieldset disabled={!canEdit} className="min-w-0 space-y-5">
        <FormFields fields={fields} values={values} errors={errors} onChange={set} hotelId={null} />
        <div className="space-y-1.5"><div className="flex items-center gap-1.5"><Label htmlFor="category-tracking">Tracking</Label><InfoTip>Decides whether each piece is registered on its own or many share one record. It cannot change once assets are registered.</InfoTip></div><Select value={tracking} onValueChange={(value) => setTracking(value as TrackingMode)} disabled={!canEdit}><SelectTrigger id="category-tracking" className="text-left"><SelectValue /></SelectTrigger><SelectContent>{TRACKING_MODES.map((mode) => <SelectItem key={mode} value={mode}>{TRACKING_LABEL[mode]}</SelectItem>)}</SelectContent></Select>{errors.tracking && <p role="alert" className="text-xs text-rose-600">{errors.tracking}</p>}</div>
        <div className="space-y-2">
          <p className="flex items-center gap-1.5 text-sm font-medium">Own fields <InfoTip>Asked for on every asset of this category. Removing a field hides it; values already entered stay with their assets.</InfoTip></p>
          {own.map((field, index) => (
            <div key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,1fr)_11rem_auto_auto]">
              <Input aria-label="Field name" value={field.label} maxLength={80} onChange={(event) => change(index, { label: event.target.value })} />
              <Button type="button" size="icon" variant="ghost" className="sm:order-last" aria-label={`Remove ${field.label || 'this field'}`} onClick={() => setOwn(own.filter((_, at) => at !== index))}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
              <Select value={field.type} onValueChange={(type) => change(index, { type: type as CustomField['type'] })} disabled={!canEdit}><SelectTrigger aria-label="Kind of field" className="text-left"><SelectValue /></SelectTrigger><SelectContent>{TYPES.map((type) => <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>)}</SelectContent></Select>
              <Tick checked={field.required === true} onChange={(required) => change(index, { required })} label="Required" />
              {field.type === 'select' && <textarea aria-label="Choices, one to a line" placeholder="One choice to a line" rows={3} className="col-span-2 rounded-md border border-input bg-background px-3 py-2 text-sm sm:col-span-4" value={field.choices} onChange={(event) => change(index, { choices: event.target.value })} />}
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" onClick={() => setOwn([...own, { key: '', label: '', type: 'text', required: false, choices: '' }])}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />Add field</Button>
        </div>
      </fieldset>
    </FormDialog>
  );
}

/* ── room types ── */

export function RoomTypesArea() {
  const hotel = useHotel();
  const [open, setOpen] = useState<RoomType | 'new' | null>(null);
  return (
    <AreaPage area="room-types" actions={hotel.can('settings.edit', null) && <Button onClick={() => setOpen('new')}><Plus className="mr-2 h-4 w-4" aria-hidden="true" />Add room type</Button>}>
      <Register<RoomType>
        page="room-types" rows={hotel.roomTypes} loading={false} error={null} empty="No room types yet. Add one with its standard equipment, and every room of that type is compared with it." exportName="Room types" onOpen={setOpen}
        search={(row) => `${row.name} ${row.description ?? ''}`} filters={[activeFilter]}
        columns={[
          { key: 'name', header: 'Room type', value: (row) => row.name, cell: (row) => <button type="button" className="font-medium text-primary hover:underline" onClick={() => setOpen(row)}>{row.name}</button> }, { key: 'description', header: 'Description', value: (row) => row.description },
          { key: 'items', header: 'Standard items', type: 'number', value: (row) => row.template.reduce((sum, line) => sum + line.quantity, 0) }, { key: 'rooms', header: 'Rooms', type: 'number', value: (row) => hotel.locations.filter((place) => place.roomTypeId === row.id && place.active).length },
          { key: 'active', header: 'State', mobile: 'aside', value: (row) => (row.active ? 'Active' : 'Off'), cell: (row) => <ActiveBadge active={row.active} /> },
        ]}
      />
      {open && <RoomTypeDialog type={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </AreaPage>
  );
}

function RoomTypeDialog({ type, onClose }: { type: RoomType | null; onClose: () => void }) {
  const hotel = useHotel();
  const { values, errors, set, busy, submit } = useForm(type ? { ...type } : { active: true });
  const [lines, setLines] = useState<(Omit<TemplateLine, 'quantity' | 'categoryId'> & { categoryId: string | null; quantity: string })[]>(() => (type?.template ?? []).map((line) => ({ ...line, quantity: String(line.quantity) })));
  const { categories } = useOptions(null);
  const canEdit = hotel.can('settings.edit', null);
  const change = (index: number, patch: Partial<(typeof lines)[number]>) => setLines(lines.map((line, at) => (at === index ? { ...line, ...patch } : line)));
  const save = async () => {
    const result = await submit((clientRequestId) => hotelSend(type ? 'PATCH' : 'POST', type ? `room-types/${type.id}` : 'room-types', { name: values.name, description: values.description, active: values.active, template: lines.map((line) => ({ ...line, quantity: Number(line.quantity) })), clientRequestId }), 'Room type saved');
    if (result) { await hotel.reload(); onClose(); }
  };
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={type ? type.name : 'Add room type'} size="xl" sheet submitting={busy} submitDisabled={lines.some((line) => !line.categoryId)} onSubmit={canEdit ? save : undefined}>
      <fieldset disabled={!canEdit} className="min-w-0 space-y-5">
        <FormFields fields={[{ key: 'name', label: 'Room type', type: 'text', required: true }, { key: 'active', label: 'Active', type: 'bool' }, { key: 'description', label: 'Description', type: 'textarea', wide: true }]} values={values} errors={errors} onChange={set} hotelId={null} />
        <div className="space-y-2">
          <p className="text-sm font-medium">Standard equipment of the room</p>
          {lines.map((line, index) => (
            <div key={index} className="grid grid-cols-2 items-center gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_5.5rem_auto]">
              <div className="col-span-2 min-w-0 sm:col-span-1"><Picker value={line.categoryId} clearable={false} placeholder="Category" options={categories} onChange={(categoryId) => change(index, { categoryId, subcategory: null })} /></div>
              <div className="min-w-0"><Input aria-label="Subcategory" placeholder="Subcategory" list={`template-${index}`} value={line.subcategory ?? ''} onChange={(event) => change(index, { subcategory: event.target.value })} /><datalist id={`template-${index}`}>{hotel.categories.find((category) => category.id === line.categoryId)?.subcategories.map((entry) => <option key={entry} value={entry} />)}</datalist></div>
              <Input aria-label="Name shown" placeholder="Name shown" value={line.label ?? ''} onChange={(event) => change(index, { label: event.target.value })} />
              <Input aria-label="Quantity" type="number" min={1} step={1} value={line.quantity} onChange={(event) => change(index, { quantity: event.target.value })} />
              <Button type="button" size="icon" variant="ghost" aria-label="Remove this item" onClick={() => setLines(lines.filter((_, at) => at !== index))}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" onClick={() => setLines([...lines, { categoryId: null, subcategory: null, label: '', quantity: '1' }])}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />Add item</Button>
        </div>
      </fieldset>
    </FormDialog>
  );
}
