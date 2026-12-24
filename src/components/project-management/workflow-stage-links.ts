"use client";

/**
 * The approval stages the sub-module sidebars list. Each workflow is read once a session, when its
 * sub-module is first opened, and the workflow editor puts the list right when it saves.
 */

import { useEffect, useSyncExternalStore } from "react";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { WorkflowStep } from "@/lib/types";

export interface StageLink {
  id: string;
  name: string;
}

export interface StageWorkflow {
  /** The document under `workflows/`. */
  docId: string;
  defaults: WorkflowStep[];
}

const NO_STAGES: readonly StageLink[] = [];
const cache = new Map<string, readonly StageLink[]>();
const listeners = new Set<() => void>();

const toLinks = (steps: unknown): StageLink[] =>
  (Array.isArray(steps) ? (steps as WorkflowStep[]) : [])
    .filter((step) => step && step.name)
    .map((step, index) => ({ id: String(step.id || index + 1), name: String(step.name) }));

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The stages as they are from now on. */
export function setStageLinks(docId: string, steps: unknown): void {
  cache.set(docId, toLinks(steps));
  listeners.forEach((listener) => listener());
}

/** The stages of a sub-module's workflow; none until they have been read, or where it has none. */
export function useStageLinks(workflow: StageWorkflow | undefined): readonly StageLink[] {
  const links = useSyncExternalStore(
    subscribe,
    () => (workflow ? cache.get(workflow.docId) : undefined) ?? NO_STAGES,
    () => NO_STAGES,
  );

  useEffect(() => {
    if (!workflow || cache.has(workflow.docId)) return;
    const read = async () => {
      try {
        const snapshot = await getDoc(doc(db, "workflows", workflow.docId));
        // The editor may have saved in the meantime, and knows better.
        if (cache.has(workflow.docId)) return;
        // One never saved runs on its defaults; one saved without stages has none (as the hubs read it).
        setStageLinks(workflow.docId, snapshot.exists() ? snapshot.data()?.steps : workflow.defaults);
      } catch (error) {
        // Not kept: it is read again when the sub-module is next opened.
        console.error("Could not load the approval stages for the sidebar:", error);
      }
    };
    void read();
  }, [workflow]);

  return links;
}
