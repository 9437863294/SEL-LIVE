import assert from 'node:assert/strict';
import test from 'node:test';

const {
  averageApprovalDays,
  coordinateDoubt,
  correctionAsked,
  correctionWords,
  filterSurveyLog,
  groupSurveyEntries,
  hasCorrectionArrived,
  hasDraftContent,
  isSurveyStuck,
  matchesSurveyRow,
  NO_SURVEY_LOG_FILTER,
  openEntriesByItem,
  readCoordinate,
  readDrafts,
  readLocation,
  readPhotos,
  readQuantity,
  readSurveyCoverage,
  readSurveyDashboard,
  readSurveyForm,
  readSurveyLog,
  sortNewestFirst,
  splitCoordinatePair,
  surveyFilterFromLink,
  surveyFormOf,
  surveyWaitingAt,
} = await import('../src/lib/project-management-survey-records.ts');

const {
  compareByDue,
  excelDay,
  excelMoment,
  formatSpan,
  isWithinDays,
  readableFailure,
  readDate,
  readDue,
} = await import('../src/lib/project-management-jmc-desk.ts');

/* ── Fixtures ───────────────────────────────────────────────────────────────────────────────── */

const at = (iso) => ({ toDate: () => new Date(iso) });

const entry = (id, overrides = {}) => ({
  id,
  boqItemId: 'item-1',
  boqSlNo: '4.2',
  description: 'Excavation in hard rock',
  unit: 'Cum',
  boqQty: 100,
  budgetPrice: 50,
  surveyedQty: 110,
  remarks: '',
  surveyedBy: 'u1',
  surveyedByName: 'Surveyor One',
  createdAt: at('2026-12-10T10:00:00'),
  status: 'Pending',
  currentStepIndex: 0,
  currentStepName: 'Verification',
  assignees: ['u2'],
  actionLogs: [],
  projectId: 'p1',
  mappingId: 'm1',
  ...overrides,
});

const form = (overrides = {}) => ({
  quantity: '1250.5',
  remarks: '',
  latitude: '',
  longitude: '',
  accuracyM: null,
  capturedAt: null,
  ...overrides,
});

const draft = (overrides = {}) => ({
  entryId: 'entry-1',
  quantity: '12',
  remarks: '',
  latitude: '',
  longitude: '',
  accuracyM: null,
  capturedAt: null,
  photos: [],
  savedAt: '2026-12-22T10:00:00.000Z',
  ...overrides,
});

/* ── What is typed ──────────────────────────────────────────────────────────────────────────── */

test('a quantity is read with its grouping commas, and refused when it is not a number', () => {
  assert.deepEqual(readQuantity('1,25,000.5'), { value: 125000.5, problem: '' });
  assert.deepEqual(readQuantity(' 12 '), { value: 12, problem: '' });
  assert.deepEqual(readQuantity('0'), { value: 0, problem: '' });
  assert.deepEqual(readQuantity(''), { value: null, problem: '' });
  for (const wrong of ['12.5.1', '12 m', '1e5', 'abc', '.', '--4']) {
    const reading = readQuantity(wrong);
    assert.equal(reading.value, null, wrong);
    assert.match(reading.problem, /digits/, wrong);
  }
  assert.match(readQuantity('-4').problem, /below 0/);
});

test('coordinates are held to their own limits', () => {
  assert.equal(readCoordinate('28.613939', 'latitude').value, 28.613939);
  assert.equal(readCoordinate('77.2°', 'longitude').value, 77.2);
  assert.match(readCoordinate('91', 'latitude').problem, /-90 and 90/);
  assert.equal(readCoordinate('91', 'longitude').value, 91);
  assert.match(readCoordinate('181', 'longitude').problem, /-180 and 180/);
  assert.match(readCoordinate('28 36 50 N', 'latitude').problem, /decimal degrees/);
});

