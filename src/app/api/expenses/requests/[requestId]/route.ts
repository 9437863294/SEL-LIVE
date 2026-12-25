import { NextResponse } from 'next/server';
import { accessErrorResponse, authenticateAccess } from '@/lib/access-control-server';
import { requestProvenance } from '@/lib/activity-logger-server';
import { EditRefused, readExpenseEditInput } from '@/lib/expenses-edit';
import { saveExpenseEdit } from '@/lib/expenses-edit-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';

/**
 * `PATCH /api/expenses/requests/{id}` — the department register's Edit.
 *
 * Body: `{ changes, statutory?, bank? }` (`ExpenseEditInput`), only what the user changed. Who may
 * save, what is locked and what is written are decided in `saveExpenseEdit`. A refusal by the
 * module's rules answers 409 with the words to show; one of permission, 403.
 */

export const runtime = 'nodejs';

export async function PATCH(request: Request, { params }: { params: Promise<{ requestId: string }> }) {
  try {
    const context = await authenticateAccess(request);
    const { requestId } = await params;
    const input = readExpenseEditInput(await request.json().catch(() => null));
    const result = await saveExpenseEdit(getFirebaseAdminFirestore(), context, requestId, input, requestProvenance(request));
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof EditRefused) return NextResponse.json({ error: error.message }, { status: 409 });
    const { message, status } = accessErrorResponse(error);
    return NextResponse.json({ error: message }, { status });
  }
}
