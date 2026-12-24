"use client";

/**
 * Whether a stage's stored balances still agree with its documents, line by line, and the button
 * that puts them right.
 *
 * The next document is measured against the stored balance, so a wrong one refuses quantity that is
 * free or offers quantity that is not. Checking writes nothing.
 */

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw } from "lucide-react";
import { ClampedText } from "@/components/shared/clamped-text";
import type { SupplyBalanceMismatch } from "@/lib/project-management-supply-corrections";
import {
  supplyStage,
  type SupplyLedgerStage,
} from "@/lib/project-management-supply-ledger";
import {
  checkSupplyBalances,
  correctSupplyBalances,
  syncSupplyGateRecords,
  type SupplyBalanceCheck,
} from "@/lib/project-management-supply-service";
import { formatQuantity } from "@/lib/quantity-format";
import { PM_DIALOG, PmDataList, type PmListColumn } from "@/components/project-management/pm-shell";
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
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const count = (value: number, one: string, many: string) =>
  `${value.toLocaleString("en-IN")} ${value === 1 ? one : many}`;

export function SupplyBalancesDialog({
  stage,
  globalProjectId,
  onClose,
  onCorrected,
}: {
  stage: SupplyLedgerStage;
  globalProjectId: string;
  onClose: () => void;
  /** What was written: balances put right, and BOQ item records brought up to date. */
  onCorrected: (corrected: { lines: number; records: number }) => void;
}) {
  const definition = supplyStage(stage);
  const { label } = definition;
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{
    attempt: number;
    check: SupplyBalanceCheck | null;
    failure: string;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState("");

  useEffect(() => {
    let isStale = false;
    checkSupplyBalances(globalProjectId, stage).then(
      (check) => {
        if (!isStale) setAnswer({ attempt, check, failure: "" });
      },
      (error) => {
        console.error(`The ${stage} balances could not be checked:`, error);
        if (isStale) return;
        const { text } = supplyFailure(error, "Check the internet, then try again.");
        setAnswer({ attempt, check: null, failure: text });
      },
    );
    return () => {
      isStale = true;
    };
  }, [globalProjectId, stage, attempt]);

  const current = answer?.attempt === attempt ? answer : null;
  const check = current?.check ?? null;
  const again = useCallback(() => {
    setFailure("");
    setAttempt((value) => value + 1);
  }, []);

  const wrong = check?.wrong ?? [];
  const records = check?.outdatedRecords ?? 0;
  const hasWork = wrong.length > 0 || records > 0;

  const handleCorrect = async () => {
    if (isSaving || !hasWork) return;
    setIsSaving(true);
    setFailure("");
    try {
      await correctSupplyBalances(globalProjectId, stage, wrong);
      onCorrected({ lines: wrong.length, records: await syncSupplyGateRecords(globalProjectId, stage) });
    } catch (error) {
      console.error(`The ${stage} balances could not be corrected:`, error);
      setFailure(supplyFailure(error, "Check the internet, then try again.").text);
      setIsSaving(false);
    }
  };

  /** One stored figure beside what it should be; only the one that is off stands out. */
  const figures = (
    heading: string,
    field: "acceptedQty" | "inFlightQty",
  ): PmListColumn<SupplyBalanceMismatch>[] => {
    const isOff = (line: SupplyBalanceMismatch) =>
      Math.abs((line.stored?.[field] ?? 0) - line[field]) > 0.0005;
    return [
      {
        header: `${heading}, stored`,
        className: "text-right tabular-nums",
        cell: (line) => (
          <span className={cn("whitespace-nowrap", isOff(line) && "font-semibold text-rose-700")}>
            {line.stored ? formatQuantity(line.stored[field]) : "None"}
          </span>
        ),
      },
      {
        header: `${heading}, on documents`,
        className: "text-right tabular-nums",
        cell: (line) => (
          <span className={cn("whitespace-nowrap", isOff(line) && "font-semibold text-emerald-700")}>
            {formatQuantity(line[field])}
          </span>
        ),
      },
    ];
  };

  const columns: PmListColumn<SupplyBalanceMismatch>[] = [
    {
      header: "Item",
      className: "min-w-[12rem]",
      mobile: "title",
      cell: (line) => <ClampedText text={line.itemDescription} />,
    },
    {
      header: "Purchase order",
      cell: (line) => <span className="whitespace-nowrap">{line.poNumber || "—"}</span>,
    },
    { header: "Unit", cell: (line) => line.unit || "—" },
    ...figures(definition.acceptedLabel, "acceptedQty"),
    ...figures("Awaiting a decision", "inFlightQty"),
  ];

  const problem = failure || current?.failure;

  return (
    <Dialog open onOpenChange={(open) => !open && !isSaving && onClose()}>
      <DialogContent className={PM_DIALOG.contentTall}>
        <DialogHeader className={cn(PM_DIALOG.header, "pr-8 sm:pr-20")}>
          <div className="flex items-center gap-2 text-left">
            <DialogTitle className="min-w-0 break-words leading-snug">{label} balances</DialogTitle>
            <InfoTip label="What is checked" className="hr-inline-action">
              Each order line keeps a balance that the next document is measured against. It should be
              what the documents on this register add up to. Nothing is written until you press
              Correct, and no document is changed. Needs the {definition.completeAction} right on {label}.
            </InfoTip>
          </div>
        </DialogHeader>

        <div className={cn(PM_DIALOG.bodyScroll, "space-y-3")}>
          {!current ? (
            <div role="status" aria-label="Checking the balances" className="space-y-2">
              <Skeleton className="h-5 w-56" />
              <Skeleton className="h-28 w-full" />
            </div>
          ) : null}

          {check ? (
            hasWork ? (
              <>
                <p className="text-sm">
                  {wrong.length
                    ? `${count(wrong.length, "order line has", "order lines have")} a stored balance that does not agree with the documents, out of ${check.lineCount.toLocaleString("en-IN")}.`
                    : `All ${count(check.lineCount, "order line agrees", "order lines agree")} with the documents.`}
                  {records
                    ? ` ${count(records, "BOQ item shows", "BOQ items show")} an older ${label} status.`
                    : ""}
                </p>
                {wrong.length ? <PmDataList rows={wrong} columns={columns} /> : null}
              </>
            ) : (
              <p className="flex items-center gap-2 text-sm font-medium text-emerald-700">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                {check.lineCount
                  ? "Every stored balance agrees with the documents."
                  : "This project has no order lines to check yet."}
              </p>
            )
          ) : null}

          {problem ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{problem}</span>
            </p>
          ) : null}
        </div>

        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={isSaving} onClick={onClose}>
            Close
          </Button>
          {hasWork && !failure ? (
            <Button type="button" disabled={isSaving} onClick={() => void handleCorrect()}>
              {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {isSaving ? "Correcting…" : "Correct"}
            </Button>
          ) : (
            <Button type="button" variant="outline" disabled={!current} onClick={again}>
              <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
              Check again
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