test('a pair copied from a map is split, anything else is left alone', () => {
  assert.deepEqual(splitCoordinatePair('28.613939, 77.209023'), ['28.613939', '77.209023']);
  assert.deepEqual(splitCoordinatePair('28.6 77.2'), ['28.6', '77.2']);
  assert.equal(splitCoordinatePair('28.613939'), null);
  assert.equal(splitCoordinatePair('28.6, 77.2, 14'), null);
  assert.equal(splitCoordinatePair('north, east'), null);
});

test('a point that looks swapped or far away is questioned, not refused', () => {
  assert.equal(coordinateDoubt(28.6, 77.2), '');
  assert.match(coordinateDoubt(77.2, 28.6), /swapped/);
  assert.match(coordinateDoubt(0, 0), /outside India/);
});

test('the form names what stops it being sent', () => {
  assert.deepEqual(readSurveyForm(form()), { quantity: 1250.5, location: null, problems: {} });
  assert.match(readSurveyForm(form({ quantity: '' })).problems.quantity, /Enter the quantity/);
  assert.match(readSurveyForm(form({ latitude: '28.6' })).problems.longitude, /longitude too/);
  assert.match(readSurveyForm(form({ longitude: '77.2' })).problems.latitude, /latitude too/);
  const pointed = readSurveyForm(form({ latitude: '28.6', longitude: '77.2', accuracyM: 8, capturedAt: '2026-12-23T05:00:00.000Z' }));
  assert.deepEqual(pointed.problems, {});
  assert.deepEqual(pointed.location, {
    latitude: 28.6,
    longitude: 77.2,
    accuracyM: 8,
    capturedAt: '2026-12-23T05:00:00.000Z',
  });
});

/* ── Drafts ─────────────────────────────────────────────────────────────────────────────────── */

test('drafts come back as they were kept, and damaged ones are left out', () => {
  const stored = JSON.stringify({
    'item-1': draft({ photos: [{ name: 'a.jpg', url: 'https://x/a.jpg', path: 'a' }, { name: 'b.jpg', url: 'blob:1' }] }),
    'item-2': { quantity: '4' },
    'item-3': null,
  });
  const drafts = readDrafts(stored);
  assert.deepEqual(Object.keys(drafts), ['item-1']);
  assert.equal(drafts['item-1'].entryId, 'entry-1');
  // A picture that never reached Storage has no link another phone could open.
  assert.deepEqual(drafts['item-1'].photos, [{ name: 'a.jpg', url: 'https://x/a.jpg', path: 'a' }]);
  assert.deepEqual(readDrafts(null), {});
  assert.deepEqual(readDrafts('{not json'), {});
  assert.deepEqual(readDrafts('[1]'), {});
});

test('an empty draft is not worth keeping', () => {
  assert.equal(hasDraftContent(draft({ quantity: ' ' })), false);
  assert.equal(hasDraftContent(draft()), true);
  assert.equal(hasDraftContent(draft({ quantity: '', photos: [{ name: 'a', url: 'https://x', path: 'a' }] })), true);
});

test('stored photos and locations are read defensively', () => {
  assert.deepEqual(readPhotos(undefined), []);
  assert.deepEqual(readPhotos([{ url: 'https://x/a.jpg' }]), [{ name: 'Photo', url: 'https://x/a.jpg', path: '' }]);
  assert.equal(readLocation(undefined), null);
  assert.equal(readLocation({ latitude: 'x', longitude: 77 }), null);
  assert.equal(readLocation({ latitude: 120, longitude: 77 }), null);
  assert.deepEqual(readLocation({ latitude: 28.6, longitude: 77.2 }), {
    latitude: 28.6,
    longitude: 77.2,
    accuracyM: null,
    capturedAt: null,
  });
});

/* ── Entries ────────────────────────────────────────────────────────────────────────────────── */

test('the newest open entry of an item is the one shown, whatever order they arrive in', () => {
  const older = entry('older', { createdAt: at('2026-12-01T10:00:00') });
  const newer = entry('newer', { createdAt: at('2026-12-20T10:00:00') });
  const closed = entry('closed', { createdAt: at('2026-12-22T10:00:00'), status: 'Approved' });
  for (const order of [[older, newer, closed], [newer, closed, older]]) {
    assert.equal(openEntriesByItem(order).get('item-1').id, 'newer');
  }
  assert.equal(openEntriesByItem([closed]).size, 0);
});

