"use client";

/**
 * Settings › BOQ — the container: permissions, the saved columns, the headings of the imported BOQs,
 * and the save. The screen itself is `BoqColumnSettingsView`, which only renders and calls back.
 *
 * The columns are only shown once the saved ones have really been read. Showing the standard columns
 * in their place would look the same, and one press of Save would undo what was set up.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ClipboardList } from "lucide-react";
import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  query,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { runTransaction } from "@/lib/firestore-safe-writes";
import { logUserActivity } from "@/lib/activity-logger";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  BoqColumnSettingsView,
  type BoqColumnSaveResult,
  type BoqColumnScan,
} from "@/components/project-management/boq-column-settings-view";
import { PmAccessDenied, PmLoadError } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import {
  boqColumnChangesForLog,
  boqColumnClashes,
  boqColumnsWithFields,
  editedBoqColumns,
  effectiveBoqColumnEdits,
  isBoqColumnField,
  type BoqColumnEdits,
} from "@/lib/project-management-boq-column-settings";
import {
  BOQ_COLUMN_SETTINGS_COLLECTION,
  BOQ_COLUMN_SETTINGS_DOC,
  mergeBoqColumns,
  type BoqColumnConfig,
} from "@/lib/project-management-boq-columns";

const SETTINGS_PERMISSION = "Project Management.Settings";
const PROJECT_MAPPINGS_COLLECTION = "projectManagementProjects";
/** Lines read of each project's BOQ: an import gives all of its lines the same headings. */
const SAMPLE = 50;

const settingsRef = () => doc(db, BOQ_COLUMN_SETTINGS_COLLECTION, BOQ_COLUMN_SETTINGS_DOC);

/** The headings the imported BOQs are stored under. Never fails: it says when it did not get them all. */
async function readImportedHeadings(): Promise<{ headings: string[]; isComplete: boolean }> {
  try {
    const mappings = await getDocsFromServer(collection(db, PROJECT_MAPPINGS_COLLECTION));
    const projectIds = new Set(
      mappings.docs
        .map((mapping) => mapping.data().globalProjectId as unknown)
        .filter((id): id is string => typeof id === "string" && id !== ""),
    );
    const reads = await Promise.allSettled(
      [...projectIds].map((id) => getDocsFromServer(query(collection(db, "projects", id, "boqItems"), limit(SAMPLE)))),
    );
    const headings = new Set<string>();
    for (const read of reads) {
      if (read.status === "rejected") {
        console.error("Failed to read the BOQ headings of a project:", read.reason);
        continue;
      }
      for (const item of read.value.docs) {
        for (const key of Object.keys(item.data())) if (isBoqColumnField(key.trim())) headings.add(key.trim());
      }
    }
    return { headings: [...headings], isComplete: reads.every(({ status }) => status === "fulfilled") };
  } catch (error) {
    console.error("Failed to read the headings of the imported BOQs:", error);
    return { headings: [], isComplete: false };
  }
}

