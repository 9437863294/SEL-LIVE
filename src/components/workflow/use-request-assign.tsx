"use client";

/**
 * Who an approval request waits with, for the actions column of a stage page, and a way out when that
 * is nobody: whoever may change the module's settings can give it to somebody. The questions are
 * `AssignRecordDialog`'s, the write is `assignRequest`'s.
 *
 * The page draws `dialog` once, outside the table: a cell is drawn twice, on the phone's card too.
 */

import { useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { assigneeNames } from "@/components/indent/approval-support";
import { Button } from "@/components/ui/button";
import { AssignRecordDialog } from "@/components/workflow/assign-record-dialog";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { assignRequest, type AssignableRequest } from "@/lib/project-management-request-assign";
import type { WorkflowStep } from "@/lib/types";
import { hasNobodyToAct } from "@/lib/workflow-assign";

export function useRequestAssign<Request extends AssignableRequest>({
  mayAssign,
  projectId,
  projectName,
  collection,
  activityModule,
  activityAction,
  steps,
  stageId,
  describe,
  onChanged,
}: {
  /** The right to change the module's settings: the same people who choose a stage's approvers. */
  mayAssign: boolean;
  projectId: string;
  projectName: string;
  /** Where the requests are kept, under the project. */
  collection: string;
  activityModule: string;
  activityAction: string;
  steps: readonly WorkflowStep[];
  /** The stage this page shows. */
  stageId: string;
  /** What a request is called ("PO-12"), what it is about, and the value the approver rules go by. */
  describe: (request: Request) => { record: string; about?: string; amount?: number };
  onChanged: () => void;
}): { waitingWith: (request: Request) => ReactNode; dialog: ReactNode } {
  const { user, users } = useAuth();
  const { toast } = useToast();
  const [chosen, setChosen] = useState<Request | null>(null);
  const stage = steps.find((step) => String(step.id) === stageId);

  const waitingWith = (request: Request): ReactNode => {
    if (hasNobodyToAct(request.assignees, users)) {
      return (
        <>
          <span className="text-xs font-medium text-amber-800 max-sm:w-full">Nobody is set to act on it</span>
          {mayAssign ? (
            <Button type="button" size="sm" className="sm:ml-1 sm:h-8" onClick={() => setChosen(request)}>
              Assign
            </Button>
          ) : null}
        </>
      );
    }
    const names = users.length ? assigneeNames(request.assignees, users) : "";
    return (
      <span
        className="max-w-full truncate text-xs text-muted-foreground max-sm:w-full sm:max-w-[14rem]"
        title={names || undefined}
      >
        {names ? `With ${names}` : "With somebody else"}
      </span>
    );
  };

  const about = chosen ? describe(chosen) : null;
  const dialog =
    chosen && about && user && stage ? (
      <AssignRecordDialog
        key={chosen.id}
        record={about.record}
        description={about.about}
        stages={steps.map((step) => ({ id: String(step.id), name: step.name }))}
        stageId={String(stage.id)}
        stageName={stage.name}
        people={users}
        onAssign={async (choice) => {
          let stageName = "";
          try {
            ({ stageName } = await assignRequest({
              projectId,
              collection,
              request: chosen,
              amount: about.amount ?? 0,
              steps,
              choice,
              people: users,
              actor: { id: user.id, name: user.name },
            }));
          } catch (error) {
            // Somebody else may have dealt with it: the list behind the dialog has to show that.
            onChanged();
            throw error;
          }
          void logUserActivity({
            userId: user.id,
            userName: user.name,
            userEmail: user.email,
            module: activityModule,
            action: activityAction,
            details: { project: projectName, stage: stageName, reason: choice.reason },
            recordId: chosen.id,
            recordRef: about.record,
          });
          toast({ title: `${about.record.charAt(0).toUpperCase()}${about.record.slice(1)} assigned`, description: `It waits at ${stageName}.` });
          setChosen(null);
          onChanged();
        }}
        onClose={() => setChosen(null)}
      />
    ) : null;

  return { waitingWith, dialog };
}
