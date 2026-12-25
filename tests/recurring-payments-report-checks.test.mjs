import test from 'node:test';
import assert from 'node:assert/strict';
import { inRange, monthsOfRange, rangeOf, yearsBack } from '../src/components/recurring-payments/reports/period.ts';
import { formatWait, walkWorkflow, workingHoursBetween } from '../src/components/recurring-payments/reports/workflow-visits.ts';
import { failedIn, latestDueRun, missingCycles, stuckPayments, unsentBills } from '../src/components/recurring-payments/reports/automation-checks.ts';
import { addBusinessHours } from '../src/lib/working-hours.ts';

const HOUR = 3_600_000;

test('a period resolves to its first and last day', () => {
  const period = (over) => rangeOf({ year: '2026-27', part: 'year', from: '', to: '', ...over });
  assert.deepEqual(period({}), { from: '2026-04-01', to: '2027-03-31', label: 'FY 2026-27' });
  assert.deepEqual([period({ part: 'q4' }).from, period({ part: 'q4' }).to], ['2027-01-01', '2027-03-31']);
  assert.deepEqual([period({ part: '2027-02' }).from, period({ part: '2027-02' }).to], ['2027-02-01', '2027-02-28']);
  assert.deepEqual(period({ year: 'all' }), { from: '', to: '', label: 'All years' });
  assert.equal(monthsOfRange(period({})).length, 12);
  assert.equal(monthsOfRange({ from: '2026-04-01', to: '' }).length, 0);
  assert.equal(yearsBack('2026-12-25'), '2025-12-25');
  // A record with no date belongs to "all years" and to no period.
  assert.equal(inRange('', { from: '', to: '' }), true);
  assert.equal(inRange('', { from: '2026-04-01', to: '' }), false);
});

const open = { isWorkDay: true, startTime: '09:00', endTime: '18:00' };
const shut = { isWorkDay: false, startTime: '09:00', endTime: '18:00' };
const workingHours = { Monday: open, Tuesday: open, Wednesday: open, Thursday: open, Friday: open, Saturday: shut, Sunday: shut };
const holidays = [{ id: 'h', name: 'Holiday', date: '2026-11-10' }];

test('working hours taken are the hours addBusinessHours allows', () => {
  for (let i = 0; i < 300; i += 1) {
    const from = new Date(2026, 10, 1 + (i % 40), i % 24, (i * 7) % 60);
    const allowed = 1 + (i % 50);
    const deadline = addBusinessHours(from, allowed, workingHours, holidays);
    assert.ok(Math.abs(workingHoursBetween(from.getTime(), deadline.getTime(), workingHours, holidays) - allowed) < 1e-6);
  }
  assert.equal(workingHoursBetween(0, 5 * HOUR, null), 5);
});

const steps = [['1', 'Bill Collection', 24], ['2', 'Verification', 8], ['3', 'Payment Approval', 8], ['4', 'Payment Processing', 8]]
  .map(([id, name, tat]) => ({ id, name, tat, description: '', assignmentType: 'User-based', assignedTo: [], actions: [], uploadRequired: false }));
const clock = { workingHours: null, holidays: [] };
const at = (hours) => new Date(2026, 11, 1, 9 + hours).getTime();
const did = (action, stepId, hours, userId = 'u1') => ({ action, stepId, stepName: `was ${stepId}`, userId, userName: userId, comment: '', timestamp: at(hours) });

test('history reads as visits: holds, part payments and approval levels do not end one', () => {
  const payment = {
    id: 'p', currentStepId: '4', workflowStatus: 'In Progress', workflowStartedAt: at(0),
    workflowHistory: [
      did('Submit Bill', '1', 10), did('Reassigned', '2', 11), did('On Hold', '2', 12), did('Return for Correction', '2', 20), did('Submit Bill', '1', 22),
      did('Verify', '2', 25), did('Approve', '3', 27), did('Approve', '3', 30, 'u2'), did('Record Payment', '4', 31),
    ],
  };
  const walk = walkWorkflow(payment, steps, clock);
  assert.deepEqual(walk.visits.map((visit) => [visit.stepName, visit.outcome, visit.hours, visit.onTime]), [
    ['Bill Collection', 'done', 10, true],
    ['Verification', 'returned', 10, false],
    ['Bill Collection', 'done', 2, true],
    ['Verification', 'done', 3, true],
    ['Payment Approval', 'done', 5, true],
  ]);
  assert.equal(walk.actions.length, 8, 'a reassignment is not work done');
  assert.equal(walk.arrivedAt, at(30), 'a part payment leaves it where it was');
  assert.equal(walk.actions.find((action) => action.userId === 'u2').hours, 3, 'the second level is timed from the first');
  assert.equal(walkWorkflow({ ...payment, currentStepId: '2', reopenedAt: at(50) }, steps, clock).arrivedAt, at(50));
});

test('waits are rounded once', () => {
  assert.equal(formatWait(23.7 * HOUR), '1 d');
  assert.equal(formatWait(28 * HOUR), '1 d 4 h');
  assert.equal(formatWait(20 * 60_000), '20 min');
});

