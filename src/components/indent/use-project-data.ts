"use client";

/**
 * Reads a screen's data for the open project, once per `key`.
 *
 * What the Indent, RFQ and planner screens each did by hand, and each got partly wrong: an answer
 * that arrives after the project was switched is dropped, a failed read is an `error` to show (not
 * an empty list), and `reload` keeps the present data on screen until the new data is in — acting
 * on one record no longer blanks the register and loses the reader's place.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { failureMessage } from "@/lib/project-management-supply-messages";

interface Answer<T> {
  key: string;
  attempt: number;
  data: T | null;
  error: string;
  loadedAt: number;
}

export interface ProjectData<T> {
  /** The last data read for this key; still there while reloading, and after a reload that failed. */
  data: T | null;
  error: string;
  /** The first read for this key is still on its way. */
  isLoading: boolean;
  isReloading: boolean;
  /** When `data` was read, to measure deadlines from. */
  loadedAt: number;
  reload: () => void;
}

/** `key` names what is read (a project, a record); while it is empty nothing is. */
export function useProjectData<T>(key: string, load: () => Promise<T>): ProjectData<T> {
  const [answer, setAnswer] = useState<Answer<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const latestLoad = useRef(load);
  useEffect(() => {
    latestLoad.current = load;
  });

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    latestLoad.current().then(
      (data) => {
        if (!cancelled) setAnswer({ key, attempt, data, error: "", loadedAt: Date.now() });
      },
      (error) => {
        console.error("A Project Management screen could not load its data:", error);
        if (cancelled) return;
        setAnswer((previous) => {
          const kept = previous?.key === key ? previous : null;
          return {
            key,
            attempt,
            data: kept?.data ?? null,
            error: failureMessage(error, "Check the internet and try again."),
            loadedAt: kept?.loadedAt ?? 0,
          };
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, attempt]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  const current = answer?.key === key ? answer : null;
  return {
    data: current?.data ?? null,
    error: current?.error ?? "",
    isLoading: Boolean(key) && !current,
    isReloading: Boolean(current) && current?.attempt !== attempt,
    loadedAt: current?.loadedAt ?? 0,
    reload,
  };
}
