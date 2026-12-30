'use client';

/** Everyone deployed on the PO this month: their attendance and pay, and what the registers print about them. */

import { useState } from 'react';
import Link from 'next/link';
import { Banknote, CalendarDays, Save, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/shared/status-badge';
import { TableCard } from '@/components/shared/table-card';
import { DEDUCTION_COLUMNS, EARNING_COLUMNS, PAY_COLUMN_LABEL } from '@/lib/compliance/pay';
import { PERSON_LABEL, SKILL_LABEL, type PersonField, type Skill } from '@/lib/compliance/types';
import { cn } from '@/lib/utils';
import { HrDialogSection, HrDialogSections, HrGlanceRow, HrThemedDialog } from '../hr-dialog-kit';
import { HrDataList, HrEmptyState, Money, type HrListColumn } from '../hr-ui';
import type { PersonRow } from './api';
import { BODY, CODE_LOOK, codeTitle, COMPLIANCE_EYEBROW, count, DialogActions, NumberField, toTyped } from './kit';
import type { PackProps } from './pack';
import { usePersonDetails } from './person-details';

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
            <Button asChild size="sm" variant="outline" className="gap-1.5"><Link href="/employee/swipes"><CalendarDays className="h-3.5 w-3.5" /> greytHR attendance</Link></Button>
            <Button asChild size="sm" variant="outline" className="gap-1.5"><Link href="/employee/salary"><Banknote className="h-3.5 w-3.5" /> greytHR salary</Link></Button>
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

function PersonDialog({ view, boot, canEdit, busy, act, reload, row, onClose, go }: PackProps & { row: PersonRow; onClose: () => void }) {
  // A person's details belong to them, not to the month: they can be put right after it is submitted.
  const canEditDetails = boot.rights.edit;
  const details = usePersonDetails(row.id, boot.rights);
  const [paidDays, setPaidDays] = useState(row.typedPaidDays === null ? '' : String(row.typedPaidDays));
  const [otherAllow, setOtherAllow] = useState(row.typedOtherAllow === null ? '' : String(row.typedOtherAllow));

  const daily = row.wageType === 'daily' && canEdit;
  const typed = { paidDays: toTyped(paidDays), otherAllow: toTyped(otherAllow) };
  const monthChanged = daily && (typed.paidDays !== row.typedPaidDays || typed.otherAllow !== row.typedOtherAllow);
  const daysWrong = typed.paidDays !== null && (typed.paidDays > view.people.find((entry) => entry.id === row.id)!.codes.length || typed.paidDays * 2 % 1 !== 0);
  const changed = details.changed || monthChanged;
  const message = details.message ?? (daysWrong ? 'Paid days go in halves, up to the days in the month.' : undefined);
  const saving = busy !== null || details.busy;

  const save = async () => {
    if (!changed || message) return;
    if (!(await details.save(monthChanged ? undefined : 'Details saved'))) return;
    if (monthChanged && !(await act('people', { action: 'people', people: [{ employeeId: row.id, ...typed }] }, 'Paid days and allowance saved'))) return;
    if (!monthChanged) await reload();
    onClose();
  };

  return (
    <HrThemedDialog
      open onOpenChange={(next) => !next && onClose()} preventClose={saving} size="xl" bodyClassName={BODY} eyebrow={COMPLIANCE_EYEBROW} title={row.name} subtitle={[row.empId, row.designation, SKILL_LABEL[row.skill as Skill]].filter(Boolean).join(' · ')}
      onSubmit={save} message={message ?? (row.missing.length ? `Missing: ${row.missing.map((key) => PERSON_LABEL[key as PersonField]).join(', ')}` : undefined)} messageTone={message ? 'error' : 'warn'}
      actions={canEditDetails ? <DialogActions onCancel={onClose} busy={saving} disabled={!changed || Boolean(message)} label="Save" icon={<Save className="h-4 w-4" />} /> : <Button type="button" variant="outline" onClick={onClose}>Close</Button>}
    >
      <HrDialogSections columns={2}>
        <HrDialogSection
          icon={CalendarDays} title={`Attendance · ${count(row.present, 'day')} present`} tone="blue" columns={1} wide
          actions={row.byHand && canEdit ? <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => { onClose(); go('attendance'); }}>Mark attendance</Button> : undefined}
        >
          <ol className="flex flex-wrap gap-1">
            {row.codes.map((code, index) => (
              <li key={index} title={codeTitle(code)} className={cn('grid h-10 w-9 place-items-center rounded-md border text-center text-[10px] leading-tight', CODE_LOOK[code] ?? (code ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-dashed border-slate-200 text-slate-400'))}>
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
        <HrDialogSection icon={Banknote} title={row.fromPayslip ? 'Pay · from the greytHR payslip' : 'Pay · worked out from attendance'} tone="mint" columns={1} wide>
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
        {details.sections}
      </HrDialogSections>
    </HrThemedDialog>
  );
}
