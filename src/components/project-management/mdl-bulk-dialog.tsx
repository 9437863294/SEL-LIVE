"use client";

/**
 * One change to many drawings: who they are assigned to and when they are planned. Before anything is
 * written it says how many drawings will change, how many already read that way and which ones it
 * cannot touch and why, and then asks.
 */

import { useId, useState } from "react";
import { AlertTriangle, CheckCheck, Loader2 } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { MdlAssigneePicker, type Assignee } from "@/components/project-management/mdl-assignee-picker";
import type { DrawingUnitRow } from "@/components/project-management/mdl-drawing-details";
import { fieldAria, fieldEdge, fieldLabelId, MdlField, useReturnFocus } from "@/components/project-management/mdl-form-kit";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { useActivityLogger } from "@/hooks/useActivityLogger";
import { useToast } from "@/hooks/use-toast";
import { ACTIVITY_MODULES } from "@/lib/activity-modules";
import { formatMdlDate, type MdlDrawing } from "@/lib/mdl";
import { saveFailure } from "@/lib/project-management-mdl-files";
import { unitLabel } from "@/lib/project-management-mdl-register";
import { planBulkChange, type BulkDrawingChange } from "@/lib/project-management-mdl-save";
import { changeDrawings, type BulkItem, type DrawingProject } from "@/lib/project-management-mdl-service";
import { cn } from "@/lib/utils";

/** Items written so far, out of how many. */
interface BulkProgress {
  done: number;
  of: number;
}

const drawings = (total: number) => `${total.toLocaleString("en-IN")} drawing${total === 1 ? "" : "s"}`;

