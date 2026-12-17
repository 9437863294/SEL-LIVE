import type { HrFormDef } from '../hr-field-control';
import { AGENCY_FORMS } from './agency';
import { CANDIDATE_FORMS } from './candidate';
import { INTERVIEW_FORMS } from './interview';
import { JOINING_FORMS } from './joining';
import { MANPOWER_FORMS } from './manpower';
import { OFFER_FORMS } from './offer';
import { PIPELINE_FORMS } from './pipeline';
import { REFERRAL_FORMS } from './referral';
import { REQUIREMENT_FORMS } from './requirement';
import { REQUIREMENT_ACTION_FORMS } from './requirement-actions';
import { SELECTION_FORMS } from './selection';
import { TALENT_POOL_FORMS } from './talent-pool';

/**
 * Every HR form HR can configure under Settings › Form fields, in the order a vacancy travels
 * through them. A form is listed by importing its file's array here; nothing else registers it.
 */
export const HR_FORMS: ReadonlyArray<HrFormDef> = [
  ...MANPOWER_FORMS,
  ...REQUIREMENT_FORMS,
  ...REQUIREMENT_ACTION_FORMS,
  ...CANDIDATE_FORMS,
  ...PIPELINE_FORMS,
  ...INTERVIEW_FORMS,
  ...SELECTION_FORMS,
  ...OFFER_FORMS,
  ...JOINING_FORMS,
  ...TALENT_POOL_FORMS,
  ...AGENCY_FORMS,
  ...REFERRAL_FORMS,
];

export { REQUIREMENT_FORM, type RequirementFieldKey } from './requirement';
