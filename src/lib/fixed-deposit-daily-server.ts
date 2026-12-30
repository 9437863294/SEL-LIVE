import 'server-only';

import { Timestamp } from 'firebase-admin/firestore';
import { ACTIVITY_MODULES } from '@/lib/activity-modules';
import { logServerActivity, SYSTEM_LOG_ACTOR } from '@/lib/activity-logger-server';
import { day as dayOf } from '@/lib/app-data/kit';
import { namesNobody } from '@/lib/bank-guarantee-config';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import {
  ACTIVE_FD_STATUSES,
  CLOSED_FD_STATUSES,
  FD_COLLECTIONS,
  FD_SETTINGS_PATH,
  RESERVED_ASSIGNMENT_STATUSES,
  calculateAvailableAmount,
  daysBetween,
  formatFdCurrency,
  type FixedDeposit,
} from '@/lib/fixed-deposit';
import { normaliseFDSettings } from '@/lib/fixed-deposit-config';
import { dueFDReminders, type ReminderWaiting } from '@/lib/fixed-deposit-reminders';
import { dispatchNotificationOnce, resolveRoleRecipientsServer } from '@/lib/notifications-server';

/**
 * The Fixed Deposit module's daily run: holds that have run out, statuses that move with the date,
 * approvals left behind, and reminders. Dates are read as days in India, whatever this server's
 * clock says. Safe to run twice.
 */

/** The records come as the database gives them, with their dates as timestamps. */
const day = (value: unknown) =>
  dayOf((value as { toDate?: () => Date } | null | undefined)?.toDate?.() ?? value);

type Row = FirebaseFirestore.DocumentData & { id: string };
export interface FixedDepositDailyResult {
  date: string;
  depositsChecked: number;
  statusesUpdated: number;
  /** Holds on a deposit that ran out before anybody approved or used them. */
  expiredReservations: number;
  /** Approvals of something no longer waiting: issued as a BG, withdrawn, run out. */
  approvalsClosed: number;
  reminders: number;
  /** Reminders whose people or roles match nobody. */
  remindersToNobody: number;
  problems: string[];
}

/** What an approval is about, and the statuses in which it still waits. */
const RECORDS: Record<string, { name: string; field: string; waiting: string[] }> = {
  FD: { name: FD_COLLECTIONS.deposits, field: 'approvalStatus', waiting: ['PENDING'] },
  ASSIGNMENT: { name: FD_COLLECTIONS.assignments, field: 'status', waiting: RESERVED_ASSIGNMENT_STATUSES },
  RELEASE: { name: FD_COLLECTIONS.releases, field: 'status', waiting: ['PENDING_APPROVAL', 'REQUESTED'] },
  RENEWAL: { name: FD_COLLECTIONS.renewals, field: 'status', waiting: ['PENDING_APPROVAL', 'REQUESTED'] },
  CLOSURE: { name: FD_COLLECTIONS.closures, field: 'status', waiting: ['PENDING_APPROVAL', 'REQUESTED'] },
  REPLACEMENT: { name: FD_COLLECTIONS.replacements, field: 'status', waiting: ['PENDING_APPROVAL', 'REQUESTED'] },
};
const BY_SYSTEM = { updatedBy: 'SYSTEM', updatedByName: 'Daily Controls' };

