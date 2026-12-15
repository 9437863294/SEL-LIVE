import test from 'node:test';
import assert from 'node:assert/strict';

import { classifyAction, headlineCounts } from '../src/lib/audit/audit-actions.ts';
import { diffRecords, auditValuesEqual, changedFieldNames } from '../src/lib/audit/audit-diff.ts';
import { sanitizeAuditDetails, maskSensitiveValues, isSecretKey, REDACTED, MASKED, normalizeSensitiveFields } from '../src/lib/audit/audit-redact.ts';
import { normalizeRoute, pageLabel, isIdSegment } from '../src/lib/audit/audit-route.ts';
import { dayKeyOf, dayStartMs, periodRange, clampPeriod, daysBetween, formatIstDateTime, MAX_PERIOD_DAYS } from '../src/lib/audit/audit-time.ts';
import { buildAuditModules, auditModuleFor, auditModuleById, moduleSlug, storedNamesOf } from '../src/lib/audit/audit-registry.ts';
import { buildAuditEventFields, normalizeAuditEvent, isEmptyUpdate } from '../src/lib/audit/audit-event.ts';
import { summarizeDay, combineSummaries, headlineOf, isUsableSummary } from '../src/lib/audit/audit-summary.ts';
import { auditRightsFrom, eventVisible, cellVisible, onlyOwn, rightForPath } from '../src/lib/audit/audit-permissions.ts';
import { parseAuditFilters, auditFiltersToParams, eventMatchesFilters, encodeAuditCursor, decodeAuditCursor, searchableValues } from '../src/lib/audit/audit-query.ts';
import { MODULE_NAME_ALIASES } from '../src/lib/activity-modules.ts';

/* ── classification ──────────────────────────────────────────────────────── */

test('classifies the action names the modules actually log', () => {
  const expected = {
    'Add Vehicle': 'CREATE',
    'Add SAS Expense (quick)': 'CREATE',
    'Create Daily Requisition': 'CREATE',
    'Record Tower Progress': 'CREATE',
    'Issue Payment Voucher': 'CREATE',
    'Request Variation Order': 'CREATE',
    Created: 'CREATE',
    'Update Vehicle': 'UPDATE',
    'Edit SAS Expense': 'UPDATE',
    edit: 'UPDATE',
    'Company Profile Updated': 'UPDATE',
    'Mark PO as Issued': 'UPDATE',
    'Cancel RA Bill': 'UPDATE',
    'Reorder Towers': 'UPDATE',
    'Delete Vehicle': 'DELETE',
    'Discard Site Progress Draft': 'DELETE',
    delete: 'DELETE',
    'Approve Waiting Tower Progress': 'APPROVE',
    'Reject SAS Budget Allocation': 'REJECT',
    Bounced: 'REJECT',
    'Verify SAS Budget Allocation': 'VERIFY',
    'Verify GST & TDS': 'VERIFY',
    Verified: 'VERIFY',
    'Record Inspection Result': 'VERIFY',
    'Submit RA Bill': 'SUBMIT',
    'Submit PO for Issue Approval': 'SUBMIT',
    'Hand Over Requisition': 'SUBMIT',
    'Return Requisition to Pending': 'RETURN',
    'Sent back': 'RETURN',
    'Revise Requisition': 'RETURN',
    'Import Vehicles': 'IMPORT',
    FD_IMPORTED: 'IMPORT',
    FD_IMPORT_UPDATED: 'IMPORT',
    'Seed Account Data': 'IMPORT',
    'Export Fixed Deposits': 'EXPORT',
    'Upload Document': 'ATTACHMENT',
    'Delete Requisition Attachment': 'ATTACHMENT',
    'Update profile photo': 'ATTACHMENT',
    'Set Tower Report Photo': 'ATTACHMENT',
    'Letterhead Image Uploaded': 'ATTACHMENT',
    'Update Requisition Document Status': 'UPDATE',
    'Grant Access': 'PERMISSION',
    GRANT: 'PERMISSION',
    'Revoke Access': 'PERMISSION',
    'Disable Role': 'PERMISSION',
    'Update Expenses User Roles': 'PERMISSION',
    'Scheduled Automation Run': 'SYSTEM',
    'Auto Sweep Stale Sessions': 'SYSTEM',
    'Daily Controls Run': 'SYSTEM',
    'Restore Vehicle': 'RESTORE',
    Login: 'OTHER',
    '': 'OTHER',
  };
  for (const [action, type] of Object.entries(expected)) {
    assert.equal(classifyAction(action), type, `${action} → ${type}`);
  }
});

