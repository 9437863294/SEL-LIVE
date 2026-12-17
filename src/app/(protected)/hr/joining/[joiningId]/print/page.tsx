'use client';

import { useParams } from 'next/navigation';
import AppointmentLetterPage from '@/components/hr/appointment-letter-page';

export default function Page() {
  const params = useParams<{ joiningId: string }>();
  return <AppointmentLetterPage joiningId={params?.joiningId || ''} />;
}
