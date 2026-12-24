"use client";

/**
 * The open project's BOQ with everything its live columns are drawn from, for BOQ Costing and the
 * Operational BOQ, and the two writes Costing makes.
 *
 * Only the registers the configured columns need are read, all at once. One that fails becomes
 * `null`, so its columns say "Not read" while the rest of the BOQ stays usable; only the BOQ itself
 * failing is a failed load. Everything is read from the server: offline, the browser's own copy
 * would come back as an empty list, which must never be taken for an empty BOQ.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, doc, getDocFromServer, getDocsFromServer, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction, writeBatch } from "@/lib/firestore-safe-writes";
import { useAuth } from "@/components/auth/AuthProvider";
import { BoqRefusal, readBoqProject, type BoqProject } from "@/components/project-management/boq/boq-project";
import { diffFields, logUserActivity } from "@/lib/activity-logger";
import {
  JMC_ENTRY_COLLECTION,
  SUBCONTRACTOR_BILL_COLLECTION,
  WORK_ORDER_COLLECTION,
} from "@/lib/civil-execution";
import { MDL_COLLECTION } from "@/lib/mdl";
import {
  BOQ_COLUMN_SETTINGS_COLLECTION,
  BOQ_COLUMN_SETTINGS_DOC,
  mergeBoqColumns,
  type BoqColumnConfig,
} from "@/lib/project-management-boq-columns";
import {
  BOQ_REFERENCE_SOURCES,
  EMPTY_BOQ_SOURCES,
  aggregateBoqSources,
  boqEditConflicts,
  boqEditPatch,
  boqLinesInUse,
  boqRegisterRow,
  boqSlNo,
  boqSourcesForColumns,
  readBoqItem,
  sortBoqRows,
  unreadBoqSources,
  type BoqEditDraft,
  type BoqRegisterItem,
  type BoqRegisterRow,
  type BoqRegisterSources,
  type BoqRegisterView,
  type BoqSourceKey,
} from "@/lib/project-management-boq-register";
import { DEFAULT_VARIATION_TOLERANCE_PCT } from "@/lib/project-management-variations";
import { PO_COLLECTION } from "@/lib/purchase-orders";
import {
  DI_COLLECTION,
  GRN_COLLECTION,
  INSPECTION_COLLECTION,
  MC_COLLECTION,
  MDCC_COLLECTION,
  MVAC_COLLECTION,
} from "@/lib/supply-gates";

/** Somebody else changed a field while it was being edited here; nothing was saved. */
export class BoqEditConflictError extends Error {
  readonly stored: BoqRegisterItem;
  readonly fields: string[];
  constructor(stored: BoqRegisterItem, fields: string[]) {
    super("Somebody else has changed this line since it was opened.");
    this.stored = stored;
    this.fields = fields;
  }
}

interface Loaded {
  project: BoqProject;
  /** The columns the company chose for this view, in their order. */
  columns: BoqColumnConfig[];
  /** What the company calls each column, shown in this view or not. */
  labels: Readonly<Record<string, string>>;
  columnsFailed: boolean;
  items: BoqRegisterItem[];
  sources: BoqRegisterSources;
}

const MODULE_NAME = "Project Management";
const BOQ_ITEM_COLLECTION = "boqItems";
/** Firestore takes 500 writes in one batch. */
const DELETE_BATCH = 400;

type RegisterKey = Exclude<BoqSourceKey, "tolerance">;

const REGISTERS: Record<RegisterKey, string> = {
  // The project's own JMC register. Billing Recon's MVAC entries are its client billing, and are
  // not joined into Project Management's quantities.
  jmcEntries: JMC_ENTRY_COLLECTION,
  indents: "indents",
  purchaseOrders: PO_COLLECTION,
  drawings: MDL_COLLECTION,
  clearances: MC_COLLECTION,
  inspections: INSPECTION_COLLECTION,
  mdccs: MDCC_COLLECTION,
  dispatches: DI_COLLECTION,
  receipts: GRN_COLLECTION,
  // Project Management's own material acceptance, not Billing Recon's MVAC.
  acceptances: MVAC_COLLECTION,
  workOrders: WORK_ORDER_COLLECTION,
  bills: SUBCONTRACTOR_BILL_COLLECTION,
};

const readRegister = async (projectId: string, key: RegisterKey) => {
  const snapshot = await getDocsFromServer(collection(db, "projects", projectId, REGISTERS[key]));
  return snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id }));
};

const readTolerance = async (): Promise<number> => {
  const settings = await getDocFromServer(doc(db, BOQ_COLUMN_SETTINGS_COLLECTION, "general"));
  const stored: unknown = settings.data()?.variationTolerancePct;
  return typeof stored === "number" ? stored : DEFAULT_VARIATION_TOLERANCE_PCT;
};

/** A side read: its failure is noted and kept to its own columns. */
const orNull = async <T,>(what: string, reading: Promise<T>): Promise<T | null> => {
  try {
    return await reading;
  } catch (error) {
    console.warn(`BOQ register: ${what} could not be read.`, error);
    return null;
  }
};

