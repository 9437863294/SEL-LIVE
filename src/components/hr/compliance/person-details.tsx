'use client';

/** What the registers print about a person: the same fields for an employee, a labourer, and one being added. */

import { useState, type ReactNode } from 'react';
import { Contact, Eye, HardHat, Loader2, MapPin } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { labourProfileSchema, personSchema } from '@/lib/compliance/schemas';
import { PERSON_FIELDS, PERSON_LABEL, type LabourProfile, type PersonField } from '@/lib/compliance/types';
import { HrDialogSection } from '../hr-dialog-kit';
import { HrLoader } from '../hr-ui';
import { apiGet, apiSend, useLoad, type PersonDetail } from './api';
import { ChoiceField, LoadError, problemsOf, TextField, useAction } from './kit';

/** Where each field is typed; the rest are text. */
const DATES = new Set<PersonField>(['dob', 'doj']);
const HOME: PersonField[] = ['village', 'policeStation', 'district', 'address'];

export type PersonDraft = Partial<Record<PersonField, string>>;
interface FieldParts { label: string; value: string; error?: string; disabled: boolean; tip?: ReactNode; onChange: (value: string) => void }

/** The two groups of fields. `aadhaar` replaces that one field, whose number is never on the screen by itself. */
export function PersonFields({ values, onChange, problems, disabled = false, tipOf, aadhaar, actions }: {
  values: PersonDraft; onChange: (key: PersonField, value: string) => void; problems: Record<string, string>; disabled?: boolean; tipOf?: (key: PersonField) => string | undefined; aadhaar?: (parts: FieldParts) => ReactNode; actions?: ReactNode;
}) {
  const field = (key: PersonField) => {
    const parts: FieldParts = { label: PERSON_LABEL[key], value: values[key] ?? '', error: problems[key], disabled, tip: tipOf?.(key), onChange: (value) => onChange(key, value) };
    if (key === 'sex') return <ChoiceField key={key} {...parts} none="Not set" choices={[{ value: 'MALE', label: 'Male' }, { value: 'FEMALE', label: 'Female' }]} />;
    if (key === 'aadhaar' && aadhaar) return <div key={key} className="min-w-0">{aadhaar(parts)}</div>;
    return <TextField key={key} {...parts} type={DATES.has(key) ? 'date' : 'text'} multiline={key === 'address'} className={key === 'address' ? 'sm:col-span-2' : undefined} />;
  };
  return (
    <>
      <HrDialogSection icon={Contact} title="Printed on the registers" tone="violet" actions={actions}>{PERSON_FIELDS.filter((key) => !HOME.includes(key)).map(field)}</HrDialogSection>
      <HrDialogSection icon={MapPin} title="Home address, for Form 12" tone="amber">{HOME.map(field)}</HrDialogSection>
    </>
  );
}

/** A labourer's name, number and designation, which for an employee come from greytHR. */
export function LabourFields({ value, onChange, problems, disabled = false, nextNo }: { value: LabourProfile; onChange: (part: Partial<LabourProfile>) => void; problems: Record<string, string>; disabled?: boolean; /** Given to somebody new who is typed no number. */ nextNo?: string }) {
  return (
    <>
      <TextField label="Name" required value={value.name} disabled={disabled} error={problems.name} onChange={(name) => onChange({ name })} />
      <TextField label="Labour number" required={!nextNo} value={value.labourNo} disabled={disabled} error={problems.labourNo} onChange={(labourNo) => onChange({ labourNo })} placeholder={nextNo} tip={nextNo ? 'Printed as the employee number. Leave empty to use the next free one.' : 'Printed as the employee number.'} />
      <TextField label="Designation" value={value.designation} disabled={disabled} error={problems.designation} onChange={(designation) => onChange({ designation })} />
    </>
  );
}

/** The server names a field by where it sat in the request; the forms, by its own name. */
export const fieldsUnder = (fields: Record<string, string>, ...parts: string[]) =>
  Object.fromEntries(Object.entries(fields).flatMap(([path, message]) => { const part = parts.find((entry) => path.startsWith(`${entry}.`)); return part ? [[path.slice(part.length + 1), message]] : [[path, message]]; }));

