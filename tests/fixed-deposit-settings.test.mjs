// What the Fixed Deposit module can be set to do, and that settings saved by the older page keep their meaning.

import './helpers/browser-firestore.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

const { DEFAULT_FD_SETTINGS, assignmentFindings, fdApprovalPlan, fdChangeRule, needsApproval, normaliseFDSettings } = await import('../src/lib/fixed-deposit-config.ts');
const { FD_FORMS, FD_LISTS, fdColumnRules, fdFieldRule, missingFDFields } = await import('../src/lib/fixed-deposit-fields.ts');
const { addTenure, daysUntil, fdFigures, fdHeldBack, fdStatusLabel, sameBank, toDateInput } = await import('../src/lib/fixed-deposit.ts');

const day = (offset) => { const date = new Date(); date.setHours(12, 0, 0, 0); date.setDate(date.getDate() + offset); return date; };
const fd = (changes = {}) => ({
  id: 'f1', fdNumber: 'FD-1', bankId: 'a1', bankName: 'Sample Bank', principalAmount: 1000, eligibleMarginPercentage: 100, eligibleValue: 1000,
  bgUtilizedAmount: 0, lcUtilizedAmount: 0, reservedAmount: 0, availableAmount: 1000, maturityDate: day(300), status: 'ACTIVE', approvalStatus: 'APPROVED', createdAt: day(-5), ...changes,
});
const SHIPPED = [
  { id: 'finance-manager', minimumAmount: 0, maximumAmount: 1_000_000, approverRole: 'Finance Manager' },
  { id: 'director-finance', minimumAmount: 1_000_000.01, maximumAmount: 5_000_000, approverRole: 'Director Finance' },
  { id: 'managing-director', minimumAmount: 5_000_000.01, maximumAmount: null, approverRole: 'Managing Director' },
];

test('nothing stored, or nonsense, reads as the standard settings', () => {
  assert.deepEqual(normaliseFDSettings(undefined), DEFAULT_FD_SETTINGS);
  assert.deepEqual(normaliseFDSettings({ approvalStages: 'x', checks: 3, reminders: [], data: null, fields: 'no' }), DEFAULT_FD_SETTINGS);
});

test('what is saved reads back the same', () => {
  const own = { ...DEFAULT_FD_SETTINGS, approvalRequired: false, checks: { otherBank: 'off', maturesEarly: 'warn', marginDiffers: 'off' }, documents: { activate: [], renewal: ['RENEWAL_ADVICE'], closure: [] } };
  assert.deepEqual(normaliseFDSettings(JSON.parse(JSON.stringify(own))), own);
});

test('the matrix the old page shipped with names nobody; one somebody changed keeps its roles', () => {
  const untouched = normaliseFDSettings({ approvalRules: SHIPPED });
  assert.deepEqual(untouched.approvalStages.map((stage) => stage.approvers.roles), [[], [], []]);
  const changed = normaliseFDSettings({ approvalRules: [{ ...SHIPPED[0], approverRole: 'Accounts Head' }, SHIPPED[1], SHIPPED[2]] });
  assert.deepEqual(changed.approvalStages.map((stage) => stage.approvers.roles), [['Accounts Head'], ['Director Finance'], ['Managing Director']]);
  assert.deepEqual(changed.approvalStages.map((stage) => [stage.aboveAmount, stage.uptoAmount]), [[0, 1_000_000], [1_000_000, 5_000_000], [5_000_000, null]]);
});

test('the old single switches keep their meaning', () => {
  const old = normaliseFDSettings({ requireAssignmentApproval: false, requireFdReceipt: false, allowCrossBankAssignment: true, maturityAlertDays: [7, 30, 60, 90], minimumMaturityBufferDays: 10 });
  assert.equal(old.approvalFor.ASSIGNMENT, false);
  assert.equal(old.approvalFor.FD, true);
  assert.deepEqual(old.documents.activate, []);
  assert.equal(old.checks.otherBank, 'off');
  assert.equal(old.minimumMaturityBufferDays, 10);
  assert.deepEqual(old.reminders.days, [90, 60, 30, 15, 7, 0], 'the days nobody chose are the ones the job always used');
  assert.deepEqual(normaliseFDSettings({ maturityAlertDays: [5, 45] }).reminders.days, [45, 5]);
});

test('approval: the master switch, the switch of each action, and the stages an amount falls in', () => {
  const on = DEFAULT_FD_SETTINGS;
  assert.equal(needsApproval(on, 'CLOSURE'), true);
  assert.equal(needsApproval({ ...on, approvalRequired: false }, 'CLOSURE'), false);
  assert.equal(needsApproval({ ...on, approvalFor: { ...on.approvalFor, CLOSURE: false } }, 'CLOSURE'), false);
  const names = (amount, exception) => fdApprovalPlan(on, amount, exception).map((stage) => stage.name);
  assert.deepEqual(names(1_000_000), ['Finance Manager approval']);
  assert.deepEqual(names(1_000_000.5), ['Director Finance approval']);
  const strict = { ...on, approvalStages: on.approvalStages.map((stage, index) => ({ ...stage, alsoForExceptions: index === 1 })) };
  assert.deepEqual(fdApprovalPlan(strict, 500, true).map((stage) => stage.name), ['Finance Manager approval', 'Director Finance approval']);
  assert.deepEqual(fdApprovalPlan({ ...on, approvalStages: [{ ...on.approvalStages[1] }] }, 5).map((stage) => stage.name), ['Approval'], 'an amount no stage covers still needs a yes');
});

