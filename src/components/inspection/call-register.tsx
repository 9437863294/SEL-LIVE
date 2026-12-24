"use client";

/**
 * The inspection call register: finding a call, seeing when it is due and how it went, recording its
 * result, closing what had to be put right, offering what was rejected again, and printing it.
 *
 * Where results go through approval stages, a call says who has its result, and nobody records it a
 * second time meanwhile.
 *
 * The figures, the paging and the Excel file go by every call the filters leave, not only the page on
 * screen. Quantities are added up by unit, never across units.
 *
 * The page loads the project and mounts this with a `key`, so another project starts with no filters
 * and nothing open.
 */

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Ban,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  History,
  GitMerge,
  Hourglass,
  Loader2,
  Paperclip,
  PencilLine,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  SearchX,
  Settings,
  Trash2,
  Undo2,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { handover } from "@/components/indent/approval-support";
import {
  CallFilesDialog,
  shownCallFile,
  type CallFileChange,
} from "@/components/inspection/call-files";
import { ProposedResult } from "@/components/inspection/proposed-result";
import {
  InspectionResultDialog,
  type RecordedResult,
} from "@/components/inspection/result-dialog";
import { inspectionFailure, type InspectionRegisterData } from "@/components/inspection/use-inspection-workspace";
import { ApprovalStanding, WaitingCell, waitingAtText } from "@/components/mc/approval-standing";
import { RegisterSkeleton } from "@/components/mc/page-gate";
import { RegisterFilters } from "@/components/mc/register-filters";
import {
  ActivityDialog,
  DecisionDialog,
  ExpandButton,
  FactList,
  LineTable,
  RowDetails,
  RowMenu,
  UnitQuantity,
  type RowMenuAction,
} from "@/components/mc/register-parts";
import type { ProjectLoad } from "@/components/mc/use-project-load";
import {
  REGISTER_PAGE,
  useRegisterList,
  type RegisterSelection,
} from "@/components/mc/use-register-list";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import {
  FileFamilyIcon,
  MdlFileDialog,
  type ShownFile,
} from "@/components/project-management/mdl-file-preview";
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
import { isRequestOpen } from "@/lib/project-management-decision-stages";
import { takeBackResult } from "@/lib/project-management-inspection-approval";
import {
  inspectionPoLineKey,
  rejectedQtyOf,
  type InspectionCallItem,
} from "@/lib/project-management-inspection-quantity";
import {
  cancelCall,
  closePunchItem,
  type CallFileTarget,
} from "@/lib/project-management-inspection-records";
import {
  CALL_STATUS_TEXT,
  CALL_STATUS_TONE,
  CALL_VIEWS,
  buildCallRegister,
  callDue,
  callFiles,
  callRegisterExport,
  callViewCounts,
  filterCallRegister,
  isCallLive,
  isDecided,
  lineState,
  parseCallView,
  registerResult,
  reworkText,
  sortCallRegister,
  type CallFile,
  type CallRegisterRecord,
  type CallView,
} from "@/lib/project-management-inspection-register";
import {
  deleteInspectionDraft,
  rebuildInspectionPoLineBalances,
  syncInspectionGateRecords,
  type InspectionWorkspace,
} from "@/lib/project-management-inspection-service";
import type {
  InspectionResultApproval,
  PmInspectionContext,
} from "@/lib/project-management-inspection-workflow";
import {
  documentOptions,
  plural,
  stampDayText,
  stampMillis,
  sumByUnit,
  unitTotalText,
  type StatusTone,
  type UnitQty,
} from "@/lib/project-management-mc-register";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import type { PunchItem, PunchSeverity } from "@/lib/supply-gates";
import type { User } from "@/lib/types";
import { cn } from "@/lib/utils";

const VIEW_ICON: Record<CallView, LucideIcon> = {
  all: ClipboardList,
  Draft: PencilLine,
  Called: Hourglass,
  overdue: CalendarClock,
  approval: GitMerge,
  Completed: ClipboardCheck,
  rework: Wrench,
  punch: AlertTriangle,
  Cancelled: Ban,
};

const SEVERITY_TONE: Record<PunchSeverity, StatusTone> = {
  Critical: "danger",
  Major: "warning",
  Minor: "neutral",
};

const OFFLINE = "There is no internet connection, so nothing was changed. Try again once you are connected.";

export interface CallRights {
  /** Raise, finish, cancel and delete drafts. */
  canRequest: boolean;
  /** Record results, close punch items, change the files and rebuild the balances. */
  canRecord: boolean;
  /** Delete a file from the project's Documents when it is taken off a call. */
  canDeleteFiles: boolean;
}

/** What is being asked before it is done. */
type Question =
  | { kind: "delete"; record: CallRegisterRecord }
  | { kind: "takeBack"; record: CallRegisterRecord; request: InspectionResultApproval }
  | { kind: "rebuild" };

/** What is open over the register besides a plain question. */
type Panel =
  | { kind: "result"; record: CallRegisterRecord; request?: InspectionResultApproval }
  | { kind: "files" | "cancel" | "activity"; record: CallRegisterRecord }
  | { kind: "punch"; record: CallRegisterRecord; item: InspectionCallItem; punch: PunchItem };

const selectCalls = (
  records: readonly CallRegisterRecord[],
  { view, filters, sort, today }: RegisterSelection<CallView>,
): CallRegisterRecord[] => sortCallRegister(filterCallRegister(records, view, filters, today), sort);

