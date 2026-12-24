"use client";

/**
 * The earned value rules of one project, and what they are chosen from: the groups of its BOQ and
 * the activities of its Tower Progress, which is only ever read here. When one of those two cannot be
 * read the rules still show, and the page says what cannot be chosen.
 *
 * A save is one transaction that refuses rules made over a copy somebody else has since changed:
 * shares from two people's versions would no longer make 100.
 */

import { useCallback, useContext, useEffect, useState } from "react";
import { collection, doc, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { useAuth } from "@/components/auth/AuthProvider";
import { loadBoqGroups } from "@/components/project-management/controls/baseline-data";
import {
  loadControlSettings,
  type StoredControlSettings,
} from "@/components/project-management/controls/earned-value-data";
import { ControlsError } from "@/components/project-management/controls/use-controls-data";
import { useAuthorization } from "@/hooks/useAuthorization";
import { PmProjectScopeContext } from "@/hooks/pm-project-scope-context";
import { logUserActivity } from "@/lib/activity-logger";
import type { BoqGroup } from "@/lib/project-control-boq-groups";
import {
  CONTROL_SETTINGS_COLLECTION,
  CONTROL_SETTINGS_DOC_ID,
  type ProjectControlSettings,
} from "@/lib/project-control-settings";
import { changedRules, ruleProblems, rulesForm } from "@/lib/project-control-settings-form";
import { CONTROLS_RESOURCE } from "@/lib/project-management-controls";
import { resolveTowerProgressSettings, type TowerActivityConfig } from "@/lib/project-management-tower-progress";
import { loadTowerProgressSettingsOf } from "@/lib/project-management-tower-service";

/** The activities Tower Progress follows on this project; a project with no settings has the standard ones. */
const loadTowerActivities = async (projectId: string): Promise<TowerActivityConfig[]> =>
  ((await loadTowerProgressSettingsOf(projectId)) ?? resolveTowerProgressSettings(undefined)).activities;

export interface LoadedRules extends StoredControlSettings {
  projectId: string;
  /** `null` when the BOQ could not be read. */
  groups: BoqGroup[] | null;
  /** `null` when Tower Progress could not be read. */
  activities: TowerActivityConfig[] | null;
}

async function loadRules(projectId: string): Promise<LoadedRules> {
  const orNull = <T>(reading: Promise<T>, what: string): Promise<T | null> =>
    reading.catch((error: unknown) => {
      console.error(`Earned value rules: ${what} could not be read:`, error);
      return null;
    });
  const [stored, groups, activities] = await Promise.all([
    loadControlSettings(projectId),
    orNull(loadBoqGroups(projectId), "the BOQ"),
    orNull(loadTowerActivities(projectId), "Tower Progress"),
  ]);
  return { projectId, ...stored, groups, activities };
}

export function useEarnedValueRules() {
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const scope = useContext(PmProjectScopeContext);
  const projectId = scope?.globalProjectId ?? "";
  const projectName = scope?.projectName ?? "";

  const canView = can("View Settings", CONTROLS_RESOURCE);
  const canEdit = can("Edit Settings", CONTROLS_RESOURCE);

  const [loaded, setLoaded] = useState<LoadedRules | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [isReloading, setIsReloading] = useState(false);
  /** Bumped to read everything again; the effect below does the reading. */
  const [reloads, setReloads] = useState(0);
  const canLoad = !isAuthLoading && canView && Boolean(projectId);

  useEffect(() => {
    if (!canLoad) return;
    // A slower answer for the project before this one must not replace this one's.
    let stale = false;
    loadRules(projectId)
      .then((next) => {
        if (stale) return;
        setLoaded(next);
        setFailedFor(null);
      })
      .catch((error: unknown) => {
        console.error("Failed to load the earned value rules:", error);
        if (!stale) setFailedFor(projectId);
      })
      .finally(() => {
        if (!stale) setIsReloading(false);
      });
    return () => {
      stale = true;
    };
  }, [canLoad, projectId, reloads]);

  const reload = useCallback(() => {
    setIsReloading(true);
    setReloads((count) => count + 1);
  }, []);

  // Another project's rules never show while this one's load.
  const rules = loaded?.projectId === projectId ? loaded : null;

  const save = useCallback(
    async (next: ProjectControlSettings, basedOn: number): Promise<void> => {
      if (!user || !projectId || !rules) throw new ControlsError("Sign in and choose a project first.");
      if (!can("Edit Settings", CONTROLS_RESOURCE)) {
        throw new ControlsError("You do not have permission to change the earned value rules.");
      }
      const [problem] = ruleProblems(rulesForm(next), next);
      if (problem) throw new ControlsError(problem.message);

      const reference = doc(collection(db, "projects", projectId, CONTROL_SETTINGS_COLLECTION), CONTROL_SETTINGS_DOC_ID);
      let isOvertaken = false;
      const revision = await runTransaction(db, async (transaction) => {
        const stored = (await transaction.get(reference)).data();
        const storedRevision = typeof stored?.revision === "number" ? stored.revision : 0;
        if (storedRevision !== basedOn) {
          isOvertaken = true;
          throw new ControlsError(
            "Not saved: somebody else has changed these rules. Discard your changes to see theirs, then make yours again.",
          );
        }
        // Merged, so the settings this page does not show stay as they are.
        transaction.set(
          reference,
          {
            globalProjectId: projectId,
            supplyEarningRule: next.supplyEarningRule,
            supplyEarningOverrides: next.supplyEarningOverrides,
            towerMeasures: next.towerMeasures,
            spiRedBelow: next.spiRedBelow,
            cpiRedBelow: next.cpiRedBelow,
            closeOnVerifiedProgress: next.closeOnVerifiedProgress,
            probabilityBands: next.probabilityBands,
            riskCriticalScore: next.riskCriticalScore,
            revision: storedRevision + 1,
            updatedAt: serverTimestamp(),
            updatedBy: user.id,
            updatedByName: user.name,
          },
          { merge: true },
        );
        return storedRevision + 1;
      }).catch((error: unknown) => {
        // Theirs is read behind the page, ready for when these changes are discarded.
        if (isOvertaken) reload();
        throw error;
      });

      setLoaded((state) =>
        state?.projectId === projectId
          ? { ...state, settings: next, revision, savedAt: new Date(), savedByName: user.name }
          : state,
      );
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: "Project Management",
        action: "Update Earned Value Rules",
        details: { project: projectName, changed: changedRules(rulesForm(next), rules.settings).join(", ") },
        recordId: CONTROL_SETTINGS_DOC_ID,
        recordRef: "Earned value rules",
        projectId,
        collectionName: CONTROL_SETTINGS_COLLECTION,
      });
    },
    [can, projectId, projectName, reload, rules, user],
  );

  const hasFailed = failedFor === projectId;
  return {
    /** `null` when the URL opens no project. */
    project: projectId ? { mappingId: scope?.mappingId ?? "", globalProjectId: projectId, name: projectName } : null,
    canView,
    canEdit,
    /** `null` until they are read, and when they could not be. */
    rules,
    /** True until rights, the project and its rules are known. */
    isLoading: isAuthLoading || (scope?.isResolving ?? false) || (canLoad && !rules && !hasFailed),
    hasFailed,
    isReloading,
    reload,
    save,
  };
}
