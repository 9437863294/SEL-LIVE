'use client';

/** One purchase order's setup: details, minimum wages and rules, the checklist, and who is deployed. */

import { useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, CalendarDays, FileStack, ListChecks, Loader2, Pencil, Plus, Save, Trash2, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { useBackNavigation } from '@/hooks/use-back-navigation';
import { addMonths } from '@/lib/compliance/dates';
import { profileSchema, rulesSchema, wageRateSchema } from '@/lib/compliance/schemas';
import { SKILL_LABEL, SKILLS, type ComplianceOrder, type HistoryEntry, type PayRules, type ProfileItem, type Skill, type WageRate } from '@/lib/compliance/types';
import { HrDialogSection, HrThemedDialog } from '../hr-dialog-kit';
import { HrHeroBanner } from '../hr-hero';
import { HrAccessDenied, HrDataList, HrEmptyState, HrLoader, HrSection, Money, type HrListColumn } from '../hr-ui';
import { apiSend, useLoad, type Bootstrap, type DeploymentRow, type OrderDetail } from './api';
import { packHref } from './dashboard';
import { DeployDialog, DeploymentDialog } from './deployment-dialogs';
import { BANNER_INK, ChoiceField, COMPLIANCE_EYEBROW, dateTime, day, DialogActions, LoadError, NumberField, PageFields, problemsOf, TextField, thisMonth, toNumber, useAction } from './kit';
import { detailsOf, draftOf, OrderFields, orderProblems, type OrderDraft } from './order-form';

export default function ComplianceOrderSetup({ orderId }: { orderId: string }) {
  const back = useBackNavigation('/hr/compliance/orders', { fallbackLabel: 'Back to purchase orders' });
  const boot = useLoad<Bootstrap>('bootstrap');
  const { data, error, reload } = useLoad<OrderDetail>(orderId ? `orders/${orderId}` : null);

  if (error || boot.error) {
    return (
      <div>
        <HrHeroBanner eyebrow={COMPLIANCE_EYEBROW} title="Purchase order" back={back} className={BANNER_INK} />
        <LoadError message={error ?? boot.error ?? ''} onRetry={() => { void reload(); void boot.reload(); }} />
      </div>
    );
  }
  if (!data || !boot.data) return <HrLoader label="Loading the purchase order…" />;
  if (!boot.data.rights.setup) return <HrAccessDenied what="this purchase order's setup" />;
  const { order, deployments, history } = data;
  const { today } = boot.data;
  const now = deployments.filter((entry) => entry.from <= today && (!entry.to || entry.to >= today));

  return (
    <div>
      <HrHeroBanner
        eyebrow={COMPLIANCE_EYEBROW} title={order.shortName} subtitle={order.title} back={back}
        actions={<Button asChild variant="outline" className="gap-2 bg-white"><Link href={packHref(order.id, addMonths(thisMonth(), -1))}><CalendarDays className="h-4 w-4" /> Monthly pack</Link></Button>}
        stats={[
          { label: 'Deployed now', value: now.length, icon: Users, tone: 'blue' },
          { label: 'Labour', value: now.filter((entry) => entry.group === 'labour').length, icon: Users, tone: 'amber' },
          { label: 'Checklist items', value: order.profile.filter((item) => item.enabled).length, icon: ListChecks, tone: 'purple' },
          { label: 'Due day', value: order.submissionDueDay, icon: CalendarDays, tone: 'green', hint: 'of the next month' },
        ]}
        className={BANNER_INK}
      >
        <StatusBadge tone={order.status === 'active' ? 'success' : 'neutral'}>{order.status === 'active' ? 'Active' : 'Closed'}</StatusBadge>
      </HrHeroBanner>
      <Tabs defaultValue="people">
        <TabsList className="mb-3 w-full justify-start overflow-x-auto">
          <TabsTrigger value="people">People{deployments.length > 0 && <Badge variant="neutral" className="ml-1.5 tabular-nums">{deployments.length}</Badge>}</TabsTrigger>
          <TabsTrigger value="wages">Wages and rules</TabsTrigger>
          <TabsTrigger value="checklist">Checklist</TabsTrigger>
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="people"><People order={order} deployments={deployments} rights={boot.data.rights} onChange={reload} /></TabsContent>
        {/* These three stay mounted, so moving between tabs keeps what is typed; each starts again only when its own part is saved. */}
        <TabsContent value="wages" forceMount className="space-y-4 data-[state=inactive]:hidden"><WageRates order={order} onSaved={reload} /><Rules key={JSON.stringify(order.rules)} order={order} onSaved={reload} /></TabsContent>
        <TabsContent value="checklist" forceMount className="data-[state=inactive]:hidden"><Checklist key={JSON.stringify(order.profile)} order={order} onSaved={reload} /></TabsContent>
        <TabsContent value="details" forceMount className="data-[state=inactive]:hidden"><Details key={JSON.stringify(draftOf(order))} order={order} boot={boot.data} onSaved={reload} /></TabsContent>
        <TabsContent value="history"><History entries={history} empty="Changes to this purchase order's setup appear here." /></TabsContent>
      </Tabs>
    </div>
  );
}

function SaveButton({ busy, disabled, onClick }: { busy: boolean; disabled: boolean; onClick: () => void }) {
  return <Button size="sm" className="gap-1.5" disabled={busy || disabled} onClick={onClick}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save</Button>;
}
const saveOrder = (id: string, part: Partial<ComplianceOrder>) => apiSend('PATCH', `orders/${id}`, part);

function Details({ order, boot, onSaved }: { order: ComplianceOrder; boot: Bootstrap; onSaved: () => void }) {
  const { busy, run, fields } = useAction();
  const [draft, setDraft] = useState<OrderDraft>(() => draftOf(order));
  const problems = orderProblems(draft);
  const changed = JSON.stringify(draft) !== JSON.stringify(draftOf(order));
  return (
    <HrSection title="Details" actions={<SaveButton busy={busy !== null} disabled={!changed || Object.keys(problems).length > 0} onClick={async () => { if (await run('save', () => saveOrder(order.id, detailsOf(draft)), 'Details saved')) onSaved(); }} />}>
      {/* The tinted section cards are the dialogs' own and stay light, as the banner does. */}
      <div className="keep-light"><OrderFields draft={draft} set={(change) => setDraft((now) => ({ ...now, ...change }))} problems={{ ...problems, ...fields }} principals={boot.principals} /></div>
    </HrSection>
  );
}

/* ── minimum wages ── */

function WageRates({ order, onSaved }: { order: ComplianceOrder; onSaved: () => void }) {
  const { busy, run } = useAction();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<WageRate | null>(null);
  const rates = [...order.wageRates].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom)).map((rate) => ({ ...rate, id: rate.effectiveFrom }));
  const columns: Array<HrListColumn<(typeof rates)[number]>> = [
    { header: 'Effective from', mobile: 'title', cell: (row) => <span className="font-medium text-slate-800">{day(row.effectiveFrom)}</span> },
    ...SKILLS.map((skill): HrListColumn<(typeof rates)[number]> => ({ header: SKILL_LABEL[skill], align: 'right', cell: (row) => <Money value={row.rates[skill]} exact /> })),
    { header: 'Actions', mobile: 'footer', cell: (row) => <Button size="sm" variant="outline" className="gap-1.5 text-rose-700" onClick={() => setRemoving(row)}><Trash2 className="h-3.5 w-3.5" /> Remove</Button> },
  ];
  return (
    <>
      <TableCard title="Minimum wages per day" count={rates.length} description="A month uses the rates in force on its first day, so add new rates rather than changing old ones: past months then keep the rates that applied." descriptionAs="info" actions={<Button size="sm" className="gap-2" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add rates</Button>}>
        <div className="p-3 sm:p-0"><HrDataList frameless rows={rates} columns={columns} empty={<HrEmptyState title="No rates yet" description="Add the per-day minimum wage of each skill category from its notification." />} /></div>
      </TableCard>
      {adding && <RateDialog order={order} last={rates[0]?.rates} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); onSaved(); }} />}
      <ConfirmDialog
        open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)} destructive loading={busy !== null} title="Remove these rates?" confirmLabel="Remove"
        description={`Months that used the rates from ${day(removing?.effectiveFrom)} will use the earlier ones. Submitted months do not change.`}
        onConfirm={async () => { if (await run('remove', () => saveOrder(order.id, { wageRates: order.wageRates.filter((rate) => rate.effectiveFrom !== removing!.effectiveFrom) }), 'Rates removed')) onSaved(); }}
      />
    </>
  );
}

