"use client";

/**
 * The manufacturing clearance register: every clearance of the project, what it authorises and the
 * decision on it.
 *
 * A clearance covers one vendor and a quantity against each of its purchase order lines, and the
 * same line comes back on as many clearances as it takes to clear what was ordered. The figures and
 * the Excel file cover every clearance the filters leave, not only the page on screen.
 *
 * One that was submitted through the approval stages is decided there: its row says who has it, and
 * its details what has happened to it so far. All the others are decided here.
 *
 * The page loads the project and mounts this with a `key`, so another project starts with no filters
 * and nothing open.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Ban,
  Check,
  CheckCircle2,
  FileStack,
  History,
  Hourglass,
  Loader2,
  PencilLine,
  Plus,
  Printer,
  RotateCcw,
  SearchX,
  Settings,
  Trash2,
  X,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { ApprovalStanding, WaitingCell, waitingAtText } from "@/components/mc/approval-standing";
import { ClearanceDetails, isUndecided, linesToClear } from "@/components/mc/clearance-details";
import { DrawingConcernList, DrawingLoadError, drawingQuestion } from "@/components/mc/drawing-concerns";
import { RegisterFilters } from "@/components/mc/register-filters";
import {
  ActivityDialog,
  DecisionDialog,
  ExpandButton,
  RowDetails,
  RowMenu,
  UnitQuantity,
  type RowMenuAction,
} from "@/components/mc/register-parts";
import { RegisterSkeleton } from "@/components/mc/page-gate";
import { checkDrawingsNow, useDrawingWatch } from "@/components/mc/use-drawing-check";
import { mcFailure, type McRegisterData } from "@/components/mc/use-mc-workspace";
import type { ProjectLoad } from "@/components/mc/use-project-load";
import {
  REGISTER_PAGE,
  useRegisterList,
  type RegisterSelection,
} from "@/components/mc/use-register-list";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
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
import { ClampedText } from "@/components/shared/clamped-text";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { PageHeader } from "@/components/shared/page-header";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import type { BackNavigation } from "@/hooks/use-back-navigation";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { formatIsoDate } from "@/lib/iso-date";
import { standingOf, type Standing } from "@/lib/project-management-decision-stages";
import {
  drawingConcerns,
  drawingRefusal,
  drawingWarning,
  type DrawingCheck,
} from "@/lib/project-management-drawing-check";
import type { McItem } from "@/lib/project-management-mc-quantity";
import { decideClearance } from "@/lib/project-management-mc-records";
import {
  MC_STATUS_TEXT,
  MC_STATUS_TONE,
  MC_VIEWS,
  buildMcRegister,
  documentOptions,
  filterMcRegister,
  isMcAwaitingDecision,
  mcDaysWaiting,
  mcRegisterExport,
  mcViewCounts,
  parseMcView,
  plural,
  qtyWithUnit,
  sortMcRegister,
  stampDayText,
  sumByUnit,
  unitTotalText,
  waitingText,
  type McRegisterRecord,
  type McView,
} from "@/lib/project-management-mc-register";
import {
  deleteMcDraft,
  rebuildMcPoLineBalances,
  syncMcGateRecords,
} from "@/lib/project-management-mc-service";
import type { McClearanceApproval, PmMcContext } from "@/lib/project-management-mc-workflow";
import { formatQuantity } from "@/lib/quantity-format";

const VIEW_ICON: Record<McView, LucideIcon> = {
  all: FileStack,
  Draft: PencilLine,
  Submitted: Hourglass,
  Approved: CheckCircle2,
  Rejected: XCircle,
  Cancelled: Ban,
};

const OFFLINE = "There is no internet connection, so nothing was changed. Try again once you are connected.";

export interface ClearanceRights {
  /** Raise, finish, withdraw and delete drafts. */
  canRaise: boolean;
  canApprove: boolean;
  canReject: boolean;
}

/** What is being asked before it is done. */
type Question =
  | { kind: "approve" | "delete"; record: McRegisterRecord }
  | { kind: "rebuild" };

/** What is open over the register besides a plain question. */
type Panel = { kind: "reject" | "withdraw" | "activity"; record: McRegisterRecord };

const selectClearances = (
  records: readonly McRegisterRecord[],
  { view, filters, sort }: RegisterSelection<McView>,
): McRegisterRecord[] => sortMcRegister(filterMcRegister(records, view, filters), sort);

