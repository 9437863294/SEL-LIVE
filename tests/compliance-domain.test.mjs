/** Labour Compliance — attendance, pay mapping, dates, checks and what the browser may send. */

import test from 'node:test';
import assert from 'node:assert/strict';

import { countDays, dayCodes, isDayMark, monthShare, paidDaysOf, rawDays, shareOf, windowDays } from '../src/lib/compliance/attendance.ts';
import { readAttendancePaste, readMark } from '../src/lib/compliance/attendance-paste.ts';
import { CHALLAN_SCHEMA, sanitizeChallan } from '../src/lib/compliance/challan.ts';
import { addMonths, daysIn, dueDate, isIsoDate, touchesMonth } from '../src/lib/compliance/dates.ts';
import { defaultProfile, rateFor, registerFileName } from '../src/lib/compliance/defaults.ts';
import { computePay } from '../src/lib/compliance/engine.ts';
import { guessPayColumn, readPayslip } from '../src/lib/compliance/pay.ts';
import { maskAadhaar, personSex } from '../src/lib/compliance/person.ts';
import { ageAt } from '../src/lib/compliance/registers.ts';
import { incidentSchemas, labourSchema, orderPatchSchema, packActionSchema, personSchema, profileSchema } from '../src/lib/compliance/schemas.ts';
import { COMPLIANCE_ACTIONS, COMPLIANCE_COLLECTIONS, parsePackId } from '../src/lib/compliance/types.ts';
import { readDate, readPaste } from '../src/lib/compliance/utr-paste.ts';
import { permissionModules } from '../src/lib/permissions.ts';
import { readFileSync } from 'node:fs';

const day = (date, first, second = first) => ({ date, session1: first, session2: second });
const NO_INCIDENTS = { ot: [], fines: [], accidents: [], compoff: [] };
const RULES = { pfRate: 12, pfCeiling: 15000, esiEmployeeRate: 0.75, esiEmployerRate: 3.25, esiCeiling: 21000, esiRounding: 'up' };
const config = (rules = {}) => ({ rates: { 'Un Skilled': 472, 'Semi Skilled': 522, Skilled: 572, 'High Skilled': 622 }, rules: { ...RULES, ...rules } });
const worker = (over = {}) => ({ employeeId: '1', wageType: 'monthly', skill: 'Skilled', pf: true, esi: 'auto', salary: { basic: 10000, da: 0, hra: 4000, conv: 1000, spl: 1000 }, ...over });
const row = (codes, over = {}) => ({ codes, paidDays: null, otherAllow: 0, payDate: '', utr: '', actual: null, ...over });
const month30 = (code) => Array.from({ length: 30 }, () => code);

test('greytHR half days, on duty and codes nobody has matched', () => {
  const raw = rawDays([day('2026-06-01', 'P'), day('2026-06-02', 'P', 'A'), day('2026-06-03', 'P', 'L'), day('2026-06-04', 'OD'), day('2026-06-05', 'XX'), day('2026-07-01', 'P')], '2026-06');
  assert.equal(raw.length, 30);
  const { codes, unknown } = dayCodes(raw);
  assert.deepEqual(codes.slice(0, 6), ['P', 'HD', 'P/L', 'P', '', '']);
  assert.deepEqual(unknown, ['XX']);
  assert.deepEqual(dayCodes(raw, { P: 'P', A: 'A', L: 'L', OD: 'P', XX: 'H' }).codes[4], 'H', 'a setting places it');
  const count = countDays(codes);
  assert.equal(count.P, 3);
  assert.equal(count.A, 0.5);
  assert.equal(count.L, 0.5);
  assert.equal(count.marked, 4);
});

test('weekly offs are paid to monthly staff, not to daily wages', () => {
  assert.equal(paidDaysOf(['P', 'WO', 'H', 'L', 'A', 'HD'], 'monthly'), 4.5);
  assert.equal(paidDaysOf(['P', 'WO', 'H', 'L', 'A', 'HD'], 'daily'), 3.5);
});

