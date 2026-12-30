'use client';

/** What was paid to PF, ESI and the rest, with their challans; and when each person was paid. */

import { useEffect, useState } from 'react';
import { ClipboardPaste, Landmark, Loader2, Pencil, ReceiptText, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { TableCard } from '@/components/shared/table-card';
import type { ChallanReading } from '@/lib/compliance/challan';
import { monthLabel } from '@/lib/compliance/dates';
import { HEAD_LABEL, HEADS, type Head } from '@/lib/compliance/types';
import { readPaste } from '@/lib/compliance/utr-paste';
import { cn } from '@/lib/utils';
import { HR_DIALOG_FIELD, HrDialogHint, HrDialogSection, HrThemedDialog } from '../hr-dialog-kit';
import { HrDataList, HrEmptyState, Money, type HrListColumn } from '../hr-ui';
import type { PersonRow } from './api';
import { COMPLIANCE_EYEBROW, count, day, DialogActions, Field, NumberField, TextField, toTyped, useOwnFields } from './kit';
import type { PackProps } from './pack';

export interface ReadChallan { head: 'pf' | 'esi'; reading: ChallanReading }
type HeadRow = PackProps['view']['remit'][Head] & { id: Head };

export function PackRemittance(props: PackProps) {
  const { view, canEdit } = props;
  const [head, setHead] = useState<Head | null>(null);
  const rows: HeadRow[] = HEADS.map((id) => ({ ...view.remit[id], id }));
  const amount = (value: number, typed: boolean) => <Money value={value} exact className={typed ? 'font-semibold text-indigo-700' : undefined} />;
  const columns: Array<HrListColumn<HeadRow>> = [
    { header: 'Head', mobile: 'title', cell: (row) => <span className="font-medium text-slate-800">{HEAD_LABEL[row.id]}</span> },
    { header: 'Employer', align: 'right', cell: (row) => amount(row.employer, row.employer !== row.autoEmployer) },
    { header: 'Employees', align: 'right', cell: (row) => amount(row.employee, row.employee !== row.autoEmployee) },
    { header: 'Total', align: 'right', cell: (row) => <Money value={row.total} exact /> },
    { header: 'Challan or ECR number', cell: (row) => row.challan || '—' },
    { header: 'Remitted on', cell: (row) => day(row.date) },
    ...(canEdit ? [{ header: 'Actions', mobile: 'footer', cell: (row) => <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setHead(row.id)}><Pencil className="h-3.5 w-3.5" /> Edit</Button> } satisfies HrListColumn<HeadRow>] : []),
  ];
  return (
    <div className="space-y-4">
      <TableCard title="Contributions and remittance" descriptionAs="info" description="Amounts come from the month's pay. One typed over is shown in blue.">
        <div className="p-3 sm:p-0"><HrDataList frameless rows={rows} columns={columns} /></div>
      </TableCard>
      <BankPayments key={view.pack.id} {...props} />
      {head && <ChallanDialog {...props} head={head} onClose={() => setHead(null)} />}
    </div>
  );
}

