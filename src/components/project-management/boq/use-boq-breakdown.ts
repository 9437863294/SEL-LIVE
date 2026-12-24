"use client";

/**
 * Work Breakdown's data: the project's BOQ lines, the parts they are broken into, what holds work
 * already, and the three writes.
 *
 * Each write reads all of it again first and is judged against that, not against what the page
 * loaded: somebody may have ordered against the line, used the serial or shared out the rest of it
 * since. Everything comes from the server: offline, the browser's own copy would come back as a BOQ
 * without lines, or as a line nothing is ordered against.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, doc, getDocsFromServer, serverTimestamp } from "firebase/firestore";
import { useAuth } from "@/components/auth/AuthProvider";
import { BoqRefusal, readBoqProject, type BoqProject } from "@/components/project-management/boq/boq-project";
import { diffFields, logUserActivity } from "@/lib/activity-logger";
import { JMC_ENTRY_COLLECTION, WORK_ORDER_COLLECTION } from "@/lib/civil-execution";
import { db } from "@/lib/firebase";
import { setDoc, writeBatch } from "@/lib/firestore-safe-writes";
import {
  readBreakdownLines,
  recordedBoqIds,
  type BreakdownLine,
  type BreakdownRegisters,
} from "@/lib/project-management-boq-breakdown-register";
import {
  BOQ_SUB_ITEM_COLLECTION,
  buildBoqBreakdown,
  checkBoqSubItem,
  checkBoqSubItemDelete,
  type BoqSubItem,
  type BoqSubItemDraft,
} from "@/lib/project-management-boq-subitems";
import { PO_COLLECTION } from "@/lib/purchase-orders";

interface Loaded {
  project: BoqProject;
  lines: BreakdownLine[];
  subItems: BoqSubItem[];
  /** Lines and sub-items that hold work. Null when a register that could name one was not read. */
  recordedIds: ReadonlySet<string> | null;
  /** The registers that could not be read, in words. */
  unread: string[];
}

/** What can hold work against a line: where it is kept, and what people call it. */
const REGISTERS: Record<keyof BreakdownRegisters, { name: string; label: string }> = {
  indents: { name: "indents", label: "indents" },
  purchaseOrders: { name: PO_COLLECTION, label: "purchase orders" },
  workOrders: { name: WORK_ORDER_COLLECTION, label: "work orders" },
  jmcEntries: { name: JMC_ENTRY_COLLECTION, label: "JMC entries" },
};

async function fetchBreakdown(project: BoqProject): Promise<Loaded> {
  const read = async (name: string) => {
    const snapshot = await getDocsFromServer(collection(db, "projects", project.globalProjectId, name));
    return snapshot.docs.map((entry) => ({ id: entry.id, data: entry.data() as Record<string, unknown> }));
  };
  const registers = { indents: [], purchaseOrders: [], workOrders: [], jmcEntries: [] } as Record<
    keyof BreakdownRegisters,
    Array<Record<string, unknown>>
  >;
  const unread: string[] = [];
  // One of these failing leaves the breakdown readable, but nothing in it can then be changed.
  const readRegister = async (key: keyof BreakdownRegisters) => {
    try {
      registers[key] = (await read(REGISTERS[key].name)).map((entry) => entry.data);
    } catch (error) {
      console.warn(`Work breakdown: the ${REGISTERS[key].label} could not be read.`, error);
      unread.push(REGISTERS[key].label);
    }
  };
  const [items, parts] = await Promise.all([
    read("boqItems"),
    read(BOQ_SUB_ITEM_COLLECTION),
    Promise.all((Object.keys(REGISTERS) as Array<keyof BreakdownRegisters>).map(readRegister)),
  ]);
  const lines = readBreakdownLines(items);
  return {
    project,
    lines,
    subItems: parts.map(({ id, data }) => ({ ...data, id }) as BoqSubItem),
    recordedIds: unread.length ? null : recordedBoqIds(lines, registers),
    unread,
  };
}

const NO_LINES: BreakdownLine[] = [];
const NO_SUB_ITEMS: BoqSubItem[] = [];
const NOTHING_UNREAD: string[] = [];

export type BoqBreakdownState = ReturnType<typeof useBoqBreakdown>;

