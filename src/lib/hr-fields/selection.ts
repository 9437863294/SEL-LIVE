import { defineHrForm, type HrFormDef } from '../hr-field-control';

/**
 * The forms of `src/components/hr/selection-panel.tsx`. Keys are the dialogs' own state keys.
 *
 * Locked: the proposed CTC, which `createSelectionProposal` refuses to save without — it is the
 * figure the band check, the compensation approval and the offer all run on. Everything else on the
 * proposal is optional to the service and is HR's to configure.
 */
export const SELECTION_PROPOSAL_FORM = defineHrForm({
  key: 'selectionProposal',
  title: 'Selection proposal',
  where: 'Selection & Compensation › Select candidate',
  fields: [
    {
      key: 'proposedCtc',
      label: 'Proposed CTC (annual)',
      locked: true,
      note: 'Checked against the grade band; decides whether compensation approval is raised, and caps the offer.',
    },
    { key: 'proposedJoiningDate', label: 'Proposed joining date', note: 'Prefills the joining date on the offer.' },
    { key: 'noticePeriodDays', label: 'Notice period (days)', note: 'Takes the candidate’s notice period when left blank.' },
    { key: 'relocationRequired', label: 'Relocation required', noRequired: true, note: 'Hidden, the proposal records no relocation.' },
    { key: 'relocationSupport', label: 'Relocation support', note: 'Shown only when relocation is required.' },
    { key: 'specialConditions', label: 'Special conditions', note: 'Carried into the offer when the offer has none of its own.' },
  ],
});

export type SelectionProposalFieldKey = (typeof SELECTION_PROPOSAL_FORM.fields)[number]['key'];

/**
 * The approver's decision on a compensation approval. The service needs a reason to reject, so the
 * remarks are always shown and required on Reject whatever is set here; these settings govern them
 * on Approve.
 */
export const COMPENSATION_DECISION_FORM = defineHrForm({
  key: 'compensationDecision',
  title: 'Compensation decision',
  where: 'Selection & Compensation › Approve / Reject compensation',
  fields: [
    {
      key: 'approvedCtc',
      label: 'Approved CTC',
      note: 'Shown on Approve. Left blank, the proposed figure is approved; it may be lower than proposed, never higher.',
    },
    {
      key: 'remarks',
      label: 'Remarks',
      note: 'These settings apply on Approve. On Reject the remarks are always shown and required: they are the reason recorded.',
    },
  ],
});

export type CompensationDecisionFieldKey = (typeof COMPENSATION_DECISION_FORM.fields)[number]['key'];

/** The forms of `src/components/hr/selection-panel.tsx`. */
export const SELECTION_FORMS: HrFormDef[] = [SELECTION_PROPOSAL_FORM, COMPENSATION_DECISION_FORM];
