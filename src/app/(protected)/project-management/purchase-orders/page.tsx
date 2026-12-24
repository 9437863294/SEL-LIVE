"use client";

/**
 * Purchase Orders dashboard — the sub-module's landing page, its sidebar's "Dashboard" entry.
 *
 * Figures and charts only (the user's rule for a module with a sidebar): the orders by status, what
 * waits at each approval stage, what needs following up, and this month. New, Register, each stage
 * and Settings are in the sidebar (`PmSubmoduleShell`), so this screen carries no link cards and no
 * record lists; a figure that counts a list opens that list.
 *
 * The PO register that used to live at this path is at `purchase-orders/register`.
 */

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { collection, doc, getDocFromServer, getDocsFromServer } from "firebase/firestore";
import { Plus, ShoppingCart } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { workflowStepsFrom } from "@/components/indent/approval-support";
import {
  DashboardSkeleton,
  FigureSection,
  FindingLink,
  ShortRupees,
  StageStrip,
  StatLink,
  countText,
  plural,
} from "@/components/indent/dashboard-parts";
import { useProjectData } from "@/components/indent/use-project-data";
import { PoScreen } from "@/components/po/po-screen";
import { useProjectManagementPoContext } from "@/components/po/use-po-host-context";
import {
  DprFindingsList,
  DprStat,
  DprStatStrip,
  type DprFinding,
} from "@/components/project-management/dpr/reports-parts";
import { ModuleTrendCharts } from "@/components/project-management/module-dashboard-charts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmContent, PmEmptyState, PmShell } from "@/components/project-management/pm-shell";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { db } from "@/lib/firebase";
import { todayIso } from "@/lib/iso-date";
import { formatJmcAmount } from "@/lib/project-management-jmc-dashboard";
import { summarisePurchaseOrders, type PoDashboard } from "@/lib/project-management-po-dashboard";
import { shortMoney } from "@/lib/project-management-po-register";
import {
  DEFAULT_PO_ISSUE_STEPS,
  PO_ISSUE_APPROVAL_COLLECTION,
  PO_ISSUE_WORKFLOW_DOC_ID,
  type PmPoContext,
  type PoIssueApproval,
} from "@/lib/project-management-po-workflow";
import { PO_COLLECTION, PO_PERMISSION_RESOURCE, type PurchaseOrder } from "@/lib/purchase-orders";
import type { WorkflowStep } from "@/lib/types";

/** From the server: offline, the browser's copy is empty and would read as "no orders yet". */
async function loadDashboard(globalProjectId: string) {
  const [workflow, orders, requests] = await Promise.all([
    getDocFromServer(doc(db, "workflows", PO_ISSUE_WORKFLOW_DOC_ID)),
    getDocsFromServer(collection(db, "projects", globalProjectId, PO_COLLECTION)),
    getDocsFromServer(collection(db, "projects", globalProjectId, PO_ISSUE_APPROVAL_COLLECTION)),
  ]);
  return {
    steps: workflowStepsFrom(workflow, DEFAULT_PO_ISSUE_STEPS),
    orders: orders.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as PurchaseOrder),
    requests: requests.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as PoIssueApproval),
    today: todayIso(),
  };
}

export default function PurchaseOrdersHubPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementPoContext(mappingId);
  const { context, projectName } = project;
  const back = useBackNavigation(mappingId ? context.parentHref : "/project-management", {
    fallbackLabel: mappingId ? "Back to Supply" : undefined,
  });

  const header = (
    <PageHeader
      sticky
      title="Purchase Orders"
      icon={ShoppingCart}
      breadcrumbs={
        projectName
          ? [{ label: projectName, href: `/project-management?project=${encodeURIComponent(mappingId)}` }]
          : undefined
      }
      backHref={back.href}
      backLabel={back.label}
      onBackClick={back.onClick}
    />
  );

  return (
    <PoScreen
      header={header}
      isAuthLoading={isAuthLoading}
      allowed={can("View", PO_PERMISSION_RESOURCE)}
      what="view purchase orders"
      project={project}
      skeleton={<DashboardSkeleton />}
    >
      <Dashboard key={mappingId} header={header} context={context} canAdd={can("Add", PO_PERMISSION_RESOURCE)} />
    </PoScreen>
  );
}

