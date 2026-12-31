/** ROI after interest on Cash Credit money: worked by hand here, and against Bank Balance's own interest. */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { accruedCcInterest } from '../src/lib/bank-balance-insights.ts';
import { buildLedgers } from '../src/lib/bank-balance-ledger.ts';
import { DEFAULT_ROI_RULES, NO_ACCOUNT, bankRateOn, ccPlan, groupDays, periodOf, rateIn, roiIfs, roiStatement, yearlyReturn } from '../src/lib/project-dashboard/roi.ts';
import { namedRefs } from '../src/lib/payment-reconciliation.ts';
import { paymentsByAccount, wholeReceipts } from '../src/lib/project-dashboard/roi-payments.ts';
import { periodName, returnsSheet, roiPrint, roiSheets } from '../src/lib/project-dashboard/roi-figures.ts';
import { cashCurve, daysOf, inOrder, periodsOf, returnRow, returnTotals, roiFindings, roiStanding, yearOf, yearsOf } from '../src/lib/project-dashboard/roi-insights.ts';
import { DEFAULT_ROI_SETTINGS, againstWords, missingRate, noReturnText, normaliseRoiSettings, roiChanges, roiColumns, rulesInWords, rulesOf, rulesProblem, withRoiChanges } from '../src/lib/project-dashboard/roi-settings.ts';

const NOTHING = { toReceive: 0, retention: 0, toPay: 0 };
const SBI = { id: 'sbi', name: 'SBI CC', rates: [{ from: '2025-01-01', to: null, pct: 12 }] };
const PNB = { id: 'pnb', name: 'PNB CC', rates: [{ from: '2025-01-01', to: '2026-01-31', pct: 9 }, { from: '2026-02-01', to: null, pct: 10 }] };
const cc = (date, amount, id = 'sbi') => ({ date, amount, from: { cc: id } });
const other = (date, amount) => ({ date, amount, from: 'other' });
const unknown = (date, amount) => ({ date, amount, from: 'unknown' });
const got = (date, amount, isToCc = false, isCash = true) => ({ date, amount, isToCc, isCash });
/** Only what a CC account paid, at 1% a month, simple, so the sums can be done in the head. */
const plain = (over = {}) => ({ ...DEFAULT_ROI_RULES, counts: 'cc', rateFrom: 'own', rates: [{ from: '', pct: 1 }], adding: 'never', ...over });
const state = (receipts, payments, rules, today, more = {}) => {
  const it = roiStatement({ receipts, payments, accounts: [SBI, PNB], ...more }, rules, today);
  return { ...it, months: groupDays(it.days, 'month').map((month) => ({ ...month, month: month.from.slice(0, 7) })) };
};

test('Spent and Paid from CC are the same: all that is spent is the bank’s money, whichever account paid', () => {
  assert.equal(DEFAULT_ROI_RULES.counts, 'all');
  const payments = [cc('2026-01-01', 10000), cc('2026-01-01', 10000, 'pnb'), other('2026-01-01', 20000), unknown('2026-02-01', 30000)];
  const it = state([got('2026-02-10', 25000)], payments, { ...DEFAULT_ROI_RULES, adding: 'never' }, '2026-02-28');
  assert.deepEqual(it.months.map((month) => [month.ccSpent, month.paidBack]), it.months.map((month) => [month.spent, month.received]));
  assert.deepEqual([it.ccSpent, it.balance], [70000, 45000]);
  // 31 days: 10,000 at 12%, 10,000 at 9% and 20,000 at 10.5%, the average of the two.
  assert.equal(it.months[0].interest, 356.71);
  assert.deepEqual(it.accounts.map((account) => [account.name, account.spent]), [[NO_ACCOUNT, 50000], ['SBI CC', 10000], ['PNB CC', 10000]]);
  assert.equal(state([], payments, { ...DEFAULT_ROI_RULES, accounts: ['pnb'] }, '2026-02-28').ccSpent, 70000, 'a choice of accounts is for the narrow rule alone');
});

test('a column that only repeats its neighbour is left out, and comes back when it differs', () => {
  const headers = (rules, receipts, payments, columns = {}) => roiSheets({ ...known(receipts, payments, rules, '2026-02-10'), isOwn: false, onDashboard: true, columns }, 'Boudh', 'month', null, { on: '2026-02-10', by: '' })[1].columns.map((column) => column.key);
  const flows = [[got('2026-01-20', 50)], [cc('2026-01-01', 100), other('2026-01-05', 10)]];
  assert.deepEqual(headers(DEFAULT_ROI_RULES, ...flows), ['month', 'received', 'spent', 'balance', 'rate', 'interest', 'interestSoFar', 'roi']);
  assert.ok(headers(plain(), ...flows).includes('ccSpent') && !headers(plain(), ...flows).includes('paidBack'));
  assert.ok(headers(plain({ lowers: 'cc' }), ...flows).includes('paidBack'));
  const noSpent = normaliseRoiSettings({ columns: { months: [{ key: 'spent', visible: false }] } }).columns;
  assert.ok(headers(DEFAULT_ROI_RULES, ...flows, noSpent).includes('ccSpent'), 'with Spent hidden it repeats nothing');
});