/** Mount it anew for another project (`key={mappingId}`), so nothing of the last one is carried over. */
export function useBoqBreakdown(mappingId: string) {
  const { user } = useAuth();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isReloading, setIsReloading] = useState(false);
  /** Bumped to read again; the effect below does the reading. */
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let stale = false;
    readBoqProject(mappingId)
      .then(fetchBreakdown)
      .then((next) => {
        if (stale) return;
        setLoaded(next);
        setError(null);
      })
      .catch((failure: unknown) => {
        if (!(failure instanceof BoqRefusal)) console.error("Failed to load the work breakdown:", failure);
        if (stale) return;
        setError(
          failure instanceof BoqRefusal
            ? failure.message
            : "The work breakdown could not be read. Check your connection, then try again.",
        );
      })
      .finally(() => {
        if (!stale) setIsReloading(false);
      });
    return () => {
      stale = true;
    };
  }, [mappingId, reloads]);

  const reload = useCallback(() => {
    setIsReloading(true);
    setReloads((count) => count + 1);
  }, []);

  const lines = loaded?.lines ?? NO_LINES;
  const subItems = loaded?.subItems ?? NO_SUB_ITEMS;
  const breakdown = useMemo(() => buildBoqBreakdown(lines, subItems), [lines, subItems]);
  const project = loaded?.project ?? null;

  /** Everything as it is now, or a refusal: nothing is written on a guess about what holds work. */
  const readNow = useCallback(async () => {
    if (!user || !project) throw new BoqRefusal("Sign in and choose a project first.");
    const now = await fetchBreakdown(project);
    if (!now.recordedIds) {
      throw new BoqRefusal(
        `The ${now.unread.join(" and ")} could not be read, so it is not certain that nothing is recorded against this. Nothing was changed.`,
      );
    }
    return { now, recordedIds: now.recordedIds, tree: buildBoqBreakdown(now.lines, now.subItems), user, project };
  }, [project, user]);

  const log = useCallback(
    (action: string, details: Record<string, unknown>, recordId: string, serial: string) => {
      if (!user || !project) return;
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: "Project Management",
        action,
        details: { project: project.name, slNo: serial, ...details },
        recordId,
        recordRef: serial,
        projectId: project.globalProjectId,
        collectionName: BOQ_SUB_ITEM_COLLECTION,
      });
    },
    [project, user],
  );

  const addSubItem = useCallback(
    async (typed: BoqSubItemDraft): Promise<void> => {
      const { now, recordedIds, tree, user: by, project: into } = await readNow();
      const draft = { ...typed, order: tree.childrenOf(typed.parentId).length };
      const { errors } = checkBoqSubItem({ draft, breakdown: tree, recordedIds });
      if (errors.length) {
        setLoaded(now);
        throw new BoqRefusal(errors[0]);
      }
      const reference = doc(collection(db, "projects", into.globalProjectId, BOQ_SUB_ITEM_COLLECTION));
      await setDoc(reference, {
        ...draft,
        createdAt: serverTimestamp(),
        createdBy: by.id,
        createdByName: by.name ?? "",
        updatedAt: serverTimestamp(),
        updatedBy: by.id,
        updatedByName: by.name ?? "",
      });
      setLoaded({ ...now, subItems: [...now.subItems, { ...draft, id: reference.id }] });
      log(
        "Add BOQ Sub-item",
        { description: draft.description, qty: draft.qty, unit: draft.unit },
        reference.id,
        draft.slNo,
      );
    },
    [log, readNow],
  );

  /** Saves the boxes that were changed; what somebody else changed meanwhile in the others is kept. */
  const changeSubItem = useCallback(
    async (id: string, changes: Partial<BoqSubItemDraft>): Promise<void> => {
      const { now, recordedIds, tree, user: by, project: into } = await readNow();
      const stored = now.subItems.find((item) => item.id === id);
      if (!stored) {
        setLoaded(now);
        throw new BoqRefusal("Somebody has deleted this sub-item since you opened it.");
      }
      const next: BoqSubItem = { ...stored, ...changes };
      const { errors } = checkBoqSubItem({ draft: next, editingId: id, breakdown: tree, recordedIds });
      if (errors.length) {
        setLoaded(now);
        throw new BoqRefusal(errors[0]);
      }
      await setDoc(
        doc(db, "projects", into.globalProjectId, BOQ_SUB_ITEM_COLLECTION, id),
        { ...changes, updatedAt: serverTimestamp(), updatedBy: by.id, updatedByName: by.name ?? "" },
        { merge: true },
      );
      setLoaded({ ...now, subItems: now.subItems.map((item) => (item.id === id ? next : item)) });
      log(
        "Update BOQ Sub-item",
        {
          description: next.description,
          qty: next.qty,
          unit: next.unit,
          changes: diffFields({ ...stored }, { ...changes }),
        },
        id,
        next.slNo,
      );
    },
    [log, readNow],
  );

  /** Deletes a sub-item with everything under it, all or nothing; how many went. */
  const removeSubItem = useCallback(
    async (id: string): Promise<number> => {
      const { now, recordedIds, tree, project: from } = await readNow();
      const gone = tree.nodes.get(id);
      const { errors, deleteIds } = checkBoqSubItemDelete({ id, breakdown: tree, recordedIds });
      if (!gone || errors.length) {
        setLoaded(now);
        throw new BoqRefusal(gone ? errors[0] : "Somebody has deleted this sub-item already.");
      }
      const batch = writeBatch(db);
      for (const each of deleteIds) {
        batch.delete(doc(db, "projects", from.globalProjectId, BOQ_SUB_ITEM_COLLECTION, each));
      }
      await batch.commit();
      const left = new Set(deleteIds);
      setLoaded({ ...now, subItems: now.subItems.filter((item) => !left.has(item.id)) });
      log("Delete BOQ Sub-item", { description: gone.description, removed: deleteIds.length }, id, gone.slNo);
      return deleteIds.length;
    },
    [log, readNow],
  );

  return {
    project,
    lines,
    subItems,
    breakdown,
    /** Null while it is not known what holds work; nothing may be changed then. */
    recordedIds: loaded?.recordedIds ?? null,
    unread: loaded?.unread ?? NOTHING_UNREAD,
    /** Nothing to show yet, and no failure to say why. */
    isLoading: !loaded && !error,
    /** The last load failed; what was loaded before it, if anything, is still listed. */
    error,
    isReloading,
    reload,
    addSubItem,
    changeSubItem,
    removeSubItem,
  };
}
