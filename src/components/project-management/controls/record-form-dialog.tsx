"use client";

/**
 * Raising, editing, closing and reopening a record. One form, built from the register's fields and
 * the settings; what differs is what it opens with and how much of it shows — a new record folds
 * away the fields that are filled in as the work goes on, and closing asks only for what closing
 * needs.
 *
 * A save is refused when somebody else has saved the record meanwhile. What was typed stays on
 * screen, and is carried over to the newest copy when the person asks for it.
 */

import { Fragment, useId, useMemo, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, ChevronDown, Info, Loader2, RefreshCw } from "lucide-react";
import { ControlFilesField } from "@/components/project-management/controls/control-files";
import { Segmented, recordNoun, type ControlsData } from "@/components/project-management/controls/controls-ui";
import { FieldFrame, RecordField, RiskScoreLine, controlFieldId } from "@/components/project-management/controls/record-fields";
import { useControlFiles } from "@/components/project-management/controls/use-control-files";
import { useBackLayer } from "@/components/project-management/controls/use-controls-url";
import { useFocusReturn } from "@/components/project-management/controls/use-focus-return";
import { ControlsError, newControlRecordId } from "@/components/project-management/controls/use-controls-data";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { focusSettingsField } from "@/components/project-management/settings-form-kit";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  CONTROL_REGISTERS,
  controlSaveRights,
  validateControlRecord,
  type ControlAttachment,
  type ControlRecord,
  type ControlRegisterKey,
  type ControlRight,
} from "@/lib/project-management-controls";
import {
  CONTROL_FILES_MAX,
  CONTROL_FILE_MAX_BYTES,
  blankDraft,
  controlCategories,
  controlDraftNotes,
  controlFormFields,
  formatFileSize,
  isDraftChanged,
  openingDraft,
  parseDraftValues,
  rebaseControlDraft,
  type ControlDraft,
  type ControlFormField,
  type ControlFormMode,
} from "@/lib/project-management-controls-register";
import { cn } from "@/lib/utils";

/** Filled in as the work goes on; a new record folds them away. */
const LATER_FIELDS: readonly string[] = ["resolution", "rootCause", "correctiveAction", "preventiveAction", "actualDate", "lostDays"];
/** Text that other records of the project have usually said before. */
const SUGGESTED_FIELDS = ["location", "contractor"] as const;
const STATUS_ID = controlFieldId("status");

interface Failure {
  text: string;
  /** Loading the newest copy could put it right. */
  canReload?: boolean;
  /** Somebody has deleted the record; what was typed can become a new one. */
  isDeleted?: boolean;
}

const DELETED = "Somebody has deleted this record. What you typed is still here.";

const listed = (words: readonly string[]) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

function formWords(mode: ControlFormMode, register: ControlRegisterKey, number: string) {
  const noun = recordNoun(register);
  const isMilestone = register === "milestones";
  if (mode === "add") return { title: `Add ${noun}`, save: `Add ${noun}` };
  if (mode === "close") {
    return isMilestone
      ? { title: `Mark ${number} as achieved`, save: "Mark achieved" }
      : { title: `Close ${number}`, save: `Close ${noun}` };
  }
  return mode === "reopen" ? { title: `Reopen ${number}`, save: `Reopen ${noun}` } : { title: `Edit ${number}`, save: "Save" };
}