test('a stored type wins; automated sources and the system actor are SYSTEM', () => {
  assert.equal(classifyAction('Add Vehicle', { stored: 'APPROVE' }), 'APPROVE');
  assert.equal(classifyAction('Add Vehicle', { stored: 'NONSENSE' }), 'CREATE');
  assert.equal(classifyAction('Generate Recurring Instances', { source: 'cron' }), 'SYSTEM');
  assert.equal(classifyAction('Update Vehicle', { userId: 'system' }), 'SYSTEM');
  assert.equal(classifyAction('Update Vehicle', { source: 'api' }), 'UPDATE');
});

test('headline counts put every type in at most one of added / updated / deleted', () => {
  const byType = { CREATE: 2, IMPORT: 1, UPDATE: 3, APPROVE: 1, DELETE: 4, RESTORE: 1, EXPORT: 5, OTHER: 1 };
  assert.deepEqual(headlineCounts(byType), { added: 3, updated: 4, deleted: 4 });
});

/* ── diff ────────────────────────────────────────────────────────────────── */

test('diff reports nested paths, skips stamps, and treats blanks and instants as equal', () => {
  const before = {
    amount: 15000,
    category: 'Miscellaneous',
    note: '',
    when: { seconds: 1765773000, nanoseconds: 0 },
    address: { city: 'Bhubaneswar', pin: '751001' },
    updatedAt: 1,
  };
  const after = {
    amount: '18500',
    category: 'Transportation',
    note: null,
    when: new Date(1765773000 * 1000),
    address: { city: 'Cuttack', pin: '751001' },
    updatedAt: 2,
  };
  const changes = diffRecords(before, after);
  assert.deepEqual(Object.keys(changes).sort(), ['address.city', 'amount', 'category']);
  assert.deepEqual(changes['address.city'], { from: 'Bhubaneswar', to: 'Cuttack' });
  assert.equal(auditValuesEqual(15000, '15000'), true);
  assert.equal(auditValuesEqual(undefined, ''), true);
});

test('diff patch mode ignores keys the form does not own; full mode reports removals', () => {
  assert.deepEqual(diffRecords({ a: 1, b: 2 }, { a: 1 }), {});
  assert.deepEqual(diffRecords({ a: 1, b: 2 }, { a: 1 }, { mode: 'full' }), { b: { from: 2, to: null } });
});

test('attachment lists compare and display as file names', () => {
  const changes = diffRecords(
    { files: [{ fileName: 'a.pdf', url: 'x', size: 1 }] },
    { files: [{ fileName: 'a.pdf', url: 'x', size: 1 }, { fileName: 'b.pdf', url: 'y' }] },
  );
  assert.deepEqual(changes.files, { from: ['a.pdf'], to: ['a.pdf', 'b.pdf'] });
  assert.deepEqual(changedFieldNames({ changes }), ['files']);
});

/* ── redaction ───────────────────────────────────────────────────────────── */

