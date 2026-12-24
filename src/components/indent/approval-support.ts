"use client";

/**
 * What the Indent and RFQ screens need to run an approval from the browser: the configured stages,
 * who a stage goes to and by when, and people's names for the ids a record stores.
 */

import type { DocumentSnapshot } from "firebase/firestore";
import { personJobTitle, resolveDesignation, type PersonLike } from "@/lib/people-directory";
import { calculateDeadline, getAssigneeForStep } from "@/lib/workflow-utils";
import type { WorkflowStep } from "@/lib/types";

/**
 * The stages of a workflow document. One never saved runs on its defaults; one saved without stages
 * has none.
 */
export function workflowStepsFrom(snapshot: DocumentSnapshot, defaults: WorkflowStep[]): WorkflowStep[] {
  const stored: unknown = snapshot.exists() ? (snapshot.data()?.steps ?? []) : defaults;
  return (Array.isArray(stored) ? (stored as WorkflowStep[]) : [])
    .filter((step) => step && step.name)
    .map((step, index) => ({ ...step, id: String(step.id || index + 1) }));
}

/** Who a stage goes to, and its deadline, for a record of this project and value. */
export function approvalResolvers(projectId: string, amount: number) {
  let assigned: string[] = [];
  return {
    resolveAssignees: async (step: WorkflowStep) => {
      assigned = await getAssigneeForStep(step, { projectId, departmentId: "", amount });
      return assigned;
    },
    /** Who the last stage resolved went to, to say so once the action is through. */
    assigned: () => assigned,
    resolveDeadline: async (step: WorkflowStep): Promise<Date | null> => {
      try {
        return await calculateDeadline(new Date(), step.tat);
      } catch {
        // Working hours are not configured: the approval goes ahead, without a deadline.
        return null;
      }
    },
  };
}

/** One of a stage's actions, with what it asks for. A plain name asks for nothing. */
export interface StageAction<Name extends string> {
  name: Name;
  requiresComment: boolean;
}

/** The actions a stage offers, limited to the ones the workflow understands. */
export function stageActions<Name extends string>(
  step: WorkflowStep | undefined,
  known: readonly Name[],
): StageAction<Name>[] {
  const actions: StageAction<Name>[] = [];
  for (const entry of step?.actions ?? []) {
    const name = (typeof entry === "string" ? entry : entry.name) as Name;
    if (!known.includes(name) || actions.some((action) => action.name === name)) continue;
    actions.push({ name, requiresComment: typeof entry !== "string" && entry.requiresComment === true });
  }
  return actions;
}

type DirectoryPerson = PersonLike & { id: string };

/** "E1597 · Asha Rao · Site Engineer", with whatever part is not known left out. */
export function personLine(person: DirectoryPerson): string {
  const { employeeCode } = resolveDesignation(person);
  return [employeeCode, person.name || person.email || "Unnamed user", personJobTitle(person)]
    .filter(Boolean)
    .join(" · ");
}

/** The people behind a record's ids. An id the directory does not hold is counted, not shown. */
export function assigneeLines(ids: readonly string[] | undefined, users: readonly DirectoryPerson[]): string[] {
  const known: string[] = [];
  let unknown = 0;
  for (const id of new Set(ids ?? [])) {
    const person = users.find((entry) => entry.id === id);
    if (person) known.push(personLine(person));
    else unknown += 1;
  }
  if (unknown) known.push(unknown === 1 ? "1 person not in the directory" : `${unknown} people not in the directory`);
  return known;
}

/** Where a record went, for the message after an action: the stage and who has it, or that nobody does. */
export function handover(
  stageName: string,
  assigned: readonly string[],
  users: readonly DirectoryPerson[],
): { text: string; hasNobody: boolean } {
  if (!assigned.length) {
    return {
      text: `${stageName} has no approver. Ask an administrator to add one under Approval workflow.`,
      hasNobody: true,
    };
  }
  const names = users.length ? assigneeNames(assigned, users) : "";
  return { text: `It is now at ${stageName}${names ? `, with ${names}` : ""}.`, hasNobody: false };
}

/** The same people by name only, for a table cell. */
export function assigneeNames(ids: readonly string[] | undefined, users: readonly DirectoryPerson[]): string {
  const names = [...new Set(ids ?? [])].map((id) => {
    const person = users.find((entry) => entry.id === id);
    return person?.name || person?.email || "Unknown user";
  });
  return names.join(", ");
}
