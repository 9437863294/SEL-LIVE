"use client";

/**
 * What can be done to a supply document after it was raised, besides recording its outcome:
 * cancelling what is still open on it, taking a recorded outcome back, moving the date an MDCC is
 * valid until, and closing an observation.
 *
 * Mounted when it opens and unmounted when it closes. What was typed stays when a save fails, and the
 * reason it failed is shown in the dialog.
 */

import { useState, type ReactNode } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { formatIsoDate, todayIso } from "@/lib/iso-date";
import {
  checkClosing,
  checkValidUntil,
  needsClosingRemark,
  takeBackProblem,
} from "@/lib/project-management-supply-corrections";
import {
  supplyStage,
  type SupplyDocItem,
  type SupplyLedgerStage,
  type SupplyStageDefinition,
} from "@/lib/project-management-supply-ledger";
import {
  changeMdccValidity,
  closeSupplyObservation,
} from "@/lib/project-management-supply-records";
import {
  receiptsAgainst,
  supplyMetaValue,
  supplyTotalText,
  supplyUnitTotals,
  type SupplyRegisterRecord,
} from "@/lib/project-management-supply-register";
import {
  cancelSupplyDoc,
  takeBackFacts,
  takeBackSupplyOutcome,
  type SupplyActor,
  type SupplyChain,
} from "@/lib/project-management-supply-service";
import type { PunchItem } from "@/lib/supply-gates";
import { FormField, focusField } from "@/components/indent/form-field";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { supplyFailure } from "@/components/project-management/supply-document-shared";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export type SupplyChange =
  | { kind: "cancel" | "takeBack" | "validity"; record: SupplyRegisterRecord }
  | {
      kind: "observation";
      record: SupplyRegisterRecord;
      item: SupplyDocItem;
      observation: PunchItem;
    };

/** What a saved change is told as: the activity entry and the toast. */
export interface SupplyChangeSaved {
  action: string;
  details: Record<string, unknown>;
  title: string;
  description?: string;
}

interface Plan {
  title: string;
  /** What it does, and what stays as it is. */
  text: ReactNode;
  /** The right it needs; the one that records the outcome unless said otherwise. */
  right: string;
  /** Why it cannot be done as things stand. */
  problem?: string;
  date?: { label: string; max?: string };
  remark: { label: string; required: boolean };
  confirm: string;
  busy: string;
  isDangerous?: boolean;
}

const ofStatus = (record: SupplyRegisterRecord, isOpen: boolean) =>
  supplyUnitTotals(record.items.filter((item) => (item.status === "Pending") === isOpen));

function planFor(
  definition: SupplyStageDefinition,
  stage: SupplyLedgerStage,
  chain: SupplyChain,
  change: SupplyChange,
): Plan {
  const { record } = change;
  const { docNumber } = record;
  const { docNoun } = definition;
  const acceptedLabel = definition.acceptedLabel.toLowerCase();
  const accepted = supplyTotalText(record.totals, "acceptedQty", 2);

  switch (change.kind) {
    case "cancel": {
      const held = supplyTotalText(ofStatus(record, true), "presentedQty", 2);
      return {
        title: `Cancel ${docNumber}?`,
        text:
          record.status === "Partially Completed"
            ? `Only the lines still awaiting a decision are cancelled, and their ${held} goes back to the balance. ${
                accepted === "—"
                  ? "What was recorded on the other lines stays"
                  : `The ${accepted} already ${acceptedLabel} stays counted`
              }, and the ${docNoun} then reads Completed.`
            : `The ${held} on it goes back to the balance and can be put on a new ${docNoun}. It stays on the register as cancelled.`,
        right: definition.raiseAction,
        remark: { label: "Reason", required: false },
        confirm: "Cancel document",
        busy: "Cancelling…",
        isDangerous: true,
      };
    }
    case "takeBack": {
      const receipts = stage === "di" ? receiptsAgainst(record.id, chain.stages.grn.docs) : [];
      return {
        title: `Take back the outcome of ${docNumber}?`,
        text: `${
          accepted === "—" ? "" : `The ${accepted} ${acceptedLabel} on it no longer counts. `
        }The ${docNoun} awaits a decision again: record it again with what was entered before filled in, or cancel it if it should not stand.`,
        right: definition.completeAction,
        problem: receipts.length
          ? `Received on ${receipts.join(", ")}. Take that GRN’s outcome back and cancel it first.`
          : takeBackProblem(stage, record.items, takeBackFacts(chain, stage)),
        remark: { label: "Reason", required: true },
        confirm: "Take back",
        busy: "Taking back…",
        isDangerous: true,
      };
    }
    case "validity": {
      const current = supplyMetaValue(record.doc, "validUntil");
      return {
        title: `Valid-until date of ${docNumber}`,
        text: current
          ? `It is valid until ${formatIsoDate(current)} now. That date is kept with the change.`
          : "It has no valid-until date so far.",
        right: definition.completeAction,
        date: { label: "Valid until" },
        remark: { label: "Reason or client reference", required: false },
        confirm: "Change date",
        busy: "Saving…",
      };
    }
    case "observation":
      return {
        title: `Close an observation on ${docNumber}`,
        text: (
          <>
            {stage === "grn" ? "" : `${change.observation.severity}: `}
            {change.observation.description}
            {change.item.itemDescription ? (
              <span className="text-muted-foreground"> on {change.item.itemDescription}</span>
            ) : null}
          </>
        ),
        right: stage === "mvac" ? `${definition.completeAction} or Verify` : definition.completeAction,
        date: { label: "Put right on", max: todayIso() },
        remark: { label: "What was done", required: needsClosingRemark(change.observation.severity) },
        confirm: "Close observation",
        busy: "Closing…",
      };
  }
}

