"use client";

/**
 * Files on a supply document — the vendor's challan, the signed certificate, a photo of damaged
 * goods: choosing them on the form, adding them later from the register, and listing what is there.
 */

import { useState } from "react";
import { FileText, Loader2, Paperclip, Upload, X } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import {
  formatFileSize,
  uploadHint,
  uploadProblem,
} from "@/lib/project-management-mdl-files";
import type { SupplyLedgerStage } from "@/lib/project-management-supply-ledger";
import { attachSupplyFiles, uploadSupplyFile } from "@/lib/project-management-supply-records";
import {
  supplyAttachments,
  type SupplyAttachment,
  type SupplyRegisterRecord,
} from "@/lib/project-management-supply-register";
import type { SupplyActor } from "@/lib/project-management-supply-service";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { supplyFailure } from "@/components/project-management/supply-document-shared";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/* ── Files chosen but not yet on a document ─────────────────────────────────────────────────── */

export interface SupplyPickedFile {
  id: string;
  file: File;
  /** Percent sent, while it is being sent. */
  progress: number | null;
  /** What is wrong with it: a type or size that is not taken, or a send that failed. */
  problem: string;
  /** It can never be sent as it is; one that only failed to send is tried again on the next save. */
  refused: boolean;
  /** Set once it is in Storage, so a second try does not send it twice. */
  uploaded: SupplyAttachment | null;
}

export interface SupplyUploads {
  files: SupplyPickedFile[];
  /** A file that has to be taken off before anything can be saved. */
  hasRefused: boolean;
  add: (list: FileList | null) => void;
  remove: (id: string) => void;
  /** Sends whatever has not been sent and returns every file's record; throws if one failed. */
  sendAll: (actor: SupplyActor) => Promise<SupplyAttachment[]>;
}

export function useSupplyUploads(globalProjectId: string, stage: SupplyLedgerStage): SupplyUploads {
  const [files, setFiles] = useState<SupplyPickedFile[]>([]);

  const patch = (id: string, change: Partial<SupplyPickedFile>) =>
    setFiles((current) =>
      current.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)),
    );

  const add = (list: FileList | null) => {
    const stamp = Date.now();
    const picked = Array.from(list ?? []).map((file, index): SupplyPickedFile => {
      const problem = uploadProblem(file, "document") ?? "";
      return {
        id: `${stamp}-${index}`,
        file,
        progress: null,
        problem,
        refused: Boolean(problem),
        uploaded: null,
      };
    });
    if (picked.length) setFiles((current) => [...current, ...picked]);
  };

  const remove = (id: string) => setFiles((current) => current.filter((entry) => entry.id !== id));

  const sendAll = async (actor: SupplyActor): Promise<SupplyAttachment[]> => {
    const results = await Promise.all(
      files.map(async (entry) => {
        if (entry.uploaded) return entry.uploaded;
        patch(entry.id, { progress: 0, problem: "" });
        try {
          const uploaded = await uploadSupplyFile({
            globalProjectId,
            stage,
            file: entry.file,
            actor,
            onProgress: (progress) => patch(entry.id, { progress }),
          });
          patch(entry.id, { progress: null, uploaded });
          return uploaded;
        } catch (error) {
          console.error("A supply document file could not be uploaded:", error);
          patch(entry.id, { progress: null, problem: "Not uploaded. Save again to retry, or take it off." });
          return null;
        }
      }),
    );
    const sent = results.filter((entry): entry is SupplyAttachment => entry !== null);
    const missing = files.length - sent.length;
    if (missing > 0) {
      throw new Error(
        `${missing === 1 ? "1 file" : `${missing} files`} could not be uploaded, so nothing was saved. Check the internet and save again, or take ${missing === 1 ? "it" : "them"} off.`,
      );
    }
    return sent;
  };

  return { files, hasRefused: files.some((entry) => entry.refused), add, remove, sendAll };
}

