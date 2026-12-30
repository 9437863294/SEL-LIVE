import FDLifecycleWorkspace from '@/components/fixed-deposit/lifecycle-workspace';

export default async function FDClosePage({
  params,
}: {
  params: Promise<{ fdId: string }>;
}) {
  const { fdId } = await params;
  return <FDLifecycleWorkspace kind="closures" initialFdId={fdId} />;
}
