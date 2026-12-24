"use client";

/**
 * New indent, and — with `?indent={id}` — a draft reopened for correction. A reviewer's "Needs
 * Correction" sends an indent back to its raiser as a draft; before this it could only be deleted
 * and typed in again.
 *
 * From the Requirement Planner the chosen BOQ items arrive as `?boqItemIds=`, or through this tab's
 * storage (`?selection=planner`) when there are too many for a web address.
 */

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { FilePlus2, FileX2 } from "lucide-react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { workflowStepsFrom } from "@/components/indent/approval-support";
import {
  IndentForm,
  type EditedIndent,
  type IndentFormStart,
} from "@/components/indent/indent-form";
import {
  IndentAccessDenied,
  IndentLoadingState,
  IndentPageShell,
  IndentProjectNotFound,
} from "@/components/indent/indent-page-shell";
import { useProjectManagementIndentContext } from "@/components/indent/use-indent-host-context";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { todayIso } from "@/lib/iso-date";
import {
  PLANNER_SELECTION_KEY,
  boqItemSlNo,
  emptyIndentRow,
  indentRowForBoqItem,
  indentRowForLine,
  indentTolerancePct,
  indentedByBoqItem,
  plannedQuantity,
  reservedByBoqItem,
  type IndentBoqItem,
  type StoredIndent,
} from "@/lib/project-management-indent-form";
import { normalizeIndent, timestampMillis } from "@/lib/project-management-indent-register";
import {
  DEFAULT_INDENT_STEPS,
  INDENT_COLLECTION,
  INDENT_PERMISSION_RESOURCE,
  INDENT_WORKFLOW_DOC_ID,
} from "@/lib/project-management-indent-workflow";
import { failureMessage } from "@/lib/project-management-supply-messages";
import { VARIATION_PERMISSION_RESOURCE } from "@/lib/project-management-variations";
import { toNumber } from "@/lib/quantity-format";
import type { WorkflowStep } from "@/lib/types";

interface FormData {
  boqItems: IndentBoqItem[];
  reservedQty: Map<string, number>;
  tolerancePct: number;
  steps: WorkflowStep[] | null;
  start: IndentFormStart;
  editing: EditedIndent | null;
  isFromPlanner: boolean;
}

/** What came back, and for which request, so an answer for another project is never shown. */
interface Loaded {
  key: string;
  data?: FormData;
  /** The draft cannot be edited: the reason, in place of the form. */
  closed?: string;
  error?: string;
}

/** The ids chosen in the planner: from the address, or from this tab's storage when they are many. */
function plannerSelection(fromAddress: string, isStored: boolean): string[] {
  if (!isStored) return fromAddress.split(",").map((id) => id.trim()).filter(Boolean);
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(PLANNER_SELECTION_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.map(String) : [];
  } catch {
    return [];
  }
}

async function loadForm({
  projectId,
  indentId,
  boqItemIds,
}: {
  projectId: string;
  indentId: string;
  boqItemIds: string[];
}): Promise<{ data: FormData } | { closed: string }> {
  const project = doc(db, "projects", projectId);
  const [boqSnapshot, indentSnapshot, settingsSnapshot, steps] = await Promise.all([
    getDocs(collection(project, "boqItems")),
    getDocs(collection(project, INDENT_COLLECTION)),
    getDoc(doc(db, "projectManagementSettings", "general")),
    // Only "Save and submit" needs the stages; without them the form still saves a draft.
    getDoc(doc(db, "workflows", INDENT_WORKFLOW_DOC_ID)).then(
      (snapshot) => workflowStepsFrom(snapshot, DEFAULT_INDENT_STEPS),
      (error) => {
        console.error("Failed to read the indent approval stages:", error);
        return null;
      },
    ),
  ]);

  const boqItems = boqSnapshot.docs
    .map((entry) => ({ ...entry.data(), id: entry.id }) as IndentBoqItem)
    .sort((left, right) => boqItemSlNo(left).localeCompare(boqItemSlNo(right), undefined, { numeric: true }));
  const indents = indentSnapshot.docs.map(
    (entry) => ({ id: entry.id, data: entry.data() }) as unknown as StoredIndent,
  );

  let start: IndentFormStart = {
    indentDate: todayIso(),
    requiredDate: "",
    remarks: "",
    rows: [emptyIndentRow()],
  };
  let editing: EditedIndent | null = null;
  let isFromPlanner = false;

  if (indentId) {
    const stored = indents.find((entry) => entry.id === indentId);
    if (!stored) return { closed: "This indent no longer exists. It may have been deleted." };
    const raw = stored.data as unknown as Record<string, unknown>;
    const priceOf = (boqItemId: string) =>
      toNumber(boqItems.find((item) => item.id === boqItemId)?.["Budget Price"]);
    const record = normalizeIndent(stored.id, raw, priceOf);
    if (record.status !== "Draft") {
      return {
        closed: `${record.indentNumber} is ${record.status.toLowerCase()}. Only a draft can be edited.`,
      };
    }
    const logs = record.actionLogs ?? [];
    editing = {
      id: record.id,
      indentNumber: record.indentNumber,
      version: timestampMillis(raw.updatedAt),
      sentBack: [...logs].reverse().find((log) => log.action === "Needs Correction") ?? null,
    };
    start = {
      indentDate: record.indentDate,
      requiredDate: record.requiredDate,
      remarks: record.remarks,
      rows: record.items.length ? record.items.map(indentRowForLine) : [emptyIndentRow()],
    };
  } else if (boqItemIds.length) {
    const wanted = new Set(boqItemIds);
    const indented = indentedByBoqItem(indents);
    const rows = boqItems
      .filter((item) => wanted.has(item.id))
      .map((item) =>
        indentRowForBoqItem(item, { requestedQty: plannedQuantity(item, indented.get(item.id) ?? 0) }),
      );
    if (rows.length) {
      start = { ...start, rows };
      isFromPlanner = true;
    }
  }

  return {
    data: {
      boqItems,
      reservedQty: reservedByBoqItem(indents, indentId),
      tolerancePct: indentTolerancePct(settingsSnapshot.data()),
      steps,
      start,
      editing,
      isFromPlanner,
    },
  };
}

