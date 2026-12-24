"use client";

/**
 * Recording the result of an inspection call: how much of each line was accepted and rejected, why,
 * and what has to be put right.
 *
 * It is mostly filled in on a phone, standing in the vendor's works. So the boxes are large and
 * nothing is filled in beforehand, a line can be left for later, and what is typed is kept on the
 * device until it is recorded: a lost connection, a closed tab or a flat battery costs nothing.
 *
 * Where results go through approval stages, this sends the result to the first one instead, and
 * corrects one that came back. Which of the two it is, is asked again when it is saved.
 *
 * Mounted when it opens and unmounted when it closes. `useCallFiles` sends the reports and photos on
 * its own, so they do not wait for the result, nor the result for them.
 */

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  ClipboardCheck,
  GitMerge,
  History,
  Loader2,
  Plus,
  Trash2,
} from "lucide-react";
import { approvalResolvers } from "@/components/indent/approval-support";
import { INVALID_CONTROL } from "@/components/indent/form-field";
import {
  CallFilesPanel,
  StopSendingDialog,
  useCallFiles,
  type CallFileChange,
} from "@/components/inspection/call-files";
import { inspectionFailure } from "@/components/inspection/use-inspection-workspace";
import { useProjectLoad } from "@/components/mc/use-project-load";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { ClampedText } from "@/components/shared/clamped-text";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import { readDecisionWorkflow, type StageTurn } from "@/lib/project-management-decision-requests";
import { isSentBack, orderValue, returnOf } from "@/lib/project-management-decision-stages";
import { openResultApproval, sendResultForApproval } from "@/lib/project-management-inspection-approval";
import {
  resultStatusFor,
  type InspectionCallItem,
} from "@/lib/project-management-inspection-quantity";
import {
  recordCallResult,
  type CallFileTarget,
} from "@/lib/project-management-inspection-records";
import {
  callFiles,
  checkResult,
  isDecided,
  isLineStarted,
  lineResult,
  nextPunchId,
  parseResultDraft,
  refusalOfLine,
  resultBalance,
  resultDraftKey,
  resultDraftOf,
  resultLineOf,
  resultPayload,
  serialiseResultDraft,
  withAccepted,
  withRejected,
  type CallFile,
  type CallRegisterRecord,
  type PunchDraft,
  type ResultDraft,
  type ResultLineDraft,
} from "@/lib/project-management-inspection-register";
import {
  DEFAULT_INSPECTION_RESULT_STEPS,
  INSPECTION_RESULT_WORKFLOW_DOC_ID,
  type InspectionResultApproval,
} from "@/lib/project-management-inspection-workflow";
import {
  parseQtyInput,
  plural,
  qtyWithUnit,
  round3,
  stampText,
  sumByUnit,
  unitTotalText,
  type UnitQty,
} from "@/lib/project-management-mc-register";
import { toNumber } from "@/lib/quantity-format";
import { PUNCH_SEVERITIES, type PunchSeverity } from "@/lib/supply-gates";
import { cn } from "@/lib/utils";

export interface RecordedResult {
  /** Lines recorded now. */
  lines: number;
  /** Lines of the call that still await their result. */
  later: number;
  offered: UnitQty[];
  accepted: UnitQty[];
  rejected: UnitQty[];
  /** Saved, but the project's item statuses were not brought up to date with it. */
  itemsPending: boolean;
  /** The stage it was sent to for approval; null when it was recorded at once. */
  sentTo: StageTurn | null;
}

/* ── Keeping what is typed on this device ───────────────────────────────────────────────────── */

/** A private window or a full disk refuses; what is typed then lasts only as long as the dialog. */
function keepOnDevice(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Nothing to do: recording still works.
  }
}

