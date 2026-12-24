// What saving a drawing writes (src/lib/project-management-mdl-save.ts): checks, laying an edit over a
// record that moved on, and the stored shapes of an edit, a vendor collection and a bulk change.
//
// The records below are abstract fixtures, not drawing data.

import assert from 'node:assert/strict';
import test from 'node:test';

const { computeMdlDrawingStage, countVisibleRevisions } = await import('../src/lib/mdl.ts');
const { STANDARD_PM_CHECKS } = await import('../src/lib/project-management-checks.ts');
const {
  approvalConcerns,
  bulkEditedSubDrawing,
  collectedSubDrawing,
  collectionChanges,
  collectionFormValues,
  collectionProblems,
  collectionWarnings,
  drawingChanges,
  drawingFormChanged,
  drawingFormValues,
  drawingProblems,
  drawingWarnings,
  editedSubDrawing,
  formRounds,
  mergeDrawingEdit,
  needsVendorFile,
  ownDrawingFields,
  planBulkChange,
  refuseApproval,
  storedRounds,
} = await import('../src/lib/project-management-mdl-save.ts');

const TODAY = '2026-12-23';
const NOW = '2026-12-22T20:15:00.000Z'; // already the 23rd in India
const BY = { id: 'u9', name: 'Editor' };

const stored = (fields = {}) => ({
  id: 's1',
  title: 'GA',
  docNo: 'D1',
  drawingNo: 'N1',
  plannedStartDate: '',
  plannedEndDate: '',
  revisions: [
    { round: 'R0', submissionDate: '2026-11-01', status: 'Under Review', comments: '', commentsDate: '', fileUrl: 'u0', fileName: 'r0.pdf', filePath: 'p0' },
    { round: 'R1', submissionDate: '', comments: '', commentsDate: '' },
    { round: 'R2', submissionDate: '', comments: '', commentsDate: '' },
    { round: 'R3', submissionDate: '', comments: '', commentsDate: '' },
  ],
  approveDate: '',
  status: 'In Progress',
  remark: '',
  firstSubmittedOn: '2026-11-01',
  createdAt: '2026-10-01T00:00:00.000Z',
  createdBy: 'u1',
  createdByName: 'First',
  ...fields,
});
const edit = (values, change) => ({ ...values, ...change });
const editRound = (values, round, change) => ({
  ...values,
  revisions: values.revisions.map((revision) => (revision.round === round ? { ...revision, ...change } : revision)),
});

const names = (rounds) => rounds.map((revision) => revision.round);
const STANDARD = ['R0', 'R1', 'R2', 'R3'];
const EVERY_ROUND = [...STANDARD, 'R4', 'R5', 'R6', 'R7', 'R8', 'R9'];

test('the form has every round, each stored one in its own place', () => {
  const rounds = formRounds([{ round: 'R0', submissionDate: '2026-01-01', status: 'Rejected', fileUrl: 'u' }, { round: 'R5', status: 'Approved' }]);
  assert.deepEqual(names(rounds), EVERY_ROUND);
  assert.deepEqual([rounds[0].fileUrl, rounds[5].status], ['u', 'Approved']);
  assert.deepEqual(names(formRounds(undefined)), EVERY_ROUND);
  assert.deepEqual(names(formRounds([{ round: 'R12', status: 'Rejected' }])), [...EVERY_ROUND, 'R12'], 'one it does not offer is kept');
});

test('a record keeps its four rounds, and gets later ones only as they are used', () => {
  const values = drawingFormValues(stored());
  assert.deepEqual(ownDrawingFields(undefined, values).revisions, stored().revisions, 'an old record is written back as it was');
  assert.deepEqual(names(ownDrawingFields(undefined, drawingFormValues(undefined)).revisions), STANDARD);
  assert.deepEqual(names(ownDrawingFields(undefined, editRound(values, 'R5', { submissionDate: '2026-12-20' })).revisions), [...STANDARD, 'R4', 'R5']);
  assert.deepEqual(names(storedRounds(editRound(values, 'R4', { commentsDate: '2026-12-20' }).revisions)), [...STANDARD, 'R4'], 'whatever is filled in');
  assert.deepEqual(names(storedRounds([{ round: 'R0', status: 'Rejected' }])), ['R0']);
});

