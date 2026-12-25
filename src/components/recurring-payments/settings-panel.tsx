'use client';

import { ApprovalRulesSettings } from './settings/approval-rules';
import { AutomationSettings } from './settings/automation-settings';
import { NotificationSettings } from './settings/notification-settings';
import { OrganizationControls } from './settings/organization-controls';

export type RecurringSettingsSection = 'approvals' | 'notifications' | 'automation' | 'organization';

const SECTIONS = {
  approvals: ApprovalRulesSettings,
  notifications: NotificationSettings,
  automation: AutomationSettings,
  organization: OrganizationControls,
} as const;

/** One settings page of the four that write the organization's settings; each is in `settings/`. */
export default function RecurringPaymentSettingsPanel({ organizationId, section }: { organizationId: string; section: RecurringSettingsSection }) {
  const Section = SECTIONS[section];
  return <Section organizationId={organizationId} />;
}
