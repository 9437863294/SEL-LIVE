import type { Metadata } from 'next';
import { Suspense } from 'react';

import RoiPage from '@/components/project-dashboard/roi-page';

export const metadata: Metadata = {
  title: 'ROI | Project Dashboard | SEL Live',
  description: 'Return on investment of one project, month by month, after the interest on the CC money in it.',
};

/** Reading `?project=` needs a Suspense boundary above it. */
export default function Page() {
  return (
    <Suspense fallback={null}>
      <RoiPage />
    </Suspense>
  );
}
