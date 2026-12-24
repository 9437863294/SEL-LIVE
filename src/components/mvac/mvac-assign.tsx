"use client";

/**
 * Gives MVAC certificates that nobody can move on to somebody, from a stage's page or the dashboard:
 * the questions are `AssignRecordDialog`'s, the write is `assignMvac`'s. With several to choose from,
 * it first asks which.
 */

import { useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { useMvacRegister } from "@/components/mvac/mvac-shell";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AssignRecordDialog } from "@/components/workflow/assign-record-dialog";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { mvacPlace, mvacPlaceText, type MvacDocLike } from "@/lib/project-management-mvac-dashboard";
import { assignMvac } from "@/lib/project-management-mvac-entries";
import type { SupplyRegisterRecord } from "@/lib/project-management-supply-register";
import { cn } from "@/lib/utils";

const runOf = (record: SupplyRegisterRecord): MvacDocLike => record.doc as unknown as MvacDocLike;

/** Mount it while somebody is choosing. */
export function MvacAssign({
  records,
  globalProjectId,
  projectName,
  onClose,
}: {
  /** The certificates that wait; the only one is opened at once. */
  records: readonly SupplyRegisterRecord[];
  globalProjectId: string;
  projectName: string;
  onClose: () => void;
}) {
  const { user, users } = useAuth();
  const { toast } = useToast();
  const { workflow, reload } = useMvacRegister();
  const [chosen, setChosen] = useState<SupplyRegisterRecord | null>(records.length === 1 ? records[0]! : null);
  if (!user) return null;

  if (!chosen) {
    return (
      <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
        <DialogContent className={PM_DIALOG.content}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle className="pr-8 leading-snug">Which certificate?</DialogTitle>
            <DialogDescription className="sr-only">The certificates that wait for somebody to act.</DialogDescription>
          </DialogHeader>
          <div className={cn(PM_DIALOG.body, "relative")}>
            <ul className="divide-y divide-border/60 rounded-2xl border border-border/60 bg-card">
              {records.map((record) => (
                <li key={record.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="break-words font-medium">{record.docNumber}</p>
                    <p className="truncate text-muted-foreground" title={record.itemLabel}>
                      {mvacPlaceText(mvacPlace(runOf(record), workflow), workflow)}
                      {record.itemLabel ? `: ${record.itemLabel}` : ""}
                    </p>
                  </div>
                  <Button type="button" size="sm" onClick={() => setChosen(record)}>
                    Assign
                    <span className="sr-only"> {record.docNumber}</span>
                  </Button>
                </li>
              ))}
            </ul>
          </div>
          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" className="only:col-span-2" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const place = mvacPlace(runOf(chosen), workflow);
  const stage = place.kind === "stage" ? workflow[place.index] : undefined;
  return (
    <AssignRecordDialog
      record={chosen.docNumber}
      description={chosen.itemLabel}
      stages={workflow.map((step) => ({ id: String(step.id), name: step.name }))}
      stageId={stage ? String(stage.id) : ""}
      stageName={stage?.name ?? (place.kind === "stranded" ? place.stage : "")}
      people={users}
      onAssign={async (choice) => {
        let stageName = "";
        try {
          ({ stageName } = await assignMvac({
            projectId: globalProjectId,
            record: chosen,
            steps: workflow,
            choice,
            people: users,
            actor: { id: user.id, name: user.name },
          }));
        } catch (error) {
          // Somebody else may have dealt with it: the figures behind the dialog have to show that.
          void reload();
          throw error;
        }
        void logUserActivity({
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          module: "Project Management",
          action: "Assign MVAC",
          details: {
            project: projectName,
            docNumber: chosen.docNumber,
            step: stageName,
            reason: choice.reason,
            docId: chosen.id,
          },
          recordId: chosen.id,
          recordRef: chosen.docNumber,
        });
        toast({ title: `${chosen.docNumber} assigned`, description: `It waits at ${stageName}.` });
        onClose();
        void reload();
      }}
      onClose={onClose}
    />
  );
}
