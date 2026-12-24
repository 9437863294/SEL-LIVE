"use client";

/**
 * The items of an indent that do not fit the BOQ, each with the figures behind that and the way to
 * ask for more. Shown before a last approval, and again with fresh figures when one was refused.
 */

import Link from "next/link";
import { CELL_LINK } from "@/components/indent/table-parts";
import {
  itemCheckName,
  variationRequestHref,
  type IndentItemCheck,
} from "@/lib/project-management-indent-quantities";
import { formatQuantity } from "@/lib/quantity-format";

export function OverQuantityList({
  items,
  variationHref,
}: {
  items: readonly IndentItemCheck[];
  /** The variation screen of this project, `?project=` included, when this person may open it. */
  variationHref: string | null;
}) {
  return (
    <ul className="divide-y divide-border rounded-lg border border-border/60 text-sm">
      {items.map((check) => {
        const figures = [
          { label: "Allowed", quantity: check.allowedQty },
          { label: "On other indents", quantity: check.otherQty },
          { label: "Left", quantity: Math.max(0, check.allowedQty - check.otherQty) },
          { label: "This indent", quantity: check.thisQty },
        ];
        return (
          <li key={check.boqItemId} className="space-y-1.5 px-3 py-2">
            <p className="break-words font-medium">
              {itemCheckName(check)}
              {check.unit ? <span className="font-normal text-muted-foreground"> · {check.unit}</span> : null}
            </p>
            {check.isMissing ? (
              <p className="text-rose-700">
                This item is no longer in the BOQ. Send the indent back to have the line replaced or removed.
              </p>
            ) : (
              <>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
                  {figures.map(({ label, quantity }) => (
                    <div key={label} className="min-w-0">
                      <dt className="text-xs text-muted-foreground">{label}</dt>
                      <dd className="break-words font-medium tabular-nums">{formatQuantity(quantity)}</dd>
                    </div>
                  ))}
                </dl>
                {variationHref ? (
                  // A new tab: what has been typed in the question stays where it is.
                  <Link href={variationRequestHref(variationHref, check)} target="_blank" className={CELL_LINK}>
                    Request a variation
                  </Link>
                ) : null}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
