import type { Metadata } from 'next';
import { DocumentPortalPage } from '@/components/hr/document-portal-page';

export const metadata: Metadata = {
  title: 'Upload your documents',
  // A personal link: never indexed, never followed.
  robots: { index: false, follow: false },
};

/** `/documents/<token>` — the candidate's document upload page (src/lib/hr-document-portal.ts). */
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <DocumentPortalPage token={token} />;
}
