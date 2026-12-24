"use client";

import { useCallback, useEffect, useState } from "react";
import type { MdlDrawing } from "@/lib/mdl";
import type { ProjectManagementDocument } from "@/lib/project-management-documents";
import { saveFailure } from "@/lib/project-management-mdl-files";
import { loadDocumentLibrary, loadDrawingRegister } from "@/lib/project-management-mdl-service";
import { loadTransmittals } from "@/lib/project-management-mdl-transmittal-service";
import { newestFirst, type DrawingTransmittal } from "@/lib/project-management-mdl-transmittals";

/**
 * Puts a view or a choice in the address, so a reload or a shared link opens the same thing; `null`
 * takes it out. Nothing is fetched and no step is added to the history: Back still leaves the screen.
 */
export function setPageQuery(changes: Record<string, string | null>) {
  const params = new URLSearchParams(window.location.search);
  for (const [name, value] of Object.entries(changes)) {
    if (value) params.set(name, value);
    else params.delete(name);
  }
  window.history.replaceState(null, "", `${window.location.pathname}?${params.toString()}`);
}

interface Loaded<T> {
  id: string;
  attempt: number;
  data: T | null;
  error: string | null;
}

/** What has been read, or why it could not be. */
export interface Loading<T> {
  data: T | null;
  error: string | null;
  /** Nothing to show yet. */
  isLoading: boolean;
  /** Reading, with or without something on screen. */
  isFetching: boolean;
  reload: () => void;
}

/**
 * Reads something of one project, once it is `enabled`. What is held belongs to that project, so
 * switching never shows the last one's records under the new name, and a slow answer for the old one
 * is dropped. After a save the caller patches what is held rather than reading it all again, so the
 * page stays put. `load` has to be the same function on every render.
 */
export function useLoaded<T>(
  id: string,
  enabled: boolean,
  load: (id: string) => Promise<T>,
): Loading<T> & { patch: (change: (data: T) => T) => void } {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null);

  useEffect(() => {
    if (!enabled || !id) return;
    let active = true;
    load(id).then(
      (data) => {
        if (active) setLoaded({ id, attempt, data, error: null });
      },
      (error: unknown) => {
        if (!active) return;
        console.error("Failed to read a project's drawings or documents:", error);
        setLoaded((previous) => ({
          id,
          attempt,
          // A refresh that failed leaves what was already on screen, with the message above it.
          data: previous?.id === id ? previous.data : null,
          error: saveFailure(error, "Check the internet, then try again."),
        }));
      },
    );
    return () => {
      active = false;
    };
  }, [enabled, id, attempt, load]);

  const current = loaded?.id === id ? loaded : null;
  const isFetching = enabled && Boolean(id) && current?.attempt !== attempt;

  const reload = useCallback(() => setAttempt((count) => count + 1), []);
  const patch = useCallback((change: (data: T) => T) => {
    setLoaded((previous) => (previous?.data ? { ...previous, data: change(previous.data) } : previous));
  }, []);

  return {
    data: current?.data ?? null,
    error: current?.error ?? null,
    isLoading: isFetching && !current?.data,
    isFetching,
    reload,
    patch,
  };
}

/** A project's drawing register: its BOQ, drawing records and purchase orders. */
export function useDrawingRegister(mappingId: string, enabled: boolean) {
  const { patch, ...register } = useLoaded(mappingId, enabled, loadDrawingRegister);

  /** Puts records just written over the ones held. */
  const putDrawings = useCallback(
    (records: readonly MdlDrawing[]) =>
      patch((data) => ({
        ...data,
        drawings: { ...data.drawings, ...Object.fromEntries(records.map((record) => [record.id, record])) },
      })),
    [patch],
  );

  /** Marks BOQ items as on the register, or off it. */
  const putOnRegister = useCallback(
    (itemIds: readonly string[], onRegister: boolean) => {
      const changed = new Set(itemIds);
      patch((data) => ({
        ...data,
        boqItems: data.boqItems.map((item) => (changed.has(item.id) ? { ...item, MDL: onRegister ? "Yes" : "No" } : item)),
      }));
    },
    [patch],
  );

  return { ...register, putDrawings, putOnRegister };
}

/** A project's drawing transmittals, newest first. `projectId` is the ERP project; "" while it is not known. */
export function useTransmittals(projectId: string, enabled: boolean) {
  const { patch, ...register } = useLoaded(projectId, enabled, loadTransmittals);

  /** Puts one just written in the place of the one held, or among them. */
  const putTransmittal = useCallback(
    (saved: DrawingTransmittal) => patch((held) => newestFirst([saved, ...held.filter(({ id }) => id !== saved.id)])),
    [patch],
  );

  return { ...register, putTransmittal };
}

/** A project's document library, newest first. */
export function useDocumentLibrary(mappingId: string, enabled: boolean) {
  const { patch, ...library } = useLoaded(mappingId, enabled, loadDocumentLibrary);

  const putDocuments = useCallback(
    (added: readonly ProjectManagementDocument[]) =>
      patch((data) => ({ ...data, documents: [...added, ...data.documents] })),
    [patch],
  );
  const dropDocument = useCallback(
    (id: string) => patch((data) => ({ ...data, documents: data.documents.filter((entry) => entry.id !== id) })),
    [patch],
  );

  return { ...library, putDocuments, dropDocument };
}
