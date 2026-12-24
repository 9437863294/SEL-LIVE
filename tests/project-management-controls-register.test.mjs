import assert from 'node:assert/strict';
import test from 'node:test';

const {
  CONTROL_REGISTERS, CONTROL_REGISTER_KEYS, DEFAULT_CONTROLS_SETTINGS: DEFAULTS, describeControlChange, resolveControlsSettings,
  riskBand, validateControlRecord,
} = await import('../src/lib/project-management-controls.ts');
const {
  CONTROL_FILE_MAX_BYTES, NOT_SET, NO_CONTROL_FILTERS, RISK_BANDS, blankDraft, controlAgeDays, controlCategories, controlClosedOn,
  controlDraftNotes, controlDueWords, controlFigures, controlFileKind, controlFileProblem, controlFilterQuery, controlFormFields, controlGrade,
  controlGrades, controlOwnerKey, controlOwners, controlRaisedOn, controlSortFields, controlStatusTone, controlTimeline, countControlFilters,
  dayAfter, defaultControlSort, draftFromRecord, filterControlRecords, filtersInScope, formatFileSize, isDraftChanged, localDay, milestoneFigures, openingDraft,
  parseDraftValues, readControlFilters, rebaseControlDraft, reopenStatus, riskBandTotals, riskMatrix, safeFileName, slipWords, sortControlRecords,
} = await import('../src/lib/project-management-controls-register.ts');

const TODAY = '2026-12-23';
let sequence = 0;
const record = (register, status, values = {}, extra = {}) => {
  sequence += 1;
  const number = `${CONTROL_REGISTERS[register].prefix}-${String(sequence).padStart(3, '0')}`;
  return { id: `id${sequence}`, register, number, status, values, ownerId: null, attachments: [], history: [], revision: 1, ...extra };
};
/** Midday, so the local day is the same whatever timezone the tests run in. */
const at = (day) => new Date(`${day}T12:00:00`).toISOString();
const entry = (day, text) => ({ at: at(day), byId: 'u', byName: 'A. Rao', text });
const file = (path, extra = {}) => ({ name: `${path}.jpg`, url: `https://x/${path}`, path, size: 10, type: 'image/jpeg', ...extra });
const settingsWith = (register, fieldModes, rest = {}) => resolveControlsSettings({ registers: { [register]: { fieldModes } }, ...rest });
const numbers = (rows) => rows.map((row) => row.number);

test('every status of every register has a tone, and every band a score range that agrees with the rules', () => {
  for (const key of CONTROL_REGISTER_KEYS) {
    for (const status of CONTROL_REGISTERS[key].statuses) assert.notEqual(controlStatusTone(status), 'neutral', `${key} ${status}`);
    for (const status of CONTROL_REGISTERS[key].closed) assert.equal(controlStatusTone(status), 'success');
  }
  assert.equal(controlStatusTone('Something new'), 'neutral');
  for (const { band, scores } of RISK_BANDS) {
    for (const score of scores.split('–').map(Number)) assert.equal(riskBand(score), band, `${band} ${score}`);
  }
});

test('grades: a risk by its band, the others by their own field, milestones by none', () => {
  assert.equal(controlGrade(record('risks', 'Open', { probability: 4, impact: 4 })), 'Extreme');
  assert.equal(controlGrade(record('risks', 'Open', { probability: 4, impact: null })), null);
  assert.equal(controlGrade(record('issues', 'Open', { severity: 'High' })), 'High');
  assert.equal(controlGrade(record('safety', 'Reported', { eventType: 'Near miss' })), 'Near miss');
  assert.equal(controlGrade(record('milestones', 'Planned', {})), null);
  assert.equal(controlGrades('milestones'), null);
  assert.equal(controlGrades('issues').label, 'Priority');
  assert.equal(controlGrades('ncr').options.at(-1), 'Critical');
});

