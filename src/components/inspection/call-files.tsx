"use client";

/**
 * Reports and photographs on an inspection call: adding them, often from a phone in the vendor's
 * works, then replacing, removing and opening them.
 *
 * Each file is sent as soon as it is chosen and is on the call once it has arrived, whatever becomes
 * of the rest of the screen. One that did not get through says why and can be tried again. All of
 * them are kept in the project's Documents as well.
 *
 *   const files = useCallFiles({ target, initial, canDeleteStored, onChanged });
 *   <CallFilesPanel files={files} canEdit />
 */

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Camera, Paperclip, RefreshCw, RotateCcw, Trash2, WifiOff, X } from "lucide-react";
import { compressPhoto } from "@/components/fleet/photo";
import {
  FileFamilyIcon,
  MdlFileDialog,
  type ShownFile,
} from "@/components/project-management/mdl-file-preview";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  attachCallFile,
  deleteStoredCallFile,
  detachCallFile,
  type CallFileTarget,
} from "@/lib/project-management-inspection-records";
import type { CallFile } from "@/lib/project-management-inspection-register";
import { cleanText, plural, stampDayText } from "@/lib/project-management-mc-register";
import {
  formatFileSize,
  isUploadCancelled,
  saveFailure,
  uploadHint,
  uploadProblem,
} from "@/lib/project-management-mdl-files";
import { cn } from "@/lib/utils";

/** A photograph over this is made smaller first: a phone's is 3 to 8 MB, too much for a site's signal. */
const SHRINK_OVER = 1_000_000;
/** Still sharp enough to read a gauge or judge a weld. */
const LONG_EDGE = 2400;

async function smaller(file: File): Promise<File> {
  const isHeic = /hei[cf]/i.test(file.type);
  if (!file.type.startsWith("image/") || (file.size <= SHRINK_OVER && !isHeic)) return file;
  // One that cannot be redrawn goes as it is.
  const blob = await compressPhoto(file, { maxEdge: LONG_EDGE, quality: 0.85 }).catch(() => file);
  if (blob === file) return file;
  return new File([blob], `${file.name.replace(/\.[^.]+$/, "") || "photo"}.jpg`, { type: blob.type });
}

const watchConnection = (notify: () => void) => {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
};
const useIsOnline = () => useSyncExternalStore(watchConnection, () => navigator.onLine, () => true);

/* ── What is on the call, and on its way there ──────────────────────────────────────────────── */

/** A file that is not on the call yet. */
interface PendingFile {
  id: string;
  file: File;
  /** The file whose place it takes. */
  replaces?: CallFile;
  /** 0 to 1 while it is being sent; null while it waits for its turn. */
  sent: number | null;
  /** Why it is not on the call; empty while all is well. */
  problem: string;
  /** Sending the same file again could help. */
  canRetry: boolean;
}

export type CallFileChange = "Add" | "Replace" | "Remove";

