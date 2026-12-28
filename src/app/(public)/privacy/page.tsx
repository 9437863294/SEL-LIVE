import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { cache } from 'react';
import { CareersFrame } from '@/components/hr/careers-public';
import { PrivacyPolicyView } from '@/components/legal/privacy-policy';
import { careersBaseUrl, loadCareersCompany } from '@/lib/hr-careers-server';

// The company's name and contact details come from Settings › Company Profile, read fresh.
export const dynamic = 'force-dynamic';

/** Read once per request, shared by the page and its metadata. */
const loadCompany = cache(loadCareersCompany);

export async function generateMetadata(): Promise<Metadata> {
  const company = await loadCompany();
  const title = `Privacy policy — ${company.name}`;
  const description = `What information SEL Live collects, why, who it is shared with, and the choices you have.`;
  const url = `${careersBaseUrl(await headers())}/privacy`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: company.name, type: 'website' },
  };
}

/**
 * `/privacy` — the privacy policy. Public: Google's sign-in screen links here, and Google reads it
 * when it checks the app's branding (docs/office-hub.md §14).
 */
export default async function Page() {
  const company = await loadCompany();
  return (
    <CareersFrame company={company} section="Privacy" homeHref="/">
      <PrivacyPolicyView company={company} />
    </CareersFrame>
  );
}
