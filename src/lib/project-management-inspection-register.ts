/**
 * What the Inspection screens work out about the calls they show: when a call is due, how its result
 * reads, filters and sorting, why a line cannot be offered, what is wrong with a typed quantity or
 * a half-filled result, and the rows of the Excel file.
 *
 * Every verdict on a quantity is the ledger's own (`project-management-inspection-quantity.ts`);
 * this file only says it in plainer words.
 *
 * Pure (no Firebase, no React), so it runs under `node --test`.
 */

import { formatIsoDate } from "./iso-date.ts";
import { isRequestOpen, isSentBack, standingOf, type Standing } from "./project-management-decision-stages.ts";
import {
  buildInspectionRegisterRows,
  canIssueMdccForItem,
  canOfferPoLine,
  inspectionPoLineKey,
  isDecidedInspectionItem,
  rejectedQtyOf,
  validateInspectionResult,
  validateOfferQty,
  type InspectionCall,
  type InspectionCallItem,
  type InspectionCallStatus,
  type InspectionLedger,
  type InspectionRegisterRow,
  type InspectionRework,
} from "./project-management-inspection-quantity.ts";
import type { InspectionResultApproval } from "./project-management-inspection-workflow.ts";
import {
  EXCEL_DATE,
  EXCEL_QTY,
  checkDay,
  checkTypedQty,
  cleanText,
  daysBetweenIso,
  excelDay,
  hasTooManyDecimals,
  inLineOrder,
  itemLabelOf,
  lastSixMonths,
  matchesDocumentFilters,
  parseQtyInput,
  plural,
  progressByUnit,
  qtyWithUnit,
  round3,
  sortDocuments,
  stampMillis,
  sumByUnit,
  type DocumentFilters,
  type DocumentSort,
  type FormProblem,
  type LineAvailability,
  type StatusTone,
  type TrendMonth,
  type UnitProgress,
  type UnitQty,
} from "./project-management-mc-register.ts";
import { formatQuantity, toNumber } from "./quantity-format.ts";
import type { ExcelColumn } from "./report-excel.ts";
import { PUNCH_SEVERITIES, type PunchItem, type PunchSeverity } from "./supply-gates.ts";

const EPSILON = 0.0005;

/* ── Statuses and views ─────────────────────────────────────────────────────────────────────── */

export const CALL_STATUS_TEXT: Record<InspectionCallStatus, string> = {
  Draft: "Draft",
  Called: "Awaiting inspection",
  "Partially Inspected": "Partly inspected",
  Completed: "Inspected",
  Cancelled: "Cancelled",
};

export const CALL_STATUS_TONE: Record<InspectionCallStatus, StatusTone> = {
  Draft: "neutral",
  Called: "warning",
  "Partially Inspected": "progress",
  Completed: "success",
  Cancelled: "neutral",
};

export const CALL_VIEWS = [
  { key: "all", label: "All calls" },
  { key: "Draft", label: "Drafts" },
  { key: "Called", label: "Awaiting inspection" },
  { key: "overdue", label: "Overdue" },
  { key: "approval", label: "Results in approval" },
  { key: "Completed", label: "Inspected" },
  { key: "rework", label: "Rework pending" },
  { key: "punch", label: "Punch items open" },
  { key: "Cancelled", label: "Cancelled" },
] as const;
export type CallView = (typeof CALL_VIEWS)[number]["key"];

/** The view an address names. One it does not know is the whole register, never a blank one. */
export const parseCallView = (value: string | null | undefined): CallView =>
  CALL_VIEWS.find((view) => view.key === value)?.key ?? "all";

export const isCallLive = (status: InspectionCallStatus): boolean =>
  status === "Called" || status === "Partially Inspected";

/* ── When a call is due ─────────────────────────────────────────────────────────────────────── */

export interface CallDue {
  /** `closed` once inspected or cancelled, and for a draft nobody has been called to yet. */
  kind: "closed" | "none" | "overdue" | "today" | "upcoming";
  /** Days late when overdue, days left when upcoming. */
  days: number;
  /** "Overdue by 3 days", "Due today", "Due in 5 days"; empty when closed. */
  text: string;
}

export function callDue(
  call: Pick<InspectionCall, "status" | "callDate"> & { isInspected?: boolean },
  today: string,
): CallDue {
  // One whose result is in approval has had its inspection: there is no visit left to be late for.
  if (!isCallLive(call.status) || call.isInspected) return { kind: "closed", days: 0, text: "" };
  const days = daysBetweenIso(today, call.callDate);
  if (days === null) return { kind: "none", days: 0, text: "No date" };
  if (days < 0) return { kind: "overdue", days: -days, text: `Overdue by ${plural(-days, "day")}` };
  if (days === 0) return { kind: "today", days: 0, text: "Due today" };
  if (days === 1) return { kind: "upcoming", days, text: "Due tomorrow" };
  return { kind: "upcoming", days, text: `Due in ${plural(days, "day")}` };
}

/* ── How a result reads ─────────────────────────────────────────────────────────────────────── */

export interface ResultWord {
  text: string;
  /** The same in fewer words, for a register's column: what is still to be done. */
  short?: string;
  tone: StatusTone;
}

export const openPunchItems = (punchItems: readonly PunchItem[] | undefined): PunchItem[] =>
  (punchItems ?? []).filter((punch) => !punch.closed);

/** Whether a line has its result. */
export const isDecided = isDecidedInspectionItem;

