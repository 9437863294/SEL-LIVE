// Drawing transmittals: what can be sent and at which revision, the form's checks, the record as it is
// stored and read back, the acknowledgement, the list and its workbook
// (src/lib/project-management-mdl-transmittals.ts).

import assert from 'node:assert/strict';
import test from 'node:test';

const { buildRegister } = await import('../src/lib/project-management-mdl-register.ts');
const {
  acknowledgementProblems,
  copyToSend,
  daysWaiting,
  documentLine,
  earlierRecipients,
  emailsIn,
  freshLine,
  isSameTransmittal,
  joinReasons,
  lineLabel,
  MAX_LINES,
  newestFirst,
  newTransmittalValues,
  NO_TRANSMITTAL_FILTERS,
  readTransmittal,
  sendableDrawings,
  sortTransmittals,
  transmittalChanges,
  transmittalFields,
  transmittalMatches,
  transmittalNumber,
  transmittalOptions,
  transmittalProblems,
  transmittalSheet,
  transmittalValues,
  transmittalWarnings,
} = await import('../src/lib/project-management-mdl-transmittals.ts');

const TODAY = '2026-12-24';

const round = (name, submissionDate = '', status = '', file = `${name}.pdf`) => ({
  round: name,
  ...(submissionDate ? { submissionDate } : {}),
  ...(status ? { status } : {}),
  ...(file ? { fileName: file, fileUrl: `https://files.example/${file}`, filePath: `mdl/${file}` } : {}),
});
const vendorCopy = (receivedOn, file = 'vendor.pdf', more = {}) => ({
  receivedOn,
  vendorName: 'Tower Works',
  fileName: file,
  fileUrl: `https://files.example/${file}`,
  filePath: `mdl/${file}`,
  ...more,
});
const sub = (id, changes = {}) => ({
  id,
  title: `Drawing ${id}`,
  docNo: `DOC-${id}`,
  drawingNo: `DRG-${id}`,
  revisions: [],
  status: 'Pending',
  ...changes,
});
const item = (id, description, more = {}) => ({ id, Description: description, 'BOQ SL No': id.replace('i', ''), MDL: 'Yes', ...more });
const row = (boqItem, subDrawings, own = {}) => ({
  item: boqItem,
  drawing: { id: boqItem.id, docNo: '', drawingNo: '', revisions: [], status: 'Pending', subDrawings, ...own },
});

const register = (rows) => buildRegister(rows, new Map(), TODAY);
const lineOf = (record, more = {}) =>
  sendableDrawings(register([row(item('i1', 'Tower type A'), [sub('s1', record)])])).drawings[0]?.line ?? { ...more };

/* ── what can be sent ── */

test('a drawing goes out at its newest round, with that round’s own file', () => {
  const copy = copyToSend(sub('s1', { revisions: [round('R0', '2026-10-01', 'Rejected'), round('R1', '2026-11-01')] }));
  assert.equal(copy.revision, 'R1');
  assert.equal(copy.file.name, 'R1.pdf');
  assert.equal(copy.state, 'latest');
});

test('rounds after R3 are sent as any other', () => {
  const revisions = ['R0', 'R1', 'R2', 'R3', 'R4', 'R5'].map((name, index) => round(name, `2026-0${index + 1}-01`, index < 5 ? 'Rejected' : ''));
  assert.equal(copyToSend(sub('s1', { revisions })).revision, 'R5');
});

test('a round that only says Pending has not gone anywhere, so it is not what is sent', () => {
  assert.equal(copyToSend(sub('s1', { revisions: [round('R0', '', 'Pending', '')] })), null);
  const revisions = [round('R0', '2026-10-01'), round('R1', '', 'Pending', '')];
  assert.equal(copyToSend(sub('s1', { revisions })).revision, 'R0');
});

test('the vendor’s copy goes out while nothing was submitted, and again when a replacement came in', () => {
  const first = copyToSend(sub('s1', { collection: vendorCopy('2026-10-01') }));
  assert.deepEqual([first.revision, first.file.name], ['Vendor copy', 'vendor.pdf']);

  const replaced = {
    status: 'Rejected',
    revisions: [round('R0', '2026-10-05', 'Rejected')],
    previousCollections: [vendorCopy('2026-10-01')],
    collection: vendorCopy('2026-11-01', 'second.pdf', { afterRound: 'R0' }),
  };
  const second = copyToSend(sub('s1', replaced));
  assert.deepEqual([second.revision, second.file.name], ['Vendor copy 2', 'second.pdf']);

  const submitted = { ...replaced, revisions: [...replaced.revisions, round('R1', '2026-11-05')] };
  assert.equal(copyToSend(sub('s1', submitted)).revision, 'R1');
});

