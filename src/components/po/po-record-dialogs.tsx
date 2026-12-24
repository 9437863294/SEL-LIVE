"use client";

/**
 * The questions asked on a purchase order's page before anything about it changes: issuing it, its
 * delivery dates, marking it received, cancelling it and deleting a draft. Everything else about a
 * draft is changed on its edit page.
 *
 * Each is mounted when it is asked and gone when it is closed. When a change does not go through,
 * its dialog stays open with what was typed and says why.
 */

import { useId, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { Loader2 } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { approvalResolvers, handover } from "@/components/indent/approval-support";
import { DialogFailure, DialogWarning } from "@/components/indent/dialog-parts";
import { FormField, focusField } from "@/components/indent/form-field";
import type { PoRecord } from "@/components/po/load-po-record";
import { PoExceptions } from "@/components/po/po-approval-parts";
import { poHeaderFieldId } from "@/components/po/po-form-sections";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { useFieldControl } from "@/components/project-management/use-field-control";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { formatIsoDate } from "@/lib/iso-date";
import {
  cancelPo,
  changePoDates,
  deleteDraftPo,
  markPoReceived,
  type PoTarget,
} from "@/lib/project-management-po-actions";
import { payableLabel, poValue } from "@/lib/project-management-po-commercial";
import { requestPoIssueApproval } from "@/lib/project-management-po-entries";
import { checkPoHeader, headerOfPo, type PoHeaderField } from "@/lib/project-management-po-form";
import { furthestStage, poStageTotals } from "@/lib/project-management-po-progress";
import { poIssueExceptions, type PoIssueStanding } from "@/lib/project-management-po-record";
import { formatMoney, poDue } from "@/lib/project-management-po-register";
import { isLineUnderWay, rfqPartsOf, type PoRfqPart } from "@/lib/project-management-po-release";
import type { PmPoContext } from "@/lib/project-management-po-workflow";
import { failureMessage } from "@/lib/project-management-supply-messages";
import { toNumber } from "@/lib/purchase-orders";
import { cn } from "@/lib/utils";

const TRY_AGAIN = "Check the internet and try again.";

/** Which of them is being asked. */
export type PoDialogName = "issue" | "dates" | "receive" | "cancel" | "delete";

export interface PoDialogProps {
  target: PoTarget;
  record: PoRecord;
  standing: PoIssueStanding;
  /** Where the focus goes when it was asked from a menu, whose item is gone by the time it closes. */
  menuButton: RefObject<HTMLButtonElement | null>;
  /** The change is stored: read the order again. */
  onDone: () => void;
  onClose: () => void;
}

/** Runs a change once at a time and keeps what went wrong for the dialog to show. */
function useChange() {
  const [isRunning, setIsRunning] = useState(false);
  const [failure, setFailure] = useState("");
  return {
    isRunning,
    failure,
    /** True once it is through. */
    run: async (change: () => Promise<unknown>): Promise<boolean> => {
      setIsRunning(true);
      setFailure("");
      try {
        await change();
        return true;
      } catch (error) {
        console.error("A purchase order was not changed:", error);
        setFailure(failureMessage(error, TRY_AGAIN));
        return false;
      } finally {
        setIsRunning(false);
      }
    },
  };
}

/** Puts the reader back on the button that asked, or on the menu it was asked from. */
function useReturnTo(menuButton: RefObject<HTMLButtonElement | null>): (event: Event) => void {
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  return (event) => {
    const target = opener?.isConnected ? opener : menuButton.current;
    if (!target) return;
    event.preventDefault();
    target.focus({ preventScroll: true });
  };
}

/** A dialog that changes something: its fields scroll, Enter confirms, a stray click loses nothing. */
function ChangeDialog({
  title,
  description,
  className,
  confirmLabel,
  isBlocked = false,
  isTyped,
  change,
  menuButton,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  description: string;
  /** Its width. */
  className: string;
  confirmLabel: string;
  isBlocked?: boolean;
  /** Something was typed that closing would lose. */
  isTyped: boolean;
  change: Pick<ReturnType<typeof useChange>, "isRunning" | "failure">;
  menuButton: PoDialogProps["menuButton"];
  onConfirm: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const returnTo = useReturnTo(menuButton);
  const { isRunning, failure } = change;
  return (
    <Dialog open onOpenChange={(open) => (open || isRunning ? undefined : onClose())}>
      <DialogContent
        className={cn(PM_DIALOG.contentTall, className)}
        onInteractOutside={(event) => {
          if (isTyped) event.preventDefault();
        }}
        onCloseAutoFocus={returnTo}
      >
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="break-words leading-snug">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {/* `contents`: the body and the footer stay the dialog's own, so only the body scrolls. */}
        <form
          noValidate
          className="contents"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            if (!isRunning && !isBlocked) onConfirm();
          }}
        >
          <div className={PM_DIALOG.bodyScroll}>
            {children}
            <DialogFailure>{failure}</DialogFailure>
          </div>
          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" disabled={isRunning} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={isRunning || isBlocked}>
              {isRunning ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ── issue ──────────────────────────────────────────────────────────────────────────────────── */

const MISSING_REASON = "Say why the order should go ahead with these.";
const counted = (count: number, noun: string): string =>
  `${count.toLocaleString("en-IN")} ${noun}${count === 1 ? "" : "s"}`;

export function PoIssueDialog({
  target,
  record,
  standing,
  context,
  today,
  menuButton,
  onDone,
  onClose,
}: PoDialogProps & { context: PmPoContext; today: string }) {
  const { toast } = useToast();
  const { users } = useAuth();
  const change = useChange();
  // A request that was sent back goes to the first stage again, with the reason it already had.
  const again = standing.kind === "correction" ? standing.request : null;
  const [reason, setReason] = useState(again?.overrideReason ?? "");
  const [isReasonMissing, setIsReasonMissing] = useState(false);
  const reasonId = useId();

  const { po, user } = target;
  const { steps, obligations, commitments, clientFailed } = record;
  const gaps = obligations.filter((obligation) => obligation.status === "gap");
  const exceptions = poIssueExceptions(gaps, commitments);
  const needsReason = exceptions.length > 0 && !po.commitmentOverrideReason && !po.flowDownOverrideReason;
  const firstStage = steps[0]?.name ?? "";
  const unpriced = (po.items ?? []).filter((item) => toNumber(item.rate) <= 0).length;
  const due = poDue(po, today);
  const value = poValue(po);

  const issue = async () => {
    if (needsReason && !reason.trim()) {
      setIsReasonMissing(true);
      focusField(reasonId);
      return;
    }
    const resolvers = approvalResolvers(context.globalProjectId, po.totalAmount);
    let isIssued = false;
    const isThrough = await change.run(async () => {
      const result = await requestPoIssueApproval({
        globalProjectId: context.globalProjectId,
        mappingId: context.mappingId,
        po,
        exceptions,
        overrideReason: reason.trim() || undefined,
        steps,
        requestedBy: { id: user.id, name: user.name },
        ...resolvers,
      });
      isIssued = result.issued;
    });
    if (!isThrough) return;

    void logUserActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      module: context.activityModule,
      action: isIssued ? "Mark PO as Issued" : again ? "Send PO for Issue Approval Again" : "Submit PO for Issue Approval",
      recordId: po.id,
      recordRef: po.poNumber,
      details: {
        poNumber: po.poNumber,
        project: target.projectName,
        ...(isIssued
          ? {
              flowDownGaps: gaps.map((gap) => gap.label),
              commitmentExceptions: commitments.map((exception) => exception.boqSlNo),
            }
          : { exceptions: exceptions.map((exception) => exception.label) }),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      },
    });
    if (isIssued) {
      toast({
        title: "Purchase order issued",
        description: `${po.poNumber} is a commitment now. Print the vendor's copy and send it.`,
      });
    } else {
      const next = handover(firstStage, resolvers.assigned(), users);
      toast({
        title: next.hasNobody
          ? "Sent, but nobody is set to approve it"
          : again
            ? "Sent for approval again"
            : "Sent for issue approval",
        description: `${po.poNumber}: ${next.text}`,
        variant: next.hasNobody ? "destructive" : undefined,
      });
    }
    onDone();
    onClose();
  };

  return (
    <ChangeDialog
      title={
        !firstStage
          ? `Issue ${po.poNumber}?`
          : again
            ? `Send ${po.poNumber} for approval again?`
            : `Send ${po.poNumber} for issue approval?`
      }
      description={
        firstStage
          ? `It ${again ? "starts again at" : "goes to"} ${firstStage}${steps.length > 1 ? `, the first of ${steps.length} stages` : ""}. The order is issued once the last stage approves it. While a reviewer has it, only its delivery dates can be changed.${again ? " What was decided before stays in its history." : ""}`
          : "No approval stages are set up, so it is issued at once. Its value is then committed, material can be cleared and dispatched against it, and it can no longer be deleted."
      }
      className="sm:max-w-xl"
      confirmLabel={!firstStage ? "Issue the order" : again ? "Send again" : "Send for approval"}
      isBlocked={clientFailed}
      isTyped={reason.trim() !== (again?.overrideReason ?? "").trim()}
      change={change}
      menuButton={menuButton}
      onConfirm={() => void issue()}
      onClose={onClose}
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {[
          { label: "Vendor", value: po.vendorName || "—" },
          { label: "Order value", value: formatMoney(po.totalAmount) },
          ...(value.hasTerms ? [{ label: payableLabel(value.gstPct), value: formatMoney(value.payable) }] : []),
          { label: "Items", value: (po.items?.length ?? 0).toLocaleString("en-IN") },
          { label: "Delivery by", value: formatIsoDate(po.endDate) },
        ].map(({ label, value }) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words font-medium">{value}</dd>
          </div>
        ))}
      </dl>

      <DialogWarning>
        {clientFailed
          ? "The client's contract terms could not be read, so the order cannot be checked against them. Close this, reload the page and try again."
          : ""}
      </DialogWarning>
      <DialogWarning>{po.items?.length ? "" : "This order has no items."}</DialogWarning>
      <DialogWarning>
        {unpriced ? `${counted(unpriced, "item")} ${unpriced === 1 ? "has" : "have"} no rate.` : ""}
      </DialogWarning>
      <DialogWarning>
        {due.kind === "overdue"
          ? `Its delivery date, ${formatIsoDate(po.endDate)}, has already passed.`
          : due.kind === "none"
            ? "It has no delivery date, so it will never show as overdue."
            : ""}
      </DialogWarning>
      <PoExceptions exceptions={exceptions} />

      {exceptions.length ? (
        <FormField
          id={reasonId}
          setting={{ label: needsReason ? "Reason for going ahead" : "Note (optional)", required: needsReason }}
          error={isReasonMissing ? MISSING_REASON : undefined}
        >
          {(control) => (
            <Textarea
              {...control}
              rows={3}
              value={reason}
              disabled={change.isRunning}
              onChange={(event) => {
                setReason(event.target.value);
                setIsReasonMissing(false);
              }}
            />
          )}
        </FormField>
      ) : null}
    </ChangeDialog>
  );
}

