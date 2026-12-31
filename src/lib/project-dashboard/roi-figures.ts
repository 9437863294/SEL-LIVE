/**
 * What the ROI page shows, as named values: the figures at the top and the columns of the month by
 * month table. The page, the Excel file and the printed copy are all made from these, in the order
 * and under the names Field Control gives them.
 *
 * Pure.
 */

import { formatINR, formatINRCompact } from '../bill-tracking/money.ts';
import type { PrintReport } from '../print-table-report.ts';
import type { ExcelSheet } from '../report-excel.ts';
import { dayText } from './attention.ts';
import type { RoiMonth, RoiStatement } from './roi.ts';
import { AGAINST_WORDS, PER_WORDS, pctText, roiColumns, rulesInWords, type RoiFigures } from './roi-settings.ts';

export interface RoiValue {
  key: string;
  label: string;
  kind: 'money' | 'percent';
  /** Null where there is nothing to measure against. */
  value: number | null;
  /** Decimals of a percentage. */
  places: number;
  note: string;
  isBad: boolean;
}

const short = (value: number): string => formatINRCompact(value);

function figure(statement: RoiStatement, key: string): Omit<RoiValue, 'key' | 'label'> | null {
  const percent = (value: number | null, note: string, places = 1) => ({ kind: 'percent' as const, value, places, note, isBad: value !== null && value < 0 });
  const money = (value: number, note: string, isBad = false) => ({ kind: 'money' as const, value, places: 0, note, isBad });
  const share = statement.spent > 0 ? Math.round((statement.ccSpent / statement.spent) * 1000) / 10 : 0;
  switch (key) {
    case 'after': return percent(statement.roiAfter, statement.isCharged ? `${short(statement.after)} after interest` : 'Interest is switched off');
    case 'before': return percent(statement.roiBefore, `${short(statement.net)} received less spent`);
    case 'aMonth': return percent(statement.roiAMonth, 'After interest, on average', 2);
    case 'ccSpent': return money(statement.ccSpent, statement.spent > 0 ? `${share}% of what was spent` : 'Nothing spent yet');
    case 'balance': return money(statement.balance, statement.balance > 0 ? 'Not paid back yet' : 'Nothing left to pay back');
    case 'interest': return money(statement.interest, `${short(statement.months.at(-1)?.interest ?? 0)} this month`);
    case 'left': return money(statement.after, 'Received less spent and interest', statement.after < 0);
    case 'breakEven': return money(statement.toBreakEven, statement.toBreakEven > 0 ? 'Still to be received' : statement.spent > 0 ? 'It has paid for itself' : 'Nothing spent yet');
    case 'most': return money(statement.most, 'At one time, so far');
    case 'received': return money(statement.received, 'From the client');
    case 'spent': return money(statement.spent, 'Paid in Daily Requisition');
    default: return null;
  }
}

/** The figures at the top, as Field Control has them. */
export const roiFigures = ({ statement, columns }: Pick<RoiFigures, 'statement' | 'columns'>): RoiValue[] =>
  roiColumns(columns, 'figures').flatMap((rule) => {
    const found = rule.visible ? figure(statement, rule.key) : null;
    return found ? [{ key: rule.key, label: rule.label, ...found }] : [];
  });

export type MonthKind = 'month' | 'money' | 'rate' | 'percent';
const MONTH_VALUES: Record<string, { kind: MonthKind; of: (month: RoiMonth) => string | number | null }> = {
  month: { kind: 'month', of: (month) => month.month },
  received: { kind: 'money', of: (month) => month.received },
  spent: { kind: 'money', of: (month) => month.spent },
  ccSpent: { kind: 'money', of: (month) => month.ccSpent },
  paidBack: { kind: 'money', of: (month) => month.paidBack },
  balance: { kind: 'money', of: (month) => month.balance },
  rate: { kind: 'rate', of: (month) => month.ratePct },
  interest: { kind: 'money', of: (month) => month.interest },
  interestSoFar: { kind: 'money', of: (month) => month.interestSoFar },
  roi: { kind: 'percent', of: (month) => month.roiPct },
};

export interface MonthColumn {
  key: string;
  label: string;
  kind: MonthKind;
  of: (month: RoiMonth) => string | number | null;
}
/** The columns of the month by month table, as Field Control has them. */
export const monthColumns = (columns: RoiFigures['columns']): MonthColumn[] =>
  roiColumns(columns, 'months').flatMap((rule) => (rule.visible && MONTH_VALUES[rule.key] ? [{ key: rule.key, label: rule.label, ...MONTH_VALUES[rule.key]! }] : []));

export const rateText = (month: Pick<RoiMonth, 'ratePct' | 'isMixed'>): string => (month.ratePct === null ? '' : `${pctText(month.ratePct)}${month.isMixed ? ' avg' : ''}`);
export const percentWords = (value: number | null, places = 1): string => (value === null ? '—' : `${value.toFixed(places)}%`);
const monthName = (month: string): string => new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

