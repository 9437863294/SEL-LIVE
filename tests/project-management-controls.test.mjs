import assert from 'node:assert/strict';
import test from 'node:test';

const {
  CONTROL_REGISTERS, CONTROL_REGISTER_KEYS, DEFAULT_CONTROLS_SETTINGS: DEFAULTS, appendControlHistory, controlDaysBetween,
  cleanControlValues, controlDueState, controlSaveRights, controlsExport, describeControlChange, formatControlNumber, milestoneSlipDays, readControlRecord,
  resolveControlsSettings, riskBand, riskScore, summariseControls, validateControlRecord,
} = await import('../src/lib/project-management-controls.ts');

const TODAY = '2026-12-23';
const record = (register, status, values, id = 'x') => ({ id, register, number: 'N', status, values, ownerId: null, attachments: [], history: [], revision: 1 });
const risk = (probability, impact, extra = {}, status = 'Open') =>
  record('risks', status, { title: 'ROW', category: 'Design', owner: 'A', dueDate: '2027-01-30', probability, impact, ...extra });

test('every register is coherent: closing statuses, needed fields and the due field exist', () => {
  for (const key of CONTROL_REGISTER_KEYS) {
    const register = CONTROL_REGISTERS[key];
    const fields = register.fields.map((field) => field.key);
    assert.equal(new Set(fields).size, fields.length, key);
    assert.ok(register.closed.length && register.closed.every((status) => register.statuses.includes(status)), key);
    assert.ok(!register.closed.includes(register.statuses[0]), `${key} starts open`);
    assert.ok([...register.neededToClose, register.dueField].every((field) => fields.includes(field)), key);
  }
  const prefixes = CONTROL_REGISTER_KEYS.map((key) => CONTROL_REGISTERS[key].prefix);
  assert.equal(new Set(prefixes).size, prefixes.length);
});

test('numbers are padded and keep growing past 999', () => {
  assert.equal(formatControlNumber('risks', 7), 'RSK-007');
  assert.equal(formatControlNumber('ncr', 1234), 'NCR-1234');
});

test('required, range and closing rules', () => {
  assert.deepEqual(validateControlRecord('risks', risk(3, 4), DEFAULTS), {});
  assert.deepEqual(Object.keys(validateControlRecord('risks', risk(6, 0), DEFAULTS)).sort(), ['impact', 'probability']);
  assert.ok(validateControlRecord('risks', risk(2.5, 3), DEFAULTS).probability);
  assert.ok(validateControlRecord('risks', risk(3, 3, { title: '  ' }), DEFAULTS).title);
  assert.ok(validateControlRecord('risks', risk(3, 3, {}, 'Closed'), DEFAULTS).mitigation);
  assert.deepEqual(validateControlRecord('risks', risk(3, 3, { mitigation: 'Rerouted' }, 'Closed'), DEFAULTS), {});
  assert.ok(validateControlRecord('risks', risk(3, 3, {}, 'Nonsense'), DEFAULTS).status);
});

test('settings: gaps fall back, essentials stay required, closing fields cannot be hidden', () => {
  const settings = resolveControlsSettings({
    dueSoonDays: -3,
    registers: {
      risks: { enabled: false, categories: [' Land ', 'Land', ''], fieldModes: { title: 'hidden', mitigation: 'hidden', response: 'hidden', owner: 'bogus' } },
    },
  });
  assert.equal(settings.dueSoonDays, 14);
  assert.equal(settings.registers.risks.enabled, false);
  assert.deepEqual(settings.registers.risks.categories, ['Land']);
  assert.equal(settings.registers.risks.fieldModes.title, 'required');
  assert.equal(settings.registers.risks.fieldModes.mitigation, 'optional');
  assert.equal(settings.registers.risks.fieldModes.response, 'hidden');
  assert.equal(settings.registers.risks.fieldModes.owner, 'required');
  assert.equal(settings.registers.issues.enabled, true);
  assert.deepEqual(resolveControlsSettings(null), DEFAULTS);
  assert.deepEqual(resolveControlsSettings({ registers: 'x' }), DEFAULTS);
});

test('due state: today is not overdue, the window is inclusive, closed records are neither', () => {
  const due = (dueDate, status = 'Open') => controlDueState(risk(1, 1, { dueDate }, status), TODAY, 14);
  assert.equal(due('2026-12-22'), 'overdue');
  assert.equal(due(TODAY), 'soon');
  assert.equal(due('2027-01-06'), 'soon');
  assert.equal(due('2027-01-07'), 'later');
  assert.equal(due(null), 'none');
  assert.equal(due('2020-01-01', 'Closed'), 'closed');
});

test('a milestone is judged by its forecast and slips from its baseline', () => {
  const milestone = record('milestones', 'Planned', { baselineDate: '2026-12-01', forecastDate: '2027-02-01' });
  assert.equal(controlDueState(milestone, TODAY, 14), 'later');
  assert.equal(milestoneSlipDays(milestone), 62);
  assert.equal(milestoneSlipDays(record('milestones', 'Planned', { baselineDate: '2026-12-01' })), null);
  assert.equal(controlDaysBetween('2026-03-01', '2026-04-01'), 31);
});

test('risk score and its bands', () => {
  assert.equal(riskScore(risk(5, 3)), 15);
  assert.equal(riskScore(risk(null, 3)), null);
  assert.deepEqual([4, 5, 9, 10, 14, 15].map(riskBand), ['Low', 'Medium', 'Medium', 'High', 'High', 'Extreme']);
});

