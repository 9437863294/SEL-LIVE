"use client";

/**
 * BOQ dashboard — the sub-module's landing page, its sidebar's "Dashboard" entry.
 *
 * Figures only (the user's rule for a module with a sidebar): the BOQ at a glance, its lines by
 * scope, and the variation orders raised against it. The pages themselves — Costing, Operational
 * BOQ, Work breakdown, Variation orders, Import BOQ, Add items — are in the sidebar, so this screen
 * carries no link cards, no record lists and no buttons.
 *
 * The stage-card hub that used to be drawn here (`boq-hub.tsx`) is no longer used.
 */

import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { ClipboardList } from "lucide-react";
import { collection, doc, getDoc, getDocs, query, where } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page-header";
import { InfoTip } from "@/components/shared/info-tip";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import {
  JmcAccessDenied,
  JmcCardGridLoadingState,
  JmcPageShell,
  JmcProjectNotFound,
} from "@/components/jmc/jmc-page-shell";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { isBoqSectionHeader } from "@/lib/project-management-boq-columns";
import { BOQ_SUB_ITEM_COLLECTION, boqLineValues } from "@/lib/project-management-boq-subitems";
import {
  VARIATION_COLLECTION,
  VARIATION_PERMISSION_RESOURCE,
} from "@/lib/project-management-variations";

const MODULE_NAME = "Project Management";
const PROJECTS_COLLECTION = "projectManagementProjects";

type SelectedProject = {
  id: string;
  projectName: string;
  globalProjectId: string;
};

/** The lanes a BOQ line's `Scope 2` names, plus everything else (blank or another word). */
type ScopeLane = "supply" | "civil" | "erection" | "other";

interface BoqSummary {
  /** Orderable lines — section heading rows are not counted. */
  lines: number;
  sectionHeadings: number;
  contractValue: number;
  /** Lines storing neither a Total Amount nor a QTY and Unit Rate — left out of the values. */
  unpriced: number;
  budgetValue: number;
  /** Lines whose budget value is above zero. */
  budgeted: number;
  byScope: Record<ScopeLane, { lines: number; value: number }>;
  /** Lines split into sub-items on Work breakdown; null when the sub-items could not be read. */
  brokenDownLines: number | null;
  subItems: number | null;
}

interface VariationSummary {
  pending: number;
  approved: number;
  rejected: number;
}

type DashboardData = {
  boq: BoqSummary;
  /** null when the viewer may not see variation orders, or they could not be read. */
  variations: VariationSummary | null;
  variationsFailed: boolean;
};

const emptyScopes = (): BoqSummary["byScope"] => ({
  supply: { lines: 0, value: 0 },
  civil: { lines: 0, value: 0 },
  erection: { lines: 0, value: 0 },
  other: { lines: 0, value: 0 },
});

/** A spreadsheet number ("1,200"), or null when the cell is blank or not a number. */
const readNumber = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const text = value.replace(/[,\s]/g, "");
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * The lane in `Scope 2`, compared as the Costing grid compares it: imported sheets carry
 * invisible characters and stray casing that the screen never shows.
 */
const laneOf = (item: Record<string, unknown>): ScopeLane => {
  const key = String(item["Scope 2"] ?? "")
    .replace(/[​-‍⁠﻿­]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return key === "supply" || key === "civil" || key === "erection" ? key : "other";
};

/** Whether a line stores a contract value at all — the same test as the Costing grid's N/A. */
const hasContractValue = (item: Record<string, unknown>): boolean =>
  readNumber(item["Total Amount"] ?? item.totalAmount) !== null ||
  (readNumber(item.QTY ?? item.Quantity ?? item.quantity) !== null &&
    readNumber(item["Unit Rate"] ?? item.Rate ?? item.rate) !== null);

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);

