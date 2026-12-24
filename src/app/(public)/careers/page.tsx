import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { cache } from 'react';
import { CareersErrorView, CareersFrame, CareersIndexView } from '@/components/hr/careers-public';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { JOB_CHANNEL_SRC, careersIndexUrl, channelFromSrc } from '@/lib/hr-careers';
import { careersBaseUrl, loadCareersCompany, loadOpenVacancies } from '@/lib/hr-careers-server';

// Vacancies open and close all day; the page is read fresh every time.
export const dynamic = 'force-dynamic';

/** Read once per request, shared by the page and its metadata. */
const loadCareers = cache(async () => {
  const company = await loadCareersCompany();
  try {
    const index = await loadOpenVacancies(getFirebaseAdminFirestore(), { channels: ['careers'] });
    return { company, index };
  } catch (error) {
    console.error('[careers] the open positions could not be read', error);
    return { company, index: null };
  }
});

export async function generateMetadata(): Promise<Metadata> {
  const { company, index } = await loadCareers();
  const title = index?.settings.pageTitle || `Careers at ${company.name}`;
  const description = (index?.settings.pageIntro || `Open positions at ${company.name}.`).slice(0, 200);
  const url = careersIndexUrl(careersBaseUrl(await headers()));
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    openGraph: {
      title,
      description,
      url,
      siteName: company.name,
      type: 'website',
      ...(company.logoUrl && /^https?:\/\//.test(company.logoUrl) ? { images: [{ url: company.logoUrl }] } : {}),
    },
  };
}

/**
 * `/careers` — the company's open positions (src/lib/hr-careers.ts): every live vacancy published
 * to the careers website, newest first, with HR Settings' page title and introduction. Public. A
 * `?src=` (say the careers link shared on LinkedIn) is carried on to each vacancy, so an application
 * from there is filed under that channel.
 */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const rawSrc = typeof params.src === 'string' ? params.src : '';
  const channel = channelFromSrc(rawSrc);
  const src = rawSrc && channel !== 'careers' ? JOB_CHANNEL_SRC[channel] : null;
  const { company, index } = await loadCareers();

  return (
    <CareersFrame company={company}>
      {index ? (
        <CareersIndexView
          title={index.settings.pageTitle}
          intro={index.settings.enabled ? index.settings.pageIntro : ''}
          vacancies={index.records.map(record => record.vacancy)}
          src={src}
        />
      ) : (
        <CareersErrorView />
      )}
    </CareersFrame>
  );
}