test('entries sort newest first, and one without its date yet counts as just made', () => {
  const ids = sortNewestFirst([
    entry('a', { createdAt: at('2026-12-01T10:00:00') }),
    entry('b', { createdAt: null }),
    entry('c', { createdAt: at('2026-12-20T10:00:00') }),
  ]).map((row) => row.id);
  assert.deepEqual(ids, ['b', 'c', 'a']);
});

/* ── The record list ────────────────────────────────────────────────────────────────────────── */

test('the record list filters by state, result and text', () => {
  const row = (overrides) => ({
    boqSlNo: '4.2',
    description: 'Excavation in hard rock',
    surveyedQty: null,
    isInReview: false,
    hasDraft: false,
    classification: 'Not Surveyed',
    ...overrides,
  });
  const all = { search: '', classification: '', state: '' };
  assert.equal(matchesSurveyRow(row(), all), true);
  assert.equal(matchesSurveyRow(row(), { ...all, state: 'todo' }), true);
  assert.equal(matchesSurveyRow(row({ isInReview: true }), { ...all, state: 'todo' }), false);
  assert.equal(matchesSurveyRow(row({ surveyedQty: 0 }), { ...all, state: 'certified' }), true);
  assert.equal(matchesSurveyRow(row({ hasDraft: true }), { ...all, state: 'draft' }), true);
  assert.equal(matchesSurveyRow(row(), { ...all, search: 'HARD' }), true);
  assert.equal(matchesSurveyRow(row(), { ...all, search: 'steel' }), false);
  assert.equal(matchesSurveyRow(row(), { ...all, classification: 'Variation Required' }), false);
});

test('coverage is a share of the BOQ value, and says so when there are no prices', () => {
  const rows = [
    { boqQty: 10, budgetPrice: 100, surveyedQty: 9, isInReview: false },
    { boqQty: 30, budgetPrice: 100, surveyedQty: null, isInReview: true },
    { boqQty: 0, budgetPrice: Number.NaN, surveyedQty: null, isInReview: false },
  ];
  assert.deepEqual(readSurveyCoverage(rows), {
    items: 3,
    certifiedItems: 1,
    inReviewItems: 1,
    todoItems: 1,
    totalValue: 4000,
    certifiedValue: 1000,
    certifiedPct: 25,
  });
  assert.equal(readSurveyCoverage([]).certifiedPct, null);
});

/* ── The log and the reports ────────────────────────────────────────────────────────────────── */

test('the log filters by status, stage, surveyor, dates and text, and survives missing fields', () => {
  const entries = [
    entry('a'),
    entry('b', { status: 'Approved', currentStepName: '', surveyedByName: 'Surveyor Two', createdAt: at('2026-12-15T23:30:00') }),
    entry('c', { boqSlNo: undefined, description: undefined, surveyedByName: undefined }),
  ];
  const ids = (filter) => filterSurveyLog(entries, { ...NO_SURVEY_LOG_FILTER, ...filter }).map((row) => row.id);
  assert.deepEqual(ids({}), ['a', 'b', 'c']);
  assert.deepEqual(ids({ status: 'Approved' }), ['b']);
  assert.deepEqual(ids({ stage: 'Verification' }), ['a', 'c']);
  assert.deepEqual(ids({ surveyor: 'Not recorded' }), ['c']);
  assert.deepEqual(ids({ search: 'rock' }), ['a', 'b']);
  // The last day is included to its end.
  assert.deepEqual(ids({ from: '2026-12-11', to: '2026-12-15' }), ['b']);
});