/** One line's outcome in words. */
export function lineResult(
  item: Pick<InspectionCallItem, "status" | "offeredQty" | "acceptedQty" | "punchItems">,
  call: Pick<InspectionCall, "status">,
): ResultWord {
  if (item.status === "Cancelled" || call.status === "Cancelled") return { text: "Cancelled", tone: "neutral" };
  if (call.status === "Draft") return { text: "Not offered yet", tone: "neutral" };
  if (item.status === "Pending") return { text: "Awaiting result", tone: "warning" };
  if (item.status === "Failed") return { text: "Rejected", tone: "danger" };
  const part = rejectedQtyOf(item) > EPSILON;
  if (openPunchItems(item.punchItems).length) {
    return {
      text: part ? "Part accepted, punch open" : "Accepted, punch open",
      short: "Punch open",
      tone: "warning",
    };
  }
  return part ? { text: "Part accepted", tone: "warning" } : { text: "Accepted", tone: "success" };
}

/**
 * What happens next with a line; empty when nothing does. `reworkLeft` is what was rejected on it
 * and has not been offered again since; left out, all that was rejected.
 */
export function lineNext(
  item: Pick<InspectionCallItem, "status" | "offeredQty" | "acceptedQty" | "punchItems">,
  call: Pick<InspectionCall, "status">,
  reworkLeft: number = rejectedQtyOf(item),
): string {
  if (item.status === "Cancelled" || call.status === "Cancelled" || call.status === "Draft") return "";
  if (item.status === "Pending") return "Record the result";
  if (item.status === "Failed") return reworkLeft > EPSILON ? "Rework, then offer again" : "Offered again";
  if (!canIssueMdccForItem(item)) return "Close the punch item before MDCC";
  return reworkLeft > EPSILON ? "MDCC, and rework the rest" : "Ready for MDCC";
}

/** "Reworked after IC-20261212-AB12C": what a line that is offered again has to do with the first time. */
export const reworkText = ({ kind, callNumber }: InspectionRework): string =>
  `${kind === "Replaced" ? "Replaces what was rejected on" : "Reworked after"} ${callNumber}`;

/* ── Rejected and not offered again ─────────────────────────────────────────────────────────── */

/**
 * What was rejected on each line and has still to be reworked or replaced, by line id.
 *
 * A later line that names it (`rework`) takes its quantity off, for as long as that line stands: on a
 * cancelled call it does not, nor on a draft. What cannot be offered any more is not waited for
 * either, so with `ledgers` nothing exceeds what its order line has left to offer; the latest
 * rejection is then the one that is still open.
 */
export function outstandingRework(
  calls: readonly Pick<InspectionCall, "id" | "status" | "callDate" | "inspectionDate">[],
  items: readonly InspectionCallItem[],
  ledgers?: ReadonlyMap<string, InspectionLedger>,
): Map<string, number> {
  const callById = new Map(calls.map((call) => [call.id, call]));
  const offeredAgain = new Map<string, number>();
  for (const item of items) {
    const call = callById.get(item.callId);
    const stands = call && call.status !== "Draft" && item.status !== "Cancelled";
    if (!item.rework || !stands || (call.status === "Cancelled" && !isDecided(item))) continue;
    const { itemId } = item.rework;
    offeredAgain.set(itemId, (offeredAgain.get(itemId) ?? 0) + toNumber(item.offeredQty));
  }

  const dayOf = (item: InspectionCallItem): string => {
    const call = callById.get(item.callId);
    return cleanText(item.inspectionDate) || cleanText(call?.inspectionDate) || cleanText(call?.callDate);
  };
  const left = new Map<string, number>();
  const open = new Map<string, number>();
  const rejections = items
    .filter((item) => callById.has(item.callId) && rejectedQtyOf(item) > EPSILON)
    .sort((a, b) => dayOf(b).localeCompare(dayOf(a)));
  for (const item of rejections) {
    let qty = Math.max(0, round3(rejectedQtyOf(item) - (offeredAgain.get(item.id) ?? 0)));
    const key = inspectionPoLineKey(item.poId, item.poLineId);
    if (ledgers) {
      const available = left.get(key) ?? ledgers.get(key)?.availableQty ?? 0;
      qty = Math.min(qty, available);
      left.set(key, round3(available - qty));
    }
    if (qty > EPSILON) open.set(item.id, qty);
  }
  return open;
}

/** A whole call's outcome in words, so the register says how it went without opening it. */
export function callResult(
  call: Pick<InspectionCall, "status">,
  items: readonly InspectionCallItem[],
): ResultWord | null {
  if (call.status === "Draft" || call.status === "Cancelled") return null;
  const live = items.filter((item) => item.status !== "Cancelled");
  const decided = live.filter(isDecided);
  if (!decided.length) return { text: "Awaiting result", tone: "warning" };
  if (decided.length < live.length) {
    return { text: `${decided.length} of ${plural(live.length, "line")} recorded`, tone: "progress" };
  }
  if (decided.every((item) => item.status === "Failed")) return { text: "Rejected", tone: "danger" };
  const part = decided.some((item) => item.status === "Failed" || rejectedQtyOf(item) > EPSILON);
  if (decided.some((item) => openPunchItems(item.punchItems).length)) {
    return {
      text: part ? "Part accepted, punch open" : "Accepted, punch open",
      short: "Punch open",
      tone: "warning",
    };
  }
  return part ? { text: "Part accepted", tone: "warning" } : { text: "Accepted", tone: "success" };
}

/**
 * "Major: weld spatter on the flange (open, close by 12 Jan 2027)", and once it is closed
 * "(closed 14 Jan 2027: ground and repainted)".
 */
