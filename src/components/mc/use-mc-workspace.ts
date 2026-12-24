"use client";

import { useCallback } from "react";
import { loadApprovals, type ApprovalLoad } from "@/components/mc/load-approvals";
import { confirmReachable, useProjectLoad } from "@/components/mc/use-project-load";
import {
  MC_BALANCE_CONFLICT,
  loadMcWorkspace,
  type McWorkspace,
} from "@/lib/project-management-mc-service";
import {
  DEFAULT_MC_CLEARANCE_STEPS,
  MC_CLEARANCE_APPROVAL_COLLECTION,
  MC_CLEARANCE_WORKFLOW_DOC_ID,
  type McClearanceApproval,
  type PmMcContext,
} from "@/lib/project-management-mc-workflow";
import { failureMessage } from "@/lib/project-management-supply-messages";

type McProject = Pick<PmMcContext, "globalProjectId" | "mappingId">;

async function readWorkspace({ globalProjectId, mappingId }: McProject, excludeMcId: string): Promise<McWorkspace> {
  const workspace = await loadMcWorkspace(globalProjectId, excludeMcId ? { excludeMcId } : {});
  if (!workspace.poLines.length && !workspace.headers.length) await confirmReachable(mappingId);
  return workspace;
}

/** The project's clearance requests, with the stages they go through. */
export const loadMcApprovals = (project: McProject): Promise<ApprovalLoad<McClearanceApproval>> =>
  loadApprovals<McClearanceApproval>(project, {
    workflowDocId: MC_CLEARANCE_WORKFLOW_DOC_ID,
    defaultSteps: DEFAULT_MC_CLEARANCE_STEPS,
    collectionName: MC_CLEARANCE_APPROVAL_COLLECTION,
  });

/**
 * The open project's purchase order lines, clearances and balances.
 *
 * `excludeMcId` leaves one clearance out of the balances, so a draft being finished is not counted
 * against itself.
 */
export function useMcWorkspace(context: PmMcContext, enabled: boolean, excludeMcId = "") {
  const { globalProjectId, mappingId } = context;
  const load = useCallback(
    () => readWorkspace({ globalProjectId, mappingId }, excludeMcId),
    [globalProjectId, mappingId, excludeMcId],
  );
  return useProjectLoad(enabled && globalProjectId ? `${globalProjectId}/${excludeMcId}` : "", load);
}

export interface McRegisterData extends McWorkspace {
  /** Where the clearances in the approval stages stand; null while none was sent there, or on an error. */
  approvals: ApprovalLoad<McClearanceApproval> | null;
  /** Why that could not be read, in words; else empty. */
  approvalsError: string;
}

/**
 * The same with the approvals beside it, read together so that a clearance and its approval agree.
 * Nothing more is read on a project whose clearances the register decides.
 */
export function useMcRegisterData(context: PmMcContext, enabled: boolean, excludeMcId = "") {
  const { globalProjectId, mappingId } = context;
  const load = useCallback(async (): Promise<McRegisterData> => {
    const project = { globalProjectId, mappingId };
    const workspace = await readWorkspace(project, excludeMcId);
    if (!workspace.headers.some((header) => header.decidedThrough === "stages")) {
      return { ...workspace, approvals: null, approvalsError: "" };
    }
    try {
      return { ...workspace, approvals: await loadMcApprovals(project), approvalsError: "" };
    } catch (error) {
      console.error("The approvals of the clearances could not be read:", error);
      return {
        ...workspace,
        approvals: null,
        approvalsError: failureMessage(error, "Check the internet, then try again."),
      };
    }
  }, [globalProjectId, mappingId, excludeMcId]);
  return useProjectLoad(enabled && globalProjectId ? `${globalProjectId}/${excludeMcId}` : "", load);
}

/** A save that failed, in words; `conflict` when somebody else took the balance first. */
export function mcFailure(error: unknown, fallback: string): { conflict: boolean; text: string } {
  const text = failureMessage(error, fallback);
  return {
    conflict: text.startsWith(MC_BALANCE_CONFLICT),
    text: text.replace(`${MC_BALANCE_CONFLICT}: `, ""),
  };
}
