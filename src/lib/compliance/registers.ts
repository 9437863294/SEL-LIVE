/**
 * The ten statutory registers, one writer each, ported from SEL's reference engine. A PO's checklist
 * picks a register by its layout key, so another principal employer's format is a new layout entry
 * and, only if its columns differ, a new writer here.
 *
 * The originals' formulas are kept, each with its calculated result, and Excel is told to
 * recalculate on opening.
 */

import type { Workbook } from 'exceljs';
import { halves } from './attendance.ts';
import { daysIn, dmy, excelDate, firstDay, monthName, monthParts, pad } from './dates.ts';
import { isFemale, num, r2, type Pay, type Prepared, type PreparedPerson } from './engine.ts';
import { DEDUCTION_COLUMNS, EARNING_COLUMNS } from './pay.ts';
import { columnName, formula, renderSheet, type CellValue, type Layouts, type RowValues, type SheetLayout } from './render.ts';
import { HEADS, SKILLS, type Head, type RegisterKey, type Skill } from './types.ts';

type Cells = Record<string, CellValue>;
interface Book { workbook: Workbook; sheets: SheetLayout[]; styles: readonly unknown[]; prep: Prepared }

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
/** A register with nothing to report says so in every column. */
const nilRow = (columns: number[], first?: CellValue): RowValues => ({ ...Object.fromEntries(columns.map((column) => [column, 'NIL'])), ...(first === undefined ? {} : { [columns[0]]: first }) });
const nil = (value: string | number) => (value === '' ? 'NIL' : value);
/** `M/S … LTD`, as Forms 9 and 26 head the page. */
const limited = (name: string) => name.replace(/LIMITED$/, 'LTD');
const byEmployee = (prep: Prepared) => new Map(prep.list.map((entry) => [entry.person.employeeId, entry]));

class Totals {
  private sums = new Map<number, number>();
  add(column: number, value: number) { this.sums.set(column, r2((this.sums.get(column) ?? 0) + num(value))); }
  /** Writes `=SUM(first:last)` for each column into a totals row. */
  write(set: Cells, row: number, columns: number[], first: number, last: number) {
    for (const column of columns) set[`${row},${column}`] = formula(`SUM(${columnName(column)}${first}:${columnName(column)}${last})`, this.sums.get(column) ?? 0);
  }
}

/** Days present, as the originals count them; a month with half days adds each as half a day. */
function presentFormula(area: string, pay: Pay) {
  const halfDays = pay.codes.filter((code) => { const [first, second] = halves(code); return first !== second && (first === 'P' || second === 'P'); });
  const text = halfDays.length ? `COUNTIF(${area},"P")+(COUNTIF(${area},"HD")+COUNTIF(${area},"P/*")+COUNTIF(${area},"*/P"))/2` : `COUNTIF(${area},"P")`;
  return formula(text, pay.count.P);
}

const HEAD_COLUMN: Record<Head, number> = { esi: 6, pf: 10, pt: 20, tds: 24, socy: 49, ins: 53, welfare: 64, others: 68 };

function muster({ workbook, sheets, styles, prep }: Book) {
  renderSheet(workbook, sheets[0], styles);
  const layout = sheets[1];
  const first = layout.ds!;
  const last = first + Math.max(prep.list.length, 1) - 1;
  const totals = new Totals();
  const rows = prep.list.map(({ person, row: entry, pay }, index): RowValues => {
    const row = first + index;
    const cells: RowValues = {
      1: index + 1, 2: person.name, 3: person.father, 4: person.sex, 5: dmy(person.dob), 6: person.empId, 7: person.designation, 8: dmy(person.doj),
      9: person.esiNo, 10: person.uan, 11: person.bamsId, 12: person.skill, 13: person.aadhaar, 14: person.caste, 15: person.location, 16: person.workType,
      49: presentFormula(`R${row}:AV${row}`, pay), 50: pay.rate,
      61: formula(`SUM(BA${row}:BH${row})`, pay.gross), 72: formula(`SUM(BJ${row}:BS${row})`, pay.ded), 73: formula(`BI${row}-BT${row}`, pay.after),
      74: pay.bonus, 75: pay.leaveEnc, 76: formula(`BU${row}+BV${row}+BW${row}`, pay.net), 77: dmy(entry.payDate),
    };
    pay.codes.forEach((code, day) => { cells[18 + day] = code; });
    EARNING_COLUMNS.forEach((column, at) => { cells[53 + at] = pay.e[column]; totals.add(53 + at, pay.e[column]); });
    DEDUCTION_COLUMNS.forEach((column, at) => { cells[62 + at] = pay.d[column]; totals.add(62 + at, pay.d[column]); });
    for (const [column, value] of [[49, pay.count.P], [61, pay.gross], [72, pay.ded], [73, pay.after], [74, pay.bonus], [75, pay.leaveEnc], [76, pay.net]] as const) totals.add(column, value);
    return cells;
  });
  const { config } = prep;
  const set: Cells = { '2,2': config.establishment, '2,57': config.principalPrinted, '3,69': monthName(prep.month), '3,74': monthParts(prep.month).year };
  if (config.contractor) set['3,1'] = `Name & Address of the contractor:- ${config.contractor}`;
  if (config.placeOfWork) set['3,52'] = `Place of Work:-  ${config.placeOfWork}`;
  totals.write(set, 53, [49, ...range(53, 76)], first, last);
  const all = { employer: 0, employee: 0, total: 0 };
  for (const head of HEADS) {
    const line = prep.remit[head];
    const column = HEAD_COLUMN[head];
    set[`59,${column}`] = line.employer;
    set[`60,${column}`] = line.employee;
    set[`61,${column}`] = line.total;
    set[`62,${column}`] = line.challan;
    set[`63,${column}`] = line.date ? excelDate(line.date) : '';
    for (const key of ['employer', 'employee', 'total'] as const) all[key] += line[key];
  }
  set['59,72'] = r2(all.employer);
  set['60,72'] = r2(all.employee);
  set['61,72'] = r2(all.total);
  renderSheet(workbook, layout, styles, { rows, set });
}

