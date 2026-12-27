import test from 'node:test';
import assert from 'node:assert/strict';
import { dayKey } from '../src/lib/insurance.ts';
import {
  applyBy, appliedInTime, duplicateLicence, expiriesByMonth, isLicenceInForce, leadDays, licenceFigures, licencesByType, licenceState, licenceTypeRules,
  nextValidity, STANDARD_LICENCE_TYPES, validityEnd, workersOver,
} from '../src/lib/insurance-licences.ts';
import { DEFAULT_REMINDER_SETTINGS, dueReminders, parseReminderDays, reminderMilestone, reminderSettings } from '../src/lib/insurance-reminders.ts';

const at = (day) => new Date(`${day}T10:00:00`);
const NOW = at('2026-12-27');
const licence = (over = {}) => ({ id: 'W', licence_type: 'Labour Licence', licence_no: 'CLRA/7', scope_name: 'Site Sample', status: 'Active', valid_until: at('2027-06-30'), renew_before_days: 60, ...over });

test('standing: active, then due inside its own window, then expired the day after', () => {
  assert.equal(licenceState(licence(), NOW), 'active');
  assert.equal(licenceState(licence({ valid_until: at('2027-02-25') }), NOW), 'renewal-due', '60 days left');
  assert.equal(licenceState(licence({ valid_until: at('2027-02-26') }), NOW), 'active', '61 days left');
  assert.equal(licenceState(licence({ valid_until: at('2027-02-26'), renew_before_days: 90 }), NOW), 'renewal-due');
  assert.equal(licenceState(licence({ valid_until: NOW }), NOW), 'renewal-due', 'valid through its last day');
  assert.equal(licenceState(licence({ valid_until: at('2026-12-26') }), NOW), 'expired');
  assert.equal(licenceState(licence({ no_expiry: true, valid_until: at('2020-01-01') }), NOW), 'no-expiry');
  for (const [status, state] of [['Surrendered', 'surrendered'], ['Not Required', 'not-required'], ['Closed', 'closed']]) {
    assert.equal(licenceState(licence({ status, valid_until: at('2020-01-01') }), NOW), state);
  }
});

test('a renewal applied for in time holds past the old date; one applied for late does not', () => {
  const inTime = licence({ valid_until: at('2026-12-20'), application: { applied_on: at('2026-12-20') } });
  const late = licence({ valid_until: at('2026-12-20'), application: { applied_on: at('2026-12-21') } });
  assert.ok(appliedInTime(inTime));
  assert.equal(licenceState(inTime, NOW), 'applied');
  assert.ok(isLicenceInForce('applied'));
  assert.equal(appliedInTime(late), false);
  assert.equal(licenceState(late, NOW), 'expired');
});

test('an application answered by a later period does not hide the next renewal', () => {
  const renewed = licence({ valid_from: at('2026-01-01'), valid_until: at('2026-12-20'), application: { applied_on: at('2025-11-30') } });
  assert.equal(appliedInTime(renewed), false);
  assert.equal(licenceState(renewed, NOW), 'expired');
  assert.equal(licenceState({ ...renewed, application: { applied_on: at('2026-12-01') } }, NOW), 'applied');
});

test('apply-by date and lead days, with a default when none is recorded', () => {
  assert.equal(dayKey(applyBy(licence())), '2027-05-01');
  assert.equal(leadDays({ renew_before_days: 0 }), 0);
  assert.equal(leadDays({ renew_before_days: null }), 60);
  assert.equal(applyBy(licence({ no_expiry: true })), null);
});

test('the next period starts the day after and ends the day before its anniversary', () => {
  const next = nextValidity(at('2027-03-31'), 12, NOW);
  assert.deepEqual([dayKey(next.from), dayKey(next.until)], ['2027-04-01', '2028-03-31']);
  assert.equal(dayKey(nextValidity(null, 12, NOW).from), '2026-12-27');
  assert.equal(dayKey(validityEnd(at('2026-04-01'), 60)), '2031-03-31');
});

test('workers beyond the licensed strength', () => {
  assert.equal(workersOver({ workers_permitted: 100, workers_deployed: 120 }), 20);
  assert.equal(workersOver({ workers_permitted: 100, workers_deployed: 100 }), 0);
  assert.equal(workersOver({ workers_permitted: null, workers_deployed: 40 }), 0);
});

test('the same number twice for one type, however it is typed', () => {
  const list = [licence({ licence_no: 'CLRA / 07-1' }), licence({ id: 'B', licence_type: 'Fire NOC', licence_no: 'N1' })];
  assert.equal(duplicateLicence(list, 'clra071', 'Labour Licence')?.id, 'W');
  assert.equal(duplicateLicence(list, 'clra071', 'Labour Licence', 'W'), null);
  assert.equal(duplicateLicence(list, 'N1', 'Labour Licence'), null, 'another type');
});

