"use client";

/**
 * Site photos for a survey: taken or chosen on the phone, shrunk, uploaded one by one with their
 * progress shown, and tried again when the signal drops.
 *
 * A camera's JPEG is 3–8 MB, which over a site's mobile data is the difference between a photo that
 * arrives and one that never does. So each is shrunk first — 1600 px on the long edge, JPEG at 0.8 —
 * which keeps a tape measure readable at a few hundred KB. A file that will not decode is sent as it
 * is.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytesResumable,
  type UploadTask,
} from "firebase/storage";
import { AlertCircle, Camera, ImagePlus, Loader2, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { storage } from "@/lib/firebase-storage";
import type { SurveyPhoto } from "@/lib/project-management-survey-records";

const MAX_PHOTOS = 8;
const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.8;
/** An upload that has not moved for this long has lost its signal, whatever the phone says. */
const STALL_MS = 45_000;

async function shrinkPhoto(file: File): Promise<Blob> {
  if (!/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type)) return file;
  let href = "";
  try {
    let source: CanvasImageSource;
    let width: number;
    let height: number;
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      source = bitmap;
      width = bitmap.width;
      height = bitmap.height;
    } catch {
      // Older phones refuse the option; an <img> turns the picture the right way up by itself.
      href = URL.createObjectURL(file);
      const image = new Image();
      image.src = href;
      await image.decode();
      source = image;
      width = image.naturalWidth;
      height = image.naturalHeight;
    }
    const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    return blob && (blob.size < file.size || !/^image\/(jpeg|png|webp)$/i.test(file.type)) ? blob : file;
  } catch {
    return file;
  } finally {
    if (href) URL.revokeObjectURL(href);
  }
}

interface PhotoItem {
  key: string;
  name: string;
  state: "uploading" | "done" | "failed";
  progress: number;
  preview: string;
  /** Set once it is in Storage. */
  photo?: SurveyPhoto;
}

export interface SurveyPhotosState {
  items: PhotoItem[];
  /** The ones already uploaded, ready to be stored with the entry. */
  uploaded: SurveyPhoto[];
  uploadingCount: number;
  failedCount: number;
  /** Returns what could not be added, or "". */
  add: (files: FileList | null) => string;
  retry: (key: string) => void;
  remove: (key: string) => void;
}

/**
 * `folder` is the Storage folder the photos of this survey go into. `sent` are the ones a survey that
 * was sent back already holds: taken off the form they stay in Storage, because it points at them
 * until it is sent again, and perhaps never is.
 */
export function useSurveyPhotos(
  folder: string,
  initial: readonly SurveyPhoto[],
  sent: readonly SurveyPhoto[] = [],
): SurveyPhotosState {
  const [items, setItems] = useState<PhotoItem[]>(() =>
    initial.map((photo) => ({
      key: photo.path || photo.url,
      name: photo.name,
      state: "done",
      progress: 100,
      preview: photo.url,
      photo,
    })),
  );
  /** What to send again when an upload fails. */
  const blobsRef = useRef(new Map<string, Blob>());
  const tasksRef = useRef(new Map<string, UploadTask>());
  const previewsRef = useRef(new Map<string, string>());

  useEffect(() => {
    const tasks = tasksRef.current;
    const previews = previewsRef.current;
    return () => {
      const running = [...tasks.values()];
      const shown = [...previews.values()];
      // Emptied first, so a picture still being shrunk is not sent after the form has closed.
      tasks.clear();
      previews.clear();
      running.forEach((task) => task.cancel());
      shown.forEach((href) => URL.revokeObjectURL(href));
    };
  }, []);

  const patch = useCallback((key: string, change: Partial<PhotoItem>) => {
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)));
  }, []);

  const upload = useCallback(
    (key: string, name: string) => {
      const blob = blobsRef.current.get(key);
      if (!blob) return;
      patch(key, { state: "uploading", progress: 0 });
      const extension = blob.type === "image/png" ? "png" : blob.type === "image/webp" ? "webp" : "jpg";
      const base = name.replace(/\.[^.]*$/, "").replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 60) || "photo";
      const path = `${folder}/${key}-${base}.${extension}`;
      const task = uploadBytesResumable(storageRef(storage, path), blob, { contentType: blob.type || "image/jpeg" });
      tasksRef.current.set(key, task);

      let timer = 0;
      const fail = (error?: unknown) => {
        window.clearTimeout(timer);
        // Removed by the person, or already dealt with.
        if (tasksRef.current.get(key) !== task) return;
        tasksRef.current.delete(key);
        if (error) console.error("Survey photo upload failed:", error);
        patch(key, { state: "failed" });
      };
      const watch = () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          fail(new Error("No progress"));
          task.cancel();
        }, STALL_MS);
      };
      watch();
      task.on(
        "state_changed",
        (snapshot) => {
          watch();
          patch(key, {
            progress: snapshot.totalBytes ? Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100) : 0,
          });
        },
        fail,
        () => {
          getDownloadURL(task.snapshot.ref).then((url) => {
            window.clearTimeout(timer);
            if (tasksRef.current.get(key) !== task) return;
            tasksRef.current.delete(key);
            blobsRef.current.delete(key);
            patch(key, { state: "done", progress: 100, photo: { name, url, path } });
          }, fail);
        },
      );
    },
    [folder, patch],
  );

  const add = useCallback(
    (files: FileList | null): string => {
      const chosen = Array.from(files ?? []);
      if (!chosen.length) return "";
      const pictures = chosen.filter(
        (file) => file.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/i.test(file.name),
      );
      const room = Math.max(0, MAX_PHOTOS - items.length);
      const accepted = pictures.slice(0, room);
      accepted.forEach((file, index) => {
        // Phones call every picture "image.jpg", so the name alone would overwrite the one before.
        const key = `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`;
        const preview = URL.createObjectURL(file);
        previewsRef.current.set(key, preview);
        setItems((current) => [
          ...current,
          { key, name: file.name || "Photo", state: "uploading", progress: 0, preview },
        ]);
        void shrinkPhoto(file).then((blob) => {
          // Taken off again while it was being shrunk.
          if (!previewsRef.current.has(key)) return;
          blobsRef.current.set(key, blob);
          upload(key, file.name || "Photo");
        });
      });
      if (pictures.length < chosen.length) return "Only pictures can be added here.";
      if (accepted.length < pictures.length) return `A survey holds up to ${MAX_PHOTOS} photos.`;
      return "";
    },
    [items.length, upload],
  );

  const retry = useCallback(
    (key: string) => {
      const item = items.find((entry) => entry.key === key);
      if (item) upload(key, item.name);
    },
    [items, upload],
  );

  const remove = useCallback(
    (key: string) => {
      const task = tasksRef.current.get(key);
      tasksRef.current.delete(key);
      task?.cancel();
      blobsRef.current.delete(key);
      const preview = previewsRef.current.get(key);
      if (preview) URL.revokeObjectURL(preview);
      previewsRef.current.delete(key);
      const path = items.find((item) => item.key === key)?.photo?.path;
      // Nothing points at one that was never sent.
      if (path && !sent.some((photo) => photo.path === path)) void deleteObject(storageRef(storage, path)).catch(() => undefined);
      setItems((current) => current.filter((item) => item.key !== key));
    },
    [items, sent],
  );

  return useMemo(
    () => ({
      items,
      uploaded: items.flatMap((item) => (item.state === "done" && item.photo ? [item.photo] : [])),
      uploadingCount: items.filter((item) => item.state === "uploading").length,
      failedCount: items.filter((item) => item.state === "failed").length,
      add,
      retry,
      remove,
    }),
    [items, add, retry, remove],
  );
}

