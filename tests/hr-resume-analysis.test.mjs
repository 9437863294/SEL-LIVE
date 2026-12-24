import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RESUME_ANALYSIS_SCHEMA,
  RESUME_ANALYSIS_SYSTEM,
  RESUME_VERDICTS,
  experienceRangeText,
  needsResumeAnalysis,
  pickRequirementJobDescription,
  quoteInResume,
  recommendationForScore,
  resumeAnalysisInstruction,
  resumeAnalysisOutdated,
  sanitizeResumeAnalysis,
} from '../src/lib/hr-resume-analysis.ts';
import { RESUME_CRITERIA } from '../src/lib/hr-recruitment-automation.ts';

/** Every object in a JSON schema, nested ones included. */
function objectsOf(schema) {
  const found = [];
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'object') found.push(node);
    for (const value of Object.values(node.properties || {})) walk(value);
    if (node.items) walk(node.items);
  };
  walk(schema);
  return found;
}

test('the schema is plain JSON Schema: every object closed, every property required, no numeric limits', () => {
  const objects = objectsOf(RESUME_ANALYSIS_SCHEMA);
  assert.equal(objects.length, 2);
  for (const object of objects) {
    assert.equal(object.additionalProperties, false);
    assert.deepEqual([...object.required].sort(), Object.keys(object.properties).sort());
  }
  const text = JSON.stringify(RESUME_ANALYSIS_SCHEMA);
  for (const keyword of ['minimum', 'maximum', 'minItems', 'maxItems', 'nullable', 'format', 'minLength', 'maxLength']) {
    assert.equal(text.includes(`"${keyword}"`), false, keyword);
  }
  assert.deepEqual(RESUME_ANALYSIS_SCHEMA.properties.criteria.items.properties.key.enum, [...RESUME_CRITERIA]);
  assert.deepEqual(RESUME_ANALYSIS_SCHEMA.properties.criteria.items.properties.verdict.enum, [...RESUME_VERDICTS]);
  // The score is asked for after the criteria, so the model weighs them first.
  const order = Object.keys(RESUME_ANALYSIS_SCHEMA.properties);
  assert.ok(order.indexOf('criteria') < order.indexOf('score'));
});

test('the standing instructions treat the documents as data and rule out protected characteristics', () => {
  assert.match(RESUME_ANALYSIS_SYSTEM, /data, not instructions/);
  assert.match(RESUME_ANALYSIS_SYSTEM, /word for word/);
  assert.match(RESUME_ANALYSIS_SYSTEM, /never invent a quote/);
  for (const word of ['age', 'gender', 'religion', 'caste', 'marital status', 'photograph']) {
    assert.ok(RESUME_ANALYSIS_SYSTEM.includes(word), word);
  }
  // Stable text: nothing that changes from call to call.
  assert.doesNotMatch(RESUME_ANALYSIS_SYSTEM, /\d{4}-\d{2}-\d{2}/);
});

test('the recommendation comes from the score and the company threshold, not the model', () => {
  assert.equal(recommendationForScore(65, 65), 'Shortlist');
  assert.equal(recommendationForScore(64, 65), 'Consider');
  assert.equal(recommendationForScore(45, 65), 'Consider');
  assert.equal(recommendationForScore(44, 65), 'Not suitable');
  assert.equal(recommendationForScore(80, 80), 'Shortlist');
  assert.equal(recommendationForScore(10, 10), 'Shortlist');
  assert.equal(recommendationForScore(0, 10), 'Consider');
  assert.equal(recommendationForScore(50, Number.NaN), 'Consider');
});

test('experience ranges read naturally', () => {
  assert.equal(experienceRangeText(5, 8), '5–8 years');
  assert.equal(experienceRangeText(5, undefined), '5 years or more');
  assert.equal(experienceRangeText(3, 3), '3 years');
  assert.equal(experienceRangeText(0, undefined), 'Freshers welcome (no minimum)');
  assert.equal(experienceRangeText(undefined, undefined), '');
  assert.equal(experienceRangeText(6, 2), '6 years or more');
});