const hasResults = (record: CallRegisterRecord): boolean => record.items.some(isDecided);

/** The approval that holds the lines to record now although no stage is left to decide it. */
const strandedRequest = (
  record: CallRegisterRecord,
  requests: readonly InspectionResultApproval[],
): InspectionResultApproval | undefined => {
  const [first] = record.toRecord;
  if (!first?.approvalId || record.toRecord.some((item) => item.approvalId !== first.approvalId)) return undefined;
  return requests.find((request) => request.id === first.approvalId && isRequestOpen(request));
};

/** Said before a call is cancelled while a result of it is in approval. */
const approvalNote = (record: CallRegisterRecord): string =>
  record.waiting.length + record.returned.length || record.isInspected
    ? " A result still in approval is dropped, and nobody is asked to approve it any more."
    : "";

/** What a call still waits with, which is all that cancelling gives back. */
const openQuantity = (record: CallRegisterRecord): string =>
  unitTotalText(
    sumByUnit(
      record.items.filter((item) => !isDecided(item)).map((item) => ({ unit: item.unit, qty: item.offeredQty })),
    ),
  );
function questionText(question: Question) {
  if (question.kind === "delete") {
    return {
      title: `Delete the draft ${question.record.callNumber}?`,
      description: "The draft and its lines are removed for good. A draft holds no quantity, so no balance changes.",
      confirmLabel: "Delete draft",
      cancelLabel: "Keep it",
      destructive: true,
    };
  }
  if (question.kind === "takeBack") {
    const { record, request } = question;
    return {
      title: `Take the result of ${record.callNumber} back?`,
      description: `It is at ${request.currentStepName || "an approval stage"} now, and nobody is asked to approve it any more once you take it back. What was recorded is kept: correct it, then send it again from the first stage.`,
      confirmLabel: "Take it back",
      cancelLabel: "Leave it there",
      destructive: false,
    };
  }
  return {
    title: "Rebuild the balances?",
    description:
      "What is cleared, offered and accepted on every purchase order line, and each item's inspection status, is worked out again from this register and the clearances approved so far. Use it when a balance looks wrong. No call is changed.",
    confirmLabel: "Rebuild balances",
    cancelLabel: "Not now",
    destructive: false,
  };
}

