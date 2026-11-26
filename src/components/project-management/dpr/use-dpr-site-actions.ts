"use client";

/**
 * The writes of Site progress, shared by its three screens:
 *
 *  - **Breakdowns** (Break Down): save a month's breakdown of a BOQ item, or clear it.
 *  - **Site entries** (Record): save a day as a draft or submit it to Head Office; discard a draft.
 *    A submitted, approved or pushed entry is locked for the site — the save re-reads it first, so a
 *    screen left open cannot overwrite an entry Head Office has already acted on.
 *  - **Review** (Review): approve days, return one to the site with a reason, and push a window's
 *    totals onto the main sheet for its scope and recording day. The push is one transaction: it
 *    re-reads the main sheet and the window's entries, and refuses if the sheet was submitted or the
 *    entries changed since the screen worked the totals out.
 *  - **Reopen** (Reopen): send a pushed entry back to the site for correction, with a reason.
 *
 * Each write is logged to the user's activity, toasts its outcome and reloads what it changed.
 */

import { useCallback } from "react";
import {
  deleteDoc,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth/AuthProvider";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import {
  DPR_ENTRY_COLLECTION,
  type DprEntry,
  type DprLine,
  type DprEquipmentLine,
  type DprManpowerLine,
  type DprScope,
} from "@/lib/project-management-dpr";
import {
  DPR_SITE_ENTRY_COLLECTION,
  DPR_SITE_PLAN_COLLECTION,
  dprSiteEntryCounts,
  dprSiteEntryEditable,
  dprSiteEntryId,
  dprSiteLineKey,
  dprSitePlanId,
  formatDprMonth,
  type DprSiteEntry,
  type DprSiteLine,
  type DprSitePlan,
  type DprSitePlanDraft,
  type DprSitePush,
  type DprSiteStatus,
} from "@/lib/project-management-dpr-site";
import { formatDisplayDate } from "@/components/project-management/dpr/dpr-shell";

export interface DprSiteAccess {
  canRecord: boolean;
  canBreakDown: boolean;
  canReview: boolean;
  canReopen: boolean;
}

export interface DprSitePlanSaveRequest {
  draft: DprSitePlanDraft;
  existing: DprSitePlan | null;
}

export interface DprSiteEntrySaveRequest {
  scope: DprScope;
  date: string;
  lines: DprSiteLine[];
  /** Who was on site, by trade: rows with a trade and a headcount above zero. */
  manpower: DprManpowerLine[];
  /** Plant on site: named rows, a blank number deployed already read as one. */
  equipment: DprEquipmentLine[];
  weather: string;
  lostTimeHours: number;
  lostTimeReason: string;
  hindrances: string;
  remarks: string;
  status: "Draft" | "Submitted";
  existing: DprSiteEntry | null;
}

export interface DprSitePushRequest {
  scope: DprScope;
  batchDay: string;
  push: DprSitePush;
  /** The main sheet the push was worked out against (null: none yet). */
  main: DprEntry | null;
}

/** Which month's breakdown of which item to clear. */
export interface DprSitePlanClearRequest {
  month: string;
  scope: DprScope;
  boqItemId: string;
}

export interface DprSiteActions {
  savePlan: (request: DprSitePlanSaveRequest) => Promise<boolean>;
  /**
   * Clear an item's breakdown from a month on: the month gets a breakdown of its own with no
   * sub-items, so an earlier month's no longer carries over into it (or later ones). Nothing is
   * deleted — an earlier month's breakdown, and the days entered against it, stay as they were.
   */
  deletePlan: (request: DprSitePlanClearRequest) => Promise<boolean>;
  saveEntry: (request: DprSiteEntrySaveRequest) => Promise<boolean>;
  deleteEntry: (entry: DprSiteEntry) => Promise<boolean>;
  approveEntries: (entries: readonly DprSiteEntry[]) => Promise<boolean>;
  returnEntry: (entry: DprSiteEntry, reason: string) => Promise<boolean>;
  reopenEntry: (entry: DprSiteEntry, reason: string) => Promise<boolean>;
  pushWindow: (request: DprSitePushRequest) => Promise<boolean>;
}

