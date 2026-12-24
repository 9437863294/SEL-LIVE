"use client";

/**
 * The Inspections dashboard: what has become of the calls raised, how much of what is cleared has
 * passed, what needs somebody's attention, and the last six months.
 *
 * Figures and charts only: the sidebar opens the register, the approval stages and Settings. They
 * come from the read the inspection register makes, so the two agree.
 */

import { useCallback, useMemo, type ReactNode } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ClipboardCheck, Plus } from "lucide-react";
import { useProjectManagementInspectionContext } from "@/components/inspection/use-inspection-host-context";
import {
  loadResultApprovals,
  useInspectionWorkspace,
} from "@/components/inspection/use-inspection-workspace";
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
  buildCallRegister,
  readCallDashboard,
  type CallDashboard,
} from "@/lib/project-management-inspection-register";
import { isTerminalInspectionApprovalStatus } from "@/lib/project-management-inspection-workflow";
import { plural, readApprovalQueue, unitTotalText } from "@/lib/project-management-mc-register";
import { formatQuantity } from "@/lib/quantity-format";
import { INSPECTION_PERMISSION_RESOURCE } from "@/lib/supply-gates";

/** What has become of the calls raised on the project. */
function CallFigures({ reading }: { reading: CallDashboard }) {
  const { counts, dueToday, partlyInspected } = reading;
  return (
    <div className="space-y-2">
      <StripCaption
        title="Inspection calls"
        tip="Every inspection call on this project. Overdue calls are past the day the material was offered and still have no result; they are counted among those awaiting inspection too. A call whose result is in approval is counted under neither. Rework pending counts calls with rejected quantity that has not been offered again."
      />
      <DprStatStrip label="Inspection calls" columns={8}>
        <DprStat
          label="Calls"
          value={formatQuantity(counts.all)}
          detail={`for ${plural(reading.vendors, "vendor")}`}
          accent="#7c3aed"
        />
        <DprStat label="Drafts" value={formatQuantity(counts.Draft)} detail="Offer no quantity" accent="#64748b" />
        <DprStat
          label="Awaiting inspection"
          value={formatQuantity(counts.Called)}
          detail={
            dueToday
              ? `${formatQuantity(dueToday)} due today`
              : partlyInspected
                ? `${formatQuantity(partlyInspected)} partly inspected`
                : undefined
          }
          accent="#d97706"
        />
        <DprStat
          label="Overdue"
          value={formatQuantity(counts.overdue)}
          detail={counts.overdue ? "with no result" : "None overdue"}
          accent="#e11d48"
          valueClassName={counts.overdue ? "text-rose-700" : undefined}
        />
        <DprStat label="Inspected" value={formatQuantity(counts.Completed)} accent="#059669" />
        <DprStat label="Rework pending" value={formatQuantity(counts.rework)} accent="#f43f5e" />
        <DprStat
          label="Punch items open"
          value={formatQuantity(reading.openPunchItems)}
          detail={counts.punch ? `on ${plural(counts.punch, "call")}` : "None open"}
          accent="#f59e0b"
        />
        <DprStat label="Cancelled" value={formatQuantity(counts.Cancelled)} accent="#94a3b8" />
      </DprStatStrip>
    </div>
  );
}

