/** ROI after interest on Cash Credit money: worked by hand here, and against Bank Balance's own interest. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accruedCcInterest } from '../src/lib/bank-balance-insights.ts';
import { buildLedgers } from '../src/lib/bank-balance-ledger.ts';
import { DEFAULT_ROI_RULES, NO_ACCOUNT, bankRateOn, ccPlan, rateIn, roiStatement } from '../src/lib/project-dashboard/roi.ts';
import { paymentsByAccount } from '../src/lib/project-dashboard/roi-payments.ts';
import { DEFAULT_ROI_SETTINGS, normaliseRoiSettings, roiColumns, rulesInWords, rulesOf, rulesProblem } from '../src/lib/project-dashboard/roi-settings.ts';

const SBI = { id: 'sbi', name: 'SBI CC', rates: [{ from: '2025-01-01', to: null, pct: 12 }] };
const PNB = { id: 'pnb', name: 'PNB CC', rates: [{ from: '2025-01-01', to: '2026-01-31', pct: 9 }, { from: '2026-02-01', to: null, pct: 10 }] };
const cc = (date, amount, id = 'sbi') => ({ date, amount, from: { cc: id } });
const other = (date, amount) => ({ date, amount, from: 'other' });
const unknown = (date, amount) => ({ date, amount, from: 'unknown' });
const got = (date, amount, isToCc = false) => ({ date, amount, isToCc });
/** 1% a month, simple, so the sums can be done in the head. */
const plain = (over = {}) => ({ ...DEFAULT_ROI_RULES, rateFrom: 'own', rates: [{ from: '', pct: 1 }], adding: 'never', ...over });
const state = (receipts, payments, rules, today, more = {}) => roiStatement({ receipts, payments, accounts: [SBI, PNB], ...more }, rules, today);

test('only what is paid from Cash Credit bears interest, never what a current account paid', () => {
  const it = state([], [cc('2026-01-01', 100000), other('2026-01-01', 900000)], plain(), '2026-01-31');
  assert.deepEqual([it.ccSpent, it.spent, it.interest, it.balance], [100000, 1000000, 1000, 100000]);
  assert.deepEqual([it.net, it.after, it.toBreakEven], [-1000000, -1001000, 1001000]);
  const none = state([got('2026-01-10', 50)], [other('2026-01-01', 40)], plain(), '2026-01-31');
  assert.deepEqual([none.interest, none.balance, none.roiAfter, none.unrated], [0, 0, 25, []]);
});

test('by the day at the bank’s rate: the same interest Bank Balance works out for that money', () => {
  const [receipts, payments] = [[got('2026-02-15', 40000)], [cc('2026-01-01', 100000), cc('2026-02-20', 25000)]];
  const it = state(receipts, payments, { ...DEFAULT_ROI_RULES, adding: 'never' }, '2026-03-31');
  // January: 31 days at 1,00,000. February: 14 at 1,00,000, 5 at 60,000, 9 at 85,000. March: 31 at 85,000. All at 12% over 365.
  assert.deepEqual(it.months.map((month) => [month.interest, month.balance, month.ratePct]), [[1019.18, 100000, 12], [810.41, 60000 + 25000, 12], [866.3, 85000, 12]]);
  const at = (day) => new Date(`${day}T12:00:00`);
  const ledgers = buildLedgers([{ id: 'sbi', accountType: 'Cash Credit', openingUtilization: 0, openingDate: null, interestRateLog: [{ fromDate: '2025-01-01', toDate: null, rate: 12 }] }], [
    ...payments.map((payment) => ({ accountId: 'sbi', type: 'Debit', amount: payment.amount, date: at(payment.date) })), ...receipts.map((receipt) => ({ accountId: 'sbi', type: 'Credit', amount: receipt.amount, date: at(receipt.date) })),
  ]);
  assert.ok(Math.abs(accruedCcInterest([...ledgers.values()], at('2026-01-01'), at('2026-03-31')) - it.interest) < 0.02);
});

