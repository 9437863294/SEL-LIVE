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

export const JOB_DESCRIPTION_FORM = defineHrForm({
  key: 'jobDescription',
  title: 'Job description draft',
  where: 'Requirement › Job description',
  fields: [
    { key: 'generated', label: 'From the requirement', noRequired: true, note: 'Read-only: seeded from the requirement itself.' },
    { key: 'purpose', label: 'Purpose of the role' },
    { key: 'responsibilities', label: 'Key responsibilities' },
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
