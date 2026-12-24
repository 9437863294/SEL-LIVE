/**
 * What a new RFQ is made from: the lines of a project's open indents, which of them an RFQ asks for
 * already, and the RFQ items the chosen ones become.
 *
 * Pure (no Firebase, no React) so these rules stay unit-testable.
 */

import { namesInWords } from "./project-management-indent-approval.ts";
import {
  indentLineRef,
  timestampMillis,
  type IndentLine,
  type IndentRecord,
} from "./project-management-indent-register.ts";
import { indentLineKey, indentReservesQuantity } from "./project-management-indent-workflow.ts";
import { isRfqEnded } from "./project-management-rfq-closing.ts";
import type { RfqRecord } from "./project-management-rfq-register.ts";
import type { RfqItem } from "./rfq.ts";

/** A line of an indent that can be asked for. */
export interface RfqSourceLine {
  /** The indent and the line within it, so the same item on two indents stays two choices. */
  key: string;
  line: IndentLine;
  /** The numbers of the RFQs that ask for this line already. */
  onRfqs: string[];
}

export interface RfqSource {
  id: string;
  indentNumber: string;
  indentDate: string;
  requiredDate: string;
  status: string;
  /** False on an indent from before approvals existed. */
  workflowEnrolled: boolean;
  /** Through its approval, so its quantities are settled. One from before the workflow counts too. */
  isApproved: boolean;
  lines: RfqSourceLine[];
}

/** How an RFQ item says which indent line it came from; RFQs from before line ids name the BOQ item. */
const lineKeys = {
  line: (indentId: string, lineId: string) => `${indentId}|line|${lineId}`,
  boq: (indentId: string, boqItemId: string) => `${indentId}|boq|${boqItemId}`,
  text: (indentId: string, description: string, unit: string) =>
    `${indentId}|text|${description.trim().toLowerCase()}|${unit.trim().toLowerCase()}`,
};

function askedFor(rfqs: readonly RfqRecord[]): Map<string, string[]> {
  const asked = new Map<string, string[]>();
  for (const rfq of rfqs) {
    const hasEnded = isRfqEnded(rfq.status);
    for (const item of rfq.items) {
      // An RFQ that has ended only keeps what was ordered from it; the rest is free again.
      if (!item.sourceIndentId || (hasEnded && !item.poId)) continue;
      const key = item.sourceLineId
        ? lineKeys.line(item.sourceIndentId, item.sourceLineId)
        : item.boqItemId
          ? lineKeys.boq(item.sourceIndentId, item.boqItemId)
          : lineKeys.text(item.sourceIndentId, item.description, item.unit);
      const numbers = asked.get(key) ?? [];
      if (!numbers.includes(rfq.rfqNumber)) asked.set(key, [...numbers, rfq.rfqNumber]);
    }
  }
  return asked;
}

/**
 * The indents an RFQ can be raised from, newest first: every one that was not turned down. `firstId`
 * is the one the form was opened for, and leads the list.
 */
export function rfqSources(
  indents: readonly IndentRecord[],
  rfqs: readonly RfqRecord[],
  firstId = "",
): RfqSource[] {
  const asked = askedFor(rfqs);
  const onRfqs = (indentId: string, line: IndentLine): string[] => [
    ...new Set([
      ...(line.lineId ? (asked.get(lineKeys.line(indentId, line.lineId)) ?? []) : []),
      ...(line.boqItemId
        ? (asked.get(lineKeys.boq(indentId, line.boqItemId)) ?? [])
        : (asked.get(lineKeys.text(indentId, line.description, line.unit)) ?? [])),
    ]),
  ];
  return indents
    .filter((indent) => indent.status !== "Rejected" && indent.status !== "Cancelled" && indent.items.length > 0)
    .sort(
      (left, right) =>
        Number(right.id === firstId) - Number(left.id === firstId) ||
        right.indentDate.localeCompare(left.indentDate) ||
        timestampMillis(right.createdAt) - timestampMillis(left.createdAt),
    )
    .map((indent) => ({
      id: indent.id,
      indentNumber: indent.indentNumber,
      indentDate: indent.indentDate,
      requiredDate: indent.requiredDate,
      status: indent.status,
      workflowEnrolled: indent.workflowEnrolled === true,
      isApproved: indentReservesQuantity(indent),
      lines: indent.items.map((line) => ({
        key: `${indent.id}__${indentLineKey(line)}`,
        line,
        onRfqs: onRfqs(indent.id, line),
      })),
    }));
}

/**
 * Why an RFQ cannot be raised from these indents: some were cancelled, turned down or deleted while
 * the form was open. Empty when all of them still stand.
 */
export function endedIndentsProblem(
  indents: ReadonlyArray<{ indentNumber: string; status: unknown; exists: boolean }>,
): string {
  const ended = indents.filter(({ status, exists }) => !exists || status === "Cancelled" || status === "Rejected");
  if (!ended.length) return "";
  const names = ended.map((indent) => indent.indentNumber);
  const became = ended.map(({ status, exists }) => (exists ? String(status).toLowerCase() : "deleted"));
  return names.length === 1
    ? `${names[0]} has been ${became[0]} since you opened this form. Take its items out, then save again.`
    : `${namesInWords(names)} have been ${[...new Set(became)].join(" or ")} since you opened this form. Take their items out, then save again.`;
}

