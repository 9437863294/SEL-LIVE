import assert from 'node:assert/strict';
import test from 'node:test';

const { CONTROL_REGISTERS, CONTROL_REGISTER_KEYS, DEFAULT_CONTROLS_SETTINGS: DEFAULTS, resolveControlsSettings } = await import('../src/lib/project-management-controls.ts');
const {
  addCategory, categoryCounts, categoryProblem, changedParts, defaultRegisterDraft, defaultSettingsDraft, draftFromSettings, fieldModeCounts,
  isAtDefaults, isRegisterAtDefaults, moveCategory, namesLeftOnRecords, registerChanges, settingsFromDraft, settingsProblems,
} = await import('../src/lib/project-management-controls-settings-form.ts');

const SAVED = resolveControlsSettings({
  dueSoonDays: 21,
  registers: {
    risks: { categories: ['Design', 'Weather', 'Client'], fieldModes: { costExposure: 'hidden', response: 'required' } },
    safety: { enabled: false },
  },
});
const names = (rows) => rows.map((row) => row.name);
/** A draft with one register changed. */
const withRegister = (draft, register, changes) => ({
  ...draft,
  registers: { ...draft.registers, [register]: { ...draft.registers[register], ...changes } },
});
const rename = (rows, from, to) => rows.map((row) => (row.name === from ? { ...row, name: to } : row));

test('an untouched form saves exactly what was stored, and reports nothing to save', () => {
  for (const settings of [DEFAULTS, SAVED]) {
    const draft = draftFromSettings(settings);
    assert.deepEqual(settingsFromDraft(draft), settings);
    assert.deepEqual(changedParts(settings, draft), []);
    assert.deepEqual(settingsProblems(draft), []);
  }
  // A name stored with odd spacing is not a rename waiting to be saved.
  const odd = resolveControlsSettings({ registers: { ncr: { categories: ['Tower  erection'] } } });
  assert.deepEqual(changedParts(odd, draftFromSettings(odd)), []);
});

test('categories: added, renamed, moved and removed, each said once', () => {
  const draft = draftFromSettings(SAVED).registers.risks;
  const saved = SAVED.registers.risks;
  const changes = (categories) => registerChanges(saved, { ...draft, categories });

  const added = addCategory(draft.categories, '  Right   of way ', saved.categories);
  assert.deepEqual(names(added), ['Design', 'Weather', 'Client', 'Right of way']);
  assert.deepEqual(changes(added), ['1 category added']);
  assert.deepEqual(changes(addCategory(added, 'Local', saved.categories)), ['2 categories added']);
  assert.deepEqual(changes(rename(draft.categories, 'Client', 'Customer')), ['1 category renamed']);
  assert.deepEqual(changes(rename(draft.categories, 'Client', ' Client ')), [], 'a space either side is not a new name');
  assert.deepEqual(changes(draft.categories.slice(1)), ['1 category removed']);
  assert.deepEqual(changes(moveCategory(draft.categories, 'name:Client', -1)), ['categories reordered']);
  assert.deepEqual(changes(moveCategory(added, added[3].id, -1)), ['1 category added'], 'a new one placed among the others is not a reordering');
  assert.deepEqual(changes([]), ['3 categories removed']);

  const ids = added.map((row) => row.id);
  assert.equal(new Set(ids).size, ids.length);
  // Removing and typing the same name again leaves nothing to save.
  const again = addCategory(draft.categories.slice(0, 2), 'Client', saved.categories);
  assert.deepEqual(changes(again), []);
});

test('moving stops at either end and never loses a row', () => {
  const rows = draftFromSettings(SAVED).registers.risks.categories;
  assert.deepEqual(names(moveCategory(rows, rows[0].id, -1)), names(rows));
  assert.deepEqual(names(moveCategory(rows, rows[2].id, 1)), names(rows));
  assert.deepEqual(names(moveCategory(rows, rows[0].id, 1)), ['Weather', 'Design', 'Client']);
  assert.deepEqual(names(moveCategory(rows, 'nobody', 1)), names(rows));
});