export function SurveyPhotoField({
  photos,
  label,
  isRequired,
  problem,
  disabled,
}: {
  photos: SurveyPhotosState;
  /** As Settings › Field Control names it. */
  label: string;
  isRequired: boolean;
  /** What stops the survey being sent, once sending was tried. */
  problem: string;
  disabled: boolean;
}) {
  const fieldId = useId();
  const cameraRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState("");
  const isFull = photos.items.length >= MAX_PHOTOS;

  const take = (event: React.ChangeEvent<HTMLInputElement>) => {
    setNotice(photos.add(event.target.files));
    // The same picture can be chosen again after it was removed.
    event.target.value = "";
  };

  return (
    <div className="space-y-2">
      <p id={fieldId} className="text-sm font-medium leading-none">
        {label}
        {isRequired ? <span className="text-rose-600"> *</span> : null}
      </p>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={take} />
      <input ref={filesRef} type="file" accept="image/*" multiple className="hidden" onChange={take} />
      <div className="grid grid-cols-2 gap-2" role="group" aria-labelledby={fieldId}>
        <Button
          id="survey-photos"
          type="button"
          variant="outline"
          className="h-11"
          disabled={disabled || isFull}
          onClick={() => cameraRef.current?.click()}
        >
          <Camera className="mr-2 h-4 w-4" aria-hidden="true" />
          Take photo
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-11"
          disabled={disabled || isFull}
          onClick={() => filesRef.current?.click()}
        >
          <ImagePlus className="mr-2 h-4 w-4" aria-hidden="true" />
          Choose photos
        </Button>
      </div>
      {notice || problem ? (
        <p role="alert" className="text-xs text-rose-700">
          {notice || problem}
        </p>
      ) : null}

      {photos.items.length ? (
        <ul className="space-y-2">
          {photos.items.map((item) => (
            <li key={item.key} className="flex items-center gap-3 rounded-lg border border-border/60 p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.preview} alt="" className="h-14 w-14 shrink-0 rounded-md bg-muted object-cover" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="truncate text-sm" title={item.name}>
                  {item.name}
                </p>
                {item.state === "uploading" ? (
                  <>
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                      Uploading {item.progress}%
                    </p>
                    <div
                      className="h-1.5 overflow-hidden rounded-full bg-muted"
                      role="progressbar"
                      aria-label={`Uploading ${item.name}`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={item.progress}
                    >
                      <div className="h-full rounded-full bg-violet-600" style={{ width: `${item.progress}%` }} />
                    </div>
                  </>
                ) : item.state === "failed" ? (
                  <p role="alert" className="flex items-center gap-1.5 text-xs text-rose-700">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Not uploaded. Check the signal.
                  </p>
                ) : (
                  <p className="text-xs text-emerald-700">Uploaded</p>
                )}
              </div>
              {item.state === "failed" ? (
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="h-10 w-10 shrink-0"
                  disabled={disabled}
                  onClick={() => photos.retry(item.key)}
                  aria-label={`Upload ${item.name} again`}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-10 w-10 shrink-0"
                disabled={disabled}
                onClick={() => photos.remove(item.key)}
                aria-label={`Remove ${item.name}`}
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

/** Photos already stored with an entry, each opening at full size. */
export function SurveyPhotoStrip({ photos }: { photos: readonly SurveyPhoto[] }) {
  if (!photos.length) return null;
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Photos">
      {photos.map((photo, index) => (
        <li key={photo.path || photo.url}>
          <a
            href={photo.url}
            target="_blank"
            rel="noopener noreferrer"
            className="block rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photo.url}
              alt={`Site photo ${index + 1} of ${photos.length}. Opens at full size.`}
              loading="lazy"
              className="h-20 w-20 rounded-lg border border-border/60 bg-muted object-cover"
            />
          </a>
        </li>
      ))}
    </ul>
  );
}
