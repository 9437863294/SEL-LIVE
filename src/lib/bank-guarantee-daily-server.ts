import "server-only";

import { Timestamp } from "firebase-admin/firestore";
import { ACTIVITY_MODULES } from "@/lib/activity-modules";
import { logServerActivity, SYSTEM_LOG_ACTOR } from "@/lib/activity-logger-server";
import { day as dayOf } from "@/lib/app-data/kit";
import { BG_COLLECTIONS, BG_SETTINGS_PATH, bgTabHref, calculateBgAvailableLimit, roundBg } from "@/lib/bank-guarantee";
import { approvalPosition, normaliseBGSettings, type BGSettings } from "@/lib/bank-guarantee-config";
import { dueBGReminders, type ReminderWaiting } from "@/lib/bank-guarantee-reminders";
import { getFirebaseAdminFirestore } from "@/lib/firebase-admin";
import { dispatchNotificationOnce } from "@/lib/notifications-server";

/**
 * The Bank Guarantee module's daily run. Dates are read as days in India, whatever this server's
 * clock says. Safe to run twice: a reminder is keyed by its record, date and step, and a reservation
 * is let go inside a transaction that looks at it again.
 */

/** The records come as the database gives them, with their dates as timestamps. */
const day = (value: unknown) =>
  dayOf((value as { toDate?: () => Date } | null | undefined)?.toDate?.() ?? value);

type Row = FirebaseFirestore.DocumentData & { id: string };
const ENDED = ["COMPLETED", "REJECTED", "CANCELLED"];

export interface BankGuaranteeDailyResult {
  date: string;
  reminders: number;
  /** Requests whose hold on a bank limit ran out and was let go. */
  reservationsReleased: string[];
  problems: string[];
}

