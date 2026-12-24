"use client";

/**
 * Where a BOQ import goes: the open project, the company's columns, the lines the BOQ holds already
 * and the writes. Everything is read from the server, so an offline browser refuses the import
 * instead of taking a long BOQ for an empty one and adding all of it again.
 */

import { useCallback, useEffect, useState } from "react";
import { collection, doc, getDocFromServer, getDocsFromServer, serverTimestamp } from "firebase/firestore";
import { useAuth } from "@/components/auth/AuthProvider";
import { BoqRefusal, readBoqProject } from "@/components/project-management/boq/boq-project";
import { logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { writeBatch } from "@/lib/firestore-safe-writes";
import {
  BOQ_COLUMN_SETTINGS_COLLECTION,
  BOQ_COLUMN_SETTINGS_DOC,
  mergeBoqColumns,
  type BoqColumnConfig,
} from "@/lib/project-management-boq-columns";
import {
  boqImportKey,
  stillNewBoqRows,
  type BoqColumnMap,
  type BoqImportRow,
} from "@/lib/project-management-boq-import";
import { readBoqItem } from "@/lib/project-management-boq-register";

export interface BoqImportTarget {
  mappingId: string;
  projectId: string;
  projectName: string;
  columns: BoqColumnConfig[];
}

export interface BoqImportOutcome {
  added: number;
  /** Lines somebody else added since the check; theirs were left as they are. */
  addedByOthers: number;
  failed: BoqImportRow[];
  /** Why the last of them failed. */
  reason: string;
}

/** Firestore takes 500 writes in one batch. */
const IMPORT_BATCH = 400;
const BOQ_ITEM_COLLECTION = "boqItems";

/**
 * Each line's document id, kept with its row. A write can arrive although its answer is lost; the
 * second try then finds the line under this id instead of adding it again.
 */
const documentIds = new WeakMap<BoqImportRow, string>();

async function fetchTarget(mappingId: string): Promise<BoqImportTarget> {
  const [{ globalProjectId: projectId, globalProjectName }, settingsDoc] = await Promise.all([
    readBoqProject(mappingId),
    getDocFromServer(doc(db, BOQ_COLUMN_SETTINGS_COLLECTION, BOQ_COLUMN_SETTINGS_DOC)),
  ]);
  // Its own document is optional: the BOQ sits beneath it whether or not it was ever written.
  const project = (await getDocFromServer(doc(db, "projects", projectId))).data();
  return {
    mappingId,
    projectId,
    projectName: String((project ? project.projectName : globalProjectName) ?? ""),
    columns: mergeBoqColumns(settingsDoc.data()?.columns),
  };
}

/** The lines the BOQ holds now: by what names them, and by document id. */
async function fetchHeld(projectId: string) {
  const snapshot = await getDocsFromServer(collection(db, "projects", projectId, BOQ_ITEM_COLLECTION));
  const byKey = new Map<string, Readonly<Record<string, unknown>>>();
  const ids = new Set<string>();
  for (const entry of snapshot.docs) {
    const data = entry.data();
    ids.add(entry.id);
    const key = boqImportKey(data);
    if (key && !byKey.has(key)) byKey.set(key, readBoqItem(entry.id, data));
  }
  return { byKey, ids };
}

const slugOf = (name: string) =>
  name
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\w-]+/g, "");

export function useBoqImport({ mappingId, enabled }: { mappingId: string; enabled: boolean }) {
  const { user } = useAuth();
  const [target, setTarget] = useState<BoqImportTarget | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);
  /** Bumped to read again; the effect below does the reading. */
  const [attempts, setAttempts] = useState(0);

  useEffect(() => {
    if (!enabled || !mappingId) return;
    let stale = false;
    fetchTarget(mappingId)
      .then((next) => {
        if (stale) return;
        setTarget(next);
        setError(null);
      })
      .catch((failure: unknown) => {
        console.error("Failed to prepare the BOQ import:", failure);
        if (stale) return;
        setError(
          failure instanceof BoqRefusal
            ? failure.message
            : "The project and its BOQ columns could not be read. Check your connection, then try again.",
        );
      })
      .finally(() => {
        if (!stale) setIsRetrying(false);
      });
    return () => {
      stale = true;
    };
  }, [attempts, enabled, mappingId]);

  const retry = useCallback(() => {
    setIsRetrying(true);
    setAttempts((count) => count + 1);
  }, []);

  const projectId = target?.projectId ?? "";
  const projectName = target?.projectName ?? "";

  /** The BOQ as it is now, by `boqImportKey`, to judge the file's rows against. */
  const readHeld = useCallback(async () => (await fetchHeld(projectId)).byKey, [projectId]);

  /**
   * Adds the rows that are still new. The BOQ is read again first, and if that fails nothing is
   * written. Safe to call again with the rows that failed.
   */
  const addRows = useCallback(
    async (rows: readonly BoqImportRow[], fileName: string, onProgress: (share: number) => void): Promise<BoqImportOutcome> => {
      if (!user || !projectId) throw new BoqRefusal("Sign in and choose a project first. Nothing was imported.");
      let held: Awaited<ReturnType<typeof fetchHeld>>;
      try {
        held = await fetchHeld(projectId);
      } catch (failure) {
        console.error("Failed to read the BOQ before importing:", failure);
        throw new BoqRefusal(
          "The BOQ could not be read again to make sure no line is added twice, so nothing was written. Check your connection, then try again.",
        );
      }

      const boq = collection(db, "projects", projectId, BOQ_ITEM_COLLECTION);
      const missing = rows.filter((row) => !held.ids.has(documentIds.get(row) ?? ""));
      const arrived = rows.length - missing.length;
      const { rows: left, added: addedByOthers } = stillNewBoqRows(missing, held.byKey);

      const failed: BoqImportRow[] = [];
      let reason = "";
      for (let start = 0; start < left.length; start += IMPORT_BATCH) {
        const part = left.slice(start, start + IMPORT_BATCH);
        try {
          const batch = writeBatch(db);
          for (const row of part) {
            const id = documentIds.get(row) ?? doc(boq).id;
            documentIds.set(row, id);
            batch.set(doc(boq, id), {
              ...row.data,
              createdAt: serverTimestamp(),
              createdBy: user.id,
              source: "excel_import",
              fileName,
            });
          }
          await batch.commit();
        } catch (failure) {
          console.error("Failed to import BOQ lines:", failure);
          failed.push(...part);
          reason =
            (failure as { code?: unknown } | null)?.code === "permission-denied"
              ? "The database refused it: your access may not cover adding BOQ lines."
              : "They could not be saved. Check your connection, then try them again.";
        }
        onProgress(Math.min(1, (start + part.length) / left.length));
      }
      return { added: arrived + left.length - failed.length, addedByOthers, failed, reason };
    },
    [projectId, user],
  );

  /** The import in the activity log, as it has always been written there. */
  const logImport = useCallback(
    (details: {
      fileName: string;
      sheet: string;
      totalRows: number;
      importedRows: number;
      skippedRows: number;
      failedRows: number;
      columnMap: BoqColumnMap;
    }) => {
      if (!user) return;
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: "Project Management",
        action: "Import BOQ",
        details: { project: slugOf(projectName), ...details },
        projectId,
        collectionName: BOQ_ITEM_COLLECTION,
      });
    },
    [projectId, projectName, user],
  );

  return {
    // Never another project's name over this one's file.
    target: target?.mappingId === mappingId ? target : null,
    error,
    retry,
    isRetrying,
    readHeld,
    addRows,
    logImport,
  };
}
