"use client";

/**
 * Project Controls' data: the open project's records and the module's settings, with the saves.
 *
 * Every write goes through here, so the rules hold whichever screen asks: the right for the action,
 * the form's validation, and a transaction that refuses a save based on a copy somebody else has
 * since changed. A `ControlsError` carries a message meant for the person; anything else is a
 * failure to report as such.
 */

import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { collection, doc, getDocFromServer, getDocsFromServer, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { useAuth } from "@/components/auth/AuthProvider";
import { useAuthorization } from "@/hooks/useAuthorization";
import { PmProjectScopeContext } from "@/hooks/pm-project-scope-context";
import { logUserActivity } from "@/lib/activity-logger";
import {
  CONTROLS_COLLECTION,
  CONTROLS_RESOURCE,
  CONTROLS_SETTINGS_DOC,
  CONTROL_REGISTERS,
  DEFAULT_CONTROLS_SETTINGS,
  appendControlHistory,
  cleanControlValues,
  controlSaveRights,
  describeControlChange,
  formatControlNumber,
  readControlRecord,
  resolveControlsSettings,
  validateControlRecord,
  type ControlAttachment,
  type ControlRecord,
  type ControlRegisterKey,
  type ControlsSettings,
} from "@/lib/project-management-controls";

/**
 * Why a save was refused: `conflict` when somebody else saved first, `deleted` when the record has
 * gone, `refused` for a missing right or a rule not met.
 */
export type ControlsErrorCode = "refused" | "conflict" | "deleted";

/** A refusal in words for the person. */
export class ControlsError extends Error {
  readonly code: ControlsErrorCode;
  constructor(message: string, code: ControlsErrorCode = "refused") {
    super(message);
    this.name = "ControlsError";
    this.code = code;
  }
}

const RECORD_DELETED = "Somebody has deleted this record. Reload the register.";

/** The one document in the collection that is not a record: the last number used, per register. */
const COUNTERS_DOC = "_counters";
const SETTINGS_COLLECTION = "projectManagementSettings";

/** An id for a record that is about to be raised. */
export const newControlRecordId = (): string => doc(collection(db, CONTROLS_COLLECTION)).id;

export interface SaveControlRecordInput {
  /** The record as it was opened; `null` to raise a new one. */
  existing: ControlRecord | null;
  /**
   * For a new record: the id its form was given when it opened. Pressing Save again after a lost
   * reply then finds the record already raised, instead of raising it twice.
   */
  newId?: string;
  register: ControlRegisterKey;
  status: string;
  values: Record<string, unknown>;
  ownerId: string | null;
  attachments: ControlAttachment[];
}

interface Loaded {
  projectId: string;
  records: ControlRecord[];
  settings: ControlsSettings;
  /** Counts the saves of the settings, so one based on an older copy is noticed. */
  settingsRevision: number;
}

const revisionOf = (data: Record<string, unknown> | undefined): number =>
  typeof data?.revision === "number" ? data.revision : 0;

const toTime = (record: ControlRecord) => record.history[0]?.at ?? "";

async function fetchControls(projectId: string, canView: boolean): Promise<Loaded> {
  // From the server: offline, the browser would answer "no records" instead of failing.
  const [recordDocs, settingsDoc] = await Promise.all([
    projectId && canView ? getDocsFromServer(collection(db, "projects", projectId, CONTROLS_COLLECTION)) : null,
    getDocFromServer(doc(db, SETTINGS_COLLECTION, CONTROLS_SETTINGS_DOC)),
  ]);
  const records = (recordDocs?.docs ?? [])
    .map((entry) => readControlRecord(entry.id, entry.data()))
    .filter((record): record is ControlRecord => record !== null)
    // Newest first; the register screens sort further.
    .sort((a, b) => toTime(b).localeCompare(toTime(a)) || b.number.localeCompare(a.number));
  const stored = settingsDoc.data();
  return { projectId, records, settings: resolveControlsSettings(stored), settingsRevision: revisionOf(stored) };
}

export function useControlsData() {
  const { user } = useAuth();
  const { can, canAppWide, isLoading: isAuthLoading } = useAuthorization();
  const scope = useContext(PmProjectScopeContext);
  const projectId = scope?.globalProjectId ?? "";
  const projectName = scope?.projectName ?? "";

  const rights = useMemo(
    () => ({
      view: can("View", CONTROLS_RESOURCE),
      add: can("Add", CONTROLS_RESOURCE),
      edit: can("Edit", CONTROLS_RESOURCE),
      /** Ending a record, and reopening one that has ended. */
      close: can("Close", CONTROLS_RESOURCE),
      delete: can("Delete", CONTROLS_RESOURCE),
      export: can("Export", CONTROLS_RESOURCE),
      viewSettings: can("View Settings", CONTROLS_RESOURCE),
      // One settings document serves every project, so a grant on one project cannot change it.
      editSettings: canAppWide("Edit Settings", CONTROLS_RESOURCE),
    }),
    [can, canAppWide],
  );

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [isReloading, setIsReloading] = useState(false);

  const canLoad = !isAuthLoading && (rights.view || rights.viewSettings);
  const { view: canView } = rights;

  /** Bumped to read everything again; the effect below does the reading. */
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    if (!canLoad) return;
    // A slower answer for the project before this one must not replace this one's.
    let stale = false;
    fetchControls(projectId, canView)
      .then((next) => {
        if (stale) return;
        setLoaded(next);
        setFailedFor(null);
      })
      .catch((error: unknown) => {
        console.error("Failed to load Project Controls:", error);
        if (!stale) setFailedFor(projectId);
      })
      .finally(() => {
        if (!stale) setIsReloading(false);
      });
    return () => {
      stale = true;
    };
  }, [canLoad, canView, projectId, reloads]);

  const reload = useCallback(() => {
    setIsReloading(true);
    setReloads((count) => count + 1);
  }, []);

  // Another project's records never show while this one's load.
  const current = loaded?.projectId === projectId ? loaded : null;
  const settings = current?.settings ?? DEFAULT_CONTROLS_SETTINGS;
  const settingsRevision = current?.settingsRevision ?? 0;

  const replaceRecord = useCallback((id: string, next: ControlRecord | null) => {
    setLoaded((state) => {
      if (!state) return state;
      const others = state.records.filter((record) => record.id !== id);
      if (!next) return { ...state, records: others };
      const position = state.records.findIndex((record) => record.id === id);
      return {
        ...state,
        records: position < 0 ? [next, ...others] : state.records.map((record) => (record.id === id ? next : record)),
      };
    });
  }, []);

  const saveRecord = useCallback(
    async (input: SaveControlRecordInput): Promise<ControlRecord> => {
      const { existing, newId, register, status, ownerId, attachments } = input;
      if (!user || !projectId) throw new ControlsError("Sign in and choose a project first.");
      const missing = controlSaveRights(register, existing?.status ?? null, status).find(
        (right) => !can(right, CONTROLS_RESOURCE),
      );
      if (missing) {
        throw new ControlsError(
          missing === "Close"
            ? "You do not have permission to close or reopen this."
            : `You do not have permission to ${missing.toLowerCase()} this.`,
        );
      }
      const values = cleanControlValues(register, input.values);
      const [problem] = Object.values(validateControlRecord(register, { status, values }, settings));
      if (problem) throw new ControlsError(problem);

      const collectionRef = collection(db, "projects", projectId, CONTROLS_COLLECTION);
      const reference = doc(collectionRef, existing?.id ?? newId ?? newControlRecordId());
      const singular = CONTROL_REGISTERS[register].singular;
      const stamp = { at: new Date().toISOString(), byId: user.id, byName: user.name };
      const updated = { updatedAt: serverTimestamp(), updatedBy: user.id, updatedByName: user.name };

      const { record, change } = await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        const stored = snapshot.exists() ? readControlRecord(snapshot.id, snapshot.data()) : null;
        if (existing && !stored) throw new ControlsError(RECORD_DELETED, "deleted");
        if (existing && stored?.revision !== existing.revision) {
          throw new ControlsError(
            "Somebody else has changed this record since you opened it. Reload the register, then make your change again.",
            "conflict",
          );
        }
        // An edit; or a new record whose first save arrived although its reply did not.
        if (stored) {
          const next: ControlRecord = { ...stored, status, values, ownerId, attachments, revision: stored.revision + 1 };
          const text = describeControlChange(register, stored, next);
          if (!text && stored.ownerId === ownerId) return { record: stored, change: "" };
          next.history = appendControlHistory(stored.history, { ...stamp, text: text || "Edited" });
          transaction.update(reference, {
            status,
            values,
            ownerId,
            attachments,
            history: next.history,
            revision: next.revision,
            ...updated,
          });
          return { record: next, change: text || "Edited" };
        }

        const countersRef = doc(collectionRef, COUNTERS_DOC);
        const counters = (await transaction.get(countersRef)).data() ?? {};
        const sequence = (typeof counters[register] === "number" ? counters[register] : 0) + 1;
        const next: ControlRecord = {
          id: reference.id,
          register,
          number: formatControlNumber(register, sequence),
          status,
          values,
          ownerId,
          attachments,
          history: [{ ...stamp, text: "Raised" }],
          revision: 1,
        };
        const { id: _id, ...fields } = next;
        transaction.set(countersRef, { [register]: sequence }, { merge: true });
        transaction.set(reference, {
          ...fields,
          createdAt: serverTimestamp(),
          createdBy: user.id,
          createdByName: user.name,
          ...updated,
        });
        return { record: next, change: "Raised" };
      });

      replaceRecord(record.id, record);
      if (change) {
        void logUserActivity({
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          module: "Project Management",
          action: `${existing ? "Update" : "Add"} ${singular}`,
          details: { project: projectName, number: record.number, title: record.values.title, status: record.status, change },
          recordId: record.id,
          recordRef: record.number,
          projectId,
          collectionName: CONTROLS_COLLECTION,
        });
      }
      return record;
    },
    [can, projectId, projectName, replaceRecord, settings, user],
  );

  const deleteRecord = useCallback(
    async (record: ControlRecord): Promise<void> => {
      if (!user || !projectId) throw new ControlsError("Sign in and choose a project first.");
      if (!can("Delete", CONTROLS_RESOURCE)) throw new ControlsError("You do not have permission to delete this.");
      const reference = doc(db, "projects", projectId, CONTROLS_COLLECTION, record.id);
      await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        const stored = snapshot.exists() ? readControlRecord(snapshot.id, snapshot.data()) : null;
        if (!stored) return;
        if (stored.revision !== record.revision) {
          throw new ControlsError(
            "Somebody else has changed this record since you opened it. Reload the register first.",
            "conflict",
          );
        }
        transaction.delete(reference);
      });
      replaceRecord(record.id, null);
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: "Project Management",
        action: `Delete ${CONTROL_REGISTERS[record.register].singular}`,
        details: { project: projectName, number: record.number, title: record.values.title, status: record.status },
        recordId: record.id,
        recordRef: record.number,
        projectId,
        collectionName: CONTROLS_COLLECTION,
      });
    },
    [can, projectId, projectName, replaceRecord, user],
  );

  const saveSettings = useCallback(
    async (next: ControlsSettings): Promise<void> => {
      if (!user) throw new ControlsError("Sign in first.");
      if (!canAppWide("Edit Settings", CONTROLS_RESOURCE)) {
        throw new ControlsError("You do not have permission to change these settings.");
      }
      const clean = resolveControlsSettings(next);
      const reference = doc(db, SETTINGS_COLLECTION, CONTROLS_SETTINGS_DOC);
      const newer = await runTransaction(db, async (transaction) => {
        const stored = (await transaction.get(reference)).data();
        const revision = revisionOf(stored);
        if (revision !== settingsRevision) return { settings: resolveControlsSettings(stored), settingsRevision: revision };
        // Written whole, so a category taken off the list does not linger in the stored copy.
        transaction.set(reference, {
          ...clean,
          revision: revision + 1,
          updatedAt: serverTimestamp(),
          updatedBy: user.id,
          updatedByName: user.name,
        });
        return null;
      });
      if (newer) {
        // Theirs are the saved settings now, so the next save is made knowing about them.
        setLoaded((state) => (state ? { ...state, ...newer } : state));
        throw new ControlsError(
          "Somebody else saved these settings while you had them open. Discard your changes to see theirs, or save again to put yours in their place.",
          "conflict",
        );
      }
      setLoaded((state) => (state ? { ...state, settings: clean, settingsRevision: settingsRevision + 1 } : state));
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: "Project Management",
        action: "Update Project Controls Settings",
        details: { dueSoonDays: clean.dueSoonDays, registers: clean.registers },
        collectionName: SETTINGS_COLLECTION,
      });
    },
    [canAppWide, settingsRevision, user],
  );

  const hasFailed = failedFor === projectId;
  return {
    /** `null` when the URL opens no project. */
    project: projectId ? { mappingId: scope?.mappingId ?? "", globalProjectId: projectId, name: projectName } : null,
    rights,
    records: current?.records ?? [],
    settings,
    /** True until rights, the project and its records are known. */
    isLoading: isAuthLoading || (scope?.isResolving ?? false) || (canLoad && !current && !hasFailed),
    /** The last load failed; what was loaded before it, if anything, is still in `records`. */
    hasFailed,
    isReloading,
    reload,
    saveRecord,
    deleteRecord,
    saveSettings,
  };
}