test('each list the dashboard opens holds exactly what it counted', () => {
  const now = new Date('2026-12-23T12:00:00');
  const entries = [
    entry('late', { deadline: at('2026-12-20T12:00:00') }),
    entry('inTime', { deadline: at('2026-12-30T12:00:00') }),
    entry('nobody', { assignees: [] }),
    // Written before assignees were kept.
    entry('noField', { assignees: undefined }),
    entry('gone', { status: 'In Progress', currentStepIndex: 5, assignees: [], deadline: at('2026-12-01T12:00:00') }),
    entry('correct', { status: 'Needs Correction' }),
    // Finished surveys need nobody, whatever they still carry.
    entry('done', { status: 'Approved', currentStepIndex: -1, assignees: [], deadline: at('2026-12-01T12:00:00') }),
  ];
  const ids = (where, stepCount = 2) =>
    filterSurveyLog(entries, surveyFilterFromLink(where), stepCount, now).map((row) => row.id);
  assert.deepEqual(ids('overdue'), ['late', 'gone']);
  assert.deepEqual(ids('unowned'), ['nobody', 'noField', 'gone']);
  assert.deepEqual(ids('removed'), ['gone']);
  assert.deepEqual(ids('correction'), ['correct']);

  const figures = readSurveyDashboard(entries, 2, now);
  assert.equal(figures.overdue, ids('overdue').length);
  assert.equal(figures.unowned, ids('unowned').length);
  assert.equal(figures.stranded, ids('removed').length);
  assert.equal(figures.byStatus['Needs Correction'], ids('correction').length);

  // A link that names nothing we know shows everything; so does the plain address.
  assert.equal(ids('something else').length, entries.length);
  assert.equal(ids('').length, entries.length);
  // While the stages could not be read, none of them can be called removed.
  assert.deepEqual(filterSurveyLog(entries, surveyFilterFromLink('removed')), []);
});

test('the log counts what is open, late, approved and rejected', () => {
  const now = new Date('2026-12-23T12:00:00');
  const figures = readSurveyLog(
    [
      entry('late', { deadline: at('2026-12-20T12:00:00') }),
      entry('open', { deadline: at('2026-12-30T12:00:00') }),
      entry('closedLate', { status: 'Approved', deadline: at('2026-12-01T12:00:00') }),
      entry('refused', { status: 'Rejected' }),
    ],
    now,
  );
  assert.deepEqual(figures, { entries: 4, inReview: 2, overdue: 1, approved: 1, rejected: 1 });
});

test('entries are added up by surveyor without a NaN from a missing price', () => {
  const rows = groupSurveyEntries(
    [entry('a'), entry('b', { status: 'Approved', budgetPrice: undefined }), entry('c', { surveyedByName: 'Surveyor Two', status: 'Rejected' })],
    (row) => row.surveyedByName,
  );
  assert.deepEqual(rows, [
    { id: 'Surveyor One', name: 'Surveyor One', entries: 2, inReview: 1, approved: 1, rejected: 0, value: 5000 },
    { id: 'Surveyor Two', name: 'Surveyor Two', entries: 1, inReview: 0, approved: 0, rejected: 1, value: 5000 },
  ]);
});

/* ── The desk ───────────────────────────────────────────────────────────────────────────────── */