test('narrowed to payments from a CC account, what a current account paid bears no interest', () => {
  const it = state([], [cc('2026-01-01', 100000), other('2026-01-01', 900000)], plain(), '2026-01-31');
  assert.deepEqual([it.ccSpent, it.spent, it.interest, it.balance], [100000, 1000000, 1000, 100000]);
  assert.deepEqual([it.net, it.after, it.toBreakEven], [-1000000, -1001000, 1001000]);
  const none = state([got('2026-01-10', 50)], [other('2026-01-01', 40)], plain(), '2026-01-31');
  assert.deepEqual([none.interest, none.balance, none.roiAfter, none.unrated], [0, -50, 25, []]);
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
  assert.deepEqual(it.months.map((month) => [month.paidBack, month.balance, month.interest]), [[0, 101000, 1000], [100500, 505, 5], [2000, -1495, 0]]);
  assert.deepEqual([it.interest, it.received, it.after], [1005, 102500, 1495]);
});

test('Paid back to CC is what was received, all of it, whatever was in use', () => {
  const receipts = [got('2026-01-10', 5000), got('2026-02-10', 70000), got('2026-03-05', 1234.5)];
  for (const adding of ['never', 'month']) {
    const it = state(receipts, [cc('2026-01-01', 20000), other('2026-01-02', 9000)], plain({ adding }), '2026-03-31');
    assert.deepEqual(it.months.map((month) => month.paidBack), it.months.map((month) => month.received));
    let stands = 0;
    for (const row of it.months) {
      // What it stood at, and paid from CC, less what was received, and the interest the bank added.
      stands = Math.round((stands + row.ccSpent - row.paidBack + (adding === 'month' ? row.interest : 0)) * 100) / 100;
      assert.equal(row.balance, stands, row.month);
    }
    assert.ok(it.balance < 0 && it.months.at(-1).interest === 0, 'nothing is charged or earned on what is received ahead');
  }
});

test('money received before it is needed goes against what is paid next', () => {
  const it = state([got('2026-01-01', 30000)], [cc('2026-02-01', 50000)], plain(), '2026-02-28');
  assert.deepEqual(it.months.map((month) => [month.interest, month.balance, month.ccSpent, month.paidBack]), [[0, -30000, 0, 30000], [200, 20000, 50000, 0]]);
});

test('a credit note set off in a receipt: only what reached the bank pays the CC money back', () => {
  const line = (id, date, amount, isCash = true) => ({ id, date, amount, isCash });
  const paid = [cc('2026-01-01', 1000000)];
  const of = (receipts) => { const it = state(receipts, paid, DEFAULT_ROI_RULES, '2026-07-31'); return [it.balance, it.interest, it.toBreakEven, it.received]; };
  const once = of([got('2026-02-01', 500000)]);
  assert.deepEqual(of(wholeReceipts([line('c1', '2026-02-01', 800000), line('c1', '2026-02-01', -300000)], null)), once);
  assert.deepEqual(of(wholeReceipts([line('c1', '2026-02-01', -300000), line('c1', '2026-02-01', 800000)], null)), once);
  // As two receipts of one day, or the money going back later: what had been paid back is lent again.
  assert.deepEqual(of([got('2026-02-01', 800000), got('2026-02-01', -300000)]), once);
  assert.deepEqual(of([got('2026-02-01', -300000), got('2026-02-01', 800000)]), once);
  assert.equal(once[0], once[2], 'all of it was paid from CC, so what is owed is what is still to come');
  const later = state([got('2026-02-01', 800), got('2026-03-01', -300)], [cc('2026-01-01', 1000)], plain(), '2026-03-31');
  assert.deepEqual(later.months.map((month) => [month.balance, month.interest, month.paidBack]), [[1000, 10, 0], [200, 2, 800], [500, 5, -300]]);
  const covered = state([got('2026-01-01', 1000), got('2026-02-15', -400)], [cc('2026-02-01', 1000)], plain(), '2026-02-28');
  assert.deepEqual([covered.balance, covered.interest], [400, 2], '14 days of 28 on the 400 that went back');
  const never = state([got('2026-01-01', -200), got('2026-01-02', 500)], [cc('2026-01-01', 1000)], plain(), '2026-01-31');
  assert.equal(never.balance, 700, 'no more is owed than CC paid, and the next receipt makes the 200 good first');
});

test('an adjustment is received in the books alone: it pays nothing back and is no cash flow', () => {
  const it = state([got('2026-01-01', 400, true, false)], [cc('2026-01-01', 1000)], plain({ against: 'flow' }), '2026-01-31');
  assert.deepEqual([it.received, it.balance, it.interest, it.mostOut], [400, 1000, 10, 1000]);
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
  const taken = state([], payments, { ...DEFAULT_ROI_RULES, counts: 'cc', adding: 'never', unknown: 'cc' }, '2026-01-31');
  assert.deepEqual([taken.ccSpent, taken.accounts[0].name, taken.accounts[0].interest], [7000, NO_ACCOUNT, 35.67], '4,000 at 10.5%, the average of the two, for 31 days');
  const receipts = [got('2026-01-01', 500), got('2026-01-01', 200, true)];
  assert.deepEqual([state(receipts, payments, plain(), '2026-01-31').balance, state(receipts, payments, plain({ lowers: 'cc' }), '2026-01-31').balance], [2300, 2800]);
});

