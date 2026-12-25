import 'server-only';

/**
 * Saving an edited expense request, on the server.
 *
 * The party and the bank account it is paid into are one decision, so they are written together,
 * with everything else the dialog changed, in a single transaction that reads the request and its
 * requisition as they stand now: one received or paid while the dialog was open is refused by the
 * same locks the register shows (`editLockOf`). The person is judged as the register judges them,
 * at the amount the request carries and at the amount being saved.
 */

import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { AccessDeniedError, type AccessRequestContext } from '@/lib/access-control-server';
import { expensesActorFor } from '@/lib/expenses-actor-server';
import { REMOVE_FIELD, EditRefused, editLogChanges, planExpenseEdit, type EditableExpense, type ExpenseEditInput } from '@/lib/expenses-edit';
import { EXPENSES_SETTINGS_PATH, resolveExpensesSettings } from '@/lib/expenses-settings';
import { requisitionsByRequestNo, type ProgressRequisition } from '@/lib/requisition-progress';
import { logServerActivity } from '@/lib/activity-logger-server';

type StoredRequest = EditableExpense & {
  requestNo?: string;
  departmentId?: string;
  generatedByDepartment?: string;
};

export async function saveExpenseEdit(
  db: Firestore,
  context: AccessRequestContext,
  requestId: string,
  input: ExpenseEditInput,
  provenance: { ipAddress?: string; userAgent?: string; pagePath?: string } = {},
): Promise<{ changed: string[] }> {
  const actor = await expensesActorFor(db, context, ['edit-request', 'raise-request', 'import-requests']);
  const settingsSnap = await db.collection(EXPENSES_SETTINGS_PATH.collection).doc(EXPENSES_SETTINGS_PATH.doc).get();
  const rules = resolveExpensesSettings(settingsSnap.data()).data;
  const requestRef = db.collection('expenseRequests').doc(requestId);

  const saved = await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(requestRef);
    if (!snap.exists) throw new EditRefused('This request no longer exists.');
    const live = snap.data() as StoredRequest;
    const departmentId = String(live.departmentId ?? '');

    // The register is where Edit is, so a department that is not theirs to open is not theirs to edit.
    if (!actor.canViewDepartment(departmentId)) {
      throw new AccessDeniedError('You cannot edit requests of this department.');
    }
    // Asked of the amount on the request and of the one being saved, so an edit cannot be banded
    // into an allowance and then out of it.
    const amounts = new Set([Number(live.amount) || 0, input.changes.amount ?? (Number(live.amount) || 0)]);
    for (const amount of amounts) {
      const decision = actor.may('edit-request', { departmentId, amount });
      if (!decision.allowed) {
        throw new AccessDeniedError(
          decision.mode === 'roles-only' ? 'You cannot edit requests of this department.' : `${decision.reason}.`,
        );
      }
    }

    const requestNo = String(live.requestNo ?? '').trim();
    const requisitions = requestNo
      ? await transaction.get(db.collection('dailyRequisitions').where('depNo', '==', requestNo))
      : null;
    const requisition = requisitionsByRequestNo(
      (requisitions?.docs ?? []).map((doc) => ({ ...(doc.data() as ProgressRequisition & { date?: unknown }), id: doc.id })),
    ).get(requestNo);

    const { write } = planExpenseEdit({ live, requisition, rules, input });
    if (Object.keys(write).length) {
      transaction.update(
        requestRef,
        Object.fromEntries(Object.entries(write).map(([key, value]) => [key, value === REMOVE_FIELD ? FieldValue.delete() : value])),
      );
    }
    return { live, write, departmentId };
  });

  const changed = Object.keys(saved.write);
  if (changed.length) {
    await logServerActivity({
      userId: context.userId,
      userName: context.userName,
      ...(context.userEmail ? { userEmail: context.userEmail } : {}),
      module: 'Expenses',
      action: 'Update Expense Request',
      recordId: requestId,
      ...(saved.live.requestNo ? { recordRef: saved.live.requestNo } : {}),
      departmentId: saved.departmentId || null,
      details: {
        requestNo: saved.live.requestNo || '',
        department: saved.live.generatedByDepartment || 'N/A',
        changes: editLogChanges(saved.live, saved.write),
      },
      source: 'api',
      ...provenance,
    });
  }
  return { changed };
}