test('the bank debits its interest every month, and it then bears interest too', () => {
  const paid = [cc('2026-01-01', 100000)];
  const of = (adding) => state([], paid, plain({ adding }), '2026-04-30').months.map((month) => [month.interest, month.balance]);
  assert.deepEqual(of('month'), [[1000, 101000], [1010, 102010], [1020.1, 103030.1], [1030.3, 104060.4]]);
  assert.deepEqual(of('never'), [[1000, 100000], [1000, 100000], [1000, 100000], [1000, 100000]]);
  assert.deepEqual(of('year'), [[1000, 100000], [1000, 100000], [1000, 103000], [1030, 103000]]);
  assert.equal(DEFAULT_ROI_RULES.adding, 'month');
});

test('a receipt pays the money back first, then the interest added to it', () => {
  const it = state([got('2026-02-01', 100500), got('2026-03-01', 2000)], [cc('2026-01-01', 100000)], plain({ adding: 'month' }), '2026-03-31');
  assert.deepEqual(it.months.map((month) => [month.paidBack, month.balance, month.interest]), [[0, 101000, 1000], [100500, 505, 5], [505, 0, 0]]);
  assert.deepEqual([it.interest, it.received, it.after], [1005, 102500, 1495]);
});

test('money received before it is needed goes against what is paid next', () => {
  const it = state([got('2026-01-01', 30000)], [cc('2026-02-01', 50000)], plain(), '2026-02-28');
  assert.deepEqual(it.months.map((month) => [month.interest, month.balance, month.ccSpent, month.paidBack]), [[0, 0, 0, 0], [200, 20000, 50000, 30000]]);
});

test('the month now running is counted to today, and what is dated ahead not at all', () => {
  assert.equal(state([], [cc('2026-04-01', 30000)], plain({ adding: 'month' }), '2026-04-10').interest, 100, '10 days of 30');
  const ahead = state([], [cc('2026-05-20', 30000)], plain(), '2026-04-10');
  assert.deepEqual([ahead.interest, ahead.spent, ahead.balance, ahead.months.map((month) => [month.month, month.spent])], [0, 30000, 0, [['2026-04', 30000]]], 'a cheque dated ahead is spent, and has drawn nothing yet');
});

test('the three ways to count a month', () => {
  const flows = [[got('2026-01-20', 5000)], [cc('2026-01-11', 10000), cc('2026-02-01', 1000)]];
  const of = (count) => state(...flows, plain({ count }), '2026-02-28').months.map((month) => month.interest);
  assert.deepEqual(of('opening'), [0, 50], 'January opened with nothing, February with 5,000');
  assert.deepEqual(of('highest'), [100, 60]);
  assert.deepEqual(of('days'), [48.39, 60], '9 days at 10,000 and 12 at 5,000 of 31; then 28 at 6,000');
  const turned = state([got('2026-01-10', 100)], [cc('2026-01-01', 100), cc('2026-01-11', 100)], plain({ count: 'highest' }), '2026-01-31');
  assert.equal(turned.interest, 1, 'the highest it stood at together, not each payment’s own highest');
});

test('each account at its own rate, by the day it changes', () => {
  assert.deepEqual([bankRateOn(PNB, '2026-01-31'), bankRateOn(PNB, '2026-02-01'), bankRateOn(PNB, '2024-12-31')], [9, 10, null]);
  const it = state([], [cc('2026-01-01', 36500), cc('2026-02-01', 36500, 'pnb')], { ...DEFAULT_ROI_RULES, adding: 'never' }, '2026-02-28');
  assert.deepEqual(it.months.map((month) => [month.interest, month.ratePct, month.isMixed]), [[372, 12, false], [616, 11, true]], 'the average by amount');
  assert.deepEqual(it.accounts, [{ name: 'SBI CC', spent: 36500, interest: 708 }, { name: 'PNB CC', spent: 36500, interest: 280 }]);
  const own = state([], [cc('2026-01-01', 1000)], plain({ rates: [{ from: '', pct: 1 }, { from: '2026-02', pct: 2 }] }), '2026-02-28');
  assert.deepEqual(own.months.map((month) => month.interest), [10, 20]);
  assert.equal(rateIn({ rates: [{ from: '2026-02', pct: 2 }] }, '2026-01'), null);
});