const lineQuantities = (items: readonly McItem[]) =>
  sumByUnit(items.map((item) => ({ unit: item.unit, qty: item.currentMcQty })));

/** `drawings` is what is known about the drawings of the clearance being approved. */
function questionText(question: Question, drawings: DrawingCheck | null) {
  if (question.kind === "approve") {
    const { record } = question;
    if (drawings && drawingRefusal(drawings)) {
      return {
        title: `${record.mcNumber} cannot be approved yet`,
        description: drawings.isUnread
          ? "The Master Drawing List could not be read, and an item can only be cleared once its drawing is approved."
          : "An item can only be cleared once its drawing is approved. Have the drawing approved on the Master Drawing List first, or reject the clearance.",
        confirmLabel: "Check again and approve",
        cancelLabel: "Go back",
        destructive: false,
      };
    }
    return {
      title: `Approve ${record.mcNumber}?`,
      description: `${record.vendorName || "The vendor"} may start making ${unitTotalText(record.totals)} on ${plural(
        record.itemCount,
        "purchase order line",
      )}. The quantity counts as cleared and can then be called for inspection. An approval cannot be taken back here.`,
      confirmLabel: "Approve",
      cancelLabel: "Go back",
      destructive: false,
    };
  }
  if (question.kind === "delete") {
    return {
      title: `Delete the draft ${question.record.mcNumber}?`,
      description: "The draft and its lines are removed for good. A draft holds no quantity, so no balance changes.",
      confirmLabel: "Delete draft",
      cancelLabel: "Keep it",
      destructive: true,
    };
  }
  return {
    title: "Rebuild the balances?",
    description:
      "What is cleared and held on every purchase order line, and each item's clearance status, is worked out again from this register. Use it when a balance looks wrong. No clearance is changed.",
    confirmLabel: "Rebuild balances",
    cancelLabel: "Not now",
    destructive: false,
  };
}

