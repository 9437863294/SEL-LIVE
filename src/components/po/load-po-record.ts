"use client";

/**
 * Reads one purchase order and everything its own page, or its print, shows of it.
 *
 * From the server, not the browser's copy: offline that copy is empty, and an order nobody could
 * reach would be reported as deleted.
 *
 * Only this order's BOQ items, drawings and supply records are read; its page also needs the
 * project's other orders whole, for what is already committed against the same BOQ items.
 */

import { collection, doc, getDocFromServer, getDocsFromServer, query, where } from "firebase/firestore";
import { GST_REGISTRATIONS_PATH } from "@/components/expenses/use-gst-registrations";
import { workflowStepsFrom } from "@/components/indent/approval-support";
import { db } from "@/lib/firebase";
import { resolveRegistrationsDoc, type GstRegistrationsDoc } from "@/lib/gst-registrations";
import { MDL_COLLECTION, type MdlDrawing, type MdlOverallStatus } from "@/lib/mdl";
import { poLineProgress, type PoLineProgress } from "@/lib/project-management-po-progress";
import { poSiteText } from "@/lib/project-management-po-print";
import {
  committedByBoqItem,
  poBoqFacts,
  poBoqItemIds,
  poCommitmentExceptions,
  poIssueRequests,
  type PoBoqFacts,
  type PoCommitmentException,
} from "@/lib/project-management-po-record";
import { readByIds, readPoSupplyRecords } from "@/lib/project-management-po-supply";
import {
  DEFAULT_PO_ISSUE_STEPS,
  PO_ISSUE_APPROVAL_COLLECTION,
  PO_ISSUE_WORKFLOW_DOC_ID,
  type PoIssueApproval,
} from "@/lib/project-management-po-workflow";
import { DEFAULT_VARIATION_TOLERANCE_PCT } from "@/lib/project-management-variations";
import {
  PO_COLLECTION,
  computeFlowDownCheck,
  type FlowDownObligation,
  type PurchaseOrder,
} from "@/lib/purchase-orders";
import type { Client, WorkflowStep } from "@/lib/types";
import { VENDOR_COLLECTIONS, type Vendor } from "@/lib/vendor-management";

export interface PoRecord {
  po: PurchaseOrder;
  /** The project's site, where the goods go unless the order says otherwise. */
  site: string;
  /** By BOQ item, for the ones on this order. */
  boq: Map<string, PoBoqFacts>;
  /** Null when the vendor's record is gone, or could not be read (`vendorFailed`). */
  vendor: Vendor | null;
  vendorFailed: boolean;
  /** Whose contract the order's terms are checked against, when the project has a client. */
  client: Client | null;
  /** The client's terms could not be read, so the check below was not made. */
  clientFailed: boolean;
  obligations: FlowDownObligation[];
  commitments: PoCommitmentException[];
  /** The stages issuing goes through; none when it is not set up. */
  steps: WorkflowStep[];
  /** This order's requests to be issued, newest first. */
  requests: PoIssueApproval[];
  /** How far each line has come. Empty for a draft; null when it could not be read. */
  progress: PoLineProgress[] | null;
  /** The drawing of each BOQ item that needs one. Null when they could not be read. */
  drawings: Map<string, MdlOverallStatus> | null;
}

/** A part that can be done without: a failure is reported as `failed`, not thrown. */
export async function optional<T>(
  what: string,
  read: () => Promise<T>,
): Promise<{ value: T | null; failed: boolean }> {
  try {
    return { value: await read(), failed: false };
  } catch (error) {
    console.error(`A Purchase Order screen could not read ${what}:`, error);
    return { value: null, failed: true };
  }
}

/** The company's GSTINs and the rule for which one a project's bills go under; null when they could not be read. */
export const readGstRegistrations = async (): Promise<GstRegistrationsDoc | null> => {
  const { value } = await optional("the company's GST registrations", async () => {
    const { collection: name, doc: id } = GST_REGISTRATIONS_PATH;
    return resolveRegistrationsDoc((await getDocFromServer(doc(db, name, id))).data());
  });
  return value;
};

const readVendor = (po: PurchaseOrder) =>
  optional("the vendor", async () => {
    if (!po.vendorId) return null;
    const snapshot = await getDocFromServer(doc(db, VENDOR_COLLECTIONS.vendors, po.vendorId));
    return snapshot.exists() ? ({ ...snapshot.data(), id: snapshot.id } as Vendor) : null;
  });

