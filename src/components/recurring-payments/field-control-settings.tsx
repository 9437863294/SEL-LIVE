'use client';

/** Settings › Field control: which fields each form shows and asks for, and the order each list opens in. */

import { useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { ArrowDownAZ, Lock, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useAuth } from '@/components/auth/AuthProvider';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useActivityLogger } from '@/hooks/useActivityLogger';
import { useAuthorization } from '@/hooks/useAuthorization';
import { useToast } from '@/hooks/use-toast';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { diffFields } from '@/lib/activity-logger';
import { db } from '@/lib/firebase';
import { resolveListSort, sortDirectionLabel, type SortDirection } from '@/lib/list-sort';
import { RP_COLLECTIONS } from '@/lib/recurring-payments';
import { RP_FORM_KEYS, RP_FORM_REGISTRY, type RPFieldDef, type RPFormKey } from '@/lib/recurring-payments-field-registry';
import {
  RP_LIST_KEYS,
  RP_LIST_REGISTRY,
  sortControlDocId,
  type RPListKey,
  type RPSortControlDoc,
} from '@/lib/recurring-payments-sort-registry';
import { RpSettingsPage, SaveActions, UnsavedBadge } from './settings/settings-frame';
import { fieldOverrides } from './settings/field-overrides';
import { fieldControlDocId, type RPFieldControlDoc, type RPFieldSetting } from './use-field-control';

const defaultOf = (field: RPFieldDef): RPFieldSetting => ({ visible: true, required: field.defaultRequired, label: field.defaultLabel });

/** What the form will use for a field: its default, with the stored changes over it. A locked field takes only a label. */
function settingOf(field: RPFieldDef, stored: Partial<RPFieldSetting> | undefined): RPFieldSetting {
  const base = defaultOf(field);
  if (field.locked) return { ...base, label: stored?.label ?? base.label };
  return { visible: stored?.visible ?? base.visible, required: stored?.required ?? base.required, label: stored?.label ?? base.label };
}

