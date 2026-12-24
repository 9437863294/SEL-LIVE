/**
 * Critical and major points still open on an item's inspection calls, looked at before the item goes
 * on an MDCC (Settings › Checks, `openPointsBeforeMdcc`).
 *
 * An inspector may pass material and still leave something to put right. Minor points travel with it
 * to site; an open critical or major one is something the client is about to be asked to clear.
 *
 * Counted by purchase order line, over every call that was sent and not withdrawn: a point found on
 * a call that failed stays open until somebody closes it, also after a later call passed. So does one
 * on a call that was cancelled after part of it had its result: that part still counts.
 *
 * Pure (no Firebase, no React), so the rules run under `node --test`.
 */

import {
  settleInspectionCalls,
  type InspectionCall,
  type InspectionCallItem,
} from "./project-management-inspection-quantity.ts";
import { supplyPoLineKey } from "./project-management-supply-ledger.ts";

export interface OpenInspectionPoints {
  critical: number;
  major: number;
  /** The calls they are on, in number order. */
  callNumbers: string[];
}

export type OpenPointsByLine = ReadonlyMap<string, OpenInspectionPoints>;

const NO_NUMBER = "a call with no number";

/** Open points by purchase order line key. A line with none is not in the map. */
export function openInspectionPoints(
  calls: readonly Pick<InspectionCall, "id" | "callNumber" | "status">[],
  items: readonly Pick<InspectionCallItem, "callId" | "poId" | "poLineId" | "status" | "punchItems">[],
): Map<string, OpenInspectionPoints> {
  const callById = new Map(settleInspectionCalls(calls, items).map((call) => [call.id, call]));
  const byLine = new Map<string, OpenInspectionPoints>();
  for (const item of items) {
    const call = callById.get(item.callId);
    if (!call || call.status === "Draft" || call.status === "Cancelled" || item.status === "Cancelled") continue;
    const open = (item.punchItems ?? []).filter((point) => !point.closed);
    const critical = open.filter((point) => point.severity === "Critical").length;
    const major = open.filter((point) => point.severity === "Major").length;
    if (!critical && !major) continue;

    const key = supplyPoLineKey(item.poId, item.poLineId);
    const line = byLine.get(key) ?? { critical: 0, major: 0, callNumbers: [] };
    line.critical += critical;
    line.major += major;
    const number = String(call.callNumber ?? "").trim() || NO_NUMBER;
    if (!line.callNumbers.includes(number)) line.callNumbers.push(number);
    byLine.set(key, line);
  }
  for (const line of byLine.values()) {
    line.callNumbers.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  }
  return byLine;
}

/** "2 critical and 1 major inspection points are still open on IC-20261201-AB12C". */
export function openPointsText({ critical, major, callNumbers }: OpenInspectionPoints): string {
  const counts = [critical ? `${critical} critical` : "", major ? `${major} major` : ""].filter(Boolean);
  const isOne = critical + major === 1;
  return `${counts.join(" and ")} inspection ${isOne ? "point is" : "points are"} still open on ${callNumbers.join(", ")}`;
}

/** Why a line cannot be chosen while the check stops it. */
export const heldByPointsText = (points: OpenInspectionPoints): string =>
  `${openPointsText(points)}. Close ${points.critical + points.major === 1 ? "it" : "them"} on the inspection call first.`;