test('raised, closed and age: the date on the form first, then the history', () => {
  const issue = record('issues', 'Closed', { raisedOn: '2026-12-01' }, {
    history: [entry('2026-12-03', 'Raised'), entry('2026-12-10', 'Status: Open → Closed · Changed Resolution'), entry('2026-12-12', 'Changed Location')],
  });
  assert.equal(controlRaisedOn(issue), '2026-12-01');
  assert.equal(controlClosedOn(issue), '2026-12-10');
  assert.equal(controlAgeDays(issue, TODAY), 9);

  const risk = record('risks', 'Open', {}, { history: [entry('2026-12-20', 'Raised')] });
  assert.equal(controlRaisedOn(risk), '2026-12-20');
  assert.equal(controlClosedOn(risk), null);
  assert.equal(controlAgeDays(risk, TODAY), 3);

  // Closed twice: the last time counts. Raised already closed: that same day.
  const reopened = record('issues', 'Closed', {}, {
    history: [entry('2026-11-01', 'Raised'), entry('2026-11-05', 'Status: Open → Closed'), entry('2026-11-20', 'Status: Closed → Open'), entry('2026-12-02', 'Status: Open → Closed')],
  });
  assert.equal(controlClosedOn(reopened), '2026-12-02');
  assert.equal(controlClosedOn(record('ncr', 'Closed', {}, { history: [entry('2026-12-04', 'Raised')] })), '2026-12-04');

  const milestone = record('milestones', 'Achieved', { baselineDate: '2026-12-01', actualDate: '2026-12-05' }, { history: [entry('2026-06-01', 'Raised')] });
  assert.equal(controlClosedOn(milestone), '2026-12-05');

  // Nothing to go by, a date still to come, and a moment that cannot be read.
  assert.equal(controlAgeDays(record('risks', 'Open', {}), TODAY), null);
  assert.equal(controlAgeDays(record('issues', 'Open', { raisedOn: '2027-01-05' }), TODAY), 0);
  assert.equal(localDay('not a date'), null);
  assert.equal(localDay(undefined), null);
});

test('the closing entry is found in the words the library writes', () => {
  const before = { status: 'Open', values: {}, attachments: [] };
  const text = describeControlChange('issues', before, { status: 'Closed', values: { resolution: 'Paid' }, attachments: [file('a')] });
  const closed = record('issues', 'Closed', {}, { history: [entry('2026-12-01', 'Raised'), entry('2026-12-09', text)] });
  assert.equal(controlClosedOn(closed), '2026-12-09');
  assert.equal(reopenStatus(closed), 'Open');
});

test('a day so many days on, over the ends of months and years', () => {
  assert.equal(dayAfter(TODAY, 7), '2026-12-30');
  assert.equal(dayAfter(TODAY, 14), '2027-01-06');
  assert.equal(dayAfter('2028-02-28', 1), '2028-02-29');
  assert.equal(dayAfter('2027-02-28', 1), '2027-03-01');
  assert.equal(dayAfter(TODAY, 0), TODAY);
});

test('due dates in words', () => {
  const words = (dueDate, status = 'Open') => controlDueWords(record('issues', status, { dueDate }), TODAY, 14);
  assert.equal(words('2026-12-22'), '1 day overdue');
  assert.equal(words('2026-12-13'), '10 days overdue');
  assert.equal(words('2026-12-23'), 'Due today');
  assert.equal(words('2026-12-24'), 'Due tomorrow');
  assert.equal(words('2027-01-02'), 'Due in 10 days');
  assert.equal(words(null), 'No date');
  assert.equal(words('2026-12-01', 'Closed'), 'Closed');
  assert.equal(slipWords(0), 'On the baseline date');
  assert.equal(slipWords(1), '1 day late');
  assert.equal(slipWords(-3), '3 days early');
});

test('people: one person by login, a typed name whatever its case, and nobody', () => {
  const rows = [
    record('issues', 'Open', { owner: 'Anil Das' }, { ownerId: 'u1' }),
    record('issues', 'Open', { owner: 'Anil Das (old name)' }, { ownerId: 'u1' }),
    record('issues', 'Open', { owner: 'Contractor Engineer' }),
    record('issues', 'Open', { owner: ' contractor engineer ' }),
    record('issues', 'Open', { owner: null }),
  ];
  assert.deepEqual(controlOwners(rows), [
    { key: 'u1', name: 'Anil Das', count: 2 },
    { key: 'name:contractor engineer', name: 'Contractor Engineer', count: 2 },
  ]);
  assert.equal(controlOwnerKey(rows[4]), NOT_SET);
  assert.deepEqual(controlCategories([record('issues', 'Open', { category: 'Old one' }), record('issues', 'Open', {})], ['Client', 'Design']), ['Client', 'Design', 'Old one']);
});

