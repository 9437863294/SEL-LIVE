/** The checklist and rules a new PO starts from. Every one of them is editable on the PO afterwards. */

import { firstDay, lastDay, monthLabel } from './dates.ts';
import type { PayRules, ProfileItem, RegisterKey, Skill, WageRate } from './types.ts';

export interface RegisterInfo { key: RegisterKey; form: string; title: string; file: string }

/** The registers the system writes. `file` is the wording the principal employer's own files use. */
export const REGISTERS: readonly RegisterInfo[] = [
  { key: 'muster', form: 'Form A', title: 'Combined Wages cum Muster Roll', file: 'Combined Wages Cum Muster Roll' },
  { key: 'formd', form: 'Form D', title: 'Attendance register', file: 'FORM D Attendance' },
  { key: 'labour', form: 'Form B', title: 'Labour details', file: 'Labour Details' },
  { key: 'bank', form: '', title: 'Bank transfer statement', file: 'Bank Transfer' },
  { key: 'equal', form: 'Form D (Rule 6)', title: 'Register of equal remuneration', file: 'Register of equal remuneration' },
  { key: 'adult', form: 'Form 12', title: 'Register of adult workers', file: 'Register of adult workers' },
  { key: 'ot', form: 'Form C', title: 'Register of overtime working and payment', file: 'Register of overtime working and payment' },
  { key: 'fines', form: 'Form B', title: 'Register of fines, deductions for damage or loss and advances', file: 'Register of fines deductions for damage or loss and advance' },
  { key: 'compoff', form: 'Form 9', title: 'Register of compensatory off', file: 'Register of compensatory Off' },
  { key: 'accidents', form: 'Form 26', title: 'Register of accidents and dangerous occurrences', file: 'Register of accidents and dangerous occurences' },
];
export const registerInfo = (key: RegisterKey) => REGISTERS.find((entry) => entry.key === key)!;

const upload = (key: string, title: string, challan: ProfileItem['challan'] = null): ProfileItem => ({ key, title, type: 'upload', required: true, enabled: true, layoutKey: null, challan });

export const defaultProfile = (): ProfileItem[] => [
  ...REGISTERS.map((entry): ProfileItem => ({ key: entry.key, title: entry.title, type: 'generated', required: true, enabled: true, layoutKey: entry.key, challan: null })),
  upload('pf-challan', 'PF challan and payment receipt (TRRN)', 'pf'),
  upload('pf-ecr', 'PF ECR'),
  upload('esic-challan', 'ESIC challan', 'esi'),
  upload('bank-statement', 'Bank statement of salary credit'),
  upload('wage-slips', 'Wage slips'),
  upload('esic-policy', 'ESIC or employee compensation policy'),
];

export const DEFAULT_RULES: PayRules = { pfRate: 12, pfCeiling: 15000, esiEmployeeRate: 0.75, esiEmployerRate: 3.25, esiCeiling: 21000, esiRounding: 'up' };
export const DEFAULT_DUE_DAY = 15;

const NO_RATES: Record<Skill, number> = { 'Un Skilled': 0, 'Semi Skilled': 0, Skilled: 0, 'High Skilled': 0 };

/**
 * The minimum wages in force for a wage month: the latest from on or before its first day, else one
 * that starts within it. Rates are never overwritten, so an old month keeps the ones it was paid at.
 */
export function rateFor(rates: readonly WageRate[], month: string): WageRate {
  const sorted = [...rates].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  return sorted.filter((rate) => rate.effectiveFrom <= firstDay(month)).at(-1)
    ?? sorted.find((rate) => rate.effectiveFrom <= lastDay(month))
    ?? { effectiveFrom: '', rates: NO_RATES };
}

/** `TPSODL June 2026 - FORM D Attendance.xlsx`. A renamed item's file carries its new name. */
export function registerFileName(shortName: string, month: string, item: Pick<ProfileItem, 'title' | 'layoutKey'>): string {
  const info = item.layoutKey ? registerInfo(item.layoutKey) : null;
  const name = info && item.title === info.title ? info.file : item.title;
  return `${shortName} ${monthLabel(month)} - ${name}`.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim() + '.xlsx';
}
