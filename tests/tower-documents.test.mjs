import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOWER_PROGRESS_SETTINGS,
  TOWER_ACTIVITY_LIST,
  acceptsDocument,
  activityDefinition,
  applyTowerActivityConfig,
  defaultTowerActivityConfig,
  documentAcceptAttribute,
  emptyActivityState,
  emptyTowerActivities,
  formatFileSize,
  missingRequiredDocumentSlots,
  OTHER_DOCUMENT_SLOT,
  parseTowerSequence,
  readActivityConfig,
  readActivityState,
  validateTowerProgressSettings,
  validateTowerProgressUpdate,
} from '../src/lib/project-management-tower-progress.ts';
import { recomputeActivityState, towerDocuments } from '../src/lib/project-management-tower-reports.ts';
import { buildPictorialLine, planBulkCompletion } from '../src/lib/project-management-tower-pictorial.ts';

/* ── Fixtures ───────────────────────────────────────────────────────────────────────────────── */

const PERMIT = { id: 'd-row-permission-ab12', label: 'ROW permission letter', accept: 'pdf', required: true };
const RECEIPTS = { id: 'd-receipts-cd34', label: 'Compensation receipts', accept: 'any', required: false };

// ROW asks for two document slots, one required; its photographs are optional so only the documents
// stand between a tower and a completion.
const config = defaultTowerActivityConfig().map((activity) =>
  activity.key === 'row'
    ? { ...activity, form: { ...activity.form, photos: 'optional' }, documentSlots: [PERMIT, RECEIPTS] }
    : activity,
);
applyTowerActivityConfig(config);
after(() => applyTowerActivityConfig(defaultTowerActivityConfig()));

const SETTINGS = { ...DEFAULT_TOWER_PROGRESS_SETTINGS, activities: config };
const TODAY = new Date('2026-12-05T12:00:00');

const makeTower = (n, rowState = {}) => {
  const activities = emptyTowerActivities();
  activities.row = { ...activities.row, ...rowState };
  return {
    id: `id-${n}`,
    locationNo: String(n),
    towerNo: `T-${n}`,
    sequence: parseTowerSequence(`T-${n}`),
    customFields: {},
    activities,
    overallProgressPct: 0,
  };
};

const file = (slot, name) => ({
  id: `path/${name}`,
  slot,
  slotLabel: slot,
  fileName: name,
  url: `https://files.example/${name}`,
  storagePath: `path/${name}`,
  mimeType: 'application/pdf',
  fileSize: 2048,
});

const update = (id, extra = {}) => ({
  id,
  towerId: 'id-1',
  towerNo: 'T-1',
  activity: 'row',
  fromStatus: 'Not Started',
  toStatus: 'In Progress',
  progressDate: '2026-12-01',
  remarks: '',
  reason: '',
  photos: [],
  documents: [],
  verificationState: 'Approved',
  createdBy: 'u-1',
  createdByName: 'Site engineer',
  ...extra,
});

const completing = (tower, extra = {}) =>
  validateTowerProgressUpdate(
    {
      activity: 'row',
      fromStatus: 'In Progress',
      toStatus: 'Completed',
      progressDate: '2026-12-04',
      remarks: '',
      reason: '',
      gps: null,
      photoKinds: [],
      ...extra,
    },
    { tower, settings: SETTINGS, today: TODAY },
  );

const documentError = (result) => result.errors.find((message) => /without its documents/.test(message));

/* ── Configuration ──────────────────────────────────────────────────────────────────────────── */

test('stored document slots are read tolerantly and kept in order', () => {
  const [row] = readActivityConfig([
    {
      key: 'row',
      label: 'ROW',
      documentSlots: [
        { id: 'd-permit-1', label: ' Permit ', accept: 'pdf', required: true },
        { id: 'd-permit-1', label: 'Duplicate id', accept: 'any' },
        { id: 'Not A Key!', label: 'Bad id' },
        { id: 'd-misc-2', accept: 'spreadsheets', required: 'yes' },
        null,
      ],
    },
  ]);
  assert.deepEqual(row.documentSlots, [
    { id: 'd-permit-1', label: 'Permit', accept: 'pdf', required: true },
    { id: 'd-misc-2', label: 'Documents', accept: 'any', required: false },
  ]);
  const [survey] = readActivityConfig([{ key: 'survey', label: 'Survey' }]);
  assert.deepEqual(survey.documentSlots, [], 'an activity saved before documents existed asks for none');
});

