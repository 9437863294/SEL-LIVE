'use client';

import { useParams } from 'next/navigation';
import ComplianceOrderSetup from '@/components/hr/compliance/order-setup';

export default function Page() {
  const params = useParams<{ poId: string }>();
  return <ComplianceOrderSetup orderId={params?.poId ?? ''} />;
}
