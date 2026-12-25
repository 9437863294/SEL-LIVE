import { NextResponse } from 'next/server';
import { AccessDeniedError, authenticateAccess } from '@/lib/access-control-server';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { answerBillScan, billScanConfigured, billScanFailure, NO_STORE } from '@/lib/bill-scan-server';
import { expensesActorFor } from '@/lib/expenses-actor-server';
import { EXPENSES_SETTINGS_PATH } from '@/lib/expenses-settings';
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
 * `POST` multipart `{ file, departmentId? }` — reads a bill for New Request and returns what it says.
 * Saves nothing. For anyone who may raise a request in the department named or, before one is
 * chosen, in any department: judged as New Request judges it (the role and Settings › User Roles).
 */
export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    return await answerBillScan(request, context, {
      module: ACTIVITY_MODULES.EXPENSES,
      authorize: async (form) => {
        const db = getFirebaseAdminFirestore();
        const chosen = String(form.get('departmentId') ?? '').trim();
        const [actor, settings, departmentIds, subHeads] = await Promise.all([
          expensesActorFor(db, context, ['raise-request']),
          db.collection(EXPENSES_SETTINGS_PATH.collection).doc(EXPENSES_SETTINGS_PATH.doc).get(),
          chosen ? [chosen] : db.collection('departments').select().get().then((all) => all.docs.map((entry) => entry.id)),
          db.collection('subAccountHeads').select('name').get(),
        ]);
        if (settings.data()?.data?.billScanning === false) throw new AccessDeniedError('Reading bills with AI is switched off in Expenses › Settings › Data Control.');
        const allowed = departmentIds.some((departmentId) => actor.withinViewLimit(departmentId) && actor.may('raise-request', { departmentId }).allowed);
        if (!allowed) throw new AccessDeniedError('You do not have permission to raise an expense request.');
        return { subHeads: subHeads.docs.map((entry) => String(entry.data().name ?? '')).filter(Boolean) };
      },
    });
  } catch (error) {
    return billScanFailure(error);
  }
}
