import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { JOB_FEED_CHANNELS, buildJobFeedXml, careersIndexUrl, careersVacancyUrl } from '@/lib/hr-careers';
import { careersBaseUrl, loadCareersCompany, loadOpenVacancies } from '@/lib/hr-careers-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * `GET /api/careers/feed` — the XML job feed (Indeed's format) of every open vacancy on the careers
 * page, and any published only to Indeed (Indeed does not accept a feed that leaves jobs out). Each
 * has its `?src=indeed` apply link so applications through it are filed as Indeed. Only while HR Settings › AI & automation › Careers has the job feed on; 404 otherwise.
 * Public: beyond what a vacancy page shows it carries only the Indeed account email, which Indeed requires.
 */
export async function GET(request: Request) {
  try {
    const db = getFirebaseAdminFirestore();
    const { settings, records } = await loadOpenVacancies(db, { channels: JOB_FEED_CHANNELS });
    if (!settings.enabled || !settings.jobFeed) {
      return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
    }
    const baseUrl = careersBaseUrl(request.headers);
    const company = await loadCareersCompany();
    const xml = buildJobFeedXml({
      publisher: company.name,
      publisherUrl: company.website || careersIndexUrl(baseUrl),
      indeedAccountEmail: settings.indeedAccountEmail,
      company,
      items: records.map(record => ({ vacancy: record.vacancy, url: careersVacancyUrl(baseUrl, record.posting.slug, 'indeed') })),
    });
    return new Response(xml, {
      headers: {
        'content-type': 'application/xml; charset=utf-8',
        // Boards poll it; a few minutes old is fine and spares the database.
        'cache-control': 'public, max-age=300, s-maxage=300',
        'x-content-type-options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('[careers/feed] failed', error);
    return new Response('The job feed is unavailable right now.', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  }
}
