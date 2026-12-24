"use client";

/**
 * What opens under a document on the supply registers: the facts typed when it was raised and what
 * became of it since, its lines with the outcome of each, the observations on them, and the files
 * kept with it.
 *
 * The responsive list draws it twice, in the card and under the row, so nothing here carries an `id`.
 */

import { CheckCircle2 } from "lucide-react";
import { ClampedText } from "@/components/shared/clamped-text";
import { formatIsoDate } from "@/lib/iso-date";
import {
  supplyPoLineKey,
  supplyStage,
  type SupplyDocItem,
  type SupplyLedger,
  type SupplyLedgerStage,
} from "@/lib/project-management-supply-ledger";
import {
  observationClosing,
  supplyAttachments,
  supplyDocEvents,
  supplyDocFacts,
  supplyShortfall,
  type SupplyRegisterRecord,
} from "@/lib/project-management-supply-register";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import type { PunchItem, PunchSeverity } from "@/lib/supply-gates";
import { SupplyFileList } from "@/components/project-management/supply-document-files";
import { StatusBadge, type StatusTone } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

const SEVERITY_TONE: Record<PunchSeverity, StatusTone> = {
  Critical: "danger",
  Major: "warning",
  Minor: "neutral",
};

interface LineFigure {
  label: string;
  value: string;
  tone?: "good" | "bad";
}

/** The quantities of one line, in the order the work happens. "—" until there is an outcome. */
function lineFigures(
  stage: SupplyLedgerStage,
  line: SupplyDocItem,
  ledger: SupplyLedger | undefined,
): LineFigure[] {
  const definition = supplyStage(stage);
  const isDecided = line.status === "Accepted" || line.status === "Rejected";
  const shortfall = supplyShortfall(line);
  const lost = (label: string, value: number): LineFigure => ({
    label,
    value: isDecided ? formatQuantity(value) : "—",
    tone: isDecided && value > 0 ? "bad" : undefined,
  });

  return [
    { label: definition.presentedLabel, value: formatQuantity(toNumber(line.presentedQty)) },
    {
      label: definition.acceptedLabel,
      value: isDecided ? formatQuantity(toNumber(line.acceptedQty)) : "—",
      tone: isDecided && toNumber(line.acceptedQty) > 0 ? "good" : undefined,
    },
    ...(stage === "grn"
      ? [
          lost("Short", shortfall.shortQty),
          lost("Damaged", shortfall.damagedQty),
          lost("Rejected", shortfall.rejectedQty),
        ]
      : definition.splitsOnDecision
        ? [lost("Not accepted", shortfall.notAcceptedQty)]
        : []),
    // The order line as a whole, over every document: how far this item has got at this stage.
    {
      label: `${definition.acceptedLabel} so far`,
      value: ledger
        ? `${formatQuantity(ledger.acceptedQty)} of ${formatQuantity(ledger.upstreamQty)}`
        : "—",
    },
  ];
}

const figureTone = (tone: LineFigure["tone"]) =>
  tone === "good" ? "text-emerald-700" : tone === "bad" ? "text-rose-700" : undefined;

