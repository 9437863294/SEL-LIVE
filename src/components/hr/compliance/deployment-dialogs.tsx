'use client';

/** Putting people on a PO, employees or labour, and changing the terms of one of them. */

import { useMemo, useState } from 'react';
import { Banknote, CalendarDays, HardHat, Plus, Save, Trash2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { deploymentPatchSchema, deploySchema, labourSchema } from '@/lib/compliance/schemas';
import type { ComplianceOrder, Deployment, LabourProfile } from '@/lib/compliance/types';
import { hrChoiceCardClass, HrDialogSection, HrDialogSections, HrThemedDialog } from '../hr-dialog-kit';
import { HrPeoplePicker } from '../hr-form-kit';
import { HrLoader } from '../hr-ui';
import { apiSend, useLoad, type Bootstrap, type DeploymentRow, type EmployeeOption } from './api';
import { BODY, ChoiceField, COMPLIANCE_EYEBROW, count, DialogActions, LoadError, NumberField, problemsOf, TextField, toNumber, useAction } from './kit';
import { PayFields, PayPreview, payDraftOf, payTermsOf, SKILL_CHOICES, WAGES, type PayDraft } from './pay-terms';
import { fieldsUnder, LabourFields, PersonFields, usePersonDetails, type PersonDraft } from './person-details';

const GROUPS = [{ value: 'employee', label: 'Employees' }, { value: 'labour', label: 'Labour' }];
interface Choices { employees: EmployeeOption[]; nextLabourNo: string }
type Mode = 'list' | 'labour';
const MODES: Array<{ value: Mode; label: string; hint: string }> = [
  { value: 'list', label: 'Choose from the list', hint: 'Our employees, and labour already added' },
  { value: 'labour', label: 'Add new labour', hint: 'Somebody who is not in greytHR' },
];

export function DeployDialog({ order, deployed, onClose, onSaved, onAdded }: { order: ComplianceOrder; deployed: DeploymentRow[]; onClose: () => void; onSaved: () => void; /** One was added and the dialog stays open for the next. */ onAdded: () => void }) {
  const action = useAction();
  const { data, error, reload } = useLoad<Choices>('employees');
  const [mode, setMode] = useState<Mode>('list');
  const pick = usePick(order, deployed, data, action, onSaved);
  const labour = useNewLabour(order, data?.nextLabourNo, action, onSaved, () => { onAdded(); void reload(); });
  const { message, tone, submit, actions } = mode === 'list' ? pick : labour;
  const busy = action.busy !== null;
  return (
    <HrThemedDialog
      open onOpenChange={(open) => !open && onClose()} preventClose={busy} size="xl" bodyClassName={BODY} eyebrow={COMPLIANCE_EYEBROW} title="Add people" subtitle={`They join ${order.shortName}. Everything here can be changed afterwards.`}
      onSubmit={submit} message={message} messageTone={tone} actions={actions(onClose, busy)} aside={mode === 'labour' ? <PayPreview key={labour.pay.wageType} order={order} draft={labour.pay} /> : undefined}
    >
      <div role="radiogroup" aria-label="Who to add" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {MODES.map((entry) => (
          <button key={entry.value} type="button" role="radio" aria-checked={mode === entry.value} disabled={busy} onClick={() => setMode(entry.value)} className={hrChoiceCardClass(mode === entry.value)}>
            <span className="block text-sm font-semibold text-[#25263e]">{entry.label}</span>
            <span className="block text-xs text-[#777c91]">{entry.hint}</span>
          </button>
        ))}
      </div>
      {mode === 'labour' ? labour.sections : (
        <>
          {pick.terms}
          <HrDialogSection icon={Users} title="People" columns={1}>
            {error ? <LoadError message={error} onRetry={reload} /> : !data ? <HrLoader label="Loading people…" /> : pick.picker}
          </HrDialogSection>
        </>
      )}
    </HrThemedDialog>
  );
}

/** Several people from the list at once, on the same terms. */
function usePick(order: ComplianceOrder, deployed: DeploymentRow[], data: Choices | null, { run }: ReturnType<typeof useAction>, onSaved: () => void) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [draft, setDraft] = useState({ from: order.startDate, group: 'employee', wageType: 'monthly', skill: '' });
  // Someone still here cannot be added again; someone whose period has ended can come back.
  const people = useMemo(() => {
    const here = new Set(deployed.filter((entry) => !entry.to).map((entry) => entry.employeeId));
    return (data?.employees ?? []).filter((entry) => !here.has(entry.id)).map((entry) => ({ id: entry.id, name: entry.name, employeeNo: entry.employeeNo, employeeId: entry.employeeNo, designation: [entry.designation, entry.labour ? 'Labour' : entry.working ? '' : 'has left'].filter(Boolean).join(' · ') }));
  }, [data, deployed]);
  const value = { ...draft, employeeIds: chosen };
  const problem = Object.values(problemsOf(deploySchema, value))[0];
  const set = (key: keyof typeof draft) => (text: string) => setDraft((now) => ({ ...now, [key]: text }));
  return {
    message: problem ?? `${count(chosen.length, 'person', 'people')} will be added.`, tone: problem ? 'muted' as const : 'ok' as const,
    submit: async () => {
      if (problem) return;
      const result = await run('save', () => apiSend<{ added: number; skipped: string[] }>('POST', `orders/${order.id}/deployments`, value), (done) => `${count(done.added, 'person', 'people')} added${done.skipped.length ? `, ${done.skipped.length} already here in those dates` : ''}`);
      if (result) onSaved();
    },
    actions: (onClose: () => void, busy: boolean) => <DialogActions onCancel={onClose} busy={busy} disabled={Boolean(problem)} label="Add people" icon={<Users className="h-4 w-4" />} />,
    terms: (
      <HrDialogSection icon={CalendarDays} title="Terms" tone="blue" tip="The same for everyone chosen. Labour that was on another purchase order keeps its terms from there; only the date is used.">
        <TextField label="From" required type="date" value={draft.from} onChange={set('from')} />
        <ChoiceField label="Skill category" value={draft.skill} onChange={set('skill')} choices={SKILL_CHOICES} none="Set later" />
        <ChoiceField label="Form D sheet" required value={draft.group} onChange={set('group')} choices={GROUPS} />
        <ChoiceField label="Wages" required value={draft.wageType} onChange={set('wageType')} choices={WAGES} />
      </HrDialogSection>
    ),
    picker: <HrPeoplePicker people={people} value={chosen} onChange={setChosen} />,
  };
}

