import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HR_DELETABLE,
  deletedWithMarker,
  isFinishedApplication,
  HR_DELETABLE_KINDS,
  hrDeleteBlocker,
  hrRecordRef,
  hrRestoreBlocker,
  isHrDeleted,
  liveHrRecords,
} from '../src/lib/hr-delete.ts';

test('every kind names its collection, page and Delete action', () => {
  assert.equal(HR_DELETABLE_KINDS.length, 12);
  for (const kind of HR_DELETABLE_KINDS) {
    const spec = HR_DELETABLE[kind];
    assert.ok(spec.collection && spec.page && spec.label && spec.refField, kind);
    assert.ok(spec.actions.length > 0, kind);
  }
});

test('deleted records stop counting', () => {
  assert.equal(isHrDeleted({ isDeleted: true }), true);
  assert.equal(isHrDeleted({ isDeleted: false }), false);
  assert.equal(isHrDeleted(null), false);
  assert.deepEqual(liveHrRecords([{ id: 1 }, { id: 2, isDeleted: true }, { id: 3, isDeleted: false }]).map(r => r.id), [1, 3]);
});

test('a requirement with candidates still moving is not deleted — a duplicate draft, or one with only finished entries, is', () => {
  assert.match(hrDeleteBlocker('requirement', { status: 'OPEN' }, { applications: [{ stage: 'NEW' }] }), /still moving/);
  assert.equal(hrDeleteBlocker('requirement', { status: 'OPEN' }, { applications: [{ stage: 'REJECTED' }, { stage: 'WITHDRAWN' }] }), null, 'finished entries go with it');
  assert.equal(hrDeleteBlocker('requirement', { status: 'DRAFT' }, { applications: [] }), null);
  assert.equal(hrDeleteBlocker('requirement', { status: 'DRAFT' }, { applications: [{ stage: 'NEW', isDeleted: true }] }), null, 'deleted entries do not count');
});

test('a candidate still moving through a pipeline is not deleted', () => {
  assert.match(hrDeleteBlocker('candidate', {}, { applications: [{ stage: 'SCREENING' }, { stage: 'INTERVIEW_1' }] }), /2 requirements/);
  assert.equal(hrDeleteBlocker('candidate', {}, { applications: [{ stage: 'REJECTED' }] }), null);
  assert.equal(hrDeleteBlocker('candidate', {}, { applications: [] }), null);
});

test('a pipeline entry waits for its offer, scheduled interview and open selection', () => {
  assert.match(hrDeleteBlocker('application', {}, { joinings: [{ status: 'DOCUMENTS_PENDING' }] }), /joining record/);
  assert.match(hrDeleteBlocker('application', {}, { offers: [{ status: 'DRAFT' }] }), /offer/);
  assert.match(hrDeleteBlocker('application', {}, { interviews: [{ status: 'SCHEDULED' }] }), /Cancel the interview/);
  assert.equal(hrDeleteBlocker('application', {}, { interviews: [{ status: 'CANCELLED' }] }), null);
  assert.match(hrDeleteBlocker('application', {}, { selections: [{ status: 'APPROVED' }] }), /selection/);
  assert.equal(hrDeleteBlocker('application', {}, { selections: [{ status: 'WITHDRAWN' }] }), null);
});

test('a scheduled interview is cancelled before it is deleted', () => {
  assert.match(hrDeleteBlocker('interview', { status: 'RESCHEDULED' }), /Cancel it first/);
  assert.equal(hrDeleteBlocker('interview', { status: 'CANCELLED' }), null);
  assert.equal(hrDeleteBlocker('interview', { status: 'COMPLETED' }), null);
});

test('an offer the candidate holds, or one that made a joining, stays', () => {
  assert.match(hrDeleteBlocker('offer', { status: 'SENT' }), /Withdraw it first/);
  assert.match(hrDeleteBlocker('offer', { status: 'ACCEPTED' }), /accepted/);
  assert.match(hrDeleteBlocker('offer', { status: 'WITHDRAWN' }, { joinings: [{}] }), /joining record/);
  assert.equal(hrDeleteBlocker('offer', { status: 'WITHDRAWN' }), null);
  assert.equal(hrDeleteBlocker('offer', { status: 'PENDING_APPROVAL' }), null);
});

test('selections, joinings and the rest', () => {
  assert.match(hrDeleteBlocker('selection', {}, { offers: [{}] }), /offer/);
  assert.match(hrDeleteBlocker('selection', { compensationApprovalStatus: 'PENDING' }), /pending/);
  assert.equal(hrDeleteBlocker('selection', { status: 'REJECTED' }), null);
  assert.match(hrDeleteBlocker('joining', { status: 'JOINED' }), /joined/);
  assert.equal(hrDeleteBlocker('joining', { status: 'NOT_JOINED' }), null);
  for (const kind of ['agency', 'referral', 'cost', 'manpowerPlan', 'talentPool']) assert.equal(hrDeleteBlocker(kind, {}), null, kind);
});

test('a child is restored after its parent', () => {
  assert.match(hrRestoreBlocker('application', { requirement: { isDeleted: true } }), /requirement/);
  assert.match(hrRestoreBlocker('application', { requirement: {}, candidate: { isDeleted: true } }), /candidate/);
  assert.match(hrRestoreBlocker('offer', { application: { isDeleted: true } }), /pipeline entry/);
  assert.equal(hrRestoreBlocker('offer', { application: {} }), null);
  assert.equal(hrRestoreBlocker('requirement'), null);
});

test('records are named by their number or name', () => {
  assert.equal(hrRecordRef('requirement', { requirementNumber: 'HR-REQ-2026-00004' }), 'HR-REQ-2026-00004');
  assert.equal(hrRecordRef('candidate', { name: '  Sample  ' }), 'Sample');
  assert.equal(hrRecordRef('offer', {}), 'Offer');
});

test('finished entries and the restore marker', () => {
  assert.equal(isFinishedApplication({ stage: 'REJECTED' }), true);
  assert.equal(isFinishedApplication({ stage: 'TALENT_POOL' }), true);
  assert.equal(isFinishedApplication({ stage: 'OFFERED' }), false);
  assert.equal(deletedWithMarker('requirement', 'abc'), 'requirement:abc');
});
