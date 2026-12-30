import { EditFixedDeposit } from '@/components/fixed-deposit/fd-form';

export default async function EditFDPage({
  params,
}: {
  params: Promise<{ fdId: string }>;
}) {
  const { fdId } = await params;
  return <EditFixedDeposit fdId={fdId} />;
}