export async function runFixedDepositDaily(at: Date = new Date()): Promise<FixedDepositDailyResult> {
  const db = getFirebaseAdminFirestore();
  const date = day(at)!;
  const stamp = Timestamp.fromDate(at);
  const result: FixedDepositDailyResult = { date, depositsChecked: 0, statusesUpdated: 0, expiredReservations: 0, approvalsClosed: 0, reminders: 0, remindersToNobody: 0, problems: [] };
  const rows = (snapshot: FirebaseFirestore.QuerySnapshot): Row[] => snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id }));
  const failed = (what: string, error: unknown) => {
    console.error('[fixed-deposit-daily]', what, error);
    result.problems.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
  };

  // Holds first: what they give back changes the statuses below.
  for (const hold of rows(await db.collection(FD_COLLECTIONS.reservations).where('status', '==', 'ACTIVE').get())) {
    const until = day(hold.expiryDate);
    if (!until || until >= date) continue;
    try {
      if (await letGo(hold.id)) result.expiredReservations += 1;
    } catch (error) {
      failed(`hold ${hold.id}`, error);
    }
  }

  const [deposits, approvals, renewals, closures, settingsDoc] = await Promise.all([
    db.collection(FD_COLLECTIONS.deposits).get(),
    db.collection(FD_COLLECTIONS.approvals).where('status', '==', 'PENDING').get(),
    db.collection(FD_COLLECTIONS.renewals).where('status', '==', 'SUBMITTED_TO_BANK').get(),
    db.collection(FD_COLLECTIONS.closures).where('status', '==', 'SUBMITTED_TO_BANK').get(),
    db.collection(FD_SETTINGS_PATH[0]).doc(FD_SETTINGS_PATH[1]).get(),
  ]);
  const settings = normaliseFDSettings(settingsDoc.data());

  const live = rows(deposits).filter((fd) => !fd.isDeleted && [...ACTIVE_FD_STATUSES, 'MATURED'].includes(fd.status));
  result.depositsChecked = live.length;
  for (const fd of live) {
    if (statusOn(date, fd as unknown as FixedDeposit) === fd.status) continue;
    try {
      // Read again as it is written: a closure or renewal may have been asked for meanwhile.
      const changed = await db.runTransaction(async (transaction) => {
        const ref = db.collection(FD_COLLECTIONS.deposits).doc(fd.id);
        const latest = (await transaction.get(ref)).data() as unknown as FixedDeposit | undefined;
        const status = latest && !latest.isDeleted ? statusOn(date, latest) : undefined;
        if (!latest || !status || status === latest.status) return false;
        transaction.update(ref, { status, ...BY_SYSTEM, updatedAt: stamp });
        return true;
      });
      if (changed) result.statusesUpdated += 1;
    } catch (error) {
      failed(`status of ${fd.fdNumber}`, error);
    }
  }

  const waiting: ReminderWaiting[] = [];
  for (const approval of rows(approvals)) {
    const about = approval.module === 'Fixed Deposit Management' ? RECORDS[approval.recordType] : undefined;
    if (!about) continue;
    try {
      const record = (await db.collection(about.name).doc(String(approval.recordId)).get()).data();
      const current = record && !record.isDeleted && about.waiting.includes(record[about.field]) && (!record.approvalId || record.approvalId === approval.id);
      if (!current) {
        await db.collection(FD_COLLECTIONS.approvals).doc(approval.id).update({ status: 'CANCELLED', decidedByName: 'Daily Controls', decidedAt: stamp, comments: 'No longer waiting' });
        result.approvalsClosed += 1;
        continue;
      }
      const named = approval.approvers && !namesNobody(approval.approvers) ? approval.approvers : { userIds: [], roles: approval.requiredRole ? [String(approval.requiredRole)] : [] };
      waiting.push({ id: approval.id, label: String(approval.summary || `an FD ${String(approval.recordType).toLowerCase()}`), since: day(approval.requestedAt), step: 'approval', link: '/fixed-deposit/approvals', waitingOn: named });
    } catch (error) {
      failed(`approval ${approval.id}`, error);
    }
  }
  for (const [list, what, link] of [[rows(renewals), 'renewal', 'renewals'], [rows(closures), 'closure', 'closures']] as const)
    for (const row of list)
      waiting.push({ id: row.id, label: `the ${what} of FD ${row.oldFdNumber || row.fdNumber} at the bank`, since: day(row.bankSubmissionDate ?? row.approvedAt ?? row.createdAt), step: 'bank', link: `/fixed-deposit/${link}` });

  const roleHolders = new Map<string, string[]>();
  for (const reminder of dueFDReminders(
    {
      deposits: live.map((fd) => ({ id: fd.id, number: String(fd.fdNumber || ''), bank: String(fd.bankName || ''), principal: formatFdCurrency(Number(fd.principalAmount || 0), fd.currency || 'INR'), matures: day(fd.maturityDate), autoRenewal: Boolean(fd.autoRenewal) })),
      waiting,
    },
    settings,
    date,
  )) {
    const roles = reminder.tell.roles.join('|');
    // Once for each set of roles, not once for each deposit: it reads the users.
    if (roles && !roleHolders.has(roles)) roleHolders.set(roles, await resolveRoleRecipientsServer(reminder.tell.roles));
    const userIds = [...new Set([...reminder.tell.userIds, ...(roleHolders.get(roles) ?? [])])];
    if (!userIds.length) {
      result.remindersToNobody += 1;
      continue;
    }
    result.reminders += await dispatchNotificationOnce(
      { userIds },
      { type: reminder.type, module: ACTIVITY_MODULES.FIXED_DEPOSIT, severity: reminder.severity, title: reminder.title, body: reminder.body, itemId: reminder.recordId, link: reminder.link },
      reminder.key,
    );
  }

  await logServerActivity({ ...SYSTEM_LOG_ACTOR, module: ACTIVITY_MODULES.FIXED_DEPOSIT, action: 'Daily Controls Run', source: 'cron', details: { ...result } });
  return result;

  /** Gives a run-out hold back to its deposit, and closes the assignment and approval that wanted it. */
  function letGo(id: string): Promise<boolean> {
    return db.runTransaction(async (transaction) => {
      const holdRef = db.collection(FD_COLLECTIONS.reservations).doc(id);
      const hold = (await transaction.get(holdRef)).data();
      if (hold?.status !== 'ACTIVE') return false;
      const assignmentRef = db.collection(FD_COLLECTIONS.assignments).doc(String(hold.assignmentId));
      const assignment = (await transaction.get(assignmentRef)).data();
      const held = assignment && RESERVED_ASSIGNMENT_STATUSES.includes(assignment.status);
      const fdRef = db.collection(FD_COLLECTIONS.deposits).doc(String(assignment?.fdId || hold.fdId));
      const fd = (await transaction.get(fdRef)).data();
      const approvalRef = assignment?.approvalId ? db.collection(FD_COLLECTIONS.approvals).doc(String(assignment.approvalId)) : null;
      const approval = approvalRef ? (await transaction.get(approvalRef)).data() : null;
      // Put to use or let go meanwhile, by a BG or LC that does not know of the hold: nothing to give back.
      transaction.update(holdRef, { status: held ? 'EXPIRED' : 'CONVERTED', releasedAt: stamp, releasedBy: 'SYSTEM' });
      if (!held) return false;
      transaction.update(assignmentRef, { status: 'EXPIRED', activeAmount: 0, approvalId: '', ...BY_SYSTEM, updatedAt: stamp });
      if (approvalRef && approval?.status === 'PENDING')
        transaction.update(approvalRef, { status: 'CANCELLED', decidedByName: 'Daily Controls', decidedAt: stamp, comments: 'The hold ran out' });
      if (fd) {
        const reservedAmount = Math.max(0, Number((Number(fd.reservedAmount || 0) - Number(hold.amount || 0)).toFixed(2)));
        const bg = Number(fd.bgUtilizedAmount || 0), lc = Number(fd.lcUtilizedAmount || 0);
        const next = { reservedAmount, totalUtilizedAmount: Number((bg + lc + reservedAmount).toFixed(2)), availableAmount: calculateAvailableAmount(Number(fd.eligibleValue || 0), bg, lc, reservedAmount) };
        transaction.update(fdRef, { ...next, status: statusOn(date, { ...fd, ...next } as unknown as FixedDeposit), ...BY_SYSTEM, updatedAt: stamp });
      }
      return true;
    });
  }
}

/** `deriveOperationalStatus`, by the day in India instead of this server's clock. */
function statusOn(today: string, fd: FixedDeposit): FixedDeposit['status'] {
  if (![...ACTIVE_FD_STATUSES, 'MATURED'].includes(fd.status) || CLOSED_FD_STATUSES.includes(fd.status)) return fd.status;
  const matures = day(fd.maturityDate);
  const left = matures ? daysBetween(today, matures) : null;
  if (left !== null && left < 0) return 'MATURED';
  if (Number(fd.availableAmount || 0) <= 0) return 'FULLY_UTILIZED';
  if (Number(fd.availableAmount || 0) < Number(fd.eligibleValue || 0)) return 'PARTIALLY_UTILIZED';
  return left !== null && left <= 90 ? 'MATURITY_APPROACHING' : 'ACTIVE';
}
