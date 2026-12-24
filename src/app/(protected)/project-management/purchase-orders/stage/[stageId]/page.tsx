"use client";

/**
 * One stage of the approval to issue a purchase order: what it asks for, the orders waiting at it,
 * and the actions it allows to whoever they were sent to.
 *
 * Approving the last configured stage is what issues the order, which is when it becomes a
 * commitment everywhere downstream. The exceptions the buyer asks to have accepted are counted on
 * the row and spelled out under it, because accepting them is the substance of the decision. The
 * transition itself is in project-management-po-entries.ts; this screen never decides it.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { AlertTriangle, ChevronDown, ChevronRight, GitMerge, ListChecks, SearchX, Settings } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { assigneeNames, stageActions } from "@/components/indent/approval-support";
import { StageBrief } from "@/components/indent/stage-parts";
import { useProjectData } from "@/components/indent/use-project-data";
import { loadPoStage } from "@/components/po/load-po-stage";
import { PoOrderLink } from "@/components/po/po-order-link";
import { PO_GRADIENT } from "@/components/po/po-page-shell";
import { PoListSkeleton, PoScreen } from "@/components/po/po-screen";
import { PoStageRequest } from "@/components/po/po-stage-request";
import { poIssueActionEffect, usePoIssueAction } from "@/components/po/use-po-issue-action";
import { poTrail, useProjectManagementPoContext, type PmPoContextState } from "@/components/po/use-po-host-context";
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
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { PINNED_COLUMN, ROW_BUTTON } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { FilterBar } from "@/components/shared/filter-bar";
import { PageHeader } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useBackNavigation, type BackNavigation } from "@/hooks/use-back-navigation";
import { useAuthorization } from "@/hooks/useAuthorization";
import { formatIsoDate } from "@/lib/iso-date";
import { payableLabel } from "@/lib/project-management-po-commercial";
import { formatMoney, shortMoney } from "@/lib/project-management-po-register";
import {
  PO_REQUEST_SORTS,
  actionsForRequest,
  comparePoRequests,
  isDeadRequest,
  matchesPoRequest,
  poRequestOrderState,
  requestNote,
  type PoRequestOrderState,
  type PoRequestSort,
} from "@/lib/project-management-po-stage";
import {
  PO_ISSUE_ACTIONS,
  canActOnPoIssue,
  mustBeSentAgain,
  poIssuesForStep,
  type PoIssueApproval,
} from "@/lib/project-management-po-workflow";
import { deadlineState, formatMoment } from "@/lib/project-management-supply-deadline";
import { PO_PERMISSION_RESOURCE, toNumber } from "@/lib/purchase-orders";
import { cn } from "@/lib/utils";

const count = (value: number) => value.toLocaleString("en-IN");

/** Said on the row of a request whose order is no longer waiting to be issued. */
const DEAD_STATUS: Partial<Record<PoRequestOrderState, string>> = {
  issued: "Issued",
  cancelled: "Cancelled",
  deleted: "Deleted",
};

/** Closer together than in other lists, so that the actions fit beside a sidebar. */
const CELL = "px-2";

export default function PoIssueStagePage() {
  const stageId = String(useParams()?.stageId ?? "");
  const mappingId = useSearchParams()?.get("project") ?? "";
  const { can, isLoading: isAuthLoading } = useAuthorization();
  const project = useProjectManagementPoContext(mappingId);
  const back = useBackNavigation(mappingId ? project.context.poHref() : "/project-management", {
    fallbackLabel: mappingId ? "Back to Purchase Orders" : undefined,
  });

  return (
    <PoScreen
      header={
        <PageHeader
          sticky
          title="Issue approval"
          icon={GitMerge}
          breadcrumbs={poTrail(project)}
          backHref={back.href}
          backLabel={back.label}
          onBackClick={back.onClick}
        />
      }
      isAuthLoading={isAuthLoading}
      allowed={can("View", PO_PERMISSION_RESOURCE)}
      what="view purchase orders waiting for approval"
      project={project}
      skeleton={<PoListSkeleton rows={4} />}
    >
      {/* Another stage is another list: its search, its page and its open rows start afresh. */}
      <PoIssueStage key={`${mappingId}/${stageId}`} stageId={stageId} project={project} back={back} />
    </PoScreen>
  );
}

