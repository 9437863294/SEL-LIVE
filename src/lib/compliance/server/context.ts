import 'server-only';

/** Who is calling, what they may do, and the helpers every compliance service shares. */

import { after } from 'next/server';
import type { ZodError, ZodType, ZodTypeDef } from 'zod';

import { AccessDeniedError, authenticateAccessViewingAs } from '@/lib/access-control-server';
import { hasPermission } from '@/lib/access-control';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { logServerActivity } from '@/lib/activity-logger-server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { stripUndefined } from '@/lib/firestore-strip-undefined';
import { COMPLIANCE_ACTIONS, COMPLIANCE_COLLECTIONS, COMPLIANCE_RESOURCE, type ComplianceAction, type ComplianceRights, type HistoryEntry, type Stamped } from '../types';

export interface ComplianceContext {
  userId: string;
  userName: string;
  userEmail: string | null;
  organizationId: string;
  rights: ComplianceRights;
  now: string;
  /** Today in India, `YYYY-MM-DD`. */
  today: string;
}

export class ComplianceError extends Error {
  readonly status: number;
  readonly fields: Record<string, string>;
  constructor(message: string, status = 400, fields: Record<string, string> = {}) {
    super(message);
    this.name = 'ComplianceError';
    this.status = status;
    this.fields = fields;
  }
}

export const indiaDate = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

export async function complianceContext(request: Request): Promise<ComplianceContext> {
  const base = await authenticateAccessViewingAs(request);
  const rights = Object.fromEntries(Object.entries(COMPLIANCE_ACTIONS).map(([key, action]) => [key, hasPermission(base.access, COMPLIANCE_RESOURCE, action)])) as ComplianceRights;
  if (!rights.view) throw new AccessDeniedError('You do not have access to Labour Compliance.');
  const now = new Date().toISOString();
  return { userId: base.userId, userName: base.userName, userEmail: base.userEmail, organizationId: base.organizationId, rights, now, today: indiaDate(now) };
}

export function need(context: ComplianceContext, action: ComplianceAction): void {
  if (!context.rights[action]) throw new ComplianceError(`You are not allowed to do this: it needs Labour Compliance › ${COMPLIANCE_ACTIONS[action]}.`, 403);
}

export const db = () => getFirebaseAdminFirestore();
export const col = (name: keyof typeof COMPLIANCE_COLLECTIONS) => db().collection(COMPLIANCE_COLLECTIONS[name]);

/** Checked input, or the first thing wrong with it — and every field's own message for the form. */
export function parse<T>(schema: ZodType<T, ZodTypeDef, unknown>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const { issues } = result.error as ZodError;
  const fields: Record<string, string> = {};
  for (const issue of issues) fields[issue.path.join('.')] ??= issue.message;
  throw new ComplianceError(issues[0]?.message || 'The request is not valid.', 400, fields);
}

export const stampNew = (context: ComplianceContext): Omit<Stamped, 'id'> => ({
  organizationId: context.organizationId, createdAt: context.now, createdById: context.userId, createdByName: context.userName, ...stampEdit(context),
});
export const stampEdit = (context: ComplianceContext) => ({ updatedAt: context.now, updatedById: context.userId, updatedByName: context.userName });
export const clean = stripUndefined;

/** A stored record of this organisation, or a 404 that does not say whether it exists elsewhere. */
export async function record<T extends Stamped>(context: ComplianceContext, name: keyof typeof COMPLIANCE_COLLECTIONS, id: string, what: string): Promise<T> {
  const snapshot = await col(name).doc(id).get();
  const data = snapshot.data() as T | undefined;
  if (!data || data.organizationId !== context.organizationId) throw new ComplianceError(`That ${what} was not found.`, 404);
  return { ...data, id };
}
export async function records<T extends Stamped>(context: ComplianceContext, name: keyof typeof COMPLIANCE_COLLECTIONS): Promise<T[]> {
  const snapshot = await col(name).where('organizationId', '==', context.organizationId).get();
  return snapshot.docs.map((doc) => ({ ...(doc.data() as T), id: doc.id }));
}

/** One line of the pack's (or the PO's) history, and the same event in the central activity log. */
export function historyEntry(context: ComplianceContext, input: Pick<HistoryEntry, 'orderId' | 'packId' | 'month' | 'action' | 'detail'>): Omit<HistoryEntry, 'id'> {
  return { ...input, organizationId: context.organizationId, at: context.now, byId: context.userId, byName: context.userName };
}
export function logAfter(context: ComplianceContext, action: string, recordId: string, recordRef: string, details: Record<string, unknown> = {}): void {
  after(() => logServerActivity({ userId: context.userId, userName: context.userName, userEmail: context.userEmail ?? undefined, module: ACTIVITY_MODULES.HR_RECRUITMENT, action: `Labour Compliance: ${action}`, details, recordId, recordRef, source: 'api' }));
}
export async function note(context: ComplianceContext, input: Pick<HistoryEntry, 'orderId' | 'packId' | 'month' | 'action' | 'detail'>, recordRef: string): Promise<void> {
  await col('history').doc().set(historyEntry(context, input));
  logAfter(context, input.action, input.packId ?? input.orderId, recordRef, input.detail ? { detail: input.detail } : {});
}