test('after R3 comes R4, and so on to R9', () => {
  const sentBack = (last) => formRounds(EVERY_ROUND.slice(0, last + 1).map((round) => ({ round, submissionDate: '2026-12-01', status: 'Rejected' })));
  assert.equal(countVisibleRevisions(sentBack(3)), 5);
  assert.equal(countVisibleRevisions(sentBack(9)), 10);
  assert.equal(countVisibleRevisions(formRounds(undefined)), 1);
});

test('what stops a save: title, planned dates, their order, and a round without its drawing', () => {
  const blank = drawingFormValues(undefined);
  const fields = (values, options) => drawingProblems(values, { isSub: false, visibleRounds: 1, pickedRounds: new Set(), ...options }).map((p) => p.field);
  assert.deepEqual(fields(blank), ['plannedStartDate', 'plannedEndDate']);
  assert.deepEqual(fields(blank, { isSub: true }), ['title'], 'a sub-drawing needs only its name');
  assert.deepEqual(fields(edit(blank, { plannedStartDate: '2026-12-10', plannedEndDate: '2026-12-01' })), ['plannedEndDate']);

  const submitted = editRound(edit(blank, { title: 'GA' }), 'R0', { submissionDate: '2026-12-01' });
  assert.deepEqual(fields(submitted, { isSub: true }), ['file-R0']);
  assert.deepEqual(fields(submitted, { isSub: true, pickedRounds: new Set(['R0']) }), []);
  assert.deepEqual(fields(editRound(submitted, 'R0', { fileUrl: 'u' }), { isSub: true }), []);
});

test('dates that look like a slip are pointed out without stopping the save', () => {
  const values = drawingFormValues(stored());
  const warned = (v) => drawingWarnings(v, TODAY).map((w) => w.field);
  assert.deepEqual(warned(values), []);
  assert.deepEqual(warned(editRound(values, 'R0', { commentsDate: '2026-10-01' })), ['commentsDate-R0']);
  assert.deepEqual(warned(editRound(values, 'R1', { submissionDate: '2026-10-05' })), ['submissionDate-R1']);
  assert.deepEqual(warned(editRound(values, 'R1', { submissionDate: '2027-01-01' })), ['submissionDate-R1']);
  assert.deepEqual(warned(edit(values, { status: 'Approved' })), ['approveDate']);
  assert.deepEqual(warned(edit(values, { approveDate: '2026-12-01' })), ['approveDate']);
  assert.deepEqual(warned(edit(values, { status: 'Approved', approveDate: '2026-12-01' })), []);
});

test('a round with its drawing but no date is pointed out, because it does not count as submitted', () => {
  const values = drawingFormValues(stored());
  const warned = (v, picked = []) => drawingWarnings(v, TODAY, new Set(picked)).map((w) => w.field);
  assert.deepEqual(warned(values, ['R1']), ['submissionDate-R1'], 'a file picked and not sent yet');
  assert.deepEqual(warned(editRound(values, 'R1', { fileUrl: 'u1' })), ['submissionDate-R1']);
  assert.deepEqual(warned(editRound(values, 'R1', { status: 'Under Review' })), ['submissionDate-R1']);
  assert.deepEqual(warned(editRound(values, 'R1', { submissionDate: '2026-12-20' }), ['R1']), []);
});

test('an overall status that contradicts the last round is pointed out', () => {
  const values = drawingFormValues(stored());
  const message = (v) => drawingWarnings(v, TODAY).find((w) => w.field === 'status')?.message;
  assert.equal(message(values), undefined);
  assert.match(message(editRound(values, 'R0', { status: 'Approved with Comments' })), /^R0 is Approved with Comments, but the overall status is In Progress/);
  assert.match(message(edit(editRound(values, 'R0', { status: 'Rejected' }), { status: 'Approved' })), /^R0 is Rejected/);
  assert.equal(message(editRound(values, 'R0', { status: 'Rejected' })), undefined);

  // Sent again after a rejection, with the overall status left behind.
  const rejected = edit(editRound(values, 'R0', { status: 'Rejected' }), { status: 'Rejected' });
  assert.equal(message(rejected), undefined);
  assert.match(message(editRound(rejected, 'R1', { submissionDate: '2026-12-20' })), /^R1 is with the client, but the overall status is still Rejected/);
});

