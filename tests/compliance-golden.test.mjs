/**
 * Labour Compliance — the ten registers against SEL's real June 2026 TPSODL files, cell for cell.
 * The fixture carries made-up names (scripts/make-compliance-fixture.mjs). Run: npm run test:compliance
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';

import { prepare } from '../src/lib/compliance/engine.ts';
import { writeRegister } from '../src/lib/compliance/registers.ts';
import { REGISTER_KEYS } from '../src/lib/compliance/types.ts';

const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const layouts = json('../src/lib/compliance/layouts.json');
const { input, expected } = json('./fixtures/compliance-june-2026.json');

function valueOf(cell) {
  let value = cell.value;
  if (value && typeof value === 'object' && !(value instanceof Date)) value = value.formula || value.sharedFormula ? value.result : (value.richText?.map((part) => part.text).join('') ?? value.error);
  if (value === undefined || value === null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return typeof value === 'number' ? Math.round(value * 100) / 100 : String(value).trim();
}

/** Written to a file and read back, so what is checked is what Excel would open. */
async function build(key, data = input) {
  const workbook = new ExcelJS.Workbook();
  writeRegister(workbook, layouts, key, prepare(data));
  const saved = new ExcelJS.Workbook();
  await saved.xlsx.load(await workbook.xlsx.writeBuffer());
  return saved;
}

function differences(sheet, want) {
  const found = new Map();
  const seen = new Set();
  sheet.eachRow((row) => row.eachCell((cell) => {
    if (cell.isMerged && cell.master.address !== cell.address) return;
    seen.add(cell.address);
    const value = valueOf(cell);
    if (value !== (want.cells[cell.address] ?? '')) found.set(cell.address, [want.cells[cell.address] ?? '', value]);
  }));
  for (const [address, value] of Object.entries(want.cells)) if (!seen.has(address)) found.set(address, [value, '']);
  return found;
}

const books = Object.fromEntries(await Promise.all(REGISTER_KEYS.map(async (key) => [key, await build(key)])));

test('June 2026: the totals SEL submitted', () => {
  const { totals } = prepare(input);
  assert.deepEqual(totals, { head: 45, worked: 28, men: 27, women: 1, gross: 840012, pf: 41757, esi: 1079, esiWages: 143192, net: 797176, ded: 42836 });
});

test('merged ranges, column widths, hidden columns and frozen panes match on all ten', () => {
  for (const key of REGISTER_KEYS) {
    assert.deepEqual(books[key].worksheets.map((sheet) => sheet.name), expected[key].map((sheet) => sheet.name), key);
    books[key].worksheets.forEach((sheet, index) => {
      const want = expected[key][index];
      assert.deepEqual([...(sheet.model.merges ?? [])].sort(), want.merges, `${key} ${sheet.name}: merges`);
      want.widths.forEach((width, at) => {
        const column = sheet.getColumn(at + 1);
        if (width === 'hidden') assert.equal(column.hidden, true, `${key} ${sheet.name}: column ${at + 1} is hidden`);
        else assert.ok(Math.abs((column.width ?? 0) - width) < 0.02, `${key} ${sheet.name}: width of column ${at + 1}`);
      });
      const view = sheet.views?.[0];
      assert.deepEqual(view?.state === 'frozen' ? [view.xSplit, view.ySplit] : null, want.frozen, `${key} ${sheet.name}: frozen panes`);
    });
  }
});

test('seven registers match every cell', () => {
  for (const key of ['formd', 'equal', 'adult', 'ot', 'fines', 'compoff', 'accidents']) {
    books[key].worksheets.forEach((sheet, index) => assert.deepEqual([...differences(sheet, expected[key][index])], [], `${key} ${sheet.name}`));
  }
});

test('the other three differ only where intended', () => {
  // ESI of five labourers is rounded up to the rupee; their total deduction and net follow, and the column totals.
  const esiRows = [36, 39, 47, 50, 51];
  const wages = differences(books.muster.getWorksheet('McW'), expected.muster[1]);
  // The remittance amounts are the calculated ones; June's typed figures are not in the fixture.
  for (const address of [...wages.keys()]) if (/^[A-Z]+(59|6[0-3])$/.test(address)) wages.delete(address);
  assert.deepEqual([...wages.keys()].filter((address) => address.endsWith('53')).sort(), ['BJ53', 'BT53', 'BU53', 'BX53']);
  const changed = [...wages.keys()].filter((address) => !address.endsWith('53'));
  assert.deepEqual([...new Set(changed.map((address) => address.replace(/\d+/, '')))].sort(), ['BJ', 'BT', 'BU', 'BX']);
  assert.deepEqual([...new Set(changed.map((address) => Number(address.replace(/\D+/, ''))))].sort((a, b) => a - b), esiRows);
  assert.deepEqual(esiRows.map((row) => wages.get(`BJ${row}`)[1]).sort(), [133, 133, 140, 149, 149]);
  assert.equal(differences(books.muster.worksheets[0], expected.muster[0]).size, 0);

  const labour = differences(books.labour.worksheets[0], expected.labour[0]);
  assert.match(labour.get('B13')[0], /05\/2024/);
  labour.delete('B13');
  assert.deepEqual([...new Set([...labour.keys()].map((address) => address[0]))].sort(), ['J', 'L', 'M'], 'only ESI, total deduction and net');

  const bank = differences(books.bank.worksheets[0], expected.bank[0]);
  assert.deepEqual([...new Set([...bank.keys()].map((address) => address[0]))].sort(), ['D', 'E']);
  books.bank.worksheets[0].eachRow((row, number) => { if (number >= 5 && number <= 49) assert.equal(valueOf(row.getCell(5)), Math.round(valueOf(row.getCell(4)))); });
});