export function ClearanceRegister({
  context,
  projectName,
  back,
  load,
  rights,
}: {
  context: PmMcContext;
  projectName: string;
  back: BackNavigation;
  load: ProjectLoad<McRegisterData>;
  rights: ClearanceRights;
}) {
  const { toast } = useToast();
  const { user, users } = useAuth();
  const { canRaise, canApprove, canReject } = rights;
  const { globalProjectId } = context;
  const workspace = load.data;

  /** Kept after it is answered, so the dialog does not empty itself while it closes. */
  const [question, setQuestion] = useState<Question | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  /** What the server answered about the drawings when Approve was pressed; newer than the register. */
  const [drawingsNow, setDrawingsNow] = useState<DrawingCheck | null>(null);
  /** The clearance just changed, until the register it was changed on has been read again. */
  const [changed, setChanged] = useState<{ id: string; on: McRegisterData | null } | null>(null);

  const records = useMemo(
    () => (workspace ? buildMcRegister(workspace.headers, workspace.items) : []),
    [workspace],
  );
  const counts = useMemo(() => mcViewCounts(records), [records]);
  const options = useMemo(() => documentOptions(records), [records]);
  const list = useRegisterList({ records, parseView: parseMcView, select: selectClearances });
  const { shown, today, expanded, toggle } = list;
  const approvals = workspace?.approvals ?? null;
  const requestById = useMemo(
    () => new Map((approvals?.requests ?? []).map((request) => [request.id, request])),
    [approvals],
  );
  /** Its request, when it went through the approval stages. */
  const requestOf = (record: McRegisterRecord): McClearanceApproval | undefined =>
    record.header.decidedThrough === "stages" ? requestById.get(record.id) : undefined;
  const standing = (record: McRegisterRecord): Standing =>
    standingOf({
      isStaged: record.header.decidedThrough === "stages",
      isRead: approvals !== null,
      request: requestOf(record),
      stageCount: approvals?.steps.length ?? 0,
    });

  // Drawings only matter to a clearance that is still to be decided.
  const drawingWatch = useDrawingWatch(globalProjectId, records.some(isUndecided) ? workspace : null);
  const { openOf } = drawingWatch;

  const ask = (next: Question) => {
    setDrawingsNow(null);
    setQuestion(next);
    setIsAsking(true);
  };
  /** What the approval question says about the drawings: the server's last answer, or else the register's. */
  const askedDrawings: DrawingCheck | null =
    question?.kind !== "approve"
      ? null
      : (drawingsNow ?? {
          level: drawingWatch.level,
          concerns: drawingConcerns(linesToClear(question.record), openOf),
          isUnread: Boolean(drawingWatch.error),
        });

  const log = (action: string, details: Record<string, unknown>, record?: McRegisterRecord) => {
    if (!user) return;
    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: context.activityModule,
      action,
      details: { project: projectName, ...details },
      ...(record ? { recordId: record.id, recordRef: record.mcNumber } : {}),
    });
  };

  /** Reads the register again; until it arrives the row says it is being updated. */
  const refresh = (id = "") => {
    setChanged(id ? { id, on: workspace } : null);
    load.reload();
  };

  /** Saves a decision. Resolves to what went wrong in words, or to nothing when it is saved. */
  const decide = async (
    record: McRegisterRecord,
    decision: "Approved" | "Rejected" | "Cancelled",
    reason = "",
  ): Promise<string | void> => {
    if (!user) return "You have been signed out. Sign in, then try again.";
    if (!navigator.onLine) return OFFLINE;
    let itemsPending: boolean;
    try {
      ({ itemsPending } = await decideClearance({
        globalProjectId,
        mcId: record.id,
        decision,
        remarks: reason,
        actor: { id: user.id, name: user.name },
      }));
    } catch (error) {
      console.error(`Failed to record "${decision}" on a manufacturing clearance:`, error);
      // Somebody else may have decided it meanwhile: show how it stands now.
      load.reload();
      return mcFailure(error, "Check the internet, then try again.").text;
    }
    const verb = decision === "Approved" ? "Approve" : decision === "Rejected" ? "Reject" : "Cancel";
    log(
      `${verb} Manufacturing Clearance`,
      { mcNumber: record.mcNumber, decision, ...(reason ? { reason } : {}) },
      record,
    );
    const quantity = unitTotalText(record.totals);
    toast({
      title: `${record.mcNumber} ${MC_STATUS_TEXT[decision].toLowerCase()}`,
      description: `${
        decision === "Approved"
          ? `${quantity} is cleared and can now be called for inspection.`
          : record.status === "Draft"
            ? "Nobody is asked to approve it any more."
            : `${quantity} is free again and can go on another clearance.`
      }${
        itemsPending
          ? ` The item statuses were not updated with it.${canApprove ? " Use Rebuild balances to bring them up to date." : ""}`
          : ""
      }`,
    });
    refresh(record.id);
  };

  /** Looks at the drawings again, then approves. Resolves to what stands in the way, or to nothing. */
  const approve = async (record: McRegisterRecord): Promise<string | void> => {
    if (!navigator.onLine) return OFFLINE;
    let found: DrawingCheck;
    try {
      found = await checkDrawingsNow(globalProjectId, linesToClear(record));
    } catch (error) {
      return mcFailure(error, "Check the internet, then try again.").text;
    }
    setDrawingsNow(found);
    const refusal = drawingRefusal(found);
    if (refusal) return refusal;
    if (askedDrawings && drawingWarning(found) && drawingWarning(found) !== drawingWarning(askedDrawings)) {
      return "The drawings have changed since the register was read. Read the question again, then approve.";
    }
    return decide(record, "Approved");
  };

  const handleConfirmed = async () => {
    if (!question || !user) return;
    let problem: string | void = undefined;
    if (question.kind === "approve") {
      problem = await approve(question.record);
    } else if (!navigator.onLine) {
      problem = OFFLINE;
    } else {
      try {
        if (question.kind === "delete") {
          const { record } = question;
          await deleteMcDraft(globalProjectId, record.id);
          log(
            "Delete Manufacturing Clearance Draft",
            { mcNumber: record.mcNumber, vendor: record.vendorName, lines: record.itemCount },
            record,
          );
          toast({ title: `Draft ${record.mcNumber} deleted` });
          refresh(record.id);
        } else {
          const lines = await rebuildMcPoLineBalances(globalProjectId);
          // Both are worked out from the clearance lines, so they only ever drift together.
          const items = await syncMcGateRecords(globalProjectId);
          log("Rebuild Manufacturing Clearance Balances", { lines, items });
          toast({
            title: "Balances rebuilt",
            description: `${plural(lines, "purchase order line")} worked out again, and ${plural(items, "item status", "item statuses")} brought up to date.`,
          });
          refresh();
        }
      } catch (error) {
        console.error(`A clearance register action failed (${question.kind}):`, error);
        problem = mcFailure(error, "Check the internet, then try again.").text;
      }
    }
    if (problem) {
      toast({
        title: {
          approve: "The clearance was not approved",
          delete: "The draft was not deleted",
          rebuild: "The balances were not rebuilt",
        }[question.kind],
        description: problem,
        variant: "destructive",
      });
      // Leaves the question open, so it can be tried again.
      throw new Error(problem);
    }
  };

  const menuFor = (record: McRegisterRecord): RowMenuAction[] => [
    {
      key: "print",
      label: "Print",
      icon: Printer,
      href: context.mcHref(`documents/${encodeURIComponent(record.id)}/print`),
      newTab: true,
    },
    { key: "activity", label: "Activity", icon: History, onSelect: () => setPanel({ kind: "activity", record }) },
    // One that came back from its approval was asked for, so it is withdrawn rather than deleted.
    ...(canRaise && (isMcAwaitingDecision(record.status) || (record.status === "Draft" && record.header.decidedThrough))
      ? [
          {
            key: "withdraw",
            label: "Withdraw",
            icon: Ban,
            danger: true,
            onSelect: () => setPanel({ kind: "withdraw", record }),
          },
        ]
      : []),
    ...(canRaise && record.status === "Draft" && !record.header.decidedThrough
      ? [
          {
            key: "delete",
            label: "Delete draft",
            icon: Trash2,
            danger: true,
            onSelect: () => ask({ kind: "delete", record }),
          },
        ]
      : []),
  ];

  const columns: PmListColumn<McRegisterRecord>[] = [
    {
      header: "Lines",
      className: "w-10",
      mobile: "omit",
      cell: (record) => (
        <ExpandButton
          isOpen={expanded.has(record.id)}
          label={`the lines of ${record.mcNumber}`}
          onToggle={() => toggle(record.id)}
        />
      ),
    },
    {
      header: "MC no.",
      className: "whitespace-nowrap font-medium",
      mobile: "title",
      cell: (record) => record.mcNumber,
    },
    {
      header: "Status",
      className: "whitespace-nowrap",
      mobile: "aside",
      cell: (record) =>
        standing(record) === "correction" ? (
          <StatusBadge tone="warning">Sent back</StatusBadge>
        ) : (
          <StatusBadge tone={MC_STATUS_TONE[record.status]}>{MC_STATUS_TEXT[record.status] ?? record.status}</StatusBadge>
        ),
    },
    {
      header: "Item",
      mobile: "title",
      cell: (record) => (
        <span className="block truncate sm:max-w-[10rem] min-[1440px]:max-w-[13rem] min-[1800px]:max-w-[15rem]" title={record.itemLabel}>
          {record.itemLabel || "—"}
        </span>
      ),
    },
    {
      header: "Quantity",
      align: "right",
      cell: (record) => (
        <UnitQuantity totals={record.totals} className="font-semibold" />
      ),
    },
    {
      header: "Vendor",
      cell: (record) => (
        <span className="block truncate sm:max-w-[9rem] min-[1800px]:max-w-[12rem]" title={record.vendorName || undefined}>
          {record.vendorName || "—"}
        </span>
      ),
    },
    {
      header: "Purchase order",
      className: "hidden min-[1800px]:table-cell",
      mobile: "omit",
      cell: (record) => (
        <span className="whitespace-nowrap" title={record.poNumbers.join(", ")}>
          {record.poNumbers.length > 1
            ? `${record.poNumbers[0]} and ${record.poNumbers.length - 1} more`
            : (record.poNumbers[0] ?? "—")}
        </span>
      ),
    },
    // The number carries the date, so the column gives way on a narrower screen.
    { header: "Date", className: "hidden whitespace-nowrap 2xl:table-cell", cell: (record) => formatIsoDate(record.mcDate) },
    {
      header: "Decision",
      className: "hidden whitespace-nowrap min-[1800px]:table-cell",
      cell: (record) =>
        isMcAwaitingDecision(record.status)
          ? waitingText(mcDaysWaiting(record, today)) || "—"
          : stampDayText(record.header.decidedAt) || "—",
    },
    {
      header: "Action",
      align: "right",
      className: PINNED_COLUMN,
      mobile: "footer",
      cell: (record) => {
        const isAwaiting = isMcAwaitingDecision(record.status);
        const who = standing(record);
        const request = requestOf(record);
        const isDecidedHere = isAwaiting && who === "register";
        const isUpdating = changed?.id === record.id && changed.on === workspace && load.isReloading;
        return (
          <div
            className="flex w-full items-center justify-end gap-2 sm:w-auto sm:gap-1"
            onClick={(event) => event.stopPropagation()}
          >
            {isUpdating ? (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Updating…
              </span>
            ) : (
              <>
                {isAwaiting && who === "stages" && request && approvals ? (
                  <WaitingCell
                    request={request}
                    steps={approvals.steps}
                    users={users}
                    userId={user?.id ?? ""}
                    stageHref={(stageId) => context.mcHref(`stage/${encodeURIComponent(stageId)}`)}
                    subject={record.mcNumber}
                  />
                ) : null}
                {isAwaiting && who === "unknown" ? (
                  <span className="text-xs font-medium text-amber-800">In approval</span>
                ) : null}
                {isDecidedHere && canApprove ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 px-2.5"
                    onClick={() => ask({ kind: "approve", record })}
                  >
                    <Check className="mr-1.5 h-4 w-4 text-emerald-700" aria-hidden="true" />
                    Approve
                  </Button>
                ) : null}
                {isDecidedHere && canReject ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 px-2.5 sm:px-2"
                    title="Reject"
                    onClick={() => setPanel({ kind: "reject", record })}
                  >
                    <X className="h-4 w-4 text-rose-700 max-sm:mr-1.5" aria-hidden="true" />
                    <span className="sm:sr-only">Reject</span>
                  </Button>
                ) : null}
                {record.status === "Draft" && canRaise ? (
                  <Button asChild variant="outline" size="sm" className="h-8 px-2.5 max-sm:min-h-11 max-sm:flex-1">
                    <Link
                      href={`${context.mcHref("new")}&draft=${encodeURIComponent(record.id)}`}
                      aria-label={`${who === "correction" ? "Correct" : "Continue"} ${record.mcNumber}`}
                    >
                      <PencilLine className="mr-1.5 h-4 w-4 text-violet-700" aria-hidden="true" />
                      {who === "correction" ? "Correct" : "Continue"}
                    </Link>
                  </Button>
                ) : null}
              </>
            )}
            {/* A phone card with actions on it does not open on a tap, as the table's row does. */}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="sm:hidden"
              aria-expanded={expanded.has(record.id)}
              onClick={() => toggle(record.id)}
            >
              {expanded.has(record.id) ? "Hide lines" : "Show lines"}
            </Button>
            {isUpdating ? null : <RowMenu label={`More for ${record.mcNumber}`} actions={menuFor(record)} />}
          </div>
        );
      },
    },
  ];

  /** The figures over the list, for everything the filters leave. Quantities go by the lines, as the balances do. */
  const isFiltered = shown.length !== records.length;
  const drafts = shown.filter((record) => record.status === "Draft").length;
  const awaiting = shown.filter((record) => isMcAwaitingDecision(record.status));
  const oldest = Math.max(-1, ...awaiting.map((record) => mcDaysWaiting(record, today) ?? -1));
  const submitted = shown.filter((record) => record.status !== "Draft");
  const approvedLines = submitted.flatMap((record) => record.items.filter((item) => item.status === "Approved"));
  const waitingLines = submitted.flatMap((record) => record.items.filter((item) => item.status === "Pending"));
  const quantity = (items: readonly McItem[]) => {
    const totals = lineQuantities(items);
    return <span title={unitTotalText(totals)}>{unitTotalText(totals, 2)}</span>;
  };

  const asked = question ? questionText(question, askedDrawings) : null;

  return (
    <PmShell
      sidebar={
        <PmSidebar
          title="MC register"
          subtitle={projectName}
          icon={FileStack}
          gradient="from-lime-500 to-green-600"
          activeValue={list.view}
          onChange={list.setView}
          groups={[
            {
              label: "Views",
              views: MC_VIEWS.map((entry, index) => ({
                value: entry.key,
                label: entry.label,
                icon: VIEW_ICON[entry.key],
                color: pmAccent(index).color,
                bg: pmAccent(index).bg,
                // No count until there is one: a "0" that means "not read yet" would mislead.
                count: workspace ? counts[entry.key] : undefined,
              })),
            },
          ]}
          footerLinks={[
            {
              href: context.mcHref("settings"),
              label: "Settings",
              icon: Settings,
              color: "text-slate-600",
              bg: "bg-slate-100",
            },
          ]}
        />
      }
    >
      <PageHeader
        sticky
        title="MC register"
        icon={FileStack}
        breadcrumbs={[
          { label: projectName || "Project" },
          { label: "Manufacturing Clearance", href: context.mcHref() },
        ]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          canApprove || canRaise ? (
            <>
              {canApprove ? (
                <Button type="button" variant="outline" disabled={!workspace} onClick={() => ask({ kind: "rebuild" })}>
                  <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
                  Rebuild<span className="hidden sm:inline">&nbsp;balances</span>
                </Button>
              ) : null}
              {canRaise ? (
                <Button asChild>
                  <Link href={context.mcHref("new")}>
                    <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                    New clearance
                  </Link>
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />

      <PmContent className="space-y-4">
        {load.error ? (
          <PmLoadError
            message={
              workspace
                ? `The register could not be read again, so what you see may be out of date. ${load.error}`
                : `The clearances could not be read. ${load.error}`
            }
            onRetry={load.reload}
            retrying={load.isReloading}
          />
        ) : null}
        {workspace?.approvalsError ? (
          <PmLoadError
            message={`Where the clearances in approval stand could not be read, so they cannot be decided from here just now. ${workspace.approvalsError}`}
            onRetry={load.reload}
            retrying={load.isReloading}
          />
        ) : null}
        <DrawingLoadError watch={drawingWatch} action="approved" />
        {!workspace ? (
          load.error ? null : (
            <RegisterSkeleton />
          )
        ) : (
          <>
            <DprStatStrip label="Clearance figures">
              <DprStat
                label="Clearances"
                value={formatQuantity(shown.length)}
                detail={
                  isFiltered
                    ? `of ${formatQuantity(records.length)} on the register`
                    : drafts
                      ? `${formatQuantity(drafts)} still in draft`
                      : "none in draft"
                }
                accent="#7c3aed"
              />
              <DprStat
                label="Awaiting decision"
                value={formatQuantity(awaiting.length)}
                detail={
                  !awaiting.length
                    ? "nothing waiting"
                    : oldest > 0
                      ? `the oldest for ${plural(oldest, "day")}`
                      : "raised today"
                }
                accent="#d97706"
              />
              <DprStat
                label="Quantity approved"
                value={quantity(approvedLines)}
                valueClassName="text-clip text-base"
                detail={`on ${plural(approvedLines.length, "line")}`}
                accent="#059669"
              />
              <DprStat
                label="Quantity awaiting"
                value={quantity(waitingLines)}
                valueClassName="text-clip text-base"
                detail="held until it is decided"
                accent="#d97706"
              />
            </DprStatStrip>

            <RegisterFilters
              placeholder="Number, item, vendor…"
              searchLabel="Search clearances by number, item, vendor, purchase order or person"
              noun="clearance"
              dateLabel="Clearance date"
              views={MC_VIEWS}
              view={list.view}
              counts={counts}
              onView={list.setView}
              filters={list.filters}
              onFilters={list.changeFilters}
              vendors={options.vendors}
              purchaseOrders={options.purchaseOrders}
              sort={list.sort}
              onSort={list.changeSort}
              onClear={list.clear}
              shown={shown.length}
              total={records.length}
              whoMay={
                <>
                  On Manufacturing Clearance, raising, correcting and withdrawing a clearance need the “Add” right.
                  Approving, and rebuilding the balances, need “Clear”; rejecting needs “Reject”. One that goes through
                  the approval stages is decided there, by the people set on each stage.
                </>
              }
              exportFile={{
                filename: `MC register ${projectName} ${today}`,
                sheetName: "Clearances",
                build: () => mcRegisterExport(shown, (record) => waitingAtText(requestOf(record), users)),
              }}
            />

            <PmDataList
              rows={list.paging.rows}
              columns={columns}
              dense
              onRowClick={(record) => toggle(record.id)}
              expandedIds={expanded}
              renderExpanded={(record) => {
                const request = requestOf(record);
                return (
                  <RowDetails>
                    {request && approvals ? (
                      <ApprovalStanding request={request} users={users} readAt={approvals.loadedAt} />
                    ) : null}
                    <ClearanceDetails record={record} workspace={workspace} openOf={openOf} />
                  </RowDetails>
                );
              }}
              empty={
                records.length === 0 ? (
                  <PmEmptyState
                    icon={FileStack}
                    title={`No clearance has been raised on ${projectName || "this project"} yet`}
                    description="A clearance lets one vendor start making a quantity of what was ordered. Nothing can be called for inspection before it."
                    action={
                      canRaise ? (
                        <Button asChild variant="outline" size="sm">
                          <Link href={context.mcHref("new")}>
                            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                            Raise the first clearance
                          </Link>
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  <PmEmptyState
                    icon={SearchX}
                    title="No clearance matches"
                    description="Nothing on the register fits this search and these filters."
                    action={
                      <Button type="button" variant="outline" size="sm" onClick={list.clear}>
                        <X className="mr-1.5 h-4 w-4" aria-hidden="true" />
                        Clear search and filters
                      </Button>
                    }
                  />
                )
              }
            />
            {shown.length > REGISTER_PAGE ? <Pager {...list.paging.pager} /> : null}
          </>
        )}
      </PmContent>

      {asked ? (
        <ConfirmDialog
          open={isAsking}
          onOpenChange={setIsAsking}
          title={asked.title}
          description={asked.description}
          confirmLabel={asked.confirmLabel}
          cancelLabel={asked.cancelLabel}
          destructive={asked.destructive}
          onConfirm={handleConfirmed}
        >
          {askedDrawings && drawingWarning(askedDrawings) ? (
            <>
              {/* When it cannot be approved, the words above already say why. */}
              {drawingRefusal(askedDrawings) ? null : (
                <p className="text-sm font-medium text-amber-800">{drawingQuestion(askedDrawings, "approve the clearance")}</p>
              )}
              <DrawingConcernList concerns={askedDrawings.concerns} />
            </>
          ) : null}
          {question?.kind === "approve" && question.record.items.length > 1 ? (
            <ul className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-border/60 p-3 text-sm">
              {question.record.items.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-3">
                  <ClampedText text={item.itemDescription} lines={2} className="min-w-0" />
                  <span className="shrink-0 font-medium tabular-nums">{qtyWithUnit(item.currentMcQty, item.unit)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </ConfirmDialog>
      ) : null}
      {panel?.kind === "reject" || panel?.kind === "withdraw" ? (
        <DecisionDialog
          key={`${panel.kind}/${panel.record.id}`}
          decision={
            panel.kind === "reject"
              ? {
                  title: `Reject ${panel.record.mcNumber}?`,
                  text: `${unitTotalText(panel.record.totals)} goes back to the balance and can be put on another clearance. Your reason is shown on the register.`,
                  reasonLabel: "Reason",
                  reasonMissing: "Say why it is rejected, so it can be put right.",
                  confirmLabel: "Reject clearance",
                  busyLabel: "Rejecting…",
                  destructive: true,
                }
              : {
                  title: `Withdraw ${panel.record.mcNumber}?`,
                  text: `${
                    panel.record.status === "Draft"
                      ? "It holds no quantity since it was sent back, so no balance changes."
                      : `${unitTotalText(panel.record.totals)} goes back to the balance and can be put on another clearance.`
                  } The clearance stays on the register as withdrawn${
                    panel.record.header.decidedThrough ? ", and nobody is asked to approve it any more" : ""
                  }.`,
                  reasonLabel: "Reason, if there is one to note",
                  confirmLabel: "Withdraw clearance",
                  busyLabel: "Withdrawing…",
                  destructive: true,
                }
          }
          onClose={() => setPanel(null)}
          onConfirm={(reason) => decide(panel.record, panel.kind === "reject" ? "Rejected" : "Cancelled", reason)}
        />
      ) : null}
      {panel?.kind === "activity" ? (
        <ActivityDialog
          recordId={panel.record.id}
          number={panel.record.mcNumber}
          vendorName={panel.record.vendorName}
          onClose={() => setPanel(null)}
        />
      ) : null}
    </PmShell>
  );
}