test('filters: each one, together, and the search over every word', () => {
  const rows = [
    record('issues', 'Open', { title: 'Road blocked at T12', category: 'Right of way', severity: 'High', owner: 'Anil Das', dueDate: '2026-12-20' }, { ownerId: 'u1' }),
    record('issues', 'On Hold', { title: 'Drawing late', category: 'Design', severity: 'Low', owner: 'B. Sen', dueDate: '2026-12-30' }),
    record('issues', 'Closed', { title: 'Road repaired', category: 'Right of way', severity: 'High', owner: 'Anil Das', dueDate: '2026-12-01' }, { ownerId: 'u1' }),
    record('issues', 'Open', { title: 'No date yet', severity: 'Medium' }),
  ];
  const find = (filters) => numbers(filterControlRecords(rows, { ...NO_CONTROL_FILTERS, ...filters }, TODAY, 14));
  const [a, b, c, d] = numbers(rows);
  assert.deepEqual(find({}), [a, b, d], 'open ones to begin with');
  assert.deepEqual(find({ scope: 'closed' }), [c]);
  assert.deepEqual(find({ scope: 'all' }), [a, b, c, d]);
  assert.deepEqual(find({ status: 'On Hold' }), [b]);
  assert.deepEqual(find({ category: 'Right of way', scope: 'all' }), [a, c]);
  assert.deepEqual(find({ category: NOT_SET }), [d]);
  assert.deepEqual(find({ owner: 'u1' }), [a]);
  assert.deepEqual(find({ owner: 'name:b. sen' }), [b]);
  assert.deepEqual(find({ owner: NOT_SET }), [d]);
  assert.deepEqual(find({ due: 'overdue' }), [a]);
  assert.deepEqual(find({ due: 'soon' }), [b]);
  assert.deepEqual(find({ due: 'none' }), [d]);
  assert.deepEqual(find({ grade: 'High', scope: 'all' }), [a, c]);
  assert.deepEqual(find({ search: 't12  ROAD' }), [a]);
  assert.deepEqual(find({ search: b }), [b], 'by number');
  assert.deepEqual(find({ search: 'road', status: 'On Hold' }), []);
  assert.equal(countControlFilters({ ...NO_CONTROL_FILTERS, scope: 'all', search: 'x', status: 'Open', due: 'soon' }), 2);
});

test('another view drops the filters that could match nothing there', () => {
  const filters = { ...NO_CONTROL_FILTERS, status: 'On Hold', due: 'overdue', category: 'Design' };
  assert.deepEqual(filtersInScope('issues', filters, 'closed'), { ...filters, scope: 'closed', status: '', due: '' });
  assert.deepEqual(filtersInScope('issues', filters, 'all'), { ...filters, scope: 'all' });
  assert.equal(filtersInScope('issues', { ...NO_CONTROL_FILTERS, scope: 'all', status: 'Closed' }, 'open').status, '');
});

test('the address: read back what was written, ignore what is not known', () => {
  const params = (filters) => new URLSearchParams(Object.entries(controlFilterQuery(filters)).filter(([, value]) => value !== null));
  const filters = { ...NO_CONTROL_FILTERS, scope: 'all', status: 'Mitigating', category: 'Weather', owner: 'u1', due: 'soon', grade: 'High', cell: { probability: 4, impact: 3 } };
  assert.deepEqual(readControlFilters(params(filters), 'risks'), filters);
  assert.equal(params(NO_CONTROL_FILTERS).toString(), '');

  const read = (query, register = 'risks') => readControlFilters(new URLSearchParams(query), register);
  assert.deepEqual(read('status=Nonsense&due=closed&level=Awful&cell=6-1&show=what'), NO_CONTROL_FILTERS);
  assert.equal(read('cell=4-3', 'issues').cell, null, 'only risks have a matrix');
  assert.equal(read('status=Closed').scope, 'all', 'a closed status asked for by itself is shown');
  assert.equal(read('show=closed&due=overdue').due, '');
  assert.equal(read('status=Closed&show=open').scope, 'all');
});

