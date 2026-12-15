import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTowerImportRows,
  planTowerImportOrder,
  towerImportRecognisedColumns,
  towerImportTemplate,
} from '../src/lib/project-management-tower-import.ts';
import {
  lineFollowsTowerNumbers,
  parseTowerSequence,
  sequencesForNewTowers,
} from '../src/lib/project-management-tower-progress.ts';

/* ── Location No in the tower schedule import (2026-12-02) ─────────────────────────────────── */

test('a Location No column is read beside Tower No, under any of its usual headings', () => {
  for (const heading of ['Location No', 'Loc No', 'Loc. No', 'Location Number', 'Tower Location No', 'LOC']) {
    const result = parseTowerImportRows([[heading, 'Tower No', 'Location'], ['12', 'T-037', 'Village ABC']]);
    assert.deepEqual(result.issues, [], heading);
    assert.equal(result.towers[0].locationNo, '12', heading);
    assert.equal(result.towers[0].towerNo, 'T-037', heading);
    assert.equal(result.towers[0].location, 'Village ABC', `${heading}: plain "Location" stays the village`);
    assert.equal(result.columnMap.locationNo, heading);
  }
});

test('a schedule numbered only by Loc No still imports it as the tower number', () => {
  const result = parseTowerImportRows([['Loc No', 'Type'], ['T-001', 'DA']]);
  assert.deepEqual(result.issues, []);
  assert.equal(result.towers[0].towerNo, 'T-001');
  assert.equal('locationNo' in result.towers[0], false);
  assert.equal(result.columnMap.towerNo, 'Loc No');
  assert.equal(result.columnMap.locationNo, undefined);
});

test('a repeated Location No is a row error, within the file and against the project', () => {
  const result = parseTowerImportRows(
    [
      ['Location No', 'Tower No'],
      ['1', 'T-001'],
      ['2', 'T-002'],
      ['2', 'T-003'],
      ['7', 'T-004'],
      ['', 'T-005'],
    ],
    [],
    undefined,
    ['7'],
  );
  assert.deepEqual(
    result.towers.map((tower) => tower.towerNo),
    ['T-001', 'T-002', 'T-005'],
  );
  assert.deepEqual(
    result.issues.map((issue) => `${issue.row} ${issue.towerNo}: ${issue.message}`),
    [
      '4 T-003: Location No 2 is also on row 3 of this file.',
      '5 T-004: Location No 7 is already used by another tower.',
    ],
  );
  assert.equal(result.duplicates.length, 0, 'not a skipped duplicate tower — an error to fix');
});

test('the result keeps the file’s order, with each tower’s row (the user, 2026-12-14: "as i upload")', () => {
  const result = parseTowerImportRows([
    ['Loc No', 'Tower No'],
    ['10', 'T-003'],
    ['', 'T-050'],
    ['2', 'T-020'],
    ['2A', 'T-021'],
  ]);
  assert.deepEqual(
    result.towers.map((tower) => `${tower.locationNo ?? '-'}:${tower.towerNo}`),
    ['10:T-003', '-:T-050', '2:T-020', '2A:T-021'],
  );
  assert.deepEqual(result.towerRows, [2, 3, 4, 5]);
});

/* ── The line follows the uploaded schedule (2026-12-14) ───────────────────────────────────── */

// The user's own schedule: one numbering column, named the way their sheet names it, and a route
// that no number sorts into ("BAY-1" before "15", the second circuit after it).
const SCHEDULE = [
  ['Tower Location No', 'Tower Type', 'Span To Next (m)'],
  ['Prop.1/0', 'OC+3', '60'],
  ['Prop.2/0', 'OC+3', '228'],
  ['3', 'OA+3', '202'],
  ['16', 'OC+0', '11'],
  ['BAY-1', 'CKT-1', '61'],
  ['15', 'OC+0', ''],
  ['17', 'OC+0', '62'],
  ['BAY-2', 'CKT-2', '88'],
];
const ROUTE = ['Prop.1/0', 'Prop.2/0', '3', '16', 'BAY-1', '15', '17', 'BAY-2'];