/** How the inspections went, and how much of what is cleared has passed. */
function ResultFigures({ reading: { lines, units } }: { reading: CallDashboard }) {
  return (
    <>
      {lines.inspected ? (
        <div className="space-y-2">
          <StripCaption
            title="Results"
            tip="Lines with a result recorded. A line is part accepted when some of what was offered passed and the rest was rejected."
          />
          <DprStatStrip label="Results">
            <DprStat label="Lines inspected" value={formatQuantity(lines.inspected)} accent="#2563eb" />
            <DprStat
              label="Accepted in full"
              value={formatQuantity(lines.accepted)}
              detail={`${Math.floor((lines.accepted / lines.inspected) * 100)}% of those inspected`}
              accent="#059669"
            />
            <DprStat label="Part accepted" value={formatQuantity(lines.partly)} accent="#d97706" />
            <DprStat label="Rejected" value={formatQuantity(lines.rejected)} accent="#e11d48" />
          </DprStatStrip>
        </div>
      ) : null}
      <UnitBars
        title="Accepted, by unit"
        tip="The most that can be offered is what Manufacturing Clearance has approved; each bar shows how much of it has passed inspection. Rejected quantity is left to offer until it is offered again. Each unit is counted on its own."
        words={{ done: "Accepted", waiting: "Awaiting result", left: "Left to offer" }}
        units={units}
        empty="Nothing on this project is cleared for manufacture yet."
      />
    </>
  );
}

function RecentFigures({ reading: { thisMonth, months } }: { reading: CallDashboard }) {
  return (
    <>
      <div className="space-y-2">
        <StripCaption
          title="This month"
          tip="Raised counts the calls offering material this month; inspected counts the calls whose latest inspection fell this month. Drafts and cancelled calls are left out."
        />
        <DprStatStrip label="This month" columns={2}>
          <DprStat
            label="Calls raised"
            value={formatQuantity(thisMonth.raised)}
            detail={thisMonth.raised && thisMonth.offered.length ? `${unitTotalText(thisMonth.offered, 2)} offered` : undefined}
            accent="#7c3aed"
          />
          <DprStat
            label="Calls inspected"
            value={formatQuantity(thisMonth.inspected)}
            detail={
              !thisMonth.inspected
                ? undefined
                : thisMonth.accepted.length
                  ? `${unitTotalText(thisMonth.accepted, 2)} accepted`
                  : "None accepted"
            }
            accent="#059669"
          />
        </DprStatStrip>
      </div>
      <ModuleTrendCharts
        months={months}
        countTitle="Calls raised each month"
        countLabel="Raised"
        countEmpty="No call was raised in the last six months."
        valueTitle="Lines inspected each month"
        valueLabel="Lines inspected"
        valueEmpty="Nothing was inspected in the last six months."
        formatValue={wholeNumber}
      />
    </>
  );
}

/** What on the register needs somebody's attention. */
function callFindings(
  { counts, heldLines, latePunchItems }: CallDashboard,
  sentBack: number,
  registerHref: string,
): DprFinding[] {
  const findings: DprFinding[] = [];
  if (counts.overdue) {
    findings.push({
      key: "overdue",
      tone: "danger",
      title: `${plural(counts.overdue, "call")} overdue`,
      detail: "The day the material was offered has passed, and no result is recorded.",
      action: <FindingLink href={`${registerHref}&view=overdue`}>Open these</FindingLink>,
    });
  }
  if (sentBack) {
    findings.push({
      key: "sent-back",
      tone: "warning",
      title: `${plural(sentBack, "result")} sent back to be corrected`,
      detail: "Correct on the register sends it to the first stage again.",
      action: <FindingLink href={`${registerHref}&view=approval`}>Open these</FindingLink>,
    });
  }
  if (heldLines) {
    findings.push({
      key: "held",
      tone: "danger",
      title: `${plural(heldLines, "line")} with a Critical or Major punch item open`,
      detail: "Close it before the material goes on an MDCC.",
      action: <FindingLink href={`${registerHref}&view=punch`}>Open these</FindingLink>,
    });
  }
  if (latePunchItems) {
    findings.push({
      key: "late-punch",
      tone: "warning",
      title: `${plural(latePunchItems, "punch item")} not closed in time`,
      detail: "The day set for closing has passed.",
      action: <FindingLink href={`${registerHref}&view=punch`}>Open these</FindingLink>,
    });
  }
  if (counts.rework) {
    findings.push({
      key: "rework",
      tone: "warning",
      title: `${plural(counts.rework, "call")} with rejected quantity to offer again`,
      detail: "Once it is reworked or replaced, Offer again on the register raises a new call for it.",
      action: <FindingLink href={`${registerHref}&view=rework`}>Open these</FindingLink>,
    });
  }
  return findings;
}

