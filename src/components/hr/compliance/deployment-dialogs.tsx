'use client';

/** Putting people on a PO, several at once, and changing the terms of one of them. */

import { useMemo, useState } from 'react';
import { Banknote, CalendarDays, Save, Trash2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { deploymentPatchSchema, deploySchema } from '@/lib/compliance/schemas';
import { SALARY_PARTS, SKILL_LABEL, SKILLS, type ComplianceOrder, type Deployment, type SalaryPart, type Skill } from '@/lib/compliance/types';
import { HrDialogSection, HrDialogSections, HrThemedDialog } from '../hr-dialog-kit';
import { HrPeoplePicker } from '../hr-form-kit';
import { HrLoader } from '../hr-ui';
import { apiSend, useLoad, type DeploymentRow, type EmployeeOption } from './api';
import { ChoiceField, COMPLIANCE_EYEBROW, count, DialogActions, LoadError, NumberField, problemsOf, TextField, toNumber, useAction } from './kit';

const SKILL_CHOICES = SKILLS.map((skill) => ({ value: skill, label: SKILL_LABEL[skill] }));
const GROUPS = [{ value: 'employee', label: 'Employees' }, { value: 'labour', label: 'Labour' }];
const WAGES = [{ value: 'monthly', label: 'Monthly salary' }, { value: 'daily', label: 'Daily minimum wage' }];

export function DeployDialog({ order, deployed, onClose, onSaved }: { order: ComplianceOrder; deployed: DeploymentRow[]; onClose: () => void; onSaved: () => void }) {
  const { busy, run } = useAction();
  const { data, error, reload } = useLoad<{ employees: EmployeeOption[] }>('employees');
  const [chosen, setChosen] = useState<string[]>([]);
  const [draft, setDraft] = useState({ from: order.startDate, group: 'employee', wageType: 'monthly', skill: '' });
  // Someone still here cannot be added again; someone whose period has ended can come back.
  const people = useMemo(() => {
    const here = new Set(deployed.filter((entry) => !entry.to).map((entry) => entry.employeeId));
    return (data?.employees ?? []).filter((entry) => !here.has(entry.id)).map((entry) => ({ id: entry.id, name: entry.name, employeeNo: entry.employeeNo, employeeId: entry.employeeNo, designation: [entry.designation, entry.working ? '' : 'has left'].filter(Boolean).join(' · ') }));
  }, [data, deployed]);
  const value = { ...draft, employeeIds: chosen };
  const message = Object.values(problemsOf(deploySchema, value))[0];
  const set = (key: keyof typeof draft) => (text: string) => setDraft((now) => ({ ...now, [key]: text }));
  const submit = async () => {
    if (message) return;
    const result = await run('save', () => apiSend<{ added: number; skipped: string[] }>('POST', `orders/${order.id}/deployments`, value), (done) => `${count(done.added, 'person', 'people')} added${done.skipped.length ? `, ${done.skipped.length} already here in those dates` : ''}`);
    if (result) onSaved();
  };
  return (
    <HrThemedDialog
      open onOpenChange={(open) => !open && onClose()} preventClose={busy !== null} size="lg" eyebrow={COMPLIANCE_EYEBROW} title="Add people" subtitle={`They join ${order.shortName} on the same terms. Each person's terms can be changed afterwards.`}
      onSubmit={submit} message={message ?? `${count(chosen.length, 'person', 'people')} will be added.`} messageTone={message ? 'muted' : 'ok'}
      actions={<DialogActions onCancel={onClose} busy={busy !== null} disabled={Boolean(message)} label="Add people" icon={<Users className="h-4 w-4" />} />}
    >
      <HrDialogSection icon={CalendarDays} title="Terms" tone="blue">
        <TextField label="From" required type="date" value={draft.from} onChange={set('from')} />
        <ChoiceField label="Skill category" value={draft.skill} onChange={set('skill')} choices={SKILL_CHOICES} none="Set later" />
        <ChoiceField label="Form D sheet" required value={draft.group} onChange={set('group')} choices={GROUPS} />
        <ChoiceField label="Wages" required value={draft.wageType} onChange={set('wageType')} choices={WAGES} />
      </HrDialogSection>
      <HrDialogSection icon={Users} title="People" columns={1}>
        {error ? <LoadError message={error} onRetry={reload} /> : !data ? <HrLoader label="Loading employees…" /> : <HrPeoplePicker people={people} value={chosen} onChange={setChosen} />}
      </HrDialogSection>
    </HrThemedDialog>
  );
}

const SALARY_LABEL: Record<SalaryPart, string> = { basic: 'Basic', da: 'DA', hra: 'HRA', conv: 'Conveyance', spl: 'Special allowance' };

export function DeploymentDialog({ deployment, onClose, onSaved }: { deployment: DeploymentRow; onClose: () => void; onSaved: () => void }) {
  const { busy, run, fields } = useAction();
  const [removing, setRemoving] = useState(false);
  const [draft, setDraft] = useState(() => ({
    from: deployment.from, to: deployment.to ?? '', serial: String(deployment.serial), group: deployment.group as string, wageType: deployment.wageType as string, skill: deployment.skill as string, pf: deployment.pf ? 'yes' : 'no', esi: deployment.esi as string, paySource: deployment.paySource as string,
    otherAllowance: deployment.otherAllowance ? String(deployment.otherAllowance) : '', salary: Object.fromEntries(SALARY_PARTS.map((part) => [part, deployment.salary[part] ? String(deployment.salary[part]) : ''])) as Record<SalaryPart, string>,
  }));
  type Plain = Exclude<keyof typeof draft, 'salary'>;
  const set = (key: Plain) => (text: string) => setDraft((now) => ({ ...now, [key]: text }));
  const value = {
    from: draft.from, to: draft.to || null, serial: toNumber(draft.serial), group: draft.group as Deployment['group'], wageType: draft.wageType as Deployment['wageType'], skill: draft.skill as Skill | '', pf: draft.pf === 'yes', esi: draft.esi as Deployment['esi'], paySource: draft.paySource as Deployment['paySource'],
    otherAllowance: toNumber(draft.otherAllowance), salary: Object.fromEntries(SALARY_PARTS.map((part) => [part, toNumber(draft.salary[part])])) as Record<SalaryPart, number>,
  };
  const invalid = problemsOf(deploymentPatchSchema, value);
  const problems = { ...fields, ...invalid };
  const message = Object.values(invalid)[0];
  const daily = draft.wageType === 'daily';
  return (
    <>
      <HrThemedDialog
        open onOpenChange={(open) => !open && onClose()} preventClose={busy !== null} size="lg" eyebrow={COMPLIANCE_EYEBROW} title={deployment.employeeName} subtitle={[deployment.employeeNo, deployment.designation].filter(Boolean).join(' · ')}
        onSubmit={async () => { if (!message && await run('save', () => apiSend('PATCH', `deployments/${deployment.id}`, value), 'Deployment saved')) onSaved(); }}
        message={message} messageTone="error"
        actions={
          <>
            <Button type="button" variant="outline" className="gap-1.5 text-rose-700" disabled={busy !== null} onClick={() => setRemoving(true)}><Trash2 className="h-4 w-4" /> Remove</Button>
            <DialogActions onCancel={onClose} busy={busy !== null} disabled={Boolean(message)} label="Save" icon={<Save className="h-4 w-4" />} />
          </>
        }
      >
        <HrDialogSections columns={2}>
          <HrDialogSection icon={CalendarDays} title="On this purchase order" tone="blue">
            <TextField label="From" required type="date" value={draft.from} error={problems.from} onChange={set('from')} />
            <TextField label="Last day" type="date" min={draft.from} value={draft.to} error={problems.to} onChange={set('to')} tip="Leave empty while the person is still on this purchase order." />
            <NumberField label="Serial number" required value={draft.serial} error={problems.serial} onChange={set('serial')} tip="The order of people in the registers." />
            <ChoiceField label="Form D sheet" required value={draft.group} onChange={set('group')} choices={GROUPS} />
            <ChoiceField label="Skill category" value={draft.skill} onChange={set('skill')} choices={SKILL_CHOICES} none="Not set" />
            <ChoiceField label="Wages" required value={draft.wageType} onChange={set('wageType')} choices={WAGES} />
          </HrDialogSection>
          <HrDialogSection icon={Banknote} title="Pay" tone="mint">
            <ChoiceField label="Pay comes from" required value={draft.paySource} onChange={set('paySource')} className="sm:col-span-2" choices={[{ value: 'greythr', label: 'The greytHR payslip, when there is one' }, { value: 'rules', label: "This purchase order's rules" }]} tip="A greytHR payslip is printed as it was paid. Without one, pay is worked out from attendance." />
            <ChoiceField label="PF" required value={draft.pf} onChange={set('pf')} choices={[{ value: 'yes', label: 'Applies' }, { value: 'no', label: 'Does not apply' }]} />
            <ChoiceField label="ESI" required value={draft.esi} onChange={set('esi')} choices={[{ value: 'auto', label: 'By the wage limit' }, { value: 'always', label: 'Always' }, { value: 'never', label: 'Never' }]} />
            {daily ? (
              <NumberField label="Other allowance per month (₹)" value={draft.otherAllowance} onChange={set('otherAllowance')} className="sm:col-span-2" tip="The usual amount. A month can have its own, in its People tab." />
            ) : SALARY_PARTS.map((part) => <NumberField key={part} label={`${SALARY_LABEL[part]} (₹)`} value={draft.salary[part]} onChange={(text) => setDraft((now) => ({ ...now, salary: { ...now.salary, [part]: text } }))} tip={part === 'basic' ? 'The full-month salary, used only in a month greytHR has no payslip for.' : undefined} />)}
          </HrDialogSection>
        </HrDialogSections>
      </HrThemedDialog>
      <ConfirmDialog
        open={removing} onOpenChange={setRemoving} destructive loading={busy !== null} title={`Remove ${deployment.employeeName}?`} confirmLabel="Remove"
        description="Only for somebody added by mistake: they disappear from every month that is not submitted. For somebody who has left, give a last day instead."
        onConfirm={async () => { if (await run('remove', () => apiSend('DELETE', `deployments/${deployment.id}`), 'Removed from this purchase order')) onSaved(); }}
      />
    </>
  );
}
