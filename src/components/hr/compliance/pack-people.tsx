'use client';

/** Everyone deployed on the PO this month: attendance and pay from greytHR, and what the registers print about them. */

import { useState } from 'react';
import Link from 'next/link';
import { Banknote, CalendarDays, Contact, Eye, Loader2, MapPin, Save, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { DAY_CODE_LABEL, type DayCode } from '@/lib/compliance/attendance';
import { DEDUCTION_COLUMNS, EARNING_COLUMNS, PAY_COLUMN_LABEL } from '@/lib/compliance/pay';
import { personSchema } from '@/lib/compliance/schemas';
import { PERSON_FIELDS, PERSON_LABEL, type PersonField } from '@/lib/compliance/types';
import { cn } from '@/lib/utils';
import { HrDialogSection, HrDialogSections, HrGlanceRow, HrThemedDialog } from '../hr-dialog-kit';
import { HrDataList, HrEmptyState, HrLoader, Money, type HrListColumn } from '../hr-ui';
import { apiGet, apiSend, useLoad, type PersonDetail, type PersonRow } from './api';
import { ChoiceField, COMPLIANCE_EYEBROW, count, DialogActions, LoadError, NumberField, problemsOf, TextField, toTyped, useAction } from './kit';
import type { PackProps } from './pack';

export function PackPeople(props: PackProps) {
  const { view, boot, go } = props;
  const [open, setOpen] = useState<PersonRow | null>(null);
  const figure = (value: number) => <span className="tabular-nums">{value}</span>;
  const columns: Array<HrListColumn<PersonRow>> = [
    { header: 'Name', mobile: 'title', cell: (row) => <span className="font-medium text-slate-800">{row.name}</span> },
    { header: 'Employee no.', cell: (row) => row.empId },
    { header: 'Present', align: 'right', cell: (row) => figure(row.present) },
    { header: 'Weekly off', align: 'right', className: 'hidden xl:table-cell', cell: (row) => figure(row.weeklyOff) },
    { header: 'Holiday', align: 'right', className: 'hidden 2xl:table-cell', cell: (row) => figure(row.holiday) },
    { header: 'Leave', align: 'right', className: 'hidden 2xl:table-cell', cell: (row) => figure(row.leave) },
    { header: 'Absent', align: 'right', className: 'hidden xl:table-cell', cell: (row) => figure(row.absent) },
    { header: 'Paid days', align: 'right', cell: (row) => <span className={cn('tabular-nums', row.typedPaidDays !== null && 'font-semibold text-indigo-700')} title={row.typedPaidDays !== null ? `Typed over: attendance gives ${row.paidAuto}` : undefined}>{row.paidDays}</span> },
    { header: 'Gross', align: 'right', cell: (row) => <Money value={row.gross} exact /> },
    { header: 'Deductions', align: 'right', className: 'hidden lg:table-cell', cell: (row) => <Money value={row.ded} exact /> },
    { header: 'Net', align: 'right', cell: (row) => <Money value={row.net} exact /> },
    { header: 'Pay from', className: 'hidden xl:table-cell', cell: (row) => (row.fromPayslip ? 'greytHR' : 'Rules') },
    { header: 'Details', mobile: 'aside', cell: (row) => (row.missing.length ? <StatusBadge tone="warning" title={row.missing.map((field) => PERSON_LABEL[field as PersonField]).join(', ')}>{row.missing.length} missing</StatusBadge> : <StatusBadge tone="success">Complete</StatusBadge>) },
    { header: 'Actions', mobile: 'footer', cell: (row) => <Button size="sm" variant="outline" onClick={() => setOpen(row)}>Open</Button> },
  ];
  return (
    <>
      <TableCard
        title="People" count={view.people.length}
        actions={
          <>
            <Button asChild size="sm" variant="outline" className="gap-1.5"><Link href="/employee/swipes"><CalendarDays className="h-3.5 w-3.5" /> Attendance</Link></Button>
            <Button asChild size="sm" variant="outline" className="gap-1.5"><Link href="/employee/salary"><Banknote className="h-3.5 w-3.5" /> Salary</Link></Button>
          </>
        }
      >
        <div className="p-3 sm:p-0">
          <HrDataList
            frameless rows={view.people} columns={columns}
            empty={<HrEmptyState icon={Users} title="Nobody is deployed this month" action={boot.rights.setup && !view.pack.submission ? <Button size="sm" onClick={() => go('setup')}>Open its setup</Button> : undefined} />}
          />
        </div>
      </TableCard>
      {open && <PersonDialog key={open.id} {...props} row={open} onClose={() => setOpen(null)} />}
    </>
  );
}

const CODE_LOOK: Record<string, string> = {
  P: 'border-emerald-200 bg-emerald-50 text-emerald-800', A: 'border-rose-200 bg-rose-50 text-rose-800', WO: 'border-slate-200 bg-slate-100 text-slate-600', H: 'border-violet-200 bg-violet-50 text-violet-800', L: 'border-blue-200 bg-blue-50 text-blue-800',
};
/** Where each field is typed; the rest are text. */
const DATES = new Set<PersonField>(['dob', 'doj']);
const HOME: PersonField[] = ['village', 'policeStation', 'district', 'address'];

function PersonDialog({ view, boot, canEdit, busy, act, reload, row, onClose }: PackProps & { row: PersonRow; onClose: () => void }) {
  const { data, error, reload: again } = useLoad<{ person: PersonDetail }>(`people/${row.id}`);
  const saving = useAction();
  const [draft, setDraft] = useState<Partial<Record<PersonField, string>>>({});
  const [aadhaar, setAadhaar] = useState<string | null>(null);
  const [paidDays, setPaidDays] = useState(row.typedPaidDays === null ? '' : String(row.typedPaidDays));
  const [otherAllow, setOtherAllow] = useState(row.typedOtherAllow === null ? '' : String(row.typedOtherAllow));

  const person = data?.person;
  const daily = row.wageType === 'daily' && canEdit;
  // A person's details belong to them, not to the month: they can be put right after it is submitted.
  const canEditDetails = boot.rights.edit;
  const invalid = problemsOf(personSchema, draft);
  const problems = { ...saving.fields, ...invalid };
  const typed = { paidDays: toTyped(paidDays), otherAllow: toTyped(otherAllow) };
  const monthChanged = daily && (typed.paidDays !== row.typedPaidDays || typed.otherAllow !== row.typedOtherAllow);
  const daysWrong = typed.paidDays !== null && (typed.paidDays > view.people.find((entry) => entry.id === row.id)!.codes.length || typed.paidDays * 2 % 1 !== 0);
  const changed = Object.keys(draft).length > 0 || monthChanged;
  const message = Object.values(invalid)[0] ?? (daysWrong ? 'Paid days go in halves, up to the days in the month.' : undefined);

  const save = async () => {
    if (!changed || message) return;
    if (Object.keys(draft).length && !(await saving.run('person', () => apiSend('PATCH', `people/${row.id}`, draft), monthChanged ? undefined : 'Details saved'))) return;
    if (monthChanged && !(await act('people', { action: 'people', people: [{ employeeId: row.id, ...typed }] }, 'Paid days and allowance saved'))) return;
    if (!monthChanged) await reload();
    onClose();
  };
  const showAadhaar = async () => {
    const answer = await saving.run('aadhaar', () => apiGet<{ person: PersonDetail }>(`people/${row.id}?aadhaar=show`));
    if (answer) setAadhaar(answer.person.value.aadhaar || 'Not recorded');
  };
  const field = (key: PersonField) => {
    if (!person) return null;
    const own = person.typed[key];
    const shared = {
      label: PERSON_LABEL[key], error: problems[key], disabled: !canEditDetails, value: draft[key] ?? (key === 'aadhaar' ? '' : person.value[key]),
      onChange: (value: string) => setDraft((now) => { const next = { ...now }; if (value === (key === 'aadhaar' ? '' : person.value[key])) delete next[key]; else next[key] = value; return next; }),
      tip: own ? `Typed here. greytHR has ${person.greythr[key] || 'nothing'}; clear this to go back to it.` : person.greythr[key] ? 'From greytHR. What you type here is printed instead; greytHR does not change.' : undefined,
    };
    if (key === 'sex') return <ChoiceField key={key} {...shared} none="Not set" choices={[{ value: 'MALE', label: 'Male' }, { value: 'FEMALE', label: 'Female' }]} />;
    if (key === 'aadhaar') {
      // Its box starts empty, so emptying it cannot mean "clear": that has a button of its own.
      const cleared = draft.aadhaar === '';
      const tip = own ? `Typed here. greytHR has ${person.greythr.aadhaar || 'nothing'}. Type a new number to replace it.` : shared.tip;
      return (
        <div key={key} className="min-w-0">
          <TextField {...shared} tip={tip} placeholder={cleared ? `greytHR's: ${person.greythr.aadhaar || 'nothing'}` : aadhaar ?? (person.value.aadhaar || 'Not recorded')} />
          {own && canEditDetails && !cleared && <Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={() => setDraft((now) => ({ ...now, aadhaar: '' }))}>Remove the typed number</Button>}
        </div>
      );
    }
    return <TextField key={key} {...shared} type={DATES.has(key) ? 'date' : 'text'} multiline={key === 'address'} className={key === 'address' ? 'sm:col-span-2' : undefined} />;
  };

  return (
    <HrThemedDialog
      open onOpenChange={(next) => !next && onClose()} preventClose={busy !== null || saving.busy !== null} size="xl" eyebrow={COMPLIANCE_EYEBROW} title={row.name} subtitle={[row.empId, row.designation, row.skill].filter(Boolean).join(' · ')}
      onSubmit={save} message={message ?? (row.missing.length ? `Missing: ${row.missing.map((key) => PERSON_LABEL[key as PersonField]).join(', ')}` : undefined)} messageTone={message ? 'error' : 'warn'}
      actions={canEditDetails ? <DialogActions onCancel={onClose} busy={busy !== null || saving.busy !== null} disabled={!changed || Boolean(message)} label="Save" icon={<Save className="h-4 w-4" />} /> : <Button type="button" variant="outline" onClick={onClose}>Close</Button>}
    >
      <HrDialogSections columns={2}>
        <HrDialogSection icon={CalendarDays} title={`Attendance · ${count(row.present, 'day')} present`} tone="blue" columns={1} wide>
          <ol className="flex flex-wrap gap-1">
            {row.codes.map((code, index) => (
              <li key={index} title={code ? code.split('/').map((half) => DAY_CODE_LABEL[half as DayCode] ?? 'Half day').join(' / ') : 'Not marked'} className={cn('grid h-10 w-9 place-items-center rounded-md border text-center text-[10px] leading-tight', CODE_LOOK[code] ?? (code ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-dashed border-slate-200 text-slate-400'))}>
                <span>{index + 1}<strong className="block text-[11px]">{code || '–'}</strong></span>
              </li>
            ))}
          </ol>
          {daily && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <NumberField label="Paid days" value={paidDays} onChange={setPaidDays} placeholder={`${row.paidAuto} from attendance`} tip="Leave empty to use the attendance." />
              <NumberField label="Other allowance this month (₹)" value={otherAllow} onChange={setOtherAllow} placeholder={`${row.otherAllow}`} tip="Leave empty to use the usual amount on the deployment." />
            </div>
          )}
        </HrDialogSection>
        <HrDialogSection icon={Banknote} title={row.fromPayslip ? 'Pay · from the greytHR payslip' : 'Pay · from the rules'} tone="mint" columns={1} wide>
          <div className="grid grid-cols-1 gap-x-8 sm:grid-cols-2">
            <div>
              {EARNING_COLUMNS.filter((column) => row.e[column]).map((column) => <HrGlanceRow key={column} label={PAY_COLUMN_LABEL[column]} value={<Money value={row.e[column]} exact />} />)}
              <HrGlanceRow label="Gross" value={<Money value={row.gross} exact />} />
            </div>
            <div>
              {DEDUCTION_COLUMNS.filter((column) => row.d[column]).map((column) => <HrGlanceRow key={column} label={PAY_COLUMN_LABEL[column]} value={<Money value={row.d[column]} exact />} />)}
              {row.bonus > 0 && <HrGlanceRow label={PAY_COLUMN_LABEL.bonus} value={<Money value={row.bonus} exact />} />}
              {row.leaveEnc > 0 && <HrGlanceRow label={PAY_COLUMN_LABEL.leaveEnc} value={<Money value={row.leaveEnc} exact />} />}
              <HrGlanceRow label="Net" value={<Money value={row.net} exact />} />
            </div>
          </div>
        </HrDialogSection>
        {error ? <div className="md:col-span-2"><LoadError message={error} onRetry={again} /></div> : !person ? <div className="md:col-span-2"><HrLoader label="Loading details…" /></div> : (
          <>
            <HrDialogSection
              icon={Contact} title="Printed on the registers" tone="violet"
              actions={boot.rights.aadhaar && person.value.aadhaar && !aadhaar ? <Button type="button" size="sm" variant="ghost" className="h-7 gap-1.5" disabled={saving.busy !== null} onClick={showAadhaar}>{saving.busy === 'aadhaar' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />} Show Aadhaar</Button> : undefined}
            >
              {PERSON_FIELDS.filter((key) => !HOME.includes(key)).map(field)}
            </HrDialogSection>
            <HrDialogSection icon={MapPin} title="Home address, for Form 12" tone="amber">{HOME.map(field)}</HrDialogSection>
          </>
        )}
      </HrDialogSections>
    </HrThemedDialog>
  );
}
