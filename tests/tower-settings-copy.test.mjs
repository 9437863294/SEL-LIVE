import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOWER_PROGRESS_SETTINGS,
  defaultTowerActivityConfig,
  validateTowerProgressSettings,
} from '../src/lib/project-management-tower-progress.ts';
import {
  TOWER_SETTINGS_COPY_PARTS,
  copyTowerSettings,
  towerSettingsCopyLosses,
} from '../src/lib/project-management-tower-settings-copy.ts';

// The other project: an Earthing activity of its own, ROW asking for a permission letter, a
// Foundation type tower field, a renamed reason box and stricter rules.
const EARTHING = { ...defaultTowerActivityConfig()[2], key: 'c-earthing-ab12', label: 'Earthing', shortLabel: 'Earthing', photoSlots: [], fields: [] };
const SOURCE = {
  ...DEFAULT_TOWER_PROGRESS_SETTINGS,
  evidenceEnforcement: 'warn',
  requireGps: true,
  delayThresholdDays: 10,
  watermarkOrganisation: 'SEL',
  activities: [
    ...defaultTowerActivityConfig().map((activity) =>
      activity.key === 'row'
        ? { ...activity, allowHold: true, documentSlots: [{ id: 'd-permit-1', label: 'Permission letter', accept: 'pdf', required: true }] }
        : activity,
    ),
    EARTHING,
  ],
  towerFields: [
    { id: 'f-foundation-type', label: 'Foundation type', type: 'select', options: ['Open', 'Pile'], required: true, enabled: true, showInRegister: true, activities: ['foundation'] },
  ],
  fieldControl: { tower: {}, update: { reason: { label: 'Hindrance' } } },
};

// This project: the standard activities plus one of its own, and a tower field the other lacks.
const TARGET = {
  ...DEFAULT_TOWER_PROGRESS_SETTINGS,
  activities: [...defaultTowerActivityConfig(), { ...EARTHING, key: 'c-painting-cd34', label: 'Painting', shortLabel: 'Painting' }],
  towerFields: [{ id: 'f-village', label: 'Village', type: 'text', options: [], required: false, enabled: true, showInRegister: false }],
  updatedAt: 'kept',
};

test('copying every part brings the whole setup over, as an independent copy', () => {
  const { settings, keys } = copyTowerSettings(TARGET, SOURCE, TOWER_SETTINGS_COPY_PARTS.map((part) => part.key));
  assert.deepEqual(settings.activities, SOURCE.activities);
  assert.deepEqual(settings.towerFields, SOURCE.towerFields);
  assert.deepEqual(settings.fieldControl, SOURCE.fieldControl);
  assert.equal(settings.evidenceEnforcement, 'warn');
  assert.equal(settings.requireGps, true);
  assert.equal(settings.delayThresholdDays, 10);
  assert.equal(settings.watermarkOrganisation, 'SEL');
  assert.equal(settings.updatedAt, 'kept', 'only the copied parts change');
  assert.deepEqual(keys, ['activities', 'towerFields', 'fieldControl', 'evidenceEnforcement', 'requireGps', 'delayThresholdDays', 'watermarkOrganisation']);
  assert.deepEqual(validateTowerProgressSettings(settings), []);

  settings.activities[0].label = 'Changed here';
  assert.notEqual(SOURCE.activities[0].label, 'Changed here', 'the other project’s settings are not shared');
});

test('a part left unticked stays as it was, and is not written', () => {
  const { settings, keys } = copyTowerSettings(TARGET, SOURCE, ['activities']);
  assert.deepEqual(settings.activities, SOURCE.activities);
  assert.equal(settings.towerFields, TARGET.towerFields);
  assert.equal(settings.evidenceEnforcement, TARGET.evidenceEnforcement);
  assert.deepEqual(keys, ['activities']);
});

test('the copy names what this project’s lists would lose', () => {
  assert.deepEqual(towerSettingsCopyLosses(TARGET, SOURCE, ['activities', 'towerFields']), {
    activities: ['Painting'],
    towerFields: ['Village'],
  });
  assert.deepEqual(towerSettingsCopyLosses(TARGET, SOURCE, ['general']), { activities: [], towerFields: [] });
});
