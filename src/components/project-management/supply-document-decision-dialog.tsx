"use client";

/**
 * Recording the outcome of a supply document: what of each line was cleared, dispatched, accepted at
 * the store or accepted by the client.
 *
 * Mounted when it opens and unmounted when it closes, so it always starts from the document as it
 * stands. Full acceptance is filled in — the common case is one tap — and nothing typed is lost to a
 * click outside or a save that fails.
 */

import { useEffect, useState } from "react";
import { AlertTriangle, ClipboardCheck, Loader2 } from "lucide-react";
import { useAuth } from "@/components/auth/AuthProvider";
import { ClampedText } from "@/components/shared/clamped-text";
import { useToast } from "@/hooks/use-toast";
import { logUserActivity } from "@/lib/activity-logger";
import { todayIso } from "@/lib/iso-date";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import { PUNCH_SEVERITIES, type PunchSeverity } from "@/lib/supply-gates";
import { parseQtyInput, qtyWithUnit } from "@/lib/project-management-mc-register";
import {
  observationsToRecord,
  openObservationOf,
} from "@/lib/project-management-supply-corrections";
import {
  supplyStage,
  type SupplyDocItem,
  type SupplyLedgerStage,
} from "@/lib/project-management-supply-ledger";
import {
  SUPPLY_COUNTERPARTY_LABEL,
  checkSupplyDecision,
  hasDecisionProblem,
  observationText,
  supplyTotalText,
  supplyUnitTotals,
  type SupplyDecisionCheck,
  type SupplyDecisionInput,
  type SupplyRegisterRecord,
} from "@/lib/project-management-supply-register";
import {
  recordSupplyDecision,
  type SupplyDecisionLine,
} from "@/lib/project-management-supply-service";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { supplyFailure } from "@/components/project-management/supply-document-shared";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { InfoTip } from "@/components/shared/info-tip";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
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
import { cn } from "@/lib/utils";