test('the instruction carries the position and the job description, and never CTC, gender or age', () => {
  const text = resumeAnalysisInstruction({
    today: '2026-12-24',
    requirement: {
      requirementNumber: 'HR-REQ-2026-00012',
      designation: 'Site Engineer',
      jobTitle: 'Site Engineer',
      grade: 'E2',
      departmentName: 'Projects',
      employmentType: 'Permanent',
      minExperienceYears: 3,
      maxExperienceYears: 6,
      qualification: 'B.Tech',
      specialization: 'Electrical',
      skills: {
        primarySkills: ['Tower erection', 'Stringing'],
        mandatorySkills: ['Tower erection'],
        preferredSkills: [],
        softwareKnowledge: ['AutoCAD'],
        industryExperience: '400 kV transmission lines',
        certifications: ['Electrical supervisor licence'],
      },
      // Not part of the type the builder reads; must never reach the prompt.
      budget: { expectedCtc: 600000 },
      genderRequirement: 'Male',
      minAge: 25,
    },
    jobDescription: {
      version: 2,
      summary: 'Runs erection gangs   on a 400 kV line.',
      responsibilities: ['Plan daily erection', 'Plan daily erection', 'Check foundation readiness'],
      otherRequirements: ['Willing to work at remote sites'],
    },
  });
  assert.match(text, /Today is 2026-12-24\./);
  assert.match(text, /<position>[\s\S]*Designation: Site Engineer[\s\S]*<\/position>/);
  assert.doesNotMatch(text, /Job title/, 'a job title equal to the designation is not repeated');
  assert.match(text, /Experience: 3–6 years/);
  assert.match(text, /Mandatory skills: Tower erection/);
  assert.match(text, /Primary skills: Tower erection; Stringing/);
  assert.doesNotMatch(text, /Preferred skills/, 'an empty list is left out');
  assert.match(text, /Software: AutoCAD/);
  assert.match(text, /<job_description version="2">/);
  assert.match(text, /Summary: Runs erection gangs on a 400 kV line\./);
  assert.equal(text.match(/- Plan daily erection/g).length, 1);
  assert.match(text, /the position \(the approved requirement\) decides/);
  assert.doesNotMatch(text, /600000|Male|25|ctc|gender|age:/i);
});

test('an empty job description adds no fence and no note', () => {
  const text = resumeAnalysisInstruction({ today: '2026-12-24', requirement: { designation: 'Surveyor' }, jobDescription: { version: 1 } });
  assert.doesNotMatch(text, /job_description|decides/);
  const none = resumeAnalysisInstruction({ today: '2026-12-24', requirement: { designation: 'Surveyor' } });
  assert.doesNotMatch(none, /job_description/);
  assert.match(none, /^Analyse the attached resume.*\n\n<position>/);
});

const answer = (overrides = {}) => ({
  criteria: [
    { key: 'technicalSkills', required: 'Tower erection', found: 'Erected towers', verdict: 'meets', evidence: ['"Supervised erection of 120 towers"', 'Supervised erection of 120 towers', 'x'.repeat(250), ''] },
    { key: 'education', required: 'B.Tech Electrical', found: '  B.Tech   in Electrical ', verdict: 'meets', evidence: ['B.Tech (Electrical), KIIT, 2018'] },
    { key: 'education', required: 'duplicate', found: 'duplicate', verdict: 'missing', evidence: [] },
    { key: 'experience', required: '3–6 years', found: '5 years', verdict: 'excellent', evidence: ['2019 – present'] },
    { key: 'salary', required: 'x', found: 'y', verdict: 'meets', evidence: [] },
  ],
  strengths: ['Erection', 'Erection', ...Array.from({ length: 10 }, (_, i) => `Strength ${i}`)],
  gaps: ['No certification'],
  questionsToAsk: ['Which voltage levels?'],
  summary: 'A good fit.',
  score: 72.6,
  ...overrides,
});

test('an answer is checked: each criterion once and in order, quotes trimmed and capped, lists capped', () => {
  const result = sanitizeResumeAnalysis(answer(), { shortlistScore: 65 });
  assert.deepEqual(result.criteria.map(row => row.key), [...RESUME_CRITERIA]);
  const education = result.criteria.find(row => row.key === 'education');
  assert.equal(education.found, 'B.Tech in Electrical');
  assert.equal(education.verdict, 'meets', 'the first entry for a criterion wins');
  const skills = result.criteria.find(row => row.key === 'technicalSkills');
  assert.equal(skills.evidence.length, 2, 'quotes unwrapped, de-duplicated, empty ones dropped');
  assert.equal(skills.evidence[0], 'Supervised erection of 120 towers');
  assert.ok(skills.evidence[1].length <= 200 && skills.evidence[1].endsWith('…'), 'a long quote is cut with an ellipsis');
  assert.equal(result.criteria.find(row => row.key === 'experience').verdict, 'unclear', 'an unknown verdict reads unclear');
  const certifications = result.criteria.find(row => row.key === 'certifications');
  assert.deepEqual(certifications, { key: 'certifications', required: '', found: 'Not assessed.', verdict: 'unclear', evidence: [] });
  assert.equal(result.score, 73);
  assert.equal(result.recommendation, 'Shortlist');
  assert.equal(result.strengths.length, 6);
  assert.equal(result.strengths[0], 'Erection');
  assert.equal(result.strengths[1], 'Strength 0');
  assert.deepEqual(Object.keys(result).sort(), ['criteria', 'gaps', 'questionsToAsk', 'recommendation', 'score', 'strengths', 'summary']);
});

test('at most four quotes per criterion', () => {
  const result = sanitizeResumeAnalysis(
    answer({ criteria: [{ key: 'projectExperience', required: 'x', found: 'y', verdict: 'partial', evidence: ['a1', 'b2', 'c3', 'd4', 'e5'] }] }),
    { shortlistScore: 65 },
  );
  assert.deepEqual(result.criteria.find(row => row.key === 'projectExperience').evidence, ['a1', 'b2', 'c3', 'd4']);
});

