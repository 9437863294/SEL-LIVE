"use client";

/** Reading a project's indents and the stages they go through, the same way for every screen that shows them. */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  type DocumentData,
  type DocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { workflowStepsFrom } from "@/components/indent/approval-support";
import {
  indentAvailability,
  indentTolerancePct,
  reservedByBoqItem,
  type IndentAvailability,
  type StoredIndent,
} from "@/lib/project-management-indent-form";
import { normalizeIndent, type IndentRecord } from "@/lib/project-management-indent-register";
import {
  DEFAULT_INDENT_STEPS,
  INDENT_COLLECTION,
  INDENT_WORKFLOW_DOC_ID,
} from "@/lib/project-management-indent-workflow";
import { toNumber } from "@/lib/quantity-format";
import type { WorkflowStep } from "@/lib/types";

const boqItems = (projectId: string) => collection(db, "projects", projectId, "boqItems");

/** The indent documents as stored, for the rules that read them raw: what is reserved, what is indented. */
export async function fetchIndents(projectId: string): Promise<StoredIndent[]> {
  const snapshot = await getDocs(collection(db, "projects", projectId, INDENT_COLLECTION));
  return snapshot.docs.map((entry) => ({ id: entry.id, data: entry.data() }) as unknown as StoredIndent);
}

/**
 * Those documents as records. The BOQ can run to thousands of items, so it is only read when there is
 * an old single-item indent, which has no price of its own.
 */
export async function indentRecords(
  projectId: string,
  stored: readonly StoredIndent[],
): Promise<IndentRecord[]> {
  let priceOf: ((boqItemId: string) => number) | undefined;
  if (stored.some((entry) => !Array.isArray(entry.data.items))) {
    const snapshot = await getDocs(boqItems(projectId));
    const prices = new Map(snapshot.docs.map((entry) => [entry.id, toNumber(entry.data()["Budget Price"])]));
    priceOf = (boqItemId) => prices.get(boqItemId) ?? 0;
  }
  return stored.map((entry) =>
    normalizeIndent(entry.id, entry.data as unknown as Record<string, unknown>, priceOf),
  );
}

/** Every indent of a project. */
export async function loadIndents(projectId: string): Promise<IndentRecord[]> {
  return indentRecords(projectId, await fetchIndents(projectId));
}

/** One indent, or null when it no longer exists. */
export async function loadIndent(projectId: string, indentId: string): Promise<IndentRecord | null> {
  const snapshot = await getDoc(doc(db, "projects", projectId, INDENT_COLLECTION, indentId));
  if (!snapshot.exists()) return null;
  const data = snapshot.data();
  const boqItemId = Array.isArray(data.items) ? "" : String(data.boqItemId ?? "");
  const item = boqItemId ? await getDoc(doc(boqItems(projectId), boqItemId)) : null;
  return normalizeIndent(snapshot.id, data, () => toNumber(item?.data()?.["Budget Price"]));
}

/** The approval stages as configured. */
export async function loadIndentSteps(): Promise<WorkflowStep[]> {
  return workflowStepsFrom(await getDoc(doc(db, "workflows", INDENT_WORKFLOW_DOC_ID)), DEFAULT_INDENT_STEPS);
}

/** Above this many, reading the whole BOQ is quicker than reading its items one by one. */
const ONE_BY_ONE = 30;

/** These BOQ items, by id; one that no longer exists has no entry. */
export async function fetchBoqItems(
  projectId: string,
  ids: ReadonlySet<string>,
): Promise<Map<string, DocumentData>> {
  const documents: DocumentSnapshot[] =
    ids.size > ONE_BY_ONE
      ? (await getDocs(boqItems(projectId))).docs
      : await Promise.all([...ids].map((id) => getDoc(doc(boqItems(projectId), id))));
  const found = new Map<string, DocumentData>();
  for (const entry of documents) {
    const data = ids.has(entry.id) ? entry.data() : undefined;
    if (data) found.set(entry.id, data);
  }
  return found;
}

/**
 * What can still be indented on each of these BOQ items and the figures behind it, worked out as the
 * indent form does. An item that is no longer in the BOQ has no entry.
 */
export async function loadAvailability(
  projectId: string,
  stored: readonly StoredIndent[],
  boqItemIds: ReadonlySet<string>,
): Promise<Map<string, IndentAvailability>> {
  const [items, settings] = await Promise.all([
    fetchBoqItems(projectId, boqItemIds),
    getDoc(doc(db, "projectManagementSettings", "general")),
  ]);
  const reserved = reservedByBoqItem(stored);
  const tolerancePct = indentTolerancePct(settings.data());
  return new Map(
    [...items].map(([id, data]) => [
      id,
      indentAvailability({ ...data, id }, reserved.get(id) ?? 0, tolerancePct),
    ]),
  );
}
