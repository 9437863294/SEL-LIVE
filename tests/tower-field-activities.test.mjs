import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOWER_PROGRESS_SETTINGS,
  emptyTowerActivities,
  readCustomFieldDefs,
  towerFieldsAtEntry,
  towerFieldsForActivity,
  towerFieldsOnActivityPage,
  validateTowerDraft,
  validateTowerProgressUpdate,
} from '../src/lib/project-management-tower-progress.ts';
import { towerImportTemplate } from '../src/lib/project-management-tower-import.ts';
import { activityReportTowerFieldDefs } from '../src/lib/project-management-tower-reports.ts';

const foundationType = {
  id: 'f-foundation-type',
  label: 'Foundation type',
  type: 'select',
  options: ['Open cast', 'Pile'],
  required: true,
  enabled: true,
  showInRegister: false,
  activities: ['foundation'],
};

const village = {
  id: 'f-village',
  label: 'Village',
  type: 'text',
  options: [],
  required: false,
  enabled: true,
  showInRegister: false,
};

test('a tower field keeps the activities that ask for it, cleaned; none reads as left out', () => {
  const [withActivities, without] = readCustomFieldDefs([
    { ...foundationType, activities: ['foundation', 'foundation', 'Not A Key!', 'erection'] },
    { ...village, activities: [] },
  ]);
  assert.deepEqual(withActivities.activities, ['foundation', 'erection'], 'deduplicated, bad keys dropped');
  assert.equal('activities' in without, false, 'an empty list is not stored');
});

test('an activity asks for the switched-on tower fields that name it, in settings order', () => {
  const off = { ...foundationType, id: 'f-off', label: 'Off field', enabled: false };
  const fields = [village, foundationType, off];
  assert.deepEqual(towerFieldsForActivity(fields, 'foundation').map((field) => field.id), ['f-foundation-type']);
  assert.deepEqual(towerFieldsForActivity(fields, 'erection'), []);
});

const update = (extra = {}) => ({
  activity: 'foundation',
  fromStatus: 'Not Started',
  toStatus: 'In Progress',
  progressDate: '2026-12-01',
  remarks: '',
  reason: '',
  gps: { latitude: 20, longitude: 85 },
  photoKinds: [],
  ...extra,
});

const options = (customFields = {}) => ({
  tower: { towerNo: 'T-1', activities: emptyTowerActivities(), customFields },
  settings: { ...DEFAULT_TOWER_PROGRESS_SETTINGS, towerFields: [foundationType, village] },
  today: new Date(2026, 11, 4),
});

test('a required tower field asked on the update must be filled before it saves', () => {
  const blank = validateTowerProgressUpdate(update({ towerFields: {} }), options());
  assert.ok(blank.errors.includes('Foundation type is required.'));

  const filled = validateTowerProgressUpdate(update({ towerFields: { 'f-foundation-type': 'Pile' } }), options());
  assert.ok(!filled.errors.includes('Foundation type is required.'));
});

test('left out, the tower’s stored values are checked — what a one-click record would keep', () => {
  assert.ok(validateTowerProgressUpdate(update(), options()).errors.includes('Foundation type is required.'));
  const stored = validateTowerProgressUpdate(update(), options({ 'f-foundation-type': 'Open cast' }));
  assert.ok(!stored.errors.includes('Foundation type is required.'));
});

test('other activities and stretch entries are not held to the field', () => {
  const erection = validateTowerProgressUpdate(update({ activity: 'erection' }), options());
  assert.ok(!erection.errors.includes('Foundation type is required.'));
  const stretch = validateTowerProgressUpdate(update(), options(), { anyTransition: true });
  assert.ok(!stretch.errors.includes('Foundation type is required.'));
});

test('a field filled in on an activity update is not asked, nor required, when a tower is added', () => {
  const fields = [village, foundationType];
  assert.deepEqual(towerFieldsAtEntry(fields).map((field) => field.id), ['f-village']);

  const errors = validateTowerDraft({ towerNo: 'T-9', customFields: {} }, [], { towerFields: fields });
  assert.ok(!Object.values(errors).some((message) => String(message).includes('Foundation type')));

  const template = towerImportTemplate({ towerFields: fields });
  assert.ok(template.headers.includes('Village'));
  assert.ok(!template.headers.includes('Foundation type'), 'left out of the import template');
});

test('a value typed for it on a tower record is still checked', () => {
  const pileDepth = { ...foundationType, id: 'f-depth', label: 'Pile depth', type: 'number', options: [] };
  const errors = validateTowerDraft({ towerNo: 'T-9', customFields: { 'f-depth': 'deep' } }, [], { towerFields: [pileDepth] });
  assert.ok(Object.keys(errors).length > 0, 'a number field still refuses text');
});

test('a field never given activity pages shows on the pages of the updates that fill it in', () => {
  const [foundation, plain] = readCustomFieldDefs([foundationType, village]);
  assert.deepEqual(foundation.activityColumns, ['foundation'], 'defaults to its activities');
  assert.equal('activityColumns' in plain, false, 'a field filled in when the tower is added has none');
});

test('activity pages once picked are kept as picked — cleaned, and even when none', () => {
  const [picked, none] = readCustomFieldDefs([
    { ...foundationType, activityColumns: ['erection', 'erection', 'Bad Key', 'foundation'] },
    { ...foundationType, id: 'f-none', label: 'None', activityColumns: [] },
  ]);
  assert.deepEqual(picked.activityColumns, ['erection', 'foundation']);
  assert.deepEqual(none.activityColumns, [], 'an empty list is not replaced by the default');
});

test('an activity page shows the switched-on tower fields that name it, in settings order', () => {
  const onErection = { ...village, id: 'f-soil', label: 'Soil', activityColumns: ['erection', 'foundation'] };
  const off = { ...foundationType, id: 'f-off', label: 'Off field', enabled: false, activityColumns: ['foundation'] };
  const fields = [onErection, { ...foundationType, activityColumns: ['foundation'] }, off];
  assert.deepEqual(towerFieldsOnActivityPage(fields, 'foundation').map((field) => field.id), ['f-soil', 'f-foundation-type']);
  assert.deepEqual(towerFieldsOnActivityPage(fields, 'erection').map((field) => field.id), ['f-soil']);
  assert.deepEqual(towerFieldsOnActivityPage(fields, 'stringing'), []);
});

test('an activity report shows the register fields and those on its page, each once', () => {
  const register = { ...village, showInRegister: true };
  const both = { ...foundationType, showInRegister: true, activityColumns: ['foundation'] };
  const pageOnly = { ...foundationType, id: 'f-depth', label: 'Depth', activityColumns: ['foundation'] };
  const fields = [register, both, pageOnly];
  assert.deepEqual(activityReportTowerFieldDefs(fields, 'foundation').map((field) => field.id), ['f-village', 'f-foundation-type', 'f-depth']);
  assert.deepEqual(activityReportTowerFieldDefs(fields, 'erection').map((field) => field.id), ['f-village', 'f-foundation-type']);
});
