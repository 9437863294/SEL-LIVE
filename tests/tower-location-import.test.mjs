import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTowerImportRows,
  towerImportRecognisedColumns,
  towerImportTemplate,
} from '../src/lib/project-management-tower-import.ts';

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

test('the result is in line order: by Location No, then towers without one', () => {
  const result = parseTowerImportRows([
    ['Loc No', 'Tower No'],
    ['10', 'T-003'],
    ['', 'T-050'],
    ['2', 'T-020'],
    ['2A', 'T-021'],
  ]);
  assert.deepEqual(
    result.towers.map((tower) => `${tower.locationNo ?? '-'}:${tower.towerNo}`),
    ['2:T-020', '2A:T-021', '10:T-003', '-:T-050'],
  );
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
