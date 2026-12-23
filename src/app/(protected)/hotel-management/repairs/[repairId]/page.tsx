import { RepairScreen } from '@/components/hotel/repairs';

export default async function Page({ params }: { params: Promise<{ repairId: string }> }) {
  const { repairId } = await params;
  return <RepairScreen key={repairId} repairId={repairId} />;
}
