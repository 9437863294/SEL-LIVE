import { defineHrForm, type HrFormDef } from '../hr-field-control';

/**
 * The forms of `src/components/hr/candidate-database.tsx`. Keys are the form's own state keys, so the
 * form reads `fields.field('mobile')` for `form.mobile`.
 *
 * Locked: the name, which `createCandidate` refuses to save without. Mobile and email are not locked
 * one by one: the service needs one of the two, so the form checks that either is filled and keeps
 * Mobile on screen if HR hides both.
 */
export const CANDIDATE_FORM = defineHrForm({
  key: 'candidate',
  title: 'Candidate',
  where: 'Candidate Database › Add candidate',
  fields: [
    { key: 'name', label: 'Name', locked: true, note: 'Every candidate needs a name; the duplicate check matches on it too.' },
    {
      key: 'mobile',
      label: 'Mobile',
      note: 'A candidate needs a mobile or an email. The duplicate check matches on it. Stays on the form if Email is hidden as well.',
    },
    { key: 'email', label: 'Email', note: 'A candidate needs a mobile or an email. The duplicate check matches on it.' },
    { key: 'dateOfBirth', label: 'Date of birth', note: 'With the name, flags a probable duplicate.' },
    { key: 'currentCompany', label: 'Current company' },
    { key: 'currentDesignation', label: 'Current designation', note: 'Copied to the talent pool and used when matching it to requirements.' },
    { key: 'currentLocation', label: 'Current location', note: 'Copied to the talent pool and used when matching it to requirements.' },
    { key: 'address', label: 'Postal address', note: 'Printed in the To-block of the offer letter.' },
    { key: 'source', label: 'Source', noRequired: true, note: 'Defaults to Direct Application when hidden.' },
    { key: 'totalExperienceYears', label: 'Total experience (years)', note: 'Used when matching the talent pool to requirements.' },
    { key: 'relevantExperienceYears', label: 'Relevant experience (years)' },
    { key: 'currentCtc', label: 'Current CTC' },
    { key: 'expectedCtc', label: 'Expected CTC' },
    { key: 'noticePeriodDays', label: 'Notice period (days)' },
    { key: 'qualification', label: 'Qualification' },
    { key: 'skills', label: 'Skills', note: 'Used when matching the talent pool to requirements. Suggested from HR Settings › Masters › Skills.' },
    { key: 'resume', label: 'Resume', note: 'An uploaded file or a link to one.' },
    { key: 'sourceDetail', label: 'Source detail' },
  ],
});

export type CandidateFieldKey = (typeof CANDIDATE_FORM.fields)[number]['key'];

/** The do-not-hire flag, set or cleared from the candidate list. */
export const CANDIDATE_DO_NOT_HIRE_FORM = defineHrForm({
  key: 'candidateDoNotHire',
  title: 'Do-not-hire flag',
  where: 'Candidate Database › Mark do not hire / Remove flag',
  fields: [
    {
      key: 'reason',
      label: 'Reason',
      locked: true,
      note: 'A reason is needed both to set and to clear the flag; it is recorded in the activity log.',
    },
  ],
});

/** The forms of `src/components/hr/candidate-database.tsx`, in the order people meet them. */
export const CANDIDATE_FORMS: HrFormDef[] = [CANDIDATE_FORM, CANDIDATE_DO_NOT_HIRE_FORM];