test('problems: blank and repeated names, an empty list, days out of range — in page order', () => {
  const base = draftFromSettings(SAVED);
  const rows = base.registers.risks.categories;
  assert.equal(categoryProblem('Design', []), null);
  assert.match(categoryProblem(' design ', rows), /“Design” is on the list already/);
  assert.match(categoryProblem('   ', rows), /Give it a name/);

  const broken = withRegister(
    withRegister({ ...base, dueSoonDays: '0' }, 'risks', { categories: [...rename(rows, 'Weather', 'DESIGN'), { id: 'new:1', name: ' ', savedAs: null }] }),
    'milestones',
    { categories: [] },
  );
  assert.deepEqual(settingsProblems(broken).map(({ register, id }) => [register, id]), [
    [null, null], ['risks', 'name:Weather'], ['risks', 'new:1'], ['milestones', null],
  ]);
  // The name typed over is marked, wherever its twin stands; the one that was there is not.
  const marked = (categories) => settingsProblems(withRegister(base, 'risks', { categories })).map(({ id }) => id);
  assert.deepEqual(marked(rename(rows, 'Design', 'weather')), ['name:Design']);
  assert.deepEqual(marked(rename(rows, 'Client', 'weather')), ['name:Client']);
  assert.deepEqual(marked(rename(rename(rows, 'Design', 'Soil'), 'Client', 'soil')), ['name:Client']);
  for (const typed of ['', ' ', '0', '181', '1.5', '-3', 'ten', '1e2']) {
    assert.equal(settingsProblems({ ...base, dueSoonDays: typed }).length, 1, `“${typed}”`);
  }
  for (const typed of ['1', '180', ' 30 ', '007']) assert.deepEqual(settingsProblems({ ...base, dueSoonDays: typed }), [], typed);
});

test('what is unsaved is named by its place on the page', () => {
  const base = draftFromSettings(SAVED);
  assert.deepEqual(changedParts(SAVED, { ...base, dueSoonDays: '30' }), ['Due soon']);
  assert.deepEqual(changedParts(SAVED, { ...base, dueSoonDays: ' 21 ' }), []);
  const modes = { ...base.registers.ncr.fieldModes, location: 'hidden', contractor: 'required' };
  const both = withRegister(withRegister(base, 'ncr', { fieldModes: modes }), 'safety', { enabled: true });
  assert.deepEqual(changedParts(SAVED, both), [CONTROL_REGISTERS.ncr.label, 'Safety']);
  assert.deepEqual(registerChanges(SAVED.registers.ncr, both.registers.ncr), ['2 fields changed']);
  assert.deepEqual(registerChanges(SAVED.registers.safety, both.registers.safety), ['switched on']);
  assert.deepEqual(registerChanges(SAVED.registers.ncr, { ...base.registers.ncr, enabled: false }), ['switched off']);
});

test('names that records still carry are pointed out, unless the list still offers them', () => {
  const record = (register, category) => ({ register, values: { category } });
  const counts = categoryCounts([record('risks', 'Design'), record('risks', 'Design '), record('risks', 'Weather'), record('issues', 'Client'), record('risks', null)], 'risks');
  assert.deepEqual([...counts], [['Design', 2], ['Weather', 1]]);
  const saved = SAVED.registers.risks.categories;
  const rows = draftFromSettings(SAVED).registers.risks.categories;
  assert.deepEqual(namesLeftOnRecords(saved, rows, counts), []);
  assert.deepEqual(namesLeftOnRecords(saved, rename(rows, 'Design', 'Engineering'), counts), [{ name: 'Design', count: 2, renamedTo: 'Engineering' }]);
  assert.deepEqual(namesLeftOnRecords(saved, rows.slice(1), counts), [{ name: 'Design', count: 2, renamedTo: null }]);
  assert.deepEqual(namesLeftOnRecords(saved, rows.slice(0, 2), counts), [], 'nothing here carries Client');
  // "Design" renamed, and another row given its name: still offered.
  assert.deepEqual(namesLeftOnRecords(saved, addCategory(rename(rows, 'Design', 'Engineering'), 'Design', saved), counts), []);
});

test('defaults: one register or all of them, knowing which names are stored already', () => {
  const draft = draftFromSettings(SAVED);
  assert.equal(isRegisterAtDefaults('risks', draft.registers.risks), false);
  assert.equal(isRegisterAtDefaults('issues', draft.registers.issues), true);
  assert.equal(isAtDefaults(draft), false);

  const risks = defaultRegisterDraft('risks', SAVED);
  assert.deepEqual(names(risks.categories), [...CONTROL_REGISTERS.risks.categories]);
  assert.equal(risks.categories.find((row) => row.name === 'Design').savedAs, 'Design');
  assert.equal(risks.categories.find((row) => row.name === 'Procurement').savedAs, null);
  assert.equal(isRegisterAtDefaults('risks', risks), true);

  const all = defaultSettingsDraft(SAVED);
  assert.equal(isAtDefaults(all), true);
  assert.deepEqual(settingsFromDraft(all), DEFAULTS);
  assert.deepEqual(changedParts(SAVED, all), ['Due soon', 'Risks', 'Safety']);
  assert.deepEqual(changedParts(DEFAULTS, defaultSettingsDraft(DEFAULTS)), []);
});

test('field counts add up to the fields of the register', () => {
  const draft = draftFromSettings(SAVED);
  for (const key of CONTROL_REGISTER_KEYS) {
    const counts = fieldModeCounts(draft.registers[key]);
    assert.equal(counts.required + counts.optional + counts.hidden, CONTROL_REGISTERS[key].fields.length);
  }
  assert.equal(fieldModeCounts(draft.registers.risks).hidden, 1);
});
