"use client";

/**
 * RFQ dashboard: the Dashboard entry in the sub-module's own sidebar.
 *
 * Figures and charts only, by the user's rule for a module with a sidebar: New, Register, each
 * award approval stage and Settings are all in the sidebar. A figure that counts a list opens it.
 *
 * The RFQ register that used to live at this path is at `rfq/register`.
 */

import { useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FileSearch, Plus } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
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
import {
  DprFindingsList,
  DprStat,
  DprStatStrip,
  type DprFinding,
} from "@/components/project-management/dpr/reports-parts";
import { ModuleTrendCharts } from "@/components/project-management/module-dashboard-charts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmContent, PmEmptyState, PmShell } from "@/components/project-management/pm-shell";
import { loadAwardSteps, loadAwards, loadRfqs } from "@/components/rfq/load-rfqs";
import { RfqAccessDenied, RfqProjectNotFound } from "@/components/rfq/rfq-page-shell";
import { useProjectManagementRfqContext } from "@/components/rfq/use-rfq-host-context";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { todayIso } from "@/lib/iso-date";
import { summariseRfqs, type RfqDashboard } from "@/lib/project-management-indent-rfq-dashboard";
import { formatJmcAmount } from "@/lib/project-management-jmc-dashboard";
import { RFQ_OVERDUE_VIEW } from "@/lib/project-management-rfq-register";
import { RFQ_PERMISSION_RESOURCE, type PmRfqContext } from "@/lib/project-management-rfq-workflow";

async function loadDashboard(projectId: string) {
  const [rfqs, awards, steps] = await Promise.all([loadRfqs(projectId), loadAwards(projectId), loadAwardSteps()]);
  return { rfqs, awards, steps, today: todayIso() };
}

export default function RfqHubPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  return <RfqHub key={mappingId} mappingId={mappingId} />;
}