test('nothing on record is nothing to send, and it is counted rather than hidden', () => {
  assert.equal(copyToSend(undefined), null);
  const { drawings, notYet } = sendableDrawings(
    register([
      row(item('i1', 'Tower type A'), [sub('s1', { revisions: [round('R0', '2026-10-01')] }), sub('s2')]),
      { item: item('i2', 'Tower type B') },
      row(item('i3', 'Earthing'), [], { docNo: 'E-1', revisions: [round('R0', '2026-10-02')] }),
    ]),
  );
  assert.deepEqual(drawings.map(({ id }) => id), ['i1:s1', 'i3']);
  assert.equal(notYet, 2);
  assert.deepEqual(
    [drawings[0].line.itemId, drawings[0].line.subId, drawings[0].line.title, drawings[0].line.slNo],
    ['i1', 's1', 'Drawing s1', '1'],
  );
  assert.deepEqual([drawings[1].line.subId, drawings[1].line.title, lineLabel(drawings[1].line)], ['', '', 'Earthing']);
});

test('a paragraph of a BOQ item is cut to what a record can hold', () => {
  const long = 'Supply of tower parts '.repeat(80);
  const [{ line }] = sendableDrawings(register([row(item('i1', long), [sub('s1', { revisions: [round('R0', '2026-10-01')] })])])).drawings;
  assert.ok(line.item.length <= 500);
  assert.ok(line.item.endsWith('…'));
});

test('a chosen drawing is held against the register as it is now', () => {
  const record = { revisions: [round('R0', '2026-10-01')] };
  const chosen = lineOf(record);
  const stored = (changes) => ({ id: 'i1', docNo: '', drawingNo: '', revisions: [], subDrawings: [sub('s1', { ...record, ...changes })] });

  const renamed = freshLine(chosen, stored({ title: 'New title', docNo: 'DOC-9' }));
  assert.deepEqual([renamed.line.title, renamed.line.docNo, renamed.line.revision], ['New title', 'DOC-9', 'R0']);

  const moved = freshLine(chosen, stored({ revisions: [round('R0', '2026-10-01', 'Rejected'), round('R1', '2026-11-01')] }));
  assert.equal(moved.line, null);
  assert.equal(moved.reason, '“Drawing s1” is at R1 now, not R0.');

  const newFile = freshLine(chosen, stored({ revisions: [round('R0', '2026-10-01', '', 'corrected.pdf')] }));
  assert.equal(newFile.reason, '“Drawing s1” has a new file for R0.');

  assert.match(freshLine(chosen, { ...stored({}), subDrawings: [] }).reason, /no longer on the register/);
  assert.match(freshLine(chosen, undefined).reason, /no longer on the register/);
  assert.match(freshLine(chosen, stored({ revisions: [] })).reason, /no revision/);
});

test('an item’s own drawing is held against the item’s own record', () => {
  const own = { id: 'i3', docNo: 'E-1', drawingNo: '', revisions: [round('R0', '2026-10-02')], status: 'Pending', subDrawings: [] };
  const [{ line }] = sendableDrawings(register([{ item: item('i3', 'Earthing'), drawing: own }])).drawings;
  assert.equal(freshLine(line, own).line.docNo, 'E-1');
});

test('many reasons are summed up', () => {
  assert.equal(joinReasons(['a.', 'b.']), 'a. b.');
  assert.equal(joinReasons(['a.', 'b.', 'c.', 'd.', 'e.']), 'a. b. c. 2 more have changed too.');
});

/* ── the form ── */

const filled = (changes = {}) => ({
  ...newTransmittalValues(TODAY),
  purpose: 'For approval',
  recipientType: 'Client',
  recipientName: 'State Grid',
  sentVia: 'E-mail',
  drawings: [lineOf({ revisions: [round('R0', '2026-10-01')] })],
  ...changes,
});
const fieldsOf = (messages) => messages.map(({ field }) => field);