test('dashboard figures, months and types', () => {
  const rows = [
    licence({ workers_permitted: 100, workers_deployed: 130, security_deposit: 5000, deposit_status: 'Paid' }),
    licence({ id: 'x', valid_until: at('2027-01-10'), workers_permitted: 50, workers_deployed: 10 }),
    licence({ id: 'y', valid_until: at('2026-11-30'), workers_permitted: 70, workers_deployed: 70 }),
    licence({ id: 'z', status: 'Surrendered', security_deposit: 2000, deposit_status: 'Refund Applied' }),
    licence({ id: 'q', licence_type: 'EPF Registration', no_expiry: true, valid_until: null }),
  ];
  const f = licenceFigures(rows, NOW);
  assert.deepEqual([f.total, f.inForce, f.active, f.due, f.applied, f.expired], [5, 3, 2, 1, 0, 1]);
  assert.deepEqual([f.overStrength, f.workersPermitted, f.workersDeployed, f.depositsHeld], [1, 150, 140, 7000]);
  const months = expiriesByMonth(rows, 12, NOW);
  assert.equal(months.length, 12);
  assert.deepEqual(months.filter((m) => m.count).map((m) => [m.key, m.count]), [['2027-01', 1], ['2027-06', 1]]);
  assert.deepEqual(licencesByType(rows, NOW).map((r) => [r.name, r.good, r.due, r.expired]), [['Labour Licence', 1, 1, 1], ['EPF Registration', 1, 0, 0]]);
});

test('a type saved by hand gets every rule, within limits', () => {
  assert.deepEqual(licenceTypeRules({ name: ' Fire NOC ', validity_months: '', lead_days: -4 }), { name: 'Fire NOC', authority: '', validity_months: 12, lead_days: 60, no_expiry: false, tracks_workers: false, tracks_deposit: false });
  assert.equal(licenceTypeRules({ name: 'x', lead_days: 0 }).lead_days, 0);
  assert.equal(licenceTypeRules({ name: 'x', lead_days: 9999 }).lead_days, 365);
  assert.equal(new Set(STANDARD_LICENCE_TYPES.map((t) => t.name)).size, STANDARD_LICENCE_TYPES.length);
});

// ── reminders ──

const settings = reminderSettings({ books: { personal: { userIds: ['u1'] }, project: { userIds: ['u2'] }, licence: { userIds: ['u3'], days: [30, 90, 60] } } });
const none = { personal: [], project: [], licences: [] };

test('reminder days as typed', () => {
  assert.deepEqual(parseReminderDays('7, 30 60;30'), [60, 30, 7]);
  assert.deepEqual(parseReminderDays(''), []);
  assert.equal(parseReminderDays('30, soon'), null);
  assert.equal(parseReminderDays('-3'), null);
});

test('settings fall back a field at a time', () => {
  assert.deepEqual(reminderSettings(undefined), DEFAULT_REMINDER_SETTINGS);
  assert.deepEqual(settings.books.licence, { on: true, days: [90, 60, 30], userIds: ['u3'] });
  assert.equal(reminderSettings({ overdueEvery: 0 }).overdueEvery, 0);
  assert.equal(reminderSettings({ overdueEvery: 'x' }).overdueEvery, 7);
});

test('a milestone is reached once, and a missed day is caught up', () => {
  assert.equal(reminderMilestone(31, [30, 7], 7), null);
  assert.equal(reminderMilestone(30, [30, 7], 7), 'd30');
  assert.equal(reminderMilestone(28, [30, 7], 7), 'd30');
  assert.equal(reminderMilestone(7, [30, 7], 7), 'd7');
  assert.equal(reminderMilestone(-1, [30, 7], 7), 'over0');
  assert.equal(reminderMilestone(-7, [30, 7], 7), 'over0');
  assert.equal(reminderMilestone(-8, [30, 7], 7), 'over1');
  assert.equal(reminderMilestone(-8, [30, 7], 0), null);
  assert.equal(reminderMilestone(-91, [30, 7], 7), null);
});

test('who is told what, and the page each reminder opens', () => {
  const found = dueReminders({
    personal: [{ id: 'h', insured_person: 'Asha Sample', policy_no: 'H1', insurance_company: 'Star', policy_category: 'Health', cover_type: 'renewal', due_date: at('2026-12-28'), premium: 900 }],
    project: [{ id: 'f', assetName: 'Godown Sample', policy_no: 'F1', insurance_company: 'NIA', policy_category: 'Fire', status: 'Active', insured_until: at('2026-12-24'), premium: 50 }],
    licences: [licence({ valid_until: at('2027-01-20') })],
  }, settings, NOW);
  assert.deepEqual(found.map((r) => [r.title, r.severity, r.link, r.userIds, r.key]), [
    ['Health of Asha Sample expires tomorrow', 'WARNING', '/insurance/personal/h', ['u1'], 'insurance_personal_h_2026-12-28_d1'],
    ['Fire of Godown Sample expired 3 days ago', 'CRITICAL', '/insurance/project/policy/f', ['u2'], 'insurance_project_f_2026-12-24_over0'],
    ['Labour Licence for Site Sample expires in 24 days', 'INFO', '/insurance/licences/W', ['u3'], 'insurance_licence_W_2027-01-20_d30'],
  ]);
});

test('no reminder for a licence already applied for, a closed policy, a book switched off or nobody to tell', () => {
  assert.deepEqual(dueReminders({ ...none, licences: [licence({ valid_until: at('2027-01-20'), application: { applied_on: NOW } }), licence({ valid_until: at('2027-01-20'), status: 'Closed' })] }, settings, NOW), []);
  const one = { ...none, licences: [licence({ valid_until: at('2027-01-20') })] };
  assert.equal(dueReminders(one, settings, NOW).length, 1);
  assert.deepEqual(dueReminders(one, { ...settings, enabled: false }, NOW), []);
  assert.deepEqual(dueReminders(one, { ...settings, books: { ...settings.books, licence: { ...settings.books.licence, on: false } } }, NOW), []);
  assert.deepEqual(dueReminders(one, DEFAULT_REMINDER_SETTINGS, NOW), []);
});
