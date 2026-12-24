"use client";

/**
 * The survey register every Survey screen reads: the project's entries, the configured stages, and
 * the limits a deviation is judged against.
 *
 * The three reads settle on their own, so the dashboard can still show its figures when the
 * workflow could not be read — but each failure is reported, never passed off as an empty register.
 * What was read before stays on screen while it is read again, and an answer for a project that has
 * since been left is dropped.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { WorkflowStep } from "@/lib/types";
import { fromServer } from "@/lib/project-management-jmc-desk";
import { DEFAULT_PLAUSIBILITY_LIMIT_PCT } from "@/lib/project-management-survey";
import { sortNewestFirst, type SurveyRecord } from "@/lib/project-management-survey-records";
import {
  DEFAULT_SURVEY_STEPS,
  SURVEY_ENTRY_COLLECTION,
  SURVEY_WORKFLOW_DOC_ID,
} from "@/lib/project-management-survey-workflow";
import { DEFAULT_VARIATION_TOLERANCE_PCT } from "@/lib/project-management-variations";

export interface SurveyLimits {
  /** Within this much of the BOQ quantity, a survey needs no action. */
  tolerancePct: number;
  /** Beyond this, the reading is probably a mistake. */
  plausibilityPct: number;
}

const STANDARD_LIMITS: SurveyLimits = {
  tolerancePct: DEFAULT_VARIATION_TOLERANCE_PCT,
  plausibilityPct: DEFAULT_PLAUSIBILITY_LIMIT_PCT,
};

interface LoadedRegister {
  projectId: string;
  /** Null until it has been read once. */
  entries: SurveyRecord[] | null;
  steps: WorkflowStep[] | null;
  limits: SurveyLimits | null;
  failed: { entries: boolean; steps: boolean; limits: boolean };
}

export interface SurveyRegisterState {
  /** Newest first. */
  entries: SurveyRecord[];
  steps: WorkflowStep[];
  limits: SurveyLimits;
  /** False until the entries have been read once: an empty list is then no answer. */
  entriesKnown: boolean;
  /** False until the stages have been read: with none known, a survey must not be sent. */
  stepsKnown: boolean;
  /** Nothing to show yet: the first read of this project. */
  isLoading: boolean;
  /** A read is running over what is already on screen. */
  isRefreshing: boolean;
  /** "" when the entries are up to date. */
  entriesError: string;
  /** "" when the stages are up to date. */
  stepsError: string;
  /** The configured limits could not be read, so the standard ones are in use. */
  limitsError: string;
  reload: () => Promise<void>;
}

const NO_ENTRIES: SurveyRecord[] = [];
const NO_STEPS: WorkflowStep[] = [];

export function useSurveyRegister(globalProjectId: string, enabled: boolean): SurveyRegisterState {
  const [loaded, setLoaded] = useState<LoadedRegister | null>(null);
  const [isReading, setIsReading] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    if (!enabled || !globalProjectId) {
      setIsReading(false);
      return;
    }
    setIsReading(true);
    const [entriesResult, workflowResult, settingsResult] = await Promise.allSettled([
      getDocs(collection(db, "projects", globalProjectId, SURVEY_ENTRY_COLLECTION)).then(fromServer),
      getDoc(doc(db, "workflows", SURVEY_WORKFLOW_DOC_ID)),
      getDoc(doc(db, "projectManagementSettings", "general")),
    ]);
    if (request !== requestRef.current) return;

    for (const result of [entriesResult, workflowResult, settingsResult]) {
      if (result.status === "rejected") console.error("Failed to load the survey register:", result.reason);
    }

    const entries =
      entriesResult.status === "fulfilled"
        ? sortNewestFirst(
            entriesResult.value.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as SurveyRecord),
          )
        : null;
    let steps: WorkflowStep[] | null = null;
    if (workflowResult.status === "fulfilled") {
      const stored = workflowResult.value.exists()
        ? (workflowResult.value.data()?.steps as WorkflowStep[] | undefined)
        : DEFAULT_SURVEY_STEPS;
      steps = (Array.isArray(stored) ? stored : [])
        .filter((step) => step && step.name)
        .map((step, index) => ({ ...step, id: String(step.id || index + 1) }));
    }
    let limits: SurveyLimits | null = null;
    if (settingsResult.status === "fulfilled") {
      const settings = settingsResult.value.data();
      limits = {
        tolerancePct:
          typeof settings?.variationTolerancePct === "number"
            ? settings.variationTolerancePct
            : STANDARD_LIMITS.tolerancePct,
        plausibilityPct:
          typeof settings?.plausibilityLimitPct === "number"
            ? settings.plausibilityLimitPct
            : STANDARD_LIMITS.plausibilityPct,
      };
    }

    setLoaded((current) => {
      const previous = current?.projectId === globalProjectId ? current : null;
      return {
        projectId: globalProjectId,
        entries: entries ?? previous?.entries ?? null,
        steps: steps ?? previous?.steps ?? null,
        limits: limits ?? previous?.limits ?? null,
        failed: { entries: !entries, steps: !steps, limits: !limits },
      };
    });
    setIsReading(false);
  }, [enabled, globalProjectId]);

  useEffect(() => {
    // `load` marks itself as running before its first await, which the rule reads as a setState in
    // this effect. Reading the register once the project is known is what an effect is for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const hasProject = enabled && Boolean(globalProjectId);
  const current = hasProject && loaded?.projectId === globalProjectId ? loaded : null;
  const isLoading = hasProject && !current;

  return useMemo<SurveyRegisterState>(() => {
    const failure = (failed: boolean | undefined, hasOld: boolean, what: string) =>
      !failed
        ? ""
        : hasOld
          ? `The ${what} could not be refreshed. What is shown may be out of date.`
          : `The ${what} could not be loaded.`;
    return {
      entries: current?.entries ?? NO_ENTRIES,
      steps: current?.steps ?? NO_STEPS,
      limits: current?.limits ?? STANDARD_LIMITS,
      entriesKnown: Boolean(current?.entries),
      stepsKnown: Boolean(current?.steps),
      isLoading,
      isRefreshing: isReading && !isLoading,
      entriesError: failure(current?.failed.entries, Boolean(current?.entries), "survey entries"),
      stepsError: failure(current?.failed.steps, Boolean(current?.steps), "approval stages"),
      limitsError:
        current?.failed.limits && !current.limits
          ? `The configured deviation limits could not be read, so the standard ${STANDARD_LIMITS.tolerancePct}% is used.`
          : "",
      reload: load,
    };
  }, [current, isLoading, isReading, load]);
}
