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
import { inOrder, periodsOf, returnTotals, roiFindings, roiNow, roiStanding, type ProjectReturnRow } from './roi-insights.ts';
import { type Period, type RoiPeriod, type RoiStatement } from './roi.ts';
import { PER_WORDS, againstWords, missingRate, pctText, roiColumns, rulesInWords, type RoiFigures } from './roi-settings.ts';

export interface RoiValue {
  key: string;
  label: string;
  kind: 'money' | 'percent' | 'days';
  /** Null where it has no answer yet; `note` then says why. */
  value: number | null;
  /** Decimals of a percentage. */
  places: number;
  note: string;
  isBad: boolean;
}

const short = (value: number): string => formatINRCompact(value);
const sentence = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

function figure(roi: Pick<RoiFigures, 'statement' | 'rules' | 'toCome' | 'ifs'>, key: string): Omit<RoiValue, 'key' | 'label'> | null {
  const percent = (value: number | null, note: string, places = 1) => ({ kind: 'percent' as const, value, places, note, isBad: value !== null && value < 0 });
  const money = (value: number, note: string, isBad = false) => ({ kind: 'money' as const, value, places: 0, note, isBad });
  const { statement, rules } = roi;
  const share = statement.spent > 0 ? Math.round((statement.ccSpent / statement.spent) * 1000) / 10 : 0;
  switch (key) {
    case 'expected': {
      const { toCome, ifs: { settled: { pct, left } } } = roi;
      return percent(pct, !toCome.toReceive && !toCome.retention && !toCome.toPay ? 'Nothing is outstanding or waiting' : `${short(Math.abs(left))} ${left < 0 ? 'short' : 'left'} by then`);
    }
    case 'irr': return percent(statement.irrPct, statement.irrPct !== null ? 'Before interest, on the days money moved' : statement.net < 0 ? 'Once it has paid itself back' : statement.received || statement.spent ? 'Too new, or paid ahead of spending' : 'Nothing has moved yet');
    case 'aDay': return money(statement.interestADay, statement.interestADay > 0 ? `${short(statement.interestADay * 30)} in thirty days` : statement.isCharged ? 'Nothing is in use' : 'Interest is switched off');
    case 'daysOut': return { kind: 'days' as const, value: statement.daysOut, places: 0, note: 'On average, so far', isBad: false };
    case 'before': return percent(statement.roiBefore, `${short(statement.net)} received less spent`);
    case 'aMonth': return percent(statement.roiAMonth, statement.isCharged ? 'After interest, on average' : 'On average', 2);
    case 'ccSpent': return money(statement.ccSpent, statement.spent <= 0 ? 'Nothing spent yet' : statement.ccSpent === statement.spent ? 'All that was spent' : `${share}% of what was spent`);
    case 'balance': return money(Math.max(0, statement.balance), statement.balance > 0 ? 'Not paid back yet' : statement.balance < 0 ? `${short(-statement.balance)} received ahead` : 'Nothing left to pay back');
    case 'interest': return money(statement.interest, `${short(statement.interestThisMonth)} this month`);
    case 'left': return money(statement.after, 'Received less spent and interest', statement.after < 0);
    case 'breakEven': return money(statement.toBreakEven, statement.toBreakEven > 0 ? 'Still to be received' : statement.paidOffOn ? `Paid for itself on ${dayText(statement.paidOffOn)}` : 'Nothing spent yet');
    case 'base': return money(statement.base, sentence(againstWords(rules, statement.isCharged)));
    case 'mostOut': return money(statement.mostOut, 'Spent and not yet received');
    case 'most': return money(statement.most, 'At one time, so far');
    case 'received': return money(statement.received, 'From the client');
    case 'spent': return money(statement.spent, 'Paid in Daily Requisition');
    default: return null;
  }
}

/** The figures at the top, as Field Control has them. */
export const roiFigures = (roi: Pick<RoiFigures, 'statement' | 'columns' | 'rules' | 'toCome' | 'ifs'>): RoiValue[] =>
  roiColumns(roi.columns, 'figures').flatMap((rule) => {
    const found = rule.visible ? figure(roi, rule.key) : null;
    return found ? [{ key: rule.key, label: rule.label, ...found }] : [];
  });