test('sorting: blanks last both ways, serious by rank not by letter, ties by date then number', () => {
  const rows = [
    record('issues', 'Open', { severity: 'Low', dueDate: '2026-12-30' }),
    record('issues', 'Open', { severity: 'Critical', dueDate: null }),
    record('issues', 'Open', { severity: 'High', dueDate: '2026-12-25' }),
    record('issues', 'Open', { severity: 'High', dueDate: '2026-12-24' }),
  ];
  const [low, critical, high25, high24] = numbers(rows);
  const fields = controlSortFields('issues', DEFAULTS);
  const sorted = (field, direction) => numbers(sortControlRecords(rows, 'issues', { field, direction }, fields));
  assert.deepEqual(sorted('due', 'asc'), [high24, high25, low, critical]);
  assert.deepEqual(sorted('due', 'desc'), [low, high25, high24, critical]);
  assert.deepEqual(sorted('grade', 'desc'), [critical, high24, high25, low]);
  assert.deepEqual(sorted('number', 'desc'), [high24, high25, critical, low]);
  assert.deepEqual(numbers(rows), [low, critical, high25, high24], 'the list given is not changed');
  assert.deepEqual(sorted('gone', 'asc'), [low, critical, high25, high24], 'an unknown column is by number');
});

test('sort choices: only what the register holds and the settings show, with a default that exists', () => {
  for (const key of CONTROL_REGISTER_KEYS) {
    const fields = controlSortFields(key, DEFAULTS).map((field) => field.key);
    assert.equal(new Set(fields).size, fields.length);
    assert.ok(fields.includes(defaultControlSort(key, DEFAULTS).field), key);
  }
  const hidden = settingsWith('issues', { dueDate: 'hidden', owner: 'hidden' });
  const fields = controlSortFields('issues', hidden).map((field) => field.key);
  assert.ok(!fields.includes('due') && !fields.includes('owner'));
  assert.deepEqual(defaultControlSort('issues', hidden), { field: 'raised', direction: 'desc' });
  assert.ok(controlSortFields('risks', DEFAULTS).some((field) => field.key === 'score'));
});

test('figures: an even number for every register, empty ones without a division by zero', () => {
  for (const key of CONTROL_REGISTER_KEYS) {
    const figures = controlFigures(key, [], DEFAULTS, TODAY);
    assert.equal(figures.length, 8, key);
    assert.equal(new Set(figures.map((figure) => figure.key)).size, 8, key);
    for (const figure of figures) {
      assert.ok(figure.value === null || Number.isFinite(figure.value), `${key} ${figure.key}`);
      assert.equal(figure.tone, undefined, 'nothing wants attention in an empty register');
      assert.ok(!/NaN|undefined|null/.test(figure.detail), figure.detail);
    }
  }
  assert.equal(controlFigures('risks', [], settingsWith('risks', { costExposure: 'hidden' }), TODAY).length, 6);
  assert.equal(controlFigures('issues', [], settingsWith('issues', { dueDate: 'hidden' }), TODAY).length, 6);
});

test('figures: risks count what is open, and add up only open exposure', () => {
  const rows = [
    record('risks', 'Open', { probability: 5, impact: 5, costExposure: 100000, dueDate: '2026-12-01' }),
    record('risks', 'Occurred', { probability: 2, impact: 5, costExposure: 50000, dueDate: '2026-12-30' }),
    record('risks', 'Closed', { probability: 5, impact: 5, costExposure: 900000 }),
  ];
  const by = Object.fromEntries(controlFigures('risks', rows, DEFAULTS, TODAY).map((figure) => [figure.key, figure]));
  assert.equal(by.open.value, 2);
  assert.equal(by.open.detail, 'of 3 in all');
  assert.equal(by.overdue.value, 1);
  assert.equal(by.overdue.tone, 'danger');
  assert.equal(by.soon.value, 1);
  assert.equal(by.closed.detail, '33% of all');
  assert.equal(by.extreme.value, 1);
  assert.equal(by.high.value, 1);
  assert.equal(by.exposure.value, 150000);
  assert.equal(by.occurred.value, 1);
});

