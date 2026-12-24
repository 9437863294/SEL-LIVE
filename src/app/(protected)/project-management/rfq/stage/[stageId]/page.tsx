"use client";

/**
 * One stage of the RFQ award approval: what it asks for, the awards waiting at it, and the actions
 * it allows to whoever they were sent to.
 *
 * Approving the last configured stage is what creates the purchase order; every earlier approval
 * just moves the award on. The transition and the order are in project-management-rfq-award-entries.ts,
 * so this screen never decides them.
 *
 * Each award is checked against the quotes as they are now, item by item: the question an approver
 * has to answer is whether somebody asked less for the same thing.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { ChevronDown, ChevronRight, GitMerge, ListChecks } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import {
  approvalResolvers,
  handover,
  stageActions,
  type StageAction,
} from "@/components/indent/approval-support";
import { RegisterSkeleton } from "@/components/indent/register-skeleton";
import { StageActionDialog, StageBrief, TimeLeft } from "@/components/indent/stage-parts";
import { ACTIONS_COLUMN, CELL_LINK, FILTER_SELECT, ROW_DETAILS_FRAME } from "@/components/indent/table-parts";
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
import { AwardDetails } from "@/components/rfq/award-details";
import { loadAwardSteps, loadAwards, loadRfqQuotes } from "@/components/rfq/load-rfqs";
import { RFQ_GRADIENT, RfqAccessDenied, RfqProjectNotFound } from "@/components/rfq/rfq-page-shell";
import { useProjectManagementRfqContext } from "@/components/rfq/use-rfq-host-context";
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
import { todayIso } from "@/lib/iso-date";
import { timestampMillis } from "@/lib/project-management-indent-register";
import { payableLabel } from "@/lib/project-management-po-commercial";
import { actOnRfqAward } from "@/lib/project-management-rfq-award-entries";
import { isRfqEnded } from "@/lib/project-management-rfq-closing";
import { awardOutcome, checkAward, type AwardCheck } from "@/lib/project-management-rfq-comparison";
import {
  isAwardInApproval,
  matchesAwardSearch,
  rivalAwards,
  type RfqRecord,
} from "@/lib/project-management-rfq-register";
import { awardCautions } from "@/lib/project-management-rfq-terms";
import {
  RFQ_AWARD_APPROVAL_COLLECTION,
  RFQ_AWARD_ACTIONS,
  RFQ_PERMISSION_RESOURCE,
  canActOnRfqAward,
  rfqAwardsForStep,
  type RfqAwardAction,
  type RfqAwardApproval,
} from "@/lib/project-management-rfq-workflow";
import { byDeadline, deadlineState, endedLine, formatMoment } from "@/lib/project-management-supply-deadline";
import { formatRupees } from "@/lib/project-management-supply-money";
import type { RfqQuote } from "@/lib/rfq";
import type { WorkflowStep } from "@/lib/types";

const SHOWS = [
  { key: "all", label: "All requests" },
  { key: "me", label: "Waiting for me" },
  { key: "sent-back", label: "Sent back for correction" },
] as const;
type Shows = (typeof SHOWS)[number]["key"];

const SORTS = [
  { key: "due", label: "Due first" },
  { key: "oldest", label: "Requested first" },
  { key: "value", label: "Highest value" },
] as const;
type StageSort = (typeof SORTS)[number]["key"];

const compareBy: Record<StageSort, (left: RfqAwardApproval, right: RfqAwardApproval) => number> = {
  // One sent back is waiting for the buyer, not for this stage: its deadline does not count.
  due: (left, right) =>
    Number(isAwardInApproval(right)) - Number(isAwardInApproval(left)) || byDeadline(left, right),
  oldest: (left, right) => timestampMillis(left.createdAt) - timestampMillis(right.createdAt),
  value: (left, right) => right.totalAmount - left.totalAmount,
};

interface StageData {
  awards: RfqAwardApproval[];
  steps: WorkflowStep[];
  /** The RFQs behind this stage's awards, with their quotes. One that could not be read is missing. */
  rfqs: ReadonlyMap<string, { rfq: RfqRecord; quotes: RfqQuote[] }>;
  today: string;
}

async function loadStage(projectId: string, stageId: string): Promise<StageData> {
  const [awards, steps] = await Promise.all([loadAwards(projectId), loadAwardSteps()]);
  const rfqs = new Map<string, { rfq: RfqRecord; quotes: RfqQuote[] }>();
  await Promise.all(
    [...new Set(rfqAwardsForStep(awards, stageId, steps).map((award) => award.rfqId))].map(async (rfqId) => {
      try {
        const found = await loadRfqQuotes(projectId, rfqId);
        if (found) rfqs.set(rfqId, found);
      } catch (error) {
        // The award can still be reviewed; its check says it was not made.
        console.error("Failed to read the RFQ behind an award:", error);
      }
    }),
  );
  return { awards, steps, rfqs, today: todayIso() };
}