async function fetchRegister(
  mappingId: string,
  view: BoqRegisterView,
  withReferences: boolean,
): Promise<Loaded> {
  const [project, settingsDoc] = await Promise.all([
    readBoqProject(mappingId),
    orNull(
      "the column settings",
      getDocFromServer(doc(db, BOQ_COLUMN_SETTINGS_COLLECTION, BOQ_COLUMN_SETTINGS_DOC)),
    ),
  ]);
  const projectId = project.globalProjectId;

  const configured = mergeBoqColumns(settingsDoc?.data()?.columns);
  const columns = configured.filter((column) =>
    view === "costing" ? column.showInCosting : column.showInOperational,
  );
  const needed = boqSourcesForColumns(columns.map((column) => column.key));
  if (withReferences) for (const key of BOQ_REFERENCE_SOURCES) needed.add(key);

  const registerKeys = (Object.keys(REGISTERS) as RegisterKey[]).filter((key) => needed.has(key));
  // The parent `projects/{id}` document is not read: everything here sits in its subcollections, and
  // a project whose own document was never written still has a BOQ.
  const [itemDocs, registers, tolerancePct] = await Promise.all([
    getDocsFromServer(collection(db, "projects", projectId, BOQ_ITEM_COLLECTION)),
    Promise.all(
      registerKeys.map(async (key) => [key, await orNull(REGISTERS[key], readRegister(projectId, key))] as const),
    ),
    needed.has("tolerance") ? orNull("the variation tolerance", readTolerance()) : 0,
  ]);

  return {
    project,
    columns,
    labels: Object.fromEntries(configured.map((column) => [column.key, column.label])),
    columnsFailed: settingsDoc === null,
    items: itemDocs.docs.map((entry) => readBoqItem(entry.id, entry.data())),
    sources: { ...EMPTY_BOQ_SOURCES, ...Object.fromEntries(registers), tolerancePct },
  };
}

const NO_ROWS: BoqRegisterRow[] = [];
const NO_COLUMNS: BoqColumnConfig[] = [];
const NO_LABELS: Readonly<Record<string, string>> = {};
const NOTHING_UNREAD: ReadonlySet<BoqSourceKey> = new Set();
const BY_ERP_SERIAL = { key: "ERP SL NO", dataType: "text" } as const;
const BY_CLIENT_SERIAL = { key: "BOQ SL No", dataType: "text" } as const;
const inSerialOrder = (rows: BoqRegisterRow[], serial: typeof BY_ERP_SERIAL | typeof BY_CLIENT_SERIAL) =>
  sortBoqRows(rows, serial, "asc", NOTHING_UNREAD);

export type BoqRegisterState = ReturnType<typeof useBoqRegister>;

