"use client";

/**
 * Asking for a variation: the project, the BOQ line, the quantity needed and why, with what it would
 * mean worked out beside it. Survey opens it with the line and the surveyed quantity filled in.
 */

import { useEffect, useId, useState } from "react";
import { AlertCircle, AlertTriangle, Loader2 } from "lucide-react";
import { BoqDialogFailure } from "@/components/project-management/boq/boq-dialog-failure";
import { BoqLinePicker } from "@/components/project-management/boq/boq-line-picker";
import {
  VariationError,
  fetchVariationLines,
  type VariationProject,
} from "@/components/project-management/boq/use-variation-orders";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { BoqTip } from "@/components/project-management/boq/boq-tip";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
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
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { formatINR } from "@/lib/bill-tracking/money";
import { boqNumber, type BoqRegisterItem } from "@/lib/project-management-boq-register";
import {
  readVariationLine,
  validateVariationDraft,
  approvedInAll,
  variationEffect,
  type VariationDraft,
} from "@/lib/project-management-boq-variation-register";
import { requiresVariation, type BoqVariation } from "@/lib/project-management-variations";
import { formatQuantity } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

const FIELD_ORDER = ["mappingId", "boqItemId", "quantity", "reason"] as const;

function FieldLabel({ htmlFor, children, help }: { htmlFor: string; children: string; help?: string }) {
  return (
    <div className="flex min-h-5 items-center gap-1.5">
      <Label htmlFor={htmlFor}>
        {children}
        <span className="ml-0.5 text-destructive" aria-hidden="true">
          *
        </span>
        <span className="sr-only"> required</span>
      </Label>
      {help ? <BoqTip label={`About ${children.toLowerCase()}`}>{help}</BoqTip> : null}
    </div>
  );
}