export function punchText(punch: PunchItem): string {
  const remark = cleanText(punch.closingRemark);
  const state = punch.closed
    ? `closed${punch.closedDate ? ` ${formatIsoDate(punch.closedDate)}` : ""}${remark ? `: ${remark}` : ""}`
    : punch.targetDate
      ? `open, close by ${formatIsoDate(punch.targetDate)}`
      : "open";
  return `${punch.severity}: ${cleanText(punch.description)} (${state})`;
}

/* ── The register ───────────────────────────────────────────────────────────────────────────── */

/** A report or photograph kept with a call. The file itself is in the project's Documents. */
export interface CallFile {
  documentId: string;
  fileName: string;
  fileUrl: string;
  storagePath: string;
  mimeType?: string;
  fileSize?: number;
  uploadedBy?: string;
  uploadedByName?: string;
  /** ISO text: a server timestamp cannot sit inside an array. */
  uploadedAt?: string;
}

/** What a call document holds besides the fields the ledger reads. */
export interface InspectionCallRecord extends InspectionCall {
  attachments?: CallFile[];
  calledAt?: unknown;
  calledByName?: string;
  cancelledAt?: unknown;
  cancelledBy?: string;
  cancelledByName?: string;
  cancelRemarks?: string;
}

/** The files on a call. A record written before files could be attached simply has none. */
export const callFiles = (call: InspectionCall | null | undefined): CallFile[] => {
  const files = (call as InspectionCallRecord | null | undefined)?.attachments;
  return Array.isArray(files) ? files.filter((file) => Boolean(file?.documentId)) : [];
};

/** One call as the register lists it. */
export interface CallRegisterRecord extends InspectionRegisterRow {
  /** The call id again, under the name the responsive list keys its rows by. */
  id: string;
  call: InspectionCallRecord;
  items: InspectionCallItem[];
  /** Lines cancelled while the rest of the call has its result. They count in no figure. */
  dropped: InspectionCallItem[];
  /** Lines whose result can be recorded now. */
  toRecord: InspectionCallItem[];
  /** Results of its lines at an approval stage, and those that came back to be corrected. */
  waiting: InspectionResultApproval[];
  returned: InspectionResultApproval[];
  /** No line is left to inspect, though some have no result yet: that is in approval. */
  isInspected: boolean;
  /** What was rejected on each of its lines and has not been offered again, by line id. */
  rework: ReadonlyMap<string, number>;
  reworkLeft: UnitQty[];
  vendorKey: string;
  poIds: string[];
  poNumbers: string[];
  itemLabel: string;
  offered: UnitQty[];
  /** Over the lines with a result; empty while there is none. */
  accepted: UnitQty[];
  rejected: UnitQty[];
  openPunchCount: number;
  searchText: string;
}

/** The project's result approvals, for the lines that wait in one. */
export interface CallApprovals {
  requests: readonly InspectionResultApproval[];
  /** How many stages there are now: with none left, the register records everything again. */
  stageCount: number;
}

/**
 * Who a line without a result waits for. `unknown` when it is in an approval that could not be read:
 * nobody may be offered to record what may already be recorded.
 */
export function lineStanding(
  line: Pick<InspectionCallItem, "approvalId">,
  approvals: CallApprovals | null | undefined,
): Standing {
  return standingOf({
    isStaged: Boolean(line.approvalId),
    isRead: Boolean(approvals),
    request: approvals?.requests.find((request) => request.id === line.approvalId),
    stageCount: approvals?.stageCount ?? 0,
  });
}

/** The open approval of a line, as its register record holds it. */
export const approvalOfLine = (
  record: Pick<CallRegisterRecord, "waiting" | "returned">,
  line: Pick<InspectionCallItem, "status" | "approvalId">,
): InspectionResultApproval | undefined =>
  line.status === "Pending" && line.approvalId
    ? [...record.waiting, ...record.returned].find((request) => request.id === line.approvalId)
    : undefined;

/** The last refusal of a line that waits for a new result; undefined when it was never refused. */
export function refusalOfLine(
  line: Pick<InspectionCallItem, "id" | "status" | "approvalId">,
  requests: readonly InspectionResultApproval[],
): InspectionResultApproval["actionLogs"][number] | undefined {
  if (line.status !== "Pending" || line.approvalId) return undefined;
  return requests
    .filter((request) => request.status === "Rejected" && request.results?.some((sent) => sent.itemId === line.id))
    .flatMap((request) => request.actionLogs.filter((entry) => entry.action === "Reject"))
    .sort((a, b) => stampMillis(b.timestamp) - stampMillis(a.timestamp))[0];
}

/** One line's outcome, and what comes next with it, where its result may be in approval. */
export function lineState(
  record: Pick<CallRegisterRecord, "call" | "waiting" | "returned" | "toRecord" | "rework">,
  line: InspectionCallItem,
): { result: ResultWord; next: string } {
  const { call } = record;
  const isOpen = line.status === "Pending" && isCallLive(call.status);
  if (!isOpen || record.toRecord.some((open) => open.id === line.id)) {
    return { result: lineResult(line, call), next: lineNext(line, call, record.rework.get(line.id) ?? 0) };
  }
  const request = approvalOfLine(record, line);
  if (request && record.returned.includes(request)) {
    return { result: { text: "Sent back", tone: "warning" }, next: "Correct the result and send it again" };
  }
  return {
    result: { text: "In approval", tone: "progress" },
    next: request?.currentStepName ? `Approval at ${request.currentStepName}` : "Approval",
  };
}

/** A whole call's outcome in words, its results in approval included. */
export function registerResult(record: CallRegisterRecord): ResultWord | null {
  if (isCallLive(record.status)) {
    if (record.returned.length) return { text: "Result sent back", short: "Sent back", tone: "warning" };
    if (record.isInspected) return { text: "Result in approval", short: "In approval", tone: "progress" };
  }
  return callResult(record.call, record.items);
}

