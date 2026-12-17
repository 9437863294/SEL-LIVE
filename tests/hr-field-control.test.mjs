import test from 'node:test';
import assert from 'node:assert/strict';
// Run with the module hooks (extensionless imports in the registry files):
//   node --experimental-strip-types --import ./tests/helpers/server-module-hooks.mjs --test tests/hr-field-control.test.mjs
import {
  compactHrFieldOverrides,
  defineHrForm,
  hrFieldChanged,
  hrFormFields,
  isHrFieldEmpty,
  resolveHrField,
} from '../src/lib/hr-field-control.ts';
import {
  DEFAULT_APPROVAL_ACTIONS,
  approvalActionAllowed,
  approvalActionNeedsRemarks,
  canReleaseOffer,
} from '../src/lib/hr-policy.ts';
import { HR_FORMS } from '../src/lib/hr-fields/index.ts';

const FORM = defineHrForm({
  key: 'sample',
  title: 'Sample',
  where: 'Tests',
  fields: [
    { key: 'name', label: 'Name', locked: true },
    { key: 'email', label: 'Email', required: true },
    { key: 'city', label: 'City' },
    { key: 'priority', label: 'Priority', noRequired: true },
    { key: 'skills', label: 'Skills' },
    { key: 'years', label: 'Years' },
  ],
});

test('a field nobody configured behaves as shipped', () => {
  const fields = hrFormFields({}, FORM);
  assert.deepEqual(fields.field('email'), { visible: true, required: true, label: 'Email', help: '', locked: false });
  assert.deepEqual(fields.field('city'), { visible: true, required: false, label: 'City', help: '', locked: false });
});

test('HR can rename, hide, require and explain a field', () => {
  const fields = hrFormFields(
    { sample: { city: { label: ' Town ', required: true, help: 'Where they live' }, email: { visible: false } } },
    FORM,
  );
  assert.deepEqual(fields.field('city'), { visible: true, required: true, label: 'Town', help: 'Where they live', locked: false });
  assert.equal(fields.shows('email'), false);
});

test('a hidden field is never required', () => {
  const setting = resolveHrField(FORM.fields[1], { visible: false, required: true }, 'email');
  assert.equal(setting.visible, false);
  assert.equal(setting.required, false);
});

test('a locked field stays shown and required; only its label and help change', () => {
  const setting = resolveHrField(FORM.fields[0], { visible: false, required: false, label: 'Full name', help: 'As on PAN' }, 'name');
  assert.deepEqual(setting, { visible: true, required: true, label: 'Full name', help: 'As on PAN', locked: true });
});

test('a noRequired field can be hidden but never required', () => {
  assert.equal(resolveHrField(FORM.fields[3], { required: true }, 'priority').required, false);
  assert.equal(resolveHrField(FORM.fields[3], { visible: false }, 'priority').visible, false);
});

test('missing() names the first shown, required, empty field — and only checks what it is given', () => {
  const fields = hrFormFields({ sample: { skills: { required: true }, years: { required: true } } }, FORM);
  assert.equal(fields.missing({ email: 'a@b.c', skills: [], years: '' }), 'Skills');
  assert.equal(fields.missing({ email: 'a@b.c', skills: ['Civil'], years: '' }), 'Years');
  assert.equal(fields.missing({ email: 'a@b.c', skills: ['Civil'], years: 0 }), null, 'zero is an answer');
  assert.equal(fields.missing({ skills: ['Civil'] }), null, 'email was not passed, so it is not checked');
  assert.equal(fields.missing({ email: '   ' }), 'Email');
});

test('missing() skips hidden fields even when they are empty', () => {
  const fields = hrFormFields({ sample: { email: { visible: false } } }, FORM);
  assert.equal(fields.missing({ email: '' }), null);
});

test('emptiness', () => {
  for (const value of [undefined, null, '', '  ', [], Number.NaN]) assert.equal(isHrFieldEmpty(value), true, String(value));
  for (const value of [0, false, 'x', ['x'], {}]) assert.equal(isHrFieldEmpty(value), false, String(value));
});

test('an override equal to the default is not a change, and compaction drops it', () => {
  assert.equal(hrFieldChanged(FORM.fields[2], { visible: true, required: false, label: '', help: '' }), false);
  assert.equal(hrFieldChanged(FORM.fields[2], { label: 'Town' }), true);

  const compacted = compactHrFieldOverrides([FORM], {
    sample: {
      city: { visible: true, label: '' },
      email: { required: false, label: '  ' },
      gone: { visible: false },
    },
    unknownForm: { x: { visible: false } },
  });
  assert.deepEqual(compacted, { sample: { email: { required: false } } });
});

test('every registered form has a unique key and unique field keys', () => {
  const formKeys = new Set();
  for (const form of HR_FORMS) {
    assert.ok(!formKeys.has(form.key), `duplicate form key ${form.key}`);
    formKeys.add(form.key);
    assert.ok(form.title && form.where, `${form.key} needs a title and a where`);
    const fieldKeys = new Set();
    for (const field of form.fields) {
      assert.ok(!fieldKeys.has(field.key), `duplicate field ${form.key}.${field.key}`);
      fieldKeys.add(field.key);
      assert.ok(field.label, `${form.key}.${field.key} needs a label`);
      assert.ok(!(field.locked && field.noRequired), `${form.key}.${field.key} cannot be both locked and noRequired`);
    }
  }
  assert.ok(formKeys.has('requirement'));
  assert.ok(HR_FORMS.length >= 10, `expected the module's forms to be registered, found ${HR_FORMS.length}`);
});

test('approver actions follow HR settings; Approve cannot be switched off', () => {
  assert.equal(approvalActionAllowed('Approve', []), true);
  assert.equal(approvalActionAllowed('Reject', []), false);
  assert.equal(approvalActionAllowed('Forward', undefined), DEFAULT_APPROVAL_ACTIONS.includes('Forward'));
  assert.equal(approvalActionAllowed('Delegate', undefined), true);
  assert.equal(approvalActionNeedsRemarks('Reject', undefined), true);
  assert.equal(approvalActionNeedsRemarks('Reject', []), false);
  assert.equal(approvalActionNeedsRemarks('Approve', ['Approve']), true);
});

test('with compensation approval switched off, the band no longer blocks an offer', () => {
  const aboveBand = { proposedCtc: 1_500_000, bandMax: 1_000_000, tolerancePercent: 0, compensationApprovalStatus: 'NOT_REQUIRED' };
  assert.equal(canReleaseOffer(aboveBand).allowed, false);
  assert.equal(canReleaseOffer({ ...aboveBand, compensationApprovalEnabled: false }).allowed, true);
  // A decision already taken still stands.
  assert.equal(canReleaseOffer({ ...aboveBand, compensationApprovalEnabled: false, compensationApprovalStatus: 'PENDING' }).allowed, false);
  assert.equal(
    canReleaseOffer({ proposedCtc: 1_200_000, approvedCtc: 1_100_000, compensationApprovalStatus: 'APPROVED', compensationApprovalEnabled: false }).allowed,
    false,
  );
});

test('the delete kinds point at the module’s real collections', async () => {
  const { HR_COLLECTIONS } = await import('../src/lib/hr-requirement.ts');
  const { HR_DELETABLE } = await import('../src/lib/hr-delete.ts');
  const real = new Set(Object.values(HR_COLLECTIONS));
  for (const [kind, spec] of Object.entries(HR_DELETABLE)) assert.ok(real.has(spec.collection), `${kind} → ${spec.collection}`);
});
