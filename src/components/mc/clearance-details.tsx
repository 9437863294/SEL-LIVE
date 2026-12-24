"use client";

import { DrawingCell } from "@/components/mc/drawing-concerns";
import { FactList, LineTable } from "@/components/mc/register-parts";
import type { DrawingWatch } from "@/components/mc/use-drawing-check";
import { ClampedText } from "@/components/shared/clamped-text";
import { StatusBadge } from "@/components/shared/status-badge";
import { poLineKey, type McItem } from "@/lib/project-management-mc-quantity";
import {
  isMcAwaitingDecision,
  mcDecisionText,
  mcLineStatus,
  stampDayText,
  type McRegisterRecord,
} from "@/lib/project-management-mc-register";
import type { McWorkspace } from "@/lib/project-management-mc-service";
import { formatQuantity } from "@/lib/quantity-format";

/** Still to be decided, so an open drawing can still be put right. */
export const isUndecided = (record: McRegisterRecord): boolean =>
  record.status === "Draft" || isMcAwaitingDecision(record.status);

/** Its lines, as the check on their drawings takes them. */
export const linesToClear = (record: McRegisterRecord) => record.items.map((item) => ({ ...item, key: item.id }));

/**
 * What one clearance asks for: who raised it, its decision, and every line beside what its order has
 * left. The register and the approval stages show the same. Drawn twice, in the card and under the
 * row: nothing in it has state or an `id`.
 */
export function ClearanceDetails({
  record,
  workspace,
  openOf,
}: {
  record: McRegisterRecord;
  workspace: McWorkspace;
  openOf: DrawingWatch["openOf"];
}) {
  const { header } = record;
  const ledgerOf = (line: McItem) => workspace.ledgers.get(poLineKey(line.poId, line.poLineId));
  const boqSlNo = (line: McItem) => workspace.boqSlNoByBoqItemId.get(line.boqItemId ?? "") ?? "";
  const severalOrders = record.poNumbers.length > 1;
  const showDrawings = isUndecided(record) && record.items.some((line) => openOf(line.boqItemId).length);
  return (
    <>
      <FactList
        facts={[
          { label: "Vendor", value: record.vendorName },
          { label: severalOrders ? "Purchase orders" : "Purchase order", value: record.poNumbers.join(", ") },
          { label: "Raised by", value: header.createdByName },
          { label: "Submitted on", value: stampDayText(header.submittedAt) },
          { label: "Decision", value: mcDecisionText(header) },
          { label: "Reason", value: header.decisionRemarks?.trim(), wide: true },
          { label: "Remarks", value: header.remarks?.trim(), wide: true },
        ]}
      />
      <LineTable
        label={`Lines of ${record.mcNumber}`}
        lines={record.items}
        columns={[
          { header: "Item", className: "min-w-[12rem] font-medium", cell: (line) => <ClampedText text={line.itemDescription} /> },
          ...(record.items.some(boqSlNo)
            ? [{ header: "BOQ SL No", className: "whitespace-nowrap", cell: (line: McItem) => boqSlNo(line) || "—" }]
            : []),
          ...(showDrawings
            ? [
                {
                  header: "Drawing",
                  className: "min-w-[11rem]",
                  cell: (line: McItem) => <DrawingCell open={openOf(line.boqItemId)} />,
                },
              ]
            : []),
          ...(severalOrders
            ? [{ header: "Purchase order", className: "whitespace-nowrap", cell: (line: McItem) => line.poNumber || "—" }]
            : []),
          { header: "Unit", cell: (line) => line.unit || "—" },
          {
            header: "This MC",
            align: "right",
            className: "font-semibold",
            cell: (line) => formatQuantity(line.currentMcQty),
          },
          {
            header: "Ordered",
            align: "right",
            cell: (line) => {
              const ledger = ledgerOf(line);
              return ledger ? formatQuantity(ledger.effectiveQty) : "—";
            },
          },
          {
            header: "Cleared so far",
            align: "right",
            cell: (line) => {
              const ledger = ledgerOf(line);
              return ledger ? formatQuantity(ledger.approvedQty) : "—";
            },
          },
          {
            header: "Line status",
            cell: (line) => {
              const status = mcLineStatus(line, header);
              return <StatusBadge tone={status.tone}>{status.text}</StatusBadge>;
            },
          },
        ]}
      />
    </>
  );
}
