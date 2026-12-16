"use client";

/**
 * The writes of Site progress, shared by its screens:
 *
 *  - **Items** (Break Down): add several of the site's own main items at once (`dprSiteItems`), each
 *    with its sub-items, in one batch; change one — on the Edit item page, with its sub-items, in one
 *    batch — or delete one. A change of SL No or description is carried onto the
 *    projections, which keep a copy. A delete takes the item's sub-items with it, and is refused while
 *    projections or entered work stand on it or under it (`dprSiteItemRemoval`, checked again here).
 *  - **Sub-items** (Break Down): an item's whole breakdown — sub-items to any depth, each per unit of
 *    its parent — saved as one record (`dprSiteItemBreakdowns/{itemId}`), as the editor checked it.
 *  - **Site entries** (Record): save a day as a draft or submit it; discard a draft. A submitted day
 *    is locked — the save re-reads it first, so a screen left open cannot overwrite it.
 *  - **Reopen** (Reopen): make a submitted day a draft again, for a correction.
 *
 * The site's projections are written by the shared Projections screens (`projections-shared.tsx`,
 * to `dprSiteTargets` for this register). Nothing here touches the main module's records.
 *
 * Each write is logged to the user's activity, toasts its outcome and reloads what it changed.
 */

import { useCallback } from "react";
import { collection, deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuth } from "@/components/auth/AuthProvider";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import type { DprEquipmentLine, DprManpowerLine, DprScope, DprTarget } from "@/lib/project-management-dpr";
import {
  DPR_SITE_ENTRY_COLLECTION,
  dprSiteEntryEditable,
  dprSiteEntryId,
  dprSiteLineKey,
  readDprSiteCountBy,
  type DprSiteCountBy,
  type DprSiteEntry,
  type DprSiteLine,
  type DprSiteNode,
  type DprSiteStatus,
} from "@/lib/project-management-dpr-site";
import {
  DPR_SITE_BREAKDOWN_COLLECTION,
  DPR_SITE_ITEM_COLLECTION,
  DPR_SITE_TARGET_COLLECTION,
  dprSiteItemRemoval,
  sanitizeDprSiteBoqLink,
  type DprSiteItem,
  type DprSiteItemDraft,
  type DprSiteItemUse,
} from "@/lib/project-management-dpr-site-items";
import { formatDisplayDate } from "@/components/project-management/dpr/dpr-shell";

export interface DprSiteAccess {
  canRecord: boolean;
  canBreakDown: boolean;
  canReopen: boolean;
}

export interface DprSiteItemSaveRequest {
  draft: DprSiteItemDraft;
  existing: DprSiteItem | null;
  /** The site's projections, to carry a new SL No or description onto the item's. */
  targets: readonly DprTarget[];
  /**
   * An edited item's whole breakdown, as the Edit item page checked it, written in the same batch.
   * Left out, its sub-items stay as stored.
   */
  nodes?: readonly DprSiteNode[];
  /** With `nodes`: how the top sub-items make the item done (by share, or when all are done). */
  countBy?: DprSiteCountBy;
}

export interface DprSiteBreakdownSaveRequest {
  /** The main item the sub-items belong to. */
  item: Pick<DprSiteItem, "id" | "scope" | "slNo" | "description">;
  /** Its whole breakdown as the editor checked it; none clears it. */
  nodes: readonly DprSiteNode[];
  /** How the top sub-items make the item done (by share, or when all are done). */
  countBy?: DprSiteCountBy;
}

/** A new item from the Add items page, with the sub-items typed under it (none is fine). */
export interface DprSiteNewItem {
  draft: DprSiteItemDraft;
  nodes: readonly DprSiteNode[];
  /** How the top sub-items make the item done (by share, or when all are done). */
  countBy?: DprSiteCountBy;
}

export interface DprSiteItemDeleteRequest {
  item: Pick<DprSiteItem, "id" | "scope" | "slNo" | "description">;
  /** How many sub-items go with it. */
  subItems: number;
  /** What stands on it and under it. */
  use: DprSiteItemUse;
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
  status: DprSiteStatus;
  existing: DprSiteEntry | null;
}

