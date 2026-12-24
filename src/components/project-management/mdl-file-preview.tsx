"use client";

/**
 * A stored drawing or document, opened inside the app: the file itself when the browser can show it,
 * otherwise a way to download it — and, above either, whether this copy may be built from. A file
 * that has gone from the file store says so, instead of opening a tab with an error code in it.
 */

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ExternalLink,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileX2,
  History,
  Info,
  PenTool,
  type LucideIcon,
} from "lucide-react";
import { useReturnFocus } from "@/components/project-management/mdl-form-kit";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import {
  fileFamily,
  fileTypeLabel,
  formatFileSize,
  previewKind,
  saveFailure,
  type FileFamily,
} from "@/lib/project-management-mdl-files";
import { COPY_STATE_LABEL, type CopyState, type StoredFile } from "@/lib/project-management-mdl-register";
import { findStoredFile, type StoredFileState } from "@/lib/project-management-mdl-service";
import { cn } from "@/lib/utils";

/** A stored file as the preview shows it. */
export interface ShownFile extends StoredFile {
  /** Whose file it is and which copy: "R1 · Foundation drawing". */
  caption: string;
  /** What this copy may be used for. Left out for a document that is not a drawing. */
  state?: CopyState;
  /** The client approved it with comments that still have to be followed. */
  hasComments?: boolean;
  /** Something to know before using it, for a file that has no `state`. */
  note?: string;
}

const STATE_TONE: Record<CopyState, StatusTone> = {
  approved: "success",
  latest: "warning",
  rejected: "danger",
  superseded: "danger",
  received: "neutral",
};

const STATE_ICON: Record<CopyState, LucideIcon> = {
  approved: CheckCircle2,
  latest: AlertTriangle,
  rejected: Ban,
  superseded: History,
  received: Info,
};

/** What a copy may be used for, in words with an icon: "Superseded, do not use". */
export function CopyStateBadge({ state, className }: { state: CopyState; className?: string }) {
  const Icon = STATE_ICON[state];
  return (
    <StatusBadge tone={STATE_TONE[state]} className={className}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      {COPY_STATE_LABEL[state]}
    </StatusBadge>
  );
}

const STATE_NOTE: Record<CopyState, { text: string; className: string }> = {
  approved: { text: "This is the approved copy. Work from this one.", className: "border-emerald-200 bg-emerald-50 text-emerald-800" },
  latest: {
    text: "This is the latest copy, but it is not approved yet. Do not build from it.",
    className: "border-amber-200 bg-amber-50 text-amber-900",
  },
  rejected: { text: "This copy was sent back. Do not use it.", className: "border-rose-200 bg-rose-50 text-rose-800" },
  superseded: {
    text: "A later copy has replaced this one. Do not use it.",
    className: "border-rose-200 bg-rose-50 text-rose-800",
  },
  received: {
    text: "This is the copy the vendor sent. The one submitted to the client is listed with the drawing.",
    className: "border-slate-200 bg-slate-50 text-slate-700",
  },
};

const FAMILY_ICON: Record<FileFamily, LucideIcon> = {
  pdf: FileText,
  image: FileImage,
  cad: PenTool,
  sheet: FileSpreadsheet,
  text: FileText,
  archive: FileArchive,
  other: FileText,
};

export function FileFamilyIcon({ name, className }: { name: string; className?: string }) {
  const Icon = FAMILY_ICON[fileFamily(name)];
  return <Icon className={cn("h-4 w-4 shrink-0 text-muted-foreground", className)} aria-hidden="true" />;
}

/** Phones and the app's own web view have no PDF viewer to put in a page. */
const showsPdf = () => typeof navigator !== "undefined" && navigator.pdfViewerEnabled !== false;

type Look = { attempt: number; found?: StoredFileState | null; error?: string };