test('approving: Settings › Checks says so about a drawing never submitted, and about one’s own', () => {
  const levels = (submission, own) => ({ ...STANDARD_PM_CHECKS, submissionBeforeApproval: submission, ownDrawingApproval: own });
  const before = drawingFormValues(stored({ assignedToId: BY.id, revisions: [] }));
  const approved = edit(before, { status: 'Approved' });
  const said = (from, to, checks, options) =>
    approvalConcerns(from, to, { checks, userId: BY.id, ...options }).map(({ check, level }) => `${check}: ${level}`);

  assert.deepEqual(said(before, approved, levels('warn', 'stop')), ['submissionBeforeApproval: warn', 'ownDrawingApproval: stop']);
  assert.deepEqual(said(before, approved, levels('off', 'off')), []);
  assert.deepEqual(said(before, edit(before, { status: 'Approved with Comments' }), levels('stop', 'off')), ['submissionBeforeApproval: stop']);
  assert.deepEqual(said(before, edit(before, { status: 'Rejected' }), levels('stop', 'stop')), [], 'only about an approval');
  assert.deepEqual(said(approved, edit(approved, { status: 'Approved with Comments', remark: 'x' }), levels('stop', 'stop')), [], 'one approved already can be corrected');

  // A date or a file is a submission; one just picked is on its way.
  for (const round of [{ submissionDate: '2026-12-01' }, { fileUrl: 'u' }, { filePath: 'p' }]) {
    assert.deepEqual(said(before, editRound(approved, 'R0', round), levels('stop', 'off')), []);
  }
  assert.deepEqual(said(before, approved, levels('stop', 'off'), { pickedRounds: new Set(['R0']) }), []);
  assert.deepEqual(said(before, editRound(approved, 'R0', { comments: 'fine by phone' }), levels('stop', 'off')), ['submissionBeforeApproval: stop']);

  // Handed over, or taken, in the same save.
  assert.deepEqual(said(before, edit(approved, { assignedToId: 'u2' }), levels('off', 'warn')), ['ownDrawingApproval: warn']);
  const theirs = drawingFormValues(stored({ assignedToId: 'u2' }));
  assert.deepEqual(said(theirs, edit(theirs, { status: 'Approved', assignedToId: BY.id }), levels('off', 'warn')), ['ownDrawingApproval: warn']);
  assert.deepEqual(said(theirs, edit(theirs, { status: 'Approved' }), levels('off', 'stop')), []);
});

test('approving: a stop refuses the save and says why, a warning does not', () => {
  const before = drawingFormValues(stored({ assignedToId: BY.id, revisions: [] }));
  const approved = edit(before, { status: 'Approved' });
  const save = (checks) => () => refuseApproval(before, approved, { checks: { ...STANDARD_PM_CHECKS, ...checks }, userId: BY.id });
  assert.doesNotThrow(save({ submissionBeforeApproval: 'warn', ownDrawingApproval: 'warn' }));
  assert.throws(save({ submissionBeforeApproval: 'stop' }), /never submitted to the client, so it cannot be approved/);
  assert.throws(save({ submissionBeforeApproval: 'stop', ownDrawingApproval: 'stop' }), /cannot be approved.* somebody else has to approve it/);
});

