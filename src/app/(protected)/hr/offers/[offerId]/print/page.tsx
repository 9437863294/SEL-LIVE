'use client';

import { useParams } from 'next/navigation';
import OfferLetterPage from '@/components/hr/offer-letter-page';

export default function Page() {
  const params = useParams<{ offerId: string }>();
  return <OfferLetterPage offerId={params?.offerId || ''} />;
}
