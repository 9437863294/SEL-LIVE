import test from 'node:test';
import assert from 'node:assert/strict';
import { DUES_SOURCES } from '../src/lib/app-data/sources/dues.ts';
import { DataQuestionError, findRows, groupRows, moneyTotals, stepOf } from '../src/lib/app-data/engine.ts';
import { day, daysLeft, dayOfLocal, local } from '../src/lib/app-data/kit.ts';
import { reader, seen, viewer } from './helpers/app-data-kit.mjs';

const source = (id) => DUES_SOURCES.find((entry) => entry.id === id);
/** Midnight in India, as the forms save a date. */
const india = (date) => new Date(`${date}T00:00:00+05:30`);
const values = (rows) => Object.fromEntries(rows.map((row) => [row.id, row.values]));

test('dates read as the calendar in India, whatever the machine', () => {
  assert.equal(day(india('2026-12-31')), '2026-12-31');
  assert.equal(day('05/01/2027'), '2027-01-05');
  assert.equal(day('2026-12-30T20:00:00Z'), '2026-12-31');
  assert.equal(day('soon'), null);
  assert.equal(dayOfLocal(local(india('2027-01-01'))), '2027-01-01');
  assert.equal(daysLeft('2026-12-20', '2026-12-26'), -6);
});

const POLICIES = {
  'insurance_policies/life': { policy_name: 'Jeevan Sample', policy_no: 'LIC-1001', insured_person: 'Asha Sample', insurance_company: 'LIC', policy_category: 'Life', premium: 12000, payment_type: 'Yearly', due_date: india('2027-01-05'), date_of_maturity: india('2040-01-01') },
  'insurance_policies/late': { policy_name: 'Late Sample', policy_no: 'LIC-1002', insured_person: 'Ravi Sample', policy_category: 'Life', premium: 5000, payment_type: 'Yearly', due_date: india('2026-10-01'), date_of_maturity: india('2040-01-01') },
  'insurance_policies/health': { policy_name: 'Care Sample', policy_no: 'H-7', insured_person: 'Asha Sample', policy_category: 'Health', premium: 20000, cover_type: 'renewal', cover_until: india('2026-12-31'), payment_type: 'Yearly' },
  'insurance_policies/closed': { policy_name: 'Old', policy_no: 'X', premium: 900, status: 'Surrendered', due_date: india('2026-12-28') },
};

test('insurance due: the next due date and standing the Insurance screens show', async () => {
  const rows = await seen(source('personal_policies'), viewer({ 'Insurance.Personal Insurance': ['View'] }), reader(POLICIES));
  const at = values(rows);
  assert.equal(at.life.next_due, '2027-01-05');
  assert.equal(at.life.days_left, 10);
  assert.equal(at.health.next_due, '2026-12-31', 'health renews at the end of its cover');
  assert.equal(at.late.days_left, -86);
  assert.equal(at.closed.next_due, undefined, 'a surrendered policy has nothing due');
  const due = findRows(source('personal_policies'), rows, { filters: [{ field: 'needs_payment', test: 'is', values: ['yes'] }, { field: 'next_due', test: 'to', values: ['2027-01-25'] }], sortBy: 'next_due' });
  assert.deepEqual(due.map((row) => row.id), ['late', 'health', 'life']);
  assert.deepEqual(moneyTotals(source('personal_policies'), due), { premium: 37000 });
});

test('personal policies are closed to somebody who only has project insurance', async () => {
  const who = viewer({ Insurance: ['View Module'], 'Insurance.Project Insurance': ['View'] });
  assert.equal(await seen(source('personal_policies'), who, reader(POLICIES)), null);
  const rows = await seen(source('project_policies'), who, reader({ 'project_insurance_policies/p': { assetId: 'a1', assetName: 'Site Sample', policy_no: 'CAR-1', premium: 100, insured_until: india('2026-12-20'), status: 'Active' } }));
  assert.equal(rows[0].values.status, 'Expired');
  assert.equal(rows[0].href, '/insurance/project/a1');
});