function Dashboard({ header, context, canAdd }: { header: ReactNode; context: PmPoContext; canAdd: boolean }) {
  const { user } = useAuth();
  const userId = user?.id ?? "";
  const { data, error, isReloading, loadedAt, reload } = useProjectData(context.globalProjectId, () =>
    loadDashboard(context.globalProjectId),
  );
  const summary = useMemo(
    () =>
      data
        ? summarisePurchaseOrders(data.orders, data.requests, {
            userId,
            stageCount: data.steps.length,
            today: data.today,
            now: loadedAt,
          })
        : null,
    [data, userId, loadedAt],
  );

  return (
    <PmShell>
      {header}

      <PmContent className="space-y-4">
        {error ? (
          <PmLoadError
            message={`The purchase order figures could not be ${data ? "read again, so these may be out of date" : "loaded"}. ${error}`}
            onRetry={reload}
            retrying={isReloading}
          />
        ) : null}

        {data && summary ? (
          summary.total ? (
            <Figures summary={summary} steps={data.steps} context={context} />
          ) : (
            <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
              <PmEmptyState
                icon={ShoppingCart}
                title="No purchase orders yet"
                description="Once an order is raised on this project, what is waiting, issued, received and overdue shows here."
                action={
                  canAdd ? (
                    <Button size="sm" asChild>
                      <Link href={context.poHref("new")}>
                        <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                        New purchase order
                      </Link>
                    </Button>
                  ) : undefined
                }
              />
            </section>
          )
        ) : error ? null : (
          <DashboardSkeleton />
        )}
      </PmContent>
    </PmShell>
  );
}

function Figures({
  summary,
  steps,
  context,
}: {
  summary: PoDashboard;
  steps: readonly WorkflowStep[];
  context: PmPoContext;
}) {
  const { byStatus, approval, months } = summary;
  const thisMonth = months[months.length - 1];
  const registerHref = context.poHref("register");
  /** The register showing what a figure counts; the names are the register's own filters. */
  const listHref = (filter: "status" | "due", value: string) => `${registerHref}&${filter}=${encodeURIComponent(value)}`;
  const stageHref = (stepId: string) => context.poHref(`stage/${encodeURIComponent(stepId)}`);
  const onlyStageForMe = summary.myStages.length === 1 ? steps[summary.myStages[0]] : undefined;

  return (
    <>
      <FigureSection
        title="Orders"
        tip="Every purchase order on this project, by status. Committed value is what issued and received orders come to; a draft commits nothing."
      >
        <DprStatStrip label="Orders by status" columns={6}>
          <StatLink
            href={registerHref}
            label="Purchase orders"
            value={countText(summary.total)}
            detail={plural(summary.vendors, "vendor")}
            accent="#475569"
          />
          <StatLink
            href={listHref("status", "Draft")}
            label="Drafts"
            value={countText(byStatus.Draft.count)}
            detail={`${countText(summary.draftsInApproval)} in issue approval`}
            accent="#94a3b8"
          />
          <StatLink
            href={listHref("status", "Issued")}
            label="Issued"
            value={countText(byStatus.Issued.count)}
            detail={
              summary.issuedOverdue ? `${countText(summary.issuedOverdue)} past the end date` : "None past the end date"
            }
            accent="#0284c7"
          />
          <StatLink
            href={listHref("status", "Received")}
            label="Received"
            value={countText(byStatus.Received.count)}
            detail={`${formatJmcAmount(byStatus.Received.value)} in value`}
            accent="#059669"
          />
          <StatLink
            href={listHref("status", "Cancelled")}
            label="Cancelled"
            value={countText(byStatus.Cancelled.count)}
            detail={`${formatJmcAmount(byStatus.Cancelled.value)} in value`}
            accent="#e11d48"
          />
          <DprStat
            label="Committed value"
            value={<ShortRupees value={summary.committedValue} />}
            detail={`${formatJmcAmount(byStatus.Draft.value)} more in drafts`}
            accent="#7c3aed"
          />
        </DprStatStrip>
      </FigureSection>

      {steps.length ? (
        <FigureSection
          title="Waiting for issue approval"
          tip="Orders at each approval stage now, as that stage's page lists them; one sent back for correction waits at the first stage. Past deadline counts the ones whose time at their stage has run out."
        >
          <StageStrip
            label="Waiting for issue approval"
            steps={steps}
            load={approval}
            stageHref={stageHref}
            mineHref={onlyStageForMe ? stageHref(onlyStageForMe.id) : undefined}
          />
        </FigureSection>
      ) : (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          No approval stage is set, so an order is issued as soon as somebody marks it as issued. Stages are set under
          Approval workflow.
        </p>
      )}

      <Findings summary={summary} steps={steps} listHref={listHref} stageHref={stageHref} />

      <FigureSection
        title="This month"
        tip="Raised goes by the PO date. Due to finish counts orders not yet received or cancelled whose planned end date is in this month."
      >
        <DprStatStrip label="Orders this month" columns={3}>
          <DprStat label="Raised" value={countText(thisMonth?.count ?? 0)} accent="#0284c7" />
          <DprStat
            label="Value raised"
            value={<ShortRupees value={thisMonth?.value ?? 0} />}
            detail="Without cancelled orders"
            accent="#0891b2"
          />
          <DprStat
            label="Due to finish"
            value={countText(summary.dueThisMonth)}
            detail="Not yet received"
            accent="#d97706"
          />
        </DprStatStrip>
      </FigureSection>

      <ModuleTrendCharts
        months={months}
        countTitle="Orders raised each month"
        countLabel="Orders"
        countEmpty="No order was raised in the last six months."
        valueTitle="Value raised each month"
        valueLabel="Value"
        valueEmpty="No order raised in the last six months has a value."
        formatValue={shortMoney}
      />
    </>
  );
}