test('what the return is measured against', () => {
  const flows = [[got('2026-01-31', 1500)], [cc('2026-01-01', 1000)]];
  const of = (against) => state(...flows, plain({ against, count: 'highest' }), '2026-01-31').roiAfter;
  assert.deepEqual([of('spent'), of('cost'), of('invested')], [49, 48.5, 49]);
  assert.equal(state([got('2026-01-05', 10)], [], plain(), '2026-01-31').roiAfter, null, 'nothing spent is not an endless return');
  const long = state([got('2026-03-31', 150000)], [cc('2026-01-01', 100000)], plain({ against: 'invested', adding: 'month' }), '2026-03-31');
  assert.equal(long.roiBefore, 50, 'before interest, the CC money has none added to it either');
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

test('worked out week by week, Monday to Sunday', () => {
  assert.deepEqual([periodOf('2026-12-31', 'week'), periodOf('2026-12-27', 'week').from, periodOf('2024-02-10', 'month').to], [{ from: '2026-12-28', to: '2027-01-03' }, '2026-12-21', '2024-02-29']);
  // Thursday 1 January: 36,500 at 12% is 12 a day. 7,300 comes back on Tuesday the 13th.
  const flows = [[got('2026-01-13', 7300)], [cc('2026-01-01', 36500)]];
  const of = (count) => {
    const it = state(...flows, { ...DEFAULT_ROI_RULES, adding: 'never', count, every: 'week' }, '2026-01-18');
    return groupDays(it.days, 'week').map((week) => [week.from, week.interest]);
  };
  assert.deepEqual(of('opening'), [['2025-12-29', 0], ['2026-01-05', 84], ['2026-01-12', 84]]);
  assert.deepEqual(of('highest'), [['2025-12-29', 84], ['2026-01-05', 84], ['2026-01-12', 84]]);
  assert.deepEqual(of('days'), [['2025-12-29', 48], ['2026-01-05', 84], ['2026-01-12', 69.6]], 'four days; seven; one at 36,500 and six at 29,200');
});

test('days, weeks and months are the same figures added up differently', () => {
  const [receipts, payments] = [[got('2026-02-15', 40000), got('2026-05-09', 71234.56)], [cc('2026-01-07', 100000), cc('2026-02-20', 25000.55, 'pnb'), other('2026-03-03', 5000)]];
  for (const rules of [DEFAULT_ROI_RULES, { ...DEFAULT_ROI_RULES, count: 'highest', every: 'week' }, { ...DEFAULT_ROI_RULES, count: 'opening' }]) {
    const it = state(receipts, payments, rules, '2026-06-17');
    for (const by of ['day', 'week', 'month']) {
      const rows = groupDays(it.days, by);
      const sum = (key) => Math.round(rows.reduce((so, row) => so + row[key], 0) * 100) / 100;
      assert.deepEqual([sum('interest'), sum('received'), sum('spent'), sum('ccSpent'), rows.at(-1).interestSoFar, rows.at(-1).roiPct], [it.interest, it.received, it.spent, it.ccSpent, it.interest, it.roiAfter], by);
    }
  }
  const idle = state([got('2026-01-20', 100)], [cc('2026-01-01', 100)], plain(), '2026-03-31');
  assert.deepEqual([groupDays(idle.days, 'day').length, groupDays(idle.days, 'month').length, idle.days.length], [20, 3, 90], 'a day with nothing in it is left out, a month never');
});

test('a brute-force count of every day comes to the same interest', () => {
  let seed = 7;
  const next = (most) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % most; };
  const date = (n) => new Date(Date.UTC(2025, 10, 1) + n * 86_400_000).toISOString().slice(0, 10);
  for (let round = 0; round < 25; round += 1) {
    const payments = Array.from({ length: 12 }, () => cc(date(next(300)), 1000 + next(90000)));
    const receipts = Array.from({ length: 8 }, () => got(date(next(300)), 500 + next(80000)));
    const today = date(250 + next(60));
    const it = state(receipts, payments, { ...DEFAULT_ROI_RULES, adding: 'never' }, today);
    let [owed, ahead, interest] = [0, 0, 0];
    for (let n = 0; date(n) <= today; n += 1) {
      const on = (rows) => rows.filter((row) => row.date === date(n)).reduce((so, row) => so + row.amount, 0);
      const net = owed - ahead + on(payments) - on(receipts);
      [owed, ahead] = [Math.max(0, net), Math.max(0, -net)];
      interest += (owed * 12) / 100 / 365;
    }
    assert.ok(Math.abs(interest - it.interest) < 0.011, `${round}: ${interest} and ${it.interest}`);
  }
});

test('ROI on cash flow: only what was spent and not yet received, whichever account paid', () => {
  const flows = [[got('2026-01-11', 800), got('2026-01-21', 700)], [other('2026-01-01', 1000), cc('2026-01-15', 300)]];
  const of = (over) => state(...flows, plain({ charge: false, ...over }), '2026-01-31');
  const [spent, highest, average] = [of({}), of({ against: 'flow' }), of({ against: 'flow', flowBy: 'average' })];
  assert.deepEqual([spent.roiAfter, spent.base], [15.4, 1300], '200 on 1,300');
  assert.deepEqual([highest.roiAfter, highest.base, highest.mostOut], [20, 1000, 1000], '200 on the 1,000 it was short of at the most');
  // 10 days short of 1,000, 4 of 200, 6 of 500, and 11 of nothing: 13,800 over 31 days.
  assert.deepEqual([average.roiAfter, average.base], [44.9, 445.16]);
  assert.deepEqual([of({ against: 'invested' }).base, of({ against: 'invested', flowBy: 'average' }).base], [0, 0], 'the receipt before it covered the CC payment');
  const never = state([got('2026-01-01', 500)], [other('2026-01-02', 100)], plain({ against: 'flow' }), '2026-01-31');
  assert.deepEqual([never.roiAfter, noReturnText('flow')], [null, 'Never short of cash']);
  assert.match(againstWords({ against: 'flow', flowBy: 'average' }), /spent and not yet received\), on an average day/);
});