/** What each action does, where an approval at this stage would send the award. */
const effectOf = (action: RfqAwardAction, nextStage: string | undefined): string => {
  if (action === "Reject") return "closes the request. Its items can be awarded again from the RFQ.";
  if (action === "Needs Correction") {
    return "returns it to whoever asked. They choose again on the RFQ and send a new request.";
  }
  return nextStage
    ? `sends it on to ${nextStage}.`
    : "approves the award and creates a draft purchase order. Its items can then no longer go to another vendor.";
};

export default function RfqAwardStagePage() {
  const stageId = String(useParams()?.stageId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  return <RfqAwardStage key={`${mappingId}/${stageId}`} mappingId={mappingId} stageId={stageId} />;
}

function RfqAwardStage({ mappingId, stageId }: { mappingId: string; stageId: string }) {
  const { toast } = useToast();
  const { user, users } = useAuth();
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const { context, notFound, failed, retry, projectName, globalProjectName } =
    useProjectManagementRfqContext(mappingId);
  const back = useBackNavigation(context.rfqHref(), { fallbackLabel: "Back to RFQ" });

  const canView = can("View", RFQ_PERMISSION_RESOURCE);
  const projectId = context.globalProjectId;
  const userId = user?.id ?? "";

  const { data, error, isReloading, loadedAt, reload } = useProjectData(
    !isAuthLoading && canView ? projectId : "",
    () => loadStage(projectId, stageId),
  );

  const [search, setSearch] = useState("");
  const [shows, setShows] = useState<Shows>("all");
  const [sort, setSort] = useState<StageSort>("due");
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  /** The question last asked; `id` tells one from the next. */
  const [asked, setAsked] = useState<{
    id: number;
    award: RfqAwardApproval;
    action: StageAction<RfqAwardAction>;
  } | null>(null);

  const stepIndex = data?.steps.findIndex((candidate) => candidate.id === stageId) ?? -1;
  const step = data?.steps[stepIndex];
  const nextStep = data?.steps[stepIndex + 1];
  const actions = stageActions(step, RFQ_AWARD_ACTIONS);

  const waiting = useMemo(
    () => (data ? rfqAwardsForStep(data.awards, stageId, data.steps) : []),
    [data, stageId],
  );
  /** Each award against the lowest rate quoted for its items; none where the quotes could not be read. */
  const checks = useMemo(() => {
    const byAward = new Map<string, AwardCheck>();
    for (const award of waiting) {
      const quotes = data?.rfqs.get(award.rfqId)?.quotes;
      if (quotes) byAward.set(award.id, checkAward(award.items, quotes));
    }
    return byAward;
  }, [data, waiting]);
  const shown = useMemo(
    () =>
      waiting
        .filter(
          (award) =>
            (shows === "all" ||
              (shows === "sent-back"
                ? !isAwardInApproval(award)
                : isAwardInApproval(award) && canActOnRfqAward(award, userId))) &&
            matchesAwardSearch(award, search),
        )
        .sort(compareBy[sort]),
    [waiting, shows, userId, search, sort],
  );
  const paging = usePaging(shown);
  const toFirstPage = () => paging.pager.onPage(1);
  const assign = useRequestAssign<RfqAwardApproval>({
    mayAssign: can("Edit Settings", RFQ_PERMISSION_RESOURCE),
    projectId,
    projectName,
    collection: RFQ_AWARD_APPROVAL_COLLECTION,
    activityModule: context.activityModule,
    activityAction: "Assign RFQ Award",
    steps: data?.steps ?? [],
    stageId,
    describe: (award) => ({
      record: `the award of ${award.rfqNumber}`,
      about: award.vendorName,
      amount: award.totalAmount,
    }),
    onChanged: reload,
  });

  const clearFilters = () => {
    setSearch("");
    setShows("all");
    toFirstPage();
  };

  const toggle = (awardId: string) =>
    setExpandedIds((current) => {
      const next = new Set(current);
      if (!next.delete(awardId)) next.add(awardId);
      return next;
    });

  const act = async (award: RfqAwardApproval, action: RfqAwardAction, comment: string) => {
    if (!user || !data || !step) throw new Error("You have been signed out. Sign in again, then retry.");
    const resolvers = approvalResolvers(projectId, award.totalAmount);
    let result: Awaited<ReturnType<typeof actOnRfqAward>>;
    try {
      result = await actOnRfqAward({
        globalProjectId: projectId,
        projectMappingId: mappingId,
        projectManagementProjectName: projectName,
        globalProjectName,
        approvalId: award.id,
        seen: { status: award.status, currentStepIndex: award.currentStepIndex },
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
      action: `RFQ Award ${action}`,
      recordId: award.rfqId,
      recordRef: award.rfqNumber,
      details: {
        project: projectName,
        rfqNumber: award.rfqNumber,
        vendor: award.vendorName,
        stage: step.name,
        totalAmount: award.totalAmount,
        ...(result.order ? { poNumber: result.order.poNumber } : {}),
      },
    });

    if (result.order) {
      toast({
        title: "Award approved",
        description: `${result.order.poNumber} is ready as a draft purchase order for ${award.vendorName}.`,
      });
    } else if (result.orderError) {
      toast({
        title: "Award approved, but no purchase order was made",
        description: `${result.orderError} Items still open can be ordered from Purchase Orders, New purchase order, “From RFQ quotes”.`,
        variant: "destructive",
      });
    } else if (action === "Reject") {
      toast({
        title: "Award rejected",
        description: `The request for ${award.vendorName} is closed. Its items can be awarded again on ${award.rfqNumber}.`,
      });
    } else if (action === "Needs Correction") {
      toast({
        title: "Award sent back",
        description: `${award.requestedByName || "Whoever asked"} can choose again on ${award.rfqNumber} and send a new request.`,
      });
    } else {
      const next = handover(nextStep?.name ?? "the next stage", resolvers.assigned(), users);
      toast({
        title: next.hasNobody ? "Approved, but nobody is set to act on it next" : "Award approved at this stage",
        description: `${award.rfqNumber}, ${award.vendorName}: ${next.text}`,
        variant: next.hasNobody ? "destructive" : undefined,
      });
    }
    reload();
  };

  const columns: PmListColumn<RfqAwardApproval>[] = [
    {
      header: "Items",
      className: "w-16",
      // On a phone the card's own "Show items" button does this.
      mobile: "omit",
      cell: (award) => {
        const isOpen = expandedIds.has(award.id);
        const Chevron = isOpen ? ChevronDown : ChevronRight;
        return (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1 px-2 tabular-nums"
            aria-expanded={isOpen}
            aria-label={`${isOpen ? "Hide" : "Show"} the items of ${award.rfqNumber} for ${award.vendorName}, ${award.items.length} in all`}
            onClick={(event) => {
              event.stopPropagation();
              toggle(award.id);
            }}
          >
            <Chevron className="h-4 w-4" aria-hidden="true" />
            {award.items.length}
          </Button>
        );
      },
    },
    {
      header: "Vendor",
      mobile: "title",
      cell: (award) => (
        <span className="line-clamp-2 min-w-[8rem] max-w-[16rem] break-words font-medium" title={award.vendorName}>
          {award.vendorName}
        </span>
      ),
    },
    {
      header: "RFQ",
      className: "whitespace-nowrap",
      cell: (award) => (
        <Link
          href={context.rfqHref(award.rfqId)}
          className={CELL_LINK}
          title={`Open ${award.rfqNumber} and compare its quotes`}
          onClick={(event) => event.stopPropagation()}
        >
          {award.rfqNumber || "Open"}
        </Link>
      ),
    },
    {
      header: "Time left",
      className: "whitespace-nowrap",
      mobile: "aside",
      cell: (award) =>
        isAwardInApproval(award) ? (
          <TimeLeft deadline={award.deadline} now={loadedAt} />
        ) : (
          <span className="font-medium text-amber-800 max-sm:text-sm">Sent back</span>
        ),
    },
    {
      header: "Value",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (award) => <span className="font-medium">{formatRupees(award.totalAmount)}</span>,
    },
    {
      header: "Above lowest",
      align: "right",
      className: "whitespace-nowrap tabular-nums",
      cell: (award) => {
        const check = checks.get(award.id);
        if (!check) return <span className="text-muted-foreground">Not checked</span>;
        if (!check.lowest.size) return <span className="text-muted-foreground">No quotes</span>;
        return check.itemsAboveLowest ? (
          <span className="font-medium text-amber-800">
            {formatRupees(check.extraCost)} ({check.extraPct.toLocaleString("en-IN", { maximumFractionDigits: 1 })}%)
          </span>
        ) : (
          <span className="font-medium text-emerald-700">At the lowest</span>
        );
      },
    },
    {
      header: "Requested by",
      cell: (award) => (
        <span className="block max-w-[10rem] truncate" title={award.requestedByName || undefined}>
          {award.requestedByName || "—"}
        </span>
      ),
    },
    {
      header: "Requested on",
      className: "hidden whitespace-nowrap 2xl:table-cell",
      cell: (award) => formatMoment(award.createdAt),
    },
    {
      header: "Actions",
      className: ACTIONS_COLUMN,
      mobile: "footer",
      cell: (award) => {
        const isOpen = expandedIds.has(award.id);
        return (
          <div
            className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:flex-nowrap sm:gap-1"
            onClick={(event) => event.stopPropagation()}
          >
            {canActOnRfqAward(award, userId) ? (
              actions.map((action) => (
                <Button
                  key={action.name}
                  type="button"
                  size="sm"
                  className="sm:h-8"
                  variant={action.name === "Approve" && isAwardInApproval(award) ? "default" : "outline"}
                  onClick={() => setAsked((current) => ({ id: (current?.id ?? 0) + 1, award, action }))}
                >
                  {action.name}
                </Button>
              ))
            ) : (
              assign.waitingWith(award)
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="sm:hidden"
              aria-expanded={isOpen}
              onClick={() => toggle(award.id)}
            >
              {isOpen ? "Hide items" : `Show items (${award.items.length})`}
            </Button>
          </div>
        );
      },
    },
  ];

  if (!isAuthLoading && !canView) {
    return <RfqAccessDenied title="Award approval" description="You do not have permission to view RFQs. Ask an administrator to give you access." />;
  }
  if (notFound && !failed) {
    return <RfqProjectNotFound description="Choose a project to see the awards waiting for approval." href="/project-management" />;
  }

  const inApproval = shown.filter(isAwardInApproval);
  const sentBack = shown.length - inApproval.length;
  const overdue = inApproval.filter((award) => deadlineState(award.deadline, loadedAt)?.isOverdue).length;
  const mine = inApproval.filter((award) => canActOnRfqAward(award, userId)).length;
  const isFiltered = shows !== "all" || search.trim() !== "";

  const warningsFor = (award: RfqAwardApproval): string[] => {
    const found = data?.rfqs.get(award.rfqId);
    const ordered = award.items.filter((item) =>
      found?.rfq.items.some((entry) => entry.rfqItemId === item.rfqItemId && entry.poId),
    ).length;
    const rivals = rivalAwards(award, data?.awards ?? []);
    if (found && isRfqEnded(found.rfq.status)) {
      return [`${endedLine(found.rfq.status, found.rfq.closedByName, found.rfq.closedAt)}. An award on it can only be rejected.`];
    }
    return [
      isAwardInApproval(award)
        ? ""
        : "This request was sent back for correction. If a new one has come in for the same items, reject this one instead.",
      found ? "" : "The quotes could not be read, so the rates were not checked. Open the RFQ and compare them yourself.",
      ordered
        ? `${ordered === 1 ? "1 item is" : `${ordered} items are`} already on another purchase order, so approving this will not create one. Reject it, and award the items still open from the RFQ.`
        : "",
      rivals.length
        ? `Some of these items are also waiting for approval for ${[...new Set(rivals.map((rival) => rival.vendorName))].join(" and ")}. Only the request approved first gets a purchase order.`
        : "",
      ...(found && data
        ? awardCautions({ vendorId: award.vendorId, items: award.items, quotes: found.quotes, today: data.today })
        : []),
    ].filter(Boolean);
  };

  /** With the discount, charges and GST of the quote, as the purchase order will have them. */
  const outcome = asked && awardOutcome(asked.award, data?.rfqs.get(asked.award.rfqId)?.quotes ?? null).value;
  const question = asked && {
    title: `${asked.action.name === "Needs Correction" ? "Send back" : asked.action.name} the award to ${asked.award.vendorName}?`,
    consequence: {
      Approve: nextStep
        ? `It goes on to ${nextStep.name}.`
        : "This is the last stage. The award is approved, a draft purchase order is created, and its items can no longer go to another vendor.",
      Reject: `The request is closed. Its items can be awarded again on ${asked.award.rfqNumber}.`,
      "Needs Correction": `${asked.award.requestedByName || "Whoever asked"} sees your comment on ${asked.award.rfqNumber}, chooses again and sends a new request.`,
    }[asked.action.name],
    facts: [
      { label: "RFQ", value: asked.award.rfqNumber || "—" },
      { label: "Value", value: formatRupees(asked.award.totalAmount) },
      ...(outcome?.hasTerms
        ? [{ label: payableLabel(outcome.gstPct), value: formatRupees(outcome.payable) }]
        : []),
      { label: "Items", value: String(asked.award.items.length) },
      { label: "Requested by", value: asked.award.requestedByName || "—" },
    ],
    warning: asked.action.name === "Approve" ? warningsFor(asked.award) : undefined,
    confirmLabel: asked.action.name === "Needs Correction" ? "Send back" : asked.action.name,
    requiresComment: asked.action.requiresComment,
    commentAdvice:
      asked.action.name === "Needs Correction"
        ? "Without a comment they will not know what to correct."
        : asked.action.name === "Reject"
          ? "Without a comment the reason is not on record."
          : undefined,
    destructive: asked.action.name === "Reject",
    onConfirm: (comment: string) => act(asked.award, asked.action.name, comment),
  };

  return (
    <PmShell
      sidebar={
        data ? (
          <PmSidebar
            title="Award approval"
            subtitle={projectName}
            icon={GitMerge}
            gradient={RFQ_GRADIENT}
            groups={[
              {
                label: "Stages",
                links: data.steps.map((candidate, index) => ({
                  href: context.rfqHref(`stage/${candidate.id}`),
                  label: candidate.name,
                  icon: GitMerge,
                  color: pmAccent(index).color,
                  bg: pmAccent(index).bg,
                  count: rfqAwardsForStep(data.awards, candidate.id, data.steps).length,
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
          { label: "RFQ", href: context.rfqHref() },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />

      <PmContent className="space-y-4">
        {failed || error ? (
          <PmLoadError
            message={`The awards at this stage could not be ${data ? "refreshed" : "loaded"}. ${error || "Check the internet and try again."}`}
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
            text="It was removed from the approval workflow. The awards sent for approval are still listed on their RFQs."
            action={
              <Button asChild>
                <Link href={context.rfqHref("register")}>Open the register</Link>
              </Button>
            }
          />
        ) : (
          <>
            <StageBrief
              step={step}
              index={stepIndex}
              steps={data.steps}
              fallback="Check the vendor and the rates against the other quotes, then choose an action."
              afterLast="Draft purchase order"
              effects={actions.map(({ name }) => ({ name, effect: effectOf(name, nextStep?.name) }))}
            />

            {waiting.length ? (
              <>
                <DprStatStrip label="At this stage">
                  <DprStat
                    label="Waiting here"
                    value={inApproval.length.toLocaleString("en-IN")}
                    detail={sentBack ? `and ${sentBack} sent back` : "at this stage"}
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
                    value={formatRupees(inApproval.reduce((sum, award) => sum + award.totalAmount, 0))}
                    detail="quantity × rate, without GST"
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
                    placeholder: "Vendor, RFQ number, item…",
                    label: "Search the awards at this stage by vendor, RFQ number, item or person",
                  }}
                  activeCount={shows === "all" ? 0 : 1}
                  onClear={clearFilters}
                  summary={isReloading ? "Updating…" : `${shown.length} of ${waiting.length} awards`}
                >
                  <Select
                    value={shows}
                    onValueChange={(value) => {
                      setShows(value as Shows);
                      toFirstPage();
                    }}
                  >
                    <SelectTrigger aria-label="Show" className={FILTER_SELECT}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SHOWS.map((option) => (
                        <SelectItem key={option.key} value={option.key}>
                          {option.label}
                        </SelectItem>
                      ))}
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
              onRowClick={(award) => toggle(award.id)}
              expandedIds={expandedIds}
              renderExpanded={(award) => {
                const found = data.rfqs.get(award.rfqId);
                return (
                  <AwardDetails
                    award={award}
                    rfqItems={found?.rfq.items ?? []}
                    quotes={found?.quotes ?? null}
                    users={users}
                    now={loadedAt}
                  />
                );
              }}
              empty={
                isFiltered && waiting.length ? (
                  <PmEmptyState
                    icon={GitMerge}
                    title={shows === "me" && !search.trim() ? "Nothing is waiting for you here" : "No awards match these filters"}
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
                        ? "An award comes here when it is sent for approval from an RFQ."
                        : `An award comes here once it is approved at ${data.steps[stepIndex - 1]?.name}.`
                    }
                    action={
                      <Button asChild variant="outline" size="sm">
                        <Link href={context.rfqHref("register")}>Open the register</Link>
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
    </PmShell>
  );
}
