"use client";

/**
 * Baseline's data: the project's baselines, the BOQ a new one is made from, and the saves.
 *
 * Every write goes through here, so the rules hold whichever screen asks: the right for the action,
 * the library's own checks, and a transaction that refuses a save based on a copy somebody else has
 * since changed. Approving and deleting read every baseline again inside that transaction, because
 * what they may do depends on the others: two people approving at once must not leave two in force.
 *
 * Lists are read from the server. Offline, the browser would answer "no records" instead of failing,
 * and a project with a plan would look like one without.
 */

import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { collection, doc, getDocsFromServer, serverTimestamp, type Transaction } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { useAuth } from "@/components/auth/AuthProvider";
import { ControlsError } from "@/components/project-management/controls/use-controls-data";
import { useAuthorization } from "@/hooks/useAuthorization";
import { PmProjectScopeContext } from "@/hooks/pm-project-scope-context";
import { logUserActivity } from "@/lib/activity-logger";
import { todayIso } from "@/lib/iso-date";
import {
  BASELINE_COLLECTION,
  BASELINE_PERMISSION_RESOURCE,
  baselineApprovalProblems,
  canDeleteBaseline,
  computeBaselinePlannedValue,
  nextBaselineVersion,
  planBaselineApproval,
  readBaseline,
  sortBaselines,
  type BaselineLine,
  type BaselineType,
  type BaselineValueBasis,
  type ProjectBaseline,
} from "@/lib/project-control-baseline";
import { groupBoqItems, type BoqGroup } from "@/lib/project-control-boq-groups";

/** What a person fills in for a draft. */
export interface BaselineFields {
  label: string;
  type: BaselineType;
  note: string;
  lines: BaselineLine[];
}

export interface NewBaseline extends BaselineFields {
  valueBasis: BaselineValueBasis;
  /** The baseline it was copied from, when it was. */
  copiedFrom?: Pick<ProjectBaseline, "id" | "label">;
}

const CHANGED =
  "Somebody else has changed this baseline since you opened it. Reload the page to see theirs, then make your change again.";
const DELETED = "Somebody has deleted this baseline. Go back to the list.";

const baselinesOf = (projectId: string) => collection(db, "projects", projectId, BASELINE_COLLECTION);

/** Every baseline of a project, oldest version first. */
export async function loadBaselines(projectId: string): Promise<ProjectBaseline[]> {
  const snapshot = await getDocsFromServer(baselinesOf(projectId));
  return sortBaselines(snapshot.docs.map((entry) => readBaseline(entry.id, entry.data())));
}

/** The BOQ by group, read when a baseline is made from it or brought up to date with it. */
export async function loadBoqGroups(projectId: string): Promise<BoqGroup[]> {
  const snapshot = await getDocsFromServer(collection(db, "projects", projectId, "boqItems"));
  return groupBoqItems(snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id })));
}

/** The listed baselines as they stand inside a transaction, which reads documents and not lists. */
async function readAgain(
  transaction: Transaction,
  projectId: string,
  listed: readonly ProjectBaseline[],
): Promise<ProjectBaseline[]> {
  const snapshots = await Promise.all(
    listed.map((entry) => transaction.get(doc(baselinesOf(projectId), entry.id))),
  );
  return snapshots.flatMap((snapshot) => (snapshot.exists() ? [readBaseline(snapshot.id, snapshot.data())] : []));
}

/** The stored copy of an opened baseline, provided nobody has changed it since. */
function unchanged(stored: ProjectBaseline | undefined, opened: ProjectBaseline): ProjectBaseline {
  if (!stored) throw new ControlsError(DELETED);
  if ((stored.revision ?? 0) !== (opened.revision ?? 0)) throw new ControlsError(CHANGED);
  return stored;
}

interface Loaded {
  projectId: string;
  baselines: ProjectBaseline[];
}

