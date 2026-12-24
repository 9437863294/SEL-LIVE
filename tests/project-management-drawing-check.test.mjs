import assert from 'node:assert/strict';
import test from 'node:test';
import {
  drawingConcerns,
  drawingRefusal,
  drawingWarning,
  isDrawingListed,
  openDrawings,
  openDrawingsBrief,
  openDrawingsText,
} from '../src/lib/project-management-drawing-check.ts';

const drawing = (fields = {}) => ({
  id: 'b1', boqItemId: 'b1', boqSlNo: '', docNo: '', drawingNo: '', revisions: [], status: 'Pending', ...fields,
});
const records = (byItem, listed = Object.keys(byItem)) => ({
  listed: new Set(listed),
  drawings: new Map(Object.entries(byItem).filter(([, record]) => record)),
});

test('an item counts as listed by the BOQ column alone, however it is typed', () => {
  assert.equal(isDrawingListed({ MDL: ' yes ' }), true);
  assert.equal(isDrawingListed({ MDL: 'YES' }), true);
  for (const item of [{ MDL: 'No' }, { MDL: '' }, {}, undefined]) assert.equal(isDrawingListed(item), false);
});

test('an item with no drawing listed is never held up', () => {
  const known = records({ b1: drawing({ status: 'Rejected' }) }, []);
  assert.deepEqual(openDrawings('b1', known), []);
  assert.deepEqual(openDrawings(undefined, records({ b1: drawing() })), []);
  assert.deepEqual(openDrawings('b9', records({ b1: drawing() })), []);
});

test('an approved drawing, with comments or without, lets the item go', () => {
  for (const status of ['Approved', 'Approved with Comments']) {
    assert.deepEqual(openDrawings('b1', records({ b1: drawing({ status }) })), []);
  }
});

test('an open drawing is named with its status', () => {
  const open = openDrawings('b1', records({ b1: drawing({ drawingNo: 'D-101', docNo: 'DOC-1', status: 'In Progress' }) }));
  assert.deepEqual(open, [{ name: 'D-101', status: 'In Progress' }]);
  assert.equal(openDrawingsText(open), 'Drawing D-101 is not approved yet (In Progress).');
  assert.equal(openDrawingsBrief(open), 'D-101: In Progress');
  const byDocNo = openDrawings('b1', records({ b1: drawing({ docNo: 'DOC-1' }) }));
  assert.equal(openDrawingsBrief(byDocNo), 'DOC-1: Pending');
});

test('an item on the list with nothing entered yet is waiting for its drawing', () => {
  const open = openDrawings('b1', records({ b1: null }));
  assert.deepEqual(open, [{ name: '', status: 'Pending' }]);
  assert.equal(openDrawingsText(open), 'Its drawing is not approved yet (Pending).');
  assert.equal(openDrawingsBrief(open), 'Pending');
});

test('with several drawings, each one that is open is named and the approved ones are not', () => {
  const subDrawings = [
    { id: 's1', title: 'Foundation layout', drawingNo: 'D-1', docNo: '', status: 'Approved' },
    { id: 's2', title: 'Schematic', drawingNo: 'D-2', docNo: '', status: 'Rejected' },
    { id: 's3', title: '', drawingNo: '', docNo: '', status: 'Pending' },
    { id: 's4', title: 'General arrangement', drawingNo: '', docNo: '', status: 'In Progress' },
  ];
  // The item itself holds no drawing: it is only the heading of the four.
  const open = openDrawings('b1', records({ b1: drawing({ subDrawings }) }));
  assert.deepEqual(open.map(({ name }) => name), ['D-2 (Schematic)', '', 'General arrangement']);
  assert.equal(openDrawingsBrief(open), 'D-2 (Schematic): Rejected; one with no number: Pending; and 1 more');
  assert.equal(
    openDrawingsText(open),
    '3 drawings are not approved yet: D-2 (Schematic): Rejected; one with no number: Pending; General arrangement: In Progress.',
  );
  // With a number of its own it is a drawing too.
  const withOwn = openDrawings('b1', records({ b1: drawing({ drawingNo: 'GA-9', status: 'In Progress', subDrawings }) }));
  assert.equal(withOwn[0].name, 'GA-9');
  assert.equal(withOwn.length, 4);
  // Every drawing approved: nothing is open.
  const done = subDrawings.map((sub) => ({ ...sub, status: 'Approved' }));
  assert.deepEqual(openDrawings('b1', records({ b1: drawing({ subDrawings: done }) })), []);
});

test('only the level Stop refuses, and it names the item, the drawing and its status', () => {
  const known = records({ b1: drawing({ drawingNo: 'D-101', status: 'In Progress' }), b2: drawing({ status: 'Approved' }) });
  const concerns = drawingConcerns(
    [
      { key: 'a', boqItemId: 'b1', itemDescription: 'Tower Structure' },
      { key: 'b', boqItemId: 'b2', itemDescription: 'Stub' },
      { key: 'c', itemDescription: 'Paint' },
    ],
    (boqItemId) => openDrawings(boqItemId, known),
  );
  assert.deepEqual(concerns, [
    { key: 'a', item: 'Tower Structure', text: 'Drawing D-101 is not approved yet (In Progress).' },
  ]);
  const found = (level) => ({ level, concerns, isUnread: false });
  assert.equal(drawingRefusal(found('stop')), 'Tower Structure: Drawing D-101 is not approved yet (In Progress).');
  assert.equal(drawingRefusal(found('warn')), '');
  assert.equal(drawingRefusal(found('off')), '');
  assert.equal(drawingRefusal({ level: 'stop', concerns: [], isUnread: false }), '');
});

test('drawings that could not be read hold a save at Stop only', () => {
  const unread = (level) => ({ level, concerns: [], isUnread: true });
  assert.match(drawingRefusal(unread('stop')), /could not be read/);
  assert.equal(drawingRefusal(unread('warn')), '');
  assert.notEqual(drawingWarning(unread('warn')), '');
  assert.equal(drawingWarning(unread('off')), '');
});

test('a long refusal names three lines and counts the others', () => {
  const concerns = ['a', 'b', 'c', 'd', 'e'].map((key) => ({ key, item: key.toUpperCase(), text: 'Its drawing is not approved yet (Pending).' }));
  const text = drawingRefusal({ level: 'stop', concerns, isUnread: false });
  assert.match(text, /^A: .* B: .* C: .* 2 more lines wait for a drawing too\.$/);
  assert.match(drawingRefusal({ level: 'stop', concerns: concerns.slice(0, 4), isUnread: false }), / 1 more line waits for a drawing too\.$/);
});

test('a warning that has been read is recognised, and a changed one is not', () => {
  const told = { level: 'warn', concerns: [{ key: 'a', item: 'Tower', text: 'Drawing D-1 is not approved yet (In Progress).' }], isUnread: false };
  assert.equal(drawingWarning({ ...told, concerns: [...told.concerns] }), drawingWarning(told));
  assert.notEqual(
    drawingWarning({ ...told, concerns: [{ key: 'a', item: 'Tower', text: 'Drawing D-1 is not approved yet (Rejected).' }] }),
    drawingWarning(told),
  );
  assert.equal(drawingWarning({ level: 'warn', concerns: [], isUnread: false }), '');
});