test('a new form says what it still needs, in the order of the fields', () => {
  assert.deepEqual(fieldsOf(transmittalProblems(newTransmittalValues(TODAY))), [
    'purpose',
    'recipientType',
    'recipientName',
    'sentVia',
    'drawings',
  ]);
  assert.deepEqual(transmittalProblems(filled()), []);
  assert.deepEqual(fieldsOf(transmittalProblems(filled({ transmittalDate: '', recipientName: '  ' }))), ['transmittalDate', 'recipientName']);
});

test('the e-mail is not needed, and several may be given', () => {
  assert.deepEqual(emailsIn('a@x.in; b@y.co.in,  c@z.com '), ['a@x.in', 'b@y.co.in', 'c@z.com']);
  assert.deepEqual(transmittalProblems(filled({ recipientEmail: 'a@x.in; b@y.co.in' })), []);
  const [problem] = transmittalProblems(filled({ recipientEmail: 'a@x.in, b@y' }));
  assert.equal(problem.field, 'recipientEmail');
  assert.match(problem.message, /“b@y”/);
});

test('one transmittal has room for so many', () => {
  const [line] = filled().drawings;
  const many = Array.from({ length: MAX_LINES + 1 }, (_, index) => ({ ...line, drawingId: `i${index}` }));
  assert.deepEqual(fieldsOf(transmittalProblems(filled({ drawings: many }))), ['drawings']);
  const files = many.map((_, index) => ({ documentId: `d${index}`, category: '', fileName: 'a.pdf', fileUrl: '', filePath: '' }));
  assert.deepEqual(fieldsOf(transmittalProblems(filled({ documents: files }))), ['documents']);
});

test('what looks wrong is pointed out: a date to come, a drawing not approved, sent back or without a file', () => {
  const { drawings } = sendableDrawings(
    register([
      row(item('i1', 'Tower type A'), [
        sub('ok', { status: 'Approved', revisions: [round('R0', '2026-10-01', 'Approved')] }),
        sub('open', { revisions: [round('R0', '2026-10-01')] }),
        sub('back', { status: 'Rejected', revisions: [round('R0', '2026-10-01', 'Rejected')] }),
        sub('bare', { status: 'Approved', revisions: [round('R0', '2026-10-01', 'Approved', '')] }),
      ]),
    ]),
  );
  const byId = new Map(drawings.map((entry) => [entry.id, entry]));
  const pick = (...ids) => ids.map((id) => byId.get(`i1:${id}`).line);
  const warn = (changes) => transmittalWarnings(filled(changes), TODAY, byId).map(({ field, message }) => `${field}: ${message}`);

  assert.deepEqual(warn({ drawings: pick('ok', 'open') }), []);
  assert.deepEqual(warn({ transmittalDate: '2026-12-25', drawings: pick('ok') }), ['transmittalDate: This date is in the future.']);
  assert.deepEqual(warn({ purpose: 'For construction', drawings: pick('ok') }), []);
  assert.deepEqual(warn({ purpose: 'For construction', drawings: pick('ok', 'open') }), [
    'purpose: 1 drawing chosen below is not approved yet.',
  ]);
  assert.deepEqual(warn({ purpose: 'As built', drawings: pick('open', 'back') }), [
    'purpose: 2 drawings chosen below are not approved yet.',
    'drawings: 1 drawing is at a revision that was sent back.',
  ]);
  assert.deepEqual(warn({ drawings: pick('bare') }), [
    'drawings: 1 drawing has no file on the register, so only the number and the revision are recorded.',
  ]);
  // A line kept from an earlier save is not judged by what the register says of a later revision.
  const [open] = pick('open');
  assert.deepEqual(warn({ purpose: 'For construction', drawings: [{ ...open, revision: 'R9' }] }), []);
});

/* ── the record ── */

const stored = (id, changes = {}) =>
  readTransmittal(id, {
    ...transmittalFields(filled()),
    transmittalNo: transmittalNumber(TODAY, id),
    status: 'Sent',
    createdByName: 'Asha Rao',
    ...changes,
  });

test('the number is made from the day and the record’s id', () => {
  assert.equal(transmittalNumber('2026-12-24', 'aBc9xYz'), 'TRM-20261224-ABC9X');
});

test('what is stored is trimmed, holds no undefined, and can be found by its drawings', () => {
  const [line] = filled().drawings;
  const fields = transmittalFields(filled({ recipientName: '  State Grid ', recipientEmail: 'a@x.in;b@y.in', drawings: [line, { ...line, extra: 1 }] }));
  assert.equal(fields.recipientName, 'State Grid');
  assert.equal(fields.recipientEmail, 'a@x.in, b@y.in');
  assert.deepEqual(fields.drawingIds, ['i1:s1']);
  assert.equal('extra' in fields.drawings[1], false);
  assert.equal(JSON.stringify(fields), JSON.stringify(JSON.parse(JSON.stringify(fields))));
  assert.ok([...Object.values(fields), ...fields.drawings.flatMap(Object.values)].every((value) => value !== undefined));
});

