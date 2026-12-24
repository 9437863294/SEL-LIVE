"use client";

/**
 * Makes the open project the scope of every Project Management permission check below it.
 *
 * Mounted by the Project Management layouts. It reads `?project=` (a `projectManagementProjects`
 * id), looks up that mapping's `globalProjectId` — the id project grants are keyed by — and hands
 * it to `useAuthorization`, which then checks `can("Edit", "Project Management.BOQ")` as
 * `can("Edit", "Project Management.BOQ", globalProjectId)`. See
 * `src/lib/project-management-project-scope.ts`.
 *
 * The URL is read in its own Suspense boundary, so this does not turn the whole module into a
 * client-rendered subtree the way a bare `useSearchParams` in a layout would.
 */

import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { PM_PROJECT_COLLECTION } from "@/lib/project-management-projects";
import { PmProjectScopeContext, type PmProjectScope } from "@/hooks/pm-project-scope-context";

/**
 * mapping id → its `globalProjectId` (`""` when the mapping is missing or unmapped) and name.
 * Mappings don't move, so one read per mapping per session.
 */
const resolved = new Map<string, { globalProjectId: string; projectName: string }>();
/** No project open. One shared object, so the context value stays stable from render to render. */
const NONE = { globalProjectId: "", projectName: "" };
/** When a lookup that failed is tried again. */
const RETRY_AFTER_MS = [2_000, 5_000, 15_000, 45_000];

function ProjectParamReader({ onChange }: { onChange: (mappingId: string) => void }) {
  const mappingId = useSearchParams()?.get("project") ?? "";
  useEffect(() => {
    onChange(mappingId);
  }, [mappingId, onChange]);
  return null;
}

export function PmProjectScopeProvider({ children }: { children: ReactNode }) {
  const [mappingId, setMappingId] = useState<string | null>(null);
  // Bumped when a lookup lands, so the cached answer is read again.
  const [, setResolvedCount] = useState(0);
  /** The project whose last lookup failed: checks go on without it until a later one lands. */
  const [failedId, setFailedId] = useState<string | null>(null);

  useEffect(() => {
    if (!mappingId || resolved.has(mappingId)) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const lookUp = async (attempt: number) => {
      try {
        const data = (await getDoc(doc(db, PM_PROJECT_COLLECTION, mappingId))).data();
        resolved.set(mappingId, {
          globalProjectId: String(data?.globalProjectId ?? ""),
          projectName: String(data?.projectName ?? data?.globalProjectName ?? ""),
        });
        if (!cancelled) setResolvedCount((count) => count + 1);
      } catch (error) {
        console.error("Could not resolve the open project for permission checks:", error);
        if (cancelled) return;
        // Not remembered as an answer: whoever has rights on this project alone would be told
        // "Access denied" on every screen of it until the browser was restarted.
        setFailedId(mappingId);
        const wait = RETRY_AFTER_MS[attempt];
        if (wait !== undefined) timer = setTimeout(() => void lookUp(attempt + 1), wait);
      }
    };
    void lookUp(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mappingId]);

  const known =
    mappingId === null
      ? undefined
      : mappingId
        ? (resolved.get(mappingId) ?? (failedId === mappingId ? NONE : undefined))
        : NONE;
  const value = useMemo<PmProjectScope>(
    () => ({
      mappingId,
      globalProjectId: known?.globalProjectId || null,
      isResolving: known === undefined,
      projectName: known?.projectName ?? "",
    }),
    [mappingId, known],
  );

  return (
    <PmProjectScopeContext.Provider value={value}>
      <Suspense fallback={null}>
        <ProjectParamReader onChange={setMappingId} />
      </Suspense>
      {children}
    </PmProjectScopeContext.Provider>
  );
}
