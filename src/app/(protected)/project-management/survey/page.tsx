"use client";

/**
 * Survey dashboard: the Dashboard entry in the sub-module's own sidebar.
 *
 * Figures only, by the user's rule for a module with a sidebar. Record survey, Survey log, each
 * approval stage, Reports and Settings are all in the sidebar, so the link cards this page used to
 * carry are gone. Every figure is read from the project's `surveyEntries`, the register the Survey
 * log and each stage page list: statuses, the stage each open entry sits at, and the surveyed and
 * BOQ quantities each entry snapshotted.
 *
 * The BOQ deviation table that used to live at this path is now at `survey/record`.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { Compass } from "lucide-react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { WorkflowStep } from "@/lib/types";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { useProjectManagementSurveyContext } from "@/components/survey/use-survey-host-context";
import {
  SurveyAccessDenied,
  SurveyCardGridLoadingState,
  SurveyPageShell,
  SurveyProjectNotFound,
} from "@/components/survey/survey-page-shell";
import {
  DEFAULT_SURVEY_STEPS,
  SURVEY_ENTRY_COLLECTION,
  SURVEY_WORKFLOW_DOC_ID,
  isTerminalSurveyStatus,
  type SurveyEntry,
  type SurveyEntryStatus,
} from "@/lib/project-management-survey-workflow";
import { toNumber } from "@/lib/quantity-format";
import { todayIso } from "@/lib/iso-date";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { PageHeader } from "@/components/shared/page-header";

/** Dot colours for the approval-stage figures, used in turn. */
const STAGE_ACCENTS = ["#2563eb", "#7c3aed", "#0d9488", "#d97706", "#db2777", "#0891b2", "#65a30d", "#ea580c"];

/** The strip width that fits `cells` figures with the fewest empty cells. */
const stripColumns = (cells: number): 2 | 3 | 4 | 6 | 8 =>
  cells <= 2 ? 2 : cells === 3 ? 3 : cells === 4 ? 4 : cells <= 6 ? 6 : 8;

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

/** Rupees, whole, as the Survey reports print a BOQ value. */
const formatCurrency = (value: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);

/** A stored Firestore timestamp as a date, or null when there is none. */
const dateOf = (value: unknown): Date | null => {
  if (value instanceof Date) return value;
  if (value && typeof value === "object" && "toDate" in value) {
    try {
      return (value as { toDate: () => Date }).toDate();
    } catch {
      return null;
    }
  }
  return null;
};

