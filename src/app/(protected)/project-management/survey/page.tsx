"use client";

/**
 * Survey dashboard: the Dashboard entry in the sub-module's own sidebar.
 *
 * Figures and charts only, by the user's rule for a module with a sidebar: Record survey, the
 * register, each approval stage, Reports and Settings are all in the sidebar. Every figure is read
 * from the project's survey register, the one those pages list.
 */

import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { Compass } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { FindingLink, StripCaption } from "@/components/mc/dashboard-parts";
import {
  DprFindingsList,
  DprStat,
  DprStatStrip,
  type DprFinding,
} from "@/components/project-management/dpr/reports-parts";
import { ModuleTrendCharts } from "@/components/project-management/module-dashboard-charts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PageHeader } from "@/components/shared/page-header";
import {
  SurveyAccessDenied,
  SurveyCardGridLoadingState,
  SurveyPageShell,
  SurveyProjectNotFound,
} from "@/components/survey/survey-page-shell";
import { useProjectManagementSurveyContext } from "@/components/survey/use-survey-host-context";
import { useSurveyRegister } from "@/components/survey/use-survey-register";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { shortJmcAmount } from "@/lib/project-management-jmc-dashboard";
import { readSurveyDashboard } from "@/lib/project-management-survey-records";
import { SURVEY_PERMISSION_RESOURCE } from "@/lib/project-management-survey-workflow";
import { formatQuantity } from "@/lib/quantity-format";

/** Dot colours for the approval-stage figures, used in turn. */
const STAGE_ACCENTS = ["#2563eb", "#7c3aed", "#0d9488", "#d97706", "#db2777", "#0891b2", "#65a30d", "#ea580c"];

/** The strip width that fits `cells` figures with the fewest empty cells. */
const stripColumns = (cells: number): 2 | 3 | 4 | 6 | 8 =>
  cells <= 2 ? 2 : cells === 3 ? 3 : cells === 4 ? 4 : cells <= 6 ? 6 : 8;

const plural = (count: number, one: string, many = `${one}s`) =>
  `${formatQuantity(count)} ${count === 1 ? one : many}`;

/** Rupees, whole, as the Survey reports print a BOQ value. */
const formatCurrency = (value: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);

