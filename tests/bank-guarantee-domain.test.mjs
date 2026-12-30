// The Bank Guarantee module's rules without a database: settings of any age, stages, fields, dates
// and reminders.

import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const SRC = path.resolve(fileURLToPath(new URL('../src', import.meta.url)));
registerHooks({
  resolve(specifier, context, next) {
    const file = specifier.startsWith('@/') ? path.join(SRC, `${specifier.slice(2)}.ts`) : '';
    return file && existsSync(file) ? { url: pathToFileURL(file).href, shortCircuit: true } : next(specifier, context);
  },
});
const { amendmentStep, approvalPlan, bgChangeRule, dateWindowProblem, normaliseBGSettings, stagesProblem } = await import('../src/lib/bank-guarantee-config.ts');
const { BG_FORMS, BG_LISTS, bgColumnRules, bgFieldRule, missingBGFields, trimBGColumns, trimBGFields } = await import('../src/lib/bank-guarantee-fields.ts');
const { dueBGReminders } = await import('../src/lib/bank-guarantee-reminders.ts');
const { addBgDays, bgAmendmentChange, bgBaseAmount, bgLabel, custodyAfter, daysToBgDate, formatBgCurrency, liveBgStatus } = await import('../src/lib/bank-guarantee.ts');

const at = (offset, hour = 12) => { const date = new Date(); date.setDate(date.getDate() + offset); date.setHours(hour, 0, 0, 0); return date; };

test('settings: nothing stored is the standard, and unreadable values fall back', () => {
  const standard = normaliseBGSettings(undefined);
  assert.equal(standard.approvalRequired, true);
  assert.deepEqual(standard.approvalStages.map((s) => s.name), ['Project verification', 'Commercial verification', 'Finance verification', 'Director Finance approval', 'Director approval', 'Managing Director approval']);
  const odd = normaliseBGSettings({ expiryAlertDays: ['7', 'x', 30, 7, -1], purposes: [], reservationExpiryDays: 'soon', referencePrefix: ' ', baseCurrency: 'inr', approvalStages: [{ name: ' ' }], fields: 'none' });
  assert.deepEqual(odd.expiryAlertDays, [30, 7]);
  assert.equal(odd.purposes.length > 5, true);
  assert.deepEqual([odd.reservationExpiryDays, odd.referencePrefix, odd.baseCurrency, odd.approvalStages[0].name], [30, 'BG', 'INR', 'Stage 1']);
  assert.deepEqual(odd.fields, {});
});

test('settings: amounts and rules written the older way keep their meaning', () => {
  const settings = normaliseBGSettings({
    approvalThresholds: [{ amount: 500, role: 'Finance Manager' }, { amount: 2000, role: 'Director' }, { amount: 9000, role: 'Chairman' }],
    escalationRules: [{ condition: 'Cancellation pending', afterDays: 4, recipientRole: 'Finance Manager', escalationRole: 'Director' }, { condition: 'Margin release pending', afterDays: 3 }],
  });
  const plan = (baseAmount, extra = {}) => approvalPlan(settings, { baseAmount, currency: 'INR', marginType: 'FD', ...extra }).map((s) => s.name);
  const usual = ['Project verification', 'Commercial verification', 'Finance verification'];
  assert.deepEqual(plan(500), usual);
  assert.deepEqual(plan(501), [...usual, 'Director approval']);
  assert.deepEqual(plan(2001), [...usual, 'Chairman approval']);
  assert.deepEqual(plan(50_000), [...usual, 'Chairman approval'], 'the last amount has no upper end');
  assert.deepEqual(plan(100, { marginType: 'NONE' }), [...usual, 'Director approval'], 'no margin is an exception');
  assert.deepEqual(plan(100, { currency: 'USD' }), [...usual, 'Director approval']);
  assert.deepEqual(settings.reminders.escalations, [{ waiting: 'CANCELLATION', afterDays: 4, tell: { userIds: [], roles: ['Director'] } }]);
});