test('a payslip shared between two POs adds up to the whole', () => {
  const codes = [...month30('P')];
  codes[2] = 'A';
  const first = monthShare(codes, windowDays('2026-06', { from: '2026-01-01', to: '2026-06-11' }));
  const second = monthShare(codes, windowDays('2026-06', { from: '2026-06-12', to: null }));
  for (const amount of [15000, 9999, 1, 472.5]) assert.equal(shareOf(amount, first) + shareOf(amount, second), Math.round(amount), String(amount));
  assert.equal(shareOf(29000, first), 10000, '10 of the 29 paid days');
  assert.equal(shareOf(1234.56, monthShare(codes, month30(true))), 1234.56, 'one PO keeps the paise');
  assert.equal(shareOf(3000, monthShare(month30('A'), windowDays('2026-06', { from: '2026-06-01', to: '2026-06-10' }))), 1000, 'no paid day: by calendar days');
  // Left the PO and came back.
  const gap = windowDays('2026-06', { from: '2026-06-01', to: '2026-06-05' }).map((inside, index) => inside || index >= 25);
  const away = gap.map((inside) => !inside);
  assert.equal(shareOf(10000, monthShare(month30('P'), gap)) + shareOf(10000, monthShare(month30('P'), away)), 10000);
});

test('payslip lines: guessed, placed by a setting, or reported', () => {
  assert.equal(guessPayColumn('BASIC', 'INCOME'), 'basic');
  assert.equal(guessPayColumn('CONVEYANCE ALLOWANCE', 'INCOME'), 'conv');
  assert.equal(guessPayColumn('PF', 'DEDUCT'), 'pf');
  assert.equal(guessPayColumn('EMPLOYER PF', 'Others'), 'ignore');
  assert.equal(guessPayColumn('PF ARREARS', 'INCOME'), null, 'a deduction name on the earnings side is not placed');
  const line = (description, amount, type = 'INCOME') => ({ itemName: description, description, amount, type });
  const lines = [line('BASIC', 10000), line('HRA', 4000), line('SITE ALLOWANCE', 700), line('GROSS', 14700), line('PF', -1200, 'DEDUCT'), line('ESI', 111, 'DEDUCT'), line('NET PAY', 13389)];
  const before = readPayslip(lines, {});
  assert.deepEqual(before.unplaced, ['SITE ALLOWANCE']);
  assert.equal(before.gross, 14700);
  const after = readPayslip(lines, { 'SITE ALLOWANCE': 'spl' });
  assert.deepEqual(after.unplaced, []);
  assert.equal(after.pay.e.spl, 700);
  assert.equal(after.pay.d.pf, 1200, 'printed positive whichever way greytHR signs it');
});

test('pay: by the rules, and a payslip printed as paid', () => {
  const codes = [...month30('P')];
  codes[0] = 'A';
  const pay = computePay(worker(), row(codes), config(), '2026-06', NO_INCIDENTS);
  assert.equal(pay.e.basic, Math.round((10000 * 29) / 30));
  assert.equal(pay.d.pf, Math.round(pay.e.basic * 0.12));
  assert.ok(pay.d.esi > 0, 'the full month is within the ESI limit');
  assert.equal(computePay(worker({ esi: 'never', pf: false }), row(codes), config(), '2026-06', NO_INCIDENTS).ded, 0);
  assert.equal(computePay(worker({ salary: { basic: 20000, da: 5000, hra: 0, conv: 0, spl: 0 } }), row(month30('P')), config(), '2026-06', NO_INCIDENTS).d.esi, 0, 'over the limit');
  assert.equal(computePay(worker({ salary: { basic: 20000, da: 5000, hra: 0, conv: 0, spl: 0 } }), row(month30('P')), config(), '2026-06', NO_INCIDENTS).d.pf, 1800, 'PF stops at the ceiling');
  const daily = computePay(worker({ wageType: 'daily', skill: 'Un Skilled' }), row(month30('P'), { paidDays: 26, otherAllow: 500 }), config({ esiRounding: 'exact' }), '2026-06', NO_INCIDENTS);
  assert.equal(daily.e.basic, 12272);
  assert.equal(daily.gross, 12772);
  assert.equal(daily.d.esi, 95.79);
  // The register must agree with the money: overtime recorded here does not change a payslip.
  const { pay: actual } = readPayslip([{ itemName: 'BASIC', description: 'BASIC', amount: 9000, type: 'INCOME' }], {});
  const incidents = { ...NO_INCIDENTS, ot: [{ id: 'a', employeeId: '1', date: '2026-06-02', hours: 2, rate: 50, otRate: 100 }] };
  assert.equal(computePay(worker(), row(codes, { actual }), config(), '2026-06', incidents).net, 9000);
  assert.equal(computePay(worker(), row(codes), config(), '2026-06', incidents).e.ot, 200);
});