/* ── delivery dates ─────────────────────────────────────────────────────────────────────────── */

const DATE_FIELDS = ["startDate", "endDate"] as const;

export function PoDatesDialog({ target, menuButton, onDone, onClose }: PoDialogProps) {
  const { toast } = useToast();
  const { field } = useFieldControl("poNew");
  const change = useChange();
  const { po } = target;
  const [header, setHeader] = useState(() => headerOfPo(po));
  const [isChecked, setIsChecked] = useState(false);

  // Both are needed to say when an order is due, whatever Field Control says of a new order.
  const setting = (name: PoHeaderField) => {
    const isDate = name === "startDate" || name === "endDate";
    return { visible: isDate, required: isDate, label: field(name).label };
  };
  const problems = isChecked ? checkPoHeader(header, setting) : {};
  const isTyped = DATE_FIELDS.some((name) => header[name] !== (po[name] ?? ""));

  const save = async () => {
    setIsChecked(true);
    const found = checkPoHeader(header, setting);
    const first = DATE_FIELDS.find((name) => found[name]);
    if (first) return focusField(poHeaderFieldId(first));
    if (!isTyped) return onClose();
    const { startDate, endDate } = header;
    if (!(await change.run(() => changePoDates(target, { startDate, endDate })))) return;
    toast({ title: "Delivery dates changed", description: `${po.poNumber} is now due by ${formatIsoDate(endDate)}.` });
    onDone();
    onClose();
  };

  return (
    <ChangeDialog
      title="Change the delivery dates"
      description="The change is kept in the order's history."
      className="sm:max-w-md"
      confirmLabel="Save dates"
      isTyped={isTyped}
      change={change}
      menuButton={menuButton}
      onConfirm={() => void save()}
      onClose={onClose}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {DATE_FIELDS.map((name) => (
          <FormField key={name} id={poHeaderFieldId(name)} setting={setting(name)} error={problems[name]}>
            {(control) => (
              <Input
                {...control}
                type="date"
                min={name === "endDate" ? header.startDate || undefined : undefined}
                value={header[name]}
                disabled={change.isRunning}
                onChange={(event) => setHeader((current) => ({ ...current, [name]: event.target.value }))}
              />
            )}
          </FormField>
        ))}
      </div>
      <DialogWarning>
        {po.status === "Issued"
          ? "The vendor already has this order. Tell them the new dates, and send a fresh copy."
          : ""}
      </DialogWarning>
    </ChangeDialog>
  );
}