function RfqHub({ mappingId }: { mappingId: string }) {
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, notFound, failed, retry, projectName } = useProjectManagementRfqContext(mappingId);
  const back = useBackNavigation(context.parentHref, { fallbackLabel: "Back to Supply" });

  const canView = can("View", RFQ_PERMISSION_RESOURCE);
  const canAdd = can("Add", RFQ_PERMISSION_RESOURCE);
  const projectId = context.globalProjectId;
  const userId = user?.id ?? "";

  const { data, error, isReloading, loadedAt, reload } = useProjectData(
    !isAuthLoading && canView ? projectId : "",
    () => loadDashboard(projectId),
  );
  const summary = useMemo(
    () =>
      data
        ? summariseRfqs(data.rfqs, data.awards, {
            userId,
            stageCount: data.steps.length,
            today: data.today,
            now: loadedAt,
          })
        : null,
    [data, userId, loadedAt],
  );

  if (!isAuthLoading && !canView) {
    return <RfqAccessDenied title="RFQ" description="You do not have permission to view RFQs. Ask an administrator to give you access." />;
  }
  if (notFound && !failed) {
    return <RfqProjectNotFound description="Choose a project to see its RFQs." href="/project-management" />;
  }

  return (
    <PmShell>
      <PageHeader
        sticky
        title="RFQ"
        icon={FileSearch}
        breadcrumbs={[
          { label: projectName || "Project", href: `/project-management?project=${encodeURIComponent(mappingId)}` },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />

      <PmContent className="space-y-4">
        {failed || error ? (
          <PmLoadError
            message={`The RFQ figures could not be ${data ? "refreshed" : "loaded"}. ${error || "Check the internet and try again."}`}
            onRetry={failed ? retry : reload}
            retrying={isReloading}
          />
        ) : null}

        {!data || !summary ? (
          failed || error ? null : <DashboardSkeleton />
        ) : !summary.total ? (
          <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
            <PmEmptyState
              icon={FileSearch}
              title="No RFQs yet"
              description="Once vendors are asked for a price on this project, the quotes due and the awards made show here."
              action={
                canAdd ? (
                  <Button size="sm" asChild>
                    <Link href={context.rfqHref("new")}>
                      <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> New RFQ
                    </Link>
                  </Button>
                ) : undefined
              }
            />
          </section>
        ) : (
          <Figures summary={summary} steps={data.steps} context={context} />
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
  summary: RfqDashboard;
  steps: Awaited<ReturnType<typeof loadAwardSteps>>;
  context: PmRfqContext;
}) {
  const registerHref = context.rfqHref("register");
  const viewHref = (view: string) => `${registerHref}&view=${encodeURIComponent(view)}`;
  const { byStatus } = summary;

  return (
    <>
      <FigureSection
        title="RFQs"
        tip="Every RFQ on this project, by status. Awarded value adds up what each awarded item was awarded at, before tax and freight."
      >
        <DprStatStrip label="RFQs" columns={6}>
          <StatLink
            href={registerHref}
            label="RFQs"
            value={countText(summary.total)}
            detail={`${plural(summary.invitations, "enquiry", "enquiries")} to vendors`}
            accent="#475569"
          />
          <StatLink
            href={viewHref("Draft")}
            label="Drafts"
            value={countText(byStatus.Draft)}
            detail="Not yet sent"
            accent="#94a3b8"
          />
          <StatLink
            href={viewHref("Sent")}
            label="With vendors"
            value={countText(byStatus.Sent)}
            detail={summary.quotesOverdue ? `${countText(summary.quotesOverdue)} past the date` : "None past the date"}
            accent="#2563eb"
          />
          <StatLink
            href={viewHref("Awarded")}
            label="Awarded"
            value={countText(byStatus.Awarded)}
            detail={byStatus["Partially Awarded"] ? `and ${countText(byStatus["Partially Awarded"])} in part` : "None in part"}
            accent="#059669"
          />
          <DprStat
            label="Closed / cancelled"
            value={countText(byStatus.Closed + byStatus.Cancelled)}
            detail={`${countText(byStatus.Closed)} closed, ${countText(byStatus.Cancelled)} cancelled`}
            accent="#e11d48"
          />
          <DprStat
            label="Awarded value"
            value={<ShortRupees value={summary.awardedValue} />}
            detail={`On ${plural(summary.awardedItems, "item")}`}
            accent="#7c3aed"
          />
        </DprStatStrip>
      </FigureSection>

      {steps.length ? (
        <FigureSection
          title="Awards waiting for approval"
          tip="Award requests at each approval stage now, as that stage's page lists them. Past deadline counts the ones whose time at their stage has run out. A request sent back for correction waits for nobody: the buyer sends a new one."
        >
          <StageStrip
            label="Awards waiting for approval"
            steps={steps}
            load={summary.approval}
            stageHref={(stepId) => context.rfqHref(`stage/${encodeURIComponent(stepId)}`)}
          />
        </FigureSection>
      ) : (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          No approval stage is set, so an award makes its purchase order the moment it is confirmed. Stages are set
          under Approval workflow.
        </p>
      )}

      <Findings summary={summary} context={context} overdueHref={viewHref(RFQ_OVERDUE_VIEW)} />

      <FigureSection
        title="Award requests"
        tip="An award is a request until the last stage approves it; its draft purchase order is made then."
      >
        <DprStatStrip label="Award requests" columns={4}>
          <DprStat
            label="Value in approval"
            value={<ShortRupees value={summary.inApprovalValue} />}
            detail={plural(summary.requestsInApproval, "request")}
            accent="#d97706"
          />
          <DprStat
            label="Sent back"
            value={countText(summary.requestsSentBack)}
            detail="For the buyer to correct"
            accent="#ea580c"
          />
          <DprStat
            label="Approved"
            value={countText(summary.requestsApproved)}
            detail={`${formatJmcAmount(summary.approvedValue)} approved`}
            accent="#059669"
          />
          <DprStat label="Rejected" value={countText(summary.requestsRejected)} accent="#e11d48" />
        </DprStatStrip>
      </FigureSection>

      <ModuleTrendCharts
        months={summary.months}
        countTitle="RFQs raised each month"
        countLabel="RFQs"
        countEmpty="No RFQ was raised in the last six months."
        valueTitle="Awarded value, by the month the RFQ was raised"
        valueLabel="Awarded"
        valueEmpty="Nothing raised in the last six months has been awarded yet."
        formatValue={formatJmcAmount}
      />
    </>
  );
}

/** What stands out, a line each. Nothing at all when nothing does. */
function Findings({
  summary,
  context,
  overdueHref,
}: {
  summary: RfqDashboard;
  context: PmRfqContext;
  overdueHref: string;
}) {
  const { approval, withoutOrder, quotesOverdue } = summary;
  const findings: DprFinding[] = withoutOrder.map((award) => ({
    key: award.id,
    tone: "danger",
    title: `${award.rfqNumber || "An RFQ"}: approved award without a purchase order`,
    detail: `To ${award.vendorName}, ${formatJmcAmount(award.totalAmount)}.`,
    action: <FindingLink href={context.rfqHref(award.rfqId)}>Open RFQ</FindingLink>,
  }));
  if (approval.unassigned) {
    findings.push({
      key: "unassigned",
      tone: "danger",
      title: `${plural(approval.unassigned, "award request")} with nobody to approve ${approval.unassigned === 1 ? "it" : "them"}`,
      detail: "The stage had no approver. Ask an administrator.",
    });
  }
  if (approval.stranded) {
    findings.push({
      key: "stranded",
      tone: "danger",
      title: `${plural(approval.stranded, "award request")} at a stage that no longer exists`,
      detail: "Only the RFQ itself shows them. Ask an administrator.",
    });
  }
  if (quotesOverdue) {
    findings.push({
      key: "overdue",
      tone: "warning",
      title: `${plural(quotesOverdue, "RFQ")} past the date quotes were due`,
      detail: "Remind the vendors, or award on the quotes in.",
      action: <FindingLink href={overdueHref}>Show</FindingLink>,
    });
  }
  return findings.length ? <DprFindingsList findings={findings} empty="" /> : null;
}