test('an edit is laid over what is stored now: other people’s fields survive', () => {
  const opened = drawingFormValues(stored());
  // This person sets the comments; meanwhile somebody else moved the status and sent R1.
  const mine = editRound(edit(opened, { remark: 'mine' }), 'R0', { comments: 'Increase the slab', commentsDate: '2026-12-02' });
  const now = drawingFormValues(
    stored({
      status: 'Rejected',
      drawingNo: 'N2',
      revisions: [
        { round: 'R0', submissionDate: '2026-11-01', status: 'Rejected', comments: '', commentsDate: '', fileUrl: 'u0', fileName: 'r0.pdf', filePath: 'p0' },
        { round: 'R1', submissionDate: '2026-12-20', status: 'Under Review', comments: '', commentsDate: '', fileUrl: 'u1', fileName: 'r1.pdf', filePath: 'p1' },
        { round: 'R2', submissionDate: '' },
        { round: 'R3', submissionDate: '' },
      ],
    }),
  );
  const saved = mergeDrawingEdit(opened, mine, now);
  assert.equal(saved.remark, 'mine');
  assert.equal(saved.status, 'Rejected');
  assert.equal(saved.drawingNo, 'N2');
  assert.deepEqual(
    [saved.revisions[0].status, saved.revisions[0].comments, saved.revisions[0].commentsDate],
    ['Rejected', 'Increase the slab', '2026-12-02'],
  );
  assert.equal(saved.revisions[1].fileUrl, 'u1', 'the round somebody else sent is kept');
});

test('on the same field the later save wins, and a file moves as one', () => {
  const opened = drawingFormValues(stored());
  const mine = editRound(edit(opened, { status: 'Approved' }), 'R0', { fileUrl: 'new', fileName: 'new.pdf', filePath: 'np' });
  const saved = mergeDrawingEdit(opened, mine, drawingFormValues(stored({ status: 'Rejected' })));
  assert.equal(saved.status, 'Approved');
  assert.deepEqual([saved.revisions[0].fileUrl, saved.revisions[0].fileName, saved.revisions[0].filePath], ['new', 'new.pdf', 'np']);
});

test('what somebody else cleared meanwhile stays cleared', () => {
  const opened = drawingFormValues(stored());
  const [first, ...rest] = stored().revisions;
  const cleared = { ...first };
  for (const field of ['fileUrl', 'fileName', 'filePath', 'status']) delete cleared[field];
  const saved = mergeDrawingEdit(opened, edit(opened, { remark: 'x' }), drawingFormValues(stored({ revisions: [cleared, ...rest] })));
  assert.deepEqual([saved.revisions[0].fileUrl, saved.revisions[0].status, saved.remark], [undefined, undefined, 'x']);
});

test('a request for a replacement is only touched when it was changed on the form', () => {
  const opened = drawingFormValues(stored());
  const now = drawingFormValues(stored({ recollectionRequested: { requestedOn: '2026-12-01', reason: 'scale' } }));
  const kept = mergeDrawingEdit(opened, edit(opened, { remark: 'x' }), now);
  assert.deepEqual([kept.recollectFromVendor, kept.recollectReason], [true, 'scale']);
  const asked = mergeDrawingEdit(opened, edit(opened, { recollectFromVendor: true, recollectReason: 'dims' }), drawingFormValues(stored()));
  assert.deepEqual([asked.recollectFromVendor, asked.recollectReason], [true, 'dims']);
});

test('a saved sub-drawing keeps its history, its vendor copies and its first submission date', () => {
  const before = stored({
    collection: { receivedOn: '2026-10-20', fileUrl: 'v' },
    previousCollections: [{ receivedOn: '2026-10-01' }],
    assignedToId: 'gone',
    assignedToName: 'Left Us',
  });
  const values = drawingFormValues(before);
  const after = editedSubDrawing({ id: 's1', stored: before, values: edit(values, { title: ' GA drawing ' }), assigneeName: undefined, by: BY, nowIso: NOW, today: TODAY });
  assert.equal(after.title, 'GA drawing');
  assert.deepEqual(after.collection, before.collection);
  assert.deepEqual(after.previousCollections, before.previousCollections);
  assert.deepEqual([after.firstSubmittedOn, after.createdBy, after.updatedBy], ['2026-11-01', 'u1', 'u9']);
  assert.equal(after.assignedToName, 'Left Us', 'somebody no longer in the directory keeps their name');

  const unassigned = editedSubDrawing({ id: 's1', stored: before, values: edit(values, { assignedToId: '' }), assigneeName: undefined, by: BY, nowIso: NOW, today: TODAY });
  assert.equal('assignedToId' in unassigned, false);
  assert.equal('assignedToName' in unassigned, false);
});

