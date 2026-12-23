'use client';

/** Settings: a hub, and one area at a time by `?area=`. Each area saves only its own part. */

import { useId, useState, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowUp, BellRing, CheckCheck, ClipboardList, Hash, ListTree, Mail, Pencil, Plus, Recycle, Settings2, Timer, Trash2, UserCog, BedDouble, type LucideIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { FormDialog } from '@/components/shared/form-dialog';
import { InfoTip } from '@/components/shared/info-tip';
import { ModuleTile, ModuleTileGrid, moduleTileGradient } from '@/components/shared/module-tile';
import { HOTEL_ACTION_KEYS, HOTEL_ACTIONS, type HotelAction } from '@/lib/hotel/access';
import { FORM_KEYS, FORMS, type FieldDef, type FieldOverride, type FormKey } from '@/lib/hotel/forms';
import { codeFormatError, formatCode, type ApprovalRule, type AssignmentRule, type HotelSettings } from '@/lib/hotel/settings';
import { APPROVAL_KINDS, APPROVAL_LABEL, HOTEL_ROLES, PRIORITIES, type ApprovalKind, type ApprovalLevel, type HotelRole } from '@/lib/hotel/types';
import { hotelSend, newId, useHotelQuery } from './api';
import { moment, money, MultiPicker, Panel, Picker, Tick, useForm, useOptions } from './kit';
import { HOME, MiniTable, Page } from './page';
import { useHotel } from './provider';
import { Register } from './register';
import { CategoriesArea, RoomTypesArea } from './settings-masters';

export const SETTINGS = `${HOME}/settings`;
const AREAS: Record<string, { title: string; description: string; icon: LucideIcon; area: () => ReactNode }> = {
  codes: { title: 'Asset codes', description: 'How a new asset is numbered', icon: Hash, area: () => <CodesArea /> },
  categories: { title: 'Asset categories', description: 'Subcategories, tracking, own fields, useful life', icon: ListTree, area: () => <CategoriesArea /> },
  'room-types': { title: 'Room types', description: 'The standard equipment of each type of room', icon: BedDouble, area: () => <RoomTypesArea /> },
  forms: { title: 'Forms', description: 'Which fields are shown, required, and their names', icon: ClipboardList, area: () => <FormsArea /> },
  roles: { title: 'Hotel roles', description: 'What each role on a hotel’s team may do', icon: UserCog, area: () => <RolesArea /> },
  approvals: { title: 'Approvals', description: 'What needs approval, from what amount, and by whom', icon: CheckCheck, area: () => <ApprovalsArea /> },
  repairs: { title: 'Repair targets', description: 'Response times, escalation and automatic assignment', icon: Timer, area: () => <RepairsArea /> },
  alerts: { title: 'Alerts and summaries', description: 'Expiry reminders, daily, weekly and monthly summaries', icon: BellRing, area: () => <AlertsArea /> },
  replacement: { title: 'Replacement and depreciation', description: 'When to suggest replacing, stock and asset ageing', icon: Recycle, area: () => <ReplacementArea /> },
  log: { title: 'Notifications sent', description: 'The last 30 days, with anything that did not arrive', icon: Mail, area: () => <LogArea /> },
};

export function SettingsScreen() {
  const wanted = useSearchParams()?.get('area') ?? '';
  if (Object.hasOwn(AREAS, wanted)) return <div key={wanted}>{AREAS[wanted].area()}</div>;
  return (
    <Page title="Settings" icon={Settings2}>
      <ModuleTileGrid>{Object.entries(AREAS).map(([key, area], index) => <ModuleTile key={key} item={{ title: area.title, description: area.description, icon: area.icon, href: `${SETTINGS}?area=${key}`, gradient: moduleTileGradient(index) }} />)}</ModuleTileGrid>
    </Page>
  );
}

/* ── shared pieces ── */

export function AreaPage({ area, actions, children }: { area: string; actions?: ReactNode; children: ReactNode }) {
  return <Page title={AREAS[area].title} icon={AREAS[area].icon} back={SETTINGS} path={[{ label: 'Settings', href: SETTINGS }]} actions={actions}>{children}</Page>;
}

/** A draft of some of the settings, saved together. */
function usePart<K extends keyof HotelSettings>(...keys: K[]) {
  const hotel = useHotel();
  const pick = (from: HotelSettings) => Object.fromEntries(keys.map((key) => [key, from[key]])) as Pick<HotelSettings, K>;
  const [draft, setDraft] = useState(() => pick(hotel.settings));
  const { submit, busy, errors } = useForm({});
  const dirty = JSON.stringify(draft) !== JSON.stringify(pick(hotel.settings));
  const save = async () => {
    const result = await submit(() => hotelSend<{ settings: HotelSettings }>('POST', 'settings', { settings: draft }), 'Settings saved');
    if (result) { setDraft(pick(result.settings)); await hotel.reload(); }
  };
  const canEdit = hotel.can('settings.edit', null);
  return { draft, errors, canEdit, set: (patch: Partial<Pick<HotelSettings, K>>) => setDraft((old) => ({ ...old, ...patch })), button: canEdit && <Button onClick={() => void save()} disabled={!dirty || busy}>{busy ? 'Saving…' : 'Save'}</Button> };
}
const Body = ({ canEdit, children }: { canEdit: boolean; children: ReactNode }) => <fieldset disabled={!canEdit} className="min-w-0 space-y-4">{children}</fieldset>;

function Field({ label, help, error, children }: { label: string; help?: string; error?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className="min-w-0 space-y-1.5"><div className="flex items-center gap-1.5"><Label htmlFor={id}>{label}</Label>{help && <InfoTip>{help}</InfoTip>}</div>{children(id)}{error && <p role="alert" className="text-xs text-rose-600">{error}</p>}</div>;
}
function Toggle({ label, help, checked, onChange }: { label: string; help?: string; checked: boolean; onChange: (value: boolean) => void }) {
  const id = useId();
  return <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2"><div className="flex items-center gap-1.5"><Label htmlFor={id}>{label}</Label>{help && <InfoTip>{help}</InfoTip>}</div><Switch id={id} checked={checked} onCheckedChange={onChange} /></div>;
}
/** Keeps what is being typed, so a number can be cleared and typed again; left blank it goes back. */
export function NumberBox({ value, onChange, min = 0, max, id, label, className }: { value: number; onChange: (value: number) => void; min?: number; max?: number; id?: string; label?: string; className?: string }) {
  const [text, setText] = useState<string | null>(null);
  return <Input id={id} aria-label={label} className={className} type="number" step="any" inputMode="decimal" min={min} max={max} value={text ?? String(value)} onChange={(event) => { setText(event.target.value); const next = Number(event.target.value); if (event.target.value !== '' && Number.isFinite(next) && next >= min && (max === undefined || next <= max)) onChange(next); }} onBlur={() => setText(null)} />;
}
function Choice<T extends string>({ value, options, onChange, id, label, disabled }: { value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void; id?: string; label?: string; disabled?: boolean }) {
  return <Select value={value} onValueChange={(next) => onChange(next as T)} disabled={disabled}><SelectTrigger id={id} aria-label={label} className="text-left"><SelectValue /></SelectTrigger><SelectContent>{options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent></Select>;
}

/* ── codes ── */

function CodesArea() {
  const hotel = useHotel();
  const { draft, set, button, canEdit, errors } = usePart('assetCodeFormat');
  const format = draft.assetCodeFormat.trim().toUpperCase();
  const problem = codeFormatError(format);
  return (
    <AreaPage area="codes" actions={button}>
      <Body canEdit={canEdit}>
        <Panel className="max-w-xl">
          <Field label="Code format" help="{HOTEL} is the hotel code, {CAT} the category code, {YYYY} or {YY} the year of registration, {SEQ:5} the running number in five digits. Codes already given do not change." error={problem ?? errors.assetCodeFormat}>{(id) => <Input id={id} value={draft.assetCodeFormat} maxLength={60} onChange={(event) => set({ assetCodeFormat: event.target.value })} />}</Field>
          {!problem && <p className="mt-3 text-sm">Next asset would look like <span className="font-medium">{formatCode(format, { hotel: hotel.hotels[0]?.code ?? 'HTL01', category: 'AC', date: hotel.today, sequence: 1 })}</span></p>}
        </Panel>
      </Body>
    </AreaPage>
  );
}

/* ── forms ── */

function FormsArea() {
  const { draft, set, button, canEdit } = usePart('fields');
  const [form, setForm] = useState<FormKey>('asset');
  const own = draft.fields[form] ?? {};
  const change = (field: FieldDef, patch: FieldOverride) => {
    // Only what differs from the built-in form is kept.
    const next = Object.fromEntries(Object.entries({ ...own[field.key], ...patch }).filter(([key, value]) => value !== '' && value !== undefined && value !== (key === 'show' ? true : key === 'required' ? Boolean(field.required) : (field as unknown as Record<string, unknown>)[key]))) as FieldOverride;
    const rest = Object.fromEntries(Object.entries(own).filter(([key]) => key !== field.key));
    set({ fields: { ...draft.fields, [form]: Object.keys(next).length ? { ...rest, [field.key]: next } : rest } });
  };
  return (
    <AreaPage area="forms" actions={button}>
      <div className="space-y-4">
        <div className="max-w-xs"><Field label="Form" help="A field the record cannot work without stays shown and required; it can still be renamed.">{(id) => <Choice id={id} value={form} onChange={setForm} options={FORM_KEYS.map((key) => ({ value: key, label: FORMS[key].title }))} />}</Field></div>
        <Body canEdit={canEdit}>
          <ul className="divide-y rounded-lg border bg-card">
            {(FORMS[form].fields as readonly FieldDef[]).map((field) => {
              const rule = own[field.key] ?? {};
              const shown = field.locked || rule.show !== false;
              return (
                <li key={`${form}-${field.key}`} className="grid grid-cols-2 items-center gap-3 px-3 py-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1.6fr)_auto_auto]">
                  <Input aria-label={`Name of ${field.label}`} className="col-span-2 lg:col-span-1" placeholder={field.label} maxLength={80} value={rule.label ?? field.label} onChange={(event) => change(field, { label: event.target.value })} />
                  <Input aria-label={`Help for ${field.label}`} className="col-span-2 lg:col-span-1" placeholder="Help shown behind the (i)" maxLength={300} value={rule.help ?? field.help ?? ''} onChange={(event) => change(field, { help: event.target.value })} />
                  <label className="flex items-center gap-2 text-sm"><Switch checked={shown} disabled={field.locked} onCheckedChange={(show) => change(field, { show })} />Shown</label>
                  {field.type === 'bool' ? <span /> : <label className="flex items-center gap-2 text-sm"><Switch checked={shown && (field.locked || (rule.required ?? Boolean(field.required)))} disabled={field.locked || !shown} onCheckedChange={(required) => change(field, { required })} />Required</label>}
                </li>
              );
            })}
          </ul>
        </Body>
      </div>
    </AreaPage>
  );
}

/* ── roles ── */

const RESOURCES = [...new Set(HOTEL_ACTION_KEYS.map((key) => HOTEL_ACTIONS[key][0]))];
function RolesArea() {
  const { draft, set, button, canEdit } = usePart('roleActions');
  const [role, setRole] = useState<HotelRole>('Hotel General Manager');
  const held = draft.roleActions[role];
  const put = (keys: HotelAction[], on: boolean) => set({ roleActions: { ...draft.roleActions, [role]: on ? [...new Set([...held, ...keys])] : held.filter((key) => !keys.includes(key)) } });
  return (
    <AreaPage area="roles" actions={button}>
      <div className="space-y-4">
        <div className="max-w-xs"><Field label="Role" help="A person has these rights only at the hotels whose team they are on (Properties › a hotel › Team). Rights given in Access Management are added to them.">{(id) => <Choice id={id} value={role} onChange={setRole} options={HOTEL_ROLES.map((entry) => ({ value: entry, label: entry }))} />}</Field></div>
        <Body canEdit={canEdit}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {RESOURCES.map((resource) => {
              const keys = HOTEL_ACTION_KEYS.filter((key) => HOTEL_ACTIONS[key][0] === resource);
              const all = keys.every((key) => held.includes(key));
              return <Panel key={resource} title={resource} action={<Button type="button" size="sm" variant="ghost" onClick={() => put(keys, !all)}>{all ? 'None' : 'All'}</Button>}><div className="space-y-2.5">{keys.map((key) => <Tick key={key} checked={held.includes(key)} onChange={(on) => put([key], on)} label={HOTEL_ACTIONS[key][2]} />)}</div></Panel>;
            })}
          </div>
        </Body>
      </div>
    </AreaPage>
  );
}

/* ── approvals ── */

const MODES = [{ value: 'off', label: 'No approval' }, { value: 'rules', label: 'Only when a rule matches' }, { value: 'always', label: 'Always' }] as const;
const KIND_HELP: Partial<Record<ApprovalKind, string>> = { disposal: 'Giving an asset up always takes a second person, whatever is chosen here.', verification: 'With no approval, a verification that found differences still needs a second person.' };
function ApprovalsArea() {
  const hotel = useHotel();
  const { draft, set, button, canEdit } = usePart('approvals', 'approvalRules', 'allowSelfApproval');
  const [editing, setEditing] = useState<ApprovalRule | null>(null);
  const rules = draft.approvalRules;
  const scope = (rule: ApprovalRule) => [rule.hotelIds.map(hotel.hotelName).filter(Boolean).join(', ') || 'All hotels', rule.categoryIds.map(hotel.categoryName).filter(Boolean).join(', ')].filter(Boolean).join(' · ');
  return (
    <AreaPage area="approvals" actions={button}>
      <Body canEdit={canEdit}>
        <Panel title="What needs approval">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{APPROVAL_KINDS.map((kind) => <Field key={kind} label={APPROVAL_LABEL[kind]} help={KIND_HELP[kind]}>{(id) => <Choice id={id} disabled={!canEdit} value={draft.approvals[kind]} options={MODES} onChange={(mode) => set({ approvals: { ...draft.approvals, [kind]: mode } })} />}</Field>)}</div>
          <div className="mt-4 max-w-md"><Toggle label="People may approve their own requests" checked={draft.allowSelfApproval} onChange={(allowSelfApproval) => set({ allowSelfApproval })} /></div>
        </Panel>
        <Panel title={<span className="inline-flex items-center gap-1.5">Rules<InfoTip>The most specific rule is used: one naming the hotel, then one naming the category, then the highest amount reached. With no matching rule, anyone holding the Approve right at the hotel decides.</InfoTip></span>} action={<Button type="button" size="sm" variant="outline" onClick={() => setEditing({ id: newId(), kind: 'repair', minAmount: 0, hotelIds: [], categoryIds: [], levels: [{ name: 'Level 1', userIds: [], roles: [] }] })}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />Add rule</Button>}>
          <MiniTable rows={rules} keyOf={(rule) => rule.id} empty="No rules." columns={[
            { header: 'Request', cell: (rule) => APPROVAL_LABEL[rule.kind] }, { header: 'From', right: true, cell: (rule) => money(rule.minAmount) }, { header: 'Applies to', cell: scope }, { header: 'Levels', cell: (rule) => rule.levels.map((level) => level.name).join(' → ') },
            { header: 'Change', cell: (rule) => <span className="flex"><Button type="button" size="icon" variant="ghost" aria-label="Edit this rule" onClick={() => setEditing(rule)}><Pencil className="h-4 w-4" aria-hidden="true" /></Button><Button type="button" size="icon" variant="ghost" aria-label="Remove this rule" onClick={() => set({ approvalRules: rules.filter((entry) => entry.id !== rule.id) })}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button></span> },
          ]} />
        </Panel>
      </Body>
      {editing && <RuleDialog rule={editing} onClose={() => setEditing(null)} onSave={(rule) => { set({ approvalRules: rules.some((entry) => entry.id === rule.id) ? rules.map((entry) => (entry.id === rule.id ? rule : entry)) : [...rules, rule] }); setEditing(null); }} />}
    </AreaPage>
  );
}

function RuleDialog({ rule, onClose, onSave }: { rule: ApprovalRule; onClose: () => void; onSave: (rule: ApprovalRule) => void }) {
  const [draft, setDraft] = useState(rule);
  const options = useOptions(null);
  const level = (index: number, patch: Partial<ApprovalLevel>) => setDraft({ ...draft, levels: draft.levels.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)) });
  const incomplete = !draft.levels.length || draft.levels.some((entry) => !entry.name.trim() || (!entry.userIds.length && !entry.roles.length));
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title="Approval rule" size="lg" sheet submitLabel="Keep rule" submitDisabled={incomplete} onSubmit={() => onSave(draft)}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Request">{(id) => <Choice id={id} value={draft.kind} options={APPROVAL_KINDS.map((kind) => ({ value: kind, label: APPROVAL_LABEL[kind] }))} onChange={(kind) => setDraft({ ...draft, kind })} />}</Field>
        <Field label="From amount (₹)">{(id) => <NumberBox id={id} value={draft.minAmount} onChange={(minAmount) => setDraft({ ...draft, minAmount })} />}</Field>
        <Field label="Hotels" help="None chosen: every hotel.">{(id) => <MultiPicker id={id} placeholder="All hotels" value={draft.hotelIds} options={options.hotels} onChange={(hotelIds) => setDraft({ ...draft, hotelIds })} />}</Field>
        <Field label="Asset categories" help="None chosen: every category.">{(id) => <MultiPicker id={id} placeholder="All categories" value={draft.categoryIds} options={options.categories} onChange={(categoryIds) => setDraft({ ...draft, categoryIds })} />}</Field>
      </div>
      {draft.levels.map((entry, index) => (
        <div key={index} className="space-y-3 rounded-md border p-3">
          <div className="flex items-end gap-2"><div className="min-w-0 flex-1"><Field label={`Level ${index + 1}`}>{(id) => <Input id={id} value={entry.name} maxLength={60} onChange={(event) => level(index, { name: event.target.value })} />}</Field></div>{draft.levels.length > 1 && <Button type="button" size="icon" variant="ghost" aria-label={`Remove level ${index + 1}`} onClick={() => setDraft({ ...draft, levels: draft.levels.filter((_, at) => at !== index) })}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>}</div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Hotel roles" help="Whoever holds the role at the hotel the request belongs to.">{(id) => <MultiPicker id={id} value={entry.roles} options={HOTEL_ROLES.map((role) => ({ value: role, label: role }))} onChange={(roles) => level(index, { roles: roles as HotelRole[] })} />}</Field>
            <Field label="People">{(id) => <MultiPicker id={id} value={entry.userIds} options={options.users} onChange={(userIds) => level(index, { userIds })} />}</Field>
          </div>
        </div>
      ))}
      <Button type="button" size="sm" variant="outline" onClick={() => setDraft({ ...draft, levels: [...draft.levels, { name: `Level ${draft.levels.length + 1}`, userIds: [], roles: [] }] })}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />Add level</Button>
    </FormDialog>
  );
}