test('figures: safety by type, days to close, and slip', () => {
  const safety = Object.fromEntries(controlFigures('safety', [
    record('safety', 'Closed', { eventType: 'Unsafe act' }),
    record('safety', 'Reported', { eventType: 'Near miss' }),
    record('safety', 'Reported', { eventType: 'Medical treatment', lostDays: null }),
    record('safety', 'Closed', { eventType: 'Lost time injury', lostDays: 4 }),
  ], DEFAULTS, TODAY).map((figure) => [figure.key, figure]));
  assert.deepEqual([safety.unsafe.value, safety.nearMiss.value, safety.injuries.value, safety.lostTime.value], [1, 1, 1, 1]);
  assert.equal(safety.lostTime.detail, '4 days lost');
  assert.equal(safety.lostTime.tone, 'danger');

  const closed = (raisedOn, day) => record('ncr', 'Closed', { raisedOn }, { history: [entry(raisedOn, 'Raised'), entry(day, 'Status: Open → Closed')] });
  const ncr = controlFigures('ncr', [closed('2026-12-01', '2026-12-05'), closed('2026-12-01', '2026-12-10')], DEFAULTS, TODAY).find((figure) => figure.key === 'daysToClose');
  assert.equal(ncr.value, 7, 'the mean of 4 and 9, rounded');
  assert.equal(ncr.detail, 'average of 2 closed');
});

test('milestones: average slip, the latest still open, and how many were on time', () => {
  const rows = [
    record('milestones', 'Achieved', { baselineDate: '2026-10-01', actualDate: '2026-10-01' }),
    record('milestones', 'Achieved', { baselineDate: '2026-10-01', actualDate: '2026-10-21' }),
    record('milestones', 'At Risk', { baselineDate: '2026-12-01', forecastDate: '2026-12-11' }),
    record('milestones', 'Planned', { baselineDate: '2027-01-01' }),
  ];
  assert.deepEqual(milestoneFigures(rows), { averageSlip: 10, measured: 3, worst: { days: 10, number: rows[2].number }, achieved: 2, onTime: 1 });
  assert.deepEqual(milestoneFigures([]), { averageSlip: null, measured: 0, worst: null, achieved: 0, onTime: 0 });
  const by = Object.fromEntries(controlFigures('milestones', rows, DEFAULTS, TODAY).map((figure) => [figure.key, figure]));
  assert.equal(by.closed.label, 'Achieved');
  assert.equal(by.onTime.detail, 'of 2 achieved');
  assert.equal(by.worstSlip.detail, rows[2].number);
});

test('the matrix counts every scored risk once, and the bands add up to it', () => {
  const rows = [
    record('risks', 'Open', { probability: 5, impact: 1, costExposure: 10 }),
    record('risks', 'Open', { probability: 5, impact: 1, costExposure: '' }),
    record('risks', 'Open', { probability: 3, impact: 5, costExposure: 5 }),
    record('risks', 'Open', { probability: null, impact: 5 }),
    record('issues', 'Open', { severity: 'High' }),
  ];
  const matrix = riskMatrix(rows);
  assert.equal(matrix[4][0], 2);
  assert.equal(matrix[2][4], 1);
  assert.equal(matrix.flat().reduce((sum, count) => sum + count, 0), 3);
  const bands = riskBandTotals(rows);
  assert.deepEqual(bands.map(({ band, count, exposure }) => [band, count, exposure]), [['Extreme', 1, 5], ['High', 0, 0], ['Medium', 2, 10], ['Low', 0, 0]]);
});

test('reopening goes back to where it was closed from', () => {
  const closed = (text) => record('risks', 'Closed', {}, { history: [entry('2026-12-01', 'Raised'), entry('2026-12-02', text)] });
  assert.equal(reopenStatus(closed('Status: Mitigating → Closed · Changed Mitigation plan')), 'Mitigating');
  assert.equal(reopenStatus(closed('Edited')), 'Open');
  assert.equal(reopenStatus(closed('Status: Gone → Closed')), 'Open');
});

