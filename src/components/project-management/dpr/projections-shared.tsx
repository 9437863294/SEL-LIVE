"use client";

/**
 * What the three Projections views share: the context they read, the way a new projection is
 * written, and the small figures they all show.
 *
 * The views serve two registers: the project's BOQ lines (Daily Progress › Projections) and Site
 * progress's own items (Site targets, the user 2026-11-27: "this projection should be like [the
 * main one] … just keep the manual item"). `context.data.register` says which: writes go to its
 * collection (`dprTargetCollection`) and `projectionTerms` words the screens for it.
 */

import { collection, doc, serverTimestamp, writeBatch } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { logUserActivity } from "@/lib/activity-logger";
import {
  dprNumber,
  type DprDistribution,
  type DprProjectionPeriod,
  type DprProjectionRevision,
  type DprScope,
  type DprTarget,
} from "@/lib/project-management-dpr";
import type { DprActualIndex, DprProjectionCandidate } from "@/lib/project-management-dpr-plan";
import type { DprProjectionRecord, DprRecordEditPlan } from "@/lib/project-management-dpr-records";
import {
  dprTargetCollection,
  isDprSiteRegister,
  type DprBoqItem,
  type DprDataState,
} from "@/components/project-management/dpr/use-dpr-data";
import { dprScopeTone, formatQtyAt } from "@/components/project-management/dpr/dpr-shell";
import { StatusBadge } from "@/components/shared/status-badge";

export interface ProjectionsUser {
  id?: string;
  name?: string;
  email?: string;
}

/** Everything a Projections view reads. Built once on the page and passed down. */
export interface ProjectionsContext {
  data: DprDataState;
  actuals: DprActualIndex;
  today: string;
  canEdit: boolean;
  canDelete: boolean;
  user: ProjectionsUser | null;
}

/** How the screens name what is planned: the project's BOQ lines, or the site's own items. */
export interface ProjectionTerms {
  /** Mid-sentence: "BOQ line" / "item". */
  line: string;
  lines: string;
  /** At the start of a sentence or a heading: "BOQ line" / "Item". */
  Line: string;
  Lines: string;
  /** A column heading for its whole quantity: "BOQ qty" / "Item qty". */
  qty: string;
  /** The same mid-sentence: "BOQ quantity" / "item quantity". */
  quantity: string;
  /** Who may set and change projections, and who may delete them, for a disabled button's reason. */
  editRight: string;
  deleteRight: string;
  /** Whether lines carry a rate, and so a value. Site items carry no money. */
  values: boolean;
  /** Whether a line can be split into register sub-items from the planner (the site breaks down by month). */
  subItems: boolean;
  /** The module the activity log files writes under. */
  activity: "DPR" | "Site Progress";
}

const BOQ_TERMS: ProjectionTerms = {
  line: "BOQ line",
  lines: "BOQ lines",
  Line: "BOQ line",
  Lines: "BOQ lines",
  qty: "BOQ qty",
  quantity: "BOQ quantity",
  editRight: "the Edit action on Daily Progress",
  deleteRight: "the Delete action on Daily Progress",
  values: true,
  subItems: true,
  activity: "DPR",
};
const SITE_TERMS: ProjectionTerms = {
  line: "item",
  lines: "items",
  Line: "Item",
  Lines: "Items",
  qty: "Item qty",
  quantity: "item quantity",
  editRight: "the Break Down action on Site progress",
  deleteRight: "the Break Down action on Site progress",
  values: false,
  subItems: false,
  activity: "Site Progress",
};

export const projectionTerms = (data: Pick<DprDataState, "register">): ProjectionTerms =>
  isDprSiteRegister(data) ? SITE_TERMS : BOQ_TERMS;

/** "1 BOQ line", "3 items". */
export const countLines = (terms: ProjectionTerms, count: number): string =>
  `${count} ${count === 1 ? terms.line : terms.lines}`;

/** One projection to create, with the BOQ line (or site item) it belongs to. */
export interface NewProjection {
  candidate: DprProjectionCandidate;
  item: DprBoqItem;
  remarks: string;
}

/**
 * Writes new projections in one batch. Every field is set explicitly: Firestore refuses a write
 * that carries `undefined` anywhere in it.
 */
