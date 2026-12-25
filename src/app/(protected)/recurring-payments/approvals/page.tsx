import { Suspense } from 'react';
import ApprovalCenter from '@/components/recurring-payments/approval-center';

export default function Page() {
  // The approval centre reads its view from the address, which a prerendered page needs a boundary for.
  return (
    <Suspense>
      <ApprovalCenter />
    </Suspense>
  );
}