export default function NewIndentPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const indentId = searchParams?.get("indent") ?? "";
  const plannerIds = searchParams?.get("boqItemIds") ?? "";
  const isStoredSelection = searchParams?.get("selection") === "planner";

  const { can, isLoading: isAuthLoading } = useAuthorization();
  // Raising an indent, and correcting a draft of one, is Indent Add.
  const canAdd = can("Add", INDENT_PERMISSION_RESOURCE);
  const canOpenVariations = can("View", VARIATION_PERMISSION_RESOURCE);

  const { context, isResolving, notFound, failed, retry, projectName } =
    useProjectManagementIndentContext(mappingId);
  const back = useBackNavigation(context.indentHref(), { fallbackLabel: "Back to Indent" });
  const projectId = context.globalProjectId;

  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const key = useMemo(
    () => JSON.stringify([projectId, indentId, plannerIds, isStoredSelection, attempt]),
    [projectId, indentId, plannerIds, isStoredSelection, attempt],
  );

  useEffect(() => {
    if (!projectId || !canAdd) return;
    let cancelled = false;
    void (async () => {
      try {
        const result = await loadForm({
          projectId,
          indentId,
          boqItemIds: plannerSelection(plannerIds, isStoredSelection),
        });
        if (!cancelled) setLoaded({ key, ...result });
      } catch (error) {
        console.error("Failed to load the indent form:", error);
        if (!cancelled) {
          setLoaded({ key, error: failureMessage(error, "Check the internet and try again.") });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canAdd, indentId, isStoredSelection, key, plannerIds, projectId]);

  if (isAuthLoading || isResolving) return <IndentLoadingState blocks={2} />;
  if (!canAdd) return <IndentAccessDenied title="New indent" description="You do not have permission to create indents. Ask an administrator to give you access." />;

  const current = loaded?.key === key ? loaded : null;
  const header = (
    <PageHeader
      title={indentId ? "Edit indent" : "New indent"}
      icon={FilePlus2}
      backHref={back.href}
      backLabel={back.label}
      onBackClick={back.onClick}
    />
  );
  if (failed || current?.error) {
    return (
      <IndentPageShell>
        {header}
        <PmLoadError
          message={`The form could not be opened. ${current?.error ?? "Check the internet and try again."}`}
          onRetry={failed ? retry : () => setAttempt((value) => value + 1)}
        />
      </IndentPageShell>
    );
  }
  if (notFound) {
    return (
      <IndentProjectNotFound
        description="Choose a project before raising an indent."
        href="/project-management"
      />
    );
  }
  if (current?.closed) {
    return (
      <IndentPageShell>
        {header}
        <PmStateCard
          icon={FileX2}
          title="This indent cannot be edited"
          text={current.closed}
          action={
            <Button asChild>
              <Link href={context.indentHref("register")}>Open the register</Link>
            </Button>
          }
        />
      </IndentPageShell>
    );
  }
  if (!current?.data) return <IndentLoadingState blocks={2} />;

  return (
    <IndentForm
      key={current.key}
      context={context}
      projectName={projectName}
      back={back}
      variationHref={
        canOpenVariations
          ? `/project-management/boq/variation-orders?project=${encodeURIComponent(mappingId)}`
          : null
      }
      {...current.data}
    />
  );
}
