"use client";

/**
 * Resolves `?project={mappingId}` into the JMC context the Project Management copies of the JMC
 * screens run against.
 *
 * Billing Recon identifies its project by URL slug, available synchronously from the route params.
 * Project Management identifies it by a `projectManagementProjects` mapping document that has to be
 * read before the global project id is known — so this reports an explicit resolving state, and the
 * screens hold their skeleton until it settles rather than briefly rendering as though no project
 * were selected.
 *
 * A read that failed is reported as `failed`, with `retry`, so a dropped connection is not shown as
 * "Select a project first". `notFound` stays true as well: there is still no project to work on.
 *
 * See src/lib/jmc-module.ts for why the two hosts differ only in these few respects.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { PM_PROJECT_COLLECTION } from "@/lib/project-management-projects";
import { projectManagementJmcContext, type PmJmcContext } from "@/lib/jmc-module";
import { moduleTrail } from "@/lib/project-management-jmc-desk";

export interface PmJmcContextState {
  context: PmJmcContext;
  /** True while the mapping document is being read. */
  isResolving: boolean;
  /** True when no mapping id was supplied, or it names a mapping that does not exist. */
  notFound: boolean;
  /** The project could not be read at all. Check it before `notFound`. */
  failed: boolean;
  retry: () => void;
  /** The mapped project's Project Management name, for page subtitles. */
  projectName: string;
}

/** The path above the title of a JMC screen. */
export const jmcTrail = ({ context, projectName }: Pick<PmJmcContextState, "context" | "projectName">) =>
  moduleTrail(context.mappingId, projectName, { label: "JMC", href: context.jmcHref() });

interface ResolvedProject {
  /** What was asked for, so an answer is never shown against another project or an older attempt. */
  mappingId: string;
  attempt: number;
  globalProjectId: string;
  projectName: string;
  failed: boolean;
}

export function useProjectManagementJmcContext(mappingId: string): PmJmcContextState {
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
  const globalProjectId = current?.globalProjectId ?? "";

  const context = useMemo(
    () => projectManagementJmcContext(mappingId, globalProjectId),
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
  };
}