/** One head's amounts, challan and date. With a `reading`, filled in from the challan for a person to confirm. */
export function ChallanDialog({ view, boot, busy, act, fields, head, reading, onClose }: PackProps & { head: Head; reading?: ChallanReading; onClose: () => void }) {
  const line = view.remit[head];
  const own = useOwnFields(fields);
  const typed = (value: number, auto: number) => (value === auto ? '' : String(value));
  const read = (value: number | null | undefined, auto: number, now: number) => (value === null || value === undefined ? typed(now, auto) : value === auto ? '' : String(value));
  const [draft, setDraft] = useState({
    employer: read(reading?.employer, line.autoEmployer, line.employer), employee: read(reading?.employee, line.autoEmployee, line.employee), challan: reading?.number || line.challan, date: reading?.date || line.date,
  });
  const set = (key: keyof typeof draft) => (value: string) => setDraft((now) => ({ ...now, [key]: value }));
  const employer = toTyped(draft.employer) ?? line.autoEmployer;
  const employee = toTyped(draft.employee) ?? line.autoEmployee;
  const total = Math.round((employer + employee) * 100) / 100;
  const doubts = reading ? [
    reading.wageMonth && reading.wageMonth !== view.pack.month && `The challan is for ${monthLabel(reading.wageMonth)}, not ${monthLabel(view.pack.month)}.`,
    reading.total !== null && Math.abs(reading.total - total) > 1 && `The challan's total is ₹${reading.total.toLocaleString('en-IN')}, but these amounts come to ₹${total.toLocaleString('en-IN')}.`,
    !reading.number && 'The challan number could not be read.',
    !reading.date && 'The payment date could not be read.',
  ].filter((entry): entry is string => Boolean(entry)) : [];
  return (
    <HrThemedDialog
      open onOpenChange={(open) => !open && onClose()} preventClose={busy !== null} size="md" eyebrow={COMPLIANCE_EYEBROW} title={`${HEAD_LABEL[head]} remittance`} subtitle={reading ? 'Read from the challan. Check it against the document before saving.' : undefined}
      message={`Total ₹${total.toLocaleString('en-IN')}`} onSubmit={async () => { if (await act('remit', { action: 'remit', heads: [{ head, employer: toTyped(draft.employer), employee: toTyped(draft.employee), challan: draft.challan, date: draft.date }] }, 'Remittance saved')) onClose(); }}
      actions={<DialogActions onCancel={onClose} busy={busy !== null} label="Save" icon={<Save className="h-4 w-4" />} />}
    >
      {doubts.length > 0 && <HrDialogHint title="Check these"><ul className="list-disc space-y-0.5 pl-4">{doubts.map((doubt) => <li key={doubt}>{doubt}</li>)}</ul></HrDialogHint>}
      <HrDialogSection icon={ReceiptText} title="Amounts and challan" tone="violet">
        <NumberField label="Employer's contribution (₹)" value={draft.employer} onChange={set('employer')} placeholder={`${line.autoEmployer} from pay`} tip="Leave empty to use the amount worked out from pay." />
        <NumberField label="Employees' contribution (₹)" value={draft.employee} onChange={set('employee')} placeholder={`${line.autoEmployee} from pay`} tip="Leave empty to use the amount deducted from pay." />
        <TextField label="Challan or ECR number" value={draft.challan} onChange={set('challan')} error={own['heads.0.challan']} />
        <TextField label="Remitted on" type="date" max={boot.today} value={draft.date} onChange={set('date')} error={own['heads.0.date']} />
      </HrDialogSection>
    </HrThemedDialog>
  );
}

/* ── bank ── */

type Payments = Record<string, { payDate: string; utr: string }>;
const paymentsOf = (people: readonly PersonRow[]): Payments => Object.fromEntries(people.map((person) => [person.id, { payDate: person.payDate, utr: person.utr }]));

