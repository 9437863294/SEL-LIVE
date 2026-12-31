/**
 * What the ROI page shows, as named values: the figures at the top, and the columns of the table by
 * day, week or month. The page, the Excel file and the printed copy are all made from these, in the order
 * and under the names Field Control gives them.
 *
 * Pure.
 */

import { formatINR, formatINRCompact } from '../bill-tracking/money.ts';
import type { PrintReport } from '../print-table-report.ts';
import type { ExcelSheet } from '../report-excel.ts';
import { dayText } from './attention.ts';
import { groupDays, type Period, type RoiPeriod, type RoiStatement } from './roi.ts';
import { PER_WORDS, againstWords, missingRate, pctText, roiColumns, rulesInWords, type RoiFigures } from './roi-settings.ts';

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
const sentence = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

function figure({ statement, rules }: Pick<RoiFigures, 'statement' | 'rules'>, key: string): Omit<RoiValue, 'key' | 'label'> | null {
  const percent = (value: number | null, note: string, places = 1) => ({ kind: 'percent' as const, value, places, note, isBad: value !== null && value < 0 });
  const money = (value: number, note: string, isBad = false) => ({ kind: 'money' as const, value, places: 0, note, isBad });
  const share = statement.spent > 0 ? Math.round((statement.ccSpent / statement.spent) * 1000) / 10 : 0;
  switch (key) {
    case 'after': return percent(statement.roiAfter, statement.isCharged ? `${short(statement.after)} on ${short(statement.base)}` : 'Interest is switched off');
    case 'before': return percent(statement.roiBefore, `${short(statement.net)} received less spent`);
    case 'aMonth': return percent(statement.roiAMonth, statement.isCharged ? 'After interest, on average' : 'On average', 2);
    case 'ccSpent': return money(statement.ccSpent, statement.spent <= 0 ? 'Nothing spent yet' : statement.ccSpent === statement.spent ? 'All that was spent' : `${share}% of what was spent`);
    case 'balance': return money(Math.max(0, statement.balance), statement.balance > 0 ? 'Not paid back yet' : statement.balance < 0 ? `${short(-statement.balance)} received ahead` : 'Nothing left to pay back');
    case 'interest': return money(statement.interest, `${short(statement.interestThisMonth)} this month`);
    case 'left': return money(statement.after, 'Received less spent and interest', statement.after < 0);
    case 'breakEven': return money(statement.toBreakEven, statement.toBreakEven > 0 ? 'Still to be received' : statement.spent > 0 ? 'It has paid for itself' : 'Nothing spent yet');
    case 'base': return money(statement.base, sentence(againstWords(rules, statement.isCharged)));
    case 'mostOut': return money(statement.mostOut, 'Spent and not yet received');
    case 'most': return money(statement.most, 'At one time, so far');
    case 'received': return money(statement.received, 'From the client');
    case 'spent': return money(statement.spent, 'Paid in Daily Requisition');
    default: return null;
  }
}

/** The figures at the top, as Field Control has them. */
export const roiFigures = (roi: Pick<RoiFigures, 'statement' | 'columns' | 'rules'>): RoiValue[] =>
  roiColumns(roi.columns, 'figures').flatMap((rule) => {
    const found = rule.visible ? figure(roi, rule.key) : null;
    return found ? [{ key: rule.key, label: rule.label, ...found }] : [];
  });

