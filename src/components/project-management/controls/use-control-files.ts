"use client";

/**
 * Photos and files on a record's form. Each goes to Storage as soon as it is chosen, so a slow
 * connection is dealt with while the rest is typed and the save itself is quick. Until the record is
 * saved they belong to nobody: leaving the form without saving takes them out again.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { deleteObject, getDownloadURL, ref as storageRef, uploadBytesResumable, type UploadTask } from "firebase/storage";
import { compressPhoto } from "@/components/fleet/photo";
import { storage } from "@/lib/firebase-storage";
import type { ControlAttachment, ControlRegisterKey } from "@/lib/project-management-controls";
import {
  CONTROL_FILES_MAX,
  CONTROL_FILE_MAX_BYTES,
  controlFileProblem,
  safeFileName,
} from "@/lib/project-management-controls-register";

const ROOT = "project-controls/";
/** A camera's photo is several MB; over this size it is shrunk first, still sharp enough to read a gauge. */
const SHRINK_OVER = 700 * 1024;
const LONG_EDGE = 1920;

/** A file on its way to Storage, or one that did not get there. */
export interface PendingFile {
  id: string;
  file: File;
  /** 0 to 100; `null` while a photo is made smaller. */
  progress: number | null;
  error: string | null;
  /** Whether trying the same file again could help. */
  canRetry: boolean;
}

/** Takes files out of Storage. One that cannot be reached is left: no record points at it. */
export function deleteControlFiles(paths: Iterable<string>): void {
  for (const path of paths) {
    if (path.startsWith(ROOT)) void deleteObject(storageRef(storage, path)).catch(() => undefined);
  }
}

const isPhoto = (file: File) => file.type.startsWith("image/") || /\.(jpe?g|png|webp|hei[cf])$/i.test(file.name);

async function shrink(file: File): Promise<{ blob: Blob; name: string }> {
  const isHeic = /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
  if (!isPhoto(file) || (file.size <= SHRINK_OVER && !isHeic)) return { blob: file, name: file.name };
  // One that cannot be redrawn goes as it is; the size rule still applies to it.
  const blob = await compressPhoto(file, { maxEdge: LONG_EDGE }).catch(() => file);
  return { blob, name: blob !== file && blob.type === "image/jpeg" ? `${file.name.replace(/\.[^.]+$/, "") || "photo"}.jpg` : file.name };
}