test('the dashboard says where the open surveys are, and which nobody can act on', () => {
  const now = new Date('2026-12-23T12:00:00');
  const figures = readSurveyDashboard(
    [
      entry('a', { deadline: at('2026-12-22T10:00:00') }),
      entry('b', { status: 'In Progress', currentStepIndex: 1, createdAt: at('2026-12-01T10:00:00') }),
      // The workflow lost its third stage while this one was there.
      entry('c', { status: 'In Progress', currentStepIndex: 2, assignees: [] }),
      entry('d', { status: 'Rejected', currentStepIndex: -1, createdAt: at('2026-11-02T10:00:00') }),
    ],
    2,
    now,
  );
  assert.deepEqual(figures.byStep, [1, 1]);
  assert.equal(figures.open, 3);
  assert.equal(figures.stranded, 1);
  assert.equal(figures.unowned, 1);
  assert.equal(figures.overdue, 1);
  assert.equal(figures.oldestOpenDays, 22);
  assert.equal(figures.byStatus.Rejected, 1);
  assert.equal(figures.approvedPct, 0);
  assert.deepEqual(figures.months.map((month) => month.key), ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  assert.equal(figures.months[4].count, 1);
  assert.equal(figures.months[5].count, 3);
});

test('only the latest approved survey of an item is compared with the BOQ', () => {
  const now = new Date('2026-12-23T12:00:00');
  const approved = { status: 'Approved', currentStepIndex: -1 };
  const figures = readSurveyDashboard(
    [
      entry('old', { ...approved, surveyedQty: 80, appliedAt: at('2026-11-20T10:00:00') }),
      entry('new', { ...approved, surveyedQty: 130, appliedAt: at('2026-12-20T10:00:00') }),
      entry('other', { ...approved, boqItemId: 'item-2', surveyedQty: 100, appliedAt: at('2026-12-21T10:00:00') }),
    ],
    2,
    now,
  );
  assert.equal(figures.approvedItems, 2);
  assert.equal(figures.above, 1);
  assert.equal(figures.aboveValue, 1500);
  assert.equal(figures.below, 0);
  assert.equal(figures.same, 1);
  assert.equal(figures.months[5].value, 10000);
  assert.equal(readSurveyDashboard([], 2, now).approvedPct, null);
});

test('the average time to certify counts only what was certified', () => {
  assert.equal(
    averageApprovalDays([
      entry('a', { status: 'Approved', createdAt: at('2026-12-01T00:00:00'), appliedAt: at('2026-12-03T00:00:00') }),
      entry('b', { status: 'Approved', createdAt: at('2026-12-01T00:00:00'), appliedAt: at('2026-12-06T00:00:00') }),
      entry('c'),
    ]),
    3.5,
  );
  assert.equal(averageApprovalDays([entry('c')]), null);
});

test('stored dates are read in every shape, and a plain day stays that day', () => {
  assert.equal(readDate('2026-12-23').getDate(), 23);
  assert.equal(readDate({ seconds: 1763337600 }).getTime(), 1763337600 * 1000);
  assert.equal(readDate(at('2026-12-23T10:00:00')).getHours(), 10);
  for (const nothing of [undefined, null, '', 'soon', {}, { toDate: () => { throw new Error('x'); } }]) {
    assert.equal(readDate(nothing), null);
  }
});

test('a deadline reads as time left, or as how late it is', () => {
  const now = new Date('2026-12-23T12:00:00');
  assert.equal(readDue(null, now).text, 'No time limit');
  assert.deepEqual(
    [readDue('2026-12-23T15:00:00', now).state, readDue('2026-12-23T15:00:00', now).text],
    ['today', 'Due in 3 hours'],
  );
  assert.equal(readDue('2026-12-28T12:00:00', now).text, 'Due in 5 days');
  assert.equal(readDue('2026-12-23T11:59:00', now).text, 'Overdue by 1 minute');
  assert.deepEqual(
    [null, '2026-12-23T15:00:00', '2026-12-20T12:00:00'].map((deadline) => readDue(deadline, now).short),
    ['No limit', 'In 3 hours', '3 days late'],
  );
  assert.equal(readDue('2026-12-20T12:00:00', now).state, 'overdue');
  assert.equal(formatSpan(47 * 3600_000), '47 hours');
  assert.equal(formatSpan(48 * 3600_000), '2 days');
});

test('the desk lists the most urgent first, and those without a limit last', () => {
  const row = (id, due, raised) => ({ id, due: due ? new Date(due) : null, raised: raised ? new Date(raised) : null });
  const ids = [
    row('none-new', null, '2026-12-20'),
    row('later', '2026-12-30', '2026-12-01'),
    row('none-old', null, '2026-12-01'),
    row('late', '2026-12-20', '2026-12-10'),
  ]
    .sort(compareByDue)
    .map((item) => item.id);
  assert.deepEqual(ids, ['late', 'later', 'none-old', 'none-new']);
});

test('a day range includes both its ends', () => {
  assert.equal(isWithinDays(at('2026-12-23T23:59:00'), '2026-12-23', '2026-12-23'), true);
  assert.equal(isWithinDays(at('2026-12-24T00:01:00'), '', '2026-12-23'), false);
  assert.equal(isWithinDays(undefined, '', ''), true);
  assert.equal(isWithinDays(undefined, '2026-12-01', ''), false);
  // Given the wrong way round, the same range.
  assert.equal(isWithinDays(at('2026-12-10T09:00:00'), '2026-12-23', '2026-12-01'), true);
  assert.equal(isWithinDays(at('2026-12-24T09:00:00'), '2026-12-23', '2026-12-01'), false);
});

test('a date reaches the spreadsheet as the day and time read on the wall', () => {
  // Late at night and early in the morning are where a UTC clock falls on another day.
  for (const clock of ['2026-12-23T00:10:00', '2026-12-23T23:50:00']) {
    assert.equal(excelDay(clock).toISOString(), '2026-12-23T00:00:00.000Z');
    assert.equal(excelMoment(clock).toISOString(), `${clock}.000Z`);
  }
  assert.equal(excelDay('2026-12-23').toISOString(), '2026-12-23T00:00:00.000Z');
  assert.equal(excelDay(undefined), null);
  assert.equal(excelMoment('soon'), null);
});

test('a failure is put in words, never as a code', () => {
  const coded = (code) => Object.assign(new Error(`FirebaseError: ${code}`), { code });
  assert.match(readableFailure(coded('permission-denied'), 'x'), /right to do this/);
  assert.match(readableFailure(coded('firestore/unavailable'), 'x'), /connection dropped/);
  assert.match(readableFailure(new TypeError('Failed to fetch'), 'x'), /connection dropped/);
  assert.equal(readableFailure(coded('invalid-argument'), 'Not saved'), 'Not saved');
  assert.equal(readableFailure(new Error("Cannot read properties of undefined (reading 'id')"), 'Not saved'), 'Not saved');
  assert.equal(readableFailure(new Error('This survey entry no longer exists.'), 'x'), 'This survey entry no longer exists.');
  assert.equal(readableFailure(undefined, 'Not saved'), 'Not saved');
});

/* ── Sent back, and stuck ───────────────────────────────────────────────────────────────────── */

const photo = (name) => ({ name, url: `https://files.test/${name}`, path: `survey/${name}` });

test('a survey sent back waits for its surveyor, at no stage and past no time', () => {
  const now = new Date('2026-12-23T12:00:00');
  const back = entry('back', {
    status: 'Needs Correction',
    currentStepIndex: -1,
    assignees: ['u1'],
    deadline: at('2026-12-01T12:00:00'),
  });
  assert.equal(surveyWaitingAt(back), 'Surveyor One, to correct it');
  assert.equal(surveyWaitingAt({ ...back, surveyedByName: '' }), 'The surveyor, to correct it');
  assert.equal(surveyWaitingAt(entry('a')), 'Verification');
  assert.equal(surveyWaitingAt(entry('a', { status: 'Approved' })), '');

  const figures = readSurveyDashboard([back, entry('a')], 2, now);
  assert.equal(figures.open, 2);
  assert.equal(figures.atStages, 1);
  assert.equal(figures.byStatus['Needs Correction'], 1);
  assert.equal(figures.overdue + figures.unowned + figures.stranded, 0);
  assert.deepEqual(figures.byStep, [1, 0]);
  assert.equal(readSurveyLog([back], now).overdue, 0);
  assert.deepEqual(filterSurveyLog([back], { ...NO_SURVEY_LOG_FILTER, stage: 'Verification' }), []);

  const row = { boqSlNo: '4.2', description: '', surveyedQty: null, isInReview: true, hasDraft: false, classification: 'Match' };
  const filter = { search: '', classification: '', state: 'correction' };
  assert.equal(matchesSurveyRow({ ...row, needsCorrection: true }, filter), true);
  assert.equal(matchesSurveyRow({ ...row, needsCorrection: false }, filter), false);
});

test('the surveyor sees what was asked for last', () => {
  const log = (action, comment, userName) => ({ action, comment, userName, stepName: 'Verification', timestamp: at('2026-12-20T10:00:00') });
  const back = entry('back', {
    actionLogs: [log('Needs Correction', 'First', 'One'), log('Corrected', '', 'S'), log('Needs Correction', ' Second ', 'Two')],
  });
  assert.equal(correctionAsked(back).comment, 'Second');
  assert.equal(correctionAsked(back).userName, 'Two');
  assert.equal(correctionAsked(entry('a')), null);
  assert.equal(correctionAsked(entry('a', { actionLogs: undefined })), null);
});

test('a correction says what it replaced, and nothing when it changed nothing', () => {
  const before = entry('back', {
    remarks: 'Rock at 2 m',
    photos: [photo('a.jpg'), photo('b.jpg')],
    location: { latitude: 20.29, longitude: 85.82, accuracyM: 8, capturedAt: '2026-12-10T10:00:00.000Z' },
  });
  const same = {
    surveyedQty: 110,
    remarks: 'Rock at 2 m',
    photos: readPhotos(before.photos),
    location: readLocation(before.location),
  };
  assert.equal(correctionWords(before, same), '');
  const words = correctionWords(before, {
    surveyedQty: 95.5,
    remarks: '',
    photos: [photo('b.jpg'), photo('c.jpg'), photo('d.jpg')],
    location: null,
  });
  assert.equal(
    words,
    'Quantity 95.5 Cum, was 110. Remarks changed, were “Rock at 2 m”. 2 photos added. 1 photo taken off. Location taken off, was 20.29, 85.82.',
  );
  assert.equal(correctionWords(entry('plain'), { ...same, photos: [], location: null }), 'Remarks added.');
  const opened = surveyFormOf(before);
  assert.equal(opened.quantity, '110');
  assert.equal(opened.latitude, '20.29');

  // The answer was lost, not the survey: sent again, it is known as the same correction.
  const arrived = { ...before, surveyedQty: 95.5, status: 'Pending', actionLogs: [{ action: 'Corrected', userId: 'u1' }] };
  assert.equal(hasCorrectionArrived(arrived, { ...same, surveyedQty: 95.5 }, 'u1'), true);
  assert.equal(hasCorrectionArrived(arrived, { ...same, surveyedQty: 95.5 }, 'u9'), false);
  assert.equal(hasCorrectionArrived(arrived, same, 'u1'), false);
  assert.equal(hasCorrectionArrived({ ...arrived, status: 'Needs Correction' }, { ...same, surveyedQty: 95.5 }, 'u1'), false);
});

test('a survey is stuck at a stage that is gone, or with people who have left', () => {
  const people = [{ id: 'u2', status: 'Active' }, { id: 'u3', status: 'Inactive' }];
  assert.equal(isSurveyStuck(entry('a'), 2, people), false);
  assert.equal(isSurveyStuck(entry('a', { assignees: [] }), 2, people), true);
  assert.equal(isSurveyStuck(entry('a', { assignees: ['u3'] }), 2, people), true);
  assert.equal(isSurveyStuck(entry('a', { currentStepIndex: 2 }), 2, people), true);
  assert.equal(isSurveyStuck(entry('a', { status: 'Needs Correction', assignees: [] }), 2, people), false);
  assert.equal(isSurveyStuck(entry('a', { status: 'Approved', assignees: [] }), 2, people), false);
  const now = new Date('2026-12-23T12:00:00');
  const left = [entry('left', { assignees: ['u3'] })];
  assert.equal(readSurveyDashboard(left, 2, now, people).unowned, 1);
  assert.equal(filterSurveyLog(left, surveyFilterFromLink('unowned'), 2, now, people).length, 1);
});
