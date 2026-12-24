"use client";

/**
 * The variation orders of every project the person may see, and the two things done with them:
 * asking for one and deciding one.
 *
 * A decision is one transaction: the request is read again and must still be waiting, and its status
 * and the line's extra quantity are written together or not at all. As two writes, a failure of the
 * second left an order "Approved" that allowed nothing, and two people deciding at once allowed the
 * extra twice. The extra is worked out from the line as it is at that moment, so an approval given
 * meanwhile on the same line is not counted a second time.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  serverTimestamp,
  type DocumentSnapshot,
} from "firebase/firestore";
import { useAuth } from "@/components/auth/AuthProvider";
import { useAuthorization } from "@/hooks/useAuthorization";
import { logUserActivity } from "@/lib/activity-logger";
import { db } from "@/lib/firebase";
import { addDoc, runTransaction } from "@/lib/firestore-safe-writes";
import { BOQ_COLUMN_SETTINGS_COLLECTION } from "@/lib/project-management-boq-columns";
import { boqSlNo, readBoqItem, type BoqRegisterItem } from "@/lib/project-management-boq-register";
import {
  readVariationLine,
  sortVariations,
  variationEffect,
  variationRequestFigures,
  type VariationLine,
} from "@/lib/project-management-boq-variation-register";
import { PM_PROJECT_COLLECTION } from "@/lib/project-management-projects";
import {
  DEFAULT_VARIATION_TOLERANCE_PCT,
  VARIATION_COLLECTION,
  VARIATION_PERMISSION_RESOURCE,
  type BoqVariation,
} from "@/lib/project-management-variations";

/** A refusal in words for the person; anything else is a failure to report as such. */
export class VariationError extends Error {}

export interface VariationProject {
  mappingId: string;
  name: string;
  globalProjectId: string;
  globalProjectName: string;
}

interface Loaded {
  variations: BoqVariation[];
  /** Null when they could not be read; only asking for a variation needs them. */
  projects: VariationProject[] | null;
  /** Null when the setting could not be read. */
  tolerancePct: number | null;
}

const BOQ_ITEM_COLLECTION = "boqItems";

const orNull = async <T,>(what: string, reading: Promise<T>): Promise<T | null> => {
  try {
    return await reading;
  } catch (error) {
    console.warn(`Variation orders: ${what} could not be read.`, error);
    return null;
  }
};

async function fetchAll(): Promise<Loaded> {
  // Read from the server: offline, the browser's own copy would come back as an empty register.
  const [variations, projects, settings] = await Promise.all([
    getDocsFromServer(collection(db, VARIATION_COLLECTION)),
    orNull("the projects", getDocsFromServer(collection(db, PM_PROJECT_COLLECTION))),
    orNull("the tolerance", getDocFromServer(doc(db, BOQ_COLUMN_SETTINGS_COLLECTION, "general"))),
  ]);
  const tolerance: unknown = settings?.data()?.variationTolerancePct;
  return {
    variations: sortVariations(variations.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as BoqVariation)),
    projects:
      projects?.docs
        .map((entry) => ({ id: entry.id, data: entry.data() }))
        .filter(({ data }) => data.status === "Active")
        .map(({ id, data }) => ({
          mappingId: id,
          name: String(data.projectName ?? ""),
          globalProjectId: String(data.globalProjectId ?? ""),
          globalProjectName: String(data.globalProjectName ?? ""),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)) ?? null,
    tolerancePct: !settings ? null : typeof tolerance === "number" ? tolerance : DEFAULT_VARIATION_TOLERANCE_PCT,
  };
}

/** A project's BOQ lines, for choosing the one a request is for. */
export async function fetchVariationLines(globalProjectId: string): Promise<BoqRegisterItem[]> {
  const snapshot = await getDocsFromServer(collection(db, "projects", globalProjectId, BOQ_ITEM_COLLECTION));
  return snapshot.docs.map((entry) => readBoqItem(entry.id, entry.data()));
}

/** The line a request is for, as it is now; null when it has been deleted. */
export async function fetchVariationLine(variation: BoqVariation): Promise<VariationLine | null> {
  const snapshot = await getDocFromServer(
    doc(db, "projects", variation.globalProjectId, BOQ_ITEM_COLLECTION, variation.boqItemId),
  );
  const data = snapshot.data();
  return data ? readVariationLine(data) : null;
}

/** The extra approved on the line once this request is; null when it changes nothing there. */
function approvedOnLine(request: BoqVariation, line: DocumentSnapshot): number | null {
  const data = line.data();
  if (!data) {
    throw new VariationError("The BOQ line this request is for has been deleted, so it cannot be approved.");
  }
  const effect = variationEffect(request, readVariationLine(data), 0);
  if (!effect) {
    throw new VariationError(
      "The quantity asked for was not recorded with this request, so what to allow cannot be worked out. Reject it and ask again.",
    );
  }
  return effect.extra > 0 ? effect.approvedAfter : null;
}

const NO_VARIATIONS: BoqVariation[] = [];

