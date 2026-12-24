"use client";

/**
 * The Manufacturing Clearance dashboard: what has become of the clearances raised, how much of the
 * purchase orders is cleared, what needs somebody's attention, and the last six months.
 *
 * Figures and charts only: the sidebar opens the register, the approval stages and Settings. They
 * come from the read the MC register makes, so the two agree.
 */

import { useCallback, useMemo, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Factory, Plus } from "lucide-react";
import {
  ApprovalFigures,
  DashboardLoadError,
  FindingLink,
  StripCaption,
  UnitBars,
  approvalFindings,
  wholeNumber,
} from "@/components/mc/dashboard-parts";
import { McPageShell } from "@/components/mc/mc-page-shell";
import { DashboardSkeleton, pageGate } from "@/components/mc/page-gate";
import { useProjectManagementMcContext } from "@/components/mc/use-mc-host-context";
import { loadMcApprovals, useMcWorkspace } from "@/components/mc/use-mc-workspace";
import { useProjectLoad } from "@/components/mc/use-project-load";
import {
  DprFindingsList,
  DprStat,
  DprStatStrip,
  type DprFinding,
} from "@/components/project-management/dpr/reports-parts";
import { ModuleTrendCharts } from "@/components/project-management/module-dashboard-charts";
import { PmStateCard } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { todayIso } from "@/lib/iso-date";
import {
  buildMcRegister,
  plural,
  readApprovalQueue,
  readMcDashboard,
  unitTotalText,
  type McDashboard,
} from "@/lib/project-management-mc-register";
import { isTerminalMcApprovalStatus } from "@/lib/project-management-mc-workflow";
import { formatQuantity } from "@/lib/quantity-format";
import { MC_PERMISSION_RESOURCE } from "@/lib/supply-gates";

function waitingDetail({ counts, longestWait }: McDashboard): string | undefined {
  if (!counts.Submitted) return "Nothing waiting";
  if (longestWait === null) return undefined;
  return longestWait === 0 ? "Raised today" : `The oldest for ${plural(longestWait, "day")}`;
}

/** What has become of the clearances raised on the project. */
function ClearanceFigures({ reading }: { reading: McDashboard }) {
  const { counts } = reading;
  return (
    <div className="space-y-2">
      <StripCaption
        title="Clearances"
        tip="Every clearance on this project. One awaiting its decision holds its quantity on the purchase order. A draft holds nothing yet, and a rejected or withdrawn one has given its quantity back."
      />
      <DprStatStrip label="Clearances" columns={6}>
        <DprStat
          label="Clearances"
          value={formatQuantity(counts.all)}
          detail={`for ${plural(reading.vendors, "vendor")}`}
          accent="#7c3aed"
        />
        <DprStat label="Drafts" value={formatQuantity(counts.Draft)} detail="Hold no quantity" accent="#64748b" />
        <DprStat
          label="Awaiting decision"
          value={formatQuantity(counts.Submitted)}
          detail={waitingDetail(reading)}
          accent="#d97706"
        />
        <DprStat label="Approved" value={formatQuantity(counts.Approved)} accent="#059669" />
        <DprStat label="Rejected" value={formatQuantity(counts.Rejected)} accent="#e11d48" />
        <DprStat label="Withdrawn" value={formatQuantity(counts.Cancelled)} accent="#94a3b8" />
      </DprStatStrip>
    </div>
  );
}

/** How much of what is ordered may be made. */
function OrderFigures({ reading: { lines, units } }: { reading: McDashboard }) {
  return (
    <>
      <div className="space-y-2">
        <StripCaption
          title="Purchase order lines"
          tip="Lines of the purchase orders issued on this project, leaving out any cancelled on the order. A line is fully cleared once approved clearances reach the quantity ordered."
        />
        <DprStatStrip label="Purchase order lines">
          <DprStat label="Lines ordered" value={formatQuantity(lines.total)} accent="#2563eb" />
          <DprStat
            label="Fully cleared"
            value={formatQuantity(lines.cleared)}
            detail={`${Math.floor((lines.cleared / lines.total) * 100)}% of the lines`}
            accent="#059669"
          />
          <DprStat label="Partly cleared" value={formatQuantity(lines.partly)} accent="#d97706" />
          <DprStat label="Not cleared" value={formatQuantity(lines.untouched)} accent="#64748b" />
        </DprStatStrip>
      </div>
      <UnitBars
        title="Cleared, by unit"
        tip="What is ordered on those lines, and how much of it is cleared for manufacture. Each unit is counted on its own."
        words={{ done: "Cleared", waiting: "Awaiting decision", left: "Left to clear" }}
        units={units}
        empty="Nothing is ordered yet."
      />
    </>
  );
}

function RecentFigures({ reading: { thisMonth, months } }: { reading: McDashboard }) {
  return (
    <>
      <div className="space-y-2">
        <StripCaption
          title="This month"
          tip="Raised counts the clearances dated this month, drafts left out. The others count the decisions taken this month, whenever the clearance was raised."
        />
        <DprStatStrip label="This month">
          <DprStat
            label="Raised"
            value={formatQuantity(thisMonth.raised)}
            detail={thisMonth.raised ? unitTotalText(thisMonth.raisedQty, 2) : undefined}
            accent="#7c3aed"
          />
          <DprStat
            label="Approved"
            value={formatQuantity(thisMonth.approved)}
            detail={thisMonth.approved ? unitTotalText(thisMonth.approvedQty, 2) : undefined}
            accent="#059669"
          />
          <DprStat label="Rejected" value={formatQuantity(thisMonth.rejected)} accent="#e11d48" />
          <DprStat label="Withdrawn" value={formatQuantity(thisMonth.withdrawn)} accent="#94a3b8" />
        </DprStatStrip>
      </div>
      <ModuleTrendCharts
        months={months}
        countTitle="Clearances raised each month"
        countLabel="Raised"
        countEmpty="No clearance was raised in the last six months."
        valueTitle="Order lines cleared each month"
        valueLabel="Lines cleared"
        valueEmpty="No order line was cleared in the last six months."
        formatValue={wholeNumber}
      />
    </>
  );
}

export default function ManufacturingClearanceDashboardPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementMcContext(mappingId);
  const { context, projectName } = project;
  const { globalProjectId } = context;
  const canView = can("View", MC_PERMISSION_RESOURCE);
  const canRaise = can("Add", MC_PERMISSION_RESOURCE);
  const isAllowed = !isAuthLoading && canView;
  const back = useBackNavigation(context.parentHref, { fallbackLabel: "Back to Supply" });

  const clearances = useMcWorkspace(context, isAllowed);
  const readApprovals = useCallback(
    () => loadMcApprovals({ globalProjectId, mappingId }),
    [globalProjectId, mappingId],
  );
  const approvals = useProjectLoad(isAllowed ? globalProjectId : "", readApprovals);

  const workspace = clearances.data;
  const reading = useMemo(
    () =>
      workspace &&
      readMcDashboard(
        buildMcRegister(workspace.headers, workspace.items),
        [...workspace.ledgers.values()],
        todayIso(),
      ),
    [workspace],
  );
  const approvalData = approvals.data;
  const queue = useMemo(
    () =>
      approvalData &&
      readApprovalQueue(
        approvalData.requests.filter(
          (request) =>
            !isTerminalMcApprovalStatus(request.status) &&
            // With every stage taken away the register decides a clearance document.
            (approvalData.steps.length > 0 || !request.mcId),
        ),
        approvalData.steps,
        approvalData.loadedAt,
      ),
    [approvalData],
  );

  const header = (actions?: ReactNode) => (
    <PageHeader
      sticky
      title="Manufacturing Clearance"
      icon={Factory}
      breadcrumbs={[{ label: projectName || "Project" }]}
      backHref={back.href}
      backLabel={back.label}
      onBackClick={back.onClick}
      actions={actions}
    />
  );

  const gate = pageGate({
    header: header(),
    isAuthLoading,
    allowed: canView,
    permission: "view manufacturing clearances",
    project,
    purpose: "see its clearances",
    skeleton: <DashboardSkeleton />,
  });
  if (gate) return gate;

  const newClearance = canRaise ? (
    <Button asChild>
      <Link href={context.mcHref("new")}>
        <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
        New clearance
      </Link>
    </Button>
  ) : undefined;

  const findings: DprFinding[] = [];
  if (reading?.overcleared) {
    findings.push({
      key: "overcleared",
      tone: "danger",
      title: `${plural(reading.overcleared, "order line")} cleared for more than is now ordered`,
      detail: "The order was reduced after the clearance was approved. Check the quantity with the vendor.",
    });
  }
  if (reading?.overdrafted) {
    findings.push({
      key: "overdrafted",
      tone: "warning",
      title: `${plural(reading.overdrafted, "order line")} with more on drafts than is left to clear`,
      detail: "Not every draft can be submitted as it stands.",
      action: <FindingLink href={`${context.mcHref("documents")}&view=Draft`}>Open the drafts</FindingLink>,
    });
  }
  if (queue?.sentBack) {
    findings.push({
      key: "sent-back",
      tone: "warning",
      title: `${plural(queue.sentBack, "clearance")} sent back to be corrected`,
      detail: "They hold no quantity until they are submitted again.",
      action: <FindingLink href={`${context.mcHref("documents")}&view=Draft`}>Open the drafts</FindingLink>,
    });
  }
  findings.push(...approvalFindings(queue));

  return (
    <McPageShell>
      {header(newClearance)}
      <DashboardLoadError
        reads={[
          { what: "the clearances", load: clearances },
          { what: "the approval stages", load: approvals },
        ]}
      />
      {clearances.isLoading ? (
        <DashboardSkeleton />
      ) : (
        <>
          {!reading ? null : reading.counts.all ? (
            <ClearanceFigures reading={reading} />
          ) : (
            <PmStateCard
              icon={Factory}
              title={reading.lines.total ? "No clearance raised yet" : "Nothing to clear yet"}
              text={
                reading.lines.total
                  ? "Choose the purchase order lines a vendor may start making, and submit them for a decision."
                  : "Purchase order lines can be cleared for manufacture once their order is issued."
              }
              action={reading.lines.total ? newClearance : undefined}
            />
          )}
          <ApprovalFigures
            load={approvals}
            queue={queue}
            tip={
              approvalData?.route === "stages"
                ? "Clearances waiting at each approval stage, as its page lists them. One raised while the MC register decided is still decided there, and is not counted here."
                : "Clearances are decided on the MC register now. These went to the approval stages before that, and go on through them."
            }
          />
          {findings.length ? <DprFindingsList findings={findings} empty="" /> : null}
          {reading?.lines.total ? <OrderFigures reading={reading} /> : null}
          {reading?.counts.all ? <RecentFigures reading={reading} /> : null}
        </>
      )}
    </McPageShell>
  );
}
