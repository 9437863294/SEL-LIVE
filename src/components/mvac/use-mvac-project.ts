"use client";

/**
 * Resolves `?project={mappingId}` into the project the MVAC screens run against.
 *
 * The same shape as the JMC and Survey equivalents: an explicit resolving state, so the screens
 * hold their skeleton rather than briefly rendering as though no project were selected, and a read
 * that failed reported as `failed` with `retry`, so a dropped connection is not shown as "Select a
 * project first". `notFound` stays true as well: there is still no project to work on.
 */

import { useCallback, useEffect, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { PM_PROJECT_COLLECTION } from "@/lib/project-management-projects";

export interface MvacProjectState {
  /** The mapped `projects/{id}`; empty until the mapping document has been read. */
  globalProjectId: string;
  projectName: string;
  isResolving: boolean;
  /** No mapping id was supplied, or it names a mapping that does not exist. */
  notFound: boolean;
  /** The project could not be read at all. Check it before `notFound`. */
  failed: boolean;
  retry: () => void;
}

interface ResolvedProject {
  /** What was asked for, so an answer is never shown against another project or an older attempt. */
  mappingId: string;
  attempt: number;
  globalProjectId: string;
  projectName: string;
  failed: boolean;
}

export function useMvacProject(mappingId: string): MvacProjectState {
  const [resolved, setResolved] = useState<ResolvedProject | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!mappingId) return;
    let cancelled = false;
    void (async () => {
      try {
        const snapshot = await getDoc(doc(db, PM_PROJECT_COLLECTION, mappingId));
        if (cancelled) return;
        const data = snapshot.exists()
          ? (snapshot.data() as { globalProjectId?: unknown; projectName?: unknown })
          : null;
        setResolved({
          mappingId,
          attempt,
          globalProjectId: String(data?.globalProjectId ?? ""),
          projectName: String(data?.projectName ?? ""),
          failed: false,
        });
      } catch (error) {
        console.error("Failed to resolve the Project Management project mapping:", error);
        if (cancelled) return;
        setResolved({ mappingId, attempt, globalProjectId: "", projectName: "", failed: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mappingId, attempt]);

  const current =
    resolved && resolved.mappingId === mappingId && resolved.attempt === attempt ? resolved : null;
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return {
    globalProjectId: current?.globalProjectId ?? "",
    projectName: current?.projectName ?? "",
    isResolving: Boolean(mappingId) && !current,
    notFound: !mappingId || Boolean(current && !current.globalProjectId),
    failed: Boolean(current?.failed),
    retry,
  };
}