test('secrets are never stored; undefined and nested arrays are made storable', () => {
  const clean = sanitizeAuditDetails({
    password: 'hunter2',
    idToken: 'abc',
    otp: '1234',
    changes: { apiKey: { from: 'k1', to: 'k2' }, name: { from: 'A', to: 'B' } },
    gone: undefined,
    grid: [[1, 2], [3]],
    nested: { deep: { refreshToken: 'r', keep: 1, drop: undefined } },
    spin: 'kept',
  });
  assert.equal(clean.password, REDACTED);
  assert.equal(clean.idToken, REDACTED);
  assert.equal(clean.otp, REDACTED);
  assert.deepEqual(clean.changes.apiKey, { from: REDACTED, to: REDACTED });
  assert.deepEqual(clean.changes.name, { from: 'A', to: 'B' });
  assert.equal('gone' in clean, false);
  assert.deepEqual(clean.grid, ['[1,2]', '[3]']);
  assert.deepEqual(clean.nested, { deep: { refreshToken: REDACTED, keep: 1 } });
  assert.equal(clean.spin, 'kept');
  assert.equal(isSecretKey('pincode'), false);
});

test('sensitive personal fields are masked for display, blanks stay blank', () => {
  const masked = maskSensitiveValues(
    { changes: { panNumber: { from: null, to: 'ABCDE1234F' }, name: { from: 'A', to: 'B' } }, salary: 50000 },
    ['panNumber', 'salary'],
  );
  assert.deepEqual(masked.changes.panNumber, { from: null, to: MASKED });
  assert.deepEqual(masked.changes.name, { from: 'A', to: 'B' });
  assert.equal(masked.salary, MASKED);
  assert.deepEqual(normalizeSensitiveFields(' pan, PAN ,salary\n\n'), ['pan', 'salary']);
});

/* ── routes ──────────────────────────────────────────────────────────────── */

test('routes replace record ids and keep page names', () => {
  assert.equal(normalizeRoute('/vehicle-management/vehicles/k3J9aBcDeFgHiJkLmNoP/edit?x=1#y'), '/vehicle-management/vehicles/[id]/edit');
  assert.equal(normalizeRoute('/site-account-statement/expenses/SAS-2026-00125'), '/site-account-statement/expenses/[id]');
  assert.equal(normalizeRoute('/project-management/tower-progress/register/'), '/project-management/tower-progress/register');
  assert.equal(normalizeRoute('/site-fund-requisition-2'), '/site-fund-requisition-2');
  assert.equal(normalizeRoute('/e-approval/requests/3f2504e0-4f89-11d3-9a0c-0305e82c3301'), '/e-approval/requests/[id]');
  assert.equal(isIdSegment('tower-progress'), false);
  assert.equal(pageLabel('/vehicle-management/vehicles/[id]/edit', '/vehicle-management'), 'Vehicles › Edit');
  assert.equal(pageLabel('/vehicle-management/vehicles/[id]', '/vehicle-management'), 'Vehicles › Record');
  assert.equal(pageLabel('/vehicle-management', '/vehicle-management'), 'Dashboard');
  assert.equal(pageLabel(null), 'Page not recorded');
});

/* ── time ────────────────────────────────────────────────────────────────── */