/**
 * `approvals` is null while they are not known; without it every result in approval counts as such.
 * `ledgers` leaves out the rejected quantity that cannot be offered any more.
 */
export function buildCallRegister(
  calls: readonly InspectionCall[],
  items: readonly InspectionCallItem[],
  {
    approvals = null,
    ledgers,
  }: { approvals?: CallApprovals | null; ledgers?: ReadonlyMap<string, InspectionLedger> } = {},
): CallRegisterRecord[] {
  const rework = outstandingRework(calls, items, ledgers);
  const itemsByCall = new Map<string, InspectionCallItem[]>();
  for (const item of items) {
    const list = itemsByCall.get(item.callId);
    if (list) list.push(item);
    else itemsByCall.set(item.callId, [item]);
  }
  const callById = new Map(calls.map((call) => [call.id, call]));

  return buildInspectionRegisterRows(calls, items).map((row) => {
    const call = callById.get(row.callId)! as InspectionCallRecord;
    const own = itemsByCall.get(row.callId) ?? [];
    // Cancelling a call cancels its lines. The register still says what had been offered.
    const live = own.filter((item) => item.status !== "Cancelled");
    const isWhole = call.status === "Cancelled" || !live.length;
    const shown = inLineOrder(isWhole ? own : live);
    const decided = shown.filter(isDecided);
    const undecided = isCallLive(call.status) ? shown.filter((item) => item.status === "Pending") : [];
    const toRecord = undecided.filter((item) => lineStanding(item, approvals) === "register");
    const requests = (approvals?.requests ?? []).filter(
      (request) =>
        isRequestOpen(request) &&
        undecided.some((item) => item.approvalId === request.id && !toRecord.includes(item)),
    );
    const vendorName = cleanText(row.vendorName);
    const poNumbers = [...new Set(shown.map((item) => cleanText(item.poNumber)).filter(Boolean))];
    return {
      ...row,
      callNumber: cleanText(row.callNumber) || "No number",
      callDate: cleanText(row.callDate),
      vendorName,
      poCount: new Set(shown.map((item) => item.poId)).size,
      itemCount: shown.length,
      id: row.callId,
      call,
      items: shown,
      dropped: isWhole ? [] : inLineOrder(own.filter((item) => item.status === "Cancelled")),
      vendorKey: cleanText(call.vendorId) || vendorName.toLowerCase(),
      poIds: [...new Set(shown.map((item) => item.poId))],
      poNumbers,
      itemLabel: itemLabelOf(shown),
      offered: sumByUnit(shown.map((item) => ({ unit: item.unit, qty: item.offeredQty }))),
      accepted: sumByUnit(decided.map((item) => ({ unit: item.unit, qty: toNumber(item.acceptedQty) }))),
      rejected: sumByUnit(decided.map((item) => ({ unit: item.unit, qty: rejectedQtyOf(item) }))),
      toRecord,
      waiting: requests.filter((request) => !isSentBack(request)),
      returned: requests.filter(isSentBack),
      isInspected: undecided.length > 0 && !toRecord.length,
      rework,
      reworkLeft: sumByUnit(
        shown.flatMap((item) => {
          const qty = rework.get(item.id);
          return qty ? [{ unit: item.unit, qty }] : [];
        }),
      ),
      openPunchCount: live.reduce((count, item) => count + openPunchItems(item.punchItems).length, 0),
      searchText: [
        row.callNumber,
        vendorName,
        call.inspectorName,
        call.agency,
        call.remarks,
        call.createdByName,
        ...poNumbers,
        ...own.map((item) => item.itemDescription),
      ]
        .map(cleanText)
        .join(" ")
        .toLowerCase(),
    };
  });
}

export function matchesCallView(
  record: Pick<
    CallRegisterRecord,
    "status" | "callDate" | "isInspected" | "waiting" | "returned" | "reworkLeft" | "openPunchCount"
  >,
  view: CallView,
  today: string,
): boolean {
  switch (view) {
    case "all":
      return true;
    case "Called":
      return isCallLive(record.status) && !record.isInspected;
    case "overdue":
      return callDue(record, today).kind === "overdue";
    case "approval":
      return isCallLive(record.status) && (record.isInspected || record.waiting.length + record.returned.length > 0);
    // Rework is not a status: it is any call with rejected quantity that nobody has offered again,
    // the list procurement chases.
    case "rework":
      return record.status !== "Cancelled" && record.reworkLeft.length > 0;
    case "punch":
      return record.status !== "Cancelled" && record.openPunchCount > 0;
    default:
      return record.status === view;
  }
}

export function callViewCounts(
  records: readonly CallRegisterRecord[],
  today: string,
): Record<CallView, number> {
  const counts = Object.fromEntries(CALL_VIEWS.map((view) => [view.key, 0])) as Record<CallView, number>;
  for (const record of records) {
    for (const view of CALL_VIEWS) if (matchesCallView(record, view.key, today)) counts[view.key] += 1;
  }
  return counts;
}

export const filterCallRegister = (
  records: readonly CallRegisterRecord[],
  view: CallView,
  filters: DocumentFilters,
  today: string,
): CallRegisterRecord[] =>
  records.filter(
    (record) =>
      matchesCallView(record, view, today) && matchesDocumentFilters(record, record.callDate, filters),
  );

export const sortCallRegister = (
  records: readonly CallRegisterRecord[],
  sort: DocumentSort,
): CallRegisterRecord[] =>
  sortDocuments(records, sort, (record) => ({ day: record.callDate, number: record.callNumber }));

