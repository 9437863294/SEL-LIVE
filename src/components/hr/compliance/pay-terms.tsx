'use client';

/** What somebody is paid on a PO when greytHR does not pay them, and what that comes to in a month. */

import { useState } from 'react';
import { daysIn, monthLabel } from '@/lib/compliance/dates';
import { rateFor } from '@/lib/compliance/defaults';
import { computePay, type PayTerms } from '@/lib/compliance/engine';
import { DEDUCTION_COLUMNS, EARNING_COLUMNS, PAY_COLUMN_LABEL } from '@/lib/compliance/pay';
import { SALARY_PARTS, SKILL_LABEL, SKILLS, type ComplianceOrder, type Deployment, type SalaryPart, type Skill } from '@/lib/compliance/types';
import { HrDialogAsideCard, HrGlanceRow } from '../hr-dialog-kit';
import { Money } from '../hr-ui';
import { ChoiceField, NumberField, thisMonth, toNumber, toTyped } from './kit';

export const SKILL_CHOICES = SKILLS.map((skill) => ({ value: skill, label: SKILL_LABEL[skill] }));
export const WAGES = [{ value: 'monthly', label: 'Monthly salary' }, { value: 'daily', label: 'Daily wage' }];
const SALARY_LABEL: Record<SalaryPart, string> = { basic: 'Basic', da: 'DA', hra: 'HRA', conv: 'Conveyance', spl: 'Special allowance' };

/** As typed. */
export interface PayDraft { wageType: string; skill: string; pf: string; esi: string; dayRate: string; otherAllowance: string; salary: Record<SalaryPart, string> }
const shown = (value: number | undefined) => (value ? String(value) : '');
export const payDraftOf = (terms?: Pick<Deployment, 'wageType' | 'skill' | 'pf' | 'esi' | 'dayRate' | 'otherAllowance' | 'salary'>): PayDraft => ({
  wageType: terms?.wageType ?? 'daily', skill: terms?.skill ?? '', pf: terms?.pf === false ? 'no' : 'yes', esi: terms?.esi ?? 'auto', dayRate: shown(terms?.dayRate), otherAllowance: shown(terms?.otherAllowance),
  salary: Object.fromEntries(SALARY_PARTS.map((part) => [part, shown(terms?.salary[part])])) as Record<SalaryPart, string>,
});
export const payTermsOf = (draft: PayDraft) => ({
  wageType: draft.wageType as Deployment['wageType'], skill: draft.skill as Skill | '', pf: draft.pf === 'yes', esi: draft.esi as Deployment['esi'], dayRate: toNumber(draft.dayRate), otherAllowance: toNumber(draft.otherAllowance),
  salary: Object.fromEntries(SALARY_PARTS.map((part) => [part, toNumber(draft.salary[part])])) as Record<SalaryPart, number>,
});

/** The month a wage is looked up for: this one, or the PO's last. */
const wageMonth = (order: ComplianceOrder) => (order.endDate && order.endDate.slice(0, 7) < thisMonth() ? order.endDate.slice(0, 7) : thisMonth());
const minimumFor = (order: ComplianceOrder, skill: string) => (skill ? rateFor(order.wageRates, wageMonth(order)).rates[skill as Skill] : 0);