export function useCallFiles({
  target,
  initial,
  canDeleteStored,
  onChanged,
}: {
  target: CallFileTarget;
  /** The files on the call when this opened. */
  initial: readonly CallFile[];
  /** May delete from the project's Documents. Without it, a file taken off the call stays there. */
  canDeleteStored: boolean;
  onChanged: (change: CallFileChange, file: CallFile) => void;
}) {
  const [files, setFiles] = useState<readonly CallFile[]>(initial);
  const [pending, setPending] = useState<readonly PendingFile[]>([]);
  /** One controller per file still wanted. One taken off the list while it waits is not sent at all. */
  const wanted = useRef(new Map<string, AbortController>());
  /** One at a time: shrinking several photos at once can run a phone out of memory. */
  const queue = useRef<Promise<void>>(Promise.resolve());

  const stopAll = useCallback(() => {
    wanted.current.forEach((controller) => controller.abort());
    wanted.current.clear();
  }, []);
  useEffect(() => stopAll, [stopAll]);

  const patch = (id: string, change: Partial<PendingFile>) =>
    setPending((current) => current.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)));
  const forget = (id: string) => setPending((current) => current.filter((entry) => entry.id !== id));

  const send = async ({ id, file, replaces }: PendingFile) => {
    const controller = wanted.current.get(id);
    if (!controller || controller.signal.aborted) return;
    try {
      const ready = await smaller(file);
      if (controller.signal.aborted) return;
      patch(id, { sent: 0 });
      const saved = await attachCallFile(target, ready, {
        replaces,
        signal: controller.signal,
        onProgress: (sent) => patch(id, { sent }),
      });
      forget(id);
      setFiles((current) =>
        replaces && current.some((known) => known.documentId === replaces.documentId)
          ? current.map((known) => (known.documentId === replaces.documentId ? saved : known))
          : [...current, saved],
      );
      onChanged(replaces ? "Replace" : "Add", saved);
      if (replaces && canDeleteStored) {
        await deleteStoredCallFile(replaces).catch((error: unknown) => {
          console.error("The replaced inspection file is still in Documents:", error);
        });
      }
    } catch (error) {
      if (isUploadCancelled(error)) {
        forget(id);
        return;
      }
      console.error("An inspection file could not be put on the call:", error);
      patch(id, {
        sent: null,
        problem: saveFailure(error, "It did not get through. Check the internet, then try again."),
        canRetry: true,
      });
    } finally {
      wanted.current.delete(id);
    }
  };

  const start = (entries: readonly PendingFile[]) => {
    for (const entry of entries) {
      wanted.current.set(entry.id, new AbortController());
      queue.current = queue.current.then(() => send(entry));
    }
  };

  /** Takes chosen files in; what cannot be stored says why and is not sent. */
  const add = (chosen: FileList | null, replaces?: CallFile) => {
    const entries = Array.from(chosen ?? []).map((file): PendingFile => {
      const problem = uploadProblem(file, "document") ?? "";
      return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        file,
        ...(replaces ? { replaces } : {}),
        sent: null,
        problem,
        canRetry: false,
      };
    });
    if (!entries.length) return;
    setPending((current) => [...current, ...entries]);
    start(entries.filter((entry) => !entry.problem));
  };

  const retry = (entry: PendingFile) => {
    patch(entry.id, { sent: null, problem: "", canRetry: false });
    start([entry]);
  };

  /** Stops a file that is being sent, or takes a failed one off the list. */
  const drop = (id: string) => {
    wanted.current.get(id)?.abort();
    forget(id);
  };

  /** Takes a file off the call. Resolves to whether it is still in Documents; rejects when it is still on the call. */
  const remove = async (file: CallFile): Promise<{ isKept: boolean }> => {
    await detachCallFile(target, file);
    setFiles((current) => current.filter((known) => known.documentId !== file.documentId));
    onChanged("Remove", file);
    if (!canDeleteStored) return { isKept: true };
    try {
      await deleteStoredCallFile(file);
      return { isKept: false };
    } catch (error) {
      console.error("The removed inspection file is still in Documents:", error);
      return { isKept: true };
    }
  };

  return {
    callNumber: target.callNumber,
    files,
    pending,
    canDeleteStored,
    /** Files still on their way, not counting those that failed. */
    sending: pending.filter((entry) => !entry.problem).length,
    add,
    retry,
    drop,
    remove,
  };
}

export type CallFiles = ReturnType<typeof useCallFiles>;

/** A call's file as the in-app viewer takes it. */
export const shownCallFile = (file: CallFile, callNumber: string): ShownFile => {
  const day = stampDayText(file.uploadedAt ? new Date(file.uploadedAt) : null);
  const by = cleanText(file.uploadedByName);
  return {
    name: file.fileName,
    url: file.fileUrl,
    path: file.storagePath,
    caption: [callNumber, [day ? `added ${day}` : "", by ? `by ${by}` : ""].filter(Boolean).join(" ")]
      .filter(Boolean)
      .join(", "),
  };
};

/* ── The list ───────────────────────────────────────────────────────────────────────────────── */