/** Two sheets, employees and labour. The form has 30 day columns: a 31-day month gets one more. */
function attendance({ workbook, sheets, styles, prep }: Book) {
  const { month, config } = prep;
  const days = daysIn(month);
  const extra = days === 31;
  const lastDayColumn = columnName(extra ? 35 : 34);
  const { year, month: number } = monthParts(month);
  (['employee', 'labour'] as const).forEach((group, at) => {
    const layout = sheets[at];
    const rows = prep.list.filter((entry) => entry.person.group === group).map(({ person, pay }, index): RowValues => {
      const row = layout.ds! + index;
      const cells: RowValues = { 1: index + 1, 2: index + 1, 3: person.name, [extra ? 36 : 35]: presentFormula(`E${row}:${lastDayColumn}${row}`, pay) };
      pay.codes.forEach((code, day) => { cells[5 + day] = code; });
      return cells;
    });
    const set: Cells = {
      '2,2': `Name of Establishment- ${config.establishmentFormal}       ${config.principalLegal ? `Owner - ${config.principalLegal}` : ''}`,
      '3,2': `For the Period From  01-${pad(number)}-${year} To ${days}-${pad(number)}-${year}`,
    };
    if (group === 'labour') set['1,2'] = `FORM D\nFORMAT OF ATTENDANCE REGISTER ${monthName(month).toUpperCase()} ${String(year).slice(2)}`;
    renderSheet(workbook, layout, styles, { rows, set, cloneColumn: extra ? 34 : 0, cloneValue: (row) => (row === 5 ? 31 : null) });
  });
}

/** `2026-04-01` → `01.4.2026`, the way the form has always written it. */
const rateDate = (iso: string) => { if (!iso) return ''; const [year, month, day] = iso.split('-'); return `${day}.${Number(month)}.${year}`; };

function labourDetails({ workbook, sheets, styles, prep }: Book) {
  const layout = sheets[0];
  const first = layout.ds!;
  const totals = new Totals();
  const rows = prep.list.filter((entry) => entry.person.wageType === 'daily').map(({ person, pay }, index): RowValues => {
    const row = first + index;
    const other = r2(pay.gross - pay.e.basic);
    const ded = r2(pay.d.pf + pay.d.esi + pay.d.pt);
    const net = r2(pay.gross - ded);
    ([[6, pay.e.basic], [7, other], [8, pay.gross], [9, pay.d.pf], [10, pay.d.esi], [11, pay.d.pt], [12, ded], [13, net]] as const).forEach(([column, value]) => totals.add(column, value));
    return {
      1: index + 1, 2: person.name, 3: pay.count.P, 4: pay.paidDays, 5: pay.rate, 6: formula(`E${row}*D${row}`, pay.e.basic), 7: other,
      8: formula(`F${row}+G${row}`, pay.gross), 9: pay.gross ? pay.d.pf : '', 10: pay.gross ? pay.d.esi : '', 11: pay.d.pt,
      12: formula(`I${row}+J${row}+K${row}`, ded), 13: formula(`H${row}-L${row}`, net),
    };
  });
  const { config, month } = prep;
  const { year, month: number } = monthParts(month);
  const set: Cells = {
    // The template's own first table is history the form carries; only its stale wage period goes.
    '13,2': '',
    '16,2': `Rate of Minimum Wages and since the date..${rateDate(config.rateFrom)}`,
    '18,3': config.rates['High Skilled'], '18,4': config.rates.Skilled, '18,5': config.rates['Semi Skilled'], '18,6': config.rates['Un Skilled'],
    '23,2': `Wage period From 01/${pad(number)}/${year}   To ${daysIn(month)}/${pad(number)}/${year}   (Monthly/Fortnightly/Weekly/Daily/Piece Rated)`,
  };
  totals.write(set, 42, range(6, 13), first, first + Math.max(rows.length, 1) - 1);
  renderSheet(workbook, layout, styles, { rows, set });
}

