"use client";

import { useCallback } from "react";
import { loadApprovals, type ApprovalLoad } from "@/components/mc/load-approvals";
import { confirmReachable, useProjectLoad } from "@/components/mc/use-project-load";
import {
  INSPECTION_BALANCE_CONFLICT,
  loadInspectionWorkspace,
  type InspectionWorkspace,
} from "@/lib/project-management-inspection-service";
import {
  DEFAULT_INSPECTION_RESULT_STEPS,
  INSPECTION_RESULT_APPROVAL_COLLECTION,
  INSPECTION_RESULT_WORKFLOW_DOC_ID,
  type InspectionResultApproval,
  type PmInspectionContext,
} from "@/lib/project-management-inspection-workflow";
import { failureMessage } from "@/lib/project-management-supply-messages";

type InspectionProject = Pick<PmInspectionContext, "globalProjectId" | "mappingId">;

async function readWorkspace(
  { globalProjectId, mappingId }: InspectionProject,
  excludeCallId: string,
): Promise<InspectionWorkspace> {
  const workspace = await loadInspectionWorkspace(globalProjectId, excludeCallId ? { excludeCallId } : {});
  if (!workspace.poLines.length && !workspace.calls.length) await confirmReachable(mappingId);
  return workspace;
}

/** The project's result approvals, with the stages they go through. */
export const loadResultApprovals = (
  project: InspectionProject,
): Promise<ApprovalLoad<InspectionResultApproval>> =>
  loadApprovals<InspectionResultApproval>(project, {
    workflowDocId: INSPECTION_RESULT_WORKFLOW_DOC_ID,
    defaultSteps: DEFAULT_INSPECTION_RESULT_STEPS,
    collectionName: INSPECTION_RESULT_APPROVAL_COLLECTION,
  });

/**
 * The open project's cleared lines, inspection calls and balances.
 *
 * `excludeCallId` leaves one call out of the balances, so a draft being finished is not counted
 * against itself.
 */
export function useInspectionWorkspace(
  context: PmInspectionContext,
  enabled: boolean,
  excludeCallId = "",
) {
  const { globalProjectId, mappingId } = context;
  const load = useCallback(
    () => readWorkspace({ globalProjectId, mappingId }, excludeCallId),
    [globalProjectId, mappingId, excludeCallId],
  );
  return useProjectLoad(enabled && globalProjectId ? `${globalProjectId}/${excludeCallId}` : "", load);
}

export interface InspectionRegisterData extends InspectionWorkspace {
  /** Where the results in the approval stages stand; null while none was sent there, or on an error. */
  approvals: ApprovalLoad<InspectionResultApproval> | null;
  /** Why that could not be read, in words; else empty. */
  approvalsError: string;
}

/**
 * The same with the approvals beside it, read together so that a call and its approval agree.
 * Nothing more is read on a project whose results the register records at once.
 */
export function useInspectionRegisterData(context: PmInspectionContext, enabled: boolean) {
  const { globalProjectId, mappingId } = context;
  const load = useCallback(async (): Promise<InspectionRegisterData> => {
    const project = { globalProjectId, mappingId };
    const workspace = await readWorkspace(project, "");
    // Emptied when a result is refused, never removed: so the line that has to say why is found too.
    if (!workspace.items.some((item) => item.approvalId !== undefined)) {
      return { ...workspace, approvals: null, approvalsError: "" };
    }
    try {
      return { ...workspace, approvals: await loadResultApprovals(project), approvalsError: "" };
    } catch (error) {
      console.error("The approvals of the inspection results could not be read:", error);
      return {
        ...workspace,
        approvals: null,
        approvalsError: failureMessage(error, "Check the internet, then try again."),
      };
    }
  }, [globalProjectId, mappingId]);
  return useProjectLoad(enabled && globalProjectId ? globalProjectId : "", load);
}

/** A save that failed, in words; `conflict` when somebody else took the balance first. */
export function inspectionFailure(
  error: unknown,
  fallback: string,
): { conflict: boolean; text: string } {
  const text = failureMessage(error, fallback);
  return {
    conflict: text.startsWith(INSPECTION_BALANCE_CONFLICT),
    text: text.replace(`${INSPECTION_BALANCE_CONFLICT}: `, ""),
  };
}