async function readProgress(
  globalProjectId: string,
  po: PurchaseOrder,
  boq: ReadonlyMap<string, PoBoqFacts>,
): Promise<PoLineProgress[]> {
  // Nothing can be cleared or received against a draft.
  if (po.status === "Draft") return [];
  const records = await readPoSupplyRecords(globalProjectId, po);
  const direct = new Set([...boq].filter(([, facts]) => !facts.needsInspection).map(([id]) => id));
  return poLineProgress(po, records, direct);
}

/** Null when the project has no such order. */
export async function loadPoRecord(globalProjectId: string, poId: string): Promise<PoRecord | null> {
  const [orderDocs, project, settings, workflow, approvals] = await Promise.all([
    getDocsFromServer(collection(db, "projects", globalProjectId, PO_COLLECTION)),
    getDocFromServer(doc(db, "projects", globalProjectId)),
    getDocFromServer(doc(db, "projectManagementSettings", "general")),
    getDocFromServer(doc(db, "workflows", PO_ISSUE_WORKFLOW_DOC_ID)),
    getDocsFromServer(
      query(
        collection(db, "projects", globalProjectId, PO_ISSUE_APPROVAL_COLLECTION),
        where("poId", "==", poId),
      ),
    ),
  ]);

  const orders = orderDocs.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as PurchaseOrder);
  const po = orders.find((order) => order.id === poId);
  if (!po) return null;

  const boqItemIds = poBoqItemIds(po);
  const clientId = String(project.data()?.clientId ?? "");
  const [boqDocs, drawings, vendor, client] = await Promise.all([
    readByIds(globalProjectId, "boqItems", boqItemIds),
    optional("the drawings", () => readByIds(globalProjectId, MDL_COLLECTION, boqItemIds)),
    readVendor(po),
    optional("the client's terms", async () => {
      if (!clientId) return null;
      const snapshot = await getDocFromServer(doc(db, "clients", clientId));
      return snapshot.exists() ? ({ ...snapshot.data(), id: snapshot.id } as Client) : null;
    }),
  ]);

  const boq = new Map(boqDocs.map((entry) => [entry.id, poBoqFacts(entry.data())]));
  const progress = await optional("the supply records", () => readProgress(globalProjectId, po, boq));

  let drawingOf: PoRecord["drawings"] = null;
  if (drawings.value) {
    const stored = new Map(drawings.value.map((entry) => [entry.id, entry.data() as MdlDrawing]));
    drawingOf = new Map(
      [...boq]
        .filter(([, facts]) => facts.needsDrawing)
        .map(([id]) => [id, stored.get(id)?.status ?? "Pending"]),
    );
  }

  const storedTolerance: unknown = settings.data()?.variationTolerancePct;
  const tolerancePct = typeof storedTolerance === "number" ? storedTolerance : DEFAULT_VARIATION_TOLERANCE_PCT;

  return {
    po,
    site: poSiteText(project.data()),
    boq,
    vendor: vendor.value,
    vendorFailed: vendor.failed,
    client: client.value,
    clientFailed: client.failed,
    obligations: computeFlowDownCheck(client.value, po),
    commitments: poCommitmentExceptions(po, boq, committedByBoqItem(orders, po.id), tolerancePct),
    steps: workflowStepsFrom(workflow, DEFAULT_PO_ISSUE_STEPS),
    requests: poIssueRequests(
      approvals.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as PoIssueApproval),
      po.id,
    ),
    progress: progress.value,
    drawings: drawingOf,
  };
}

export interface PoPrintRecord {
  po: PurchaseOrder;
  /** What the project is called now; empty when its own record does not say. */
  projectName: string;
  site: string;
  boq: Map<string, PoBoqFacts>;
  vendor: Vendor | null;
  vendorFailed: boolean;
  registrations: GstRegistrationsDoc | null;
}

/** What the printed copies need. Null when the project has no such order. */
export async function loadPoPrint(globalProjectId: string, poId: string): Promise<PoPrintRecord | null> {
  const [order, project, registrations] = await Promise.all([
    getDocFromServer(doc(db, "projects", globalProjectId, PO_COLLECTION, poId)),
    getDocFromServer(doc(db, "projects", globalProjectId)),
    readGstRegistrations(),
  ]);
  if (!order.exists()) return null;
  const po = { ...order.data(), id: order.id } as PurchaseOrder;
  const [boqDocs, vendor] = await Promise.all([
    readByIds(globalProjectId, "boqItems", poBoqItemIds(po)),
    readVendor(po),
  ]);
  return {
    po,
    projectName: String(project.data()?.projectName ?? ""),
    site: poSiteText(project.data()),
    boq: new Map(boqDocs.map((entry) => [entry.id, poBoqFacts(entry.data())])),
    vendor: vendor.value,
    vendorFailed: vendor.failed,
    registrations,
  };
}
