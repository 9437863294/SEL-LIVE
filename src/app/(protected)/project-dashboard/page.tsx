import type { Metadata } from 'next';
import { Suspense } from 'react';

import ProjectDashboard from '@/components/project-dashboard/dashboard';

export const metadata: Metadata = {
  title: 'Project Dashboard | SEL Live',
  description: 'One project on one page: billed, received and spent, work done, bank guarantees, insurance, vehicles and people.',
};

/** Reading `?project=` needs a Suspense boundary above it. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <ProjectDashboard />
    </Suspense>
  );
}