test('settings read back as they were saved', () => {
  const once = normaliseBGSettings({ approvalThresholds: [{ amount: 1, role: 'Director' }], holders: ['Bank', 'Site'] }, 'org');
  assert.deepEqual(normaliseBGSettings(JSON.parse(JSON.stringify(once)), 'org'), once);
  assert.equal(stagesProblem([]), 'Add at least one stage, or turn approval off.');
  assert.equal(stagesProblem([{ ...once.approvalStages[0], aboveAmount: 10, uptoAmount: 5 }]), "A stage's upper amount must be more than its lower one.");
});

test('fields: locked ones cannot be hidden, the rest can be hidden, required and renamed', () => {
  const own = { request: { projectId: { visible: false, required: false, label: 'Site' }, remarks: { required: true }, description: { visible: false, required: true } } };
  assert.deepEqual(bgFieldRule(own, 'request', 'projectId'), { visible: true, required: true, label: 'Site' });
  assert.deepEqual(bgFieldRule(own, 'request', 'description'), { visible: false, required: false, label: 'Description' });
  const missing = missingBGFields(own, 'request', { projectId: 'p', beneficiaryId: 'b', purpose: 'X', requestedAmount: 0, proposedStartDate: 'd', proposedExpiryDate: 'd', proposedClaimExpiryDate: 'd', preferredBankId: 'b' });
  assert.deepEqual(missing, ['Requested amount', 'Remarks']);
  assert.deepEqual(trimBGFields({ request: { remarks: { visible: true, required: false, label: 'Remarks' }, projectId: { visible: false, label: 'Site' }, gone: { visible: false } } }), { request: { projectId: { label: 'Site' } } });
  for (const [form, { fields }] of Object.entries(BG_FORMS)) assert.equal(new Set(fields.map((f) => f.key)).size, fields.length, `${form} lists a field twice`);
});

test('dates count whole days, and a live BG reads as its dates say', () => {
  assert.deepEqual([daysToBgDate(at(0, 0)), daysToBgDate(at(0, 23)), daysToBgDate(at(-1)), daysToBgDate(at(1, 1))], [0, 0, -1, 1]);
  assert.equal(addBgDays('', 90), '');
  assert.equal(addBgDays('2026-12-30', 3), '2027-01-02');
  const bg = (expiry, claim, status = 'ACTIVE') => ({ status, currentExpiryDate: at(expiry), currentClaimExpiryDate: at(claim) });
  assert.deepEqual([bg(60, 90), bg(20, 90), bg(-1, 20), bg(-50, -1), bg(-50, -1, 'CLOSED'), bg(20, 30, 'INVOCATION_NOTICE_RECEIVED')].map((row) => liveBgStatus(row, 30)),
    ['ACTIVE', 'EXTENSION_DUE', 'CLAIM_PERIOD_ACTIVE', 'EXPIRED', 'CLOSED', 'INVOCATION_NOTICE_RECEIVED']);
});

test('money: foreign amounts are turned into the base currency, and an odd code does not break the page', () => {
  assert.equal(bgBaseAmount({ currentAmount: 1000, exchangeRate: 84.5 }), 84500);
  assert.equal(bgBaseAmount({ currentAmount: 1000 }), 1000);
  assert.match(formatBgCurrency(1200, 'RUPEE'), /RUPEE 1,200/);
});

test('custody and amendments read what they are given', () => {
  assert.deepEqual(custodyAfter('SUBMITTED_TO_BANK'), {}, 'does not undo the return');
  assert.deepEqual(custodyAfter('RETURNED_BY_BENEFICIARY'), { originalReturned: true });
  assert.deepEqual(bgAmendmentChange('AMOUNT_INCREASE', '₹ 12,50,000'), { kind: 'amount', amount: 1250000 });
  assert.deepEqual(bgAmendmentChange('VALIDITY_EXTENSION', '5/3/2027'), { kind: 'expiry', date: '2027-03-05' });
  assert.deepEqual(bgAmendmentChange('CLAIM_PERIOD_CHANGE', '31-02-2027'), { problem: 'Enter the new date as DD-MM-YYYY.' });
  assert.deepEqual(bgAmendmentChange('WORDING_CHANGE', 'Clause 4'), { kind: 'none' });
});

