// The project's document library: filters, sorting, what a document can be linked to, the upload form
// and the workbook (src/lib/project-management-mdl-documents.ts).

import assert from 'node:assert/strict';
import test from 'node:test';

const {
  boqTargets,
  documentMatches,
  documentOptions,
  documentProblems,
  documentSheet,
  indentTargets,
  nameKey,
  NO_DOCUMENT_FILTERS,
  sortDocuments,
  uploadedOn,
} = await import('../src/lib/project-management-mdl-documents.ts');

const at = (date) => ({ toDate: () => date, toMillis: () => date.getTime() });

const record = (id, changes = {}) => ({
  id,
  projectMappingId: 'p1',
  category: 'QC Certificate',
  linkedType: 'None',
  linkedId: '',
  linkedLabel: '',
  fileName: `${id}.pdf`,
  fileUrl: `https://files.example/${id}?token=secret`,
  storagePath: `project-management/documents/x/${id}`,
  mimeType: 'application/pdf',
  fileSize: 2048,
  remarks: '',
  uploadedBy: 'u1',
  uploadedByName: 'Asha Rao',
  uploadedAt: at(new Date(2026, 10, 5, 0, 30)),
  ...changes,
});

const matching = (documents, filters) =>
  documents.filter((entry) => documentMatches(entry, { ...NO_DOCUMENT_FILTERS, ...filters })).map((entry) => entry.id);

test('the day is the reader’s own, and nothing when the record does not say', () => {
  // Half past midnight here is still the day before in UTC, east of Greenwich.
  assert.equal(uploadedOn(record('a')), '2026-11-05');
  assert.equal(uploadedOn(record('a', { uploadedAt: at(new Date(2026, 10, 5, 23, 59)) })), '2026-11-05');
  assert.equal(uploadedOn(record('a', { uploadedAt: undefined })), '');
  assert.equal(uploadedOn(record('a', { uploadedAt: at(new Date(Number.NaN)) })), '');
});

test('a search finds a document by its file, link, remark, category or uploader, words in any order', () => {
  const documents = [
    record('bolts', { linkedType: 'BOQ Item', linkedId: 'b12', linkedLabel: '12 — Foundation bolts M36', remarks: 'Batch 4' }),
    record('call', { category: 'Inspection Report', uploadedByName: 'Vikram Shah', remarks: undefined }),
  ];
  assert.deepEqual(matching(documents, { q: 'm36 foundation' }), ['bolts']);
  assert.deepEqual(matching(documents, { q: 'BATCH' }), ['bolts']);
  assert.deepEqual(matching(documents, { q: 'inspection vikram' }), ['call']);
  assert.deepEqual(matching(documents, { q: '  ' }), ['bolts', 'call']);
  assert.deepEqual(matching(documents, { q: 'undefined' }), []);
});

test('filters by kind of file, by link and by person', () => {
  const documents = [
    record('plan', { fileName: 'plan.DWG', uploadedBy: 'u2' }),
    record('sheet', { fileName: 'sheet.xlsx', linkedType: 'Indent', linkedId: 'i1', linkedLabel: 'IND/7' }),
    // Saved before documents could be linked.
    record('old', { linkedType: undefined }),
  ];
  assert.deepEqual(matching(documents, { family: 'cad' }), ['plan']);
  assert.deepEqual(matching(documents, { linkedType: 'Indent' }), ['sheet']);
  assert.deepEqual(matching(documents, { linkedType: 'None' }), ['plan', 'old']);
  assert.deepEqual(matching(documents, { uploadedBy: 'u2' }), ['plan']);
  assert.deepEqual(matching(documents, { uploadedBy: 'u1', family: 'pdf' }), ['old']);
});

test('the filters offer only what is there, and a person under the name used last', () => {
  const options = documentOptions([
    record('a', { uploadedByName: 'Asha Rao-Iyer' }),
    record('b', { fileName: 'b.zip', uploadedByName: 'Asha Rao' }),
    record('c', { linkedType: 'BOQ Item', uploadedBy: 'u9', uploadedByName: '' }),
    record('d', { uploadedBy: '' }),
  ]);
  assert.deepEqual(options.families, ['pdf', 'archive']);
  assert.deepEqual(options.linkedTypes, ['None', 'BOQ Item']);
  assert.deepEqual(options.uploaders, [
    { id: 'u1', name: 'Asha Rao-Iyer' },
    { id: 'u9', name: 'Name not recorded' },
  ]);
});

