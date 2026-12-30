/**
 * The figures behind the registers: one person's pay for one wage month on one PO, the PO's totals
 * and the remittance summary. Ported from SEL's tested reference engine (June 2026 golden files,
 * tests/compliance-golden.test.mjs).
 *
 * Pay comes from one of two places. `actual` is the greytHR payslip already in Form A's columns: it
 * is printed as paid, so the register can never disagree with the money. Without one, the PO's rules
 * work the pay out from attendance.
 *
 * Pure — no Firebase, no exceljs.
 */

import { countDays, paidDaysOf, type DayCount } from './attendance.ts';
import { daysIn } from './dates.ts';
import { DEDUCTION_COLUMNS, type ActualPay, type DeductionColumn, type EarningColumn } from './pay.ts';
import { HEADS, SALARY_PARTS, type FineEntry, type Head, type Incidents, type PackTotals, type PayRules, type RemitEntry, type SalaryPart, type Skill } from './types.ts';

export const num = (value: unknown): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
export const r2 = (value: number) => Math.round(value * 100) / 100;

export interface RegisterPerson {
  employeeId: string;
  empId: string;
  name: string;
  designation: string;
  father: string;
  sex: string;
  dob: string;
  doj: string;
  esiNo: string;
  uan: string;
  bamsId: string;
  aadhaar: string;
  caste: string;
  location: string;
  workType: string;
  village: string;
  policeStation: string;
  district: string;
  address: string;
  serial: number;
  group: 'employee' | 'labour';
  wageType: 'monthly' | 'daily';
  skill: Skill | '';
  pf: boolean;
  esi: 'auto' | 'always' | 'never';
  salary: Record<SalaryPart, number>;
  /** Their own wage per day, when it is not the PO's minimum wage. */
  dayRate?: number;
}
/** The part of a person the pay is worked out from. */
export type PayTerms = Pick<RegisterPerson, 'employeeId' | 'wageType' | 'skill' | 'pf' | 'esi' | 'salary' | 'dayRate'>;

export interface RegisterRow {
  /** One code per day of the month; empty outside the deployment. */
  codes: string[];
  /** Typed over by a person; null leaves the count from attendance. */
  paidDays: number | null;
  otherAllow: number;
  payDate: string;
  utr: string;
  actual: ActualPay | null;
}

export interface RegisterConfig {
  establishment: string;
  establishmentFormal: string;
  contractor: string;
  placeOfWork: string;
  principalShort: string;
  principalPrinted: string;
  principalLegal: string;
  rates: Record<Skill, number>;
  rateFrom: string;
  rules: PayRules;
}

/** Everything the ten registers are written from. Stored with a submitted pack, so it never changes. */
export interface RegisterInput {
  month: string;
  config: RegisterConfig;
  people: Array<{ person: RegisterPerson; row: RegisterRow }>;
  incidents: Incidents;
  remit: Partial<Record<Head, RemitEntry>>;
}

export interface Pay {
  codes: string[];
  count: DayCount;
  paidAuto: number;
  paidDays: number;
  rate: number | '';
  e: Record<EarningColumn, number>;
  gross: number;
  d: Record<DeductionColumn, number>;
  ded: number;
  after: number;
  bonus: number;
  leaveEnc: number;
  net: number;
  esiWages: number;
  worked: boolean;
  fromPayslip: boolean;
}

/** What the overtime and fines registers add to a person's pay for the month. Advances are entries only. */
export function incidentExtras(incidents: Incidents, employeeId: string): { ot: number; fine: number; damage: number } {
  const sum = (kind: FineEntry['kind']) => incidents.fines.filter((entry) => entry.employeeId === employeeId && entry.kind === kind).reduce((total, entry) => total + num(entry.amount), 0);
  return {
    ot: r2(incidents.ot.filter((entry) => entry.employeeId === employeeId).reduce((total, entry) => total + num(entry.hours) * num(entry.otRate), 0)),
    fine: r2(sum('fine')),
    damage: r2(sum('damage')),
  };
}

function roundEsi(raw: number, how: PayRules['esiRounding']): number {
  if (how === 'exact') return r2(raw);
  return how === 'nearest' ? Math.round(raw) : Math.ceil(r2(raw));
}