/** A refusal worded for the user, as opposed to a failure of the write itself. */
class SiteWriteRefused extends Error {}

/** Firestore refuses `undefined` anywhere in a document, so optional fields are dropped. */
const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as T;

const cleanLines = (lines: readonly DprLine[]): DprLine[] => lines.map((line) => defined({ ...line }));

export function useDprSiteActions({
  globalProjectId,
  projectName,
  reloadSite,
  reloadMain,
  access,
}: {
  globalProjectId: string;
  projectName: string;
  reloadSite: () => Promise<void>;
  /** The main register, which a push changes. */
  reloadMain: () => Promise<void>;
  access: DprSiteAccess;
}): DprSiteActions {
  const { user } = useAuth();
  const { toast } = useToast();
  const { canRecord, canBreakDown, canReview, canReopen } = access;

  const who = useCallback(
    (prefix: "created" | "updated" | "submitted" | "approved" | "returned" | "reopened" | "pushed") => ({
      [`${prefix}At`]: serverTimestamp(),
      [`${prefix}By`]: user?.id ?? "",
      [`${prefix}ByName`]: user?.name ?? "",
    }),
    [user],
  );

  const log = useCallback(
    (action: string, details: Record<string, unknown>) => {
      if (!user) return;
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: "Project Management",
        action,
        details: { project: projectName, ...details },
      });
    },
    [user, projectName],
  );

  const fail = useCallback(
    (title: string, error: unknown, fallback: string) => {
      if (!(error instanceof SiteWriteRefused)) console.error(`${title}:`, error);
      toast({
        title,
        description: error instanceof SiteWriteRefused ? error.message : fallback,
        variant: "destructive",
      });
    },
    [toast],
  );

  /* ── Breakdowns ─────────────────────────────────────────────────────────────────────────── */

  const savePlan = useCallback(
    async ({ draft, existing }: DprSitePlanSaveRequest): Promise<boolean> => {
      if (!globalProjectId || !user || !canBreakDown) return false;
      const ref = doc(db, "projects", globalProjectId, DPR_SITE_PLAN_COLLECTION, dprSitePlanId(draft.month, draft.boqItemId));
      try {
        // Always the month's own record, even with no sub-items: an empty one means "no breakdown
        // from this month on", so an earlier month's stops carrying over (resolveDprSitePlan).
        await setDoc(
          ref,
          {
            month: draft.month,
            scope: draft.scope,
            boqItemId: draft.boqItemId,
            // Quantities per one unit of the parent (0: a parent left blank covers all of its parent);
            // each sub-item's own unit, blank for the parent's; its share in percent, null when blank.
            basis: "perUnit",
            nodes: draft.nodes.map((node, index) => ({
              id: node.id,
              parentId: node.parentId ?? null,
              description: node.description.trim(),
              qty: Number(node.qty) || 0,
              unit: String(node.unit ?? "").trim(),
              share: typeof node.share === "number" && Number.isFinite(node.share) && node.share > 0 ? node.share : null,
              order: Number.isFinite(node.order) ? node.order : index,
            })),
            ...who("updated"),
            ...(existing ? {} : who("created")),
          },
          { merge: true },
        );
        log("Save Site Progress Breakdown", {
          month: draft.month,
          scope: draft.scope,
          boqItemId: draft.boqItemId,
          subItems: draft.nodes.length,
        });
        toast({
          title: draft.nodes.length === 0 ? "Breakdown cleared" : "Breakdown saved",
          description: `${formatDprMonth(draft.month)} · ${draft.nodes.length} sub-item${draft.nodes.length === 1 ? "" : "s"}.`,
        });
        await reloadSite();
        return true;
      } catch (error) {
        fail("Breakdown not saved", error, "The breakdown could not be saved.");
        return false;
      }
    },
    [globalProjectId, user, canBreakDown, who, log, toast, reloadSite, fail],
  );

  const deletePlan = useCallback(
    async (plan: DprSitePlanClearRequest): Promise<boolean> => {
      if (!globalProjectId || !user || !canBreakDown) return false;
      try {
        await setDoc(
          doc(db, "projects", globalProjectId, DPR_SITE_PLAN_COLLECTION, dprSitePlanId(plan.month, plan.boqItemId)),
          { month: plan.month, scope: plan.scope, boqItemId: plan.boqItemId, nodes: [], ...who("updated") },
          { merge: true },
        );
        log("Clear Site Progress Breakdown", { month: plan.month, scope: plan.scope, boqItemId: plan.boqItemId });
        toast({ title: "Breakdown cleared", description: `${formatDprMonth(plan.month)} on, until it is broken down again.` });
        await reloadSite();
        return true;
      } catch (error) {
        fail("Breakdown not cleared", error, "The breakdown could not be cleared.");
        return false;
      }
    },
    [globalProjectId, user, canBreakDown, who, log, toast, reloadSite, fail],
  );

  /* ── Site entries ───────────────────────────────────────────────────────────────────────── */

  const saveEntry = useCallback(
    async ({
      scope,
      date,
      lines,
      manpower,
      equipment,
      weather,
      lostTimeHours,
      lostTimeReason,
      hindrances,
      remarks,
      status,
      existing,
    }: DprSiteEntrySaveRequest): Promise<boolean> => {
      if (!globalProjectId || !user || !canRecord) return false;
      const ref = doc(db, "projects", globalProjectId, DPR_SITE_ENTRY_COLLECTION, existing?.id ?? dprSiteEntryId(scope, date));
      try {
        // The lock is checked against what is stored now, not what the screen loaded.
        const stored = await getDoc(ref);
        const storedStatus = stored.exists() ? (stored.data().status as DprSiteStatus | undefined) : undefined;
        if (stored.exists() && !dprSiteEntryEditable({ status: storedStatus ?? "Draft" })) {
          throw new SiteWriteRefused(
            `This day is already ${String(storedStatus ?? "submitted").toLowerCase()}, so it can no longer be changed here.`,
          );
        }
        await setDoc(
          ref,
          {
            scope,
            date,
            status,
            lines: lines.map((line) =>
              defined({
                key: dprSiteLineKey(line.boqItemId, line.nodeId),
                boqItemId: line.boqItemId,
                nodeId: line.nodeId,
                qty: Number(line.qty) || 0,
                remarks: String(line.remarks ?? "").trim(),
              }),
            ),
            manpower: manpower
              .filter((row) => String(row.trade ?? "").trim() && Number(row.count) > 0)
              .map((row, index) => ({
                // Firestore refuses undefined: a row without an id still gets one.
                id: row.id || `m${index}`,
                trade: String(row.trade).trim(),
                count: Number(row.count),
              })),
            equipment: equipment
              .filter((row) => String(row.name ?? "").trim())
              .map((row, index) => ({
                id: row.id || `e${index}`,
                name: String(row.name).trim(),
                deployed: Number(row.deployed) || 1,
                runningHours: Number(row.runningHours) || 0,
                idleHours: Number(row.idleHours) || 0,
              })),
            weather: weather.trim(),
            lostTimeHours: Number(lostTimeHours) || 0,
            lostTimeReason: lostTimeReason.trim(),
            hindrances: hindrances.trim(),
            remarks: remarks.trim(),
            preparedByName: user.name ?? "",
            ...who("updated"),
            ...(stored.exists() ? {} : who("created")),
            ...(status === "Submitted" ? who("submitted") : {}),
          },
          { merge: true },
        );
        log(status === "Submitted" ? "Submit Site Progress" : "Save Site Progress Draft", {
          scope,
          date,
          lines: lines.length,
        });
        toast({
          title: status === "Submitted" ? "Sent to Head Office" : "Draft saved",
          description: `${scope} site progress for ${formatDisplayDate(date)}.`,
        });
        await reloadSite();
        return true;
      } catch (error) {
        fail("Site progress not saved", error, "The day's site progress could not be saved.");
        await reloadSite();
        return false;
      }
    },
    [globalProjectId, user, canRecord, who, log, toast, reloadSite, fail],
  );

  const deleteEntry = useCallback(
    async (entry: DprSiteEntry): Promise<boolean> => {
      if (!globalProjectId || !user || !canRecord || entry.status !== "Draft") return false;
      try {
        await deleteDoc(doc(db, "projects", globalProjectId, DPR_SITE_ENTRY_COLLECTION, entry.id));
        log("Discard Site Progress Draft", { scope: entry.scope, date: entry.date });
        toast({ title: "Draft discarded", description: `${entry.scope} · ${formatDisplayDate(entry.date)}.` });
        await reloadSite();
        return true;
      } catch (error) {
        fail("Draft not discarded", error, "The draft could not be discarded.");
        return false;
      }
    },
    [globalProjectId, user, canRecord, log, toast, reloadSite, fail],
  );

  /* ── Review ─────────────────────────────────────────────────────────────────────────────── */

  const approveEntries = useCallback(
    async (entries: readonly DprSiteEntry[]): Promise<boolean> => {
      const waiting = entries.filter((entry) => entry.status === "Submitted");
      if (!globalProjectId || !user || !canReview || waiting.length === 0) return false;
      try {
        const batch = writeBatch(db);
        for (const entry of waiting) {
          batch.update(doc(db, "projects", globalProjectId, DPR_SITE_ENTRY_COLLECTION, entry.id), {
            status: "Approved",
            ...who("approved"),
            ...who("updated"),
          });
        }
        await batch.commit();
        log("Approve Site Progress", { scope: waiting[0].scope, dates: waiting.map((entry) => entry.date) });
        toast({
          title: waiting.length === 1 ? "Day approved" : `${waiting.length} days approved`,
          description: "They go onto the main sheet with their window's push.",
        });
        await reloadSite();
        return true;
      } catch (error) {
        fail("Not approved", error, "The site progress could not be approved.");
        return false;
      }
    },
    [globalProjectId, user, canReview, who, log, toast, reloadSite, fail],
  );

  const sendBack = useCallback(
    async (entry: DprSiteEntry, reason: string, mode: "return" | "reopen"): Promise<boolean> => {
      const allowed =
        mode === "return"
          ? canReview && (entry.status === "Submitted" || entry.status === "Approved")
          : canReopen && entry.status === "Pushed";
      if (!globalProjectId || !user || !allowed || !reason.trim()) return false;
      try {
        await updateDoc(doc(db, "projects", globalProjectId, DPR_SITE_ENTRY_COLLECTION, entry.id), {
          status: "Returned",
          returnReason: reason.trim(),
          ...who(mode === "return" ? "returned" : "reopened"),
          ...who("updated"),
        });
        log(mode === "return" ? "Return Site Progress" : "Reopen Site Progress", {
          scope: entry.scope,
          date: entry.date,
          reason: reason.trim(),
        });
        toast({
          title: mode === "return" ? "Returned to the site" : "Reopened for the site",
          description: `${entry.scope} · ${formatDisplayDate(entry.date)}.`,
        });
        await reloadSite();
        return true;
      } catch (error) {
        fail(mode === "return" ? "Not returned" : "Not reopened", error, "The entry could not be sent back to the site.");
        return false;
      }
    },
    [globalProjectId, user, canReview, canReopen, who, log, toast, reloadSite, fail],
  );

  const returnEntry = useCallback(
    (entry: DprSiteEntry, reason: string) => sendBack(entry, reason, "return"),
    [sendBack],
  );
  const reopenEntry = useCallback(
    (entry: DprSiteEntry, reason: string) => sendBack(entry, reason, "reopen"),
    [sendBack],
  );

  const pushWindow = useCallback(
    async ({ scope, batchDay, push, main }: DprSitePushRequest): Promise<boolean> => {
      if (!globalProjectId || !user || !canReview || push.errors.length > 0) return false;
      const mainRef = doc(db, "projects", globalProjectId, DPR_ENTRY_COLLECTION, main?.id ?? `${scope}-${batchDay}`);
      const entryRefs = push.entryIds.map((id) => doc(db, "projects", globalProjectId, DPR_SITE_ENTRY_COLLECTION, id));
      try {
        await runTransaction(db, async (transaction) => {
          const mainSnapshot = await transaction.get(mainRef);
          const entrySnapshots = await Promise.all(entryRefs.map((ref) => transaction.get(ref)));
          if (mainSnapshot.exists() && mainSnapshot.data().status === "Submitted") {
            throw new SiteWriteRefused(
              `The ${scope} sheet for ${formatDisplayDate(batchDay)} was submitted meanwhile. Reopen it in Record progress, then push again.`,
            );
          }
          if (!main && mainSnapshot.exists()) {
            throw new SiteWriteRefused("A sheet for this day was started meanwhile. Open the window again to see it, then push.");
          }
          if (entrySnapshots.some((snapshot) => !snapshot.exists() || !dprSiteEntryCounts({ status: snapshot.data().status }))) {
            throw new SiteWriteRefused("The window's site entries changed meanwhile. Check it again, then push.");
          }
          const pushed = who("pushed");
          transaction.set(
            mainRef,
            {
              scope,
              date: batchDay,
              status: "Draft",
              lines: cleanLines(push.lines),
              // The site's manpower, plant and diary, or the sheet's own where Head Office typed them
              // (the push decides, field by field).
              manpower: push.manpower.map((row, index) => defined({ ...row, id: row.id || `m${index}` })),
              equipment: push.equipment.map((row, index) => defined({ ...row, id: row.id || `e${index}` })),
              weather: push.weather,
              lostTimeHours: push.lostTimeHours,
              lostTimeReason: push.lostTimeReason,
              hindrances: push.hindrances,
              remarks: push.remarks,
              sitePush: { ...push.trace, ...pushed },
              ...who("updated"),
              ...(mainSnapshot.exists()
                ? {}
                : {
                    preparedByName: user.name ?? "",
                    ...who("created"),
                  }),
            },
            { merge: true },
          );
          entrySnapshots.forEach((snapshot, index) => {
            const wasApproved = snapshot.data()?.status !== "Submitted";
            transaction.update(entryRefs[index], {
              status: "Pushed",
              pushedTo: mainRef.id,
              ...pushed,
              ...(wasApproved ? {} : who("approved")),
              ...who("updated"),
            });
          });
        });
        log("Push Site Progress", {
          scope,
          date: batchDay,
          window: `${push.trace.window.startDate}…${push.trace.window.endDate}`,
          lines: push.trace.lines.length,
          entries: push.entryIds.length,
        });
        toast({
          title: "Pushed to the main sheet",
          description: `${scope} sheet for ${formatDisplayDate(batchDay)}, as a draft. Complete and submit it in Record progress.`,
        });
        await Promise.all([reloadSite(), reloadMain()]);
        return true;
      } catch (error) {
        fail("Not pushed", error, "The window could not be pushed to the main sheet.");
        await Promise.all([reloadSite(), reloadMain()]);
        return false;
      }
    },
    [globalProjectId, user, canReview, who, log, toast, reloadSite, reloadMain, fail],
  );

  return { savePlan, deletePlan, saveEntry, deleteEntry, approveEntries, returnEntry, reopenEntry, pushWindow };
}