/** Excel refuses these in a sheet name, and more than 31 characters. */
const sheetName = (name: string) => name.replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 31) || 'Bank transfer';

function bankTransfer({ workbook, sheets, styles, prep }: Book) {
  const layout = sheets[0];
  const first = layout.ds!;
  const totals = new Totals();
  const rows = prep.list.map(({ person, row, pay }, index): RowValues => {
    totals.add(4, pay.net);
    totals.add(5, Math.round(pay.net));
    return { 1: index + 1, 2: person.empId, 3: person.name, 4: pay.net, 5: Math.round(pay.net), 6: dmy(row.payDate), 7: row.utr };
  });
  const set: Cells = { '2,1': monthName(prep.month) };
  totals.write(set, 50, [4, 5], first, first + Math.max(rows.length, 1) - 1);
  renderSheet(workbook, layout, styles, { name: sheetName(prep.config.principalShort), rows, set });
}

/** The wording of this form's own rows. */
const EQUAL_LABEL: Record<Skill, string> = { 'Un Skilled': 'Unskilled', 'Semi Skilled': 'Semiskilled', Skilled: 'skilled', 'High Skilled': 'Highly skilled' };

function equalRemuneration({ workbook, sheets, styles, prep }: Book) {
  const { totals, config } = prep;
  const set: Cells = { '3,3': config.establishment, '3,9': excelDate(firstDay(prep.month)), '4,3': totals.worked, '5,3': totals.men, '6,3': totals.women };
  SKILLS.forEach((skill, index) => {
    const row = 9 + index;
    const group = { men: 0, women: 0, basic: 0, da: 0, hra: 0, other: 0 };
    for (const { person, pay } of prep.list) {
      if (!pay.worked || person.skill !== skill) continue;
      if (isFemale(person.sex)) group.women += 1;
      else group.men += 1;
      group.basic += pay.e.basic;
      group.da += pay.e.da;
      group.hra += pay.e.hra;
      group.other += pay.e.conv + pay.e.spl + pay.e.ot + pay.e.misc + pay.e.nhfh;
    }
    Object.assign(set, {
      [`${row},1`]: EQUAL_LABEL[skill], [`${row},3`]: group.men, [`${row},4`]: group.women, [`${row},5`]: num(config.rates[skill]), [`${row},6`]: r2(group.basic),
      [`${row},7`]: group.da ? r2(group.da) : '', [`${row},8`]: r2(group.hra), [`${row},9`]: r2(group.other), [`${row},10`]: 'NA',
    });
  });
  renderSheet(workbook, sheets[0], styles, { set });
}

/** Completed years on the day of joining. */
export function ageAt(dob: string, on: string): number | '' {
  if (!dob || !on) return '';
  return Number(on.slice(0, 4)) - Number(dob.slice(0, 4)) - (on.slice(5) < dob.slice(5) ? 1 : 0);
}

function adultWorkers({ workbook, sheets, styles, prep }: Book) {
  const layout = sheets[0];
  const columns = range(1, 20);
  const numbered = (index: number): RowValues => ({ ...nilRow(columns), 1: index + 1, 2: index + 1, 13: 'NA' });
  const rows = prep.list.filter((entry) => entry.person.group === 'labour' && entry.pay.worked).map(({ person }, index): RowValues => ({
    ...numbered(index), 3: person.name, 4: nil(person.father), 5: nil(person.village), 6: nil(person.policeStation), 7: nil(person.district),
    8: nil(person.caste), 9: nil(person.address), 10: nil(dmy(person.doj)), 11: nil(ageAt(person.dob, person.doj)), 12: nil(person.workType),
  }));
  while (rows.length < layout.de! - layout.ds! + 1) rows.push(numbered(rows.length));
  renderSheet(workbook, layout, styles, { rows, fixed: true, set: { '2,1': excelDate(firstDay(prep.month)) } });
}

/** An incident names a person on the PO that month; one left behind by an ended deployment is not printed. */
function forPeople<T extends { employeeId: string }>(prep: Prepared, entries: T[]): Array<{ entry: T; who: PreparedPerson }> {
  const people = byEmployee(prep);
  return entries.flatMap((entry) => { const who = people.get(entry.employeeId); return who ? [{ entry, who }] : []; });
}

