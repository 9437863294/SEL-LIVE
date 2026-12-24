"use client";

/**
 * A result that is in approval, line by line, as its inspector recorded it. The register and the
 * stage page both show it, so an approver reads the same figures as whoever sent them.
 */

import { LineTable } from "@/components/mc/register-parts";
import { ClampedText } from "@/components/shared/clamped-text";
import { formatIsoDate } from "@/lib/iso-date";
import { punchText } from "@/lib/project-management-inspection-register";
import type { InspectionResultApproval } from "@/lib/project-management-inspection-workflow";
import { round3 } from "@/lib/project-management-mc-register";
import { formatQuantity, toNumber } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

/** Drawn twice, in the card and under the row: nothing in it has state or an `id`. */
export function ProposedResult({ request }: { request: InspectionResultApproval }) {
  const lines = (request.results ?? []).map((line) => ({ ...line, id: line.itemId }));
  if (!lines.length) return null;
  const severalOrders = new Set(lines.map((line) => line.poNumber)).size > 1;
  const punchItems = lines.flatMap((line) =>
    line.punchItems.map((punch) => ({ key: `${line.itemId}-${punch.punchId}`, line, punch })),
  );
  const inspected = [
    request.inspectionDate ? `on ${formatIsoDate(request.inspectionDate)}` : "",
    request.inspectorName ? `by ${request.inspectorName}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold text-muted-foreground">
        Result sent for approval{inspected ? `, inspected ${inspected}` : ""}
      </h3>
      <LineTable
        label={`Result of ${request.callNumber || "the call"} sent for approval`}
        lines={lines}
        columns={[
          { header: "Item", className: "min-w-[12rem] font-medium", cell: (line) => <ClampedText text={line.itemDescription} /> },
          ...(severalOrders
            ? [{ header: "Purchase order", className: "whitespace-nowrap", cell: (line: (typeof lines)[number]) => line.poNumber || "—" }]
            : []),
          { header: "Unit", cell: (line) => line.unit || "—" },
          { header: "Offered", align: "right", cell: (line) => formatQuantity(toNumber(line.offeredQty)) },
          {
            header: "Accepted",
            align: "right",
            className: "font-semibold",
            cell: (line) => formatQuantity(toNumber(line.acceptedQty)),
          },
          {
            header: "Rejected",
            align: "right",
            cell: (line) => {
              const rejected = round3(toNumber(line.offeredQty) - toNumber(line.acceptedQty));
              return <span className={cn(rejected > 0 && "font-semibold text-rose-700")}>{formatQuantity(rejected)}</span>;
            },
          },
          ...(lines.some((line) => line.remarks)
            ? [
                {
                  header: "Reason or remarks",
                  className: "min-w-[12rem] break-words",
                  cell: (line: (typeof lines)[number]) => line.remarks || "—",
                },
              ]
            : []),
        ]}
      />
      {punchItems.length ? (
        <ul className="space-y-1 text-sm">
          {punchItems.map(({ key, line, punch }) => (
            <li key={key} className="break-words">
              <span className="text-muted-foreground">Punch item{lines.length > 1 ? ` on ${line.itemDescription}` : ""}: </span>
              {punchText(punch)}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
