// The tables and charts under an answer: drawn from what the lookups found, whatever Claude wrote.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DUES_SOURCES } from '../src/lib/app-data/sources/dues.ts';
import { DataDesk, openSources } from '../src/lib/app-data/tools.ts';
import {
  COUNT, VIEW_ROWS_MAX, chartChoices, chartData, compactColumns, excelSheet, filterRows, groupText, shortValue, sortRows, sumRows, valueText, viewNote,
} from '../src/lib/app-data/views.ts';
import { answerNote, sanitizeAssistantAnswer, sanitizeHistory } from '../src/lib/app-guide/assistant.ts';
import { buildWorkbookBuffer } from '../src/lib/report-excel.ts';
import { reader, viewer } from './helpers/app-data-kit.mjs';

const payment = (over) => ({ organizationId: 'default', vendorName: 'Fibre Sample', category: 'Internet', expectedAmount: 1000, paidAmount: 0, status: 'Scheduled', assignees: ['u5'], ...over });
const DOCS = {
  'users/u5': { name: 'Asha Sample' },
  'paymentObligations/a': payment({ title: 'Line A', dueDate: '2026-12-30' }),
  'paymentObligations/b': payment({ title: 'Line B', dueDate: '2026-12-31', vendorName: 'Power Sample', category: 'Power', expectedAmount: 5000 }),
  'paymentObligations/c': payment({ title: 'Line C', dueDate: '2027-03-15', expectedAmount: 2500.5 }),
  'paymentObligations/d': payment({ title: 'Line D', dueDate: '2026-12-01', expectedAmount: 300, status: 'Paid', paidAmount: 300 }),
};
const FULL = { 'Recurring Payments': ['View Module'], 'Recurring Payments.Payments': ['View'] };
const desk = (docs = DOCS, who = viewer(FULL)) => new DataDesk({ sources: openSources(DUES_SOURCES, who), viewer: who, read: reader(docs), today: '2026-12-26' });
const ask = (over = {}) => ({ records: 'recurring_payments', text: null, filters: [], sort_by: 'due_date', descending: false, show: 1, ...over });
const listOf = async (over, docs, who) => { const work = desk(docs, who); const { result } = await work.run('look_up', ask(over)); return work.view(result, 'Bills', 'table'); };

test('a table holds every row found, not only those Claude read, with links and true figures', async () => {
  const view = await listOf();
  assert.equal(view.kind, 'table');
  assert.equal(view.matched, 4);
  assert.deepEqual(view.rows.map((row) => row.values.title), ['Line D', 'Line A', 'Line B', 'Line C']);
  assert.equal(view.rows[1].href, '/recurring-payments/payments/a');
  assert.equal(view.totals.amount, 8800.5);
  assert.equal(view.totals.outstanding, 8500.5);
  assert.ok(view.columns.some((column) => column.key === 'title') && !view.columns.some((column) => column.key === 'bill_no'), 'a column nobody filled in is left out');
  assert.doesNotMatch(JSON.stringify(view), /scope|organizationId|"u5"/, 'ids stay behind');
});

test('a table never holds a row the person may not see', async () => {
  const view = await listOf({}, { ...DOCS, 'paymentObligations/mine': payment({ title: 'Mine', dueDate: '2026-12-29', assignees: ['u7'] }) }, viewer({}, { userId: 'u7' }));
  assert.deepEqual(view.rows.map((row) => row.values.title), ['Mine']);
  assert.equal(view.matched, 1);
});

test('groups become a chart by month, and months with nothing are drawn empty', async () => {
  const work = desk();
  const { result } = await work.run('add_up', { records: 'recurring_payments', text: null, filters: [], group_by: 'due_date', date_step: 'month', sums: ['amount'] });
  const view = work.view(result, '', 'chart');
  assert.equal(view.title, 'Recurring payments (each bill)', 'without a title it takes the records\' own');
  assert.deepEqual(view.grouped, { by: 'due_date', dated: true });
  const { by, measures } = chartChoices(view);
  assert.deepEqual([by[0].key, measures.map((column) => column.key)], ['due_date', ['amount', 'count']]);
  assert.deepEqual(chartData(view, 'due_date', measures[0], 'month', 8).points.map((point) => [point.label, point.value]), [['Dec 2026', 6300], ['Jan 2027', 0], ['Feb 2027', 0], ['Mar 2027', 2500.5]]);
});

test('a list can be drawn by what the person picks: ranked, with shares, the tail in Other', async () => {
  const docs = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`paymentObligations/p${i}`, payment({ title: `Bill ${i}`, vendorName: `Vendor ${i % 6}`, dueDate: '2026-12-30', expectedAmount: 100 * ((i % 6) + 1) })]));
  const view = await listOf({}, docs);
  const { by, measures } = chartChoices(view);
  assert.ok(by.some((column) => column.key === 'vendor') && !by.some((column) => column.key === 'title'), 'a column where every row differs compares nothing');
  assert.equal(measures.at(-1), COUNT);
  const data = chartData(view, 'vendor', measures.find((column) => column.key === 'amount'), 'month', 4);
  assert.deepEqual(data.points.map((point) => [point.label, point.value]), [['Vendor 5', 1200], ['Vendor 4', 1000], ['Vendor 3', 800], ['Other (3)', 1200]]);
  assert.equal(Math.round(data.points.reduce((sum, point) => sum + point.share, 0)), 100);
  assert.equal(chartData(view, 'vendor', COUNT, 'month', 20).points[0].value, 2);
});