const NEW_LABOUR: LabourProfile = { name: '', labourNo: '', designation: '' };

/** One labourer: who they are, what they are paid, and what the registers print about them. */
function useNewLabour(order: ComplianceOrder, nextNo: string | undefined, { run, fields }: ReturnType<typeof useAction>, onSaved: () => void, onAdded: () => void) {
  const [who, setWho] = useState(NEW_LABOUR);
  const [details, setDetails] = useState<PersonDraft>({});
  const [place, setPlace] = useState({ from: order.startDate, group: 'labour' });
  const [pay, setPay] = useState<PayDraft>(() => payDraftOf());
  const value = { labour: who, details, terms: { ...place, ...payTermsOf(pay) } };
  const invalid = problemsOf(labourSchema, value);
  const problem = Object.values(invalid)[0];
  // An empty name is what the message is for; a box is marked wrong once it holds something wrong.
  const wrong = Object.fromEntries(Object.entries(invalid).filter(([path]) => path !== 'labour.name' && path !== 'terms.skill' && path !== 'terms.salary.basic'));
  const problems = fieldsUnder({ ...fields, ...wrong }, 'labour', 'details', 'terms');
  const add = async (another: boolean) => {
    if (problem) return;
    const saved = await run(another ? 'another' : 'save', () => apiSend<{ labourNo: string }>('POST', `orders/${order.id}/labour`, value), (done) => `${who.name.trim()} added as ${done.labourNo}`);
    if (!saved) return;
    if (!another) return onSaved();
    // The next one usually joins on the same terms, so only what is this person's own is cleared.
    setWho({ ...NEW_LABOUR, designation: who.designation });
    setDetails({ location: details.location, workType: details.workType, district: details.district });
    onAdded();
  };
  return {
    pay, message: problem ?? `${who.name.trim()} will be added.`, tone: problem ? 'muted' as const : 'ok' as const, submit: () => add(false),
    actions: (onClose: () => void, running: boolean) => (
      <DialogActions
        onCancel={onClose} busy={running} disabled={Boolean(problem)} label="Add labour" icon={<HardHat className="h-4 w-4" />}
        between={<Button type="button" variant="outline" className="gap-1.5" disabled={Boolean(problem) || running} onClick={() => add(true)}><Plus className="h-4 w-4" /> Add and start another</Button>}
      />
    ),
    sections: (
      <>
        <HrDialogSection icon={HardHat} title="Labourer" tone="aqua" columns={3}>
          <LabourFields value={who} onChange={(part) => setWho((now) => ({ ...now, ...part }))} problems={problems} nextNo={nextNo ?? 'Next free number'} />
        </HrDialogSection>
        <HrDialogSection icon={CalendarDays} title="On this purchase order" tone="blue">
          <TextField label="From" required type="date" value={place.from} error={problems.from} onChange={(from) => setPlace((now) => ({ ...now, from }))} tip="Attendance is marked by hand from this day, in each month's Attendance tab." />
          <ChoiceField label="Form D sheet" required value={place.group} onChange={(group) => setPlace((now) => ({ ...now, group }))} choices={GROUPS} />
        </HrDialogSection>
        <HrDialogSection icon={Banknote} title="Pay" tone="mint"><PayFields order={order} draft={pay} set={(part) => setPay((now) => ({ ...now, ...part }))} problems={problems} /></HrDialogSection>
        <HrDialogSections columns={2}><PersonFields values={details} onChange={(key, text) => setDetails((now) => ({ ...now, [key]: text }))} problems={problems} /></HrDialogSections>
      </>
    ),
  };
}