export function SupplyFilePicker({
  uploads,
  disabled = false,
}: {
  uploads: SupplyUploads;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        {/* The label is the button: it opens the file box, or the camera on a phone. No `accept` on
            the box, which would hide files that are taken: every kind is, except a program, and
            `uploadProblem` says so. */}
        <label
          className={cn(
            "inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md border border-input bg-background px-3 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 hover:bg-accent max-sm:h-11 max-sm:flex-1",
            disabled && "pointer-events-none opacity-50",
          )}
        >
          <Paperclip className="h-4 w-4 shrink-0" aria-hidden="true" />
          Add files
          <input
            type="file"
            multiple
            className="sr-only"
            disabled={disabled}
            onChange={(event) => {
              uploads.add(event.target.files);
              // So that choosing the same file again is noticed.
              event.target.value = "";
            }}
          />
        </label>
        <InfoTip label="Which files can be added">{uploadHint("document")}.</InfoTip>
      </div>

      {uploads.files.length > 0 ? (
        <ul className="divide-y divide-border/60 rounded-lg border border-border/60">
          {uploads.files.map((entry) => (
            <li key={entry.id} className="flex items-center gap-2 px-3 py-1.5 text-sm">
              <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="truncate" title={entry.file.name}>
                  {entry.file.name}
                </p>
                {entry.problem ? (
                  <p className="text-xs text-rose-700" role="alert">
                    {entry.problem}
                  </p>
                ) : null}
                {entry.progress !== null ? (
                  <div
                    role="progressbar"
                    aria-label={`Uploading ${entry.file.name}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={entry.progress}
                    className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"
                  >
                    <div
                      className="h-full rounded-full bg-violet-600 transition-[width]"
                      style={{ width: `${entry.progress}%` }}
                    />
                  </div>
                ) : null}
              </div>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {entry.uploaded ? "Uploaded" : formatFileSize(entry.file.size)}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-9 w-9 shrink-0 text-muted-foreground"
                disabled={disabled || entry.progress !== null}
                onClick={() => uploads.remove(entry.id)}
                aria-label={`Take off ${entry.file.name}`}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/* ── Files already on a document ────────────────────────────────────────────────────────────── */

export function SupplyFileList({
  files,
  onRemove,
  disabled = false,
}: {
  files: readonly SupplyAttachment[];
  /** Only a draft's files can be taken off again. */
  onRemove?: (file: SupplyAttachment) => void;
  disabled?: boolean;
}) {
  return (
    <ul className="flex flex-wrap gap-2">
      {files.map((file) => (
        <li
          key={file.storagePath || file.url}
          className="flex min-w-0 max-w-full items-center rounded-lg border border-border/60 bg-card"
        >
          <a
            href={file.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-9 min-w-0 items-center gap-2 rounded-lg px-3 text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11"
          >
            <FileText className="h-4 w-4 shrink-0 text-violet-700" aria-hidden="true" />
            <span className="max-w-[16rem] truncate" title={file.name}>
              {file.name}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{formatFileSize(file.size)}</span>
          </a>
          {onRemove ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9 shrink-0 text-muted-foreground"
              disabled={disabled}
              onClick={() => onRemove(file)}
              aria-label={`Take off ${file.name}`}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Adds files to a document from the register, whatever its status. */
export function SupplyFilesDialog({
  stage,
  globalProjectId,
  record,
  actor,
  onClose,
  onSaved,
}: {
  stage: SupplyLedgerStage;
  globalProjectId: string;
  record: SupplyRegisterRecord;
  actor: SupplyActor;
  onClose: () => void;
  onSaved: (count: number) => void;
}) {
  const { toast } = useToast();
  const uploads = useSupplyUploads(globalProjectId, stage);
  const [isSaving, setIsSaving] = useState(false);
  const existing = supplyAttachments(record.doc);

  const handleSave = async () => {
    if (isSaving || !uploads.files.length || uploads.hasRefused) return;
    setIsSaving(true);
    try {
      const attachments = await uploads.sendAll(actor);
      await attachSupplyFiles({ globalProjectId, stage, docId: record.id, attachments, actor });
      onSaved(attachments.length);
    } catch (error) {
      console.error("Files could not be added to the supply document:", error);
      toast({
        title: "The files were not added",
        description: supplyFailure(error, "Check the internet, then try again.").text,
        variant: "destructive",
      });
      setIsSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !isSaving && onClose()}>
      <DialogContent
        className={PM_DIALOG.content}
        onInteractOutside={(event) => {
          if (uploads.files.length) event.preventDefault();
        }}
      >
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="break-words pr-8 leading-snug">Files on {record.docNumber}</DialogTitle>
        </DialogHeader>
        <div className={PM_DIALOG.body}>
          {existing.length ? <SupplyFileList files={existing} /> : null}
          <SupplyFilePicker uploads={uploads} disabled={isSaving} />
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={isSaving} onClick={onClose}>
            Close
          </Button>
          <Button
            type="button"
            disabled={isSaving || !uploads.files.length || uploads.hasRefused}
            onClick={() => void handleSave()}
          >
            {isSaving ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Upload className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            {isSaving ? "Uploading…" : "Upload"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