export interface DprSiteActions {
  saveItem: (request: DprSiteItemSaveRequest) => Promise<boolean>;
  /** New items, each with its sub-items, in one batch: all or none. */
  addItems: (items: readonly DprSiteNewItem[]) => Promise<boolean>;
  deleteItem: (request: DprSiteItemDeleteRequest) => Promise<boolean>;
  saveBreakdown: (request: DprSiteBreakdownSaveRequest) => Promise<boolean>;
  saveEntry: (request: DprSiteEntrySaveRequest) => Promise<boolean>;
  deleteEntry: (entry: DprSiteEntry) => Promise<boolean>;
  /** A submitted day back to a draft (the Reopen action). */
  reopenEntry: (entry: DprSiteEntry) => Promise<boolean>;
}

/** A refusal worded for the user, as opposed to a failure of the write itself. */
class SiteWriteRefused extends Error {}

/** Firestore refuses `undefined` anywhere in a document, so optional fields are dropped. */
const defined = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, field]) => field !== undefined)) as T;

/** A share as stored: a percent above 0, else null (blank shares are worked out). */
const shareOf = (value: number | null): number | null =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

/** Sub-items as stored: every field there, none undefined (Firestore refuses it). */
const storedNodes = (nodes: readonly DprSiteNode[]) =>
  nodes.map((node, index) => ({
    id: node.id,
    parentId: node.parentId || null,
    description: String(node.description ?? "").trim(),
    qty: Number(node.qty) || 0,
    unit: String(node.unit ?? "").trim(),
    share: shareOf(node.share ?? null),
    order: Number.isFinite(node.order) ? node.order : index,
    // Counted when all its sub-items are done, or as parts adding up; by share (the default) is left out.
    ...(readDprSiteCountBy(node.countBy) !== "share" ? { countBy: readDprSiteCountBy(node.countBy) } : {}),
  }));

/** "1 Approach road" — an item as toasts and the log name it. */
const itemLabel = (item: Pick<DprSiteItem, "slNo" | "description">): string =>
  `${item.slNo} ${item.description}`.trim() || "The item";

/** Projections keep a copy of what they plan's SL No and description; keep it current. */
function carryOntoTargets(
  batch: ReturnType<typeof writeBatch>,
  globalProjectId: string,
  targets: readonly DprTarget[],
  id: string,
  fields: { slNo: string; description: string },
) {
  for (const target of targets) {
    if (target.boqItemId !== id) continue;
    batch.update(doc(db, "projects", globalProjectId, DPR_SITE_TARGET_COLLECTION, target.id), {
      boqSlNo: fields.slNo,
      description: fields.description,
    });
  }
}