/* ── repairs ── */

const TIERS = ['Supervisors and the technician', 'General manager', 'Senior management'];
function RepairsArea() {
  const hotel = useHotel();
  const options = useOptions(null);
  const { draft, set, button, canEdit } = usePart('sla', 'escalationHours', 'escalationUserIds', 'assignmentRules', 'reopenDays');
  const [editing, setEditing] = useState<AssignmentRule | null>(null);
  const rules = draft.assignmentRules;
  return (
    <AreaPage area="repairs" actions={button}>
      <Body canEdit={canEdit}>
        <Panel title="Targets by priority, in hours">
          <MiniTable rows={PRIORITIES} keyOf={(priority) => priority} columns={[{ header: 'Priority', cell: (priority) => priority }, { header: 'Attend within', cell: (priority) => <NumberBox className="w-28" label={`${priority}: attend within, hours`} value={draft.sla[priority].responseHours} max={8760} onChange={(responseHours) => set({ sla: { ...draft.sla, [priority]: { ...draft.sla[priority], responseHours } } })} /> }, { header: 'Repair within', cell: (priority) => <NumberBox className="w-28" label={`${priority}: repair within, hours`} min={0.25} max={8760} value={draft.sla[priority].resolutionHours} onChange={(resolutionHours) => set({ sla: { ...draft.sla, [priority]: { ...draft.sla[priority], resolutionHours } } })} /> }]} />
        </Panel>
        <Panel title="When a repair passes its target">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">{draft.escalationHours.map((hours, index) => <Field key={index} label={`${TIERS[index]}, hours late`}>{(id) => <NumberBox id={id} value={hours} onChange={(value) => set({ escalationHours: draft.escalationHours.map((entry, at) => (at === index ? value : entry)) })} />}</Field>)}</div>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Senior management" help="With nobody chosen, the Group Hotel Managers and Directors on the hotel’s team are told.">{(id) => <MultiPicker id={id} value={draft.escalationUserIds} options={options.users} onChange={(escalationUserIds) => set({ escalationUserIds })} />}</Field>
            <Field label="A closed repair can be reopened for, days">{(id) => <NumberBox id={id} max={3650} value={draft.reopenDays} onChange={(reopenDays) => set({ reopenDays })} />}</Field>
          </div>
        </Panel>
        <Panel title={<span className="inline-flex items-center gap-1.5">Automatic assignment<InfoTip>The first rule that fits a new complaint gives it to that technician. Without one, it waits to be assigned.</InfoTip></span>} action={<Button type="button" size="sm" variant="outline" onClick={() => setEditing({ id: newId(), hotelIds: [], categoryIds: [], complaintCategories: [], technicianId: '' })}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />Add rule</Button>}>
          <MiniTable rows={rules} keyOf={(rule) => rule.id} empty="No rules." columns={[
            { header: 'Hotels', cell: (rule) => rule.hotelIds.map(hotel.hotelName).filter(Boolean).join(', ') || 'All' }, { header: 'Asset categories', cell: (rule) => rule.categoryIds.map(hotel.categoryName).filter(Boolean).join(', ') || 'All' }, { header: 'Complaint', cell: (rule) => rule.complaintCategories.join(', ') || 'Any' }, { header: 'Technician', cell: (rule) => hotel.userName(rule.technicianId) || 'No longer a user' },
            { header: 'Change', cell: (rule, index) => <span className="flex"><Button type="button" size="icon" variant="ghost" aria-label="Move up" disabled={index === 0} onClick={() => { const next = [...rules]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; set({ assignmentRules: next }); }}><ArrowUp className="h-4 w-4" aria-hidden="true" /></Button><Button type="button" size="icon" variant="ghost" aria-label="Edit this rule" onClick={() => setEditing(rule)}><Pencil className="h-4 w-4" aria-hidden="true" /></Button><Button type="button" size="icon" variant="ghost" aria-label="Remove this rule" onClick={() => set({ assignmentRules: rules.filter((entry) => entry.id !== rule.id) })}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button></span> },
          ]} />
        </Panel>
      </Body>
      {editing && <AssignDialog rule={editing} onClose={() => setEditing(null)} onSave={(rule) => { set({ assignmentRules: rules.some((entry) => entry.id === rule.id) ? rules.map((entry) => (entry.id === rule.id ? rule : entry)) : [...rules, rule] }); setEditing(null); }} />}
    </AreaPage>
  );
}
function AssignDialog({ rule, onClose, onSave }: { rule: AssignmentRule; onClose: () => void; onSave: (rule: AssignmentRule) => void }) {
  const [draft, setDraft] = useState(rule);
  const options = useOptions(null);
  const complaints = (FORMS.repair.fields as readonly FieldDef[]).find((field) => field.key === 'complaintCategory')?.options ?? [];
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title="Assignment rule" sheet submitLabel="Keep rule" submitDisabled={!draft.technicianId} onSubmit={() => onSave(draft)}>
      <Field label="Hotels">{(id) => <MultiPicker id={id} placeholder="All hotels" value={draft.hotelIds} options={options.hotels} onChange={(hotelIds) => setDraft({ ...draft, hotelIds })} />}</Field>
      <Field label="Asset categories">{(id) => <MultiPicker id={id} placeholder="All categories" value={draft.categoryIds} options={options.categories} onChange={(categoryIds) => setDraft({ ...draft, categoryIds })} />}</Field>
      <Field label="Complaint">{(id) => <MultiPicker id={id} placeholder="Any complaint" value={draft.complaintCategories} options={complaints.map((entry) => ({ value: entry, label: entry }))} onChange={(complaintCategories) => setDraft({ ...draft, complaintCategories })} />}</Field>
      <Field label="Technician">{(id) => <Picker id={id} clearable={false} value={draft.technicianId || null} options={options.users} onChange={(technicianId) => setDraft({ ...draft, technicianId: technicianId ?? '' })} />}</Field>
    </FormDialog>
  );
}

