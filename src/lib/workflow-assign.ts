/**
 * A record stuck in a workflow: waiting with nobody, or at a stage that was taken out. What decides
 * that it is stuck, and what its history says once somebody has been given it.
 *
 * Pure — no Firebase, no React. `components/workflow/assign-record-dialog.tsx` asks the questions;
 * the module writes the answer in a transaction of its own.
 */

/** How the history names it, in every module. */
export const ASSIGN_ACTION = "Assigned";

export interface AssignablePerson {
  id: string;
  name?: string | null;
  email?: string | null;
  status?: string;
}

/** Nobody it waits with can act: none was chosen, or all of them have since left. */
export function hasNobodyToAct(assignees: unknown, people: readonly AssignablePerson[]): boolean {
  const ids = (Array.isArray(assignees) ? assignees : []).map((id) => String(id ?? "").trim()).filter(Boolean);
  if (!ids.length) return true;
  // The directory is not read yet, or could not be: a name it does not know proves nothing.
  if (!people.length) return false;
  return !ids.some((id) => people.some((person) => person.id === id && person.status !== "Inactive"));
}

const nameOf = (id: string, people: readonly AssignablePerson[]): string => {
  const person = people.find((entry) => entry.id === id);
  return String(person?.name || person?.email || "").trim() || "somebody not in the staff list";
};

/** The comment of the history line: who has it now, where it was moved from, and why. */
export function assignmentWords({
  assignees,
  people,
  reason,
  leftStage,
  stageName,
}: {
  assignees: readonly string[];
  people: readonly AssignablePerson[];
  reason: string;
  /** The stage it was at, when that one is no longer in the workflow; "" when its name is not known. */
  leftStage?: string;
  /** Where it is now. */
  stageName: string;
}): string {
  const names = assignees.map((id) => nameOf(id, people)).join(" and ");
  const moved =
    leftStage === undefined
      ? ""
      : `Moved to ${stageName} from ${leftStage ? `${leftStage}, which is no longer a stage` : "a stage that was removed"}. `;
  return `${moved}Given to ${names}. Reason: ${reason.trim()}`;
}
