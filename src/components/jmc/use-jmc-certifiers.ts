"use client";

/**
 * Who may enter certified quantities on a JMC whose run is over: the people of every stage that
 * offers "Update Certified Qty". There is no permission of its own for it — being chosen for such a
 * stage is the right, there and afterwards.
 */

import { useEffect, useState } from "react";
import { readStageActions, waitingNames } from "@/lib/project-management-jmc-desk";
import { JMC_CERTIFY_ACTION } from "@/lib/project-management-jmc-register";
import type { WorkflowStep } from "@/lib/types";
import { getAssigneeForStep } from "@/lib/workflow-utils";

export interface JmcCertifiers {
  /** This person may. */
  isOne: boolean;
  /** What to say beside a JMC that still lacks some: who can enter them, and where. */
  note: string;
}

const LATER = "They can still be entered from the JMC log, with a reason.";
const NO_STAGE =
  "No stage offers “Update Certified Qty”, so nobody can enter them. An administrator can add it to a stage in Settings, under Approval workflow.";

export function useJmcCertifiers({
  workflow,
  projectId,
  userId,
  people,
  isNeeded,
}: {
  workflow: readonly WorkflowStep[];
  /** The global project: a stage can have people of its own for each. */
  projectId: string;
  userId: string;
  people: ReadonlyArray<{ id: string; name?: string; email?: string }>;
  /** There is a JMC through its stages; until then nobody is looked up. */
  isNeeded: boolean;
}): JmcCertifiers {
  const [found, setFound] = useState<{ workflow: unknown; projectId: string; ids: string[] } | null>(null);
  const isOffered = workflow.some((step) =>
    readStageActions(step).some(({ name }) => name === JMC_CERTIFY_ACTION),
  );

  useEffect(() => {
    if (!isNeeded || !isOffered || !projectId) return;
    let cancelled = false;
    const stages = workflow.filter((step) =>
      readStageActions(step).some(({ name }) => name === JMC_CERTIFY_ACTION),
    );
    Promise.all(stages.map((step) => getAssigneeForStep(step, { projectId }))).then(
      (each) => {
        if (!cancelled) setFound({ workflow, projectId, ids: [...new Set(each.flat().map(String))] });
      },
      // Not knowing who may, nobody is offered it; the log still says where it is done.
      (error) => console.error("The people who enter certified quantities could not be read:", error),
    );
    return () => {
      cancelled = true;
    };
  }, [workflow, projectId, isNeeded, isOffered]);

  if (!isOffered) return { isOne: false, note: NO_STAGE };
  if (!found || found.workflow !== workflow || found.projectId !== projectId) return { isOne: false, note: LATER };
  if (found.ids.includes(userId)) return { isOne: true, note: "You can still enter them, with a reason." };
  const { names } = waitingNames(found.ids, people);
  return {
    isOne: false,
    note: names.length
      ? `${names.join(names.length === 2 ? " or " : ", ")} can still enter them from the JMC log, with a reason.`
      : "The stage that enters them has no people for this project. An administrator can choose them in Settings, under Approval workflow.",
  };
}