const formatCompactCurrency = (value: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(value);

/** A rupee figure, short in the strip and whole on hover. */
function Money({ value }: { value: number }) {
  return <span title={formatCurrency(value)}>{formatCompactCurrency(value)}</span>;
}

const count = (value: number) => value.toLocaleString("en-IN");

const plural = (value: number, word: string) => `${count(value)} ${word}${value === 1 ? "" : "s"}`;

function StripHeading({ children, info }: { children: string; info?: ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 px-0.5">
      <h2 className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{children}</h2>
      {info ? <InfoTip label={`About ${children.toLowerCase()}`}>{info}</InfoTip> : null}
    </div>
  );
}

const SCOPE_FIGURES: Array<{ lane: ScopeLane; label: string; accent: string }> = [
  { lane: "supply", label: "Supply", accent: "#2563eb" },
  { lane: "civil", label: "Civil", accent: "#d97706" },
  { lane: "erection", label: "Erection", accent: "#7c3aed" },
  { lane: "other", label: "Other scope", accent: "#94a3b8" },
];

export default function BoqPage() {
  const { toast } = useToast();
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const canViewBoq = can("View", `${MODULE_NAME}.BOQ`);
  const canViewVariations = can("View", VARIATION_PERMISSION_RESOURCE);
  const [selectedProject, setSelectedProject] = useState<SelectedProject | null>(null);
  /** The `?project=` the selected project was last resolved for; loading until it matches. */
  const [resolvedMappingId, setResolvedMappingId] = useState<string | null>(null);
  const isLoadingProject = canViewBoq && Boolean(mappingId) && resolvedMappingId !== mappingId;
  const [data, setData] = useState<DashboardData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (isAuthLoading || !canViewBoq || !mappingId) return;
    let cancelled = false;

    const loadProject = async () => {
      let project: SelectedProject | null = null;
      try {
        const mappingSnapshot = await getDoc(doc(db, PROJECTS_COLLECTION, mappingId));
        if (mappingSnapshot.exists()) {
          const mapping = mappingSnapshot.data() as Omit<SelectedProject, "id">;
          project = {
            id: mappingSnapshot.id,
            projectName: mapping.projectName,
            globalProjectId: mapping.globalProjectId,
          };
        }
      } catch (error) {
        console.error("Failed to load the selected Project Management project:", error);
      }
      if (cancelled) return;
      setSelectedProject(project);
      setResolvedMappingId(mappingId);
    };

    void loadProject();
    return () => {
      cancelled = true;
    };
  }, [canViewBoq, isAuthLoading, mappingId]);

  useEffect(() => {
    if (!selectedProject) return;
    let cancelled = false;

    void (async () => {
      setData(null);
      setLoadError(null);
      const { id, globalProjectId } = selectedProject;
      if (!globalProjectId) {
        setLoadError("This project is not mapped to a project, so it has no BOQ to count.");
        return;
      }

      try {
        const [boqSnapshot, subItemSnapshot, variationSnapshot] = await Promise.all([
          getDocs(collection(db, "projects", globalProjectId, "boqItems")),
          // The two side reads fail on their own: a figure shows as unreadable, the rest still draw.
          getDocs(collection(db, "projects", globalProjectId, BOQ_SUB_ITEM_COLLECTION)).catch((error) => {
            console.warn("BOQ dashboard: the sub-items could not be read.", error);
            return null;
          }),
          canViewVariations
            ? getDocs(
                query(collection(db, VARIATION_COLLECTION), where("projectMappingId", "==", id)),
              ).catch((error) => {
                console.warn("BOQ dashboard: the variation orders could not be read.", error);
                return null;
              })
            : Promise.resolve(null),
        ]);
        if (cancelled) return;

        const boq: BoqSummary = {
          lines: 0,
          sectionHeadings: 0,
          contractValue: 0,
          unpriced: 0,
          budgetValue: 0,
          budgeted: 0,
          byScope: emptyScopes(),
          brokenDownLines: null,
          subItems: null,
        };
        const lineIds = new Set<string>();
        boqSnapshot.docs.forEach((boqDoc) => {
          const item = boqDoc.data() as Record<string, unknown>;
          // A heading groups the lines under it and is not itself a line; some sheets also put the
          // section's subtotal on it, which would count that money twice.
          if (isBoqSectionHeader(item as { Unit?: unknown; QTY?: unknown })) {
            boq.sectionHeadings += 1;
            return;
          }
          lineIds.add(boqDoc.id);
          boq.lines += 1;
          const { contract, budget } = boqLineValues(item);
          if (!hasContractValue(item)) boq.unpriced += 1;
          boq.contractValue += contract;
          boq.budgetValue += budget;
          if (budget > 0) boq.budgeted += 1;
          const lane = boq.byScope[laneOf(item)];
          lane.lines += 1;
          lane.value += contract;
        });

        if (subItemSnapshot) {
          // Only sub-items still hanging from a line on the BOQ count.
          const brokenDown = new Set<string>();
          let subItems = 0;
          subItemSnapshot.docs.forEach((subDoc) => {
            const boqItemId = String(subDoc.data().boqItemId ?? "");
            if (!lineIds.has(boqItemId)) return;
            brokenDown.add(boqItemId);
            subItems += 1;
          });
          boq.brokenDownLines = brokenDown.size;
          boq.subItems = subItems;
        }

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

        setData({
          boq,
          variations,
          variationsFailed: canViewVariations && variationSnapshot === null,
        });
      } catch (error) {
        console.error("Failed to load the BOQ dashboard:", error);
        if (cancelled) return;
        setLoadError("Failed to load the BOQ figures.");
        toast({
          title: "Could not load the BOQ",
          description: "Please try again later.",
          variant: "destructive",
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [canViewVariations, selectedProject, toast]);

  if (isAuthLoading || isLoadingProject || (selectedProject && !data && !loadError)) {
    return <JmcCardGridLoadingState tiles={4} />;
  }

  if (!canViewBoq) {
    return <JmcAccessDenied description="You do not have permission to access Project Management BOQ." />;
  }

  if (!selectedProject) {
    return (
      <JmcProjectNotFound
        description="Return to Project Management and select a mapped project before opening BOQ."
        href="/project-management"
      />
    );
  }

  const projectHref = `/project-management?project=${encodeURIComponent(selectedProject.id)}`;
  const boq = data?.boq;
  const variations = data?.variations ?? null;
  const variationsFailed = data?.variationsFailed ?? false;

  return (
    <JmcPageShell>
      <PageHeader
        title="BOQ"
        icon={ClipboardList}
        breadcrumbs={[
          { label: "Project Management", href: projectHref },
          { label: selectedProject.projectName },
        ]}
        backHref={projectHref}
        backLabel="Back to Project Management"
      />

      {loadError || !boq ? (
        <Card className="border-border/60">
          <CardHeader>
            <CardTitle>BOQ unavailable</CardTitle>
            <CardDescription>{loadError ?? "Failed to load the BOQ figures."}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="space-y-4">
          {boq.lines === 0 ? (
            <p className="text-sm text-muted-foreground">No BOQ items have been entered on this project yet.</p>
          ) : null}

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
              BOQ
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
                value={boq.brokenDownLines === null ? "—" : count(boq.brokenDownLines)}
                detail={boq.subItems === null ? "Sub-items could not be read" : plural(boq.subItems, "sub-item")}
                accent="#d97706"
              />
            </DprStatStrip>
          </section>

          <section className="space-y-1.5">
            <StripHeading info="BOQ lines by the lane in their Scope 2 column, with each lane's BOQ value. Other scope counts lines whose Scope 2 is blank or names something else.">
              By scope
            </StripHeading>
            <DprStatStrip label="BOQ lines by scope" columns={4}>
              {SCOPE_FIGURES.map(({ lane, label, accent }) => (
                <DprStat
                  key={lane}
                  label={label}
                  value={count(boq.byScope[lane].lines)}
                  detail={formatCompactCurrency(boq.byScope[lane].value)}
                  accent={accent}
                />
              ))}
            </DprStatStrip>
          </section>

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
                <p className="text-sm text-muted-foreground">The variation orders could not be read.</p>
              )}
            </section>
          ) : null}
        </div>
      )}
    </JmcPageShell>
  );
}
