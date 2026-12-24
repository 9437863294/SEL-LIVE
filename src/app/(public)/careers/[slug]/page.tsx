import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { cache } from 'react';
import { CareersClosedView, CareersErrorView, CareersFrame, CareersVacancyView } from '@/components/hr/careers-public';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import {
  JOB_CHANNEL_SRC,
  buildJobPostingJsonLd,
  careersVacancyUrl,
  channelFromSrc,
  cleanReferralMark,
  jsonLdScript,
} from '@/lib/hr-careers';
import { careersBaseUrl, findVacancyBySlug, loadCareersCompany } from '@/lib/hr-careers-server';

// A vacancy can close at any moment; never served from a cache.
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

/** Read once per request, shared by the page and its metadata. */
const loadVacancy = cache(async (slug: string) => {
  const company = await loadCareersCompany();
  try {
    return { company, lookup: await findVacancyBySlug(getFirebaseAdminFirestore(), slug.toLowerCase()) };
  } catch (error) {
    console.error('[careers] the vacancy could not be read', error);
    return { company, lookup: null };
  }
});

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const { company, lookup } = await loadVacancy(slug);
  const vacancy = lookup?.state === 'open' ? lookup.record?.vacancy : null;
  if (!vacancy) return { title: { absolute: `Position closed — ${company.name}` }, robots: { index: false, follow: true } };

  const url = careersVacancyUrl(careersBaseUrl(await headers()), vacancy.slug);
  const title = `${vacancy.title}${vacancy.location ? `, ${vacancy.location}` : ''} — ${company.name}`;
  const description = (
    vacancy.summary || [vacancy.title, vacancy.location, vacancy.experience, vacancy.qualification].filter(Boolean).join(' · ')
  ).slice(0, 200);
  // LinkedIn, WhatsApp and the rest build their link preview from these.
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
 * `/careers/<slug>` — one vacancy and its application form (src/lib/hr-careers.ts). Public. `src`
 * names the channel the link was shared on and `ref` an employee's referral; both go with the
 * application. A closed, expired or unknown vacancy shows a polite "no longer open". With the job
 * feed on, the page carries schema.org JobPosting markup for Google for Jobs and job boards.
 */
export default async function Page({ params, searchParams }: Params & { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const { company, lookup } = await loadVacancy(slug);

  if (!lookup) {
    return (
      <CareersFrame company={company}>
        <CareersErrorView />
      </CareersFrame>
    );
  }
  if (lookup.state !== 'open' || !lookup.record || !lookup.settings) {
    return (
      <CareersFrame company={company}>
        <CareersClosedView title={lookup.record?.vacancy.title ?? null} />
      </CareersFrame>
    );
  }

  const { record, settings } = lookup;
  const vacancy = record.vacancy;
  const rawSrc = typeof query.src === 'string' ? query.src : '';
  const src = rawSrc ? JOB_CHANNEL_SRC[channelFromSrc(rawSrc)] : null;
  const ref = cleanReferralMark(typeof query.ref === 'string' ? query.ref : null);
  const baseUrl = careersBaseUrl(await headers());
  const jsonLd = settings.careers.jobFeed
    ? jsonLdScript(buildJobPostingJsonLd(vacancy, { url: careersVacancyUrl(baseUrl, vacancy.slug), company }))
    : null;

  return (
    <CareersFrame company={company}>
      {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />}
      <CareersVacancyView
        vacancy={vacancy}
        form={{
          slug: vacancy.slug,
          src,
          ref,
          consentText: settings.careers.consentText,
          requireResume: settings.careers.requireResume,
          backHref: src && src !== 'careers' ? `/careers?src=${src}` : '/careers',
        }}
      />
    </CareersFrame>
  );
}