/** What had to be put right on a call, open ones with a way to close them. */
function PunchItems({
  record,
  today,
  onClose,
}: {
  record: CallRegisterRecord;
  today: string;
  /** Left out for somebody who may not. */
  onClose?: (item: InspectionCallItem, punch: PunchItem) => void;
}) {
  const punches = record.items.flatMap((item) => (item.punchItems ?? []).map((punch) => ({ item, punch })));
  if (!punches.length) return null;
  const isCancelled = record.status === "Cancelled";
  return (
    <section className="space-y-1">
      <h3 className="text-xs font-semibold text-muted-foreground">Punch items</h3>
      <ul className="divide-y divide-border/60">
        {punches.map(({ item, punch }) => (
          <li
            key={`${item.id}-${punch.punchId}`}
            className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-1.5 text-sm"
          >
            <StatusBadge tone={SEVERITY_TONE[punch.severity] ?? "neutral"} className="shrink-0">
              {punch.severity}
            </StatusBadge>
            <p className="min-w-0 flex-1 basis-[14rem] break-words">
              {punch.description}
              {record.items.length > 1 ? (
                <span className="text-muted-foreground"> on {item.itemDescription}</span>
              ) : null}
            </p>
            {punch.closed ? (
              <span className="text-xs font-medium text-emerald-700">
                Closed{punch.closedDate ? ` on ${formatIsoDate(punch.closedDate)}` : ""}
                {punch.closedByName ? ` by ${punch.closedByName}` : ""}
                {punch.closingRemark ? (
                  <span className="font-normal text-muted-foreground">: “{punch.closingRemark}”</span>
                ) : null}
              </span>
            ) : isCancelled ? null : (
              <>
                <span
                  className={cn(
                    "text-xs font-medium",
                    punch.targetDate && punch.targetDate < today ? "text-rose-700" : "text-amber-700",
                  )}
                >
                  {!punch.targetDate
                    ? "Open"
                    : punch.targetDate < today
                      ? `Open, was to be closed by ${formatIsoDate(punch.targetDate)}`
                      : `Open, close by ${formatIsoDate(punch.targetDate)}`}
                </span>
                {onClose ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-11 sm:h-8"
                    onClick={() => onClose(item, punch)}
                  >
                    <CheckCircle2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    Close punch item
                  </Button>
                ) : null}
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A call's lines and its story. Drawn twice, in the card and under the row: nothing in it has state or an `id`. */
function CallDetails({
  record,
  workspace,
  users,
  today,
  onClosePunch,
  onOpenFile,
}: {
  record: CallRegisterRecord;
  workspace: InspectionRegisterData;
  users: readonly User[];
  today: string;
  onClosePunch?: (item: InspectionCallItem, punch: PunchItem) => void;
  onOpenFile: (file: CallFile) => void;
}) {
  const { call, items } = record;
  const allLines = [...items, ...record.dropped];
  const files = callFiles(call);
  const severalOrders = record.poNumbers.length > 1;
  const boqSlNo = (line: InspectionCallItem) => workspace.boqSlNoByBoqItemId.get(line.boqItemId ?? "") ?? "";
  const cancelledOn = stampDayText(call.cancelledAt);
  const hasFigures = call.status !== "Draft";
  const { approvals } = workspace;
  /** Oldest first. The figures of a closed one are the ones recorded below, or were refused. */
  const requests = (approvals?.requests ?? [])
    .filter((request) => request.callId === record.id)
    .sort((a, b) => stampMillis(a.createdAt) - stampMillis(b.createdAt));
  return (
    <RowDetails>
      <FactList
        facts={[
          { label: "Vendor", value: record.vendorName },
          { label: severalOrders ? "Purchase orders" : "Purchase order", value: record.poNumbers.join(", ") },
          { label: "Date offered", value: record.callDate ? formatIsoDate(record.callDate) : "" },
          { label: "Inspected on", value: call.inspectionDate ? formatIsoDate(call.inspectionDate) : "" },
          { label: "Inspector", value: call.inspectorName?.trim() },
          { label: "Inspecting agency", value: call.agency?.trim() },
          { label: "Raised by", value: call.createdByName },
          {
            label: record.status === "Cancelled" ? "Cancelled" : "Rest cancelled",
            value: [cancelledOn, call.cancelledByName ? `by ${call.cancelledByName}` : ""].filter(Boolean).join(" "),
          },
          { label: "Reason for cancelling", value: call.cancelRemarks?.trim(), wide: true },
          { label: "Remarks", value: call.remarks?.trim(), wide: true },
        ]}
      />
      <LineTable
        label={`Lines of ${record.callNumber}`}
        lines={allLines}
        columns={[
          { header: "Item", className: "min-w-[12rem] font-medium", cell: (line) => <ClampedText text={line.itemDescription} /> },
          ...(allLines.some(boqSlNo)
            ? [{ header: "BOQ SL No", className: "whitespace-nowrap", cell: (line: InspectionCallItem) => boqSlNo(line) || "—" }]
            : []),
          ...(severalOrders
            ? [{ header: "Purchase order", className: "whitespace-nowrap", cell: (line: InspectionCallItem) => line.poNumber || "—" }]
            : []),
          { header: "Unit", cell: (line) => line.unit || "—" },
          {
            header: "Cleared",
            align: "right",
            cell: (line) => {
              const ledger = workspace.ledgers.get(inspectionPoLineKey(line.poId, line.poLineId));
              return ledger ? formatQuantity(ledger.clearedQty) : "—";
            },
          },
          {
            header: "Offered",
            align: "right",
            className: "font-semibold",
            cell: (line) => formatQuantity(toNumber(line.offeredQty)),
          },
          ...(hasFigures
            ? [
                {
                  header: "Accepted",
                  align: "right" as const,
                  cell: (line: InspectionCallItem) =>
                    isDecided(line) ? (
                      <span className="font-semibold text-emerald-700">{formatQuantity(toNumber(line.acceptedQty))}</span>
                    ) : (
                      "—"
                    ),
                },
                {
                  header: "Rejected",
                  align: "right" as const,
                  cell: (line: InspectionCallItem) => {
                    if (!isDecided(line)) return "—";
                    const rejected = rejectedQtyOf(line);
                    return (
                      <span className={cn(rejected > 0 && "font-semibold text-rose-700")}>{formatQuantity(rejected)}</span>
                    );
                  },
                },
              ]
            : []),
          {
            header: "Result",
            cell: (line) => {
              const { result } = lineState(record, line);
              return <StatusBadge tone={result.tone}>{result.text}</StatusBadge>;
            },
          },
          ...(isCallLive(call.status) || call.status === "Completed"
            ? [
                {
                  header: "Next step",
                  className: "min-w-[9rem]",
                  cell: (line: InspectionCallItem) => lineState(record, line).next || "—",
                },
              ]
            : []),
          ...(record.reworkLeft.length
            ? [
                {
                  header: "To offer again",
                  align: "right" as const,
                  className: "whitespace-nowrap",
                  cell: (line: InspectionCallItem) => formatQuantity(record.rework.get(line.id) ?? 0),
                },
              ]
            : []),
          ...(items.some((line) => line.rework)
            ? [
                {
                  header: "Offered again",
                  className: "min-w-[12rem] break-words",
                  cell: (line: InspectionCallItem) => (line.rework ? reworkText(line.rework) : "—"),
                },
              ]
            : []),
          ...(allLines.some((line) => line.remarks?.trim())
            ? [
                {
                  header: "Reason or remarks",
                  className: "min-w-[12rem] break-words",
                  cell: (line: InspectionCallItem) => line.remarks?.trim() || "—",
                },
              ]
            : []),
        ]}
      />
      {approvals
        ? requests.map((request) => (
            <div key={request.id} className="space-y-3">
              {isRequestOpen(request) ? <ProposedResult request={request} /> : null}
              <ApprovalStanding request={request} users={users} readAt={approvals.loadedAt} />
            </div>
          ))
        : null}
      <PunchItems record={record} today={today} onClose={onClosePunch} />
      {files.length ? (
        <section className="space-y-1.5">
          <h3 className="text-xs font-semibold text-muted-foreground">Reports and photos</h3>
          <ul className="flex flex-wrap gap-2">
            {files.map((file) => (
              <li key={file.documentId} className="min-w-0 max-w-full">
                <button
                  type="button"
                  onClick={() => onOpenFile(file)}
                  className="flex min-h-11 max-w-full items-center gap-2 rounded-md border border-border/60 bg-card px-3 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9 sm:max-w-xs"
                >
                  <FileFamilyIcon name={file.fileName} className="shrink-0 text-violet-700" />
                  <span className="min-w-0 truncate" title={file.fileName}>
                    {file.fileName}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </RowDetails>
  );
}

export function InspectionCallRegister({
  context,
  projectName,
  globalProjectName,
  back,
  load,
  rights,
}: {
  context: PmInspectionContext;
  projectName: string;
  globalProjectName: string;
  back: BackNavigation;
  load: ProjectLoad<InspectionRegisterData>;
  rights: CallRights;
}) {
  const { toast } = useToast();
  const { user, users } = useAuth();
  const { canRequest, canRecord, canDeleteFiles } = rights;
  const { globalProjectId } = context;
  const workspace = load.data;

  /** Kept after it is answered, so the dialog does not empty itself while it closes. */
  const [question, setQuestion] = useState<Question | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [shownFile, setShownFile] = useState<ShownFile | null>(null);
  /** The call just changed, until the register it was changed on has been read again. */
  const [changed, setChanged] = useState<{ id: string; on: InspectionWorkspace | null } | null>(null);
  /** Files came or went while a dialog was open; the register is read again once, when it closes. */
  const wereFilesChanged = useRef(false);

  const approvals = workspace?.approvals ?? null;
  const records = useMemo(
    () =>
      workspace
        ? buildCallRegister(workspace.calls, workspace.items, {
            approvals: workspace.approvals && {
              requests: workspace.approvals.requests,
              stageCount: workspace.approvals.steps.length,
            },
            ledgers: workspace.ledgers,
          })
        : [],
    [workspace],
  );
  const rates = useMemo(
    () => new Map((workspace?.poLines ?? []).map((line) => [inspectionPoLineKey(line.poId, line.poLineId), line.rate])),
    [workspace],
  );
  const list = useRegisterList({ records, parseView: parseCallView, select: selectCalls });
  const { shown, today, expanded, toggle } = list;
  const counts = useMemo(() => callViewCounts(records, today), [records, today]);
  const options = useMemo(() => documentOptions(records), [records]);
  // Nothing about approval is shown on a project that has none.
  const views = CALL_VIEWS.filter(
    (entry) => entry.key !== "approval" || approvals?.route === "stages" || counts.approval > 0 || list.view === "approval",
  );

  const ask = (next: Question) => {
    setQuestion(next);
    setIsAsking(true);
  };

  const log = (action: string, details: Record<string, unknown>, record?: CallRegisterRecord) => {
    if (!user) return;
    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: context.activityModule,
      action,
      details: { project: projectName, ...(record ? { callNumber: record.callNumber } : {}), ...details },
      ...(record ? { recordId: record.id, recordRef: record.callNumber } : {}),
    });
  };

  /** Reads the register again; until it arrives the row says it is being updated. */
  const refresh = (id = "") => {
    setChanged(id ? { id, on: workspace } : null);
    load.reload();
  };

  /** Said after a save whose item statuses did not follow it. */
  const pendingText = (itemsPending: boolean): string =>
    itemsPending
      ? ` The balances or item statuses were not updated with it.${canRecord ? " Use Rebuild balances to bring them up to date." : ""}`
      : "";

  const closePanel = () => {
    setPanel(null);
    if (!wereFilesChanged.current || !panel) return;
    wereFilesChanged.current = false;
    refresh(panel.record.id);
  };

  const handleFileChange = (record: CallRegisterRecord) => (change: CallFileChange, file: CallFile) => {
    wereFilesChanged.current = true;
    log(`${change} Inspection File`, { fileName: file.fileName }, record);
  };

  const handleRecorded = (record: CallRegisterRecord) => (result: RecordedResult) => {
    const { sentTo } = result;
    log(
      sentTo ? "Send Inspection Result For Approval" : "Record Inspection Result",
      {
        lines: result.lines,
        offeredQty: unitTotalText(result.offered),
        acceptedQty: unitTotalText(result.accepted),
        rejectedQty: unitTotalText(result.rejected),
        ...(sentTo ? { stage: sentTo.currentStepName } : {}),
      },
      record,
    );
    toast({
      title: `Result of ${record.callNumber} ${sentTo ? "sent for approval" : "recorded"}`,
      description: `${unitTotalText(result.accepted)} accepted, ${unitTotalText(result.rejected)} rejected.${
        sentTo ? ` ${handover(sentTo.currentStepName, sentTo.assignees, users).text}` : ""
      }${
        result.later
          ? ` ${plural(result.later, "line")} still ${result.later === 1 ? "awaits its" : "await their"} result.`
          : ""
      }${pendingText(result.itemsPending)}`,
    });
    refresh(record.id);
  };

  /** Cancels a call. Resolves to what went wrong in words, or to nothing when it is done. */
  const cancel = async (record: CallRegisterRecord, reason: string): Promise<string | void> => {
    if (!user) return "You have been signed out. Sign in, then try again.";
    if (!navigator.onLine) return OFFLINE;
    const freed = openQuantity(record);
    let saved: Awaited<ReturnType<typeof cancelCall>>;
    try {
      saved = await cancelCall({
        globalProjectId,
        callId: record.id,
        actor: { id: user.id, name: user.name },
        reason,
      });
    } catch (error) {
      console.error("Failed to cancel the inspection call:", error);
      // Somebody may have recorded or cancelled it meanwhile: show how it stands now.
      load.reload();
      return inspectionFailure(error, "Check the internet, then try again.").text;
    }
    log("Cancel Inspection Call", reason ? { reason } : {}, record);
    const isPart = saved.status === "Completed";
    toast({
      title: isPart ? `The rest of ${record.callNumber} cancelled` : `${record.callNumber} cancelled`,
      description: `${freed} is free again and can be offered on another call.${
        isPart ? " The results recorded on the other lines stand." : ""
      }${pendingText(saved.itemsPending)}`,
    });
    refresh(record.id);
  };

  /** Closes a punch item. Resolves to what went wrong in words, or to nothing when it is done. */
  const closePunch = async (
    { record, item, punch }: Extract<Panel, { kind: "punch" }>,
    remark: string,
  ): Promise<string | void> => {
    if (!user) return "You have been signed out. Sign in, then try again.";
    if (!navigator.onLine) return OFFLINE;
    let itemsPending: boolean;
    try {
      ({ itemsPending } = await closePunchItem({
        globalProjectId,
        itemId: item.id,
        punchId: punch.punchId,
        closedDate: today,
        remark,
        actor: { id: user.id, name: user.name },
      }));
    } catch (error) {
      console.error("Failed to close the punch item:", error);
      // Somebody may have closed it meanwhile: show how it stands now.
      load.reload();
      return inspectionFailure(error, "Check the internet, then try again.").text;
    }
    log(
      "Close Punch Item",
      {
        item: item.itemDescription,
        punchItem: punch.description,
        severity: punch.severity,
        ...(remark ? { remark } : {}),
      },
      record,
    );
    toast({
      title: "Punch item closed",
      description: `“${punch.description}” on ${record.callNumber}.${pendingText(itemsPending)}`,
    });
    refresh(record.id);
  };

  const handleConfirmed = async () => {
    if (!question || !user) return;
    let problem = "";
    if (!navigator.onLine) {
      problem = OFFLINE;
    } else {
      try {
        if (question.kind === "delete") {
          const { record } = question;
          await deleteInspectionDraft(globalProjectId, record.id);
          log("Delete Inspection Call Draft", { vendor: record.vendorName, lines: record.itemCount }, record);
          toast({ title: `Draft ${record.callNumber} deleted` });
          refresh(record.id);
        } else if (question.kind === "takeBack") {
          const { record, request } = question;
          await takeBackResult({
            globalProjectId,
            requestId: request.id,
            actor: { id: user.id, name: user.name },
          });
          log("Take Back Inspection Result", { stage: request.currentStepName }, record);
          toast({
            title: `Result of ${record.callNumber} taken back`,
            description: "Press Correct on its row to change it and send it again.",
          });
          refresh(record.id);
        } else {
          const lines = await rebuildInspectionPoLineBalances(globalProjectId);
          // Both are worked out from the calls, so they only ever drift together.
          const items = await syncInspectionGateRecords(globalProjectId);
          log("Rebuild Inspection Balances", { lines, items });
          toast({
            title: "Balances rebuilt",
            description: `${plural(lines, "purchase order line")} worked out again, and ${plural(items, "item status", "item statuses")} brought up to date.`,
          });
          refresh();
        }
      } catch (error) {
        console.error(`An inspection register action failed (${question.kind}):`, error);
        problem = inspectionFailure(error, "Check the internet, then try again.").text;
        // Somebody else may have done it meanwhile: show how it stands now.
        if (question.kind !== "rebuild") load.reload();
      }
    }
    if (problem) {
      toast({
        title: {
          delete: "The draft was not deleted",
          takeBack: "The result was not taken back",
          rebuild: "The balances were not rebuilt",
        }[question.kind],
        description: problem,
        variant: "destructive",
      });
      // Leaves the question open, so it can be tried again.
      throw new Error(problem);
    }
  };

  const targetOf = (record: CallRegisterRecord, actor: { id: string; name: string }): CallFileTarget => ({
    project: { id: context.mappingId, projectName, globalProjectId, globalProjectName },
    callId: record.id,
    callNumber: record.callNumber,
    actor: { id: actor.id, name: actor.name },
  });

  /** A new call with what this one rejected already on it. */
  const reworkHref = (record: CallRegisterRecord): string =>
    `${context.inspectionHref("new")}&rework=${encodeURIComponent(record.id)}`;

  const menuFor = (record: CallRegisterRecord): RowMenuAction[] => {
    const fileCount = callFiles(record.call).length;
    const canChangeFiles = canRecord && record.status !== "Cancelled";
    return [
      ...(canRecord && record.toRecord.length && (record.returned.length || record.waiting.length)
        ? [
            {
              key: "record",
              label: "Record the other lines",
              icon: ClipboardCheck,
              onSelect: () => setPanel({ kind: "result" as const, record }),
            },
          ]
        : []),
      ...(canRecord
        ? record.waiting.map((request) => ({
            key: `take-back-${request.id}`,
            label: record.waiting.length > 1 ? `Take back: ${request.description}` : "Take back from approval",
            icon: Undo2,
            onSelect: () => ask({ kind: "takeBack" as const, record, request }),
          }))
        : []),
      ...(canRequest && record.reworkLeft.length && isCallLive(record.status)
        ? [{ key: "rework", label: "Offer rejected again", icon: RefreshCw, href: reworkHref(record) }]
        : []),
      {
        key: "print",
        label: "Print",
        icon: Printer,
        href: context.inspectionHref(`calls/${encodeURIComponent(record.id)}/print`),
        newTab: true,
      },
      ...(record.status !== "Draft" && (fileCount || canChangeFiles)
        ? [
            {
              key: "files",
              label: fileCount ? `Reports and photos (${fileCount})` : "Add reports or photos",
              icon: Paperclip,
              onSelect: () => setPanel({ kind: "files" as const, record }),
            },
          ]
        : []),
      { key: "activity", label: "Activity", icon: History, onSelect: () => setPanel({ kind: "activity", record }) },
      ...(canRequest && isCallLive(record.status)
        ? [
            {
              key: "cancel",
              label: hasResults(record) ? "Cancel the rest" : "Cancel call",
              icon: Ban,
              danger: true,
              onSelect: () => setPanel({ kind: "cancel" as const, record }),
            },
          ]
        : []),
      ...(canRequest && record.status === "Draft"
        ? [
            {
              key: "delete",
              label: "Delete draft",
              icon: Trash2,
              danger: true,
              onSelect: () => ask({ kind: "delete" as const, record }),
            },
          ]
        : []),
    ];
  };

  /** What a call came to in one unit, the rest behind the title. */
  const quantity = (totals: readonly UnitQty[], className?: string) => (
    <UnitQuantity totals={totals} className={className} />
  );
  /** Only what counts: a cancelled call's result no longer does. */
  const resultOf = (record: CallRegisterRecord, totals: readonly UnitQty[]) =>
    record.status === "Cancelled" ? [] : totals;

  const columns: PmListColumn<CallRegisterRecord>[] = [
    {
      header: "Lines",
      className: "w-10",
      mobile: "omit",
      cell: (record) => (
        <ExpandButton
          isOpen={expanded.has(record.id)}
          label={`the lines of ${record.callNumber}`}
          onToggle={() => toggle(record.id)}
        />
      ),
    },
    {
      header: "Call no.",
      className: "whitespace-nowrap font-medium",
      mobile: "title",
      cell: (record) => record.callNumber,
    },
    {
      header: "Status",
      className: "whitespace-nowrap",
      mobile: "aside",
      cell: (record) => {
        const result = registerResult(record);
        return (
          <StatusBadge tone={result?.tone ?? CALL_STATUS_TONE[record.status]} title={result?.text}>
            {result?.short ?? result?.text ?? CALL_STATUS_TEXT[record.status] ?? record.status}
          </StatusBadge>
        );
      },
    },
    {
      header: "Item",
      mobile: "title",
      cell: (record) => (
        <span className="block truncate sm:max-w-[10rem] min-[1800px]:max-w-[14rem]" title={record.itemLabel}>
          {record.itemLabel || "—"}
        </span>
      ),
    },
    {
      header: "Offered",
      align: "right",
      cell: (record) => quantity(record.offered, "font-semibold"),
    },
    {
      header: "Accepted",
      align: "right",
      cell: (record) => {
        const totals = resultOf(record, record.accepted);
        return quantity(totals, totals.some((total) => total.qty > 0) ? "font-semibold text-emerald-700" : undefined);
      },
    },
    // Left out until the project has a rejection, so a clean register stays narrow.
    ...(records.some((record) => record.rejectedQty > 0)
      ? [
          {
            header: "Rejected",
            align: "right" as const,
            className: "hidden 2xl:table-cell",
            cell: (record: CallRegisterRecord) => {
              const totals = resultOf(record, record.rejected);
              return quantity(totals, totals.some((total) => total.qty > 0) ? "font-semibold text-rose-700" : undefined);
            },
          },
        ]
      : []),
    {
      header: "Vendor",
      className: "hidden min-[1720px]:table-cell",
      cell: (record) => (
        <span className="block truncate sm:max-w-[9rem]" title={record.vendorName || undefined}>
          {record.vendorName || "—"}
        </span>
      ),
    },
    {
      header: "Date offered",
      className: "hidden whitespace-nowrap min-[1800px]:table-cell",
      cell: (record) => (record.callDate ? formatIsoDate(record.callDate) : "—"),
    },
    {
      header: "Inspection",
      className: "whitespace-nowrap",
      cell: (record) => {
        const due = callDue(record, today);
        if (due.kind === "closed") {
          const day =
            record.status === "Completed"
              ? record.call.inspectionDate
              : [...record.waiting, ...record.returned][0]?.inspectionDate;
          return day ? formatIsoDate(day) : "—";
        }
        return (
          <span
            className={cn(
              due.kind === "overdue" && "font-medium text-rose-700",
              due.kind === "today" && "font-medium text-amber-700",
            )}
          >
            {due.text}
          </span>
        );
      },
    },
    {
      header: "Action",
      align: "right",
      className: PINNED_COLUMN,
      mobile: "footer",
      cell: (record) => {
        const isUpdating = changed?.id === record.id && changed.on === workspace && load.isReloading;
        const isOpen = expanded.has(record.id);
        const mine = record.waiting.find((request) => request.assignees.includes(user?.id ?? ""));
        const [returned] = record.returned;
        const waiting = mine ?? (canRecord && record.toRecord.length ? undefined : record.waiting[0]);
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
            ) : returned && canRecord ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5"
                onClick={() => setPanel({ kind: "result", record, request: returned })}
              >
                <PencilLine className="mr-1.5 h-4 w-4 text-violet-700" aria-hidden="true" />
                Correct
              </Button>
            ) : waiting && approvals ? (
              <WaitingCell
                request={waiting}
                steps={approvals.steps}
                users={users}
                userId={user?.id ?? ""}
                stageHref={(stageId) => context.inspectionHref(`stage/${stageId}`)}
                subject={`the result of ${record.callNumber}`}
              />
            ) : record.toRecord.length && canRecord ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5"
                onClick={() =>
                  setPanel({ kind: "result", record, request: strandedRequest(record, approvals?.requests ?? []) })
                }
              >
                <ClipboardCheck className="mr-1.5 h-4 w-4 text-violet-700" aria-hidden="true" />
                Record
              </Button>
            ) : record.status === "Completed" && record.reworkLeft.length && canRequest ? (
              <Button asChild variant="outline" size="sm" className="h-8 px-2.5 max-sm:min-h-11 max-sm:flex-1">
                <Link href={reworkHref(record)} aria-label={`Offer what ${record.callNumber} rejected again`}>
                  <RefreshCw className="mr-1.5 h-4 w-4 text-violet-700" aria-hidden="true" />
                  Offer again
                </Link>
              </Button>
            ) : record.status === "Draft" && canRequest ? (
              <Button asChild variant="outline" size="sm" className="h-8 px-2.5 max-sm:min-h-11 max-sm:flex-1">
                <Link
                  href={`${context.inspectionHref("new")}&draft=${encodeURIComponent(record.id)}`}
                  aria-label={`Continue ${record.callNumber}`}
                >
                  <PencilLine className="mr-1.5 h-4 w-4 text-violet-700" aria-hidden="true" />
                  Continue
                </Link>
              </Button>
            ) : null}
            {/* A phone card with actions on it does not open on a tap, as the table's row does. */}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="sm:hidden"
              aria-expanded={isOpen}
              onClick={() => toggle(record.id)}
            >
              {isOpen ? "Hide lines" : "Show lines"}
            </Button>
            {isUpdating ? null : <RowMenu label={`More for ${record.callNumber}`} actions={menuFor(record)} />}
          </div>
        );
      },
    },
  ];

  /** The figures over the list, for everything the filters leave. Drafts and cancelled calls offer nothing. */
  const isFiltered = shown.length !== records.length;
  const drafts = shown.filter((record) => record.status === "Draft").length;
  const awaiting = shown.filter((record) => isCallLive(record.status) && !record.isInspected);
  const inApproval = shown.filter((record) => record.waiting.length || record.returned.length).length;
  const overdue = awaiting.filter((record) => callDue(record, today).kind === "overdue").length;
  const offeredCalls = shown.filter((record) => record.status !== "Draft" && record.status !== "Cancelled");
  const offered = sumByUnit(offeredCalls.flatMap((record) => record.offered));
  const accepted = sumByUnit(offeredCalls.flatMap((record) => record.accepted));
  const rejected = sumByUnit(offeredCalls.flatMap((record) => record.rejected));
  const toOfferAgain = sumByUnit(offeredCalls.flatMap((record) => record.reworkLeft));
  const openPunch = offeredCalls.reduce((sum, record) => sum + record.openPunchCount, 0);
  const figure = (totals: readonly UnitQty[]) => <span title={unitTotalText(totals)}>{unitTotalText(totals, 2)}</span>;

  const asked = question ? questionText(question) : null;

  return (
    <PmShell
      sidebar={
        <PmSidebar
          title="Inspection register"
          subtitle={projectName}
          icon={ClipboardList}
          gradient="from-blue-500 to-indigo-600"
          activeValue={list.view}
          onChange={list.setView}
          groups={[
            {
              label: "Views",
              views: views.map((entry, index) => ({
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
              href: context.inspectionHref("settings"),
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
        title="Inspection register"
        icon={ClipboardList}
        breadcrumbs={[{ label: projectName || "Project" }, { label: "Inspections", href: context.inspectionHref() }]}
        backHref={back.href}
        backLabel={back.label}
        onBackClick={back.onClick}
        actions={
          canRecord || canRequest ? (
            <>
              {canRecord ? (
                <Button type="button" variant="outline" disabled={!workspace} onClick={() => ask({ kind: "rebuild" })}>
                  <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
                  Rebuild<span className="hidden sm:inline">&nbsp;balances</span>
                </Button>
              ) : null}
              {canRequest ? (
                <Button asChild>
                  <Link href={context.inspectionHref("new")}>
                    <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                    New call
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
                : `The inspection calls could not be read. ${load.error}`
            }
            onRetry={load.reload}
            retrying={load.isReloading}
          />
        ) : null}
        {workspace?.approvalsError ? (
          <PmLoadError
            message={`Where the results in approval stand could not be read, so they cannot be corrected or taken back just now. ${workspace.approvalsError}`}
            onRetry={load.reload}
            retrying={load.isReloading}
          />
        ) : null}
        {!workspace ? (
          load.error ? null : (
            <RegisterSkeleton />
          )
        ) : (
          <>
            <DprStatStrip label="Inspection figures">
              <DprStat
                label="Calls"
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
                label="Awaiting inspection"
                value={formatQuantity(awaiting.length)}
                detail={
                  overdue ? (
                    <span className="font-semibold text-rose-700">{formatQuantity(overdue)} overdue</span>
                  ) : inApproval ? (
                    `${plural(inApproval, "result")} in approval`
                  ) : awaiting.length ? (
                    "none overdue"
                  ) : (
                    "nothing waiting"
                  )
                }
                accent="#d97706"
              />
              <DprStat
                label="Accepted"
                value={figure(accepted)}
                valueClassName="text-clip text-base"
                detail={
                  openPunch ? (
                    <span className="font-semibold text-amber-700">{plural(openPunch, "punch item")} open</span>
                  ) : offered.length ? (
                    `of ${unitTotalText(offered, 2)} offered`
                  ) : (
                    "nothing offered yet"
                  )
                }
                accent="#059669"
              />
              <DprStat
                label="Rejected"
                value={figure(rejected)}
                valueClassName="text-clip text-base"
                detail={
                  toOfferAgain.length
                    ? `${unitTotalText(toOfferAgain, 2)} to offer again`
                    : rejected.some((total) => total.qty > 0)
                      ? "all offered again"
                      : "nothing rejected"
                }
                accent="#e11d48"
              />
            </DprStatStrip>

            <RegisterFilters
              placeholder="Number, item, vendor…"
              searchLabel="Search calls by number, item, vendor, purchase order, inspector or agency"
              noun="call"
              dateLabel="Date offered"
              views={views}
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
                  On Inspections, raising and cancelling a call, and offering rejected quantity again, need the
                  “Request” right. Recording, correcting and taking back a result, closing a punch item, changing the
                  files and rebuilding the balances need “Record Result”. A result that goes through the approval stages
                  is approved there, by the people set on each stage.
                </>
              }
              exportFile={{
                filename: `Inspection register ${projectName} ${today}`,
                sheetName: "Inspection calls",
                build: () => callRegisterExport(shown, today, (request) => waitingAtText(request, users) || "To be corrected"),
              }}
            />

            <PmDataList
              rows={list.paging.rows}
              columns={columns}
              dense
              onRowClick={(record) => toggle(record.id)}
              expandedIds={expanded}
              renderExpanded={(record) => (
                <CallDetails
                  record={record}
                  workspace={workspace}
                  users={users}
                  today={today}
                  onClosePunch={
                    canRecord ? (item, punch) => setPanel({ kind: "punch", record, item, punch }) : undefined
                  }
                  onOpenFile={(file) => setShownFile(shownCallFile(file, record.callNumber))}
                />
              )}
              empty={
                records.length === 0 ? (
                  <PmEmptyState
                    icon={ClipboardList}
                    title={`No inspection call has been raised on ${projectName || "this project"} yet`}
                    description="A call offers cleared material to the inspector. What passes can go on to its MDCC."
                    action={
                      canRequest ? (
                        <Button asChild variant="outline" size="sm">
                          <Link href={context.inspectionHref("new")}>
                            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                            Raise the first call
                          </Link>
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  <PmEmptyState
                    icon={SearchX}
                    title="No call matches"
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
        />
      ) : null}
      {panel?.kind === "cancel" ? (
        <DecisionDialog
          key={panel.record.id}
          decision={
            hasResults(panel.record)
              ? {
                  title: `Cancel the rest of ${panel.record.callNumber}?`,
                  text: `Only the lines without a result are cancelled: ${openQuantity(panel.record)} goes back to the balance and can be offered on another call. The results recorded so far stand, and the call then reads as inspected.${approvalNote(panel.record)}`,
                  reasonLabel: "Reason, if there is one to note",
                  confirmLabel: "Cancel the rest",
                  busyLabel: "Cancelling…",
                  destructive: true,
                }
              : {
                  title: `Cancel ${panel.record.callNumber}?`,
                  text: `${unitTotalText(panel.record.offered)} goes back to the balance and can be offered on another call. The call stays on the register as cancelled.${approvalNote(panel.record)}`,
                  reasonLabel: "Reason, if there is one to note",
                  confirmLabel: "Cancel the call",
                  busyLabel: "Cancelling…",
                  destructive: true,
                }
          }
          onClose={closePanel}
          onConfirm={(reason) => cancel(panel.record, reason)}
        />
      ) : null}
      {panel?.kind === "punch" ? (
        <DecisionDialog
          key={panel.punch.punchId}
          decision={{
            title: "Close this punch item?",
            text: `“${panel.punch.description}” on ${panel.item.itemDescription}. Close it once it has been put right. It stays on ${panel.record.callNumber}, marked closed today by you, and cannot be opened again.`,
            reasonLabel: "What was done about it, if there is something to note",
            confirmLabel: "Close punch item",
            busyLabel: "Closing…",
          }}
          onClose={closePanel}
          onConfirm={(remark) => closePunch(panel, remark)}
        />
      ) : null}
      {panel?.kind === "result" && user ? (
        <InspectionResultDialog
          key={`${panel.record.id}/${panel.request?.id ?? ""}`}
          record={panel.record}
          request={panel.request}
          requests={approvals?.requests ?? []}
          rateOf={(item) => rates.get(inspectionPoLineKey(item.poId, item.poLineId))}
          target={targetOf(panel.record, user)}
          canDeleteFiles={canDeleteFiles}
          onFileChange={handleFileChange(panel.record)}
          onRecorded={handleRecorded(panel.record)}
          onClose={closePanel}
        />
      ) : null}
      {panel?.kind === "files" && user ? (
        <CallFilesDialog
          key={panel.record.id}
          target={targetOf(panel.record, user)}
          initial={callFiles(panel.record.call)}
          canEdit={canRecord && panel.record.status !== "Cancelled"}
          canDeleteStored={canDeleteFiles}
          onChanged={handleFileChange(panel.record)}
          onClose={closePanel}
        />
      ) : null}
      {panel?.kind === "activity" ? (
        <ActivityDialog
          recordId={panel.record.id}
          number={panel.record.callNumber}
          vendorName={panel.record.vendorName}
          onClose={closePanel}
        />
      ) : null}
      <MdlFileDialog file={shownFile} onClose={() => setShownFile(null)} />
    </PmShell>
  );
}
