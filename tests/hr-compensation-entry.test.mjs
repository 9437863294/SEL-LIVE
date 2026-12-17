import test from 'node:test';
import assert from 'node:assert/strict';
import { PIPELINE_STAGES, boardPipelineStages, canReleaseOffer, evaluateStageMove } from '../src/lib/hr-policy.ts';

test('the board keeps every stage while compensation approval is on', () => {
  assert.deepEqual(boardPipelineStages({ compensationApprovalEnabled: true }), PIPELINE_STAGES);
});

test('the board drops the compensation approval column when approval is off', () => {
  const stages = boardPipelineStages({ compensationApprovalEnabled: false, occupied: () => false });
  assert.equal(stages.includes('COMPENSATION_APPROVAL'), false);
  assert.equal(stages.length, PIPELINE_STAGES.length - 1);
  assert.deepEqual(stages.slice(stages.indexOf('SELECTED'), stages.indexOf('SELECTED') + 2), ['SELECTED', 'OFFERED']);
});

test('a candidate still waiting in compensation approval keeps the column visible', () => {
  const stages = boardPipelineStages({
    compensationApprovalEnabled: false,
    occupied: stage => stage === 'COMPENSATION_APPROVAL',
  });
  assert.equal(stages.includes('COMPENSATION_APPROVAL'), true);
});

test('with approval off the offer gate asks for the CTC, not an approval', () => {
  const off = evaluateStageMove({ from: 'SELECTED', to: 'OFFERED', compensationApprovalEnabled: false });
  assert.equal(off.allowed, false);
  assert.match(off.reason, /Enter the CTC/);
  const on = evaluateStageMove({ from: 'SELECTED', to: 'OFFERED' });
  assert.match(on.reason, /Compensation approval must be cleared/);
});

test('a CTC HR entered with approval off releases an offer above the band', () => {
  // enterCompensation stores NOT_REQUIRED with the figure as approvedCtc.
  const gate = canReleaseOffer({
    proposedCtc: 1_500_000,
    approvedCtc: 1_500_000,
    bandMax: 1_000_000,
    compensationApprovalStatus: 'NOT_REQUIRED',
    compensationApprovalEnabled: false,
  });
  assert.equal(gate.allowed, true);
});
