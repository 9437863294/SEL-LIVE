import 'server-only';

/**
 * "May this person act on this department's requests?", asked on the server the way the Expenses
 * screens ask it (`useExpensesActor`): the role's permission, the assignment under Expenses ›
 * Settings › User Roles (which can widen or narrow it, per department and per amount), and the limit
 * that keeps someone assigned to particular departments out of the others.
 */

import type { Firestore } from 'firebase-admin/firestore';
import type { AccessRequestContext } from '@/lib/access-control-server';
import { hasPermission } from '@/lib/access-control';
import {
  assignmentFor,
  expensesAction,
  mayAct,
  resolveExpensesRolesDoc,
  viewableDepartmentsFor,
  type ActionContext,
  type ActionDecision,
  type ExpensesActionKey,
} from '@/lib/expenses-roles';

/** `expensesSettings/user-roles` (src/components/expenses/use-expenses-roles.ts). */
const ROLES_DOC = { collection: 'expensesSettings', doc: 'user-roles' } as const;

export interface ServerExpensesActor {
  /** The role and the assignment together, for this department and amount. */
  may: (key: ExpensesActionKey, context: ActionContext & { departmentId: string }) => ActionDecision;
  /** Not outside the departments User Roles limits the person to. */
  withinViewLimit: (departmentId: string) => boolean;
  /** Whether this department's register is theirs to open. */
  canViewDepartment: (departmentId: string) => boolean;
}

/** `actions` are the ones that will be asked about: roles are read only when one is assigned by role. */
export async function expensesActorFor(
  db: Firestore,
  context: Pick<AccessRequestContext, 'userId' | 'roleNames' | 'access'>,
  actions: readonly ExpensesActionKey[],
): Promise<ServerExpensesActor> {
  const rolesSnap = await db.collection(ROLES_DOC.collection).doc(ROLES_DOC.doc).get();
  const rolesDoc = resolveExpensesRolesDoc(rolesSnap.exists ? rolesSnap.data() : null);

  /**
   * Every role the caller holds, by name and by id — a by-role assignment stores ids, the session
   * knows names. The same bridge `useExpensesActor` builds in the browser.
   */
  const roleNames = context.roleNames ?? [];
  let roleIds = [...roleNames];
  const byRole = actions.some((key) => assignmentFor(rolesDoc, key).type === 'roles');
  if (byRole && roleNames.length) {
    const wanted = new Set(roleNames.map((name) => name.trim().toLowerCase()));
    const roles = await db.collection('roles').select('name').get();
    for (const role of roles.docs) {
      if (wanted.has(String(role.data().name ?? '').trim().toLowerCase())) roleIds.push(role.id);
    }
    roleIds = [...new Set(roleIds)];
  }
  const actor = { userId: context.userId, roleIds };

  const viewAll = hasPermission(context.access, 'Expenses.Expense Requests', 'View All');
  const limitedTo = viewAll ? null : viewableDepartmentsFor(rolesDoc, actor);
  const withinViewLimit = (departmentId: string) => !limitedTo || limitedTo.includes(departmentId);

  return {
    may(key, where) {
      const def = expensesAction(key);
      const permitted =
        !!def &&
        hasPermission(
          context.access,
          def.permission.section,
          def.permission.action,
          def.departmentScoped ? where.departmentId : undefined,
        );
      return mayAct(assignmentFor(rolesDoc, key), actor, permitted, where);
    },
    withinViewLimit,
    canViewDepartment: (departmentId) =>
      viewAll || (withinViewLimit(departmentId) && hasPermission(context.access, 'Expenses.Departments', 'View', departmentId)),
  };
}