export function useVariationOrders({ enabled }: { enabled: boolean }) {
  const { user } = useAuth();
  const { can } = useAuthorization();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isReloading, setIsReloading] = useState(false);
  /** Bumped to read again; the effect below does the reading. */
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    fetchAll()
      .then((next) => {
        if (stale) return;
        setLoaded(next);
        setError(null);
      })
      .catch((failure: unknown) => {
        console.error("Failed to load variation orders:", failure);
        if (!stale) setError("The variation orders could not be read. Check your connection, then try again.");
      })
      .finally(() => {
        if (!stale) setIsReloading(false);
      });
    return () => {
      stale = true;
    };
  }, [enabled, reloads]);

  const reload = useCallback(() => {
    setIsReloading(true);
    setReloads((count) => count + 1);
  }, []);

  /*
   * The register spans every project, so each request answers to the right for its own project: a
   * grant on one site must not show, raise or decide variations on another.
   */
  const may = useCallback(
    (action: "View" | "Add" | "Approve" | "Reject", globalProjectId: string) =>
      Boolean(globalProjectId) && can(action, VARIATION_PERMISSION_RESOURCE, globalProjectId),
    [can],
  );
  const all = loaded?.variations ?? NO_VARIATIONS;
  const variations = useMemo(() => all.filter((entry) => may("View", entry.globalProjectId)), [all, may]);
  const allProjects = loaded?.projects;
  const projects = useMemo(
    () => allProjects?.filter((project) => may("Add", project.globalProjectId)) ?? null,
    [allProjects, may],
  );

  const request = useCallback(
    async (project: VariationProject, item: BoqRegisterItem, requestedQty: number, reason: string): Promise<void> => {
      if (!user) throw new VariationError("Sign in again, then send the request.");
      if (!may("Add", project.globalProjectId)) {
        throw new VariationError("You may not ask for variations on this project.");
      }
      const serial = boqSlNo(item);
      const saved = await addDoc(collection(db, VARIATION_COLLECTION), {
        projectMappingId: project.mappingId,
        projectManagementProjectName: project.name,
        globalProjectId: project.globalProjectId,
        globalProjectName: project.globalProjectName,
        boqItemId: item.id,
        boqSlNo: serial,
        description: String(item.Description ?? ""),
        ...variationRequestFigures(requestedQty, readVariationLine(item)),
        reason,
        requestedBy: user.id,
        requestedByName: user.name,
        requestedOn: serverTimestamp(),
        status: "Pending",
      });
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: "Project Management",
        action: "Request Variation Order",
        details: { project: project.name, boqSlNo: serial, requestedQty },
        recordId: saved.id,
        recordRef: serial,
        projectId: project.globalProjectId,
        collectionName: VARIATION_COLLECTION,
      });
      reload();
    },
    [may, reload, user],
  );

  const decide = useCallback(
    async (variation: BoqVariation, status: "Approved" | "Rejected", note: string): Promise<void> => {
      if (!user) throw new VariationError("Sign in again, then decide the request.");
      if (!may(status === "Approved" ? "Approve" : "Reject", variation.globalProjectId)) {
        throw new VariationError(
          `You may not ${status === "Approved" ? "approve" : "reject"} variation orders of this project.`,
        );
      }
      const reference = doc(db, VARIATION_COLLECTION, variation.id);
      await runTransaction(db, async (transaction) => {
        const stored = (await transaction.get(reference)).data() as BoqVariation | undefined;
        if (!stored) throw new VariationError("This request has been deleted since you opened it.");
        if (stored.status !== "Pending") {
          throw new VariationError(
            `${stored.decidedByName || "Somebody else"} has already ${stored.status.toLowerCase()} this request.`,
          );
        }
        const line = doc(db, "projects", stored.globalProjectId, BOQ_ITEM_COLLECTION, stored.boqItemId);
        const approved = status === "Approved" ? await approvedOnLine(stored, await transaction.get(line)) : null;
        transaction.update(reference, {
          status,
          decidedBy: user.id,
          decidedByName: user.name,
          decidedOn: serverTimestamp(),
          ...(note ? { decisionNote: note } : {}),
        });
        if (approved !== null) transaction.update(line, { variationApprovedQty: approved });
      });
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: "Project Management",
        action: `${status} Variation Order`,
        details: {
          project: variation.projectManagementProjectName,
          boqSlNo: variation.boqSlNo,
          requestedQty: variation.requestedQty,
          note,
        },
        recordId: variation.id,
        recordRef: variation.boqSlNo,
        projectId: variation.globalProjectId,
        collectionName: VARIATION_COLLECTION,
      });
      reload();
    },
    [may, reload, user],
  );

  return {
    variations,
    /** Projects the person may ask for a variation on; null when they could not be read. */
    projects,
    tolerancePct: loaded?.tolerancePct ?? null,
    may,
    /** Nothing to show yet, and no failure to say why. */
    isLoading: enabled && !loaded && !error,
    /** The last load failed; what was loaded before it, if anything, is still listed. */
    error,
    hasLoaded: loaded !== null,
    isReloading,
    reload,
    request,
    decide,
  };
}