test('a 31-day month: Form D gains a day-31 column and its count covers it', async () => {
  const july = structuredClone(input);
  july.month = '2026-07';
  for (const { row } of july.people) row.codes.push(row.codes[0]);
  const { list } = prepare(july);
  const book = await build('formd', july);
  const [employees, labour] = book.worksheets;
  assert.equal(valueOf(employees.getCell('AI5')), 31);
  assert.match(valueOf(employees.getCell('B3')), /01-07-2026 To 31-07-2026/);
  assert.match(valueOf(labour.getCell('B1')), /JULY 26/);
  assert.equal(employees.getCell('AJ6').value.formula, 'COUNTIF(E6:AI6,"P")');
  const first = list.find((entry) => entry.person.group === 'employee');
  assert.equal(valueOf(employees.getCell('AI6')), first.row.codes[30]);
  assert.equal(valueOf(employees.getCell('AJ6')) || 0, first.pay.count.P);
  assert.ok(employees.model.merges.includes('B1:AL1'), 'the heading spans the extra column');
  const muster = (await build('muster', july)).getWorksheet('McW');
  assert.equal(valueOf(muster.getCell('AV8')), list[0].row.codes[30]);
});

test('one entry in each incident register', async () => {
  const month = structuredClone(input);
  const worker = month.people.find((entry) => entry.person.wageType === 'daily' && entry.row.paidDays > 0).person;
  const before = prepare(input).list.find((entry) => entry.person.employeeId === worker.employeeId).pay;
  const base = { id: 'x', employeeId: worker.employeeId };
  month.incidents = {
    ot: [{ ...base, date: '2026-06-10', hours: 3, rate: 59, otRate: 118 }],
    fines: [{ ...base, kind: 'fine', date: '2026-06-11', particulars: 'Late', showedCause: 'Yes', amount: 50, recFirst: '2026-06-30', recLast: '2026-06-30', remarks: '' }],
    accidents: [{ id: 'a', name: worker.name, date: '2026-06-12', reportDate: '2026-06-12', nature: 'Slip', returnDate: '2026-06-14', daysAbsent: '2' }],
    compoff: [{ ...base, relay: 'G', order: '12', quarter: 2, lost: '1', given: '20-06-2026', carried: '0', remarks: '' }],
  };
  const pay = prepare(month).list.find((entry) => entry.person.employeeId === worker.employeeId).pay;
  assert.equal(pay.e.ot, 354);
  assert.equal(pay.d.fine, 50);
  assert.equal(pay.gross, before.gross + 354);
  const [ot, fines, accidents, compoff, muster] = await Promise.all(['ot', 'fines', 'accidents', 'compoff', 'muster'].map((key) => build(key, month)));
  assert.equal(valueOf(ot.getWorksheet('OT').getCell('K8')), 354);
  assert.equal(valueOf(ot.getWorksheet('OT').getCell('K40')), 354);
  assert.equal(valueOf(fines.getWorksheet('FDL&A').getCell('E12')), 'Late, 11-06-2026');
  assert.equal(valueOf(fines.getWorksheet('FDL&A').getCell('H12')), 50);
  assert.equal(valueOf(accidents.worksheets[0].getCell('D8')), 'Slip');
  assert.equal(valueOf(compoff.worksheets[0].getCell('H6')), '1', 'lost in April to June');
  assert.equal(valueOf(compoff.worksheets[0].getCell('L6')), '20-06-2026');
  assert.equal(valueOf(muster.getWorksheet('McW').getCell('BF53')), 354);
});

test('a PO with nobody deployed still opens as ten valid files', async () => {
  const empty = { ...input, people: [] };
  assert.equal(prepare(empty).totals.head, 0);
  for (const key of REGISTER_KEYS) assert.ok((await build(key, empty)).worksheets.length >= 1, key);
});

test('more people than the template has rows: totals and footer move down', async () => {
  const many = structuredClone(input);
  for (let index = 0; index < 20; index += 1) many.people.push({ ...structuredClone(input.people[0]), person: { ...input.people[0].person, employeeId: `n${index}`, serial: 100 + index } });
  const sheet = (await build('muster', many)).getWorksheet('McW');
  assert.equal(valueOf(sheet.getCell('B73')), 'Total');
  assert.equal(sheet.getCell('BI73').value.formula, 'SUM(BI8:BI72)');
  assert.equal(valueOf(sheet.getCell('BI73')), prepare(many).totals.gross);
  assert.equal(valueOf(sheet.getCell('B79')), 'Employer Contribution');
});
