import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANDIDATE_EDITABLE_FIELDS,
  candidateChangeSummary,
  candidateProfileChanges,
  candidateProfileProblem,
  candidateProfileWrite,
} from '../src/lib/hr-candidate-edit.ts';

const REMOVED = Symbol('deleteField');

const current = {
  name: 'Asha Rao',
  mobile: '9876543210',
  email: '',
  currentCompany: 'Acme',
  noticePeriodDays: 30,
  expectedCtc: 600000,
  skills: ['AutoCAD'],
  source: 'Direct Application',
  doNotHire: true,
  candidateNumber: 'HR-CAN-1',
};

test('only fields that really changed count; blank and missing are the same', () => {
  const changes = candidateProfileChanges(current, {
    name: 'Asha Rao',
    mobile: '9876543210',
    email: '',
    address: '',
    currentCompany: 'Acme Ltd',
    skills: ['AutoCAD'],
    totalExperienceYears: undefined,
  });
  assert.deepEqual(changes, ['currentCompany']);
});

test('a field the patch leaves out is never touched, and nothing outside the profile is editable', () => {
  const changes = candidateProfileChanges(current, /** @type {any} */ ({ doNotHire: false, candidateNumber: 'X', email: 'a@b.in' }));
  assert.deepEqual(changes, ['email']);
  assert.ok(!CANDIDATE_EDITABLE_FIELDS.includes('doNotHire'));
  assert.ok(!CANDIDATE_EDITABLE_FIELDS.includes('candidateNumber'));
});

test('a zero notice period is a change from none, not a blank', () => {
  assert.deepEqual(candidateProfileChanges({ name: 'A', mobile: '1' }, { noticePeriodDays: 0 }), ['noticePeriodDays']);
});

test('the same floor as adding: a name, and a mobile or an email', () => {
  assert.equal(candidateProfileProblem({ name: ' ', mobile: '1' }), "Enter the candidate's name.");
  assert.match(candidateProfileProblem({ name: 'A', mobile: ' ', email: '' }) || '', /mobile number or an email/);
  assert.equal(candidateProfileProblem({ name: 'A', mobile: '', email: 'a@b.in' }), null);
});

test('an emptied optional field is removed; name, mobile, email and source stay as text', () => {
  const patch = { mobile: '', email: 'a@b.in', currentCompany: '', noticePeriodDays: undefined, skills: [], expectedCtc: 650000 };
  const write = candidateProfileWrite(patch, candidateProfileChanges(current, patch), REMOVED);
  assert.deepEqual(write, {
    mobile: '',
    email: 'a@b.in',
    currentCompany: REMOVED,
    noticePeriodDays: REMOVED,
    expectedCtc: 650000,
    skills: REMOVED,
  });
});

test('the trail names what changed, merges the resume fields, and never records pay', () => {
  const patch = {
    currentCompany: 'Acme Ltd',
    expectedCtc: 700000,
    resumeFileId: 'abcdefghijklmnop',
    resumeFileName: 'cv.pdf',
    resumeFileSize: 1000,
    resumeContentType: 'application/pdf',
  };
  const { summary, oldValue, newValue } = candidateChangeSummary(current, patch, candidateProfileChanges(current, patch));
  assert.equal(summary, 'Updated Current company, Expected CTC, Resume');
  assert.equal(oldValue.currentCompany, 'Acme');
  assert.equal(newValue.currentCompany, 'Acme Ltd');
  assert.ok(!('expectedCtc' in oldValue) && !('expectedCtc' in newValue));
  assert.equal(newValue.resumeFileName, 'cv.pdf');
});
