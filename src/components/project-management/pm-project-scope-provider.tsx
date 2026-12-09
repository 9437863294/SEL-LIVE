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

/** mapping id → globalProjectId (`""` when the mapping is missing or unmapped). Mappings don't move. */
const resolved = new Map<string, string>();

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

  useEffect(() => {
    if (!mappingId || resolved.has(mappingId)) return;
    let cancelled = false;
    void (async () => {
      let globalProjectId = "";
      try {
        const snapshot = await getDoc(doc(db, PM_PROJECT_COLLECTION, mappingId));
        globalProjectId = String(snapshot.data()?.globalProjectId ?? "");
      } catch (error) {
        console.error("Could not resolve the open project for permission checks:", error);
      }
      resolved.set(mappingId, globalProjectId);
      if (!cancelled) setResolvedCount((count) => count + 1);
    })();
    return () => {
      cancelled = true;
    };
  }, [mappingId]);

  const known = mappingId === null ? undefined : mappingId ? resolved.get(mappingId) : "";
  const value = useMemo<PmProjectScope>(
    () => ({
      mappingId,
      globalProjectId: known || null,
      isResolving: known === undefined,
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
