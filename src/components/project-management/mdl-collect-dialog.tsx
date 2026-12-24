"use client";

/**
 * Recording the copy of a drawing the vendor handed over: the first one, a fresh one asked for after
 * the client sent the last back, or a change to what was recorded.
 *
 * As in the drawing editor, what is typed survives a save that fails, a file that got through is not
 * sent again on the next try, and one no record came to use is dropped when the dialog closes. A copy
 * that is replaced stays on the drawing's record, marked as not to be used.
 */

import { useId, useState } from "react";
import { Eye, Loader2, RotateCcw, Truck } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { copyToShow, type DrawingUnitRow } from "@/components/project-management/mdl-drawing-details";
import { CopyStateBadge, FileFamilyIcon, type ShownFile } from "@/components/project-management/mdl-file-preview";
import {
  fieldAria,
  fieldEdge,
  fieldLabelId,
  MdlField,
  showField,
  useReturnFocus,
} from "@/components/project-management/mdl-form-kit";
import { MdlUploadField, MdlUploadProgress, useUploads } from "@/components/project-management/mdl-upload-field";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useActivityLogger } from "@/hooks/useActivityLogger";
import { useToast } from "@/hooks/use-toast";
import { ACTIVITY_MODULES } from "@/lib/activity-modules";
import { formatMdlDate, type MdlDrawing, type MdlSubDrawing } from "@/lib/mdl";
import { isUploadCancelled, saveFailure } from "@/lib/project-management-mdl-files";
import { unitLabel, vendorCopyOf, type CollectionStep } from "@/lib/project-management-mdl-register";
import {
  collectionChanges,
  collectionFormValues,
  collectionProblems,
  collectionWarnings,
  needsVendorFile,
  type CollectionValues,
} from "@/lib/project-management-mdl-save";
import { collectDrawing, drawingFilePath, type DrawingProject } from "@/lib/project-management-mdl-service";
import { cn } from "@/lib/utils";

/** What the dialog is opened on. */
export interface CollectTarget {
  unit: DrawingUnitRow;
  sub: MdlSubDrawing;
  step: CollectionStep;
}

interface CollectProps {
  target: CollectTarget;
  project: DrawingProject;
  /** 'YYYY-MM-DD' on the reader's calendar. */
  today: string;
  onOpenFile: (file: ShownFile) => void;
  /** With the item's record as stored now. */
  onSaved: (drawing: MdlDrawing) => void;
  onClose: () => void;
}

const TITLE: Record<CollectionStep, string> = {
  collect: "Collect the drawing",
  recollect: "Collect the fresh drawing",
  update: "Update the collection",
};
const SAVED: Record<CollectionStep, string> = {
  collect: "Drawing collected",
  recollect: "Fresh drawing collected",
  update: "Collection updated",
};

