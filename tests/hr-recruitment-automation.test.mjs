import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_HR_AI_SETTINGS,
  DEFAULT_HR_CAREERS_SETTINGS,
  DEFAULT_HR_INTERVIEW_PLANNING_SETTINGS,
  DEFAULT_HR_SCREENING_SETTINGS,
  DEFAULT_SCREENING_QUESTIONS,
  JOB_CHANNELS,
  fillAutomationTokens,
  sanitizeHrAiSettings,
  sanitizeHrCareersSettings,
  sanitizeHrInterviewPlanningSettings,
  sanitizeHrScreeningSettings,
  sanitizeScreeningQuestion,
  sanitizeScreeningQuestions,
} from '../src/lib/hr-recruitment-automation.ts';

test('a settings document saved before the features existed resolves to the defaults', () => {
  assert.deepEqual(sanitizeHrAiSettings(undefined), DEFAULT_HR_AI_SETTINGS);
  assert.deepEqual(sanitizeHrCareersSettings(null), DEFAULT_HR_CAREERS_SETTINGS);
  assert.deepEqual(sanitizeHrScreeningSettings({}), DEFAULT_HR_SCREENING_SETTINGS);
  assert.deepEqual(sanitizeHrInterviewPlanningSettings('nonsense'), DEFAULT_HR_INTERVIEW_PLANNING_SETTINGS);
});

test('switches keep what was saved, and only booleans count', () => {
  const ai = sanitizeHrAiSettings({ jdDrafting: false, resumeAnalysis: 'no', autoAnalyseApplications: true, shortlistScore: 140 });
  assert.equal(ai.jdDrafting, false);
  assert.equal(ai.resumeAnalysis, DEFAULT_HR_AI_SETTINGS.resumeAnalysis);
  assert.equal(ai.autoAnalyseApplications, true);
  assert.equal(ai.shortlistScore, 100);
});

test('careers channels: every channel present, unknown ones dropped, a missing one at its default', () => {
  const careers = sanitizeHrCareersSettings({ channels: { linkedin: false, monster: true } });
  assert.deepEqual(Object.keys(careers.channels).sort(), [...JOB_CHANNELS].sort());
  assert.equal(careers.channels.linkedin, false);
  assert.equal(careers.channels.naukri, true);
  assert.equal('monster' in careers.channels, false);
  assert.equal(sanitizeHrCareersSettings({ pageTitle: '' }).pageTitle, DEFAULT_HR_CAREERS_SETTINGS.pageTitle);
  assert.equal(sanitizeHrCareersSettings({ defaultOpenDays: -4 }).defaultOpenDays, 0);
  assert.equal(sanitizeHrCareersSettings({ indeedAccountEmail: ' hr@example.com ' }).indeedAccountEmail, 'hr@example.com');
  assert.equal(sanitizeHrCareersSettings({ indeedAccountEmail: 'not an email' }).indeedAccountEmail, '');
});

test('screening settings: days sorted and unique, choices held to the known values', () => {
  const screening = sanitizeHrScreeningSettings({ reminderAfterDays: [4, 2, 2, 0, 'x', 99], updateProfile: 'sometimes', linkValidityDays: 0 });
  assert.deepEqual(screening.reminderAfterDays, [2, 4]);
  assert.equal(screening.updateProfile, 'empty');
  assert.equal(screening.linkValidityDays, 1);
  assert.equal(screening.questions, DEFAULT_SCREENING_QUESTIONS);
});

test('a screening question is checked: text needed, a choice needs two options, ids unique', () => {
  assert.equal(sanitizeScreeningQuestion({ text: '   ', type: 'text' }), null);
  assert.equal(sanitizeScreeningQuestion({ text: 'Pick one', type: 'choice', options: ['A'] }), null);
  const choice = sanitizeScreeningQuestion({ id: 'grade', text: 'Pick one', type: 'choice', options: ['A', 'B', 'A', ''] });
  assert.deepEqual(choice.options, ['A', 'B']);
  assert.equal(choice.origin, 'hr');
  const text = sanitizeScreeningQuestion({ text: 'Why?', type: 'weird', mapsTo: 'salary', options: ['x', 'y'] });
  assert.equal(text.type, 'text');
  assert.equal(text.mapsTo, null);
  assert.equal('options' in text, false);

  const list = sanitizeScreeningQuestions([
    { id: 'a', text: 'One', type: 'text' },
    { id: 'a', text: 'Two', type: 'text' },
    { text: '', type: 'text' },
  ]);
  assert.deepEqual(list.map(question => question.id), ['a', 'a-2']);
  assert.equal(sanitizeScreeningQuestions('not a list'), DEFAULT_SCREENING_QUESTIONS);
  assert.deepEqual(sanitizeScreeningQuestions([]), []);
});

test('the default questions cover what the candidate is asked instead of a call', () => {
  const mapped = new Set(DEFAULT_SCREENING_QUESTIONS.map(question => question.mapsTo));
  for (const field of ['currentCtc', 'expectedCtc', 'noticePeriodDays', 'locationWilling', 'siteWilling', 'reasonForChange', 'interviewAvailability']) {
    assert.ok(mapped.has(field), field);
  }
  assert.deepEqual(sanitizeScreeningQuestions(DEFAULT_SCREENING_QUESTIONS), DEFAULT_SCREENING_QUESTIONS);
});

test('interview planning: rounds de-duplicated, gate held to off/warn/stop', () => {
  const planning = sanitizeHrInterviewPlanningSettings(
    { roundPlan: ['HR Round', 'HR Round', 'Made Up', 3], selectionGate: 'maybe', candidateReminderDays: [1, 0, 1] },
    ['HR Round', 'Technical Round'],
  );
  assert.deepEqual(planning.roundPlan, ['HR Round']);
  assert.equal(planning.selectionGate, 'warn');
  assert.deepEqual(planning.candidateReminderDays, [0, 1]);
});

test('message tokens: known ones filled, unknown ones left for the reader to notice', () => {
  assert.equal(
    fillAutomationTokens('Dear {candidate}, {designation} at {company} {unknown}', { candidate: 'Asha', designation: 'Site Engineer', company: 'SEL' }),
    'Dear Asha, Site Engineer at SEL {unknown}',
  );
});