test('the files follow the grouping', () => {
  const roi = { ...known([got('2026-01-20', 50000)], [cc('2026-01-01', 100000)], plain({ against: 'flow' }), '2026-02-10'), isOwn: false, onDashboard: true, columns: {} };
  const taken = { on: '2026-02-10', by: 'Asha' };
  const of = (by, year = null) => roiSheets(roi, 'Boudh', by, year, taken)[1];
  assert.deepEqual(['day', 'week', 'month'].map((by) => [of(by).name, of(by).columns[0].header, of(by).rows.length]), [['By day', 'Day', 41], ['By week', 'Week', 7], ['By month', 'Month', 2]]);
  assert.deepEqual([of('week').rows[0].month, of('month').rows[1].month.toISOString().slice(0, 10), of('month').columns[0].numFmt], ['29 Dec – 04 Jan 2026', '2026-02-01', 'mmm yyyy']);
  assert.deepEqual([of('month', '2025-26').rows.length, of('month', '2024-25').rows.length], [2, 0], 'one financial year alone');
  const paper = roiPrint(roi, 'Boudh', 'week', null, taken);
  assert.deepEqual([paper.title, paper.rows.length, paper.generatedOn], ['Return on investment by week', 7, '10 Feb 2026']);
  assert.match(paper.footNote, /percentage of the cash the project was short of.*at its highest\. That is ₹/);
  assert.ok(!/undefined|NaN/.test(JSON.stringify(paper)));
  const lead = roiSheets(roi, 'Boudh', 'day', null, taken)[0].rows;
  assert.match(lead.find((row) => row.label === 'ROI after interest').note, /^-₹.+ on ₹1 L, the cash the project was short of/, 'what it is a percentage of');
  assert.equal(lead.find((row) => row.label === 'How it stands').value, 'Not paid back yet');
  assert.equal(periodName({ from: '2026-12-28', to: '2027-01-03' }, 'week'), '28 Dec – 03 Jan 2027');
});

test('what if more is spent from Cash Credit', () => {
  assert.deepEqual(ccPlan({ amount: 100000, months: 12, pct: 1.5, per: 'month', adding: 'never', back: null }), { interest: 18000, toGetBack: 118000, gain: null, roiPct: null });
  assert.deepEqual(ccPlan({ amount: 100000, months: 12, pct: 12, per: 'year', adding: 'month', back: 130000 }), { interest: 12682.5, toGetBack: 112682.5, gain: 17317.5, roiPct: 17.3 });
});