const PAYMENTS = {
  'users/u9': { name: 'Vikram Sample' },
  'paymentObligations/net': { organizationId: 'default', title: 'Leased line, Dec 2026', vendorName: 'Fibre Sample', category: 'Internet', dueDate: '2026-12-20', overdueDate: '2026-12-22', expectedAmount: 1000, billAmount: 1180, paidAmount: 0, status: 'Pending Approval', stage: 'Approval', currentStepId: 's2', assignees: ['u9'], approverId: 'u9' },
  'paymentObligations/rent': { organizationId: 'default', title: 'Office rent', vendorName: 'Landlord Sample', dueDate: '2027-01-05', expectedAmount: 50000, paidAmount: 0, status: 'Approved', assignees: [], expense: { state: 'sent', requestNo: 'EXP/26-27/041', label: 'Awaiting payment' } },
  'paymentObligations/done': { organizationId: 'default', title: 'Power', dueDate: '2026-12-01', expectedAmount: 700, paidAmount: 700, status: 'Paid', expense: { state: 'sent', requestNo: 'EXP/26-27/012', paidOn: '2026-12-03' } },
  'paymentObligations/gone': { organizationId: 'default', title: 'Deleted', dueDate: '2026-12-01', expectedAmount: 1, status: 'Scheduled', deleted: true },
  'paymentObligations/else': { organizationId: 'other', title: 'Another company', dueDate: '2026-12-01', expectedAmount: 1, status: 'Scheduled' },
};

test('a payment: overdue, what is owed, who has it, and where it stands in Expenses', async () => {
  const rows = await seen(source('recurring_payments'), viewer({ 'Recurring Payments': ['View Module'], 'Recurring Payments.Payments': ['View'] }), reader(PAYMENTS));
  const at = values(rows);
  assert.deepEqual(Object.keys(at).sort(), ['done', 'net', 'rent']);
  assert.equal(at.net.status, 'Overdue');
  assert.equal(at.net.outstanding, 1180);
  assert.deepEqual(at.net.waiting_with, ['Vikram Sample']);
  assert.equal(at.rent.payment_stage, 'Awaiting payment');
  assert.equal(at.done.outstanding, 0);
  assert.equal(at.done.paid_on, '2026-12-03');
  assert.deepEqual(findRows(source('recurring_payments'), rows, { text: 'exp 26-27 041' }).map((row) => row.id), ['rent'], 'a number is found however it is typed');
});

test('without the module, a person sees only the payments that name them', async () => {
  const rows = await seen(source('recurring_payments'), viewer({}, { userId: 'u9' }), reader(PAYMENTS));
  assert.deepEqual(rows.map((row) => row.id), ['net']);
  assert.deepEqual(await seen(source('recurring_payments'), viewer({}, { userId: 'u3' }), reader(PAYMENTS)), []);
});

test('EMIs: overdue unless paid', async () => {
  const read = reader({ 'loans/l1': { lenderName: 'Bank Sample' }, 'loans/l1/emis/e1': { emiNo: 1, dueDate: india('2026-11-05'), emiAmount: 100, status: 'Paid' }, 'loans/l1/emis/e2': { emiNo: 2, dueDate: india('2026-12-05'), emiAmount: 100, status: 'Pending' } });
  const rows = await seen(source('loan_emis'), viewer({ 'Loan.Dashboard': ['View'] }), read);
  assert.deepEqual(rows.map((row) => [row.values.loan, row.values.status, row.values.days_left]), [['Bank Sample', 'Paid', undefined], ['Bank Sample', 'Overdue', -21]]);
});

test('the engine: groups, financial years, and a wrong question is explained', async () => {
  const rows = await seen(source('recurring_payments'), viewer({ 'Recurring Payments': ['View Module'], 'Recurring Payments.Payments': ['View'] }), reader(PAYMENTS));
  const by = groupRows(source('recurring_payments'), rows, 'due_date', 'month', ['amount']);
  assert.deepEqual(by.map((line) => [line.group, line.count, line.totals.amount]), [['2026-12', 2, 1880], ['2027-01', 1, 50000]]);
  assert.equal(stepOf('2027-01-05', 'quarter'), 'FY 2026-27 Q4');
  assert.equal(stepOf('2026-04-01', 'quarter'), 'FY 2026-27 Q1');
  assert.equal(stepOf('2026-03-31', 'financial_year'), 'FY 2025-26');
  const ask = (question) => () => findRows(source('recurring_payments'), rows, question);
  assert.throws(ask({ filters: [{ field: 'colour', test: 'is', values: ['red'] }] }), DataQuestionError);
  assert.throws(ask({ filters: [{ field: 'due_date', test: 'to', values: ['next week'] }] }), /YYYY-MM-DD/);
  assert.throws(ask({ filters: [{ field: 'title', test: 'from', values: ['a'] }] }), /dates and numbers/);
  assert.throws(() => groupRows(source('recurring_payments'), rows, 'vendor', null, ['title']), /cannot be added up/);
});
