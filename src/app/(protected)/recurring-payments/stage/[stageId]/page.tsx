'use client';

import { Suspense } from 'react';
import { useParams } from 'next/navigation';
import ProfessionalRecurringWorkflowStage from '@/components/recurring-payments/professional-workflow-stage';

export default function Page() {
  const params = useParams<{ stageId: string }>();
  const stageId = params?.stageId || '';
  return (
    <Suspense>
      {/* A fresh page per step: filters, ticks and an open payment do not follow into another one. */}
      <ProfessionalRecurringWorkflowStage key={stageId} stageId={stageId} />
    </Suspense>
  );
}