const DATE_ID = "supply-change-date";
const REMARK_ID = "supply-change-remark";

export function SupplyChangeDialog({
  stage,
  globalProjectId,
  chain,
  change,
  actor,
  onClose,
  onSaved,
}: {
  stage: SupplyLedgerStage;
  globalProjectId: string;
  chain: SupplyChain;
  change: SupplyChange;
  actor: SupplyActor;
  /** `wasRefused` when a save did not go through: the register may be out of date then. */
  onClose: (wasRefused: boolean) => void;
  onSaved: (saved: SupplyChangeSaved) => void;
}) {
  const definition = supplyStage(stage);
  const { record } = change;
  const plan = planFor(definition, stage, chain, change);
  const { label } = definition;

  const [date, setDate] = useState(() =>
    change.kind === "validity" ? supplyMetaValue(record.doc, "validUntil") : todayIso(),
  );
  const [remark, setRemark] = useState("");
  const [isDirty, setIsDirty] = useState(false);
  const [showProblems, setShowProblems] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState("");

  const problems: { date?: string; remark?: string } =
    change.kind === "observation"
      ? checkClosing({
          severity: change.observation.severity,
          date,
          remark,
          recordedOn: record.decidedDate,
          today: todayIso(),
        })
      : change.kind === "validity"
        ? {
            date:
              date && date === supplyMetaValue(record.doc, "validUntil")
                ? "This is the date it has now."
                : checkValidUntil(date, record.decidedDate),
          }
        : plan.remark.required && !remark.trim()
          ? { remark: "Write why." }
          : {};
  const shown = showProblems ? problems : {};

  const save = async (): Promise<SupplyChangeSaved> => {
    const target = { globalProjectId, docId: record.id, actor };
    const reason = remark.trim();
    const { vendorName: vendor, docNumber } = record;
    switch (change.kind) {
      case "cancel": {
        const quantity = supplyTotalText(ofStatus(record, true), "presentedQty");
        const status = await cancelSupplyDoc({ ...target, stage, reason });
        return {
          action: `Cancel ${label}`,
          details: { vendor, quantity, reason, statusBefore: record.status, statusNow: status },
          ...(status === "Completed"
            ? {
                title: `The open lines of ${docNumber} are cancelled`,
                description: "What was recorded on the other lines stays. The document is now completed.",
              }
            : {
                title: `${docNumber} cancelled`,
                description: "The quantity it was holding is back in the balance.",
              }),
        };
      }
      case "takeBack": {
        const quantity = supplyTotalText(record.totals, "acceptedQty");
        await takeBackSupplyOutcome({ ...target, stage, reason, chain });
        return {
          action: `Take Back ${label} Outcome`,
          details: { vendor, quantity, reason },
          title: `The outcome of ${docNumber} is taken back`,
          description: "It is under “Awaiting decision” again. Record it again, or cancel it.",
        };
      }
      case "validity": {
        const from = supplyMetaValue(record.doc, "validUntil");
        await changeMdccValidity({
          ...target,
          shownStatus: record.status,
          validUntil: date,
          remark: reason,
        });
        return {
          action: `Change ${label} Valid-Until Date`,
          details: { vendor, reason, changes: { validUntil: { from, to: date } } },
          title: `${docNumber} is valid until ${formatIsoDate(date)}`,
        };
      }
      case "observation": {
        const { item, observation } = change;
        await closeSupplyObservation({
          globalProjectId,
          stage,
          itemId: item.id,
          punchId: observation.punchId,
          closedDate: date,
          remark: reason,
          actor,
        });
        return {
          action: `Close ${label} Observation`,
          details: {
            item: item.itemDescription,
            observation: observation.description,
            severity: observation.severity,
            closedOn: date,
            remark: reason,
          },
          title: "Observation closed",
        };
      }
    }
  };

  const handleSave = async () => {
    if (isSaving || plan.problem) return;
    if (problems.date || problems.remark) {
      setShowProblems(true);
      focusField(problems.date ? DATE_ID : REMARK_ID);
      return;
    }
    setIsSaving(true);
    setFailure("");
    try {
      onSaved(await save());
    } catch (error) {
      console.error(`A ${definition.docNoun} could not be changed (${change.kind}):`, error);
      setFailure(supplyFailure(error, "Check the internet, then try again.").text);
      setIsSaving(false);
    }
  };

  const close = () => {
    if (!isSaving) onClose(Boolean(failure));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className={PM_DIALOG.content}
        onInteractOutside={(event) => {
          if (isDirty) event.preventDefault();
        }}
      >
        <DialogHeader className={cn(PM_DIALOG.header, "pr-8 sm:pr-20")}>
          <div className="flex items-center gap-2 text-left">
            <DialogTitle className="min-w-0 break-words leading-snug">{plan.title}</DialogTitle>
            <InfoTip label="Who can do this" className="hr-inline-action">
              Needs the {plan.right} right on {label}. Your name and the date are kept with it.
              {change.kind === "observation" && stage === "mvac"
                ? " Billing of an item waits until its critical and major observations are closed."
                : ""}
            </InfoTip>
          </div>
        </DialogHeader>

        <div className={PM_DIALOG.body}>
          <p className="break-words text-sm">{plan.text}</p>

          {plan.problem ? (
            <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">This cannot be done now. {plan.problem}</span>
            </p>
          ) : (
            <>
              {plan.date ? (
                <FormField
                  id={DATE_ID}
                  setting={{ label: plan.date.label, required: true }}
                  error={shown.date}
                  className="sm:max-w-[14rem]"
                >
                  {(control) => (
                    <Input
                      type="date"
                      max={plan.date?.max}
                      {...control}
                      className={cn("h-10 bg-background", control.className)}
                      value={date}
                      disabled={isSaving}
                      onChange={(event) => {
                        setIsDirty(true);
                        setDate(event.target.value);
                      }}
                    />
                  )}
                </FormField>
              ) : null}
              <FormField
                id={REMARK_ID}
                setting={{
                  label: plan.remark.required ? plan.remark.label : `${plan.remark.label} (optional)`,
                  required: plan.remark.required,
                }}
                error={shown.remark}
              >
                {(control) => (
                  <Textarea
                    rows={2}
                    {...control}
                    className={cn("min-h-[4rem] bg-background", control.className)}
                    value={remark}
                    disabled={isSaving}
                    onChange={(event) => {
                      setIsDirty(true);
                      setRemark(event.target.value);
                    }}
                  />
                )}
              </FormField>
            </>
          )}

          {failure ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">Nothing was changed. {failure}</span>
            </p>
          ) : null}
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={isSaving} onClick={close}>
            {plan.problem ? "Close" : "Keep as it is"}
          </Button>
          {plan.problem ? null : (
            <Button
              type="button"
              variant={plan.isDangerous ? "destructive" : "default"}
              disabled={isSaving}
              onClick={() => void handleSave()}
            >
              {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {isSaving ? plan.busy : plan.confirm}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
