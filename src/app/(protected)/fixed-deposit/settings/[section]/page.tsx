import FDSettingsHub from '@/components/fixed-deposit/settings-hub';

export default async function FDSettingsSectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  return <FDSettingsHub section={section} />;
}