export function PayFields({ order, draft, set, problems, onlyWithoutPayslip = false }: { order: ComplianceOrder; draft: PayDraft; set: (part: Partial<PayDraft>) => void; problems: Record<string, string>; /** The greytHR payslip comes first. */ onlyWithoutPayslip?: boolean }) {
  const minimum = minimumFor(order, draft.skill);
  const typing = (key: Exclude<keyof PayDraft, 'salary'>) => (value: string) => set({ [key]: value });
  return (
    <>
      <ChoiceField label="Wages" required value={draft.wageType} onChange={typing('wageType')} choices={WAGES} />
      <ChoiceField label="Skill category" value={draft.skill} error={problems.skill} onChange={typing('skill')} choices={SKILL_CHOICES} none="Not set" />
      {draft.wageType === 'daily' ? (
        <>
          <NumberField label="Daily wage (₹)" value={draft.dayRate} error={problems.dayRate} onChange={typing('dayRate')} placeholder={minimum ? `${minimum} minimum wage` : 'Minimum wage'} tip="Leave empty to pay this purchase order's minimum wage for the skill category." />
          <NumberField label="Other allowance per month (₹)" value={draft.otherAllowance} error={problems.otherAllowance} onChange={typing('otherAllowance')} tip="The usual amount. A month can have its own, in its People tab." />
        </>
      ) : SALARY_PARTS.map((part) => (
        <NumberField key={part} label={`${SALARY_LABEL[part]} (₹)`} value={draft.salary[part]} error={problems[`salary.${part}`]} onChange={(value) => set({ salary: { ...draft.salary, [part]: value } })} tip={part === 'basic' ? (onlyWithoutPayslip ? 'The full-month salary, used only in a month greytHR has no payslip for.' : 'The full-month salary. A month is paid by its paid days.') : undefined} />
      ))}
      <ChoiceField label="PF" required value={draft.pf} onChange={typing('pf')} choices={[{ value: 'yes', label: 'Applies' }, { value: 'no', label: 'Does not apply' }]} />
      <ChoiceField label="ESI" required value={draft.esi} onChange={typing('esi')} choices={[{ value: 'auto', label: 'By the wage limit' }, { value: 'always', label: 'Always' }, { value: 'never', label: 'Never' }]} />
    </>
  );
}

/** The same sum the registers are made with, for a month of the days typed here. Nothing in it is saved. */
export function PayPreview({ order, draft }: { order: ComplianceOrder; draft: PayDraft }) {
  const month = wageMonth(order);
  const daily = draft.wageType === 'daily';
  const usual = daily ? 26 : daysIn(month);
  const [days, setDays] = useState('');
  const paidDays = Math.min(toTyped(days) ?? usual, daysIn(month));
  const terms = payTermsOf(draft);
  const person: PayTerms = { ...terms, employeeId: '' };
  const { rates } = rateFor(order.wageRates, month);
  const pay = computePay(person, { codes: [], paidDays, otherAllow: terms.otherAllowance, payDate: '', utr: '', actual: null }, { rates, rules: order.rules }, month, { ot: [], fines: [], accidents: [], compoff: [] });
  const minimum = minimumFor(order, draft.skill);
  const warning = !daily ? null
    : terms.dayRate && minimum && terms.dayRate < minimum ? `Below the minimum wage of ₹${minimum} a day.`
      : !terms.dayRate && terms.skill && !minimum ? `No minimum wage is set for ${monthLabel(month)}.` : null;
  const money = (value: number) => <Money value={value} exact />;
  return (
    <HrDialogAsideCard title="Calculation">
      <NumberField label="For paid days" value={days} onChange={setDays} placeholder={String(usual)} tip={`An example for ${monthLabel(month)}. The real days come from each month's attendance.`} />
      <div className="mt-2">
        {daily && <HrGlanceRow label="Wage per day" value={pay.rate ? money(Number(pay.rate)) : undefined} />}
        {EARNING_COLUMNS.filter((column) => pay.e[column]).map((column) => <HrGlanceRow key={column} label={column === 'spl' && daily ? 'Other allowance' : PAY_COLUMN_LABEL[column]} value={money(pay.e[column])} />)}
        <HrGlanceRow label="Gross" value={money(pay.gross)} />
        {DEDUCTION_COLUMNS.filter((column) => pay.d[column]).map((column) => <HrGlanceRow key={column} label={PAY_COLUMN_LABEL[column]} value={money(pay.d[column])} />)}
        <HrGlanceRow label="Net" value={money(pay.net)} />
      </div>
      {warning && <p className="mt-2 text-xs text-[#98641e]">{warning}</p>}
    </HrDialogAsideCard>
  );
}