function overtime({ workbook, sheets, styles, prep }: Book) {
  renderSheet(workbook, sheets[0], styles);
  const { config, month } = prep;
  let total = 0;
  const rows = forPeople(prep, prep.incidents.ot).map(({ entry, who: { person } }, index): RowValues => {
    const amount = r2(num(entry.hours) * num(entry.otRate));
    total += amount;
    return { 1: index + 1, 2: person.name, 3: person.father, 4: person.sex, 5: person.designation, 6: person.empId, 7: dmy(entry.date), 8: num(entry.hours), 9: num(entry.rate), 10: num(entry.otRate), 11: amount };
  });
  const set: Cells = { '2,5': config.establishment, '2,12': config.principalPrinted, '4,12': monthName(month), '4,14': monthParts(month).year };
  if (config.contractor) set['4,5'] = config.contractor;
  if (config.placeOfWork) set['3,9'] = config.placeOfWork;
  if (rows.length) set['40,11'] = r2(total);
  renderSheet(workbook, sheets[1], styles, { rows: rows.length ? rows : [nilRow(range(1, 13))], fixed: true, set });
}

function finesAndAdvances({ workbook, sheets, styles, prep }: Book) {
  renderSheet(workbook, sheets[0], styles);
  const layout = sheets[1];
  const first = layout.ds!;
  const { config, month } = prep;
  const { year } = monthParts(month);
  let advances = 0;
  const rows = forPeople(prep, prep.incidents.fines).map(({ entry, who: { person, pay } }, index): RowValues => {
    const what = [entry.particulars, dmy(entry.date)].filter(Boolean).join(', ');
    const amount = num(entry.amount);
    if (entry.kind === 'advance') advances += amount;
    return {
      1: index + 1, 2: person.name, 3: person.father, 4: [person.designation, person.empId].filter(Boolean).join(' / '),
      ...(entry.kind === 'advance' ? { 9: what, 10: amount } : { [entry.kind === 'fine' ? 5 : 6]: what, 8: amount }),
      7: entry.showedCause, 11: `${monthName(month)} ${year}${pay.rate ? `, ${pay.rate}` : ''}`, 12: dmy(entry.recFirst), 13: dmy(entry.recLast), 14: entry.remarks,
    };
  });
  const last = first + Math.max(rows.length, layout.de! - first + 1) - 1;
  const set: Cells = {
    '3,1': `Name & Address of the Factory/Est.:-${config.establishment}`, '3,8': `Name & Address of the Principal Employer:-${config.principalPrinted}`,
    '5,12': monthName(month), '5,14': year, '38,10': formula(`SUM(J${first}:J${last})`, r2(advances)),
  };
  if (config.contractor) set['5,1'] = `Name & Address of the  contractor:- ${config.contractor}`;
  if (config.placeOfWork) set['5,8'] = `Place of Work:-  ${config.placeOfWork}`;
  renderSheet(workbook, layout, styles, { rows: rows.length ? rows : [nilRow(range(1, 14), 1)], fixed: true, set });
}

function compensatoryOff({ workbook, sheets, styles, prep }: Book) {
  const rows = forPeople(prep, prep.incidents.compoff).map(({ entry, who: { person } }, index): RowValues => ({
    1: index + 1, 2: person.empId, 3: person.name, 4: entry.relay, 5: entry.order, 6: monthParts(prep.month).year,
    [6 + entry.quarter]: entry.lost, [10 + entry.quarter]: entry.given, 15: entry.carried, 16: entry.remarks,
  }));
  renderSheet(workbook, sheets[0], styles, { rows: rows.length ? rows : [nilRow(range(1, 16))], fixed: true, set: { '1,1': `M/S ${limited(prep.config.establishmentFormal)}` } });
}

function accidents({ workbook, sheets, styles, prep }: Book) {
  const rows = prep.incidents.accidents.map((entry): RowValues => ({ 1: entry.name, 2: dmy(entry.date), 3: dmy(entry.reportDate), 4: entry.nature, 5: dmy(entry.returnDate), 6: entry.daysAbsent }));
  renderSheet(workbook, sheets[0], styles, { rows: rows.length ? rows : [nilRow(range(1, 6))], fixed: true, set: { '1,1': `M/s ${limited(prep.config.establishmentFormal)}     ` } });
}

const WRITERS: Record<RegisterKey, (book: Book) => void> = {
  muster, formd: attendance, labour: labourDetails, bank: bankTransfer, equal: equalRemuneration, adult: adultWorkers,
  ot: overtime, fines: finesAndAdvances, compoff: compensatoryOff, accidents,
};

/** Writes one register into an empty workbook. */
export function writeRegister(workbook: Workbook, layouts: Layouts, key: RegisterKey, prep: Prepared): void {
  workbook.creator = prep.config.establishment;
  workbook.calcProperties.fullCalcOnLoad = true;
  WRITERS[key]({ workbook, sheets: layouts.books[key], styles: layouts.styles, prep });
}
