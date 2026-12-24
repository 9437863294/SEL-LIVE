"use client";

/**
 * One variation request in full, and the decision on it. The BOQ line is read as it is now, so what
 * an approval would allow, and what it is worth, is on screen before anybody approves.
 */

import { useEffect, useId, useState, type ReactNode } from "react";
import { AlertTriangle, Check, Info, X } from "lucide-react";
import { BoqDialogFailure } from "@/components/project-management/boq/boq-dialog-failure";
import { VariationError, fetchVariationLine } from "@/components/project-management/boq/use-variation-orders";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { BoqTip } from "@/components/project-management/boq/boq-tip";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { pmStatusTone } from "@/components/project-management/pm-status-tones";
import { ClampedText } from "@/components/shared/clamped-text";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { formatINR } from "@/lib/bill-tracking/money";
import {
  formatVariationDate,
  formatVariationQuantity,
  variationEffect,
  type VariationEffect,
  type VariationLine,
} from "@/lib/project-management-boq-variation-register";
import type { BoqVariation } from "@/lib/project-management-variations";
import { formatQuantity } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

type Decision = "Approved" | "Rejected";

function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn("min-w-0", wide && "sm:col-span-2")}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line text-sm font-medium [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** Something to know, not something wrong. */
function Remark({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-border/60 bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** What the person is asked to confirm, in the figures the approval writes. */
function approvalWords(effect: VariationEffect, unit: string, serial: string): string {
  const quantity = (value: number) => `${formatQuantity(value)}${unit ? ` ${unit}` : ""}`;
  const worth = effect.value ? `, worth ${formatINR(effect.value)}` : "";
  if (effect.extra === 0) return `Line ${serial} keeps the quantity it is allowed now. This cannot be undone here.`;
  if (effect.inSurvey === 0) {
    return `${quantity(effect.extra)} more can be indented on line ${serial}${worth}. This cannot be undone here.`;
  }
  const raise = effect.extra - effect.inSurvey;
  return [
    `The extra ${quantity(effect.extra)} on line ${serial}${worth ? `${worth},` : ""} is accepted.`,
    raise > 0 ? `${quantity(raise)} more can be indented; the survey counts the rest already.` : "The survey counts it already, so what can be indented stays the same.",
    "This cannot be undone here.",
  ].join(" ");
}

function EffectTable({
  variation,
  line,
  tolerancePct,
}: {
  variation: BoqVariation;
  line: VariationLine;
  tolerancePct: number | null;
}) {
  const effect = variationEffect(variation, line, tolerancePct ?? 0);
  if (!effect) {
    return (
      <Note>
        The quantity asked for was not recorded with this request, so what it would allow cannot be worked out. Reject it and
        ask again.
      </Note>
    );
  }
  const rows = [
    { label: "Extra approved on this line", before: effect.approvedBefore, after: effect.approvedAfter },
    ...(tolerancePct === null
      ? []
      : [
          {
            label: `Can be indented in all, with the ${tolerancePct}% tolerance`,
            before: effect.allowedBefore,
            after: effect.allowedAfter,
          },
        ]),
  ];
  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-xl border border-border/60">
        <table className="w-full text-sm">
          <caption className="border-b border-border/60 bg-muted/40 px-3 py-2 text-left text-[13px] font-semibold">
            What approving does
          </caption>
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="px-3 py-1.5 text-left font-medium">
                <span className="sr-only">Quantity</span>
              </th>
              <th scope="col" className="px-3 py-1.5 text-right font-medium">
                Now
              </th>
              <th scope="col" className="px-3 py-1.5 text-right font-medium">
                Afterwards
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {rows.map((row) => (
              <tr key={row.label}>
                <th scope="row" className="px-3 py-2 text-left font-normal">
                  {row.label}
                </th>
                <td className="whitespace-nowrap px-3 py-2 text-right align-top tabular-nums">{formatQuantity(row.before)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right align-top font-semibold tabular-nums">
                  {formatQuantity(row.after)}
                </td>
              </tr>
            ))}
            <tr>
              <th scope="row" className="px-3 py-2 text-left font-normal">
                Value of the extra {formatQuantity(effect.extra)} {line.unit}
                {line.rate === null ? "" : ` at ${formatINR(line.rate)}`}
              </th>
              <td />
              <td className="whitespace-nowrap px-3 py-2 text-right align-top font-semibold tabular-nums">
                {effect.value === null ? "No rate" : formatINR(effect.value)}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {effect.extra === 0 ? (
        <Note>
          {effect.approvedBefore > 0
            ? `This line is approved for ${formatQuantity(line.quantity + effect.approvedBefore)} in all already, so approving this allows nothing extra.`
            : "It is not above the BOQ quantity, so approving it allows nothing extra."}
        </Note>
      ) : null}
      {effect.boqQtyNow !== null ? (
        <Note>
          The BOQ quantity is {formatQuantity(effect.boqQtyNow)} now. It was {formatQuantity(variation.boqQty)} when this was
          asked for. The extra is counted from what it is now.
        </Note>
      ) : null}
      {effect.extra > 0 && effect.inSurvey > 0 && line.surveyedQty !== null ? (
        <Remark>
          The line is surveyed at {formatQuantity(line.surveyedQty)}, which counts{" "}
          {effect.inSurvey === effect.extra ? "this extra" : `${formatQuantity(effect.inSurvey)} of this extra`} already. It is
          not counted a second time.
        </Remark>
      ) : null}
      {effect.extra > 0 && effect.allowedPlain < variation.requestedQty && line.surveyedQty !== null ? (
        <Note>
          The line is surveyed at {formatQuantity(line.surveyedQty)}, below the BOQ, and the extra comes on top of that:{" "}
          {formatQuantity(effect.allowedPlain)} in all before the tolerance, not the {formatQuantity(variation.requestedQty)}{" "}
          asked for.
        </Note>
      ) : null}
    </div>
  );
}

export function VariationDecisionDialog({
  variation,
  canApprove,
  canReject,
  tolerancePct,
  onDecide,
  onClose,
}: {
  variation: BoqVariation;
  canApprove: boolean;
  canReject: boolean;
  tolerancePct: number | null;
  onDecide: (variation: BoqVariation, status: Decision, note: string) => Promise<void>;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const noteId = useId();
  const isWaiting = variation.status === "Pending";
  const isDeciding = isWaiting && (canApprove || canReject);
  /** Undefined until read; null when the line is no longer in the BOQ. */
  const [line, setLine] = useState<VariationLine | null | undefined>(undefined);
  const [lineFailed, setLineFailed] = useState(false);
  const [attempts, setAttempts] = useState(0);
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState<Decision | null>(null);
  const [failure, setFailure] = useState("");

  useEffect(() => {
    if (!isWaiting) return;
    let stale = false;
    fetchVariationLine(variation)
      .then((next) => {
        if (stale) return;
        setLine(next);
        setLineFailed(false);
      })
      .catch((error: unknown) => {
        console.error("Failed to read the BOQ line of a variation:", error);
        if (!stale) setLineFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [attempts, isWaiting, variation]);

  const effect = line ? variationEffect(variation, line, tolerancePct ?? 0) : null;

  const decide = async (status: Decision) => {
    setFailure("");
    try {
      await onDecide(variation, status, note.trim());
      toast({
        title: status === "Approved" ? "Variation approved" : "Variation rejected",
        description:
          status !== "Approved"
            ? "The BOQ line stays as it was."
            : effect && effect.extra > effect.inSurvey
              ? "The extra quantity can be indented now."
              : "What can be indented on the line stays the same.",
      });
      onClose();
    } catch (error) {
      if (!(error instanceof VariationError)) console.error("Failed to decide a variation:", error);
      setFailure(
        error instanceof VariationError
          ? error.message
          : "The decision was not saved, and nothing has changed. Check your connection and try again.",
      );
    }
  };

  const serial = variation.boqSlNo || "without a serial";
  const unit = line?.unit ?? "";
  const variance = Number.isFinite(variation.variancePct)
    ? `${variation.variancePct > 0 ? "+" : ""}${variation.variancePct.toLocaleString("en-IN")}%`
    : "–";

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogContent className={cn(PM_DIALOG.contentTall, "sm:max-w-2xl")} minimisable={false}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle>Variation on BOQ line {serial}</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">{variation.projectManagementProjectName}</DialogDescription>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "sm:space-y-4 sm:pb-1")}>
            <StatusBadge status={variation.status} tone={pmStatusTone(variation.status)} />
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Fact label="Description" wide>
                <ClampedText text={variation.description} empty="No description" />
              </Fact>
              <Fact label="BOQ quantity when asked">
                {formatVariationQuantity(variation.boqQty)} {unit}
              </Fact>
              <Fact label="Asked for in all">
                {formatVariationQuantity(variation.requestedQty)} {unit} ({variance})
              </Fact>
              <Fact label="Reason" wide>
                {variation.reason || "None given"}
              </Fact>
              <Fact label="Asked by">{variation.requestedByName || "Not recorded"}</Fact>
              <Fact label="Asked on">{formatVariationDate(variation.requestedOn) || "Not recorded"}</Fact>
              {isWaiting ? null : (
                <>
                  <Fact label={`${variation.status} by`}>{variation.decidedByName || "Not recorded"}</Fact>
                  <Fact label={`${variation.status} on`}>{formatVariationDate(variation.decidedOn) || "Not recorded"}</Fact>
                  {variation.decisionNote ? (
                    <Fact label="Note" wide>
                      {variation.decisionNote}
                    </Fact>
                  ) : null}
                </>
              )}
            </dl>

            {!isWaiting ? null : lineFailed ? (
              <PmLoadError
                message="The BOQ line could not be read, so what approving would do is not known."
                onRetry={() => {
                  setLineFailed(false);
                  setLine(undefined);
                  setAttempts((count) => count + 1);
                }}
              />
            ) : line === undefined ? (
              <Skeleton className="h-36 w-full rounded-xl" />
            ) : line === null ? (
              <Note>The BOQ line this is for has been deleted, so it can only be rejected.</Note>
            ) : (
              <EffectTable variation={variation} line={line} tolerancePct={tolerancePct} />
            )}

            {isDeciding ? (
              <div className="space-y-1.5">
                <div className="flex min-h-5 items-center gap-1.5">
                  <Label htmlFor={noteId}>Note</Label>
                  <BoqTip label="About the note">Optional. It is kept with the decision for whoever asked.</BoqTip>
                </div>
                <Textarea id={noteId} rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
              </div>
            ) : null}
          </div>

          {failure ? <BoqDialogFailure>{failure}</BoqDialogFailure> : null}

          <DialogFooter className={PM_DIALOG.footer}>
            {/* A phone lays these out two by two; one left over takes its own whole line. */}
            <Button
              type="button"
              variant="outline"
              className={isDeciding ? undefined : "col-span-2"}
              onClick={onClose}
            >
              Close
            </Button>
            {isDeciding && canReject ? (
              <Button type="button" variant="outline" className="text-rose-700" onClick={() => setAsking("Rejected")}>
                <X className="mr-2 h-4 w-4" aria-hidden="true" />
                Reject
              </Button>
            ) : null}
            {isDeciding && canApprove ? (
              <Button
                type="button"
                className={canReject ? "col-span-2" : undefined}
                disabled={!effect}
                onClick={() => setAsking("Approved")}
              >
                <Check className="mr-2 h-4 w-4" aria-hidden="true" />
                Approve
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        title={asking === "Approved" ? "Approve this variation?" : "Reject this variation?"}
        description={
          asking === "Approved"
            ? effect
              ? approvalWords(effect, unit, serial)
              : ""
            : `Line ${serial} keeps the quantity it is allowed now. The request cannot be opened again; a new one has to be sent.`
        }
        confirmLabel={asking === "Approved" ? "Approve" : "Reject"}
        destructive={asking === "Rejected"}
        onConfirm={() => (asking ? decide(asking) : undefined)}
      />
    </>
  );
}
