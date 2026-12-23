import 'server-only';

/**
 * One approval engine for every hotel workflow. A request opens an approval with the levels the
 * settings ask for; each level is decided by its named people or hotel roles — or, where it names
 * nobody at that hotel, by anyone holding the Approve right there. The last approval (or the first
 * rejection) runs the record's own step in the same transaction, so the two can never disagree.
 */

import type { HotelAction } from '../access';
import { approvalLevels } from '../domain';
import { APPROVAL_LABEL, type ApprovalKind, type ApprovalLevel, type HotelApproval, type HotelProperty } from '../types';
import { HotelError, history, may, readRecord, stampEdit, stampNew, type HotelContext } from './context';
import { afterDeliver, afterLog, peopleWho, type HotelMessage } from './notify';
import { approvals, col, db, properties, touched } from './store';

export const APPROVE_ACTION: Record<ApprovalKind, HotelAction> = { repair: 'repairs.approve', transfer: 'transfers.approve', requisition: 'stock.approve', purchase_requisition: 'stock.approve', stock_transfer: 'stock.approve', adjustment: 'stock.approve', verification: 'verification.approve', disposal: 'disposal.approve' };

type Tx = FirebaseFirestore.Transaction;
/** Reads what it needs, then writes; the engine writes the approval after it. Returns messages to send. */
type Outcome = (tx: Tx, context: HotelContext, approval: HotelApproval, approved: boolean, note: string | null) => Promise<HotelMessage[] | void>;
const outcomes = new Map<ApprovalKind, Outcome>();
export const onDecision = (kind: ApprovalKind, outcome: Outcome) => void outcomes.set(kind, outcome);

export interface ApprovalRequest { kind: ApprovalKind; recordId: string; recordRef: string; hotelId: string; title: string; amount: number; categoryId?: string | null }

/** The levels this request must pass, or null when it needs no approval. */
export const levelsFor = (context: HotelContext, request: Pick<ApprovalRequest, 'kind' | 'hotelId' | 'categoryId' | 'amount'>) => approvalLevels(context.settings, request);

/** Opens the approval inside the caller's transaction (writes only). */
export function openApproval(tx: Tx, context: HotelContext, request: ApprovalRequest, levels: ApprovalLevel[]): { id: string; approval: HotelApproval } {
  const ref = col('approvals').doc();
  const { categoryId: _category, ...rest } = request;
  void _category;
  const approval: HotelApproval = { ...stampNew(context), ...rest, id: ref.id, levels, level: 0, status: 'pending', decisions: [], requestedById: context.userId, requestedByName: context.userName };
  tx.set(ref, approval);
  return { id: ref.id, approval };
}
export function withdrawApproval(tx: Tx, context: HotelContext, approvalId: string | null): void {
  if (approvalId) tx.set(col('approvals').doc(approvalId), { status: 'cancelled', ...stampEdit(context) }, { merge: true });
}

/** Who may decide the level now waiting. Empty means nobody is named: the Approve right decides. */
function namedFor(approval: Pick<HotelApproval, 'levels' | 'level'>, hotel: HotelProperty | undefined): string[] {
  const level = approval.levels[approval.level];
  if (!level) return [];
  const byRole = (hotel?.members ?? []).filter((member) => level.roles.includes(member.role)).map((member) => member.userId);
  const manager = level.roles.includes('Hotel General Manager') && hotel?.generalManagerId ? [hotel.generalManagerId] : [];
  return [...new Set([...level.userIds, ...byRole, ...manager])];
}

function refusal(context: HotelContext, approval: HotelApproval, hotel: HotelProperty | undefined): string | null {
  if (approval.status !== 'pending') return 'This request has already been decided.';
  if (!context.settings.allowSelfApproval && approval.requestedById === context.userId) return 'You raised this request, so someone else must approve it.';
  const named = namedFor(approval, hotel);
  if (named.length ? named.includes(context.userId) : may(context, APPROVE_ACTION[approval.kind], approval.hotelId)) return null;
  return 'This request is waiting for someone else.';
}

/** For reminders: the people named, or everyone at the hotel whose role may approve. */
export async function namedApprovers(context: HotelContext, approval: HotelApproval, hotels: HotelProperty[]): Promise<string[]> {
  const named = namedFor(approval, hotels.find((entry) => entry.id === approval.hotelId));
  return named.length ? named : peopleWho(context, APPROVE_ACTION[approval.kind], approval.hotelId);
}