function RateDialog({ order, last, onClose, onSaved }: { order: ComplianceOrder; last?: Record<Skill, number>; onClose: () => void; onSaved: () => void }) {
  const { busy, run } = useAction();
  const [from, setFrom] = useState('');
  const [rates, setRates] = useState<Record<Skill, string>>(() => Object.fromEntries(SKILLS.map((skill) => [skill, last?.[skill] ? String(last[skill]) : ''])) as Record<Skill, string>);
  const value = { effectiveFrom: from, rates: Object.fromEntries(SKILLS.map((skill) => [skill, toNumber(rates[skill])])) as Record<Skill, number> };
  const problems = problemsOf(wageRateSchema, value);
  const blank = SKILLS.find((skill) => !value.rates[skill]);
  const message = Object.values(problems)[0] ?? (blank ? `Enter the ${SKILL_LABEL[blank].toLowerCase()} rate.` : null);
  // The same date again corrects a rate that was typed wrongly.
  const replaces = order.wageRates.some((rate) => rate.effectiveFrom === from);
  return (
    <HrThemedDialog
      open onOpenChange={(open) => !open && onClose()} preventClose={busy !== null} size="md" eyebrow={COMPLIANCE_EYEBROW} title="Add minimum wages" message={message ?? (replaces ? `This replaces the rates from ${day(from)}.` : 'Ready to save.')} messageTone={message ? 'muted' : replaces ? 'warn' : 'ok'}
      onSubmit={async () => { if (!message && await run('save', () => saveOrder(order.id, { wageRates: [...order.wageRates.filter((rate) => rate.effectiveFrom !== from), value] }), 'Rates saved')) onSaved(); }}
      actions={<DialogActions onCancel={onClose} busy={busy !== null} disabled={Boolean(message)} label="Save rates" icon={<Save className="h-4 w-4" />} />}
    >
      <HrDialogSection icon={CalendarDays} title="From the notification">
        <TextField label="Effective from" required type="date" value={from} onChange={setFrom} className="sm:col-span-2" />
        {SKILLS.map((skill) => <NumberField key={skill} label={`${SKILL_LABEL[skill]} (₹ per day)`} required value={rates[skill]} onChange={(text) => setRates((now) => ({ ...now, [skill]: text }))} />)}
      </HrDialogSection>
    </HrThemedDialog>
  );
}

