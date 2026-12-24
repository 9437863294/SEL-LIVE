"use client";

/**
 * How the total of an order is made up: basic value, less the discount, plus the charges, GST, and
 * what the vendor is paid. The figures are `poValue`'s, so the form, the order's page, the approval
 * and the print can never differ.
 */

import { poValueRows, type PoValue } from "@/lib/project-management-po-commercial";
import { formatMoney } from "@/lib/project-management-po-register";
import { cn } from "@/lib/utils";

/** Nothing for an order that has only its basic value. */
export function PoValueBreakdown({ value, className }: { value: PoValue; className?: string }) {
  const rows = poValueRows(value);
  if (!rows.length) return null;
  return (
    <dl className={cn("min-w-0 text-sm", className)}>
      {rows.map(({ key, label, amount, kind }) => (
        <div
          key={key}
          className={cn(
            "flex items-baseline justify-between gap-4 py-1",
            kind === "sum" && key !== "basic" && "border-t border-border/60",
            kind === "total" && "mt-1 border-t-2 border-border pt-2 font-semibold",
          )}
        >
          <dt className={cn("min-w-0 break-words", kind === "part" && "text-muted-foreground")}>{label}</dt>
          <dd className={cn("shrink-0 tabular-nums", kind === "total" && "text-base")}>{formatMoney(amount)}</dd>
        </div>
      ))}
    </dl>
  );
}