test('a replacement request is dated on the reader’s own day, keeps its age, and ends with approval', () => {
  const values = edit(drawingFormValues(stored()), { recollectFromVendor: true, recollectReason: ' wrong scale ' });
  const save = (record, v) => editedSubDrawing({ id: 's1', stored: record, values: v, assigneeName: undefined, by: BY, nowIso: NOW, today: TODAY });
  const asked = save(stored(), values);
  assert.deepEqual(asked.recollectionRequested, { requestedOn: TODAY, reason: 'wrong scale', afterRound: 'R0', requestedBy: 'u9', requestedByName: 'Editor' });
  const again = save({ ...asked, recollectionRequested: { ...asked.recollectionRequested, requestedOn: '2026-12-01', requestedBy: 'u2', requestedByName: 'Two' } }, values);
  assert.deepEqual([again.recollectionRequested.requestedOn, again.recollectionRequested.requestedBy], ['2026-12-01', 'u2']);
  assert.equal('recollectionRequested' in save(asked, edit(values, { status: 'Approved' })), false);
});

test('an item’s own drawing takes its first submission from the earliest round, once', () => {
  const values = editRound(editRound(drawingFormValues(undefined), 'R1', { submissionDate: '2026-03-01' }), 'R0', { submissionDate: '2026-02-01' });
  assert.equal(ownDrawingFields(undefined, values).firstSubmittedOn, '2026-02-01');
  assert.equal(ownDrawingFields({ firstSubmittedOn: '2026-01-15' }, values).firstSubmittedOn, '2026-01-15');
  assert.equal('firstSubmittedOn' in ownDrawingFields(undefined, drawingFormValues(undefined)), false);
  assert.equal('subDrawings' in ownDrawingFields(undefined, values), false);
});

test('collecting from the vendor: the copy it replaces stays on the record', () => {
  const held = { receivedOn: '2026-10-20', vendorName: 'Acme', fileUrl: 'v1', fileName: 'v1.pdf', filePath: 'vp1' };
  const collect = (record, values) => collectedSubDrawing({ stored: record, values: { receivedOn: '2026-12-20', vendorName: 'Acme', remark: '', ...values }, by: BY, nowIso: NOW });

  const first = collect(stored({ status: 'Pending' }), { file: { fileUrl: 'a', fileName: 'a.pdf', filePath: 'ap' } });
  assert.equal(first.status, 'In Progress');
  assert.equal(first.previousCollections, undefined);
  assert.equal(first.collection.receivedByName, 'Editor');

  const details = collect(stored({ collection: held }), { remark: ' partial ' });
  assert.deepEqual([details.collection.fileUrl, details.collection.remark], ['v1', 'partial']);
  assert.equal(details.previousCollections, undefined, 'changing only the details replaces nothing');
  assert.equal(details.status, 'In Progress');

  const newer = collect(stored({ collection: held }), { file: { fileUrl: 'b', fileName: 'b.pdf', filePath: 'bp' } });
  assert.deepEqual(newer.previousCollections, [held]);

  const replacement = collect(stored({ status: 'Rejected', collection: held, recollectionRequested: { requestedOn: '2026-12-01' } }), { file: { fileUrl: 'c', fileName: 'c.pdf', filePath: 'cp' } });
  assert.deepEqual(replacement.previousCollections, [held]);
  assert.equal('recollectionRequested' in replacement, false);
  assert.equal(replacement.status, 'Rejected', 'the client’s verdict is not changed by collecting');
});

