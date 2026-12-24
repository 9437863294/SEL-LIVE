// Saving drawings and transmittals end to end, through the functions the screens call, on a database
// in memory: what Settings › Checks refuses, who may hand a drawing on, and what goes on a transmittal.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test, { beforeEach } from 'node:test';
import { list, meanwhile, read, reset } from './helpers/browser-firestore.mjs';

// The file store is not part of these tests; the drawings' service only needs it to be there.
const NO_STORAGE = 'stub-of-the-file-store:';
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === '@/lib/firebase-storage' ? { url: NO_STORAGE, shortCircuit: true } : next(specifier, context),
  load: (url, context, next) =>
    url === NO_STORAGE ? { format: 'module', source: 'export const storage = {};', shortCircuit: true } : next(url, context),
});

const { STANDARD_PM_CHECKS } = await import('../src/lib/project-management-checks.ts');
const { buildRegister } = await import('../src/lib/project-management-mdl-register.ts');
const { drawingFormValues } = await import('../src/lib/project-management-mdl-save.ts');
const { collectDrawing, saveDrawing } = await import('../src/lib/project-management-mdl-service.ts');
const { newTransmittalValues, sendableDrawings, transmittalValues } = await import(
  '../src/lib/project-management-mdl-transmittals.ts'
);
const {
  acknowledgeTransmittal,
  DrawingsMovedError,
  loadTransmittal,
  loadTransmittals,
  loadTransmittalsOf,
  newTransmittalId,
  saveTransmittal,
  takeBackAcknowledgement,
  TransmittalChangedError,
} = await import('../src/lib/project-management-mdl-transmittal-service.ts');

const TODAY = '2026-12-24';
const P = 'projects/gp';
const PROJECT = { id: 'pm1', projectName: 'Line 1', globalProjectId: 'gp', globalProjectName: 'Line One' };
const asha = { id: 'u-asha', name: 'Asha' };
const ravi = { id: 'u-ravi', name: 'Ravi' };

const round = (name, submissionDate, status) => ({
  round: name,
  submissionDate,
  ...(status ? { status } : {}),
  fileName: `${name}.pdf`,
  fileUrl: `https://files.example/${name}`,
  filePath: `mdl/${name}`,
});
const sub = (id, changes = {}) => ({
  id,
  title: `Drawing ${id}`,
  docNo: `DOC-${id}`,
  drawingNo: `DRG-${id}`,
  plannedStartDate: '',
  plannedEndDate: '',
  revisions: [],
  approveDate: '',
  status: 'Pending',
  remark: '',
  ...changes,
});
const record = (subDrawings) => ({
  boqItemId: 'b1',
  boqSlNo: '4.1',
  docNo: '',
  drawingNo: '',
  plannedStartDate: '',
  plannedEndDate: '',
  revisions: [],
  approveDate: '',
  status: 'Pending',
  remark: '',
  subDrawings,
});
const subOf = (id) => read(`${P}/mdlDrawings/b1`).subDrawings.find((entry) => entry.id === id);

beforeEach(() =>
  reset({
    [`${P}/boqItems/b1`]: { 'BOQ SL No': '4.1', Description: 'Tower type A', MDL: 'Yes' },
    [`${P}/mdlDrawings/b1`]: record([
      sub('ga', { revisions: [round('R0', '2026-12-01')], assignedToId: 'u-ravi', assignedToName: 'Ravi' }),
      sub('fdn', { revisions: [round('R0', '2026-12-02', 'Approved')], status: 'Approved' }),
      sub('new'),
    ]),
  }),
);

/* ── drawings ── */

const NAMES = { 'u-asha': 'Asha', 'u-ravi': 'Ravi' };
const save = (id, changes, { by = asha, mayEditRegister = true, checks = null, opened } = {}) => {
  const stored = opened ?? drawingFormValues(subOf(id));
  const edited = { ...stored, ...changes };
  return saveDrawing({
    projectId: 'gp',
    item: { id: 'b1', slNo: '4.1' },
    subId: id,
    isNew: false,
    opened: stored,
    edited,
    // As the form sends it: the name of the person it shows.
    assigneeName: NAMES[edited.assignedToId],
    by,
    mayEditRegister,
    checks,
    today: TODAY,
  });
};
const levels = (changes) => ({ ...STANDARD_PM_CHECKS, ...changes });