/* ── PF and ESI ── */

const RULE_FIELDS: ReadonlyArray<[Exclude<keyof PayRules, 'esiRounding'>, string]> = [
  ['pfRate', 'PF rate (%)'], ['pfCeiling', 'PF wage ceiling (₹)'], ['esiEmployeeRate', 'ESI employee rate (%)'], ['esiEmployerRate', 'ESI employer rate (%)'], ['esiCeiling', 'ESI gross limit (₹)'],
];
function Rules({ order, onSaved }: { order: ComplianceOrder; onSaved: () => void }) {
  const { busy, run } = useAction();
  const [draft, setDraft] = useState(() => ({ ...Object.fromEntries(RULE_FIELDS.map(([key]) => [key, String(order.rules[key])])), esiRounding: order.rules.esiRounding }) as Record<keyof PayRules, string>);
  const value = { ...Object.fromEntries(RULE_FIELDS.map(([key]) => [key, toNumber(draft[key])])), esiRounding: draft.esiRounding } as unknown as PayRules;
  const problems = problemsOf(rulesSchema, value);
  const changed = JSON.stringify(value) !== JSON.stringify(Object.fromEntries([...RULE_FIELDS.map(([key]) => [key, order.rules[key]]), ['esiRounding', order.rules.esiRounding]]));
  return (
    <HrSection
      title="PF and ESI rules" tip="Used for daily wages, and for monthly staff in a month greytHR has no payslip for. A greytHR payslip is printed as it was paid."
      actions={<SaveButton busy={busy !== null} disabled={!changed || Object.keys(problems).length > 0} onClick={async () => { if (await run('save', () => saveOrder(order.id, { rules: value }), 'Rules saved')) onSaved(); }} />}
    >
      <PageFields>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {RULE_FIELDS.map(([key, label]) => <NumberField key={key} label={label} required value={draft[key]} error={problems[key]} onChange={(text) => setDraft((now) => ({ ...now, [key]: text }))} />)}
        <ChoiceField label="ESI rounding" required value={draft.esiRounding} onChange={(text) => setDraft((now) => ({ ...now, esiRounding: text }))} choices={[{ value: 'up', label: 'Up to the next rupee' }, { value: 'nearest', label: 'Nearest rupee' }, { value: 'exact', label: 'Exact, with paise' }]} />
      </div>
      </PageFields>
    </HrSection>
  );
}