/**
 * One row per line, so every quantity stands beside its own unit. `waitingAt` says who has a result
 * that is in approval; the columns for that and for material offered again are there when needed.
 */
export function callRegisterExport(
  records: readonly CallRegisterRecord[],
  today: string,
  waitingAt: (request: InspectionResultApproval) => string = (request) => request.currentStepName,
): { columns: ExcelColumn[]; rows: Array<Record<string, unknown>> } {
  const isStaged = records.some((record) => record.waiting.length + record.returned.length > 0);
  const hasRework = records.some((record) => record.items.some((item) => item.rework));
  const columns: ExcelColumn[] = [
    { header: "Call no.", key: "number", width: 24 },
    { header: "Offered on", key: "date", width: 13, numFmt: EXCEL_DATE },
    { header: "Status", key: "status", width: 20 },
    { header: "Due", key: "due", width: 20 },
    { header: "Inspected on", key: "inspected", width: 13, numFmt: EXCEL_DATE },
    { header: "Vendor", key: "vendor", width: 32 },
    { header: "Inspector", key: "inspector", width: 24 },
    { header: "Agency", key: "agency", width: 24 },
    { header: "Purchase order", key: "po", width: 22 },
    { header: "Item", key: "item", width: 50 },
    { header: "Unit", key: "unit", width: 9 },
    { header: "Offered", key: "offered", width: 12, numFmt: EXCEL_QTY },
    { header: "Accepted", key: "accepted", width: 12, numFmt: EXCEL_QTY },
    { header: "Rejected", key: "rejected", width: 12, numFmt: EXCEL_QTY },
    { header: "Result", key: "result", width: 26 },
    ...(isStaged ? [{ header: "Waiting at", key: "waiting", width: 40 }] : []),
    ...(hasRework ? [{ header: "Offered again", key: "rework", width: 44 }] : []),
    { header: "Punch items", key: "punch", width: 44 },
    { header: "Line remarks", key: "lineRemarks", width: 40 },
    { header: "Call remarks", key: "remarks", width: 40 },
    { header: "Raised by", key: "raisedBy", width: 24 },
  ];
  const rows = records.flatMap((record): Array<Record<string, unknown>> => {
    const { call } = record;
    const shared = {
      number: record.callNumber,
      date: excelDay(record.callDate),
      status: record.isInspected ? "Result in approval" : (CALL_STATUS_TEXT[record.status] ?? record.status),
      due: callDue(record, today).text,
      inspected: excelDay(call.inspectionDate),
      vendor: record.vendorName,
      inspector: cleanText(call.inspectorName),
      agency: cleanText(call.agency),
      remarks: cleanText(call.remarks),
      raisedBy: cleanText(call.createdByName),
    };
    if (!record.items.length) {
      return [{ ...shared, po: "", item: "", unit: "", offered: "", accepted: "", rejected: "", result: "", punch: "", lineRemarks: "" }];
    }
    return [...record.items, ...record.dropped].map((item) => {
      const request = approvalOfLine(record, item);
      return {
        ...shared,
        po: cleanText(item.poNumber),
        item: cleanText(item.itemDescription),
        unit: cleanText(item.unit),
        offered: round3(toNumber(item.offeredQty)),
        // Blank, not zero, while the line has no result.
        accepted: isDecided(item) ? round3(toNumber(item.acceptedQty)) : "",
        rejected: isDecided(item) ? rejectedQtyOf(item) : "",
        result: lineState(record, item).result.text,
        ...(isStaged ? { waiting: request ? waitingAt(request) : "" } : {}),
        ...(hasRework ? { rework: item.rework ? reworkText(item.rework) : "" } : {}),
        punch: (item.punchItems ?? []).map(punchText).join("; "),
        lineRemarks: cleanText(item.remarks),
      };
    });
  });
  return { columns, rows };
}

/* ── Choosing the lines to offer ────────────────────────────────────────────────────────────── */

/** Whether a line can go on a new call and, when it cannot, why. */
export function callLineAvailability(ledger: InspectionLedger): LineAvailability {
  if (canOfferPoLine(ledger)) return { state: "ready", label: "Available", reason: "" };
  if (ledger.awaitingClearance) {
    return {
      state: "waiting",
      label: "Not cleared yet",
      reason: "No manufacturing clearance is approved for this line yet.",
    };
  }
  if (ledger.fullyInspected) {
    return {
      state: "done",
      label: "Fully inspected",
      reason: `All ${qtyWithUnit(ledger.clearedQty, ledger.unit)} cleared so far has already passed inspection.`,
    };
  }
  return {
    state: "held",
    label: "Under inspection",
    reason: `The remaining ${qtyWithUnit(ledger.offeredPendingQty, ledger.unit)} is on calls still awaiting a result.`,
  };
}

/** What is wrong with the quantity typed against a chosen line, or undefined when nothing is. */
export function checkCallLineQty(input: string, ledger: InspectionLedger): string | undefined {
  const typed = checkTypedQty(input);
  if (typed) return typed;
  const verdict = validateOfferQty(parseQtyInput(input)!, ledger);
  if (verdict.ok) return undefined;
  const { reason } = callLineAvailability(ledger);
  return reason || `Only ${qtyWithUnit(ledger.availableQty, ledger.unit)} is left to offer on this line.`;
}