/** A label that is the button: it opens the file box or, with `capture`, the phone's camera. */
function PickFiles({
  icon: Icon,
  label,
  disabled,
  capture,
  className,
  onPick,
}: {
  icon: typeof Paperclip;
  label: string;
  disabled: boolean;
  capture?: boolean;
  className?: string;
  onPick: (files: FileList | null) => void;
}) {
  return (
    <label
      className={cn(
        "inline-flex h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-md border border-input bg-background px-3 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 hover:bg-accent sm:h-9 sm:flex-none",
        disabled && "pointer-events-none opacity-50",
        className,
      )}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      {label}
      <input
        type="file"
        className="sr-only"
        disabled={disabled}
        {...(capture ? { accept: "image/*", capture: "environment" as const } : { multiple: true })}
        onChange={(event) => {
          onPick(event.target.files);
          // So that choosing the same file again is noticed.
          event.target.value = "";
        }}
      />
    </label>
  );
}

const ICON_BUTTON =
  "inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground sm:h-9 sm:w-9";

export function CallFilesPanel({
  files: state,
  canEdit,
  heading,
  disabled = false,
}: {
  files: CallFiles;
  /** Add, replace and remove. Opening needs nothing more than seeing the call. */
  canEdit: boolean;
  /** Left out where the dialog's own title already says what these are. */
  heading?: string;
  disabled?: boolean;
}) {
  const { toast } = useToast();
  const isOnline = useIsOnline();
  const headingId = useId();
  const [shown, setShown] = useState<ShownFile | null>(null);
  const [removing, setRemoving] = useState<CallFile | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const { files, pending, callNumber } = state;

  const handleRemove = async () => {
    if (!removing) return;
    try {
      const { isKept } = await state.remove(removing);
      toast({
        title: `${removing.fileName} taken off the call`,
        ...(isKept ? { description: "It is still in the project's Documents." } : {}),
      });
    } catch (error) {
      console.error("An inspection file could not be taken off the call:", error);
      toast({
        title: "The file was not removed",
        description: saveFailure(error, "Check the internet, then try again."),
        variant: "destructive",
      });
      // Leaves the question open, so it can be tried again.
      throw error;
    }
  };

  return (
    <section aria-labelledby={heading ? headingId : undefined} aria-label={heading ? undefined : "Files"} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {heading ? (
          <h3 id={headingId} className="text-sm font-semibold max-sm:basis-full sm:mr-auto">
            {heading}
          </h3>
        ) : null}
        {canEdit ? (
          <>
            <PickFiles
              icon={Camera}
              label="Take photo"
              capture
              className="sm:hidden"
              disabled={disabled}
              onPick={(list) => state.add(list)}
            />
            <PickFiles icon={Paperclip} label="Add files" disabled={disabled} onPick={(list) => state.add(list)} />
            <InfoTip label="Which files can be added">
              {uploadHint("document")}. Large photos are made smaller first. Every file is kept in the
              project&apos;s Documents too.
            </InfoTip>
          </>
        ) : null}
      </div>

      {!isOnline && state.sending ? (
        <p role="status" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          There is no internet connection. Keep this open: the {state.sending === 1 ? "file goes" : "files go"} once it is back.
        </p>
      ) : null}

      {files.length || pending.length ? (
        <ul className="divide-y divide-border/60 rounded-lg border border-border/60 bg-card">
          {files.map((file) => (
            <li key={file.documentId} className="flex items-center gap-1 pr-1 text-sm">
              <button
                type="button"
                onClick={() => setShown(shownCallFile(file, callNumber))}
                className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-3 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <FileFamilyIcon name={file.fileName} className="text-violet-700" />
                <span className="min-w-0 flex-1 truncate" title={file.fileName}>
                  {file.fileName}
                </span>
                <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
                  {stampDayText(file.uploadedAt ? new Date(file.uploadedAt) : null)}
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatFileSize(file.fileSize)}</span>
              </button>
              {canEdit ? (
                <>
                  <label
                    className={cn(
                      ICON_BUTTON,
                      "focus-within:ring-2 focus-within:ring-ring",
                      disabled && "pointer-events-none opacity-50",
                    )}
                    title="Replace"
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    <input
                      type="file"
                      className="sr-only"
                      aria-label={`Replace ${file.fileName}`}
                      disabled={disabled}
                      onChange={(event) => {
                        state.add(event.target.files, file);
                        event.target.value = "";
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className={cn(
                      ICON_BUTTON,
                      "hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
                    )}
                    disabled={disabled}
                    title="Remove"
                    aria-label={`Remove ${file.fileName}`}
                    onClick={() => {
                      setRemoving(file);
                      setIsAsking(true);
                    }}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </>
              ) : null}
            </li>
          ))}

          {pending.map((entry) => {
            const percent = Math.round((entry.sent ?? 0) * 100);
            return (
              <li key={entry.id} className="flex items-center gap-2 py-1.5 pl-3 pr-1 text-sm">
                <FileFamilyIcon name={entry.file.name} />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="truncate" title={entry.file.name}>
                    {entry.file.name}
                  </p>
                  {entry.problem ? (
                    <p role="alert" className="break-words text-xs font-medium text-rose-700">
                      {entry.problem}
                    </p>
                  ) : (
                    <div
                      role="progressbar"
                      aria-label={`Sending ${entry.file.name}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={percent}
                      className="h-1.5 overflow-hidden rounded-full bg-muted"
                    >
                      <div className="h-full rounded-full bg-violet-600 transition-[width]" style={{ width: `${percent}%` }} />
                    </div>
                  )}
                </div>
                {entry.problem ? null : (
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {entry.sent === null ? "Waiting" : percent < 100 ? `${percent}%` : "Saving"}
                  </span>
                )}
                {entry.canRetry ? (
                  <Button type="button" variant="outline" size="sm" className="h-11 shrink-0 sm:h-8" onClick={() => state.retry(entry)}>
                    <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    Try again
                  </Button>
                ) : null}
                {/* Once all of it has gone it is being put on the call, which cannot be stopped half way. */}
                {entry.problem || percent < 100 ? (
                  <button
                    type="button"
                    className={cn(ICON_BUTTON, "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}
                    aria-label={`${entry.problem ? "Take off" : "Stop sending"} ${entry.file.name}`}
                    onClick={() => state.drop(entry.id)}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed px-3 py-3 text-sm text-muted-foreground">
          No report or photo on this call yet.
        </p>
      )}

      <MdlFileDialog file={shown} onClose={() => setShown(null)} />
      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title={`Remove ${removing?.fileName ?? "this file"}?`}
        description={
          state.canDeleteStored
            ? "It is taken off the call and deleted from the project's Documents."
            : "It is taken off the call. It stays in the project's Documents."
        }
        confirmLabel="Remove"
        cancelLabel="Keep it"
        destructive
        onConfirm={handleRemove}
      />
    </section>
  );
}

/* ── On its own, from the register ──────────────────────────────────────────────────────────── */

/** Asked before a dialog closes on files that have not arrived. */
export function StopSendingDialog({
  open,
  onOpenChange,
  count,
  onStop,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  count: number;
  onStop: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Stop sending?"
      description={`${plural(count, "file")} ${count === 1 ? "has" : "have"} not arrived yet and will not be on the call.`}
      confirmLabel="Stop and close"
      cancelLabel="Keep sending"
      destructive
      onConfirm={onStop}
    />
  );
}

export function CallFilesDialog({
  target,
  initial,
  canEdit,
  canDeleteStored,
  onChanged,
  onClose,
}: {
  target: CallFileTarget;
  initial: readonly CallFile[];
  canEdit: boolean;
  canDeleteStored: boolean;
  onChanged: (change: CallFileChange, file: CallFile) => void;
  onClose: () => void;
}) {
  const files = useCallFiles({ target, initial, canDeleteStored, onChanged });
  const [isStopping, setIsStopping] = useState(false);
  const requestClose = () => (files.sending ? setIsStopping(true) : onClose());

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && requestClose()}>
        <DialogContent className={PM_DIALOG.content}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle className="break-words pr-8 leading-snug sm:pr-20">
              Reports and photos on {target.callNumber}
            </DialogTitle>
          </DialogHeader>
          <div className={cn(PM_DIALOG.body, "sm:max-h-[60dvh] sm:overflow-y-auto sm:px-1 sm:-mx-1")}>
            <CallFilesPanel files={files} canEdit={canEdit} />
          </div>
          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" className="only:col-span-2" onClick={requestClose}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <StopSendingDialog open={isStopping} onOpenChange={setIsStopping} count={files.sending} onStop={onClose} />
    </>
  );
}