test('dates, rates in force and file names', () => {
  assert.equal(daysIn('2028-02'), 29);
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(dueDate('2026-12', 15), '2027-01-15');
  assert.equal(dueDate('2027-01', 31), '2027-02-28');
  assert.equal(isIsoDate('2026-02-30'), false);
  assert.equal(touchesMonth({ from: '2026-06-30', to: null }, '2026-06'), true);
  assert.equal(touchesMonth({ from: '2026-01-01', to: '2026-05-31' }, '2026-06'), false);
  const rate = (effectiveFrom, unskilled) => ({ effectiveFrom, rates: { 'Un Skilled': unskilled, 'Semi Skilled': 0, Skilled: 0, 'High Skilled': 0 } });
  const rates = [rate('2026-10-01', 490), rate('2026-04-01', 472)];
  assert.equal(rateFor(rates, '2026-09').rates['Un Skilled'], 472, 'an old month keeps its rate');
  assert.equal(rateFor(rates, '2026-10').rates['Un Skilled'], 490);
  assert.equal(rateFor(rates, '2026-01').rates['Un Skilled'], 0);
  const item = defaultProfile()[0];
  assert.equal(registerFileName('TPSODL 45', '2026-06', item), 'TPSODL 45 June 2026 - Combined Wages Cum Muster Roll.xlsx');
  assert.equal(registerFileName('TPSODL/45', '2026-06', { ...item, title: 'Muster: new' }), 'TPSODL 45 June 2026 - Muster new.xlsx');
});

test('people: masked Aadhaar, sex as printed, age at joining', () => {
  assert.equal(maskAadhaar('123412341234'), '•••• •••• 1234');
  assert.equal(maskAadhaar(''), '');
  assert.equal(personSex('Female'), 'FEMALE');
  assert.equal(personSex('M'), 'MALE');
  assert.equal(ageAt('2000-06-15', '2026-06-14'), 25);
  assert.equal(ageAt('2000-06-15', '2026-06-15'), 26);
});

test('what the browser may send', () => {
  const message = (schema, value) => { const result = schema.safeParse(value); return result.success ? null : result.error.issues[0].message; };
  assert.equal(message(personSchema, { aadhaar: '1234 5678 9012' }), null);
  assert.match(message(personSchema, { aadhaar: '123' }), /12 digits/);
  assert.match(message(personSchema, { uan: 'abc' }), /12 digits/);
  assert.ok(message(personSchema, { salary: '1' }), 'unknown fields are refused');
  assert.match(message(orderPatchSchema, { startDate: '2026-06-01', endDate: '2026-05-01' }), /before the start/);
  assert.match(message(incidentSchemas.accidents, { name: 'A', nature: 'Slip', date: '2026-06-10', returnDate: '2026-06-09' }), /cannot return before/);
  assert.match(message(incidentSchemas.ot, { employeeId: '1', date: '2026-06-10', hours: 0, rate: 1, otRate: 2 }), /more than zero/);
  assert.match(message(packActionSchema, { action: 'people', people: [{ employeeId: '1', paidDays: 32, otherAllow: null }] }), /more than 31/);
  assert.ok(message(packActionSchema, { action: 'delete-everything' }));
  const profile = defaultProfile();
  assert.equal(message(profileSchema, profile), null);
  assert.match(message(profileSchema, [...profile, profile[0]]), /twice/);
  assert.deepEqual(parsePackId('abc123_2026-06'), { orderId: 'abc123', month: '2026-06' });
  for (const bad of ['abc_2026-13', '../x_2026-06', 'abc', 'a/b_2026-06']) assert.equal(parsePackId(bad), null, bad);
});

