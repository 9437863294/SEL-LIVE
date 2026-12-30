import { NextResponse } from 'next/server';
import { runFixedDepositDaily } from '@/lib/fixed-deposit-daily-server';

/**
 * The Fixed Deposit module's daily job (Cloud Scheduler, `CRON_SECRET`): holds that have run out,
 * statuses that move with the date, and the reminders set in Settings › Reminders.
 */
export async function GET(request: Request) {
  // Fail closed: without a configured secret this route would let anyone change records and send notices.
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: 'CRON_SECRET is not configured.' }, { status: 503 });
  const given = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || request.headers.get('x-cron-secret');
  if (given !== secret) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    return NextResponse.json({ success: true, ...(await runFixedDepositDaily()) });
  } catch (error) {
    console.error('[fixed-deposit-daily]', error);
    return NextResponse.json({ error: 'The Fixed Deposit daily check failed.' }, { status: 500 });
  }
}
export const POST = GET;