test('a cut table says so, keeps the whole total, and is not drawn', async () => {
  const docs = Object.fromEntries(Array.from({ length: VIEW_ROWS_MAX + 20 }, (_, i) => [`paymentObligations/p${i}`, payment({ title: `Bill ${i}`, dueDate: '2026-12-30', expectedAmount: 10 })]));
  const view = await listOf({}, docs);
  assert.equal(view.rows.length, VIEW_ROWS_MAX);
  assert.equal(view.matched, VIEW_ROWS_MAX + 20);
  assert.equal(view.totals.amount, (VIEW_ROWS_MAX + 20) * 10);
  assert.deepEqual(chartChoices(view), { by: [], measures: [] });
});

test('one record is shown whole; an id no lookup gave, or one that found nothing, shows nothing', async () => {
  const work = desk();
  const { result } = await work.run('open_record', { records: 'recurring_payments', ref: 'b' });
  const view = work.view(result, 'Power bill', 'table');
  assert.equal(view.kind, 'record');
  assert.deepEqual(view.fields.find((field) => field.label === 'Waiting with').value, ['Asha Sample']);
  const none = await work.run('look_up', ask({ text: 'nothing like this' }));
  assert.equal(work.view(none.result, 'x', 'table'), null);
  assert.equal(work.view('r99', 'x', 'table'), null);
});

test('an answer shows what it asked for, once each; with one lookup, that one even if it forgot', async () => {
  const work = desk();
  const { result } = await work.run('look_up', ask());
  const shown = sanitizeAssistantAnswer({ answer: 'Four bills.', show: [{ result, title: 'Bills', as: 'chart' }, { result, title: 'Again', as: 'table' }, { result: 'r7', title: 'No', as: 'table' }, 'odd'], pages: [], outcome: 'answered' }, [], work);
  assert.deepEqual(shown.views.map((view) => view.title), ['Again']);
  assert.equal(sanitizeAssistantAnswer({ answer: 'Four bills.', show: [], pages: [], outcome: 'answered' }, [], work).views.length, 1);
  await work.run('look_up', ask({ text: 'power' }));
  assert.equal(sanitizeAssistantAnswer({ answer: 'Hm.', show: [], pages: [], outcome: 'answered' }, [], work).views.length, 0, 'with several there is a doubt which');
  assert.deepEqual(sanitizeAssistantAnswer({ answer: 'Hello.', pages: [], outcome: 'answered' }, []).views, []);
});

test('the next question knows what the table said', async () => {
  const view = await listOf();
  const note = viewNote(view);
  assert.match(note, /4 in all/);
  assert.match(note, /2\. recurring_payments\/a \| Line A/);
  const answer = { answer: 'Four bills.', views: [view], pages: [], outcome: 'answered' };
  const [, turn] = sanitizeHistory([{ role: 'user', content: 'bills?' }, { role: 'assistant', content: answerNote(answer) }]);
  assert.match(turn.content, /^Four bills\.\n\[Shown as a table: Bills/);
  assert.match(turn.content, /Line C/);
});

test('sorting, searching and adding up on screen', async () => {
  const view = await listOf();
  assert.deepEqual(sortRows(view.rows, 'amount', true).map((row) => row.values.amount), [5000, 2500.5, 1000, 300]);
  assert.equal(sortRows(view.rows, 'days_left', false).at(-1).values.title, 'Line D', 'nothing in the column goes last');
  assert.equal(sortRows(view.rows, 'days_left', true).at(-1).values.title, 'Line D');
  const found = filterRows(view, view.rows, 'fibre dec 2026');
  assert.deepEqual(found.map((row) => row.values.title).sort(), ['Line A', 'Line D'], 'dates are found as they read');
  assert.equal(sumRows(view, found).amount, 1300);
  assert.deepEqual(compactColumns(view, 4).map((column) => column.key), ['title', 'due_date', 'amount', 'status']);
});

test('values read the Indian way', () => {
  assert.equal(valueText(1234567.5, 'money'), '₹12,34,567.5');
  assert.equal(valueText('2027-01-05', 'date'), '5 Jan 2027');
  assert.equal(valueText(false, 'yesno'), 'No');
  assert.equal(valueText([], 'list'), '—');
  assert.equal(shortValue(12500000, 'money'), '₹1.25\u00a0Cr');
  assert.equal(shortValue(340000, 'money'), '₹3.4\u00a0L');
  assert.equal(shortValue(950, 'number'), '950');
  assert.equal(groupText('2026-12'), 'Dec 2026');
  assert.equal(groupText('FY 2026-27 Q3'), 'FY 2026-27 Q3');
});

test('Excel gets real dates and numbers', async () => {
  const view = await listOf();
  const columns = compactColumns(view, 4);
  const sheet = excelSheet({ ...view, title: 'Due: Dec/Jan [all]' }, columns, view.rows);
  assert.equal(sheet.name, 'Due  Dec Jan  all');
  const ExcelJS = (await import('exceljs')).default;
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await buildWorkbookBuffer([sheet]));
  const row = book.worksheets[0].getRow(3);
  assert.equal(row.getCell(1).value, 'Line A');
  assert.equal(row.getCell(2).value.toISOString().slice(0, 10), '2026-12-30');
  assert.equal(row.getCell(3).value, 1000);
});
