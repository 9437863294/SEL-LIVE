import type { Metadata } from 'next';
import { ScreeningPortalPage } from '@/components/hr/screening-portal-page';

export const metadata: Metadata = {
  title: 'A few questions about your application',
  // A personal link: never indexed, never followed.
  robots: { index: false, follow: false },
};

/** `/screening/<token>` — the candidate's screening questions (src/lib/hr-screening.ts). */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ScreeningPortalPage token={token} />;
}