export function useDprSiteActions({
  globalProjectId,
  projectName,
  reloadSite,
  access,
}: {
  globalProjectId: string;
  projectName: string;
  reloadSite: () => Promise<void>;
  access: DprSiteAccess;
}): DprSiteActions {
  const { user } = useAuth();
  const { toast } = useToast();
  const { canRecord, canBreakDown, canReopen } = access;

  const who = useCallback(
    (prefix: "created" | "updated" | "submitted" | "reopened") => ({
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

  /* ── Items and sub-items ────────────────────────────────────────────────────────────────── */

  const saveItem = useCallback(
    async ({ draft, existing, targets, nodes, countBy }: DprSiteItemSaveRequest): Promise<boolean> => {
      if (!globalProjectId || !user || !canBreakDown) return false;
      const fields = {
        scope: draft.scope,
        slNo: draft.slNo.trim(),
        description: draft.description.trim(),
        unit: draft.unit.trim(),
        qty: Number(draft.qty) || 0,
        remarks: draft.remarks.trim(),
        // The BOQ link, when the draft speaks of it (null clears it); left out, it stays as stored.
        ...(draft.boqLink !== undefined ? { boqLink: sanitizeDprSiteBoqLink(draft.boqLink) } : {}),
      };
      const withNodes = Boolean(existing) && nodes !== undefined;
      try {
        const batch = writeBatch(db);
        if (existing) {
          batch.update(doc(db, "projects", globalProjectId, DPR_SITE_ITEM_COLLECTION, existing.id), {
            ...fields,
            ...who("updated"),
          });
          if (fields.slNo !== existing.slNo || fields.description !== existing.description) {
            carryOntoTargets(batch, globalProjectId, targets, existing.id, fields);
          }
          // The item and its sub-items together: both saved, or neither.
          if (nodes !== undefined) {
            batch.set(doc(db, "projects", globalProjectId, DPR_SITE_BREAKDOWN_COLLECTION, existing.id), {
              itemId: existing.id,
              scope: fields.scope,
              /** Each quantity is for one unit of its parent (the item, or the sub-item above). */
              basis: "perUnit",
              nodes: storedNodes(nodes),
              countBy: readDprSiteCountBy(countBy),
              ...who("updated"),
            });
          }
        } else {
          batch.set(doc(collection(db, "projects", globalProjectId, DPR_SITE_ITEM_COLLECTION)), {
            ...fields,
            ...who("created"),
            ...who("updated"),
          });
        }
        await batch.commit();
        log(existing ? "Edit Site Progress Item" : "Add Site Progress Item", {
          scope: fields.scope,
          slNo: fields.slNo,
          description: fields.description,
          ...(withNodes ? { subItems: nodes?.length ?? 0 } : {}),
          ...(fields.boqLink !== undefined ? { boqLink: fields.boqLink?.boqSlNo ?? null } : {}),
        });
        const subItemsText = withNodes
          ? ` · ${nodes?.length ? `${nodes.length} sub-item${nodes.length === 1 ? "" : "s"}` : "no sub-items"}`
          : "";
        toast({
          title: existing ? "Item saved" : "Item added",
          description: `${fields.scope} · ${fields.slNo} ${fields.description}${subItemsText}`,
        });
        await reloadSite();
        return true;
      } catch (error) {
        fail("Item not saved", error, "The item could not be saved.");
        return false;
      }
    },
    [globalProjectId, user, canBreakDown, who, log, toast, reloadSite, fail],
  );

  /** New items — as the Add items page checked them — each with its sub-items, in one batch: all or none. */
  const addItems = useCallback(
    async (newItems: readonly DprSiteNewItem[]): Promise<boolean> => {
      if (!globalProjectId || !user || !canBreakDown || newItems.length === 0) return false;
      try {
        const batch = writeBatch(db);
        let subItems = 0;
        for (const { draft, nodes, countBy } of newItems) {
          const ref = doc(collection(db, "projects", globalProjectId, DPR_SITE_ITEM_COLLECTION));
          batch.set(ref, {
            scope: draft.scope,
            slNo: draft.slNo.trim(),
            description: draft.description.trim(),
            unit: draft.unit.trim(),
            qty: Number(draft.qty) || 0,
            remarks: String(draft.remarks ?? "").trim(),
            boqLink: sanitizeDprSiteBoqLink(draft.boqLink ?? null),
            ...who("created"),
            ...who("updated"),
          });
          if (nodes.length === 0) continue;
          subItems += nodes.length;
          batch.set(doc(db, "projects", globalProjectId, DPR_SITE_BREAKDOWN_COLLECTION, ref.id), {
            itemId: ref.id,
            scope: draft.scope,
            /** Each quantity is for one unit of its parent (the item, or the sub-item above). */
            basis: "perUnit",
            nodes: storedNodes(nodes),
            countBy: readDprSiteCountBy(countBy),
            ...who("updated"),
          });
        }
        await batch.commit();
        const scopes = [...new Set(newItems.map(({ draft }) => draft.scope))];
        log("Add Site Progress Items", { scopes, items: newItems.length, subItems });
        toast({
          title: `${newItems.length} item${newItems.length === 1 ? "" : "s"} added`,
          description: `${subItems > 0 ? `With ${subItems} sub-item${subItems === 1 ? "" : "s"}, in` : "In"} ${scopes.join(", ")}.`,
        });
        await reloadSite();
        return true;
      } catch (error) {
        fail("Nothing added", error, "The list could not be added. Nothing was saved.");
        return false;
      }
    },
    [globalProjectId, user, canBreakDown, who, log, toast, reloadSite, fail],
  );

  const deleteItem = useCallback(
    async ({ item, subItems, use }: DprSiteItemDeleteRequest): Promise<boolean> => {
      if (!globalProjectId || !user || !canBreakDown) return false;
      try {
        const removal = dprSiteItemRemoval(use);
        if (!removal.allowed) throw new SiteWriteRefused(removal.reason ?? "It cannot be deleted.");
        const batch = writeBatch(db);
        batch.delete(doc(db, "projects", globalProjectId, DPR_SITE_ITEM_COLLECTION, item.id));
        // Its sub-items are one record, deleted with it (deleting a record that is not there is fine).
        batch.delete(doc(db, "projects", globalProjectId, DPR_SITE_BREAKDOWN_COLLECTION, item.id));
        await batch.commit();
        log("Delete Site Progress Item", { scope: item.scope, label: itemLabel(item), subItemsDeleted: subItems });
        toast({
          title: "Item deleted",
          description: `${itemLabel(item)}${subItems > 0 ? `, with its ${subItems} sub-item${subItems === 1 ? "" : "s"}` : ""}.`,
        });
        await reloadSite();
        return true;
      } catch (error) {
        fail("Not deleted", error, "It could not be deleted.");
        return false;
      }
    },
    [globalProjectId, user, canBreakDown, log, toast, reloadSite, fail],
  );

  const saveBreakdown = useCallback(
    async ({ item, nodes, countBy }: DprSiteBreakdownSaveRequest): Promise<boolean> => {
      if (!globalProjectId || !user || !canBreakDown) return false;
      try {
        await setDoc(doc(db, "projects", globalProjectId, DPR_SITE_BREAKDOWN_COLLECTION, item.id), {
          itemId: item.id,
          scope: item.scope,
          /** Each quantity is for one unit of its parent (the item, or the sub-item above). */
          basis: "perUnit",
          nodes: storedNodes(nodes),
          countBy: readDprSiteCountBy(countBy),
          ...who("updated"),
        });
        log("Save Site Progress Sub-items", {
          scope: item.scope,
          item: itemLabel(item),
          subItems: nodes.length,
          countBy: readDprSiteCountBy(countBy),
        });
        toast({
          title: nodes.length > 0 ? "Sub-items saved" : "Sub-items cleared",
          description: `${itemLabel(item)}: ${nodes.length} sub-item${nodes.length === 1 ? "" : "s"}.`,
        });
        await reloadSite();
        return true;
      } catch (error) {
        fail("Sub-items not saved", error, "The sub-items could not be saved.");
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
            "This day was submitted meanwhile, so it can no longer be changed here. Someone with Reopen can reopen it.",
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
          title: status === "Submitted" ? "Day submitted" : "Draft saved",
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

  const reopenEntry = useCallback(
    async (entry: DprSiteEntry): Promise<boolean> => {
      if (!globalProjectId || !user || !canReopen || entry.status !== "Submitted") return false;
      try {
        await updateDoc(doc(db, "projects", globalProjectId, DPR_SITE_ENTRY_COLLECTION, entry.id), {
          status: "Draft",
          ...who("reopened"),
          ...who("updated"),
        });
        log("Reopen Site Progress", { scope: entry.scope, date: entry.date });
        toast({ title: "Day reopened", description: `${entry.scope} · ${formatDisplayDate(entry.date)} is a draft again.` });
        await reloadSite();
        return true;
      } catch (error) {
        fail("Not reopened", error, "The day could not be reopened.");
        return false;
      }
    },
    [globalProjectId, user, canReopen, who, log, toast, reloadSite, fail],
  );

  return { saveItem, addItems, deleteItem, saveBreakdown, saveEntry, deleteEntry, reopenEntry };
}
