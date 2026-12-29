'use client';

/** HR Settings › Labour compliance: how greytHR's names map to the registers, challan reading and the due warning. */

import { useState } from 'react';
import { Loader2, Plus, Save, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { StatusBadge } from '@/components/shared/status-badge';
import { DAY_CODE_LABEL, DAY_CODES, DEFAULT_ATTENDANCE_MAP, type DayCode } from '@/lib/compliance/attendance';
import { guessPayColumn, PAY_COLUMN_LABEL, PAY_COLUMNS, type PayColumn } from '@/lib/compliance/pay';
import { settingsSchema } from '@/lib/compliance/schemas';
import { HrAccessDenied, HrLoader, HrSection } from '../hr-ui';
import { apiSend, useLoad, type Bootstrap } from './api';
import { LoadError, NumberField, PageFields, problemsOf, toNumber, useAction } from './kit';

export function ComplianceSettingsTab() {
  const { data, error, reload } = useLoad<Bootstrap>('bootstrap');
  if (error) return <LoadError message={error} onRetry={reload} />;
  if (!data) return <HrLoader label="Loading compliance settings…" />;
  if (!data.rights.setup) return <HrAccessDenied what="Labour Compliance settings" />;
  return <Settings saved={data.settings} onSaved={reload} />;
}

function Settings({ saved, onSaved }: { saved: Bootstrap['settings']; onSaved: () => void }) {
  const { busy, run } = useAction();
  const [payItems, setPayItems] = useState(saved.payItems);
  const [attendance, setAttendance] = useState(saved.attendance);
  const [challanReading, setChallanReading] = useState(saved.challanReading);
  const [dueSoonDays, setDueSoonDays] = useState(String(saved.dueSoonDays));
  const [code, setCode] = useState('');
  /** Codes added here that have no meaning chosen yet. */
  const [added, setAdded] = useState<string[]>([]);

  const items = [...new Set([...Object.keys(saved.seenPayItems), ...Object.keys(payItems)])].sort();
  const codes = [...new Set([...Object.keys(attendance), ...saved.seenCodes, ...added])].sort();
  const others = { challanReading, dueSoonDays: toNumber(dueSoonDays) };
  const problems = problemsOf(settingsSchema, others);
  const same = (now: object, before: object) => JSON.stringify(Object.entries(now).sort()) === JSON.stringify(Object.entries(before).sort());
  /** Each section saves only its own part, so saving one never writes a change still being made in another. */
  const saveButton = (section: string, part: object, unchanged: boolean, label: string) => (
    <Button size="sm" className="gap-1.5" disabled={unchanged || busy !== null} onClick={async () => { if (await run(`save-${section}`, () => apiSend('POST', 'settings', part), `${label} saved`)) onSaved(); }}>
      {busy === `save-${section}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save
    </Button>
  );
  const addCode = () => { const next = code.trim().toUpperCase(); if (next && !codes.includes(next)) setAdded((now) => [...now, next]); setCode(''); };
  const dropCode = (entry: string) => { setAdded((now) => now.filter((item) => item !== entry)); setAttendance((now) => Object.fromEntries(Object.entries(now).filter(([key]) => key !== entry))); };

  return (
    <PageFields>
      <div className="space-y-3">
        <HrSection title="greytHR pay items" tip="Which Form A column each line of a greytHR payslip is printed in. An item is placed by its name unless you choose a column here." actions={saveButton('pay', { payItems }, same(payItems, saved.payItems), 'Pay items')}>
          {!items.length ? <p className="text-sm text-muted-foreground">The items appear here after a month has been fetched from greytHR.</p> : (
            <ul className="grid grid-cols-1 gap-2 lg:grid-cols-2">
              {items.map((item) => {
                const guess = guessPayColumn(item, saved.seenPayItems[item] ?? 'INCOME');
                const chosen = payItems[item];
                return (
                  <li key={item} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                    <span className="min-w-0 flex-1 basis-[9rem] break-words text-sm font-medium text-slate-800">{item}</span>
                    {!chosen && !guess && <StatusBadge tone="danger">No column</StatusBadge>}
                    <Select value={chosen ?? 'auto'} onValueChange={(next) => setPayItems((now) => { const { [item]: _old, ...rest } = now; return next === 'auto' ? rest : { ...rest, [item]: next as PayColumn }; })}>
                      <SelectTrigger aria-label={`Column for ${item}`} className="h-9 w-[15rem] text-left [&>span]:truncate"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">{guess ? `By name: ${PAY_COLUMN_LABEL[guess]}` : 'Choose a column'}</SelectItem>
                        {PAY_COLUMNS.map((column) => <SelectItem key={column} value={column}>{PAY_COLUMN_LABEL[column]}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </li>
                );
              })}
            </ul>
          )}
        </HrSection>
        <HrSection title="greytHR attendance codes" tip="What each greytHR code is printed as. A half day present and half absent is printed HD." actions={saveButton('codes', { attendance }, same(attendance, saved.attendance), 'Attendance codes')}>
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {codes.map((entry) => (
              <li key={entry} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                <span className="min-w-0 flex-1 text-sm font-medium text-slate-800">{entry}</span>
                <Select value={attendance[entry] ?? ''} onValueChange={(next) => setAttendance((now) => ({ ...now, [entry]: next as DayCode }))}>
                  <SelectTrigger aria-label={`Meaning of ${entry}`} className="h-9 w-[10rem] text-left [&>span]:truncate"><SelectValue placeholder="Choose…" /></SelectTrigger>
                  <SelectContent>{DAY_CODES.map((day) => <SelectItem key={day} value={day}>{DAY_CODE_LABEL[day]} ({day})</SelectItem>)}</SelectContent>
                </Select>
                {!(entry in DEFAULT_ATTENDANCE_MAP) && !saved.seenCodes.includes(entry) && <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" aria-label={`Remove code ${entry}`} onClick={() => dropCode(entry)}><X className="h-4 w-4" /></Button>}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-center gap-2">
            <Input aria-label="Another greytHR code" value={code} maxLength={20} placeholder="Another code" className="h-9 w-[10rem]" onChange={(event) => setCode(event.target.value)} />
            <Button size="sm" variant="outline" className="gap-1.5" disabled={!code.trim()} onClick={addCode}><Plus className="h-3.5 w-3.5" /> Add code</Button>
          </div>
        </HrSection>
        <HrSection title="Challans and reminders" actions={saveButton('others', others, same(others, { challanReading: saved.challanReading, dueSoonDays: saved.dueSoonDays }) || Object.keys(problems).length > 0, 'Challans and reminders')}>
          <div className="space-y-3">
            <label className="flex items-start justify-between gap-4 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
              <span className="min-w-0">
                <span className="block text-sm font-medium text-slate-800">Read PF and ESIC challans with AI</span>
                <span className="mt-0.5 block text-[11px] text-muted-foreground">Sends the attached challan to Claude to fill in its number, amounts and date. Other documents are never sent.</span>
              </span>
              <Switch checked={challanReading} onCheckedChange={setChallanReading} />
            </label>
            <NumberField label="Show as due soon this many days before" value={dueSoonDays} error={problems.dueSoonDays} onChange={setDueSoonDays} className="sm:max-w-[18rem]" />
          </div>
        </HrSection>
      </div>
    </PageFields>
  );
}