export async function createProjections(
  context: ProjectionsContext,
  projections: readonly NewProjection[],
): Promise<void> {
  const { data, user } = context;
  if (!data.globalProjectId || !user || projections.length === 0) return;
  const batch = writeBatch(db);
  for (const { candidate, item, remarks } of projections) {
    const ref = doc(collection(db, "projects", data.globalProjectId, dprTargetCollection(data)));
    batch.set(ref, {
      scope: candidate.scope,
      boqItemId: item.id,
      boqSlNo: item.boqSlNo ?? "",
      description: item.description ?? "",
      unit: item.unit ?? "",
      periodType: candidate.periodType,
      startDate: candidate.startDate,
      endDate: candidate.endDate,
      plannedQty: candidate.plannedQty,
      baselineQty: candidate.plannedQty,
      revisionNo: 0,
      revisions: [],
      distribution: candidate.distribution,
      remarks: remarks.trim(),
      createdAt: serverTimestamp(),
      createdBy: user.id ?? "",
      createdByName: user.name ?? "",
      updatedAt: serverTimestamp(),
      updatedBy: user.id ?? "",
      updatedByName: user.name ?? "",
    });
  }
  await batch.commit();
  void logUserActivity({
    userId: user.id ?? "",
    userName: user.name ?? "",
    userEmail: user.email ?? "",
    module: "Project Management",
    action: projectionTerms(data).activity === "DPR" ? "Create DPR Projection" : "Create Site Progress Projection",
    details: {
      project: data.projectName,
      count: projections.length,
      lines: projections.map(({ item, candidate }) => ({
        boqSlNo: item.boqSlNo,
        periodType: candidate.periodType,
        startDate: candidate.startDate,
        endDate: candidate.endDate,
        plannedQty: candidate.plannedQty,
      })),
    },
  });
}

/**
 * Saves an edit of a projection record in one batch: each quantity change as a revision (reason
 * kept, baseline kept, history appended — rule P7), note-only changes in place, removed lines
 * deleted, added lines created over the record's period at its spread. A record moved to another
 * period (`plan.move`) takes every line kept there — each one revision carrying the old and new
 * period beside any quantity change — and its added lines are created in the new period.
 */
export async function saveProjectionRecordEdit(
  context: ProjectionsContext,
  record: DprProjectionRecord,
  plan: DprRecordEditPlan,
  reason: string,
): Promise<void> {
  const { data, user } = context;
  if (!data.globalProjectId || !user || plan.changeCount === 0) return;
  const gid = data.globalProjectId;
  const batch = writeBatch(db);
  const stamp = { updatedAt: serverTimestamp(), updatedBy: user.id ?? "", updatedByName: user.name ?? "" };
  const changedAt = new Date().toISOString();

  const move = plan.move;
  // The period a line lands in: the new one when the record moves.
  const period = move ?? { periodType: record.periodType, startDate: record.startDate, endDate: record.endDate };
  const reviseById = new Map(plan.revise.map((change) => [change.target.id, change]));
  const notesById = new Map(plan.remarksOnly.map((change) => [change.target.id, change.remarks]));
  // Revised lines, and every line a move takes: one revision each.
  const revised = new Map<string, DprTarget>(plan.revise.map(({ target }) => [target.id, target]));
  for (const target of plan.moved) revised.set(target.id, target);
  for (const target of revised.values()) {
    const fromQty = dprNumber(target.plannedQty);
    const change = reviseById.get(target.id);
    const toQty = change?.toQty ?? fromQty;
    const revisionNo = (target.revisionNo ?? 0) + 1;
    const revision: DprProjectionRevision = {
      revisionNo,
      fromQty,
      toQty,
      ...(move
        ? {
            fromPeriod: { periodType: target.periodType, startDate: target.startDate, endDate: target.endDate },
            toPeriod: { periodType: move.periodType, startDate: move.startDate, endDate: move.endDate },
          }
        : {}),
      reason: reason.trim(),
      changedAt,
      changedBy: user.id ?? "",
      changedByName: user.name ?? "",
    };
    batch.update(doc(db, "projects", gid, dprTargetCollection(data), target.id), {
      plannedQty: toQty,
      revisionNo,
      baselineQty: target.baselineQty ?? fromQty,
      revisions: [...(target.revisions ?? []), revision],
      remarks: change?.remarks ?? notesById.get(target.id) ?? target.remarks ?? "",
      ...(move ? { periodType: move.periodType, startDate: move.startDate, endDate: move.endDate } : {}),
      ...stamp,
    });
  }
  for (const { target, remarks } of plan.remarksOnly) {
    if (revised.has(target.id)) continue;
    batch.update(doc(db, "projects", gid, dprTargetCollection(data), target.id), { remarks, ...stamp });
  }
  for (const target of plan.remove) {
    batch.delete(doc(db, "projects", gid, dprTargetCollection(data), target.id));
  }
  const itemById = new Map(data.boqItems.map((item) => [item.id, item]));
  const added: Array<{ boqSlNo: string; plannedQty: number }> = [];
  for (const line of plan.add) {
    const item = itemById.get(line.boqItemId);
    if (!item) continue;
    batch.set(doc(collection(db, "projects", gid, dprTargetCollection(data))), {
      scope: record.scope,
      boqItemId: item.id,
      boqSlNo: item.boqSlNo ?? "",
      description: item.description ?? "",
      unit: item.unit ?? "",
      periodType: period.periodType,
      startDate: period.startDate,
      endDate: period.endDate,
      plannedQty: line.qty,
      baselineQty: line.qty,
      revisionNo: 0,
      revisions: [],
      distribution: record.spreadForNew,
      remarks: line.remarks,
      createdAt: serverTimestamp(),
      createdBy: user.id ?? "",
      createdByName: user.name ?? "",
      ...stamp,
    });
    added.push({ boqSlNo: item.boqSlNo ?? "", plannedQty: line.qty });
  }
  await batch.commit();

  void logUserActivity({
    userId: user.id ?? "",
    userName: user.name ?? "",
    userEmail: user.email ?? "",
    module: "Project Management",
    action: projectionTerms(data).activity === "DPR" ? "Edit DPR Projection Record" : "Edit Site Progress Projection Record",
    details: {
      project: data.projectName,
      scope: record.scope,
      startDate: record.startDate,
      endDate: record.endDate,
      ...(move ? { movedTo: { periodType: move.periodType, startDate: move.startDate, endDate: move.endDate }, linesMoved: plan.moved.length } : {}),
      reason: reason.trim(),
      revised: plan.revise.map(({ target, toQty }) => ({
        boqSlNo: target.boqSlNo,
        fromQty: dprNumber(target.plannedQty),
        toQty,
      })),
      notesChanged: plan.remarksOnly.map(({ target }) => target.boqSlNo),
      removed: plan.remove.map((target) => ({ boqSlNo: target.boqSlNo, plannedQty: dprNumber(target.plannedQty) })),
      added,
    },
  });
}

