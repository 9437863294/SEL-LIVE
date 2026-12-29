/**
 * Turning a greytHR payslip into Form A's columns.
 *
 * greytHR's salary statement is a list of named lines (BASIC, HRA, PF, GROSS…) and the names are the
 * company's own, so which column each belongs in is a setting. A name nobody has placed yet is put
 * where its wording says, or reported as unplaced — never silently dropped.
 */

import { shareOf, WHOLE_MONTH, type MonthShare } from './attendance.ts';

export const EARNING_COLUMNS = ['basic', 'da', 'hra', 'conv', 'spl', 'ot', 'misc', 'nhfh'] as const;
export const DEDUCTION_COLUMNS = ['esi', 'pf', 'pt', 'tds', 'socy', 'ins', 'adv', 'fine', 'damage', 'others'] as const;
export type EarningColumn = (typeof EARNING_COLUMNS)[number];
export type DeductionColumn = (typeof DEDUCTION_COLUMNS)[number];
export type PayColumn = EarningColumn | DeductionColumn | 'bonus' | 'leaveEnc' | 'ignore';

export const PAY_COLUMN_LABEL: Record<PayColumn, string> = {
  basic: 'Basic', da: 'DA / VDA', hra: 'HRA', conv: 'Conveyance allowance', spl: 'Special allowance', ot: 'Overtime',
  misc: 'Misc. earnings / washing allowance', nhfh: 'National and festival holiday', esi: 'ESI (employee)', pf: 'PF (employee)', pt: 'Professional tax',
  tds: 'TDS', socy: 'Society', ins: 'Insurance', adv: 'Salary advance', fine: 'Fine', damage: 'Damage', others: 'Other deductions',
  bonus: 'Attendance / statutory bonus', leaveEnc: 'Leave encashment and others', ignore: 'Not printed (totals, employer share)',
};
export const PAY_COLUMNS = Object.keys(PAY_COLUMN_LABEL) as PayColumn[];

export interface PayLine { itemName: string; description: string; amount: number; type: string }

/** One spelling per pay item, and safe as a Firestore field name. */
export const payItemKey = (line: Pick<PayLine, 'itemName' | 'description'>) =>
  (line.description || line.itemName || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

/** Where an item belongs going by its name, or null when the name does not say. First match wins. */
const GUESSES: ReadonlyArray<[RegExp, PayColumn]> = [
  [/\b(GROSS|NET|TOTAL|CTC|EMPLOYER|ROUND OFF)\b/, 'ignore'],
  [/\b(EPS|EDLI|ADMIN)\b/, 'ignore'],
  [/\bLEAVE ENCASH/, 'leaveEnc'],
  [/\bBONUS\b/, 'bonus'],
  [/\bBASIC\b/, 'basic'],
  [/\b(DA|VDA|DEARNESS)\b/, 'da'],
  [/\b(HRA|HOUSE RENT)\b/, 'hra'],
  [/\b(CONV|CONVEYANCE|TRANSPORT)\b/, 'conv'],
  [/\b(OT|OVERTIME|OVER TIME)\b/, 'ot'],
  [/\b(NH|FH|NHFH|HOLIDAY WAGES)\b/, 'nhfh'],
  [/\b(WASHING|MISC)\b/, 'misc'],
  [/\b(SPL|SPECIAL)\b/, 'spl'],
  [/\b(ESI|ESIC)\b/, 'esi'],
  [/\b(PF|EPF|PROVIDENT FUND)\b/, 'pf'],
  [/\b(PT|PROF TAX|PROFESSIONAL TAX|PROFESSION TAX)\b/, 'pt'],
  [/\b(TDS|INCOME TAX)\b/, 'tds'],
  [/\bSOCIETY\b/, 'socy'],
  [/\b(INSURANCE|MEDICLAIM|LIC)\b/, 'ins'],
  [/\b(ADVANCE|LOAN)\b/, 'adv'],
  [/\bFINE\b/, 'fine'],
  [/\bDAMAGE\b/, 'damage'],
];

const isEarning = (column: PayColumn) => (EARNING_COLUMNS as readonly string[]).includes(column) || column === 'bonus' || column === 'leaveEnc';
const isDeduction = (column: PayColumn) => (DEDUCTION_COLUMNS as readonly string[]).includes(column);

export function guessPayColumn(key: string, type: string): PayColumn | null {
  const kind = type.toUpperCase();
  if (kind !== 'INCOME' && kind !== 'DEDUCT') return 'ignore';
  const column = GUESSES.find(([pattern]) => pattern.test(key))?.[1] ?? null;
  if (!column || column === 'ignore') return column;
  // "PF arrears" paid as income is not a PF deduction: a name on the wrong side is not placed.
  return (kind === 'INCOME' ? isEarning(column) : isDeduction(column)) ? column : null;
}

export const payColumnOf = (line: PayLine, map: Record<string, PayColumn>): PayColumn | null => {
  const key = payItemKey(line);
  return Object.hasOwn(map, key) ? map[key] : guessPayColumn(key, line.type);
};

export interface ActualPay {
  e: Record<EarningColumn, number>;
  d: Record<DeductionColumn, number>;
  bonus: number;
  leaveEnc: number;
}
export interface PayslipReading {
  pay: ActualPay;
  /** Items with an amount and no column. */
  unplaced: string[];
  /** greytHR's own gross for the month, when it sent one. */
  gross: number | null;
}

/** A payslip in Form A's columns, limited to one deployment's share of the month. */
export function readPayslip(lines: readonly PayLine[], map: Record<string, PayColumn>, share: MonthShare = WHOLE_MONTH): PayslipReading {
  const totals = Object.fromEntries(PAY_COLUMNS.map((column) => [column, 0])) as Record<PayColumn, number>;
  const unplaced = new Set<string>();
  let gross: number | null = null;
  for (const line of lines) {
    const amount = Number(line.amount) || 0;
    const key = payItemKey(line);
    if (key === 'GROSS' && line.type.toUpperCase() === 'INCOME') gross = amount;
    if (!amount) continue;
    const column = payColumnOf(line, map);
    if (!column) unplaced.add(key || 'UNNAMED ITEM');
    // Some tenants send deductions as negative amounts, some as positive: the register prints them positive.
    else totals[column] += isDeduction(column) ? Math.abs(amount) : amount;
  }
  const part = (column: PayColumn) => shareOf(Math.round(totals[column] * 100) / 100, share);
  return {
    pay: {
      e: Object.fromEntries(EARNING_COLUMNS.map((column) => [column, part(column)])) as Record<EarningColumn, number>,
      d: Object.fromEntries(DEDUCTION_COLUMNS.map((column) => [column, part(column)])) as Record<DeductionColumn, number>,
      bonus: part('bonus'),
      leaveEnc: part('leaveEnc'),
    },
    unplaced: [...unplaced].sort(),
    gross: gross === null ? null : shareOf(gross, share),
  };
}
