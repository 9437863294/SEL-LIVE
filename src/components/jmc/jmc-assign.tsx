"use client";

/**
 * Gives a JMC that nobody can move on to somebody, from the log or a stage's page: the questions are
 * `AssignRecordDialog`'s, the write is `assignJmc`'s.
 */

import { useAuth } from "@/components/auth/AuthProvider";
import { useJmcRegister } from "@/components/jmc/jmc-shell";
import { AssignRecordDialog } from "@/components/workflow/assign-record-dialog";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { jmcSlugify, type PmJmcContext } from "@/lib/jmc-module";
import { assignJmc } from "@/lib/project-management-jmc-entries";
import { jmcScopeText, type JmcRecord } from "@/lib/project-management-jmc-register";

/** Mount it while somebody is choosing. */
export function JmcAssign({
  record,
  context,
  projectName,
  onClose,
}: {
  record: JmcRecord;
  context: PmJmcContext;
  projectName: string;
  onClose: () => void;
}) {
  const { user, users } = useAuth();
  const { toast } = useToast();
  const { workflow, reload } = useJmcRegister();
  if (!user) return null;
  const { place } = record;
  const stage = place.kind === "stage" ? workflow[place.index] : undefined;

  return (
    <AssignRecordDialog
      record={record.jmcNo || "a JMC without a number"}
      description={[...new Set(record.lines.map(jmcScopeText))].join("; ")}
      stages={workflow.map((step) => ({ id: String(step.id), name: step.name }))}
      stageId={stage ? String(stage.id) : ""}
      stageName={stage?.name ?? (place.kind === "removed" ? place.stage : "")}
      people={users}
      onAssign={async (choice) => {
        let stageName = "";
        try {
          ({ stageName } = await assignJmc({
            projectId: context.globalProjectId,
            record,
            steps: workflow,
            choice,
            people: users,
            actor: { id: user.id, name: user.name },
          }));
        } catch (error) {
          // Somebody else may have dealt with it: the list behind the dialog has to show that.
          void reload();
          throw error;
        }
        void logUserActivity({
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          module: context.activityModule,
          action: "Assign JMC",
          details: {
            project: jmcSlugify(projectName),
            jmcNo: record.jmcNo,
            stage: stageName,
            reason: choice.reason,
            entryId: record.id,
          },
          recordId: record.id,
          recordRef: record.jmcNo,
        });
        toast({ title: `${record.jmcNo || "JMC"} assigned`, description: `It waits at ${stageName}.` });
        onClose();
        void reload();
      }}
      onClose={onClose}
    />
  );
}
