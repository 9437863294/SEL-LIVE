"use client";

/**
 * BOQ dashboard — the sub-module's landing page, its sidebar's "Dashboard" entry.
 *
 * Figures and charts only (the user's rule for a module with a sidebar): the BOQ at a glance, its
 * value and budget by scope, where the value sits, and the variation orders raised against it. The
 * pages themselves — Costing, Operational BOQ, Work breakdown, Variation orders, Import BOQ, Add
 * items — are in the sidebar, so this screen carries no link cards, no record lists and no buttons.
 *
 * The stage-card hub that used to be drawn here (`boq-hub.tsx`) is no longer used.
 *
 * Everything is read from the server: offline, the browser's own copy would come back as an empty
 * BOQ, and this page would say "0 lines" of a project that has thousands.
 */

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { ClipboardList } from "lucide-react";
import { collection, doc, getDocFromServer, getDocsFromServer, query, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { PageHeader } from "@/components/shared/page-header";
import { BoqScopeChart, BoqValueChart } from "@/components/project-management/boq/boq-dashboard-charts";
import { BoqEmpty } from "@/components/project-management/boq/boq-first-step";
import { BoqRefusal, readBoqProject, type BoqProject } from "@/components/project-management/boq/boq-project";
import { BoqTip } from "@/components/project-management/boq/boq-tip";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import {
  JmcAccessDenied,
  JmcCardGridLoadingState,
  JmcPageShell,
  JmcProjectNotFound,
} from "@/components/jmc/jmc-page-shell";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { formatINR, formatINRCompact } from "@/lib/bill-tracking/money";
import {
  BOQ_COLUMN_SETTINGS_COLLECTION,
  BOQ_COLUMN_SETTINGS_DOC,
  mergeBoqColumns,
} from "@/lib/project-management-boq-columns";
import { summariseBoq, type BoqLine, type BoqSummary } from "@/lib/project-management-boq-dashboard";
import { BOQ_SUB_ITEM_COLLECTION } from "@/lib/project-management-boq-subitems";
import {
  VARIATION_COLLECTION,
  VARIATION_PERMISSION_RESOURCE,
} from "@/lib/project-management-variations";

const MODULE_NAME = "Project Management";

/** Lines split into sub-items on Work breakdown. */
interface Breakdown {
  lines: number;
  subItems: number;
}

interface VariationSummary {
  pending: number;
  approved: number;
  rejected: number;
}

interface DashboardData {
  project: BoqProject;
  boq: BoqSummary;
  lines: BoqLine[];
  /** null when the sub-items could not be read. */
  breakdown: Breakdown | null;
  /** What Settings › BOQ calls each column; empty when that could not be read. */
  columnNames: Record<string, string>;
  /** null when the viewer may not see variation orders, or they could not be read. */
  variations: VariationSummary | null;
  variationsFailed: boolean;
}

/** A side read: its own figures say it could not be read, and the rest still draw. */
const orNull = async <T,>(what: string, reading: Promise<T>): Promise<T | null> => {
  try {
    return await reading;
  } catch (error) {
    console.warn(`BOQ dashboard: the ${what} could not be read.`, error);
    return null;
  }
};

async function fetchDashboard(mappingId: string, withVariations: boolean): Promise<DashboardData> {
  const project = await readBoqProject(mappingId);
  const [boqSnapshot, subItemSnapshot, variationSnapshot, columnSnapshot] = await Promise.all([
    getDocsFromServer(collection(db, "projects", project.globalProjectId, "boqItems")),
    orNull(
      "sub-items",
      getDocsFromServer(collection(db, "projects", project.globalProjectId, BOQ_SUB_ITEM_COLLECTION)),
    ),
    withVariations
      ? orNull(
          "variation orders",
          getDocsFromServer(query(collection(db, VARIATION_COLLECTION), where("projectMappingId", "==", mappingId))),
        )
      : null,
    orNull("column names", getDocFromServer(doc(db, BOQ_COLUMN_SETTINGS_COLLECTION, BOQ_COLUMN_SETTINGS_DOC))),
  ]);

  const { summary: boq, lines } = summariseBoq(
    boqSnapshot.docs.map((boqDoc) => ({ id: boqDoc.id, item: boqDoc.data() as Record<string, unknown> })),
  );

  let breakdown: Breakdown | null = null;
  if (subItemSnapshot) {
    // Only sub-items still hanging from a line on the BOQ count.
    const lineIds = new Set(lines.map((line) => line.id));
    const parents = subItemSnapshot.docs
      .map((subDoc) => String(subDoc.data().boqItemId ?? ""))
      .filter((boqItemId) => lineIds.has(boqItemId));
    breakdown = { lines: new Set(parents).size, subItems: parents.length };
  }
  const columnNames = Object.fromEntries(
    mergeBoqColumns(columnSnapshot?.data()?.columns).map((column) => [column.key, column.label]),
  );

  let variations: VariationSummary | null = null;
  if (variationSnapshot) {
    variations = { pending: 0, approved: 0, rejected: 0 };
    for (const variationDoc of variationSnapshot.docs) {
      const status = String(variationDoc.data().status ?? "");
      if (status === "Pending") variations.pending += 1;
      else if (status === "Approved") variations.approved += 1;
      else if (status === "Rejected") variations.rejected += 1;
    }
  }
  return {
    project,
    boq,
    lines,
    breakdown,
    columnNames,
    variations,
    variationsFailed: withVariations && variationSnapshot === null,
  };
}

/** A rupee figure, short in the strip and whole on hover. */
function Money({ value }: { value: number }) {
  return <span title={formatINR(value)}>{formatINRCompact(value)}</span>;
}

const count = (value: number) => value.toLocaleString("en-IN");

const plural = (value: number, word: string) => `${count(value)} ${word}${value === 1 ? "" : "s"}`;

function StripHeading({ children, info }: { children: string; info?: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 px-0.5">
      <h2 className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{children}</h2>
      {info ? <BoqTip label={`About ${children.toLowerCase()}`}>{info}</BoqTip> : null}
    </div>
  );
}

export default function BoqPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canViewBoq = can("View", `${MODULE_NAME}.BOQ`);
  const canViewVariations = can("View", VARIATION_PERMISSION_RESOURCE);
  const [loaded, setLoaded] = useState<DashboardData | null>(null);
  const [failure, setFailure] = useState<{ mappingId: string; message: string } | null>(null);
  const [isRetrying, setIsRetrying] = useState(false);
  /** Bumped to read again; the effect below does the reading. */
  const [attempts, setAttempts] = useState(0);

  useEffect(() => {
    if (isAuthLoading || !canViewBoq || !mappingId) return;
    // A slower answer for the project before this one must not replace this one's.
    let stale = false;
    fetchDashboard(mappingId, canViewVariations)
      .then((next) => {
        if (stale) return;
        setLoaded(next);
        setFailure(null);
      })
      .catch((error: unknown) => {
        if (!(error instanceof BoqRefusal)) console.error("Failed to load the BOQ dashboard:", error);
        if (stale) return;
        setFailure({
          mappingId,
          message:
            error instanceof BoqRefusal
              ? error.message
              : "The BOQ figures could not be read. Check your connection, then try again.",
        });
      })
      .finally(() => {
        if (!stale) setIsRetrying(false);
      });
    return () => {
      stale = true;
    };
  }, [attempts, canViewBoq, canViewVariations, isAuthLoading, mappingId]);

  const retry = useCallback(() => {
    setIsRetrying(true);
    setAttempts((count) => count + 1);
  }, []);

  const projectHref = `/project-management?project=${encodeURIComponent(mappingId)}`;
  const back = useBackNavigation(projectHref, { fallbackLabel: "Back to Project Management" });

  if (isAuthLoading) return <JmcCardGridLoadingState tiles={4} />;

  if (!canViewBoq) {
    return <JmcAccessDenied title="BOQ" description="You do not have permission to access Project Management BOQ." />;
  }

  if (!mappingId) {
    return (
      <JmcProjectNotFound
        description="Return to Project Management and select a mapped project before opening BOQ."
        href="/project-management"
      />
    );
  }

  const data = loaded?.project.mappingId === mappingId ? loaded : null;
  const error = failure?.mappingId === mappingId ? failure.message : null;
  if (!data && !error) return <JmcCardGridLoadingState tiles={4} />;

  const boq = data?.boq;
  const breakdown = data?.breakdown ?? null;
  const variations = data?.variations ?? null;
  const variationsFailed = data?.variationsFailed ?? false;

  return (
    <JmcPageShell>
      <PageHeader
        title="BOQ"
        icon={ClipboardList}
        breadcrumbs={[
          { label: "Project Management", href: projectHref },
          ...(data?.project.name ? [{ label: data.project.name }] : []),
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />

      {error ? (
        <PmLoadError
          message={data ? `${error} What you see was read before that.` : error}
          onRetry={retry}
          retrying={isRetrying}
        />
      ) : null}

      {data && boq ? (
        <div className="space-y-4">
          {boq.lines === 0 ? (
            <BoqEmpty mappingId={mappingId} then="Its figures will show here." />
          ) : (
            <>
              <section className="space-y-1.5">
                <StripHeading
                  info={
                    <>
                      Counts the BOQ lines on this project; section heading rows (no unit and no quantity)
                      are not counted. BOQ value is each line&apos;s Total Amount, or QTY × Unit Rate where no
                      total is stored. Budget value is each line&apos;s Total Budget Price, or Budget Price ×
                      QTY. Broken down counts the lines split into sub-items on Work breakdown.
                      {boq.unpriced > 0
                        ? ` ${plural(boq.unpriced, "line")} store${boq.unpriced === 1 ? "s" : ""} neither a Total Amount nor a QTY and Unit Rate, and ${boq.unpriced === 1 ? "is" : "are"} left out of the values.`
                        : null}
                    </>
                  }
                >
                  Items and value
                </StripHeading>
                <DprStatStrip label="BOQ at a glance" columns={4}>
                  <DprStat
                    label="BOQ items"
                    value={count(boq.lines)}
                    detail={
                      boq.sectionHeadings > 0
                        ? `Plus ${plural(boq.sectionHeadings, "section heading")}`
                        : "Excluding section headings"
                    }
                    accent="#475569"
                  />
                  <DprStat
                    label="BOQ value"
                    value={<Money value={boq.contractValue} />}
                    detail={boq.unpriced > 0 ? `${plural(boq.unpriced, "line")} unpriced` : "Contract value"}
                    accent="#059669"
                  />
                  <DprStat
                    label="Budget value"
                    value={<Money value={boq.budgetValue} />}
                    detail={`${count(boq.budgeted)} of ${plural(boq.lines, "line")} budgeted`}
                    accent="#0891b2"
                  />
                  <DprStat
                    label="Broken down"
                    value={breakdown ? count(breakdown.lines) : "—"}
                    detail={breakdown ? plural(breakdown.subItems, "sub-item") : "Sub-items could not be read"}
                    accent="#d97706"
                  />
                </DprStatStrip>
              </section>

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                <BoqScopeChart summary={boq} />
                <BoqValueChart key={mappingId} lines={data.lines} columnNames={data.columnNames} />
              </div>
            </>
          )}

          {variations || variationsFailed ? (
            <section className="space-y-1.5">
              <StripHeading info="Variation orders raised on this project, by their decision. An approved one lets its BOQ line be indented beyond the BOQ quantity, by the quantity it covers.">
                Variation orders
              </StripHeading>
              {variations ? (
                <DprStatStrip label="Variation orders" columns={3}>
                  <DprStat
                    label="Pending"
                    value={count(variations.pending)}
                    detail="Awaiting a decision"
                    accent="#d97706"
                    valueClassName={variations.pending > 0 ? "text-amber-700" : undefined}
                  />
                  <DprStat
                    label="Approved"
                    value={count(variations.approved)}
                    detail="Extra quantity allowed"
                    accent="#059669"
                  />
                  <DprStat label="Rejected" value={count(variations.rejected)} accent="#e11d48" />
                </DprStatStrip>
              ) : (
                <PmLoadError message="The variation orders could not be read." onRetry={retry} retrying={isRetrying} />
              )}
            </section>
          ) : null}
        </div>
      ) : null}
    </JmcPageShell>
  );
}