test('sorted by any column; what has no value stays last either way', () => {
  const documents = [
    record('Sheet 10', { fileSize: 10 }),
    record('sheet 2', { fileSize: 0 }),
    record('Annexure', { fileSize: 300, uploadedAt: undefined }),
  ];
  const ids = (key, direction = 'asc') => sortDocuments(documents, key, direction).map((entry) => entry.id);
  assert.deepEqual(ids('newest'), ['Sheet 10', 'sheet 2', 'Annexure']);
  assert.deepEqual(ids('name'), ['Annexure', 'sheet 2', 'Sheet 10']);
  assert.deepEqual(ids('size'), ['Sheet 10', 'Annexure', 'sheet 2']);
  assert.deepEqual(ids('size', 'desc'), ['Annexure', 'Sheet 10', 'sheet 2']);
  assert.deepEqual(ids('uploaded', 'desc').at(-1), 'Annexure');
});

test('BOQ items and indents as things to link to', () => {
  const items = boqTargets([
    { id: 'b10', 'BOQ SL No': 10, Description: 'Conductor', 'ERP SL NO': 'E77' },
    { id: 'b2', 'BOQ SL No': '2', Description: ' Tower stubs ', 'Scope 1': 'Line A' },
    { id: 'plain', 'SL. No.': '3' },
    { id: 'bare' },
  ]);
  assert.deepEqual(
    items.map(({ id, label }) => [id, label]),
    [
      ['bare', 'Untitled item'],
      ['b2', '2 — Tower stubs'],
      ['plain', '3'],
      ['b10', '10 — Conductor'],
    ],
  );
  assert.match(items[3].words, /E77/);
  assert.match(items[1].words, /Line A/);
  assert.deepEqual(
    indentTargets([{ id: 'x', indentNumber: 'IND/9' }, { id: 'y', indentNumber: 'IND/10' }, { id: 'z' }]).map(({ label }) => label),
    ['z', 'IND/10', 'IND/9'],
  );
});

test('what the form still needs, in its own order', () => {
  const fields = (values, count) =>
    documentProblems({ category: '', linkedType: 'None', target: null, remarks: '', ...values }, count).map(({ field }) => field);
  assert.deepEqual(fields({}, 0), ['files', 'category']);
  assert.deepEqual(fields({ category: 'Other' }, 2), []);
  assert.deepEqual(fields({ category: 'Other', linkedType: 'Indent' }, 1), ['target']);
  assert.deepEqual(fields({ category: 'Other', linkedType: 'Indent', target: { id: 'i1', label: 'IND/1' } }, 1), []);
  assert.equal(nameKey(' GA Drawing.PDF '), nameKey('ga drawing.pdf'));
});

test('the workbook: dates as dates, sizes as numbers, and no link that opens the file', () => {
  const { columns, rows } = documentSheet([
    record('bolts', { linkedType: 'BOQ Item', linkedId: 'b12', linkedLabel: '12 — Foundation bolts', fileSize: 1536 }),
    record('odd', { fileName: 'README', fileSize: 12, uploadedAt: undefined, remarks: undefined }),
    record('unknown', { fileSize: undefined }),
  ]);
  assert.deepEqual(rows[0], {
    file: 'bolts.pdf',
    category: 'QC Certificate',
    type: 'PDF',
    size: 2,
    linkedTo: 'BOQ item',
    link: '12 — Foundation bolts',
    remarks: '',
    by: 'Asha Rao',
    on: new Date('2026-11-05T00:00:00Z'),
  });
  assert.equal(rows[1].type, '');
  assert.equal(rows[1].size, 1);
  assert.equal(rows[1].on, null);
  assert.equal(rows[1].linkedTo, '');
  assert.equal(rows[2].size, null);
  assert.deepEqual(Object.keys(rows[0]).sort(), columns.map(({ key }) => key).sort());
  assert.doesNotMatch(JSON.stringify(rows), /token|https/);
});