test('bank transaction IDs pasted from Excel', () => {
  const people = [{ id: '1', empId: 'E101', name: 'Anil Das' }, { id: '2', empId: 'E102', name: 'Bina Rao' }, { id: '3', empId: 'T7', name: 'Sahu' }, { id: '4', empId: 'T8', name: 'Sahu' }];
  const text = ['Emp\tUTR\tDate', 'E101\tSBIN126187654321\t05-07-2026', '1\tBina  Rao\t12345678901\tUTIB0R52026\t5-Jul-26', 'Sahu\tHDFC0000012345', 'E999\tHDFC0000012346', '', 'T7, 2026-07-06, 998877665544'].join('\r\n');
  const { rows, unmatched } = readPaste(text, people);
  assert.deepEqual(rows, [
    { employeeId: '1', utr: 'SBIN126187654321', payDate: '2026-07-05' },
    { employeeId: '2', utr: 'UTIB0R52026', payDate: '2026-07-05' },
    { employeeId: '3', utr: '998877665544', payDate: '2026-07-06' },
  ]);
  assert.equal(unmatched.length, 3, 'the heading, two people of one name, and a number not on this PO');
  assert.equal(readDate('31-02-2026'), '');
});

test('labour: their own daily wage, or the minimum wage of their skill', () => {
  const daily = (over) => computePay(worker({ wageType: 'daily', skill: 'Un Skilled', ...over }), row(month30('P'), { paidDays: 26 }), config(), '2026-06', NO_INCIDENTS);
  assert.equal(daily({}).e.basic, 26 * 472, 'nothing typed: the minimum wage');
  assert.equal(daily({ dayRate: 600 }).e.basic, 26 * 600);
  assert.equal(daily({ dayRate: 600 }).rate, 600, 'and that is the rate the registers print');
  assert.equal(daily({ dayRate: 600, skill: '' }).gross, 15600);
  assert.equal(daily({ dayRate: 600 }).d.pf, 1800, 'PF stops at the ceiling');
  assert.equal(computePay(worker({ dayRate: 600 }), row(month30('P')), config(), '2026-06', NO_INCIDENTS).rate, 572, 'a monthly salary keeps the minimum wage as its rate');
  const first = (value) => { const result = labourSchema.safeParse(value); return result.success ? null : result.error.issues[0].message; };
  const terms = { from: '2026-06-01', group: 'labour', wageType: 'daily', skill: '', pf: true, esi: 'auto', salary: { basic: 0, da: 0, hra: 0, conv: 0, spl: 0 }, otherAllowance: 0, dayRate: 0 };
  const labour = { name: 'Ravi', labourNo: '', designation: '' };
  assert.match(first({ labour, details: {}, terms }), /skill category, or enter a daily wage/);
  assert.equal(first({ labour, details: {}, terms: { ...terms, dayRate: 500 } }), null);
  assert.match(first({ labour, details: {}, terms: { ...terms, wageType: 'monthly' } }), /monthly basic/);
  assert.match(first({ labour: { ...labour, name: ' ' }, details: {}, terms: { ...terms, dayRate: 1 } }), /Name is required/);
});