/** What needs following up, a line each. Nothing at all when nothing does. */
function Findings({
  summary: { approval, sentBack, dead, deadStage, overdue, withoutEndDate },
  steps,
  listHref,
  stageHref,
}: {
  summary: PoDashboard;
  steps: readonly WorkflowStep[];
  listHref: (filter: "status" | "due", value: string) => string;
  stageHref: (stepId: string) => string;
}) {
  const findings: DprFinding[] = [];
  if (approval.unassigned) {
    findings.push({
      key: "unassigned",
      tone: "danger",
      title: `${plural(approval.unassigned, "order")} with nobody to approve ${approval.unassigned === 1 ? "it" : "them"}`,
      detail: "The stage had no approver. Ask an administrator.",
      action: <FindingLink href={listHref("status", "in-approval")}>Show</FindingLink>,
    });
  }
  // Without any stage left, everything still open is at one that is gone.
  if (approval.stranded) {
    findings.push({
      key: "stranded",
      tone: "danger",
      title: `${plural(approval.stranded, "order")} at a stage that no longer exists`,
      detail: `Nobody can act on ${approval.stranded === 1 ? "it" : "them"} until the stage is put back.`,
      action: <FindingLink href={listHref("status", "in-approval")}>Show</FindingLink>,
    });
  }
  if (overdue) {
    findings.push({
      key: "overdue",
      tone: "danger",
      title: `${plural(overdue, "order")} past the planned end date`,
      detail: "Not received, or not marked as received.",
      action: <FindingLink href={listHref("due", "overdue")}>Show</FindingLink>,
    });
  }
  if (sentBack) {
    findings.push({
      key: "sent-back",
      tone: "warning",
      title: `${plural(sentBack, "order")} sent back for correction`,
      detail: `Correct ${sentBack === 1 ? "it" : "them"}, then the first stage approves again.`,
      action: steps[0] ? <FindingLink href={stageHref(steps[0].id)}>Show</FindingLink> : undefined,
    });
  }
  if (dead) {
    const stage = steps[deadStage];
    findings.push({
      key: "dead",
      tone: "warning",
      title: `${plural(dead, "approval request")} left open`,
      detail:
        dead === 1
          ? "Its order is no longer a draft; reject it."
          : "Their orders are no longer drafts; reject them.",
      action: stage ? <FindingLink href={stageHref(stage.id)}>Show</FindingLink> : undefined,
    });
  }
  if (withoutEndDate) {
    findings.push({
      key: "undated",
      tone: "info",
      title: `${plural(withoutEndDate, "open order")} without a planned end date`,
      detail: "Nothing says when they are late.",
      action: <FindingLink href={listHref("due", "none")}>Show</FindingLink>,
    });
  }
  return findings.length ? <DprFindingsList findings={findings} empty="" /> : null;
}
