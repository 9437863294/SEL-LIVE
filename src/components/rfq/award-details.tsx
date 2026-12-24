"use client";

/**
 * An award request opened under its row: where it stands, its items beside the lowest rate anybody
 * quoted for each, what its purchase order takes from the quote besides the rates, and what has been
 * said about it. The RFQ and the approval stages show the same.
 */

import { AlertTriangle } from "lucide-react";
import { ApprovalTrail } from "@/components/indent/approval-trail";
import { ROW_DETAILS } from "@/components/indent/table-parts";
import { WaitingWith } from "@/components/indent/waiting-with";
import { PoFact } from "@/components/po/po-section";
import { PoValueBreakdown } from "@/components/po/po-value";
import { InfoTip } from "@/components/shared/info-tip";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { awardOutcome, checkAward } from "@/lib/project-management-rfq-comparison";
import { isAwardInApproval, rfqItemRef } from "@/lib/project-management-rfq-register";
import type { RfqAwardApproval } from "@/lib/project-management-rfq-workflow";
import { formatRate, formatRupees } from "@/lib/project-management-supply-money";
import { formatQuantity } from "@/lib/quantity-format";
import type { RfqItem, RfqQuote } from "@/lib/rfq";
import type { User } from "@/lib/types";

export function AwardDetails({
  award,
  rfqItems,
  quotes,
  users,
  now,
}: {
  award: RfqAwardApproval;
  /** The RFQ's items as they are now, to tell which have been ordered since. */
  rfqItems: readonly RfqItem[];
  /** The RFQ's quotes as they are now; null when they could not be read. */
  quotes: readonly RfqQuote[] | null;
  users: readonly User[];
  now: number;
}) {
  const check = quotes ? checkAward(award.items, quotes) : null;
  const isWaiting = isAwardInApproval(award);
  const { terms, value } = awardOutcome(award, quotes);
  const hasTerms = value.hasTerms || Boolean(terms.paymentTerms || terms.deliveryTime);
  const rows = award.items.map((item) => {
    const current = rfqItems.find((entry) => entry.rfqItemId === item.rfqItemId);
    const lowest = check?.lowest.get(item.rfqItemId);
    return {
      item,
      ref: rfqItemRef(current ?? item),
      lowest,
      isLowest: Boolean(lowest && item.rate <= lowest.rate),
      isOrdered: isWaiting && Boolean(current?.poId),
    };
  });

  const ordered = (
    <span className="inline-flex items-center gap-1 font-medium text-rose-700">
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      Already ordered
    </span>
  );

  return (
    <div className={ROW_DETAILS}>
      {isWaiting ? (
        <WaitingWith
          stage={award.currentStepName}
          assignees={award.assignees}
          deadline={award.deadline}
          users={users}
          now={now}
        />
      ) : award.status === "Needs Correction" ? (
        <p className="break-words text-sm">
          <span className="font-medium">Sent back for correction.</span> A new request made from the RFQ takes its
          place. This one can then be rejected, which clears it from the stage.
        </p>
      ) : null}

      <ul className="divide-y divide-border rounded-lg border border-border/60 bg-card sm:hidden">
        {rows.map(({ item, ref, lowest, isLowest, isOrdered }) => (
          <li key={item.rfqItemId} className="px-3 py-2">
            <p className="break-words text-sm">
              <span className="font-medium">{ref}</span>
              <span className="text-muted-foreground"> · </span>
              {item.description || "—"}
            </p>
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
              <span className="tabular-nums">
                {formatQuantity(item.qty)} {item.unit} × {formatRate(item.rate)}
              </span>
              <span className="font-medium tabular-nums text-foreground">{formatRupees(item.amount)}</span>
            </div>
            {lowest ? (
              <p className={`mt-1 break-words text-xs ${isLowest ? "text-emerald-700" : "text-amber-800"}`}>
                {isLowest
                  ? "At the lowest rate quoted"
                  : `Lowest was ${formatRate(lowest.rate)} from ${lowest.vendorNames.join(", ")}`}
              </p>
            ) : null}
            {isOrdered ? <p className="mt-1 text-xs">{ordered}</p> : null}
          </li>
        ))}
        <li className="flex items-baseline justify-between px-3 py-2 text-sm font-semibold">
          <span>Total</span>
          <span className="tabular-nums">{formatRupees(award.totalAmount)}</span>
        </li>
      </ul>

      <Table containerClassName="hidden rounded-lg border border-border/60 bg-card sm:block">
        <TableHeader>
          <TableRow>
            <TableHead>BOQ SL No</TableHead>
            <TableHead>Item</TableHead>
            <TableHead className="text-right">Quantity</TableHead>
            <TableHead>Unit</TableHead>
            <TableHead className="text-right">Rate</TableHead>
            <TableHead className="text-right">Lowest rate</TableHead>
            <TableHead>Lowest from</TableHead>
            <TableHead className="text-right">Value</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ item, ref, lowest, isLowest, isOrdered }) => (
            <TableRow key={item.rfqItemId}>
              <TableCell className="whitespace-nowrap">{ref}</TableCell>
              <TableCell className="min-w-[14rem] max-w-md break-words">
                {item.description || "—"}
                {isOrdered ? <> {ordered}</> : null}
              </TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">{formatQuantity(item.qty)}</TableCell>
              <TableCell className="whitespace-nowrap">{item.unit || "—"}</TableCell>
              <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">
                {formatRate(item.rate)}
              </TableCell>
              <TableCell
                className={`whitespace-nowrap text-right tabular-nums ${lowest && !isLowest ? "font-medium text-amber-800" : ""}`}
              >
                {lowest ? formatRate(lowest.rate) : "—"}
              </TableCell>
              <TableCell className="min-w-[8rem] max-w-[14rem] break-words">
                {lowest ? (isLowest ? "This vendor" : lowest.vendorNames.join(", ")) : quotes ? "—" : "Not checked"}
              </TableCell>
              <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">
                {formatRupees(item.amount)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={7}>Total</TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">
              {formatRupees(award.totalAmount)}
            </TableCell>
          </TableRow>
        </TableFooter>
      </Table>

      {hasTerms ? (
        <div>
          <h3 className="mb-1.5 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            On the purchase order
            <InfoTip label="About the terms on the purchase order">
              Taken from the vendor&apos;s quote with the rates. A discount or charge quoted for all items is shared by
              value when only some are awarded. They can be changed on the draft order until it is sent for approval.
            </InfoTip>
          </h3>
          <div className="space-y-3 rounded-lg border border-border/60 bg-card px-3 py-2">
            <PoValueBreakdown value={value} className="sm:max-w-sm" />
            {terms.paymentTerms || terms.deliveryTime ? (
              <dl className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
                {terms.paymentTerms ? <PoFact label="Payment terms">{terms.paymentTerms}</PoFact> : null}
                {terms.deliveryTime ? <PoFact label="Delivery time">{terms.deliveryTime}</PoFact> : null}
              </dl>
            ) : null}
          </div>
        </div>
      ) : null}

      {award.actionLogs.length ? (
        <div>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Approval history
          </h3>
          <ApprovalTrail logs={award.actionLogs} />
        </div>
      ) : null}
    </div>
  );
}