test('the form opens in the status asked for, and a milestone with its achieved date to match', () => {
  assert.deepEqual(openingDraft('risks', 'add', null, TODAY), blankDraft('risks', TODAY));

  const issue = record('issues', 'On Hold', { title: 'Late cement', resolution: 'Another supplier' });
  assert.deepEqual(openingDraft('issues', 'edit', issue, TODAY), draftFromRecord(issue));
  const closing = openingDraft('issues', 'close', issue, TODAY);
  assert.equal(closing.status, 'Closed');
  assert.equal(closing.values.resolution, 'Another supplier');

  const planned = record('milestones', 'On Track', { title: 'Charging', baselineDate: '2026-12-01' });
  assert.equal(openingDraft('milestones', 'close', planned, TODAY).values.actualDate, TODAY);
  const dated = record('milestones', 'On Track', { baselineDate: '2026-12-01', actualDate: '2026-12-05' });
  assert.equal(openingDraft('milestones', 'close', dated, TODAY).values.actualDate, '2026-12-05');

  const achieved = record('milestones', 'Achieved', { baselineDate: '2026-12-01', actualDate: '2026-12-05' }, {
    history: [entry('2026-11-01', 'Raised'), entry('2026-12-05', 'Status: At Risk → Achieved')],
  });
  const reopened = openingDraft('milestones', 'reopen', achieved, TODAY);
  assert.equal(reopened.status, 'At Risk');
  assert.equal(reopened.values.actualDate, '');
  // Editing leaves both as they are, and says so when they disagree.
  assert.equal(openingDraft('milestones', 'edit', achieved, TODAY).values.actualDate, '2026-12-05');
  assert.match(controlDraftNotes('milestones', 'On Track', dated.values, TODAY).actualDate, /not marked Achieved/);
  assert.equal(controlDraftNotes('milestones', 'Achieved', dated.values, TODAY).actualDate, undefined);
});

test('the form: text in, values out, and numbers however they are typed', () => {
  const blank = blankDraft('ncr', TODAY);
  assert.equal(blank.status, 'Open');
  assert.equal(blank.values.raisedOn, TODAY);
  assert.equal(blank.values.dueDate, '');
  assert.equal(blankDraft('safety', TODAY).values.eventDate, TODAY);

  const risk = record('risks', 'Open', { title: 'ROW', probability: 3, impact: 4, costExposure: 1250000 });
  const draft = draftFromRecord(risk);
  assert.equal(draft.values.probability, '3');
  assert.deepEqual(parseDraftValues('risks', draft.values).probability, 3);
  const cost = (costExposure) => parseDraftValues('risks', { costExposure }).costExposure;
  assert.equal(cost('12,50,000'), 1250000);
  assert.equal(cost(' ₹ 1 200.50 '), 1200.5);
  assert.equal(cost(''), null);
  assert.equal(cost('about 5 lakh'), 'about 5 lakh');
  assert.equal(cost('1e5'), '1e5');
  const refused = validateControlRecord('risks', { status: 'Open', values: parseDraftValues('risks', { costExposure: 'about 5 lakh' }) }, DEFAULTS);
  assert.equal(refused.costExposure, 'Enter a number.');
});

test('a form is changed only by what would be saved', () => {
  const start = draftFromRecord(record('risks', 'Open', { title: 'ROW', costExposure: 1000 }, { attachments: [file('a'), file('b')] }));
  const changed = (patch) => isDraftChanged('risks', start, { ...start, ...patch });
  assert.equal(changed({}), false);
  assert.equal(changed({ values: { ...start.values, title: ' ROW ', costExposure: '1,000', description: '  ' } }), false);
  assert.equal(changed({ attachments: [file('b'), file('a')] }), false, 'the order of files does not matter');
  assert.equal(changed({ values: { ...start.values, title: 'ROW 2' } }), true);
  assert.equal(changed({ status: 'Closed' }), true);
  assert.equal(changed({ ownerId: 'u1' }), true);
  assert.equal(changed({ attachments: [file('a')] }), true);
});

