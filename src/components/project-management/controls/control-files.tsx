"use client";

/**
 * A record's photos and files: choosing and sending them on the form, and looking at them on the
 * record. How they reach Storage is `use-control-files.ts`.
 */

import { useRef, useState, type ChangeEvent } from "react";
import {
  AlertCircle,
  Camera,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  ImageOff,
  Loader2,
  Paperclip,
  RotateCcw,
  Undo2,
  X,
} from "lucide-react";
import type { ControlFiles, PendingFile } from "@/components/project-management/controls/use-control-files";
import { useBackLayer } from "@/components/project-management/controls/use-controls-url";
import { useFocusReturn } from "@/components/project-management/controls/use-focus-return";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useIsMobile } from "@/hooks/use-mobile";
import type { ControlAttachment } from "@/lib/project-management-controls";
import { CONTROL_FILE_ACCEPT, controlFileKind, formatFileSize } from "@/lib/project-management-controls-register";
import { cn } from "@/lib/utils";

const TILE = "flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-muted-foreground";
const ICON_BUTTON =
  "hr-inline-action inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40";

/** A photo in a frame; an icon for any other file, or for a photo that will not load. */
function Thumb({ file, className }: { file: ControlAttachment; className?: string }) {
  const [isBroken, setIsBroken] = useState(false);
  const kind = controlFileKind(file);
  const Icon = kind === "photo" ? ImageOff : kind === "sheet" ? FileSpreadsheet : FileText;
  return (
    <span className={cn(TILE, className)}>
      {kind === "photo" && !isBroken ? (
        // eslint-disable-next-line @next/next/no-img-element -- a signed Storage address, not an optimisable asset
        <img src={file.url} alt="" loading="lazy" onError={() => setIsBroken(true)} className="h-full w-full object-cover" />
      ) : (
        <Icon className="h-4 w-4" aria-hidden="true" />
      )}
    </span>
  );
}

/* ── On the form ────────────────────────────────────────────────────────────────────────────── */

function PendingRow({ row, uploads }: { row: PendingFile; uploads: ControlFiles }) {
  return (
    <li className="flex items-center gap-2.5 rounded-xl border border-border/60 bg-card p-1.5">
      <span className={cn(TILE, "h-10 w-10", row.error && "bg-rose-50 text-rose-700")}>
        {row.error ? <AlertCircle className="h-4 w-4" aria-hidden="true" /> : <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-baseline gap-2 text-sm">
          <span className="min-w-0 truncate font-medium" title={row.file.name}>
            {row.file.name}
          </span>
          {row.error ? null : (
            <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
              {row.progress === null ? "Getting it ready…" : `${row.progress}%`}
            </span>
          )}
        </span>
        {row.error ? (
          <span role="alert" className="block text-xs text-rose-700 [overflow-wrap:anywhere]">
            {row.error}
          </span>
        ) : (
          <span
            role="progressbar"
            aria-label={`Sending ${row.file.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={row.progress ?? 0}
            className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <span className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${row.progress ?? 0}%` }} />
          </span>
        )}
      </span>
      {row.error && row.canRetry ? (
        <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => uploads.retry(row.id)}>
          <RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          Try again
        </Button>
      ) : null}
      <button type="button" className={ICON_BUTTON} onClick={() => uploads.cancel(row.id)} aria-label={`Remove ${row.file.name}`} title="Remove">
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </li>
  );
}

export function ControlFilesField({
  files,
  saved,
  uploads,
  problems,
  onAdd,
  onChange,
  labelledBy,
  disabled,
}: {
  /** On the form now. */
  files: readonly ControlAttachment[];
  /** On the record as it was opened. */
  saved: readonly ControlAttachment[];
  uploads: ControlFiles;
  /** Why some of the last files chosen were left out. */
  problems: readonly string[];
  onAdd: (files: File[]) => void;
  onChange: (files: ControlAttachment[]) => void;
  labelledBy: string;
  disabled: boolean;
}) {
  const isPhone = useIsMobile();
  const camera = useRef<HTMLInputElement>(null);
  const chooser = useRef<HTMLInputElement>(null);
  const isOn = (list: readonly ControlAttachment[], file: ControlAttachment) => list.some((entry) => entry.path === file.path);
  const removed = saved.filter((file) => !isOn(files, file));

  const take = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = Array.from(event.target.files ?? []);
    // Cleared, so choosing the same file again is noticed.
    event.target.value = "";
    if (chosen.length) onAdd(chosen);
  };

  return (
    <div role="group" aria-labelledby={labelledBy} className="space-y-2">
      <div
        className={cn(
          "flex items-center gap-2",
          !isPhone && "justify-between rounded-xl border border-dashed border-border bg-muted/30 py-2 pl-3.5 pr-2",
        )}
      >
        {isPhone ? (
          <>
            <Button type="button" variant="outline" className="flex-1" disabled={disabled} onClick={() => camera.current?.click()}>
              <Camera className="mr-2 h-4 w-4" aria-hidden="true" />
              Take photo
            </Button>
            <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={take} />
          </>
        ) : (
          <p className="text-[13px] text-muted-foreground">Drop photos or files anywhere on this form</p>
        )}
        <Button type="button" variant="outline" className={isPhone ? "flex-1" : undefined} disabled={disabled} onClick={() => chooser.current?.click()}>
          <Paperclip className="mr-2 h-4 w-4" aria-hidden="true" />
          Add files
        </Button>
        <input ref={chooser} type="file" accept={CONTROL_FILE_ACCEPT} multiple hidden onChange={take} />
      </div>

      {problems.length ? (
        <ul role="alert" className="space-y-0.5 text-xs text-rose-700 [overflow-wrap:anywhere]">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      ) : null}

      {files.length || uploads.pending.length ? (
        <ul className="space-y-1.5">
          {files.map((file) => (
            <li key={file.path} className="flex items-center gap-2.5 rounded-xl border border-border/60 bg-card p-1.5">
              <Thumb file={file} className="h-10 w-10" />
              <a
                href={file.url}
                target="_blank"
                rel="noopener noreferrer"
                title={file.name}
                className="min-w-0 flex-1 truncate rounded text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {file.name}
              </a>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatFileSize(file.size)}</span>
              <button
                type="button"
                className={ICON_BUTTON}
                disabled={disabled}
                onClick={() => {
                  onChange(files.filter((entry) => entry.path !== file.path));
                  uploads.drop(file.path);
                }}
                aria-label={`Remove ${file.name}`}
                title="Remove"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
          {uploads.pending.map((row) => (
            <PendingRow key={row.id} row={row} uploads={uploads} />
          ))}
        </ul>
      ) : null}

      {removed.length ? (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground" role="status">
          {removed.length === 1 ? "1 saved file" : `${removed.length} saved files`} will be removed when you save.
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange([...saved, ...files.filter((file) => !isOn(saved, file))])}
            className="hr-inline-action inline-flex min-h-8 items-center gap-1 rounded font-semibold text-violet-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
            Undo
          </button>
        </p>
      ) : null}
    </div>
  );
}

