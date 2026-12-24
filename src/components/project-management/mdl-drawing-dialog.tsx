"use client";

/**
 * The drawing editor: an item's own drawing, one of its sub-drawings, or a new sub-drawing, which is
 * only named and planned until the vendor's copy comes in.
 *
 * What is typed survives a save that fails and is asked about before it is thrown away. A save lays
 * the changes over the record as it is now (`saveDrawing`), so two people working on one drawing do
 * not undo each other. Files go up first; one that got through is not sent again on a second try, and
 * one that no record came to use is dropped when the dialog closes.
 */

import { useId, useState, type MouseEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Eye, Loader2, Plus, Save } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { MdlAssigneePicker } from "@/components/project-management/mdl-assignee-picker";
import { copyToShow, RoundBadges } from "@/components/project-management/mdl-drawing-details";
import type { ShownFile } from "@/components/project-management/mdl-file-preview";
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
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { loadPmChecks, usePmChecks } from "@/components/project-management/use-pm-checks";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useActivityLogger } from "@/hooks/useActivityLogger";
import { useToast } from "@/hooks/use-toast";
import { ACTIVITY_MODULES } from "@/lib/activity-modules";
import {
  computeMdlDrawingStage,
  countVisibleRevisions,
  formatMdlDate,
  isMdlApproved,
  isRevisionRejected,
  MDL_OVERALL_STATUSES,
  MDL_REVISION_ROUNDS,
  MDL_REVISION_STATUSES,
  type MdlDrawing,
  type MdlOverallStatus,
  type MdlRevision,
  type MdlRevisionStatus,
  type MdlSubDrawing,
} from "@/lib/mdl";
import type { PmCheckLevels } from "@/lib/project-management-checks";
import { isUploadCancelled, saveFailure } from "@/lib/project-management-mdl-files";
import { drawingCopies, stageBeside, unitLabel, type RoundCopy } from "@/lib/project-management-mdl-register";
import {
  approvalConcerns,
  drawingChanges,
  drawingFormChanged,
  drawingFormValues,
  drawingProblems,
  drawingWarnings,
  type DrawingFormValues,
} from "@/lib/project-management-mdl-save";
import {
  drawingFilePath,
  saveDrawing,
  type DrawingProject,
  type DrawingRow,
} from "@/lib/project-management-mdl-service";
import { cn } from "@/lib/utils";

/** What the editor is opened on. */
export interface DrawingTarget {
  row: DrawingRow;
  /** `null` for the item's own drawing. */
  sub: MdlSubDrawing | null;
  /** A sub-drawing that is not on the record yet. */
  isNew: boolean;
}

interface EditorProps {
  target: DrawingTarget;
  project: DrawingProject;
  /** Whether a live purchase order covers the item; it decides the drawing's stage. */
  hasPurchaseOrder: boolean;
  /** Edit on the register. Somebody who has only been assigned the drawing cannot hand it on. */
  mayEditRegister: boolean;
  /** 'YYYY-MM-DD' on the reader's calendar. */
  today: string;
  onOpenFile: (file: ShownFile) => void;
  /** With the item's record as stored now. */
  onSaved: (drawing: MdlDrawing) => void;
  onClose: () => void;
}

/** Radix's Select cannot hold an empty value. */
const NOT_RECORDED = "none";

type Messages = (field: string) => { error?: string; warning?: string };