/** "2026-12" for a stored timestamp, or "". */
const monthOf = (value: unknown): string => {
  const date = dateOf(value);
  return date ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}` : "";
};

/** The small caption over a strip. The strip's own label is for screen readers only. */
function StripCaption({ title, tip }: { title: string; tip?: ReactNode }) {
  return (
    <h2 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
      {title}
      {tip ? <InfoTip label={`About ${title.toLowerCase()}`}>{tip}</InfoTip> : null}
    </h2>
  );
}

export default function SurveyHubPage() {
  const { toast } = useToast();
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { context, isResolving, notFound } = useProjectManagementSurveyContext(mappingId);
  const { can, isLoading: authIsLoading } = useAuthorization();

  const [steps, setSteps] = useState<WorkflowStep[]>([]);
  const [entries, setEntries] = useState<SurveyEntry[] | null>(null);
  const [isWorkflowLoading, setIsWorkflowLoading] = useState(true);
  const [workflowError, setWorkflowError] = useState<string | null>(null);
  const [registerError, setRegisterError] = useState<string | null>(null);

  const safeCan = (action: string) => {
    if (authIsLoading) return false;
    try {
      return can(action, context.permissionResource);
    } catch {
      return false;
    }
  };

  const canViewModule = safeCan("View");

  const globalProjectId = context.globalProjectId;

  useEffect(() => {
    if (authIsLoading || isResolving) return;
    let cancelled = false;

    void (async () => {
      // Nothing to read for somebody who will only see the access-denied card.
      if (!canViewModule) {
        setIsWorkflowLoading(false);
        return;
      }
      setIsWorkflowLoading(true);
      setWorkflowError(null);
      setRegisterError(null);

      // Independent reads, so one failing still lets the other figures show.
      const [workflowResult, entryResult] = await Promise.allSettled([
        getDoc(doc(db, "workflows", SURVEY_WORKFLOW_DOC_ID)),
        globalProjectId
          ? getDocs(collection(db, "projects", globalProjectId, SURVEY_ENTRY_COLLECTION))
          : Promise.resolve(null),
      ]);
      if (cancelled) return;

      if (workflowResult.status === "fulfilled") {
        const workflowSnapshot = workflowResult.value;
        const rawSteps = workflowSnapshot.exists()
          ? ((workflowSnapshot.data()?.steps as WorkflowStep[] | undefined) ?? [])
          : DEFAULT_SURVEY_STEPS;
        setSteps(
          (Array.isArray(rawSteps) ? rawSteps : [])
            .filter((step) => step && step.name)
            .map((step, index) => ({ ...step, id: String(step.id || index + 1) })),
        );
      } else {
        console.error("Failed to load the survey workflow:", workflowResult.reason);
        setWorkflowError("The approval stages could not be loaded.");
      }

      if (entryResult.status === "fulfilled") {
        setEntries(
          (entryResult.value?.docs ?? []).map((entryDoc) => ({ id: entryDoc.id, ...entryDoc.data() }) as SurveyEntry),
        );
      } else {
        console.error("Failed to load the survey entries:", entryResult.reason);
        setRegisterError("The survey figures could not be loaded.");
      }

      if (workflowResult.status === "rejected" || entryResult.status === "rejected") {
        toast({
          title: "Could not load every figure",
          description: "Please try again later.",
          variant: "destructive",
        });
      }
      setIsWorkflowLoading(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [authIsLoading, isResolving, canViewModule, globalProjectId, toast]);

  const figures = useMemo(() => {
    const list = entries ?? [];
    const month = todayIso().slice(0, 7);
    const withStatus = (status: SurveyEntryStatus) => list.filter((entry) => entry.status === status).length;

    // Where open entries sit. An entry sent back for correction waits at the first stage.
    const byStep: Record<number, number> = {};
    let open = 0;
    for (const entry of list) {
      if (isTerminalSurveyStatus(entry.status)) continue;
      open += 1;
      byStep[entry.currentStepIndex] = (byStep[entry.currentStepIndex] ?? 0) + 1;
    }

    // Each BOQ item's latest approved survey: a re-survey approved later is the one on the BOQ now.
    const stamp = (entry: SurveyEntry) => (dateOf(entry.appliedAt) ?? dateOf(entry.createdAt))?.getTime() ?? 0;
    const latestApproved = new Map<string, SurveyEntry>();
    for (const entry of list) {
      if (entry.status !== "Approved" || !entry.boqItemId) continue;
      const current = latestApproved.get(entry.boqItemId);
      if (!current || stamp(entry) > stamp(current)) latestApproved.set(entry.boqItemId, entry);
    }
    let above = 0;
    let below = 0;
    let same = 0;
    let aboveValue = 0;
    let belowValue = 0;
    for (const entry of latestApproved.values()) {
      const difference = toNumber(entry.surveyedQty) - toNumber(entry.boqQty);
      // Quantities carry three decimals across the app; anything finer is the same quantity.
      if (Math.abs(difference) < 0.0005) same += 1;
      else if (difference > 0) {
        above += 1;
        aboveValue += difference * toNumber(entry.budgetPrice);
      } else {
        below += 1;
        belowValue += -difference * toNumber(entry.budgetPrice);
      }
    }

    const recordedThisMonth = list.filter((entry) => monthOf(entry.createdAt) === month);
    const surveyedItems = new Set(list.map((entry) => entry.boqItemId).filter(Boolean)).size;

    return {
      entries: list.length,
      surveyedItems,
      pending: withStatus("Pending"),
      inProgress: withStatus("In Progress"),
      needsCorrection: withStatus("Needs Correction"),
      approved: withStatus("Approved"),
      rejected: withStatus("Rejected"),
      byStep,
      open,
      approvedItems: latestApproved.size,
      approvedPct: surveyedItems > 0 ? Math.round((latestApproved.size / surveyedItems) * 100) : 0,
      above,
      below,
      same,
      aboveValue,
      belowValue,
      recordedThisMonth: recordedThisMonth.length,
      recordedItemsThisMonth: new Set(recordedThisMonth.map((entry) => entry.boqItemId).filter(Boolean)).size,
      approvedThisMonth: list.filter((entry) => entry.status === "Approved" && monthOf(entry.appliedAt) === month)
        .length,
    };
  }, [entries]);

  if (authIsLoading || isResolving || isWorkflowLoading) {
    return <SurveyCardGridLoadingState tiles={6} />;
  }

  if (!canViewModule) {
    return <SurveyAccessDenied description="You do not have permission to access the Survey module." />;
  }

  if (notFound) {
    return (
      <SurveyProjectNotFound
        description="Return to Project Management and choose a project before opening Survey."
        href="/project-management"
      />
    );
  }

  return (
    <SurveyPageShell>
      <PageHeader title="Survey" icon={Compass} backHref={context.parentHref} />

      {registerError ? (
        <p className="text-sm text-destructive">{registerError}</p>
      ) : (
        <div className="space-y-2">
          <StripCaption
            title="Survey entries"
            tip="Every survey entry on this project. Pending entries have not been acted on at the first stage yet; in progress ones have passed at least one stage. Needs correction is back with the surveyor."
          />
          <DprStatStrip label="Survey entries" columns={6}>
            <DprStat
              label="Entries"
              value={figures.entries}
              detail={plural(figures.surveyedItems, "BOQ item")}
              accent="#7c3aed"
            />
            <DprStat label="Pending" value={figures.pending} accent="#d97706" />
            <DprStat label="In progress" value={figures.inProgress} accent="#2563eb" />
            <DprStat label="Needs correction" value={figures.needsCorrection} accent="#f59e0b" />
            <DprStat label="Approved" value={figures.approved} accent="#059669" />
            <DprStat label="Rejected" value={figures.rejected} accent="#e11d48" />
          </DprStatStrip>
          {entries && figures.entries === 0 ? (
            <p className="text-sm text-muted-foreground">No survey has been recorded on this project yet.</p>
          ) : null}
        </div>
      )}

      {workflowError ? (
        <p className="text-sm text-destructive">{workflowError}</p>
      ) : registerError ? null : steps.length ? (
        <div className="space-y-2">
          <StripCaption
            title="In approval by stage"
            tip="Survey entries still open at each approval stage, as that stage's page lists them. An entry sent back for correction waits at the first stage."
          />
          <DprStatStrip label="In approval by stage" columns={stripColumns(steps.length + 1)}>
            <DprStat
              label="All stages"
              value={figures.open}
              detail={
                figures.needsCorrection > 0
                  ? `${figures.needsCorrection} sent back for correction`
                  : "Entries still open"
              }
              accent="#475569"
            />
            {steps.map((step, index) => (
              <DprStat
                key={step.id}
                label={step.name}
                value={figures.byStep[index] ?? 0}
                accent={STAGE_ACCENTS[index % STAGE_ACCENTS.length]}
              />
            ))}
          </DprStatStrip>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No approval stage is configured.</p>
      )}

      {registerError ? null : (
        <>
          <div className="space-y-2">
            <StripCaption
              title="Against the BOQ"
              tip="Each BOQ item's latest approved survey, compared with the BOQ quantity it was surveyed against. Values are the difference in quantity times the item's budget price."
            />
            <DprStatStrip label="Against the BOQ" columns={4}>
              <DprStat
                label="Items approved"
                value={figures.approvedItems}
                detail={`${figures.approvedPct}% of items surveyed`}
                accent="#059669"
              />
              <DprStat
                label="Above BOQ"
                value={figures.above}
                detail={figures.aboveValue > 0 ? `+${formatCurrency(figures.aboveValue)} at budget price` : undefined}
                accent="#2563eb"
              />
              <DprStat
                label="Below BOQ"
                value={figures.below}
                detail={figures.belowValue > 0 ? `−${formatCurrency(figures.belowValue)} at budget price` : undefined}
                accent="#f43f5e"
              />
              <DprStat label="Same as BOQ" value={figures.same} accent="#64748b" />
            </DprStatStrip>
          </div>

          <div className="space-y-2">
            <StripCaption
              title="This month"
              tip="Recorded counts entries created this month; approved counts entries whose surveyed quantity was written to the BOQ this month."
            />
            <DprStatStrip label="This month" columns={2}>
              <DprStat
                label="Recorded"
                value={figures.recordedThisMonth}
                detail={plural(figures.recordedItemsThisMonth, "BOQ item")}
                accent="#7c3aed"
              />
              <DprStat label="Approved" value={figures.approvedThisMonth} accent="#059669" />
            </DprStatStrip>
          </div>
        </>
      )}
    </SurveyPageShell>
  );
}
