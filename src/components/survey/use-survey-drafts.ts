"use client";

/**
 * Surveys typed on site and not sent yet, kept on the phone.
 *
 * A signal that drops, a call that comes in or an app the phone closes must not cost a reading
 * taken in the rain. Each person's drafts on each project are kept apart, in this browser only —
 * nothing is shared until the survey is sent.
 */

import { useCallback, useMemo, useSyncExternalStore } from "react";
import {
  hasDraftContent,
  readDrafts,
  type SurveyDraft,
  type SurveyDrafts,
} from "@/lib/project-management-survey-records";

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab of the same browser changed them.
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function readStored(key: string): string | null {
  if (!key) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    // Storage switched off (a private window): there is simply nothing kept.
    return null;
  }
}

function writeStored(key: string, drafts: SurveyDrafts): boolean {
  if (!key) return false;
  try {
    if (Object.keys(drafts).length) window.localStorage.setItem(key, JSON.stringify(drafts));
    else window.localStorage.removeItem(key);
  } catch {
    return false;
  }
  listeners.forEach((listener) => listener());
  return true;
}

export interface SurveyDraftsState {
  /** By BOQ item id. */
  drafts: SurveyDrafts;
  /** False when this browser cannot keep it, so the caller must not promise that it did. */
  keep: (boqItemId: string, draft: SurveyDraft) => boolean;
  forget: (boqItemId: string) => void;
}

export function useSurveyDrafts(projectId: string, userId: string): SurveyDraftsState {
  const key = projectId && userId ? `pm-survey-drafts-${projectId}-${userId}` : "";
  const stored = useSyncExternalStore(
    subscribe,
    () => readStored(key),
    () => null,
  );
  const drafts = useMemo(() => readDrafts(stored), [stored]);

  const forget = useCallback(
    (boqItemId: string) => {
      const next = readDrafts(readStored(key));
      if (!(boqItemId in next)) return;
      delete next[boqItemId];
      writeStored(key, next);
    },
    [key],
  );

  const keep = useCallback(
    (boqItemId: string, draft: SurveyDraft) => {
      // Read again rather than from the last render: another item may have been saved meanwhile.
      const next = readDrafts(readStored(key));
      if (hasDraftContent(draft)) next[boqItemId] = draft;
      else delete next[boqItemId];
      return writeStored(key, next);
    },
    [key],
  );

  return { drafts, keep, forget };
}
