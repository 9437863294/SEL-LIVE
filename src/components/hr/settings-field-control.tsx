'use client';

import { useState } from 'react';
import { Loader2, RotateCcw, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { InfoTip } from '@/components/shared/info-tip';
import { cn } from '@/lib/utils';
import {
  hrFieldChanged,
  resolveHrField,
  type HrFieldDef,
  type HrFieldOverride,
  type HrFieldOverrides,
  type HrFormDef,
} from '@/lib/hr-field-control';
import { HR_FORMS } from '@/lib/hr-fields';
import { HrSection } from './hr-ui';

/**
 * Settings › Form fields: every HR form, every field — shown or hidden, required or optional, its
 * label and its (i) help.
 *
 * Edits stay in the draft until Save, which writes the `fields` map whole (only real changes are
 * kept; see `compactHrFieldOverrides`), so resetting a field really removes HR's override.
 */
export function HrFieldControlSettings({
  overrides,
  onChange,
  canEdit,
  saving,
  onSave,
}: {
  overrides: HrFieldOverrides;
  onChange: (overrides: HrFieldOverrides) => void;
  canEdit: boolean;
  saving: boolean;
  onSave: () => void;
}) {
  const forms = HR_FORMS.filter(form => form.fields.length > 0);
  const [formKey, setFormKey] = useState(forms[0]?.key || '');
  const form = forms.find(entry => entry.key === formKey) || forms[0];

  const changedCount = (target: HrFormDef) =>
    target.fields.filter(def => hrFieldChanged(def, overrides[target.key]?.[def.key])).length;

  const setField = (def: HrFieldDef, patch: HrFieldOverride) => {
    if (!form) return;
    const current = overrides[form.key]?.[def.key] || {};
    onChange({ ...overrides, [form.key]: { ...(overrides[form.key] || {}), [def.key]: { ...current, ...patch } } });
  };

  const resetField = (def: HrFieldDef) => {
    if (!form) return;
    const next = { ...(overrides[form.key] || {}) };
    delete next[def.key];
    onChange({ ...overrides, [form.key]: next });
  };

  const resetForm = () => {
    if (!form) return;
    const next = { ...overrides };
    delete next[form.key];
    onChange(next);
  };

  /** The form's fields under their group headings, in form order. */
  const groups: Array<{ name: string; fields: HrFieldDef[] }> = [];
  for (const def of form?.fields || []) {
    const name = def.group || '';
    const last = groups[groups.length - 1];
    if (last && last.name === name) last.fields.push(def);
    else groups.push({ name, fields: [def] });
  }

  if (!form) {
    return (
      <HrSection title="Form fields">
        <p className="text-sm text-muted-foreground">No forms are set up for field control yet.</p>
      </HrSection>
    );
  }

  const formChanged = changedCount(form);

  return (
    <HrSection
      title="Form fields"
      tip="Choose a form, then decide for each field whether it is shown, whether it must be filled in, what it is called and what its (i) says. A hidden field is never required. A locked field is one the module cannot work without: it can be renamed and given help, nothing else."
      actions={
        canEdit ? (
          <Button size="sm" onClick={onSave} disabled={saving} className="gap-1.5">
            {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
          </Button>
        ) : null
      }
    >
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 sm:max-w-md">
          <Select value={form.key} onValueChange={setFormKey}>
            <SelectTrigger className="text-left [&>span]:truncate" aria-label="Form">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-80">
              {forms.map(entry => {
                const count = changedCount(entry);
                return (
                  <SelectItem key={entry.key} value={entry.key} textValue={entry.title}>
                    {entry.title}
                    <span className="text-muted-foreground"> · {entry.where}</span>
                    {count > 0 && <span className="text-indigo-700"> · {count} changed</span>}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>
        {canEdit && formChanged > 0 && (
          <Button size="sm" variant="outline" className="gap-1.5" onClick={resetForm}>
            <RotateCcw className="h-3.5 w-3.5" /> Reset this form
          </Button>
        )}
      </div>

      <p className="mb-3 text-xs text-muted-foreground">
        {form.where} · {form.fields.length} fields{formChanged > 0 ? ` · ${formChanged} changed` : ''}
      </p>

      {/* Column titles, from sm up; on a phone each field is a stacked card. */}
      <div className="hidden grid-cols-[minmax(0,1.1fr)_minmax(0,1.2fr)_4.5rem_4.5rem_minmax(0,1.4fr)_2rem] gap-2 px-3 pb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground lg:grid">
        <span>Field</span>
        <span>Label</span>
        <span className="text-center">Shown</span>
        <span className="text-center">Required</span>
        <span>Help (i)</span>
        <span />
      </div>

      <div className="space-y-3">
        {groups.map(group => (
          <div key={group.name || 'fields'} className="space-y-1.5">
            {group.name && <p className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{group.name}</p>}
            {group.fields.map(def => (
              <FieldRow
                key={def.key}
                def={def}
                override={overrides[form.key]?.[def.key]}
                canEdit={canEdit}
                onChange={patch => setField(def, patch)}
                onReset={() => resetField(def)}
              />
            ))}
          </div>
        ))}
      </div>
    </HrSection>
  );
}

function FieldRow({
  def,
  override,
  canEdit,
  onChange,
  onReset,
}: {
  def: HrFieldDef;
  override: HrFieldOverride | undefined;
  canEdit: boolean;
  onChange: (patch: HrFieldOverride) => void;
  onReset: () => void;
}) {
  const setting = resolveHrField(def, override, def.key);
  const changed = hrFieldChanged(def, override);
  const requiredFixed = def.locked || def.noRequired || !setting.visible;

  return (
    <div
      className={cn(
        'grid grid-cols-1 items-center gap-2 rounded-lg border bg-white px-3 py-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.2fr)_4.5rem_4.5rem_minmax(0,1.4fr)_2rem]',
        changed ? 'border-indigo-200' : 'border-slate-200',
        !setting.visible && 'bg-slate-50',
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5 sm:col-span-2 lg:col-span-1">
        <span className={cn('truncate text-sm font-medium', setting.visible ? 'text-slate-800' : 'text-slate-400 line-through')}>{def.label}</span>
        {def.locked && <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">Locked</span>}
        {changed && <span className="shrink-0 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-indigo-700">Changed</span>}
        {def.note ? <InfoTip label={`About “${def.label}”`}>{def.note}</InfoTip> : null}
      </div>

      <Input
        aria-label={`Label for ${def.label}`}
        className="h-8 text-sm"
        disabled={!canEdit}
        value={override?.label || ''}
        placeholder={def.label}
        onChange={event => onChange({ label: event.target.value })}
      />

      <div className="flex items-center gap-2 lg:justify-center">
        <Switch
          checked={setting.visible}
          disabled={!canEdit || def.locked}
          aria-label={`Show ${def.label}`}
          onCheckedChange={value => onChange({ visible: value })}
        />
        <span className="text-xs text-slate-600 lg:hidden">Shown</span>
      </div>

      <div className="flex items-center gap-2 lg:justify-center">
        <Switch
          checked={setting.required}
          disabled={!canEdit || requiredFixed}
          aria-label={`Require ${def.label}`}
          onCheckedChange={value => onChange({ required: value })}
        />
        <span className="text-xs text-slate-600 lg:hidden">Required</span>
      </div>

      <Input
        aria-label={`Help for ${def.label}`}
        className="h-8 text-sm sm:col-span-2 lg:col-span-1"
        disabled={!canEdit}
        value={override?.help || ''}
        placeholder="Optional help text"
        onChange={event => onChange({ help: event.target.value })}
      />

      <div className="flex justify-end">
        {canEdit && changed && (
          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Reset ${def.label}`} onClick={onReset}>
            <RotateCcw className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
}
