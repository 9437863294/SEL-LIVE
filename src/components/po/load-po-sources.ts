"use client";

/**
 * Reads everything a purchase order is made from, for a new one and for a draft that is changed.
 *
 * From the server, not the browser's copy: offline that copy is empty, and an order would be written
 * against a project that seems to have no vendors, no indents and nothing on order yet.
 */

import { collection, doc, getDocFromServer, getDocsFromServer, query, where } from "firebase/firestore";
import { readGstRegistrations } from "@/components/po/load-po-record";
import { db } from "@/lib/firebase";
import type { GstRegistrationsDoc } from "@/lib/gst-registrations";
import { MDL_COLLECTION, type MdlDrawing } from "@/lib/mdl";
import { indentReservesQuantity, storedIndentLines } from "@/lib/project-management-indent-workflow";
import { isRfqOpenForOrders } from "@/lib/project-management-po-form";
import { poSiteText } from "@/lib/project-management-po-print";
import { poIssueStanding, type PoIssueStanding } from "@/lib/project-management-po-record";
import { rfqLinesOf } from "@/lib/project-management-po-release";
import type { PoBoqItem, PoIndentSource, PoRfqSource } from "@/lib/project-management-po-sources";
import { PO_ISSUE_APPROVAL_COLLECTION, type PoIssueApproval } from "@/lib/project-management-po-workflow";
import { PO_COLLECTION, ensurePoLineIds, type PurchaseOrder } from "@/lib/purchase-orders";
import { RFQ_COLLECTION, RFQ_QUOTES_SUBCOLLECTION, type RfqQuote } from "@/lib/rfq";
import type { Client } from "@/lib/types";
import { VENDOR_COLLECTIONS, type Vendor } from "@/lib/vendor-management";

export interface PoFormSources {
  /** The project's own name; empty when it has none, and the mapping's is used. */
  projectName: string;
  /** Where the project's goods go; empty when its own record does not say. */
  site: string;
  /** The company's GSTINs, to choose the one the vendor bills to. Null when they could not be read. */
  registrations: GstRegistrationsDoc | null;
  /** Whose contract the order's terms start from, when the project has a client. */
  client: Client | null;
  /** The client's terms could not be read. The order can still be written; its terms start empty. */
  clientFailed: boolean;
  /** The active ones, by name, and the vendor of the order being changed whatever became of them. */
  vendors: Vendor[];
  /** The ones with something left to order, and the ones the order being changed is from; with their quotes. */
  rfqs: PoRfqSource[];
  /** The ones that may be ordered against: approved, or raised before approval existed. */
  indents: PoIndentSource[];
  boqItems: PoBoqItem[];
  /** The project's orders, without the one being changed, for what is already on order. */
  orders: PurchaseOrder[];
  /** By BOQ item. */
  drawings: Map<string, MdlDrawing>;
}

async function readClient(clientId: string): Promise<Pick<PoFormSources, "client" | "clientFailed">> {
  if (!clientId) return { client: null, clientFailed: false };
  try {
    const snapshot = await getDocFromServer(doc(db, "clients", clientId));
    return {
      client: snapshot.exists() ? ({ ...snapshot.data(), id: snapshot.id } as Client) : null,
      clientFailed: false,
    };
  } catch (error) {
    console.error("Failed to read the client's terms for a purchase order:", error);
    return { client: null, clientFailed: true };
  }
}

/** The active vendors by name. The one an order already has stays on offer, even when it is gone since. */
function vendorsFor(all: readonly Vendor[], po: PurchaseOrder | null): Vendor[] {
  const vendors = all.filter((vendor) => vendor.status === "Active" || vendor.id === po?.vendorId);
  if (po?.vendorId && !vendors.some((vendor) => vendor.id === po.vendorId)) {
    const { vendorId: id, vendorName, vendorCode = "" } = po;
    vendors.push({ id, vendorName, vendorCode, category: "Other", status: "Inactive" });
  }
  return vendors.sort((a, b) => String(a.vendorName ?? "").localeCompare(String(b.vendorName ?? "")));
}

/** `poId` is the order being changed; empty for a new one. */
async function readSources(globalProjectId: string, poId: string): Promise<PoFormSources & { po: PurchaseOrder | null }> {
  const read = (...path: string[]) => getDocsFromServer(collection(db, "projects", globalProjectId, ...path));
  const [project, vendors, rfqs, indents, boqItems, orders, drawings, registrations] = await Promise.all([
    getDocFromServer(doc(db, "projects", globalProjectId)),
    getDocsFromServer(collection(db, VENDOR_COLLECTIONS.vendors)),
    read(RFQ_COLLECTION),
    read("indents"),
    read("boqItems"),
    read(PO_COLLECTION),
    read(MDL_COLLECTION),
    readGstRegistrations(),
  ]);

  const stored = orders.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as PurchaseOrder);
  const po = stored.find((order) => order.id === poId) ?? null;
  const ownRfqs = new Set(po ? rfqLinesOf(po).map((line) => line.rfqId) : []);
  const wantedRfqs = rfqs.docs
    .map((entry) => ({ ...entry.data(), id: entry.id }) as Omit<PoRfqSource, "quotes">)
    .filter((rfq) => ownRfqs.has(rfq.id) || (isRfqOpenForOrders(rfq) && rfq.items?.some((item) => !item.poId)));
  const [client, quotes] = await Promise.all([
    readClient(String(project.data()?.clientId ?? "")),
    Promise.all(wantedRfqs.map((rfq) => read(RFQ_COLLECTION, rfq.id, RFQ_QUOTES_SUBCOLLECTION))),
  ]);

  return {
    ...client,
    po,
    projectName: String(project.data()?.projectName ?? ""),
    site: poSiteText(project.data()),
    registrations,
    vendors: vendorsFor(vendors.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as Vendor), po),
    rfqs: wantedRfqs.map((rfq, index) => ({
      ...rfq,
      quotes: quotes[index].docs.map((entry) => ({ ...entry.data(), id: entry.id }) as RfqQuote),
    })),
    indents: indents.docs
      .map((entry) => ({ ...entry.data(), id: entry.id }) as PoIndentSource & { status: string })
      .filter((indent) => indentReservesQuantity(indent))
      .map((indent) => ({ ...indent, items: storedIndentLines(indent) as unknown as PoIndentSource["items"] }))
      .filter((indent) => indent.items.length > 0),
    boqItems: boqItems.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as PoBoqItem),
    orders: stored.filter((order) => order !== po),
    drawings: new Map(drawings.docs.map((entry) => [entry.id, { ...entry.data(), id: entry.id } as MdlDrawing])),
  };
}

export const loadPoSources = (globalProjectId: string): Promise<PoFormSources> => readSources(globalProjectId, "");

/** A stored order with what it can be changed to. */
export interface PoToEdit {
  /** With an id on every line, which the first orders did not have. */
  po: PurchaseOrder;
  /** Whether a reviewer has it, or sent it back. */
  standing: PoIssueStanding;
  sources: PoFormSources;
}

/** Null when the project has no such order. */
export async function loadPoToEdit(globalProjectId: string, poId: string): Promise<PoToEdit | null> {
  const [{ po, ...sources }, requests] = await Promise.all([
    readSources(globalProjectId, poId),
    getDocsFromServer(
      query(collection(db, "projects", globalProjectId, PO_ISSUE_APPROVAL_COLLECTION), where("poId", "==", poId)),
    ),
  ]);
  if (!po) return null;
  return {
    po: { ...po, items: ensurePoLineIds(po.items ?? []) },
    standing: poIssueStanding(
      po,
      requests.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as PoIssueApproval),
    ),
    sources,
  };
}
