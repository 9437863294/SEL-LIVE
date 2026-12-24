"use client";

/**
 * Resolves `?project={mappingId}` into the context the RFQ screens run against.
 *
 * Same shape as the JMC, Survey and Indent equivalents: the mapping document has to be read before
 * the global project id is known, so this reports an explicit resolving state and the screens hold
 * their skeleton rather than briefly rendering as though no project were selected.
 *
 * Also returns the mapped project's global name, which the award screens need when creating a
 * purchase order.
 *
 * A read that failed is reported as `failed`, with `retry`, so a dropped connection is not shown as
 * "Select a project first". `notFound` stays true as well: there is still no project to work on.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { PM_PROJECT_COLLECTION } from "@/lib/project-management-projects";
import {
  projectManagementRfqContext,
  type PmRfqContext,
} from "@/lib/project-management-rfq-workflow";

export interface PmRfqContextState {
  context: PmRfqContext;
  isResolving: boolean;
  notFound: boolean;
  /** The project could not be read at all. Check it before `notFound`. */
  failed: boolean;
  retry: () => void;
  projectName: string;
  globalProjectName: string;
}

interface ResolvedProject {
  /** What was asked for, so an answer is never shown against another project or an older attempt. */
  mappingId: string;
  attempt: number;
  globalProjectId: string;
  projectName: string;
  globalProjectName: string;
  failed: boolean;
}

export function useProjectManagementRfqContext(mappingId: string): PmRfqContextState {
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
          ? (snapshot.data() as {
              globalProjectId?: unknown;
              projectName?: unknown;
              globalProjectName?: unknown;
            })
          : null;
        setResolved({
          mappingId,
          attempt,
          globalProjectId: String(data?.globalProjectId ?? ""),
          projectName: String(data?.projectName ?? ""),
          globalProjectName: String(data?.globalProjectName ?? ""),
          failed: false,
        });
      } catch (error) {
        console.error("Failed to resolve the Project Management project mapping:", error);
        if (cancelled) return;
        setResolved({
          mappingId,
          attempt,
          globalProjectId: "",
          projectName: "",
          globalProjectName: "",
          failed: true,
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mappingId, attempt]);

  const current =
    resolved && resolved.mappingId === mappingId && resolved.attempt === attempt ? resolved : null;
  const globalProjectId = current?.globalProjectId ?? "";

  const context = useMemo(
    () => projectManagementRfqContext(mappingId, globalProjectId),
    [mappingId, globalProjectId],
  );
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  return {
    context,
    isResolving: Boolean(mappingId) && !current,
    notFound: !mappingId || Boolean(current && !current.globalProjectId),
    failed: Boolean(current?.failed),
    retry,
    projectName: current?.projectName ?? "",
    globalProjectName: current?.globalProjectName ?? "",
  };
}