/* ── received, cancelled, deleted ───────────────────────────────────────────────────────────── */

/** A few of them by name. A BOQ description can run to a paragraph. */
function someOf(names: readonly string[]): string {
  const shown = names.slice(0, 3).map((name) => (name.length > 80 ? `${name.slice(0, 79).trimEnd()}…` : name));
  const rest = names.length - shown.length;
  return `${shown.join("; ")}${rest ? ` and ${counted(rest, "more item")}` : ""}`;
}

/** What cancelling or deleting an order does elsewhere: its RFQ items, and its request to be issued. */
function WhatFollows({ record: { po, progress }, standing }: Pick<PoDialogProps, "record" | "standing">) {
  const underWay = new Set((progress ?? []).filter(isLineUnderWay).map((line) => line.lineId));
  const parts = rfqPartsOf(po, underWay);
  const freed = parts.filter((part) => part.freed.length);
  const kept = parts.filter((part) => part.kept.length);
  const closes = standing.kind === "waiting" || standing.kind === "correction" ? standing.request : null;

  return (
    <>
      {progress && freed.length ? (
        <section aria-label="Items that can be ordered again" className="rounded-lg border border-border/60 px-3 py-2">
          <p className="text-sm font-medium">These items can be ordered from their RFQ again</p>
          {freed.map((part) => (
            <div key={part.rfqId} className="mt-1.5 min-w-0">
              <p className="text-xs text-muted-foreground">
                {part.rfqNumber}, {counted(part.freed.length, "item")}
              </p>
              <ul className="mt-0.5 max-h-32 list-disc space-y-0.5 overflow-y-auto pl-4 text-sm">
                {part.freed.map((name, index) => (
                  <li key={`${index} ${name}`} className="break-words" title={name}>
                    <span className="line-clamp-2">{name}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}
      {progress
        ? kept.map((part) => (
            <DialogWarning key={part.rfqId}>
              {`Stays marked as ordered on ${part.rfqNumber}, because something was cleared for it or is waiting to be: ${someOf(part.kept)}.`}
            </DialogWarning>
          ))
        : null}
      <DialogWarning>
        {!progress && parts.length
          ? "What was cleared for this order could not be read, so its RFQ items cannot be listed here. The ones something was cleared for stay marked as ordered; the rest can be ordered again."
          : ""}
      </DialogWarning>
      {closes ? (
        <p className="text-sm text-muted-foreground">
          Its request at {closes.currentStepName || "issue approval"} is closed with it.
        </p>
      ) : null}
    </>
  );
}

/** For the message after it: how many RFQ items can be ordered again. */
function freedText(parts: readonly PoRfqPart[]): string {
  const count = parts.reduce((sum, part) => sum + part.freed.length, 0);
  return count ? ` ${counted(count, "RFQ item")} can be ordered again.` : "";
}

/** A question whose answer is stored at once; it stays open with the reason when that fails. */
function AskFirst({
  title,
  description,
  confirmLabel,
  destructive,
  failure,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  failure: string;
  /** False when it did not go through. */
  onConfirm: () => Promise<boolean>;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      cancelLabel="Go back"
      destructive={destructive}
      onConfirm={async () => {
        // A throw is how the dialog is told to stay open; the reason is shown in it.
        if (!(await onConfirm())) throw new Error("The change did not go through.");
      }}
      className="max-h-[calc(100dvh_-_2rem)] overflow-y-auto"
    >
      <div className="min-w-0 space-y-3 text-left">
        {children}
        <DialogFailure>{failure}</DialogFailure>
      </div>
    </ConfirmDialog>
  );
}

export function PoReceiveDialog({ target, record: { progress }, onDone, onClose }: PoDialogProps) {
  const { toast } = useToast();
  const { failure, run } = useChange();
  const { po } = target;
  const grn = progress ? poStageTotals(progress).find((stage) => stage.key === "grn") : undefined;
  const missing = grn ? grn.lineCount - grn.fullCount : 0;
  return (
    <AskFirst
      title={`Mark ${po.poNumber} as received?`}
      description="The order is closed as received and no longer counts as due. Nothing is added to a GRN by this. It cannot be undone."
      confirmLabel="Mark as received"
      failure={failure}
      onClose={onClose}
      onConfirm={async () => {
        if (!(await run(() => markPoReceived(target)))) return false;
        toast({ title: "Marked as received", description: `${po.poNumber} is closed.` });
        onDone();
        return true;
      }}
    >
      <DialogWarning>
        {!progress
          ? "What the site has received could not be read. Check the GRN before you go on."
          : missing > 0
            ? `The site has not accepted ${missing === 1 ? "1 item" : counted(missing, "item")} in full on a GRN yet.`
            : ""}
      </DialogWarning>
    </AskFirst>
  );
}

export function PoCancelDialog({ target, record, standing, onDone, onClose }: PoDialogProps) {
  const { toast } = useToast();
  const { isRunning, failure, run } = useChange();
  const [reason, setReason] = useState("");
  const reasonId = useId();
  const { po } = target;
  const reached = furthestStage(record.progress ?? []);
  return (
    <AskFirst
      title={`Cancel ${po.poNumber}?`}
      description={`It stays in the register as cancelled, and its value of ${formatMoney(po.totalAmount)} is no longer counted. This cannot be undone.`}
      confirmLabel="Cancel the order"
      destructive
      failure={failure}
      onClose={onClose}
      onConfirm={async () => {
        let parts: PoRfqPart[] = [];
        if (!(await run(async () => (parts = await cancelPo(target, reason))))) return false;
        toast({
          title: "Purchase order cancelled",
          description: `${po.poNumber} stays in the register.${freedText(parts)}`,
        });
        onDone();
        return true;
      }}
    >
      <DialogWarning>
        {reached ? `Some of it has already passed ${reached.name}. Cancelling does not undo that.` : ""}
      </DialogWarning>
      <WhatFollows record={record} standing={standing} />
      <FormField id={reasonId} setting={{ label: "Reason (optional)" }}>
        {(control) => (
          <Textarea
            {...control}
            rows={3}
            value={reason}
            disabled={isRunning}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </FormField>
    </AskFirst>
  );
}

export function PoDeleteDialog({ target, record, standing, onDone, onClose }: PoDialogProps) {
  const { toast } = useToast();
  const { failure, run } = useChange();
  const { po } = target;
  return (
    <AskFirst
      title={`Delete ${po.poNumber}?`}
      description="The draft and its number are removed for good. Cancel it instead if a record of it is needed."
      confirmLabel="Delete the draft"
      destructive
      failure={failure}
      onClose={onClose}
      onConfirm={async () => {
        let parts: PoRfqPart[] = [];
        if (!(await run(async () => (parts = await deleteDraftPo(target))))) return false;
        toast({
          title: "Draft deleted",
          description: `${po.poNumber} is no longer in the register.${freedText(parts)}`,
        });
        onDone();
        return true;
      }}
    >
      <WhatFollows record={record} standing={standing} />
    </AskFirst>
  );
}