test('IST days and periods', () => {
  // 15 Dec 2026 00:10 IST is 14 Dec 18:40 UTC.
  const justAfterMidnight = Date.parse('2026-12-14T18:40:00Z');
  assert.equal(dayKeyOf(justAfterMidnight), '2026-12-15');
  assert.equal(dayStartMs('2026-12-15'), Date.parse('2026-12-14T18:30:00Z'));
  const now = Date.parse('2026-12-15T05:00:00Z');
  assert.deepEqual(periodRange('today', now), { from: '2026-12-15', to: '2026-12-15' });
  assert.deepEqual(periodRange('yesterday', now), { from: '2026-12-14', to: '2026-12-14' });
  assert.deepEqual(periodRange('last7', now), { from: '2026-12-09', to: '2026-12-15' });
  assert.deepEqual(periodRange('thisMonth', now), { from: '2026-12-01', to: '2026-12-15' });
  assert.deepEqual(periodRange('prevMonth', now), { from: '2026-11-01', to: '2026-11-30' });
  assert.deepEqual(periodRange('thisFY', now), { from: '2026-04-01', to: '2026-12-15' });
  assert.deepEqual(periodRange('prevMonth', Date.parse('2027-01-10T05:00:00Z')), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(periodRange('thisFY', Date.parse('2027-02-10T05:00:00Z')), { from: '2026-04-01', to: '2027-02-10' });
  assert.deepEqual(clampPeriod('2026-12-20', '2026-12-01', now), { from: '2026-12-01', to: '2026-12-15' });
  assert.equal(daysBetween(...Object.values(clampPeriod('2020-01-01', '2026-12-15', now))).length, MAX_PERIOD_DAYS);
  assert.match(formatIstDateTime(Date.parse('2026-12-15T05:15:00Z')), /15 Dec 2026, 10:45 AM/);
});

/* ── registry ────────────────────────────────────────────────────────────── */

test('registry covers logged names, catalogue modules and names only the log knows', () => {
  const modules = buildAuditModules(['Letter of Credit Management', 'Master Drawing List', 'Module Hub', 'Brand New Module']);
  const lc = modules.find((m) => m.name === 'Letter of Credit');
  assert.equal(lc.permissionModule, 'Letter of Credit Management');
  assert.equal(modules.filter((m) => m.permissionModule === 'Letter of Credit Management').length, 1);
  assert.ok(modules.find((m) => m.name === 'Brand New Module'));
  assert.ok(!modules.find((m) => m.name === 'Module Hub'));
  assert.equal(moduleSlug('Tour, Travel & Expense'), 'tour-travel-expense');
  assert.equal(moduleSlug('HR & Recruitment'), 'hr-recruitment');
  const unknown = auditModuleFor('Odd Module', modules);
  assert.equal(unknown.registered, false);
  assert.equal(auditModuleFor('insurance', modules).name, 'Insurance');
  assert.equal(auditModuleById('odd-module', modules, ['Odd Module']).name, 'Odd Module');
  assert.equal(auditModuleById('nope', modules), null);
  assert.deepEqual(storedNamesOf('Insurance', MODULE_NAME_ALIASES).sort(), ['Insurance', 'insurance']);
});

/* ── events ──────────────────────────────────────────────────────────────── */

test('built events keep every version-1 field and add version 2 without undefined', () => {
  const fields = buildAuditEventFields({
    eventId: 'e1',
    userId: 'u1',
    userName: 'Employee A',
    module: 'insurance',
    action: 'Edit Insurance',
    details: { changes: { premium: { from: 1, to: 2 } }, reason: 'Renewal', password: 'x', projectId: 'p9' },
    recordId: 'r1',
    pagePath: '/insurance/policies/AbCdEfGhIjKlMnOpQrSt/edit?tab=1',
    authUid: 'auth1',
  });
  for (const [key, value] of Object.entries(fields)) assert.notEqual(value, undefined, key);
  assert.equal(fields.module, 'Insurance');
  assert.equal(fields.moduleId, 'insurance');
  assert.equal(fields.actionType, 'UPDATE');
  assert.equal(fields.pageRoute, '/insurance/policies/[id]/edit');
  assert.equal(fields.pagePath, '/insurance/policies/AbCdEfGhIjKlMnOpQrSt/edit');
  assert.deepEqual(fields.changedFields, ['premium']);
  assert.equal(fields.changeReason, 'Renewal');
  assert.equal(fields.projectId, 'p9');
  assert.equal(fields.details.password, REDACTED);
  assert.equal(fields.status, 'success');
  assert.equal(fields.source, 'user');
  assert.equal(fields.schemaVersion, 2);
});

test('an update with an empty change list is not written; other updates are', () => {
  const base = { eventId: 'e', userId: 'u', module: 'Vehicle Management', action: 'Update Vehicle' };
  assert.equal(isEmptyUpdate(buildAuditEventFields({ ...base, details: { changes: {} } })), true);
  assert.equal(isEmptyUpdate(buildAuditEventFields({ ...base, details: { changes: { a: { from: 1, to: 2 } } } })), false);
  assert.equal(isEmptyUpdate(buildAuditEventFields({ ...base, details: {} })), false);
  assert.equal(isEmptyUpdate(buildAuditEventFields({ ...base, details: { changes: {}, from: 'Draft', to: 'Submitted' } })), false);
  assert.equal(isEmptyUpdate(buildAuditEventFields({ ...base, action: 'Add Vehicle', details: { changes: {} } })), false);
});

test('old rows normalise without guessed pages; new rows read back as written', () => {
  const old = normalizeAuditEvent('doc1', {
    userId: 'u1', userName: 'A', module: 'Subcontractors', action: 'Delete Tower', details: { changes: { x: { from: 1, to: 2 } } },
    timestamp: { seconds: 100, nanoseconds: 0 },
  });
  assert.equal(old.module, 'Subcontractors Management');
  assert.equal(old.actionType, 'DELETE');
  assert.equal(old.actionTypeStored, false);
  assert.equal(old.pageRoute, null);
  assert.equal(old.schemaVersion, 1);
  assert.equal(old.at, 100000);
  assert.deepEqual(old.changedFields, ['x']);
  assert.equal(old.eventId, 'doc1');
  const fields = buildAuditEventFields({ eventId: 'e2', userId: 'u2', module: 'Expenses', action: 'Anything', actionType: 'APPROVE' });
  const back = normalizeAuditEvent('e2', { ...fields, timestamp: new Date(5000) });
  assert.equal(back.actionType, 'APPROVE');
  assert.equal(back.actionTypeStored, true);
  assert.equal(back.at, 5000);
});

/* ── summaries ───────────────────────────────────────────────────────────── */

const ev = (over) => ({ id: 'x', userId: 'u1', userName: 'A', module: 'Expenses', pageRoute: '/expenses', projectId: null, actionType: 'CREATE', status: 'success', at: 1, action: 'Add', ...over });

test('a day summarises into cells; ranges combine with the viewer filter', () => {
  const d1 = summarizeDay('2026-12-14', [
    ev({ id: 'a', at: 10 }),
    ev({ id: 'b', at: 20, actionType: 'UPDATE', action: 'Edit' }),
    ev({ id: 'c', at: 15, userId: 'u2', userName: 'B', module: 'Insurance', pageRoute: null, actionType: 'DELETE', status: 'failed' }),
  ]);
  assert.equal(d1.cells.length, 2);
  assert.ok(isUsableSummary(d1));
  const d2 = summarizeDay('2026-12-15', [ev({ id: 'd', at: 30, projectId: 'p1', actionType: 'APPROVE' })]);

  const all = combineSummaries([d2, d1], { from: '2026-12-14', to: '2026-12-15' });
  assert.equal(all.totals.total, 4);
  assert.equal(all.totals.failed, 1);
  assert.equal(all.activeUsers, 2);
  assert.equal(all.activeModules, 2);
  assert.equal(all.last.eventId, 'd');
  assert.deepEqual(all.days.map((d) => [d.day, d.counts.total]), [['2026-12-14', 3], ['2026-12-15', 1]]);
  const expenses = all.modules.find((m) => m.module === 'Expenses');
  assert.equal(expenses.counts.total, 3);
  assert.equal(expenses.users, 1);
  assert.equal(expenses.last.action, 'Add');
  assert.deepEqual(headlineOf(all.totals), { total: 4, added: 1, updated: 2, deleted: 1, restored: 0, approvals: 1, failed: 1 });

  const onlyU2 = combineSummaries([d1, d2], { from: '2026-12-14', to: '2026-12-15', allow: (cell) => cell.u === 'u2' });
  assert.equal(onlyU2.totals.total, 1);
  const unpaged = combineSummaries([d1, d2], { from: '2026-12-14', to: '2026-12-15', pageRoute: '' });
  assert.equal(unpaged.totals.total, 1);
  const project = combineSummaries([d1, d2], { from: '2026-12-14', to: '2026-12-15', projectId: 'p1' });
  assert.equal(project.totals.total, 1);
});

/* ── permissions ─────────────────────────────────────────────────────────── */

const grants = (held) => (action, resource) => held.includes(`${resource}:${action}`);

const AUS = 'Application Update Status';

test('every screen answers only to its own permission; nothing else opens the module', () => {
  const none = auditRightsFrom(grants(['Settings.Audit Logs:View', 'Settings.User Management:View']));
  assert.equal(none.any, false, 'Settings › Audit Logs no longer opens it');
  assert.equal(none.hasReach, false);
  assert.equal(none.coverage, false);

  const historyOnly = auditRightsFrom(grants([`${AUS}.History:View`]));
  assert.equal(historyOnly.any, true);
  assert.equal(historyOnly.history, true);
  assert.equal(historyOnly.dashboard, false);
  assert.equal(historyOnly.viewDeleted, false);
  assert.equal(historyOnly.export, false);
  assert.equal(historyOnly.hasReach, false, 'a screen without an Activity reach shows nothing');

  const exporter = auditRightsFrom(grants([`${AUS}.History:View`, `${AUS}.History:Export`, `${AUS}.Activity:View Own`]));
  assert.equal(exporter.export, true);
  assert.equal(onlyOwn(exporter), true);
  assert.equal(auditRightsFrom(grants([`${AUS}.History:Export`])).export, false, 'export needs the history screen');

  const admin = auditRightsFrom(grants([`${AUS}.Settings:Edit`]));
  assert.equal(admin.settingsView, true);
  assert.equal(admin.any, false);
});

test('each path of the module maps to the right that opens it', () => {
  assert.equal(rightForPath('/application-update-status'), 'dashboard');
  assert.equal(rightForPath('/application-update-status/'), 'dashboard');
  assert.equal(rightForPath('/application-update-status/modules/expenses'), 'moduleList');
  assert.equal(rightForPath('/application-update-status/modules/expenses/pages'), 'moduleList');
  assert.equal(rightForPath('/application-update-status/modules/expenses/deleted-records'), 'viewDeleted');
  assert.equal(rightForPath('/application-update-status/modules/expenses/failed'), 'failed');
  assert.equal(rightForPath('/application-update-status/users/u1'), 'users');
  assert.equal(rightForPath('/application-update-status/history'), 'history');
  assert.equal(rightForPath('/application-update-status/search'), 'search');
  assert.equal(rightForPath('/application-update-status/deleted-records'), 'viewDeleted');
  assert.equal(rightForPath('/application-update-status/failed'), 'failed');
  assert.equal(rightForPath('/application-update-status/coverage'), 'coverage');
  assert.equal(rightForPath('/application-update-status/settings'), 'settingsView');
  assert.equal(rightForPath('/application-update-status/records/SAS-1'), 'any');
  assert.equal(rightForPath('/application-update-status/activity/e1'), 'any');
});

test('reaches add up, for events and summary cells alike', () => {
  const viewer = {
    userId: 'me',
    rights: auditRightsFrom(grants(['Application Update Status.Activity:View Own', 'Application Update Status.Activity:View Project', 'Application Update Status.Activity:View Module'])),
    moduleAllowed: (name) => name === 'Expenses',
    departmentUserIds: new Set(['colleague']),
    projectIds: new Set(['p1']),
  };
  assert.equal(eventVisible(viewer, { userId: 'me', module: 'Insurance', projectId: null }), true);
  assert.equal(eventVisible(viewer, { userId: 'x', module: 'Expenses', projectId: null }), true);
  assert.equal(eventVisible(viewer, { userId: 'x', module: 'Insurance', projectId: 'p1' }), true);
  assert.equal(eventVisible(viewer, { userId: 'colleague', module: 'Insurance', projectId: null }), false, 'no department reach');
  assert.equal(cellVisible(viewer, { u: 'x', m: 'Insurance', p: '', j: '', n: 1, t: {}, f: 0, la: 0, lx: '', le: '' }), false);
  assert.equal(cellVisible(viewer, { u: 'x', m: 'Insurance', p: '', j: 'p1', n: 1, t: {}, f: 0, la: 0, lx: '', le: '' }), true);
});

/* ── filters ─────────────────────────────────────────────────────────────── */

test('filters round-trip through the URL and match events', () => {
  const now = Date.parse('2026-12-15T05:00:00Z');
  const params = auditFiltersToParams({ from: '2026-12-10', to: '2026-12-15', module: 'Expenses', pageRoute: '', actionTypes: ['DELETE'], q: undefined, search: 'bus' });
  const filters = parseAuditFilters(params, now);
  assert.equal(filters.module, 'Expenses');
  assert.equal(filters.pageRoute, '');
  assert.deepEqual(filters.actionTypes, ['DELETE']);
  assert.equal(filters.search, 'bus');
  const event = normalizeAuditEvent('e', {
    userId: 'u', module: 'Expenses', action: 'Delete Expense', recordRef: 'BUS-1', timestamp: new Date(Date.parse('2026-12-12T06:00:00Z')),
  });
  assert.equal(eventMatchesFilters(event, filters), true);
  assert.equal(eventMatchesFilters(event, { ...filters, from: '2026-12-13' }), false);
  assert.equal(eventMatchesFilters(event, { ...filters, status: 'failed' }), false);
  assert.equal(parseAuditFilters(new URLSearchParams('type=BOGUS&status=weird'), now).actionType, undefined);
});

test('the search finds values recorded in a change, amounts with or without commas', () => {
  const now = Date.parse('2026-12-15T05:00:00Z');
  const event = normalizeAuditEvent('e', {
    userId: 'u', module: 'Vehicle Management', action: 'Update Vehicle', timestamp: new Date(Date.parse('2026-12-14T06:00:00Z')),
    details: { vehicleNumber: 'OD-02-AB-1234', changes: { amount: { from: 15000, to: 18500 }, panNumber: { from: null, to: 'ABCDE1234F' } } },
  });
  const base = { from: '2026-12-01', to: '2026-12-15' };
  assert.equal(eventMatchesFilters(event, { ...base, search: 'od-02-ab-1234' }), true, 'a detail value');
  assert.equal(eventMatchesFilters(event, { ...base, search: '18500' }), true, 'a new value');
  assert.equal(eventMatchesFilters(event, { ...base, search: '₹18,500' }), true, 'an amount as people type it');
  assert.equal(eventMatchesFilters(event, { ...base, search: '15000' }), true, 'a previous value');
  assert.equal(eventMatchesFilters(event, { ...base, search: 'not there' }), false);
  assert.equal(eventMatchesFilters(event, { ...base, search: 'ABCDE1234F' }), true);
  assert.equal(eventMatchesFilters(event, { ...base, search: 'ABCDE1234F' }, { hiddenFields: ['panNumber'] }), false, 'a masked field cannot be found by searching for it');
  assert.equal(searchableValues(event, ['panNumber']).includes('abcde1234f'), false);
  assert.ok(now);
});

test('cursors keep nanoseconds and refuse junk', () => {
  const cursor = { seconds: 1765773000, nanoseconds: 123456789, id: 'abc-1' };
  assert.deepEqual(decodeAuditCursor(encodeAuditCursor(cursor)), cursor);
  assert.equal(decodeAuditCursor('x.y.z'), null);
  assert.equal(decodeAuditCursor('12.0.a/b'), null);
  assert.equal(decodeAuditCursor('12.9999999999.a'), null);
  assert.equal(decodeAuditCursor(''), null);
});
