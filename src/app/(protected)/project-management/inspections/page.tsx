"use client";

/**
 * Inspections dashboard: the Dashboard entry in the sub-module's own sidebar.
 *
 * Figures only, by the user's rule for a module with a sidebar. New call, Inspection calls, each
 * approval stage and Settings are all in the sidebar, so the link cards this page used to carry are
 * gone (the Inspection Reports card too: uploaded reports live on Project Management's Documents
 * screen). Every figure is read from the project's own records:
 *  - calls and quantities from `loadInspectionWorkspace` (`inspectionCalls`, `inspectionCallItems`,
 *    and the cleared quantity per purchase order line from Manufacturing Clearance), the same read
 *    the Inspection calls register makes, so the two agree;
 *  - the per-stage counts from `inspectionResultApprovals`, as each stage page lists them.
 *
 * There is no per-BOQ-item gate register screen. Inspection calls are the working surface, and the
 * per-item gate records the downstream chain reads are derived from recorded call outcomes.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { ClipboardCheck } from "lucide-react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { WorkflowStep } from "@/lib/types";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { useProjectManagementInspectionContext } from "@/components/inspection/use-inspection-host-context";
import {
  InspectionAccessDenied,
  InspectionCardGridLoadingState,
  InspectionPageShell,
  InspectionProjectNotFound,
} from "@/components/inspection/inspection-page-shell";
import {
  DEFAULT_INSPECTION_RESULT_STEPS,
  INSPECTION_RESULT_APPROVAL_COLLECTION,
  INSPECTION_RESULT_WORKFLOW_DOC_ID,
  isTerminalInspectionApprovalStatus,
  type InspectionResultApproval,
} from "@/lib/project-management-inspection-workflow";
import {
  buildInspectionRegisterRows,
  type InspectionCallStatus,
} from "@/lib/project-management-inspection-quantity";
import {
  loadInspectionWorkspace,
  type InspectionWorkspace,
} from "@/lib/project-management-inspection-service";
import { formatQuantity } from "@/lib/quantity-format";
import { todayIso } from "@/lib/iso-date";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { PageHeader } from "@/components/shared/page-header";

/** Open approval requests: per stage index, in all, and how many were sent back for correction. */
type StageCounts = { byStep: Record<number, number>; open: number; needsCorrection: number };

const NO_STAGE_COUNTS: StageCounts = { byStep: {}, open: 0, needsCorrection: 0 };

/** Dot colours for the approval-stage figures, used in turn. */
const STAGE_ACCENTS = ["#2563eb", "#7c3aed", "#0d9488", "#d97706", "#db2777", "#0891b2", "#65a30d", "#ea580c"];

/** The strip width that fits `cells` figures with the fewest empty cells. */
const stripColumns = (cells: number): 2 | 3 | 4 | 6 | 8 =>
  cells <= 2 ? 2 : cells === 3 ? 3 : cells === 4 ? 4 : cells <= 6 ? 6 : 8;

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/** The small caption over a strip. The strip's own label is for screen readers only. */
function StripCaption({ title, tip }: { title: string; tip?: ReactNode }) {
  return (
    <h2 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
      {title}
      {tip ? <InfoTip label={`About ${title.toLowerCase()}`}>{tip}</InfoTip> : null}
    </h2>
  );
}