function PoIssueStage({
  stageId,
  project: { context, projectName },
  back,
}: {
  stageId: string;
  project: PmPoContextState;
  back: BackNavigation;
}) {
  const { user, users } = useAuth();
  const userId = user?.id ?? "";
  const { data, error, isReloading, loadedAt, reload } = useProjectData(`${context.globalProjectId}/${stageId}`, () =>
    loadPoStage(context.globalProjectId, stageId),
  );
  const acting = usePoIssueAction({ context, projectName, steps: data?.steps ?? [], onChanged: reload });

  const [search, setSearch] = useState("");
  const [isMineOnly, setIsMineOnly] = useState(false);
  const [sort, setSort] = useState<PoRequestSort>("due");
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());

  const stepIndex = data?.steps.findIndex((candidate) => candidate.id === stageId) ?? -1;
  const step = data?.steps[stepIndex];
  const actions = stageActions(step, PO_ISSUE_ACTIONS);
  const canReject = actions.some((action) => action.name === "Reject");

  const waiting = useMemo(() => (data ? poIssuesForStep(data.approvals, stageId, data.steps) : []), [data, stageId]);
  const orders = data?.orders ?? null;
  const shown = useMemo(
    () =>
      waiting
        .filter(
          (request) =>
            (!isMineOnly || canActOnPoIssue(request, userId)) &&
            matchesPoRequest(request, orders?.get(request.poId), search),
        )
        .sort(comparePoRequests[sort]),
    [waiting, orders, isMineOnly, userId, search, sort],
  );
  const paging = usePaging(shown);
  const toFirstPage = () => paging.pager.onPage(1);
  const stateOf = (request: PoIssueApproval) => poRequestOrderState(request.poId, orders);

  const clearFilters = () => {
    setSearch("");
    setIsMineOnly(false);
    toFirstPage();
  };

  const toggle = (requestId: string) =>
    setExpandedIds((current) => {
      const next = new Set(current);
      if (!next.delete(requestId)) next.add(requestId);
      return next;
    });

  // Everything here is waiting; only what is waiting for something else needs a status.
  const hasStatus = waiting.some((request) => request.status === "Needs Correction" || isDeadRequest(stateOf(request)));
  const hasPayable = waiting.some((request) => request.payableAmount !== undefined);

  const columns: PmListColumn<PoIssueApproval>[] = [
    {
      header: "Items",
      className: `${CELL} w-14`,
      // On a phone the card's own "Show details" button does this.
      mobile: "omit",
      cell: (request) => {
        const isOpen = expandedIds.has(request.id);
        const Chevron = isOpen ? ChevronDown : ChevronRight;
        const items = toNumber(request.itemCount);
        return (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 gap-1 px-1.5 tabular-nums"
            aria-expanded={isOpen}
            aria-label={`${isOpen ? "Hide" : "Show"} the details of ${request.poNumber}, ${items === 1 ? "1 item" : `${count(items)} items`}`}
            onClick={(event) => {
              event.stopPropagation();
              toggle(request.id);
            }}
          >
            <Chevron className="h-4 w-4" aria-hidden="true" />
            {count(items)}
          </Button>
        );
      },
    },
    {
      header: "PO Number",
      className: `${CELL} whitespace-nowrap`,
      mobile: "title",
      cell: (request) =>
        stateOf(request) === "deleted" ? (
          <span className="font-medium">{request.poNumber || "No number"}</span>
        ) : (
          <PoOrderLink href={context.poHref(request.poId)}>{request.poNumber || "No number"}</PoOrderLink>
        ),
    },
    {
      header: "Time Left",
      className: `${CELL} whitespace-nowrap`,
      mobile: "aside",
      cell: (request) => {
        const due = deadlineState(request.deadline, loadedAt);
        if (!due) return <span className="text-muted-foreground max-sm:text-sm">No deadline</span>;
        const tone = due.isOverdue ? "font-medium text-rose-700" : due.isSoon ? "font-medium text-amber-800" : "";
        return (
          <span className={cn("max-sm:text-sm", tone)} title={`Due ${formatMoment(request.deadline)}`}>
            {due.text}
          </span>
        );
      },
    },
    {
      header: "Vendor",
      className: cn(
        CELL,
        "truncate 2xl:max-w-[16rem]",
        hasStatus ? "max-w-[8rem] min-[1440px]:max-w-[11rem]" : "max-w-[10.5rem] min-[1440px]:max-w-[14rem]",
      ),
      mobile: "title",
      cell: (request) => <span title={request.vendorName}>{request.vendorName || "—"}</span>,
    },
    {
      header: "PO Date",
      className: `${CELL} hidden whitespace-nowrap 2xl:table-cell`,
      cell: (request) => formatIsoDate(request.poDate),
    },
    {
      header: "Sent By",
      className: `${CELL} hidden max-w-[10rem] truncate 2xl:table-cell`,
      cell: (request) => <span title={request.requestedByName}>{request.requestedByName || "—"}</span>,
    },
    {
      header: "Order Value",
      align: "right",
      className: `${CELL} whitespace-nowrap font-medium tabular-nums`,
      cell: (request) => formatMoney(request.totalAmount),
    },
    // The question before an approval gives it too, where the list has no room for it.
    ...(hasPayable
      ? [
          {
            header: "Total Payable",
            align: "right",
            className: `${CELL} hidden whitespace-nowrap tabular-nums 2xl:table-cell`,
            cell: (request: PoIssueApproval) =>
              request.payableAmount === undefined ? (
                <span className="text-muted-foreground">—</span>
              ) : (
                <span title={payableLabel(request.gstPct)}>{formatMoney(request.payableAmount)}</span>
              ),
          } satisfies PmListColumn<PoIssueApproval>,
        ]
      : []),
    {
      header: "Exceptions",
      className: `${CELL} whitespace-nowrap`,
      cell: (request) =>
        request.exceptions.length ? (
          <span
            className="inline-flex items-center gap-1 font-medium text-amber-800"
            title={request.exceptions.map((exception) => exception.label).join("; ")}
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {count(request.exceptions.length)}
            <span className="sr-only">to accept</span>
          </span>
        ) : (
          <span className="text-muted-foreground">None</span>
        ),
    },
    ...(hasStatus
      ? [
          {
            header: "Status",
            className: `${CELL} whitespace-nowrap`,
            cell: (request: PoIssueApproval) => {
              const dead = DEAD_STATUS[stateOf(request)];
              if (dead) return <StatusBadge status={dead} tone="danger" />;
              return request.status === "Needs Correction" ? (
                <StatusBadge status={mustBeSentAgain(request) ? "Being corrected" : "Sent back"} tone="warning" />
              ) : (
                <StatusBadge status="Waiting" tone={pmStatusTone("Pending")} />
              );
            },
          } satisfies PmListColumn<PoIssueApproval>,
        ]
      : []),
    {
      header: "Actions",
      align: "right",
      className: cn(CELL, PINNED_COLUMN),
      mobile: "footer",
      cell: (request) => {
        const isOpen = expandedIds.has(request.id);
        const names = users.length ? assigneeNames(request.assignees, users) : "";
        return (
          <div
            className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:flex-nowrap sm:gap-1"
            onClick={(event) => event.stopPropagation()}
          >
            {canActOnPoIssue(request, userId) ? (
              actionsForRequest(request, stateOf(request), actions).map((action) => (
                <Button
                  key={action.name}
                  type="button"
                  size="sm"
                  className={ROW_BUTTON}
                  variant={action.name === "Approve" ? "default" : "outline"}
                  disabled={isReloading}
                  onClick={() => acting.ask(request, action)}
                >
                  {action.name}
                </Button>
              ))
            ) : request.assignees.length ? (
              <span
                className="max-w-full truncate text-xs text-muted-foreground max-sm:w-full sm:max-w-[14rem]"
                title={names || undefined}
              >
                {names ? `With ${names}` : "With somebody else"}
              </span>
            ) : (
              <span className="text-xs font-medium text-amber-800 max-sm:w-full">Nobody is set to act on it</span>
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

  const mine = shown.filter((request) => canActOnPoIssue(request, userId)).length;
  const overdue = shown.filter((request) => deadlineState(request.deadline, loadedAt)?.isOverdue).length;
  // What would be committed: an order that was cancelled or deleted meanwhile no longer can be.
  const value = shown
    .filter((request) => !isDeadRequest(stateOf(request)))
    .reduce((sum, request) => sum + toNumber(request.totalAmount), 0);
  const isFiltered = isMineOnly || search.trim() !== "";

  return (
    <PmShell
      sidebar={
        data ? (
          <PmSidebar
            title="Issue approval"
            subtitle={projectName}
            icon={GitMerge}
            gradient={PO_GRADIENT}
            groups={[
              {
                label: "Stages",
                links: data.steps.map((candidate, index) => ({
                  href: context.poHref(`stage/${candidate.id}`),
                  label: candidate.name,
                  icon: GitMerge,
                  color: pmAccent(index).color,
                  bg: pmAccent(index).bg,
                  count: poIssuesForStep(data.approvals, candidate.id, data.steps).length,
                  active: candidate.id === stageId,
                })),
              },
            ]}
            footerLinks={[
              {
                href: context.poHref("settings/workflow-configuration"),
                label: "Approval workflow",
                icon: Settings,
                color: "text-slate-600",
                bg: "bg-slate-100",
              },
            ]}
          />
        ) : undefined
      }
    >
      <PageHeader
        sticky
        title={step?.name ?? (data ? "Stage not found" : "Issue approval")}
        icon={GitMerge}
        breadcrumbs={poTrail({ context, projectName })}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
      />

      <PmContent className="space-y-4">
        {error ? (
          <PmLoadError
            message={`The orders at this stage could not be ${data ? "read again, so this list may be out of date" : "loaded"}. ${error}`}
            onRetry={reload}
            retrying={isReloading}
          />
        ) : null}

        {!data ? (
          error ? null : (
            <PoListSkeleton rows={4} />
          )
        ) : !step ? (
          <PmStateCard
            icon={GitMerge}
            title="This stage no longer exists"
            text="It was removed from the approval workflow. Its orders are still in the register."
            action={
              <Button asChild>
                <Link href={context.poHref("register")}>Open the register</Link>
              </Button>
            }
          />
        ) : (
          <>
            <StageBrief
              step={step}
              index={stepIndex}
              steps={data.steps}
              fallback="Check the vendor, the rates and the terms, and any exceptions, then choose an action."
              afterLast="Order issued"
              effects={actions.map(({ name }) => ({ name, effect: poIssueActionEffect(name, data.steps, stepIndex) }))}
            />

            {waiting.length && !orders ? (
              <PmLoadError
                message="The orders themselves could not be read, so their items are not shown here. Check the internet and try again."
                onRetry={reload}
                retrying={isReloading}
              />
            ) : null}

            {waiting.length ? (
              <>
                <DprStatStrip label="At this stage">
                  <DprStat
                    label="Waiting here"
                    value={count(shown.length)}
                    detail={isFiltered ? `of ${count(waiting.length)} at this stage` : "at this stage"}
                    accent="#7c3aed"
                  />
                  <DprStat
                    label="For you"
                    value={count(mine)}
                    detail={mine ? "to act on" : "nothing to act on"}
                    accent="#0284c7"
                  />
                  <DprStat
                    label="Overdue"
                    value={count(overdue)}
                    detail={overdue ? "past the time allowed" : "all in time"}
                    accent="#e11d48"
                    valueClassName={overdue ? "text-rose-700" : undefined}
                  />
                  <DprStat
                    label="Order value"
                    value={<span title={formatMoney(value)}>{shortMoney(value)}</span>}
                    detail="committed once issued"
                    accent="#0891b2"
                  />
                </DprStatStrip>

                <FilterBar
                  search={{
                    value: search,
                    onChange: (next) => {
                      setSearch(next);
                      toFirstPage();
                    },
                    placeholder: "PO number, vendor, item…",
                    label: "Search the orders at this stage by number, vendor, buyer, exception or item",
                  }}
                  activeCount={isMineOnly ? 1 : 0}
                  onClear={clearFilters}
                  summary={isReloading ? "Updating…" : `${count(shown.length)} of ${count(waiting.length)} orders`}
                >
                  <Select
                    value={isMineOnly ? "me" : "anybody"}
                    onValueChange={(next) => {
                      setIsMineOnly(next === "me");
                      toFirstPage();
                    }}
                  >
                    <SelectTrigger aria-label="Waiting for" className="gap-2 text-left">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="anybody">Waiting for anybody</SelectItem>
                      <SelectItem value="me">Waiting for me</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select
                    value={sort}
                    onValueChange={(next) => {
                      setSort(next as PoRequestSort);
                      toFirstPage();
                    }}
                  >
                    <SelectTrigger aria-label="Sort by" className="gap-2 text-left">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PO_REQUEST_SORTS.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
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
              rows={paging.rows}
              columns={columns}
              onRowClick={(request) => toggle(request.id)}
              expandedIds={expandedIds}
              renderExpanded={(request) => {
                const state = stateOf(request);
                return (
                  <PoStageRequest
                    request={request}
                    order={orders?.get(request.poId)}
                    note={requestNote(request, state, canReject)}
                    orderHref={state === "deleted" ? undefined : context.poHref(request.poId)}
                    printHref={state === "deleted" ? undefined : context.poHref(`${request.poId}/print`)}
                  />
                );
              }}
              empty={
                isFiltered && waiting.length ? (
                  <PmEmptyState
                    icon={SearchX}
                    title={isMineOnly && !search.trim() ? "Nothing is waiting for you here" : "No orders match"}
                    description="Clear the search and filter to see everything at this stage."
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
                    description={
                      stepIndex === 0
                        ? "A draft order comes here when it is sent for issue approval from its own page."
                        : `An order comes here once it is approved at ${data.steps[stepIndex - 1]?.name}.`
                    }
                    action={
                      <Button asChild variant="outline" size="sm">
                        <Link href={context.poHref("register")}>Open the register</Link>
                      </Button>
                    }
                  />
                )
              }
            />
            {shown.length > 25 ? <Pager {...paging.pager} /> : null}
          </>
        )}
      </PmContent>

      {acting.dialog}
    </PmShell>
  );
}