/** One saved person's details, loaded and edited inside a dialog that saves them with whatever else it holds. */
export function usePersonDetails(personId: string, rights: { edit: boolean; aadhaar: boolean }) {
  const { data, error, reload } = useLoad<{ person: PersonDetail }>(`people/${personId}`);
  const { busy, run, fields } = useAction();
  const [draft, setDraft] = useState<PersonDraft>({});
  const [profile, setProfile] = useState<Partial<LabourProfile>>({});
  const [shownAadhaar, setShownAadhaar] = useState<string | null>(null);
  const person = data?.person;
  const saved: LabourProfile = { name: person?.name ?? '', labourNo: person?.employeeNo ?? '', designation: person?.designation ?? '' };
  const labour = { ...saved, ...profile };
  const labourChanged = Boolean(person?.labour) && JSON.stringify(labour) !== JSON.stringify(saved);
  const changed = Object.keys(draft).length > 0 || labourChanged;
  const invalid = { ...problemsOf(personSchema, draft), ...(labourChanged ? problemsOf(labourProfileSchema, labour) : {}), ...(labourChanged && !labour.labourNo.trim() ? { labourNo: 'Labour number is required.' } : {}) };
  const problems = { ...fieldsUnder(fields, 'labour', 'details'), ...invalid };

  /** True when there was nothing to save, or it was saved. */
  const save = async (done?: string) => !changed || Boolean(await run('person', () => apiSend('PATCH', `people/${personId}`, { ...draft, ...(labourChanged ? { labour } : {}) }), done));
  const showAadhaar = async () => {
    const answer = await run('aadhaar', () => apiGet<{ person: PersonDetail }>(`people/${personId}?aadhaar=show`));
    if (answer) setShownAadhaar(answer.person.value.aadhaar || 'Not recorded');
  };

  const sections = error ? <div className="md:col-span-2"><LoadError message={error} onRetry={reload} /></div> : !person ? <div className="md:col-span-2"><HrLoader label="Loading details…" /></div> : (
    <>
      {person.labour && <HrDialogSection icon={HardHat} title="Labourer" tone="aqua" columns={3} wide><LabourFields value={labour} onChange={(part) => setProfile((now) => ({ ...now, ...part }))} problems={problems} disabled={!rights.edit} /></HrDialogSection>}
      <PersonFields
        values={{ ...person.value, aadhaar: '', ...draft }} problems={problems} disabled={!rights.edit}
        onChange={(key, value) => setDraft((now) => { const next = { ...now }; if (value === (key === 'aadhaar' ? '' : person.value[key])) delete next[key]; else next[key] = value; return next; })}
        tipOf={person.labour ? undefined : (key) => (person.typed[key] ? `Typed here. greytHR has ${person.greythr[key] || 'nothing'}; clear this to go back to it.` : person.greythr[key] ? 'From greytHR. What you type here is printed instead; greytHR does not change.' : undefined)}
        actions={rights.aadhaar && person.value.aadhaar && !shownAadhaar ? <Button type="button" size="sm" variant="ghost" className="h-7 gap-1.5" disabled={busy !== null} onClick={showAadhaar}>{busy === 'aadhaar' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />} Show Aadhaar</Button> : undefined}
        aadhaar={(parts) => {
          // Its box starts empty, so emptying it cannot mean "clear": that has a button of its own.
          const own = Boolean(person.typed.aadhaar);
          const cleared = draft.aadhaar === '';
          const tip = own ? (person.labour ? 'Type a new number to replace it.' : `Typed here. greytHR has ${person.greythr.aadhaar || 'nothing'}. Type a new number to replace it.`) : parts.tip;
          return (
            <>
              <TextField {...parts} tip={tip} placeholder={cleared ? (person.labour ? 'Will be removed' : `greytHR's: ${person.greythr.aadhaar || 'nothing'}`) : shownAadhaar ?? (person.value.aadhaar || 'Not recorded')} />
              {own && rights.edit && !cleared && <Button type="button" variant="link" className="h-auto p-0 text-xs" onClick={() => setDraft((now) => ({ ...now, aadhaar: '' }))}>Remove the {person.labour ? 'saved' : 'typed'} number</Button>}
            </>
          );
        }}
      />
    </>
  );
  return { person, busy: busy !== null, changed, message: Object.values(invalid)[0], save, sections };
}