/* ── alerts ── */

function AlertsArea() {
  const options = useOptions(null);
  const { draft, set, button, canEdit } = usePart('expiryAlertDays', 'notifications', 'autoPurchaseRequisitions', 'autoCompleteTransfers', 'deadStockDays');
  const [days, setDays] = useState(draft.expiryAlertDays.join(', '));
  const send = (patch: Partial<HotelSettings['notifications']>) => set({ notifications: { ...draft.notifications, ...patch } });
  return (
    <AreaPage area="alerts" actions={button}>
      <Body canEdit={canEdit}>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Panel title="Reminders"><div className="space-y-4">
            <Field label="Warranty and AMC reminders, days before" help="Separate the days with commas.">{(id) => <Input id={id} value={days} onChange={(event) => { setDays(event.target.value); set({ expiryAlertDays: [...new Set(event.target.value.split(/[^\d]+/).filter(Boolean).map(Number))].sort((a, b) => b - a) }); }} />}</Field>
            <Field label="Stock counts as dead after, days without movement">{(id) => <NumberBox id={id} min={1} max={3650} value={draft.deadStockDays} onChange={(deadStockDays) => set({ deadStockDays })} />}</Field>
            <Toggle label="Email urgent alerts as well" help="Critical complaints, and repairs late enough to reach the general manager. Everything else arrives inside SEL Live." checked={draft.notifications.emailCritical} onChange={(emailCritical) => send({ emailCritical })} />
          </div></Panel>
          <Panel title="Summaries to each hotel’s managers"><div className="space-y-4">
            <Toggle label="Every day" help="Inside SEL Live only. The weekly and monthly ones are emailed too." checked={draft.notifications.dailySummary} onChange={(dailySummary) => send({ dailySummary })} />
            <Toggle label="Every week" checked={draft.notifications.weeklyReport} onChange={(weeklyReport) => send({ weeklyReport })} />
            <Toggle label="Every month" checked={draft.notifications.monthlyReport} onChange={(monthlyReport) => send({ monthlyReport })} />
            <Field label="Also send the all-hotels summary to">{(id) => <MultiPicker id={id} value={draft.notifications.reportUserIds} options={options.users} onChange={(reportUserIds) => send({ reportUserIds })} />}</Field>
          </div></Panel>
          <Panel title="Automatic steps"><div className="space-y-4">
            <Toggle label="Raise a purchase requisition when stock runs low" help="One requisition for each item at its reorder level, unless one is already open." checked={draft.autoPurchaseRequisitions} onChange={(autoPurchaseRequisitions) => set({ autoPurchaseRequisitions })} />
            <Toggle label="Complete a transfer when everything arrives as sent" help="Off: somebody confirms each transfer after it is received." checked={draft.autoCompleteTransfers} onChange={(autoCompleteTransfers) => set({ autoCompleteTransfers })} />
          </div></Panel>
        </div>
      </Body>
    </AreaPage>
  );
}

