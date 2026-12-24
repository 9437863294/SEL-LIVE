"use client";

/**
 * Adding files to the project's document library: one or several together, filed under a category and,
 * when they belong to one, linked to a BOQ item or an indent.
 *
 * As in the drawing forms, what was chosen survives a save that fails, a file that got through is not
 * sent again on the next try, and one no record came to use is dropped when the dialog closes.
 */

import { useId, useMemo, useState } from "react";
import { Link2, Loader2, Upload } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import type { Loading } from "@/components/project-management/mdl-data";
import {
  fieldAria,
  fieldEdge,
  fieldLabelId,
  MdlField,
  showField,
  useReturnFocus,
} from "@/components/project-management/mdl-form-kit";
import { plural } from "@/components/project-management/mdl-list-parts";
import { MdlFilesField, MdlUploadProgress, useUploads } from "@/components/project-management/mdl-upload-field";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useActivityLogger } from "@/hooks/useActivityLogger";
import { useToast } from "@/hooks/use-toast";
import { ACTIVITY_MODULES } from "@/lib/activity-modules";
import {
  DOCUMENT_CATEGORIES,
  DOCUMENT_LINK_TYPES,
  type DocumentCategory,
  type DocumentLinkType,
  type ProjectManagementDocument,
} from "@/lib/project-management-documents";
import {
  documentProblems,
  LINK_LABEL,
  nameKey,
  type DocumentFormValues,
  type LinkTarget,
} from "@/lib/project-management-mdl-documents";
import { isUploadCancelled, saveFailure } from "@/lib/project-management-mdl-files";
import { hasWords } from "@/lib/project-management-mdl-register";
import { addProjectDocuments, documentFilePath, type DrawingProject } from "@/lib/project-management-mdl-service";
import { cn } from "@/lib/utils";

/** What a document can be linked to, apart from nothing. */
export type LinkKind = Exclude<DocumentLinkType, "None">;

/** Enough to look through; typing narrows the rest. */
const SHOWN = 50;

const NOUN: Record<LinkKind, string> = { "BOQ Item": "BOQ item", Indent: "indent" };

/**
 * One BOQ item or indent, found by any of its words. The matches are listed in the form itself rather
 * than in a menu over it, so a long description can be read and the list scrolls under a finger.
 */
function TargetPicker({
  id,
  kind,
  targets,
  chosen,
  onChoose,
  error,
  disabled,
}: {
  id: string;
  kind: LinkKind;
  targets: Loading<LinkTarget[]>;
  chosen: DocumentFormValues["target"];
  onChoose: (target: LinkTarget | null) => void;
  error?: string;
  disabled: boolean;
}) {
  const [search, setSearch] = useState("");
  const noun = NOUN[kind];
  const matches = useMemo(
    () => (targets.data ?? []).filter((target) => hasWords(target.words, search)),
    [targets.data, search],
  );

  if (chosen) {
    return (
      <div id={id} tabIndex={-1} className="flex items-center gap-2 rounded-xl border bg-muted/30 py-1 pl-3 pr-1 text-sm">
        <Link2 className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="line-clamp-3 min-w-0 flex-1 [overflow-wrap:anywhere]" title={chosen.label}>
          {chosen.label}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          aria-label={`Choose another ${noun}`}
          onClick={() => onChoose(null)}
        >
          Change
        </Button>
      </div>
    );
  }
  if (targets.error && !targets.data) {
    return (
      <PmLoadError
        message={`The ${noun}s could not be read. ${targets.error}`}
        onRetry={targets.reload}
        retrying={targets.isFetching}
      />
    );
  }
  if (!targets.data) {
    return (
      <div role="status" className="space-y-2">
        <span className="sr-only">Reading the {noun}s…</span>
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  }
  if (!targets.data.length) {
    return <p className="rounded-xl border border-dashed px-3 py-4 text-sm text-muted-foreground">This project has no {noun}s yet.</p>;
  }
  return (
    <div className="space-y-2">
      <Input
        id={id}
        type="search"
        value={search}
        disabled={disabled}
        placeholder={kind === "Indent" ? "Indent number" : "SL No or description"}
        className={fieldEdge(error)}
        onChange={(event) => setSearch(event.target.value)}
        {...fieldAria(id, { error }, true)}
      />
      {matches.length ? (
        <div className="max-h-56 overflow-y-auto rounded-xl border">
          <ul className="divide-y">
            {matches.slice(0, SHOWN).map((target) => (
              <li key={target.id}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onChoose(target)}
                  className="flex min-h-10 w-full items-center px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                >
                  <span className="line-clamp-2 [overflow-wrap:anywhere]">{target.label}</span>
                </button>
              </li>
            ))}
          </ul>
          {matches.length > SHOWN ? (
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">
              Showing {SHOWN} of {matches.length.toLocaleString("en-IN")}. Type more to narrow it down.
            </p>
          ) : null}
        </div>
      ) : (
        <p role="status" className="rounded-xl border border-dashed px-3 py-4 text-sm text-muted-foreground">
          No {noun} matches this search.
        </p>
      )}
    </div>
  );
}

