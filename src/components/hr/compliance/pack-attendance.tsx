'use client';

/**
 * The month's attendance, day by day. What greytHR sent is only shown; labour, and employees whose
 * attendance is marked here, are filled in: choose a mark and click days, or type it on the keyboard.
 */

import { memo, useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { CalendarCheck, ClipboardPaste, Loader2, Save, Users, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { TableCard } from '@/components/shared/table-card';
import { countDays, MARK_CODES, MARK_LABEL } from '@/lib/compliance/attendance';
import { readAttendancePaste, type PastedMonth } from '@/lib/compliance/attendance-paste';
import { daysIn, excelDate, monthLabel, pad } from '@/lib/compliance/dates';
import { cn } from '@/lib/utils';
import { HR_DIALOG_FIELD, HrDialogHint, HrDialogSection, HrThemedDialog } from '../hr-dialog-kit';
import { HrEmptyState } from '../hr-ui';
import type { PersonRow } from './api';
import { CODE_LOOK, codeTitle, COMPLIANCE_EYEBROW, count, DialogActions, Field } from './kit';
import type { PackProps } from './pack';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** One key per mark; Backspace, Delete or space clears. */
const KEYS: Record<string, string> = { p: 'P', d: 'HD', a: 'A', w: 'WO', h: 'H', l: 'L', Backspace: '', Delete: '', ' ': '' };
const CLEAR = 'clear';
/** Marks not saved yet, by the day's place in the month. Only these are sent, so a colleague's days are left alone. */
type Unsaved = Record<number, string>;
const withUnsaved = (person: PersonRow, own: Unsaved | undefined) => (own ? person.codes.map((code, index) => own[index] ?? code) : person.codes);

export function PackAttendance({ view, boot, canEdit, busy, act, go, report }: PackProps) {
  const { month } = view.pack;
  const [draft, setDraft] = useState<Record<string, Unsaved>>({});
  const [brush, setBrush] = useState<string>('P');
  const [weeklyOff, setWeeklyOff] = useState('0');
  const [pasting, setPasting] = useState(false);
  const grid = useRef<HTMLTableElement>(null);

  const days = Array.from({ length: daysIn(month) }, (_, index) => ({ index, date: `${month}-${pad(index + 1)}`, weekday: excelDate(`${month}-${pad(index + 1)}`).getUTCDay() }));
  const known = days.filter((day) => day.date <= boot.today).length;
  const marked = view.people.filter((person) => person.byHand && canEdit);
  // Those to be filled in come first; the rest are there to be read.
  const rows = [...marked, ...view.people.filter((person) => !marked.includes(person))];
  const changed = marked.filter((person) => withUnsaved(person, draft[person.id]).join() !== person.codes.join());
  const unsaved = changed.length;
  useEffect(() => report('attendance', unsaved), [report, unsaved]);

  /** Marks some days of some people, leaving out days they were not on this PO and days still to come. */
  const mark = useCallback((entries: ReadonlyArray<{ person: PersonRow; code: (index: number, now: string) => string }>) => setDraft((all) => {
    const next = { ...all };
    for (const { person, code } of entries) {
      const own = { ...next[person.id] };
      person.codes.forEach((saved, index) => {
        if (!person.onOrder[index] || index >= known) return;
        const to = code(index, own[index] ?? saved);
        if (to === saved) delete own[index];
        else own[index] = to;
      });
      next[person.id] = own;
    }
    return next;
  }), [known]);
  const setOne = useCallback((person: PersonRow, at: number, code: string) => mark([{ person, code: (index, now) => (index === at ? code : now) }]), [mark]);
  const chosen = brush === CLEAR ? '' : brush;

  const fillEmpty = () => mark(marked.map((person) => ({ person, code: (index, now) => now || (String(days[index].weekday) === weeklyOff ? 'WO' : 'P') })));
  const wholeDay = (at: number) => mark(marked.map((person) => ({ person, code: (index, now) => (index === at ? chosen : now) })));
  const takePasted = (rows: PastedMonth[]) => {
    const pasted = new Map(rows.map((row) => [row.employeeId, row.codes]));
    mark(marked.filter((person) => pasted.has(person.id)).map((person) => ({ person, code: (index, now) => pasted.get(person.id)![index] || now })));
  };
  const save = async () => {
    const sent = Object.fromEntries(changed.map((person) => [person.id, draft[person.id]]));
    // Only what was sent is done with: a day marked while it was saving is still waiting to be saved.
    if (await act('attendance', { action: 'attendance', rows: Object.entries(sent).map(([employeeId, own]) => ({ employeeId, days: Object.fromEntries(Object.entries(own).map(([index, code]) => [Number(index) + 1, code])) })) }, 'Attendance saved')) setDraft((now) => Object.fromEntries(Object.entries(now).filter(([id, own]) => own !== sent[id])));
  };

  const focusCell = useCallback((row: number, day: number) => grid.current?.querySelector<HTMLElement>(`[data-cell="${row}-${day}"]`)?.focus(), []);

  if (!view.people.length) return <TableCard title="Attendance"><HrEmptyState icon={Users} title="Nobody is deployed this month" action={boot.rights.setup && canEdit ? <Button size="sm" onClick={() => go('setup')}>Open its setup</Button> : undefined} /></TableCard>;
  return (
    <>
      <TableCard
        title="Attendance" count={view.people.length} icon={CalendarCheck} descriptionAs="info"
        description={marked.length ? 'Choose a mark, then click days; a day’s number marks everyone. On a keyboard: P present, D half day, A absent, W weekly off, H holiday, L leave, Backspace clears, arrows move. Rows without boxes come from greytHR.' : 'As it is printed in the registers.'}
        actions={marked.length > 0 ? (
          <>
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setPasting(true)}><ClipboardPaste className="h-3.5 w-3.5" /> Paste from Excel</Button>
            <Button size="sm" className="gap-1.5" disabled={!changed.length || busy !== null} onClick={save}>{busy === 'attendance' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} {changed.length ? `Save ${changed.length}` : 'Save'}</Button>
          </>
        ) : undefined}
      >
        {marked.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-3 py-2.5">
            <div role="radiogroup" aria-label="Mark with" className="flex flex-wrap gap-1">
              {[...MARK_CODES, CLEAR].map((code) => (
                <button key={code} type="button" role="radio" aria-checked={brush === code} onClick={() => setBrush(code)} className={cn('h-8 rounded-md border px-2 text-xs font-medium', brush === code ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300')}>
                  {code === CLEAR ? 'Clear' : <><strong>{code}</strong> <span className="hidden sm:inline">{MARK_LABEL[code as keyof typeof MARK_LABEL]}</span></>}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 sm:ml-auto">
              <Select value={weeklyOff} onValueChange={setWeeklyOff}>
                <SelectTrigger aria-label="Weekly off" className="h-8 w-[9.5rem] text-left text-xs [&>span]:truncate"><SelectValue /></SelectTrigger>
                <SelectContent>{WEEKDAYS.map((name, at) => <SelectItem key={name} value={String(at)}>{name} off</SelectItem>)}<SelectItem value="none">No weekly off</SelectItem></SelectContent>
              </Select>
              <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={fillEmpty}><Wand2 className="h-3.5 w-3.5" /> Fill empty days</Button>
            </div>
          </div>
        )}
        <div className="min-w-0 overflow-x-auto">
          <table ref={grid} className="w-full border-separate border-spacing-0 text-xs">
            <thead>
              <tr>
                <th scope="col" className="sticky left-0 z-10 min-w-[8.5rem] border-b border-r border-slate-200 bg-slate-50 px-3 py-2 text-left font-semibold text-slate-600 sm:min-w-[12rem]">Name</th>
                {days.map((day) => {
                  const label = <><span className="block text-[10px] font-normal">{WEEKDAYS[day.weekday].slice(0, 2)}</span>{day.index + 1}</>;
                  return (
                    <th key={day.index} scope="col" className={cn('border-b border-slate-200 bg-slate-50 p-0.5 text-center font-semibold tabular-nums text-slate-600', String(day.weekday) === weeklyOff && 'text-rose-700')}>
                      {marked.length > 0 && day.index < known ? <button type="button" title={`Mark everyone on day ${day.index + 1}`} aria-label={`Mark everyone on day ${day.index + 1}`} onClick={() => wholeDay(day.index)} className="w-full rounded px-1 py-0.5 hover:bg-indigo-100">{label}</button> : label}
                    </th>
                  );
                })}
                {['P', 'WO', 'H', 'L', 'A'].map((code) => <th key={code} scope="col" title={MARK_LABEL[code as keyof typeof MARK_LABEL]} className="border-b border-l border-slate-200 bg-slate-50 px-2 py-2 text-right font-semibold text-slate-600">{code}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((person, row) => <Row key={person.id} person={person} row={row} own={canEdit && person.byHand ? draft[person.id] : undefined} editable={canEdit && person.byHand} known={known} brush={chosen} setOne={setOne} focusCell={focusCell} />)}
            </tbody>
          </table>
        </div>
      </TableCard>
      {pasting && <PasteDialog people={marked} month={month} onClose={() => setPasting(false)} onUse={(rows) => { takePasted(rows); setPasting(false); }} />}
    </>
  );
}

const Row = memo(function Row({ person, row, own, editable, known, brush, setOne, focusCell }: {
  person: PersonRow; row: number; own: Unsaved | undefined; editable: boolean; known: number; brush: string; setOne: (person: PersonRow, day: number, code: string) => void; focusCell: (row: number, day: number) => void;
}) {
  // One stop per row for the Tab key; the arrows move along it.
  const [at, setAt] = useState(() => Math.max(0, person.onOrder.indexOf(true)));
  const codes = withUnsaved(person, own);
  const total = countDays(codes);
  const onKey = (event: KeyboardEvent, day: number) => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[key];
    if (step) { event.preventDefault(); focusCell(row + step[0], day + step[1]); return; }
    if (!Object.hasOwn(KEYS, key)) return;
    event.preventDefault();
    setOne(person, day, KEYS[key]);
    focusCell(row, day + 1);
  };
  return (
    <tr>
      <th scope="row" className="sticky left-0 z-10 max-w-[8.5rem] truncate border-b border-r border-slate-200 bg-white px-3 py-1 text-left font-medium text-slate-800 sm:max-w-[12rem]" title={`${person.name}, ${person.empId}`}>{person.name}</th>
      {codes.map((code, day) => {
        // The dark theme leaves a coloured box alone if any class on it ends in -300 or -500: keep to other shades here.
        const look = cn('grid h-8 w-8 place-items-center rounded-md border text-[11px] font-semibold', CODE_LOOK[code] ?? (code ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-dashed border-slate-200 text-slate-400'));
        const title = `${person.name}, day ${day + 1}: ${codeTitle(code)}`;
        const open = editable && person.onOrder[day] && day < known;
        return (
          <td key={day} className="border-b border-slate-100 p-0.5">
            {open ? (
              <button type="button" data-cell={`${row}-${day}`} tabIndex={day === at ? 0 : -1} title={title} aria-label={title} onFocus={() => setAt(day)} onClick={() => setOne(person, day, brush)} onKeyDown={(event) => onKey(event, day)} className={cn(look, 'hover:ring-2 hover:ring-indigo-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600')}>{code}</button>
            ) : code ? <span title={title} className={cn(look, 'opacity-90')}>{code}</span> : <span className="block h-8 w-8" />}
          </td>
        );
      })}
      {(['P', 'WO', 'H', 'L', 'A'] as const).map((code) => <td key={code} className="border-b border-l border-slate-100 px-2 text-right tabular-nums text-slate-700">{total[code]}</td>)}
    </tr>
  );
});

function PasteDialog({ people, month, onClose, onUse }: { people: PersonRow[]; month: string; onClose: () => void; onUse: (rows: PastedMonth[]) => void }) {
  const [text, setText] = useState('');
  const { rows, unmatched, unclear, unknown } = readAttendancePaste(text, people, daysIn(month));
  const doubts = unmatched.length + unclear.length + unknown.length;
  return (
    <HrThemedDialog
      open onOpenChange={(open) => !open && onClose()} size="md" eyebrow={COMPLIANCE_EYEBROW} title="Paste attendance" subtitle={`Copy the rows of ${monthLabel(month)} from Excel: labour number or name, then one cell for each day. Include the heading row with the day numbers. Empty cells change nothing.`}
      message={text.trim() ? `${count(rows.length, 'person', 'people')} matched${unmatched.length + unclear.length ? `, ${count(unmatched.length + unclear.length, 'line')} not used` : ''}. Nothing is saved until you press Save.` : undefined} messageTone={doubts ? 'warn' : 'ok'} onSubmit={() => { if (rows.length) onUse(rows); }}
      actions={<DialogActions onCancel={onClose} busy={false} disabled={!rows.length} label="Fill in" icon={<ClipboardPaste className="h-4 w-4" />} />}
    >
      <HrDialogSection icon={ClipboardPaste} title="From Excel" tone="blue" columns={1}>
        <Field label="Rows from Excel" tip="P, HD, A, WO, H and L are read, and the usual other spellings, such as AB, PH, CL and W/O."><Textarea aria-label="Rows from Excel" rows={9} value={text} onChange={(event) => setText(event.target.value)} placeholder={'L-001\tP\tP\tA\tWO\tP'} className={cn(HR_DIALOG_FIELD, 'font-mono text-xs')} /></Field>
      </HrDialogSection>
      {unknown.length > 0 && <HrDialogHint title="Not attendance codes, so those days stay as they are"><p className="break-words">{unknown.slice(0, 20).join(', ')}</p></HrDialogHint>}
      {unclear.length > 0 && <HrDialogHint title="Not clear which day these start on"><p>Copy the heading row with the day numbers too.</p><ul className="mt-1 space-y-0.5">{unclear.slice(0, 6).map((line, index) => <li key={index} className="truncate">{line}</li>)}</ul></HrDialogHint>}
      {unmatched.length > 0 && <HrDialogHint title="Not matched"><ul className="space-y-0.5">{unmatched.slice(0, 12).map((line, index) => <li key={index} className="truncate">{line}</li>)}</ul>{unmatched.length > 12 && <p>and {unmatched.length - 12} more</p>}</HrDialogHint>}
    </HrThemedDialog>
  );
}