test('a record reads back as it was saved, and one with gaps does not break the page', () => {
  const entry = stored('t1');
  assert.ok(isSameTransmittal(transmittalValues(entry), filled()));
  const bare = readTransmittal('t2', { status: 'Something else', drawings: [null, { drawingId: 'i1' }], createdAt: null });
  assert.deepEqual([bare.status, bare.drawings.length, bare.documents.length, bare.transmittalDate, bare.createdTime], ['Sent', 1, 0, '', 0]);
  assert.equal(readTransmittal('t3', { createdAt: { toMillis: () => 5 } }).createdTime, 5);
});

test('the order Firestore gives a map’s fields back in is not a change', () => {
  const entry = stored('t1');
  const shuffled = readTransmittal('t1', {
    ...transmittalFields(filled()),
    drawings: entry.drawings.map((line) => Object.fromEntries(Object.entries(line).sort(([a], [b]) => a.localeCompare(b)))),
  });
  assert.ok(isSameTransmittal(shuffled, entry));
});

test('an edit is logged by what changed', () => {
  const [line] = filled().drawings;
  const changes = transmittalChanges(filled(), filled({ purpose: 'For information', drawings: [line, { ...line, drawingId: 'i2', drawingNo: '', docNo: '', title: 'Second' }] }));
  assert.deepEqual(changes.purpose, { from: 'For approval', to: 'For information' });
  assert.deepEqual(changes.drawings, { from: 'DRG-s1 (R0)', to: 'DRG-s1 (R0), Second (R0)' });
  assert.deepEqual(Object.keys(changes), ['purpose', 'drawings']);
  assert.ok(isSameTransmittal(filled({ recipientName: 'State Grid ' }), filled()));
});

test('the log names thirty drawings and counts the rest, and still sees a change among those', () => {
  const [line] = filled().drawings;
  const many = Array.from({ length: 40 }, (_, index) => ({ ...line, drawingId: `i${index}`, drawingNo: `D${index}` }));
  const { drawings } = transmittalChanges(filled({ drawings: [] }), filled({ drawings: many }));
  assert.ok(drawings.to.endsWith('D29 (R0), and 10 more'));
  const last = [...many.slice(0, 39), { ...many[39], revision: 'R1' }];
  assert.equal(isSameTransmittal(filled({ drawings: many }), filled({ drawings: last })), false);
});

test('a document goes along with its own file', () => {
  const line = documentLine({ id: 'd1', category: 'Approval', fileName: 'letter.pdf', fileUrl: 'u', storagePath: 'p' });
  assert.deepEqual(line, { documentId: 'd1', category: 'Approval', fileName: 'letter.pdf', fileUrl: 'u', filePath: 'p' });
});

test('names written to before are offered once, with the last address used', () => {
  const found = earlierRecipients([
    stored('t3', { recipientName: 'State Grid', recipientEmail: '' }),
    stored('t2', { recipientName: 'Tower Works', recipientType: 'Vendor', recipientEmail: 'works@x.in' }),
    stored('t1', { recipientName: 'state grid', recipientEmail: 'grid@x.in' }),
  ]);
  assert.deepEqual(found, [
    { type: 'Client', name: 'State Grid', email: 'grid@x.in' },
    { type: 'Vendor', name: 'Tower Works', email: 'works@x.in' },
  ]);
});

/* ── the acknowledgement ── */

test('an acknowledgement needs its day, not before it was sent nor still to come, and a name', () => {
  const check = (acknowledgedOn, acknowledgedBy = 'R. Iyer') =>
    acknowledgementProblems({ acknowledgedOn, acknowledgedBy, acknowledgementRemarks: '' }, '2026-12-20', TODAY).map(({ message }) => message);
  assert.deepEqual(check('2026-12-20'), []);
  assert.deepEqual(check(TODAY), []);
  assert.deepEqual(check(''), ['Set the day they confirmed it.']);
  assert.deepEqual(check('2026-12-19'), ['This is before the day it was sent.']);
  assert.deepEqual(check('2026-12-25'), ['This day has not come yet.']);
  assert.deepEqual(check(TODAY, ' '), ['Enter who confirmed that it arrived.']);
});

