import { defineHrForm, type HrFormDef } from '../hr-field-control';

/**
 * The forms of `src/components/hr/joining-panel.tsx`. Keys are the dialogs' own state keys.
 *
 * Locked: what the service refuses to save without — the actual joining date (`confirmJoining`),
 * the attached document's URL (`recordDocumentUpload`), the remarks on a rejected, re-upload or
 * waived document (`verifyDocument`), the revised date and reason for postponing (`postponeJoining`)
 * and the reason for a joining that did not happen (`markNotJoined`).
 */
export const JOINING_CONFIRM_FORM = defineHrForm({
  key: 'joiningConfirm',
  title: 'Confirm joining',
  where: 'Joining › Joined',
  fields: [
    {
      key: 'actualJoiningDate',
      label: 'Actual joining date',
      locked: true,
      group: 'Joining',
      note: 'Becomes the employee’s date of joining. Prefilled from the planned (or revised) date.',
    },
    {
      key: 'employeeCode',
      label: 'Employee code',
      group: 'Joining',
      note: 'Left blank, or hidden, the next code in the series set under General is allocated.',
    },
    { key: 'bankAccount', label: 'Bank account number', group: 'Missing employee information' },
    { key: 'ifsc', label: 'IFSC', group: 'Missing employee information' },
    { key: 'pan', label: 'PAN', group: 'Missing employee information', note: 'Takes the PAN on the candidate record when left blank.' },
    { key: 'uan', label: 'UAN', group: 'Missing employee information' },
    { key: 'address', label: 'Address', group: 'Missing employee information' },
  ],
});

export type JoiningConfirmFieldKey = (typeof JOINING_CONFIRM_FORM.fields)[number]['key'];

export const JOINING_POSTPONE_FORM = defineHrForm({
  key: 'joiningPostpone',
  title: 'Postpone joining',
  where: 'Joining › Postpone joining',
  fields: [
    {
      key: 'revisedJoiningDate',
      label: 'Revised joining date',
      locked: true,
      note: 'The reminder schedule restarts from this date.',
    },
    { key: 'reason', label: 'Reason for postponing', locked: true },
  ],
});

export const JOINING_NOT_JOINED_FORM = defineHrForm({
  key: 'joiningNotJoined',
  title: 'Did not join / cancel the offer',
  where: 'Joining › Did not join / Cancel the offer',
  fields: [
    { key: 'reason', label: 'Reason', locked: true, note: 'Recorded on the joining, the application and the withdrawn offer.' },
  ],
});

export const DOCUMENT_ATTACH_FORM = defineHrForm({
  key: 'documentAttach',
  title: 'Attach a pre-joining document',
  where: 'Pre-Joining › Documents › Upload / Replace',
  fields: [{ key: 'fileUrl', label: 'Document URL', locked: true }],
});

export const DOCUMENT_VERIFICATION_FORM = defineHrForm({
  key: 'documentVerification',
  title: 'Document decision remarks',
  where: 'Pre-Joining › Documents › Re-upload required / Rejected / Waive',
  fields: [
    {
      key: 'remarks',
      label: 'Remarks to the candidate',
      locked: true,
      note: 'Every rejection, re-upload request and waiver needs a written remark; a waiver records it as the waiver reason.',
    },
  ],
});

/**
 * The post-joining steps ticked off on a joined candidate (spec section 36). Each is a tick box, so
 * HR can rename or hide a step, never make it "required".
 */
export const ONBOARDING_FORM = defineHrForm({
  key: 'onboarding',
  title: 'Onboarding steps',
  where: 'Joining › Onboarding',
  fields: [
    { key: 'employeeMasterCreated', label: 'Employee master created', noRequired: true, note: 'Ticked automatically when the joining is confirmed.' },
    { key: 'officialEmailRequested', label: 'Official email requested', noRequired: true },
    { key: 'attendanceEnrolled', label: 'Attendance enrolment', noRequired: true },
    { key: 'payrollActivated', label: 'Payroll activation', noRequired: true },
    { key: 'reportingHierarchySet', label: 'Reporting hierarchy', noRequired: true },
    { key: 'appLoginCreated', label: 'App login created', noRequired: true },
    { key: 'inductionScheduled', label: 'Induction scheduled', noRequired: true },
  ],
});

export type OnboardingFieldKey = (typeof ONBOARDING_FORM.fields)[number]['key'];

/** The forms of `src/components/hr/joining-panel.tsx`. */
export const JOINING_FORMS: HrFormDef[] = [
  JOINING_CONFIRM_FORM,
  JOINING_POSTPONE_FORM,
  JOINING_NOT_JOINED_FORM,
  DOCUMENT_ATTACH_FORM,
  DOCUMENT_VERIFICATION_FORM,
  ONBOARDING_FORM,
];
