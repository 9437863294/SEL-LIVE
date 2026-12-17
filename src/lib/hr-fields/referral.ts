import { defineHrForm, type HrFormDef } from '../hr-field-control';

/**
 * The referral dialog of `src/components/hr/referrals.tsx`. Field keys are the keys of the referral
 * `submitReferral` saves.
 *
 * Locked: the candidate's name and mobile, which the service refuses to save without.
 */
export const REFERRAL_FORM = defineHrForm({
  key: 'referral',
  title: 'Employee referral',
  where: 'Referrals › Refer a candidate',
  fields: [
    {
      key: 'referredByEmployeeId',
      label: 'Referring employee',
      note: 'Links the referral reward to payroll. Falls back to the person signed in when left blank or hidden.',
    },
    { key: 'candidateName', label: 'Candidate name', locked: true },
    { key: 'candidateMobile', label: 'Candidate mobile', locked: true },
    { key: 'candidateEmail', label: 'Candidate email' },
    { key: 'relationship', label: 'How you know them' },
    { key: 'resumeUrl', label: 'Resume URL' },
    { key: 'remarks', label: 'Remarks' },
  ],
});

export const REFERRAL_FORMS: HrFormDef[] = [REFERRAL_FORM];
