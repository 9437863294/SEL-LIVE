"use client";

/**
 * Correcting a survey that was sent back, and sending it again. The register and Record survey open
 * it; what is typed is kept on this device under the survey's own id until it is sent.
 */

import { useAuth } from "@/components/auth/AuthProvider";
import { SurveyRecordDialog, type SentSurvey } from "@/components/survey/survey-record-dialog";
import { useSurveyDrafts } from "@/components/survey/use-survey-drafts";
import type { SurveyLimits } from "@/components/survey/use-survey-register";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import type { SurveyRecord } from "@/lib/project-management-survey-records";
import type { PmSurveyContext } from "@/lib/project-management-survey-workflow";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import type { WorkflowStep } from "@/lib/types";

/** Mount it while the survey is being corrected. */
export function SurveyCorrection({
  entry,
  steps,
  limits,
  context,
  projectName,
  onClose,
  onSent,
}: {
  entry: SurveyRecord;
  steps: WorkflowStep[];
  limits: SurveyLimits;
  context: PmSurveyContext;
  projectName: string;
  onClose: () => void;
  /** It has been sent: the list behind it has to be read again. */
  onSent: (sent: SentSurvey) => void;
}) {
  const { user } = useAuth();
  const { toast } = useToast();
  const { drafts, keep, forget } = useSurveyDrafts(context.globalProjectId, user?.id ?? "");
  if (!user) return null;

  const handleSent = (sent: SentSurvey) => {
    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: context.activityModule,
      action: "Correct Survey",
      details: { project: projectName, boqSlNo: entry.boqSlNo ?? "", surveyedQty: sent.quantity },
      recordId: entry.id,
      recordRef: entry.boqSlNo ?? "",
    });
    toast({
      title: sent.applied ? "Quantity saved to the BOQ" : `Survey sent again to ${sent.stageName}`,
      description: sent.hasNobody
        ? `Nobody is chosen for ${sent.stageName} yet, so it will wait there. Ask an administrator to set the Survey workflow.`
        : `${entry.boqSlNo || "The item"}: ${formatQuantity(sent.quantity)} ${entry.unit ?? ""}`,
      variant: sent.hasNobody ? "destructive" : undefined,
    });
    onSent(sent);
  };

  return (
    <SurveyRecordDialog
      item={{
        id: entry.boqItemId,
        boqSlNo: entry.boqSlNo || "",
        description: entry.description || "",
        unit: entry.unit || "",
        // As they were when it was measured: the approvers compare it with the same figures.
        boqQty: toNumber(entry.boqQty),
        budgetPrice: toNumber(entry.budgetPrice),
        surveyedQty: null,
        indentedQty: 0,
        orderedQty: 0,
      }}
      correcting={entry}
      draft={drafts[entry.id] ?? null}
      steps={steps}
      limits={limits}
      projectId={context.globalProjectId}
      mappingId={context.mappingId}
      person={{ id: user.id, name: user.name }}
      onKeep={(draft) => keep(entry.id, draft)}
      onForget={() => forget(entry.id)}
      onClose={onClose}
      onSent={handleSent}
    />
  );
}
