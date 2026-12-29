'use client';

import { Suspense } from 'react';
import { useParams } from 'next/navigation';
import CompliancePackPage from '@/components/hr/compliance/pack';

export default function Page() {
  const params = useParams<{ poId: string; month: string }>();
  // The open tab is in the address (?tab=), which a page may only read inside a Suspense boundary.
  return <Suspense><CompliancePackPage orderId={params?.poId ?? ''} month={params?.month ?? ''} /></Suspense>;
}