test('attendance pasted from Excel', () => {
  for (const good of ['', 'P', 'HD', 'WO', 'P/L', 'H/A']) assert.equal(isDayMark(good), true, good);
  for (const bad of ['X', 'P/', 'P/A', 'P/P', 'HD/P', 'marked']) assert.equal(isDayMark(bad), false, bad);
  assert.deepEqual(['p', 'Ab', 'W/O', 'w.o.', 'PH', 'cl', 'P/A', '½', '0.5', 'P/L', '-', ' ', 'X', '26'].map(readMark), ['P', 'A', 'WO', 'WO', 'H', 'L', 'HD', 'HD', 'HD', 'P/L', '', '', null, null]);
  const people = [{ id: 'a', empId: 'L-001', name: 'Ravi Das' }, { id: 'b', empId: 'L-002', name: 'Suna Naik' }];
  const line = (...cells) => cells.join('\t');
  const month = (first, code) => [first, ...Array.from({ length: 29 }, () => code)];
  const heading = line('Sl', 'No', 'Name', 'Trade', ...Array.from({ length: 31 }, (_, at) => at + 1), 'Total');
  const read = readAttendancePaste([heading, line(1, 'L-001', 'Ravi Das', 'Helper', ...month('', 'P'), '', 29), line(2, '', 'suna  naik', '', ...month('XX', 'A'), '', 0), line(3, 'L-009', 'Someone', '', ...month('P', 'P'))].join('\r\n'), people, 30);
  assert.deepEqual(read.rows, [{ employeeId: 'a', codes: month('', 'P') }, { employeeId: 'b', codes: month('', 'A') }], 'read from under the day numbers');
  assert.deepEqual(read.unknown, ['XX']);
  assert.equal(read.unmatched.length, 1);
  assert.deepEqual(readAttendancePaste(line('L-001', 'Ravi Das', 'Helper', ...month('A', 'P'), '29'), people, 30).rows[0].codes, month('A', 'P'), 'no heading');
  assert.deepEqual(readAttendancePaste(line('L-001', 'Ravi Das', '', ...month('A', 'P')), people, 30).rows[0].codes, month('A', 'P'), 'an empty column before the days does not shift them');
  // Part of a month, as a site sends it half way through.
  const part = ['P', 'P', 'A'];
  assert.deepEqual(readAttendancePaste(line('L-001', 'Ravi Das', '', ...part, '', ''), people, 30), { rows: [], unmatched: [], unclear: ['L-001 · Ravi Das · P · P · A'], unknown: [] }, 'the empty column could be day 1: asked, not guessed');
  assert.deepEqual(readAttendancePaste(line('L-001', 'Ravi Das', 'Helper', ...part, '', ''), people, 30).rows[0].codes.slice(0, 4), ['P', 'P', 'A', '']);
  const half = readAttendancePaste([line('No', '', 16, 17, 18, 'Total'), line('L-001', '', ...part, 2)].join('\n'), people, 30);
  assert.deepEqual(half.rows[0].codes.slice(14, 19), ['', 'P', 'P', 'A', ''], 'a heading for some of the days');
  assert.deepEqual(half.unknown, [], 'the total is not a day');
});

test('a challan reading is checked before the form sees it', () => {
  const full = { isChallan: true, number: '2608362046562', date: '2026-07-14', employer: '44,319', employee: '44319.00', total: '88638', wageMonth: '2026-06' };
  assert.deepEqual(sanitizeChallan(full), { number: '2608362046562', date: '2026-07-14', employer: 44319, employee: 44319, total: 88638, wageMonth: '2026-06' });
  assert.equal(sanitizeChallan({ ...full, isChallan: false }), null);
  assert.deepEqual(sanitizeChallan({ ...full, date: '14/07/2026', employer: 'about 5', number: '<script>' }), { number: '', date: '', employer: null, employee: 44319, total: 88638, wageMonth: '2026-06' });
  assert.deepEqual(CHALLAN_SCHEMA.required.length, Object.keys(CHALLAN_SCHEMA.properties).length);
});

test('permissions and closed collections match the code', () => {
  assert.deepEqual([...Object.values(COMPLIANCE_ACTIONS)].sort(), [...permissionModules['HR & Recruitment']['Labour Compliance']].sort());
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  for (const name of Object.values(COMPLIANCE_COLLECTIONS)) assert.ok(rules.includes(`'${name}'`), `${name} is closed to browsers`);
  const storage = readFileSync(new URL('../storage.rules', import.meta.url), 'utf8');
  assert.match(storage, /match \/compliance\/\{allPaths=\*\*\}/);
  assert.ok(storage.includes("!allPaths.matches('compliance/.*')"));
});