test('a stop holds in the save itself, whatever the form knew', async () => {
  const stop = levels({ submissionBeforeApproval: 'stop', ownDrawingApproval: 'stop' });
  await assert.rejects(save('new', { status: 'Approved' }, { checks: stop }), /never submitted to the client, so it cannot be approved/);
  assert.equal(subOf('new').status, 'Pending');
  await assert.rejects(save('ga', { status: 'Approved' }, { checks: stop, by: ravi }), /somebody else has to approve it/);
  await save('ga', { status: 'Approved' }, { checks: stop });
  assert.equal(subOf('ga').status, 'Approved');
});

test('a warning and a check that is off let the save through', async () => {
  await save('new', { status: 'Approved' }, { checks: levels({ submissionBeforeApproval: 'warn' }) });
  assert.equal(subOf('new').status, 'Approved');
  await save('ga', { status: 'Approved' }, { checks: levels({ ownDrawingApproval: 'off' }), by: ravi });
  assert.equal(subOf('ga').status, 'Approved');
});

test('a drawing handed to somebody while the form was open is their own by the time it is saved', async () => {
  const stop = levels({ ownDrawingApproval: 'stop' });
  const opened = drawingFormValues(subOf('ga'));
  await save('ga', { assignedToId: 'u-asha' });
  await assert.rejects(save('ga', { status: 'Approved' }, { checks: stop, opened }), /somebody else has to approve it/);
});

test('without Edit on the register a drawing stays with whoever it is assigned to', async () => {
  await save('ga', { assignedToId: 'u-asha', docNo: 'DOC-2' }, { by: ravi, mayEditRegister: false });
  assert.deepEqual([subOf('ga').assignedToId, subOf('ga').assignedToName, subOf('ga').docNo], ['u-ravi', 'Ravi', 'DOC-2']);

  await save('ga', { assignedToId: 'u-asha' });
  assert.deepEqual([subOf('ga').assignedToId, subOf('ga').assignedToName], ['u-asha', 'Asha']);
});

test('a drawing handed on while somebody edited its numbers keeps the new person, by id and by name', async () => {
  const opened = drawingFormValues(subOf('ga'));
  await save('ga', { assignedToId: 'u-asha' });
  await save('ga', { docNo: 'DOC-4' }, { opened });
  assert.deepEqual([subOf('ga').assignedToId, subOf('ga').assignedToName, subOf('ga').docNo], ['u-asha', 'Asha', 'DOC-4']);
});

test('a drawing given to somebody else meanwhile is not saved by the one who had it', async () => {
  const opened = drawingFormValues(subOf('ga'));
  await save('ga', { assignedToId: 'u-asha' });
  await assert.rejects(
    save('ga', { docNo: 'DOC-3' }, { by: ravi, mayEditRegister: false, opened }),
    /given to somebody else since you opened it/,
  );
  assert.equal(subOf('ga').docNo, 'DOC-ga');
});

test('a fresh copy from the vendor says which round it came after, and the next round goes past R3', async () => {
  const rounds = ['R0', 'R1', 'R2', 'R3'].map((name, index) => round(name, `2026-12-0${index + 1}`, 'Rejected'));
  reset({
    [`${P}/mdlDrawings/b1`]: record([
      sub('ga', {
        status: 'Rejected',
        revisions: rounds,
        collection: { receivedOn: '2026-11-20', vendorName: 'Tower Works', fileUrl: 'v1', fileName: 'v1.pdf', filePath: 'v1' },
        recollectionRequested: { requestedOn: '2026-12-05', afterRound: 'R3', reason: 'Bolts' },
      }),
    ]),
  });
  await collectDrawing({
    projectId: 'gp',
    itemId: 'b1',
    subId: 'ga',
    values: {
      receivedOn: '2026-12-10',
      vendorName: 'Tower Works',
      remark: '',
      file: { fileUrl: 'v2', fileName: 'v2.pdf', filePath: 'v2' },
    },
    by: asha,
  });
  assert.equal(subOf('ga').collection.afterRound, 'R3');
  assert.equal(subOf('ga').previousCollections.length, 1);

  const values = drawingFormValues(subOf('ga'));
  const revisions = values.revisions.map((entry) => (entry.round === 'R4' ? round('R4', '2026-12-12') : entry));
  await save('ga', { revisions });
  assert.deepEqual(subOf('ga').revisions.map((entry) => entry.round), ['R0', 'R1', 'R2', 'R3', 'R4']);
});

/* ── transmittals ── */