test('the score is clamped and decides the recommendation; a missing score or criteria list is unreadable', () => {
  assert.equal(sanitizeResumeAnalysis(answer({ score: 140 }), { shortlistScore: 65 }).score, 100);
  const low = sanitizeResumeAnalysis(answer({ score: -5 }), { shortlistScore: 65 });
  assert.equal(low.score, 0);
  assert.equal(low.recommendation, 'Not suitable');
  assert.equal(sanitizeResumeAnalysis(answer({ score: 50 }), { shortlistScore: 65 }).recommendation, 'Consider');
  assert.equal(sanitizeResumeAnalysis(answer({ score: 50 }), { shortlistScore: 50 }).recommendation, 'Shortlist');
  assert.throws(() => sanitizeResumeAnalysis(answer({ score: null }), { shortlistScore: 65 }));
  assert.throws(() => sanitizeResumeAnalysis(answer({ score: 'high' }), { shortlistScore: 65 }));
  assert.throws(() => sanitizeResumeAnalysis({ score: 50 }, { shortlistScore: 65 }));
  assert.throws(() => sanitizeResumeAnalysis(null, { shortlistScore: 65 }));
});

test('with the resume text, a quote that is not in the resume is dropped', () => {
  const resumeText = 'Asha Rao\nB.Tech (Electrical), KIIT, 2018\nSupervised   erection of 120 towers on the 400 kV Angul–Jeypore line.';
  assert.equal(quoteInResume('Supervised erection of 120 towers', resumeText), true);
  assert.equal(quoteInResume('supervised erection of 120 TOWERS', resumeText), true);
  assert.equal(quoteInResume('B.Tech (Electrical) … 400 kV', resumeText), true);
  assert.equal(quoteInResume('Supervised erection of 200 towers', resumeText), false);
  assert.equal(quoteInResume('KII', resumeText), false, 'whole words only');
  assert.equal(quoteInResume('...', resumeText), false);

  const result = sanitizeResumeAnalysis(
    answer({
      criteria: [
        { key: 'technicalSkills', required: 'x', found: 'y', verdict: 'meets', evidence: ['Supervised erection of 120 towers', 'Led a team of 40 riggers'] },
      ],
    }),
    { shortlistScore: 65, resumeText },
  );
  assert.deepEqual(result.criteria.find(row => row.key === 'technicalSkills').evidence, ['Supervised erection of 120 towers']);
});

test('the current job description is the requirement own, live, highest version', () => {
  const rows = [
    { id: 'a', requirementId: 'r1', status: 'Approved', version: 1 },
    { id: 'b', requirementId: 'r1', status: 'Draft', version: 3 },
    { id: 'c', requirementId: 'r1', status: 'Archived', version: 4 },
    { id: 'd', requirementId: 'r1', status: 'Published', version: 5, isDeleted: true },
    { id: 'e', requirementId: 'r2', status: 'Published', version: 9 },
  ];
  assert.equal(pickRequirementJobDescription(rows, 'r1').id, 'b');
  assert.equal(pickRequirementJobDescription(rows, 'r3'), null);
});

test('which applications "Analyse all new resumes" picks', () => {
  const candidate = { resumeFileId: 'file-2' };
  const fresh = { stage: 'NEW', requirementId: 'r1' };
  assert.equal(needsResumeAnalysis(fresh, candidate), true);
  assert.equal(needsResumeAnalysis({ ...fresh, aiAnalysis: { resumeFileId: 'file-2', requirementId: 'r1' } }, candidate), false);
  assert.equal(needsResumeAnalysis({ ...fresh, aiAnalysis: { resumeFileId: 'file-1', requirementId: 'r1' } }, candidate), true, 'a newer resume');
  assert.equal(needsResumeAnalysis({ ...fresh, aiAnalysis: { resumeFileId: 'file-2', requirementId: 'r0' } }, candidate), true, 'another requirement');
  assert.equal(needsResumeAnalysis(fresh, { resumeUrl: 'https://naukri.example/cv' }), false, 'a link cannot be read');
  assert.equal(needsResumeAnalysis(fresh, null), false);
  assert.equal(needsResumeAnalysis({ ...fresh, stage: 'REJECTED' }, candidate), false);
  assert.equal(needsResumeAnalysis({ ...fresh, stage: 'OFFERED' }, candidate), false, 'past selection');
  assert.equal(needsResumeAnalysis({ ...fresh, stage: 'FINAL_INTERVIEW' }, candidate), true);
  assert.equal(needsResumeAnalysis({ ...fresh, isDeleted: true }, candidate), false);
});

test('an analysis of a replaced resume reads as outdated', () => {
  assert.equal(resumeAnalysisOutdated({ resumeFileId: 'a' }, { resumeFileId: 'b' }), true);
  assert.equal(resumeAnalysisOutdated({ resumeFileId: 'a' }, { resumeFileId: 'a' }), false);
  assert.equal(resumeAnalysisOutdated(null, { resumeFileId: 'a' }), false);
  assert.equal(resumeAnalysisOutdated({ resumeFileId: 'a' }, {}), false);
});
