"use client";

/**
 * A survey stage — the surveys waiting at it, and the decision on each.
 *
 * Approving at the last configured stage is what finally writes the measured quantity onto the BOQ
 * item; every earlier approval just moves the survey on. The write itself is in
 * project-management-survey-entries.ts, so this page never decides it.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { GitMerge } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { FLEXIBLE_COLUMN, WIDE_ONLY } from "@/components/jmc/record-table";
import { StageDesk, type StageDeskRow } from "@/components/jmc/stage-desk";
import { StageReviewDialog, type ReviewChoice } from "@/components/jmc/stage-review-dialog";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import type { PmListColumn } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { ClampedText } from "@/components/shared/clamped-text";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { SurveyAssign } from "@/components/survey/survey-assign";
import {
  SurveyEntryDialog,
  SurveyEntryFacts,
  SurveyEntryTrail,
  deviationPctText,
} from "@/components/survey/survey-entry-details";
import {
  SurveyAccessDenied,
  SurveyLoadingState,
  SurveyPageShell,
  SurveyProjectNotFound,
} from "@/components/survey/survey-page-shell";
import { surveyTrail, useProjectManagementSurveyContext } from "@/components/survey/use-survey-host-context";
import { useSurveyRegister } from "@/components/survey/use-survey-register";
import { Button } from "@/components/ui/button";
import { useAuthorization } from "@/hooks/useAuthorization";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import {
  actionPast,
  formatDay,
  formatMoment,
  ownLastAction,
  readDate,
  readDue,
  readStageActions,
} from "@/lib/project-management-jmc-desk";
import { classifySurveyDeviation, type SurveyDeviation } from "@/lib/project-management-survey";
import { actOnSurveyEntry } from "@/lib/project-management-survey-entries";
import type { SurveyRecord } from "@/lib/project-management-survey-records";
import {
  SURVEY_ACTIONS,
  SURVEY_PERMISSION_RESOURCE,
  entriesForStep,
  isTerminalSurveyStatus,
  type SurveyAction,
} from "@/lib/project-management-survey-workflow";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";
import { calculateDeadline, getAssigneeForStep } from "@/lib/workflow-utils";

interface SurveyDeskRow extends StageDeskRow, SurveyDeviation {
  entry: SurveyRecord;
}

const formatCurrency = (value: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);

const COLUMNS: readonly PmListColumn<SurveyDeskRow>[] = [
  {
    header: "BOQ SL No",
    className: "whitespace-nowrap",
    mobile: "title",
    cell: ({ entry }) => entry.boqSlNo || "—",
  },
  { header: "Status", cell: ({ entry }) => <StatusBadge status={entry.status} /> },
  {
    header: "Description",
    className: FLEXIBLE_COLUMN,
    mobile: "title",
    cell: ({ entry }) => (
      <ClampedText text={entry.description} lines={2} />
    ),
  },
  { header: "Unit", cell: ({ entry }) => entry.unit || "—" },
  {
    header: "BOQ qty",
    align: "right",
    cell: ({ entry }) => <span className="tabular-nums">{formatQuantity(toNumber(entry.boqQty))}</span>,
  },
  {
    header: "Measured",
    align: "right",
    cell: ({ entry }) => (
      <span className="font-semibold tabular-nums">{formatQuantity(toNumber(entry.surveyedQty))}</span>
    ),
  },
  {
    header: "Deviation %",
    align: "right",
    cell: ({ entry, deviationPct }) => (
      <span className="tabular-nums">{deviationPctText(toNumber(entry.boqQty), deviationPct)}</span>
    ),
  },
  {
    header: "Result",
    cell: ({ classification }) => <StatusBadge status={classification} tone={pmStatusTone(classification)} />,
  },
  {
    header: "Measured by",
    className: cn(WIDE_ONLY, "max-w-[12rem]"),
    cell: ({ entry }) => (
      <span className="block truncate" title={entry.surveyedByName}>
        {entry.surveyedByName || "Not recorded"}
      </span>
    ),
  },
  {
    header: "Recorded on",
    className: cn(WIDE_ONLY, "whitespace-nowrap"),
    cell: ({ raised }) => (
      <span className="tabular-nums" title={raised ? formatMoment(raised) : undefined}>
        {formatDay(raised)}
      </span>
    ),
  },
];

export default function SurveyStagePage() {
  const params = useParams();
  const stageId = String(params?.stageId ?? "");
  const searchParams = useSearchParams();
  const mappingId = searchParams?.get("project") ?? "";
  const { toast } = useToast();
  const { user, users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, isResolving, notFound, failed, retry, projectName } =
    useProjectManagementSurveyContext(mappingId);

  const canView = !isAuthLoading && can("View", SURVEY_PERMISSION_RESOURCE);
  const canRecord = !isAuthLoading && can("Record", SURVEY_PERMISSION_RESOURCE);
  const canAssign = !isAuthLoading && can("Edit Settings", SURVEY_PERMISSION_RESOURCE);
  const register = useSurveyRegister(context.globalProjectId, canView);
  const { entries, steps, limits } = register;

  const [reviewing, setReviewing] = useState<SurveyRecord | null>(null);
  const [opened, setOpened] = useState<SurveyRecord[] | null>(null);
  const [assigning, setAssigning] = useState<SurveyRecord | null>(null);

  const userId = user?.id ?? "";
  const stageIndex = steps.findIndex((step) => String(step.id) === stageId);
  const stage = stageIndex >= 0 ? steps[stageIndex] : null;

  const { waiting, done } = useMemo(() => {
    const now = new Date();
    const toRow = (entry: SurveyRecord): SurveyDeskRow => ({
      id: entry.id,
      entry,
      assignees: Array.isArray(entry.assignees) ? entry.assignees : [],
      due: readDue(isTerminalSurveyStatus(entry.status) ? null : entry.deadline, now),
      raised: readDate(entry.createdAt),
      own: stage ? ownLastAction(entry.actionLogs, stage.name, userId) : null,
      ...classifySurveyDeviation(
        toNumber(entry.surveyedQty),
        toNumber(entry.boqQty),
        limits.tolerancePct,
        limits.plausibilityPct,
      ),
    });
    const here = (entriesForStep(entries, stageId, steps) as SurveyRecord[]).map(toRow);
    const mine = new Set(here.filter((row) => row.assignees.includes(userId)).map((row) => row.id));
    return {
      waiting: here,
      done: entries.map(toRow).filter((row) => row.own && !mine.has(row.id)),
    };
  }, [entries, steps, stage, stageId, userId, limits]);

  const nextName = stage ? steps[stageIndex + 1]?.name : undefined;
  const choices = useMemo<ReviewChoice[]>(() => {
    const configured = readStageActions(stage, SURVEY_ACTIONS);
    const firstName = steps[0]?.name ?? "the first stage";
    const effects: Record<SurveyAction, string> = {
      Approve: nextName
        ? `Sends it on to ${nextName}.`
        : "Certifies the measured quantity and writes it to the BOQ.",
      Reject: "Closes this survey. The item can then be measured and sent again.",
      "Needs Correction": `Sends it back to the person who measured it, to correct and send again. It leaves this page, and starts again at ${firstName}. Say in the comment what is wrong.`,
    };
    return SURVEY_ACTIONS.flatMap((name) => {
      const action = configured.find((entry) => entry.name === name);
      return action
        ? [{ name, effect: effects[name], requiresComment: action.requiresComment, isStop: name === "Reject" }]
        : [];
    });
  }, [stage, steps, nextName]);

  const decide = async (entry: SurveyRecord, choice: ReviewChoice, comment: string) => {
    if (!user) return;
    const action = choice.name as SurveyAction;
    let nobodyAt = "";
    let result: { applied: boolean; status: string };
    try {
      result = await actOnSurveyEntry({
        projectId: context.globalProjectId,
        entryId: entry.id,
        action,
        comment,
        steps,
        expectedStepIndex: stageIndex,
        actor: { id: user.id, name: user.name },
        resolveAssignees: async (nextStep) => {
          const assignees = await getAssigneeForStep(nextStep, {
            projectId: context.globalProjectId,
            departmentId: "",
            amount: toNumber(entry.surveyedQty) * toNumber(entry.budgetPrice),
          });
          if (!assignees.length) nobodyAt = nextStep.name;
          return assignees;
        },
        resolveDeadline: async (nextStep) => {
          try {
            return await calculateDeadline(new Date(), nextStep.tat);
          } catch {
            // Working hours are not set up: it goes on without a deadline.
            return null;
          }
        },
      });
    } catch (error) {
      // Somebody else may have dealt with it: the list behind the dialog has to show that.
      void register.reload();
      throw error;
    }

    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: context.activityModule,
      action: `Survey ${action}`,
      details: {
        project: projectName,
        boqSlNo: entry.boqSlNo ?? "",
        stage: stage?.name ?? "",
        surveyedQty: toNumber(entry.surveyedQty),
      },
    });
    setReviewing(null);
    toast({
      title: `Survey of ${entry.boqSlNo || "the item"} ${actionPast(action)}`,
      description: nobodyAt
        ? `Nobody is chosen for ${nobodyAt} yet, so it will wait there. Ask an administrator to set the Survey workflow.`
        : result.applied
          ? "The measured quantity is now on the BOQ."
          : action === "Needs Correction"
            ? `It is now with ${entry.surveyedByName || "the surveyor"}, to correct and send again.`
            : action === "Approve" && nextName
              ? `It is now with ${nextName}.`
              : undefined,
      variant: nobodyAt ? "destructive" : undefined,
    });
    void register.reload();
  };

  if (isAuthLoading || isResolving || register.isLoading) {
    return <SurveyLoadingState />;
  }

  if (!canView) {
    return (
      <SurveyAccessDenied title="Survey stage" description="You do not have permission to view surveys. Ask an administrator to give you access." />
    );
  }

  if (!failed && notFound) {
    return <SurveyProjectNotFound description="Choose a project to see its surveys." href="/project-management" />;
  }

  const loadErrors = [register.entriesError, register.stepsError].filter(Boolean);
  const loadError = failed ? (
    <PmLoadError message="The project could not be read. Check your connection and try again." onRetry={retry} />
  ) : loadErrors.length ? (
    <PmLoadError
      message={loadErrors.join(" ")}
      onRetry={() => void register.reload()}
      retrying={register.isRefreshing}
    />
  ) : null;

  const crumbs = surveyTrail({ context, projectName });
  const bareHeader = (
    <PageHeader
      title="Survey stage"
      icon={GitMerge}
      breadcrumbs={crumbs}
      backHref={context.surveyHref()}
      backLabel="Back to Survey"
    />
  );

  // Without the entries or the stages there is no saying what waits here.
  if (failed || !register.entriesKnown || !register.stepsKnown) {
    return (
      <SurveyPageShell>
        {bareHeader}
        {loadError}
      </SurveyPageShell>
    );
  }

  if (!stage) {
    return (
      <SurveyPageShell>
        {bareHeader}
        {loadError}
        <PmStateCard
          icon={GitMerge}
          title="This stage is no longer in the workflow"
          text="It was removed from the approval workflow. The Survey dashboard shows the stages there are now."
          action={
            <Button asChild variant="outline">
              <Link href={context.surveyHref()}>Open Survey</Link>
            </Button>
          }
        />
      </SurveyPageShell>
    );
  }

  return (
    <SurveyPageShell>
      <StageDesk<SurveyDeskRow>
        back={{ href: context.surveyHref(), label: "Back to Survey" }}
        crumbs={crumbs}
        stage={stage}
        stageIndex={stageIndex}
        steps={steps.map((step) => step.name)}
        raiseLabel="Record survey"
        nouns={{ one: "survey", many: "surveys" }}
        log={{ href: context.surveyHref("log"), label: "Survey register" }}
        create={canRecord ? { href: context.surveyHref("record"), label: "Record a survey" } : undefined}
        userId={userId}
        people={users}
        waiting={waiting}
        done={done}
        columns={COLUMNS}
        searchText={({ entry }) =>
          [entry.boqSlNo, entry.description, entry.surveyedByName, entry.status].map((value) => value ?? "").join(" ")
        }
        searchPlaceholder="Search item or surveyor"
        figure={(mine) => ({
          label: "BOQ value with you",
          value: formatCurrency(
            mine.reduce((sum, { entry }) => sum + toNumber(entry.boqQty) * toNumber(entry.budgetPrice), 0),
          ),
          detail: "at budget price",
        })}
        onReview={choices.length ? ({ entry }) => setReviewing(entry) : undefined}
        onDetails={({ entry }) => setOpened([entry])}
        onAssign={canAssign ? ({ entry }) => setAssigning(entry) : undefined}
        notice={loadError}
      />

      {reviewing ? (
        <StageReviewDialog
          key={reviewing.id}
          title={`Survey of ${reviewing.boqSlNo || "a BOQ item"}`}
          description={reviewing.description}
          choices={choices}
          onConfirm={(choice, comment) => decide(reviewing, choice, comment)}
          onClose={() => setReviewing(null)}
        >
          <SurveyEntryFacts entry={reviewing} limits={limits} />
          <section>
            <h3 className="mb-3 text-sm font-semibold">What has happened</h3>
            <SurveyEntryTrail entry={reviewing} />
          </section>
        </StageReviewDialog>
      ) : null}
      <SurveyEntryDialog entries={opened} limits={limits} onClose={() => setOpened(null)} />
      {assigning ? (
        <SurveyAssign
          key={assigning.id}
          entry={assigning}
          steps={steps}
          context={context}
          projectName={projectName}
          onClose={() => setAssigning(null)}
          onChanged={() => void register.reload()}
        />
      ) : null}
    </SurveyPageShell>
  );
}
