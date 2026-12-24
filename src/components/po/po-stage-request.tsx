"use client";

/**
 * A request to issue an order, opened under its row at an approval stage: whether there is still an
 * order to issue, what it asks to have accepted, who sent it and what was decided so far, and the
 * order's own delivery, terms and items.
 */

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Printer } from "lucide-react";
import { PoIssueRequestDetails } from "@/components/po/po-approval-parts";
import { PoFact } from "@/components/po/po-section";
import { PoValueBreakdown } from "@/components/po/po-value";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { poValue } from "@/lib/project-management-po-commercial";
import { poDeliveryText } from "@/lib/project-management-po-print";
import { poTermFacts } from "@/lib/project-management-po-record";
import { formatMoney } from "@/lib/project-management-po-register";
import type { PoIssueApproval } from "@/lib/project-management-po-workflow";
import { formatQuantity, resolvePoLineId, toNumber, type PurchaseOrder } from "@/lib/purchase-orders";

/** How many items are listed before the rest is asked for. */
const FIRST_ITEMS = 10;
const NO_DESCRIPTION = "Item without a description";

function RequestItems({ order }: { order: PurchaseOrder }) {
  const [isAll, setIsAll] = useState(false);
  const items = (order.items ?? []).map((item, index) => ({ id: resolvePoLineId(item, index), number: index + 1, item }));
  if (!items.length) return <p className="text-sm text-muted-foreground">This order has no items.</p>;
  const shown = isAll ? items : items.slice(0, FIRST_ITEMS);
  const total = `Total of ${items.length === 1 ? "1 item" : `${items.length.toLocaleString("en-IN")} items`}`;

  return (
    <div className="min-w-0 space-y-2">
      <ul className="divide-y divide-border rounded-lg border border-border/60 bg-card sm:hidden">
        {shown.map(({ id, item }) => (
          <li key={id} className="px-3 py-2">
            <p className="break-words text-sm">{item.description || NO_DESCRIPTION}</p>
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
              <span className="tabular-nums">
                {formatQuantity(toNumber(item.qty))} {item.unit} × {formatMoney(item.rate)}
              </span>
              <span className="font-medium tabular-nums text-foreground">{formatMoney(item.amount)}</span>
            </div>
          </li>
        ))}
        <li className="flex items-baseline justify-between gap-3 px-3 py-2 text-sm font-semibold">
          <span>{total}</span>
          <span className="tabular-nums">{formatMoney(order.totalAmount)}</span>
        </li>
      </ul>

      <Table containerClassName="hidden rounded-lg border border-border/60 bg-card sm:block">
        <TableHeader>
          <TableRow>
            <TableHead className="w-12">Line</TableHead>
            <TableHead>Description</TableHead>
            <TableHead>Unit</TableHead>
            <TableHead className="text-right">PO Qty</TableHead>
            <TableHead className="text-right">Rate</TableHead>
            <TableHead className="text-right">Amount</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map(({ id, number, item }) => (
            <TableRow key={id}>
              <TableCell className="tabular-nums text-muted-foreground">{number}</TableCell>
              <TableCell className="min-w-[14rem] max-w-lg break-words">{item.description || NO_DESCRIPTION}</TableCell>
              <TableCell className="whitespace-nowrap">{item.unit || "—"}</TableCell>
              <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">
                {formatQuantity(toNumber(item.qty))}
              </TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">{formatMoney(item.rate)}</TableCell>
              <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">
                {formatMoney(item.amount)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={5}>{total}</TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">{formatMoney(order.totalAmount)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>

      {items.length > FIRST_ITEMS ? (
        <Button type="button" variant="outline" size="sm" aria-expanded={isAll} onClick={() => setIsAll((value) => !value)}>
          {isAll ? "Show fewer items" : `Show all ${items.length.toLocaleString("en-IN")} items`}
        </Button>
      ) : null}
    </div>
  );
}

export function PoStageRequest({
  request,
  order,
  note,
  orderHref,
  printHref,
}: {
  request: PoIssueApproval;
  /** Undefined when it was deleted or could not be read. */
  order: PurchaseOrder | undefined;
  /** Why it cannot be approved now; empty for a request that can. */
  note: string;
  /** Left out for a deleted order. */
  orderHref?: string;
  printHref?: string;
}) {
  const terms = order?.terms?.trim();
  return (
    <div className="space-y-3 whitespace-normal sm:p-3">
      {note ? (
        <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-medium text-rose-900">{note}</p>
      ) : null}

      <PoIssueRequestDetails request={request} />

      {order ? (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            <PoFact label="Delivery" className="max-sm:col-span-2">
              {poDeliveryText(order)}
            </PoFact>
            {poTermFacts(order).map(({ label, value }) => (
              <PoFact key={label} label={label}>
                {value}
              </PoFact>
            ))}
          </dl>
          <RequestItems order={order} />
          <PoValueBreakdown
            value={poValue(order)}
            className="rounded-lg border border-border/60 bg-card px-3 py-2 sm:ml-auto sm:max-w-sm"
          />
          {terms ? (
            <details className="text-sm">
              <summary className="cursor-pointer rounded-sm py-1 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Other terms on the order
              </summary>
              <p className="mt-1 whitespace-pre-line break-words">{terms}</p>
            </details>
          ) : null}
        </>
      ) : null}

      {orderHref ? (
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={orderHref}>
              Open the order
              <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
          {printHref ? (
            <Button asChild variant="outline" size="sm">
              <a href={printHref} target="_blank" rel="noopener">
                <Printer className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Print with budget prices
              </a>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