export function VariationRequestDialog({
  start,
  projects,
  variations,
  tolerancePct,
  onSend,
  onClose,
}: {
  /** What the page that opened it knows already; empty for a new request. */
  start: Pick<VariationDraft, "mappingId" | "boqItemId" | "quantity">;
  projects: readonly VariationProject[];
  variations: readonly BoqVariation[];
  tolerancePct: number | null;
  onSend: (project: VariationProject, item: BoqRegisterItem, quantity: number, reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const prefix = useId();
  const [draft, setDraft] = useState<VariationDraft>({ ...start, reason: "" });
  const [lines, setLines] = useState<{ projectId: string; items: BoqRegisterItem[] } | null>(null);
  const [linesFailed, setLinesFailed] = useState(false);
  const [attempts, setAttempts] = useState(0);
  /** Set by the first try to send: a form nobody has filled in yet is not scolded. */
  const [isChecked, setIsChecked] = useState(false);
  const [failure, setFailure] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isClosing, setIsClosing] = useState(false);

  const project = projects.find((entry) => entry.mappingId === draft.mappingId);
  const projectId = project?.globalProjectId ?? "";
  useEffect(() => {
    if (!projectId) return;
    // The lines of a project chosen and left again must not show under the next one.
    let stale = false;
    fetchVariationLines(projectId)
      .then((items) => {
        if (stale) return;
        setLines({ projectId, items });
        setLinesFailed(false);
      })
      .catch((error: unknown) => {
        console.error("Failed to load BOQ lines for a variation request:", error);
        if (!stale) setLinesFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [attempts, projectId]);

  const items = lines?.projectId === projectId ? lines.items : null;
  const item = items?.find((entry) => entry.id === draft.boqItemId);
  const isGone = Boolean(items && draft.boqItemId && !item);
  const checked = { ...draft, mappingId: project?.mappingId ?? "", boqItemId: item?.id ?? "" };
  const problems = validateVariationDraft(checked);
  const shown = isChecked ? problems : {};

  const line = item ? readVariationLine(item) : null;
  const quantity = boqNumber(draft.quantity);
  const effect =
    line && quantity !== null && quantity > 0
      ? variationEffect({ requestedQty: quantity, boqQty: line.quantity }, line, tolerancePct ?? 0)
      : null;
  const waiting = item
    ? variations.find((entry) => entry.status === "Pending" && entry.boqItemId === item.id && entry.globalProjectId === projectId)
    : undefined;
  const notes =
    line && quantity !== null && effect
      ? [
          effect.extra === 0
            ? line.approvedQty > 0
              ? `The line is approved for ${formatQuantity(approvedInAll(line))} in all already, so approving this would allow nothing extra.`
              : "This is not above the BOQ quantity, so approving it would allow nothing extra."
            : tolerancePct !== null &&
                quantity <= effect.allowedBefore &&
                !requiresVariation(quantity, line.quantity, line.approvedQty, tolerancePct)
              ? `The line is allowed ${formatQuantity(effect.allowedBefore)} already, with the ${tolerancePct}% tolerance, so this needs no variation.`
              : "",
          waiting
            ? `A request for this line is waiting already: ${formatQuantity(waiting.requestedQty)} in all, asked for by ${waiting.requestedByName || "somebody else"}.`
            : "",
        ].filter(Boolean)
      : [];

  const isDirty =
    draft.reason.trim() !== "" ||
    draft.quantity !== start.quantity ||
    draft.boqItemId !== start.boqItemId ||
    draft.mappingId !== start.mappingId;
  useUnsavedGuard(isDirty && !isSending);

  const idOf = (key: keyof VariationDraft) => `${prefix}-${key}`;
  const focusField = (key: keyof VariationDraft) => {
    const field = document.getElementById(idOf(key));
    // The BOQ line is a list with its search box inside.
    (field?.querySelector("input") ?? field)?.focus();
  };
  const type = (changes: Partial<VariationDraft>) => {
    setDraft((current) => ({ ...current, ...changes }));
    setFailure("");
  };
  const close = () => {
    if (isSending) return;
    if (isDirty) setIsClosing(true);
    else onClose();
  };

  const send = async () => {
    if (isSending) return;
    setIsChecked(true);
    const wrong = FIELD_ORDER.find((key) => problems[key]);
    if (wrong || !project || !item || quantity === null) {
      if (wrong) focusField(wrong);
      return;
    }
    setIsSending(true);
    setFailure("");
    try {
      await onSend(project, item, quantity, draft.reason.trim());
      toast({ title: "Variation asked for", description: "It waits here until somebody approves or rejects it." });
      onClose();
    } catch (error) {
      if (!(error instanceof VariationError)) console.error("Failed to ask for a variation:", error);
      setFailure(
        error instanceof VariationError
          ? error.message
          : "The request could not be sent. Check your connection and send it again; what you typed is still here.",
      );
      setIsSending(false);
    }
  };

  const problemUnder = (key: keyof VariationDraft) =>
    shown[key] ? (
      <p id={`${idOf(key)}-problem`} className="flex items-start gap-1 text-xs text-rose-700">
        <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
        {shown[key]}
      </p>
    ) : null;
  const describedBy = (key: keyof VariationDraft) => (shown[key] ? `${idOf(key)}-problem` : undefined);

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent className={cn(PM_DIALOG.contentTall, "sm:max-w-2xl")} minimisable={false}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle>Ask for a variation</DialogTitle>
            <DialogDescription>For a quantity beyond what the BOQ and its tolerance allow.</DialogDescription>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "sm:space-y-4 sm:pb-1")}>
            <div className="space-y-1.5">
              <FieldLabel htmlFor={idOf("mappingId")}>Project</FieldLabel>
              <Select
                value={project?.mappingId ?? ""}
                onValueChange={(mappingId) => type({ mappingId, boqItemId: "" })}
                disabled={isSending}
              >
                <SelectTrigger
                  id={idOf("mappingId")}
                  className={cn("text-left", shown.mappingId && "border-rose-400")}
                  aria-invalid={shown.mappingId ? true : undefined}
                  aria-describedby={describedBy("mappingId")}
                >
                  <SelectValue placeholder="Choose a project" />
                </SelectTrigger>
                <SelectContent>
                  {projects.map((entry) => (
                    <SelectItem key={entry.mappingId} value={entry.mappingId}>
                      {entry.name || "No name"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {problemUnder("mappingId")}
            </div>

            {project ? (
              <div className="space-y-1.5">
                <FieldLabel htmlFor={idOf("boqItemId")}>BOQ line</FieldLabel>
                {linesFailed && !items ? (
                  <PmLoadError
                    message="The BOQ lines of this project could not be read."
                    onRetry={() => {
                      setLinesFailed(false);
                      setAttempts((count) => count + 1);
                    }}
                  />
                ) : !items ? (
                  <div className="space-y-2" role="status" aria-label="Loading the BOQ lines">
                    <Skeleton className="h-11 w-full" />
                    <Skeleton className="h-24 w-full" />
                  </div>
                ) : (
                  <BoqLinePicker
                    id={idOf("boqItemId")}
                    lines={items}
                    value={draft.boqItemId}
                    onChange={(boqItemId) => type({ boqItemId })}
                    disabled={isSending}
                    invalid={Boolean(shown.boqItemId)}
                    describedBy={describedBy("boqItemId")}
                  />
                )}
                {isGone ? (
                  <p className="text-xs text-amber-800">The line this was opened for is no longer in the BOQ. Choose another.</p>
                ) : null}
                {problemUnder("boqItemId")}
              </div>
            ) : null}

            <div className="space-y-1.5">
              <FieldLabel
                htmlFor={idOf("quantity")}
                help="The whole quantity the line needs, not only what goes beyond the BOQ."
              >
                Quantity needed in all
              </FieldLabel>
              <Input
                id={idOf("quantity")}
                inputMode="decimal"
                autoComplete="off"
                value={draft.quantity}
                disabled={isSending}
                className={shown.quantity ? "border-rose-400" : undefined}
                aria-invalid={shown.quantity ? true : undefined}
                aria-describedby={describedBy("quantity")}
                onChange={(event) => type({ quantity: event.target.value })}
              />
              {problemUnder("quantity")}
            </div>

            {line && effect ? (
              <DprStatStrip label="What the request means" columns={3}>
                {line.approvedQty > 0 ? (
                  <DprStat
                    label="Approved in all"
                    value={formatQuantity(approvedInAll(line))}
                    detail={`${formatQuantity(line.quantity)} in the BOQ`}
                    accent="#64748b"
                  />
                ) : (
                  <DprStat label="BOQ quantity" value={formatQuantity(line.quantity)} detail={line.unit || "no unit"} accent="#64748b" />
                )}
                <DprStat label="Extra asked for" value={formatQuantity(effect.extra)} detail={line.unit || "no unit"} accent="#d97706" />
                <DprStat
                  label="Value of the extra"
                  value={effect.value === null ? "–" : formatINR(effect.value)}
                  detail={effect.value === null ? "the line has no rate" : "at the BOQ rate"}
                  accent="#7c3aed"
                />
              </DprStatStrip>
            ) : null}
            {notes.map((note) => (
              <p
                key={note}
                className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0">{note}</span>
              </p>
            ))}

            <div className="space-y-1.5">
              <FieldLabel htmlFor={idOf("reason")}>Reason</FieldLabel>
              <Textarea
                id={idOf("reason")}
                rows={3}
                placeholder="Why the site needs more than the BOQ says"
                value={draft.reason}
                disabled={isSending}
                className={shown.reason ? "border-rose-400" : undefined}
                aria-invalid={shown.reason ? true : undefined}
                aria-describedby={describedBy("reason")}
                onChange={(event) => type({ reason: event.target.value })}
              />
              {problemUnder("reason")}
            </div>
          </div>

          {failure ? <BoqDialogFailure>{failure}</BoqDialogFailure> : null}

          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" disabled={isSending} onClick={close}>
              Cancel
            </Button>
            <Button type="button" disabled={isSending} onClick={() => void send()}>
              {isSending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {isSending ? "Sending" : "Send request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={isClosing}
        onOpenChange={setIsClosing}
        title="Close without sending?"
        description="What you filled in will be lost."
        confirmLabel="Close without sending"
        cancelLabel="Keep editing"
        destructive
        onConfirm={onClose}
      />
    </>
  );
}
