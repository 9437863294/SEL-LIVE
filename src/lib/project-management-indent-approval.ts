/**
 * Settings › Checks, "Indent approved before its RFQ": asked when items of an indent go on an RFQ. A
 * purchase order made straight from an indent asks at "stop" always; there is no choice about that.
 *
 * Pure (no Firebase, no React) so the rule stays unit-testable.
 */

import type { PmCheckLevel } from "./project-management-checks.ts";
import { indentReservesQuantity } from "./project-management-indent-workflow.ts";

/** What the check reads of an indent, as it is stored. */
export interface IndentToBuy {
  indentNumber: string;
  status: string;
  /** Not set on indents from before approvals existed. Those count as approved, as everywhere else. */
  workflowEnrolled: boolean | undefined;
}

export interface IndentApprovalCheck {
  /** The numbers of the indents that are not approved. */
  unapproved: string[];
  /** What to tell whoever is buying. Empty when the check is off, or every indent is approved. */
  message: string;
  /** It may not be saved, for the reason in `message`. */
  isStopped: boolean;
}

/** "A", "A and B", "A, B and C". */
export const namesInWords = (names: readonly string[]): string =>
  names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/**
 * Whether items of these indents may be bought at this level, and what to say about it. An indent is
 * approved once its last stage has approved it, or once it is submitted where there are no stages.
 */
export function checkIndentApproval(level: PmCheckLevel, indents: readonly IndentToBuy[]): IndentApprovalCheck {
  const unapproved = [
    ...new Set(indents.filter((indent) => !indentReservesQuantity(indent)).map((indent) => indent.indentNumber)),
  ];
  if (level === "off" || !unapproved.length) return { unapproved, message: "", isStopped: false };
  const isOne = unapproved.length === 1;
  const subject = `${namesInWords(unapproved)} ${isOne ? "is" : "are"} not approved yet`;
  return level === "stop"
    ? { unapproved, message: `${subject}, so ${isOne ? "its" : "their"} items cannot be bought.`, isStopped: true }
    : {
        unapproved,
        message: `${subject}. ${isOne ? "Its quantities may still change, or it" : "Their quantities may still change, or they"} may be rejected.`,
        isStopped: false,
      };
}