export function computePay(person: PayTerms, row: RegisterRow, config: Pick<RegisterConfig, 'rates' | 'rules'>, month: string, incidents: Incidents): Pay {
  const days = daysIn(month);
  const codes = Array.from({ length: days }, (_, index) => row.codes[index] || '');
  const count = countDays(codes);
  const daily = person.wageType === 'daily';
  const paidAuto = paidDaysOf(codes, person.wageType);
  const paidDays = row.paidDays ?? paidAuto;
  const rate = daily && num(person.dayRate) > 0 ? num(person.dayRate) : person.skill ? num(config.rates[person.skill]) : '';
  const { rules } = config;

  let e: Pay['e'];
  let d: Pay['d'];
  let gross: number;
  let bonus = 0;
  let leaveEnc = 0;

  if (row.actual) {
    ({ e, d, bonus, leaveEnc } = row.actual);
    gross = r2(Object.values(e).reduce((total, value) => total + value, 0));
  } else {
    const extras = incidentExtras(incidents, person.employeeId);
    const share = paidDays / days;
    const part = (key: SalaryPart) => Math.round(num(person.salary[key]) * share);
    e = daily
      ? { basic: num(rate) * paidDays, da: 0, hra: 0, conv: 0, spl: paidDays > 0 ? num(row.otherAllow) : 0, ot: extras.ot, misc: 0, nhfh: 0 }
      : { basic: part('basic'), da: part('da'), hra: part('hra'), conv: part('conv'), spl: part('spl'), ot: extras.ot, misc: 0, nhfh: 0 };
    gross = r2(Object.values(e).reduce((total, value) => total + value, 0));
    const fullMonth = daily ? gross : SALARY_PARTS.reduce((total, key) => total + num(person.salary[key]), 0);
    const esiApplies = person.esi === 'always' || (person.esi === 'auto' && fullMonth <= num(rules.esiCeiling));
    d = {
      ...(Object.fromEntries(DEDUCTION_COLUMNS.map((column) => [column, 0])) as Pay['d']),
      esi: esiApplies && gross > 0 ? roundEsi((gross * num(rules.esiEmployeeRate)) / 100, rules.esiRounding) : 0,
      pf: person.pf ? Math.round((Math.min(e.basic + e.da, num(rules.pfCeiling)) * num(rules.pfRate)) / 100) : 0,
      fine: extras.fine,
      damage: extras.damage,
    };
  }

  const ded = r2(Object.values(d).reduce((total, value) => total + value, 0));
  return {
    codes, count, paidAuto, paidDays, rate, e, gross, d, ded, after: r2(gross - ded), bonus, leaveEnc,
    net: r2(gross - ded + bonus + leaveEnc), esiWages: d.esi > 0 ? gross : 0, worked: count.P > 0, fromPayslip: Boolean(row.actual),
  };
}

export interface PreparedPerson { person: RegisterPerson; row: RegisterRow; pay: Pay }
export interface RemitLine { employer: number; employee: number; total: number; challan: string; date: string; autoEmployer: number; autoEmployee: number }
export interface Prepared {
  month: string;
  config: RegisterConfig;
  incidents: Incidents;
  list: PreparedPerson[];
  totals: PackTotals;
  remit: Record<Head, RemitLine>;
}

export const isFemale = (sex: string) => /^F/i.test(sex);

export function prepare(input: RegisterInput): Prepared {
  const list = [...input.people]
    .sort((a, b) => a.person.serial - b.person.serial || a.person.empId.localeCompare(b.person.empId))
    .map(({ person, row }) => ({ person, row, pay: computePay(person, row, input.config, input.month, input.incidents) }));
  const totals: PackTotals = { head: list.length, worked: 0, men: 0, women: 0, gross: 0, pf: 0, esi: 0, esiWages: 0, net: 0, ded: 0 };
  for (const { person, pay } of list) {
    if (pay.worked) {
      totals.worked += 1;
      if (isFemale(person.sex)) totals.women += 1;
      else totals.men += 1;
    }
    totals.gross += pay.gross;
    totals.pf += pay.d.pf;
    totals.esi += pay.d.esi;
    totals.esiWages += pay.esiWages;
    totals.net += pay.net;
    totals.ded += pay.ded;
  }
  for (const key of ['gross', 'pf', 'esi', 'esiWages', 'net', 'ded'] as const) totals[key] = r2(totals[key]);
  return { month: input.month, config: input.config, incidents: input.incidents, list, totals, remit: remittance(input, list, totals) };
}

/** Defaults to the payroll figures; any head's amounts can be typed over. */
function remittance(input: RegisterInput, list: PreparedPerson[], totals: PackTotals): Record<Head, RemitLine> {
  const deducted = (column: DeductionColumn) => r2(list.reduce((total, entry) => total + entry.pay.d[column], 0));
  const auto: Record<Head, [number, number]> = {
    esi: [Math.ceil(r2((totals.esiWages * num(input.config.rules.esiEmployerRate)) / 100)), totals.esi],
    pf: [totals.pf, totals.pf],
    pt: [0, deducted('pt')],
    tds: [0, deducted('tds')],
    socy: [0, deducted('socy')],
    ins: [0, deducted('ins')],
    welfare: [0, 0],
    others: [0, deducted('others')],
  };
  return Object.fromEntries(HEADS.map((head) => {
    const typed = input.remit[head];
    const [autoEmployer, autoEmployee] = auto[head];
    const employer = typed?.employer ?? autoEmployer;
    const employee = typed?.employee ?? autoEmployee;
    return [head, { employer, employee, total: r2(employer + employee), challan: typed?.challan ?? '', date: typed?.date ?? '', autoEmployer, autoEmployee }];
  })) as Record<Head, RemitLine>;
}
