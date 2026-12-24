"use client";

/**
 * One stage of the indent approval: what it asks for, the indents waiting at it, and the actions it
 * allows to whoever they were sent to.
 *
 * Approving the last configured stage is what finally gives an indent its BOQ reservation; every
 * earlier approval just moves it on. The transition itself is in project-management-indent-entries.ts,
 * so this screen never decides it. That includes the limits: the figures here are what the reviewer
 * decides on, and the last approval works them out again before it goes through.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { AlertTriangle, ChevronDown, ChevronRight, GitMerge, ListChecks, Printer } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  approvalResolvers,
  handover,
  stageActions,
  type StageAction,
} from "@/components/indent/approval-support";
import { CancelIndentDialog } from "@/components/indent/cancel-indent-dialog";
import { IndentDetails } from "@/components/indent/indent-details";
import {
  INDENT_GRADIENT,
  IndentAccessDenied,
  IndentProjectNotFound,
} from "@/components/indent/indent-page-shell";
import {
  fetchIndents,
  indentRecords,
  loadAvailability,
  loadIndentSteps,
} from "@/components/indent/load-indents";
import { OverQuantityList } from "@/components/indent/over-quantity-list";
import { RegisterSkeleton } from "@/components/indent/register-skeleton";
import { StageActionDialog, StageBrief, TimeLeft } from "@/components/indent/stage-parts";
import { ACTIONS_COLUMN, FILTER_SELECT, ROW_DETAILS_FRAME } from "@/components/indent/table-parts";
import { useProjectManagementIndentContext } from "@/components/indent/use-indent-host-context";
import { useProjectData } from "@/components/indent/use-project-data";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmLoadError, PmStateCard } from "@/components/project-management/pm-page-states";
import {
  PmContent,
  PmDataList,
  PmEmptyState,
  PmShell,
  PmSidebar,
  pmAccent,
  type PmListColumn,
} from "@/components/project-management/pm-shell";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRequestAssign } from "@/components/workflow/use-request-assign";
import { useBackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { useAuthorization } from "@/hooks/useAuthorization";
import { logUserActivity } from "@/lib/activity-logger";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import { actOnIndent } from "@/lib/project-management-indent-entries";
import type { IndentAvailability } from "@/lib/project-management-indent-form";
import {
  checkIndentItems,
  doesNotFit,
  IndentQuantityError,
  type IndentItemCheck,
} from "@/lib/project-management-indent-quantities";
import {
  matchesIndentSearch,
  timestampMillis,
  type IndentRecord,
} from "@/lib/project-management-indent-register";
import {
  INDENT_COLLECTION,
  INDENT_ACTIONS,
  INDENT_PERMISSION_RESOURCE,
  canActOnIndent,
  indentsForStep,
  type IndentAction,
} from "@/lib/project-management-indent-workflow";
import { byDeadline, deadlineState } from "@/lib/project-management-supply-deadline";
import { formatRupees } from "@/lib/project-management-supply-money";
import { VARIATION_PERMISSION_RESOURCE } from "@/lib/project-management-variations";
import type { WorkflowStep } from "@/lib/types";

const SORTS = [
  { key: "due", label: "Due first" },
  { key: "oldest", label: "Raised first" },
  { key: "value", label: "Highest value" },
] as const;

type StageSort = (typeof SORTS)[number]["key"];

const compareBy: Record<StageSort, (left: IndentRecord, right: IndentRecord) => number> = {
  due: byDeadline,
  oldest: (left, right) => timestampMillis(left.createdAt) - timestampMillis(right.createdAt),
  value: (left, right) => right.totalAmount - left.totalAmount,
};

interface StageData {
  indents: IndentRecord[];
  steps: WorkflowStep[];
  /** What may be indented on each BOQ item in question; null when it could not be worked out. */
  availability: ReadonlyMap<string, IndentAvailability> | null;
  today: string;
}