/** What stands in the way of raising a call, in the order the form shows it. */
export function checkCallForm(input: {
  vendorId: string;
  callDate: string;
  lines: ReadonlyArray<{ key: string; qty: string }>;
  ledgers: ReadonlyMap<string, InspectionLedger>;
}): FormProblem[] {
  const problems: FormProblem[] = [];
  if (!input.vendorId) problems.push({ field: "vendor", message: "Choose the vendor." });
  const date = checkDay(input.callDate, "date offered");
  if (date) problems.push({ field: "date", message: date });
  if (!input.lines.length) {
    problems.push({ field: "lines", message: "Tick at least one line to offer." });
  }
  for (const line of input.lines) {
    const ledger = input.ledgers.get(line.key);
    const message = ledger
      ? checkCallLineQty(line.qty, ledger)
      : "This line is no longer on the purchase order. Untick it.";
    if (message) problems.push({ field: `qty-${line.key}`, message });
  }
  return problems;
}

/**
 * The call a save created although it reported a failure.
 *
 * Raising a call saves it first and then updates the project's item statuses. A connection that
 * drops in between reports an error for a call that exists, and raising it again would make a second
 * one. Given the calls read back afterwards, this finds the new one: raised by the same person, for
 * the same vendor and date, with exactly the same lines.
 */
export function findCreatedCall(
  before: ReadonlySet<string>,
  after: { calls: readonly InspectionCall[]; items: readonly InspectionCallItem[] },
  wanted: {
    userId: string;
    vendorId: string;
    callDate: string;
    lines: ReadonlyArray<{ poId: string; poLineId: string; offeredQty: number }>;
  },
): InspectionCall | null {
  const signature = (lines: ReadonlyArray<{ poId: string; poLineId: string; offeredQty: number }>) =>
    lines
      .map((line) => `${line.poId}|${line.poLineId}|${round3(toNumber(line.offeredQty))}`)
      .sort()
      .join("\n");
  const target = signature(wanted.lines);
  return (
    after.calls.find(
      (call) =>
        !before.has(call.id) &&
        call.status !== "Draft" &&
        call.createdBy === wanted.userId &&
        call.vendorId === wanted.vendorId &&
        call.callDate === wanted.callDate &&
        signature(after.items.filter((item) => item.callId === call.id)) === target,
    ) ?? null
  );
}

/* ── Recording a result ─────────────────────────────────────────────────────────────────────── */

export interface PunchDraft {
  punchId: string;
  description: string;
  severity: PunchSeverity;
  targetDate: string;
}

/** What is typed against one line. Quantities stay text, so a blank box is never a zero. */
export interface ResultLineDraft {
  accepted: string;
  rejected: string;
  remarks: string;
  punch: PunchDraft[];
}

export interface ResultDraft {
  inspectionDate: string;
  inspectorName: string;
  lines: Record<string, ResultLineDraft>;
}

type ResultItem = Pick<InspectionCallItem, "id" | "offeredQty" | "unit">;

export const EMPTY_RESULT_LINE: ResultLineDraft = { accepted: "", rejected: "", remarks: "", punch: [] };

export const resultLineOf = (draft: ResultDraft, itemId: string): ResultLineDraft =>
  draft.lines[itemId] ?? EMPTY_RESULT_LINE;

/** Whether anything at all is typed on a line. One left blank stays awaiting its result. */
export const isLineStarted = (line: ResultLineDraft): boolean =>
  Boolean(cleanText(line.accepted) || cleanText(line.rejected) || cleanText(line.remarks) || line.punch.length);

const asTyped = (value: number): string => String(round3(value));

/** The accepted box was typed in: the rest of what was offered is rejected. */
export function withAccepted(line: ResultLineDraft, offeredQty: number, accepted: string): ResultLineDraft {
  const qty = parseQtyInput(accepted);
  const rejected = qty === null || qty < 0 ? "" : asTyped(Math.max(0, offeredQty - qty));
  return { ...line, accepted, rejected };
}

/** The rejected box was typed in: the rest of what was offered is accepted. */
export function withRejected(line: ResultLineDraft, offeredQty: number, rejected: string): ResultLineDraft {
  const qty = parseQtyInput(rejected);
  const accepted = qty === null || qty < 0 ? "" : asTyped(Math.max(0, offeredQty - qty));
  return { ...line, rejected, accepted };
}

export interface ResultBalance {
  /** `open` while nothing usable is typed, `short` when the two leave something over. */
  state: "open" | "ok" | "short" | "over";
  text: string;
}

/** Accepted + rejected against what was offered, in words, as it is typed. */
export function resultBalance(line: ResultLineDraft, item: ResultItem): ResultBalance {
  const offered = round3(toNumber(item.offeredQty));
  const accepted = parseQtyInput(line.accepted);
  const rejected = parseQtyInput(line.rejected);
  if (accepted === null && rejected === null) {
    return { state: "open", text: `${qtyWithUnit(offered, item.unit)} still to account for` };
  }
  const total = round3((accepted ?? 0) + (rejected ?? 0));
  if (total > offered + EPSILON) {
    return {
      state: "over",
      text: `${qtyWithUnit(total - offered, item.unit)} more than the ${formatQuantity(offered)} offered`,
    };
  }
  if (total < offered - EPSILON) {
    return { state: "short", text: `${qtyWithUnit(offered - total, item.unit)} still to account for` };
  }
  return {
    state: "ok",
    text: `${formatQuantity(accepted ?? 0)} accepted + ${formatQuantity(rejected ?? 0)} rejected = ${qtyWithUnit(offered, item.unit)} offered`,
  };
}

/** The id of a new punch item: unique across the calls, since the line's own id is part of it. */
export function nextPunchId(itemId: string, existing: readonly { punchId: string }[]): string {
  const taken = new Set(existing.map((punch) => punch.punchId));
  const base = `punch_${itemId}`;
  if (!taken.has(base)) return base;
  let count = 2;
  while (taken.has(`${base}_${count}`)) count += 1;
  return `${base}_${count}`;
}