/** Deletes every projection in a record, in one batch. */
export async function deleteProjectionRecord(
  context: ProjectionsContext,
  record: DprProjectionRecord,
): Promise<void> {
  const { data, user } = context;
  if (!data.globalProjectId || !user || record.targets.length === 0) return;
  const batch = writeBatch(db);
  for (const target of record.targets) {
    batch.delete(doc(db, "projects", data.globalProjectId, dprTargetCollection(data), target.id));
  }
  await batch.commit();
  void logUserActivity({
    userId: user.id ?? "",
    userName: user.name ?? "",
    userEmail: user.email ?? "",
    module: "Project Management",
    action: projectionTerms(data).activity === "DPR" ? "Delete DPR Projection Record" : "Delete Site Progress Projection Record",
    details: {
      project: data.projectName,
      scope: record.scope,
      startDate: record.startDate,
      endDate: record.endDate,
      lines: record.targets.map((target) => ({ boqSlNo: target.boqSlNo, plannedQty: dprNumber(target.plannedQty) })),
    },
  });
}

/** A typed quantity: null when blank, NaN when it is not a number. */
export const readQtyText = (text: string): number | null => {
  const cleaned = text.replace(/,/g, "").trim();
  return cleaned === "" ? null : Number(cleaned);
};

/** "0.667 Cum/day over 30d", or "1 to 2 Nos/day over 30d" for a whole-number unit. */
export function worksOutAt(
  qty: number | null,
  unit: string,
  decimals: number,
  workingDays: number,
): string {
  if (qty === null || !Number.isFinite(qty) || qty <= 0) return "—";
  if (workingDays <= 0) return "No working days";
  const perDay = qty / workingDays;
  const rate =
    decimals === 0 && perDay % 1 !== 0
      ? `${Math.floor(perDay)} to ${Math.ceil(perDay)}`
      : formatQtyAt(perDay, 3);
  return `${rate} ${unit}/day over ${workingDays}d`.replace(/\s+\//, "/");
}

export function ScopeBadge({ scope }: { scope: DprScope }) {
  return <StatusBadge status={scope} tone={dprScopeTone(scope)} />;
}

/** A projection being planned on screen, before it has an id. */
export const candidateFor = (input: {
  item: DprBoqItem;
  periodType: DprProjectionPeriod;
  startDate: string;
  endDate: string;
  qty: number;
  distribution: DprDistribution;
}): DprProjectionCandidate => ({
  scope: input.item.scope,
  boqItemId: input.item.id,
  periodType: input.periodType,
  startDate: input.startDate,
  endDate: input.endDate,
  plannedQty: input.qty,
  distribution: input.distribution,
});