/* ── replacement and depreciation ── */

function ReplacementArea() {
  const { draft, set, button, canEdit } = usePart('replacement', 'depreciation');
  const { replacement, depreciation } = draft;
  const rule = (patch: Partial<HotelSettings['replacement']>) => set({ replacement: { ...replacement, ...patch } });
  const value = (patch: Partial<HotelSettings['depreciation']>) => set({ depreciation: { ...depreciation, ...patch } });
  return (
    <AreaPage area="replacement" actions={button}>
      <Body canEdit={canEdit}>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Panel title={<span className="inline-flex items-center gap-1.5">Suggest replacing an asset<InfoTip>Reaching any one of the first three over its life marks the asset as worth replacing. Nothing is disposed of automatically.</InfoTip></span>}><div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Repairs">{(id) => <NumberBox id={id} min={1} value={replacement.repairs} onChange={(repairs) => rule({ repairs })} />}</Field>
            <Field label="Repair cost, % of its price">{(id) => <NumberBox id={id} min={1} value={replacement.costPercent} onChange={(costPercent) => rule({ costPercent })} />}</Field>
            <Field label="Hours out of use">{(id) => <NumberBox id={id} min={1} value={replacement.downtimeHours} onChange={(downtimeHours) => rule({ downtimeHours })} />}</Field>
            <Field label="A breakdown is a repeat within, days">{(id) => <NumberBox id={id} min={1} value={replacement.repeatDays} onChange={(repeatDays) => rule({ repeatDays })} />}</Field>
          </div></Panel>
          <Panel title="Depreciation"><div className="space-y-4">
            <Toggle label="Work out book values" help="Shown on assets and in reports for information. Nothing is posted to accounts." checked={depreciation.enabled} onChange={(enabled) => value({ enabled })} />
            {depreciation.enabled && <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Method">{(id) => <Choice id={id} disabled={!canEdit} value={depreciation.method} options={[{ value: 'straight_line', label: 'Straight line' }, { value: 'written_down', label: 'Written-down value' }]} onChange={(method) => value({ method })} />}</Field>
              <Field label="Useful life, years" help="Used where the category gives none.">{(id) => <NumberBox id={id} min={1} max={100} value={depreciation.defaultLifeYears} onChange={(defaultLifeYears) => value({ defaultLifeYears })} />}</Field>
              <Field label="Salvage value, % of price">{(id) => <NumberBox id={id} max={100} value={depreciation.defaultSalvagePercent} onChange={(defaultSalvagePercent) => value({ defaultSalvagePercent })} />}</Field>
            </div>}
          </div></Panel>
        </div>
      </Body>
    </AreaPage>
  );
}

