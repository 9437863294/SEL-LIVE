/**
 * What to tell somebody when an Indent, RFQ or planner action did not go through.
 *
 * The rules in the workflow libraries throw sentences written for people ("This indent has already
 * been submitted."), and those are shown as they are. Firestore's own errors are codes and internal
 * wording, so each becomes what happened and what to do next.
 *
 * Pure, so the wording is unit-tested.
 */

const BY_CODE: Readonly<Record<string, string>> = {
  "permission-denied": "Your account is not allowed to do this. Ask an administrator to give you access.",
  unauthenticated: "You have been signed out. Sign in again, then retry.",
  unavailable: "The connection dropped. Check the internet, then try again.",
  "deadline-exceeded": "The server took too long to answer. Check the internet, then try again.",
  "resource-exhausted": "The server is busy. Wait a minute, then try again.",
  "not-found": "This record no longer exists. Go back to the register and open it again.",
  aborted: "Somebody else changed this at the same moment. Try again.",
  "failed-precondition": "This record changed while you had it open. Reload the page, then try again.",
};

/** `fallback` says what failed, for an error that says nothing a user can act on. */
export function failureMessage(error: unknown, fallback: string): string {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  if (typeof code === "string") {
    // "permission-denied", "firestore/unavailable", "functions/deadline-exceeded"…
    return BY_CODE[code.slice(code.lastIndexOf("/") + 1)] ?? fallback;
  }
  // Neither a browser's own failures (`TypeError: Failed to fetch`) nor a server action's masked
  // error (it carries a `digest`) is a sentence for a user.
  const isPlain = error instanceof Error && error.name === "Error" && !("digest" in error);
  return isPlain && error.message.trim() ? error.message : fallback;
}