test('a first schedule goes on the line row by row', () => {
  const result = parseTowerImportRows(SCHEDULE);
  assert.deepEqual(result.towers.map((tower) => tower.towerNo), ROUTE);
  assert.equal(result.columnMap.towerNo, 'Tower Location No', 'its only numbering is the tower number');
  assert.equal(result.towers[1].spanToNextM, 228);
  const order = planTowerImportOrder(result, []);
  assert.equal(order.wholeSchedule, true);
  assert.deepEqual(order.sequences, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(order.moves, []);
});

test('a tower named again is where the line goes on from, not a second tower (2026-12-15)', () => {
  const result = parseTowerImportRows([...SCHEDULE.slice(0, 7), ['3', 'OC+0', '']]);
  assert.deepEqual(result.issues, []);
  assert.equal(result.duplicates.length, 0, 'not "already in the project"');
  assert.deepEqual(result.continues.map((entry) => `${entry.row} ${entry.message}`), ['8 The line goes on from 3 (row 4).']);
});

test('re-importing the whole schedule puts the towers already there in its order', () => {
  // As the first import left them: placed by the number in their names.
  const existing = ROUTE.map((towerNo, index) => ({ id: `id-${index}`, towerNo, sequence: parseTowerSequence(towerNo) }));
  const result = parseTowerImportRows(SCHEDULE, ROUTE);
  assert.equal(result.towers.length, 0);
  assert.equal(result.duplicates.length, ROUTE.length);
  const order = planTowerImportOrder(result, existing);
  assert.equal(order.wholeSchedule, true);
  const placed = Object.fromEntries(existing.map((tower) => [tower.towerNo, tower.sequence]));
  order.moves.forEach((move) => (placed[move.towerNo] = move.sequence));
  assert.deepEqual(
    [...ROUTE].sort((a, b) => placed[a] - placed[b]),
    ROUTE,
    'the line now reads as the file',
  );
  assert.equal(order.moves.some((move) => move.towerNo === 'Prop.1/0'), false, 'a tower already in place is not rewritten');
});

test('a schedule with a new tower among the old ones puts it at its row', () => {
  const known = ROUTE.filter((towerNo) => towerNo !== '15');
  const existing = known.map((towerNo, index) => ({ id: `id-${index}`, towerNo, sequence: index + 1 }));
  const result = parseTowerImportRows(SCHEDULE, known);
  const order = planTowerImportOrder(result, existing);
  assert.deepEqual(result.towers.map((tower) => tower.towerNo), ['15']);
  assert.deepEqual(order.sequences, [6], '15 takes row 6 of the route');
  assert.deepEqual(
    order.moves.map((move) => `${move.towerNo}:${move.sequence}`),
    ['17:7', 'BAY-2:8'],
    'the towers after it move down one',
  );
});

test('a file of extra towers adds them after the last tower — or by number on a numbered line', () => {
  const fileOrdered = [
    { id: 'a', towerNo: 'Prop.1/0', sequence: 1 },
    { id: 'b', towerNo: 'BAY-1', sequence: 2 },
  ];
  const extra = parseTowerImportRows([['Tower No'], ['AP-40'], ['AP-7']], ['Prop.1/0', 'BAY-1']);
  const appended = planTowerImportOrder(extra, fileOrdered);
  assert.equal(appended.wholeSchedule, false);
  assert.deepEqual(appended.sequences, [3, 4], 'in the file’s order, after the last tower');
  assert.deepEqual(appended.moves, []);

  const numbered = [
    { id: 'a', towerNo: 'T-1', sequence: 1 },
    { id: 'b', towerNo: 'T-37', sequence: 37 },
  ];
  assert.equal(lineFollowsTowerNumbers(numbered), true);
  assert.deepEqual(sequencesForNewTowers(numbered, ['T-37A', 'T-2']), [37, 2], 'beside their numbers, as before');
  assert.equal(lineFollowsTowerNumbers(fileOrdered), false);
  assert.deepEqual(sequencesForNewTowers(fileOrdered, ['X', 'Y']), [3, 4]);
});

test('field control relabels, requires or hides the Location No column', () => {
  const required = {
    fieldControl: { tower: { locationNo: { label: 'AP No', required: true } }, update: {} },
    towerFields: [],
  };
  const result = parseTowerImportRows(
    [['AP No', 'Tower No'], ['5', 'T-005'], ['', 'T-006']],
    [],
    required,
  );
  assert.equal(result.columnMap.locationNo, 'AP No', 'the project label is a heading');
  assert.deepEqual(result.towers.map((tower) => tower.locationNo), ['5']);
  assert.match(result.issues[0].message, /AP No is required/);
  assert.ok(towerImportRecognisedColumns(required).includes('AP No (required)'));

  const template = towerImportTemplate();
  assert.equal(template.headers[0], 'Location No');
  assert.equal(template.sample[0], '1');
  const hidden = towerImportTemplate({ fieldControl: { tower: { locationNo: { visible: false } }, update: {} } });
  assert.equal(hidden.headers.includes('Location No'), false);
  assert.equal(hidden.headers[0], 'Tower No');
});