export default function InspectionsHubPage() {
  const { toast } = useToast();
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { context, isResolving, notFound } = useProjectManagementInspectionContext(mappingId);
  const { can, isLoading: authIsLoading } = useAuthorization();

  const [steps, setSteps] = useState<WorkflowStep[]>([]);
  const [stageCounts, setStageCounts] = useState<StageCounts>(NO_STAGE_COUNTS);
  const [workspace, setWorkspace] = useState<InspectionWorkspace | null>(null);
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
      const [workflowResult, approvalResult, workspaceResult] = await Promise.allSettled([
        getDoc(doc(db, "workflows", INSPECTION_RESULT_WORKFLOW_DOC_ID)),
        globalProjectId
          ? getDocs(collection(db, "projects", globalProjectId, INSPECTION_RESULT_APPROVAL_COLLECTION))
          : Promise.resolve(null),
        globalProjectId ? loadInspectionWorkspace(globalProjectId) : Promise.resolve(null),
      ]);
      if (cancelled) return;

      if (workflowResult.status === "fulfilled" && approvalResult.status === "fulfilled") {
        const workflowSnapshot = workflowResult.value;
        const rawSteps = workflowSnapshot.exists()
          ? ((workflowSnapshot.data()?.steps as WorkflowStep[] | undefined) ?? [])
          : DEFAULT_INSPECTION_RESULT_STEPS;
        setSteps(
          (Array.isArray(rawSteps) ? rawSteps : [])
            .filter((step) => step && step.name)
            .map((step, index) => ({ ...step, id: String(step.id || index + 1) })),
        );
        const counts: StageCounts = { byStep: {}, open: 0, needsCorrection: 0 };
        approvalResult.value?.docs.forEach((approvalDoc) => {
          const approval = approvalDoc.data() as InspectionResultApproval;
          if (isTerminalInspectionApprovalStatus(approval.status)) return;
          counts.open += 1;
          if (approval.status === "Needs Correction") counts.needsCorrection += 1;
          counts.byStep[approval.currentStepIndex] = (counts.byStep[approval.currentStepIndex] ?? 0) + 1;
        });
        setStageCounts(counts);
      } else {
        console.error(
          "Failed to load the inspection result workflow:",
          workflowResult.status === "rejected" ? workflowResult.reason : approvalResult.status === "rejected" ? approvalResult.reason : null,
        );
        setWorkflowError("The approval stages could not be loaded.");
      }

      if (workspaceResult.status === "fulfilled") {
        setWorkspace(workspaceResult.value);
      } else {
        console.error("Failed to load inspection calls:", workspaceResult.reason);
        setRegisterError("The inspection figures could not be loaded.");
      }

      if ([workflowResult, approvalResult, workspaceResult].some((result) => result.status === "rejected")) {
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
    const rows = buildInspectionRegisterRows(workspace?.calls ?? [], workspace?.items ?? []);
    const ledgers = workspace ? [...workspace.ledgers.values()] : [];
    const month = todayIso().slice(0, 7);
    const withStatus = (...statuses: InspectionCallStatus[]) => rows.filter((row) => statuses.includes(row.status));

    // Quantities count calls actually raised: a draft offers nothing yet, a cancelled call released it.
    const raised = rows.filter((row) => row.status !== "Draft" && row.status !== "Cancelled");
    const acceptedQty = sum(raised.map((row) => row.acceptedQty));
    const rejectedQty = sum(raised.map((row) => row.rejectedQty));
    const callsThisMonth = rows.filter((row) => row.status !== "Draft" && (row.callDate ?? "").startsWith(month));
    const inspectedThisMonth = raised.filter((row) => (row.inspectionDate ?? "").startsWith(month));

    return {
      calls: rows.length,
      vendors: new Set(rows.map((row) => row.vendorName).filter(Boolean)).size,
      drafts: withStatus("Draft").length,
      awaiting: withStatus("Called", "Partially Inspected").length,
      partlyInspected: withStatus("Partially Inspected").length,
      inspected: withStatus("Completed").length,
      cancelled: withStatus("Cancelled").length,
      // Rework is not a status: it is any call that rejected something, as the register's view has it.
      rework: rows.filter((row) => row.rejectedQty > 0).length,
      blockedLines: sum(rows.map((row) => row.blockingPunchCount)),
      raisedCalls: raised.length,
      offeredQty: sum(raised.map((row) => row.offeredQty)),
      acceptedQty,
      rejectedQty,
      acceptedPct:
        acceptedQty + rejectedQty > 0 ? Math.round((acceptedQty / (acceptedQty + rejectedQty)) * 100) : 0,
      offeredPendingQty: sum(ledgers.map((ledger) => ledger.offeredPendingQty)),
      clearedQty: sum(ledgers.map((ledger) => ledger.clearedQty)),
      availableQty: sum(ledgers.map((ledger) => ledger.availableQty)),
      callsThisMonth: callsThisMonth.length,
      offeredThisMonth: sum(callsThisMonth.map((row) => row.offeredQty)),
      inspectedThisMonth: inspectedThisMonth.length,
      acceptedThisMonth: sum(inspectedThisMonth.map((row) => row.acceptedQty)),
    };
  }, [workspace]);

  if (authIsLoading || isResolving || isWorkflowLoading) {
    return <InspectionCardGridLoadingState tiles={5} />;
  }

  if (!canViewModule) {
    return <InspectionAccessDenied description="You do not have permission to access inspections." />;
  }

  if (notFound) {
    return (
      <InspectionProjectNotFound
        description="Return to Project Management and choose a project before opening inspections."
        href="/project-management"
      />
    );
  }

  return (
    <InspectionPageShell>
      <PageHeader title="Inspections" icon={ClipboardCheck} backHref={context.parentHref} />

      {registerError ? (
        <p className="text-sm text-destructive">{registerError}</p>
      ) : (
        <div className="space-y-2">
          <StripCaption
            title="Inspection calls"
            tip="Every inspection call on this project. Awaiting inspection counts called and partly inspected calls. Rework pending counts calls that rejected some quantity; blocked by punch counts lines with an open Critical or Major punch item, which holds them back from MDCC."
          />
          <DprStatStrip label="Inspection calls" columns={6}>
            <DprStat
              label="Calls"
              value={figures.calls}
              detail={plural(figures.vendors, "vendor")}
              accent="#7c3aed"
            />
            <DprStat label="Drafts" value={figures.drafts} detail="Offer no quantity" accent="#64748b" />
            <DprStat
              label="Awaiting inspection"
              value={figures.awaiting}
              detail={figures.partlyInspected > 0 ? `${figures.partlyInspected} partly inspected` : undefined}
              accent="#d97706"
            />
            <DprStat
              label="Inspected"
              value={figures.inspected}
              detail={figures.cancelled > 0 ? `${figures.cancelled} cancelled` : undefined}
              accent="#059669"
            />
            <DprStat label="Rework pending" value={figures.rework} detail="Calls with quantity rejected" accent="#f43f5e" />
            <DprStat
              label="Blocked by punch"
              value={figures.blockedLines}
              detail="Lines held from MDCC"
              accent="#e11d48"
              valueClassName={figures.blockedLines > 0 ? "text-destructive" : undefined}
            />
          </DprStatStrip>
          {workspace && figures.calls === 0 ? (
            <p className="text-sm text-muted-foreground">No inspection call has been raised on this project yet.</p>
          ) : null}
        </div>
      )}

      {workflowError ? (
        <p className="text-sm text-destructive">{workflowError}</p>
      ) : steps.length ? (
        <div className="space-y-2">
          <StripCaption
            title="In approval by stage"
            tip="Passing inspection results still waiting for sign-off at each approval stage, as that stage's page lists them. A failed result is not routed for approval."
          />
          <DprStatStrip label="In approval by stage" columns={stripColumns(steps.length + 1)}>
            <DprStat
              label="All stages"
              value={stageCounts.open}
              detail={
                stageCounts.needsCorrection > 0
                  ? `${stageCounts.needsCorrection} sent back for correction`
                  : "Results still open"
              }
              accent="#475569"
            />
            {steps.map((step, index) => (
              <DprStat
                key={step.id}
                label={step.name}
                value={stageCounts.byStep[index] ?? 0}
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
              title="Quantities"
              tip="Offered, accepted and rejected add up the lines of every call raised; drafts and cancelled calls are left out. Rejected quantity goes back to the cleared balance for rework. Left to offer is quantity Manufacturing Clearance has approved that no call holds yet. Quantities add every line together, whatever its unit."
            />
            <DprStatStrip label="Quantities" columns={4}>
              <DprStat
                label="Offered"
                value={formatQuantity(figures.offeredQty)}
                detail={
                  figures.offeredPendingQty > 0
                    ? `${formatQuantity(figures.offeredPendingQty)} awaiting a result`
                    : `On ${plural(figures.raisedCalls, "call")}`
                }
                accent="#2563eb"
              />
              <DprStat
                label="Accepted"
                value={formatQuantity(figures.acceptedQty)}
                detail={`${figures.acceptedPct}% of quantity with a result`}
                accent="#059669"
              />
              <DprStat
                label="Rejected"
                value={formatQuantity(figures.rejectedQty)}
                detail="Back for rework"
                accent="#f43f5e"
              />
              <DprStat
                label="Left to offer"
                value={formatQuantity(figures.availableQty)}
                detail={`Of ${formatQuantity(figures.clearedQty)} cleared by MC`}
                accent="#0d9488"
              />
            </DprStatStrip>
          </div>

          <div className="space-y-2">
            <StripCaption
              title="This month"
              tip="Calls raised counts calls dated this month, drafts left out; inspected counts calls whose latest inspection fell this month."
            />
            <DprStatStrip label="This month" columns={2}>
              <DprStat
                label="Calls raised"
                value={figures.callsThisMonth}
                detail={`${formatQuantity(figures.offeredThisMonth)} offered`}
                accent="#7c3aed"
              />
              <DprStat
                label="Inspected"
                value={figures.inspectedThisMonth}
                detail={`${formatQuantity(figures.acceptedThisMonth)} accepted`}
                accent="#059669"
              />
            </DprStatStrip>
          </div>
        </>
      )}
    </InspectionPageShell>
  );
}