const schedule = { enabled: true, timezone: 'Asia/Kolkata', runTime: '06:00', runDays: [0, 1, 2, 3, 4, 5, 6], retryFailedNotifications: true };
const utc = (day, hour, minute = 0) => new Date(Date.UTC(2026, 11, day, hour, minute));
const master = (over = {}) => ({
  id: 'm1', organizationId: 'default', title: 'Rent', vendorName: 'Sample Estates', category: 'Rent', status: 'Active', amountType: 'Fixed', amount: 1000,
  frequency: 'Monthly', startDate: '2025-04-01', billDateRule: 'End of billing period', dueDateRule: 'Days after bill date', dueDay: 5, gracePeriodDays: 0, generateLeadDays: 7, ...over,
});
const raised = (month) => ({ id: month, masterId: 'm1', cycleKey: `default_m1_${month}` });
const months = ['2026-04', '2026-05', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map(raised);
const lastRun = { id: 'r', startedAt: utc(25, 0, 30).getTime(), result: { failed: 0 } };

test('a run is only missed once its time has passed', () => {
  assert.equal(latestDueRun(schedule, utc(25, 6)), '2026-12-25');
  assert.equal(latestDueRun(schedule, utc(25, 0, 40)), '2026-12-24', '06:10 is still inside the allowance');
  assert.equal(latestDueRun({ ...schedule, enabled: false }, utc(25, 6)), null);
  assert.equal(failedIn({ id: 'x', failureCount: 3, result: { assigneeMissing: 2 } }), 1);
});

test('a missing cycle says why, and whether the next run settles it', () => {
  const find = (masters, payments, run = lastRun, over = {}) => missingCycles(masters, payments, { schedule: { ...schedule, ...over }, lastRun: run, now: utc(25, 6) });
  const gaps = find([master()], months);
  assert.deepEqual(gaps.map((gap) => gap.id), ['m1_2026-06', 'm1_2026-12']);
  assert.match(gaps[0].why, /Too far back/);
  // Raised on the 24th at the earliest: a run on the 23rd could not have done it.
  const early = find([master()], months, { ...lastRun, startedAt: utc(23, 1).getTime() }).find((gap) => gap.id === 'm1_2026-12');
  assert.deepEqual([early.needsAction, early.why], [false, 'The next run will raise it']);
  assert.match(find([master()], [], { ...lastRun, errorDetails: 'Master m1: no rule' })[0].why, /failed on it: no rule/);
  assert.match(find([master({ autoGenerationEnabled: false })], [raised('2026-11')]).at(-1).why, /off for this master/);
  assert.match(find([master()], [raised('2026-11')], lastRun, { enabled: false }).at(-1).why, /switched off/);
  assert.equal(find([master({ status: 'Paused' })], []).length, 0);
  // A new master with an old start date is not "missing" the cycles from before it was entered.
  assert.deepEqual(find([master()], []).map((gap) => gap.id), ['m1_2026-09', 'm1_2026-10', 'm1_2026-11', 'm1_2026-12']);
});

test('payments nobody is asked to work on', () => {
  const payment = (over) => ({ id: 'p', title: 'Rent', status: 'Scheduled', workflowStatus: 'Scheduled', currentStepId: null, dueDate: '2026-12-05', assignees: [], ...over });
  const check = (over, on = {}) => stuckPayments([payment(over)], steps, { ...schedule, ...on })[0];
  assert.equal(check({}).fix, 'owner');
  assert.equal(check({ assignedTo: 'u1' }).needsAction, false);
  assert.match(check({ assignedTo: 'u1' }, { enabled: false }).why, /switched off/);
  assert.match(check({ dueDate: '' }).why, /no due date/);
  assert.equal(check({ status: 'Draft' }), undefined);
  assert.equal(check({ status: 'Cancelled' }), undefined);
  assert.equal(check({ status: 'Awaiting Bill', workflowStatus: 'In Progress', currentStepId: '1', assignees: ['u1'] }), undefined);
  assert.equal(check({ status: 'Awaiting Bill', workflowStatus: 'In Progress', currentStepId: '1' }).fix, 'step');
  const approved = { status: 'Approved', workflowStatus: 'Completed' };
  assert.equal(check(approved), undefined, 'past its bill: not for anybody here to work');
  assert.equal(check({ status: 'Payment Processing', workflowStatus: 'In Progress', currentStepId: '9', assignees: ['u1'] }), undefined);
});

test('approved bills that have not gone to Expenses, and why', () => {
  const bill = (over) => ({ id: 'p', title: 'Rent', status: 'Approved', workflowStatus: 'Completed', currentStepId: null, dueDate: '2026-12-05', billAmount: 100, ...over });
  const check = (over, autoSend = true) => unsentBills([bill(over)], steps, autoSend)[0];
  assert.equal(check({}).needsAction, false, 'goes by itself');
  assert.equal(check({}, false).needsAction, true);
  const held = check({ expense: { state: 'to-send', open: false, problem: 'Not known: department.' } });
  assert.deepEqual([held.needsAction, held.why], [true, 'Not known: department']);
  const cancelled = check({ status: 'Payment Failed', expense: { state: 'cancelled', open: true, requestNo: 'S/1', stage: 'cancelled', problem: 'Daily Requisition cancelled or rejected it.' } });
  assert.deepEqual([cancelled.needsAction, cancelled.fixLabel], [true, 'Send again']);
  assert.equal(check({ status: 'Payment Processing', workflowStatus: 'In Progress', currentStepId: '9' }).needsAction, true, 'left at a step that is gone: a person decides');
  assert.equal(check({ status: 'Payment Processing', expense: { state: 'sent', open: true, requestNo: 'S/1', stage: 'pending' } }), undefined);
  assert.equal(check({ status: 'Awaiting Bill', workflowStatus: 'In Progress', currentStepId: '1' }), undefined);
});