test('days waiting are counted while nobody has confirmed it', () => {
  assert.equal(daysWaiting({ status: 'Sent', transmittalDate: '2026-12-20' }, TODAY), 4);
  assert.equal(daysWaiting({ status: 'Sent', transmittalDate: '2026-12-30' }, TODAY), 0);
  assert.equal(daysWaiting({ status: 'Sent', transmittalDate: '' }, TODAY), null);
  assert.equal(daysWaiting({ status: 'Acknowledged', transmittalDate: '2026-12-20' }, TODAY), null);
});

/* ── the list ── */

const LIST = newestFirst([
  stored('t1', { transmittalDate: '2026-12-01', createdAt: { toMillis: () => 1 } }),
  stored('t2', {
    transmittalDate: '2026-12-10',
    createdAt: { toMillis: () => 2 },
    recipientType: 'Vendor',
    recipientName: 'Tower Works',
    purpose: 'For construction',
    documents: [{ documentId: 'd1', category: 'Approval', fileName: 'letter.pdf' }],
  }),
  stored('t3', { transmittalDate: '2026-12-10', createdAt: { toMillis: () => 3 }, status: 'Acknowledged', acknowledgedOn: '2026-12-12', acknowledgedBy: 'R. Iyer' }),
]);
const ids = (rows) => rows.map(({ id }) => id);

test('newest first, and on the same day the last one recorded', () => {
  assert.deepEqual(ids(LIST), ['t3', 't2', 't1']);
});

test('the filters and the search leave what they say', () => {
  const find = (filters) => ids(LIST.filter((entry) => transmittalMatches(entry, { ...NO_TRANSMITTAL_FILTERS, ...filters })));
  assert.deepEqual(find({}), ['t3', 't2', 't1']);
  assert.deepEqual(find({ status: 'Sent' }), ['t2', 't1']);
  assert.deepEqual(find({ purpose: 'For construction' }), ['t2']);
  assert.deepEqual(find({ recipientType: 'Client', recipient: 'State Grid' }), ['t3', 't1']);
  assert.deepEqual(find({ q: 'letter' }), ['t2']);
  assert.deepEqual(find({ q: 'iyer drg-s1' }), ['t3']);
  assert.deepEqual(find({ q: 'nothing like it' }), []);
});

test('the filters offer what is there', () => {
  assert.deepEqual(transmittalOptions(LIST), {
    statuses: ['Sent', 'Acknowledged'],
    purposes: ['For approval', 'For construction'],
    recipientTypes: ['Client', 'Vendor'],
    recipients: ['State Grid', 'Tower Works'],
  });
  assert.deepEqual(transmittalOptions([]), { statuses: [], purposes: [], recipientTypes: [], recipients: [] });
});

test('the list sorts by a column either way, with blanks last', () => {
  const by = (key, direction = 'asc') => ids(sortTransmittals(LIST, key, direction, TODAY));
  assert.deepEqual(by('newest'), ['t3', 't2', 't1']);
  assert.deepEqual(by('date'), ['t1', 't3', 't2']);
  assert.deepEqual(by('recipient', 'desc'), ['t2', 't3', 't1']);
  assert.deepEqual(by('waiting', 'desc'), ['t1', 't2', 't3']);
  assert.deepEqual(by('acknowledged'), ['t3', 't2', 't1']);
  assert.deepEqual(by('status', 'desc'), ['t3', 't2', 't1']);
  assert.deepEqual(by('documents', 'desc'), ['t2', 't3', 't1']);
});

test('the workbook has a row for every drawing and document', () => {
  const { columns, rows } = transmittalSheet(LIST, TODAY);
  assert.equal(rows.length, 4);
  const keys = new Set(columns.map(({ key }) => key));
  assert.ok(rows.every((entry) => Object.keys(entry).every((key) => keys.has(key))));
  const [first, , document] = rows;
  assert.deepEqual(
    [first.no, first.date.toISOString().slice(0, 10), first.kind, first.drawingNo, first.revision, first.waiting],
    ['TRM-20261224-T3', '2026-12-10', 'Drawing', 'DRG-s1', 'R0', null],
  );
  assert.deepEqual([document.kind, document.file, document.recipient, document.waiting], ['Approval', 'letter.pdf', 'Tower Works', 14]);
});