/** What a reader has to know beside the figures, a line each. The files are read by others than their maker, so none says "you". */
export function roiNotes({ statement, rules, isOwn }: RoiFigures): string[] {
  return [
    `${rulesInWords(rules)}${isOwn ? ' These rules are this project’s own.' : ''}`,
    ...(statement.unrated.length ? [`No interest rate is recorded for some of the time for ${statement.unrated.join(', ')}, so the interest is less than it should be.`] : []),
    ...(statement.unknownSpent > 0 && rules.charge ? [`${formatINR(statement.unknownSpent, { paise: true })} was paid with no bank account on record. ${rules.unknown === 'cc' ? 'It is counted as paid from CC.' : 'No interest is counted on it.'}`] : []),
  ];
}

export const roiFileName = (project: string, today: string): string => `ROI - ${project.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)} - ${today}`;

const MONEY = '#,##0.00';
const FORMAT: Record<MonthKind, string> = { month: 'mmm yyyy', money: MONEY, rate: '0.00##%', percent: '0.0%' };

/** The ROI page as a workbook: the figures and what they rest on, and every month. */
export function roiSheets(roi: RoiFigures, project: string, taken: { on: string; by: string }): ExcelSheet[] {
  const { statement } = roi;
  const figures = roiFigures(roi);
  const formats: (string | undefined)[] = [];
  const rows: Record<string, unknown>[] = [];
  const put = (label: string, value: unknown, note = '', format?: string) => {
    rows.push({ label, value, note });
    formats.push(format);
  };
  put('Project', project);
  put('Figures as on', new Date(`${taken.on}T00:00:00Z`), '', 'dd-mmm-yyyy');
  if (taken.by) put('Taken by', taken.by);
  for (const { label, kind, value, places, note } of figures) put(label, value === null ? '' : kind === 'percent' ? value / 100 : value, note, kind === 'percent' ? `0.${'0'.repeat(places)}%` : MONEY);
  for (const account of statement.accounts) put(`Paid from ${account.name}`, account.spent, `${formatINR(account.interest, { paise: true })} interest`, MONEY);
  for (const note of roiNotes(roi)) put('Please note', '', note);
  const columns = monthColumns(roi.columns);
  const cell = (column: MonthColumn, month: RoiMonth) => {
    const value = column.of(month);
    if (value === null) return '';
    return column.kind === 'month' ? new Date(`${value}-01T00:00:00Z`) : column.kind === 'money' ? value : Number(value) / 100;
  };
  return [
    { name: 'ROI', columns: [{ header: 'Figure', key: 'label', width: 34 }, { header: 'Value (amounts in ₹)', key: 'value', width: 28 }, { header: 'Note', key: 'note', width: 80 }], rows, cellFormat: (index, key) => (key === 'value' ? formats[index] : undefined) },
    {
      name: 'Month by month',
      columns: columns.map((column) => ({ header: column.kind === 'rate' ? `${column.label} (${PER_WORDS[statement.ratePer]})` : column.kind === 'money' ? `${column.label} (₹)` : column.label, key: column.key, width: Math.max(14, column.label.length + 6), numFmt: FORMAT[column.kind] })),
      rows: statement.months.map((month) => Object.fromEntries(columns.map((column) => [column.key, cell(column, month)]))),
    },
  ];
}

/** The same on paper: the figures above the table, every month in it. */
export function roiPrint(roi: RoiFigures, project: string, taken: { on: string; by: string }): PrintReport {
  const columns = monthColumns(roi.columns);
  const said = (column: MonthColumn, month: RoiMonth): string => {
    const value = column.of(month);
    if (column.kind === 'month') return monthName(String(value));
    if (column.kind === 'rate') return rateText(month);
    return column.kind === 'percent' ? percentWords(value as number | null) : formatINR(Number(value), { paise: true });
  };
  return {
    title: 'Return on investment', subtitle: project,
    meta: roiFigures(roi).map(({ label, kind, value, places }) => ({ label, value: value === null ? '—' : kind === 'percent' ? percentWords(value, places) : short(value) })),
    columns: columns.map((column) => ({ key: column.key, label: column.kind === 'rate' ? `${column.label} ${PER_WORDS[roi.statement.ratePer]}` : column.label, align: column.kind === 'month' ? ('left' as const) : ('right' as const) })),
    rows: roi.statement.months.map((month) => Object.fromEntries(columns.map((column) => [column.key, said(column, month)]))),
    footNote: roiNotes(roi).join(' '), generatedOn: dayText(taken.on), generatedBy: taken.by || undefined,
  };
}

export const againstWords = (roi: Pick<RoiFigures, 'rules'>): string => AGAINST_WORDS[roi.rules.against];