/** One submission to the client. */
function RoundFields({
  formId,
  revision,
  file,
  copy,
  messages,
  disabled,
  onChange,
  onPick,
  onOpen,
}: {
  formId: string;
  revision: MdlRevision;
  /** Chosen for this round and not saved yet. */
  file: File | null;
  /** The round as it is stored, with what its file may be used for. */
  copy: RoundCopy | undefined;
  messages: Messages;
  disabled: boolean;
  onChange: (changes: Partial<MdlRevision>) => void;
  onPick: (file: File | null) => void;
  onOpen: (copy: RoundCopy) => void;
}) {
  const { round } = revision;
  const id = (field: string) => `${formId}-${field}-${round}`;
  const submitted = messages(`submissionDate-${round}`);
  const commented = messages(`commentsDate-${round}`);

  return (
    <li className="rounded-xl border border-border/60 p-3">
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <h4 className="mr-1 text-sm font-bold">{round}</h4>
        <RoundBadges status={revision.status} copy={copy} />
        {copy?.file ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ml-auto"
            aria-label={`Open the ${round} drawing`}
            onClick={() => onOpen(copy)}
          >
            <Eye className="mr-1.5 h-4 w-4" aria-hidden="true" /> Open
          </Button>
        ) : null}
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <MdlField id={id("submissionDate")} label="Submitted on" {...submitted}>
          <Input
            id={id("submissionDate")}
            type="date"
            disabled={disabled}
            value={revision.submissionDate ?? ""}
            onChange={(event) => onChange({ submissionDate: event.target.value })}
            {...fieldAria(id("submissionDate"), submitted)}
          />
        </MdlField>
        <div className="min-w-0 space-y-1.5">
          <p id={fieldLabelId(id("file"))} className="flex min-h-5 items-center text-sm font-medium leading-snug">
            Drawing sent
          </p>
          <MdlUploadField
            id={id("file")}
            kind="drawing"
            file={file}
            onPick={onPick}
            labelledBy={fieldLabelId(id("file"))}
            error={messages(`file-${round}`).error}
            disabled={disabled}
            replaces={copy?.file?.name}
          />
        </div>
        <MdlField id={id("status")} label="Status">
          <Select
            value={revision.status || NOT_RECORDED}
            disabled={disabled}
            onValueChange={(value) => onChange({ status: value === NOT_RECORDED ? undefined : (value as MdlRevisionStatus) })}
          >
            <SelectTrigger id={id("status")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NOT_RECORDED}>Not recorded</SelectItem>
              {MDL_REVISION_STATUSES.map((status) => (
                <SelectItem key={status} value={status}>
                  {status}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </MdlField>
        <MdlField id={id("commentsDate")} label="Comments received on" {...commented}>
          <Input
            id={id("commentsDate")}
            type="date"
            disabled={disabled}
            value={revision.commentsDate ?? ""}
            onChange={(event) => onChange({ commentsDate: event.target.value })}
            {...fieldAria(id("commentsDate"), commented)}
          />
        </MdlField>
        <MdlField id={id("comments")} label="Client’s comments" className="sm:col-span-2">
          <Textarea
            id={id("comments")}
            rows={2}
            disabled={disabled}
            value={revision.comments ?? ""}
            onChange={(event) => onChange({ comments: event.target.value })}
          />
        </MdlField>
      </div>
    </li>
  );
}

function DrawingEditor({
  target,
  project,
  hasPurchaseOrder,
  mayEditRegister,
  today,
  onOpenFile,
  onSaved,
  onClose,
}: EditorProps) {
  const formId = useId();
  const router = useRouter();
  const { user, users } = useAuth();
  const { toast } = useToast();
  const { log } = useActivityLogger(ACTIVITY_MODULES.PROJECT_MANAGEMENT);
  const returnFocus = useReturnFocus();

  const { row, sub, isNew } = target;
  const stored = isNew ? undefined : (sub ?? row.drawing);
  const item = String(row.item.Description ?? "").trim() || "Untitled item";
  const slNo = String(row.item["BOQ SL No"] ?? "").trim();
  const collection = sub?.collection?.receivedOn ? sub.collection : undefined;

  const [opened] = useState(() => drawingFormValues(stored));
  const [values, setValues] = useState(opened);
  const [files, setFiles] = useState<Record<string, File>>({});
  const [visibleRounds, setVisibleRounds] = useState(() => countVisibleRevisions(opened.revisions));
  // Messages wait for the first attempt to save, then follow what is typed.
  const [hasTried, setHasTried] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const uploads = useUploads();
  /** Settings › Checks: as the form opened, then as each save finds it. */
  const { checks } = usePmChecks();
  const [checksNow, setChecksNow] = useState<PmCheckLevels | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  /** Where to go once somebody agrees to lose what they changed. */
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);

  const pickedRounds = new Set(Object.keys(files));
  const problems = drawingProblems(values, { isSub: sub !== null, visibleRounds, pickedRounds });
  const warnings = isNew ? [] : drawingWarnings(values, today, pickedRounds);
  const messages: Messages = (field) => ({
    error: hasTried ? problems.find((problem) => problem.field === field)?.message : undefined,
    warning: warnings.find((warning) => warning.field === field)?.message,
  });
  const concerns = approvalConcerns(opened, values, {
    checks: checksNow ?? checks,
    userId: user?.id ?? "",
    pickedRounds,
  });
  const isRefused = concerns.some(({ level }) => level === "stop");

  const isDirty = pickedRounds.size > 0 || drawingFormChanged(opened, values);
  useUnsavedGuard(isDirty);

  const set = (changes: Partial<DrawingFormValues>) => setValues((current) => ({ ...current, ...changes }));
  const setRound = (round: string, changes: Partial<MdlRevision>) =>
    setValues((current) => ({
      ...current,
      revisions: current.revisions.map((revision) => (revision.round === round ? { ...revision, ...changes } : revision)),
    }));
  const pick = (round: string, file: File | null) =>
    setFiles((current) => {
      const next = { ...current };
      if (file) next[round] = file;
      else delete next[round];
      return next;
    });

  const leave = (go: () => void) => {
    if (isSaving) return;
    if (isDirty) setLeaving({ go });
    else go();
  };
  const requestClose = () => leave(onClose);

  const nameOf = (userId: string) =>
    users.find((person) => person.id === userId)?.name ??
    (userId === sub?.assignedToId ? sub.assignedToName : undefined) ??
    "Somebody no longer listed";

  /** Sends the files picked, and puts each one in its round. */
  const sendFiles = async (): Promise<MdlRevision[]> => {
    const picked = Object.entries(files);
    const stored = await uploads.send(
      picked.map(([round, file]) => ({
        file,
        path: drawingFilePath(project.globalProjectId, row.item.id, sub?.id ?? null, round, file.name),
      })),
    );
    const byRound = new Map(picked.map(([round], index) => [round, stored[index]]));
    return values.revisions.map((revision) => ({ ...revision, ...byRound.get(revision.round) }));
  };

  /** `isAccepted` once the person has been asked about a drawing they approve against a check. */
  const save = async (isAccepted = false) => {
    if (isSaving || !user) return;
    setHasTried(true);
    if (problems.length) {
      showField(`${formId}-${problems[0].field}`);
      return;
    }
    setIsSaving(true);
    try {
      const marksApproved = isMdlApproved(values.status) && values.status !== opened.status;
      const levels = marksApproved ? await loadPmChecks() : null;
      if (levels) {
        setChecksNow(levels);
        const found = approvalConcerns(opened, values, { checks: levels, userId: user.id, pickedRounds });
        const refusals = found.filter(({ level }) => level === "stop");
        if (refusals.length || (found.length && !isAccepted)) {
          setIsSaving(false);
          if (!refusals.length) {
            setIsAsking(true);
            return;
          }
          toast({
            title: "This drawing cannot be approved",
            description: `${refusals.map(({ message }) => message).join(" ")} Nothing was saved.`,
            variant: "destructive",
          });
          showField(`${formId}-status`);
          return;
        }
      }
      const edited = { ...values, revisions: await sendFiles() };
      const saved = await saveDrawing({
        projectId: project.globalProjectId,
        item: { id: row.item.id, slNo },
        subId: sub?.id ?? null,
        isNew,
        opened,
        edited,
        assigneeName: values.assignedToId ? users.find((person) => person.id === values.assignedToId)?.name : undefined,
        by: { id: user.id, name: user.name },
        mayEditRegister,
        checks: levels,
        today,
      });

      uploads.settle(Object.values(files));

      const label = unitLabel({ sub, title: saved.after.title, item });
      const isFirst = isNew || !stored;
      void log(
        isFirst ? "Add Drawing" : "Update Drawing",
        { project: project.projectName, item, drawing: label, changes: drawingChanges(saved.before, saved.after, nameOf) },
        {
          recordId: sub ? `${row.item.id}:${sub.id}` : row.item.id,
          recordRef: saved.after.drawingNo || saved.after.docNo || label,
          projectId: project.id,
          actionType: isFirst ? "CREATE" : "UPDATE",
        },
      );
      toast({ title: isNew ? "Sub-drawing added" : "Drawing saved", description: label });
      onSaved(saved.drawing);
    } catch (error) {
      if (isUploadCancelled(error)) {
        toast({ title: "Upload stopped", description: "Nothing was saved. What you typed is still here." });
      } else {
        console.error("Failed to save a drawing:", error);
        toast({
          title: "The drawing was not saved",
          description: `${saveFailure(error, "Check the internet, then save again.")} What you typed is still here.`,
          variant: "destructive",
        });
      }
      setIsSaving(false);
      uploads.clear();
    }
  };

  const copies = drawingCopies(stored);
  const shownUnit = { sub, title: opened.title, item, status: stored?.status ?? "Pending" } as const;
  const openCopy = (label: string, copy: Pick<RoundCopy, "state" | "file">) => {
    if (copy.file) onOpenFile(copyToShow(shownUnit, { label, state: copy.state, file: copy.file }));
  };
  const vendorCopy = copies.vendor[0];
  const stage = sub && !isNew ? computeMdlDrawingStage(sub, hasPurchaseOrder) : null;
  // Once it has gone to the client, the stage is the client's side of it, not the vendor's.
  const vendorStage = stage && stageBeside({ stage, status: sub?.status ?? "Pending" });
  const lastRound = values.revisions[visibleRounds - 1];
  const canAddRound = visibleRounds < MDL_REVISION_ROUNDS.length;
  const drawingPage = `/project-management/drawing?project=${encodeURIComponent(project.id)}`;
  const drawingPageLink = (
    <Link
      href={drawingPage}
      className="font-medium text-primary underline underline-offset-2"
      onClick={(event: MouseEvent) => {
        if (!isDirty) return;
        event.preventDefault();
        leave(() => router.push(drawingPage));
      }}
    >
      Drawing page
    </Link>
  );
  const id = (field: string) => `${formId}-${field}`;
  const status = messages("status");

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && requestClose()}>
        <DialogContent
          className={cn(PM_DIALOG.contentTall, "sm:max-w-3xl")}
          onCloseAutoFocus={returnFocus}
          onOpenAutoFocus={(event) => {
            if (isNew) return;
            // An existing drawing is read before it is changed, and a phone's keyboard would hide half of it.
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
        >
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle className="leading-snug [overflow-wrap:anywhere] sm:pr-4">
              {isNew ? "Add a sub-drawing" : sub ? sub.title || "Sub-drawing" : "Drawing details"}
            </DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">
              {slNo ? `BOQ SL No ${slNo} · ` : ""}
              {item}
            </DialogDescription>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "space-y-5")}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {sub ? (
                <>
                  <MdlField
                    id={id("title")}
                    label="Title"
                    required
                    tip={
                      isNew ? (
                        <>
                          A title is enough to start. Once a purchase order is placed for this item, the drawing appears
                          on the {drawingPageLink} to collect from the vendor. Then come back here to submit it to the
                          client and record the answer.
                        </>
                      ) : undefined
                    }
                    {...messages("title")}
                  >
                    <Input
                      id={id("title")}
                      value={values.title}
                      disabled={isSaving}
                      autoFocus={isNew}
                      placeholder="GA Drawing, Foundation Drawing"
                      className={fieldEdge(messages("title").error)}
                      onChange={(event) => set({ title: event.target.value })}
                      {...fieldAria(id("title"), messages("title"), true)}
                    />
                  </MdlField>
                  <MdlField
                    id={id("assignedTo")}
                    label="Assigned to"
                    tip="Whoever it is assigned to may update this sub-drawing. Giving it to somebody else needs the right MDL › Edit."
                  >
                    <MdlAssigneePicker
                      id={id("assignedTo")}
                      value={values.assignedToId}
                      storedName={sub.assignedToName}
                      labelledBy={fieldLabelId(id("assignedTo"))}
                      disabled={isSaving || !mayEditRegister}
                      onChange={(assignee) => set({ assignedToId: assignee?.id ?? "" })}
                    />
                  </MdlField>
                </>
              ) : null}
              <MdlField id={id("docNo")} label="Doc No.">
                <Input
                  id={id("docNo")}
                  value={values.docNo}
                  disabled={isSaving}
                  onChange={(event) => set({ docNo: event.target.value })}
                />
              </MdlField>
              <MdlField id={id("drawingNo")} label="Drawing No.">
                <Input
                  id={id("drawingNo")}
                  value={values.drawingNo}
                  disabled={isSaving}
                  onChange={(event) => set({ drawingNo: event.target.value })}
                />
              </MdlField>
              <MdlField id={id("plannedStartDate")} label="Planned start" required={!sub} {...messages("plannedStartDate")}>
                <Input
                  id={id("plannedStartDate")}
                  type="date"
                  value={values.plannedStartDate}
                  disabled={isSaving}
                  className={fieldEdge(messages("plannedStartDate").error)}
                  onChange={(event) => set({ plannedStartDate: event.target.value })}
                  {...fieldAria(id("plannedStartDate"), messages("plannedStartDate"), !sub)}
                />
              </MdlField>
              <MdlField id={id("plannedEndDate")} label="Planned end" required={!sub} {...messages("plannedEndDate")}>
                <Input
                  id={id("plannedEndDate")}
                  type="date"
                  min={values.plannedStartDate || undefined}
                  value={values.plannedEndDate}
                  disabled={isSaving}
                  className={fieldEdge(messages("plannedEndDate").error)}
                  onChange={(event) => set({ plannedEndDate: event.target.value })}
                  {...fieldAria(id("plannedEndDate"), messages("plannedEndDate"), !sub)}
                />
              </MdlField>
            </div>

            {stage ? (
              <section className="space-y-2.5 rounded-xl border border-border/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold">From the vendor</h3>
                  {vendorStage ? <StatusBadge status={vendorStage} tone={pmStatusTone(vendorStage)} /> : null}
                </div>
                {collection ? (
                  <>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <p className="min-w-0 flex-1 basis-[14rem] text-sm [overflow-wrap:anywhere]">
                        Received on {formatMdlDate(collection.receivedOn)}
                        {collection.vendorName ? ` from ${collection.vendorName}` : ""}
                        {collection.receivedByName ? `, recorded by ${collection.receivedByName}` : ""}
                        {collection.remark ? `. ${collection.remark}` : ""}
                      </p>
                      {vendorCopy?.file ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label="Open the vendor’s drawing"
                          onClick={() => openCopy("Vendor copy", vendorCopy)}
                        >
                          <Eye className="mr-1.5 h-4 w-4" aria-hidden="true" /> Open
                        </Button>
                      ) : null}
                    </div>
                    {isMdlApproved(values.status) ? null : (
                      <div className="space-y-2.5 border-t pt-2.5">
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id={id("recollect")}
                            checked={values.recollectFromVendor}
                            disabled={isSaving}
                            onCheckedChange={(state) => set({ recollectFromVendor: state === true })}
                          />
                          <label htmlFor={id("recollect")} className="cursor-pointer py-2 text-sm font-medium">
                            Needs a fresh drawing from the vendor
                          </label>
                          <InfoTip label="About a fresh drawing" className="hr-inline-action">
                            Tick this when the rejection cannot be answered with the copy already held. The drawing goes
                            back on the Drawing page to be collected again. Approving the drawing clears it.
                          </InfoTip>
                        </div>
                        {values.recollectFromVendor ? (
                          <MdlField id={id("recollectReason")} label="What the vendor has to correct">
                            <Input
                              id={id("recollectReason")}
                              value={values.recollectReason}
                              disabled={isSaving}
                              onChange={(event) => set({ recollectReason: event.target.value })}
                            />
                          </MdlField>
                        ) : null}
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Not collected yet. The vendor’s copy is recorded on the {drawingPageLink}.
                  </p>
                )}
              </section>
            ) : null}

            {isNew ? null : (
              <>
                <section className="space-y-2.5">
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-sm font-bold">Submissions to the client</h3>
                    <InfoTip label="About submissions" className="hr-inline-action">
                      Leave this empty while the drawing is only planned. Once a round goes to the client, attach the
                      drawing that went with it.
                    </InfoTip>
                  </div>
                  <ol className="space-y-3">
                    {values.revisions.slice(0, visibleRounds).map((revision) => (
                      <RoundFields
                        key={revision.round}
                        formId={formId}
                        revision={revision}
                        file={files[revision.round] ?? null}
                        copy={copies.rounds.find((copy) => copy.round === revision.round)}
                        messages={messages}
                        disabled={isSaving}
                        onChange={(changes) => setRound(revision.round, changes)}
                        onPick={(file) => pick(revision.round, file)}
                        onOpen={(copy) => openCopy(copy.round, copy)}
                      />
                    ))}
                  </ol>
                  {canAddRound ? (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isSaving || !isRevisionRejected(lastRound)}
                        onClick={() => setVisibleRounds((count) => Math.min(count + 1, MDL_REVISION_ROUNDS.length))}
                      >
                        <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        Add {MDL_REVISION_ROUNDS[visibleRounds]}
                      </Button>
                      {isRevisionRejected(lastRound) ? null : (
                        <p className="text-xs text-muted-foreground">
                          {MDL_REVISION_ROUNDS[visibleRounds]} opens once {lastRound?.round} is Rejected or Resubmission
                          Required.
                        </p>
                      )}
                    </div>
                  ) : null}
                </section>

                <section className="space-y-2.5">
                  <h3 className="text-sm font-bold">Result</h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <MdlField id={id("status")} label="Overall status" {...status}>
                      <Select
                        value={values.status}
                        disabled={isSaving}
                        onValueChange={(next) => set({ status: next as MdlOverallStatus })}
                      >
                        <SelectTrigger
                          id={id("status")}
                          className={fieldEdge(isRefused ? "refused" : undefined)}
                          aria-invalid={isRefused || undefined}
                          aria-describedby={
                            [status.warning ? `${id("status")}-message` : "", concerns.length ? id("approval") : ""]
                              .filter(Boolean)
                              .join(" ") || undefined
                          }
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {MDL_OVERALL_STATUSES.map((option) => (
                            <SelectItem key={option} value={option}>
                              {option}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </MdlField>
                    <MdlField id={id("approveDate")} label="Approved on" {...messages("approveDate")}>
                      <Input
                        id={id("approveDate")}
                        type="date"
                        value={values.approveDate}
                        disabled={isSaving}
                        onChange={(event) => set({ approveDate: event.target.value })}
                        {...fieldAria(id("approveDate"), messages("approveDate"))}
                      />
                    </MdlField>
                    {concerns.length ? (
                      <ul id={id("approval")} role="status" className="space-y-1.5 sm:col-span-2">
                        {concerns.map(({ check, level, message }) => (
                          <li
                            key={check}
                            className={cn(
                              "flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm",
                              level === "stop"
                                ? "border-rose-200 bg-rose-50 text-rose-800"
                                : "border-amber-200 bg-amber-50 text-amber-900",
                            )}
                          >
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>{message}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    <MdlField id={id("remark")} label="Remark" className="sm:col-span-2">
                      <Textarea
                        id={id("remark")}
                        rows={3}
                        value={values.remark}
                        disabled={isSaving}
                        onChange={(event) => set({ remark: event.target.value })}
                      />
                    </MdlField>
                  </div>
                </section>
              </>
            )}
          </div>

          {hasTried && problems.length && !isSaving ? (
            <p className="flex items-start gap-1.5 text-sm font-medium text-rose-600" role="status">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {problems.length === 1 ? "One field needs correcting." : `${problems.length} fields need correcting.`}
            </p>
          ) : null}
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
              ) : isNew ? (
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              ) : (
                <Save className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {isSaving ? "Saving…" : isNew ? "Add sub-drawing" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title="Approve this drawing all the same?"
        description={concerns.map(({ message }) => message).join(" ")}
        confirmLabel="Save as approved"
        cancelLabel="Keep editing"
        // Closed straight away: the progress is shown in the editor underneath.
        onConfirm={() => void save(true)}
      />
      <ConfirmDialog
        open={leaving !== null}
        onOpenChange={(open) => !open && setLeaving(null)}
        title="Leave without saving?"
        description="What you changed on this drawing will be lost."
        confirmLabel="Leave without saving"
        cancelLabel="Keep editing"
        destructive
        onConfirm={() => leaving?.go()}
      />
    </>
  );
}

/** One per page: `target` says which drawing is being edited. */
export function MdlDrawingDialog({ target, ...props }: Omit<EditorProps, "target"> & { target: DrawingTarget | null }) {
  return target ? (
    <DrawingEditor key={`${target.row.item.id}:${target.sub?.id ?? ""}`} target={target} {...props} />
  ) : null;
}