test('which account paid each requisition: the bank entry says, and the amount stays Daily Requisition’s', () => {
  const requisition = (id, paid, over = {}) => ({ id, receptionNo: `R-${id}`, requestNo: '', paid, date: '2026-05-31', ...over });
  const debit = (over) => ({ requisitionId: '', names: [], projectId: '', accountId: 'sbi', date: '2026-05-10', amount: 100, ...over });
  const of = (requisitions, debits) => paymentsByAccount('p1', requisitions, debits, new Set(['sbi', 'pnb'])).map((row) => [row.date, row.amount, row.from.cc ?? row.from]);
  assert.deepEqual(of([requisition('a', 300)], [debit({ requisitionId: 'a', date: '2026-05-12', accountId: 'cur' }), debit({ requisitionId: 'a' })]), [['2026-05-10', 100, 'sbi'], ['2026-05-12', 100, 'other'], ['2026-05-31', 100, 'unknown']]);
  assert.deepEqual(of([requisition('a', 80)], [debit({ requisitionId: 'a' })]), [['2026-05-10', 80, 'sbi']], 'never more than was paid');
  const typed = (reference, description = '', over = {}) => debit({ names: namedRefs({ paymentRequestRefNo: reference, description }), ...over });
  assert.deepEqual(of([requisition('b', 100)], [typed(' r-B ')]), [['2026-05-10', 100, 'sbi']], 'a typed entry names the reception number, in any case');
  assert.deepEqual(of([requisition('b', 100, { receptionNo: 'REC/00012' })], [typed('', 'Paid against rec/00012, steel')]), [['2026-05-10', 100, 'sbi']], 'or has it in the description, as Requisition Check asks');
  assert.deepEqual(of([requisition('b', 100, { requestNo: 'DEP/0044' })], [typed('DEP/0044')]), [['2026-05-10', 100, 'sbi']]);
  assert.deepEqual(of([requisition('b', 100), requisition('c', 100, { receptionNo: 'R-b' })], [typed('R-b')]).map((row) => row[2]), ['sbi', 'unknown'], 'one entry is taken once');
  assert.deepEqual(of([requisition('b', 100)], [typed('R-b', '', { projectId: 'p2' })]), [['2026-05-31', 100, 'unknown']], 'another project’s entry is not this one’s');
  assert.deepEqual(of([requisition('b', 100)], [typed('R-b', '', { accountId: 'cur', date: '2026-05-01' }), debit({ requisitionId: 'b' })]), [['2026-05-10', 100, 'sbi']], 'a voucher comes before a typed entry');
  assert.deepEqual(of([requisition('c', 100, { receptionNo: '' })], [typed('')]), [['2026-05-31', 100, 'unknown']], 'no number is not a match');
});

/* ── The settings ────────────────────────────────────────────────────────────────────────────── */

test('settings: whatever is stored is read into something whole', () => {
  assert.deepEqual(normaliseRoiSettings(undefined), DEFAULT_ROI_SETTINGS);
  const it = normaliseRoiSettings({ rules: { lowers: 'nonsense', accounts: ['a', 'a', 4], rates: [{ from: '2026-04', pct: 2 }, { from: '', pct: 1 }, { from: '2026-13', pct: 1 }, { from: '', pct: 900 }] }, own: { p1: { charge: false }, p2: 'x' }, onDashboard: 'yes' });
  assert.deepEqual([it.rules.lowers, it.rules.accounts, it.rules.rates, it.onDashboard], ['all', ['a'], [{ from: '', pct: 1 }, { from: '2026-04', pct: 2 }], true]);
  assert.deepEqual([Object.keys(it.own), rulesOf(it, 'p1').isOwn, rulesOf(it, 'p1').rules.charge, rulesOf(it, 'p9').isOwn, rulesOf(it, 'constructor').isOwn], [['p1'], true, false, false, false]);
});

test('settings: a save carries what it changed, so two people do not undo each other', () => {
  const held = normaliseRoiSettings({ own: { p1: { adding: 'never' }, p2: {} } });
  const [asha, ravi] = [structuredClone(held), structuredClone(held)];
  asha.rules.rateFrom = 'own'; asha.rules.rates = [{ from: '', pct: 1.5 }]; asha.own.p1.against = 'flow'; delete asha.own.p2;
  ravi.rules.unknown = 'cc'; ravi.own.p1.lowers = 'cc'; ravi.own.p3 = { ...held.rules, charge: false }; ravi.onDashboard = false;
  const first = roiChanges(held, asha);
  assert.deepEqual(first, { rules: { rateFrom: 'own', rates: [{ from: '', pct: 1.5 }] }, own: { p1: { against: 'flow' }, p2: null } });
  const now = normaliseRoiSettings(withRoiChanges(normaliseRoiSettings(withRoiChanges(held, first)), roiChanges(held, ravi)));
  assert.deepEqual([now.rules.rateFrom, now.rules.unknown, now.onDashboard, Object.keys(now.own)], ['own', 'cc', false, ['p1', 'p3']]);
  assert.deepEqual([now.own.p1.adding, now.own.p1.against, now.own.p1.lowers, now.own.p3.charge], ['never', 'flow', 'cc', false]);
  assert.deepEqual(roiChanges(held, held), {});
  const columns = normaliseRoiSettings({ columns: { figures: [{ key: 'before', visible: false }] } });
  assert.deepEqual(roiChanges(columns, held), { own: { p1: held.own.p1, p2: held.own.p2 }, columns: { figures: null } });
  assert.deepEqual(normaliseRoiSettings(withRoiChanges(columns, { columns: { figures: null } })).columns, {});
  assert.deepEqual(normaliseRoiSettings(withRoiChanges(held, { rules: 5, own: 'x', columns: [], onDashboard: 'no' })), held);
});