export function useControlFiles({
  globalProjectId,
  register,
  onUploaded,
}: {
  globalProjectId: string;
  register: ControlRegisterKey;
  /** The file is in Storage and can go on the form. */
  onUploaded: (file: ControlAttachment) => void;
}) {
  const [pending, setPending] = useState<PendingFile[]>([]);
  /** Files still wanted; one taken off the form while it uploads is thrown away when it lands. */
  const wanted = useRef(new Set<string>());
  const tasks = useRef(new Map<string, UploadTask>());
  /** In Storage, on no saved record. */
  const unsaved = useRef(new Set<string>());
  /** Photos are made smaller one at a time: several at once can run a phone out of memory. */
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const uploaded = useRef(onUploaded);
  useEffect(() => {
    uploaded.current = onUploaded;
  });

  const patch = (id: string, changes: Partial<PendingFile>) =>
    setPending((rows) => rows.map((row) => (row.id === id ? { ...row, ...changes } : row)));

  const send = async ({ id, file }: PendingFile) => {
    const isWanted = () => wanted.current.has(id);
    const fail = (error: string, canRetry: boolean) => patch(id, { error, canRetry, progress: 0 });
    try {
      const turn = line.current.then(() => (isWanted() ? shrink(file) : { blob: file as Blob, name: file.name }));
      line.current = turn.catch(() => undefined);
      const { blob, name } = await turn;
      if (!isWanted()) return;
      const problem = controlFileProblem({ name, size: blob.size, type: blob.type });
      if (problem) return fail(problem, false);

      const path = `${ROOT}${globalProjectId}/${register}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeFileName(name)}`;
      const type = blob.type || "application/octet-stream";
      const target = storageRef(storage, path);
      const task = uploadBytesResumable(target, blob, { contentType: type });
      tasks.current.set(id, task);
      patch(id, { progress: 0 });
      task.on("state_changed", ({ bytesTransferred, totalBytes }) =>
        patch(id, { progress: totalBytes > 0 ? Math.round((bytesTransferred / totalBytes) * 100) : 0 }),
      );
      await task;
      unsaved.current.add(path);
      const url = isWanted() ? await getDownloadURL(target) : "";
      if (!isWanted()) {
        unsaved.current.delete(path);
        deleteControlFiles([path]);
        return;
      }
      wanted.current.delete(id);
      setPending((rows) => rows.filter((row) => row.id !== id));
      uploaded.current({ name, url, path, size: blob.size, type });
    } catch (error) {
      // Taken off the form meanwhile: the upload was stopped on purpose.
      if (!isWanted()) return;
      console.error("Failed to upload a Project Controls file:", error);
      fail(`“${file.name}” could not be uploaded. Check the connection and try again.`, true);
    } finally {
      tasks.current.delete(id);
    }
  };

  const start = (rows: readonly PendingFile[]) => {
    for (const row of rows) {
      wanted.current.add(row.id);
      void send(row);
    }
  };

  /** Starts sending these files; returns why any of them was left out. `taken` are on the form already. */
  const add = (files: readonly File[], taken: number): string[] => {
    const problems: string[] = [];
    const accepted: PendingFile[] = [];
    const room = Math.max(0, CONTROL_FILES_MAX - taken - pending.length);
    let left = 0;
    for (const file of files) {
      // A photo is measured once it has been made smaller.
      const size = isPhoto(file) ? Math.min(file.size, CONTROL_FILE_MAX_BYTES) : file.size;
      const problem = controlFileProblem({ name: file.name, size, type: file.type });
      if (problem) problems.push(problem);
      else if (accepted.length >= room) left += 1;
      else {
        accepted.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
          file,
          progress: null,
          error: null,
          canRetry: false,
        });
      }
    }
    if (left) {
      problems.push(`A record can hold ${CONTROL_FILES_MAX} files, so ${left === 1 ? "1 was" : `${left} were`} left out.`);
    }
    if (accepted.length) {
      setPending((rows) => [...rows, ...accepted]);
      start(accepted);
    }
    return problems;
  };

  const cancel = (id: string) => {
    wanted.current.delete(id);
    tasks.current.get(id)?.cancel();
    setPending((rows) => rows.filter((row) => row.id !== id));
  };

  const retry = (id: string) => {
    const row = pending.find((entry) => entry.id === id);
    if (!row) return;
    patch(id, { progress: null, error: null });
    start([row]);
  };

  /** A file taken off the form: gone from Storage now if no saved record has it, else when saved. */
  const drop = (path: string) => {
    if (unsaved.current.delete(path)) deleteControlFiles([path]);
  };

  /** After a save: what the record holds is its own; what it no longer holds goes. */
  const settle = (before: readonly ControlAttachment[], saved: readonly ControlAttachment[]) => {
    const kept = new Set(saved.map((file) => file.path));
    deleteControlFiles([...unsaved.current, ...before.map((file) => file.path)].filter((path) => !kept.has(path)));
    unsaved.current.clear();
  };

  /** After a save that gave no clear answer, the record may hold these files: they are not removed. */
  const release = () => unsaved.current.clear();

  const discard = useCallback(() => {
    wanted.current.clear();
    tasks.current.forEach((task) => task.cancel());
    tasks.current.clear();
    deleteControlFiles(unsaved.current);
    unsaved.current.clear();
  }, []);
  useEffect(() => discard, [discard]);

  return { pending, isUploading: pending.some((row) => row.error === null), add, cancel, retry, drop, settle, release };
}

export type ControlFiles = ReturnType<typeof useControlFiles>;