export type RowKind = 'period' | 'money' | 'rate' | 'percent';
const ROW_VALUES: Record<string, { kind: RowKind; of: (row: RoiPeriod) => string | number | null }> = {
  month: { kind: 'period', of: (row) => row.from },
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

export interface RowColumn {
  key: string;
  label: string;
  kind: RowKind;
  of: (row: RoiPeriod) => string | number | null;
}
export const PERIOD_NAME: Record<Period, string> = { day: 'Day', week: 'Week', month: 'Month' };
/** A column and the one it says again when every row of the two is the same. */
const REPEATS = { ccSpent: 'spent', paidBack: 'received' } as const;
/**
 * The columns of the table, as Field Control has them. The first is named after what a row is, unless
 * somebody has named it. One that would only repeat its neighbour is left out.
 */
export function rowColumns(columns: RoiFigures['columns'], by: Period, periods: readonly RoiPeriod[]): RowColumn[] {
  const rules = roiColumns(columns, 'months').filter((rule) => rule.visible);
  const isRepeat = (key: string): boolean => {
    if (!Object.hasOwn(REPEATS, key)) return false;
    const [own, other] = [key as keyof typeof REPEATS, REPEATS[key as keyof typeof REPEATS]];
    return rules.some((rule) => rule.key === other) && periods.every((period) => period[own] === period[other]);
  };
  return rules.flatMap((rule) => (ROW_VALUES[rule.key] && !isRepeat(rule.key) ? [{ key: rule.key, label: rule.key === 'month' && rule.label === 'Period' ? PERIOD_NAME[by] : rule.label, ...ROW_VALUES[rule.key]! }] : []));
}

export const rateText = (month: Pick<RoiPeriod, 'ratePct' | 'isMixed'>): string => (month.ratePct === null ? '' : `${pctText(month.ratePct)}${month.isMixed ? ' avg' : ''}`);
export const percentWords = (value: number | null, places = 1): string => (value === null ? '—' : `${value.toFixed(places)}%`);
const inWords = (date: string, options: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
const dayMonth = (date: string): string => `${date.slice(8, 10)} ${inWords(date, { month: 'short' })}`;
/** "31 Dec 2026", "28 Dec – 03 Jan 2027", "Dec 2026"; without the year where a chart has no room for it. */
export function periodName({ from, to }: Pick<RoiPeriod, 'from' | 'to'>, by: Period, hasYear = true): string {
  const year = hasYear ? ` ${to.slice(0, 4)}` : '';
  if (by === 'month') return hasYear ? `${inWords(from, { month: 'short' })}${year}` : `${inWords(from, { month: 'short' })} ${from.slice(2, 4)}`;
  if (by === 'day') return `${dayMonth(from)}${year}`;
  return hasYear ? `${dayMonth(from)} – ${dayMonth(to)}${year}` : dayMonth(from);
}

/** What a reader has to know beside the figures, a line each. The files are read by others than their maker, so none says "you". */
export function roiNotes({ statement, rules, isOwn }: Pick<RoiFigures, 'statement' | 'rules' | 'isOwn'>): string[] {
  const noRate = missingRate({ statement, rules });
  return [
    `${rulesInWords(rules)} That is ${formatINR(statement.base, { paise: true })}.${isOwn ? ' These rules are this project’s own.' : ''}`,
    `Paid from CC is ${rules.counts === 'all' ? 'all that was spent' : 'what a CC account paid'}, and paid back to CC is what was received${rules.lowers === 'cc' ? ' into a CC account' : ''}. Where more is paid back than was paid, the CC in use goes below zero, and nothing is charged or earned on it.`,
    ...(noRate ? [`${noRate.text}, so the interest is less than it should be.`] : []),
    ...(statement.unknownSpent > 0 && rules.charge && rules.counts === 'cc' ? [`${formatINR(statement.unknownSpent, { paise: true })} was paid with no bank account on record. ${rules.unknown === 'cc' ? 'It is counted as paid from CC.' : 'No interest is counted on it.'}`] : []),
  ];
}

export const roiFileName = (project: string, by: Period, today: string): string => `ROI by ${by} - ${project.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)} - ${today}`;

const MONEY = '#,##0.00';
const FORMAT: Record<RowKind, string> = { period: 'dd-mmm-yyyy', money: MONEY, rate: '0.00##%', percent: '0.0%' };

/** The ROI page as a workbook: the figures and what they rest on, and every day, week or month. */
export function roiSheets(roi: RoiFigures, project: string, by: Period, taken: { on: string; by: string }): ExcelSheet[] {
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
  const periods = groupDays(statement.days, by);
  const columns = rowColumns(roi.columns, by, periods);
  const cell = (column: RowColumn, row: RoiPeriod) => {
    const value = column.of(row);
    if (value === null) return '';
    // A week is written out; a day and a month are dates, which Excel can sort and group.
    if (column.kind === 'period') return by === 'week' ? periodName(row, by) : new Date(`${value}T00:00:00Z`);
    return column.kind === 'money' ? value : Number(value) / 100;
  };
  return [
    { name: 'ROI', columns: [{ header: 'Figure', key: 'label', width: 34 }, { header: 'Value (amounts in ₹)', key: 'value', width: 28 }, { header: 'Note', key: 'note', width: 80 }], rows, cellFormat: (index, key) => (key === 'value' ? formats[index] : undefined) },
    {
      name: `By ${by}`,
      columns: columns.map((column) => ({ header: column.kind === 'rate' ? `${column.label} (${PER_WORDS[statement.ratePer]})` : column.kind === 'money' ? `${column.label} (₹)` : column.label, key: column.key, width: Math.max(column.kind === 'period' && by === 'week' ? 26 : 14, column.label.length + 6), numFmt: column.kind === 'period' && by === 'month' ? 'mmm yyyy' : FORMAT[column.kind] })),
      rows: periods.map((row) => Object.fromEntries(columns.map((column) => [column.key, cell(column, row)]))),
      // An average is a number like the others, and says that it is one.
      cellFormat: (index, key) => (key === 'rate' && periods[index]?.isMixed ? '0.00##% "avg"' : undefined),
    },
  ];
}

/** The same on paper: the figures above the table, every row in it. */
export function roiPrint(roi: RoiFigures, project: string, by: Period, taken: { on: string; by: string }): PrintReport {
  const periods = groupDays(roi.statement.days, by);
  const columns = rowColumns(roi.columns, by, periods);
  const said = (column: RowColumn, row: RoiPeriod): string => {
    const value = column.of(row);
    if (column.kind === 'period') return periodName(row, by);
    if (column.kind === 'rate') return rateText(row);
    return column.kind === 'percent' ? percentWords(value as number | null) : formatINR(Number(value), { paise: true });
  };
  return {
    title: `Return on investment by ${by}`, subtitle: project,
    meta: roiFigures(roi).map(({ label, kind, value, places }) => ({ label, value: value === null ? '—' : kind === 'percent' ? percentWords(value, places) : short(value) })),
    columns: columns.map((column) => ({ key: column.key, label: column.kind === 'rate' ? `${column.label} ${PER_WORDS[roi.statement.ratePer]}` : column.label, align: column.kind === 'period' ? ('left' as const) : ('right' as const) })),
    rows: periods.map((row) => Object.fromEntries(columns.map((column) => [column.key, said(column, row)]))),
    footNote: roiNotes(roi).join(' '), generatedOn: dayText(taken.on), generatedBy: taken.by || undefined,
  };
}