test('checks on an assignment: bank by name, maturity with its margin of days, and the margin needed', () => {
  const target = { instrumentType: 'BG', bankId: 'a2', bankName: ' sample bank', until: toDateInput(day(290)), required: 1000 };
  const found = (settings, changes = {}, amount = 1000, more = {}) => assignmentFindings({ ...DEFAULT_FD_SETTINGS, ...settings }, { ...target, ...more }, [{ fd: fd(changes), amount }]).map((entry) => `${entry.check}:${entry.level}`);
  assert.deepEqual(found({}), [], 'another account at the same bank is the same bank');
  assert.deepEqual(found({}, { bankName: 'Other Bank' }), ['otherBank:stop']);
  assert.deepEqual(found({ minimumMaturityBufferDays: 15 }), ['maturesEarly:stop']);
  assert.deepEqual(found({}, { maturityDate: day(290) }), [], 'maturing on the last day is enough');
  assert.deepEqual(found({}, {}, 400), ['marginDiffers:stop']);
  assert.deepEqual(found({}, {}, 400, { alreadyHeld: 600 }), [], 'what is held already counts');
  assert.deepEqual(found({}, {}, 400, { required: 0 }), []);
  assert.deepEqual(found({ checks: { otherBank: 'off', maturesEarly: 'off', marginDiffers: 'warn' } }, { bankName: 'Other' }, 400), ['marginDiffers:warn']);
});

test('nothing is available on an FD that is not in force, and each says why', () => {
  assert.equal(fdFigures(fd()).available, 1000);
  assert.equal(fdHeldBack(fd()), null);
  const cases = [
    [{ status: 'DRAFT', approvalStatus: 'DRAFT' }, 'Draft, not submitted'], [{ status: 'DRAFT', approvalStatus: 'RETURNED' }, 'Sent back, not submitted again'],
    [{ status: 'PENDING_APPROVAL', approvalStatus: 'PENDING' }, 'Waiting for approval'], [{ status: 'ON_HOLD' }, 'On hold'], [{ status: 'RENEWAL_PENDING' }, 'Being renewed'],
    [{ status: 'CLOSURE_PENDING' }, 'Being closed'], [{ maturityDate: day(-1) }, 'Matured'], [{ status: 'CLOSED' }, 'Closed'], [{ bgUtilizedAmount: 600, reservedAmount: 400 }, 'Fully used'],
  ];
  for (const [changes, why] of cases) {
    assert.equal(fdHeldBack(fd(changes)), why);
    assert.equal(fdFigures(fd(changes)).available, 0, why);
  }
  assert.equal(fdFigures(fd({ eligibleValue: 0, eligibleMarginPercentage: 0 })).available, 0, 'an FD of which nothing may be used gives nothing');
});

test('what may be changed', () => {
  const rule = (changes, history = false, data = {}) => { const { edit, remove } = fdChangeRule({ ...DEFAULT_FD_SETTINGS.data, ...data }, fd(changes), history, toDateInput(new Date())); return [edit, remove]; };
  assert.deepEqual(rule({ approvalStatus: 'DRAFT', status: 'DRAFT' }), ['all', true]);
  assert.deepEqual(rule({ approvalStatus: 'PENDING', status: 'PENDING_APPROVAL' }), ['all', false], 'it goes back to a draft when it is changed');
  assert.deepEqual(rule({}), ['details', true], 'its amounts were approved');
  assert.deepEqual(rule({ approvalNeeded: false }), ['all', true]);
  assert.deepEqual(rule({}, false, { allowEditAmounts: true }), ['all', true]);
  assert.deepEqual(rule({ approvalNeeded: false }, true), ['details', false]);
  assert.deepEqual(rule({}, false, { changeWithinDays: 2 }), [null, false]);
  assert.deepEqual(rule({ status: 'CLOSED' }), [null, false]);
});

test('days are days here, whatever the hour, and tenures end on a real day', () => {
  assert.equal(toDateInput(new Date(2026, 11, 30, 0, 5)), '2026-12-30');
  assert.equal(addTenure('2026-08-31', 6), '2027-02-28');
  assert.equal(addTenure('2026-12-30', 0, 45), '2027-02-13');
  const kept = day(3); const before = kept.getTime();
  assert.equal(daysUntil(kept), 3);
  assert.equal(kept.getTime(), before, 'the date asked about is left as it was');
  assert.equal(sameBank({ bankName: '' }, { bankName: '' }), false);
  assert.equal(fdStatusLabel('BG_MARGIN'), 'BG Margin');
  assert.equal(fdStatusLabel('FD_RECEIPT'), 'FD Receipt');
});

test('Field Control: locked fields stay, hidden ones are not asked for, columns keep their order', () => {
  const own = { deposit: { fdNumber: { visible: false }, interestRate: { visible: false }, pan: { required: true, label: 'PAN of holder' } } };
  assert.equal(fdFieldRule(own, 'deposit', 'fdNumber').visible, true);
  assert.deepEqual(missingFDFields(own, 'deposit', { fdType: 'x', bankId: 'x', fdNumber: '1', holderName: 'h', purpose: 'p', principalAmount: 5, valueDate: 'd', maturityDate: 'd', eligibleMarginPercentage: 100 }), ['PAN of holder']);
  for (const { fields } of Object.values(FD_FORMS)) assert.equal(new Set(fields.map((entry) => entry.key)).size, fields.length);
  for (const list of Object.keys(FD_LISTS)) assert.ok(fdColumnRules({}, list).some((column) => column.visible));
});
