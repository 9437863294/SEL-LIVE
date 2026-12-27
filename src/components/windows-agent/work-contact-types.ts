import type { WorkContactType } from '@/lib/work-calls-model';

/** What each kind of contact is called on screen: the phone's directory, its admin screen, the report. */
export const CONTACT_TYPE_LABELS: Record<WorkContactType, string> = {
  CLIENT: 'Client',
  SITE_MANAGER: 'Site manager',
  VENDOR: 'Vendor',
  CONTRACTOR: 'Contractor',
  EMPLOYEE: 'Employee',
  CONSULTANT: 'Consultant',
  BANK: 'Bank',
  GOVERNMENT: 'Government',
  OTHER: 'Other',
};
