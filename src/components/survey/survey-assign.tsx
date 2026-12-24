"use client";

/**
 * Gives a survey that nobody can move on to somebody, from the register or a stage's page: the
 * questions are `AssignRecordDialog`'s, the write is `assignSurveyEntry`'s.
 */

import { useAuth } from "@/components/auth/AuthProvider";
import { AssignRecordDialog } from "@/components/workflow/assign-record-dialog";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { assignSurveyEntry } from "@/lib/project-management-survey-entries";
import type { SurveyRecord } from "@/lib/project-management-survey-records";
import type { PmSurveyContext } from "@/lib/project-management-survey-workflow";
import type { WorkflowStep } from "@/lib/types";

/** Mount it while somebody is choosing. */
export function SurveyAssign({
  entry,
  steps,
  context,
  projectName,
  onClose,
  onChanged,
}: {
  entry: SurveyRecord;
  steps: WorkflowStep[];
  context: PmSurveyContext;
  projectName: string;
  onClose: () => void;
  /** The list behind it has to be read again, whether it was saved or somebody else was first. */
  onChanged: () => void;
}) {
  const { user, users } = useAuth();
  const { toast } = useToast();
  if (!user) return null;
  const name = `the survey of ${entry.boqSlNo || "a BOQ item"}`;
  const stage = steps[entry.currentStepIndex];

  return (
    <AssignRecordDialog
      record={name}
      description={entry.description}
      stages={steps.map((step) => ({ id: String(step.id), name: step.name }))}
      stageId={stage ? String(stage.id) : ""}
      stageName={stage?.name ?? entry.currentStepName ?? ""}
      people={users}
      onAssign={async (choice) => {
        let stageName = "";
        try {
          ({ stageName } = await assignSurveyEntry({
            projectId: context.globalProjectId,
            entry,
            steps,
            choice,
            people: users,
            actor: { id: user.id, name: user.name },
          }));
        } catch (error) {
          onChanged();
          throw error;
        }
        void logUserActivity({
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          module: context.activityModule,
          action: "Assign Survey",
          details: { project: projectName, boqSlNo: entry.boqSlNo ?? "", stage: stageName, reason: choice.reason },
          recordId: entry.id,
          recordRef: entry.boqSlNo ?? "",
        });
        toast({ title: `Survey of ${entry.boqSlNo || "the item"} assigned`, description: `It waits at ${stageName}.` });
        onClose();
        onChanged();
      }}
      onClose={onClose}
    />
  );
}
