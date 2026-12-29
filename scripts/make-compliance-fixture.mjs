/**
 * Turns SEL's real June 2026 TPSODL registers into the fixture tests/compliance-golden.test.mjs uses:
 * the month's input, and what every cell of every register should hold.
 *
 * The workbooks carry people's names, numbers and pay, so they are never committed. This replaces
 * every name, employee number and designation with a made-up one, and stops without writing anything
 * if one of the real ones is still in the result.
 *
 *   node scripts/make-compliance-fixture.mjs "<folder with the ten workbooks>" [output.json]
 */

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';

const [, , folder, output = 'tests/fixtures/compliance-june-2026.json'] = process.argv;
if (!folder) throw new Error('Give the folder that holds the June 2026 workbooks.');

const FILES = {
  muster: 'TPSODL June 2026 - Combined Wages Cum Muster Roll.xlsx',
  formd: 'TPSODL June 2026 - FORM D Attendance.xlsx',
  labour: 'TPSODL LABOUR DETAILS JUNE 2026.xlsx',
  bank: 'TPSODL June 2026 - Bank Transfer.xlsx',
  equal: 'TPSODL June 2026 - Register of equal remuneration.xlsx',
  adult: 'TPSODL June 2026 - Register of adult workers.xlsx',
  ot: 'TPSODL June 2026 - Register of overtime working and payment.xlsx',
  fines: 'TPSODL June 2026 - Register of fines deductions for damage or loss and advance.xlsx',
  compoff: 'TPSODL June 2026 - Register of compensatory Off.xlsx',
  accidents: 'TPSODL June 2026 - Register of accidents and dangerous occurences.xlsx',
};

export function valueOf(cell) {
  let value = cell.value;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    if (value.formula || value.sharedFormula) value = value.result;
    else if (value.richText) value = value.richText.map((part) => part.text).join('');
    else if (value.error) value = value.error;
  }
  if (value === undefined || value === null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return typeof value === 'number' ? Math.round(value * 100) / 100 : String(value).trim();
}

const books = {};
await Promise.all(Object.entries(FILES).map(async ([key, file]) => {
  books[key] = new ExcelJS.Workbook();
  await books[key].xlsx.readFile(path.join(folder, file));
}));
const amount = (value) => Number(value) || 0;
const muster = books.muster.getWorksheet('McW');

/* who is daily wage, which attendance sheet they are on, and their type of work */
const daily = new Map();
const labourSheet = books.labour.worksheets[0];
for (let row = 28; row <= 40; row += 1) {
  const name = valueOf(labourSheet.getCell(row, 2));
  if (name) daily.set(name, { paidDays: amount(valueOf(labourSheet.getCell(row, 4))), otherAllow: amount(valueOf(labourSheet.getCell(row, 7))) });
}
const labourGroup = new Set();
books.formd.worksheets[1].eachRow((row, number) => { if (number > 5 && valueOf(row.getCell(3))) labourGroup.add(valueOf(row.getCell(3))); });
const workTypes = new Map();
books.adult.worksheets[0].eachRow((row, number) => { if (number > 5) workTypes.set(valueOf(row.getCell(3)), valueOf(row.getCell(12))); });