const register = () => {
  const drawing = { ...read(`${P}/mdlDrawings/b1`), id: 'b1' };
  const items = buildRegister([{ item: { ...read(`${P}/boqItems/b1`), id: 'b1' }, drawing }], new Map(), TODAY);
  return new Map(sendableDrawings(items).drawings.map((entry) => [entry.id, entry.line]));
};
const filled = (ids, changes = {}) => ({
  ...newTransmittalValues('2026-12-20'),
  purpose: 'For approval',
  recipientType: 'Client',
  recipientName: 'State Grid',
  sentVia: 'E-mail',
  drawings: ids.map((id) => register().get(`b1:${id}`)),
  ...changes,
});
const make = async (ids, changes) => {
  const id = newTransmittalId('gp');
  return (await saveTransmittal({ project: PROJECT, id, opened: null, values: filled(ids, changes), by: asha })).transmittal;
};
const stored = (id) => read(`${P}/drawingTransmittals/${id}`);
/** Somebody else was quicker. The screens read the list again on this one, and show its words as they are. */
const isOvertaken = (words) => (error) => {
  assert.ok(error instanceof TransmittalChangedError);
  assert.equal(error.name, 'Error');
  assert.match(error.message, words);
  return true;
};

test('a transmittal is stored whole, with its number, and read back as it was', async () => {
  const made = await make(['ga', 'fdn'], {
    documents: [{ documentId: 'd1', category: 'Approval', fileName: 'letter.pdf', fileUrl: 'u', filePath: 'p' }],
  });
  assert.match(made.transmittalNo, /^TRM-20261220-[A-Z0-9]{5}$/);
  const data = stored(made.id);
  assert.deepEqual(Object.keys(data).sort(), [
    'acknowledgedBy',
    'acknowledgedOn',
    'acknowledgementRecordedAt',
    'acknowledgementRecordedBy',
    'acknowledgementRecordedByName',
    'acknowledgementRemarks',
    'createdAt',
    'createdBy',
    'createdByName',
    'documents',
    'drawingIds',
    'drawings',
    'globalProjectId',
    'globalProjectName',
    'projectManagementProjectName',
    'projectMappingId',
    'purpose',
    'recipientEmail',
    'recipientName',
    'recipientType',
    'remarks',
    'sentVia',
    'status',
    'transmittalDate',
    'transmittalNo',
    'updatedAt',
    'updatedBy',
    'updatedByName',
  ]);
  assert.deepEqual(data.drawingIds, ['b1:ga', 'b1:fdn']);
  assert.deepEqual(data.drawings.map(({ revision, drawingNo, item }) => [revision, drawingNo, item]), [
    ['R0', 'DRG-ga', 'Tower type A'],
    ['R0', 'DRG-fdn', 'Tower type A'],
  ]);
  const [again] = await loadTransmittals('gp');
  assert.deepEqual({ ...again, createdTime: 0 }, { ...made, createdTime: 0 });
  assert.equal(await loadTransmittal('gp', 'no-such-one'), null);
});

test('trying again after a lost answer does not make a second one', async () => {
  const id = newTransmittalId('gp');
  await saveTransmittal({ project: PROJECT, id, opened: null, values: filled(['ga']), by: asha });
  const again = await saveTransmittal({ project: PROJECT, id, opened: null, values: filled(['ga'], { remarks: 'Two sets' }), by: asha });
  assert.equal(list(`${P}/drawingTransmittals`).length, 1);
  assert.deepEqual([again.before, stored(id).remarks], [null, 'Two sets']);
});

test('a drawing that moved on while the form was open is not sent at its old revision', async () => {
  const values = filled(['ga', 'fdn']);
  await save('ga', {
    revisions: drawingFormValues(subOf('ga')).revisions.map((entry) => (entry.round === 'R1' ? round('R1', '2026-12-21') : entry)),
  });
  const id = newTransmittalId('gp');
  await assert.rejects(saveTransmittal({ project: PROJECT, id, opened: null, values, by: asha }), (error) => {
    assert.ok(error instanceof DrawingsMovedError);
    assert.equal(error.name, 'Error', 'so that its words are shown as they are');
    assert.equal(error.message, '“Drawing ga” is at R1 now, not R0. Look over the drawings, then save again.');
    assert.deepEqual(error.drawings.map((entry) => entry.id), ['b1']);
    return true;
  });
  assert.equal(stored(id), undefined);
  await saveTransmittal({ project: PROJECT, id, opened: null, values: filled(['ga', 'fdn']), by: asha });
  assert.equal(stored(id).drawings[0].revision, 'R1');
});

test('so is one that moves on in the very moment of saving', async () => {
  const values = filled(['ga']);
  meanwhile(() => save('ga', { revisions: [round('R0', '2026-12-01', 'Rejected'), round('R1', '2026-12-21')] }));
  await assert.rejects(
    saveTransmittal({ project: PROJECT, id: newTransmittalId('gp'), opened: null, values, by: asha }),
    /is at R1 now, not R0/,
  );
});

