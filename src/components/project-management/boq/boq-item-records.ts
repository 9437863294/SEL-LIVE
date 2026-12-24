/**
 * Everything recorded against one BOQ item, joined: its stages in order, its quantity at each of
 * them, and the work orders, measurements and bills behind a civil or erection item.
 *
 * The reads are shaped by how the data is stored. The gate registers keep one document per BOQ
 * item, under the item's own id, so they are read directly. Indents, RFQs and orders name the item
 * inside an `items` list, which Firestore cannot search, so those registers are read whole. The
 * rest of the BOQ is never read.
 *
 * All of them or none: a stage left "not started" because its register did not answer would send
 * somebody after work that is already done.
 */

import { collection, doc, getDocFromServer, getDocsFromServer } from "firebase/firestore";
import { readBoqProject, type BoqProject } from "@/components/project-management/boq/boq-project";
import { db } from "@/lib/firebase";
import { buildBoqTimeline, computeBoqProgressPct, currentTraceStage, type TraceLane } from "@/lib/boq-traceability";
import {
  JMC_ENTRY_COLLECTION,
  SUBCONTRACTOR_BILL_COLLECTION,
  WORK_ORDER_COLLECTION,
  aggregateMeasurementsByBoqKey,
  aggregateSubcontractorBillsByBoqItem,
  aggregateWorkOrdersByBoqItem,
  civilBoqKey,
  civilBoqKeyOfBoqItem,
  readBoqSlNo,
  readLooseScope,
  type MeasurementEntryLike,
  type SubcontractorBillLike,
  type WorkOrderLike,
} from "@/lib/civil-execution";
import { MDL_COLLECTION, type MdlDrawing } from "@/lib/mdl";
import {
  boqIsoDate,
  boqScopeKey,
  readBoqItem,
  reconcileBoqLine,
  type BoqRegisterItem,
} from "@/lib/project-management-boq-register";
import {
  indentReservesQuantity,
  storedIndentLines,
  type IndentLike,
} from "@/lib/project-management-indent-workflow";
import { DEFAULT_VARIATION_TOLERANCE_PCT } from "@/lib/project-management-variations";
import { WORK_PACKAGE_COLLECTION, type ProjectWorkPackage } from "@/lib/project-management-work-packages";
import { PO_COLLECTION, type PurchaseOrder } from "@/lib/purchase-orders";
import { toNumber } from "@/lib/quantity-format";
import { RFQ_COLLECTION, type Rfq } from "@/lib/rfq";
import {
  DI_COLLECTION,
  GRN_COLLECTION,
  INSPECTION_COLLECTION,
  MC_COLLECTION,
  MDCC_COLLECTION,
  MVAC_COLLECTION,
  isInspectionRequired,
  type DiRecord,
  type GrnRecord,
  type InspectionRecord,
  type ManufacturingClearance,
  type MdccRecord,
  type MvacRecord,
} from "@/lib/supply-gates";

type RecordLine = Readonly<Record<string, unknown>>;

export interface BoqItemRecords {
  project: BoqProject;
  /** Null when the line is no longer in the BOQ. */
  item: BoqRegisterItem | null;
  indents: RecordLine[];
  rfqs: Rfq[];
  purchaseOrders: PurchaseOrder[];
  mdl?: MdlDrawing;
  mc?: ManufacturingClearance;
  inspection?: InspectionRecord;
  mdcc?: MdccRecord;
  di?: DiRecord;
  grn?: GrnRecord;
  mvac?: MvacRecord;
  workPackages: ProjectWorkPackage[];
  workOrders: WorkOrderLike[];
  measurements: MeasurementEntryLike[];
  bills: SubcontractorBillLike[];
  tolerancePct: number;
}

