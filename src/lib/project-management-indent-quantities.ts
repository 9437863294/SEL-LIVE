/**
 * An indent's quantities, held against what may still be indented on the BOQ.
 *
 * The New indent form limits every line as it is typed, but an indent takes its quantities only when
 * it is approved, and by then others may have taken them. So the approval that reserves them checks
 * once more, by the same rule, and an approval stage shows the figures before anybody decides.
 *
 * Pure (no Firebase, no React) so the rules stay unit-testable.
 */

import { exceedsAvailable, type IndentAvailability } from "./project-management-indent-form.ts";
import { formatQuantity, toNumber } from "./quantity-format.ts";

/** A line as the register or a stored document has it. */
export interface IndentQuantityLine {
  boqItemId?: unknown;
  boqSlNo?: unknown;
  description?: unknown;
  unit?: unknown;
  requestedQty?: unknown;
}

/** One BOQ item of an indent: what is asked of it, and what may be. */
export interface IndentItemCheck {
  boqItemId: string;
  boqSlNo: string;
  description: string;
  unit: string;
  /** What may be indented on the item in all: the survey or the BOQ, what is allowed over it, approved variation. */
  allowedQty: number;
  /** Held by other indents: the approved ones, and those from before approvals existed. */
  otherQty: number;
  /** On this indent. An item on two of its lines is added up. */
  thisQty: number;
  /** How far this indent goes over what the others leave; 0 when it fits. */
  overQty: number;
  /** The item is no longer in the BOQ, so there is nothing to reserve it on; its limits read 0. */
  isMissing: boolean;
}

export const doesNotFit = (check: IndentItemCheck): boolean => check.isMissing || check.overQty > 0;

const text = (value: unknown): string => (value === undefined || value === null ? "" : String(value).trim());

/**
 * One entry per BOQ item of the indent, in the order of its lines. Lines outside the BOQ have no
 * limit and no entry. `availabilityOf` leaves this indent itself out of what is taken, and answers
 * undefined for an item that is no longer in the BOQ.
 */
export function checkIndentItems(
  lines: readonly IndentQuantityLine[],
  availabilityOf: (boqItemId: string) => IndentAvailability | undefined,
): IndentItemCheck[] {
  const checks = new Map<string, IndentItemCheck>();
  for (const line of lines) {
    const boqItemId = text(line.boqItemId);
    if (!boqItemId) continue;
    const availability = availabilityOf(boqItemId);
    const available = availability?.available ?? 0;
    const thisQty = (checks.get(boqItemId)?.thisQty ?? 0) + toNumber(line.requestedQty);
    checks.set(boqItemId, {
      boqItemId,
      boqSlNo: text(line.boqSlNo),
      description: text(line.description),
      unit: text(line.unit),
      allowedQty: availability?.allowedQty ?? 0,
      otherQty: availability?.reservedQty ?? 0,
      thisQty,
      overQty: exceedsAvailable(thisQty, available) ? thisQty - available : 0,
      isMissing: !availability,
    });
  }
  return [...checks.values()];
}

/** "1.1 Angle 65x65x6", or whichever of the two is known. */
export const itemCheckName = ({ boqSlNo, description }: Pick<IndentItemCheck, "boqSlNo" | "description">): string =>
  [boqSlNo, description].filter(Boolean).join(" ") || "An item without a name";

const withUnit = (quantity: number, unit: string): string => `${formatQuantity(quantity)}${unit ? ` ${unit}` : ""}`;

/** What is wrong with an item, in a few words with its figures. */
export function itemCheckProblem(check: IndentItemCheck): string {
  if (check.isMissing) return "is no longer in the BOQ";
  const left = Math.max(0, check.allowedQty - check.otherQty);
  return `asks for ${withUnit(check.thisQty, check.unit)}, and ${
    left > 0 ? `only ${withUnit(left, check.unit)} can still be indented` : "nothing can be indented on it any more"
  }`;
}

/** Items named in a message; a dialog lists them all. */
const NAMED = 3;

const refusalText = (items: readonly IndentItemCheck[]): string => {
  const named = items.slice(0, NAMED).map((check) => `${itemCheckName(check)} ${itemCheckProblem(check)}`);
  const more = items.length - named.length;
  return `The indent was not approved. ${named.join("; ")}${
    more > 0 ? `; and ${more} more ${more === 1 ? "item does" : "items do"} not fit` : ""
  }.`;
};

/** An approval that was refused because the indent no longer fits the BOQ, with every item that does not. */
export class IndentQuantityError extends Error {
  readonly items: readonly IndentItemCheck[];

  constructor(items: readonly IndentItemCheck[]) {
    super(refusalText(items));
    this.items = items;
  }
}

/**
 * The variation screen with its form open on this item, for the quantity it needs in all: what other
 * indents hold and this one together. `base` is the screen's address with `?project=` in it.
 */
export function variationRequestHref(
  base: string,
  { boqItemId, otherQty, thisQty }: Pick<IndentItemCheck, "boqItemId" | "otherQty" | "thisQty">,
): string {
  const inAll = Math.round((otherQty + thisQty) * 1e6) / 1e6;
  const query = new URLSearchParams({ boqItemId, ...(thisQty > 0 ? { surveyedQty: String(inAll) } : {}) });
  return `${base}&${query.toString()}`;
}