async function loadStage(projectId: string, stageId: string): Promise<StageData> {
  const [stored, steps] = await Promise.all([fetchIndents(projectId), loadIndentSteps()]);
  const indents = await indentRecords(projectId, stored);
  const boqItemIds = new Set(
    indentsForStep(indents, stageId, steps)
      .flatMap((indent) => indent.items)
      .map((line) => line.boqItemId)
      .filter(Boolean),
  );
  let availability: ReadonlyMap<string, IndentAvailability> | null = null;
  try {
    availability = boqItemIds.size ? await loadAvailability(projectId, stored, boqItemIds) : new Map();
  } catch (error) {
    // The indents can still be reviewed; the check says it was not made.
    console.error("Failed to work out what is still available on the BOQ:", error);
  }
  return { indents, steps, availability, today: todayIso() };
}

/** What each action does, where an approval at this stage would send the indent. */
const effectOf = (action: IndentAction, nextStage: string | undefined): string => {
  if (action === "Reject") return "closes the indent. A new one has to be raised.";
  if (action === "Needs Correction") {
    return "returns it to whoever raised it, as a draft to correct. It then starts again from the first stage.";
  }
  return nextStage
    ? `sends it on to ${nextStage}.`
    : "approves the indent. Its quantities are then reserved on the BOQ and it can go to an RFQ. It is refused while an item asks for more than can still be indented.";
};

const countOf = (count: number): string => (count === 1 ? "One item does" : `${count} items do`);

