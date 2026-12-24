"use client";

/**
 * Indent dashboard: the Dashboard entry in the sub-module's own sidebar.
 *
 * Figures and charts only, by the user's rule for a module with a sidebar: New, Register, each
 * approval stage and Settings are all in the sidebar. A figure that counts a list opens that list.
 *
 * The indent register that used to live at this path is at `indent/register`.
 */

import { useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ListChecks, Plus } from "lucide-react";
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
import { IndentAccessDenied, IndentProjectNotFound } from "@/components/indent/indent-page-shell";
import { fetchIndents, loadIndentSteps } from "@/components/indent/load-indents";
import { useProjectManagementIndentContext } from "@/components/indent/use-indent-host-context";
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
import { PageHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { todayIso } from "@/lib/iso-date";
import { INDENT_MINE_VIEW, normalizeIndent } from "@/lib/project-management-indent-register";
import { summariseIndents, type IndentDashboard } from "@/lib/project-management-indent-rfq-dashboard";
import { INDENT_PERMISSION_RESOURCE } from "@/lib/project-management-indent-workflow";
import { formatJmcAmount } from "@/lib/project-management-jmc-dashboard";

async function loadDashboard(projectId: string) {
  const [stored, steps] = await Promise.all([fetchIndents(projectId), loadIndentSteps()]);
  return {
    indents: stored.map((entry) => normalizeIndent(entry.id, entry.data as unknown as Record<string, unknown>)),
    // The register prices these from the BOQ. Reading a whole BOQ for the dashboard is not worth it.
    unpriced: stored.filter(
      ({ data }) =>
        !Array.isArray(data.items) && typeof (data as { totalAmount?: unknown }).totalAmount !== "number",
    ).length,
    steps,
    today: todayIso(),
  };
}

export default function IndentHubPage() {
  const mappingId = useSearchParams()?.get("project") ?? "";
  return <IndentHub key={mappingId} mappingId={mappingId} />;
}

function IndentHub({ mappingId }: { mappingId: string }) {
  const { user } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, notFound, failed, retry, projectName } = useProjectManagementIndentContext(mappingId);
  const back = useBackNavigation(context.parentHref, { fallbackLabel: "Back to Supply" });

  const canView =
    can("View", INDENT_PERMISSION_RESOURCE) || can("View Module", INDENT_PERMISSION_RESOURCE);
  const canAdd = can("Add", INDENT_PERMISSION_RESOURCE);
  const projectId = context.globalProjectId;
  const userId = user?.id ?? "";

  const { data, error, isReloading, loadedAt, reload } = useProjectData(
    !isAuthLoading && canView ? projectId : "",
    () => loadDashboard(projectId),
  );
  const summary = useMemo(
    () =>
      data
        ? summariseIndents(data.indents, {
            userId,
            stageCount: data.steps.length,
            today: data.today,
            now: loadedAt,
          })
        : null,
    [data, userId, loadedAt],
  );

  if (!isAuthLoading && !canView) {
    return <IndentAccessDenied title="Indent" description="You do not have permission to view indents. Ask an administrator to give you access." />;
  }
  if (notFound && !failed) {
    return <IndentProjectNotFound description="Choose a project to see its indents." href="/project-management" />;
  }

  const registerHref = context.indentHref("register");
  const viewHref = (view: string) => `${registerHref}&view=${encodeURIComponent(view)}`;

  return (
    <PmShell>
      <PageHeader
        sticky
        title="Indent"
        icon={ListChecks}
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
            message={`The indent figures could not be ${data ? "refreshed" : "loaded"}. ${error || "Check the internet and try again."}`}
            onRetry={failed ? retry : reload}
            retrying={isReloading}
          />
        ) : null}

        {!data || !summary ? (
          failed || error ? null : <DashboardSkeleton />
        ) : !summary.total ? (
          <section className="rounded-2xl border border-border/60 bg-card shadow-sm">
            <PmEmptyState
              icon={ListChecks}
              title="No indents yet"
              description="Once somebody asks for material on this project, what is waiting, approved and overdue shows here."
              action={
                canAdd ? (
                  <Button size="sm" asChild>
                    <Link href={context.indentHref("new")}>
                      <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> New indent
                    </Link>
                  </Button>
                ) : undefined
              }
            />
          </section>
        ) : (
          <>
            <FigureSection
              title="Indents"
              tip={
                <>
                  Every indent on this project, by status. Values are at BOQ budget price.
                  {data.unpriced
                    ? ` ${plural(data.unpriced, "older single-item indent stores", "older single-item indents store")} no value and ${data.unpriced === 1 ? "is" : "are"} left out of them.`
                    : null}
                </>
              }
            >
              <DprStatStrip label="Indents" columns={6}>
                <StatLink
                  href={registerHref}
                  label="Indents"
                  value={countText(summary.total)}
                  detail={plural(summary.lineItems, "line item")}
                  accent="#475569"
                />
                <StatLink
                  href={viewHref("Draft")}
                  label="Drafts"
                  value={countText(summary.byStatus.Draft)}
                  detail={
                    summary.legacyDrafts ? `${countText(summary.legacyDrafts)} from before approvals` : "Not yet submitted"
                  }
                  accent="#94a3b8"
                />
                <StatLink
                  href={viewHref("Submitted")}
                  label="In approval"
                  value={countText(summary.byStatus.Submitted)}
                  detail={data.steps.length ? `Across ${plural(data.steps.length, "stage")}` : "No stages set"}
                  accent="#d97706"
                />
                <StatLink
                  href={viewHref("Approved")}
                  label="Approved"
                  value={countText(summary.byStatus.Approved)}
                  detail="Reserving BOQ quantity"
                  accent="#059669"
                />
                <DprStat
                  label="Rejected / cancelled"
                  value={countText(summary.byStatus.Rejected + summary.byStatus.Cancelled)}
                  detail={`${countText(summary.byStatus.Rejected)} rejected, ${countText(summary.byStatus.Cancelled)} cancelled`}
                  accent="#e11d48"
                />
                <DprStat
                  label="Approved value"
                  value={<ShortRupees value={summary.approvedValue} />}
                  detail={`${formatJmcAmount(summary.inApprovalValue)} in approval`}
                  accent="#7c3aed"
                />
              </DprStatStrip>
            </FigureSection>

            {data.steps.length ? (
              <FigureSection
                title="Waiting for approval"
                tip="Indents at each approval stage now, as that stage's page lists them. Past deadline counts the ones whose time at their stage has run out."
              >
                <StageStrip
                  label="Waiting for approval"
                  steps={data.steps}
                  load={summary.approval}
                  stageHref={(stepId) => context.indentHref(`stage/${encodeURIComponent(stepId)}`)}
                  mineHref={viewHref(INDENT_MINE_VIEW)}
                />
              </FigureSection>
            ) : (
              <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                No approval stage is set, so an indent is approved the moment it is submitted. Stages are set under
                Approval workflow.
              </p>
            )}

            <Findings summary={summary} viewHref={viewHref} />

            <FigureSection
              title="This month"
              tip="Raised goes by the indent date; approved by the day the last stage approved it."
            >
              <DprStatStrip label="Indents this month" columns={4}>
                <DprStat
                  label="Raised"
                  value={countText(summary.months[summary.months.length - 1]?.count ?? 0)}
                  accent="#2563eb"
                />
                <DprStat
                  label="Value raised"
                  value={<ShortRupees value={summary.months[summary.months.length - 1]?.value ?? 0} />}
                  detail="Without rejected and cancelled"
                  accent="#0891b2"
                />
                <DprStat label="Approved" value={countText(summary.approvedThisMonth)} accent="#059669" />
                <DprStat
                  label="Value approved"
                  value={<ShortRupees value={summary.approvedValueThisMonth} />}
                  accent="#7c3aed"
                />
              </DprStatStrip>
            </FigureSection>

            <ModuleTrendCharts
              months={summary.months}
              countTitle="Indents raised each month"
              countLabel="Indents"
              countEmpty="No indent was raised in the last six months."
              valueTitle="Value raised each month"
              valueLabel="Value"
              valueEmpty="Nothing raised in the last six months has a budget price."
              formatValue={formatJmcAmount}
            />
          </>
        )}
      </PmContent>
    </PmShell>
  );
}

