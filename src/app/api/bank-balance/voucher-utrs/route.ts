import { NextResponse } from 'next/server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { AccessDeniedError, accessErrorResponse, authenticateAccess } from '@/lib/access-control-server';
import { hasPermission } from '@/lib/access-control';
import { requestProvenance } from '@/lib/activity-logger-server';
import { saveVoucherUtrs } from './save';

/**
 * UTR numbers for a transfer that has already gone out.
 *
 * `POST /api/bank-balance/voucher-utrs` `{ voucherId, utrs: [{ lineId, utrNumber }] }`
 *
 * The bank gives the UTR after the voucher is issued, often the next day. The database rules let a
 * browser change nothing on an issued voucher but its status, so this does it, for whoever may issue
 * payments (`Bank Balance.Expenses · Add`). It writes the UTR and nothing else: no amount, account
 * or date can be sent. See `saveVoucherUtrs`.
 */

export const runtime = 'nodejs';

const MAX_LINES = 200;

export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    if (!hasPermission(context.access, 'Bank Balance.Expenses', 'Add')) {
      throw new AccessDeniedError('Entering UTR numbers needs permission to add payments in Bank Balance.');
    }
    const body = (await request.json().catch(() => null)) as { voucherId?: unknown; utrs?: unknown } | null;
    const voucherId = typeof body?.voucherId === 'string' ? body.voucherId.trim() : '';
    const utrs: unknown[] | null = Array.isArray(body?.utrs) ? (body?.utrs as unknown[]) : null;
    if (!voucherId || voucherId.includes('/') || !utrs || !utrs.length || utrs.some((item) => !item || typeof item !== 'object')) {
      return NextResponse.json({ error: 'A voucher and at least one UTR number are required.' }, { status: 400 });
    }
    if (utrs.length > MAX_LINES) return NextResponse.json({ error: `At most ${MAX_LINES} UTR numbers at a time.` }, { status: 400 });

    const saved = await saveVoucherUtrs(
      getFirebaseAdminFirestore(),
      { userId: context.userId, userName: context.userName, userEmail: context.userEmail, ...requestProvenance(request) },
      voucherId,
      utrs as Array<{ lineId?: unknown; utrNumber?: unknown }>,
    );
    return NextResponse.json(saved, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
