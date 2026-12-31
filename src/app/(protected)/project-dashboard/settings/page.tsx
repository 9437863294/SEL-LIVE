import type { Metadata } from 'next';

import RoiSettingsHub from '@/components/project-dashboard/settings-hub';

export const metadata: Metadata = { title: 'Settings | Project Dashboard | SEL Live' };

export default function Page() {
  return <RoiSettingsHub />;
}
