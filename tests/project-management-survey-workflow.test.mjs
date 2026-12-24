import assert from 'node:assert/strict';
import test from 'node:test';

const {
  canActOnSurveyEntry,
  canCorrectSurvey,
  DEFAULT_SURVEY_STEPS: steps,
  entriesForStep,
  initialSurveyState,
  isWithSurveyor,
  nextSurveyState,
  SURVEY_CORRECTION_PLACE,
} = await import('../src/lib/project-management-survey-workflow.ts');

const entry = (id, overrides = {}) => ({
  id,
  status: 'Pending',
  currentStepIndex: 0,
  assignees: ['checker'],
  surveyedBy: 'surveyor',
  ...overrides,
});

test('a survey sent back leaves every stage, from whichever it was sent', () => {
  for (const index of [0, 1]) {
    assert.deepEqual(nextSurveyState('Needs Correction', index, steps), {
      status: 'Needs Correction',
      currentStepIndex: -1,
      currentStepName: SURVEY_CORRECTION_PLACE,
      applyToBoq: false,
    });
  }
  // Sent again, it starts where a new one does.
  assert.equal(initialSurveyState(steps).currentStepIndex, 0);
  assert.equal(initialSurveyState(steps).status, 'Pending');
});

test('approving and rejecting go where they went before', () => {
  assert.equal(nextSurveyState('Approve', 0, steps).currentStepIndex, 1);
  assert.equal(nextSurveyState('Approve', 0, steps).applyToBoq, false);
  assert.equal(nextSurveyState('Approve', 1, steps).applyToBoq, true);
  assert.equal(nextSurveyState('Reject', 1, steps).status, 'Rejected');
});

test('the desk of the first stage does not list one that is being corrected', () => {
  const entries = [
    entry('waiting'),
    entry('back', { status: 'Needs Correction', currentStepIndex: -1 }),
    // Sent back before it went to the surveyor: its document still names the first stage.
    entry('old', { status: 'Needs Correction' }),
    entry('done', { status: 'Approved' }),
  ];
  assert.deepEqual(entriesForStep(entries, '1', steps).map(({ id }) => id), ['waiting']);
  assert.equal(canActOnSurveyEntry(entries[0], 'checker'), true);
  assert.equal(canActOnSurveyEntry(entries[2], 'checker'), false);
  assert.equal(isWithSurveyor(entries[2]), true);
});

test('whoever recorded it can correct it, and anybody who records surveys', () => {
  const back = entry('back', { status: 'Needs Correction' });
  assert.equal(canCorrectSurvey(back, 'surveyor', false), true);
  assert.equal(canCorrectSurvey(back, 'somebody', true), true);
  assert.equal(canCorrectSurvey(back, 'somebody', false), false);
  assert.equal(canCorrectSurvey({ ...back, surveyedBy: '' }, '', false), false);
  assert.equal(canCorrectSurvey(entry('waiting'), 'surveyor', true), false);
});
