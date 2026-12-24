"use client";

/**
 * Data for Project Management › Settings › Access: the register (read through the server, which
 * checks the caller), the projects to choose from, and the save.
 */

import { useEffect, useMemo, useState } from "react";
import { readPmProjectList, type PmProjectRow } from "@/components/project-management/pm-project-list";
import { auth } from "@/lib/firebase";
import { withDesignations } from "@/lib/people-directory-client";
import { diffPmAccess, type PmAccessEntry } from "@/lib/project-management-access";
import type { PmAccessRegister } from "@/lib/project-management-access-server";
import { asSavedEntries, type AccessPerson } from "@/lib/project-management-settings-access";

export const PM_ACCESS_BASE_PATH = "/project-management/settings/access";
export const pmAccessPersonHref = (userId?: string) =>
  userId ? `${PM_ACCESS_BASE_PATH}/person?user=${encodeURIComponent(userId)}` : `${PM_ACCESS_BASE_PATH}/person`;

export type PmAccessProject = PmProjectRow;

export type AccessRegister = Omit<PmAccessRegister, "people"> & { people: AccessPerson[] };

/** Saved, or why not. */
export type AccessSaveResult = { saved: true } | { saved: false; message: string };

const API = "/api/project-management/access";

async function authorisedFetch(init: RequestInit = {}): Promise<Response> {
  const token = await auth.currentUser?.getIdToken();
  return fetch(API, {
    ...init,
    headers: {
      ...(init.headers ?? {}),
      "Content-Type": "application/json",
      Authorization: `Bearer ${token ?? ""}`,
    },
  });
}

/** A refusal in words that can be shown as they are. */
class AccessRefusal extends Error {}

/** The server says itself why it refused something; a fault, or a permission's key, says nothing to the reader. */
const refusalFrom = async (response: Response, denied: string, failed: string) => {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  const said = body?.error ?? "";
  if (response.status >= 500 || !said) return new AccessRefusal(failed);
  return new AccessRefusal(/permission on .+ is required/i.test(said) ? denied : said);
};

const LOAD_FAILED = "Who has access could not be loaded. Check your connection and try again.";
const SAVE_FAILED = "The access could not be saved. Check your connection and try again.";

async function readRegister(): Promise<AccessRegister> {
  const response = await authorisedFetch();
  if (!response.ok) {
    throw await refusalFrom(response, "You do not have permission to see who has access.", LOAD_FAILED);
  }
  const register = (await response.json()) as AccessRegister;
  // The logins know a name and an email; the code and the designation are HR's.
  const named = await withDesignations(register.people);
  return {
    ...register,
    people: register.people.map((person, index) => ({
      ...person,
      employeeNo: named[index].employeeNo,
      designation: named[index].designation || person.designation,
      department: named[index].department || person.department,
    })),
  };
}

export function usePmAccess(enabled: boolean) {
  /** Null until it has been read. */
  const [register, setRegister] = useState<AccessRegister | null>(null);
  const [projects, setProjects] = useState<PmAccessProject[]>([]);
  /** Why the last read failed. */
  const [failure, setFailure] = useState("");
  const [isFetching, setIsFetching] = useState(true);
  const [loads, setLoads] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let isStale = false;
    const load = async () => {
      setIsFetching(true);
      try {
        const [nextRegister, nextProjects] = await Promise.all([readRegister(), readPmProjectList()]);
        if (isStale) return;
        setRegister(nextRegister);
        setProjects(nextProjects);
        setFailure("");
      } catch (error) {
        if (isStale) return;
        console.error("Failed to load Project Management access:", error);
        setFailure(error instanceof AccessRefusal ? error.message : LOAD_FAILED);
      }
      setIsFetching(false);
    };
    void load();
    return () => {
      isStale = true;
    };
  }, [enabled, loads]);

  /**
   * Replaces one person's rights with `entries`. That replaces everything given here, so what the
   * editor started from is sent along: the server refuses (409) when it is no longer what is stored,
   * instead of undoing somebody else's change without a word.
   */
  const save = async (person: AccessPerson, entries: PmAccessEntry[], reason: string): Promise<AccessSaveResult> => {
    try {
      const response = await authorisedFetch({
        method: "POST",
        body: JSON.stringify({ userId: person.userId, entries, reason, expected: person.entries }),
      });
      if (!response.ok) {
        const refusal = await refusalFrom(response, "You do not have permission to change access.", SAVE_FAILED);
        const now = response.status === 409 ? await readRegister().catch(() => null) : null;
        if (!now) throw refusal;
        // The editor compares what was chosen with this, so it now shows the other person's change.
        setRegister(now);
        const stored = now.people.find((each) => each.userId === person.userId)?.entries ?? [];
        const left = diffPmAccess(stored, entries);
        // What is stored may be this very change: a first try that went through, its answer lost.
        if (!left.added.length && !left.removed.length) return { saved: true };
        return {
          saved: false,
          message:
            "Somebody else has just changed this person's access. The list now compares with what they saved: check it, then save again.",
        };
      }
      const saved = asSavedEntries(entries);
      setRegister(
        (current) =>
          current && {
            ...current,
            people: current.people.map((each) => (each.userId === person.userId ? { ...each, entries: saved } : each)),
          },
      );
      return { saved: true };
    } catch (error) {
      console.error("Failed to save Project Management access:", error);
      return { saved: false, message: error instanceof AccessRefusal ? error.message : SAVE_FAILED };
    }
  };

  const projectNames = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects]);

  return {
    register,
    projects,
    projectNames,
    failure,
    isFetching,
    retry: () => setLoads((count) => count + 1),
    save,
  };
}