interface LineDraft extends SupplyDecisionInput {
  /** The accepted quantity was typed, so it no longer follows what is short or damaged. */
  acceptedTyped: boolean;
  observation: string;
  severity: PunchSeverity;
  remarks: string;
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;
const FIELD_LABEL = "block text-xs font-medium text-muted-foreground";

/** Accepted in full, or what was entered before the outcome was taken back. */
function startingDraft(stage: SupplyLedgerStage, item: SupplyDocItem): LineDraft {
  const presented = toNumber(item.presentedQty);
  const before = item.previousOutcome;
  const accepted =
    before && supplyStage(stage).splitsOnDecision ? toNumber(before.acceptedQty) : presented;
  const short = toNumber(before?.shortQty);
  const damaged = toNumber(before?.damagedQty);
  const observation = openObservationOf(before?.observations);
  return {
    acceptedQty: String(accepted),
    // Some of it was turned down for another reason, so the rest is not simply what was accepted.
    acceptedTyped: round3(presented - short - damaged - accepted) !== 0,
    shortQty: short ? String(short) : "",
    damagedQty: damaged ? String(damaged) : "",
    observation: observation?.description ?? "",
    severity: observation?.severity ?? "Minor",
    remarks: before?.remarks ?? "",
  };
}

/** Observations of an outcome that was taken back which stay as they were. */
const keptObservations = (item: SupplyDocItem) => {
  const previous = item.previousOutcome?.observations ?? [];
  const shown = openObservationOf(previous);
  return previous.filter((entry) => entry !== shown);
};

function QuantityField({
  id,
  label,
  unit,
  value,
  problem,
  disabled,
  onChange,
  strong = false,
}: {
  id: string;
  label: string;
  unit: string;
  value: string;
  problem?: string;
  disabled: boolean;
  onChange: (value: string) => void;
  strong?: boolean;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id} className={FIELD_LABEL}>
        {label}
        {unit ? <span className="font-normal"> ({unit})</span> : null}
      </Label>
      {/* Text, not `type="number"`: a mouse wheel over a number field changes it unnoticed. */}
      <Input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        className={cn(
          "h-10 bg-background text-right text-base tabular-nums",
          strong && "font-semibold",
          problem && "border-rose-500",
        )}
        value={value}
        disabled={disabled}
        onFocus={(event) => event.target.select()}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={Boolean(problem)}
        aria-describedby={problem ? `${id}-problem` : undefined}
      />
      {problem ? (
        <p id={`${id}-problem`} className="text-xs font-medium text-rose-700">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: "bad" }) {
  return (
    <div className="min-w-0">
      <p className={FIELD_LABEL}>{label}</p>
      <p
        className={cn(
          "mt-1 break-words py-2 text-base font-semibold tabular-nums",
          tone === "bad" ? "text-rose-700" : undefined,
        )}
      >
        {value}
      </p>
    </div>
  );
}

export function SupplyDecisionDialog({
  stage,
  globalProjectId,
  projectName,
  record,
  canComplete,
  onClose,
  onRecorded,
}: {
  stage: SupplyLedgerStage;
  globalProjectId: string;
  projectName: string;
  record: SupplyRegisterRecord;
  canComplete: boolean;
  onClose: () => void;
  onRecorded: () => void;
}) {
  const definition = supplyStage(stage);
  const partyLabel = SUPPLY_COUNTERPARTY_LABEL[stage];
  const { toast } = useToast();
  const { user } = useAuth();

  // The lines as they were when the dialog opened: a refresh behind it must not move them.
  const [lines] = useState(() => record.items.filter((item) => item.status === "Pending"));
  const before = lines.find((item) => item.previousOutcome)?.previousOutcome;
  const [decidedDate, setDecidedDate] = useState(() => before?.decidedDate || todayIso());
  const [counterparty, setCounterparty] = useState(record.doc.counterparty ?? "");
  const [drafts, setDrafts] = useState<Record<string, LineDraft>>(() =>
    Object.fromEntries(lines.map((item) => [item.id, startingDraft(stage, item)])),
  );
  const [isDirty, setIsDirty] = useState(false);
  const [showProblems, setShowProblems] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  /** Raised by a refused save; the first field at fault is then brought into view. */
  const [refusals, setRefusals] = useState(0);

  const checks = new Map<string, SupplyDecisionCheck>(
    lines.map((item) => [item.id, checkSupplyDecision(stage, item, drafts[item.id])]),
  );
  const dateProblem = decidedDate ? "" : "Choose the date.";
  const hasProblems = Boolean(dateProblem) || [...checks.values()].some(hasDecisionProblem);

  useEffect(() => {
    if (!refusals) return;
    const field = document.querySelector<HTMLElement>(
      '[data-supply-decision] [aria-invalid="true"]',
    );
    field?.scrollIntoView({ block: "center" });
    field?.focus({ preventScroll: true });
  }, [refusals]);

  const update = (item: SupplyDocItem, change: Partial<LineDraft>) => {
    setIsDirty(true);
    setDrafts((current) => {
      const next = { ...current[item.id], ...change };
      // Until somebody types an accepted quantity it is whatever is neither short nor damaged, so a
      // store records "3 short" once instead of working out the remainder.
      if (stage === "grn" && !next.acceptedTyped && ("shortQty" in change || "damagedQty" in change)) {
        const left =
          toNumber(item.presentedQty) -
          (parseQtyInput(next.shortQty) ?? 0) -
          (parseQtyInput(next.damagedQty) ?? 0);
        if (left >= 0) next.acceptedQty = String(round3(left));
      }
      return { ...current, [item.id]: next };
    });
  };

  const requestClose = () => {
    if (isSaving) return;
    if (isDirty) setConfirmDiscard(true);
    else onClose();
  };

  const handleRecord = async () => {
    if (isSaving || !user || !canComplete || !lines.length) return;
    if (hasProblems) {
      setShowProblems(true);
      setRefusals((count) => count + 1);
      return;
    }
    setIsSaving(true);
    try {
      const decisions = lines.map((item): SupplyDecisionLine => {
        const draft = drafts[item.id];
        const acceptedQty = parseQtyInput(draft.acceptedQty) ?? 0;
        return {
          itemId: item.id,
          acceptedQty,
          observations: observationsToRecord({
            itemId: item.id,
            previous: item.previousOutcome?.observations,
            description: draft.observation,
            severity: draft.severity,
          }),
          serials: item.previousOutcome?.serials,
          // The box is only there while something is not accepted.
          remarks: round3(toNumber(item.presentedQty) - acceptedQty) > 0 ? draft.remarks : "",
          ...(stage === "grn"
            ? {
                shortQty: parseQtyInput(draft.shortQty) ?? 0,
                damagedQty: parseQtyInput(draft.damagedQty) ?? 0,
              }
            : {}),
        };
      });

      await recordSupplyDecision({
        globalProjectId,
        stage,
        docId: record.id,
        decidedDate,
        counterparty,
        decisions,
        actor: { id: user.id, name: user.name },
      });

      const totals = supplyUnitTotals(decidedLines(lines, drafts));
      void logUserActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        module: "Project Management",
        action: `Record ${definition.label} Outcome`,
        details: {
          project: projectName,
          docNumber: record.docNumber,
          lines: decisions.length,
          presentedQty: supplyTotalText(totals, "presentedQty"),
          acceptedQty: supplyTotalText(totals, "acceptedQty"),
          notAcceptedQty: supplyTotalText(totals, "notAcceptedQty"),
        },
        recordId: record.id,
        recordRef: record.docNumber,
      });

      const notAccepted = totals.some((total) => total.notAcceptedQty > 0);
      toast({
        title: `${record.docNumber} recorded`,
        description: notAccepted
          ? `${supplyTotalText(totals, "notAcceptedQty")} not accepted. It can go on a new ${definition.docNoun} later.`
          : `${supplyTotalText(totals, "acceptedQty")} ${definition.acceptedLabel.toLowerCase()}.`,
      });
      onRecorded();
    } catch (error) {
      console.error(`Failed to record the ${definition.docNoun} outcome:`, error);
      toast({
        title: `${record.docNumber} was not recorded`,
        description: supplyFailure(error, "Check the internet, then try again.").text,
        variant: "destructive",
      });
      setIsSaving(false);
    }
  };

