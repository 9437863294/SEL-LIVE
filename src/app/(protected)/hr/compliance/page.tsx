import { Suspense } from 'react';
import ComplianceDashboard from '@/components/hr/compliance/dashboard';

export default function Page() {
  // The month is in the address (?month=), which a page may only read inside a Suspense boundary.
  return <Suspense><ComplianceDashboard /></Suspense>;
}