/** The indents that chosen lines come from. */
export const sourcesOf = (sources: readonly RfqSource[], chosen: ReadonlySet<string>): RfqSource[] =>
  sources.filter((source) => source.lines.some(({ key }) => chosen.has(key)));

/** The chosen lines without those of indents that are not approved. */
export const onlyApproved = (sources: readonly RfqSource[], chosen: ReadonlySet<string>): Set<string> =>
  new Set(
    sources.flatMap((source) =>
      source.isApproved ? source.lines.filter(({ key }) => chosen.has(key)).map(({ key }) => key) : [],
    ),
  );

export const SOURCE_SHOWS = [
  { key: "all", label: "All open indents" },
  { key: "approved", label: "Approved indents" },
  { key: "new", label: "Not on an RFQ yet" },
  { key: "chosen", label: "Chosen items" },
] as const;
export type SourceShows = (typeof SOURCE_SHOWS)[number]["key"];

/** Every word typed must be found in a line or its indent's number; indents left without lines go. */
export function filterSources(
  sources: readonly RfqSource[],
  { search, shows, chosen }: { search: string; shows: SourceShows; chosen: ReadonlySet<string> },
): RfqSource[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return sources
    .filter((source) => shows !== "approved" || source.isApproved)
    .map((source) => {
      const lines = source.lines.filter(({ key, line, onRfqs }) => {
        if (shows === "new" && onRfqs.length) return false;
        if (shows === "chosen" && !chosen.has(key)) return false;
        const haystack = [source.indentNumber, indentLineRef(line), line.description, line.unit].join(" ").toLowerCase();
        return words.every((word) => haystack.includes(word));
      });
      return lines.length === source.lines.length ? source : { ...source, lines };
    })
    .filter((source) => source.lines.length > 0);
}

export interface ChosenSources {
  itemCount: number;
  indentCount: number;
  /** Chosen items of indents that are still on their way through approval, or drafts. */
  unapproved: number;
  /** Chosen items that an RFQ asks for already, and the numbers of those RFQs. */
  repeated: number;
  onRfqs: string[];
}

/** What the choice comes to, and what in it is worth a second look. */
export function chosenSources(sources: readonly RfqSource[], chosen: ReadonlySet<string>): ChosenSources {
  const summary: ChosenSources = { itemCount: 0, indentCount: 0, unapproved: 0, repeated: 0, onRfqs: [] };
  const numbers = new Set<string>();
  for (const source of sources) {
    const lines = source.lines.filter((line) => chosen.has(line.key));
    if (!lines.length) continue;
    summary.indentCount += 1;
    summary.itemCount += lines.length;
    if (!source.isApproved) summary.unapproved += lines.length;
    for (const line of lines) {
      if (line.onRfqs.length) summary.repeated += 1;
      line.onRfqs.forEach((number) => numbers.add(number));
    }
  }
  summary.onRfqs = [...numbers];
  return summary;
}

/** The first few of a list of RFQ numbers and how many more there are: "RFQ/1, RFQ/2 and 9 more". */
export const firstFew = (numbers: readonly string[], shown: number): string =>
  // One more takes no more room than saying so.
  numbers.length <= shown + 1
    ? numbers.join(", ")
    : `${numbers.slice(0, shown).join(", ")} and ${numbers.length - shown} more`;

/** The same, one to a line: "RFQ/1", "RFQ/2", "and 9 more". */
export const firstFewLines = (numbers: readonly string[], shown: number): string[] =>
  numbers.length <= shown + 1 ? [...numbers] : [...numbers.slice(0, shown), `and ${numbers.length - shown} more`];

/** The chosen lines as the RFQ stores them, in the order they are listed. */
export function rfqItemsFrom(
  sources: readonly RfqSource[],
  chosen: ReadonlySet<string>,
  newId: () => string,
): RfqItem[] {
  return sources.flatMap((source) =>
    source.lines
      .filter(({ key }) => chosen.has(key))
      .map(({ line }) => ({
        rfqItemId: newId(),
        sourceIndentId: source.id,
        sourceIndentNumber: source.indentNumber,
        // Firestore rejects undefined, so what a line does not have is left out.
        ...(line.lineId ? { sourceLineId: line.lineId } : {}),
        boqItemId: line.boqItemId,
        ...(line.nonBoq ? { nonBoq: true } : {}),
        boqSlNo: line.boqSlNo,
        description: line.description,
        unit: line.unit,
        qty: line.requestedQty,
      })),
  );
}

/* ── Vendors ────────────────────────────────────────────────────────────────────────────────── */

/** What the form shows of a vendor. */
export interface RfqVendor {
  id: string;
  vendorName: string;
  category: string;
  email: string;
  contactPerson: string;
}

export function filterVendors(
  vendors: readonly RfqVendor[],
  { search, category }: { search: string; category: string },
): RfqVendor[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return vendors.filter((vendor) => {
    if (category && vendor.category !== category) return false;
    const haystack = [vendor.vendorName, vendor.category, vendor.email, vendor.contactPerson].join(" ").toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}