test('a missing rate sends to the page that puts it right', () => {
  const of = (rules, payments, accounts) => missingRate({ statement: state([], payments, rules, '2026-02-28', { accounts }), rules });
  const bare = [{ id: 'sbi', name: 'SBI CC', rates: [{ from: '2026-01-01', to: null, pct: 0 }] }];
  assert.match(of(DEFAULT_ROI_RULES, [cc('2026-01-01', 5)], bare).text, /SBI CC$/, 'a rate of nought is one nobody has filled in');
  assert.equal(of(DEFAULT_ROI_RULES, [cc('2026-01-01', 5)], bare).href, '/bank-balance/interest-rate');
  assert.match(of({ ...DEFAULT_ROI_RULES, unknown: 'cc' }, [unknown('2026-01-01', 5)], bare).text, /for any CC account$/);
  assert.equal(of(plain({ rates: [{ from: '2026-02', pct: 1 }] }), [cc('2026-01-01', 5)], bare).href, '/project-dashboard/settings/interest');
  assert.equal(of(plain(), [cc('2026-01-01', 5)], bare), null);
});

test('settings: what cannot be saved says why', () => {
  assert.equal(rulesProblem(DEFAULT_ROI_RULES), null);
  assert.match(rulesProblem(plain({ rates: [] })), /Enter an interest rate/);
  assert.match(rulesProblem(plain({ rates: [{ from: '', pct: 0 }] })), /Enter an interest rate/);
  assert.match(rulesInWords(plain({ against: 'cost', charge: false })), /percentage of what was spent\.$/, 'there is no interest in it');
  assert.match(rulesProblem(plain({ rates: [{ from: '', pct: 1 }, { from: '', pct: 2 }] })), /same month/);
  assert.match(rulesProblem(plain({ rates: [{ from: '', pct: 101 }] })), /between 0 and 100/);
  assert.match(rulesInWords(DEFAULT_ROI_RULES), /bank’s rate on each CC account, counted day by day, added to the amount every month/);
  assert.match(rulesInWords(plain({ count: 'highest', every: 'week' })), /counted week by week on the highest amount/);
});

test('Field Control: a figure or a column can be hidden, renamed and moved, and what the page is about stays', () => {
  const { columns } = normaliseRoiSettings({ columns: { months: [{ key: 'interest', visible: false }, { key: 'month', visible: true, label: 'When' }, { key: 'spent', visible: false }, { key: 'gone', visible: true }] } });
  const rules = roiColumns(columns, 'months');
  assert.deepEqual(rules.slice(0, 2).map((rule) => [rule.key, rule.visible, rule.label]), [['interest', true, 'Interest'], ['interestSoFar', true, 'Interest so far']]);
  assert.deepEqual([rules.find((rule) => rule.key === 'month').label, rules.find((rule) => rule.key === 'spent').visible], ['When', false]);
  assert.equal(roiColumns({}, 'figures').filter((rule) => rule.visible).length, 8);
});

/* ── What the ROI says ───────────────────────────────────────────────────────────────────────── */

const known = (receipts, payments, rules, today, toCome = NOTHING, accounts = [SBI, PNB]) => {
  const money = { receipts, payments, accounts };
  const statement = roiStatement(money, rules, today);
  return { statement, toCome, rules, ifs: roiIfs(money, rules, toCome, statement, today) };
};
const said = (roi) => Object.fromEntries(roiFindings(roi).map((finding) => [finding.key, `${finding.title}. ${finding.detail}`]));

test('the yearly return: what a bank would have had to pay for the same money on the same days', () => {
  assert.equal(yearlyReturn([{ day: 0, amount: -1000 }, { day: 365, amount: 1100 }]), 10);
  assert.equal(yearlyReturn([{ day: 0, amount: -1000 }, { day: 182.5, amount: 550 }, { day: 365, amount: 550 }]), 13.6, 'back sooner is worth more');
  assert.equal(yearlyReturn([{ day: 5, amount: -1000 }, { day: 735, amount: 1210 }]), 10, 'over two years');
  assert.equal(yearlyReturn([{ day: 0, amount: -1000 }, { day: 365, amount: 900 }]), null, 'not before it is all back');
  assert.equal(yearlyReturn([{ day: 0, amount: 1000 }, { day: 100, amount: -500 }]), null, 'money that came in first has no such rate');
  assert.equal(yearlyReturn([{ day: 0, amount: -1000 }, { day: 10, amount: 1100 }]), null, 'nor have ten days');
  assert.equal(yearlyReturn([{ day: 0, amount: -1000 }, { day: 365, amount: 2000 }, { day: 730, amount: -500 }]), 70.7, 'spending that goes on after it is no hindrance');
  assert.equal(yearlyReturn([{ day: 0, amount: -1000 }, { day: 365, amount: 1000 }]), 0);
  assert.equal(yearlyReturn([]), null);
});

