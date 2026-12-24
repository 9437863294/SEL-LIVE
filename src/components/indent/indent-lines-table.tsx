"use client";

/**
 * The items of an indent, to read: a stacked list on a phone, a table where there is room. The
 * register opens them under a row; an approval stage adds what may be indented on each BOQ item and
 * what other indents hold of it, so the reviewer sees what the quantities are up against.
 */

import { AlertTriangle } from "lucide-react";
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
import { doesNotFit, type IndentItemCheck } from "@/lib/project-management-indent-quantities";
import { indentLineRef, type IndentLine } from "@/lib/project-management-indent-register";
import { formatRate, formatRupees } from "@/lib/project-management-supply-money";
import { formatQuantity } from "@/lib/quantity-format";
import { cn } from "@/lib/utils";

/** What a line is up against, in words. A line without a check is not in the BOQ, so nothing limits it. */
function lineCheck(check: IndentItemCheck | undefined) {
  if (!check) return { allowed: "—", others: "—", note: "No limit", isProblem: false };
  if (check.isMissing) return { allowed: "—", others: "—", note: "No longer in the BOQ", isProblem: true };
  const isProblem = doesNotFit(check);
  return {
    allowed: formatQuantity(check.allowedQty),
    others: formatQuantity(check.otherQty),
    note: !isProblem
      ? "Within limit"
      : check.otherQty >= check.allowedQty
        ? "Nothing left"
        : `Over by ${formatQuantity(check.overQty)}`,
    isProblem,
  };
}

function ProblemNote({ children }: { children: string }) {
  return (
    <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {children}
    </span>
  );
}

export function IndentLinesTable({
  lines,
  checks,
  className,
}: {
  lines: readonly IndentLine[];
  /** Adds what each BOQ item is up against. */
  checks?: readonly IndentItemCheck[];
  className?: string;
}) {
  if (!lines.length) {
    return <p className={cn("text-sm text-muted-foreground", className)}>This indent has no items.</p>;
  }
  const total = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  const rows = lines.map((line, index) => ({
    key: line.lineId || `${line.boqItemId}-${index}`,
    line,
    check: checks ? lineCheck(checks.find((entry) => entry.boqItemId === line.boqItemId)) : null,
  }));

  return (
    <div className={cn("min-w-0", className)}>
      <ul className="divide-y divide-border rounded-lg border border-border/60 bg-card sm:hidden">
        {rows.map(({ key, line, check }) => (
          <li key={key} className="px-3 py-2">
            <p className="break-words text-sm">
              <span className="font-medium">{indentLineRef(line)}</span>
              <span className="text-muted-foreground"> · </span>
              {line.description || "—"}
            </p>
            <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
              <span className="tabular-nums">
                {formatQuantity(line.requestedQty)} {line.unit} × {formatRate(line.budgetPrice)}
              </span>
              <span className="font-medium tabular-nums text-foreground">{formatRupees(line.lineTotal)}</span>
            </div>
            {check && (check.isProblem || check.allowed !== "—") ? (
              <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 text-xs text-muted-foreground">
                <span className="tabular-nums">
                  {check.allowed === "—" ? "" : `Allowed ${check.allowed}, on other indents ${check.others}`}
                </span>
                {check.isProblem ? <ProblemNote>{check.note}</ProblemNote> : null}
              </div>
            ) : null}
          </li>
        ))}
        <li className="flex items-baseline justify-between px-3 py-2 text-sm font-semibold">
          <span>Total</span>
          <span className="tabular-nums">{formatRupees(total)}</span>
        </li>
      </ul>

      <Table containerClassName="hidden rounded-lg border border-border/60 bg-card sm:block">
        <TableHeader>
          <TableRow>
            <TableHead>BOQ SL No</TableHead>
            <TableHead>Item</TableHead>
            <TableHead>Unit</TableHead>
            <TableHead className="text-right">BOQ qty</TableHead>
            {checks ? (
              <>
                <TableHead className="text-right">
                  <span className="inline-flex items-center gap-1">
                    Allowed
                    <InfoTip label="What is allowed on an item">
                      The BOQ quantity, or the surveyed one once there is a survey, with the percentage that Settings
                      allows over it and any approved variation.
                    </InfoTip>
                  </span>
                </TableHead>
                <TableHead className="text-right">
                  <span className="inline-flex items-center gap-1">
                    On other indents
                    <InfoTip label="What counts as on other indents">
                      What approved indents hold, and those raised before approvals existed. An indent that is still
                      waiting holds nothing.
                    </InfoTip>
                  </span>
                </TableHead>
              </>
            ) : null}
            <TableHead className="text-right">{checks ? "This indent" : "Indent qty"}</TableHead>
            {checks ? <TableHead>Check</TableHead> : null}
            <TableHead className="text-right">Budget rate</TableHead>
            <TableHead className="text-right">Value</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ key, line, check }) => (
            <TableRow key={key}>
              <TableCell className="whitespace-nowrap">{indentLineRef(line)}</TableCell>
              <TableCell className="min-w-[14rem] max-w-lg break-words">{line.description || "—"}</TableCell>
              <TableCell className="whitespace-nowrap">{line.unit || "—"}</TableCell>
              <TableCell className="whitespace-nowrap text-right tabular-nums">
                {line.nonBoq ? "—" : formatQuantity(line.boqQty)}
              </TableCell>
              {check ? (
                <>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">{check.allowed}</TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">{check.others}</TableCell>
                </>
              ) : null}
              <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">
                {formatQuantity(line.requestedQty)}
              </TableCell>
              {check ? (
                <TableCell className="whitespace-nowrap">
                  {check.isProblem ? (
                    <ProblemNote>{check.note}</ProblemNote>
                  ) : (
                    <span className="text-muted-foreground">{check.note}</span>
                  )}
                </TableCell>
              ) : null}
              <TableCell className="whitespace-nowrap text-right tabular-nums">{formatRate(line.budgetPrice)}</TableCell>
              <TableCell className="whitespace-nowrap text-right font-medium tabular-nums">
                {formatRupees(line.lineTotal)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={checks ? 9 : 6}>Total</TableCell>
            <TableCell className="whitespace-nowrap text-right tabular-nums">{formatRupees(total)}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  );
}
