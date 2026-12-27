import { NextResponse } from 'next/server';
import { runInsuranceDaily } from '@/lib/insurance-daily-server';

/**
 * The insurance module's daily job (Cloud Scheduler, `CRON_SECRET`): premiums, project renewals and
 * licences falling due, and the workflow tasks for them. Settings › Reminders says who is told.
 */
export async function GET(request: Request) {
  // Fail closed: without a configured secret this route would let anyone trigger notifications.
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: 'CRON_SECRET is not configured.' }, { status: 503 });
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await runInsuranceDaily()) });
  } catch (error) {
    console.error('[insurance-reminders]', error);
    return NextResponse.json({ error: 'The insurance daily check failed.' }, { status: 500 });
  }
}