/* ── checklist ── */

function Checklist({ order, onSaved }: { order: ComplianceOrder; onSaved: () => void }) {
  const { busy, run } = useAction();
  const [items, setItems] = useState<ProfileItem[]>(order.profile);
  const change = (index: number, part: Partial<ProfileItem>) => setItems((now) => now.map((item, at) => (at === index ? { ...item, ...part } : item)));
  const move = (index: number, by: number) => setItems((now) => { const next = [...now]; const [item] = next.splice(index, 1); next.splice(index + by, 0, item); return next; });
  const add = () => setItems((now) => [...now, { key: `doc-${Date.now().toString(36)}`, title: '', type: 'upload', required: true, enabled: true, layoutKey: null, challan: null }]);
  const [wrong] = Object.entries(problemsOf(profileSchema, items));
  const problem = wrong ? `Item ${Number(wrong[0].split('.')[0]) + 1}: ${wrong[1]}` : null;
  const changed = JSON.stringify(items) !== JSON.stringify(order.profile);
  return (
    <HrSection
      title="Checklist" tip="What this purchase order's pack must contain. An item switched off is not generated, listed or asked for."
      actions={
        <>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={add}><Plus className="h-3.5 w-3.5" /> Add document</Button>
          <SaveButton busy={busy !== null} disabled={!changed || Boolean(problem)} onClick={async () => { if (await run('save', () => saveOrder(order.id, { profile: items }), 'Checklist saved')) onSaved(); }} />
        </>
      }
    >
      {problem && <p className="mb-3 text-xs text-rose-700">{problem}</p>}
      <ul className="space-y-2">
        {items.map((item, index) => (
          <li key={item.key} className="grid grid-cols-1 items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 md:grid-cols-[minmax(0,1fr)_auto]">
            <div className="flex min-w-0 items-center gap-2">
              <Input aria-label={`Name of item ${index + 1}`} value={item.title} placeholder="Document name" onChange={(event) => change(index, { title: event.target.value })} />
              <StatusBadge tone={item.type === 'generated' ? 'info' : 'neutral'} className="w-20 shrink-0 justify-center">{item.type === 'generated' ? 'Generated' : 'Upload'}</StatusBadge>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-700"><Switch aria-label={`${item.title || 'New item'}: required`} checked={item.required} disabled={!item.enabled} onCheckedChange={(required) => change(index, { required })} /> Required</label>
              <label className="flex items-center gap-2 text-xs text-slate-700"><Switch aria-label={`${item.title || 'New item'}: on`} checked={item.enabled} onCheckedChange={(enabled) => change(index, { enabled })} /> On</label>
              <div className="flex items-center gap-1">
                <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move ${item.title || 'item'} up`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp className="h-4 w-4" /></Button>
                <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move ${item.title || 'item'} down`} disabled={index === items.length - 1} onClick={() => move(index, 1)}><ArrowDown className="h-4 w-4" /></Button>
                {/* A standard item is switched off, never lost; one added here can go. */}
                {item.key.startsWith('doc-') && <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-700" aria-label={`Remove ${item.title || 'item'}`} onClick={() => setItems((now) => now.filter((_, at) => at !== index))}><Trash2 className="h-4 w-4" /></Button>}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </HrSection>
  );
}

/* ── people ── */

function People({ order, deployments, rights, onChange }: { order: ComplianceOrder; deployments: DeploymentRow[]; rights: Bootstrap['rights']; onChange: () => void }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<DeploymentRow | null>(null);
  const columns: Array<HrListColumn<DeploymentRow>> = [
    { header: 'No.', align: 'right', mobile: 'omit', cell: (row) => <span className="tabular-nums">{row.serial}</span> },
    { header: 'Name', mobile: 'title', cell: (row) => <span className="font-medium text-slate-800">{row.employeeName}</span> },
    { header: 'Employee no.', cell: (row) => row.employeeNo },
    { header: 'Designation', className: 'hidden xl:table-cell', cell: (row) => row.designation || '—' },
    { header: 'Skill', cell: (row) => (row.skill ? SKILL_LABEL[row.skill] : <StatusBadge tone="warning">Not set</StatusBadge>) },
    { header: 'Form D sheet', className: 'hidden lg:table-cell', cell: (row) => (row.group === 'labour' ? 'Labour' : 'Employees') },
    { header: 'Wages', className: 'hidden md:table-cell', cell: (row) => (row.wageType === 'daily' ? 'Daily' : 'Monthly') },
    { header: 'From', cell: (row) => day(row.from) },
    { header: 'Last day', cell: (row) => day(row.to) },
    { header: 'Actions', mobile: 'footer', cell: (row) => <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditing(row)}><Pencil className="h-3.5 w-3.5" /> Edit</Button> },
  ];
  return (
    <>
      <TableCard title="Deployed people" count={deployments.length} actions={<Button size="sm" className="gap-2" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add people</Button>}>
        <div className="p-3 sm:p-0"><HrDataList frameless rows={deployments} columns={columns} empty={<HrEmptyState icon={FileStack} title="Nobody is deployed yet" description="Choose employees, whose attendance and pay come from greytHR, or add labour with their own wages." />} /></div>
      </TableCard>
      {adding && <DeployDialog order={order} deployed={deployments} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); onChange(); }} onAdded={onChange} />}
      {editing && <DeploymentDialog key={editing.id} order={order} deployment={editing} rights={rights} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChange(); }} />}
    </>
  );
}

/* ── history, for the pack too ── */

export function History({ entries, empty }: { entries: HistoryEntry[]; empty: string }) {
  const columns: Array<HrListColumn<HistoryEntry>> = [
    { header: 'When', cell: (row) => <span className="whitespace-nowrap tabular-nums">{dateTime(row.at)}</span> },
    { header: 'What', mobile: 'title', cell: (row) => <span className="font-medium text-slate-800 sm:whitespace-nowrap">{row.action}</span> },
    { header: 'Who', cell: (row) => <span className="sm:whitespace-nowrap">{row.byName}</span> },
    { header: 'Details', cell: (row) => <span className="break-words">{row.detail || '—'}</span> },
  ];
  return <TableCard title="History" count={entries.length}><div className="p-3 sm:p-0"><HrDataList frameless rows={entries} columns={columns} empty={<HrEmptyState title="Nothing yet" description={empty} />} /></div></TableCard>;
}
