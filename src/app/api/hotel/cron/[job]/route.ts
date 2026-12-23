import { NextResponse } from 'next/server';

import { cronAuthorised } from '@/lib/fleet/server/context';
import { HOTEL_JOBS, runHotelJob } from '@/lib/hotel/server/jobs';

/** The module's scheduled jobs (scripts/setup-cloud-scheduler.sh). Closed unless `CRON_SECRET` is set. */
export async function GET(request: Request, segment: { params: Promise<{ job: string }> }) {
  const denied = cronAuthorised(request);
  if (denied) return denied;
  const { job } = await segment.params;
  if (!Object.hasOwn(HOTEL_JOBS, job)) return NextResponse.json({ error: 'Unknown job.' }, { status: 404 });
  const now = new Date().toISOString();
  try {
    const result = await runHotelJob(job as keyof typeof HOTEL_JOBS, now);
    return NextResponse.json({ job, now, ...result }, { status: result.failed ? 500 : 200 });
  } catch (error) {
    console.error(`[hotel cron ${job}]`, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
    return NextResponse.json({ error: 'The job failed.', job }, { status: 500 });
  }
}