/** A figure in words: "₹4.77 Cr", "12.5%", "64 days". */
export const valueWords = ({ kind, value, places }: Pick<RoiValue, 'kind' | 'value' | 'places'>): string => (value === null ? '—' : kind === 'percent' ? percentWords(value, places) : kind === 'days' ? `${value.toLocaleString('en-IN')} ${value === 1 ? 'day' : 'days'}` : short(value));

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
    'ROI once all is settled takes what is billed or held by the client as received today, and what waits for payment as paid today. Interest from today on is not in it.',
    ...(noRate ? [`${noRate.text}, so the interest is less than it should be.`] : []),
    ...(statement.unknownSpent > 0 && rules.charge && rules.counts === 'cc' ? [`${formatINR(statement.unknownSpent, { paise: true })} was paid with no bank account on record. ${rules.unknown === 'cc' ? 'It is counted as paid from CC.' : 'No interest is counted on it.'}`] : []),
  ];
}

export const roiFileName = (project: string, by: Period, year: string | null, today: string): string => `ROI by ${by}${year ? ` FY ${year}` : ''} - ${project.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)} - ${today}`;

const MONEY = '#,##0.00';
const TARGET = '0.0##%';
const FORMAT: Record<RowKind, string> = { period: 'dd-mmm-yyyy', money: MONEY, rate: '0.00##%', percent: '0.0%' };

/** The financial year in words, for a file that holds one alone. */
const yearWords = (year: string | null): string => (year === null ? 'From the beginning' : `Financial year ${year}`);
const headline = (roi: RoiFigures): { pct: number | null; words: string; standing: string } => {
  const pct = roiNow(roi);
  return { pct, words: `${short(roi.statement.after)} on ${short(roi.statement.base)}, ${againstWords(roi.rules, roi.statement.isCharged)}`, standing: roiStanding(roi).text };
};

