'use client';

/** The month's overtime, fines and advances, accidents and compensatory off. A register with none prints NIL. */

import { useState } from 'react';
import { AlertTriangle, CalendarCheck, Clock, IndianRupee, Pencil, Plus, Save, Trash2, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { TableCard } from '@/components/shared/table-card';
import { firstDay, lastDay, monthParts } from '@/lib/compliance/dates';
import { incidentSchemas } from '@/lib/compliance/schemas';
import type { AccidentEntry, CompOffEntry, FineEntry, IncidentKind, OvertimeEntry } from '@/lib/compliance/types';
import { HrDialogSection, HrThemedDialog } from '../hr-dialog-kit';
import { HrDataList, Money, type HrListColumn } from '../hr-ui';
import { ChoiceField, COMPLIANCE_EYEBROW, day, DialogActions, NumberField, problemsOf, TextField, toNumber, useOwnFields } from './kit';
import type { PackProps } from './pack';

type Entry = OvertimeEntry | FineEntry | AccidentEntry | CompOffEntry;
const KINDS: Record<IncidentKind, { title: string; one: string; add: string; icon: LucideIcon; empty: string }> = {
  ot: { title: 'Overtime', one: 'overtime entry', add: 'Add overtime', icon: Clock, empty: 'No overtime this month.' },
  fines: { title: 'Fines, damage or loss, and advances', one: 'fine or advance', add: 'Add fine or advance', icon: IndianRupee, empty: 'No fines, damages or advances this month.' },
  accidents: { title: 'Accidents and dangerous occurrences', one: 'accident', add: 'Add accident', icon: AlertTriangle, empty: 'No accidents this month.' },
  compoff: { title: 'Compensatory off', one: 'compensatory off', add: 'Add compensatory off', icon: CalendarCheck, empty: 'No compensatory off this month.' },
};
const FINE_KIND = { fine: 'Fine', damage: 'Damage or loss', advance: 'Advance' } as const;
const QUARTERS = [{ value: '1', label: 'January to March' }, { value: '2', label: 'April to June' }, { value: '3', label: 'July to September' }, { value: '4', label: 'October to December' }];

export function PackIncidents(props: PackProps) {
  const { view, canEdit, busy, act } = props;
  const [editing, setEditing] = useState<{ kind: IncidentKind; entry: Entry | null } | null>(null);
  const [removing, setRemoving] = useState<{ kind: IncidentKind; id: string } | null>(null);
  const nameOf = (id: string) => view.people.find((person) => person.id === id)?.name ?? 'No longer on this purchase order';
  const { incidents } = view.pack;

  const actions = <T extends Entry>(kind: IncidentKind): Array<HrListColumn<T>> => (canEdit ? [{
    header: 'Actions', mobile: 'footer', cell: (row) => (
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditing({ kind, entry: row })}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
        <Button size="sm" variant="outline" className="gap-1.5 text-rose-700" onClick={() => setRemoving({ kind, id: row.id })}><Trash2 className="h-3.5 w-3.5" /> Remove</Button>
      </div>
    ),
  }] : []);
  const strong = (text: string) => <span className="font-medium text-slate-800">{text}</span>;
  const table = <T extends Entry>(kind: IncidentKind, rows: T[], columns: Array<HrListColumn<T>>) => (
    <TableCard
      title={KINDS[kind].title} icon={KINDS[kind].icon} count={rows.length}
      actions={canEdit ? <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditing({ kind, entry: null })}><Plus className="h-3.5 w-3.5" /> {KINDS[kind].add}</Button> : undefined}
    >
      {rows.length ? <div className="p-3 sm:p-0"><HrDataList frameless rows={rows} columns={[...columns, ...actions<T>(kind)]} /></div> : <p className="px-4 py-6 text-center text-sm text-muted-foreground">{KINDS[kind].empty} The register prints NIL.</p>}
    </TableCard>
  );

  return (
    <div className="space-y-4">
      {table<OvertimeEntry>('ot', incidents.ot, [
        { header: 'Name', mobile: 'title', cell: (row) => strong(nameOf(row.employeeId)) },
        { header: 'Date', cell: (row) => day(row.date) },
        { header: 'Hours', align: 'right', cell: (row) => <span className="tabular-nums">{row.hours}</span> },
        { header: 'Normal rate', align: 'right', cell: (row) => <span className="tabular-nums">₹{row.rate.toLocaleString('en-IN')}</span> },
        { header: 'Overtime rate', align: 'right', cell: (row) => <span className="tabular-nums">₹{row.otRate.toLocaleString('en-IN')}</span> },
        { header: 'Amount', align: 'right', cell: (row) => <Money value={row.hours * row.otRate} exact /> },
      ])}
      {table<FineEntry>('fines', incidents.fines, [
        { header: 'Name', mobile: 'title', cell: (row) => strong(nameOf(row.employeeId)) },
        { header: 'Type', cell: (row) => FINE_KIND[row.kind] },
        { header: 'Date', cell: (row) => day(row.date) },
        { header: 'Particulars', cell: (row) => row.particulars },
        { header: 'Amount', align: 'right', cell: (row) => <Money value={row.amount} exact /> },
      ])}
      {table<AccidentEntry>('accidents', incidents.accidents, [
        { header: 'Injured person', mobile: 'title', cell: (row) => strong(row.name) },
        { header: 'Date', cell: (row) => day(row.date) },
        { header: 'Nature', cell: (row) => row.nature },
        { header: 'Reported', cell: (row) => day(row.reportDate) },
        { header: 'Returned', cell: (row) => day(row.returnDate) },
      ])}
      {table<CompOffEntry>('compoff', incidents.compoff, [
        { header: 'Name', mobile: 'title', cell: (row) => strong(nameOf(row.employeeId)) },
        { header: 'Quarter', cell: (row) => QUARTERS[row.quarter - 1].label },
        { header: 'Rest days lost', cell: (row) => row.lost || '—' },
        { header: 'Holidays given', cell: (row) => row.given || '—' },
        { header: 'Carried over', cell: (row) => row.carried || '—' },
      ])}
      {editing && <IncidentDialog key={editing.entry?.id ?? editing.kind} {...props} kind={editing.kind} entry={editing.entry} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)} destructive loading={busy !== null} title={`Remove this ${removing ? KINDS[removing.kind].one : 'entry'}?`} description="The registers change with it." confirmLabel="Remove"
        onConfirm={async () => { await act('remove-incident', { action: 'remove-incident', kind: removing!.kind, entryId: removing!.id }, 'Entry removed'); }}
      />
    </div>
  );
}