function BulkWindow({
  units,
  project,
  progress,
  onProgress,
  onChanged,
  onClose,
}: {
  /** The drawings ticked in the register. */
  units: DrawingUnitRow[];
  project: DrawingProject;
  progress: BulkProgress | null;
  onProgress: (progress: BulkProgress | null) => void;
  /** With the records written, and whether every drawing was reached. */
  onChanged: (records: MdlDrawing[], isComplete: boolean) => void;
  onClose: () => void;
}) {
  const formId = useId();
  const { user } = useAuth();
  const { toast } = useToast();
  const { log } = useActivityLogger(ACTIVITY_MODULES.PROJECT_MANAGEMENT);
  const returnFocus = useReturnFocus();

  const [isAssigning, setIsAssigning] = useState(false);
  const [assignee, setAssignee] = useState<Assignee | null>(null);
  const [plannedStartDate, setPlannedStartDate] = useState("");
  const [plannedEndDate, setPlannedEndDate] = useState("");
  const [isConfirming, setIsConfirming] = useState(false);

  const change: BulkDrawingChange = {
    ...(isAssigning ? { assignee } : {}),
    ...(plannedStartDate ? { plannedStartDate } : {}),
    ...(plannedEndDate ? { plannedEndDate } : {}),
  };
  const isEmpty = Object.keys(change).length === 0;
  const endError =
    plannedStartDate && plannedEndDate && plannedEndDate < plannedStartDate
      ? "The planned end date is before the planned start date."
      : undefined;
  const plan = planBulkChange(units, change);
  const reasons = new Map<string, number>();
  for (const { reason } of plan.refused) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);

  const words = [
    isAssigning ? (assignee ? `Assigned to ${assignee.name}` : "Taken off whoever they are assigned to") : "",
    plannedStartDate ? `Planned start ${formatMdlDate(plannedStartDate)}` : "",
    plannedEndDate ? `Planned end ${formatMdlDate(plannedEndDate)}` : "",
  ].filter(Boolean);

  const run = async () => {
    if (!user || progress) return;
    const byItem = new Map<string, BulkItem>();
    for (const unit of plan.apply) {
      const entry = byItem.get(unit.row.item.id) ?? { item: { id: unit.row.item.id, slNo: unit.slNo }, subIds: [], own: false };
      if (unit.sub) entry.subIds.push(unit.sub.id);
      else entry.own = true;
      byItem.set(unit.row.item.id, entry);
    }
    onProgress({ done: 0, of: byItem.size });
    // Every failure is counted in the result, so this does not throw.
    const result = await changeDrawings({
      projectId: project.globalProjectId,
      items: [...byItem.values()],
      change,
      by: { id: user.id, name: user.name },
      onProgress: (done) => onProgress({ done, of: byItem.size }),
    });
    onProgress(null);

    const missed = new Set(result.failed.map((entry) => entry.itemId));
    const correlationId = crypto.randomUUID();
    for (const unit of plan.apply) {
      if (missed.has(unit.row.item.id)) continue;
      const label = unitLabel(unit);
      void log(
        "Update Drawing",
        {
          project: project.projectName,
          item: unit.item,
          drawing: label,
          changes: {
            ...(isAssigning ? { assignedTo: { from: unit.assigneeName, to: assignee?.name ?? "" } } : {}),
            ...(plannedStartDate ? { plannedStartDate: { from: unit.plannedStartDate, to: plannedStartDate } } : {}),
            ...(plannedEndDate ? { plannedEndDate: { from: unit.plannedEndDate, to: plannedEndDate } } : {}),
          },
        },
        {
          recordId: unit.id,
          recordRef: unit.drawingNo || unit.docNo || label,
          projectId: project.id,
          actionType: "UPDATE",
          correlationId,
        },
      );
    }

    onChanged(result.drawings, result.failed.length === 0);
    if (result.failed.length) {
      console.error("Some drawings could not be changed:", result.failed);
      toast({
        title: result.changed ? `${drawings(result.changed)} changed, but not all` : "No drawing was changed",
        description: `${saveFailure(result.failed[0].error, "The connection may have dropped.")} The ones that were missed are still ticked: try them again.`,
        variant: "destructive",
      });
      return;
    }
    toast({ title: `${drawings(result.changed)} changed` });
    onClose();
  };

  const id = (field: string) => `${formId}-${field}`;

  return (
    <>
      <DialogContent className={PM_DIALOG.content} onCloseAutoFocus={returnFocus}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle>Change {drawings(units.length)}</DialogTitle>
          <DialogDescription>Fill in only what should change. The rest stays as it is.</DialogDescription>
        </DialogHeader>

        <div className={cn(PM_DIALOG.body, "space-y-4")}>
          <div className="space-y-2">
            <label className="flex min-h-9 w-fit cursor-pointer items-center gap-2 text-sm font-medium">
              <Checkbox
                checked={isAssigning}
                disabled={progress !== null}
                onCheckedChange={(state) => setIsAssigning(state === true)}
              />
              Change who they are assigned to
            </label>
            {isAssigning ? (
              <MdlField id={id("assignee")} label="Assigned to">
                <MdlAssigneePicker
                  id={id("assignee")}
                  value={assignee?.id ?? ""}
                  storedName={assignee?.name}
                  labelledBy={fieldLabelId(id("assignee"))}
                  disabled={progress !== null}
                  nobodyLabel="Nobody (unassigned)"
                  onChange={setAssignee}
                />
              </MdlField>
            ) : null}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <MdlField id={id("start")} label="Planned start">
              <Input
                id={id("start")}
                type="date"
                value={plannedStartDate}
                disabled={progress !== null}
                onChange={(event) => setPlannedStartDate(event.target.value)}
              />
            </MdlField>
            <MdlField id={id("end")} label="Planned end" error={endError}>
              <Input
                id={id("end")}
                type="date"
                min={plannedStartDate || undefined}
                value={plannedEndDate}
                disabled={progress !== null}
                className={fieldEdge(endError)}
                onChange={(event) => setPlannedEndDate(event.target.value)}
                {...fieldAria(id("end"), { error: endError })}
              />
            </MdlField>
          </div>

          {isEmpty || endError ? null : (
            <div className="space-y-1.5 rounded-xl border border-border/60 bg-muted/30 px-3 py-2.5 text-sm" role="status">
              <p>
                <b className="tabular-nums">{drawings(plan.apply.length)}</b> will change.
                {plan.same.length ? ` ${drawings(plan.same.length)} already read that way.` : ""}
              </p>
              {[...reasons].map(([reason, total]) => (
                <p key={reason} className="flex items-start gap-1.5 text-amber-700">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {drawings(total)} left out. {reason}.
                  </span>
                </p>
              ))}
            </div>
          )}

          {progress ? (
            <div className="space-y-1.5" role="status">
              <p className="text-sm">
                Changing item {Math.min(progress.done + 1, progress.of).toLocaleString("en-IN")} of{" "}
                {progress.of.toLocaleString("en-IN")}…
              </p>
              <Progress value={progress.of ? (progress.done / progress.of) * 100 : 0} className="h-2" aria-label="Drawings changed" />
            </div>
          ) : null}
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={progress !== null} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={isEmpty || Boolean(endError) || !plan.apply.length || progress !== null}
            onClick={() => setIsConfirming(true)}
          >
            {progress ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCheck className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            {progress ? "Changing…" : `Change ${isEmpty || endError ? "" : drawings(plan.apply.length)}`}
          </Button>
        </DialogFooter>
      </DialogContent>

      <ConfirmDialog
        open={isConfirming}
        onOpenChange={setIsConfirming}
        title={`Change ${drawings(plan.apply.length)}?`}
        description={`${words.join(". ")}. What they hold now is replaced.`}
        confirmLabel={`Change ${drawings(plan.apply.length)}`}
        // Closed straight away: the progress is shown in the dialog underneath.
        onConfirm={() => void run()}
      />
    </>
  );
}

export function MdlBulkDialog({
  units,
  onClose,
  ...rest
}: {
  /** `null` while closed. */
  units: DrawingUnitRow[] | null;
  project: DrawingProject;
  onChanged: (records: MdlDrawing[], isComplete: boolean) => void;
  onClose: () => void;
}) {
  // Held here so the dialog cannot be closed while the drawings are being written.
  const [progress, setProgress] = useState<BulkProgress | null>(null);
  return (
    <Dialog open={units !== null} onOpenChange={(open) => !open && !progress && onClose()}>
      {units ? (
        <BulkWindow units={units} progress={progress} onProgress={setProgress} onClose={onClose} {...rest} />
      ) : null}
    </Dialog>
  );
}
