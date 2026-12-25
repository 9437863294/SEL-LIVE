'use client';

import { useParams } from 'next/navigation';
import RecurringMasterDetailPage from '@/components/recurring-payments/master-detail-page';

export default function Page() {
  const params = useParams<{ masterId: string }>();
  const masterId = params?.masterId || '';
  // Keyed, so moving from a master to its copy starts afresh instead of showing the old one's data.
  return <RecurringMasterDetailPage key={masterId} masterId={masterId} />;
}
