"use client";

/**
 * Manufacturing Clearance dashboard: the Dashboard entry in the sub-module's own sidebar.
 *
 * Figures only, by the user's rule for a module with a sidebar. New MC, MC documents, each approval
 * stage and Settings are all in the sidebar, so the link cards this page used to carry are gone.
 * Every figure is read from the project's own records:
 *  - clearances and purchase-order-line quantities from `loadMcWorkspace` (`mcClearances`,
 *    `mcClearanceItems` and the lines of the issued purchase orders), the same read the MC documents
 *    register makes, so the two agree;
 *  - the per-stage counts from `mcClearanceApprovals`, as each stage page lists them.
 *
 * There is no per-BOQ-item gate register screen. MC documents are the working surface, and the
 * per-item gate records the downstream chain reads are derived from the approved clearance quantity.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { Factory } from "lucide-react";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { db } from "@/lib/firebase";
import type { WorkflowStep } from "@/lib/types";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { useProjectManagementMcContext } from "@/components/mc/use-mc-host-context";
import {
  McAccessDenied,
  McCardGridLoadingState,
  McPageShell,
  McProjectNotFound,
} from "@/components/mc/mc-page-shell";
import {
  DEFAULT_MC_CLEARANCE_STEPS,
  MC_CLEARANCE_APPROVAL_COLLECTION,
  MC_CLEARANCE_WORKFLOW_DOC_ID,
  isTerminalMcApprovalStatus,
  type McClearanceApproval,
} from "@/lib/project-management-mc-workflow";
import {
  buildMcRegisterRows,
  type McHeader,
  type McHeaderStatus,
} from "@/lib/project-management-mc-quantity";
import { loadMcWorkspace, type McWorkspace } from "@/lib/project-management-mc-service";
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

/** "2026-12" for a stored Firestore timestamp, or "" when there is none. */
const monthOf = (value: unknown): string => {
  let date: Date | null = null;
  if (value instanceof Date) date = value;
  else if (value && typeof value === "object" && "toDate" in value) {
    try {
      date = (value as { toDate: () => Date }).toDate();
    } catch {
      date = null;
    }
  }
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

export default function ManufacturingClearanceHubPage() {
  const { toast } = useToast();
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { context, isResolving, notFound } = useProjectManagementMcContext(mappingId);
  const { can, isLoading: authIsLoading } = useAuthorization();

  const [steps, setSteps] = useState<WorkflowStep[]>([]);
  const [stageCounts, setStageCounts] = useState<StageCounts>(NO_STAGE_COUNTS);
  const [workspace, setWorkspace] = useState<McWorkspace | null>(null);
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
        getDoc(doc(db, "workflows", MC_CLEARANCE_WORKFLOW_DOC_ID)),
        globalProjectId
          ? getDocs(collection(db, "projects", globalProjectId, MC_CLEARANCE_APPROVAL_COLLECTION))
          : Promise.resolve(null),
        globalProjectId ? loadMcWorkspace(globalProjectId) : Promise.resolve(null),
      ]);
      if (cancelled) return;

      if (workflowResult.status === "fulfilled" && approvalResult.status === "fulfilled") {
        const workflowSnapshot = workflowResult.value;
        const rawSteps = workflowSnapshot.exists()
          ? ((workflowSnapshot.data()?.steps as WorkflowStep[] | undefined) ?? [])
          : DEFAULT_MC_CLEARANCE_STEPS;
        setSteps(
          (Array.isArray(rawSteps) ? rawSteps : [])
            .filter((step) => step && step.name)
            .map((step, index) => ({ ...step, id: String(step.id || index + 1) })),
        );
        const counts: StageCounts = { byStep: {}, open: 0, needsCorrection: 0 };
        approvalResult.value?.docs.forEach((approvalDoc) => {
          const approval = approvalDoc.data() as McClearanceApproval;
          if (isTerminalMcApprovalStatus(approval.status)) return;
          counts.open += 1;
          if (approval.status === "Needs Correction") counts.needsCorrection += 1;
          counts.byStep[approval.currentStepIndex] = (counts.byStep[approval.currentStepIndex] ?? 0) + 1;
        });
        setStageCounts(counts);
      } else {
        console.error(
          "Failed to load the MC clearance workflow:",
          workflowResult.status === "rejected" ? workflowResult.reason : approvalResult.status === "rejected" ? approvalResult.reason : null,
        );
        setWorkflowError("The approval stages could not be loaded.");
      }

      if (workspaceResult.status === "fulfilled") {
        setWorkspace(workspaceResult.value);
      } else {
        console.error("Failed to load manufacturing clearances:", workspaceResult.reason);
        setRegisterError("The clearance figures could not be loaded.");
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
    const headers = workspace?.headers ?? [];
    const rows = buildMcRegisterRows(headers, workspace?.items ?? []);
    const ledgers = workspace ? [...workspace.ledgers.values()] : [];
    const month = todayIso().slice(0, 7);

    // `decidedAt` is written by every Approve, Reject and Withdraw, though `McHeader` does not list it.
    const decidedMonth = new Map(
      headers.map((header) => [header.id, monthOf((header as McHeader & { decidedAt?: unknown }).decidedAt)]),
    );
    const withStatus = (...statuses: McHeaderStatus[]) => rows.filter((row) => statuses.includes(row.status));
    const decidedThisMonth = (status: McHeaderStatus) =>
      rows.filter((row) => row.status === status && decidedMonth.get(row.mcId) === month);

    const effectiveQty = sum(ledgers.map((ledger) => ledger.effectiveQty));
    const approvedQty = sum(ledgers.map((ledger) => ledger.approvedQty));
    const raised = rows.filter((row) => row.status !== "Draft" && (row.mcDate ?? "").startsWith(month));
    const approvedNow = decidedThisMonth("Approved");

    return {
      clearances: rows.length,
      vendors: new Set(rows.map((row) => row.vendorName).filter(Boolean)).size,
      drafts: withStatus("Draft").length,
      awaiting: withStatus("Submitted", "Partially Approved").length,
      approved: withStatus("Approved").length,
      rejected: withStatus("Rejected").length,
      withdrawn: withStatus("Cancelled").length,
      lines: ledgers.length,
      fullyCleared: ledgers.filter((ledger) => ledger.fullyCleared).length,
      partlyCleared: ledgers.filter((ledger) => ledger.status === "Partially Cleared").length,
      effectiveQty,
      approvedQty,
      clearedPct: effectiveQty > 0 ? Math.round((approvedQty / effectiveQty) * 100) : 0,
      reservedQty: sum(ledgers.map((ledger) => ledger.reservedQty)),
      availableQty: sum(ledgers.map((ledger) => ledger.availableQty)),
      raisedThisMonth: raised.length,
      raisedQtyThisMonth: sum(raised.map((row) => row.currentMcQty)),
      approvedThisMonth: approvedNow.length,
      approvedQtyThisMonth: sum(approvedNow.map((row) => row.currentMcQty)),
      rejectedThisMonth: decidedThisMonth("Rejected").length,
      withdrawnThisMonth: decidedThisMonth("Cancelled").length,
    };
  }, [workspace]);

  if (authIsLoading || isResolving || isWorkflowLoading) {
    return <McCardGridLoadingState tiles={4} />;
  }

  if (!canViewModule) {
    return (
      <McAccessDenied description="You do not have permission to access manufacturing clearance." />
    );
  }

  if (notFound) {
    return (
      <McProjectNotFound
        description="Return to Project Management and choose a project before opening manufacturing clearance."
        href="/project-management"
      />
    );
  }

  return (
    <McPageShell>
      <PageHeader title="Manufacturing Clearance" icon={Factory} backHref={context.parentHref} />

      {registerError ? (
        <p className="text-sm text-destructive">{registerError}</p>
      ) : (
        <div className="space-y-2">
          <StripCaption
            title="Clearances"
            tip="Every clearance document on this project. Awaiting decision counts submitted and partly approved clearances; withdrawn ones were pulled back by whoever raised them."
          />
          <DprStatStrip label="Clearances" columns={6}>
            <DprStat
              label="Clearances"
              value={figures.clearances}
              detail={plural(figures.vendors, "vendor")}
              accent="#7c3aed"
            />
            <DprStat label="Drafts" value={figures.drafts} detail="Hold no quantity" accent="#64748b" />
            <DprStat
              label="Awaiting decision"
              value={figures.awaiting}
              detail={
                figures.reservedQty > 0 ? `${formatQuantity(figures.reservedQty)} quantity held` : "Nothing waiting"
              }
              accent="#d97706"
            />
            <DprStat label="Approved" value={figures.approved} accent="#059669" />
            <DprStat label="Rejected" value={figures.rejected} accent="#e11d48" />
            <DprStat label="Withdrawn" value={figures.withdrawn} accent="#94a3b8" />
          </DprStatStrip>
          {workspace && figures.clearances === 0 ? (
            <p className="text-sm text-muted-foreground">
              No manufacturing clearance has been raised on this project yet.
            </p>
          ) : null}
        </div>
      )}

      {workflowError ? (
        <p className="text-sm text-destructive">{workflowError}</p>
      ) : steps.length ? (
        <div className="space-y-2">
          <StripCaption
            title="In approval by stage"
            tip="Clearance requests still open at each approval stage, as that stage's page lists them."
          />
          <DprStatStrip label="In approval by stage" columns={stripColumns(steps.length + 1)}>
            <DprStat
              label="All stages"
              value={stageCounts.open}
              detail={
                stageCounts.needsCorrection > 0
                  ? `${stageCounts.needsCorrection} sent back for correction`
                  : "Requests still open"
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
              title="Purchase order lines"
              tip="Lines of the project's issued and received purchase orders. Ordered is net of any quantity cancelled on the order. Quantities add every line together, whatever its unit."
            />
            <DprStatStrip label="Purchase order lines" columns={4}>
              <DprStat label="PO lines" value={figures.lines} detail="On issued purchase orders" accent="#2563eb" />
              <DprStat
                label="Fully cleared"
                value={figures.fullyCleared}
                detail={`${plural(figures.partlyCleared, "line")} partly cleared`}
                accent="#059669"
              />
              <DprStat
                label="Quantity cleared"
                value={formatQuantity(figures.approvedQty)}
                detail={`${figures.clearedPct}% of ${formatQuantity(figures.effectiveQty)} ordered`}
                accent="#0d9488"
              />
              <DprStat
                label="Left to clear"
                value={formatQuantity(figures.availableQty)}
                detail="Not on a submitted clearance"
                accent="#f59e0b"
              />
            </DprStatStrip>
          </div>

          <div className="space-y-2">
            <StripCaption
              title="This month"
              tip="Raised counts clearances dated this month, drafts left out; approved and rejected count decisions taken this month."
            />
            <DprStatStrip label="This month" columns={3}>
              <DprStat
                label="Raised"
                value={figures.raisedThisMonth}
                detail={`${formatQuantity(figures.raisedQtyThisMonth)} quantity`}
                accent="#7c3aed"
              />
              <DprStat
                label="Approved"
                value={figures.approvedThisMonth}
                detail={`${formatQuantity(figures.approvedQtyThisMonth)} quantity`}
                accent="#059669"
              />
              <DprStat
                label="Rejected"
                value={figures.rejectedThisMonth}
                detail={figures.withdrawnThisMonth > 0 ? `${figures.withdrawnThisMonth} withdrawn` : undefined}
                accent="#e11d48"
              />
            </DprStatStrip>
          </div>
        </>
      )}
    </McPageShell>
  );
}