test('an account with no rate on record is named, and no rate is made up for it', () => {
  const bare = { id: 'sbi', name: 'SBI CC', rates: [{ from: '2026-02-01', to: null, pct: 12 }] };
  const it = state([], [cc('2026-01-01', 36500)], { ...DEFAULT_ROI_RULES, adding: 'never' }, '2026-02-28', { accounts: [bare] });
  assert.deepEqual([it.unrated, it.months.map((month) => month.interest)], [['SBI CC'], [0, 336]]);
  assert.deepEqual(state([], [cc('2026-01-01', 5)], { ...DEFAULT_ROI_RULES, charge: false }, '2026-02-28', { accounts: [bare] }).unrated, [], 'nothing is missing where interest is switched off');
});

test('the settings say which accounts, payments and receipts count', () => {
  const payments = [cc('2026-01-01', 1000), cc('2026-01-01', 2000, 'pnb'), unknown('2026-01-01', 4000)];
  assert.deepEqual([state([], payments, plain(), '2026-01-31').ccSpent, state([], payments, plain(), '2026-01-31').unknownSpent], [3000, 4000]);
  assert.equal(state([], payments, plain({ accounts: ['pnb'] }), '2026-01-31').ccSpent, 2000);
  const taken = state([], payments, { ...DEFAULT_ROI_RULES, adding: 'never', unknown: 'cc' }, '2026-01-31');
  assert.deepEqual([taken.ccSpent, taken.accounts[0].name, taken.accounts[0].interest], [7000, NO_ACCOUNT, 35.67], '4,000 at 10.5%, the average of the two, for 31 days');
  const receipts = [got('2026-01-01', 500), got('2026-01-01', 200, true)];
  assert.deepEqual([state(receipts, payments, plain(), '2026-01-31').balance, state(receipts, payments, plain({ lowers: 'cc' }), '2026-01-31').balance], [2300, 2800]);
});

test('what the return is measured against', () => {
  const flows = [[got('2026-01-31', 1500)], [cc('2026-01-01', 1000)]];
  const of = (against) => state(...flows, plain({ against, count: 'highest' }), '2026-01-31').roiAfter;
  assert.deepEqual([of('spent'), of('cost'), of('invested')], [49, 48.5, 49]);
  assert.equal(state([got('2026-01-05', 10)], [], plain(), '2026-01-31').roiAfter, null, 'nothing spent is not an endless return');
  assert.equal(state([got('2026-01-05', 10)], [other('2026-01-01', 5)], plain({ against: 'invested' }), '2026-01-31').roiAfter, null);
});

test('the totals are the modules’ own; what the dated rows do not reach counts from today', () => {
  const it = state([got('', 100)], [cc('2026-01-01', 1000)], plain({ count: 'opening' }), '2026-02-28', { received: 150, spent: 1200 });
  assert.deepEqual([it.received, it.spent, it.unknownSpent, it.interest, it.months.at(-1).received], [150, 1200, 200, 10, 150]);
  const empty = state([], [], plain(), '2026-02-28');
  assert.deepEqual([empty.months, empty.interest, empty.roiAfter, empty.roiAMonth, empty.toBreakEven], [[], 0, null, null, 0]);
});

test('ROI a month: the return spread over the time since the first movement', () => {
  const it = state([got('2026-12-31', 1240)], [other('2026-01-01', 1000)], plain(), '2026-12-31');
  assert.deepEqual([it.roiAfter, it.roiAMonth], [24, 2.01]);
});

test('what if more is spent from Cash Credit', () => {
  assert.deepEqual(ccPlan({ amount: 100000, months: 12, pct: 1.5, per: 'month', adding: 'never', back: null }), { interest: 18000, toGetBack: 118000, gain: null, roiPct: null });
  assert.deepEqual(ccPlan({ amount: 100000, months: 12, pct: 12, per: 'year', adding: 'month', back: 130000 }), { interest: 12682.5, toGetBack: 112682.5, gain: 17317.5, roiPct: 17.3 });
});

