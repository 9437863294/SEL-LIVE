import { collection, getDoc, getDocs } from "firebase/firestore";
import { confirmReachable } from "@/components/mc/use-project-load";
import { db } from "@/lib/firebase";
import {
  decisionWorkflowFrom,
  decisionWorkflowRef,
  type DecisionWorkflow,
} from "@/lib/project-management-decision-requests";
import type { ActionLog, WorkflowStep } from "@/lib/types";

export interface ApprovalLoad<Request> extends DecisionWorkflow {
  /** Every request of the project, whatever became of it. */
  requests: Request[];
  /** When it was read, to measure deadlines from. */
  loadedAt: number;
}

/** A project's approval requests of one kind, with the stages they go through and the choice made. */
export async function loadApprovals<Request extends { assignees: string[]; actionLogs: ActionLog[] }>(
  { globalProjectId, mappingId }: { globalProjectId: string; mappingId: string },
  kind: { workflowDocId: string; defaultSteps: WorkflowStep[]; collectionName: string },
): Promise<ApprovalLoad<Request>> {
  const [workflow, requests] = await Promise.all([
    getDoc(decisionWorkflowRef(kind.workflowDocId)),
    getDocs(collection(db, "projects", globalProjectId, kind.collectionName)),
  ]);
  if (requests.empty) await confirmReachable(mappingId);
  return {
    // The two lists may be missing on an older request; nothing here has to ask each time.
    requests: requests.docs.map(
      (entry) => ({ assignees: [], actionLogs: [], ...entry.data(), id: entry.id }) as unknown as Request,
    ),
    ...decisionWorkflowFrom(workflow.data(), kind.defaultSteps),
    loadedAt: Date.now(),
  };
}
