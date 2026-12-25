'use client';

import { ExpenseSettings } from './expense-settings';
import { ApprovalRulesSettings } from './settings/approval-rules';
import { AutomationSettings } from './settings/automation-settings';
import { NotificationSettings } from './settings/notification-settings';
import { OrganizationControls } from './settings/organization-controls';

export type RecurringSettingsSection = 'approvals' | 'notifications' | 'automation' | 'organization' | 'expenses';

const SECTIONS = {
  approvals: ApprovalRulesSettings,
  notifications: NotificationSettings,
  automation: AutomationSettings,
  organization: OrganizationControls,
  expenses: ExpenseSettings,
} as const;

/** One settings page of the five that write the organization's settings; each is in `settings/` or beside this file. */
export default function RecurringPaymentSettingsPanel({ organizationId, section }: { organizationId: string; section: RecurringSettingsSection }) {
  const Section = SECTIONS[section];
  return <Section organizationId={organizationId} />;
}
