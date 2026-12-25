import { Suspense } from 'react';
import InfrastructureScreen from '@/components/server-monitoring/infrastructure';
import { Waiting } from '@/components/server-monitoring/screen';

/** The screen reads the resource from the address, which needs a boundary above it. */
export default function InfrastructurePage() {
  return (
    <Suspense fallback={<Waiting />}>
      <InfrastructureScreen />
    </Suspense>
  );
}
