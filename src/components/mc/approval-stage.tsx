"use client";

/**
 * One stage of an approval: what it asks for, the requests waiting at it and for how long, and the
 * actions it allows to whoever they were sent to. The clearance stages and the inspection result
 * stages are both drawn by it; each page says what its own requests hold.
 *
 * Where an action takes a request is decided in `project-management-decision-stages.ts`, and saved by
 * the module's own `-approval.ts`. A few requests may be left of an earlier kind, for one BOQ item
 * instead of a whole document: `isDocument` tells them apart, because they go back to the first
 * stage where a document goes back to whoever submitted it.
 */

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { GitMerge, ListChecks } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  approvalResolvers,
  handover,
  stageActions,
  type StageAction,
} from "@/components/indent/approval-support";
import { ApprovalTrail } from "@/components/indent/approval-trail";
import { StageActionDialog, StageBrief } from "@/components/indent/stage-parts";
import { WaitingWith } from "@/components/indent/waiting-with";
import type { ApprovalLoad } from "@/components/mc/load-approvals";
import { RegisterSkeleton } from "@/components/mc/page-gate";
import { ExpandButton, RowDetails } from "@/components/mc/register-parts";
import type { ProjectLoad } from "@/components/mc/use-project-load";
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
import { PINNED_COLUMN } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useRequestAssign } from "@/components/workflow/use-request-assign";
import type { BackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import type { StageResolvers } from "@/lib/project-management-decision-requests";
import {
  needsReason,
  stageOutcome,
  type DecisionRequest,
  type StageOutcome,
} from "@/lib/project-management-decision-stages";
import { cleanText, plural } from "@/lib/project-management-mc-register";
import { byDeadline, deadlineState, formatMoment } from "@/lib/project-management-supply-deadline";
import { formatQuantity } from "@/lib/quantity-format";
import type { ActionLog, WorkflowStep } from "@/lib/types";
import { cn } from "@/lib/utils";

const ACTIONS = ["Approve", "Reject", "Needs Correction"] as const;
export type ApprovalAction = (typeof ACTIONS)[number];

/** What a clearance request and an inspection result request have in common. */
export interface StageRequest extends DecisionRequest {
  id: string;
  boqSlNo: string;
  description: string;
  poNumber: string;
  requestedByName: string;
  currentStepName: string;
  assignees: string[];
  deadline?: unknown;
  actionLogs: ActionLog[];
  /** What the approver rules go by. */
  totalAmount?: number;
}

/** What the actions bring for one kind of request. The first three complete "This …". */
export interface StageEffects {
  approveLast: string;
  reject: string;
  sendBack: string;
  /** Said once it is through. */
  approved: string;
  rejected: string;
}

export interface StageActionInput {
  action: ApprovalAction;
  comment: string;
  steps: WorkflowStep[];
  actor: { id: string; name: string };
  resolvers: StageResolvers;
}

/** Paging is offered once a stage has more than this waiting. */
const PAGE = 50;

export function ApprovalStage<Request extends StageRequest>({
  context,
  projectName,
  back,
  stageId,
  load,
  atStage,
  mayAct,
  words,
  isDocument,
  numberOf,
  effectsOf,
  notice,
  assigning,
  columns: ownColumns,
  details,
  facts,
  warnings,
  checkApproval,
  logDetails,
  recordIdOf = (request) => request.id,
  onAct,
}: {
  context: {
    globalProjectId: string;
    activityModule: string;
    stageHref: (stageId: string) => string;
    hubHref: string;
    registerHref: string;
  };
  projectName: string;
  back: BackNavigation;
  stageId: string;
  load: ProjectLoad<ApprovalLoad<Request>>;
  atStage: (requests: Request[], stageId: string, steps: WorkflowStep[]) => Request[];
  mayAct: (request: Request, userId: string) => boolean;
  words: {
    /** "Manufacturing Clearance". */
    module: string;
    /** "Clearance approval": heads the stages beside the page. */
    stages: string;
    gradient: string;
    /** "MC register". */
    register: string;
    /** Completes "Approve the …?": "clearance", "inspection result". */
    noun: string;
    /** Heads the first column: "MC no.". */
    number: string;
    /** Starts the action in the activity log: "MC Clearance". */
    logged: string;
    /** What to do at a stage set up without instructions. */
    brief: string;
    /** What the last approval brings, in a few words. */
    afterLast: string;
    empty: string;
  };
  /** False for a request of the earlier kind, about one BOQ item. */
  isDocument: (request: Request) => boolean;
  /** The document's number, or the item's. */
  numberOf: (request: Request) => string;
  effectsOf: (isDocument: boolean) => StageEffects;
  /** Over the list: what the person should know about the page itself. */
  notice?: ReactNode;
  /** Given to somebody else when nobody can act on it: the collection, and who may do that. */
  assigning: { collection: string; mayAssign: boolean };
  /** Between the time left and the status. */
  columns: readonly PmListColumn<Request>[];
  /** Under the row, after who it waits for. Drawn twice: nothing in it may have state or an `id`. */
  details: (request: Request) => ReactNode;
  /** In the question asked before an action. */
  facts: (request: Request) => Array<{ label: string; value: string }>;
  /** What to look at before approving. */
  warnings?: (request: Request) => string[];
  /** Asked right before an approval is saved; fails with the reason it cannot be. */
  checkApproval?: (request: Request, isLast: boolean) => Promise<void>;
  /** Kept in the activity log beside the item, the order and the stage. */
  logDetails?: (request: Request) => Record<string, unknown>;
  /** What the activity log keeps the action under, where the request is not the record itself. */
  recordIdOf?: (request: Request) => string;
  /** Applies an action. `itemsPending` when it is saved but the items' own statuses are not yet. */
  onAct: (request: Request, input: StageActionInput) => Promise<{ outcome: StageOutcome; itemsPending: boolean }>;
}) {
  const { toast } = useToast();
  const { user, users } = useAuth();
  const userId = user?.id ?? "";
  const { data } = load;
  const steps = useMemo(() => data?.steps ?? [], [data]);
  const loadedAt = data?.loadedAt ?? 0;

  const [search, setSearch] = useState("");
  const [isMineOnly, setIsMineOnly] = useState(false);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  /** The question last asked; `id` tells one from the next. */
  const [asked, setAsked] = useState<{
    id: number;
    request: Request;
    action: StageAction<ApprovalAction>;
  } | null>(null);

  const stepIndex = steps.findIndex((candidate) => candidate.id === stageId);
  const step = steps[stepIndex] as WorkflowStep | undefined;
  const actions = stageActions(step, ACTIONS);

  const waiting = useMemo(
    () => (data ? atStage(data.requests, stageId, data.steps).sort(byDeadline) : []),
    [data, atStage, stageId],
  );
  const typed = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = waiting.filter((request) => {
    if (isMineOnly && !mayAct(request, userId)) return false;
    const text = [
      numberOf(request),
      request.description,
      request.poNumber,
      request.requestedByName,
      ...facts(request).map((fact) => fact.value),
    ]
      .map(cleanText)
      .join(" ")
      .toLowerCase();
    return typed.every((word) => text.includes(word));
  });
  const paging = usePaging(shown, PAGE);
  const toFirstPage = () => paging.pager.onPage(1);
  const assign = useRequestAssign<Request>({
    ...assigning,
    projectId: context.globalProjectId,
    projectName,
    activityModule: context.activityModule,
    activityAction: `${words.logged} Assign`,
    steps,
    stageId,
    describe: (request) => ({
      record: numberOf(request) || request.description || "this request",
      about: numberOf(request) ? request.description : undefined,
      amount: request.totalAmount,
    }),
    onChanged: load.reload,
  });
  const clearFilters = () => {
    setSearch("");
    setIsMineOnly(false);
    toFirstPage();
  };
  const toggle = (id: string) =>
    setExpandedIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const subject = (request: Request) =>
    isDocument(request)
      ? `${words.noun} ${numberOf(request)}`
      : `${words.noun} of ${request.boqSlNo ? `item ${request.boqSlNo}` : request.description || "this item"}`;

  /** What an action does here: said behind the tip, and again before it is confirmed. */
  const effectOf = (action: ApprovalAction, request: Request | null): string => {
    const effects = effectsOf(!request || isDocument(request));
    if (action === "Reject") return effects.reject;
    if (action === "Needs Correction") return effects.sendBack;
    const outcome = stageOutcome(action, request ?? { currentStepIndex: stepIndex }, steps);
    return outcome.kind === "next" ? `sends it on to ${steps[outcome.index].name}.` : effects.approveLast;
  };
  const asksForReason = (request: Request, { name, requiresComment }: StageAction<ApprovalAction>): boolean =>
    requiresComment || (isDocument(request) && needsReason(name));

  const act = async (request: Request, action: ApprovalAction, comment: string) => {
    if (!user || !step) throw new Error("You have been signed out. Sign in again, then retry.");
    if (!navigator.onLine) {
      throw new Error("There is no internet connection, so nothing was saved. Try again once you are connected.");
    }
    const resolvers = approvalResolvers(context.globalProjectId, request.totalAmount ?? 0);
    let outcome: StageOutcome;
    let itemsPending: boolean;
    try {
      if (action === "Approve") {
        await checkApproval?.(request, stageOutcome(action, request, steps).kind === "approved");
      }
      ({ outcome, itemsPending } = await onAct(request, {
        action,
        comment,
        steps,
        actor: { id: user.id, name: user.name },
        resolvers,
      }));
    } catch (error) {
      // Most likely somebody else acted on it first: the list behind the question catches up.
      load.reload();
      throw error;
    }

    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: context.activityModule,
      action: `${words.logged} ${action}`,
      recordId: recordIdOf(request),
      recordRef: numberOf(request) || request.description,
      details: {
        project: projectName,
        ...(request.boqSlNo ? { boqSlNo: request.boqSlNo } : {}),
        poNumber: request.poNumber,
        stage: step.name,
        ...logDetails?.(request),
        ...(comment ? { comment } : {}),
      },
    });

    const effects = effectsOf(isDocument(request));
    const item = numberOf(request) || request.description;
    if (outcome.kind === "rejected") {
      toast({ title: `${item} rejected`, description: effects.rejected });
    } else if (outcome.kind === "approved") {
      toast({
        title: `${item} approved`,
        description: `${effects.approved}${
          itemsPending
            ? ` The item statuses were not updated with it: “Rebuild balances” on the ${words.register} brings them up to date.`
            : ""
        }`,
      });
    } else if (outcome.kind === "sentBack") {
      toast({
        title: `${item} sent back for correction`,
        description: `It is with ${request.requestedByName || "whoever submitted it"} now.`,
      });
    } else {
      const next = handover(steps[outcome.index]?.name ?? "the next stage", resolvers.assigned(), users);
      toast({
        title: next.hasNobody
          ? "Saved, but nobody is set to act on it next"
          : action === "Approve"
            ? `${item} approved at this stage`
            : `${item} sent back for correction`,
        description: next.text,
        variant: next.hasNobody ? "destructive" : undefined,
      });
    }
    load.reload();
  };

  const columns: PmListColumn<Request>[] = [
    {
      header: "Details",
      className: "w-10",
      // On a phone the card's own button does this.
      mobile: "omit",
      cell: (request) => (
        <ExpandButton
          isOpen={expandedIds.has(request.id)}
          label={`the details of the ${subject(request)}`}
          onToggle={() => toggle(request.id)}
        />
      ),
    },
    {
      header: words.number,
      className: "whitespace-nowrap font-medium",
      mobile: "title",
      cell: (request) => numberOf(request) || "—",
    },
    {
      header: "Item",
      mobile: "title",
      cell: (request) => (
        <span
          className="block truncate sm:max-w-[12rem] 2xl:max-w-[16rem] min-[1900px]:max-w-[22rem]"
          title={request.description || undefined}
        >
          {request.description || "—"}
        </span>
      ),
    },
    {
      header: "Time left",
      className: "whitespace-nowrap",
      mobile: "aside",
      cell: (request) => {
        const due = deadlineState(request.deadline, loadedAt);
        if (!due) return <span className="text-muted-foreground">No deadline</span>;
        return (
          <span
            className={cn(
              due.isOverdue ? "font-medium text-rose-700" : due.isSoon ? "font-medium text-amber-800" : "",
            )}
            title={`Due ${formatMoment(request.deadline)}`}
          >
            {due.text}
          </span>
        );
      },
    },
    ...ownColumns,
    {
      header: "Status",
      className: "min-[640px]:max-[1699px]:hidden",
      cell: (request) => <StatusBadge status={request.status} />,
    },
    {
      header: "Actions",
      align: "right",
      className: PINNED_COLUMN,
      mobile: "footer",
      cell: (request) => {
        const isOpen = expandedIds.has(request.id);
        return (
          <div
            className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:flex-nowrap sm:gap-1"
            onClick={(event) => event.stopPropagation()}
          >
            {mayAct(request, userId) ? (
              actions.map((action) => (
                <Button
                  key={action.name}
                  type="button"
                  size="sm"
                  className="sm:h-8"
                  variant={action.name === "Approve" ? "default" : "outline"}
                  onClick={() => setAsked((current) => ({ id: (current?.id ?? 0) + 1, request, action }))}
                >
                  {action.name === "Needs Correction" ? "Send back" : action.name}
                </Button>
              ))
            ) : (
              assign.waitingWith(request)
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="sm:hidden"
              aria-expanded={isOpen}
              onClick={() => toggle(request.id)}
            >
              {isOpen ? "Hide details" : "Show details"}
            </Button>
          </div>
        );
      },
    },
  ];

  const mine = shown.filter((request) => mayAct(request, userId)).length;
  const overdue = shown.filter((request) => deadlineState(request.deadline, loadedAt)?.isOverdue).length;
  const sentBack = shown.filter((request) => request.status === "Needs Correction").length;
  const isFiltered = isMineOnly || search.trim() !== "";

  const question = asked && {
    title: `${asked.action.name === "Needs Correction" ? "Send back" : asked.action.name} the ${subject(asked.request)}?`,
    consequence: `This ${effectOf(asked.action.name, asked.request)}`,
    facts: facts(asked.request),
    warning: asked.action.name === "Approve" ? warnings?.(asked.request) : undefined,
    confirmLabel: asked.action.name === "Needs Correction" ? "Send back" : asked.action.name,
    requiresComment: asksForReason(asked.request, asked.action),
    commentAdvice:
      asked.action.name === "Needs Correction"
        ? "Without a comment nobody will know what to correct."
        : asked.action.name === "Reject"
          ? "Without a comment the reason is not on record."
          : undefined,
    destructive: asked.action.name === "Reject",
    onConfirm: (comment: string) => act(asked.request, asked.action.name, comment),
  };

  return (
    <PmShell
      sidebar={
        data ? (
          <PmSidebar
            title={words.stages}
            subtitle={projectName}
            icon={GitMerge}
            gradient={words.gradient}
            groups={[
              {
                label: "Stages",
                links: steps.map((candidate, index) => ({
                  href: context.stageHref(candidate.id),
                  label: candidate.name,
                  icon: GitMerge,
                  color: pmAccent(index).color,
                  bg: pmAccent(index).bg,
                  count: atStage(data.requests, candidate.id, steps).length,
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
        breadcrumbs={[{ label: projectName || "Project" }, { label: words.module, href: context.hubHref }]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />

      <PmContent className="space-y-4">
        {load.error ? (
          <PmLoadError
            message={
              data
                ? `This stage could not be read again, so what you see may be out of date. ${load.error}`
                : `This stage could not be read. ${load.error}`
            }
            onRetry={load.reload}
            retrying={load.isReloading}
          />
        ) : null}
        {step ? notice : null}

        {!data ? (
          load.error ? null : (
            <RegisterSkeleton rows={4} />
          )
        ) : !step ? (
          <PmStateCard
            icon={GitMerge}
            title="This stage no longer exists"
            text="It was taken out of the approval workflow. The stages in use now are on the dashboard."
            action={
              <Button asChild>
                <Link href={context.hubHref}>Open {words.module}</Link>
              </Button>
            }
          />
        ) : (
          <>
            <StageBrief
              step={step}
              index={stepIndex}
              steps={steps}
              fallback={words.brief}
              afterLast={words.afterLast}
              effects={actions.map(({ name }) => ({
                name: name === "Needs Correction" ? "Send back" : name,
                effect: effectOf(name, null),
              }))}
            />

            {waiting.length ? (
              <>
                <DprStatStrip label="At this stage" columns={sentBack ? 4 : 3}>
                  <DprStat
                    label="Waiting here"
                    value={formatQuantity(shown.length)}
                    detail={shown.length === waiting.length ? "at this stage" : `of ${waiting.length} at this stage`}
                    accent="#7c3aed"
                  />
                  <DprStat
                    label="For you"
                    value={formatQuantity(mine)}
                    detail={mine ? "to act on" : "nothing to act on"}
                    accent="#0284c7"
                  />
                  <DprStat
                    label="Overdue"
                    value={formatQuantity(overdue)}
                    detail={overdue ? "past the time allowed" : "all in time"}
                    accent="#e11d48"
                    valueClassName={overdue ? "text-rose-700" : undefined}
                  />
                  {sentBack ? (
                    <DprStat
                      label="Sent back"
                      value={formatQuantity(sentBack)}
                      detail="to be corrected"
                      accent="#d97706"
                    />
                  ) : null}
                </DprStatStrip>
                <FilterBar
                  search={{
                    value: search,
                    onChange: (value) => {
                      setSearch(value);
                      toFirstPage();
                    },
                    placeholder: "Number, item, person…",
                    label: "Search the requests at this stage by number, item, purchase order or person",
                  }}
                  activeCount={isMineOnly ? 1 : 0}
                  onClear={clearFilters}
                  summary={load.isReloading ? "Updating…" : `${shown.length} of ${plural(waiting.length, "request")}`}
                >
                  <Select
                    value={isMineOnly ? "me" : "anybody"}
                    onValueChange={(value) => {
                      setIsMineOnly(value === "me");
                      toFirstPage();
                    }}
                  >
                    <SelectTrigger aria-label="Waiting for" className="gap-2 text-left sm:max-w-[14rem]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="anybody">Waiting for anybody</SelectItem>
                      <SelectItem value="me">Waiting for me</SelectItem>
                    </SelectContent>
                  </Select>
                </FilterBar>
              </>
            ) : null}

            <PmDataList
              dense
              rows={paging.rows}
              columns={columns}
              onRowClick={(request) => toggle(request.id)}
              expandedIds={expandedIds}
              renderExpanded={(request) => (
                <RowDetails>
                  <WaitingWith
                    stage={request.currentStepName || step.name}
                    assignees={request.assignees}
                    deadline={request.deadline}
                    users={users}
                    now={loadedAt}
                  />
                  {details(request)}
                  {request.actionLogs.length ? (
                    <section className="space-y-1.5">
                      <h3 className="text-xs font-semibold text-muted-foreground">What has happened so far</h3>
                      <ApprovalTrail logs={request.actionLogs} />
                    </section>
                  ) : null}
                </RowDetails>
              )}
              empty={
                isFiltered && waiting.length ? (
                  <PmEmptyState
                    icon={GitMerge}
                    title={isMineOnly && !search.trim() ? "Nothing is waiting for you here" : "No request matches"}
                    description="Clear the search and the filter to see everything at this stage."
                    action={
                      <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                        Clear search and filter
                      </Button>
                    }
                  />
                ) : (
                  <PmEmptyState
                    icon={ListChecks}
                    title="Nothing is waiting at this stage"
                    description={words.empty}
                    action={
                      <Button asChild variant="outline" size="sm">
                        <Link href={context.registerHref}>Open the {words.register}</Link>
                      </Button>
                    }
                  />
                )
              }
            />
            {shown.length > PAGE ? <Pager {...paging.pager} /> : null}
          </>
        )}
      </PmContent>

      {asked && question ? <StageActionDialog key={asked.id} question={question} /> : null}
      {assign.dialog}
    </PmShell>
  );
}
