/**
 * Deciding a clearance, and reading one clearance to print it. The quantity itself moves in
 * `project-management-mc-service.ts`; this file only answers "was it saved?" when that service
 * reports an error.
 */

import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  query,
  where,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  MC_HEADER_COLLECTION,
  MC_ITEM_COLLECTION,
  settleMcHeaders,
  type McHeader,
  type McItem,
} from "@/lib/project-management-mc-quantity";
import { cleanText, inLineOrder, type McHeaderRecord } from "@/lib/project-management-mc-register";
import { decideMcDocument } from "@/lib/project-management-mc-service";

export interface SavedOutcome {
  /**
   * Saved, but the project's item statuses (BOQ trace, supply dashboards) could not be brought up to
   * date after it. "Rebuild balances" on the register does that.
   */
  itemsPending: boolean;
}

async function readClearance(
  globalProjectId: string,
  mcId: string,
): Promise<(McHeader & { decidedBy?: string }) | null> {
  const snapshot = await getDocFromServer(
    doc(db, "projects", globalProjectId, MC_HEADER_COLLECTION, mcId),
  );
  return snapshot.exists() ? ({ id: snapshot.id, ...snapshot.data() } as McHeader) : null;
}

/** The client's numbers for the BOQ items on some lines. Only those: the whole BOQ runs to hundreds. */
export async function loadBoqSlNos(
  globalProjectId: string,
  lines: readonly { boqItemId?: string }[],
): Promise<Map<string, string>> {
  const ids = [...new Set(lines.map((line) => line.boqItemId ?? "").filter(Boolean))];
  const items = await Promise.all(
    ids.map((id) => getDocFromServer(doc(db, "projects", globalProjectId, "boqItems", id))),
  );
  return new Map(
    items.map((item) => [item.id, cleanText(item.data()?.["BOQ SL No"] ?? item.data()?.["SL. No."])]),
  );
}

export interface ClearanceCopy {
  header: McHeaderRecord;
  /** By purchase order and item. */
  items: McItem[];
  /** By BOQ item id. */
  boqSlNos: Map<string, string>;
}

/** One clearance to put on paper, straight from the server; null when it is no longer there. */
export async function loadClearance(
  globalProjectId: string,
  mcId: string,
): Promise<ClearanceCopy | null> {
  const [header, lines] = await Promise.all([
    readClearance(globalProjectId, mcId),
    getDocsFromServer(
      query(collection(db, "projects", globalProjectId, MC_ITEM_COLLECTION), where("mcId", "==", mcId)),
    ),
  ]);
  if (!header) return null;
  const items = lines.docs.map((entry) => ({ id: entry.id, ...entry.data() }) as McItem);
  return {
    header: settleMcHeaders([header], items)[0],
    items: inLineOrder(items),
    boqSlNos: await loadBoqSlNos(globalProjectId, items),
  };
}

/**
 * Approves, rejects, withdraws or sends back a clearance.
 *
 * The decision is saved first and the item statuses after it, so a connection that drops in between
 * reports an error for a decision that stands. After an error the clearance is therefore read back.
 */
export async function decideClearance(
  input: Parameters<typeof decideMcDocument>[0],
): Promise<SavedOutcome> {
  try {
    await decideMcDocument(input);
    return { itemsPending: false };
  } catch (error) {
    const now = await readClearance(input.globalProjectId, input.mcId).catch(() => null);
    const by = input.decision === "Draft" ? now?.updatedBy : now?.decidedBy;
    // One that keeps lines cleared before reads "Approved" whatever was decided on the rest.
    const isDecided = now?.status === input.decision || (now?.status === "Approved" && input.decision !== "Draft");
    if (isDecided && by === input.actor.id) {
      console.error("The clearance was decided, but the item statuses were not updated:", error);
      return { itemsPending: true };
    }
    throw error;
  }
}