/** Read from the server: an offline browser would answer with registers that hold nothing. */
export async function fetchBoqItemRecords(mappingId: string, boqItemId: string): Promise<BoqItemRecords> {
  const project = await readBoqProject(mappingId);
  const register = (name: string) => collection(db, "projects", project.globalProjectId, name);
  const all = async <T>(name: string): Promise<T[]> =>
    (await getDocsFromServer(register(name))).docs.map((entry) => ({ ...entry.data(), id: entry.id }) as T);
  const own = async <T>(name: string): Promise<T | undefined> => {
    const snapshot = await getDocFromServer(doc(register(name), boqItemId));
    return snapshot.exists() ? ({ ...snapshot.data(), id: snapshot.id } as T) : undefined;
  };

  const [
    item,
    mdl,
    mc,
    inspection,
    mdcc,
    di,
    grn,
    mvac,
    indents,
    rfqs,
    purchaseOrders,
    workPackages,
    workOrders,
    measurements,
    bills,
    settings,
  ] = await Promise.all([
    own<RecordLine>("boqItems"),
    own<MdlDrawing>(MDL_COLLECTION),
    own<ManufacturingClearance>(MC_COLLECTION),
    own<InspectionRecord>(INSPECTION_COLLECTION),
    own<MdccRecord>(MDCC_COLLECTION),
    own<DiRecord>(DI_COLLECTION),
    own<GrnRecord>(GRN_COLLECTION),
    own<MvacRecord>(MVAC_COLLECTION),
    all<RecordLine>("indents"),
    all<Rfq>(RFQ_COLLECTION),
    all<PurchaseOrder>(PO_COLLECTION),
    all<ProjectWorkPackage>(WORK_PACKAGE_COLLECTION),
    // The project's own registers: Subcontractors Management and Project Management's JMC. Billing
    // Recon's MVAC entries are its client-billing register, not a record of the work.
    all<WorkOrderLike>(WORK_ORDER_COLLECTION),
    all<MeasurementEntryLike>(JMC_ENTRY_COLLECTION),
    all<SubcontractorBillLike>(SUBCONTRACTOR_BILL_COLLECTION),
    getDocFromServer(doc(db, "projectManagementSettings", "general")),
  ]);

  const tolerance = settings.data()?.variationTolerancePct;
  return {
    project,
    item: item ? readBoqItem(boqItemId, item) : null,
    indents,
    rfqs,
    purchaseOrders,
    mdl,
    mc,
    inspection,
    mdcc,
    di,
    grn,
    mvac,
    workPackages,
    workOrders,
    measurements,
    bills,
    tolerancePct: typeof tolerance === "number" ? tolerance : DEFAULT_VARIATION_TOLERANCE_PCT,
  };
}

const text = (value: unknown) => String(value ?? "").trim();

/** An ISO date where the value is one, else the words as they were typed. */
const dateText = (value: unknown) => boqIsoDate(value) || (typeof value === "string" ? value.trim() : "");

const linesOf = (parent: { items?: unknown }): RecordLine[] =>
  Array.isArray(parent.items) ? (parent.items as RecordLine[]) : [];

const total = (lines: readonly RecordLine[], key: string) =>
  lines.reduce((sum, line) => sum + toNumber(line[key]), 0);

/** A work order, a measurement or a subcontractor's bill, by the part of it that is this item. */
export interface BoqItemCivilRecord {
  id: string;
  kind: "Work order" | "JMC" | "Subcontractor bill";
  reference: string;
  date: string;
  party: string;
  qty: number;
  /** Measurements only. */
  certifiedQty?: number;
  status: string;
}

function civilRecordsOf({ workOrders, measurements, bills }: BoqItemRecords, item: BoqRegisterItem): BoqItemCivilRecord[] {
  const itemKey = civilBoqKeyOfBoqItem(item);
  const isThis = (line: RecordLine) => text(line.boqItemId) === item.id;
  // A measurement names its line by both scopes and the client's serial, not by an id.
  const isMeasured = (line: RecordLine) =>
    readBoqSlNo(line) !== "" &&
    civilBoqKey(readLooseScope(line, 1), readLooseScope(line, 2), readBoqSlNo(line)) === itemKey;

  const found: Array<Omit<BoqItemCivilRecord, "id">> = [];
  for (const order of workOrders) {
    const lines = linesOf(order).filter(isThis);
    if (!lines.length) continue;
    found.push({
      kind: "Work order",
      reference: text(order.workOrderNo),
      date: dateText(order.date),
      party: text(order.subcontractorName),
      qty: total(lines, "orderQty"),
      status: text(order.status),
    });
  }
  for (const entry of measurements) {
    const lines = linesOf(entry).filter(isMeasured);
    if (!lines.length) continue;
    found.push({
      kind: "JMC",
      reference: text(entry.jmcNo),
      date: dateText(entry.jmcDate),
      party: "",
      qty: total(lines, "executedQty"),
      certifiedQty: total(lines, "certifiedQty"),
      status: text(entry.status),
    });
  }
  for (const bill of bills) {
    const lines = linesOf(bill).filter(isThis);
    if (bill.isRetentionBill === true || !lines.length) continue;
    found.push({
      kind: "Subcontractor bill",
      reference: text(bill.billNo),
      date: dateText(bill.billDate),
      party: "",
      qty: total(lines, "billedQty"),
      status: text(bill.status),
    });
  }
  return found.map((record, index) => ({ ...record, id: String(index) }));
}

