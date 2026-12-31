import type { Metadata } from 'next';

import RoiSettingsHub from '@/components/project-dashboard/settings-hub';

export const metadata: Metadata = { title: 'Settings | Project Dashboard | SEL Live' };

export default async function Page({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  return <RoiSettingsHub section={section} />;
}