export function useBoqRegister({
  mappingId,
  view,
  enabled,
  withReferences = false,
}: {
  mappingId: string;
  view: BoqRegisterView;
  /** False until the person's rights are known and allow it. */
  enabled: boolean;
  /** Also reads what names a BOQ line, for a screen that deletes them. */
  withReferences?: boolean;
}) {
  const { user } = useAuth();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<{ mappingId: string; message: string } | null>(null);
  const [isReloading, setIsReloading] = useState(false);
  /** Bumped to read everything again; the effect below does the reading. */
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    if (!enabled || !mappingId) return;
    // A slower answer for the project before this one must not replace this one's.
    let stale = false;
    fetchRegister(mappingId, view, withReferences)
      .then((next) => {
        if (stale) return;
        setLoaded(next);
        setFailure(null);
      })
      .catch((error: unknown) => {
        console.error("Failed to load the BOQ:", error);
        if (stale) return;
        setFailure({
          mappingId,
          message:
            error instanceof BoqRefusal
              ? error.message
              : "The BOQ could not be read. Check your connection, then try again.",
        });
      })
      .finally(() => {
        if (!stale) setIsReloading(false);
      });
    return () => {
      stale = true;
    };
  }, [enabled, mappingId, reloads, view, withReferences]);

  const reload = useCallback(() => {
    setIsReloading(true);
    setReloads((count) => count + 1);
  }, []);

  // Another project's lines never show while this one's load.
  const current = loaded?.project.mappingId === mappingId ? loaded : null;
  const items = current?.items;
  const sources = current?.sources;
  const project = current?.project ?? null;

  const totals = useMemo(() => (sources ? aggregateBoqSources(sources) : null), [sources]);
  const unread = useMemo(() => (sources ? unreadBoqSources(sources) : NOTHING_UNREAD), [sources]);
  /** In ERP order, then the client's; every other order keeps this one for lines that tie. */
  const rows = useMemo(
    () =>
      items && totals
        ? inSerialOrder(
            inSerialOrder(
              items.map((item) => boqRegisterRow(item, totals)),
              BY_CLIENT_SERIAL,
            ),
            BY_ERP_SERIAL,
          )
        : NO_ROWS,
    [items, totals],
  );

  const changeItems = useCallback((change: (current: BoqRegisterItem[]) => BoqRegisterItem[]) => {
    setLoaded((state) => (state ? { ...state, items: change(state.items) } : state));
  }, []);

  /**
   * Saves what the form changed on one line. The line is read again inside the transaction, so
   * another person's change to a different field is kept, and one to the same field is refused
   * with `BoqEditConflictError` rather than overwritten unseen.
   */
  const saveLine = useCallback(
    async (opened: BoqRegisterItem, draft: BoqEditDraft): Promise<void> => {
      if (!user || !project) throw new BoqRefusal("Sign in and choose a project first.");
      const reference = doc(db, "projects", project.globalProjectId, BOQ_ITEM_COLLECTION, opened.id);
      const { stored, patch } = await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(reference);
        const data = snapshot.data();
        if (!data) {
          throw new BoqRefusal("Somebody has deleted this line since you opened it. Close this and reload the BOQ.");
        }
        const latest = readBoqItem(snapshot.id, data);
        const fields = boqEditConflicts(opened, latest, draft);
        if (fields.length) throw new BoqEditConflictError(latest, fields);
        const changes = boqEditPatch(opened, draft, latest);
        transaction.update(reference, { ...changes, updatedAt: serverTimestamp(), updatedBy: user.id });
        return { stored: latest, patch: changes };
      });
      changeItems((list) => list.map((item) => (item.id === opened.id ? { ...stored, ...patch, id: item.id } : item)));
      const serial = String(patch["ERP SL NO"] ?? stored["ERP SL NO"] ?? "") || boqSlNo({ ...stored, ...patch });
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: MODULE_NAME,
        action: "Update BOQ Item",
        details: { project: project.name, line: serial, changes: diffFields(stored, patch) },
        recordId: opened.id,
        recordRef: serial,
        projectId: project.globalProjectId,
        collectionName: BOQ_ITEM_COLLECTION,
      });
    },
    [changeItems, project, user],
  );

  /**
   * Deletes lines, leaving any that an indent, a purchase order or a drawing names. Those are read
   * again first: one may have been raised since the page was opened.
   */
  const deleteLines = useCallback(
    async (ids: readonly string[]): Promise<{ deleted: number; inUse: number; failed: number }> => {
      if (!user || !project) throw new BoqRefusal("Sign in and choose a project first.");
      const projectId = project.globalProjectId;
      let used: Set<string>;
      try {
        const [indents, purchaseOrders, drawings] = await Promise.all(
          BOQ_REFERENCE_SOURCES.map((key) => readRegister(projectId, key)),
        );
        used = boqLinesInUse({ indents, purchaseOrders, drawings });
      } catch (error) {
        console.error("Failed to check what uses the BOQ lines:", error);
        throw new BoqRefusal(
          "The indents, purchase orders and drawings could not be read, so it is not certain these lines are free to delete. Nothing was deleted.",
        );
      }

      const free = ids.filter((id) => !used.has(id));
      const deleted = new Set<string>();
      for (let start = 0; start < free.length; start += DELETE_BATCH) {
        const part = free.slice(start, start + DELETE_BATCH);
        const batch = writeBatch(db);
        for (const id of part) batch.delete(doc(db, "projects", projectId, BOQ_ITEM_COLLECTION, id));
        try {
          await batch.commit();
        } catch (error) {
          console.error("Failed to delete BOQ lines:", error);
          break;
        }
        for (const id of part) deleted.add(id);
      }

      if (deleted.size) {
        const gone = (items ?? []).filter((item) => deleted.has(item.id));
        changeItems((list) => list.filter((item) => !deleted.has(item.id)));
        void logUserActivity({
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          module: MODULE_NAME,
          action: "Delete BOQ Items",
          details: {
            project: project.name,
            count: deleted.size,
            // Enough to say which, without writing a long BOQ into the log.
            lines: gone.slice(0, 50).map((item) => ({
              erpSlNo: item["ERP SL NO"] ?? "",
              boqSlNo: boqSlNo(item),
              description: String(item.Description ?? "").slice(0, 120),
            })),
          },
          projectId,
          collectionName: BOQ_ITEM_COLLECTION,
        });
      }
      return { deleted: deleted.size, inUse: ids.length - free.length, failed: free.length - deleted.size };
    },
    [changeItems, items, project, user],
  );

  const error = failure?.mappingId === mappingId ? failure.message : null;
  return {
    project,
    columns: current?.columns ?? NO_COLUMNS,
    labels: current?.labels ?? NO_LABELS,
    /** The company's column settings could not be read, so these are the standard ones. */
    columnsFailed: current?.columnsFailed ?? false,
    rows,
    /** The registers that could not be read; their columns say so. */
    unread,
    /** Lines named by an indent, an order or a drawing; only filled in `withReferences`. */
    sources: sources ?? EMPTY_BOQ_SOURCES,
    /** Nothing to show yet, and no failure to say why. */
    isLoading: enabled && Boolean(mappingId) && !current && !error,
    /** The last load failed; what was loaded before it, if anything, is still in `rows`. */
    error,
    isReloading,
    reload,
    saveLine,
    deleteLines,
  };
}
