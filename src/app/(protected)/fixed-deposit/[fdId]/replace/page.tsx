import FDLifecycleWorkspace from '@/components/fixed-deposit/lifecycle-workspace';

export default async function FDReplacePage({
  searchParams,
}: {
  searchParams: Promise<{ assignmentId?: string }>;
}) {
  const { assignmentId } = await searchParams;
  return (
    <FDLifecycleWorkspace
      kind="replacements"
      initialAssignmentId={assignmentId}
    />
  );
}
