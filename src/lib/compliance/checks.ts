/**
 * "Before you submit": what is still wrong with a month's pack, in words, with the tab that fixes it.
 *
 * Pure. `bad` would make a register wrong; `warn` is a gap the principal employer may send back.
 */

import { firstDay, monthLabel } from './dates.ts';
import { incidentExtras, type Prepared } from './engine.ts';
import { HEAD_LABEL, NEEDED_PERSON_FIELDS, PERSON_LABEL, type PackItem, type ProfileItem } from './types.ts';

export type PackTab = 'overview' | 'people' | 'attendance' | 'incidents' | 'remittance' | 'setup' | 'settings';
export interface Problem { key: string; level: 'bad' | 'warn'; text: string; go: PackTab; names: string[] }

export interface CheckInput {
  prep: Prepared;
  profile: readonly ProfileItem[];
  items: Record<string, PackItem>;
  /** Generated items made from other figures than today's. */
  outdated: readonly string[];
  fetched: { attendance: boolean; pay: boolean };
  /** Who waits on greytHR for each; the others are marked and paid here. */
  fromGreythr: { attendance: ReadonlySet<string>; pay: ReadonlySet<string> };
  /** By employee: days of the month the deployment covers. */
  windows: Record<string, boolean[]>;
  /** People also present under another PO on the same day, with the days. */
  doubled: ReadonlyArray<{ name: string; days: string[]; order: string }>;
  unplacedPay: readonly string[];
  unknownCodes: readonly string[];
  /** People whose payslip in the register's columns does not add up to greytHR's own gross. */
  grossMismatch: readonly string[];
  /** Payslips shared with another PO where some of the person's days have no attendance yet. */
  splitGaps: ReadonlyArray<{ name: string; days: number; order: string; byHand: boolean }>;
  /** The last day attendance can be known for: today for the month in progress. */
  today: string;
}

