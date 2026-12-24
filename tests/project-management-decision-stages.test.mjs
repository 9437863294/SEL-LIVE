import assert from 'node:assert/strict';
import test from 'node:test';
import {
  actRefusal,
  isInStages,
  isRequestOpen,
  isRequestSettled,
  isSentBack,
  needsReason,
  orderValue,
  readDecisionRoute,
  requestsAtStage,
  returnOf,
  routeInForce,
  stageIndexNow,
  stageOutcome,
  standingOf,
  versionOf,
} from '../src/lib/project-management-decision-stages.ts';

const steps = [
  { id: '1', name: 'Technical Review' },
  { id: '7', name: 'Clearance Approval' },
];

test('the register decides until somebody chooses the stages', () => {
  for (const stored of [undefined, {}, { steps: [] }, { decidedThrough: 'register' }, { decidedThrough: 'Stages' }]) {
    assert.equal(readDecisionRoute(stored), 'register');
  }
  assert.equal(readDecisionRoute({ decidedThrough: 'stages' }), 'stages');
  assert.equal(routeInForce('stages', 2), 'stages');
  assert.equal(routeInForce('stages', 0), 'register');
  assert.equal(routeInForce('register', 2), 'register');
});

test('a request is open until it is approved, refused or taken back', () => {
  for (const status of ['Approved', 'Rejected', 'Withdrawn']) assert.equal(isRequestSettled(status), true);
  for (const status of ['Pending', 'In Progress', 'Needs Correction']) {
    assert.equal(isRequestSettled(status), false);
    assert.equal(isRequestOpen({ status, currentStepIndex: 0 }), true);
  }
  assert.equal(isRequestOpen(null), false);
  assert.equal(isRequestOpen(undefined), false);
});

test('sent back means it is with the submitter, not at the first stage', () => {
  const back = { status: 'Needs Correction', currentStepIndex: -1 };
  assert.equal(isSentBack(back), true);
  assert.equal(isInStages(back), false);
  // The older requests stayed at the first stage, where they can still be acted on.
  const older = { status: 'Needs Correction', currentStepIndex: 0 };
  assert.equal(isSentBack(older), false);
  assert.equal(isInStages(older), true);
  assert.equal(isInStages({ status: 'Withdrawn', currentStepIndex: -1 }), false);
  assert.equal(isInStages(undefined), false);
});

test('who decides: the register, a stage or the submitter, and nobody while that is not known', () => {
  const at = (request, rest = {}) => standingOf({ isStaged: true, isRead: true, stageCount: 2, request, ...rest });
  const waiting = { status: 'Pending', currentStepIndex: 0 };
  const back = { status: 'Needs Correction', currentStepIndex: -1 };
  assert.equal(at(waiting), 'stages');
  assert.equal(at(back), 'correction');
  assert.equal(at(back, { stageCount: 0 }), 'correction');
  // Every stage was taken away, or its request is over or gone: the register is left to decide.
  assert.equal(at(waiting, { stageCount: 0 }), 'register');
  assert.equal(at({ status: 'Withdrawn', currentStepIndex: -1 }), 'register');
  assert.equal(at(undefined), 'register');
  assert.equal(at(undefined, { isRead: false }), 'unknown');
  assert.equal(at(undefined, { isStaged: false, isRead: false }), 'register');
});

test('the last return is the one to answer', () => {
  const entry = (action, comment) => ({ action, comment, userName: 'Chitra', stepName: 'Technical Review' });
  const actionLogs = [entry('Submitted', ''), entry('Needs Correction', 'Old drawing'), entry('Submitted', ''), entry('Needs Correction', 'Only 40')];
  assert.equal(returnOf({ status: 'Needs Correction', currentStepIndex: -1, actionLogs }).comment, 'Only 40');
  assert.equal(returnOf({ status: 'Pending', currentStepIndex: 0, actionLogs }), null);
  // Taken back by whoever sent it, long after it was once returned: nobody returned it this time.
  const takenBack = [...actionLogs, entry('Submitted', ''), entry('took it back to correct it', '')];
  assert.equal(returnOf({ status: 'Needs Correction', currentStepIndex: -1, actionLogs: takenBack }), null);
  assert.equal(returnOf({ status: 'Needs Correction', currentStepIndex: -1 }), null);
  assert.equal(returnOf(undefined), null);
});

