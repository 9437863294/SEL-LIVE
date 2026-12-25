import { NextResponse } from 'next/server';
import { canAccessModule, hasPermission } from '@/lib/access-control';
import { AccessDeniedError, accessErrorResponse, authenticateAccess, type AccessRequestContext } from '@/lib/access-control-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import type { ExpenseDetails } from '@/lib/recurring-payments-expense';
import { linkExpenseRequest, sendToExpenses, syncPayments, unlinkExpenseRequest, type SendOutcome } from '@/lib/recurring-payments-expense-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const MAX_ITEMS = 50;
const DETAIL_KEYS = ['departmentId', 'headOfAccount', 'subHeadOfAccount', 'projectId', 'partyName', 'description'] as const;

const strings = (value: unknown) => (Array.isArray(value) ? value : [value]).map((item) => String(item ?? '').trim()).filter((item) => item && !item.includes('//')).slice(0, MAX_ITEMS);

/** May send approved bills to Expenses, correct what a request says, and link or unlink one. */
const maySend = (context: AccessRequestContext) =>
  hasPermission(context.access, 'Recurring Payments.Payments', 'Submit') ||
  hasPermission(context.access, 'Recurring Payments.Payment Processing', 'Record Payment') ||
  hasPermission(context.access, 'Recurring Payments.Payments', 'Record Payment');

/**
 * The link between Recurring Payments and Expenses.
 *
 *   POST { action: 'send', paymentIds, details?, allowDuplicate?, auto? }   raise the requests
 *   POST { action: 'link', paymentId, requestNo }                    follow one raised in Expenses
 *   POST { action: 'unlink', paymentId }
 *   POST { action: 'sync', paymentIds? | requestNos? }               read back how they stand
 *
 * `send` without a right to do so is allowed for whoever's own action finished the bill's workflow:
 * the approval is the authority, the request only carries it out, and nothing they typed is used.
 * `sync` is open to every signed-in user: finance staff who hold nothing here are the ones whose
 * vouchers it reads, it takes no figures from the caller, and it answers with counts only.
 */
export async function POST(request: Request) {
  try {
    const context = await authenticateAccess(request);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const db = getFirebaseAdminFirestore();
    const actor = { id: context.userId, name: context.userName || 'User', email: context.userEmail };

    if (body.action === 'sync') {
      const paymentIds = strings(body.paymentIds).filter((id) => !id.includes('/'));
      const requestNos = strings(body.requestNos);
      const { checked, changed } = await syncPayments(db, { paymentIds, requestNos });
      return NextResponse.json({ checked, changed }, { headers: NO_STORE });
    }

    if (body.action === 'send') {
      const paymentIds = strings(body.paymentIds).filter((id) => !id.includes('/'));
      if (!paymentIds.length) return NextResponse.json({ error: 'Choose a payment to send.' }, { status: 400, headers: NO_STORE });
      const isAllowed = maySend(context);
      const typed = isAllowed && body.details && typeof body.details === 'object' ? (body.details as Record<string, unknown>) : {};
      const details: Partial<ExpenseDetails> = Object.fromEntries(DETAIL_KEYS.filter((key) => typeof typed[key] === 'string').map((key) => [key, String(typed[key]).trim()]));
      if (Number(typed.amount) > 0) details.amount = Number(typed.amount);
      const outcomes: SendOutcome[] = [];
      for (const paymentId of paymentIds) {
        if (!isAllowed) {
          const payment = (await db.collection('paymentObligations').doc(paymentId).get()).data();
          const last = (Array.isArray(payment?.workflowHistory) ? payment.workflowHistory : []).at(-1) as { userId?: string } | undefined;
          if (payment?.status !== 'Approved' || last?.userId !== context.userId) throw new AccessDeniedError('You may not send this payment to Expenses.');
        }
        // Typed details describe one bill; sending several uses each one's own.
        outcomes.push(await sendToExpenses(db, paymentId, { actor, details: paymentIds.length === 1 ? details : {}, allowDuplicate: isAllowed && body.allowDuplicate === true, auto: body.auto === true }));
      }
      return NextResponse.json({ outcomes }, { headers: NO_STORE });
    }

    if (body.action === 'link' || body.action === 'unlink') {
      if (!canAccessModule(context.access, 'Recurring Payments') || !maySend(context)) throw new AccessDeniedError('You may not change which request a payment follows.');
      const [paymentId] = strings(body.paymentId).filter((id) => !id.includes('/'));
      if (!paymentId) return NextResponse.json({ error: 'paymentId is required.' }, { status: 400, headers: NO_STORE });
      const outcome = body.action === 'link' ? await linkExpenseRequest(db, paymentId, String(body.requestNo ?? ''), actor) : await unlinkExpenseRequest(db, paymentId, actor);
      return NextResponse.json({ outcomes: [outcome] }, { headers: NO_STORE });
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400, headers: NO_STORE });
  } catch (error) {
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status, headers: NO_STORE });
  }
}