const BLANK: Record<IncidentKind, Record<string, string>> = {
  ot: { employeeId: '', date: '', hours: '', rate: '', otRate: '' },
  fines: { employeeId: '', kind: 'fine', date: '', particulars: '', showedCause: '', amount: '', recFirst: '', recLast: '', remarks: '' },
  accidents: { name: '', date: '', reportDate: '', nature: '', returnDate: '', daysAbsent: '' },
  compoff: { employeeId: '', relay: '', order: '', quarter: '', lost: '', given: '', carried: '', remarks: '' },
};
const NUMBERS = new Set(['hours', 'rate', 'otRate', 'amount', 'quarter']);

function IncidentDialog({ view, busy, act, fields, kind, entry, onClose }: PackProps & { kind: IncidentKind; entry: Entry | null; onClose: () => void }) {
  const { month } = view.pack;
  const [draft, setDraft] = useState<Record<string, string>>(() => ({
    ...BLANK[kind], ...(kind === 'compoff' ? { quarter: String(Math.ceil(monthParts(month).month / 3)) } : {}),
    ...(entry ? Object.fromEntries(Object.entries(entry).filter(([key]) => key !== 'id').map(([key, value]) => [key, String(value)])) : {}),
  }));
  const own = useOwnFields(fields);
  const value = Object.fromEntries(Object.entries(draft).map(([key, text]) => [key, NUMBERS.has(key) ? toNumber(text) : text]));
  const problems = problemsOf(incidentSchemas[kind], value);
  const first = Object.values(problems)[0];
  const bind = (key: string) => ({ value: draft[key], onChange: (text: string) => setDraft((now) => ({ ...now, [key]: text })), error: own[key] ?? (draft[key] ? problems[key] : undefined) });
  const people = view.people.map((person) => ({ value: person.id, label: [person.empId, person.name, person.designation].filter(Boolean).join(' · ') }));
  const who = <ChoiceField label="Person" required className="sm:col-span-2" choices={people} {...bind('employeeId')} />;
  const when = { type: 'date' as const, min: firstDay(month), max: lastDay(month) };
  const save = async () => {
    if (first) return;
    if (await act('incident', entry ? { action: 'edit-incident', kind, entryId: entry.id, entry: value } : { action: 'add-incident', kind, entry: value }, 'Entry saved')) onClose();
  };
  const { icon, title, one } = KINDS[kind];
  return (
    <HrThemedDialog
      open onOpenChange={(open) => !open && onClose()} preventClose={busy !== null} size="md" eyebrow={COMPLIANCE_EYEBROW} title={entry ? `Edit ${one}` : KINDS[kind].add} onSubmit={save}
      message={first ?? (kind === 'ot' ? `Amount ₹${(toNumber(draft.hours) * toNumber(draft.otRate)).toLocaleString('en-IN')}` : undefined)} messageTone={first ? 'warn' : 'muted'}
      actions={<DialogActions onCancel={onClose} busy={busy !== null} disabled={Boolean(first)} label="Save" icon={<Save className="h-4 w-4" />} />}
    >
      <HrDialogSection icon={icon} title={title} tone="violet">
        {kind === 'ot' && <>{who}<TextField label="Date" required {...when} {...bind('date')} /><NumberField label="Hours" required {...bind('hours')} /><NumberField label="Normal rate per hour (₹)" required {...bind('rate')} /><NumberField label="Overtime rate per hour (₹)" required {...bind('otRate')} /></>}
        {kind === 'fines' && (
          <>
            {who}
            <ChoiceField label="Type" required choices={Object.entries(FINE_KIND).map(([value, label]) => ({ value, label }))} {...bind('kind')} tip="A fine or damage is deducted from pay worked out by the rules. An advance is only entered in the register." />
            <TextField label="Date" required {...when} {...bind('date')} />
            <TextField label={draft.kind === 'advance' ? 'Purpose' : draft.kind === 'damage' ? 'Damage or loss caused' : 'Offence'} required className="sm:col-span-2" {...bind('particulars')} />
            <NumberField label="Amount (₹)" required {...bind('amount')} />
            <TextField label="Whether the worker showed cause" {...bind('showedCause')} />
            <TextField label="First instalment recovered" type="date" {...bind('recFirst')} />
            <TextField label="Last instalment recovered" type="date" {...bind('recLast')} />
            <TextField label="Remarks" className="sm:col-span-2" {...bind('remarks')} />
          </>
        )}
        {kind === 'accidents' && (
          <>
            <TextField label="Injured person" required className="sm:col-span-2" {...bind('name')} />
            <TextField label="Date of accident" required {...when} {...bind('date')} />
            <TextField label="Date of report to the Inspector" type="date" min={draft.date} {...bind('reportDate')} tip="In Form No. 18." />
            <TextField label="Nature of the accident" required multiline className="sm:col-span-2" {...bind('nature')} />
            <TextField label="Date of return to work" type="date" min={draft.date} {...bind('returnDate')} />
            <TextField label="Days absent" {...bind('daysAbsent')} />
          </>
        )}
        {kind === 'compoff' && (
          <>
            {who}
            <ChoiceField label="Quarter" required choices={QUARTERS} {...bind('quarter')} />
            <TextField label="Group or relay number" {...bind('relay')} />
            <TextField label="Exempting order, number and date" className="sm:col-span-2" {...bind('order')} />
            <TextField label="Weekly rest days lost" {...bind('lost')} />
            <TextField label="Compensatory holidays given" {...bind('given')} />
            <TextField label="Carried to the next year" {...bind('carried')} />
            <TextField label="Remarks" {...bind('remarks')} />
          </>
        )}
      </HrDialogSection>
    </HrThemedDialog>
  );
}
