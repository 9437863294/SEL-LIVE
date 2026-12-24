"use client";

/**
 * Reads the approval stages with every request to issue an order, and the orders behind the requests
 * waiting at one stage. From the server, for the reason `load-po-record.ts` gives.
 */

import { collection, doc, getDocFromServer, getDocsFromServer } from "firebase/firestore";
import { workflowStepsFrom } from "@/components/indent/approval-support";
import { optional } from "@/components/po/load-po-record";
import { db } from "@/lib/firebase";
import { readByIds } from "@/lib/project-management-po-supply";
import {
  DEFAULT_PO_ISSUE_STEPS,
  PO_ISSUE_APPROVAL_COLLECTION,
  PO_ISSUE_WORKFLOW_DOC_ID,
  poIssuesForStep,
  type PoIssueApproval,
} from "@/lib/project-management-po-workflow";
import { PO_COLLECTION, type PurchaseOrder } from "@/lib/purchase-orders";
import type { WorkflowStep } from "@/lib/types";

export interface PoStageData {
  steps: WorkflowStep[];
  /** Every request of the project, closed ones too. */
  approvals: PoIssueApproval[];
  /** The orders waiting at this stage, by id; a missing one was deleted. Null when they could not be read. */
  orders: Map<string, PurchaseOrder> | null;
}

export async function loadPoStage(globalProjectId: string, stageId: string): Promise<PoStageData> {
  const [workflow, answer] = await Promise.all([
    getDocFromServer(doc(db, "workflows", PO_ISSUE_WORKFLOW_DOC_ID)),
    getDocsFromServer(collection(db, "projects", globalProjectId, PO_ISSUE_APPROVAL_COLLECTION)),
  ]);
  const steps = workflowStepsFrom(workflow, DEFAULT_PO_ISSUE_STEPS);
  const approvals = answer.docs.map((entry) => {
    const stored = entry.data() as Omit<PoIssueApproval, "id">;
    return {
      ...stored,
      id: entry.id,
      assignees: stored.assignees ?? [],
      exceptions: stored.exceptions ?? [],
      actionLogs: stored.actionLogs ?? [],
    };
  });

  const orderIds = [...new Set(poIssuesForStep(approvals, stageId, steps).map((request) => request.poId))].filter(Boolean);
  // The requests hold what was sent for approval, so they can be looked at without the orders.
  const orders = await optional("the orders waiting at an approval stage", async () => {
    const entries = await readByIds(globalProjectId, PO_COLLECTION, orderIds);
    return new Map(entries.map((entry) => [entry.id, { ...entry.data(), id: entry.id } as PurchaseOrder]));
  });
  return { steps, approvals, orders: orders.value };
}
