/**
 * What the document screens of MDCC, Dispatch Instructions, GRN and MVAC work out about the
 * documents they show: totals by unit, filters and sorting, why a line cannot be chosen, what is
 * wrong with a typed quantity or a decision, which dispatches are still to be received, and the
 * sheets of the Excel file.
 *
 * The balances are the ledger's (`project-management-supply-ledger.ts`). Every verdict on a quantity
 * here is the ledger's own; this file only says it in plainer words.
 *
 * Pure (no Firebase, no React), so it runs under `node --test`.
 */

import { formatIsoDate } from "./iso-date.ts";
import { toNumber } from "./quantity-format.ts";
import {
  parseQtyInput,
  plural,
  qtyWithUnit,
  type LineAvailability,
  type StatusTone,
} from "./project-management-mc-register.ts";
import {
  buildSupplyRegisterRows,
  settleSupplyDocs,
  supplyPoLineKey,
  supplyRejectedQtyOf,
  supplyStage,
  supplyUpstreamSource,
  validatePresentedQty,
  validateSupplyDecision,
  type SupplyDoc,
  type SupplyDocItem,
  type SupplyLedger,
  type SupplyLedgerStage,
  type SupplyPoLine,
  type SupplyRegisterRow,
  type UpstreamSource,
} from "./project-management-supply-ledger.ts";
import {
  heldByPointsText,
  type OpenInspectionPoints,
  type OpenPointsByLine,
} from "./project-management-supply-points.ts";
import type { PmCheckLevel } from "./project-management-checks.ts";
import type { ExcelColumn } from "./report-excel.ts";
import type { PunchItem } from "./supply-gates.ts";

const EPSILON = 0.0005;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const text = (value: unknown): string => String(value ?? "").trim();

/* ── What each stage's documents carry besides their lines ──────────────────────────────────── */

export interface SupplyMetaField {
  key: string;
  label: string;
  type: "text" | "date";
  placeholder?: string;
  /** Long enough to want the whole width of the form. */
  wide?: boolean;
}

/** The party a document names: who clears it, carries it, receives it or accepts it. */
export const SUPPLY_COUNTERPARTY_LABEL: Record<SupplyLedgerStage, string> = {
  mdcc: "Client representative",
  di: "Transporter",
  grn: "Received by",
  mvac: "Client representative",
};

/** The extra fields of each stage's form, kept in the document's `meta` bag. */
export const SUPPLY_META_FIELDS: Record<SupplyLedgerStage, readonly SupplyMetaField[]> = {
  mdcc: [{ key: "validUntil", label: "Valid until", type: "date" }],
  di: [
    { key: "consignee", label: "Consignee", type: "text" },
    { key: "dispatchBy", label: "Dispatch by", type: "date" },
    { key: "vehicleNo", label: "Vehicle / LR no.", type: "text" },
    { key: "siteContact", label: "Site contact", type: "text", placeholder: "Name and phone" },
    { key: "deliveryAddress", label: "Delivery address", type: "text", wide: true },
  ],
  grn: [
    { key: "storeLocation", label: "Store / location", type: "text" },
    { key: "challanNo", label: "Challan / invoice no.", type: "text" },
    { key: "vehicleNo", label: "Vehicle / LR no.", type: "text" },
  ],
  mvac: [],
};

/** Where a GRN keeps the dispatch instruction it was filled from. */
export const GRN_DISPATCH_ID = "dispatchId";
export const GRN_DISPATCH_NUMBER = "dispatchNumber";

export const supplyMetaValue = (doc: Pick<SupplyDoc, "meta"> | null | undefined, key: string): string =>
  text(doc?.meta?.[key]);

export interface SupplyFact {
  label: string;
  value: string;
}

/** The facts typed when a document was raised, in form order; blanks are left out. */
export function supplyDocFacts(
  stage: SupplyLedgerStage,
  doc: Pick<SupplyDoc, "meta" | "counterparty">,
): SupplyFact[] {
  const facts: SupplyFact[] = [];
  const add = (label: string, value: string) => {
    if (value) facts.push({ label, value });
  };
  if (stage === "grn") add("Dispatch instruction", supplyMetaValue(doc, GRN_DISPATCH_NUMBER));
  add(SUPPLY_COUNTERPARTY_LABEL[stage], text(doc.counterparty));
  for (const field of SUPPLY_META_FIELDS[stage]) {
    const value = supplyMetaValue(doc, field.key);
    add(field.label, value && field.type === "date" ? formatIsoDate(value) : value);
  }
  return facts;
}