function BankPayments({ view, boot, canEdit, busy, act, report }: PackProps) {
  const [draft, setDraft] = useState<Payments>({});
  const [date, setDate] = useState('');
  const [pasting, setPasting] = useState(false);
  const saved = paymentsOf(view.people);
  const shown = (id: string) => draft[id] ?? saved[id];
  const set = (id: string, part: Partial<Payments[string]>) => setDraft((now) => ({ ...now, [id]: { ...(now[id] ?? saved[id]), ...part } }));
  const changed = Object.entries(draft).filter(([id, value]) => saved[id] && (value.payDate !== saved[id].payDate || value.utr !== saved[id].utr));
  const unsaved = canEdit ? changed.length : 0;
  useEffect(() => report('payments', unsaved), [report, unsaved]);
  const paid = view.people.filter((person) => person.net > 0);
  const columns: Array<HrListColumn<PersonRow>> = [
    { header: 'Name', mobile: 'title', cell: (row) => <span className="font-medium text-slate-800">{row.name}</span> },
    { header: 'Employee no.', cell: (row) => row.empId },
    { header: 'Net pay', align: 'right', cell: (row) => <Money value={row.net} exact /> },
    { header: 'Paid on', cell: (row) => (canEdit ? <Input type="date" aria-label={`Payment date of ${row.name}`} max={boot.today} value={shown(row.id).payDate} onChange={(event) => set(row.id, { payDate: event.target.value })} className="h-9 w-[10rem]" /> : day(row.payDate)) },
    { header: 'Bank transaction ID', cell: (row) => (canEdit ? <Input aria-label={`Bank transaction ID of ${row.name}`} value={shown(row.id).utr} maxLength={60} onChange={(event) => set(row.id, { utr: event.target.value })} className="h-9 min-w-[10rem]" /> : row.utr || '—') },
  ];
  const save = async () => {
    const sent = Object.fromEntries(changed);
    // Only what was sent is done with: a payment typed while it was saving is still waiting to be saved.
    if (await act('bank', { action: 'bank', rows: changed.map(([employeeId, value]) => ({ employeeId, ...value })) }, 'Payments saved')) setDraft((now) => Object.fromEntries(Object.entries(now).filter(([id, value]) => value !== sent[id])));
  };
  return (
    <>
      <TableCard
        title="Bank payments" count={paid.length} icon={Landmark}
        actions={canEdit && paid.length > 0 ? (
          <>
            <Input type="date" aria-label="Payment date for everyone" max={boot.today} value={date} onChange={(event) => setDate(event.target.value)} className="h-9 w-[10rem]" />
            <Button size="sm" variant="outline" disabled={!date} onClick={() => paid.forEach((person) => set(person.id, { payDate: date }))}>Apply date to all</Button>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setPasting(true)}><ClipboardPaste className="h-3.5 w-3.5" /> Paste from Excel</Button>
            <Button size="sm" className="gap-1.5" disabled={!changed.length || busy !== null} onClick={save}>{busy === 'bank' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} {changed.length ? `Save ${changed.length}` : 'Save'}</Button>
          </>
        ) : undefined}
      >
        <div className="p-3 sm:p-0"><HrDataList frameless rows={paid} columns={columns} empty={<HrEmptyState icon={Landmark} title="Nobody has net pay yet" description="Fetch the month's attendance and pay first." />} /></div>
      </TableCard>
      {pasting && <PasteDialog people={paid} onClose={() => setPasting(false)} onUse={(rows) => { rows.forEach((row) => set(row.employeeId, { ...(row.utr ? { utr: row.utr } : {}), ...(row.payDate ? { payDate: row.payDate } : {}) })); setPasting(false); }} />}
    </>
  );
}

function PasteDialog({ people, onClose, onUse }: { people: PersonRow[]; onClose: () => void; onUse: (rows: ReturnType<typeof readPaste>['rows']) => void }) {
  const [text, setText] = useState('');
  const { rows, unmatched } = readPaste(text, people);
  return (
    <HrThemedDialog
      open onOpenChange={(open) => !open && onClose()} size="md" eyebrow={COMPLIANCE_EYEBROW} title="Paste bank transaction IDs" subtitle="Copy the rows from the bank's sheet: employee number or name, transaction ID and, if there is one, the date."
      message={text.trim() ? `${count(rows.length, 'person', 'people')} matched${unmatched.length ? `, ${count(unmatched.length, 'line')} not matched` : ''}.` : undefined} messageTone={unmatched.length ? 'warn' : 'ok'} onSubmit={() => { if (rows.length) onUse(rows); }}
      actions={<DialogActions onCancel={onClose} busy={false} disabled={!rows.length} label="Fill in" icon={<ClipboardPaste className="h-4 w-4" />} />}
    >
      <HrDialogSection icon={ClipboardPaste} title="From the bank" tone="blue" columns={1}>
        <Field label="Rows from Excel"><Textarea aria-label="Rows from Excel" rows={9} value={text} onChange={(event) => setText(event.target.value)} placeholder={'E1234\tUTR123456789\t05-07-2026'} className={cn(HR_DIALOG_FIELD, 'font-mono text-xs')} /></Field>
      </HrDialogSection>
      {unmatched.length > 0 && <HrDialogHint title="Not matched"><ul className="space-y-0.5">{unmatched.slice(0, 12).map((line, index) => <li key={index} className="truncate">{line}</li>)}</ul>{unmatched.length > 12 && <p>and {unmatched.length - 12} more</p>}</HrDialogHint>}
    </HrThemedDialog>
  );
}
