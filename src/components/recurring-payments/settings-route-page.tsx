'use client';

import { useAuth } from '@/components/auth/AuthProvider';
import RecurringPaymentSettingsPanel, { type RecurringSettingsSection } from '@/components/recurring-payments/settings-panel';

export default function RecurringSettingsRoutePage({ tab }: { tab: RecurringSettingsSection }) {
  const { user } = useAuth();
  const organizationId = user?.organizationId || 'default';
  // Keyed, so an edit begun for one organization is never carried into another's settings.
  return <RecurringPaymentSettingsPanel key={organizationId} organizationId={organizationId} section={tab} />;
}
