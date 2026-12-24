"use client";

/**
 * Choosing the file of a drawing, or the files of a document library, and the upload that starts: the
 * limits said up front, a file that breaks one refused before it is sent, and how much has gone while
 * it is on its way.
 */

import { useEffect, useRef, useState } from "react";
import { FileUp, X } from "lucide-react";
import { FileFamilyIcon } from "@/components/project-management/mdl-file-preview";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  acceptedTypes,
  addFiles,
  formatFileSize,
  MAX_FILES,
  uploadHint,
  uploadProblem,
  type AddedFiles,
  type UploadKind,
} from "@/lib/project-management-mdl-files";
import { removeFiles, uploadFile, type UploadedFile } from "@/lib/project-management-mdl-service";
import { cn } from "@/lib/utils";

export function MdlUploadField({
  id,
  kind,
  file,
  onPick,
  labelledBy,
  error,
  disabled = false,
  replaces,
}: {
  id: string;
  kind: UploadKind;
  /** The file chosen and not saved yet. */
  file: File | null;
  onPick: (file: File | null) => void;
  /** The id of the field's label. */
  labelledBy: string;
  /** A message from the form, such as "Attach the drawing". */
  error?: string;
  disabled?: boolean;
  /** The name of the stored file this one would take the place of. */
  replaces?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const problem = refused ?? error;
  const messageId = `${id}-message`;
  const nameId = `${id}-name`;

  const pick = (next: File | null) => {
    // Cleared, so choosing the same file again after correcting it is still a change.
    if (inputRef.current) inputRef.current.value = "";
    if (!next) return;
    const reason = uploadProblem(next, kind);
    setRefused(reason);
    if (!reason) onPick(next);
  };

  return (
    <div className="min-w-0 space-y-1.5">
      <input
        ref={inputRef}
        type="file"
        accept={acceptedTypes(kind)}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => pick(event.target.files?.[0] ?? null)}
      />
      <div className="flex min-w-0 items-center gap-1.5">
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          aria-labelledby={`${labelledBy} ${nameId}`}
          aria-describedby={messageId}
          aria-invalid={problem ? true : undefined}
          onClick={() => inputRef.current?.click()}
          className={cn("min-w-0 flex-1 justify-start gap-2 px-3 font-normal", problem && "border-rose-500")}
        >
          <FileUp className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />
          <span id={nameId} className={cn("truncate", !file && "text-muted-foreground")} title={file?.name}>
            {file ? file.name : replaces ? "Replace the file" : "Choose a file"}
          </span>
        </Button>
        {file ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="shrink-0"
            disabled={disabled}
            aria-label={`Do not send ${file.name}`}
            title="Take this file off"
            onClick={() => {
              setRefused(null);
              onPick(null);
            }}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      <p id={messageId} className={cn("text-xs [overflow-wrap:anywhere]", problem ? "text-rose-600" : "text-muted-foreground")} role={problem ? "alert" : undefined}>
        {problem ??
          (file
            ? `${formatFileSize(file.size)}${replaces ? `. Takes the place of ${replaces}.` : ""}`
            : uploadHint(kind))}
      </p>
    </div>
  );
}

/** The most refusals listed: enough to see what went wrong with a whole folder of files. */
const REFUSED_SHOWN = 5;

/** Several files at once, chosen or dropped, each to become a record of its own. */
export function MdlFilesField({
  id,
  kind,
  files,
  onChange,
  noteOn,
  labelledBy,
  error,
  disabled = false,
}: {
  id: string;
  kind: UploadKind;
  /** The files chosen and not saved yet. */
  files: readonly File[];
  onChange: (files: File[]) => void;
  /** Something to look at before a file is sent: "A file of this name is already here". */
  noteOn?: (file: File) => string | undefined;
  /** The id of the field's label. */
  labelledBy: string;
  error?: string;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [outcome, setOutcome] = useState<Pick<AddedFiles<File>, "refused" | "left">>({ refused: [], left: 0 });
  const [isOver, setIsOver] = useState(false);
  const { refused, left } = outcome;

  const add = (picked: File[]) => {
    if (inputRef.current) inputRef.current.value = "";
    if (disabled || !picked.length) return;
    const next = addFiles(files, picked, kind);
    setOutcome(next);
    if (next.files.length > files.length) onChange(next.files);
  };

  return (
    <div className="min-w-0 space-y-2">
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={acceptedTypes(kind)}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => add([...(event.target.files ?? [])])}
      />
      <div
        className={cn(
          "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-dashed p-3",
          isOver ? "border-violet-500 bg-violet-50" : error && "border-rose-500",
        )}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setIsOver(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOver(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setIsOver(false);
          add([...event.dataTransfer.files]);
        }}
      >
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          aria-labelledby={`${labelledBy} ${id}`}
          aria-describedby={`${id}-message`}
          aria-invalid={error ? true : undefined}
          className="max-sm:w-full"
          onClick={() => inputRef.current?.click()}
        >
          <FileUp className="mr-2 h-4 w-4" aria-hidden="true" /> {files.length ? "Add more files" : "Choose files"}
        </Button>
        <span className="text-xs text-muted-foreground">
          <span className="hidden sm:inline">or drop them here. </span>
          {uploadHint(kind)} each.
        </span>
      </div>

      <div id={`${id}-message`} role="alert" className="space-y-1 text-xs text-rose-600 [overflow-wrap:anywhere] empty:hidden">
        {error ? <p className="font-medium">{error}</p> : null}
        {refused.slice(0, REFUSED_SHOWN).map(({ name, reason }, index) => (
          <p key={index}>
            <b>{name}</b> was left out. {reason}
          </p>
        ))}
        {refused.length > REFUSED_SHOWN ? <p>And {refused.length - REFUSED_SHOWN} more could not be taken.</p> : null}
        {left ? (
          <p>
            {left === 1 ? "1 file was" : `${left} files were`} left out: {MAX_FILES} can be sent at a time. Send these first.
          </p>
        ) : null}
      </div>

      {files.length ? (
        <ul aria-label="Files to send" className="max-h-56 divide-y overflow-y-auto rounded-xl border">
          {files.map((file) => {
            const note = noteOn?.(file);
            return (
              <li key={`${file.name}/${file.size}/${file.lastModified}`} className="flex items-center gap-2 py-1 pl-3 pr-1">
                <FileFamilyIcon name={file.name} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm" title={file.name}>
                    {file.name}
                  </p>
                  {note ? <p className="text-xs text-amber-700">{note}</p> : null}
                </div>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatFileSize(file.size)}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0"
                  disabled={disabled}
                  aria-label={`Do not send ${file.name}`}
                  title="Take this file off"
                  onClick={() => onChange(files.filter((entry) => entry !== file))}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

/** How many files go up at the same time: more only slows each one down on a site's connection. */
const SENT_AT_ONCE = 3;

export interface FileToSend {
  file: File;
  /** Where it goes in the file store. */
  path: string;
}

/**
 * The files of a form on their way to the file store. One that got through is not sent again when the
 * save is tried again, and one that no record came to use is dropped when the form closes.
 */
export function useUploads() {
  const done = useRef(new Map<File, UploadedFile>());
  const running = useRef<AbortController | null>(null);
  const [sent, setSent] = useState<number | null>(null);

  useEffect(() => {
    const left = done.current;
    return () => {
      running.current?.abort();
      if (left.size) void removeFiles([...left.values()].map((file) => file.filePath));
    };
  }, []);

  return {
    /** How much has gone, 0 to 1; `null` while nothing is on its way. */
    sent,
    /** Sends what has not got through yet, and rejects when one of them fails or is stopped. In the order given. */
    send: async (files: readonly FileToSend[]): Promise<UploadedFile[]> => {
      const waiting = files.filter(({ file }) => !done.current.has(file));
      if (waiting.length) {
        const controller = new AbortController();
        running.current = controller;
        const total = waiting.reduce((sum, { file }) => sum + file.size, 0);
        const gone = new Map<File, number>();
        setSent(0);
        const queue = [...waiting];
        const sendNext = async (): Promise<void> => {
          const next = queue.shift();
          if (!next) return;
          const { file, path } = next;
          try {
            const result = await uploadFile(path, file, {
              signal: controller.signal,
              onProgress: (part) => {
                gone.set(file, part * file.size);
                setSent([...gone.values()].reduce((sum, bytes) => sum + bytes, 0) / total);
              },
            });
            done.current.set(file, result);
          } catch (error) {
            // The save cannot go through without this one, so the ones not started yet can wait.
            queue.length = 0;
            throw error;
          }
          return sendNext();
        };
        const outcomes = await Promise.allSettled(Array.from({ length: SENT_AT_ONCE }, sendNext));
        running.current = null;
        const failed = outcomes.find((outcome) => outcome.status === "rejected");
        if (failed) throw failed.reason;
      }
      return files.map(({ file }) => done.current.get(file)!);
    },
    stop: () => running.current?.abort(),
    /** Takes the bar away after a save that did not go through. */
    clear: () => setSent(null),
    /** For the files a record holds now: they are not dropped any more. */
    settle: (files: readonly File[]) => {
      for (const file of files) done.current.delete(file);
    },
  };
}

/** How far an upload has got, with a way to stop it. `sent` runs from 0 to 1. */
export function MdlUploadProgress({ sent, label, onCancel }: { sent: number; label: string; onCancel: () => void }) {
  const percent = Math.min(100, Math.max(0, Math.round(sent * 100)));
  return (
    <div className="space-y-2 rounded-xl border border-violet-200 bg-violet-50 px-3 py-2.5 text-violet-900">
      <div className="flex items-center gap-3 text-sm">
        <span className="min-w-0 flex-1 truncate font-medium" role="status">
          {percent < 100 ? label : "Saving…"}
        </span>
        <span className="tabular-nums" aria-hidden="true">
          {percent}%
        </span>
        <Button type="button" variant="outline" size="sm" className="bg-card" disabled={percent >= 100} onClick={onCancel}>
          Stop
        </Button>
      </div>
      <Progress value={percent} className="h-2 bg-violet-200" aria-label={label} />
    </div>
  );
}