test('the summary counts open work, the matrix, safety and milestones', () => {
  const records = [
    risk(5, 4, { costExposure: 100000, dueDate: '2026-12-01' }),
    risk(5, 4, { costExposure: 50000 }, 'Closed'),
    risk(9, 4),
    record('ncr', 'Open', { severity: 'Major', dueDate: '2026-12-25' }),
    record('ncr', 'Open', { severity: 'Minor' }),
    record('safety', 'Closed', { eventType: 'Lost time injury', eventDate: '2026-12-13' }),
    record('safety', 'Reported', { eventType: 'Near miss', eventDate: '2026-12-20' }),
    record('milestones', 'Achieved', { baselineDate: '2026-11-01', actualDate: '2026-12-01' }),
    record('milestones', 'At Risk', { baselineDate: '2027-01-01', forecastDate: '2027-01-11' }),
  ];
  const summary = summariseControls(records, DEFAULTS, TODAY);
  assert.equal(summary.open, 6);
  assert.equal(summary.overdue, 1);
  assert.equal(summary.soon, 1);
  assert.equal(summary.costExposure, 100000);
  assert.equal(summary.matrix[4][3], 1);
  assert.equal(summary.matrix.flat().reduce((a, b) => a + b, 0), 1, 'an out-of-range score lands in no cell');
  assert.equal(summary.majorNcrs, 1);
  assert.equal(summary.daysSinceLostTime, 10);
  assert.equal(summary.safetyObservations, 1);
  assert.deepEqual([summary.milestonesAchieved, summary.milestonesTotal, summary.worstSlipDays], [1, 2, 10]);

  const off = resolveControlsSettings({ registers: { risks: { enabled: false } } });
  assert.equal(summariseControls(records, off, TODAY).costExposure, 0);
  assert.equal(summariseControls([], DEFAULTS, TODAY).daysSinceLostTime, null);
});

test('stored documents: counters are skipped, odd values are dropped', () => {
  assert.equal(readControlRecord('_counters', { risks: 4 }), null);
  const read = readControlRecord('a', { register: 'issues', status: 'Gone', values: { title: 'T', owner: { bad: 1 }, extra: 1 } });
  assert.equal(read.status, 'Open');
  assert.equal(read.values.title, 'T');
  assert.equal(read.values.owner, null);
  assert.equal('extra' in read.values, false);
});

test('history says what changed and is capped', () => {
  assert.equal(
    describeControlChange('risks', risk(1, 2), risk(3, 2, {}, 'Mitigating')),
    'Status: Open → Mitigating · Changed Probability (1–5)',
  );
  assert.equal(describeControlChange('risks', risk(1, 2), risk(1, 2)), '');
  const long = Array.from({ length: 100 }, (_, i) => ({ at: '', byId: '', byName: '', text: String(i) }));
  const next = appendControlHistory(long, { at: '', byId: '', byName: '', text: 'new' });
  assert.equal(next.length, 100);
  assert.equal(next.at(-1).text, 'new');
});

test('history counts files added and removed', () => {
  const file = (path) => ({ name: path, url: '', path, size: 1, type: 'image/png' });
  const before = { ...risk(1, 2), attachments: [file('a'), file('b')] };
  const after = { ...risk(1, 2), attachments: [file('b'), file('c'), file('d')] };
  assert.equal(describeControlChange('risks', before, after), 'Added 2 files · Removed 1 file');
});

test('stored values keep only the register fields, trimmed, blanks as null', () => {
  const values = cleanControlValues('risks', { title: ' ROW ', probability: 3, impact: Number.NaN, owner: '  ', junk: 'x' });
  assert.deepEqual([values.title, values.probability, values.impact, values.owner], ['ROW', 3, null, null]);
  assert.equal('junk' in values, false);
  assert.ok(Object.values(values).every((value) => value !== undefined), 'Firestore refuses undefined');
});

test('ending or reopening a record needs Close; ordinary edits do not', () => {
  assert.deepEqual(controlSaveRights('risks', null, 'Open'), ['Add']);
  assert.deepEqual(controlSaveRights('risks', null, 'Closed'), ['Add', 'Close']);
  assert.deepEqual(controlSaveRights('risks', 'Open', 'Mitigating'), ['Edit']);
  assert.deepEqual(controlSaveRights('risks', 'Open', 'Closed'), ['Edit', 'Close']);
  assert.deepEqual(controlSaveRights('risks', 'Closed', 'Open'), ['Edit', 'Close']);
  assert.deepEqual(controlSaveRights('milestones', 'Achieved', 'Achieved'), ['Edit']);
});

test('export: hidden fields left out, dates as dates, numbers as numbers', () => {
  const settings = resolveControlsSettings({ registers: { risks: { fieldModes: { description: 'hidden' } } } });
  const { columns, rows } = controlsExport('risks', [risk(2, 3, { description: 'secret', costExposure: 500 })], settings);
  assert.deepEqual(columns.slice(0, 4).map((column) => column.header), ['No.', 'Status', 'Score', 'Title']);
  assert.equal(columns.some((column) => column.key === 'description'), false);
  assert.equal(rows[0]._score, 6);
  assert.equal(rows[0].costExposure, 500);
  assert.equal(rows[0].dueDate.toISOString(), '2027-01-30T00:00:00.000Z');
  assert.equal(controlsExport('issues', [], settings).columns.some((column) => column.key === '_score'), false);
});