const people = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function packProblems(input: CheckInput): Problem[] {
  const { prep } = input;
  const { month, list } = prep;
  const problems: Problem[] = [];
  const add = (key: string, level: Problem['level'], go: PackTab, text: string, names: string[] = []) => problems.push({ key, level, go, text, names });
  const worked = list.filter((entry) => entry.pay.worked);
  const names = (entries: typeof list) => entries.map((entry) => entry.person.name);

  if (!list.length) add('nobody', 'bad', 'setup', `Nobody is deployed on this PO in ${monthLabel(month)}`);
  const waiting = { attendance: !input.fetched.attendance && input.fromGreythr.attendance.size > 0, pay: !input.fetched.pay && list.some((entry) => entry.person.wageType === 'monthly' && input.fromGreythr.pay.has(entry.person.employeeId)) };
  if (waiting.attendance) add('no-attendance', 'bad', 'attendance', 'Attendance has not been fetched from greytHR yet');
  if (waiting.pay) add('no-pay-fetch', 'warn', 'people', 'Pay has not been fetched from greytHR yet: monthly staff are worked out from the salary on their deployment');

  // Before the fetch, everyone greytHR marks is one problem already.
  const unmarked = list.filter((entry) => (input.fetched.attendance || !input.fromGreythr.attendance.has(entry.person.employeeId))
    && entry.pay.codes.some((code, index) => !code && input.windows[entry.person.employeeId]?.[index] && `${month}-${String(index + 1).padStart(2, '0')}` <= input.today));
  if (unmarked.length) add('unmarked', 'bad', 'attendance', `${people(unmarked.length, 'person has', 'people have')} days with no attendance marked`, names(unmarked));
  if (input.unknownCodes.length) add('codes', 'bad', 'settings', `greytHR attendance codes nobody has matched: ${input.unknownCodes.join(', ')}`);

  const unpaid = worked.filter((entry) => entry.pay.gross === 0);
  if (unpaid.length) add('unpaid', 'bad', 'people', `${people(unpaid.length, 'person', 'people')} worked but ${unpaid.length === 1 ? 'has' : 'have'} no pay`, names(unpaid));
  if (input.unplacedPay.length) add('pay-items', 'bad', 'settings', `greytHR pay items with no Form A column: ${input.unplacedPay.join(', ')}`);
  if (input.grossMismatch.length) add('gross', 'bad', 'settings', `${people(input.grossMismatch.length, "person's", "people's")} pay in Form A does not add up to greytHR's gross`, [...input.grossMismatch]);

  for (const gap of input.splitGaps) add(`${gap.byHand ? 'split-pay' : 'split-gap'}-${gap.name}`, 'bad', 'overview', `${gap.name}'s payslip is shared with ${gap.order}, where ${people(gap.days, 'day is', 'days are')} not marked yet, so their pay here is not final`);

  const noSkill = worked.filter((entry) => !entry.person.skill);
  if (noSkill.length) add('skill', 'warn', 'setup', `${people(noSkill.length, 'person who worked has', 'people who worked have')} no skill category, so ${noSkill.length === 1 ? 'is' : 'are'} missing from the equal remuneration register`, names(noSkill));
  const noRate = worked.filter((entry) => entry.person.wageType === 'daily' && entry.person.skill && !entry.pay.rate);
  if (noRate.length) add('rate', 'bad', 'setup', `No minimum wage is set for ${monthLabel(month)}`, names(noRate));
  const under = worked.filter(({ person }) => person.wageType === 'daily' && person.skill && person.dayRate && person.dayRate < prep.config.rates[person.skill]);
  if (under.length) add('under-minimum', 'bad', 'setup', `${people(under.length, "person's daily wage is", "people's daily wages are")} below the minimum wage for their skill`, names(under));
  const missing = worked.map((entry) => ({ entry, fields: NEEDED_PERSON_FIELDS.filter((field) => !entry.person[field]) })).filter(({ fields }) => fields.length);
  if (missing.length) {
    const fields = NEEDED_PERSON_FIELDS.filter((field) => missing.some((row) => row.fields.includes(field))).map((field) => PERSON_LABEL[field]);
    add('details', 'warn', 'people', `${people(missing.length, 'person who worked is', 'people who worked are')} missing details: ${fields.join(', ')}`, missing.map(({ entry }) => entry.person.name));
  }
  for (const double of input.doubled) add(`double-${double.name}`, 'warn', 'setup', `${double.name} is present on ${people(double.days.length, 'day', 'days')} that ${double.days.length === 1 ? 'is' : 'are'} also counted under ${double.order}`, double.days);

  // A payslip is printed as paid, so an entry its own columns do not show leaves two registers disagreeing.
  const missed = list.filter((entry) => {
    if (!entry.pay.fromPayslip) return false;
    const extra = incidentExtras(prep.incidents, entry.person.employeeId);
    return (extra.ot > 0 && !entry.pay.e.ot) || (extra.fine > 0 && !entry.pay.d.fine) || (extra.damage > 0 && !entry.pay.d.damage);
  });
  if (missed.length) add('incident-pay', 'warn', 'incidents', `${people(missed.length, 'person has', 'people have')} overtime, a fine or a damage entry that greytHR's payslip does not show`, names(missed));

  const paid = list.filter((entry) => entry.pay.net > 0 && (!entry.row.payDate || !entry.row.utr));
  if (paid.length) add('bank', 'warn', 'remittance', `${people(paid.length, 'paid person has', 'paid people have')} no payment date or bank transaction ID`, names(paid));
  for (const [head, line] of Object.entries(prep.remit) as Array<[keyof typeof HEAD_LABEL, (typeof prep.remit)['pf']]>) {
    if (line.total > 0 && (!line.challan || !line.date)) add(`remit-${head}`, 'warn', 'remittance', `${HEAD_LABEL[head]} challan number or remittance date is blank`);
    else if (line.date && line.date < firstDay(month)) add(`remit-early-${head}`, 'warn', 'remittance', `${HEAD_LABEL[head]} remittance date is before the wage month`);
  }

  const enabled = input.profile.filter((item) => item.enabled);
  const notMade = enabled.filter((item) => item.required && item.type === 'generated' && !input.items[item.key]?.files.length);
  if (notMade.length) add('generate', 'bad', 'overview', `${people(notMade.length, 'register is', 'registers are')} not generated yet`, notMade.map((item) => item.title));
  const old = enabled.filter((item) => input.outdated.includes(item.key));
  if (old.length) add('outdated', 'bad', 'overview', `${people(old.length, 'register was', 'registers were')} generated from older figures`, old.map((item) => item.title));
  const notAttached = enabled.filter((item) => item.required && item.type === 'upload' && !input.items[item.key]?.files.length);
  if (notAttached.length) add('uploads', 'warn', 'overview', `${people(notAttached.length, 'document is', 'documents are')} not attached`, notAttached.map((item) => item.title));
  return problems.sort((a, b) => Number(a.level === 'warn') - Number(b.level === 'warn'));
}

/** Problems a submission cannot go past: the files must exist and match the figures being locked, and those must not be waiting on another PO's attendance. */
export const isBlocking = (problem: Problem) => ['nobody', 'generate', 'outdated'].includes(problem.key) || problem.key.startsWith('split-pay-');

export interface Progress { done: number; total: number }
export function checklistProgress(profile: readonly ProfileItem[], items: Record<string, PackItem>, outdated: readonly string[]): Progress {
  const required = profile.filter((item) => item.enabled && item.required);
  return { done: required.filter((item) => items[item.key]?.files.length && !outdated.includes(item.key)).length, total: required.length };
}