function CollectForm({ target, project, today, onOpenFile, onSaved, onClose }: CollectProps) {
  const formId = useId();
  const { user } = useAuth();
  const { toast } = useToast();
  const { log } = useActivityLogger(ACTIVITY_MODULES.PROJECT_MANAGEMENT);
  const returnFocus = useReturnFocus();

  const { unit, sub, step } = target;
  const label = unitLabel(unit);
  const asked = sub.recollectionRequested;
  const held = vendorCopyOf(unit);
  const needsFile = needsVendorFile(sub);

  const [opened] = useState(() => collectionFormValues(sub, unit.vendorNames, today));
  const [values, setValues] = useState(opened);
  const [file, setFile] = useState<File | null>(null);
  // Messages wait for the first attempt to save, then follow what is typed.
  const [hasTried, setHasTried] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const uploads = useUploads();
  const [isLeaving, setIsLeaving] = useState(false);

  const problems = collectionProblems(values, { needsFile, hasFile: file !== null });
  const warnings = collectionWarnings(values, sub, today);
  const messages = (field: string) => ({
    error: hasTried ? problems.find((problem) => problem.field === field)?.message : undefined,
    warning: warnings.find((warning) => warning.field === field)?.message,
  });
  const isDirty =
    file !== null ||
    values.receivedOn !== opened.receivedOn ||
    values.vendorName !== opened.vendorName ||
    values.remark !== opened.remark;
  useUnsavedGuard(isDirty);

  const set = (changes: Partial<CollectionValues>) => setValues((current) => ({ ...current, ...changes }));
  const requestClose = () => {
    if (isSaving) return;
    if (isDirty) setIsLeaving(true);
    else onClose();
  };

  const save = async () => {
    if (isSaving || !user) return;
    setHasTried(true);
    if (problems.length) {
      showField(`${formId}-${problems[0].field}`);
      return;
    }
    if (step === "update" && !isDirty) {
      onClose();
      return;
    }
    setIsSaving(true);
    try {
      const picked = file ? [file] : [];
      const [stored] = await uploads.send(
        picked.map((entry) => ({
          file: entry,
          path: drawingFilePath(project.globalProjectId, unit.row.item.id, sub.id, "vendor", entry.name),
        })),
      );
      const saved = await collectDrawing({
        projectId: project.globalProjectId,
        itemId: unit.row.item.id,
        subId: sub.id,
        values: { ...values, ...(stored ? { file: stored } : {}) },
        by: { id: user.id, name: user.name },
      });
      uploads.settle(picked);

      void log(
        step === "update" ? "Update Drawing Collection" : "Collect Drawing",
        { project: project.projectName, item: unit.item, drawing: label, changes: collectionChanges(saved.before, saved.after) },
        {
          recordId: unit.id,
          recordRef: unit.drawingNo || unit.docNo || label,
          projectId: project.id,
          actionType: "UPDATE",
        },
      );
      toast({
        title: SAVED[step],
        description: step === "update" ? label : "Review it on the Master Drawing List, then submit it to the client.",
      });
      onSaved(saved.drawing);
    } catch (error) {
      if (isUploadCancelled(error)) {
        toast({ title: "Upload stopped", description: "Nothing was saved. What you entered is still here." });
      } else {
        console.error("Failed to record a drawing's collection:", error);
        toast({
          title: "The drawing was not recorded as collected",
          description: `${saveFailure(error, "Check the internet, then save again.")} What you entered is still here.`,
          variant: "destructive",
        });
      }
      setIsSaving(false);
      uploads.clear();
    }
  };

  const id = (field: string) => `${formId}-${field}`;
  const vendors = [...new Set([...unit.vendorNames, opened.vendorName].filter(Boolean))];

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && requestClose()}>
        <DialogContent className={cn(PM_DIALOG.contentTall, "sm:max-w-xl")} onCloseAutoFocus={returnFocus}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle className="leading-snug sm:pr-4">{TITLE[step]}</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">
              {[label, unit.item].filter(Boolean).join(" · ")}
            </DialogDescription>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "space-y-4")}>
            {asked ? (
              <p className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">
                <RotateCcw className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="[overflow-wrap:anywhere]">
                  A fresh copy was asked for on {formatMdlDate(asked.requestedOn)}
                  {asked.afterRound ? `, after ${asked.afterRound}` : ""}
                  {asked.requestedByName ? `, by ${asked.requestedByName}` : ""}
                  {asked.reason ? `: ${asked.reason}` : "."}
                </span>
              </p>
            ) : null}

            {held ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border/60 bg-muted/30 px-3 py-2.5">
                <FileFamilyIcon name={held.file.name} />
                <div className="min-w-0 flex-1 basis-[12rem]">
                  <p className="truncate text-sm font-semibold" title={held.file.name}>
                    {held.file.name}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-muted-foreground">Received {formatMdlDate(sub.collection?.receivedOn)}</span>
                    <CopyStateBadge state={held.state} />
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label="Open the copy on record"
                  onClick={() => onOpenFile(copyToShow(unit, held))}
                >
                  <Eye className="mr-1.5 h-4 w-4" aria-hidden="true" /> Open
                </Button>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <MdlField id={id("receivedOn")} label="Received on" required {...messages("receivedOn")}>
                <Input
                  id={id("receivedOn")}
                  type="date"
                  value={values.receivedOn}
                  disabled={isSaving}
                  className={fieldEdge(messages("receivedOn").error)}
                  onChange={(event) => set({ receivedOn: event.target.value })}
                  {...fieldAria(id("receivedOn"), messages("receivedOn"), true)}
                />
              </MdlField>
              <MdlField id={id("vendorName")} label="Received from">
                {vendors.length > 1 ? (
                  <Select value={values.vendorName} disabled={isSaving} onValueChange={(vendorName) => set({ vendorName })}>
                    <SelectTrigger id={id("vendorName")} className="text-left">
                      <SelectValue placeholder="Choose the vendor" />
                    </SelectTrigger>
                    <SelectContent>
                      {vendors.map((name) => (
                        <SelectItem key={name} value={name}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    id={id("vendorName")}
                    value={values.vendorName}
                    disabled={isSaving}
                    onChange={(event) => set({ vendorName: event.target.value })}
                  />
                )}
              </MdlField>
              <div className="min-w-0 space-y-1.5 sm:col-span-2">
                <div className="flex min-h-5 items-center gap-1.5">
                  <p id={fieldLabelId(id("file"))} className="text-sm font-medium leading-snug">
                    {step === "recollect" ? "Fresh drawing" : held ? "New copy of the drawing" : "Drawing from the vendor"}
                    {needsFile ? (
                      <>
                        <span className="ml-0.5 text-rose-600" aria-hidden="true">
                          *
                        </span>
                        <span className="sr-only"> (required)</span>
                      </>
                    ) : null}
                  </p>
                  <InfoTip label="About the drawing file" className="hr-inline-action -my-2">
                    {held
                      ? "The copy already held stays on the drawing’s record, marked as superseded, so it can still be looked up."
                      : "Attach the file the vendor sent. It is then reviewed and submitted to the client from the Master Drawing List."}
                  </InfoTip>
                </div>
                <MdlUploadField
                  id={id("file")}
                  kind="drawing"
                  file={file}
                  onPick={setFile}
                  labelledBy={fieldLabelId(id("file"))}
                  error={messages("file").error}
                  disabled={isSaving}
                  replaces={step === "update" ? held?.file.name : undefined}
                />
              </div>
              <MdlField id={id("remark")} label="Note" className="sm:col-span-2">
                <Textarea
                  id={id("remark")}
                  rows={2}
                  value={values.remark}
                  disabled={isSaving}
                  placeholder="Partial set, sheet 3 to follow"
                  onChange={(event) => set({ remark: event.target.value })}
                />
              </MdlField>
            </div>
          </div>

          {uploads.sent !== null ? (
            <MdlUploadProgress sent={uploads.sent} label="Sending the drawing…" onCancel={uploads.stop} />
          ) : null}

          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" disabled={isSaving} onClick={requestClose}>
              Cancel
            </Button>
            <Button type="button" disabled={isSaving} onClick={() => void save()}>
              {isSaving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Truck className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {isSaving ? "Saving…" : step === "update" ? "Save" : "Save collection"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={isLeaving}
        onOpenChange={setIsLeaving}
        title="Leave without saving?"
        description="What you entered for this drawing will be lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        destructive
        onConfirm={onClose}
      />
    </>
  );
}

/** One per page: `target` says which drawing is being collected. */
export function MdlCollectDialog({ target, ...props }: Omit<CollectProps, "target"> & { target: CollectTarget | null }) {
  return target ? <CollectForm key={target.unit.id} target={target} {...props} /> : null;
}
