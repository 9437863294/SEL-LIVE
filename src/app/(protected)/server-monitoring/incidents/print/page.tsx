import { Suspense } from 'react';

import { IncidentPrint as Screen } from '@/components/server-monitoring/print';
import { Waiting } from '@/components/server-monitoring/screen';

/** The screen reads its filters from the address, which needs a boundary above it. */
export default function Page() {
  return (
    <Suspense fallback={<Waiting />}>
      <Screen />
    </Suspense>
  );
}