export default function RecurringFieldControlSettings() {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { log } = useActivityLogger(ACTIVITY_MODULES.RECURRING_PAYMENTS);
  const { toast } = useToast();
  const organizationId = user?.organizationId || 'default';
  // The Firestore rules grant writes to the field-control documents on exactly this permission.
  const canEdit = can('Manage Field Control', 'Recurring Payments.Settings');
  const [activeForm, setActiveForm] = useState<RPFormKey>('master');
  /** Only what differs from a form's own defaults is held and stored, so a default changed later still applies. */
  const [savedFields, setSavedFields] = useState<RPFieldControlDoc>({});
  const [editedFields, setEditedFields] = useState<RPFieldControlDoc | null>(null);
  /**
   * Opening sort order per list, in its own document beside the field map — edited here because this
   * is where an administrator already decides how the module's screens behave, but stored apart so
   * neither save can overwrite the other's shape.
   */
  const [savedSort, setSavedSort] = useState<RPSortControlDoc>({});
  const [editedSort, setEditedSort] = useState<RPSortControlDoc | null>(null);
  const [fieldsRead, setFieldsRead] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [sortRead, setSortRead] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [saving, setSaving] = useState(false);

  useEffect(
    () =>
      onSnapshot(
        doc(db, RP_COLLECTIONS.settings, fieldControlDocId(organizationId)),
        (snapshot) => {
          setSavedFields(fieldOverrides((snapshot.data() || {}) as RPFieldControlDoc));
          setFieldsRead('ready');
        },
        () => setFieldsRead('failed'),
      ),
    [organizationId],
  );

  useEffect(
    () =>
      onSnapshot(
        doc(db, RP_COLLECTIONS.settings, sortControlDocId(organizationId)),
        (snapshot) => {
          // Only the per-list entries; the audit stamp fields aren't sort settings.
          const data = (snapshot.data() || {}) as Record<string, unknown>;
          const next: RPSortControlDoc = {};
          for (const key of RP_LIST_KEYS) if (data[key]) next[key] = data[key] as RPSortControlDoc[RPListKey];
          setSavedSort(next);
          setSortRead('ready');
        },
        () => setSortRead('failed'),
      ),
    [organizationId],
  );

  const fields = editedFields ?? savedFields;
  const sort = editedSort ?? savedSort;
  const cleaned = useMemo(() => fieldOverrides(fields), [fields]);
  const fieldsDirty = editedFields !== null && JSON.stringify(cleaned) !== JSON.stringify(savedFields);
  const sortDirty = editedSort !== null && JSON.stringify(editedSort) !== JSON.stringify(savedSort);
  const dirty = fieldsDirty || sortDirty;
  const failed = fieldsRead === 'failed' || sortRead === 'failed';

  const updateField = (field: RPFieldDef, patch: Partial<RPFieldSetting>) =>
    setEditedFields({ ...fields, [activeForm]: { ...fields[activeForm], [field.key]: { ...settingOf(field, fields[activeForm]?.[field.key]), ...patch } } });
  const resetForm = () => setEditedFields({ ...fields, [activeForm]: {} });
  const setSort = (listKey: RPListKey, patch: { field?: string; direction?: SortDirection }) =>
    setEditedSort({ ...sort, [listKey]: { ...resolveListSort(RP_LIST_REGISTRY, listKey, sort), ...patch } });
  /** Clearing the entry, rather than writing the default, keeps the document free of noise. */
  const resetSort = (listKey: RPListKey) => {
    const next = { ...sort };
    delete next[listKey];
    setEditedSort(next);
  };
  const undo = () => {
    setEditedFields(null);
    setEditedSort(null);
  };

  async function save() {
    if (!canEdit || failed) return;
    setSaving(true);
    try {
      const stamp = { updatedAt: serverTimestamp(), updatedBy: user?.id || '', updatedByName: user?.name || '' };
      // Both documents together, so one Save button means what it says.
      await Promise.all([
        setDoc(doc(db, RP_COLLECTIONS.settings, fieldControlDocId(organizationId)), { ...cleaned, ...stamp }),
        setDoc(doc(db, RP_COLLECTIONS.settings, sortControlDocId(organizationId)), { ...sort, ...stamp }),
      ]);
      void log('Update Recurring Payments Field Control', {
        lists: Object.keys(sort).length,
        changes: { ...diffFields(inWords(savedFields), inWords(cleaned, savedFields)), ...diffFields(sortInWords(savedSort), sortInWords(sort)) },
      });
      undo();
      toast({ title: 'Field control saved' });
    } catch (error) {
      toast({ title: 'Field control could not be saved', description: error instanceof Error ? error.message : undefined, variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  }

  const formDef = RP_FORM_REGISTRY[activeForm];
  const changedIn = (formKey: RPFormKey) => Object.keys(cleaned[formKey] ?? {}).length;

  return (
    <RpSettingsPage
      title="Field control"
      icon={SlidersHorizontal}
      loading={fieldsRead === 'loading' || sortRead === 'loading'}
      failed={failed}
      readOnly={!canEdit && 'You can view these settings. Changing them needs Manage Field Control on Recurring Payments › Settings.'}
      badge={<UnsavedBadge show={dirty} />}
      actions={canEdit ? <SaveActions dirty={dirty} saving={saving} disabled={failed} onSave={() => void save()} onReset={undo} /> : undefined}
    >
      <TableCard
        icon={SlidersHorizontal}
        title={formDef.title}
        count={formDef.fields.length}
        noun="field"
        descriptionAs="info"
        description={
          <>
            <p>{formDef.description}</p>
            <p className="mt-1.5">A locked field is one the form cannot work without: only its name can change. Clear a name to go back to the standard one. Changes apply to everybody in the organisation.</p>
          </>
        }
        scroll="natural"
        actions={
          <>
            <Select value={activeForm} onValueChange={(value) => setActiveForm(value as RPFormKey)}>
              <SelectTrigger className="w-full sm:w-64" aria-label="Form"><SelectValue /></SelectTrigger>
              <SelectContent>
                {RP_FORM_KEYS.map((key) => (
                  <SelectItem value={key} key={key}>
                    {RP_FORM_REGISTRY[key].title}{changedIn(key) ? ` (${changedIn(key)} changed)` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {canEdit && (
              <Button variant="outline" onClick={resetForm} disabled={!changedIn(activeForm)}>
                <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" /> Standard form
              </Button>
            )}
          </>
        }
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Field</TableHead>
              <TableHead className="min-w-[14rem]">Name on the form</TableHead>
              <TableHead className="text-center">Shown</TableHead>
              <TableHead className="text-center">Must be filled</TableHead>
              <TableHead>Note</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {formDef.fields.map((field) => {
              const setting = settingOf(field, fields[activeForm]?.[field.key]);
              const isChanged = Boolean(cleaned[activeForm]?.[field.key]);
              return (
                <TableRow key={field.key}>
                  <TableCell className="font-medium" title={field.key}>{field.defaultLabel}</TableCell>
                  <TableCell>
                    <Input
                      value={setting.label}
                      placeholder={field.defaultLabel}
                      disabled={!canEdit}
                      aria-label={`${field.defaultLabel}: name on the form`}
                      onChange={(event) => updateField(field, { label: event.target.value })}
                    />
                  </TableCell>
                  <TableCell className="text-center">
                    <Switch
                      checked={setting.visible}
                      disabled={!canEdit || field.locked}
                      aria-label={`${field.defaultLabel}: shown`}
                      onCheckedChange={(visible) => updateField(field, { visible })}
                    />
                  </TableCell>
                  <TableCell className="text-center">
                    {/* A hidden field is never asked for, so there is nothing to switch. */}
                    <Switch
                      checked={setting.visible && setting.required}
                      disabled={!canEdit || field.locked || !setting.visible}
                      aria-label={`${field.defaultLabel}: must be filled`}
                      onCheckedChange={(required) => updateField(field, { required })}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {field.locked && <span className="inline-flex items-center gap-1"><Lock className="h-3 w-3" aria-hidden="true" /> Locked</span>}
                      {field.conditional && <span>Asked only where the payment mode needs it</span>}
                      {isChanged && <StatusBadge tone="info">Changed</StatusBadge>}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableCard>

      <TableCard
        icon={ArrowDownAZ}
        title="Order of the lists"
        descriptionAs="info"
        description="The order each list opens in, for everybody in the organisation. Anyone can still sort a list differently for themselves."
        scroll="natural"
      >
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>List</TableHead>
              <TableHead className="min-w-[13rem]">Sorted by</TableHead>
              <TableHead className="min-w-[12rem]">Order</TableHead>
              <TableHead><span className="sr-only">Reset</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {RP_LIST_KEYS.map((listKey) => {
              const list = RP_LIST_REGISTRY[listKey];
              const current = resolveListSort(RP_LIST_REGISTRY, listKey, sort);
              const type = list.fields.find((field) => field.key === current.field)?.type ?? 'text';
              return (
                <TableRow key={listKey}>
                  <TableCell className="font-medium" title={list.description}>{list.title}</TableCell>
                  <TableCell>
                    <Select value={current.field} disabled={!canEdit} onValueChange={(value) => setSort(listKey, { field: value })}>
                      <SelectTrigger aria-label={`${list.title}: sorted by`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {list.fields.map((field) => <SelectItem key={field.key} value={field.key}>{field.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <Select value={current.direction} disabled={!canEdit} onValueChange={(value) => setSort(listKey, { direction: value as SortDirection })}>
                      <SelectTrigger aria-label={`${list.title}: order`}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="asc">{sortDirectionLabel(type, 'asc')}</SelectItem>
                        <SelectItem value="desc">{sortDirectionLabel(type, 'desc')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="text-right">
                    {canEdit && sort[listKey] !== undefined && (
                      <Button variant="ghost" size="sm" onClick={() => resetSort(listKey)} aria-label={`${list.title}: back to the standard order`}>
                        <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> Standard
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableCard>
    </RpSettingsPage>
  );
}

/**
 * The stored changes as one readable value per field, so the audit log can say what changed. With
 * `alongside`, a field that is back to its default is named too.
 */
function inWords(stored: RPFieldControlDoc, alongside: RPFieldControlDoc = {}): Record<string, string> {
  const words: Record<string, string> = {};
  for (const formKey of RP_FORM_KEYS) {
    for (const field of RP_FORM_REGISTRY[formKey].fields) {
      if (!stored[formKey]?.[field.key] && !alongside[formKey]?.[field.key]) continue;
      const setting = settingOf(field, stored[formKey]?.[field.key]);
      words[`${RP_FORM_REGISTRY[formKey].title}: ${field.defaultLabel}`] = `“${setting.label}”, ${!setting.visible ? 'hidden' : setting.required ? 'must be filled' : 'optional'}`;
    }
  }
  return words;
}

const sortInWords = (stored: RPSortControlDoc): Record<string, string> =>
  Object.fromEntries(
    RP_LIST_KEYS.map((key) => {
      const current = resolveListSort(RP_LIST_REGISTRY, key, stored);
      return [`${RP_LIST_REGISTRY[key].title}: order`, `${current.field}, ${current.direction}`];
    }),
  );