export function RecordFormDialog({
  data,
  register,
  mode,
  record,
  today,
  onClose,
  onSaved,
}: {
  data: ControlsData;
  register: ControlRegisterKey;
  mode: ControlFormMode;
  /** The record to work on; `null` for a new one. */
  record: ControlRecord | null;
  today: string;
  /** Closed without a save. */
  onClose: () => void;
  onSaved: (record: ControlRecord, mode: ControlFormMode) => void;
}) {
  const formId = useId();
  const { settings, rights } = data;
  const definition = CONTROL_REGISTERS[register];

  /** The copy of the record the next save builds on. */
  const [base, setBase] = useState(record);
  /** Given once, so pressing Save again after a lost reply does not raise the record twice. */
  const [newId] = useState(newControlRecordId);
  const kind: ControlFormMode = base ? mode : "add";
  const [opened, setOpened] = useState(() => openingDraft(register, mode, record, today));
  const [draft, setDraft] = useState<ControlDraft>(opened);
  /** Fields that were wrong before anybody typed: a short form shows them, or it could not be saved. */
  const [wrongAtOpening] = useState(() =>
    Object.keys(
      validateControlRecord(register, { status: opened.status, values: parseDraftValues(register, opened.values) }, settings),
    ),
  );

  const [hasTried, setHasTried] = useState(false);
  const [showsAll, setShowsAll] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [isRebasing, setIsRebasing] = useState(false);
  const [merged, setMerged] = useState<{ taken: string[]; kept: string[] } | null>(null);
  const [fileProblems, setFileProblems] = useState<string[]>([]);

  const uploads = useControlFiles({
    globalProjectId: data.project?.globalProjectId ?? "",
    register,
    onUploaded: (file) => setDraft((current) => ({ ...current, attachments: [...current.attachments, file] })),
  });

  const parsed = parseDraftValues(register, draft.values);
  const problems = validateControlRecord(register, { status: draft.status, values: parsed }, settings);
  const problemCount = Object.keys(problems).length;
  const notes = controlDraftNotes(register, draft.status, parsed, today);
  const fields = controlFormFields(register, settings, draft.status);
  const isChanged = isDraftChanged(register, opened, draft) || uploads.pending.length > 0;

  const categories = controlCategories(base ? [base] : [], settings.registers[register].categories);
  const suggestions = useMemo(() => {
    const said = (key: string) =>
      [...new Set(data.records.map((entry) => String(entry.values[key] ?? "").trim()).filter(Boolean))].slice(0, 60);
    return Object.fromEntries(SUGGESTED_FIELDS.map((key) => [key, said(key)]));
  }, [data.records]);

  /* ── Leaving ──────────────────────────────────────────────────────────────────────────────── */

  useUnsavedGuard(isChanged || isSaving);
  /** "Keep editing" puts the cursor back in the field it was in. */
  const rememberFocus = useFocusReturn(isAsking);
  const ask = () => {
    rememberFocus();
    setIsAsking(true);
  };
  const leave = useBackLayer(
    "form",
    true,
    () => {
      if (isSaving) return false;
      if (isChanged) {
        ask();
        return false;
      }
      onClose();
      return true;
    },
    "new",
  );
  const close = () => {
    leave();
    onClose();
  };
  const requestClose = () => {
    if (isSaving) return;
    if (isChanged) ask();
    else close();
  };

  /* ── Somebody else saved first ────────────────────────────────────────────────────────────── */

  if (isRebasing && !data.isReloading) {
    const latest = base ? data.records.find((entry) => entry.id === base.id) : undefined;
    setIsRebasing(false);
    if (data.hasFailed) {
      setFailure({ text: "The newest copy could not be loaded. Check the connection and try again.", canReload: true });
    } else if (base && latest) {
      const next = rebaseControlDraft(base, latest, draft);
      setBase(latest);
      setOpened(openingDraft(register, mode, latest, today));
      setDraft(next.draft);
      setFailure(null);
      setMerged({ taken: next.taken, kept: next.kept });
    } else {
      setFailure({ text: DELETED, isDeleted: true });
    }
  }
  const reloadAndKeep = () => {
    setIsRebasing(true);
    data.reload();
  };
  const keepAsNew = () => {
    const isEnded = definition.closed.includes(draft.status);
    const isOld = (file: ControlAttachment) => base?.attachments.some((entry) => entry.path === file.path) ?? false;
    setBase(null);
    setOpened(blankDraft(register, today));
    // The deleted record's own files went with it.
    setDraft({
      ...draft,
      status: isEnded ? definition.statuses[0]! : draft.status,
      attachments: draft.attachments.filter((file) => !isOld(file)),
    });
    setFailure(null);
    setMerged(null);
  };

  /* ── The fields ───────────────────────────────────────────────────────────────────────────── */

  const isFolded = ({ field, required, toClose }: ControlFormField) =>
    kind === "add"
      ? LATER_FIELDS.includes(field.key) && !required
      : kind !== "edit" && !toClose && !wrongAtOpening.includes(field.key);
  const folded = fields.filter(isFolded);
  const shown = fields.filter((entry) => !isFolded(entry));

  const setValue = (key: string, value: string) =>
    setDraft((current) => ({ ...current, values: { ...current.values, [key]: value } }));

  const drawField = ({ field, required }: ControlFormField) => (
    <Fragment key={field.key}>
      <RecordField
        field={field}
        required={required}
        value={draft.values[field.key] ?? ""}
        parsed={parsed[field.key] ?? null}
        ownerId={draft.ownerId}
        onChange={(value) => setValue(field.key, value)}
        onPerson={(person) => {
          setValue(field.key, person.name);
          setDraft((current) => ({ ...current, ownerId: person.ownerId }));
        }}
        categories={categories}
        suggestions={suggestions[field.key]}
        today={today}
        error={hasTried ? problems[field.key] : undefined}
        note={notes[field.key]}
        disabled={isSaving}
      />
      {field.key === "impact" ? (
        <RiskScoreLine probability={parsed.probability ?? null} impact={parsed.impact ?? null} />
      ) : null}
    </Fragment>
  );

  /* ── Status ───────────────────────────────────────────────────────────────────────────────── */

  const holds: Record<ControlRight, boolean> = { Add: rights.add, Edit: rights.edit, Close: rights.close };
  const canTake = (status: string) => controlSaveRights(register, base?.status ?? null, status).every((right) => holds[right]);
  const isEnd = (status: string) => definition.closed.includes(status);
  const statuses = kind === "reopen" ? definition.statuses.filter((status) => !isEnd(status)) : definition.statuses;
  const isEnding = isEnd(draft.status) && !(base && isEnd(base.status));
  // The short closing form also names what an older record never had, as it cannot be closed without it.
  const missing = isEnding
    ? fields.filter(({ field, required, toClose }) => (toClose || (kind === "close" && required)) && parsed[field.key] === null)
    : [];

  const endingNotice = isEnding && (missing.length > 0 || problemCount === 0) ? (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2 rounded-xl border px-3 py-2 text-[13px]",
        missing.length ? "border-amber-200 bg-amber-50 text-amber-800" : "border-emerald-200 bg-emerald-50 text-emerald-800",
      )}
    >
      {missing.length ? (
        <>
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            To {draft.status === "Achieved" ? "mark this achieved" : "close this"}, fill in{" "}
            {missing.map(({ field }, index) => (
              <Fragment key={field.key}>
                {index === 0 ? "" : index === missing.length - 1 ? " and " : ", "}
                <button
                  type="button"
                  className="hr-inline-action rounded font-bold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => focusSettingsField(controlFieldId(field.key))}
                >
                  {field.label}
                </button>
              </Fragment>
            ))}
            .
          </span>
        </>
      ) : (
        <>
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            Everything needed to {draft.status === "Achieved" ? "mark this achieved" : "close this"} is filled in.
          </span>
        </>
      )}
    </div>
  ) : null;

  const statusField =
    kind === "close" ? (
      endingNotice
    ) : (
      <div className="space-y-2">
        <FieldFrame
          id={STATUS_ID}
          label={kind === "reopen" ? "Reopen as" : "Status"}
          isGroup
          required
          help={
            statuses.every(canTake)
              ? undefined
              : "Closing a record, and reopening one that is closed, needs the Close right on Project Controls."
          }
          error={hasTried ? problems.status : undefined}
        >
          {({ labelledBy, describedBy }) => (
            <Segmented
              id={STATUS_ID}
              labelledBy={labelledBy}
              describedBy={describedBy}
              value={draft.status}
              options={statuses.map((status) => ({
                value: status,
                label: status,
                disabled: !canTake(status),
                title: canTake(status) ? undefined : "Needs the Close right",
              }))}
              onChange={(status) => setDraft((current) => ({ ...current, status }))}
              disabled={isSaving}
              itemClassName="px-2.5"
            />
          )}
        </FieldFrame>
        {endingNotice}
      </div>
    );

  /* ── Files ────────────────────────────────────────────────────────────────────────────────── */

  const addFiles = (files: File[]) => setFileProblems(uploads.add(files, draft.attachments.length));
  const filesField = (
    <FieldFrame
      id={controlFieldId("files")}
      label="Photos and files"
      isGroup
      help={`Up to ${CONTROL_FILES_MAX} photos, PDF, Word, Excel or text files, each up to ${formatFileSize(CONTROL_FILE_MAX_BYTES)}. Large photos are made smaller before they are sent.`}
    >
      {({ labelledBy }) => (
        <ControlFilesField
          files={draft.attachments}
          saved={base?.attachments ?? []}
          uploads={uploads}
          problems={fileProblems}
          onAdd={addFiles}
          onChange={(attachments) => setDraft((current) => ({ ...current, attachments }))}
          labelledBy={labelledBy}
          disabled={isSaving}
        />
      )}
    </FieldFrame>
  );

  /* ── Saving ───────────────────────────────────────────────────────────────────────────────── */

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (isSaving || isRebasing || uploads.isUploading) return;
    setHasTried(true);
    if (problemCount) {
      const order = [...(kind === "add" ? [] : ["status"]), ...shown.map(({ field }) => field.key), ...folded.map(({ field }) => field.key), "status"];
      const first = order.find((key) => problems[key]);
      if (first) {
        if (folded.some(({ field }) => field.key === first)) setShowsAll(true);
        focusSettingsField(controlFieldId(first));
      } else {
        // A field the settings hide holds something the rules refuse: say so, as nothing here shows it.
        setFailure({ text: Object.values(problems)[0]! });
      }
      return;
    }
    if (uploads.pending.length) {
      setFailure({ text: "A photo or file has not been sent. Try it again or remove it, then save." });
      return;
    }
    if (kind === "edit" && !isChanged) {
      close();
      return;
    }
    setIsSaving(true);
    setFailure(null);
    try {
      const saved = await data.saveRecord({
        existing: base,
        newId,
        register,
        status: draft.status,
        values: parsed,
        ownerId: draft.ownerId,
        attachments: draft.attachments,
      });
      uploads.settle(base?.attachments ?? [], saved.attachments);
      leave();
      onSaved(saved, kind);
    } catch (error) {
      if (error instanceof ControlsError) {
        setFailure(
          error.code === "deleted" ? { text: DELETED, isDeleted: true } : { text: error.message, canReload: error.code === "conflict" },
        );
      } else {
        console.error("Failed to save a Project Controls record:", error);
        uploads.release();
        setFailure({ text: "It could not be saved. What you typed is still here. Check the connection, then try again." });
      }
      setIsSaving(false);
    }
  };

  const words = formWords(kind, register, base?.number ?? "");
  const title = String(base?.values.title ?? "");

  return (
    <>
      <Dialog open onOpenChange={(open) => (open ? undefined : requestClose())}>
        <DialogContent
          minimisable={false}
          className={cn(PM_DIALOG.contentTall, "sm:max-w-3xl")}
          // A click beside the form would take what was typed with it.
          onInteractOutside={(event) => event.preventDefault()}
        >
          <DialogHeader className={cn(PM_DIALOG.header, "text-left")}>
            <DialogTitle className="leading-snug">{words.title}</DialogTitle>
            {title ? <DialogDescription className="line-clamp-2 [overflow-wrap:anywhere]">{title}</DialogDescription> : null}
          </DialogHeader>

          <form
            id={formId}
            noValidate
            onSubmit={(event) => void save(event)}
            onDragOver={(event) => {
              if (event.dataTransfer.types.includes("Files")) event.preventDefault();
            }}
            onDrop={(event) => {
              if (!event.dataTransfer.files.length) return;
              event.preventDefault();
              if (!isSaving) addFiles(Array.from(event.dataTransfer.files));
            }}
            className={cn(PM_DIALOG.bodyScroll, "space-y-4")}
          >
            {merged ? (
              <div role="status" className="space-y-0.5 rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-[13px] text-sky-800">
                <p className="font-semibold">This is now the newest copy, with your changes kept. Check it, then save.</p>
                {merged.taken.length ? <p>Changed by somebody else: {listed(merged.taken)}.</p> : null}
                {merged.kept.length ? <p>Changed by both of you, and left as you typed it: {listed(merged.kept)}.</p> : null}
              </div>
            ) : null}

            {kind === "add" ? null : statusField}
            {shown.length ? <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{shown.map(drawField)}</div> : null}
            {kind === "reopen" ? null : filesField}

            {folded.length ? (
              <div className="space-y-4">
                <button
                  type="button"
                  aria-expanded={showsAll}
                  onClick={() => setShowsAll((current) => !current)}
                  className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-xl border border-border/60 bg-muted/40 px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="shrink-0 font-semibold">{kind === "add" ? "Filled in later" : "All other fields"}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
                    {folded.map(({ field }) => field.label).join(", ")}
                  </span>
                  <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", showsAll && "rotate-180")} aria-hidden="true" />
                </button>
                {showsAll ? <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">{folded.map(drawField)}</div> : null}
              </div>
            ) : null}
            {kind === "add" ? statusField : null}
          </form>

          {failure ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 basis-48">{failure.text}</span>
              {failure.canReload ? (
                <Button type="button" variant="outline" size="sm" disabled={isRebasing} onClick={reloadAndKeep}>
                  <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", isRebasing && "animate-spin")} aria-hidden="true" />
                  {isRebasing ? "Reloading…" : "Reload and keep my changes"}
                </Button>
              ) : null}
              {failure.isDeleted && rights.add ? (
                <Button type="button" variant="outline" size="sm" onClick={keepAsNew}>
                  Make it a new {recordNoun(register)}
                </Button>
              ) : null}
            </div>
          ) : hasTried && problemCount ? (
            <p role="alert" className="flex items-center gap-2 text-sm font-medium text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              {problemCount === 1 ? "1 field still needs attention." : `${problemCount} fields still need attention.`}
            </p>
          ) : null}

          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" disabled={isSaving} onClick={requestClose}>
              Cancel
            </Button>
            <Button type="submit" form={formId} disabled={isSaving || isRebasing || uploads.isUploading || failure?.isDeleted}>
              {isSaving || uploads.isUploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {isSaving ? "Saving…" : uploads.isUploading ? "Sending files…" : words.save}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title="Close without saving?"
        description="What you typed has not been saved and will be lost."
        confirmLabel="Close without saving"
        cancelLabel="Keep editing"
        destructive
        onConfirm={close}
      />
    </>
  );
}
