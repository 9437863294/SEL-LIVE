"use client";

/**
 * Who may do what on Store & Stock's BOQ screens.
 *
 * Those screens read and write the project's `boqItems` — the same lines Project Management's BOQ
 * works on — and used to check nothing at all (`canViewModule = true`). So:
 *
 *   - viewing answers to Store & Stock › Projects › View BOQ, for this project, as the project
 *     dashboard's BOQ tile already does;
 *   - changing a line answers to the Project Management BOQ right that changes it there too
 *     (Import, Add Manual, Edit, Delete), so this screen is no back door around them.
 */

import { useEffect, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuthorization } from "@/hooks/useAuthorization";
import { resolveProjectBySlug } from "@/lib/project-slug";

const PM_BOQ = "Project Management.BOQ";

export interface StoreBoqAccess {
  isLoading: boolean;
  canView: boolean;
  canImport: boolean;
  canAdd: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export function useStoreBoqAccess(projectSlug: string): StoreBoqAccess {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [isResolving, setIsResolving] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setIsResolving(true);
      try {
        const snapshot = await getDocs(collection(db, "projects"));
        const projects = snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })) as {
          id: string;
          projectName?: unknown;
        }[];
        if (!cancelled) setProjectId(resolveProjectBySlug(projects, projectSlug)?.id ?? null);
      } catch (error) {
        console.error("Failed to resolve the project for BOQ access:", error);
        if (!cancelled) setProjectId(null);
      } finally {
        if (!cancelled) setIsResolving(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectSlug]);

  const isLoading = isAuthLoading || isResolving;
  const canView =
    !isLoading &&
    Boolean(projectId) &&
    can("View BOQ", "Store & Stock Management.Projects", projectId ?? undefined);

  // On this project, so a per-project grant counts here as it does in Project Management.
  const scope = projectId ?? undefined;
  return {
    isLoading,
    canView,
    canImport: canView && can("Import", PM_BOQ, scope),
    canAdd: canView && can("Add Manual", PM_BOQ, scope),
    canEdit: canView && can("Edit", PM_BOQ, scope),
    canDelete: canView && can("Delete", PM_BOQ, scope),
  };
}