export default function InspectionsDashboardPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementInspectionContext(mappingId);
  const { context, projectName } = project;
  const { globalProjectId } = context;
  const canView = can("View", INSPECTION_PERMISSION_RESOURCE);
  const canRequest = can("Request", INSPECTION_PERMISSION_RESOURCE);
  const isAllowed = !isAuthLoading && canView;
  const back = useBackNavigation(context.parentHref, { fallbackLabel: "Back to Supply" });

  const calls = useInspectionWorkspace(context, isAllowed);
  const readApprovals = useCallback(
    () => loadResultApprovals({ globalProjectId, mappingId }),
    [globalProjectId, mappingId],
  );
  const approvals = useProjectLoad(isAllowed ? globalProjectId : "", readApprovals);

  const workspace = calls.data;
  const approvalData = approvals.data;
  const reading = useMemo(
    () =>
      workspace &&
      readCallDashboard(
        buildCallRegister(workspace.calls, workspace.items, {
          approvals: approvalData && { requests: approvalData.requests, stageCount: approvalData.steps.length },
          ledgers: workspace.ledgers,
        }),
        [...workspace.ledgers.values()],
        todayIso(),
      ),
    [workspace, approvalData],
  );
  const queue = useMemo(
    () =>
      approvalData &&
      readApprovalQueue(
        approvalData.requests.filter((request) => !isTerminalInspectionApprovalStatus(request.status)),
        approvalData.steps,
        approvalData.loadedAt,
      ),
    [approvalData],
  );

  const header = (actions?: ReactNode) => (
    <PageHeader
      sticky
      title="Inspections"
      icon={ClipboardCheck}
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
    permission: "view inspection calls",
    project,
    purpose: "see its inspection calls",
    skeleton: <DashboardSkeleton />,
  });
  if (gate) return gate;

  const newCall = canRequest ? (
    <Button asChild>
      <Link href={context.inspectionHref("new")}>
        <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
        New call
      </Link>
    </Button>
  ) : undefined;
  const findings = [
    ...(reading ? callFindings(reading, queue?.sentBack ?? 0, context.inspectionHref("calls")) : []),
    ...approvalFindings(queue),
  ];

  return (
    <McPageShell>
      {header(newCall)}
      <DashboardLoadError
        reads={[
          { what: "the inspection calls", load: calls },
          { what: "the approval stages", load: approvals },
        ]}
      />
      {calls.isLoading ? (
        <DashboardSkeleton />
      ) : (
        <>
          {!reading ? null : reading.counts.all ? (
            <CallFigures reading={reading} />
          ) : (
            <PmStateCard
              icon={ClipboardCheck}
              title={reading.units.length ? "No inspection call raised yet" : "Nothing to inspect yet"}
              text={
                reading.units.length
                  ? "Once a vendor has cleared material ready, raise a call to offer it for inspection."
                  : "Order lines can be offered for inspection once their manufacturing clearance is approved."
              }
              action={reading.units.length ? newCall : undefined}
            />
          )}
          <ApprovalFigures
            load={approvals}
            queue={queue}
            tip={
              approvalData?.route === "stages"
                ? "Results waiting at each approval stage, as its page lists them. What they accept counts once the last stage has approved it."
                : "Results count as soon as they are recorded on the inspection register now. These went to the approval stages before that, and go on through them."
            }
          />
          {findings.length ? <DprFindingsList findings={findings} empty="" /> : null}
          {reading && (reading.counts.all || reading.units.length) ? <ResultFigures reading={reading} /> : null}
          {reading?.counts.all ? <RecentFigures reading={reading} /> : null}
        </>
      )}
    </McPageShell>
  );
}
