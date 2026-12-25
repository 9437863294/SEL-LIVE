import { Suspense } from 'react';

import Screen from '@/components/server-monitoring/performance';
import { Waiting } from '@/components/server-monitoring/screen';

/** The screen reads its filters from the address, which needs a boundary above it. */
export default function Page() {
  return (
    <Suspense fallback={<Waiting />}>
      <Screen />
    </Suspense>
  );
}