test('which account paid each requisition: the bank entry says, and the amount stays Daily Requisition’s', () => {
  const requisition = (id, paid, over = {}) => ({ id, receptionNo: `R-${id}`, paid, date: '2026-05-31', ...over });
  const debit = (over) => ({ requisitionId: '', reference: '', accountId: 'sbi', date: '2026-05-10', amount: 100, ...over });
  const of = (requisitions, debits) => paymentsByAccount(requisitions, debits, new Set(['sbi', 'pnb'])).map((row) => [row.date, row.amount, row.from.cc ?? row.from]);
  assert.deepEqual(of([requisition('a', 300)], [debit({ requisitionId: 'a', date: '2026-05-12', accountId: 'cur' }), debit({ requisitionId: 'a' })]), [['2026-05-10', 100, 'sbi'], ['2026-05-12', 100, 'other'], ['2026-05-31', 100, 'unknown']]);
  assert.deepEqual(of([requisition('a', 80)], [debit({ requisitionId: 'a' })]), [['2026-05-10', 80, 'sbi']], 'never more than was paid');
  assert.deepEqual(of([requisition('b', 100)], [debit({ reference: ' R-b ' })]), [['2026-05-10', 100, 'sbi']], 'an older entry names the reception number');
  assert.deepEqual(of([requisition('c', 100, { receptionNo: '' })], [debit({})]), [['2026-05-31', 100, 'unknown']], 'no number is not a match');
});

/* ── The settings ────────────────────────────────────────────────────────────────────────────── */

test('settings: whatever is stored is read into something whole', () => {
  assert.deepEqual(normaliseRoiSettings(undefined), DEFAULT_ROI_SETTINGS);
  const it = normaliseRoiSettings({ rules: { lowers: 'nonsense', accounts: ['a', 'a', 4], rates: [{ from: '2026-04', pct: 2 }, { from: '', pct: 1 }, { from: '2026-13', pct: 1 }, { from: '', pct: 900 }] }, own: { p1: { charge: false }, p2: 'x' }, onDashboard: 'yes' });
  assert.deepEqual([it.rules.lowers, it.rules.accounts, it.rules.rates, it.onDashboard], ['all', ['a'], [{ from: '', pct: 1 }, { from: '2026-04', pct: 2 }], true]);
  assert.deepEqual([Object.keys(it.own), rulesOf(it, 'p1').isOwn, rulesOf(it, 'p1').rules.charge, rulesOf(it, 'p9').isOwn, rulesOf(it, 'constructor').isOwn], [['p1'], true, false, false, false]);
});

test('settings: what cannot be saved says why', () => {
  assert.equal(rulesProblem(DEFAULT_ROI_RULES), null);
  assert.match(rulesProblem(plain({ rates: [] })), /Enter an interest rate/);
  assert.match(rulesProblem(plain({ rates: [{ from: '', pct: 1 }, { from: '', pct: 2 }] })), /same month/);
  assert.match(rulesProblem(plain({ rates: [{ from: '', pct: 101 }] })), /between 0 and 100/);
  assert.match(rulesInWords(DEFAULT_ROI_RULES), /bank’s rate on each CC account, counted by the day, added to the amount every month/);
});

test('Field Control: a figure or a column can be hidden, renamed and moved, and what the page is about stays', () => {
  const { columns } = normaliseRoiSettings({ columns: { months: [{ key: 'interest', visible: false }, { key: 'month', visible: true, label: 'Period' }, { key: 'spent', visible: false }, { key: 'gone', visible: true }] } });
  const rules = roiColumns(columns, 'months');
  assert.deepEqual(rules.slice(0, 2).map((rule) => [rule.key, rule.visible, rule.label]), [['interest', true, 'Interest'], ['interestSoFar', true, 'Interest so far']]);
  assert.deepEqual([rules.find((rule) => rule.key === 'month').label, rules.find((rule) => rule.key === 'spent').visible], ['Period', false]);
  assert.equal(roiColumns({}, 'figures').filter((rule) => rule.visible).length, 8);
});
