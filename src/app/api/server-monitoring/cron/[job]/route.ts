import { NextResponse } from 'next/server';

import { cronAuthorised } from '@/lib/fleet/server/context';
import { isMonitoringJob, runMonitoringJob } from '@/lib/server-monitoring/server/jobs';

/** Collection runs up to about three and a half minutes when it has history to catch up on. */
export const maxDuration = 300;

/** The module's scheduled jobs (scripts/setup-cloud-scheduler.sh). Closed unless `CRON_SECRET` is set. */
export async function GET(request: Request, segment: { params: Promise<{ job: string }> }) {
  const denied = cronAuthorised(request);
  if (denied) return denied;
  const { job } = await segment.params;
  if (!isMonitoringJob(job)) return NextResponse.json({ error: 'Unknown job.' }, { status: 404 });
  const now = Date.now();
  try {
    const result = await runMonitoringJob(job, now);
    return NextResponse.json({ job, now: new Date(now).toISOString(), ...result }, { status: result.failed ? 500 : 200 });
  } catch (error) {
    console.error(`[server-monitoring cron ${job}]`, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
    return NextResponse.json({ error: 'The job failed.', job }, { status: 500 });
  }
}
