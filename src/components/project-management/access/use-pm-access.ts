"use client";

/**
 * Data for Project Management › Settings › Access: the register (read through the server, which
 * checks the caller), the projects to choose from, and the save.
 */

import { useCallback, useEffect, useState } from "react";
import { collection, getDocs } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { PM_PROJECT_COLLECTION } from "@/lib/project-management-projects";
import type { PmAccessEntry } from "@/lib/project-management-access";
import type { PmAccessRegister } from "@/lib/project-management-access-server";

export const PM_ACCESS_BASE_PATH = "/project-management/settings/access";
export const pmAccessPersonHref = (userId?: string) =>
  userId ? `${PM_ACCESS_BASE_PATH}/person?user=${encodeURIComponent(userId)}` : `${PM_ACCESS_BASE_PATH}/person`;

/** A Project Management project, as the pickers offer it: the mapping's name, the global id. */
export interface PmAccessProject {
  /** `projects` doc id — what grants are keyed by. */
  id: string;
  name: string;
  active: boolean;
}

const API = "/api/project-management/access";

async function authorisedFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = await auth.currentUser?.getIdToken();
  return fetch(input, {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      "Content-Type": "application/json",
      Authorization: `Bearer ${token ?? ""}`,
    },
  });
}

const errorFrom = async (response: Response) => {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error || `The server answered ${response.status}.`;
};

export function usePmAccess(enabled: boolean) {
  const [register, setRegister] = useState<PmAccessRegister | null>(null);
  const [projects, setProjects] = useState<PmAccessProject[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const reload = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [response, mappings] = await Promise.all([
        authorisedFetch(API),
        getDocs(collection(db, PM_PROJECT_COLLECTION)),
      ]);
      if (!response.ok) throw new Error(await errorFrom(response));
      setRegister((await response.json()) as PmAccessRegister);

      // One row per company project: a project mapped twice is still one place to grant access.
      const byId = new Map<string, PmAccessProject>();
      for (const mapping of mappings.docs) {
        const data = mapping.data();
        const id = String(data.globalProjectId ?? "");
        if (!id) continue;
        const active = data.status === "Active";
        const existing = byId.get(id);
        if (!existing || (active && !existing.active)) {
          byId.set(id, { id, name: String(data.projectName || data.globalProjectName || id), active });
        }
      }
      setProjects([...byId.values()].sort((a, b) => a.name.localeCompare(b.name)));
    } catch (loadError) {
      console.error("Failed to load Project Management access:", loadError);
      setError(loadError instanceof Error ? loadError.message : "Access could not be loaded.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    // Reading the register once is the "sync with an external system" case effects are for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [enabled, reload]);

  const save = useCallback(
    async (userId: string, entries: PmAccessEntry[], reason: string) => {
      const response = await authorisedFetch(API, {
        method: "POST",
        body: JSON.stringify({ userId, entries, reason }),
      });
      if (!response.ok) throw new Error(await errorFrom(response));
      return (await response.json()) as { added: number; removed: number };
    },
    [],
  );

  return { register, projects, error, isLoading: enabled && isLoading, reload, save };
}