/** The ROI page as a workbook: the figures and what they rest on, what moves them, and every day, week or month. */
export function roiSheets(roi: RoiFigures, project: string, by: Period, year: string | null, taken: { on: string; by: string }): ExcelSheet[] {
  const { statement } = roi;
  const lead = headline(roi);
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
  put(statement.isCharged ? 'ROI after interest' : 'ROI', lead.pct === null ? '' : lead.pct / 100, lead.words, '0.0%');
  put('How it stands', lead.standing);
  if (roi.rules.target !== null) put('Target', roi.rules.target / 100, '', TARGET);
  put('Received', statement.received, '', MONEY);
  put('Spent', statement.spent, '', MONEY);
  for (const { label, kind, value, places, note } of figures) put(label, value === null ? '' : kind === 'percent' ? value / 100 : value, note, kind === 'percent' ? `0.${'0'.repeat(places)}%` : kind === 'days' ? '#,##0' : MONEY);
  for (const account of statement.accounts) put(`Paid from ${account.name}`, account.spent, `${formatINR(account.interest, { paise: true })} interest`, MONEY);
  for (const finding of roiFindings(roi)) put('What moves the ROI', finding.title, finding.detail);
  put('Rows are of', yearWords(year));
  for (const note of roiNotes(roi)) put('Please note', '', note);
  const { periods } = periodsOf(statement.days, by, year);
  const columns = rowColumns(roi.columns, by, periods);
  const cell = (column: RowColumn, row: RoiPeriod) => {
    const value = column.of(row);
    if (value === null) return '';
    // A week is written out; a day and a month are dates, which Excel can sort and group.
    if (column.kind === 'period') return by === 'week' ? periodName(row, by) : new Date(`${value}T00:00:00Z`);
    return column.kind === 'money' ? value : Number(value) / 100;
  };
  return [
    { name: 'ROI', columns: [{ header: 'Figure', key: 'label', width: 34 }, { header: 'Value (amounts in ₹)', key: 'value', width: 44 }, { header: 'Note', key: 'note', width: 80 }], rows, cellFormat: (index, key) => (key === 'value' ? formats[index] : undefined) },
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
export function roiPrint(roi: RoiFigures, project: string, by: Period, year: string | null, taken: { on: string; by: string }): PrintReport {
  const { statement } = roi;
  const lead = headline(roi);
  const { periods } = periodsOf(statement.days, by, year);
  const columns = rowColumns(roi.columns, by, periods);
  const said = (column: RowColumn, row: RoiPeriod): string => {
    const value = column.of(row);
    if (column.kind === 'period') return periodName(row, by);
    if (column.kind === 'rate') return rateText(row);
    return column.kind === 'percent' ? percentWords(value as number | null) : formatINR(Number(value), { paise: true });
  };
  return {
    title: `Return on investment by ${by}`, subtitle: project,
    meta: [
      { label: statement.isCharged ? 'ROI after interest' : 'ROI', value: `${percentWords(lead.pct)} (${lead.standing.toLowerCase()})` }, ...(roi.rules.target !== null ? [{ label: 'Target', value: pctText(roi.rules.target) }] : []),
      { label: 'Received', value: short(statement.received) }, { label: 'Spent', value: short(statement.spent) }, ...roiFigures(roi).map((one) => ({ label: one.label, value: valueWords(one) })), { label: 'Rows', value: yearWords(year) },
    ],
    columns: columns.map((column) => ({ key: column.key, label: column.kind === 'rate' ? `${column.label} ${PER_WORDS[roi.statement.ratePer]}` : column.label, align: column.kind === 'period' ? ('left' as const) : ('right' as const) })),
    rows: periods.map((row) => Object.fromEntries(columns.map((column) => [column.key, said(column, row)]))),
    footNote: [...roiFindings(roi).map((finding) => `${finding.title}. ${finding.detail}`), ...roiNotes(roi)].join(' '), generatedOn: dayText(taken.on), generatedBy: taken.by || undefined,
  };
}

/** Every project's return as a workbook. */
export function returnsSheet(rows: readonly ProjectReturnRow[], leftOut: { closed: readonly string[]; failed: readonly string[]; ended: number; idle: number }, taken: { on: string; by: string }): ExcelSheet[] {
  const totals = returnTotals(rows);
  const share = (value: number | null) => (value === null ? '' : Math.round(value * 10) / 1000);
  const row = (name: string, of: Pick<ProjectReturnRow, 'received' | 'spent' | 'interest' | 'left' | 'pct' | 'balance' | 'aDay'>, more: Record<string, unknown> = {}) => ({ name, received: of.received, spent: of.spent, interest: of.interest, left: of.left, pct: share(of.pct), balance: of.balance, aDay: of.aDay, ...more });
  return [
    {
      name: 'ROI by project',
      columns: [
        { header: 'Project', key: 'name', width: 46 }, { header: 'Received (₹)', key: 'received', width: 20, numFmt: MONEY }, { header: 'Spent (₹)', key: 'spent', width: 20, numFmt: MONEY }, { header: 'Interest (₹)', key: 'interest', width: 18, numFmt: MONEY },
        { header: 'Left after interest (₹)', key: 'left', width: 24, numFmt: MONEY }, { header: 'ROI', key: 'pct', width: 10, numFmt: '0.0%' }, { header: 'Target', key: 'target', width: 10, numFmt: TARGET }, { header: 'Once all is settled', key: 'expected', width: 19, numFmt: '0.0%' },
        { header: 'How it stands', key: 'standing', width: 20 }, { header: 'CC in use now (₹)', key: 'balance', width: 20, numFmt: MONEY }, { header: 'Interest a day (₹)', key: 'aDay', width: 18, numFmt: MONEY },
      ],
      rows: [...inOrder(rows, 'roi').map((one) => row(one.name, one, { target: one.target === null ? '' : one.target / 100, expected: share(one.expectedPct), standing: one.standing.text })), row('Total, on all spending', totals)],
    },
    { name: 'About', columns: [{ header: 'About', key: 'label', width: 28 }, { header: 'Value', key: 'value', width: 90 }], rows: [{ label: 'Figures as on', value: dayText(taken.on) }, ...(taken.by ? [{ label: 'Taken by', value: taken.by }] : []), ...(leftOut.failed.length ? [{ label: 'Not in this file', value: `Could not be read when it was made: ${leftOut.failed.join(', ')}` }] : []),
        ...(leftOut.closed.length ? [{ label: 'Not in this file', value: `Not open to the person who made it: ${leftOut.closed.join(', ')}` }] : []), ...(leftOut.ended ? [{ label: 'Not in this file', value: `${leftOut.ended} closed or inactive ${leftOut.ended === 1 ? 'project' : 'projects'}` }] : []),
        ...(leftOut.idle ? [{ label: 'Not in this file', value: `${leftOut.idle} with nothing received or spent` }] : [])] },
  ];
}
