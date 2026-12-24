"use client";

/**
 * Reads what the supply stages hold for one purchase order: each stage's balances of its lines, and
 * the old registers' records of its BOQ items. From the server: offline the browser's copy is empty,
 * and an order would seem to have nothing cleared or received.
 */

import {
  collection,
  documentId,
  getDocsFromServer,
  query,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  PO_SUPPLY_STAGES,
  type PoStageKey,
  type PoSupplyRecords,
} from "@/lib/project-management-po-progress";
import { poBoqItemIds } from "@/lib/project-management-po-record";
import type { PurchaseOrder } from "@/lib/purchase-orders";

/** The most ids one Firestore query takes. */
const IDS_PER_QUERY = 30;

export async function readByIds(
  globalProjectId: string,
  name: string,
  ids: readonly string[],
): Promise<Array<QueryDocumentSnapshot<DocumentData>>> {
  const chunks = Array.from({ length: Math.ceil(ids.length / IDS_PER_QUERY) }, (_, index) =>
    ids.slice(index * IDS_PER_QUERY, (index + 1) * IDS_PER_QUERY),
  );
  const answers = await Promise.all(
    chunks.map((chunk) =>
      getDocsFromServer(
        query(collection(db, "projects", globalProjectId, name), where(documentId(), "in", chunk)),
      ),
    ),
  );
  return answers.flatMap((answer) => answer.docs);
}

export async function readPoSupplyRecords(
  globalProjectId: string,
  po: Pick<PurchaseOrder, "id" | "items">,
): Promise<PoSupplyRecords> {
  const boqItemIds = poBoqItemIds(po);
  const [balances, register] = await Promise.all([
    Promise.all(
      PO_SUPPLY_STAGES.map(async (stage) => {
        const answer = await getDocsFromServer(
          query(collection(db, "projects", globalProjectId, stage.balances), where("poId", "==", po.id)),
        );
        return [stage.key, answer.docs.map((entry) => entry.data() as Record<string, unknown>)] as const;
      }),
    ),
    Promise.all(
      PO_SUPPLY_STAGES.map(async (stage) => {
        const entries = await readByIds(globalProjectId, stage.register, boqItemIds);
        return [stage.key, new Map(entries.map((entry) => [entry.id, entry.data() as Record<string, unknown>]))] as const;
      }),
    ),
  ]);
  return {
    balances: Object.fromEntries(balances) as Record<PoStageKey, Array<Record<string, unknown>>>,
    register: Object.fromEntries(register) as Record<PoStageKey, Map<string, Record<string, unknown>>>,
  };
}