export interface ResultCheck {
  /** In the order the form shows them; `field` names the box each belongs to. */
  problems: FormProblem[];
  /** Lines that would be recorded now. */
  recording: string[];
  /** Lines left blank, which stay awaiting their result. */
  later: string[];
}

export function checkResult(
  draft: ResultDraft,
  items: readonly ResultItem[],
  today: string,
): ResultCheck {
  const problems: FormProblem[] = [];
  const recording: string[] = [];
  const later: string[] = [];

  const date = checkDay(draft.inspectionDate, "inspection date");
  if (date) problems.push({ field: "date", message: date });
  else if (draft.inspectionDate > today) {
    problems.push({ field: "date", message: "The inspection date cannot be in the future." });
  }

  for (const item of items) {
    const line = resultLineOf(draft, item.id);
    if (!isLineStarted(line)) {
      later.push(item.id);
      continue;
    }
    recording.push(item.id);
    const offered = round3(toNumber(item.offeredQty));
    const accepted = parseQtyInput(line.accepted);
    const rejected = parseQtyInput(line.rejected);

    if (accepted === null) {
      problems.push({
        field: `accepted-${item.id}`,
        message: cleanText(line.accepted) ? "Enter a number." : "Enter the accepted quantity, or 0 if none.",
      });
    } else if (hasTooManyDecimals(accepted)) {
      problems.push({ field: `accepted-${item.id}`, message: "Use three decimals at most." });
    } else {
      const verdict = validateInspectionResult(offered, accepted);
      if (!verdict.ok) {
        problems.push({
          field: `accepted-${item.id}`,
          message:
            accepted < 0
              ? "The quantity cannot be less than zero."
              : `Not more than the ${qtyWithUnit(offered, item.unit)} offered.`,
        });
      } else if (rejected === null || Math.abs(accepted + rejected - offered) > EPSILON) {
        problems.push({
          field: `rejected-${item.id}`,
          message: `Accepted and rejected must add up to the ${qtyWithUnit(offered, item.unit)} offered.`,
        });
      }
    }

    // Only a usable accepted quantity says how much is rejected.
    const rejectedQty = accepted !== null && accepted >= 0 ? round3(offered - accepted) : 0;
    if (rejectedQty > EPSILON && !cleanText(line.remarks)) {
      problems.push({
        field: `reason-${item.id}`,
        message: `Say why ${qtyWithUnit(rejectedQty, item.unit)} is rejected.`,
      });
    }
    for (const punch of line.punch) {
      if (accepted !== null && accepted <= EPSILON) {
        problems.push({
          field: `punch-${punch.punchId}`,
          message: "Nothing is accepted on this line. Write the defect as the reason and remove this punch item.",
        });
      } else if (!cleanText(punch.description)) {
        problems.push({ field: `punch-${punch.punchId}`, message: "Say what is to be put right, or remove it." });
      }
      const target = cleanText(punch.targetDate) ? checkDay(punch.targetDate, "close-by date") : undefined;
      if (target) problems.push({ field: `target-${punch.punchId}`, message: target });
    }
  }

  if (!recording.length) {
    problems.push({
      field: "lines",
      message: "Fill in at least one line. A line left blank stays awaiting its result.",
    });
  }
  return { problems, recording, later };
}

/** What was sent for approval, back in the boxes it was typed in, to be corrected. */
export function resultDraftOf(request: InspectionResultApproval): ResultDraft {
  return {
    inspectionDate: cleanText(request.inspectionDate),
    inspectorName: cleanText(request.inspectorName),
    lines: Object.fromEntries(
      (request.results ?? []).map((line) => [
        line.itemId,
        {
          accepted: asTyped(toNumber(line.acceptedQty)),
          rejected: asTyped(Math.max(0, toNumber(line.offeredQty) - toNumber(line.acceptedQty))),
          remarks: cleanText(line.remarks),
          punch: (line.punchItems ?? []).map((punch) => ({
            punchId: punch.punchId,
            description: punch.description,
            severity: punch.severity,
            targetDate: punch.targetDate ?? "",
          })),
        },
      ]),
    ),
  };
}

/** The filled-in lines as the service records them. Call it only once `checkResult` is clean. */
export function resultPayload(
  draft: ResultDraft,
  itemIds: readonly string[],
): Array<{ itemId: string; acceptedQty: number; punchItems: PunchItem[]; remarks: string }> {
  return itemIds.map((itemId) => {
    const line = resultLineOf(draft, itemId);
    return {
      itemId,
      acceptedQty: parseQtyInput(line.accepted) ?? 0,
      punchItems: line.punch.map((punch) => ({
        punchId: punch.punchId,
        description: cleanText(punch.description),
        severity: punch.severity,
        closed: false,
        ...(cleanText(punch.targetDate) ? { targetDate: cleanText(punch.targetDate) } : {}),
      })),
      remarks: cleanText(line.remarks),
    };
  });
}

/* ── Keeping a half-filled result ───────────────────────────────────────────────────────────── */

/**
 * Where a half-filled result waits on this device, for one person and one call. The correction of a
 * result that came back is kept apart, under its approval.
 */
export const resultDraftKey = (userId: string, callId: string, requestId = ""): string =>
  `sel-pm-inspection-result/${userId}/${callId}${requestId ? `/${requestId}` : ""}`;

export const serialiseResultDraft = (draft: ResultDraft, savedAt: number): string =>
  JSON.stringify({ version: 1, savedAt, draft });