/** What stands out, a line each. Nothing at all when nothing does. */
function Findings({ summary, viewHref }: { summary: IndentDashboard; viewHref: (view: string) => string }) {
  const { approval, neededSoon, neededPast, sentBack } = summary;
  const findings: DprFinding[] = [];
  if (approval.unassigned) {
    findings.push({
      key: "unassigned",
      tone: "danger",
      title: `${plural(approval.unassigned, "indent")} with nobody to approve ${approval.unassigned === 1 ? "it" : "them"}`,
      detail: "The stage had no approver. Ask an administrator.",
      action: <FindingLink href={viewHref("Submitted")}>Show</FindingLink>,
    });
  }
  if (approval.stranded) {
    findings.push({
      key: "stranded",
      tone: "danger",
      title: `${plural(approval.stranded, "indent")} at a stage that no longer exists`,
      detail: "Only the register lists them. Ask an administrator.",
      action: <FindingLink href={viewHref("Submitted")}>Show</FindingLink>,
    });
  }
  if (neededSoon) {
    findings.push({
      key: "needed",
      tone: neededPast ? "danger" : "warning",
      title: `${plural(neededSoon, "indent")} needed within 7 days, not approved yet`,
      detail: neededPast ? `${countText(neededPast)} already past the required date.` : "None is past its required date.",
    });
  }
  if (sentBack) {
    findings.push({
      key: "sent-back",
      tone: "warning",
      title: `${plural(sentBack, "draft")} sent back for correction`,
      detail: "Correct and submit again.",
      action: <FindingLink href={viewHref("Draft")}>Show</FindingLink>,
    });
  }
  return findings.length ? <DprFindingsList findings={findings} empty="" /> : null;
}