export function MdlDocumentDialog({
  project,
  category,
  names,
  targets,
  onNeedTargets,
  onAdded,
  onClose,
}: {
  project: DrawingProject;
  /** The category on screen when it was opened; "" when all of them were. */
  category: DocumentCategory | "";
  /** The file names already in the library, as `nameKey` makes them. */
  names: ReadonlySet<string>;
  targets: Record<LinkKind, Loading<LinkTarget[]>>;
  /** Somebody wants to link to one of these, so they have to be read. */
  onNeedTargets: (kind: LinkKind) => void;
  onAdded: (documents: ProjectManagementDocument[]) => void;
  onClose: () => void;
}) {
  const formId = useId();
  const { user } = useAuth();
  const { toast } = useToast();
  const { log } = useActivityLogger(ACTIVITY_MODULES.PROJECT_MANAGEMENT);
  const returnFocus = useReturnFocus();

  const [opened] = useState<DocumentFormValues>({ category, linkedType: "None", target: null, remarks: "" });
  const [values, setValues] = useState(opened);
  const [files, setFiles] = useState<File[]>([]);
  // Messages wait for the first attempt to save, then follow what is chosen.
  const [hasTried, setHasTried] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const uploads = useUploads();

  const problems = documentProblems(values, files.length);
  const errorOf = (field: string) => (hasTried ? problems.find((problem) => problem.field === field)?.message : undefined);
  const isDirty =
    files.length > 0 ||
    values.category !== opened.category ||
    values.linkedType !== opened.linkedType ||
    values.remarks.trim() !== "";
  useUnsavedGuard(isDirty);

  const id = (field: string) => `${formId}-${field}`;
  const set = (changes: Partial<DocumentFormValues>) => setValues((current) => ({ ...current, ...changes }));
  const requestClose = () => {
    if (isSaving) return;
    if (isDirty) setIsLeaving(true);
    else onClose();
  };

  const save = async () => {
    if (isSaving || !user) return;
    setHasTried(true);
    if (problems.length || !values.category) {
      if (problems.length) showField(id(problems[0].field));
      return;
    }
    const filed = values.category;
    setIsSaving(true);
    try {
      const stored = await uploads.send(
        files.map((file, place) => ({ file, path: documentFilePath(project.globalProjectId, filed, file.name, place) })),
      );
      const added = await addProjectDocuments({
        project,
        category: filed,
        values,
        files: files.map((file, place) => ({ file, stored: stored[place] })),
        by: { id: user.id, name: user.name },
      });
      uploads.settle(files);

      const correlationId = added.length > 1 ? added[0].id : undefined;
      for (const entry of added) {
        void log(
          "Upload Document",
          {
            project: project.projectName,
            category: filed,
            fileName: entry.fileName,
            ...(entry.linkedLabel ? { linkedTo: entry.linkedLabel } : {}),
          },
          { recordId: entry.id, recordRef: entry.fileName, projectId: project.id, actionType: "CREATE", correlationId },
        );
      }
      toast({
        title: added.length === 1 ? "Document uploaded" : `${plural(added.length, "document")} uploaded`,
        description: `Filed under ${filed}.`,
      });
      onAdded(added);
    } catch (error) {
      if (isUploadCancelled(error)) {
        toast({ title: "Upload stopped", description: "Nothing was saved. What you chose is still here." });
      } else {
        console.error("Failed to upload project documents:", error);
        toast({
          title: files.length === 1 ? "The document was not uploaded" : "The documents were not uploaded",
          description: `${saveFailure(error, "Check the internet, then upload again.")} What you chose is still here.`,
          variant: "destructive",
        });
      }
      setIsSaving(false);
      uploads.clear();
    }
  };

  const kind = values.linkedType === "None" ? null : values.linkedType;

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && requestClose()}>
        <DialogContent className={cn(PM_DIALOG.contentTall, "sm:max-w-2xl")} onCloseAutoFocus={returnFocus}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle>Upload documents</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">{project.projectName}</DialogDescription>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "space-y-4")}>
            <div className="min-w-0 space-y-1.5">
              <p id={fieldLabelId(id("files"))} className="text-sm font-medium leading-snug">
                Files
                <span className="ml-0.5 text-rose-600" aria-hidden="true">
                  *
                </span>
                <span className="sr-only"> (required)</span>
              </p>
              <MdlFilesField
                id={id("files")}
                kind="document"
                files={files}
                onChange={setFiles}
                noteOn={(file) => (names.has(nameKey(file.name)) ? "A file of this name is already in the library." : undefined)}
                labelledBy={fieldLabelId(id("files"))}
                error={errorOf("files")}
                disabled={isSaving}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <MdlField id={id("category")} label="Category" required error={errorOf("category")}>
                <Select
                  value={values.category}
                  disabled={isSaving}
                  onValueChange={(value) => set({ category: value as DocumentCategory })}
                >
                  <SelectTrigger
                    id={id("category")}
                    className={cn("text-left", fieldEdge(errorOf("category")))}
                    {...fieldAria(id("category"), { error: errorOf("category") }, true)}
                  >
                    <SelectValue placeholder="Choose a category" />
                  </SelectTrigger>
                  <SelectContent>
                    {DOCUMENT_CATEGORIES.map((value) => (
                      <SelectItem key={value} value={value}>
                        {value}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </MdlField>

              <MdlField
                id={id("linkedType")}
                label="Link to"
                tip="A document linked to a BOQ item is also listed on that item’s own page."
              >
                <Select
                  value={values.linkedType}
                  disabled={isSaving}
                  onValueChange={(value) => {
                    const linkedType = value as DocumentLinkType;
                    set({ linkedType, target: null });
                    if (linkedType !== "None") onNeedTargets(linkedType);
                  }}
                >
                  <SelectTrigger id={id("linkedType")} className="text-left">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {DOCUMENT_LINK_TYPES.map((value) => (
                      <SelectItem key={value} value={value}>
                        {LINK_LABEL[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </MdlField>

              {kind ? (
                <MdlField
                  id={id("target")}
                  label={LINK_LABEL[kind]}
                  required
                  error={errorOf("target")}
                  className="sm:col-span-2"
                >
                  <TargetPicker
                    key={kind}
                    id={id("target")}
                    kind={kind}
                    targets={targets[kind]}
                    chosen={values.target}
                    onChoose={(target) => set({ target: target ? { id: target.id, label: target.label } : null })}
                    error={errorOf("target")}
                    disabled={isSaving}
                  />
                </MdlField>
              ) : null}

              <MdlField
                id={id("remarks")}
                label={files.length > 1 ? "Remarks, the same for every file" : "Remarks"}
                className="sm:col-span-2"
              >
                <Textarea
                  id={id("remarks")}
                  rows={2}
                  value={values.remarks}
                  disabled={isSaving}
                  placeholder="Test certificates of batch 4"
                  onChange={(event) => set({ remarks: event.target.value })}
                />
              </MdlField>
            </div>
          </div>

          {uploads.sent !== null ? (
            <MdlUploadProgress sent={uploads.sent} label={`Sending ${plural(files.length, "file")}…`} onCancel={uploads.stop} />
          ) : null}

          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" disabled={isSaving} onClick={requestClose}>
              Cancel
            </Button>
            <Button type="button" disabled={isSaving} onClick={() => void save()}>
              {isSaving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {isSaving ? "Uploading…" : files.length > 1 ? `Upload ${files.length} files` : "Upload"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={isLeaving}
        onOpenChange={setIsLeaving}
        title="Leave without uploading?"
        description="The files you chose will not be added to the library."
        confirmLabel="Leave without uploading"
        cancelLabel="Keep editing"
        destructive
        onConfirm={onClose}
      />
    </>
  );
}