test('a replacement is ready for review as the first copy was, until a later round goes out', () => {
  const file = { fileUrl: 'c', fileName: 'c.pdf', filePath: 'cp' };
  const collect = (record, receivedOn, values = { file }) =>
    collectedSubDrawing({ stored: record, values: { receivedOn, vendorName: 'Acme', remark: '', ...values }, by: BY, nowIso: NOW });
  const [r0, ...later] = stored().revisions;
  const sentBack = stored({
    collection: { receivedOn: '2026-10-20', fileUrl: 'v1' },
    recollectionRequested: { requestedOn: '2026-11-15' },
    revisions: [{ ...r0, status: 'Resubmission Required' }, ...later],
  });
  assert.equal(computeMdlDrawingStage(sentBack, true), 'Re-collect from Vendor');

  // On the day the last round went out, which the dates alone could not tell apart.
  const replaced = collect(sentBack, '2026-11-01');
  assert.equal(replaced.collection.afterRound, 'R0');
  assert.equal(computeMdlDrawingStage(replaced, true), 'Ready for Review');
  assert.equal(computeMdlDrawingStage(replaced, false), 'Ready for Review', 'whatever became of its order');
  assert.equal(computeMdlDrawingStage(collect(replaced, '2026-11-02', {}), true), 'Ready for Review', 'after a correction of its details too');

  const submitted = { ...replaced, revisions: [replaced.revisions[0], { round: 'R1', submissionDate: '2026-12-01' }] };
  assert.equal(computeMdlDrawingStage(submitted, true), 'With Client');
  assert.equal(computeMdlDrawingStage({ ...submitted, status: 'Approved' }, true), 'Approved');
  assert.equal(computeMdlDrawingStage({ ...replaced, recollectionRequested: { requestedOn: '2026-12-02' } }, true), 'Re-collect from Vendor');

  // The first copy answers no round.
  assert.equal('afterRound' in collect(stored(), '2026-12-01').collection, false);
});

test('a collection needs its date, and its file when none is held or a fresh one was asked for', () => {
  const held = { receivedOn: '2026-10-20', fileUrl: 'v1' };
  assert.deepEqual(
    [stored(), stored({ collection: { receivedOn: '2026-10-20' } }), stored({ collection: held }), stored({ collection: held, recollectionRequested: { requestedOn: '2026-12-01' } })].map(needsVendorFile),
    [true, true, false, true],
  );
  const fields = (values, file) => collectionProblems(values, file).map((problem) => problem.field);
  assert.deepEqual(fields({ receivedOn: '' }, { needsFile: true, hasFile: false }), ['receivedOn', 'file']);
  assert.deepEqual(fields({ receivedOn: '2026-12-20' }, { needsFile: true, hasFile: true }), []);
  assert.deepEqual(fields({ receivedOn: '2026-12-20' }, { needsFile: false, hasFile: false }), []);
});

test('the collection form opens on the copy held, and afresh for a new one', () => {
  const held = { receivedOn: '2026-10-20', vendorName: 'Zed', remark: 'sheet 3 to come', fileUrl: 'v1' };
  const asked = { requestedOn: '2026-12-10' };
  assert.deepEqual(collectionFormValues(stored(), ['Acme', 'Zed'], TODAY), { receivedOn: TODAY, vendorName: 'Acme', remark: '' });
  assert.deepEqual(collectionFormValues(stored({ collection: held }), ['Acme'], TODAY), {
    receivedOn: '2026-10-20',
    vendorName: 'Zed',
    remark: 'sheet 3 to come',
  });
  assert.deepEqual(
    collectionFormValues(stored({ collection: held, recollectionRequested: asked }), ['Acme'], TODAY),
    { receivedOn: TODAY, vendorName: 'Zed', remark: '' },
    'not the date and the remark of the copy that was sent back',
  );
  const warning = (receivedOn, fields) => collectionWarnings({ receivedOn }, stored(fields), TODAY).map(({ message }) => message);
  assert.deepEqual([warning(TODAY), warning(''), warning('2026-12-01')], [[], [], []]);
  assert.match(warning('2026-12-24')[0], /in the future/);
  assert.match(warning('2026-12-09', { recollectionRequested: asked })[0], /before the fresh copy was asked for/);
  assert.deepEqual(warning('2026-12-10', { recollectionRequested: asked }), []);
});