/* ── what was sent ── */

interface LogRow { id: string; at: string; title: string; body: string; hotelId: string | null; people: number; reached: number; emailed: number; error: string | null }
function LogArea() {
  const hotel = useHotel();
  const { data, error, loading, reload } = useHotelQuery<{ rows: LogRow[] }>('notifications');
  const [open, setOpen] = useState<LogRow | null>(null);
  return (
    <AreaPage area="log">
      <Register<LogRow>
        page="notifications" rows={data?.rows ?? null} loading={loading} error={error} retry={reload} empty="Nothing was sent in the last 30 days." exportName="Notifications sent" onOpen={setOpen}
        search={(row) => `${row.title} ${row.body} ${hotel.hotelName(row.hotelId)}`}
        filters={[{ key: 'delivery', label: 'Delivery', options: [{ value: 'failed', label: 'With a problem' }], test: (row) => Boolean(row.error) || row.reached < row.people }]}
        columns={[{ key: 'title', header: 'Notification', value: (row) => row.title, cell: (row) => <span className="block max-w-md truncate">{row.title}</span> }, { key: 'at', header: 'Sent', value: (row) => row.at, cell: (row) => moment(row.at) }, { key: 'hotel', header: 'Hotel', value: (row) => hotel.hotelName(row.hotelId) }, { key: 'people', header: 'People', type: 'number', value: (row) => row.people }, { key: 'reached', header: 'Reached', type: 'number', value: (row) => row.reached }, { key: 'emailed', header: 'Emailed', type: 'number', value: (row) => row.emailed }, { key: 'error', header: 'Problem', value: (row) => row.error, cell: (row) => (row.error ? <span className="block max-w-xs truncate text-rose-600">{row.error}</span> : '—') }]}
      />
      {open && <FormDialog open onOpenChange={() => setOpen(null)} title={open.title}><p className="whitespace-pre-wrap break-words text-sm">{open.body}</p>{open.error && <p role="alert" className="break-words text-sm text-rose-600">{open.error}</p>}</FormDialog>}
    </AreaPage>
  );
}