export default function ProjectManagementBoqSettingsPage() {
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { user } = useAuth();
  const { toast } = useToast();
  const back = useBackNavigation("/project-management/settings", { fallbackLabel: "Back to Settings" });
  const canView = can("View", SETTINGS_PERMISSION);
  const canEdit = can("Edit", SETTINGS_PERMISSION);

  /** Null until they have been read. */
  const [stored, setStored] = useState<BoqColumnConfig[] | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const [isFetching, setIsFetching] = useState(true);
  const [loads, setLoads] = useState(0);

  const [headings, setHeadings] = useState<readonly string[]>([]);
  const [scan, setScan] = useState<BoqColumnScan>("checking");
  const imported = useMemo(() => new Set(headings), [headings]);
  const saved = useMemo(() => (stored ? boqColumnsWithFields(stored, headings) : null), [stored, headings]);

  useEffect(() => {
    if (isAuthLoading || !canView) return;
    let isStale = false;
    const load = async () => {
      setIsFetching(true);
      try {
        const snapshot = await getDocFromServer(settingsRef());
        if (isStale) return;
        setStored(mergeBoqColumns(snapshot.data()?.columns));
        setHasFailed(false);
      } catch (error) {
        if (isStale) return;
        console.error("Failed to load the BOQ column settings:", error);
        setHasFailed(true);
      }
      setIsFetching(false);
    };
    void load();
    return () => {
      isStale = true;
    };
  }, [canView, isAuthLoading, loads]);

  // On its own, so the columns do not wait for it: it reads from every project's BOQ.
  useEffect(() => {
    if (isAuthLoading || !canView) return;
    let isStale = false;
    void readImportedHeadings().then((found) => {
      if (isStale) return;
      setHeadings(found.headings);
      setScan(found.isComplete ? "done" : "incomplete");
    });
    return () => {
      isStale = true;
    };
  }, [canView, isAuthLoading]);

  const checkImports = async () => {
    setScan("checking");
    const found = await readImportedHeadings();
    // One that was found before stays, also when its project could not be read this time.
    const every = [...new Set([...headings, ...found.headings])];
    setHeadings(every);
    setScan(found.isComplete ? "done" : "incomplete");
    if (!found.isComplete || !stored) return;
    const added = boqColumnsWithFields(stored, every).length - boqColumnsWithFields(stored, headings).length;
    toast(
      added
        ? {
            title: `${added} more ${added === 1 ? "column" : "columns"} found`,
            description: `${added === 1 ? "It is" : "They are"} at the end, in neither list until you switch ${added === 1 ? "it" : "them"} on.`,
          }
        : { title: "No other columns in the imported BOQs" },
    );
  };

  const handleSave = async (edits: BoqColumnEdits): Promise<BoqColumnSaveResult> => {
    if (!canEdit || !saved) return { saved: false, message: "You do not have permission to change the BOQ columns." };
    const mine = effectiveBoqColumnEdits(saved, edits);
    try {
      const { columns, clashes } = await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(settingsRef());
        const now = boqColumnsWithFields(snapshot.data()?.columns, headings);
        const clashes = boqColumnClashes(saved, now, mine);
        if (clashes.length) return { columns: now, clashes };
        const columns = editedBoqColumns(now, mine);
        transaction.set(settingsRef(), { columns, updatedAt: serverTimestamp() }, { merge: true });
        return { columns, clashes };
      });
      setStored(columns);
      if (clashes.length) {
        const others = clashes.length > 1 ? ` and ${clashes.length - 1} more` : "";
        return {
          saved: false,
          message: `Somebody else has just changed ${clashes[0]}${others}. What they saved is in the list now, with your changes on top: check it, then save again.`,
        };
      }
      if (user) {
        void logUserActivity({
          userId: user.id,
          userName: user.name,
          userEmail: user.email,
          module: "Project Management",
          action: "Update BOQ Columns",
          details: { changes: boqColumnChangesForLog(saved, mine) },
        });
      }
    } catch (error) {
      console.error("Failed to save the BOQ column settings:", error);
      return { saved: false, message: "The columns could not be saved. Check your connection and try again." };
    }
    toast({ title: "BOQ columns saved" });
    return { saved: true };
  };

  const page = (body: ReactNode) => (
    <main className="min-h-[calc(100dvh-4rem)] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="BOQ settings"
        icon={ClipboardList}
        breadcrumbs={[
          { label: "Project Management", href: "/project-management" },
          { label: "Settings", href: "/project-management/settings" },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />
      {body}
    </main>
  );

  if (!isAuthLoading && !canView) return page(<PmAccessDenied what="view the Project Management settings" />);

  if (saved) {
    return page(
      <BoqColumnSettingsView
        saved={saved}
        imported={imported}
        scan={scan}
        canEdit={canEdit}
        onScan={() => {
          void checkImports();
        }}
        onSave={handleSave}
      />,
    );
  }

  if (hasFailed) {
    return page(
      <PmLoadError
        message="The columns could not be loaded. They are not shown, so that nothing is saved over them by mistake."
        retrying={isFetching}
        onRetry={() => setLoads((count) => count + 1)}
      />,
    );
  }

  return page(
    <div role="status" aria-label="Loading the columns" className="space-y-4">
      <Skeleton className="h-10 w-full rounded-xl sm:w-64" />
      <div className="space-y-3 rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5">
        {Array.from({ length: 8 }, (_, row) => (
          <Skeleton key={row} className="h-10 rounded-lg" />
        ))}
      </div>
    </div>,
  );
}