/**
 * Reads a kept result back, taking nothing in it on trust: it may be from an older version, cut
 * short, or name lines that somebody else has decided since. Null when it holds nothing typed.
 */
export function parseResultDraft(
  stored: string | null | undefined,
  itemIds: readonly string[],
): { draft: ResultDraft; savedAt: number } | null {
  if (!stored) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return null;
  }
  const outer = parsed as { version?: unknown; savedAt?: unknown; draft?: unknown } | null;
  const draft = outer?.draft as { inspectionDate?: unknown; inspectorName?: unknown; lines?: unknown } | null;
  if (!outer || outer.version !== 1 || !draft || typeof draft !== "object") return null;
  const storedLines = (draft.lines ?? {}) as Record<string, Partial<Record<keyof ResultLineDraft, unknown>>>;

  const lines: Record<string, ResultLineDraft> = {};
  for (const itemId of itemIds) {
    const line = storedLines[itemId];
    if (!line || typeof line !== "object") continue;
    const punch: PunchDraft[] = (Array.isArray(line.punch) ? line.punch : [])
      .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
      .map((entry) => ({
        punchId: cleanText(entry.punchId),
        description: String(entry.description ?? ""),
        severity: PUNCH_SEVERITIES.find((severity) => severity === entry.severity) ?? "Minor",
        targetDate: cleanText(entry.targetDate),
      }))
      .filter((entry) => entry.punchId);
    const kept: ResultLineDraft = {
      accepted: String(line.accepted ?? ""),
      rejected: String(line.rejected ?? ""),
      remarks: String(line.remarks ?? ""),
      punch,
    };
    if (isLineStarted(kept)) lines[itemId] = kept;
  }
  if (!Object.keys(lines).length) return null;
  return {
    draft: {
      inspectionDate: cleanText(draft.inspectionDate),
      inspectorName: String(draft.inspectorName ?? ""),
      lines,
    },
    savedAt: typeof outer.savedAt === "number" ? outer.savedAt : 0,
  };
}

/* ── The dashboard ──────────────────────────────────────────────────────────────────────────── */

export interface CallDashboard {
  counts: Record<CallView, number>;
  vendors: number;
  partlyInspected: number;
  dueToday: number;
  openPunchItems: number;
  /** Open past the day they were to be closed by. */
  latePunchItems: number;
  /** Lines with an open Critical or Major punch item, which has to be closed before MDCC. */
  heldLines: number;
  /** Lines with a result. */
  lines: { inspected: number; accepted: number; partly: number; rejected: number };
  units: UnitProgress[];
  thisMonth: { raised: number; offered: UnitQty[]; inspected: number; accepted: UnitQty[] };
  /** `count` is calls raised, `value` the lines inspected. */
  months: TrendMonth[];
}

export function readCallDashboard(
  records: readonly CallRegisterRecord[],
  ledgers: readonly InspectionLedger[],
  today: string,
): CallDashboard {
  const month = today.slice(0, 7);
  // A draft offers nothing yet, and a cancelled call has released what it offered.
  const raised = records.filter((record) => record.status !== "Draft" && record.status !== "Cancelled");
  const raisedNow = raised.filter((record) => record.callDate.startsWith(month));
  const inspectedOn = (record: CallRegisterRecord) => cleanText(record.call.inspectionDate);
  const inspectedNow = raised.filter((record) => inspectedOn(record).startsWith(month));
  const inspectedLines = raised.flatMap((record) => record.items.filter(isDecided));
  const openPunch = raised.flatMap((record) => record.items.flatMap((item) => openPunchItems(item.punchItems)));

  const months = lastSixMonths(today);
  const monthByKey = new Map(months.map((entry) => [entry.key, entry]));
  for (const record of raised) {
    const raisedIn = monthByKey.get(record.callDate.slice(0, 7));
    if (raisedIn) raisedIn.count += 1;
    const inspectedIn = monthByKey.get(inspectedOn(record).slice(0, 7));
    if (inspectedIn) inspectedIn.value += record.items.filter(isDecided).length;
  }

  const failed = inspectedLines.filter((item) => item.status === "Failed").length;
  const partly = inspectedLines.filter(
    (item) => item.status !== "Failed" && rejectedQtyOf(item) > EPSILON,
  ).length;

  return {
    counts: callViewCounts(records, today),
    vendors: new Set(records.map((record) => record.vendorKey).filter(Boolean)).size,
    partlyInspected: raised.filter((record) => record.status === "Partially Inspected").length,
    dueToday: raised.filter((record) => callDue(record, today).kind === "today").length,
    openPunchItems: openPunch.length,
    latePunchItems: openPunch.filter((punch) => {
      const days = daysBetweenIso(punch.targetDate, today);
      return days !== null && days > 0;
    }).length,
    heldLines: raised.reduce((count, record) => count + record.blockingPunchCount, 0),
    lines: {
      inspected: inspectedLines.length,
      accepted: inspectedLines.length - failed - partly,
      partly,
      rejected: failed,
    },
    units: progressByUnit(
      ledgers.map((ledger) => ({
        unit: ledger.unit,
        total: ledger.clearedQty,
        done: ledger.acceptedQty,
        waiting: ledger.offeredPendingQty,
        left: ledger.availableQty,
        rejected: ledger.rejectedQty,
      })),
    ),
    thisMonth: {
      raised: raisedNow.length,
      offered: sumByUnit(raisedNow.flatMap((record) => record.offered)),
      inspected: inspectedNow.length,
      accepted: sumByUnit(inspectedNow.flatMap((record) => record.accepted)),
    },
    months,
  };
}