/* ── On the record ──────────────────────────────────────────────────────────────────────────── */

/** One photo at the size of the screen; the arrow keys and the buttons go through the rest. */
function PhotoViewer({
  photos,
  path,
  onStep,
  onClose,
}: {
  photos: readonly ControlAttachment[];
  path: string;
  onStep: (path: string) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<{ path: string; is: "ready" | "broken" } | null>(null);
  const leave = useBackLayer("photo", true, () => {
    onClose();
    return true;
  });
  const index = Math.max(0, photos.findIndex((photo) => photo.path === path));
  const photo = photos[index]!;
  const now = state?.path === photo.path ? state.is : "loading";
  const step = (by: number) => {
    const next = photos[index + by];
    if (next) onStep(next.path);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        leave();
        onClose();
      }}
    >
      <DialogContent
        minimisable={false}
        className={cn(PM_DIALOG.contentWide, "sm:max-w-4xl")}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") step(-1);
          else if (event.key === "ArrowRight") step(1);
        }}
      >
        <DialogHeader className={cn(PM_DIALOG.header, "text-left")}>
          <DialogTitle className="truncate text-base leading-snug" title={photo.name}>
            {photo.name}
          </DialogTitle>
        </DialogHeader>
        <div className="hr-dialog-body relative flex min-h-[40dvh] items-center justify-center rounded-lg bg-muted/40">
          {now === "loading" ? (
            <span role="status" className="absolute inset-0 flex items-center justify-center text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
              <span className="sr-only">Loading the photo…</span>
            </span>
          ) : null}
          {now === "broken" ? (
            <p role="alert" className="flex flex-col items-center gap-2 px-6 py-10 text-center text-sm text-muted-foreground">
              <ImageOff className="h-6 w-6" aria-hidden="true" />
              This photo could not be loaded. Check the connection, or open it in a new tab.
            </p>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- a signed Storage address, not an optimisable asset
            <img
              key={photo.path}
              src={photo.url}
              alt={photo.name}
              onLoad={() => setState({ path: photo.path, is: "ready" })}
              onError={() => setState({ path: photo.path, is: "broken" })}
              className="relative max-h-[70dvh] max-w-full object-contain"
            />
          )}
        </div>
        <DialogFooter className={cn(PM_DIALOG.footer, "sm:items-center sm:justify-between")}>
          <Button asChild variant="outline" className="max-sm:col-span-2">
            <a href={photo.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
              Open in a new tab
            </a>
          </Button>
          {photos.length > 1 ? (
            <div className="flex items-center justify-between gap-2 max-sm:col-span-2">
              <Button type="button" variant="outline" size="icon" disabled={index === 0} onClick={() => step(-1)} aria-label="Previous photo">
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </Button>
              <span className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
                {index + 1} of {photos.length}
              </span>
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={index === photos.length - 1}
                onClick={() => step(1)}
                aria-label="Next photo"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A record's photos as tiles that open large, then its other files as links. */
export function ControlFilesList({ files }: { files: readonly ControlAttachment[] }) {
  const [openPath, setOpenPath] = useState<string | null>(null);
  const photos = files.filter((file) => controlFileKind(file) === "photo");
  const others = files.filter((file) => controlFileKind(file) !== "photo");
  // One removed by a reload while it was open has nothing left to show.
  const isOpen = photos.some((photo) => photo.path === openPath);
  const rememberFocus = useFocusReturn(isOpen);

  return (
    <div className="space-y-2">
      {photos.length ? (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
          {photos.map((photo, index) => (
            <li key={photo.path}>
              <button
                type="button"
                onClick={() => {
                  rememberFocus();
                  setOpenPath(photo.path);
                }}
                aria-label={`Open photo ${index + 1} of ${photos.length}, ${photo.name}`}
                title={photo.name}
                className="block aspect-square w-full overflow-hidden rounded-xl border border-border/60 transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                <Thumb file={photo} className="h-full w-full rounded-none" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {others.length ? (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {others.map((file) => (
            <li key={file.path} className="min-w-0">
              <a
                href={file.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-11 items-center gap-2.5 rounded-xl border border-border/60 bg-card p-1.5 pr-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Thumb file={file} className="h-9 w-9" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium" title={file.name}>
                  {file.name}
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatFileSize(file.size)}</span>
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {isOpen ? <PhotoViewer photos={photos} path={openPath!} onStep={setOpenPath} onClose={() => setOpenPath(null)} /> : null}
    </div>
  );
}
