"use client";

/** An RFQ opened under its row in the register: who was asked, how it ended, and where each item went. */

import { Ban } from "lucide-react";
import { ROW_DETAILS } from "@/components/indent/table-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { canCloseRfq, isRfqEnded, wentToVendors } from "@/lib/project-management-rfq-closing";
import { rfqItemRef, type RfqRecord } from "@/lib/project-management-rfq-register";
import { endedLine } from "@/lib/project-management-supply-deadline";
import { formatRate, formatRupees } from "@/lib/project-management-supply-money";
import { formatQuantity } from "@/lib/quantity-format";

export function RfqRowDetails({
  rfq,
  onClose,
}: {
  rfq: RfqRecord;
  /** Asks to close the RFQ; only given to somebody who may. */
  onClose?: () => void;
}) {
  const isEnded = isRfqEnded(rfq.status);
  const asked = wentToVendors(rfq) ? "Asked: " : isEnded ? "Never asked: " : "To be asked: ";
  return (
    <div className={ROW_DETAILS}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 basis-[14rem] break-words text-sm">
          <span className="font-medium">{asked}</span>
          {rfq.vendorNames.length ? rfq.vendorNames.join(", ") : "no vendors"}
        </p>
        {onClose && canCloseRfq(rfq) ? (
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-rose-200 text-rose-700 hover:bg-rose-50 hover:text-rose-800"
              onClick={onClose}
            >
              <Ban className="mr-1.5 h-4 w-4" aria-hidden="true" />
              Close RFQ
            </Button>
            <InfoTip label="About closing an RFQ">
              For an RFQ that will not be awarded any further. It stays in the register with the reason, as cancelled
              when nothing was awarded and as closed when some of it was. Items without an order can go on another RFQ.
              This button needs the right RFQ › Award or RFQ › Delete.
            </InfoTip>
          </div>
        ) : null}
      </div>
      {/* Columns of their own on a wide screen, and lines of the card on a phone. */}
      <p className="hidden flex-wrap gap-x-6 gap-y-1 text-sm sm:flex min-[1700px]:hidden">
        <span className="min-w-0 break-words">
          <span className="font-medium">Raised by: </span>
          {rfq.createdByName || "—"}
        </span>
        <span>
          <span className="font-medium">Award route: </span>
          {rfq.workflowEnrolled ? "With approval" : "Direct"}
        </span>
      </p>
      {isEnded ? (
        <p className="whitespace-pre-wrap break-words text-sm">
          <span className="font-medium">
            {endedLine(rfq.status, rfq.closedByName, rfq.closedAt)}
            {rfq.closedReason ? ": " : ""}
          </span>
          {rfq.closedReason}
        </p>
      ) : null}
      {rfq.remarks ? (
        <p className="whitespace-pre-wrap break-words text-sm">
          <span className="font-medium">Remarks: </span>
          {rfq.remarks}
        </p>
      ) : null}

      {rfq.items.length ? (
        <>
          <ul className="divide-y divide-border rounded-lg border border-border/60 bg-card sm:hidden">
            {rfq.items.map((item) => (
              <li key={item.rfqItemId} className="px-3 py-2">
                <p className="break-words text-sm">
                  <span className="font-medium">{rfqItemRef(item)}</span>
                  <span className="text-muted-foreground"> · </span>
                  {item.description || "—"}
                </p>
                <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
                  <span className="tabular-nums">
                    {formatQuantity(item.qty)} {item.unit}
                  </span>
                  <span className="break-words">{item.sourceIndentNumber}</span>
                </div>
                {item.awardedVendorId ? (
                  <p className="mt-1 break-words text-xs text-emerald-700">
                    Awarded to {item.awardedVendorName || "a vendor"} at {formatRate(item.awardedRate)}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>

          <Table containerClassName="hidden rounded-lg border border-border/60 bg-card sm:block">
            <TableHeader>
              <TableRow>
                <TableHead>BOQ SL No</TableHead>
                <TableHead>Item</TableHead>
                <TableHead className="text-right">Quantity</TableHead>
                <TableHead>Unit</TableHead>
                <TableHead>Indent</TableHead>
                <TableHead>Awarded to</TableHead>
                <TableHead className="text-right">Rate</TableHead>
                <TableHead className="text-right">Value</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rfq.items.map((item) => (
                <TableRow key={item.rfqItemId}>
                  <TableCell className="whitespace-nowrap">{rfqItemRef(item)}</TableCell>
                  <TableCell className="min-w-[14rem] max-w-md break-words">{item.description || "—"}</TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">
                    {formatQuantity(item.qty)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{item.unit || "—"}</TableCell>
                  <TableCell className="whitespace-nowrap">{item.sourceIndentNumber || "—"}</TableCell>
                  <TableCell className="min-w-[8rem] max-w-[14rem] break-words">
                    {item.awardedVendorId ? item.awardedVendorName || "—" : "Not awarded"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">
                    {item.awardedVendorId ? formatRate(item.awardedRate) : "—"}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">
                    {item.awardedVendorId ? formatRupees(item.awardedAmount) : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">This RFQ has no items.</p>
      )}
    </div>
  );
}
