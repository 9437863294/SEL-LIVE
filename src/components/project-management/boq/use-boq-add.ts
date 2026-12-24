"use client";

/**
 * Where lines added by hand go: the open project, the lines its BOQ holds already and the writes.
 * Everything is read from the server: an offline browser would answer with an empty BOQ, and every
 * line typed again would look new.
 */

import { useCallback, useEffect, useState } from "react";
import { collection, doc, getDocFromServer, getDocsFromServer, serverTimestamp } from "firebase/firestore";
import { useAuth } from "@/components/auth/AuthProvider";
import { BoqRefusal, readBoqProject } from "@/components/project-management/boq/boq-project";
import { logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { writeBatch } from "@/lib/firestore-safe-writes";
import { boqHeldLines, boqSerialKey, type BoqAddLine, type BoqHeldLines } from "@/lib/project-management-boq-add";
import { readBoqItem } from "@/lib/project-management-boq-register";

export interface BoqAddTarget {
  projectId: string;
  projectName: string;
  held: BoqHeldLines;
}

export interface BoqAddOutcome {
  /** The ids of the lines now in the BOQ. */
  added: Set<string>;
  /** How many were left out because the BOQ has taken their serial since they were typed. */
  taken: number;
  failed: number;
  /** Why the last of them failed. */
  reason: string;
}

/** Firestore takes 500 writes in one batch. */
const ADD_BATCH = 400;
const BOQ_ITEM_COLLECTION = "boqItems";

async function fetchLines(projectId: string) {
  const snapshot = await getDocsFromServer(collection(db, "projects", projectId, BOQ_ITEM_COLLECTION));
  return snapshot.docs.map((entry) => readBoqItem(entry.id, entry.data()));
}

async function fetchTarget(mappingId: string): Promise<BoqAddTarget> {
  const { globalProjectId: projectId, globalProjectName, name } = await readBoqProject(mappingId);
  const [project, lines] = await Promise.all([
    getDocFromServer(doc(db, "projects", projectId)),
    fetchLines(projectId),
  ]);
  return {
    projectId,
    // The project's own document is optional: its BOQ sits beneath it whether or not it was written.
    projectName: String(project.data()?.projectName || globalProjectName || name),
    held: boqHeldLines(lines),
  };
}

export function useBoqAdd({ mappingId, enabled }: { mappingId: string; enabled: boolean }) {
  const { user } = useAuth();
  const [target, setTarget] = useState<BoqAddTarget | null>(null);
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
        if (!(failure instanceof BoqRefusal)) console.error("Failed to prepare adding BOQ items:", failure);
        if (stale) return;
        setError(
          failure instanceof BoqRefusal
            ? failure.message
            : "The project and its BOQ could not be read. Check your connection, then try again.",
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

  /**
   * Adds the lines whose serial is still free. The BOQ is read again first: somebody may have added
   * the same ones since this page was opened, and if it cannot be read nothing is written.
   */
  const addLines = useCallback(
    async (lines: readonly BoqAddLine[]): Promise<BoqAddOutcome> => {
      if (!user || !target) throw new BoqRefusal("Sign in and choose a project first. Nothing was saved.");
      const { projectId, projectName } = target;
      let stored: Awaited<ReturnType<typeof fetchLines>>;
      try {
        stored = await fetchLines(projectId);
      } catch (failure) {
        console.error("Failed to read the BOQ before adding to it:", failure);
        throw new BoqRefusal(
          "The BOQ could not be read again to make sure no item is added twice, so nothing was saved. Check your connection, then try again.",
        );
      }

      const { serials } = boqHeldLines(stored);
      const free = lines.filter((line) => !serials.has(boqSerialKey(line.data)));
      const boq = collection(db, "projects", projectId, BOQ_ITEM_COLLECTION);
      const written: BoqAddLine[] = [];
      let reason = "";
      for (let start = 0; start < free.length; start += ADD_BATCH) {
        const part = free.slice(start, start + ADD_BATCH);
        const batch = writeBatch(db);
        for (const line of part) {
          batch.set(doc(boq), {
            "Project Name": projectName,
            ...line.data,
            createdAt: serverTimestamp(),
            createdBy: user.id,
            source: "manual_entry",
          });
        }
        try {
          await batch.commit();
        } catch (failure) {
          console.error("Failed to add BOQ items:", failure);
          reason =
            (failure as { code?: unknown } | null)?.code === "permission-denied"
              ? "The database refused it: your access may not cover adding BOQ items."
              : "Check your connection, then save again.";
          break;
        }
        written.push(...part);
      }

      setTarget({ ...target, held: boqHeldLines([...stored, ...written.map((line) => line.data)]) });
      if (written.length) {
        void logUserActivity({
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          module: "Project Management",
          action: "Add BOQ Items",
          details: {
            project: projectName,
            count: written.length,
            // Enough to say which, without writing a long list into the log.
            lines: written.slice(0, 50).map(({ data }) => ({
              erpSlNo: data["ERP SL NO"],
              boqSlNo: data["BOQ SL No"],
              description: String(data.Description).slice(0, 120),
            })),
          },
          projectId,
          collectionName: BOQ_ITEM_COLLECTION,
        });
      }
      return {
        added: new Set(written.map((line) => line.id)),
        taken: lines.length - free.length,
        failed: free.length - written.length,
        reason,
      };
    },
    [target, user],
  );

  return { target, error, retry, isRetrying, addLines };
}