export default function IndentStagePage() {
  const stageId = String(useParams()?.stageId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  return <IndentStage key={`${mappingId}/${stageId}`} mappingId={mappingId} stageId={stageId} />;
}

function IndentStage({ mappingId, stageId }: { mappingId: string; stageId: string }) {
  const { toast } = useToast();
  const { user, users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, notFound, failed, retry, projectName } = useProjectManagementIndentContext(mappingId);
  const back = useBackNavigation(context.indentHref(), { fallbackLabel: "Back to Indent" });

  const canView = can("View", INDENT_PERMISSION_RESOURCE);
  const canDelete = can("Delete", INDENT_PERMISSION_RESOURCE);
  const projectId = context.globalProjectId;
  const userId = user?.id ?? "";

  const { data, error, isReloading, loadedAt, reload } = useProjectData(
    !isAuthLoading && canView ? projectId : "",
    () => loadStage(projectId, stageId),
  );

  const [search, setSearch] = useState("");
  const [isMineOnly, setIsMineOnly] = useState(false);
  const [sort, setSort] = useState<StageSort>("due");
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  /** The question last asked; `id` tells one from the next. */
  const [asked, setAsked] = useState<{ id: number; indent: IndentRecord; action: StageAction<IndentAction> } | null>(
    null,
  );

  /** The indent last asked to be cancelled; `id` tells one question from the next. */
  const [cancelling, setCancelling] = useState<{ id: number; indent: IndentRecord } | null>(null);

  const stepIndex = data?.steps.findIndex((candidate) => candidate.id === stageId) ?? -1;
  const step = data?.steps[stepIndex];
  const nextStep = data?.steps[stepIndex + 1];
  const actions = stageActions(step, INDENT_ACTIONS);

  const waiting = useMemo(
    () => (data ? indentsForStep(data.indents, stageId, data.steps) : []),
    [data, stageId],
  );
  const shown = useMemo(
    () =>
      waiting
        .filter(
          (indent) =>
            (!isMineOnly || canActOnIndent(indent, userId)) && matchesIndentSearch(indent, search),
        )
        .sort(compareBy[sort]),
    [waiting, isMineOnly, userId, search, sort],
  );
  const paging = usePaging(shown);
  const toFirstPage = () => paging.pager.onPage(1);
  const assign = useRequestAssign<IndentRecord>({
    mayAssign: can("Edit Settings", INDENT_PERMISSION_RESOURCE),
    projectId,
    projectName,
    collection: INDENT_COLLECTION,
    activityModule: context.activityModule,
    activityAction: "Assign Indent",
    steps: data?.steps ?? [],
    stageId,
    describe: (indent) => ({
      record: indent.indentNumber,
      about: indent.items.map((item) => item.description).join("; "),
      amount: indent.totalAmount,
    }),
    onChanged: reload,
  });

  /** The indent's BOQ items against what may still be indented; null when that is not known. */
  const checksOf = (indent: IndentRecord): IndentItemCheck[] | null => {
    const availability = data?.availability;
    return availability ? checkIndentItems(indent.items, (id) => availability.get(id)) : null;
  };
  const variationHref = can("View", VARIATION_PERMISSION_RESOURCE)
    ? `/project-management/boq/variation-orders?project=${encodeURIComponent(mappingId)}`
    : null;

  const clearFilters = () => {
    setSearch("");
    setIsMineOnly(false);
    toFirstPage();
  };

  const toggle = (indentId: string) =>
    setExpandedIds((current) => {
      const next = new Set(current);
      if (!next.delete(indentId)) next.add(indentId);
      return next;
    });

  const act = async (indent: IndentRecord, action: IndentAction, comment: string) => {
    if (!user || !data || !step) throw new Error("You have been signed out. Sign in again, then retry.");
    const resolvers = approvalResolvers(projectId, indent.totalAmount);
    let result: Awaited<ReturnType<typeof actOnIndent>>;
    try {
      result = await actOnIndent({
        projectId,
        indentId: indent.id,
        seen: { status: indent.status, currentStepIndex: indent.currentStepIndex },
        action,
        comment,
        steps: data.steps,
        actor: { id: user.id, name: user.name },
        ...resolvers,
      });
    } catch (actError) {
      // Most likely somebody else acted on it first: the list behind the question catches up.
      reload();
      throw actError;
    }

    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: context.activityModule,
      action: `Indent ${action}`,
      recordId: indent.id,
      recordRef: indent.indentNumber,
      details: {
        project: projectName,
        indentNumber: indent.indentNumber,
        stage: step.name,
        totalAmount: indent.totalAmount,
      },
    });

    const raiser = indent.createdByName || "whoever raised it";
    if (result.reserves) {
      toast({
        title: "Indent approved",
        description: `${indent.indentNumber} now holds its BOQ quantities and can go to an RFQ.`,
      });
    } else if (action === "Reject") {
      toast({ title: "Indent rejected", description: `${indent.indentNumber} is closed.` });
    } else if (action === "Needs Correction") {
      toast({
        title: "Indent sent back",
        description: `${indent.indentNumber} is a draft again, for ${raiser} to correct and submit.`,
      });
    } else {
      const next = handover(nextStep?.name ?? "the next stage", resolvers.assigned(), users);
      toast({
        title: next.hasNobody ? "Approved, but nobody is set to act on it next" : "Indent approved at this stage",
        description: `${indent.indentNumber}: ${next.text}`,
        variant: next.hasNobody ? "destructive" : undefined,
      });
    }
    reload();
  };

  const columns: PmListColumn<IndentRecord>[] = [
    {
      header: "Items",
      className: "w-16",
      // On a phone the card's own "Show items" button does this.
      mobile: "omit",
      cell: (indent) => {
        const isOpen = expandedIds.has(indent.id);
        const Chevron = isOpen ? ChevronDown : ChevronRight;
        return (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1 px-2 tabular-nums"
            aria-expanded={isOpen}
            aria-label={`${isOpen ? "Hide" : "Show"} the items of ${indent.indentNumber}, ${indent.items.length} in all`}
            onClick={(event) => {
              event.stopPropagation();
              toggle(indent.id);
            }}
          >
            <Chevron className="h-4 w-4" aria-hidden="true" />
            {indent.items.length}
          </Button>
        );
      },
    },
    {
      header: "Indent No.",
      mobile: "title",
      cell: (indent) => <span className="whitespace-nowrap font-medium">{indent.indentNumber}</span>,
    },
    {
      header: "Time left",
      className: "whitespace-nowrap",
      mobile: "aside",
      cell: (indent) => <TimeLeft deadline={indent.deadline} now={loadedAt} />,
    },
    {
      header: "BOQ check",
      className: "whitespace-nowrap",
      cell: (indent) => {
        if (!indent.items.some((line) => line.boqItemId)) {
          return <span className="text-muted-foreground">No BOQ items</span>;
        }
        const checks = checksOf(indent);
        if (!checks) return <span className="text-muted-foreground">Not checked</span>;
        const count = checks.filter(doesNotFit).length;
        return count ? (
          <span className="inline-flex items-center gap-1 font-medium text-rose-700">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {count === 1 ? "1 item to check" : `${count} items to check`}
          </span>
        ) : (
          "Within limit"
        );
      },
    },
    {
      header: "Value",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (indent) => <span className="font-medium">{formatRupees(indent.totalAmount)}</span>,
    },
    {
      header: "Required by",
      className: "whitespace-nowrap",
      cell: (indent) =>
        indent.requiredDate && indent.requiredDate < (data?.today ?? "") ? (
          <span
            className="inline-flex items-center gap-1 font-medium text-rose-700"
            title="The site needed this before today"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only">Date has passed:</span>
            {formatIsoDate(indent.requiredDate)}
          </span>
        ) : (
          formatIsoDate(indent.requiredDate)
        ),
    },
    {
      header: "Raised by",
      cell: (indent) => (
        <span className="block max-w-[10rem] truncate" title={indent.createdByName || undefined}>
          {indent.createdByName || "—"}
        </span>
      ),
    },
    {
      header: "Indent date",
      className: "hidden whitespace-nowrap 2xl:table-cell",
      cell: (indent) => formatIsoDate(indent.indentDate),
    },
    {
      header: "Actions",
      className: ACTIONS_COLUMN,
      mobile: "footer",
      cell: (indent) => {
        const isOpen = expandedIds.has(indent.id);
        return (
          <div
            className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:flex-nowrap sm:gap-1"
            onClick={(event) => event.stopPropagation()}
          >
            {canActOnIndent(indent, userId) ? (
              actions.map((action) => (
                <Button
                  key={action.name}
                  type="button"
                  size="sm"
                  className="sm:h-8"
                  variant={action.name === "Approve" ? "default" : "outline"}
                  onClick={() => setAsked((current) => ({ id: (current?.id ?? 0) + 1, indent, action }))}
                >
                  {action.name}
                </Button>
              ))
            ) : (
              assign.waitingWith(indent)
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="sm:hidden"
              aria-expanded={isOpen}
              onClick={() => toggle(indent.id)}
            >
              {isOpen ? "Hide items" : `Show items (${indent.items.length})`}
            </Button>
            <Button asChild variant="ghost" size="sm" className="max-sm:min-h-11 max-sm:flex-1 sm:h-8 sm:w-8 sm:p-0">
              <Link
                href={context.indentHref(`${indent.id}/print`)}
                target="_blank"
                title={`Print ${indent.indentNumber}`}
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                <span className="ml-1.5 sm:sr-only">Print</span>
              </Link>
            </Button>
          </div>
        );
      },
    },
  ];

  if (!isAuthLoading && !canView) {
    return <IndentAccessDenied title="Indent approval" description="You do not have permission to view indents. Ask an administrator to give you access." />;
  }
  if (notFound && !failed) {
    return <IndentProjectNotFound description="Choose a project to see the indents waiting for approval." href="/project-management" />;
  }

  const overdue = shown.filter((indent) => deadlineState(indent.deadline, loadedAt)?.isOverdue).length;
  const mine = shown.filter((indent) => canActOnIndent(indent, userId)).length;
  const isFiltered = isMineOnly || search.trim() !== "";

  const askedChecks = asked ? checksOf(asked.indent) : null;
  const askedProblems = asked?.action.name === "Approve" ? (askedChecks ?? []).filter(doesNotFit) : [];

  const question = asked && {
    title: `${asked.action.name === "Needs Correction" ? "Send back" : asked.action.name} ${asked.indent.indentNumber}?`,
    consequence: {
      Approve: nextStep
        ? `It goes on to ${nextStep.name}.`
        : "This is the last stage. The indent is approved, its quantities are reserved on the BOQ, and it can go to an RFQ.",
      Reject: "The indent is closed and cannot be reopened. If the material is still needed, a new indent has to be raised.",
      "Needs Correction": `It becomes a draft again for ${asked.indent.createdByName || "whoever raised it"} to correct, and starts again from the first stage once submitted.`,
    }[asked.action.name],
    facts: [
      { label: "Value", value: formatRupees(asked.indent.totalAmount) },
      { label: "Items", value: String(asked.indent.items.length) },
      { label: "Raised by", value: asked.indent.createdByName || "—" },
      { label: "Required by", value: formatIsoDate(asked.indent.requiredDate) },
      {
        label: "BOQ check",
        value: !askedChecks
          ? "Not checked"
          : !askedChecks.length
            ? "No BOQ items"
            : askedChecks.some(doesNotFit)
              ? "Does not fit"
              : "Within limit",
      },
    ],
    warning:
      asked.action.name !== "Approve"
        ? undefined
        : data && !data.availability
          ? nextStep
            ? "The quantities could not be checked against the BOQ. Compare them yourself before approving."
            : "The quantities could not be checked against the BOQ. They are checked again when you approve."
          : askedProblems.length
            ? `${countOf(askedProblems.length)} not fit the BOQ, ${
                nextStep
                  ? "and the last approval will be refused unless that is settled by then."
                  : "so approving will be refused. Get a variation approved first, or send the indent back for a smaller quantity."
              }`
            : undefined,
    evidence: askedProblems.length ? (
      <OverQuantityList items={askedProblems} variationHref={variationHref} />
    ) : undefined,
    refusal: (actError: unknown) =>
      actError instanceof IndentQuantityError
        ? {
            message: `The indent was not approved. ${countOf(actError.items.length)} not fit the BOQ as it stands now.`,
            evidence: <OverQuantityList items={actError.items} variationHref={variationHref} />,
          }
        : null,
    confirmLabel: asked.action.name === "Needs Correction" ? "Send back" : asked.action.name,
    requiresComment: asked.action.requiresComment,
    commentAdvice:
      asked.action.name === "Needs Correction"
        ? "Without a comment they will not know what to correct."
        : asked.action.name === "Reject"
          ? "Without a comment the reason is not on record."
          : undefined,
    destructive: asked.action.name === "Reject",
    onConfirm: (comment: string) => act(asked.indent, asked.action.name, comment),
  };

  return (
    <PmShell
      sidebar={
        data ? (
          <PmSidebar
            title="Indent approval"
            subtitle={projectName}
            icon={GitMerge}
            gradient={INDENT_GRADIENT}
            groups={[
              {
                label: "Stages",
                links: data.steps.map((candidate, index) => ({
                  href: context.indentHref(`stage/${candidate.id}`),
                  label: candidate.name,
                  icon: GitMerge,
                  color: pmAccent(index).color,
                  bg: pmAccent(index).bg,
                  count: indentsForStep(data.indents, candidate.id, data.steps).length,
                  active: candidate.id === stageId,
                })),
              },
            ]}
          />
        ) : undefined
      }
    >
      <PageHeader
        sticky
        title={step?.name ?? (data ? "Stage not found" : "Approval stage")}
        icon={GitMerge}
        breadcrumbs={[
          { label: projectName || "Project", href: `/project-management?project=${encodeURIComponent(mappingId)}` },
          { label: "Indent", href: context.indentHref() },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />

      <PmContent className="space-y-4">
        {failed || error ? (
          <PmLoadError
            message={`The indents at this stage could not be ${data ? "refreshed" : "loaded"}. ${error || "Check the internet and try again."}`}
            onRetry={failed ? retry : reload}
            retrying={isReloading}
          />
        ) : null}

        {!data ? (
          failed || error ? null : <RegisterSkeleton rows={4} />
        ) : !step ? (
          <PmStateCard
            icon={GitMerge}
            title="This stage no longer exists"
            text="It was removed from the approval workflow. Its indents are still in the register."
            action={
              <Button asChild>
                <Link href={context.indentHref("register")}>Open the register</Link>
              </Button>
            }
          />
        ) : (
          <>
            <StageBrief
              step={step}
              index={stepIndex}
              steps={data.steps}
              fallback="Check what is asked for and in what quantity, then choose an action."
              afterLast="Approved, BOQ reserved"
              effects={actions.map(({ name }) => ({ name, effect: effectOf(name, nextStep?.name) }))}
            />

            {waiting.length ? (
              <>
                <DprStatStrip label="At this stage">
                  <DprStat
                    label="Waiting here"
                    value={shown.length.toLocaleString("en-IN")}
                    detail={shown.length === waiting.length ? "at this stage" : `of ${waiting.length} at this stage`}
                    accent="#7c3aed"
                  />
                  <DprStat
                    label="For you"
                    value={mine.toLocaleString("en-IN")}
                    detail={mine ? "to act on" : "nothing to act on"}
                    accent="#0284c7"
                  />
                  <DprStat
                    label="Overdue"
                    value={overdue.toLocaleString("en-IN")}
                    detail={overdue ? "past the time allowed" : "all in time"}
                    accent="#e11d48"
                    valueClassName={overdue ? "text-rose-700" : undefined}
                  />
                  <DprStat
                    label="Value"
                    value={formatRupees(shown.reduce((sum, indent) => sum + indent.totalAmount, 0))}
                    detail="at budget rates"
                    accent="#059669"
                  />
                </DprStatStrip>

                <FilterBar
                  search={{
                    value: search,
                    onChange: (value) => {
                      setSearch(value);
                      toFirstPage();
                    },
                    placeholder: "Number, item, remark…",
                    label: "Search the indents at this stage by number, item, person or remark",
                  }}
                  activeCount={isMineOnly ? 1 : 0}
                  onClear={clearFilters}
                  summary={isReloading ? "Updating…" : `${shown.length} of ${waiting.length} indents`}
                >
                  <Select
                    value={isMineOnly ? "me" : "anybody"}
                    onValueChange={(value) => {
                      setIsMineOnly(value === "me");
                      toFirstPage();
                    }}
                  >
                    <SelectTrigger aria-label="Waiting for" className={FILTER_SELECT}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="anybody">Waiting for anybody</SelectItem>
                      <SelectItem value="me">Waiting for me</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select
                    value={sort}
                    onValueChange={(value) => {
                      setSort(value as StageSort);
                      toFirstPage();
                    }}
                  >
                    <SelectTrigger aria-label="Sort by" className={FILTER_SELECT}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SORTS.map((option) => (
                        <SelectItem key={option.key} value={option.key}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FilterBar>
              </>
            ) : null}

            <PmDataList
              dense
              className={ROW_DETAILS_FRAME}
              rows={paging.rows}
              columns={columns}
              onRowClick={(indent) => toggle(indent.id)}
              expandedIds={expandedIds}
              renderExpanded={(indent) => (
                <IndentDetails
                  indent={indent}
                  users={users}
                  now={loadedAt}
                  checks={checksOf(indent) ?? undefined}
                  onCancel={
                    canDelete
                      ? () => setCancelling((current) => ({ id: (current?.id ?? 0) + 1, indent }))
                      : undefined
                  }
                />
              )}
              empty={
                isFiltered && waiting.length ? (
                  <PmEmptyState
                    icon={GitMerge}
                    title={isMineOnly && !search.trim() ? "Nothing is waiting for you here" : "No indents match these filters"}
                    description="Clear the search and filter to see everything at this stage."
                    action={
                      <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                        Clear filters
                      </Button>
                    }
                  />
                ) : (
                  <PmEmptyState
                    icon={ListChecks}
                    title="Nothing is waiting at this stage"
                    description={
                      stepIndex === 0
                        ? "An indent comes here when it is submitted from the register."
                        : `An indent comes here once it is approved at ${data.steps[stepIndex - 1]?.name}.`
                    }
                    action={
                      <Button asChild variant="outline" size="sm">
                        <Link href={context.indentHref("register")}>Open the register</Link>
                      </Button>
                    }
                  />
                )
              }
              foot={
                <div className="px-3 py-2 sm:border-t sm:px-4">
                  <Pager {...paging.pager} />
                </div>
              }
            />
          </>
        )}
      </PmContent>

      {asked && question ? <StageActionDialog key={asked.id} question={question} /> : null}
      {assign.dialog}
      {cancelling ? (
        <CancelIndentDialog
          key={cancelling.id}
          projectId={projectId}
          projectName={projectName}
          mappingId={mappingId}
          indent={cancelling.indent}
          onDone={reload}
        />
      ) : null}
    </PmShell>
  );
}