test('reminders: the step reached, once each, and nobody for closed ones', () => {
  const tell = { userIds: ['u1'], roles: [] };
  const settings = normaliseBGSettings({ expiryAlertDays: [30, 7], claimAlertDays: [15], reminders: { enabled: true, tell, escalations: [{ waiting: 'APPROVAL', afterDays: 2, tell: { userIds: [], roles: ['Director'] } }] } });
  const bg = (id, expiry, claimExpiry, status = 'ACTIVE') => ({ id, number: id.toUpperCase(), beneficiary: 'Riverside', project: 'Line', status, expiry, claimExpiry });
  const guarantees = [bg('a', '2027-01-24', '2027-04-24'), bg('b', '2027-03-30', '2027-06-30'), bg('c', '2026-12-20', '2027-01-05'), bg('d', '2026-01-01', '2026-02-01'), bg('e', '2026-12-31', '2027-01-31', 'CLOSED'), bg('f', '2026-12-31', '2027-01-31')];
  const waiting = [
    { id: 'r1', kind: 'APPROVAL', label: 'BG/1', since: '2026-12-27', link: '/x', waitingOn: { userIds: ['u9'], roles: [] } },
    { id: 'r2', kind: 'APPROVAL', label: 'BG/2', since: '2026-12-29', link: '/y' },
    { id: 'x1', kind: 'EXTENSION', label: 'BG/3', since: '2026-01-01', link: '/z' },
  ];
  const due = dueBGReminders({ guarantees, waiting }, settings, '2026-12-30');
  assert.deepEqual(due.map((r) => [r.key, r.title, r.severity]), [
    ['bg_a_expiry30_2027-01-24', 'BG A expires in 25 days', 'WARNING'],
    ['bg_c_claim15_2027-01-05', 'Claim period of BG C ends in 6 days', 'CRITICAL'],
    ['bg_d_over_2026-02-01', 'BG D is past its claim period and not closed', 'WARNING'],
    ['bg_f_expiry7_2026-12-31', 'BG F expires tomorrow', 'CRITICAL'],
    ['bg_wait_r1_2026-12-27_2', 'BG/1 has waited 3 days', 'WARNING'],
  ]);
  assert.deepEqual(due.at(-1).tell, { userIds: ['u9'], roles: ['Director'] });
  assert.deepEqual(dueBGReminders({ guarantees, waiting }, { ...settings, reminders: { ...settings.reminders, enabled: false } }, '2026-12-30'), []);
});

test('names read as words, and short forms as letters', () => {
  assert.deepEqual(['COMBINED_BG_LC', 'EXTENSION_DUE', 'EMD', ''].map(bgLabel), ['Combined BG LC', 'Extension Due', 'EMD', '']);
});

test("an amendment passes approval only by somebody who approves extensions, and not its own maker", () => {
  const settings = normaliseBGSettings({ extensionApprovers: { userIds: ["boss"], roles: [] } });
  const maker = { userId: "maker", userName: "M" }, boss = { userId: "boss", userName: "B" };
  const row = { status: "PENDING_APPROVAL", createdBy: "maker" };
  assert.deepEqual(amendmentStep(settings, maker, true, null, "PENDING_APPROVAL", false), {});
  assert.match(amendmentStep(settings, maker, true, null, "COMPLETED", false).problem, /approved first/);
  assert.match(amendmentStep(settings, boss, false, row, "APPROVED", false).problem, /approved first/, "named, but without the right");
  assert.deepEqual(amendmentStep(settings, boss, true, row, "APPROVED", false), { approvedBy: "boss", approvedByName: "B" });
  assert.match(amendmentStep(settings, boss, true, { ...row, createdBy: "boss" }, "APPROVED", false).problem, /your own/);
  const approved = { ...row, status: "APPROVED", approvedBy: "boss" };
  assert.deepEqual(amendmentStep(settings, maker, false, approved, "COMPLETED", false), {}, "once approved, anyone may finish it");
  assert.match(amendmentStep(settings, maker, false, approved, "COMPLETED", true).problem, /approved first/, "but not with another amount");
  assert.deepEqual(amendmentStep({ ...settings, approvalRequired: false }, maker, false, null, "COMPLETED", false), {});
});

