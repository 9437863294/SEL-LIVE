import FDLifecycleWorkspace from '@/components/fixed-deposit/lifecycle-workspace';

export default async function FDReleasesPage({
  searchParams,
}: {
  searchParams: Promise<{ assignmentId?: string }>;
}) {
  const { assignmentId } = await searchParams;
  return (
    <FDLifecycleWorkspace kind="releases" initialAssignmentId={assignmentId} />
  );
}