test('a request is found by its stage, whatever is added or moved around it', () => {
  const [first, last] = steps;
  const added = { id: '9', name: 'Quality Check' };
  const waiting = { currentStepIndex: 1, currentStepId: '7' };
  assert.equal(stageIndexNow(waiting, steps), 1);
  assert.equal(stageIndexNow(waiting, [first, added, last]), 2);
  assert.equal(stageIndexNow(waiting, [last, first]), 0);
  assert.deepEqual(stageOutcome('Approve', waiting, [last, first]), { kind: 'next', index: 1 });
});

test('when its stage is taken off, whoever stands in that place is still asked', () => {
  const [first, last] = steps;
  const atFirst = { currentStepIndex: 0, currentStepId: '1' };
  assert.equal(stageIndexNow(atFirst, [last]), 0);
  assert.deepEqual(stageOutcome('Approve', atFirst, [last]), { kind: 'next', index: 0 });
  // The last stage was taken off: everybody before it has approved already.
  const atLast = { currentStepIndex: 1, currentStepId: '7' };
  assert.equal(stageIndexNow(atLast, [first]), 0);
  assert.deepEqual(stageOutcome('Approve', atLast, [first]), { kind: 'approved' });
  assert.equal(stageIndexNow(atLast, []), -1);
});

test('a request past the last stage waits at the last one, so taking a stage off strands nothing', () => {
  assert.equal(stageIndexNow({ currentStepIndex: 0 }, steps), 0);
  assert.equal(stageIndexNow({ currentStepIndex: 3 }, steps), 1);
  assert.equal(stageIndexNow({ currentStepIndex: -1 }, steps), -1);
  assert.equal(stageIndexNow({ currentStepIndex: 1 }, []), -1);
  const requests = [
    { id: 'a', status: 'Pending', currentStepIndex: 0 },
    { id: 'b', status: 'In Progress', currentStepIndex: 1 },
    { id: 'c', status: 'In Progress', currentStepIndex: 2 },
    { id: 'd', status: 'Needs Correction', currentStepIndex: -1 },
    { id: 'e', status: 'Approved', currentStepIndex: -1 },
    { id: 'f', status: 'Withdrawn', currentStepIndex: 1 },
  ];
  const at = (id) => requestsAtStage(requests, id, steps).map((request) => request.id);
  assert.deepEqual(at('1'), ['a']);
  assert.deepEqual(at('7'), ['b', 'c']);
  assert.deepEqual(at('99'), []);
});

test('approve goes on to the next stage and is final at the last', () => {
  const at = (currentStepIndex) => ({ currentStepIndex, currentStepId: steps[currentStepIndex]?.id });
  assert.deepEqual(stageOutcome('Approve', at(0), steps), { kind: 'next', index: 1 });
  assert.deepEqual(stageOutcome('Approve', at(1), steps), { kind: 'approved' });
  assert.deepEqual(stageOutcome('Approve', { currentStepIndex: 4 }, steps), { kind: 'approved' });
  assert.deepEqual(stageOutcome('Reject', at(0), steps), { kind: 'rejected' });
  assert.deepEqual(stageOutcome('Needs Correction', at(1), steps), { kind: 'sentBack' });
  assert.deepEqual(['Approve', 'Reject', 'Needs Correction'].map(needsReason), [false, true, true]);
});

test('nobody acts on a request that has moved, is over, or is no longer theirs', () => {
  const request = { status: 'Pending', currentStepIndex: 0, assignees: ['u1', 'u2'], actionLogs: [{}] };
  const seen = versionOf(request);
  assert.equal(actRefusal(request, seen, 'u1'), '');
  assert.match(actRefusal(null, seen, 'u1'), /no longer there/);
  assert.match(actRefusal(request, seen, 'u3'), /no longer waiting for you/);
  assert.match(actRefusal({ ...request, currentStepIndex: 1 }, seen, 'u1'), /Somebody else/);
  // Sent back and submitted again: the same stage and status, but not what was on screen.
  assert.match(actRefusal({ ...request, actionLogs: [{}, {}, {}] }, seen, 'u1'), /Somebody else/);
  assert.match(actRefusal({ ...request, status: 'Approved' }, seen, 'u1'), /already been approved/);
  assert.match(actRefusal({ ...request, status: 'Withdrawn' }, seen, 'u1'), /taken back/);
});

test('the value is quantity at the order rate; a line without a rate adds nothing', () => {
  assert.equal(orderValue([{ qty: 60, rate: 500 }, { qty: 10, rate: 20 }, { qty: 5 }]), 30200);
  assert.equal(orderValue([{ qty: 0.333, rate: 10.1 }]), 3.36);
  assert.equal(orderValue([{ qty: Number.NaN, rate: 5 }]), 0);
  assert.equal(orderValue([]), 0);
});