test('the open project’s definitions carry their document slots', () => {
  assert.deepEqual(activityDefinition('row').documentSlots, [PERMIT, RECEIPTS]);
  assert.deepEqual(activityDefinition('foundation').documentSlots, []);
  assert.ok(TOWER_ACTIVITY_LIST.every((definition) => Array.isArray(definition.documentSlots)));
  assert.deepEqual(missingRequiredDocumentSlots(activityDefinition('row'), []), [PERMIT]);
  assert.deepEqual(missingRequiredDocumentSlots(activityDefinition('row'), [PERMIT.id]), []);
  assert.deepEqual(activityDefinition('no-such-activity').documentSlots, []);
});

test('document slots need a name, once per activity', () => {
  const named = (slots) => ({
    ...SETTINGS,
    activities: config.map((activity) => (activity.key === 'row' ? { ...activity, documentSlots: slots } : activity)),
  });
  assert.deepEqual(validateTowerProgressSettings(named([PERMIT, RECEIPTS])), []);
  assert.match(
    validateTowerProgressSettings(named([{ ...PERMIT, label: '  ' }]))[0].message,
    /A document on ROW has no name/,
  );
  assert.match(
    validateTowerProgressSettings(named([PERMIT, { ...RECEIPTS, label: 'row PERMISSION letter' }]))[0].message,
    /two documents called/,
  );
});

test('"Other documents" is off unless switched on, and its files keep the name typed', () => {
  const [row, survey] = readActivityConfig([
    { key: 'row', label: 'ROW', otherDocuments: true, documentSlots: [{ id: OTHER_DOCUMENT_SLOT, label: 'Clash' }] },
    { key: 'survey', label: 'Survey', otherDocuments: 'yes' },
  ]);
  assert.equal(row.otherDocuments, true);
  assert.deepEqual(row.documentSlots, [], 'a configured name can never take the Other id');
  assert.equal('otherDocuments' in survey, false, 'anything but true reads as off, and is not written back');
  assert.equal(activityDefinition('row').otherDocuments, false, 'the open project has not switched it on');

  const history = [
    update('u1', { documents: [{ ...file(OTHER_DOCUMENT_SLOT, 'noc.pdf'), slotLabel: 'Landowner NOC' }] }),
  ];
  const state = recomputeActivityState('row', history, emptyActivityState());
  assert.equal(state.documentCount, 1);
  assert.deepEqual(missingRequiredDocumentSlots(activityDefinition('row'), state.presentDocumentSlots), [PERMIT], 'an Other file never stands in for a required one');
  assert.equal(towerDocuments(history, 'id-1')[0].document.slotLabel, 'Landowner NOC');
});

test('a slot takes only the files it names', () => {
  assert.equal(documentAcceptAttribute('any'), undefined);
  assert.equal(documentAcceptAttribute('images'), 'image/*');
  assert.equal(documentAcceptAttribute('pdf'), '.pdf');
  assert.ok(documentAcceptAttribute('office').includes('.xlsx'));

  assert.ok(acceptsDocument('any', { name: 'anything.bin' }));
  assert.ok(acceptsDocument('pdf', { name: 'Permit.PDF' }));
  assert.ok(acceptsDocument('pdf', { name: 'scan', type: 'application/pdf' }), 'a PDF without an extension');
  assert.ok(!acceptsDocument('pdf', { name: 'permit.docx' }));
  assert.ok(acceptsDocument('images', { name: 'IMG_0001', type: 'image/jpeg' }));
  assert.ok(!acceptsDocument('images', { name: 'receipt.pdf', type: 'application/pdf' }));
  assert.ok(acceptsDocument('office', { name: 'measurements.xlsx' }));
  assert.ok(!acceptsDocument('office', { name: 'photo.jpg', type: 'image/jpeg' }));
  assert.ok(!acceptsDocument('office', { name: 'no-extension' }));

  assert.equal(formatFileSize(2048), '2 KB');
  assert.equal(formatFileSize(1.5 * 1024 * 1024), '1.5 MB');
  assert.equal(formatFileSize(0), '—');
});

/* ── Recording ──────────────────────────────────────────────────────────────────────────────── */

