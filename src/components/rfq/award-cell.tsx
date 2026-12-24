"use client";

/** The "Award to" column of the comparison: who an item went to, or the picker for who it should go to. */

import { CheckCircle2, Clock } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ComparisonLine, ComparisonVendor } from "@/lib/project-management-rfq-comparison";
import type { RfqAwardApproval } from "@/lib/project-management-rfq-workflow";

/** A Radix Select cannot hold an empty value. */
const NOBODY = "nobody";

export function AwardCell({
  line,
  vendors,
  choice,
  waiting,
  canAward,
  disabled,
  onChoose,
}: {
  line: ComparisonLine;
  vendors: readonly ComparisonVendor[];
  /** The vendor picked so far, or empty. */
  choice: string;
  /** A request for this item that is still going through approval. */
  waiting: RfqAwardApproval | undefined;
  canAward: boolean;
  disabled: boolean;
  onChoose: (vendorId: string) => void;
}) {
  const { item } = line;
  if (item.poId) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-emerald-700">
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="sr-only">Awarded to</span>
        <span className="min-w-0 truncate" title={item.awardedVendorName}>
          {item.awardedVendorName || "Awarded"}
        </span>
      </span>
    );
  }

  const quoting = vendors.filter((_, index) => line.cells[index]);
  if (!canAward || !quoting.length) {
    return waiting ? (
      <span className="flex min-w-0 items-center gap-1.5 text-sm text-amber-800">
        <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate" title={`${waiting.vendorName}, waiting for approval`}>
          {waiting.vendorName}, waiting
        </span>
      </span>
    ) : (
      <span className="text-sm text-muted-foreground">{quoting.length ? "Not awarded" : "Nobody quoted it"}</span>
    );
  }

  return (
    <Select
      value={choice}
      onValueChange={(value) => onChoose(value === NOBODY ? "" : value)}
      disabled={disabled}
    >
      <SelectTrigger
        aria-label={`Award ${item.description || "this item"} to`}
        title={waiting ? `Waiting for approval: ${waiting.vendorName}` : undefined}
        className="w-full text-left sm:h-8 [&>span]:min-w-0 [&>span]:truncate [&>svg]:shrink-0"
      >
        <SelectValue placeholder={waiting ? `Waiting: ${waiting.vendorName}` : "Not awarded"} />
      </SelectTrigger>
      <SelectContent>
        {quoting.map((vendor) => (
          <SelectItem key={vendor.vendorId} value={vendor.vendorId}>
            {vendor.vendorName}
          </SelectItem>
        ))}
        {choice ? <SelectItem value={NOBODY}>Leave it for now</SelectItem> : null}
      </SelectContent>
    </Select>
  );
}
