"use client";

/**
 * How much of what was submitted for joint acceptance has been accepted, one bar for each unit:
 * metres and numbers do not add up to one figure. The dashboard and the summary report show it.
 */

import { formatQuantity } from "@/lib/quantity-format";
import type { SupplyUnitTotal } from "@/lib/project-management-supply-register";
import { cn } from "@/lib/utils";

const PARTS = [
  { key: "accepted", label: "Accepted", bar: "bg-emerald-600" },
  { key: "refused", label: "Not accepted", bar: "bg-rose-500" },
  { key: "open", label: "Not recorded yet", bar: "bg-amber-400" },
] as const;

export function MvacUnitBars({ totals, empty }: { totals: readonly SupplyUnitTotal[]; empty: string }) {
  const rows = totals
    .filter((total) => total.presentedQty > 0)
    .map((total) => {
      const accepted = Math.min(total.acceptedQty, total.presentedQty);
      const refused = Math.min(total.notAcceptedQty, total.presentedQty - accepted);
      const amounts = { accepted, refused, open: Math.max(0, total.presentedQty - accepted - refused) };
      return { unit: total.unit || "No unit", submitted: total.presentedQty, amounts };
    });

  return (
    <section aria-label="Accepted, by unit" className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <h2 className="text-sm font-extrabold">Accepted, by unit</h2>
        {rows.length ? (
          <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {PARTS.map((part) => (
              <li key={part.key} className="flex items-center gap-1.5">
                <span className={cn("h-2 w-2 rounded-full", part.bar)} aria-hidden="true" />
                {part.label}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {rows.length ? (
        <ul className="grid grid-cols-1 gap-x-8 gap-y-4 lg:grid-cols-2">
          {rows.map(({ unit, submitted, amounts }) => (
            <li key={unit} className="min-w-0">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate font-medium" title={unit}>
                  {unit}
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  <b className="font-semibold text-foreground">{formatQuantity(amounts.accepted)}</b> of{" "}
                  {formatQuantity(submitted)}
                </span>
              </div>
              <div
                role="img"
                aria-label={PARTS.map((part) => `${part.label}: ${formatQuantity(amounts[part.key])} ${unit}`).join(", ")}
                className="mt-1.5 flex h-2.5 overflow-hidden rounded-full bg-muted"
              >
                {PARTS.map((part) => (
                  <span
                    key={part.key}
                    className={part.bar}
                    style={{ width: `${(amounts[part.key] / submitted) * 100}%` }}
                  />
                ))}
              </div>
              <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                {[
                  `${Math.floor((amounts.accepted / submitted) * 100)}% accepted`,
                  amounts.refused > 0 ? `${formatQuantity(amounts.refused)} not accepted` : "",
                  amounts.open > 0 ? `${formatQuantity(amounts.open)} not recorded yet` : "",
                ]
                  .filter(Boolean)
                  .join(", ")}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-4 text-center text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}