test('completing needs a file in every required slot — on this update or an earlier one', () => {
  const fresh = makeTower(1, { status: 'In Progress' });
  assert.match(documentError(completing(fresh)) ?? '', /Missing: ROW permission letter\./);
  assert.equal(documentError(completing(fresh, { documentSlots: [RECEIPTS.id] })) !== undefined, true, 'an optional slot does not stand in');
  assert.equal(documentError(completing(fresh, { documentSlots: [PERMIT.id] })), undefined);

  const onRecord = makeTower(1, { status: 'In Progress', presentDocumentSlots: [PERMIT.id], documentCount: 1 });
  assert.equal(documentError(completing(onRecord)), undefined, 'a file attached earlier counts');

  const starting = validateTowerProgressUpdate(
    { activity: 'row', fromStatus: 'Not Started', toStatus: 'In Progress', progressDate: '2026-12-04', remarks: '', reason: '', gps: null, photoKinds: [] },
    { tower: fresh, settings: SETTINGS, today: TODAY },
  );
  assert.equal(documentError(starting), undefined, 'starting the work needs no documents');

  // Nor does putting it on hold (the user, 2026-12-05: "mandatory when or before completing … not to
  // start or hold") — only its reason is needed.
  const holding = validateTowerProgressUpdate(
    { activity: 'row', fromStatus: 'In Progress', toStatus: 'Hold', progressDate: '2026-12-04', remarks: '', reason: 'Landowner objection', gps: null, photoKinds: [] },
    { tower: fresh, settings: SETTINGS, today: TODAY },
  );
  assert.deepEqual(holding.errors, [], 'a hold with its reason saves without the documents');
});

test('a stretch entry is not held to the document slots', () => {
  const result = validateTowerProgressUpdate(
    { activity: 'row', fromStatus: 'In Progress', toStatus: 'Completed', progressDate: '2026-12-04', remarks: '', reason: '', gps: null, photoKinds: [] },
    { tower: makeTower(1, { status: 'In Progress' }), settings: SETTINGS, today: TODAY },
    { anyTransition: true },
  );
  assert.equal(documentError(result), undefined);
});

test('the activity state counts the files of updates that were not rejected', () => {
  const history = [
    update('u1', { documents: [file(PERMIT.id, 'permit.pdf'), file(RECEIPTS.id, 'r1.jpg')] }),
    update('u2', { progressDate: '2026-12-02', toStatus: 'In Progress', documents: [file(RECEIPTS.id, 'r2.jpg')] }),
    update('u3', { progressDate: '2026-12-03', verificationState: 'Rejected', documents: [file('d-other-ef56', 'x.pdf')] }),
    update('u4', { progressDate: '2026-12-03' }), // made before documents existed: no `documents` read as none
  ];
  delete history[3].documents;
  const state = recomputeActivityState('row', history, emptyActivityState());
  assert.equal(state.documentCount, 3);
  assert.deepEqual([...state.presentDocumentSlots].sort(), [PERMIT.id, RECEIPTS.id].sort());

  const cleared = recomputeActivityState('row', [], state);
  assert.equal(cleared.documentCount, 0);
  assert.deepEqual(cleared.presentDocumentSlots, []);

  assert.deepEqual(
    towerDocuments(history, 'id-1', 'row').map((entry) => entry.document.fileName),
    ['r2.jpg', 'permit.pdf', 'r1.jpg'],
    'newest first, rejected files left out',
  );
  assert.deepEqual(towerDocuments(history, 'id-1', 'foundation'), []);
  assert.deepEqual(towerDocuments(history, 'id-2'), []);
});

test('a stored activity state reads its document counters tolerantly', () => {
  const state = readActivityState({ status: 'Completed', documentCount: '4', presentDocumentSlots: ['d-ok-1', 7, 'Bad Slot'] });
  assert.equal(state.documentCount, 4);
  assert.deepEqual(state.presentDocumentSlots, ['d-ok-1']);
  const old = readActivityState({ status: 'Completed' });
  assert.equal(old.documentCount, 0);
  assert.deepEqual(old.presentDocumentSlots, []);
});

test('bulk "mark done" sends a tower missing a required document to the form', () => {
  const towers = [
    makeTower(1, { status: 'In Progress' }),
    makeTower(2, { status: 'In Progress', presentDocumentSlots: [PERMIT.id], documentCount: 2 }),
  ];
  const activities = [...TOWER_ACTIVITY_LIST];
  const { items } = buildPictorialLine(towers, { activities });
  const plan = planBulkCompletion({
    items,
    activity: activities.find((entry) => entry.key === 'row'),
    selectedIds: new Set(['id-1', 'id-2']),
    settings: SETTINGS,
    today: '2026-12-05',
  });
  assert.deepEqual(plan.record.map((entry) => entry.tower.id), ['id-2']);
  assert.deepEqual(plan.needsForm.map((entry) => [entry.tower.id, entry.reason]), [['id-1', 'Needs documents: ROW permission letter']]);
});