/** The item's stages, its quantities and what is behind them. */
export function boqItemStory(records: BoqItemRecords, item: BoqRegisterItem) {
  const scope = boqScopeKey(readLooseScope(item, 2));
  const isErection = scope === "erection";
  // Civil and Erection are both built rather than bought, so they share the civil lane.
  const lane: TraceLane = isErection || scope === "civil" ? "civil" : "supply";
  const boqQty = toNumber(item.QTY);
  const surveyedQty = typeof item.surveyedQty === "number" ? item.surveyedQty : undefined;
  const { mdl, mc, inspection, mdcc, di, grn, mvac } = records;

  const indentLines = records.indents
    // Only approved indents reserve quantity; the ones from before approvals count as approved.
    .filter((indent) => indentReservesQuantity(indent as unknown as IndentLike))
    .flatMap((indent) =>
      storedIndentLines(indent)
        .filter((line) => text(line.boqItemId) === item.id)
        .map((line) => ({
          indentNumber: text(indent.indentNumber),
          indentDate: dateText(indent.indentDate),
          status: text(indent.status),
          requestedQty: toNumber(line.requestedQty),
        })),
    );
  const rfqLines = records.rfqs
    .filter((rfq) => rfq.status !== "Cancelled")
    .flatMap((rfq) =>
      (rfq.items ?? [])
        // A closed RFQ keeps only what was ordered from it; the rest is not being asked for any more.
        .filter((line) => line.boqItemId === item.id && (rfq.status !== "Closed" || Boolean(line.poId)))
        .map((line) => ({
          rfqNumber: rfq.rfqNumber,
          rfqDate: rfq.rfqDate,
          status: rfq.status,
          qty: line.qty,
          awardedVendorName: line.awardedVendorName,
        })),
    );
  // A draft order is not a commitment; the Survey page counts the same two.
  const poLines = records.purchaseOrders
    .filter((order) => ["Issued", "Received"].includes(order.status))
    .flatMap((order) =>
      (order.items ?? [])
        .filter((line) => line.boqItemId === item.id)
        .map((line) => ({
          poNumber: order.poNumber,
          poDate: order.poDate,
          status: order.status,
          qty: line.qty,
          vendorName: order.vendorName,
        })),
    );

  const isBuilt = lane === "civil";
  const workOrder = isBuilt ? aggregateWorkOrdersByBoqItem(records.workOrders).get(item.id) : undefined;
  // Without a serial of its own it would be given every measurement that has none.
  const measured =
    isBuilt && readBoqSlNo(item)
      ? aggregateMeasurementsByBoqKey(records.measurements).get(civilBoqKeyOfBoqItem(item))
      : undefined;
  const billed = isBuilt ? aggregateSubcontractorBillsByBoqItem(records.bills).get(item.id) : undefined;
  const packageScope = isErection ? "Erection" : "Civil";
  const workPackages = isBuilt ? records.workPackages.filter((entry) => entry.scope === packageScope) : [];

  const stages = buildBoqTimeline({
    lane,
    boqQty,
    surveyedQty,
    surveyDate: boqIsoDate(item.surveyedAt) || undefined,
    surveyedByName: text(item.surveyedByName) || undefined,
    mdlRequired: text(item.MDL).toLowerCase() === "yes",
    inspectionRequired: isInspectionRequired(item["Inspection Required"]),
    indentLines,
    rfqLines,
    poLines,
    mdl: mdl ? { status: mdl.status, firstSubmittedOn: mdl.firstSubmittedOn } : undefined,
    mc,
    inspection,
    mdcc,
    di,
    grn,
    mvac,
    workPackages,
    workOrder,
    jmc: measured,
  }).map((stage) =>
    // A work package does not say which BOQ items it covers, so this stage can only speak for all of
    // them, and has to say so.
    stage.key === "workPackage" && workPackages.length
      ? {
          ...stage,
          detail: `${stage.detail}, all ${packageScope} work packages of the project`,
          ...(stage.blockedReason
            ? { blockedReason: `${stage.blockedReason} (one of the project’s ${packageScope} work packages)` }
            : {}),
        }
      : stage,
  );

  // A stage with nothing recorded is left out (undefined), not entered as zero.
  const ledger = reconcileBoqLine({
    lane,
    boqQty,
    surveyedQty,
    indentedQty: indentLines.length ? indentLines.reduce((sum, line) => sum + line.requestedQty, 0) : undefined,
    orderedQty: poLines.length ? poLines.reduce((sum, line) => sum + line.qty, 0) : undefined,
    inspectedAcceptedQty: inspection?.qtyAccepted,
    dispatchedQty: di?.dispatchQty,
    receivedQty: grn?.receivedQty,
    siteAcceptedQty: grn?.acceptedQty,
    clientAcceptedQty: mvac?.qtyAccepted,
    woOrderedQty: workOrder?.orderedQty,
    executedQty: measured?.executedQty,
    jmcQty: measured?.certifiedQty,
    subcontractorBilledQty: billed?.billedQty,
    approvedVariationQty: typeof item.variationApprovedQty === "number" ? item.variationApprovedQty : 0,
    tolerancePct: records.tolerancePct,
  });

  return {
    isErection,
    boqQty,
    surveyedQty,
    stages,
    progressPct: computeBoqProgressPct(stages),
    /** Where the item stands; null once every stage that applies is done. */
    current: currentTraceStage(stages),
    ledger,
    civilRecords: isBuilt ? civilRecordsOf(records, item) : [],
  };
}