export async function notifyApprovers(context: HotelContext, approval: HotelApproval): Promise<HotelMessage[]> {
  const hotel = (await properties(context.organizationId)).find((entry) => entry.id === approval.hotelId);
  const named = namedFor(approval, hotel);
  const userIds = named.length ? named : await peopleWho(context, APPROVE_ACTION[approval.kind], approval.hotelId);
  return [{ userIds, type: 'approval_required', title: `${APPROVAL_LABEL[approval.kind]} ${approval.recordRef} needs approval`, body: `${approval.title}${approval.amount ? ` · ₹${approval.amount.toLocaleString('en-IN')}` : ''} · ${hotel?.name ?? ''}`, link: `/hotel-management/approvals?id=${approval.id}`, itemId: approval.id, itemRef: approval.recordRef, hotelId: approval.hotelId }];
}

export async function listApprovals(context: HotelContext, view: string, hotelId?: string | null) {
  const hotels = new Map((await properties(context.organizationId)).map((hotel) => [hotel.id, hotel]));
  const rows = (await approvals(context.organizationId)).filter((approval) => !hotelId || approval.hotelId === hotelId);
  const decorated = rows.map((approval) => ({ ...approval, canDecide: refusal(context, approval, hotels.get(approval.hotelId)) === null, waitingWith: approval.status === 'pending' ? namedFor(approval, hotels.get(approval.hotelId)) : [] }));
  const visible = decorated.filter((approval) => approval.canDecide || approval.requestedById === context.userId || approval.decisions.some((decision) => decision.byId === context.userId) || may(context, APPROVE_ACTION[approval.kind], approval.hotelId));
  const picked = view === 'mine' ? visible.filter((approval) => approval.requestedById === context.userId) : view === 'done' ? visible.filter((approval) => approval.status !== 'pending') : view === 'all' ? visible.filter((approval) => approval.status === 'pending') : visible.filter((approval) => approval.canDecide);
  return { rows: picked.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 500), waiting: visible.filter((approval) => approval.canDecide).length };
}

export async function decide(context: HotelContext, approvalId: string, approved: boolean, note: string | null) {
  if (!approved && !note) throw new HotelError('Say why it is rejected.', 400, { fields: { note: 'Say why it is rejected.' } });
  const hotels = new Map((await properties(context.organizationId)).map((hotel) => [hotel.id, hotel]));
  const result = await db().runTransaction(async (tx) => {
    const { ref, row } = await readRecord<HotelApproval>(tx, context, 'approvals', approvalId, 'request');
    const refused = refusal(context, row, hotels.get(row.hotelId));
    if (refused) throw new HotelError(refused, row.status === 'pending' ? 403 : 409);
    const last = !approved || row.level >= row.levels.length - 1;
    const messages = last ? ((await outcomes.get(row.kind)?.(tx, context, row, approved, note)) ?? []) : [];
    const next: HotelApproval = {
      ...row, ...stampEdit(context),
      decisions: [...row.decisions, { level: row.level, levelName: row.levels[row.level]?.name ?? 'Approval', decision: approved ? 'approved' : 'rejected', byId: context.userId, byName: context.userName, at: context.now, note }],
      level: last ? row.level : row.level + 1,
      status: last ? (approved ? 'approved' : 'rejected') : 'pending',
    };
    tx.set(ref, next);
    history(tx, context, { type: row.kind, id: row.recordId, ref: row.recordRef, hotelId: row.hotelId, action: `${approved ? 'Approved' : 'Rejected'} (${row.levels[row.level]?.name ?? 'Approval'})`, reason: note });
    return { next, messages, last };
  });
  touched('approvals');
  const { next, messages, last } = result;
  const toRequester: HotelMessage = { userIds: [next.requestedById], type: approved ? 'approved' : 'rejected', title: `${next.recordRef} ${approved ? 'approved' : 'rejected'}`, body: `${next.title} — ${approved ? 'approved' : 'rejected'} by ${context.userName}${note ? `: ${note}` : ''}`, link: recordLink(next.kind, next.recordId), itemId: next.recordId, itemRef: next.recordRef, hotelId: next.hotelId };
  afterDeliver(context, last ? [toRequester, ...messages] : await notifyApprovers(context, next));
  afterLog(context, approved ? 'Approve Request' : 'Reject Request', next.recordId, next.recordRef, { kind: next.kind, amount: next.amount, note });
  return { approval: next };
}

export function recordLink(kind: ApprovalKind, id: string): string {
  if (kind === 'repair') return `/hotel-management/repairs/${id}`;
  if (kind === 'transfer') return `/hotel-management/transfers?id=${id}`;
  if (kind === 'verification') return `/hotel-management/verification?id=${id}`;
  if (kind === 'disposal') return `/hotel-management/disposal?id=${id}`;
  return `/hotel-management/inventory?view=${kind === 'adjustment' ? 'adjustments' : 'requests'}&id=${id}`;
}