const fake = new Map();
const designations = new Map();
const people = [];
for (let row = 8; row <= 52; row += 1) {
  const at = (column) => valueOf(muster.getCell(row, column));
  const name = at(2);
  if (!name) continue;
  const serial = people.length + 1;
  const id = `E${String(9000 + serial)}`;
  fake.set(name, `Worker ${String(serial).padStart(2, '0')}`);
  fake.set(at(6), id);
  if (at(7) && !designations.has(at(7))) designations.set(at(7), `Designation ${designations.size + 1}`);
  const codes = Array.from({ length: 30 }, (_, day) => String(at(18 + day)));
  const wages = daily.get(name);
  const paid = codes.filter((code) => ['P', 'WO', 'H', 'L'].includes(code)).length;
  // The full-month salary, worked back from what a part month earned.
  const full = (column) => (paid ? (amount(at(column)) * 30) / paid : 0);
  people.push({
    person: {
      employeeId: String(serial), empId: id, name: fake.get(name), designation: designations.get(at(7)) ?? '', father: '', sex: at(4), dob: '', doj: '', esiNo: '', uan: '', bamsId: '', aadhaar: '',
      caste: '', location: '', workType: (workTypes.get(name) ?? '').replace(/^NIL$/, ''), village: '', policeStation: '', district: '', address: '',
      serial, group: labourGroup.has(name) ? 'labour' : 'employee', wageType: wages ? 'daily' : 'monthly', skill: at(12),
      pf: amount(at(63)) > 0 || Boolean(wages), esi: 'auto',
      salary: wages ? { basic: 0, da: 0, hra: 0, conv: 0, spl: 0 } : { basic: full(53), da: full(54), hra: full(55), conv: full(56), spl: full(57) },
    },
    row: { codes, paidDays: wages ? wages.paidDays : null, otherAllow: wages ? wages.otherAllow : 0, payDate: '', utr: '', actual: null },
  });
}

const input = {
  month: '2026-06',
  config: {
    establishment: 'Siddhartha Engineering Ltd', establishmentFormal: 'SIDDHARTHA ENGINEERING LIMITED', contractor: '', placeOfWork: '',
    principalShort: 'TPSODL', principalPrinted: 'TPSODL', principalLegal: 'TP SOUTHERN ODISHA DISTRIBUTION LIMITED',
    rates: { 'Un Skilled': 472, 'Semi Skilled': 522, Skilled: 572, 'High Skilled': 622 }, rateFrom: '2026-04-01',
    rules: { pfRate: 12, pfCeiling: 15000, esiEmployeeRate: 0.75, esiEmployerRate: 3.25, esiCeiling: 21000, esiRounding: 'up' },
  },
  people, incidents: { ot: [], fines: [], accidents: [], compoff: [] }, remit: {},
};

const disguise = (value) => (typeof value === 'string' ? fake.get(value) ?? designations.get(value) ?? value : value);
const expected = Object.fromEntries(Object.entries(books).map(([key, book]) => [key, book.worksheets.map((sheet) => {
  const cells = {};
  sheet.eachRow((row, number) => row.eachCell((cell, column) => {
    // The remittance block holds June's challan numbers and payments: only its labels are compared.
    if (key === 'muster' && number >= 59 && number <= 63 && column >= 6) return;
    const value = disguise(valueOf(cell));
    if (value !== '' && !cell.isMerged) cells[cell.address] = value;
    else if (value !== '' && cell.master.address === cell.address) cells[cell.address] = value;
  }));
  const widths = Array.from({ length: sheet.columnCount }, (_, index) => { const column = sheet.getColumn(index + 1); return column.hidden ? 'hidden' : Math.round((column.width ?? 0) * 100) / 100; });
  const view = sheet.views?.[0];
  return { name: sheet.name, cells, merges: [...(sheet.model.merges ?? [])].sort(), widths, frozen: view?.state === 'frozen' ? [view.xSplit ?? 0, view.ySplit ?? 0] : null };
})]));
// The bank file also carried the other principal employer. A register is for one PO.
expected.bank = expected.bank.slice(0, 1);

const text = JSON.stringify({ input, expected });
const left = [...fake.keys(), ...designations.keys()].filter((real) => real.length > 2 && text.includes(real));
if (left.length) throw new Error(`${left.length} real names, numbers or designations are still in the fixture. Nothing was written.`);
writeFileSync(output, `${text}\n`);
console.log(`${output}: ${people.length} people, ${Object.values(expected).flat().reduce((total, sheet) => total + Object.keys(sheet.cells).length, 0)} cells, ${text.length} bytes`);
