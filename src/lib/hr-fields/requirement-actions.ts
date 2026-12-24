import { defineHrForm, type HrFormDef } from '../hr-field-control';

/**
 * The forms of the requirement workspace (`src/components/hr/requirement-workspace.tsx`): the
 * dialogs that move a requirement along, the cost dialog and the job-description draft. Field keys
 * are the keys of the service input each form sends, so `fields.field('reason')` is the `reason` the
 * service receives.
 *
 * Locked: only what the service refuses to save without — the primary recruiter, the hold reason,
 * the cancellation reason and the cost amount. Resume has no fields, so it is not listed.
 */

export const ASSIGN_RECRUITER_FORM = defineHrForm({
  key: 'assignRecruiter',
  title: 'Assign recruiter',
  where: 'Requirement › Assign recruiter / Reassign',
  fields: [
    { key: 'primaryRecruiterId', label: 'Primary recruiter', locked: true, note: 'Owns the requirement; it cannot open for sourcing without one.' },
    { key: 'secondaryRecruiterId', label: 'Secondary recruiter', note: 'Also notified of the assignment.' },
    { key: 'targetClosureDate', label: 'Target closure date', note: 'Defaults to today plus the priority’s SLA days, also when hidden.' },
  ],
});

export const REQUIREMENT_HOLD_FORM = defineHrForm({
  key: 'requirementHold',
  title: 'Put a requirement on hold',
  where: 'Requirement › Hold',
  fields: [
    { key: 'reason', label: 'Hold reason', locked: true, note: 'Recorded on the requirement and in its activity log.' },
    { key: 'remarks', label: 'Remarks' },
  ],
});

export const REQUIREMENT_CLOSE_FORM = defineHrForm({
  key: 'requirementClose',
  title: 'Close a requirement',
  where: 'Requirement › Close',
  fields: [
    {
      key: 'closureType',
      label: 'Closure type',
      noRequired: true,
      note: 'Fully or partially filled. When hidden it is fully filled if every position has joined, else partially filled.',
    },
    {
      key: 'reason',
      label: 'Reason',
      note: 'Always asked, and required, for a partial closure — the service needs it there. Hiding it or making it required here applies to fully filled closures.',
    },
  ],
});

export const REQUIREMENT_CANCEL_FORM = defineHrForm({
  key: 'requirementCancel',
  title: 'Cancel a requirement',
  where: 'Requirement › Cancel',
  fields: [
    {
      key: 'positionsCancelled',
      label: 'Positions to cancel',
      required: true,
      note: 'Starts at every unfilled position; fewer leaves the requirement open for the rest. Hidden, the whole requirement is cancelled.',
    },
    {
      key: 'candidateDisposition',
      label: 'What happens to the candidates',
      noRequired: true,
      note: 'Asked only when the whole requirement is cancelled. Defaults to the talent pool.',
    },
    { key: 'reason', label: 'Cancellation reason', locked: true, note: 'Sent to the recruiter, requester and HOD with the cancellation.' },
  ],
});

export const RECRUITMENT_COST_FORM = defineHrForm({
  key: 'recruitmentCost',
  title: 'Recruitment cost',
  where: 'Requirement › Cost › Add cost',
  fields: [
    { key: 'head', label: 'Cost head', noRequired: true, note: 'Defaults to Agency Fee when hidden.' },
    { key: 'amount', label: 'Amount', locked: true, note: 'Feeds the total hiring cost and cost per hire.' },
    { key: 'incurredOn', label: 'Incurred on', note: 'Defaults to today.' },
    { key: 'invoiceRef', label: 'Invoice reference' },
    { key: 'remarks', label: 'Remarks' },
  ],
});

/**
 * The job description editor (src/components/hr/job-description-editor.tsx). The labels are also the
 * headings of the candidate-facing preview, so a renamed field reads the same to HR and to candidates.
 * A hidden field is left alone by "Draft with AI" and keeps what it held.
 */
export const JOB_DESCRIPTION_FORM = defineHrForm({
  key: 'jobDescription',
  title: 'Job description',
  where: 'Requirement › Job description',
  fields: [
    { key: 'generated', label: 'From the requirement', noRequired: true, group: 'Reference', note: 'Read-only: the requirement’s own details, beside the editor.' },
    { key: 'summary', label: 'Role summary', group: 'Opening', note: 'Two or three sentences that open the description.' },
    { key: 'aboutCompany', label: 'About the company', group: 'Opening', note: 'Starts from HR Settings › AI & automation › Job descriptions.' },
    { key: 'purpose', label: 'Purpose of the role', group: 'Opening' },
    { key: 'responsibilities', label: 'Key responsibilities', group: 'Role', note: 'One per line.' },
    { key: 'qualification', label: 'Qualification', group: 'Requirements', note: 'Starts from the requirement’s qualification and specialization.' },
    { key: 'experience', label: 'Experience', group: 'Requirements', note: 'Starts from the requirement’s experience range.' },
    { key: 'industryExperience', label: 'Industry experience', group: 'Requirements' },
    { key: 'technicalSkills', label: 'Technical skills', group: 'Skills', note: 'Starts from the requirement’s mandatory and primary skills.' },
    { key: 'preferredSkills', label: 'Preferred skills', group: 'Skills' },
    { key: 'behaviouralSkills', label: 'Behavioural skills', group: 'Skills' },
    { key: 'certifications', label: 'Certifications', group: 'Skills' },
    { key: 'otherRequirements', label: 'Other requirements', group: 'Skills', note: 'Site work, travel, licences, languages. One per line.' },
    { key: 'location', label: 'Location', group: 'Position', note: 'Starts from the requirement’s location.' },
    { key: 'reportingTo', label: 'Reports to', group: 'Position', note: 'Starts from the requirement’s reporting manager.' },
    { key: 'travel', label: 'Travel', group: 'Position' },
    { key: 'employmentType', label: 'Employment type', group: 'Position', note: 'Starts from the requirement’s employment type.' },
  ],
});

export const REQUIREMENT_ACTION_FORMS: HrFormDef[] = [
  ASSIGN_RECRUITER_FORM,
  REQUIREMENT_HOLD_FORM,
  REQUIREMENT_CANCEL_FORM,
  REQUIREMENT_CLOSE_FORM,
  RECRUITMENT_COST_FORM,
  JOB_DESCRIPTION_FORM,
];