/** The calendar day of a stored moment, whether it is a database timestamp, a date or an ISO time. */
function dayOf(at: unknown): string {
  const timestamp = at as { toDate?: () => Date } | null | undefined;
  const date =
    typeof timestamp?.toDate === "function" ? timestamp.toDate() : new Date((at as Date | string) ?? "");
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

/** "24 Dec 2026, A. Rao: ordered twice", with whatever of the three is known. */
const madeBy = (at: unknown, by: unknown, why: unknown): string => {
  const who = [dayOf(at), text(by)].filter(Boolean).join(", ");
  return [who, text(why)].filter(Boolean).join(": ") || "Not recorded";
};

/** What became of a document after it was raised, besides its outcome. Older ones never kept it. */
export function supplyDocEvents(doc: SupplyDoc): SupplyFact[] {
  const facts: SupplyFact[] = [];
  if (doc.cancelledAt || text(doc.cancelRemarks)) {
    facts.push({
      label: doc.status === "Cancelled" ? "Cancelled" : "Cancelled in part",
      value: madeBy(doc.cancelledAt, doc.cancelledByName, doc.cancelRemarks),
    });
  }
  if (doc.reopenedAt || text(doc.reopenReason)) {
    facts.push({
      label: "Outcome taken back",
      value: madeBy(doc.reopenedAt, doc.reopenedByName, doc.reopenReason),
    });
  }
  if (doc.validityChanges?.length) {
    facts.push({
      label: "Valid-until date changed",
      value: doc.validityChanges
        .map(
          ({ from, to, at, byName, remark }) =>
            `${from ? `${formatIsoDate(from)} to ` : "To "}${formatIsoDate(to)}. ${madeBy(at, byName, remark)}`,
        )
        .join("\n"),
    });
  }
  return facts;
}

/**
 * What is wrong with the extra dates typed on a form, by field key. A date before the document's own
 * is a slip of the year or the month; older drafts may hold free text here, which is left alone.
 */
export function checkSupplyMeta(
  stage: SupplyLedgerStage,
  meta: Readonly<Record<string, string>>,
  docDate: string,
): Record<string, string> {
  const problems: Record<string, string> = {};
  if (!DAY.test(docDate)) return problems;
  for (const field of SUPPLY_META_FIELDS[stage]) {
    const value = text(meta[field.key]);
    if (field.type === "date" && DAY.test(value) && value < docDate) {
      problems[field.key] = `${field.label} cannot be before the ${supplyStage(stage).label} date, ${formatIsoDate(docDate)}.`;
    }
  }
  return problems;
}

/** A file kept with a document: the vendor's challan, the signed certificate, a photo of damage. */
export interface SupplyAttachment {
  name: string;
  url: string;
  storagePath: string;
  size: number;
  type: string;
  /** An ISO instant. */
  uploadedAt: string;
  uploadedBy: string;
  uploadedByName: string;
}

/** The files on a document; documents raised before files could be added have none. */
export function supplyAttachments(doc: object | null | undefined): SupplyAttachment[] {
  const stored = (doc as { attachments?: unknown } | null | undefined)?.attachments;
  if (!Array.isArray(stored)) return [];
  return stored.filter(
    (entry): entry is SupplyAttachment =>
      Boolean(entry) && typeof entry.url === "string" && entry.url !== "" && typeof entry.name === "string",
  );
}

const inOrder = (a: unknown, b: unknown): number =>
  text(a).localeCompare(text(b), "en", { sensitivity: "base", numeric: true });

/** A document's lines the way every list, print and sheet shows them: by order, then by item. */
export const sortSupplyItems = (items: readonly SupplyDocItem[]): SupplyDocItem[] =>
  [...items].sort(
    (a, b) => inOrder(a.poNumber, b.poNumber) || inOrder(a.itemDescription, b.itemDescription),
  );

/* ── Quantities ─────────────────────────────────────────────────────────────────────────────── */

/** One unit's share of a document or a register. Different units are never added together. */
export interface SupplyUnitTotal {
  unit: string;
  presentedQty: number;
  acceptedQty: number;
  notAcceptedQty: number;
  shortQty: number;
  damagedQty: number;
}

export type SupplyTotalField = Exclude<keyof SupplyUnitTotal, "unit">;

const TOTAL_FIELDS: readonly SupplyTotalField[] = [
  "presentedQty",
  "acceptedQty",
  "notAcceptedQty",
  "shortQty",
  "damagedQty",
];

/** A quantity put forward or still to be, with nothing decided about it, to add up by unit. */
export const undecidedTotal = (unit: unknown, presentedQty: number): SupplyUnitTotal => ({
  unit: text(unit),
  presentedQty: round3(presentedQty),
  acceptedQty: 0,
  notAcceptedQty: 0,
  shortQty: 0,
  damagedQty: 0,
});

export function addUnitTotals(lists: Iterable<readonly SupplyUnitTotal[]>): SupplyUnitTotal[] {
  const byUnit = new Map<string, SupplyUnitTotal>();
  for (const list of lists) {
    for (const entry of list) {
      const key = entry.unit.toLowerCase();
      const total = byUnit.get(key);
      if (!total) byUnit.set(key, { ...entry });
      else for (const field of TOTAL_FIELDS) total[field] = round3(total[field] + entry[field]);
    }
  }
  return [...byUnit.values()];
}

export function supplyUnitTotals(items: readonly SupplyDocItem[]): SupplyUnitTotal[] {
  return addUnitTotals(
    items
      .filter((item) => item.status !== "Cancelled")
      .map((item) => [
        {
          unit: text(item.unit),
          presentedQty: round3(toNumber(item.presentedQty)),
          acceptedQty: round3(toNumber(item.acceptedQty)),
          notAcceptedQty: supplyRejectedQtyOf(item),
          shortQty: round3(toNumber(item.shortQty)),
          damagedQty: round3(toNumber(item.damagedQty)),
        },
      ]),
  );
}

/** "1,250 MT + 40 Nos"; "—" when there is none. `max` keeps a long list of units short. */
export function supplyTotalText(
  totals: readonly SupplyUnitTotal[],
  field: SupplyTotalField,
  max = Number.POSITIVE_INFINITY,
): string {
  const parts = totals
    .filter((total) => total[field] > 0)
    .map((total) => qtyWithUnit(total[field], total.unit));
  if (!parts.length) return "—";
  if (parts.length <= max) return parts.join(" + ");
  return `${parts.slice(0, max).join(" + ")} + ${plural(parts.length - max, "more unit")}`;
}

/** How much of what was presented was not accepted, and why, for one GRN line. */
export interface SupplyShortfall {
  notAcceptedQty: number;
  shortQty: number;
  damagedQty: number;
  /** Not accepted for any other reason: the wrong item, a failed check, no papers. */
  rejectedQty: number;
}

export function supplyShortfall(item: SupplyDocItem): SupplyShortfall {
  const notAcceptedQty = supplyRejectedQtyOf(item);
  const shortQty = round3(toNumber(item.shortQty));
  const damagedQty = round3(toNumber(item.damagedQty));
  return {
    notAcceptedQty,
    shortQty,
    damagedQty,
    rejectedQty: Math.max(0, round3(notAcceptedQty - shortQty - damagedQty)),
  };
}

/* ── The lines of a new document ────────────────────────────────────────────────────────────── */

/** What the quantity handed down by the stage above is called on each stage's form. */
export const SUPPLY_UPSTREAM_HEADING: Record<SupplyLedgerStage, string> = {
  mdcc: "Passed inspection",
  di: "Cleared to dispatch",
  grn: "Dispatched",
  mvac: "Accepted at GRN",
};

const NOT_HANDED_DOWN: Record<UpstreamSource, { label: string; reason: string }> = {
  mc: {
    label: "Not cleared yet",
    reason: "No manufacturing clearance is approved for this line yet.",
  },
  inspection: {
    label: "Not inspected yet",
    reason: "Nothing on this line has passed inspection yet.",
  },
  mdcc: { label: "No MDCC yet", reason: "The client has not cleared any of this line yet." },
  di: { label: "Not dispatched yet", reason: "Nothing on this line has been dispatched yet." },
  grn: { label: "Not received yet", reason: "Nothing on this line has been accepted on a GRN yet." },
};

/** A line the client is never asked about: it skips inspection, and nothing on it was inspected. */
export const needsNoClearance = (stage: SupplyLedgerStage, ledger: SupplyLedger): boolean =>
  stage === "mdcc" && ledger.directPath === true && ledger.awaitingUpstream;

/** Whether a line can go on a new document and, when it cannot, why. */
export function supplyLineAvailability(
  stage: SupplyLedgerStage,
  ledger: SupplyLedger,
  options: { directPath?: boolean } = {},
): LineAvailability {
  const definition = supplyStage(stage);
  if (needsNoClearance(stage, ledger)) {
    return {
      state: "waiting",
      label: "No MDCC needed",
      reason: "This item needs no inspection, so it goes straight on a dispatch instruction.",
    };
  }
  if (ledger.awaitingUpstream) {
    const directPath = options.directPath ?? ledger.directPath;
    return { state: "waiting", ...NOT_HANDED_DOWN[supplyUpstreamSource(stage, { directPath })] };
  }
  if (ledger.complete) {
    return {
      state: "done",
      label: `All ${definition.acceptedLabel.toLowerCase()}`,
      reason: `All ${qtyWithUnit(ledger.upstreamQty, ledger.unit)} so far is already ${definition.acceptedLabel.toLowerCase()}.`,
    };
  }
  if (ledger.availableQty <= EPSILON) {
    return {
      state: "held",
      label: "Awaiting decision",
      reason: `The remaining ${qtyWithUnit(ledger.inFlightQty, ledger.unit)} is on documents still awaiting a decision.`,
    };
  }
  return { state: "ready", label: "Available", reason: "" };
}

/** A purchase order line as the form's line picker offers it, and what a save needs beside it. */
export interface SupplyLineChoice {
  /** The PO line key, under the name the responsive list keys its rows by. */
  id: string;
  poId: string;
  poNumber: string;
  description: string;
  unit: string;
  availability: LineAvailability;
  /** How far along the line is: "45% dispatched". */
  status: { text: string; tone: StatusTone };
  figures: { upstream: number; accepted: number; held: number; points: number };
  availableQty: number;
  draftQty: number;
  ledger: SupplyLedger;
  boqItemId?: string;
  vendorKey: string;
  vendorId: string;
  vendorName: string;
  directPath: boolean;
  /** Critical and major inspection points still open on it, when the check for them is on. */
  openPoints?: OpenInspectionPoints;
}

const NO_VENDOR = "no-vendor";

/** Orders are grouped by vendor id, else by the name on the order; an order may have neither. */
export const supplyVendorKey = (vendorId: unknown, vendorName: unknown): string =>
  text(vendorId) || text(vendorName).toLowerCase() || NO_VENDOR;

const LINE_TONE: Record<LineAvailability["state"], StatusTone> = {
  ready: "neutral",
  waiting: "neutral",
  held: "warning",
  done: "success",
};

function supplyLineStatus(
  stage: SupplyLedgerStage,
  ledger: SupplyLedger,
  availability: LineAvailability,
): SupplyLineChoice["status"] {
  if (availability.state !== "ready") {
    return { text: availability.label, tone: LINE_TONE[availability.state] };
  }
  const accepted = supplyStage(stage).acceptedLabel.toLowerCase();
  // Rounding must not call a line that still has something left "100% dispatched".
  const percent = Math.min(99, ledger.acceptedPct);
  return percent > 0
    ? { text: `${percent}% ${accepted}`, tone: "progress" }
    : { text: `Not ${accepted} yet`, tone: LINE_TONE.ready };
}

/** `points` is the check for open inspection points, given for an MDCC only. */
export function supplyLineChoices(
  stage: SupplyLedgerStage,
  state: { poLines: readonly SupplyPoLine[]; ledgers: ReadonlyMap<string, SupplyLedger> },
  vendorByPoId: ReadonlyMap<string, { vendorId: string; vendorName: string }>,
  points?: { level: PmCheckLevel; byLine: OpenPointsByLine },
): SupplyLineChoice[] {
  return state.poLines.flatMap((line): SupplyLineChoice[] => {
    const id = supplyPoLineKey(line.poId, line.poLineId);
    const ledger = state.ledgers.get(id);
    if (!ledger) return [];
    const vendor = vendorByPoId.get(line.poId);
    const directPath = Boolean(line.directPath);
    const openPoints = points && points.level !== "off" ? points.byLine.get(id) : undefined;
    const free = supplyLineAvailability(stage, ledger, { directPath });
    const availability: LineAvailability =
      openPoints && points?.level === "stop" && free.state === "ready"
        ? { state: "held", label: "Open points", reason: heldByPointsText(openPoints) }
        : free;
    return [
      {
        id,
        poId: ledger.poId,
        poNumber: ledger.poNumber,
        description: ledger.itemDescription,
        unit: ledger.unit,
        availability,
        status:
          openPoints && free.state === "ready"
            ? { text: "Open points", tone: "warning" }
            : supplyLineStatus(stage, ledger, availability),
        figures: {
          upstream: ledger.upstreamQty,
          accepted: ledger.acceptedQty,
          held: ledger.inFlightQty,
          points: openPoints ? openPoints.critical + openPoints.major : 0,
        },
        availableQty: ledger.availableQty,
        draftQty: ledger.draftQty,
        ledger,
        boqItemId: line.boqItemId,
        vendorKey: supplyVendorKey(vendor?.vendorId, vendor?.vendorName),
        vendorId: text(vendor?.vendorId),
        vendorName: text(vendor?.vendorName),
        directPath,
        openPoints,
      },
    ];
  });
}

export interface SupplyVendorChoice {
  value: string;
  label: string;
  vendorId: string;
  vendorName: string;
  /** Lines that can go on a new document now. */
  readyLines: number;
}

/** The vendors on the orders: those with something to raise first, the rest after them. */
export function supplyVendorChoices(choices: readonly SupplyLineChoice[]): SupplyVendorChoice[] {
  const byKey = new Map<string, SupplyVendorChoice>();
  for (const choice of choices) {
    let vendor = byKey.get(choice.vendorKey);
    if (!vendor) {
      vendor = {
        value: choice.vendorKey,
        label: choice.vendorName || "Vendor not recorded on the order",
        vendorId: choice.vendorId,
        vendorName: choice.vendorName,
        readyLines: 0,
      };
      byKey.set(choice.vendorKey, vendor);
    }
    if (choice.availability.state === "ready") vendor.readyLines += 1;
  }
  return [...byKey.values()].sort(
    (a, b) => Number(b.readyLines > 0) - Number(a.readyLines > 0) || byLabel(a, b),
  );
}

const OVER_BALANCE: Record<SupplyLedgerStage, string> = {
  mdcc: "is left to submit on this line",
  di: "is left to dispatch on this line",
  grn: "is still to be received on this line",
  mvac: "is left to submit on this line",
};

/**
 * What is wrong with the quantity typed against a line, or undefined when nothing is. `undefined`
 * input means the line is not on the document; a ticked line left blank is a mistake, not a skip.
 */
export function checkSupplyLineQty(
  stage: SupplyLedgerStage,
  input: string | undefined,
  ledger: SupplyLedger,
  options: { directPath?: boolean } = {},
): string | undefined {
  if (input === undefined) return undefined;
  const qty = parseQtyInput(input);
  if (qty === null) {
    return text(input) ? "Enter a number." : "Enter the quantity, or untick this line.";
  }
  const verdict = validatePresentedQty(stage, qty, ledger, options);
  if (verdict.ok) return undefined;
  if (qty <= 0) return "The quantity must be more than zero.";

  const availability = supplyLineAvailability(stage, ledger, options);
  if (availability.reason) return availability.reason;
  const left = `Only ${qtyWithUnit(ledger.availableQty, ledger.unit)} ${OVER_BALANCE[stage]}.`;
  if (stage !== "grn") return left;
  const excess = qtyWithUnit(qty - ledger.availableQty, ledger.unit);
  return `${left} If ${excess} more than was dispatched has arrived, receive what was dispatched and write the excess in the remarks.`;
}

/* ── Recording what was accepted ────────────────────────────────────────────────────────────── */

export interface SupplyDecisionInput {
  acceptedQty: string;
  shortQty: string;
  damagedQty: string;
}

export interface SupplyDecisionCheck {
  accepted?: string;
  short?: string;
  damaged?: string;
}

/**
 * What is wrong with the outcome typed for one line, field by field. An empty accepted quantity is a
 * question still open, not a rejection of the whole line; short and damaged explain what was not
 * accepted, so together they cannot be more than that.
 */
export function checkSupplyDecision(
  stage: SupplyLedgerStage,
  item: Pick<SupplyDocItem, "presentedQty" | "unit">,
  input: SupplyDecisionInput,
): SupplyDecisionCheck {
  const definition = supplyStage(stage);
  const presented = round3(toNumber(item.presentedQty));
  const accepted = parseQtyInput(input.acceptedQty);
  const check: SupplyDecisionCheck = {};

  if (accepted === null) {
    check.accepted = text(input.acceptedQty)
      ? "Enter a number."
      : `Enter the ${definition.acceptedLabel.toLowerCase()} quantity, or 0 if none.`;
  } else if (accepted < 0) {
    check.accepted = "The quantity cannot be less than zero.";
  } else if (accepted > presented + EPSILON) {
    check.accepted = `Not more than the ${qtyWithUnit(presented, item.unit)} ${definition.presentedLabel.toLowerCase()}.`;
  } else {
    const verdict = validateSupplyDecision(stage, presented, accepted);
    if (!verdict.ok) check.accepted = verdict.message;
  }
  if (stage !== "grn") return check;

  const split: Record<"short" | "damaged", number> = { short: 0, damaged: 0 };
  for (const [key, typed] of [
    ["short", input.shortQty],
    ["damaged", input.damagedQty],
  ] as const) {
    if (!text(typed)) continue;
    const qty = parseQtyInput(typed);
    if (qty === null) check[key] = "Enter a number.";
    else if (qty < 0) check[key] = "The quantity cannot be less than zero.";
    else split[key] = qty;
  }
  if (!check.accepted && !check.short && !check.damaged) {
    const notAccepted = round3(presented - (accepted ?? 0));
    if (split.short + split.damaged > notAccepted + EPSILON) {
      const message =
        notAccepted > 0
          ? `Short and damaged together are more than the ${qtyWithUnit(notAccepted, item.unit)} not accepted.`
          : "Everything is accepted, so nothing can be short or damaged. Lower the accepted quantity first.";
      check[split.damaged > 0 ? "damaged" : "short"] = message;
    }
  }
  return check;
}

export const hasDecisionProblem = (check: SupplyDecisionCheck): boolean =>
  Boolean(check.accepted || check.short || check.damaged);

/* ── The register ───────────────────────────────────────────────────────────────────────────── */

export const SUPPLY_REGISTER_VIEWS = [
  { key: "all", label: "All documents" },
  { key: "Draft", label: "Drafts" },
  { key: "Open", label: "Awaiting decision" },
  { key: "Completed", label: "Completed" },
  { key: "rejected", label: "Rejected quantity" },
  { key: "observations", label: "Open observations" },
  { key: "Cancelled", label: "Cancelled" },
] as const;
export type SupplyRegisterView = (typeof SUPPLY_REGISTER_VIEWS)[number]["key"];

/** The view an address names; anything it does not know is the whole register, never a blank one. */
export const parseSupplyView = (value: string | null | undefined): SupplyRegisterView =>
  SUPPLY_REGISTER_VIEWS.find((view) => view.key === value)?.key ?? "all";

export const SUPPLY_REGISTER_SORTS = [
  { key: "newest", label: "Newest first" },
  { key: "oldest", label: "Oldest first" },
  { key: "vendor", label: "Vendor, A to Z" },
] as const;
export type SupplyRegisterSort = (typeof SUPPLY_REGISTER_SORTS)[number]["key"];

/** One document as the register lists it: the ledger's own row, and what a person looks it up by. */
export interface SupplyRegisterRecord extends SupplyRegisterRow {
  /** The document id again, under the name the responsive list keys its rows by. */
  id: string;
  doc: SupplyDoc;
  items: SupplyDocItem[];
  vendorKey: string;
  poIds: string[];
  poNumbers: string[];
  /** "Tower Structure", or "Tower Structure and 3 more". */
  itemLabel: string;
  totals: SupplyUnitTotal[];
  /** Observations not closed yet, of any severity. */
  openObservationCount: number;
  searchText: string;
}

export const isAwaitingDecision = (status: string | undefined): boolean =>
  status === "Open" || status === "Partially Completed";

export function buildSupplyRegister(
  storedDocs: readonly SupplyDoc[],
  items: readonly SupplyDocItem[],
): SupplyRegisterRecord[] {
  const docs = settleSupplyDocs(storedDocs, items);
  const itemsByDoc = new Map<string, SupplyDocItem[]>();
  for (const item of items) {
    const list = itemsByDoc.get(item.docId);
    if (list) list.push(item);
    else itemsByDoc.set(item.docId, [item]);
  }
  const docById = new Map(docs.map((doc) => [doc.id, doc]));

  return buildSupplyRegisterRows(docs, items).map((row) => {
    const doc = docById.get(row.docId)!;
    const own = sortSupplyItems(itemsByDoc.get(row.docId) ?? []);
    const poNumberById = new Map(own.map((item) => [item.poId, text(item.poNumber)]));
    const vendorName = text(row.vendorName);
    const descriptions = own.map((item) => text(item.itemDescription)).filter(Boolean);
    const first = descriptions[0] ?? "";
    return {
      ...row,
      // Older documents may lack either; a missing one must not stop the register from sorting.
      docNumber: text(row.docNumber) || "No number",
      docDate: text(row.docDate),
      vendorName,
      id: row.docId,
      doc,
      items: own,
      vendorKey: text(doc.vendorId) || vendorName.toLowerCase(),
      poIds: [...poNumberById.keys()],
      poNumbers: [...new Set(poNumberById.values())].filter(Boolean),
      itemLabel:
        descriptions.length > 1 ? `${first} and ${descriptions.length - 1} more` : first,
      totals: supplyUnitTotals(own),
      openObservationCount: own
        .filter((item) => item.status !== "Cancelled")
        .flatMap((item) => item.observations ?? [])
        .filter((entry) => !entry.closed).length,
      searchText: [
        row.docNumber,
        vendorName,
        row.counterparty,
        ...poNumberById.values(),
        ...descriptions,
        ...Object.values(doc.meta ?? {}),
        doc.remarks,
      ]
        .map(text)
        .join(" ")
        .toLowerCase(),
    };
  });
}

export const matchesSupplyView = (
  record: Pick<SupplyRegisterRecord, "status" | "rejectedQty" | "openObservationCount">,
  view: SupplyRegisterView,
): boolean => {
  if (view === "all") return true;
  if (view === "rejected") return record.rejectedQty > 0;
  if (view === "observations") return record.openObservationCount > 0;
  if (view === "Open") return isAwaitingDecision(record.status);
  return record.status === view;
};

export interface SupplyRegisterFilters {
  view: SupplyRegisterView;
  search: string;
  /** A `vendorKey`; empty for every vendor. */
  vendor: string;
  /** A purchase order id; empty for every order. */
  po: string;
  /** Document dates, `YYYY-MM-DD`; either end may be left open. */
  from: string;
  to: string;
}

/** What the register's filter bar asks for; the view beside it is a part of the address itself. */
export interface SupplyRegisterAsked {
  filters: Omit<SupplyRegisterFilters, "view">;
  sort: SupplyRegisterSort;
}

export const NO_REGISTER_FILTERS: SupplyRegisterAsked["filters"] = {
  search: "",
  vendor: "",
  po: "",
  from: "",
  to: "",
};

type AddressQuery = { get(name: string): string | null };

/** What the address calls a filter. */
const paramOf = (filter: string): string => (filter === "search" ? "q" : filter);

/** The filters an address asks for, out of those a list has: `none` names them. */
export function filtersFromQuery<Filters extends Record<keyof Filters, string>>(
  query: AddressQuery,
  none: Filters,
): Filters {
  const read = (filter: string): string => {
    const value = text(query.get(paramOf(filter)));
    return (filter === "from" || filter === "to") && !DAY.test(value) ? "" : value;
  };
  return Object.fromEntries(Object.keys(none).map((filter) => [filter, read(filter)])) as Filters;
}

/** A query with these filters in it. An empty one leaves it, and what else is in it stays. */
export function queryWithFilters(query: string, filters: Record<string, string>): string {
  const params = new URLSearchParams(query);
  for (const [filter, value] of Object.entries(filters)) {
    if (text(value)) params.set(paramOf(filter), text(value));
    else params.delete(paramOf(filter));
  }
  return params.toString();
}

export const supplyRegisterAsked = (query: AddressQuery): SupplyRegisterAsked => ({
  filters: filtersFromQuery(query, NO_REGISTER_FILTERS),
  sort: SUPPLY_REGISTER_SORTS.find((entry) => entry.key === query.get("sort"))?.key ?? "newest",
});

export const supplyRegisterQuery = (query: string, { filters, sort }: SupplyRegisterAsked): string =>
  queryWithFilters(query, { ...filters, sort: sort === "newest" ? "" : sort });

export function filterSupplyRegister(
  records: readonly SupplyRegisterRecord[],
  filters: SupplyRegisterFilters,
): SupplyRegisterRecord[] {
  const words = filters.search.toLowerCase().split(/\s+/).filter(Boolean);
  // The two dates are the ends of a range, whichever was picked first.
  const [from, to] =
    filters.from && filters.to && filters.from > filters.to
      ? [filters.to, filters.from]
      : [filters.from, filters.to];
  return records.filter(
    (record) =>
      matchesSupplyView(record, filters.view) &&
      (!filters.vendor || record.vendorKey === filters.vendor) &&
      (!filters.po || record.poIds.includes(filters.po)) &&
      (!from || (record.docDate !== "" && record.docDate >= from)) &&
      (!to || (record.docDate !== "" && record.docDate <= to)) &&
      words.every((word) => record.searchText.includes(word)),
  );
}

export function sortSupplyRegister(
  records: readonly SupplyRegisterRecord[],
  sort: SupplyRegisterSort,
): SupplyRegisterRecord[] {
  const newest = (a: SupplyRegisterRecord, b: SupplyRegisterRecord) =>
    b.docDate.localeCompare(a.docDate) || b.docNumber.localeCompare(a.docNumber);
  return [...records].sort((a, b) => {
    if (sort === "oldest") return newest(b, a);
    // A document with no vendor on it goes last, not first.
    if (sort === "vendor") {
      return (
        Number(!a.vendorName) - Number(!b.vendorName) ||
        a.vendorName.localeCompare(b.vendorName, "en", { sensitivity: "base" }) ||
        newest(a, b)
      );
    }
    return newest(a, b);
  });
}

export interface SupplyOption {
  value: string;
  label: string;
}

const byLabel = (a: SupplyOption, b: SupplyOption) => inOrder(a.label, b.label);

/** The vendors and purchase orders the register's documents name, for its filters. */
export function supplyRegisterOptions(records: readonly SupplyRegisterRecord[]): {
  vendors: SupplyOption[];
  purchaseOrders: SupplyOption[];
} {
  const vendors = new Map<string, string>();
  const purchaseOrders = new Map<string, string>();
  for (const record of records) {
    if (record.vendorKey) vendors.set(record.vendorKey, record.vendorName || "Unnamed vendor");
    for (const item of record.items) {
      if (item.poId) purchaseOrders.set(item.poId, text(item.poNumber) || "No PO number");
    }
  }
  const options = (map: Map<string, string>) =>
    [...map].map(([value, label]) => ({ value, label })).sort(byLabel);
  return { vendors: options(vendors), purchaseOrders: options(purchaseOrders) };
}

const utcDay = (iso: string): number => (DAY.test(iso) ? Date.parse(`${iso}T00:00:00Z`) : Number.NaN);

/** Whole days from one day to another; null when either is unusable or the first is still to come. */
export function daysSince(iso: string | undefined, today: string): number | null {
  const days = Math.round((utcDay(today) - utcDay(text(iso))) / 86_400_000);
  return Number.isFinite(days) && days >= 0 ? days : null;
}

/** Whole days a document has waited for its decision; null once decided, or with no usable date. */
export const supplyDaysWaiting = (
  record: Pick<SupplyRegisterRow, "status" | "docDate">,
  today: string,
): number | null => (isAwaitingDecision(record.status) ? daysSince(record.docDate, today) : null);

/* ── Receiving what was dispatched ──────────────────────────────────────────────────────────── */

/** A dispatch with something on it still to be received, ready to fill a GRN from. */
export interface SupplyOpenDispatch {
  docId: string;
  docNumber: string;
  date: string;
  vendorId: string;
  vendorName: string;
  vehicleNo: string;
  /** PO line key → quantity still to come. */
  lines: Array<{ key: string; qty: number }>;
}

/** The GRNs raised against a dispatch instruction that still stand, by number. */
export const receiptsAgainst = (dispatchId: string, receipts: readonly SupplyDoc[]): string[] =>
  receipts
    .filter(
      (doc) =>
        doc.status !== "Draft" &&
        doc.status !== "Cancelled" &&
        supplyMetaValue(doc, GRN_DISPATCH_ID) === dispatchId,
    )
    .map((doc) => text(doc.docNumber) || "one with no number");

/**
 * The dispatch instructions a store can still receive against, newest first.
 *
 * A line's balance is shared by every dispatch of that line, so the quantity offered is never more
 * than the ledger's. GRNs filled from an instruction carry its id, and what they received is taken
 * off it; older GRNs carry none, and there the shared balance alone decides.
 */
export function openDispatches(
  dispatches: { docs: readonly SupplyDoc[]; items: readonly SupplyDocItem[] },
  receipts: {
    docs: readonly SupplyDoc[];
    items: readonly SupplyDocItem[];
    ledgers: ReadonlyMap<string, SupplyLedger>;
  },
): SupplyOpenDispatch[] {
  const receiptById = new Map(receipts.docs.map((doc) => [doc.id, doc]));
  const received = new Map<string, number>();
  for (const item of receipts.items) {
    const receipt = receiptById.get(item.docId);
    const dispatchId = supplyMetaValue(receipt, GRN_DISPATCH_ID);
    if (!receipt || !dispatchId || receipt.status === "Draft" || item.status === "Cancelled") continue;
    if (receipt.status === "Cancelled") continue;
    const key = `${dispatchId}|${supplyPoLineKey(item.poId, item.poLineId)}`;
    const qty = item.status === "Pending" ? toNumber(item.presentedQty) : toNumber(item.acceptedQty);
    received.set(key, (received.get(key) ?? 0) + qty);
  }

  const itemsByDoc = new Map<string, SupplyDocItem[]>();
  for (const item of dispatches.items) {
    if (item.status !== "Accepted") continue;
    itemsByDoc.set(item.docId, [...(itemsByDoc.get(item.docId) ?? []), item]);
  }

  const open: SupplyOpenDispatch[] = [];
  for (const doc of dispatches.docs) {
    if (doc.status === "Cancelled" || doc.status === "Draft") continue;
    const lines: SupplyOpenDispatch["lines"] = [];
    for (const item of itemsByDoc.get(doc.id) ?? []) {
      const key = supplyPoLineKey(item.poId, item.poLineId);
      const left = toNumber(item.acceptedQty) - (received.get(`${doc.id}|${key}`) ?? 0);
      const qty = round3(Math.min(left, receipts.ledgers.get(key)?.availableQty ?? 0));
      if (qty > 0) lines.push({ key, qty });
    }
    if (!lines.length) continue;
    open.push({
      docId: doc.id,
      docNumber: text(doc.docNumber) || "No number",
      date: text(doc.decidedDate) || text(doc.docDate),
      vendorId: text(doc.vendorId),
      vendorName: text(doc.vendorName),
      vehicleNo: supplyMetaValue(doc, "vehicleNo"),
      lines,
    });
  }
  return open.sort((a, b) => b.date.localeCompare(a.date) || b.docNumber.localeCompare(a.docNumber));
}

/* ── Excel ──────────────────────────────────────────────────────────────────────────────────── */

/** A stored day as Excel wants it: the same calendar day in every time zone, blank when unusable. */
export const excelDay = (iso: string | undefined): Date | string => {
  const at = utcDay(text(iso));
  return Number.isFinite(at) ? new Date(at) : text(iso);
};

const DATE_FORMAT = "dd-mmm-yyyy";
const QTY_FORMAT = "#,##0.###";

export interface SupplySheet {
  name: string;
  columns: ExcelColumn[];
  rows: Array<Record<string, unknown>>;
}

/** "Closed on 5 Jun 2026 by R. Das: plate fitted", or empty while it is open. */
export function observationClosing(entry: PunchItem): string {
  if (!entry.closed) return "";
  const on = text(entry.closedDate);
  const by = text(entry.closedByName);
  const remark = text(entry.closingRemark);
  return `Closed${on ? ` on ${formatIsoDate(on)}` : ""}${by ? ` by ${by}` : ""}${remark ? `: ${remark}` : ""}`;
}

/** "Nameplate missing (Major, closed on 05 Jun 2026 by R. Das: plate fitted)". */
export const observationText = (entry: PunchItem, { withSeverity = true } = {}): string =>
  `${text(entry.description)} (${withSeverity ? `${entry.severity}, ` : ""}${observationClosing(entry).replace(/^C/, "c") || "open"})`;

/**
 * The register as a workbook of two sheets: one row per document, and one per line.
 *
 * A document that mixes units takes a row for each unit, since tonnes and numbers cannot share a
 * quantity column.
 */
export function supplyRegisterSheets(
  stage: SupplyLedgerStage,
  records: readonly SupplyRegisterRecord[],
  today: string,
): SupplySheet[] {
  const definition = supplyStage(stage);
  const { presentedLabel, acceptedLabel } = definition;
  const isGrn = stage === "grn";
  const metaFields = SUPPLY_META_FIELDS[stage];

  const shared: ExcelColumn[] = [
    { header: `${definition.label} No.`, key: "number", width: 24 },
    { header: "Date", key: "date", width: 13, numFmt: DATE_FORMAT },
    { header: "Status", key: "status", width: 20 },
    { header: "Vendor", key: "vendor", width: 30 },
  ];
  const quantities: ExcelColumn[] = [
    { header: "Unit", key: "unit", width: 9 },
    { header: presentedLabel, key: "presented", width: 13, numFmt: QTY_FORMAT },
    { header: acceptedLabel, key: "accepted", width: 13, numFmt: QTY_FORMAT },
    { header: "Not accepted", key: "notAccepted", width: 14, numFmt: QTY_FORMAT },
    ...(isGrn
      ? [
          { header: "Short", key: "short", width: 11, numFmt: QTY_FORMAT },
          { header: "Damaged", key: "damaged", width: 11, numFmt: QTY_FORMAT },
        ]
      : []),
  ];
  const sharedValues = (record: SupplyRegisterRecord) => ({
    number: record.docNumber,
    date: excelDay(record.docDate),
    status: record.status,
    vendor: record.vendorName,
  });

  const documents: SupplySheet = {
    name: "Documents",
    columns: [
      ...shared,
      { header: "Purchase orders", key: "purchaseOrders", width: 26 },
      { header: "Item", key: "item", width: 42 },
      { header: "Lines", key: "lines", width: 8 },
      ...quantities,
      { header: "Decided on", key: "decided", width: 13, numFmt: DATE_FORMAT },
      { header: "Days waiting", key: "waiting", width: 13 },
      { header: SUPPLY_COUNTERPARTY_LABEL[stage], key: "counterparty", width: 26 },
      ...(isGrn ? [{ header: "Dispatch instruction", key: "dispatch", width: 24 }] : []),
      ...metaFields.map((field) => ({
        header: field.label,
        key: `meta_${field.key}`,
        width: field.wide ? 40 : 22,
        ...(field.type === "date" ? { numFmt: DATE_FORMAT } : {}),
      })),
      { header: "Open observations", key: "observations", width: 18 },
      { header: "Remarks", key: "remarks", width: 40 },
      { header: "Raised by", key: "raisedBy", width: 24 },
    ],
    rows: records.flatMap((record) => {
      const base = {
        ...sharedValues(record),
        purchaseOrders: record.poNumbers.join(", "),
        item: record.itemLabel,
        lines: record.itemCount,
        decided: excelDay(record.decidedDate),
        waiting: supplyDaysWaiting(record, today) ?? "",
        counterparty: text(record.counterparty),
        dispatch: supplyMetaValue(record.doc, GRN_DISPATCH_NUMBER),
        ...Object.fromEntries(
          metaFields.map((field) => {
            const value = supplyMetaValue(record.doc, field.key);
            return [`meta_${field.key}`, field.type === "date" ? excelDay(value) : value];
          }),
        ),
        observations: record.openObservationCount,
        remarks: text(record.doc.remarks),
        raisedBy: text(record.doc.createdByName),
      };
      const totals = record.totals.length ? record.totals : [null];
      return totals.map((total) => ({
        ...base,
        unit: total?.unit ?? "",
        presented: total?.presentedQty ?? 0,
        accepted: total?.acceptedQty ?? 0,
        notAccepted: total?.notAcceptedQty ?? 0,
        short: total?.shortQty ?? 0,
        damaged: total?.damagedQty ?? 0,
      }));
    }),
  };

  const lines: SupplySheet = {
    name: "Lines",
    columns: [
      ...shared,
      { header: "Purchase order", key: "purchaseOrder", width: 22 },
      { header: "Item", key: "item", width: 50 },
      ...quantities,
      { header: "Line status", key: "lineStatus", width: 13 },
      { header: "Observations", key: "observations", width: 40 },
      { header: "Line remarks", key: "remarks", width: 40 },
    ],
    rows: records.flatMap((record) =>
      record.items.map((item) => ({
        ...sharedValues(record),
        purchaseOrder: text(item.poNumber),
        item: text(item.itemDescription),
        unit: text(item.unit),
        presented: round3(toNumber(item.presentedQty)),
        accepted: round3(toNumber(item.acceptedQty)),
        notAccepted: supplyRejectedQtyOf(item),
        short: round3(toNumber(item.shortQty)),
        damaged: round3(toNumber(item.damagedQty)),
        lineStatus: item.status,
        observations: (item.observations ?? [])
          .map((entry) => observationText(entry))
          .join("; "),
        remarks: text(item.remarks),
      })),
    ),
  };

  return [documents, lines];
}