export function useBaselineData() {
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const scope = useContext(PmProjectScopeContext);
  const projectId = scope?.globalProjectId ?? "";
  const projectName = scope?.projectName ?? "";

  const rights = useMemo(
    () => ({
      view: can("View", BASELINE_PERMISSION_RESOURCE),
      /** Starting a draft, and changing one. */
      create: can("Create", BASELINE_PERMISSION_RESOURCE),
      approve: can("Approve", BASELINE_PERMISSION_RESOURCE),
      delete: can("Delete", BASELINE_PERMISSION_RESOURCE),
    }),
    [can],
  );

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [isReloading, setIsReloading] = useState(false);
  /** Bumped to read everything again; the effect below does the reading. */
  const [reloads, setReloads] = useState(0);
  const canLoad = !isAuthLoading && rights.view && Boolean(projectId);

  useEffect(() => {
    if (!canLoad) return;
    // A slower answer for the project before this one must not replace this one's.
    let stale = false;
    loadBaselines(projectId)
      .then((baselines) => {
        if (stale) return;
        setLoaded({ projectId, baselines });
        setFailedFor(null);
      })
      .catch((error: unknown) => {
        console.error("Failed to load the baselines:", error);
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

  // Another project's baselines never show while this one's load.
  const current = loaded?.projectId === projectId ? loaded : null;

  /** Puts saved baselines on screen in place of the older copies. */
  const keep = useCallback(
    (saved: readonly ProjectBaseline[]) =>
      setLoaded((state) => {
        if (state?.projectId !== projectId) return state;
        const byId = new Map([...state.baselines, ...saved].map((baseline) => [baseline.id, baseline]));
        return { ...state, baselines: sortBaselines([...byId.values()]) };
      }),
    [projectId],
  );

  /** The person and the project a write is for, once the right to make it is known. */
  const authorise = useCallback(
    (right: "Create" | "Approve" | "Delete", doing: string) => {
      if (!user || !projectId) throw new ControlsError("Sign in and choose a project first.");
      if (!can(right, BASELINE_PERMISSION_RESOURCE)) {
        throw new ControlsError(`You do not have permission to ${doing}.`);
      }
      return {
        user,
        stamp: { updatedAt: serverTimestamp(), updatedBy: user.id, updatedByName: user.name },
        log: (action: string, baseline: ProjectBaseline, details: Record<string, unknown> = {}) =>
          void logUserActivity({
            userId: user.id,
            userName: user.name,
            userEmail: user.email,
            module: "Project Management",
            action,
            details: {
              project: projectName,
              baseline: baseline.label,
              kind: baseline.type,
              version: baseline.version,
              lines: baseline.lines.length,
              budget: computeBaselinePlannedValue(baseline.lines, todayIso()).bac,
              ...details,
            },
            recordId: baseline.id,
            recordRef: baseline.label,
            projectId,
            collectionName: BASELINE_COLLECTION,
          }),
      };
    },
    [can, projectId, projectName, user],
  );

  const createBaseline = useCallback(
    async (input: NewBaseline): Promise<ProjectBaseline> => {
      const { user: author, stamp, log } = authorise("Create", "create a baseline");
      // Read again: a version taken from an old list could already belong to somebody else's draft.
      const version = nextBaselineVersion(await loadBaselines(projectId));
      const reference = doc(baselinesOf(projectId));
      const record = {
        globalProjectId: projectId,
        type: input.type,
        version,
        label: input.label.trim(),
        status: "Draft",
        note: input.note.trim(),
        valueBasis: input.valueBasis,
        copiedFromId: input.copiedFrom?.id,
        copiedFromLabel: input.copiedFrom?.label,
        lines: input.lines,
        revision: 1,
      };
      await runTransaction(db, async (transaction) => {
        // The read is what makes this fail, instead of waiting without end, when there is no connection.
        await transaction.get(reference);
        transaction.set(reference, {
          ...record,
          createdAt: serverTimestamp(),
          createdBy: author.id,
          createdByName: author.name,
          ...stamp,
        });
      });
      const now = new Date();
      const baseline = readBaseline(reference.id, {
        ...record,
        createdAt: now,
        createdBy: author.id,
        createdByName: author.name,
        updatedAt: now,
        updatedBy: author.id,
        updatedByName: author.name,
      });
      keep([baseline]);
      log("Create Baseline", baseline, input.copiedFrom ? { copiedFrom: input.copiedFrom.label } : {});
      return baseline;
    },
    [authorise, keep, projectId],
  );

  const saveBaseline = useCallback(
    async (opened: ProjectBaseline, fields: BaselineFields): Promise<ProjectBaseline> => {
      const { user: author, stamp, log } = authorise("Create", "change a baseline");
      const reference = doc(baselinesOf(projectId), opened.id);
      const saved = await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        const stored = unchanged(
          snapshot.exists() ? readBaseline(snapshot.id, snapshot.data()) : undefined,
          opened,
        );
        if (stored.status !== "Draft") {
          throw new ControlsError("Only a draft can be changed. Copy this baseline into a new draft instead.");
        }
        const changes = {
          label: fields.label.trim(),
          type: fields.type,
          note: fields.note.trim(),
          lines: fields.lines,
          revision: (stored.revision ?? 0) + 1,
        };
        transaction.update(reference, { ...changes, ...stamp });
        return { ...stored, ...changes, updatedAt: new Date(), updatedBy: author.id, updatedByName: author.name };
      });
      keep([saved]);
      log("Update Baseline", saved);
      return saved;
    },
    [authorise, keep, projectId],
  );

  /**
   * Puts a draft in force and supersedes the one it takes over from. `told` is what the person was
   * told would be superseded: if that is no longer so, nothing happens and they look again.
   */
  const approveBaseline = useCallback(
    async (opened: ProjectBaseline, effectiveFrom: string, told: readonly string[]): Promise<ProjectBaseline> => {
      const { user: approver, stamp, log } = authorise("Approve", "approve a baseline");
      const today = todayIso();
      const listed = await loadBaselines(projectId);
      const { approved, superseded } = await runTransaction(db, async (transaction) => {
        const all = await readAgain(transaction, projectId, listed);
        const stored = unchanged(all.find((entry) => entry.id === opened.id), opened);
        if (stored.status !== "Draft") throw new ControlsError("This baseline has already been approved.");
        const [problem] = baselineApprovalProblems({ ...stored, effectiveFrom }, today);
        if (problem) throw new ControlsError(problem.message);

        const { version, supersedes } = planBaselineApproval(stored, all);
        if (supersedes.length !== told.length || supersedes.some((entry) => !told.includes(entry.id))) {
          throw new ControlsError(
            "Another baseline was approved while this page was open. Reload the page and look at what is in force now.",
          );
        }
        const now = new Date();
        const mark = { updatedAt: now, updatedBy: approver.id, updatedByName: approver.name };
        const approval = {
          status: "Approved" as const,
          version,
          effectiveFrom,
          approvedOn: today,
          approvedBy: approver.id,
          approvedByName: approver.name,
          revision: (stored.revision ?? 0) + 1,
        };
        transaction.update(doc(baselinesOf(projectId), stored.id), { ...approval, ...stamp });
        const overtaken = supersedes.map((entry): ProjectBaseline => {
          const ending = {
            status: "Superseded" as const,
            supersededOn: today,
            supersededByLabel: stored.label,
            revision: (entry.revision ?? 0) + 1,
          };
          transaction.update(doc(baselinesOf(projectId), entry.id), { ...ending, ...stamp });
          return { ...entry, ...ending, ...mark };
        });
        return { approved: { ...stored, ...approval, ...mark }, superseded: overtaken };
      });
      keep([approved, ...superseded]);
      log("Approve Baseline", approved, {
        effectiveFrom,
        supersedes: superseded.map((entry) => entry.label).join(", ") || "none",
      });
      return approved;
    },
    [authorise, keep, projectId],
  );

  const deleteBaseline = useCallback(
    async (opened: ProjectBaseline): Promise<void> => {
      const { log } = authorise("Delete", "delete a baseline");
      const listed = await loadBaselines(projectId);
      await runTransaction(db, async (transaction) => {
        const all = await readAgain(transaction, projectId, listed);
        const stored = all.find((entry) => entry.id === opened.id);
        if (!stored) return;
        unchanged(stored, opened);
        if (!canDeleteBaseline(stored, all)) {
          throw new ControlsError(
            stored.status === "Approved"
              ? "This baseline is in force, so it cannot be deleted."
              : "This is the first plan that was approved for the project, so it is kept for good.",
          );
        }
        transaction.delete(doc(baselinesOf(projectId), stored.id));
      });
      setLoaded((state) =>
        state && { ...state, baselines: state.baselines.filter((entry) => entry.id !== opened.id) },
      );
      log("Delete Baseline", opened, { status: opened.status });
    },
    [authorise, projectId],
  );

  const hasFailed = failedFor === projectId;
  return {
    /** `null` when the URL opens no project. */
    project: projectId ? { mappingId: scope?.mappingId ?? "", globalProjectId: projectId, name: projectName } : null,
    rights,
    /** Oldest version first. */
    baselines: useMemo(() => current?.baselines ?? [], [current]),
    /** True until rights, the project and its baselines are known. */
    isLoading: isAuthLoading || (scope?.isResolving ?? false) || (canLoad && !current && !hasFailed),
    /** The last load failed; what was loaded before it, if anything, is still in `baselines`. */
    hasFailed,
    isReloading,
    reload,
    createBaseline,
    saveBaseline,
    approveBaseline,
    deleteBaseline,
  };
}

export type BaselineData = ReturnType<typeof useBaselineData>;