export default function SurveyHubPage() {
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { context, isResolving, notFound, failed, retry } = useProjectManagementSurveyContext(mappingId);
  const back = useBackNavigation(context.parentHref, { fallbackLabel: "Back to Supply" });
  const { users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();

  const canView = !isAuthLoading && can("View", SURVEY_PERMISSION_RESOURCE);
  const register = useSurveyRegister(context.globalProjectId, canView);
  const { entries, steps, stepsKnown, entriesKnown } = register;

  const figures = useMemo(
    () => readSurveyDashboard(entries, steps.length, new Date(), users),
    [entries, steps.length, users],
  );

  if (isAuthLoading || isResolving || register.isLoading) {
    return <SurveyCardGridLoadingState tiles={6} />;
  }

  if (!canView) {
    return (
      <SurveyAccessDenied title="Survey" description="You do not have permission to view surveys. Ask an administrator to give you access." />
    );
  }

  if (!failed && notFound) {
    return <SurveyProjectNotFound description="Choose a project to see its surveys." href="/project-management" />;
  }

  const loadErrors = [register.entriesError, register.stepsError].filter(Boolean);
  const thisMonth = figures.months[figures.months.length - 1];
  const needsCorrection = figures.byStatus["Needs Correction"];

  const showIn = (where: string) => (
    <FindingLink href={`${context.surveyHref("log")}&where=${where}`}>Show in the register</FindingLink>
  );
  const findings: DprFinding[] = [];
  if (figures.overdue) {
    findings.push({
      key: "overdue",
      tone: "danger",
      title: `${plural(figures.overdue, "survey")} past the time allowed`,
      detail: "The most urgent is first on its stage's page.",
      action: showIn("overdue"),
    });
  }
  if (figures.unowned) {
    findings.push({
      key: "unowned",
      tone: "danger",
      title: `${plural(figures.unowned, "survey")} with nobody to act on ${figures.unowned === 1 ? "it" : "them"}`,
      detail: "Somebody with the Edit Settings right on Survey can assign them in the register.",
      action: showIn("unowned"),
    });
  }
  // Without the stages there is no saying which of them are gone.
  if (stepsKnown && steps.length && figures.stranded) {
    findings.push({
      key: "stranded",
      tone: "danger",
      title: `${plural(figures.stranded, "survey")} at a stage that no longer exists`,
      detail: "Somebody with the Edit Settings right on Survey can send them to another stage from the register.",
      action: showIn("removed"),
    });
  }
  if (needsCorrection) {
    findings.push({
      key: "correction",
      tone: "warning",
      title: `${plural(needsCorrection, "survey")} sent back to be corrected`,
      detail: "Each waits for the person who measured it, or anybody else who records surveys.",
      action: showIn("correction"),
    });
  }

  return (
    <SurveyPageShell>
      <PageHeader
        title="Survey"
        icon={Compass}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />

      {failed ? (
        <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
      ) : null}
      {loadErrors.length ? (
        <PmLoadError
          message={loadErrors.join(" ")}
          onRetry={() => void register.reload()}
          retrying={register.isRefreshing}
        />
      ) : null}

      {entriesKnown ? (
        <>
          <div className="space-y-2">
            <StripCaption
              title="Surveys"
              tip="Every survey recorded on this project. A pending survey has not been acted on at the first stage yet; one in progress has passed at least one stage; one that needs correction is back with the person who measured it, and starts again at the first stage once it is sent again."
            />
            <DprStatStrip label="Surveys" columns={6}>
              <DprStat
                label="Recorded"
                value={formatQuantity(figures.entries)}
                detail={
                  figures.entries
                    ? `${plural(figures.surveyedItems, "BOQ item")}, ${formatQuantity(thisMonth.count)} this month`
                    : "Nothing surveyed yet"
                }
                accent="#7c3aed"
              />
              <DprStat label="Pending" value={formatQuantity(figures.byStatus.Pending)} accent="#d97706" />
              <DprStat label="In progress" value={formatQuantity(figures.byStatus["In Progress"])} accent="#2563eb" />
              <DprStat label="Needs correction" value={formatQuantity(needsCorrection)} accent="#f59e0b" />
              <DprStat
                label="Approved"
                value={formatQuantity(figures.byStatus.Approved)}
                detail={figures.byStatus.Approved ? `${formatQuantity(thisMonth.certified)} this month` : undefined}
                accent="#059669"
              />
              <DprStat label="Rejected" value={formatQuantity(figures.byStatus.Rejected)} accent="#e11d48" />
            </DprStatStrip>
          </div>

          {!stepsKnown ? null : steps.length ? (
            <div className="space-y-2">
              <StripCaption
                title="Waiting for approval"
                tip="Surveys still open at each approval stage, as that stage's page lists them."
              />
              <DprStatStrip label="Waiting for approval" columns={stripColumns(steps.length + 1)}>
                <DprStat
                  label="All stages"
                  value={formatQuantity(figures.atStages)}
                  detail={
                    figures.oldestOpenDays === null
                      ? "Nothing is waiting"
                      : `Oldest open ${plural(figures.oldestOpenDays, "day")}`
                  }
                  accent="#475569"
                />
                {steps.map((step, index) => (
                  <DprStat
                    key={step.id}
                    label={step.name}
                    value={formatQuantity(figures.byStep[index] ?? 0)}
                    accent={STAGE_ACCENTS[index % STAGE_ACCENTS.length]}
                  />
                ))}
              </DprStatStrip>
            </div>
          ) : (
            <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              No approval stage is set, so a recorded quantity goes to the BOQ at once. Stages are set in Settings.
            </p>
          )}

          {findings.length ? <DprFindingsList findings={findings} empty="" /> : null}

          <ModuleTrendCharts
            months={figures.months}
            countTitle="Surveys recorded each month"
            countLabel="Surveys"
            countEmpty="No survey was recorded in the last six months."
            valueTitle="BOQ value certified each month"
            valueLabel="Certified"
            valueEmpty="Nothing was certified in the last six months, or the BOQ has no budget prices."
            formatValue={shortJmcAmount}
          />

          <div className="space-y-2">
            <StripCaption
              title="Against the BOQ"
              tip="Each BOQ item's latest approved survey, compared with the BOQ quantity it was surveyed against. Values are the difference in quantity times the item's budget price."
            />
            <DprStatStrip label="Against the BOQ" columns={4}>
              <DprStat
                label="Items approved"
                value={formatQuantity(figures.approvedItems)}
                detail={figures.approvedPct === null ? "Nothing surveyed yet" : `${figures.approvedPct}% of items surveyed`}
                accent="#059669"
              />
              <DprStat
                label="Above BOQ"
                value={formatQuantity(figures.above)}
                detail={figures.aboveValue > 0 ? `+${formatCurrency(figures.aboveValue)} at budget price` : undefined}
                accent="#2563eb"
              />
              <DprStat
                label="Below BOQ"
                value={formatQuantity(figures.below)}
                detail={figures.belowValue > 0 ? `−${formatCurrency(figures.belowValue)} at budget price` : undefined}
                accent="#f43f5e"
              />
              <DprStat label="Same as BOQ" value={formatQuantity(figures.same)} accent="#64748b" />
            </DprStatStrip>
          </div>
        </>
      ) : null}
    </SurveyPageShell>
  );
}