function keptOnDevice(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

const isStarted = (draft: ResultDraft) => Object.values(draft.lines).some(isLineStarted);

/* ── One line ───────────────────────────────────────────────────────────────────────────────── */

/** Large on a phone, where a thumb finds it. */
const FIELD = "h-12 text-base sm:h-10 sm:text-sm";

function Problem({ id, children }: { id: string; children: string }) {
  return (
    <p id={id} className="text-xs font-medium text-rose-700">
      {children}
    </p>
  );
}

function QuantityBox({
  id,
  label,
  unit,
  value,
  problem,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  unit: string;
  value: string;
  problem: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id}>
        {label}
        {unit ? <span className="font-normal text-muted-foreground"> ({unit})</span> : null}
      </Label>
      {/* Text, not `type="number"`: a mouse wheel over a number box changes it unnoticed. */}
      <Input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        disabled={disabled}
        onFocus={(event) => event.target.select()}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-problem` : undefined}
        className={cn(
          "h-14 text-right text-xl font-semibold tabular-nums sm:h-11 sm:text-lg",
          problem && INVALID_CONTROL,
        )}
      />
      {problem ? <Problem id={`${id}-problem`}>{problem}</Problem> : null}
    </div>
  );
}

function PunchFields({
  punch,
  problem,
  targetProblem,
  disabled,
  onChange,
  onRemove,
}: {
  punch: PunchDraft;
  problem: string;
  targetProblem: string;
  disabled: boolean;
  onChange: (change: Partial<PunchDraft>) => void;
  onRemove: () => void;
}) {
  const id = `punch-${punch.punchId}`;
  return (
    <li className="grid grid-cols-2 gap-3 border-t border-border/60 pt-3 sm:grid-cols-[minmax(0,1fr)_9rem_10.5rem_auto] sm:items-start">
      <div className="col-span-2 min-w-0 space-y-1 sm:col-span-1">
        <Label htmlFor={id}>What is to be put right</Label>
        <Input
          id={id}
          className={cn(FIELD, problem && INVALID_CONTROL)}
          value={punch.description}
          disabled={disabled}
          onChange={(event) => onChange({ description: event.target.value })}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
        />
        {problem ? <Problem id={`${id}-problem`}>{problem}</Problem> : null}
      </div>
      <div className="min-w-0 space-y-1">
        <Label htmlFor={`${id}-severity`}>Severity</Label>
        <Select
          value={punch.severity}
          disabled={disabled}
          onValueChange={(severity) => onChange({ severity: severity as PunchSeverity })}
        >
          <SelectTrigger id={`${id}-severity`} className={cn("text-left", FIELD)}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PUNCH_SEVERITIES.map((severity) => (
              <SelectItem key={severity} value={severity}>
                {severity}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="min-w-0 space-y-1">
        <Label htmlFor={`${id}-target`}>Close by</Label>
        <Input
          id={`${id}-target`}
          type="date"
          className={cn(FIELD, targetProblem && INVALID_CONTROL)}
          value={punch.targetDate}
          disabled={disabled}
          onChange={(event) => onChange({ targetDate: event.target.value })}
          aria-invalid={targetProblem ? true : undefined}
          aria-describedby={targetProblem ? `${id}-target-problem` : undefined}
        />
        {targetProblem ? <Problem id={`${id}-target-problem`}>{targetProblem}</Problem> : null}
      </div>
      <Button
        type="button"
        variant="ghost"
        className="col-span-2 h-11 text-muted-foreground sm:col-span-1 sm:mt-6 sm:h-10 sm:w-10 sm:px-0"
        disabled={disabled}
        onClick={onRemove}
        aria-label={`Remove punch item ${punch.description.trim() || "without a description"}`}
      >
        <Trash2 className="h-4 w-4 max-sm:mr-2" aria-hidden="true" />
        <span className="sm:hidden">Remove this punch item</span>
      </Button>
    </li>
  );
}

function ResultLine({
  item,
  refusal,
  line,
  problemOf,
  wasTried,
  disabled,
  onChange,
}: {
  item: InspectionCallItem;
  /** Why its last result was refused, and by whom; empty when it was not. */
  refusal: string;
  line: ResultLineDraft;
  /** What is wrong with a box, by the names `checkResult` gives them; empty when nothing is. */
  problemOf: (field: string) => string;
  wasTried: boolean;
  disabled: boolean;
  onChange: (line: ResultLineDraft) => void;
}) {
  const offered = round3(toNumber(item.offeredQty));
  const accepted = parseQtyInput(line.accepted);
  const balance = resultBalance(line, item);
  const isPassed = balance.state === "ok" && accepted === offered;
  const isFailed = balance.state === "ok" && accepted === 0;
  const isPartRejected = balance.state === "ok" && !isPassed;
  // A box left empty is only a mistake once somebody has tried to record it.
  const typedProblem = (field: string, typed: string) => (wasTried || typed.trim() ? problemOf(field) : "");
  const reasonProblem = wasTried ? problemOf(`reason-${item.id}`) : "";
  const outcome =
    balance.state === "ok"
      ? lineResult(
          {
            ...item,
            acceptedQty: accepted ?? 0,
            punchItems: line.punch.map((punch) => ({ ...punch, closed: false })),
            status: resultStatusFor(
              accepted ?? 0,
              line.punch.map((punch) => ({ ...punch, closed: false })),
            ),
          },
          { status: "Called" },
        )
      : null;
  const hasProblem =
    wasTried &&
    [`accepted-${item.id}`, `rejected-${item.id}`, `reason-${item.id}`]
      .concat(line.punch.flatMap((punch) => [`punch-${punch.punchId}`, `target-${punch.punchId}`]))
      .some((field) => problemOf(field));

  const changePunch = (punchId: string, change: Partial<PunchDraft>) =>
    onChange({
      ...line,
      punch: line.punch.map((punch) => (punch.punchId === punchId ? { ...punch, ...change } : punch)),
    });

  return (
    <section
      aria-label={item.itemDescription}
      className={cn(
        "space-y-3 rounded-2xl border bg-card p-3 shadow-sm sm:p-4",
        hasProblem ? "border-rose-300" : "border-border/60",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
        <div className="min-w-0 flex-1 basis-[12rem]">
          <h3 className="text-sm font-semibold leading-snug">
            <ClampedText text={item.itemDescription} />
          </h3>
          <p className="mt-0.5 break-words text-xs text-muted-foreground">{item.poNumber}</p>
        </div>
        <StatusBadge tone={outcome?.tone ?? "neutral"} className="shrink-0">
          {outcome?.text ?? "Awaiting result"}
        </StatusBadge>
      </div>
      {refusal ? (
        <p className="break-words rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {refusal}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm max-sm:basis-full sm:mr-auto">
          Offered <b className="text-base font-semibold tabular-nums">{qtyWithUnit(offered, item.unit)}</b>
        </p>
        <Button
          type="button"
          variant="outline"
          className={cn("h-11 flex-1 sm:h-9 sm:flex-none", isPassed && "border-emerald-500 bg-emerald-50 text-emerald-800")}
          aria-pressed={isPassed}
          disabled={disabled}
          onClick={() => onChange(withAccepted(line, offered, String(offered)))}
        >
          All accepted
        </Button>
        <Button
          type="button"
          variant="outline"
          className={cn("h-11 flex-1 sm:h-9 sm:flex-none", isFailed && "border-rose-500 bg-rose-50 text-rose-800")}
          aria-pressed={isFailed}
          disabled={disabled}
          onClick={() => onChange(withRejected(line, offered, String(offered)))}
        >
          All rejected
        </Button>
      </div>

      <div className="grid grid-cols-2 items-start gap-3">
        <QuantityBox
          id={`accepted-${item.id}`}
          label="Accepted"
          unit={item.unit}
          value={line.accepted}
          problem={typedProblem(`accepted-${item.id}`, line.accepted)}
          disabled={disabled}
          onChange={(value) => onChange(withAccepted(line, offered, value))}
        />
        <QuantityBox
          id={`rejected-${item.id}`}
          label="Rejected"
          unit={item.unit}
          value={line.rejected}
          problem={typedProblem(`rejected-${item.id}`, line.rejected)}
          disabled={disabled}
          onChange={(value) => onChange(withRejected(line, offered, value))}
        />
      </div>
      <p
        aria-live="polite"
        className={cn(
          "flex items-start gap-1.5 text-sm tabular-nums",
          balance.state === "ok"
            ? "text-emerald-700"
            : balance.state === "over"
              ? "font-medium text-rose-700"
              : balance.state === "short"
                ? "font-medium text-amber-700"
                : "text-muted-foreground",
        )}
      >
        {balance.state === "ok" ? (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        ) : balance.state === "open" ? null : (
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        )}
        <span className="min-w-0">{balance.text}</span>
      </p>

      <div className="space-y-1">
        <Label htmlFor={`reason-${item.id}`}>
          {isPartRejected ? (
            <>
              Reason for rejection
              <span className="text-rose-600" aria-hidden="true">
                {" "}
                *
              </span>
            </>
          ) : (
            "Remarks"
          )}
        </Label>
        <Textarea
          id={`reason-${item.id}`}
          rows={2}
          className={cn("text-base sm:text-sm", reasonProblem && INVALID_CONTROL)}
          value={line.remarks}
          disabled={disabled}
          onChange={(event) => onChange({ ...line, remarks: event.target.value })}
          aria-required={isPartRejected || undefined}
          aria-invalid={reasonProblem ? true : undefined}
          aria-describedby={reasonProblem ? `reason-${item.id}-problem` : undefined}
        />
        {reasonProblem ? <Problem id={`reason-${item.id}-problem`}>{reasonProblem}</Problem> : null}
      </div>

      {/* Punch items are about accepted material; what is rejected goes back whole. */}
      {line.punch.length ? (
        <ul className="space-y-3">
          {line.punch.map((punch) => (
            <PunchFields
              key={punch.punchId}
              punch={punch}
              problem={wasTried || isFailed ? problemOf(`punch-${punch.punchId}`) : ""}
              targetProblem={wasTried ? problemOf(`target-${punch.punchId}`) : ""}
              disabled={disabled}
              onChange={(change) => changePunch(punch.punchId, change)}
              onRemove={() =>
                onChange({ ...line, punch: line.punch.filter((entry) => entry.punchId !== punch.punchId) })
              }
            />
          ))}
        </ul>
      ) : null}
      {accepted !== null && accepted > 0 ? (
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-11 max-sm:flex-1 sm:h-9"
            disabled={disabled}
            onClick={() =>
              onChange({
                ...line,
                punch: [
                  ...line.punch,
                  { punchId: nextPunchId(item.id, line.punch), description: "", severity: "Minor", targetDate: "" },
                ],
              })
            }
          >
            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
            Add a punch item
          </Button>
          <InfoTip label="What a punch item does">
            Something to put right on material that is otherwise accepted. Close a Critical or Major one on the
            register before the item goes on an MDCC; a Minor one can still be open then.
          </InfoTip>
        </div>
      ) : null}
    </section>
  );
}

/* ── The dialog ─────────────────────────────────────────────────────────────────────────────── */

export function InspectionResultDialog({
  record,
  request,
  requests,
  rateOf,
  target,
  canDeleteFiles,
  onFileChange,
  onRecorded,
  onClose,
}: {
  record: CallRegisterRecord;
  /**
   * A result that came back from its approval, to be corrected and sent again; or one whose stages
   * have all been taken away, to be recorded after all.
   */
  request?: InspectionResultApproval;
  /** The project's result approvals, to say why an earlier result was refused. */
  requests: readonly InspectionResultApproval[];
  /** The order's rate for a line: approvers can be set by value. */
  rateOf: (item: InspectionCallItem) => number | undefined;
  target: CallFileTarget;
  /** May delete from the project's Documents. */
  canDeleteFiles: boolean;
  onFileChange: (change: CallFileChange, file: CallFile) => void;
  onRecorded: (result: RecordedResult) => void;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const { callNumber, actor } = target;
  const today = todayIso();
  const key = resultDraftKey(actor.id, record.id, request?.id);

  // The lines as they were when it opened: a refresh behind it must not move them.
  const [lines] = useState(() =>
    request
      ? record.items.filter((item) => item.status === "Pending" && item.approvalId === request.id)
      : record.toRecord,
  );
  const [blank] = useState<ResultDraft>(() =>
    request
      ? resultDraftOf(request)
      : { inspectionDate: today, inspectorName: record.call.inspectorName ?? "", lines: {} },
  );
  // Only to say beforehand where the result goes: it is read again when it is saved.
  const workflow = useProjectLoad(
    INSPECTION_RESULT_WORKFLOW_DOC_ID,
    useCallback(() => readDecisionWorkflow(INSPECTION_RESULT_WORKFLOW_DOC_ID, DEFAULT_INSPECTION_RESULT_STEPS), []),
  ).data;
  const isCorrection = isSentBack(request);
  const firstStage = workflow && (isCorrection || workflow.route === "stages") ? workflow.steps[0] : undefined;
  const sentBack = returnOf(request);
  const [kept] = useState(() =>
    parseResultDraft(
      keptOnDevice(key),
      lines.map((item) => item.id),
    ),
  );
  const [draft, setDraft] = useState<ResultDraft>(kept?.draft ?? blank);
  const [isRestored, setIsRestored] = useState(kept !== null);
  const [wasTried, setWasTried] = useState(false);
  /** Raised by a refused save; the first box at fault is then brought into view. */
  const [refusals, setRefusals] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState("");
  /** Recorded or sent, but files are still on their way: the dialog stays until they are in. */
  const [isRecorded, setIsRecorded] = useState(false);
  const [wasSent, setWasSent] = useState(false);
  const [isStopping, setIsStopping] = useState(false);

  const files = useCallFiles({
    target,
    initial: callFiles(record.call),
    canDeleteStored: canDeleteFiles,
    onChanged: onFileChange,
  });
  const filesLeft = files.pending.length;

  useEffect(() => {
    // Untouched since it was read back: it keeps the time it was typed. Nor is what came back from
    // approval kept before something in it has been changed.
    if (draft === kept?.draft || draft === blank) return;
    keepOnDevice(key, isStarted(draft) ? serialiseResultDraft(draft, Date.now()) : null);
  }, [key, draft, kept, blank]);
  useEffect(() => {
    if (!refusals) return;
    const field =
      document.querySelector<HTMLElement>('[data-call-result] [aria-invalid="true"]') ??
      document.getElementById("result-nothing");
    field?.scrollIntoView({ block: "center" });
    field?.focus({ preventScroll: true });
  }, [refusals]);
  useEffect(() => {
    if (isRecorded && !filesLeft) onClose();
  }, [isRecorded, filesLeft, onClose]);

  const check = checkResult(draft, lines, today);
  const problemOf = (field: string) => check.problems.find((problem) => problem.field === field)?.message ?? "";
  const dateProblem = problemOf("date");
  const isBeforeOffer = !dateProblem && record.callDate !== "" && draft.inspectionDate < record.callDate;
  const typedOn = (items: readonly InspectionCallItem[], read: (line: ResultLineDraft) => string): UnitQty[] =>
    sumByUnit(
      items.map((item) => ({ unit: item.unit, qty: Math.max(0, parseQtyInput(read(resultLineOf(draft, item.id))) ?? 0) })),
    );
  const filled = lines.filter((item) => check.recording.includes(item.id));
  const accepted = typedOn(filled, (line) => line.accepted);
  const rejected = typedOn(filled, (line) => line.rejected);
  const untouched = lines.filter((item) => check.later.includes(item.id));
  const decided = record.items.filter(isDecided).length;
  const elsewhere = record.items.length - lines.length - decided;
  const isAccepting = accepted.some((total) => total.qty > 0);
  const refusalText = (item: InspectionCallItem): string => {
    const refusal = refusalOfLine(item, requests);
    if (!refusal) return "";
    const by = `${refusal.userName || "a reviewer"}${refusal.stepName ? ` at ${refusal.stepName}` : ""}`;
    return `The last result was refused by ${by}${refusal.comment ? `: “${refusal.comment}”` : "."}`;
  };

  const setLine = (itemId: string, line: ResultLineDraft) =>
    setDraft((current) => ({ ...current, lines: { ...current.lines, [itemId]: line } }));
  const acceptUntouched = () =>
    setDraft((current) => ({
      ...current,
      lines: {
        ...current.lines,
        ...Object.fromEntries(
          untouched.map((item) => {
            const offered = round3(toNumber(item.offeredQty));
            return [item.id, withAccepted(resultLineOf(current, item.id), offered, String(offered))];
          }),
        ),
      },
    }));

  const close = () => {
    if (!isRecorded && draft !== blank && isStarted(draft)) {
      toast({
        title: isCorrection ? "Not sent yet" : "Not recorded yet",
        description: `What you typed for ${callNumber} is kept on this device. Open ${isCorrection ? "Correct" : "Record"} again to finish it.`,
      });
    }
    onClose();
  };
  const requestClose = () => {
    if (isSaving) return;
    if (files.sending) setIsStopping(true);
    else close();
  };

  const handleRecord = async () => {
    if (isSaving) return;
    setFailure("");
    if (check.problems.length) {
      setWasTried(true);
      setRefusals((count) => count + 1);
      return;
    }
    if (!navigator.onLine) {
      setFailure("There is no internet connection. What you typed is kept on this device: record it once you are connected.");
      return;
    }
    setIsSaving(true);
    try {
      const { globalProjectId, id: mappingId } = target.project;
      const results = resultPayload(draft, check.recording);
      const acceptedById = new Map(results.map((result) => [result.itemId, result.acceptedQty]));
      const totalAmount = orderValue(
        filled.map((item) => ({ qty: acceptedById.get(item.id) ?? 0, rate: rateOf(item) })),
      );
      const result = {
        globalProjectId,
        callId: record.id,
        inspectionDate: draft.inspectionDate,
        inspectorName: draft.inspectorName.trim(),
        results,
        actor,
      };
      const approval = await openResultApproval({
        wasSentBack: isCorrection,
        results,
        mappingId,
        totalAmount,
        resolvers: approvalResolvers(globalProjectId, totalAmount),
      });
      let itemsPending = false;
      if (approval) await sendResultForApproval({ ...result, requestId: request?.id, approval });
      else ({ itemsPending } = await recordCallResult(result));
      keepOnDevice(key, null);
      setWasSent(approval !== null);
      setIsRecorded(true);
      onRecorded({
        lines: filled.length,
        later: untouched.length,
        offered: sumByUnit(filled.map((item) => ({ unit: item.unit, qty: item.offeredQty }))),
        accepted,
        rejected,
        itemsPending,
        sentTo: approval?.turn ?? null,
      });
    } catch (error) {
      console.error("Failed to record the inspection result:", error);
      setFailure(
        `Not ${firstStage && isAccepting ? "sent" : "recorded"}. ${inspectionFailure(error, "Check the internet, then try again.").text} What you typed is kept.`,
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && requestClose()}>
        <DialogContent
          size="xl"
          className={cn(PM_DIALOG.contentTall, "sm:max-w-3xl")}
          data-call-result=""
          onInteractOutside={(event) => event.preventDefault()}
        >
          <DialogHeader className={cn(PM_DIALOG.header, "pr-8 sm:pr-20")}>
            <div className="flex items-center gap-2 text-left">
              <DialogTitle className="min-w-0 break-words leading-snug">
                {isCorrection ? "Correct" : "Record"} the result of {callNumber}
              </DialogTitle>
              <InfoTip label="What recording does">
                {firstStage
                  ? "A result that accepts something goes through the approval stages, and counts once the last of them has approved it. One that accepts nothing is recorded at once. "
                  : null}
                What is accepted can go on to its MDCC. What is rejected goes back to the balance, to be reworked and
                offered again. A line left blank stays awaiting its result, so a visit can be recorded in parts.
              </InfoTip>
            </div>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "space-y-4")}>
            {isRecorded ? (
              <p role="status" className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                The result is {wasSent ? "sent for approval" : "recorded"}. Keep this open until the files below are
                on the call.
              </p>
            ) : (
              <>
                {sentBack ? (
                  <p className="break-words rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    <span className="font-medium">
                      Sent back by {sentBack.userName || "a reviewer"}
                      {sentBack.stepName ? ` at ${sentBack.stepName}` : ""}
                    </span>
                    {sentBack.comment ? `: “${sentBack.comment}”` : "."}
                  </p>
                ) : null}
                {firstStage && lines.length ? (
                  <p className="flex items-start gap-2 text-sm text-muted-foreground">
                    <GitMerge className="mt-0.5 h-4 w-4 shrink-0 text-violet-700" aria-hidden="true" />
                    <span className="min-w-0 break-words">
                      What is accepted goes to {firstStage.name} for approval first.
                    </span>
                  </p>
                ) : null}
                {isRestored ? (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
                    <p className="flex min-w-0 flex-1 basis-[14rem] items-start gap-2">
                      <History className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        This is what you had typed{kept?.savedAt ? ` on ${stampText(kept.savedAt)}` : " earlier"}. It is
                        not {isCorrection ? "sent" : "recorded"} yet.
                      </span>
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-11 bg-background sm:h-8"
                      disabled={isSaving}
                      onClick={() => {
                        keepOnDevice(key, null);
                        setDraft(blank);
                        setIsRestored(false);
                        setWasTried(false);
                      }}
                    >
                      Start again
                    </Button>
                  </div>
                ) : null}

                {lines.length ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
                    <div className="space-y-1">
                      <Label htmlFor="result-date">
                        Inspection date
                        <span className="text-rose-600" aria-hidden="true">
                          {" "}
                          *
                        </span>
                      </Label>
                      <Input
                        id="result-date"
                        type="date"
                        max={today}
                        className={cn(FIELD, dateProblem && INVALID_CONTROL)}
                        value={draft.inspectionDate}
                        disabled={isSaving}
                        onChange={(event) => setDraft((current) => ({ ...current, inspectionDate: event.target.value }))}
                        aria-required
                        aria-invalid={dateProblem ? true : undefined}
                        aria-describedby={dateProblem || isBeforeOffer ? "result-date-note" : undefined}
                      />
                      {dateProblem ? (
                        <Problem id="result-date-note">{dateProblem}</Problem>
                      ) : isBeforeOffer ? (
                        <p id="result-date-note" className="text-xs font-medium text-amber-700">
                          This is before the date offered, {formatIsoDate(record.callDate)}.
                        </p>
                      ) : null}
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="result-inspector">Inspector</Label>
                      <Input
                        id="result-inspector"
                        className={FIELD}
                        value={draft.inspectorName}
                        disabled={isSaving}
                        placeholder="Who carried out the inspection"
                        onChange={(event) => setDraft((current) => ({ ...current, inspectorName: event.target.value }))}
                      />
                    </div>
                  </div>
                ) : (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    {elsewhere
                      ? "Every other line on this call has a result, or one that is in approval."
                      : "Every line on this call already has a result."}
                  </p>
                )}

                {decided + elsewhere && lines.length ? (
                  <p className="text-sm text-muted-foreground">
                    {[
                      decided ? `${plural(decided, "line")} of this call ${decided === 1 ? "has" : "have"} a result already.` : "",
                      elsewhere
                        ? request
                          ? `${plural(elsewhere, "other line")} of this call ${elsewhere === 1 ? "is" : "are"} recorded apart from this.`
                          : `The result of ${plural(elsewhere, "line")} is in approval.`
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}{" "}
                    Only the rest {lines.length === 1 ? "is" : "are"} shown here.
                  </p>
                ) : null}
                {wasTried && problemOf("lines") ? (
                  <p
                    id="result-nothing"
                    tabIndex={-1}
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800 focus:outline-none"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    {problemOf("lines")}
                  </p>
                ) : null}
                {lines.length > 1 && untouched.length ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11 w-full sm:h-9 sm:w-auto"
                    disabled={isSaving}
                    onClick={acceptUntouched}
                  >
                    <CheckCheck className="mr-2 h-4 w-4 text-emerald-700" aria-hidden="true" />
                    {untouched.length === lines.length
                      ? `Accept all ${lines.length} lines in full`
                      : `Accept the other ${plural(untouched.length, "line")} in full`}
                  </Button>
                ) : null}

                {lines.map((item) => (
                  <ResultLine
                    key={item.id}
                    item={item}
                    refusal={refusalText(item)}
                    line={resultLineOf(draft, item.id)}
                    problemOf={problemOf}
                    wasTried={wasTried}
                    disabled={isSaving}
                    onChange={(line) => setLine(item.id, line)}
                  />
                ))}
              </>
            )}

            <CallFilesPanel files={files} canEdit heading="Reports and photos" />
          </div>

          <DialogFooter
            className={cn(
              PM_DIALOG.footer,
              "gap-3 border-t border-border/60 pt-4 sm:items-center sm:justify-end sm:space-x-0",
            )}
          >
            {failure ? (
              <p role="alert" className="col-span-2 flex items-start gap-1.5 text-sm font-medium text-rose-700 sm:mr-auto">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">{failure}</span>
              </p>
            ) : lines.length && !isRecorded ? (
              <p className="col-span-2 text-xs text-muted-foreground sm:mr-auto" aria-live="polite">
                {filled.length} of {plural(lines.length, "line")} filled in
                {filled.length ? (
                  <>
                    :{" "}
                    <span className="font-semibold text-emerald-700">{unitTotalText(accepted, 2)}</span> accepted,{" "}
                    <span className={cn("font-semibold", rejected.some((total) => total.qty > 0) && "text-rose-700")}>
                      {unitTotalText(rejected, 2)}
                    </span>{" "}
                    rejected
                  </>
                ) : null}
              </p>
            ) : null}
            <Button
              type="button"
              variant="outline"
              className={cn((!lines.length || isRecorded) && "col-span-2")}
              disabled={isSaving}
              onClick={requestClose}
            >
              Close
            </Button>
            {lines.length && !isRecorded ? (
              <Button type="button" disabled={isSaving} onClick={() => void handleRecord()}>
                {isSaving ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ClipboardCheck className="mr-1.5 h-4 w-4" aria-hidden="true" />
                )}
                {firstStage && isAccepting
                  ? isSaving
                    ? "Sending…"
                    : filled.length && untouched.length
                      ? `Send ${filled.length} of ${lines.length} lines`
                      : isCorrection
                        ? "Send again"
                        : "Send for approval"
                  : isSaving
                    ? "Recording…"
                    : filled.length && untouched.length
                      ? `Record ${filled.length} of ${lines.length} lines`
                      : "Record result"}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <StopSendingDialog open={isStopping} onOpenChange={setIsStopping} count={files.sending} onStop={close} />
    </>
  );
}
