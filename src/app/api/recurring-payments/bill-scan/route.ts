import { NextResponse } from 'next/server';
import { AccessDeniedError, authenticateAccess } from '@/lib/access-control-server';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { answerBillScan, billScanConfigured, billScanFailure, NO_STORE } from '@/lib/bill-scan-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** `GET` — whether this server can read bills. The module's own switch is in its settings. */
export async function GET(request: Request) {
  try {
    await authenticateAccess(request);
    return NextResponse.json({ configured: billScanConfigured() }, { headers: NO_STORE });
  } catch (error) {
    return billScanFailure(error);
  }
}

/**
 * `POST` multipart `{ file, paymentId }` — reads a bill for the Submit Bill form and returns what it
 * says. Saves nothing. Only for whoever holds the payment now, since only they can submit its bill.
 */
export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    return await answerBillScan(request, context, {
      module: ACTIVITY_MODULES.RECURRING_PAYMENTS,
      authorize: async (form) => {
        const paymentId = String(form.get('paymentId') ?? '').trim();
        if (!paymentId || paymentId.includes('/')) throw new AccessDeniedError('paymentId is required.', 400);
        const db = getFirebaseAdminFirestore();
        const payment = (await db.collection('paymentObligations').doc(paymentId).get()).data();
        const assignees: unknown[] = Array.isArray(payment?.assignees) ? payment.assignees : [];
        if (!payment || payment.deleted === true || !assignees.includes(context.userId)) throw new AccessDeniedError('This task is not assigned to you.');
        const settingsId = String(payment.organizationId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
        const settings = (await db.collection('recurringPaymentSettings').doc(settingsId).get()).data();
        if (settings?.controls?.billScanning === false) throw new AccessDeniedError('Reading bills with AI is switched off in Settings › Organisation controls.');
        return { recordId: paymentId, recordRef: String(payment.title ?? '') };
      },
    });
  } catch (error) {
    return billScanFailure(error);
  }
}
