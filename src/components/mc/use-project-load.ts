"use client";

/**
 * One project's data for a Manufacturing Clearance or Inspection screen, read in one go.
 *
 * What is loaded belongs to what was asked for, so switching project never shows the last one's
 * figures under the new name, and a slow answer for the old one is dropped. Reading again keeps what
 * is on screen until the new figures arrive.
 */

import { useCallback, useEffect, useState } from "react";
import { doc, getDocFromServer } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { PM_PROJECT_COLLECTION } from "@/lib/project-management-projects";
import { failureMessage } from "@/lib/project-management-supply-messages";

export interface ProjectLoad<T> {
  data: T | null;
  /**
   * Why the last read failed, in words; null when it worked. With `data` set, what is on screen is
   * older than it should be.
   */
  error: string | null;
  /** Nothing to show yet: the first read is still running. */
  isLoading: boolean;
  /** Reading again with the last figures still on screen. */
  isReloading: boolean;
  reload: () => void;
}

/**
 * `key` names what is wanted — a project, a project and a draft — and is empty while nothing is.
 * `load` must keep its identity for as long as the key does (`useCallback`).
 */
export function useProjectLoad<T>(key: string, load: () => Promise<T>): ProjectLoad<T> {
  const [attempt, setAttempt] = useState(0);
  const [held, setHeld] = useState<{
    key: string;
    attempt: number;
    data: T | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (!key) return;
    let active = true;
    load().then(
      (data) => {
        if (active) setHeld({ key, attempt, data, error: null });
      },
      (error: unknown) => {
        console.error("Project Management: a clearance or inspection screen could not load:", error);
        if (!active) return;
        setHeld((previous) => ({
          key,
          attempt,
          data: previous?.key === key ? previous.data : null,
          error: failureMessage(error, "Check the internet, then try again."),
        }));
      },
    );
    return () => {
      active = false;
    };
  }, [key, load, attempt]);

  const current = key && held?.key === key ? held : null;
  const isSettled = current?.attempt === attempt;
  const reload = useCallback(() => setAttempt((count) => count + 1), []);

  return {
    data: current?.data ?? null,
    error: isSettled ? (current?.error ?? null) : null,
    isLoading: Boolean(key) && !isSettled && !current?.data,
    isReloading: Boolean(current?.data) && !isSettled,
    reload,
  };
}

/**
 * Fails when the server cannot be reached.
 *
 * Firestore answers a query with an empty list, not an error, while it is offline, so a project that
 * could not be read looks exactly like one with nothing in it. A wholly empty answer is therefore
 * confirmed by asking the server itself for the project, which does fail.
 */
export async function confirmReachable(mappingId: string): Promise<void> {
  await getDocFromServer(doc(db, PM_PROJECT_COLLECTION, mappingId));
}
