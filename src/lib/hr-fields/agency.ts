import { defineHrForm, type HrFormDef } from '../hr-field-control';

/**
 * The agency form of `src/components/hr/agencies.tsx` (add and edit share it). Keys are the form's
 * own state keys.
 *
 * Locked: the agency name, the agency's identity in the list and in the Agency Performance report.
 * The performance figures on the list are worked out from applications, not typed in, so they are
 * not fields.
 */
export const AGENCY_FORM = defineHrForm({
  key: 'agency',
  title: 'Recruitment agency',
  where: 'Recruitment Agencies › Add agency / Edit',
  fields: [
    { key: 'name', label: 'Agency name', locked: true, note: 'Names the agency in the list and in the Agency Performance report.' },
    { key: 'contactPerson', label: 'Contact person' },
    { key: 'mobile', label: 'Mobile' },
    { key: 'email', label: 'Email' },
    { key: 'gstin', label: 'GSTIN' },
    { key: 'agreementRef', label: 'Agreement reference' },
    { key: 'validFrom', label: 'Valid from' },
    { key: 'validUntil', label: 'Valid until' },
    { key: 'feeType', label: 'Fee type', noRequired: true, note: 'Decides which fee field is shown. Defaults to Percentage of CTC when hidden.' },
    { key: 'feePercent', label: 'Fee (% of annual CTC)', note: 'Shown when the fee type is Percentage of CTC.' },
    { key: 'flatFee', label: 'Flat fee', note: 'Shown when the fee type is Flat fee.' },
    { key: 'replacementGuaranteeDays', label: 'Replacement guarantee (days)' },
    { key: 'paymentTermsDays', label: 'Payment terms (days)' },
    { key: 'status', label: 'Status', noRequired: true, note: 'Defaults to Active when hidden; an existing agency keeps its status.' },
    { key: 'permittedRoles', label: 'Roles permitted', note: 'Picked from the designations in HR Settings › Masters. None picked means any role.' },
    { key: 'address', label: 'Address' },
    { key: 'notes', label: 'Notes' },
  ],
});

export type AgencyFieldKey = (typeof AGENCY_FORM.fields)[number]['key'];

/** The forms of `src/components/hr/agencies.tsx`. */
export const AGENCY_FORMS: HrFormDef[] = [AGENCY_FORM];