test('an edit keeps the number and what was sent, and takes a drawing added to it as it is now', async () => {
  const made = await make(['ga']);
  await save('ga', { revisions: [round('R0', '2026-12-01', 'Rejected'), round('R1', '2026-12-21')] });
  const values = { ...transmittalValues(made), recipientName: 'State Grid, Region 2', drawings: [...made.drawings, register().get('b1:fdn')] };
  const saved = await saveTransmittal({ project: PROJECT, id: made.id, opened: made, values, by: ravi });
  assert.equal(saved.before.recipientName, 'State Grid');
  const data = stored(made.id);
  assert.deepEqual(data.drawings.map(({ drawingId, revision }) => [drawingId, revision]), [['b1:ga', 'R0'], ['b1:fdn', 'R0']]);
  assert.deepEqual([data.transmittalNo, data.createdByName, data.updatedByName], [made.transmittalNo, 'Asha', 'Ravi']);
});

test('two people editing one transmittal: the second is told, and nothing is lost', async () => {
  const made = await make(['ga']);
  const edit = (by, changes) =>
    saveTransmittal({ project: PROJECT, id: made.id, opened: made, values: { ...transmittalValues(made), ...changes }, by });
  await edit(asha, { remarks: 'Two sets' });
  await assert.rejects(edit(ravi, { purpose: 'For information' }), isOvertaken(/Somebody else has changed this transmittal/));
  assert.deepEqual([stored(made.id).remarks, stored(made.id).purpose], ['Two sets', 'For approval']);
});

const confirm = (id, changes = {}, by = asha) =>
  acknowledgeTransmittal({
    projectId: 'gp',
    id,
    values: { acknowledgedOn: '2026-12-22', acknowledgedBy: ' R. Iyer ', acknowledgementRemarks: '', ...changes },
    by,
    today: TODAY,
  });

test('an acknowledgement is recorded once, and closes the transmittal to changes', async () => {
  const made = await make(['ga']);
  const done = await confirm(made.id);
  assert.deepEqual([done.status, done.acknowledgedBy, done.acknowledgementRecordedByName], ['Acknowledged', 'R. Iyer', 'Asha']);
  assert.equal(stored(made.id).acknowledgementRecordedBy, 'u-asha');
  await assert.rejects(confirm(made.id, { acknowledgedBy: 'Somebody' }, ravi), isOvertaken(/was acknowledged on .* by R\. Iyer\. Nothing was changed/));
  await assert.rejects(
    saveTransmittal({ project: PROJECT, id: made.id, opened: made, values: transmittalValues(made), by: ravi }),
    isOvertaken(/Take the acknowledgement back before you change it/),
  );
});

test('two people acknowledging in the same moment: one of them is told', async () => {
  const made = await make(['ga']);
  meanwhile(() => confirm(made.id, { acknowledgedBy: 'First' }, ravi));
  await assert.rejects(confirm(made.id, { acknowledgedBy: 'Second' }), isOvertaken(/by First/));
  assert.equal(stored(made.id).acknowledgedBy, 'First');
});

test('an acknowledgement before the day it was sent is refused by the date on record', async () => {
  const made = await make(['ga'], { transmittalDate: '2026-12-23' });
  await assert.rejects(confirm(made.id), isOvertaken(/before the day it was sent/));
});

test('an acknowledgement recorded by mistake can be taken back, and then recorded again', async () => {
  const made = await make(['ga']);
  await confirm(made.id);
  const back = await takeBackAcknowledgement({ projectId: 'gp', id: made.id, by: ravi });
  assert.deepEqual([back.status, back.acknowledgedOn, stored(made.id).acknowledgedBy], ['Sent', '', '']);
  assert.equal(stored(made.id).acknowledgementRecordedAt, null);
  assert.equal((await takeBackAcknowledgement({ projectId: 'gp', id: made.id, by: ravi })).status, 'Sent');
  await confirm(made.id, { acknowledgedBy: 'S. Khan' });
  assert.equal(stored(made.id).acknowledgedBy, 'S. Khan');
});

test('a drawing finds the transmittals it went out on, newest first', async () => {
  const first = await make(['ga', 'fdn'], { transmittalDate: '2026-12-10' });
  const second = await make(['ga'], { transmittalDate: '2026-12-15' });
  await make(['fdn'], { transmittalDate: '2026-12-16' });
  assert.deepEqual((await loadTransmittalsOf('gp', 'b1:ga')).map(({ id }) => id), [second.id, first.id]);
  assert.deepEqual(await loadTransmittalsOf('gp', 'b1:new'), []);
});