export function SupplyDocumentDetails({
  stage,
  record,
  ledgers,
  boqSlNoByBoqItemId,
  onCloseObservation,
}: {
  stage: SupplyLedgerStage;
  record: SupplyRegisterRecord;
  ledgers: ReadonlyMap<string, SupplyLedger>;
  boqSlNoByBoqItemId: ReadonlyMap<string, string>;
  /** Left out for somebody who may not. */
  onCloseObservation?: (item: SupplyDocItem, observation: PunchItem) => void;
}) {
  const definition = supplyStage(stage);
  const { doc, items } = record;
  const files = supplyAttachments(doc);
  const observations = items.flatMap((item) =>
    (item.observations ?? []).map((observation) => ({ item, observation })),
  );
  const showsOrder = record.poNumbers.length > 1;
  const boqSlNo = (line: SupplyDocItem) => boqSlNoByBoqItemId.get(line.boqItemId ?? "") ?? "";
  const showsBoqSlNo = items.some(boqSlNo);
  const showsReason = items.some((line) => line.remarks?.trim());
  const lines = items.map((line) => ({
    line,
    figures: lineFigures(stage, line, ledgers.get(supplyPoLineKey(line.poId, line.poLineId))),
  }));

  const facts = [
    { label: "Vendor", value: record.vendorName || "—" },
    { label: showsOrder ? "Purchase orders" : "Purchase order", value: record.poNumbers.join(", ") || "—" },
    ...supplyDocFacts(stage, doc),
    ...(record.decidedDate
      ? [{ label: `${definition.acceptedLabel} on`, value: formatIsoDate(record.decidedDate) }]
      : []),
    ...(doc.createdByName ? [{ label: "Raised by", value: doc.createdByName }] : []),
    ...(doc.remarks?.trim() ? [{ label: "Remarks", value: doc.remarks.trim() }] : []),
    ...supplyDocEvents(doc),
  ];

  return (
    // Under a row this takes the table's width rather than setting it, so wide lines scroll in here
    // and the register's own columns stay where they were.
    <div className="space-y-4 sm:w-0 sm:min-w-full sm:px-5 sm:py-4">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2 xl:grid-cols-4">
        {facts.map((fact) => (
          <div key={fact.label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{fact.label}</dt>
            <dd className="whitespace-pre-wrap break-words font-medium">{fact.value}</dd>
          </div>
        ))}
      </dl>

      {lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">This document has no lines on it.</p>
      ) : (
        <>
          <ul className="space-y-2 sm:hidden">
            {lines.map(({ line, figures }) => (
              <li key={line.id} className="space-y-1.5 border-t border-border/60 pt-2 first:border-t-0 first:pt-0">
                <div className="flex items-start justify-between gap-2">
                  <ClampedText
                    text={`${showsBoqSlNo && boqSlNo(line) ? `${boqSlNo(line)}. ` : ""}${line.itemDescription}`}
                    className="min-w-0 text-sm font-medium leading-snug"
                  />
                  <StatusBadge status={line.status} className="shrink-0" />
                </div>
                {showsOrder ? <p className="break-words text-xs text-muted-foreground">{line.poNumber}</p> : null}
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                  {figures.map((figure) => (
                    <div key={figure.label} className="min-w-0">
                      <dt className="text-xs text-muted-foreground">{figure.label}</dt>
                      <dd className={cn("tabular-nums", figureTone(figure.tone))}>
                        {figure.value === "—" || !line.unit ? figure.value : `${figure.value} ${line.unit}`}
                      </dd>
                    </div>
                  ))}
                </dl>
                {line.remarks?.trim() ? (
                  <p className="break-words text-sm">
                    <span className="text-muted-foreground">Reason: </span>
                    {line.remarks.trim()}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>

          <div className="hidden min-w-0 overflow-x-auto rounded-lg border border-border/60 bg-card sm:block">
            <Table className="text-[13px] [&_td]:px-3 [&_td]:py-1.5 [&_th]:h-8 [&_th]:whitespace-nowrap [&_th]:px-3">
              <TableHeader>
                <TableRow>
                  {showsBoqSlNo ? <TableHead>BOQ SL No</TableHead> : null}
                  <TableHead>Item</TableHead>
                  {showsOrder ? <TableHead>Purchase order</TableHead> : null}
                  <TableHead>Unit</TableHead>
                  {lines[0].figures.map((figure) => (
                    <TableHead key={figure.label} className="text-right">
                      {figure.label}
                    </TableHead>
                  ))}
                  <TableHead>Status</TableHead>
                  {showsReason ? <TableHead>Reason</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {lines.map(({ line, figures }) => (
                  <TableRow key={line.id} className="hover:bg-transparent">
                    {showsBoqSlNo ? <TableCell className="whitespace-nowrap">{boqSlNo(line) || "—"}</TableCell> : null}
                    <TableCell className="min-w-[12rem]">
                      <ClampedText text={line.itemDescription} className="font-medium" />
                    </TableCell>
                    {showsOrder ? <TableCell className="whitespace-nowrap">{line.poNumber}</TableCell> : null}
                    <TableCell>{line.unit || "—"}</TableCell>
                    {figures.map((figure) => (
                      <TableCell
                        key={figure.label}
                        className={cn("whitespace-nowrap text-right tabular-nums", figureTone(figure.tone))}
                      >
                        {figure.value}
                      </TableCell>
                    ))}
                    <TableCell>
                      <StatusBadge status={line.status} />
                    </TableCell>
                    {showsReason ? (
                      <TableCell className="min-w-[10rem] break-words">{line.remarks?.trim() || "—"}</TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}

      {observations.length > 0 ? (
        <section className="space-y-1">
          <h3 className="text-xs font-semibold text-muted-foreground">Observations</h3>
          <ul className="divide-y divide-border/60">
            {observations.map(({ item, observation }) => (
              <li
                key={`${item.id}-${observation.punchId}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-1.5 text-sm"
              >
                {/* A GRN records one kind of observation, so its severity would say nothing. */}
                {stage !== "grn" ? (
                  <StatusBadge tone={SEVERITY_TONE[observation.severity] ?? "neutral"} className="shrink-0">
                    {observation.severity}
                  </StatusBadge>
                ) : null}
                <p className="min-w-0 flex-1 basis-[14rem] break-words">
                  {observation.description}
                  {items.length > 1 ? (
                    <span className="text-muted-foreground"> on {item.itemDescription}</span>
                  ) : null}
                </p>
                {observation.closed ? (
                  <span className="min-w-0 break-words text-xs font-medium text-emerald-700 sm:max-w-[28rem]">
                    {observationClosing(observation)}
                  </span>
                ) : onCloseObservation && item.status !== "Cancelled" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="max-sm:h-11"
                    onClick={() => onCloseObservation(item, observation)}
                  >
                    <CheckCircle2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    Close observation
                  </Button>
                ) : (
                  <span className="text-xs font-medium text-amber-700">Still open</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {files.length > 0 ? (
        <section className="space-y-1.5">
          <h3 className="text-xs font-semibold text-muted-foreground">Files</h3>
          <SupplyFileList files={files} />
        </section>
      ) : null}
    </div>
  );
}