function FileWindow({ file }: { file: ShownFile }) {
  const returnFocus = useReturnFocus();
  const [attempt, setAttempt] = useState(0);
  const [look, setLook] = useState<Look | null>(null);
  const [isBroken, setIsBroken] = useState(false);
  const { url: storedUrl, path } = file;

  useEffect(() => {
    let active = true;
    findStoredFile({ url: storedUrl, path }).then(
      (found) => {
        if (active) setLook({ attempt, found });
      },
      (error: unknown) => {
        console.error("Failed to look up a stored file:", error);
        if (active) setLook({ attempt, error: saveFailure(error, "Check the internet, then try again.") });
      },
    );
    return () => {
      active = false;
    };
  }, [attempt, storedUrl, path]);

  const isLooking = look?.attempt !== attempt;
  const url = look?.found?.url;
  const kind = previewKind(file.name);
  const type = fileTypeLabel(file.name);
  const canShow = !isBroken && (kind === "image" || (kind === "pdf" && showsPdf()));
  const note = file.state ? STATE_NOTE[file.state] : null;
  const NoteIcon = file.state ? STATE_ICON[file.state] : Info;

  return (
    <DialogContent className={cn(PM_DIALOG.contentTall, url && canShow && "sm:h-[90dvh]")} onCloseAutoFocus={returnFocus}>
      <DialogHeader className={PM_DIALOG.header}>
        <DialogTitle className="leading-snug [overflow-wrap:anywhere] sm:pr-4">{file.name}</DialogTitle>
        <DialogDescription>
          {[file.caption, type !== "—" ? type : "", look?.found?.size ? formatFileSize(look.found.size) : ""]
            .filter(Boolean)
            .join(" · ")}
        </DialogDescription>
      </DialogHeader>

      <div className={cn(PM_DIALOG.bodyScroll, "flex flex-col gap-3 space-y-0")}>
        {note ? (
          <p className={cn("flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium", note.className)}>
            <NoteIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {note.text}
              {file.state === "approved" && file.hasComments
                ? " It was approved with comments: follow them as well."
                : ""}
            </span>
          </p>
        ) : file.note ? (
          <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm font-medium text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{file.note}</span>
          </p>
        ) : null}

        {isLooking ? (
          <div role="status" className="flex flex-1 flex-col">
            <span className="sr-only">Opening the file…</span>
            <Skeleton className="min-h-[50dvh] w-full flex-1 rounded-xl" />
          </div>
        ) : look?.error ? (
          <PmLoadError
            message={`The file could not be opened. ${look.error}`}
            onRetry={() => setAttempt((count) => count + 1)}
          />
        ) : !url ? (
          <div role="alert" className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-12 text-center">
            <FileX2 className="h-9 w-9 text-rose-500" aria-hidden="true" />
            <p className="font-semibold">This file is missing</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              Its record is here, but the file is no longer in the file store. Ask whoever added it to upload it again.
            </p>
          </div>
        ) : canShow && kind === "image" ? (
          <div className="flex min-h-[50dvh] flex-1 items-center justify-center overflow-auto rounded-xl border bg-slate-50 p-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- a Storage link shown at its own size */}
            <img
              src={url}
              alt={file.caption || file.name}
              className="max-h-full max-w-full object-contain"
              onError={() => setIsBroken(true)}
            />
          </div>
        ) : canShow ? (
          <iframe src={url} title={file.name} className="min-h-[60dvh] w-full flex-1 rounded-xl border bg-slate-50" />
        ) : (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-12 text-center">
            <FileFamilyIcon name={file.name} className="h-9 w-9" />
            <p className="font-semibold">
              {isBroken
                ? "This picture could not be drawn"
                : kind === "pdf"
                  ? "Open the PDF to read it"
                  : `${type === "—" ? "This file" : `${type} files`} cannot be shown here`}
            </p>
            <p className="max-w-sm text-sm text-muted-foreground">
              {kind === "pdf"
                ? "This device shows PDFs in its own viewer."
                : "Download it and open it in the program it was made with."}
            </p>
            <Button asChild className="mt-2">
              <a href={url} target="_blank" rel="noreferrer">
                <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
                {kind === "pdf" ? "Open the PDF" : "Download"}
              </a>
            </Button>
          </div>
        )}
      </div>

      <DialogFooter className={PM_DIALOG.footer}>
        <DialogClose asChild>
          <Button variant="outline" className="only:col-span-2">Close</Button>
        </DialogClose>
        {url && canShow ? (
          // As tall as the button beside it: a phone's dialogs give buttons that height, not links.
          <Button asChild className="max-sm:min-h-11">
            <a href={url} target="_blank" rel="noreferrer">
              <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
              Open in a new tab
            </a>
          </Button>
        ) : null}
      </DialogFooter>
    </DialogContent>
  );
}

/** One per page: `file` says which one is open. A list's rows only ask for it with a button. */
export function MdlFileDialog({ file, onClose }: { file: ShownFile | null; onClose: () => void }) {
  return (
    <Dialog open={file !== null} onOpenChange={(open) => !open && onClose()}>
      {file ? <FileWindow key={file.path || file.url} file={file} /> : null}
    </Dialog>
  );
}