export async function runBankGuaranteeDaily(at: Date = new Date()): Promise<BankGuaranteeDailyResult> {
  const db = getFirebaseAdminFirestore();
  const date = day(at)!;
  const result: BankGuaranteeDailyResult = { date, reminders: 0, reservationsReleased: [], problems: [] };
  const read = async (name: string): Promise<Row[]> =>
    (await db.collection(name).get()).docs.map((entry) => ({ ...entry.data(), id: entry.id }));
  const [guarantees, requests, extensions, cancellations, reservations, stored, older] = await Promise.all([
    read(BG_COLLECTIONS.guarantees),
    read(BG_COLLECTIONS.requests),
    read(BG_COLLECTIONS.extensions),
    read(BG_COLLECTIONS.cancellations),
    read(BG_COLLECTIONS.limitReservations),
    read(BG_COLLECTIONS.settings),
    db.collection(BG_SETTINGS_PATH[0]).doc(BG_SETTINGS_PATH[1]).get(),
  ]);
  const settingsOf = new Map<string, BGSettings>();
  const settingsFor = (organizationId: string) => {
    if (!settingsOf.has(organizationId))
      settingsOf.set(
        organizationId,
        normaliseBGSettings(stored.find((row) => row.id === organizationId) ?? older.data(), organizationId),
      );
    return settingsOf.get(organizationId)!;
  };
  const org = (row: Row) => String(row.organizationId || "default");

  // A hold first: a request it was let go for is no longer holding anything when it is issued.
  for (const reservation of reservations) {
    if (reservation.instrumentType !== "BG" || reservation.status !== "ACTIVE") continue;
    const until = day(reservation.expiryDate);
    if (!until || until >= date) continue;
    try {
      const reference = await letGo(reservation.id);
      if (reference) result.reservationsReleased.push(reference);
    } catch (error) {
      console.error("[bank-guarantee-daily] reservation", reservation.id, error);
      result.problems.push(error instanceof Error ? error.message : String(error));
    }
  }

  for (const organizationId of new Set([...guarantees, ...requests].map(org))) {
    const settings = settingsFor(organizationId);
    const mine = (row: Row) => org(row) === organizationId && !row.isDeleted;
    const waiting: ReminderWaiting[] = [
      ...requests
        .filter((row) => mine(row) && String(row.status).startsWith("PENDING_"))
        .map((row) => {
          const position = approvalPosition(settings, row as never);
          return {
            id: row.id,
            kind: "APPROVAL" as const,
            label: `BG request ${row.referenceNumber}`,
            since: day(row.stageSince ?? row.submittedAt ?? row.updatedAt),
            step: position ? `stage${position.index + 1}` : undefined,
            link: `/bank-guarantee/${row.id}`,
            waitingOn: position?.stage.approvers,
          };
        }),
      ...(["extensions", "cancellations"] as const).flatMap((kind) =>
        (kind === "extensions" ? extensions : cancellations)
          .filter((row) => mine(row) && !ENDED.includes(String(row.status)))
          .map((row) => ({
            id: row.id,
            kind: kind === "extensions" ? ("EXTENSION" as const) : ("CANCELLATION" as const),
            label: `The ${kind === "extensions" ? "extension" : "cancellation"} of BG ${row.bgNumber}`,
            since: day(row.requestDate ?? row.createdAt),
            link: bgTabHref(String(row.bgId), kind),
          })),
      ),
    ];
    const due = dueBGReminders(
      {
        guarantees: guarantees.filter(mine).map((row) => ({
          id: row.id,
          number: String(row.bankBgNumber || row.internalReferenceNumber || ""),
          beneficiary: String(row.beneficiaryName || ""),
          project: String(row.projectName || ""),
          status: String(row.status || ""),
          expiry: day(row.currentExpiryDate),
          claimExpiry: day(row.currentClaimExpiryDate),
        })),
        waiting,
      },
      settings,
      date,
    );
    for (const reminder of due)
      result.reminders += await dispatchNotificationOnce(
        reminder.tell,
        {
          type: "bank_guarantee",
          module: ACTIVITY_MODULES.BANK_GUARANTEE,
          title: reminder.title,
          body: reminder.body,
          severity: reminder.severity,
          itemId: reminder.recordId,
          link: reminder.link,
        },
        reminder.key,
      );
  }

  await logServerActivity({
    ...SYSTEM_LOG_ACTOR,
    module: ACTIVITY_MODULES.BANK_GUARANTEE,
    action: "Daily Bank Guarantee Check",
    source: "cron",
    details: { ...result },
  });
  return result;

  /** Gives a run-out hold back to its limit; the request stays approved. Its reference, or null when it moved on meanwhile. */
  function letGo(id: string): Promise<string | null> {
    return db.runTransaction(async (transaction) => {
      const reservationRef = db.collection(BG_COLLECTIONS.limitReservations).doc(id);
      const reservation = (await transaction.get(reservationRef)).data();
      if (reservation?.status !== "ACTIVE") return null;
      const requestRef = db.collection(BG_COLLECTIONS.requests).doc(String(reservation.requestId));
      const limitRef = db.collection(BG_COLLECTIONS.bankLimits).doc(String(reservation.bankLimitId));
      const [request, limit] = [await transaction.get(requestRef), await transaction.get(limitRef)];
      transaction.update(reservationRef, { status: "EXPIRED", releasedAt: Timestamp.fromDate(at) });
      if (limit.exists) {
        const data = limit.data()!;
        const reservedAmount = Math.max(0, roundBg(Number(data.reservedAmount || 0) - Number(reservation.amount || 0)));
        transaction.update(limitRef, {
          reservedAmount,
          availableAmount: calculateBgAvailableLimit(
            Number(data.sanctionedAmount || 0), Number(data.temporaryLimit || 0), Number(data.utilizedAmount || 0), reservedAmount,
          ),
          updatedAt: Timestamp.fromDate(at),
        });
      }
      if (request.exists && request.data()!.limitReservationId === id)
        transaction.update(requestRef, { limitReservationId: "", updatedAt: Timestamp.fromDate(at) });
      return String(request.data()?.referenceNumber || reservation.requestId);
    });
  }
}
