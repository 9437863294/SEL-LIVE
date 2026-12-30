import FDLifecycleWorkspace from '@/components/fixed-deposit/lifecycle-workspace';

export default async function FDRenewPage({
  params,
}: {
  params: Promise<{ fdId: string }>;
}) {
  const { fdId } = await params;
  return <FDLifecycleWorkspace kind="renewals" initialFdId={fdId} />;
}