test('form fields: hidden ones out, and what closing needs marked the moment it is chosen', () => {
  const settings = settingsWith('issues', { location: 'hidden', description: 'required' });
  const keys = (status) => controlFormFields('issues', settings, status).filter((entry) => entry.required).map((entry) => entry.field.key);
  assert.ok(!controlFormFields('issues', settings, 'Open').some((entry) => entry.field.key === 'location'));
  assert.ok(keys('Open').includes('description') && !keys('Open').includes('resolution'));
  assert.ok(keys('Closed').includes('resolution'));
  const resolution = controlFormFields('issues', settings, 'Closed').find((entry) => entry.field.key === 'resolution');
  assert.deepEqual([resolution.required, resolution.toClose], [true, true]);
  // The marks agree with what the rules refuse.
  for (const key of CONTROL_REGISTER_KEYS) {
    for (const status of CONTROL_REGISTERS[key].statuses) {
      const required = controlFormFields(key, DEFAULTS, status).filter((entry) => entry.required).map((entry) => entry.field.key).sort();
      assert.deepEqual(Object.keys(validateControlRecord(key, { status, values: {} }, DEFAULTS)).sort(), required, `${key} ${status}`);
    }
  }
});

test('second looks: dates to come, dates gone by, and a forecast against its baseline', () => {
  const issue = (values, status = 'Open') => controlDraftNotes('issues', status, values, TODAY);
  assert.match(issue({ raisedOn: '2027-01-01' }).raisedOn, /still to come/);
  assert.match(issue({ raisedOn: '2026-12-10', dueDate: '2026-12-05' }).dueDate, /before the day/);
  assert.match(issue({ raisedOn: '2026-12-01', dueDate: '2026-12-05' }).dueDate, /overdue/);
  assert.deepEqual(issue({ raisedOn: '2026-12-01', dueDate: '2026-12-05' }, 'Closed'), {});
  assert.deepEqual(issue({ raisedOn: '2026-12-01', dueDate: '2027-01-05' }), {});
  const milestone = (values) => controlDraftNotes('milestones', 'Planned', values, TODAY);
  assert.match(milestone({ baselineDate: '2026-12-31', forecastDate: '2027-01-10' }).forecastDate, /10 days late against the baseline/);
  assert.match(milestone({ baselineDate: '2026-11-01' }).baselineDate, /overdue/);
  assert.match(milestone({ baselineDate: '2026-11-01', forecastDate: '2026-12-01' }).forecastDate, /overdue/);
  assert.equal(milestone({ baselineDate: '2026-11-01', forecastDate: '2027-01-10' }).baselineDate, undefined);
  assert.deepEqual(milestone({}), {});
});

test('somebody else saved first: what was typed stays, the rest is what is saved now', () => {
  const base = record('issues', 'Open', { title: 'Road', location: 'T12', description: 'Old', owner: 'Anil Das', dueDate: '2026-12-30' }, { ownerId: 'u1', attachments: [file('a'), file('b')] });
  const latest = {
    ...base,
    status: 'In Progress',
    values: { ...base.values, location: 'T14', description: 'Theirs', owner: 'B. Sen' },
    ownerId: 'u2',
    attachments: [file('b'), file('theirs')],
    revision: 2,
  };
  const typed = draftFromRecord(base);
  typed.values.description = 'Mine';
  typed.values.title = 'Road blocked';
  typed.attachments = [file('a'), file('mine')];
  const { draft, taken, kept } = rebaseControlDraft(base, latest, typed);
  assert.equal(draft.values.title, 'Road blocked', 'only I changed it');
  assert.equal(draft.values.location, 'T14', 'only they changed it');
  assert.equal(draft.values.description, 'Mine', 'both changed it');
  assert.deepEqual([draft.values.owner, draft.ownerId], ['B. Sen', 'u2'], 'a person moves with their id');
  assert.equal(draft.status, 'In Progress');
  assert.deepEqual(draft.attachments.map((entry) => entry.path), ['theirs', 'mine'], 'I removed b, they removed a');
  assert.deepEqual(taken, ['Location', 'Responsible person', 'Status', 'Photos and files']);
  assert.deepEqual(kept, ['Description']);
});