  const totals = supplyUnitTotals(decidedLines(lines, drafts));

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && requestClose()}>
        {/* `size="xl"` rather than a `max-w-*` class: DialogContent defaults to size="full", whose
            `sm:max-w-[1800px]` an unprefixed `max-w-*` cannot override. The preset also brings the
            height cap the scrolling body needs. */}
        <DialogContent
          size="xl"
          className={cn(PM_DIALOG.contentTall, "sm:max-w-3xl")}
          data-supply-decision=""
          onInteractOutside={(event) => event.preventDefault()}
        >
          <DialogHeader className={cn(PM_DIALOG.header, "pr-8 sm:pr-20")}>
            <div className="flex items-center gap-2 text-left">
              <DialogTitle className="min-w-0 break-words leading-snug">
                Record {definition.label} outcome: {record.docNumber}
              </DialogTitle>
              <InfoTip label="What recording does">
                The {definition.acceptedLabel.toLowerCase()} quantity goes on to the next stage. What is
                not accepted goes back to the balance and can be put on a new {definition.docNoun}.
              </InfoTip>
            </div>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "space-y-4")}>
            {before ? (
              <p className="text-sm text-muted-foreground">
                Filled in from the outcome that was taken back. Correct it, then record it again.
              </p>
            ) : null}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
              <div className="space-y-1">
                <Label htmlFor="decision-date" className={FIELD_LABEL}>
                  Date <span aria-hidden="true" className="text-rose-600">*</span>
                </Label>
                <Input
                  id="decision-date"
                  type="date"
                  required
                  className="h-10 bg-background"
                  value={decidedDate}
                  disabled={isSaving}
                  onChange={(event) => {
                    setIsDirty(true);
                    setDecidedDate(event.target.value);
                  }}
                  aria-invalid={Boolean(dateProblem)}
                  aria-describedby={dateProblem ? "decision-date-problem" : undefined}
                />
                {dateProblem ? (
                  <p id="decision-date-problem" className="text-xs font-medium text-rose-700">
                    {dateProblem}
                  </p>
                ) : null}
              </div>
              <div className="space-y-1">
                <Label htmlFor="decision-party" className={FIELD_LABEL}>
                  {partyLabel}
                </Label>
                <Input
                  id="decision-party"
                  className="h-10 bg-background"
                  value={counterparty}
                  disabled={isSaving}
                  onChange={(event) => {
                    setIsDirty(true);
                    setCounterparty(event.target.value);
                  }}
                />
              </div>
            </div>

            {lines.map((item) => {
              const draft = drafts[item.id];
              const kept = keptObservations(item);
              const check = checks.get(item.id) ?? {};
              const presented = toNumber(item.presentedQty);
              const accepted = parseQtyInput(draft.acceptedQty);
              const notAccepted =
                accepted === null ? 0 : Math.max(0, round3(presented - Math.max(0, accepted)));
              const rejected = Math.max(
                0,
                round3(
                  notAccepted -
                    (parseQtyInput(draft.shortQty) ?? 0) -
                    (parseQtyInput(draft.damagedQty) ?? 0),
                ),
              );
              // An empty box is only a mistake once somebody has tried to save it.
              const acceptedProblem =
                check.accepted && (showProblems || draft.acceptedQty.trim()) ? check.accepted : undefined;
              const outcome: { label: string; tone: StatusTone } | null = hasDecisionProblem(check)
                ? null
                : accepted === 0
                  ? { label: "Rejected", tone: "danger" }
                  : notAccepted > 0
                    ? { label: `Partly ${definition.acceptedLabel.toLowerCase()}`, tone: "warning" }
                    : { label: definition.acceptedLabel, tone: "success" };

              return (
                <section
                  key={item.id}
                  aria-label={item.itemDescription}
                  className={cn(
                    "space-y-3 rounded-2xl border bg-card p-3 shadow-sm sm:p-4",
                    hasDecisionProblem(check) && showProblems ? "border-rose-300" : "border-border/60",
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
                    <div className="min-w-0 flex-1 basis-[12rem]">
                      <h3 className="text-sm font-semibold leading-snug">
                        <ClampedText text={item.itemDescription} />
                      </h3>
                      <p className="mt-0.5 text-xs text-muted-foreground">{item.poNumber}</p>
                    </div>
                    {outcome ? (
                      <StatusBadge tone={outcome.tone} className="shrink-0">
                        {outcome.label}
                      </StatusBadge>
                    ) : null}
                  </div>

                  <div
                    className={cn(
                      "grid grid-cols-2 items-start gap-3",
                      stage === "grn" ? "sm:grid-cols-5" : "sm:grid-cols-3",
                    )}
                  >
                    <Figure
                      label={definition.presentedLabel}
                      value={qtyWithUnit(presented, item.unit)}
                    />
                    {definition.splitsOnDecision ? (
                      <>
                        <QuantityField
                          id={`accepted-${item.id}`}
                          label={definition.acceptedLabel}
                          unit={item.unit}
                          value={draft.acceptedQty}
                          problem={acceptedProblem}
                          disabled={isSaving}
                          strong
                          onChange={(value) => update(item, { acceptedQty: value, acceptedTyped: true })}
                        />
                        {stage === "grn" ? (
                          <>
                            <QuantityField
                              id={`short-${item.id}`}
                              label="Short"
                              unit={item.unit}
                              value={draft.shortQty}
                              problem={check.short}
                              disabled={isSaving}
                              onChange={(value) => update(item, { shortQty: value })}
                            />
                            <QuantityField
                              id={`damaged-${item.id}`}
                              label="Damaged"
                              unit={item.unit}
                              value={draft.damagedQty}
                              problem={check.damaged}
                              disabled={isSaving}
                              onChange={(value) => update(item, { damagedQty: value })}
                            />
                            <Figure
                              label="Rejected"
                              value={qtyWithUnit(rejected, item.unit)}
                              tone={rejected > 0 ? "bad" : undefined}
                            />
                          </>
                        ) : (
                          <Figure
                            label="Not accepted"
                            value={qtyWithUnit(notAccepted, item.unit)}
                            tone={notAccepted > 0 ? "bad" : undefined}
                          />
                        )}
                      </>
                    ) : (
                      // A dispatch leaves in full or is cancelled, so there is no quantity to type.
                      <Figure
                        label={definition.acceptedLabel}
                        value={`${qtyWithUnit(presented, item.unit)}, in full`}
                      />
                    )}
                  </div>

                  {notAccepted > 0 && !hasDecisionProblem(check) ? (
                    <div className="space-y-1">
                      <Label htmlFor={`reason-${item.id}`} className={FIELD_LABEL}>
                        Why {qtyWithUnit(notAccepted, item.unit)} was not accepted
                      </Label>
                      <Input
                        id={`reason-${item.id}`}
                        className="h-10 bg-background"
                        value={draft.remarks}
                        disabled={isSaving}
                        onChange={(event) => update(item, { remarks: event.target.value })}
                      />
                    </div>
                  ) : null}

                  <div
                    className={cn(
                      "grid grid-cols-1 gap-3",
                      stage !== "grn" && "sm:grid-cols-[minmax(0,1fr)_10rem]",
                    )}
                  >
                    <div className="space-y-1">
                      <Label htmlFor={`observation-${item.id}`} className={FIELD_LABEL}>
                        Observation to be put right (optional)
                      </Label>
                      <Input
                        id={`observation-${item.id}`}
                        className="h-10 bg-background"
                        value={draft.observation}
                        disabled={isSaving}
                        onChange={(event) => update(item, { observation: event.target.value })}
                      />
                    </div>
                    {stage !== "grn" ? (
                      <div className="space-y-1">
                        <Label htmlFor={`severity-${item.id}`} className={FIELD_LABEL}>
                          Severity
                        </Label>
                        <Select
                          value={draft.severity}
                          onValueChange={(value) => update(item, { severity: value as PunchSeverity })}
                          // It says nothing until there is an observation for it to describe.
                          disabled={isSaving || !draft.observation.trim()}
                        >
                          <SelectTrigger id={`severity-${item.id}`} className="h-10 bg-background">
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
                    ) : null}
                  </div>
                  {kept.length ? (
                    <p className="break-words text-xs text-muted-foreground">
                      Kept from before:{" "}
                      {kept.map((entry) => observationText(entry, { withSeverity: stage !== "grn" })).join("; ")}
                    </p>
                  ) : null}
                </section>
              );
            })}

            {lines.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                Every line on this document already has an outcome.
              </p>
            ) : null}

            {!canComplete ? (
              <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                You can see this document but not record its outcome. Ask an administrator for the{" "}
                {definition.completeAction} right on {definition.label}.
              </p>
            ) : null}
          </div>

          <DialogFooter
            className={cn(
              PM_DIALOG.footer,
              "gap-3 border-t border-border/60 pt-4 sm:items-center sm:justify-end sm:space-x-0",
            )}
          >
            {lines.length ? (
              <p className="col-span-2 text-xs text-muted-foreground sm:mr-auto" aria-live="polite">
                {formatQuantity(lines.length)} {lines.length === 1 ? "line" : "lines"},{" "}
                <span className="font-semibold text-emerald-700">
                  {supplyTotalText(totals, "acceptedQty", 2)}
                </span>{" "}
                {definition.acceptedLabel.toLowerCase()} of {supplyTotalText(totals, "presentedQty", 2)}
              </p>
            ) : null}
            <Button type="button" variant="outline" disabled={isSaving} onClick={requestClose}>
              Close
            </Button>
            <Button
              type="button"
              disabled={isSaving || !canComplete || !lines.length}
              onClick={() => void handleRecord()}
            >
              {isSaving ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ClipboardCheck className="mr-1.5 h-4 w-4" aria-hidden="true" />
              )}
              {isSaving ? "Recording…" : "Record outcome"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Close without recording?"
        description={`What you have entered for ${record.docNumber} will be lost. The document stays as it is.`}
        confirmLabel="Close without recording"
        cancelLabel="Keep editing"
        destructive
        onConfirm={onClose}
      />
    </>
  );
}

/** The lines as they would stand once recorded, for the totals. */
function decidedLines(
  lines: readonly SupplyDocItem[],
  drafts: Readonly<Record<string, LineDraft>>,
): SupplyDocItem[] {
  return lines.map((item) => {
    const accepted = Math.max(0, parseQtyInput(drafts[item.id].acceptedQty) ?? 0);
    return {
      ...item,
      acceptedQty: Math.min(accepted, toNumber(item.presentedQty)),
      status: "Accepted",
    };
  });
}
