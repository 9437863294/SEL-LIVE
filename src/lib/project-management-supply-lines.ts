/**
 * Reads the registers behind the Supply hub and the Supply reports.
 *
 * Both go through here, so the hub's figures and the reports it links to cannot disagree. Each
 * register is read once, all of them at the same time, and one that cannot be read takes only its
 * own figures with it: the rest are still worked out, and `unread` says which are not known. The join
 * itself is `buildSupplyChainLines`, which is pure.
 */

import { collection, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
  INSPECTION_CALL_COLLECTION,
  INSPECTION_CALL_ITEM_COLLECTION,
  type InspectionCall,
  type InspectionCallItem,
} from "@/lib/project-management-inspection-quantity";
import {
  MC_HEADER_COLLECTION,
  MC_ITEM_COLLECTION,
  type McHeader,
  type McItem,
} from "@/lib/project-management-mc-quantity";
import {
  SUPPLY_CHAIN_GATES,
  type SupplyChainLine,
} from "@/lib/project-management-supply-analytics";
import {
  buildSupplyChainLines,
  type SupplyChainRecords,
  type SupplyFigure,
  type SupplyRecord,
} from "@/lib/project-management-supply-chain-lines";
import {
  SUPPLY_LEDGER_STAGES,
  supplyStage,
  type SupplyDoc,
  type SupplyDocItem,
} from "@/lib/project-management-supply-ledger";
import { PO_COLLECTION, type PurchaseOrder } from "@/lib/purchase-orders";

export interface SupplyOverview {
  /** One row for each line of a placed order; empty when the orders could not be read. */
  lines: SupplyChainLine[];
  boqItems: SupplyRecord[];
  /** Empty unless they were asked for. */
  indents: SupplyRecord[];
  /** What could not be read. A figure that needs one of these is not known, which is not zero. */
  unread: ReadonlySet<SupplyFigure>;
}

/**
 * Every record of one register, or null when it could not be read. Offline, the SDK answers from its
 * own cache, which holds nothing: that is a register that was not read, not an empty one.
 */
async function readRegister<T>(globalProjectId: string, name: string): Promise<T[] | null> {
  try {
    const snapshot = await getDocs(collection(db, "projects", globalProjectId, name));
    if (snapshot.metadata.fromCache) throw new Error("The server could not be reached.");
    return snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }) as T);
  } catch (error) {
    console.error(`Failed to read ${name} for the supply figures:`, error);
    return null;
  }
}

/** A register of documents with the register of their lines. One is no use without the other. */
async function readDocuments<Header, Item>(
  globalProjectId: string,
  headerCollection: string,
  itemCollection: string,
): Promise<{ headers: Header[]; items: Item[] } | undefined> {
  const [headers, items] = await Promise.all([
    readRegister<Header>(globalProjectId, headerCollection),
    readRegister<Item>(globalProjectId, itemCollection),
  ]);
  return headers && items ? { headers, items } : undefined;
}

/**
 * The registers of one project. Fails only when neither the BOQ nor the orders could be read, which
 * leaves nothing to show. `withIndents` reads the indents too, for a page that shows demand.
 */
export async function loadSupplyOverview(
  globalProjectId: string,
  { withIndents = false }: { withIndents?: boolean } = {},
): Promise<SupplyOverview> {
  const stages: NonNullable<SupplyChainRecords["stages"]> = {};
  const [orders, boqItems, indents, mc, inspection] = await Promise.all([
    readRegister<PurchaseOrder>(globalProjectId, PO_COLLECTION),
    readRegister<SupplyRecord>(globalProjectId, "boqItems"),
    withIndents ? readRegister<SupplyRecord>(globalProjectId, "indents") : [],
    readDocuments<McHeader, McItem>(globalProjectId, MC_HEADER_COLLECTION, MC_ITEM_COLLECTION),
    readDocuments<InspectionCall, InspectionCallItem>(
      globalProjectId,
      INSPECTION_CALL_COLLECTION,
      INSPECTION_CALL_ITEM_COLLECTION,
    ),
    ...SUPPLY_LEDGER_STAGES.map(async (stage) => {
      const { headerCollection, itemCollection } = supplyStage(stage);
      const records = await readDocuments<SupplyDoc, SupplyDocItem>(
        globalProjectId,
        headerCollection,
        itemCollection,
      );
      if (!records) return;
      // The ledger asks every line which stage it is of; one saved without saying so is of this one.
      const items = records.items.map((item) => ({ ...item, stage: item.stage ?? stage }));
      stages[stage] = { headers: records.headers, items };
    }),
  ]);
  if (!orders && !boqItems) {
    throw new Error("Neither the BOQ nor the purchase orders could be read.");
  }

  const gates = { mc, inspection, ...stages };
  const unread = new Set<SupplyFigure>(
    // Every gate is counted on the lines of the orders, so without those none of them is known.
    SUPPLY_CHAIN_GATES.filter((gate) => !orders || (gate !== "ordered" && !gates[gate])),
  );
  if (!boqItems) unread.add("boq");
  // An indent is valued at the BOQ's rate, so without the BOQ it has no value.
  if (!indents || !boqItems) unread.add("indent");

  return {
    lines: buildSupplyChainLines({
      purchaseOrders: orders ?? [],
      boqItems: boqItems ?? [],
      mc,
      inspection,
      stages,
    }),
    boqItems: boqItems ?? [],
    indents: indents ?? [],
    unread,
  };
}
