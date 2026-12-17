import { defineHrForm, type HrFormDef } from '../hr-field-control';

/**
 * The forms of `src/components/hr/pipeline-board.tsx`. Keys are the dialogs' own state keys.
 *
 * Locked: the requirement and candidate an application is created for (they identify the record;
 * `createApplication` cannot run without them) and the screening result, which decides the stage the
 * candidate moves to (`recordScreening`).
 */
export const PIPELINE_ADD_CANDIDATE_FORM = defineHrForm({
  key: 'pipelineAddCandidate',
  title: 'Add candidate to pipeline',
  where: 'Recruitment Pipeline › Add candidate',
  fields: [
    {
      key: 'requirementId',
      label: 'Requirement',
      locked: true,
      note: 'The requirement the candidate applies to. Not asked when the pipeline is opened from a requirement, which fills it in.',
    },
    { key: 'candidateId', label: 'Candidate', locked: true, note: 'The candidate being added; identifies the application.' },
    {
      key: 'source',
      label: 'Source for this application',
      noRequired: true,
      note: 'Defaults to the candidate’s own source when hidden or left on “Use the candidate’s source”.',
    },
  ],
});

export const PIPELINE_SCREENING_FORM = defineHrForm({
  key: 'screening',
  title: 'HR screening',
  where: 'Recruitment Pipeline › Screen candidate',
  fields: [
    // The yes/no checks along the top of the dialog
    { key: 'qualificationMatch', label: 'Qualification matches', group: 'Match', noRequired: true, note: 'Recorded as Yes when hidden.' },
    { key: 'experienceMatch', label: 'Experience matches', group: 'Match', noRequired: true, note: 'Recorded as Yes when hidden.' },
    { key: 'skillMatch', label: 'Skills match', group: 'Match', noRequired: true, note: 'Recorded as Yes when hidden.' },
    { key: 'locationWilling', label: 'Willing for the location', group: 'Match', noRequired: true, note: 'Recorded as Yes when hidden.' },
    { key: 'siteWilling', label: 'Willing for site postings', group: 'Match', noRequired: true, note: 'Recorded as Yes when hidden.' },

    // Figures
    { key: 'currentCtc', label: 'Current CTC', group: 'Candidate details', note: 'Takes the candidate’s recorded CTC when left blank; that counts as filled in.' },
    { key: 'expectedCtc', label: 'Expected CTC', group: 'Candidate details', note: 'Takes the candidate’s recorded expectation when left blank; that counts as filled in.' },
    { key: 'noticePeriodDays', label: 'Notice period (days)', group: 'Candidate details', note: 'Takes the candidate’s recorded notice period when left blank; that counts as filled in.' },
    { key: 'interviewAvailability', label: 'Interview availability', group: 'Candidate details' },

    // The recruiter's view
    { key: 'reasonForChange', label: 'Reason for change', group: 'Assessment' },
    { key: 'communicationAssessment', label: 'Communication assessment', group: 'Assessment' },
    { key: 'recruiterRecommendation', label: 'Recruiter recommendation', group: 'Assessment' },
    { key: 'result', label: 'Result', group: 'Assessment', locked: true, note: 'Decides the stage the candidate moves to: Shortlisted, Rejected, On hold or Talent pool.' },
  ],
});

export const PIPELINE_EXIT_FORM = defineHrForm({
  key: 'pipelineExit',
  title: 'Pipeline exit',
  where: 'Recruitment Pipeline › Card menu › Exit pipeline (Rejected, Withdrawn, On hold, Talent pool …)',
  fields: [
    { key: 'reason', label: 'Reason', note: 'Kept as the exit reason; for Talent pool it is also the pool entry’s reason.' },
    { key: 'remarks', label: 'Remarks' },
  ],
});

export const PIPELINE_FORMS: HrFormDef[] = [PIPELINE_ADD_CANDIDATE_FORM, PIPELINE_SCREENING_FORM, PIPELINE_EXIT_FORM];