test('the activity log says what a collection changed, a new file under an old name included', () => {
  const before = stored({ status: 'Pending', collection: { receivedOn: '2026-10-20', vendorName: 'Acme', fileUrl: 'v1', fileName: 'ga.pdf' } });
  const after = { ...before, status: 'In Progress', collection: { ...before.collection, receivedOn: '2026-12-20', fileUrl: 'v2' } };
  assert.deepEqual(collectionChanges(before, after), {
    receivedFromVendor: { from: '2026-10-20', to: '2026-12-20' },
    status: { from: 'Pending', to: 'In Progress' },
    vendorDrawing: { from: 'ga.pdf', to: 'ga.pdf (new copy)' },
  });
  assert.deepEqual(collectionChanges(undefined, stored({ collection: { receivedOn: '2026-12-20' } })).receivedFromVendor, { from: '', to: '2026-12-20' });
  assert.deepEqual(collectionChanges(before, before), {});
});

test('a bulk change touches only what it sets', () => {
  const before = stored({ assignedToId: 'u1', assignedToName: 'One', plannedStartDate: '2026-01-01' });
  const dated = bulkEditedSubDrawing(before, { plannedStartDate: '2026-12-01', plannedEndDate: '2026-12-31' }, BY, NOW);
  assert.deepEqual([dated.plannedStartDate, dated.plannedEndDate, dated.assignedToId], ['2026-12-01', '2026-12-31', 'u1']);
  const moved = bulkEditedSubDrawing(before, { assignee: { id: 'u2', name: 'Two' } }, BY, NOW);
  assert.deepEqual([moved.assignedToName, moved.plannedStartDate], ['Two', '2026-01-01']);
  assert.equal('assignedToId' in bulkEditedSubDrawing(before, { assignee: null }, BY, NOW), false);
});

test('a bulk change says which drawings it will touch, leave alone and refuse', () => {
  const target = (id, fields = {}) => ({ id, sub: stored(), plannedStartDate: '2026-12-10', plannedEndDate: '2026-12-20', assigneeId: 'u1', ...fields });
  const ids = (plan) => [plan.apply, plan.same, plan.refused.map((entry) => entry.target)].map((list) => list.map((entry) => entry.id));
  const targets = [target('a'), target('b', { assigneeId: 'u2' }), target('own', { sub: null, assigneeId: '' })];
  assert.deepEqual(ids(planBulkChange(targets, { assignee: { id: 'u2', name: 'Two' } })), [['a'], ['b'], ['own']]);
  assert.deepEqual(ids(planBulkChange(targets, { assignee: null })), [['a', 'b'], [], ['own']]);

  const dated = [target('ok'), target('late', { plannedStartDate: '2027-01-05', plannedEndDate: '' }), target('done', { plannedEndDate: '2026-12-31' }), target('own', { sub: null, plannedStartDate: '', plannedEndDate: '' })];
  const plan = planBulkChange(dated, { plannedEndDate: '2026-12-31' });
  assert.deepEqual(ids(plan), [['ok'], ['done'], ['late', 'own']]);
  assert.match(plan.refused[0].reason, /before the planned start/);
  assert.match(plan.refused[1].reason, /both/);
});

test('the activity log says what changed, people by name, files by name', () => {
  const before = drawingFormValues(stored({ assignedToId: 'u1' }));
  const after = editRound(edit(before, { assignedToId: 'u2', status: 'Rejected' }), 'R0', { status: 'Rejected', fileUrl: 'u9', fileName: 'r0b.pdf' });
  assert.deepEqual(drawingChanges(before, after, (id) => `name ${id}`), {
    assignedTo: { from: 'name u1', to: 'name u2' },
    'R0 status': { from: 'Under Review', to: 'Rejected' },
    'R0 drawing': { from: 'r0.pdf', to: 'r0b.pdf' },
    status: { from: 'In Progress', to: 'Rejected' },
  });
  assert.equal(drawingFormChanged(before, { ...before }), false);
  assert.equal(drawingFormChanged(before, after), true);
});
