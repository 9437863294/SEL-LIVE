'use client';

import { useParams } from 'next/navigation';
import CandidateDocumentsPage from '@/components/hr/candidate-documents-page';

export default function Page() {
  const params = useParams<{ candidateId: string }>();
  return <CandidateDocumentsPage candidateId={params?.candidateId || ''} />;
}