test('trend, cost a day, the day it had paid for itself, and how long the money is out', () => {
  const it = state([got('2026-01-31', 400), got('2026-02-20', 800)], [cc('2026-01-01', 1000)], plain(), '2026-02-28');
  assert.deepEqual([it.roiLastMonth, it.roiAfter, it.interestADay, it.paidOffOn], [-61, 18.6, 0, '2026-02-20']);
  // 30 days at 1,000 and 20 at 600: 42 days for each rupee.
  assert.equal(it.daysOut, 42);
  const out = state([], [cc('2026-02-01', 36500)], { ...DEFAULT_ROI_RULES }, '2026-02-10');
  assert.deepEqual([out.interestADay, out.paidOffOn, out.roiLastMonth], [12, null, null]);
  const slipped = state([got('2026-01-10', 1100)], [cc('2026-01-01', 1000), cc('2026-02-05', 500)], plain(), '2026-02-28');
  assert.equal(slipped.paidOffOn, null, 'spent again since, it is not paid for');
});

test('how it stands, and what it comes to once all is settled', () => {
  const off = plain({ charge: false });
  const standing = (received, target, over = {}) => roiStanding(known(received === null ? [] : [got('2026-01-31', received)], received === null ? [] : [other('2026-01-01', 1000)], { ...off, target, ...over }, '2026-01-31')).text;
  assert.deepEqual([standing(null, 15), standing(950, 15), standing(1050, null), standing(1050, 15), standing(1150, 15)], ['Not started', 'Not paid back yet', 'Paid for itself', 'Below target', 'On target']);
  // By the rupees and not by the percentage: 19.96% and -0.04% are 20% and 0% when rounded.
  const near = (received) => known([got('2026-01-31', received)], [other('2026-01-01', 100000000)], { ...off, target: 20 }, '2026-01-31');
  assert.deepEqual([near(119960000), near(99960000)].map((roi) => roiStanding(roi).text), ['Below target', 'Not paid back yet']);
  assert.match(said(near(119960000)).target, /^₹40,000 more to reach the 20% target. .*The ROI is just below it now/);
  assert.equal(roiStanding(known([got('2026-01-01', 500)], [other('2026-01-02', 100)], { ...off, against: 'flow', target: 10 }, '2026-01-31')).text, 'Paid for itself', 'never short of cash is not "not started"');
  const roi = known([got('2026-01-31', 400)], [other('2026-01-01', 1000)], off, '2026-01-31', { toReceive: 700, retention: 100, toPay: 50 });
  assert.deepEqual(roi.ifs.settled, { pct: 14.3, left: 150, aDay: 0 }, '150 on 1,050');
  const still = known([got('2026-01-31', 400)], [other('2026-01-01', 1000)], off, '2026-01-31');
  assert.deepEqual([still.ifs.settled.pct, still.ifs.received, still.ifs.paid], [still.statement.roiBefore, null, null]);
  // On cash flow, what is paid more makes the project shorter of cash as well: 1.5 lakh on 1.5 lakh.
  assert.match(said(known([], [other('2026-01-01', 100000)], { ...off, against: 'flow' }, '2026-01-31', { ...NOTHING, toPay: 50000 })).pay, /The ROI is -100% once it is/);
});

test('what moves the ROI: each line is worked out from the project’s own figures', () => {
  const roi = known([got('2026-01-31', 40000)], [cc('2026-01-01', 100000)], { ...DEFAULT_ROI_RULES, adding: 'never', target: 15 }, '2026-02-10', { toReceive: 30000, retention: 5000, toPay: 8000 });
  const found = said(roi);
  assert.deepEqual(Object.keys(found), ['receive', 'a-day', 'interest', 'target', 'retention', 'pay']);
  const { roiAfter, roiBefore, after } = roi.statement;
  assert.deepEqual([roiBefore, after], [-60, -60000 - roi.statement.interest]);
  // 60,000 in use at 12% is 19.73 a day; half of it back stops half of that.
  assert.match(found.receive, new RegExp(`^Collect the ₹30,000 outstanding. The ROI goes from ${roiAfter}% to -31.2%, and ₹10 of interest a day stops`));
  assert.match(found['a-day'], /^CC in use costs ₹20 a day/);
  assert.match(found.target, /^₹76,\d+ more to reach the 15% target/);
  assert.match(found.pay, new RegExp(`The ROI is ${Math.round(((after - 8000) / 108000) * 1000) / 10}% once it is`));
  assert.deepEqual(roiFindings(known([], [], DEFAULT_ROI_RULES, '2026-02-10')), [], 'nothing is said of a project with nothing on it');
  const done = known([got('2026-07-01', 130000)], [cc('2026-01-01', 100000)], { ...DEFAULT_ROI_RULES, target: 20 }, '2026-07-31');
  assert.deepEqual(roiFindings(done).map((finding) => [finding.key, finding.tone]), [['interest', 'info'], ['target', 'success'], ['irr', 'success']]);
});

