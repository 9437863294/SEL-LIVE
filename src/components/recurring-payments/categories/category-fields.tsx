'use client';

/** The extra fields of a category: the builder in its editor, and how they will look on a form. */

import { useId } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { DYNAMIC_FIELD_TYPES, cleanOptions, moveField, type DynamicField, type DynamicFieldType } from './category-model';

export function CategoryFieldBuilder({ fields, onChange }: { fields: DynamicField[]; onChange: (fields: DynamicField[]) => void }) {
  const id = useId();
  const update = (fieldId: string, patch: Partial<DynamicField>) => onChange(fields.map((field) => (field.id === fieldId ? { ...field, ...patch } : field)));
  return (
    <div className="space-y-3">
      {fields.map((field, index) => {
        const name = field.label.trim() || `field ${index + 1}`;
        return (
          <fieldset key={field.id} className="min-w-0 rounded-lg border p-3">
            <legend className="sr-only">{name}</legend>
            <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[minmax(0,1fr)_11rem_auto_auto]">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-${field.id}-label`}>Label</Label>
                <Input id={`${id}-${field.id}-label`} value={field.label} onChange={(event) => update(field.id, { label: event.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-${field.id}-type`}>Type</Label>
                <Select value={field.type} onValueChange={(value) => update(field.id, { type: value as DynamicFieldType })}>
                  <SelectTrigger id={`${id}-${field.id}-type`}><SelectValue /></SelectTrigger>
                  <SelectContent>{DYNAMIC_FIELD_TYPES.map((type) => <SelectItem key={type} value={type}>{type}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <label className="flex h-10 items-center gap-2 text-sm">
                <Checkbox checked={field.required} onCheckedChange={(checked) => update(field.id, { required: checked === true })} />
                Required
              </label>
              <div className="flex gap-1">
                <Button type="button" size="icon" variant="ghost" disabled={index === 0} onClick={() => onChange(moveField(fields, field.id, -1))} aria-label={`Move ${name} up`} title="Move up"><ArrowUp className="h-4 w-4" aria-hidden="true" /></Button>
                <Button type="button" size="icon" variant="ghost" disabled={index === fields.length - 1} onClick={() => onChange(moveField(fields, field.id, 1))} aria-label={`Move ${name} down`} title="Move down"><ArrowDown className="h-4 w-4" aria-hidden="true" /></Button>
                <Button type="button" size="icon" variant="ghost" onClick={() => onChange(fields.filter((item) => item.id !== field.id))} aria-label={`Remove ${name}`} title="Remove"><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
              </div>
            </div>
            {field.type === 'Dropdown' && (
              <div className="mt-3 space-y-1.5">
                <Label htmlFor={`${id}-${field.id}-options`}>Choices, one on each line</Label>
                <Textarea id={`${id}-${field.id}-options`} rows={3} value={(field.options ?? []).join('\n')} onChange={(event) => update(field.id, { options: event.target.value.split('\n') })} />
              </div>
            )}
          </fieldset>
        );
      })}
      {!fields.length && <p className="rounded-lg border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">No extra fields.</p>}
      <Button type="button" variant="outline" size="sm" onClick={() => onChange([...fields, { id: crypto.randomUUID(), label: '', type: 'Text', required: false }])}>
        <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
        Add field
      </Button>
    </div>
  );
}

const INPUT_TYPE: Partial<Record<DynamicFieldType, string>> = { Number: 'number', Currency: 'number', Date: 'date', 'File upload': 'file' };
const PICKER_TEXT: Partial<Record<DynamicFieldType, string>> = { 'User selector': 'Choose a person', 'Vendor selector': 'Choose a vendor' };

/** The fields as a form would show them. Nothing typed here is kept. */
export function CategoryFieldPreview({ fields }: { fields: DynamicField[] }) {
  const id = useId();
  const labelled = fields.filter((field) => field.label.trim());
  if (!labelled.length) return null;
  return (
    <div className="rounded-lg bg-muted p-3">
      <p className="mb-2.5 text-sm font-medium">Preview</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {labelled.map((field) => {
          const controlId = `${id}-${field.id}`;
          const mark = field.required ? <span className="text-destructive"> *</span> : null;
          if (field.type === 'Checkbox') {
            return (
              <label key={field.id} className="flex items-center gap-2 self-end pb-2 text-sm font-medium">
                <Checkbox />
                <span>{field.label}{mark}</span>
              </label>
            );
          }
          const picker = PICKER_TEXT[field.type];
          return (
            <div key={field.id} className="min-w-0 space-y-1.5">
              <Label htmlFor={controlId}>{field.label}{mark}</Label>
              {field.type === 'Dropdown' || picker ? (
                <Select disabled={Boolean(picker)}>
                  <SelectTrigger id={controlId}><SelectValue placeholder={picker ?? 'Choose'} /></SelectTrigger>
                  <SelectContent>{cleanOptions(field.options).map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}</SelectContent>
                </Select>
              ) : (
                <Input id={controlId} type={INPUT_TYPE[field.type] ?? 'text'} />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
