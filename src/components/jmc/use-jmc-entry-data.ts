"use client";

/**
 * What Create JMC reads: the projects a JMC can be raised on, and for the one chosen its BOQ, its
 * certificates (what each item has left to certify comes from them) and the number the next one gets.
 *
 * Only the chosen project is read. The page used to read the BOQ and the certificates of every project
 * in the company, and showed nothing as certified when any one of them failed.
 */

import { useCallback, useEffect, useState } from "react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { projectJmcSerialCollection } from "@/lib/billing-recon/register";
import { jmcSerialConfigId } from "@/lib/jmc-module";
import type { JmcRegisterEntry } from "@/lib/project-management-jmc-dashboard";
import { fromServer } from "@/lib/project-management-jmc-desk";
import { jmcNumberOf, type JmcBoqLine } from "@/lib/project-management-jmc-register";
import type { Project } from "@/lib/types";

/* ── The projects ───────────────────────────────────────────────────────────────────────────── */

/** Every project, for the picker; empty until read, and `failed` when it could not be. */
export function useJmcProjects(): { projects: Project[]; failed: boolean; retry: () => void } {
  const [projects, setProjects] = useState<Project[]>([]);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let isLeft = false;
    getDocs(collection(db, "projects"))
      .then(fromServer)
      .then((snapshot) => {
        if (isLeft) return;
        setFailed(false);
        setProjects(
          snapshot.docs
            .map((entry) => ({ ...entry.data(), id: entry.id }) as Project)
            .sort((a, b) =>
              String(a.projectName ?? "").localeCompare(String(b.projectName ?? ""), "en", { numeric: true }),
            ),
        );
      })
      .catch((error) => {
        console.error("The list of projects could not be read:", error);
        if (!isLeft) setFailed(true);
      });
    return () => {
      isLeft = true;
    };
  }, [attempt]);

  return { projects, failed, retry: useCallback(() => setAttempt((value) => value + 1), []) };
}

/* ── The chosen project ─────────────────────────────────────────────────────────────────────── */

export type JmcBoqItem = { id: string } & Record<string, unknown>;

export interface JmcEntryData {
  projectId: string;
  /** The project as it is now: its order number, and which number series it draws from. */
  project: Project;
  boqItems: JmcBoqItem[];
  entries: JmcRegisterEntry[];
}

/** A project's certificates as they stand, read again before one is saved against them. */
export async function readJmcEntries(projectId: string): Promise<JmcRegisterEntry[]> {
  const snapshot = await getDocs(collection(db, "projects", projectId, "jmcEntries")).then(fromServer);
  return snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id }));
}

async function readEntryData(projectId: string): Promise<JmcEntryData> {
  const [project, boq, entries] = await Promise.all([
    getDoc(doc(db, "projects", projectId)),
    getDocs(collection(db, "projects", projectId, "boqItems")).then(fromServer),
    readJmcEntries(projectId),
  ]);
  if (!project.exists()) throw new Error("The project is no longer there.");
  return {
    projectId,
    project: { ...project.data(), id: project.id } as Project,
    boqItems: boq.docs.map((entry) => ({ ...entry.data(), id: entry.id })),
    entries,
  };
}

export function useJmcEntryData(projectId: string) {
  const [data, setData] = useState<JmcEntryData | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** The read that came back last, whether it brought anything or not. */
  const [answered, setAnswered] = useState<{ projectId: string; attempt: number; failed: boolean } | null>(null);

  useEffect(() => {
    if (!projectId) return;
    let isLeft = false;
    readEntryData(projectId).then(
      (read) => {
        if (isLeft) return;
        setData(read);
        setAnswered({ projectId, attempt, failed: false });
      },
      (error) => {
        console.error("The project's BOQ and certificates could not be read:", error);
        if (!isLeft) setAnswered({ projectId, attempt, failed: true });
      },
    );
    return () => {
      isLeft = true;
    };
  }, [projectId, attempt]);

  const isAnswered = answered?.projectId === projectId && answered.attempt === attempt;
  return {
    /** Null until the chosen project has been read once. */
    data: data?.projectId === projectId ? data : null,
    isReading: Boolean(projectId) && !isAnswered,
    failed: isAnswered && answered.failed,
    reload: useCallback(() => setAttempt((value) => value + 1), []),
    /** Certificates read somewhere else, a moment ago. */
    setEntries: useCallback(
      (entries: JmcRegisterEntry[]) =>
        setData((current) => (current && current.projectId === projectId ? { ...current, entries } : current)),
      [projectId],
    ),
  };
}

/* ── The number ─────────────────────────────────────────────────────────────────────────────── */

export type JmcNumberState =
  /** No item yet, or the first one has no scope: there is no series to draw from. */
  | "none"
  | "reading"
  | "ready"
  /** The scope's series has never been set up. */
  | "missing"
  | "failed";

/** Where the number of a certificate comes from: the series of its first line's scope. */
export const jmcSeriesOf = (project: Project, line: Pick<JmcBoqLine, "scope1" | "scope2">) => ({
  collection: projectJmcSerialCollection(project),
  id: jmcSerialConfigId(project.id, line.scope1, line.scope2),
});

/**
 * The number the next certificate of this line's scope gets. It is only shown here: the save takes it
 * from the series itself, so two people raising at once never get the same one.
 */
export function useJmcNumber(project: Project | null, line: JmcBoqLine | undefined) {
  const series = project && line?.scope1 && line.scope2 ? jmcSeriesOf(project, line) : null;
  const seriesCollection = series?.collection ?? "";
  const seriesId = series?.id ?? "";
  const [attempt, setAttempt] = useState(0);
  const asked = `${attempt}|${seriesCollection}|${seriesId}`;
  const [answer, setAnswer] = useState<{ asked: string; state: JmcNumberState; number: string } | null>(null);

  useEffect(() => {
    if (!seriesId) return;
    let isLeft = false;
    getDoc(doc(db, seriesCollection, seriesId)).then(
      (snapshot) => {
        if (isLeft) return;
        setAnswer(
          snapshot.exists()
            ? { asked, state: "ready", number: jmcNumberOf(snapshot.data()) }
            : { asked, state: "missing", number: "" },
        );
      },
      (error) => {
        console.error("The next JMC number could not be read:", error);
        if (!isLeft) setAnswer({ asked, state: "failed", number: "" });
      },
    );
    return () => {
      isLeft = true;
    };
  }, [asked, seriesCollection, seriesId]);

  const current = answer?.asked === asked ? answer : null;
  const state: JmcNumberState = !seriesId ? "none" : (current?.state ?? "reading");
  return {
    state,
    number: state === "ready" ? (current?.number ?? "") : "",
    reload: useCallback(() => setAttempt((value) => value + 1), []),
  };
}