test('money received stops the interest of the oldest first, and is said to only where it does', () => {
  const [old, dear] = [{ id: 'sbi', name: 'Old', rates: [{ from: '2025-01-01', to: null, pct: 8 }] }, { id: 'pnb', name: 'Dear', rates: [{ from: '2025-01-01', to: null, pct: 14 }] }];
  const of = (over) => said(known([], [cc('2026-01-01', 10000000), cc('2026-01-02', 10000000, 'pnb')], { ...DEFAULT_ROI_RULES, adding: 'never', ...over }, '2026-02-10', { ...NOTHING, toReceive: 10000000 }, [old, dear])).receive;
  assert.match(of({}), /and ₹2,192 of interest a day stops/, '8% of a crore, and not half of the two');
  assert.doesNotMatch(of({ count: 'highest' }), /stops/, 'this month is charged whole either way');
  assert.doesNotMatch(of({ lowers: 'cc' }), /stops/, 'not unless it goes into a CC account');
});

test('the yearly return is held against what the bank really earns in a year, and never contradicts the headline', () => {
  const of = (back, over = {}) => said(known([got('2026-12-31', back)], [cc('2026-01-01', 100000)], { ...DEFAULT_ROI_RULES, ...over }, '2026-12-31')).irr;
  assert.match(of(112300), /^It earns 12.3% a year against the bank’s 12.7%. The money costs more/, '12% added every month is 12.7% a year, so this project has not paid for its money');
  assert.match(of(120000), /against the bank’s 12.7%/);
  assert.match(of(120000, { rateFrom: 'own', ratePer: 'year', rates: [{ from: '', pct: 10 }], adding: 'never' }), /against the rate of 10%/);
});

test('one financial year: its days alone, on what stood before it', () => {
  assert.deepEqual(['2026-03-31', '2026-04-01', '2099-12-31'].map(yearOf), ['2025-26', '2026-27', '2099-00']);
  const it = state([got('2026-05-10', 500)], [cc('2026-02-01', 1000)], plain(), '2026-06-30');
  assert.deepEqual(yearsOf(it.days), ['2026-27', '2025-26']);
  const { days, before } = daysOf(it.days, '2026-27');
  assert.deepEqual([days[0].date, before], ['2026-04-01', { received: 0, spent: 1000, interest: 20 }]);
  const rows = groupDays(days, 'month', before.interest);
  assert.deepEqual(rows.map((row) => row.interest), groupDays(it.days, 'month').slice(2).map((row) => row.interest), 'its first month has its own interest and not all that went before');
  // The week of 31 March is in both years, each with its own days of it.
  const weeks = ['2025-26', '2026-27'].map((year) => periodsOf(it.days, 'week', year).periods);
  assert.deepEqual([weeks[0].at(-1).to, weeks[1][0].from, weeks[1][0].to], ['2026-03-31', '2026-04-01', '2026-04-05']);
  assert.deepEqual(cashCurve(rows, before).map((point) => [point.received, point.out]), rows.map((row) => [row.from < '2026-05' ? 0 : 500, 1000 + row.interestSoFar]));
});

test('the projects side by side: the company’s return is on all its money, not the average of returns', () => {
  const project = (id, received, spent, target = null) => returnRow({ id, name: id }, { ...known([got('2026-01-31', received)], [other('2026-01-01', spent)], plain({ charge: false, target }), '2026-01-31'), isOwn: false, onDashboard: true, columns: {} });
  const rows = [project('Small', 200, 100), project('Large', 9000, 10000, 10), project('New', 0, 0)];
  assert.deepEqual([rows[0].pct, rows[1].pct, returnTotals(rows).pct, returnTotals(rows).below], [100, -10, -8.9, 1]);
  assert.deepEqual([inOrder(rows, 'roi'), inOrder(rows, 'left')].map((list) => list.map((row) => row.name)), [['Small', 'Large', 'New'], ['Small', 'New', 'Large']]);
  const [sheet, about] = returnsSheet(rows, { closed: ['Secret'], failed: ['Lost'], ended: 2, idle: 1 }, { on: '2026-01-31', by: 'Asha' });
  assert.deepEqual([sheet.rows.length, sheet.rows.at(-1).name, sheet.rows.at(-1).pct, sheet.rows[1].standing], [4, 'Total, on all spending', -0.089, 'Not paid back yet']);
  assert.match(about.rows.map((row) => row.value).join('; '), /Lost; .*Secret; 2 closed or inactive projects; 1 with nothing/);
  // Measured on cash flow, one never short of cash has a gain and nothing to measure it on: the total is on spending.
  const flow = (id, receipts, payments) => returnRow({ id, name: id }, { ...known(receipts, payments, plain({ charge: false, against: 'flow' }), '2026-03-31'), isOwn: false, onDashboard: true, columns: {} });
  assert.equal(returnTotals([flow('A', [got('2026-01-01', 5000000)], [other('2026-02-01', 1000000)]), flow('B', [], [other('2026-02-01', 1000000)])]).pct, 150);
});

test('a target is asked to make sense', () => {
  assert.match(rulesProblem(plain({ target: 0 })), /more than 0/);
  assert.equal(rulesProblem(plain({ target: 12.5 })), null);
  assert.match(rulesProblem(plain({ rates: [null] })), /cannot be read/);
  assert.deepEqual([normaliseRoiSettings({ rules: { target: -4 } }).rules.target, normaliseRoiSettings({ rules: { target: 18 } }).rules.target], [null, 18]);
});
