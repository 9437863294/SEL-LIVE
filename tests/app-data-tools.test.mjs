// The lookups Claude may ask for: what they give, and what they never give.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DataQuestionError } from '../src/lib/app-data/engine.ts';
import { DUES_SOURCES } from '../src/lib/app-data/sources/dues.ts';
import { DataDesk, openSources, toolDefinitions } from '../src/lib/app-data/tools.ts';
import { reader, viewer } from './helpers/app-data-kit.mjs';

const TODAY = '2026-12-26';
const payment = (over) => ({ organizationId: 'default', vendorName: 'Fibre Sample', category: 'Internet', expectedAmount: 100000, paidAmount: 0, status: 'Scheduled', assignees: [], ...over });
const DOCS = {
  'paymentObligations/a': payment({ title: 'Line A', dueDate: '2026-12-30' }),
  'paymentObligations/b': payment({ title: 'Line B', dueDate: '2026-12-31', vendorName: 'Power Sample', expectedAmount: 50000 }),
  'paymentObligations/c': payment({ title: 'Line C', dueDate: '2027-01-31', assignees: ['u7'] }),
  'loans/l1': { lenderName: 'Bank Sample', loanAmount: 1234567, status: 'Active' },
};
const FULL = { 'Recurring Payments': ['View Module'], 'Recurring Payments.Payments': ['View'], 'Loan.Dashboard': ['View'] };
const desk = (permissions = FULL, over = {}, closed = []) => {
  const who = viewer(permissions, over);
  const read = reader(DOCS);
  return Object.assign(new DataDesk({ sources: openSources(DUES_SOURCES, who, closed), viewer: who, read, today: TODAY }), { asked: read.asked });
};
const ask = (over = {}) => ({ records: 'recurring_payments', text: null, filters: [], sort_by: null, descending: false, show: 10, ...over });

test('a list says how many there are and what they come to, in rupees written the Indian way', async () => {
  const found = await desk().run('look_up', ask({ filters: [{ field: 'due_date', test: 'to', values: ['2026-12-31'] }], sort_by: 'due_date', show: 1 }));
  assert.equal(found.matched, 2);
  assert.equal(found.listed, 1);
  assert.match(found.result, /^r\d+$/);
  assert.equal(found.totals_of_all_matched.outstanding, '₹1,50,000');
  assert.deepEqual(found.records.map((row) => [row.ref, row.title, row.amount]), [['recurring_payments/a', 'Line A', '₹1,00,000']]);
  assert.equal('organizationId' in found.records[0] || 'scope' in found.records[0], false);
});

test('adding up by group, and in one figure', async () => {
  const by = await desk().run('add_up', { records: 'recurring_payments', text: null, filters: [], group_by: 'vendor', date_step: null, sums: ['amount'] });
  assert.deepEqual(by.groups, [{ group: 'Fibre Sample', count: 2, amount: '₹2,00,000' }, { group: 'Power Sample', count: 1, amount: '₹50,000' }]);
  const one = await desk().run('add_up', { records: 'recurring_payments', text: null, filters: [], group_by: null, date_step: null, sums: ['amount'] });
  assert.deepEqual(one, { matched: 3, totals: { amount: '₹2,50,000' } });
});

test('only what was handed over can be linked', async () => {
  const work = desk();
  await work.run('look_up', ask({ text: 'line b' }));
  assert.deepEqual([...work.links.keys()], ['recurring_payments/b']);
  assert.deepEqual(work.links.get('recurring_payments/b'), { id: 'recurring_payments/b', href: '/recurring-payments/payments/b', title: 'Line B', module: 'Recurring payments (each bill)', about: '', kind: 'record' });
});

test('somebody without the module: only the payment naming them, by any lookup', async () => {
  const work = desk({}, { userId: 'u7' });
  assert.deepEqual(work.sources.map((source) => source.id), ['recurring_payments']);
  assert.deepEqual((await work.run('look_up', ask())).records.map((row) => row.ref), ['recurring_payments/c']);
  assert.equal((await work.run('add_up', { records: 'recurring_payments', text: null, filters: [], group_by: null, date_step: null, sums: ['amount'] })).matched, 1);
  assert.equal((await work.run('search_all', { text: 'fibre', records: ['recurring_payments'] })).found[0].matched, 1);
  await assert.rejects(work.run('open_record', { records: 'recurring_payments', ref: 'recurring_payments/a' }), /may not see it/);
  await assert.rejects(work.run('look_up', ask({ records: 'loans' })), DataQuestionError);
});

test('a module the administrator closed is gone for everyone', () => {
  assert.deepEqual(desk(FULL, {}, ['Loan']).sources.map((source) => source.module), ['Recurring Payments']);
  assert.deepEqual(toolDefinitions([]), []);
});

test('a record opens by its ref, or by the last part of the page address', async () => {
  for (const ref of ['recurring_payments/b', 'b']) assert.equal((await desk().run('open_record', { records: 'recurring_payments', ref })).title, 'Line B');
});

test('one question reads a collection once, however often it asks', async () => {
  const work = desk();
  await Promise.all([work.run('look_up', ask()), work.run('look_up', ask({ text: 'line' })), work.run('search_all', { text: 'line', records: ['recurring_payments', 'loans'] })]);
  assert.equal(work.asked.filter(([name]) => name === 'paymentObligations').length, 1);
});

test('records that cannot be read are said so, and the rest is still answered', async () => {
  const broken = { ...DUES_SOURCES.find((source) => source.id === 'loans'), load: async () => { throw new Error('quota'); } };
  const who = viewer(FULL);
  const work = new DataDesk({ sources: [...openSources(DUES_SOURCES, who).filter((source) => source.id !== 'loans'), broken], viewer: who, read: reader(DOCS), today: TODAY });
  const say = console.error;
  console.error = () => {};
  try {
    await assert.rejects(work.run('look_up', ask({ records: 'loans' })), /could not be read just now/);
    const found = await work.run('search_all', { text: 'sample', records: ['loans', 'recurring_payments'] });
    assert.deepEqual(found.could_not_read, ['loans']);
    assert.equal(found.found[0].matched, 3);
  } finally { console.error = say; }
});

test('a wrong lookup is explained, not run', async () => {
  const work = desk();
  await assert.rejects(work.run('look_up', ask({ filters: [{ field: 'vendor', test: 'like', values: ['x'] }] })), DataQuestionError);
  await assert.rejects(work.run('delete_record', {}), DataQuestionError);
  await assert.rejects(work.run('open_record', { records: 'users', ref: 'u1' }), /no records called/);
});

test('every lookup has a strict shape that leaves nothing optional', () => {
  for (const tool of toolDefinitions(DUES_SOURCES)) {
    assert.equal(tool.strict, true);
    assert.equal(tool.input_schema.additionalProperties, false);
    assert.deepEqual([...tool.input_schema.required].sort(), Object.keys(tool.input_schema.properties).sort());
  }
});