export function DeploymentDialog({ order, deployment, rights, onClose, onSaved }: { order: ComplianceOrder; deployment: DeploymentRow; rights: Bootstrap['rights']; onClose: () => void; onSaved: () => void }) {
  const { busy, run, fields } = useAction();
  const details = usePersonDetails(deployment.employeeId, rights);
  const { labour } = deployment;
  const [removing, setRemoving] = useState(false);
  const [draft, setDraft] = useState(() => ({ from: deployment.from, to: deployment.to ?? '', serial: String(deployment.serial), group: deployment.group as string, paySource: deployment.paySource as string, attendance: deployment.attendance ?? 'greythr' }));
  const [pay, setPay] = useState<PayDraft>(() => payDraftOf(deployment));
  const set = (key: keyof typeof draft) => (text: string) => setDraft((now) => ({ ...now, [key]: text }));
  const value = {
    ...payTermsOf(pay), from: draft.from, to: draft.to || null, serial: toNumber(draft.serial), group: draft.group as Deployment['group'], paySource: draft.paySource as Deployment['paySource'], attendance: draft.attendance as Deployment['attendance'],
  };
  const invalid = problemsOf(deploymentPatchSchema, value);
  const problems = { ...fields, ...invalid };
  const message = Object.values(invalid)[0] ?? details.message;
  const running = busy !== null || details.busy;
  // Somebody greytHR pays has nothing to work out, unless a salary is kept here for a month without a payslip.
  const paidHere = labour || draft.paySource === 'rules' || Boolean(value.salary.basic);
  const save = async () => {
    if (message) return;
    // The person first: if that is refused, the dialog stays with everything still in it.
    if (await details.save() && await run('save', () => apiSend('PATCH', `deployments/${deployment.id}`, value), 'Saved')) onSaved();
  };
  return (
    <>
      <HrThemedDialog
        open onOpenChange={(open) => !open && onClose()} preventClose={running} size="xl" bodyClassName={BODY} eyebrow={COMPLIANCE_EYEBROW} title={deployment.employeeName} subtitle={[deployment.employeeNo, deployment.designation].filter(Boolean).join(' · ')}
        onSubmit={save} message={message} messageTone="error" aside={paidHere ? <PayPreview key={pay.wageType} order={order} draft={pay} /> : undefined}
        actions={
          <>
            <Button type="button" variant="outline" className="gap-1.5 text-rose-700" disabled={running} onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4" /> Remove</Button>
            <DialogActions onCancel={onClose} busy={running} disabled={Boolean(message)} label="Save" icon={<Save className="h-4 w-4" />} />
          </>
        }
      >
        <HrDialogSections columns={2}>
          <HrDialogSection icon={CalendarDays} title="On this purchase order" tone="blue">
            <TextField label="From" required type="date" value={draft.from} error={problems.from} onChange={set('from')} />
            <TextField label="Last day" type="date" min={draft.from} value={draft.to} error={problems.to} onChange={set('to')} tip="Leave empty while the person is still on this purchase order." />
            <NumberField label="Serial number" required value={draft.serial} error={problems.serial} onChange={set('serial')} tip="The order of people in the registers." />
            <ChoiceField label="Form D sheet" required value={draft.group} onChange={set('group')} choices={GROUPS} />
            {!labour && (
              <>
                <ChoiceField label="Attendance comes from" required value={draft.attendance} onChange={set('attendance')} choices={[{ value: 'greythr', label: 'greytHR' }, { value: 'manual', label: 'Marked here' }]} tip="Marked here means by hand, in each month's Attendance tab." />
                <ChoiceField label="Pay comes from" required value={draft.paySource} onChange={set('paySource')} choices={[{ value: 'greythr', label: 'The greytHR payslip' }, { value: 'rules', label: 'The terms here' }]} tip="A greytHR payslip is printed as it was paid. In a month without one, pay is worked out from the terms here and attendance." />
              </>
            )}
          </HrDialogSection>
          <HrDialogSection icon={Banknote} title="Pay" tone="mint"><PayFields order={order} draft={pay} set={(part) => setPay((now) => ({ ...now, ...part }))} problems={problems} onlyWithoutPayslip={!labour && draft.paySource === 'greythr'} /></HrDialogSection>
          {details.sections}
        </HrDialogSections>
      </HrThemedDialog>
      <ConfirmDialog
        open={removing} onOpenChange={setRemoving} destructive loading={busy !== null} title={`Remove ${deployment.employeeName}?`} confirmLabel="Remove"
        description={`Only for somebody added by mistake: they disappear from every month that is not submitted.${labour ? ' If they are on no other purchase order, their details are deleted too.' : ''} For somebody who has left, give a last day instead.`}
        onConfirm={async () => { if (await run('remove', () => apiSend('DELETE', `deployments/${deployment.id}`), 'Removed from this purchase order')) onSaved(); }}
      />
    </>
  );
}