test("each approval stage is reminded of on its own", () => {
  const settings = normaliseBGSettings({ reminders: { enabled: true, escalations: [{ waiting: "APPROVAL", afterDays: 2, tell: { userIds: ["u"], roles: [] } }] } });
  const at = (step) => dueBGReminders({ guarantees: [], waiting: [{ id: "r", kind: "APPROVAL", label: "BG/1", since: "2026-12-20", step, link: "/" }] }, settings, "2026-12-30")[0].key;
  assert.notEqual(at("stage1"), at("stage2"));
});

test("register columns: the standard until changed, the order kept, and a new column in its usual place", () => {
  const keys = (rows) => rows.filter((row) => row.visible).map((row) => row.key);
  const standard = bgColumnRules({}, "guarantees");
  assert.deepEqual(keys(standard), ["number", "bank", "beneficiary", "project", "purpose", "amount", "expiry", "days", "claim", "status"]);
  assert.equal(trimBGColumns("guarantees", standard), undefined, "nothing is stored for the standard");
  const saved = { guarantees: [{ key: "amount", visible: true, label: "Value" }, { key: "number", visible: false }, { key: "gone", visible: true }, { key: "bank", visible: false }, { key: "bank", visible: true }] };
  const rows = bgColumnRules(saved, "guarantees");
  assert.deepEqual(rows.slice(0, 2).map((row) => [row.key, row.label, row.visible]), [["amount", "Value", true], ["margin", "Margin held", false]]);
  assert.equal(rows.find((row) => row.key === "number").visible, true, "a locked column cannot be hidden");
  assert.equal(rows.find((row) => row.key === "bank").visible, false);
  assert.deepEqual(rows.map((row) => row.key).sort(), BG_LISTS.guarantees.columns.map((row) => row.key).sort(), "each column once");
  assert.deepEqual(bgColumnRules({ guarantees: trimBGColumns("guarantees", rows) }, "guarantees"), rows, "read back as saved");
});

test("the date window counts whole days either way", () => {
  const data = (window) => normaliseBGSettings({ data: { dateWindow: { enabled: true, ...window } } }).data;
  const at = (date, window) => dateWindowProblem(data(window), "Issue date", date, "2026-12-30");
  assert.equal(at("2026-12-25", { backDays: 5 }), null);
  assert.equal(at("2026-12-24", { backDays: 5 }), "Issue date cannot be more than 5 days ago.");
  assert.equal(at("2026-12-31", { backDays: 5, aheadDays: 0 }), "Issue date cannot be after today.");
  assert.equal(at("2026-12-29", { backDays: 0 }), "Issue date cannot be before today.");
  assert.equal(dateWindowProblem(normaliseBGSettings({}).data, "Issue date", "2001-01-01", "2026-12-30"), null, "off to begin with");
});

test("what may be corrected on a BG", () => {
  const data = (over = {}) => normaliseBGSettings({ data: over }).data;
  const direct = { entryType: "DIRECT", status: "ACTIVE", addedOn: "2026-12-20" };
  const rule = (over, bg, history = false) => { const { edit, remove } = bgChangeRule(data(over), { ...direct, ...bg }, history, "2026-12-30"); return [edit, remove]; };
  assert.deepEqual(rule({}, {}), ["all", true]);
  assert.deepEqual(rule({}, {}, true), ["details", false]);
  assert.deepEqual(rule({}, { entryType: undefined }), ["details", false]);
  assert.deepEqual(rule({ allowEditIssued: false }, { entryType: undefined }), [null, false]);
  assert.deepEqual(rule({ changeWithinDays: 10 }, {}), ["all", true]);
  assert.deepEqual(rule({ changeWithinDays: 9 }, {}), [null, false]);
  assert.deepEqual(rule({}, { status: "CLOSED" }, true), [null, false]);
});
