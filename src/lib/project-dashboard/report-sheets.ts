/**
 * The Project Dashboard as an Excel workbook: a Summary of every figure, and a sheet for each list
 * and chart. Amounts, counts, percentages and dates go in as real values, so they can be added up.
 *
 * Pure: `exportWorkbook` writes the file.
 */

import type { ExcelColumn, ExcelSheet } from '../report-excel.ts';
import type { ProjectReport, ReportFigure } from './report.ts';

const MONEY = '#,##0.00';
const COUNT = '#,##0';
const PERCENT = '0.0%';
const DATE = 'dd-mmm-yyyy';
const FORMAT: Record<ReportFigure['kind'], string | undefined> = { money: MONEY, count: COUNT, percent: PERCENT, date: DATE, text: undefined };

/** A 'YYYY-MM-DD' as the date Excel keeps, whatever the time zone of the computer. */
const dateCell = (value: string): Date | string => {
  const at = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(at.getTime()) ? value : at;
};
const cell = (figure: ReportFigure): string | number | Date => {
  if (figure.value === null) return '';
  if (figure.kind === 'percent') return Number(figure.value) / 100;
  return figure.kind === 'date' ? dateCell(String(figure.value)) : figure.value;
};
const share = (value: number | null): number | '' => (value === null ? '' : value / 100);

const SCOPE_NAME = { supply: 'Supply', civil: 'Civil', erection: 'Erection' } as const;
const TONE = { danger: 'High', warning: 'Medium' } as const;
const WITHOUT = { none: 'Nothing recorded', closed: 'Not open', failed: 'Could not be read' } as const;

const amountColumns = (label: string): ExcelColumn[] => [{ header: label, key: 'label', width: 40 }, { header: 'Amount (₹)', key: 'amount', width: 20, numFmt: MONEY }];

export function reportSheets(report: ProjectReport, taken: { on: string; by: string }): ExcelSheet[] {
  const rows: Record<string, unknown>[] = [];
  const kinds: ReportFigure['kind'][] = [];
  const put = (section: string, figure: ReportFigure) => {
    rows.push({ section, label: figure.label, value: cell(figure), note: figure.note ?? '' });
    kinds.push(figure.kind);
  };
  const say = (section: string, label: string, value: string, note = '') => put(section, { label, kind: 'text', value, note });

  say('Project', 'Project', report.project);
  for (const fact of report.facts) put('Project', fact);
  put('Project', { label: 'Figures as on', kind: 'date', value: taken.on });
  if (taken.by) say('Project', 'Taken by', taken.by);
  for (const figure of [...report.money, ...report.moreMoney]) put('Money and work', figure);
  if (report.attention) put('Needs attention', { label: 'Points', kind: 'count', value: report.attention.length, note: report.attention.length ? 'Each is on the sheet Needs attention' : 'Nothing is expired, overdue or due soon in what this file holds' });
  for (const { title, figures, without, remark } of report.modules) {
    if (without) say(title, WITHOUT[without], '', without === 'closed' ? `It takes ${remark}.` : remark);
    figures.forEach((figure, index) => put(title, index === 0 && remark ? { ...figure, note: [figure.note, remark].filter(Boolean).join('. ') } : figure));
  }
  if (report.roiNote) say('About this file', 'ROI', '', report.roiNote);
  for (const line of report.missing) say('About this file', 'Please note', '', line);

  const sheets: ExcelSheet[] = [
    {
      name: 'Summary',
      columns: [{ header: 'Section', key: 'section', width: 26 }, { header: 'Figure', key: 'label', width: 32 }, { header: 'Value (amounts in ₹)', key: 'value', width: 30 }, { header: 'Note', key: 'note', width: 60 }],
      rows,
      cellFormat: (index, key) => (key === 'value' ? FORMAT[kinds[index]!] : undefined),
    },
  ];

  if (report.work.length) {
    sheets.push({
      name: 'Work status',
      columns: [
        { header: 'Scope', key: 'scope', width: 14 }, { header: 'BOQ lines', key: 'lines', width: 12, numFmt: COUNT }, { header: 'Total value (₹)', key: 'total', width: 20, numFmt: MONEY }, { header: 'Done (₹)', key: 'done', width: 20, numFmt: MONEY }, { header: 'Done %', key: 'donePct', width: 10, numFmt: PERCENT },
        { header: 'Left to do (₹)', key: 'left', width: 20, numFmt: MONEY }, { header: 'Agreed by the client (₹)', key: 'agreed', width: 24, numFmt: MONEY }, { header: 'Agreed %', key: 'agreedPct', width: 11, numFmt: PERCENT },
        { header: 'Ordered (₹)', key: 'ordered', width: 20, numFmt: MONEY }, { header: 'Ordered %', key: 'orderedPct', width: 11, numFmt: PERCENT }, { header: 'Points ahead of plan', key: 'ahead', width: 21, numFmt: '0.0' }, { header: 'Note', key: 'note', width: 56 },
      ],
      rows: [
        ...report.work.map((scope) => (scope.total === 0 ? { scope: SCOPE_NAME[scope.key], lines: scope.lines, note: scope.lines ? 'The BOQ lines have no price, so progress cannot be shown in rupees' : 'No line in the BOQ' } : { scope: SCOPE_NAME[scope.key], lines: scope.lines, total: scope.total, done: scope.done, donePct: share(scope.donePct), left: scope.left, agreed: scope.agreed, agreedPct: share(scope.agreedPct), ordered: scope.ordered ?? '', orderedPct: share(scope.orderedPct), ahead: scope.aheadPoints ?? '' })),
        ...(report.workTotal ? [{ scope: 'Total', lines: report.work.reduce((so, scope) => so + scope.lines, 0), total: report.workTotal.total, done: report.workTotal.done, donePct: share(report.workTotal.donePct), left: report.workTotal.left, note: report.workNote }] : []),
      ],
    });
  }
  if (report.attention?.length) {
    sheets.push({
      name: 'Needs attention',
      columns: [{ header: 'Priority', key: 'tone', width: 12 }, { header: 'What', key: 'title', width: 60 }, { header: 'Detail', key: 'detail', width: 70 }],
      rows: report.attention.map((line) => ({ tone: TONE[line.tone], title: line.title, detail: line.detail })),
    });
  }
  if (report.months.length) {
    sheets.push({
      name: 'Month by month',
      columns: [{ header: 'Month', key: 'month', width: 14, numFmt: 'mmm yyyy' }, { header: 'Billed, net (₹)', key: 'billed', width: 20, numFmt: MONEY }, { header: 'Received (₹)', key: 'received', width: 20, numFmt: MONEY }, { header: 'Spent (₹)', key: 'spent', width: 20, numFmt: MONEY }],
      rows: report.months.map((point) => ({ month: dateCell(`${point.month}-01`), billed: point.billed ?? '', received: point.received ?? '', spent: point.spent ?? '' })),
    });
  }
  const list = (name: string, label: string, lines: readonly { label: string; amount: number }[] | null) => {
    if (lines?.some((line) => line.amount)) sheets.push({ name, columns: amountColumns(label), rows: [...lines.map((line) => ({ label: line.label, amount: line.amount })), { label: 'Total', amount: Math.round(lines.reduce((so, line) => so + line.amount, 0) * 100) / 100 }] });
  };
  list('Spent by head', 'Head of account', report.heads);
  list('Billed by category', 'Category', report.categories);
  list('Outstanding by age', 'How long it has been owed', report.ageing);
  return sheets;
}
