"use client";

/**
 * The company's people, for choosing who is responsible. Read when a picker is first opened and kept
 * for the session, so five registers and their forms share one read of the directory.
 */

import { useSyncExternalStore } from "react";
import { collection, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { personSearchText, personSubtitle, resolveDesignation } from "@/lib/people-directory";
import { withDesignations } from "@/lib/people-directory-client";
import type { User } from "@/lib/types";

/** Shown as `code · name · detail`: employee code, name, designation (else department, else email). */
export interface ControlPerson {
  id: string;
  name: string;
  code: string;
  detail: string;
  /** Everything the person can be found by, in lower case. */
  search: string;
}

interface Directory {
  status: "idle" | "loading" | "ready" | "failed";
  people: readonly ControlPerson[];
}

const IDLE: Directory = { status: "idle", people: [] };
let directory: Directory = IDLE;
const listeners = new Set<() => void>();

function publish(next: Directory) {
  directory = next;
  listeners.forEach((listener) => listener());
}

function toPerson(user: User): ControlPerson {
  const name = (user.name || "").trim() || (user.email || "").trim() || "Unnamed user";
  const code = resolveDesignation(user).employeeCode ?? "";
  const subtitle = personSubtitle(user);
  return {
    id: user.id,
    name,
    code,
    detail: subtitle === name ? "" : subtitle,
    search: `${personSearchText(user)} ${code}`.toLowerCase(),
  };
}

/** Reads the directory once. Safe to call on every opening; after a failure it tries again. */
export async function loadControlPeople(): Promise<void> {
  if (directory.status === "loading" || directory.status === "ready") return;
  publish({ status: "loading", people: [] });
  try {
    const snapshot = await getDocs(collection(db, "users"));
    const users = snapshot.docs
      .map((entry) => ({ ...(entry.data() as Omit<User, "id">), id: entry.id }))
      .filter((user) => user.status !== "Inactive");
    const people = (await withDesignations(users)).map(toPerson);
    people.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    publish({ status: "ready", people });
  } catch (error) {
    console.error("Failed to load the people directory:", error);
    publish({ status: "failed", people: [] });
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The directory as it stands; call `loadControlPeople` to fill it. */
export const useControlPeople = (): Directory =>
  useSyncExternalStore(
    subscribe,
    () => directory,
    () => IDLE,
  );