test('somebody else saved first: agreeing with them is not a clash, and my own status wins', () => {
  const base = record('risks', 'Open', { title: 'ROW', probability: 3, impact: 4, owner: 'A' });
  const latest = { ...base, status: 'Occurred', values: { ...base.values, probability: 5, owner: 'B' }, revision: 2 };
  const typed = draftFromRecord(base);
  typed.values.probability = '5';
  typed.values.owner = 'C';
  typed.ownerId = 'u3';
  typed.status = 'Mitigating';
  const result = rebaseControlDraft(base, latest, typed);
  assert.deepEqual(result.kept, ['Responsible person', 'Status']);
  assert.deepEqual(result.taken, []);
  assert.deepEqual([result.draft.status, result.draft.values.owner, result.draft.ownerId], ['Mitigating', 'C', 'u3']);

  // Nothing changed elsewhere: the draft comes through as it was.
  const same = rebaseControlDraft(base, { ...base, revision: 2 }, typed);
  assert.deepEqual(same.draft, typed);
  assert.deepEqual([same.taken, same.kept], [[], []]);
});

test('files: what may be added, and why not', () => {
  const problem = (name, size = 1000, type = '') => controlFileProblem({ name, size, type });
  assert.equal(problem('site photo.JPG'), null);
  assert.equal(problem('1000012345', 1000, 'image/jpeg'), null, 'Android gives some photos no extension');
  assert.equal(problem('report.xlsx'), null);
  assert.match(problem('clip.mp4', 1000, 'video/mp4'), /clip\.mp4.*cannot be added/);
  assert.match(problem('drawing.svg', 1000, 'image/svg+xml'), /cannot be added/);
  assert.match(problem('page.html', 1000, 'text/html'), /cannot be added/);
  assert.match(problem('photo.jpg', 0), /empty/);
  assert.equal(problem('big.pdf', CONTROL_FILE_MAX_BYTES), null);
  assert.match(problem('big.pdf', CONTROL_FILE_MAX_BYTES * 1.5), /22\.5 MB.*up to 15 MB/);
  assert.equal(formatFileSize(500), '1 KB');
  assert.equal(formatFileSize(1536 * 1024), '1.5 MB');
  assert.equal(formatFileSize(Number.NaN), '0 KB');
});

test('files: names Storage takes, and what kind each is', () => {
  assert.equal(safeFileName('Site photo (2).JPG'), 'Site_photo_2_.jpg');
  assert.equal(safeFileName('फोटो.png'), '_.png');
  assert.equal(safeFileName(''), 'file');
  assert.ok(safeFileName(`${'x'.repeat(300)}.pdf`).length < 90);
  assert.ok(!safeFileName('../../a/b.pdf').includes('/'));
  const kind = (name, type = '') => controlFileKind({ name, type });
  assert.deepEqual([kind('a.JPG'), kind('noname', 'image/png'), kind('a.heic', 'image/heic'), kind('a.pdf'), kind('a.csv'), kind('a.docx')], ['photo', 'photo', 'document', 'pdf', 'sheet', 'document']);
});

test('the timeline: newest first, one line per change, and what each entry was', () => {
  const timeline = controlTimeline(record('risks', 'Open', {}, {
    history: [
      entry('2026-12-01', 'Raised'),
      entry('2026-12-02', 'Changed Title · Added 2 files'),
      entry('2026-12-03', 'Status: Open → Closed · Changed Mitigation plan'),
      { ...entry('2026-12-04', 'Status: Closed → Mitigating'), byName: '' },
      entry('2026-12-05', 'Status: Mitigating → Occurred'),
    ],
  }));
  assert.deepEqual(timeline.map((item) => item.kind), ['status', 'reopened', 'closed', 'edited', 'raised']);
  assert.deepEqual(timeline[2].lines, ['Status: Open → Closed', 'Changed Mitigation plan']);
  assert.equal(timeline[1].by, 'Somebody');
  assert.equal(timeline[4].by, 'A. Rao');
});
