"use client";

/**
 * What the clearance register and the inspection call register have in common under and beside a
 * row: opening it, the actions behind "More", the document's lines and facts, a decision that asks
 * for a reason, and who did what to it.
 */

import { useId, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Loader2,
  MoreHorizontal,
  type LucideIcon,
} from "lucide-react";
import { INVALID_CONTROL } from "@/components/indent/form-field";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { RecordHistory } from "@/components/shared/record-history";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { plural, unitTotalText, type UnitQty } from "@/lib/project-management-mc-register";
import { cn } from "@/lib/utils";

/* ── A document's quantity ──────────────────────────────────────────────────────────────────── */

/**
 * What a document adds up to, unit by unit. A table's row has room for the first unit and how many
 * more there are, with all of them on hover; a phone card shows them all.
 */
export function UnitQuantity({ totals, className }: { totals: readonly UnitQty[]; className?: string }) {
  const all = unitTotalText(totals);
  const units = totals.filter((total) => total.qty > 0).length;
  if (units < 2) return <span className={cn("whitespace-nowrap tabular-nums", className)}>{all}</span>;
  return (
    <span className={cn("tabular-nums", className)} title={all}>
      <span className="sm:hidden">{all}</span>
      <span className="whitespace-nowrap max-sm:hidden">
        {unitTotalText(totals.filter((total) => total.qty > 0).slice(0, 1))}
        <span className="ml-1 font-normal text-muted-foreground" aria-label={`and ${plural(units - 1, "more unit")}`}>
          +{units - 1}
        </span>
      </span>
    </span>
  );
}

/* ── A row's own controls ───────────────────────────────────────────────────────────────────── */

/** Opens a row from the keyboard as well; the rest of the row does the same on a click. */
export function ExpandButton({
  isOpen,
  label,
  onToggle,
}: {
  isOpen: boolean;
  /** "the lines of MC-20261223-AB12C". */
  label: string;
  onToggle: () => void;
}) {
  const Chevron = isOpen ? ChevronDown : ChevronRight;
  return (
    <button
      type="button"
      aria-expanded={isOpen}
      aria-label={`${isOpen ? "Hide" : "Show"} ${label}`}
      onClick={(event) => {
        // The row toggles too; one click must not do it twice.
        event.stopPropagation();
        onToggle();
      }}
      className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Chevron className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

export interface RowMenuAction {
  key: string;
  label: string;
  icon: LucideIcon;
  /** A page to open, or `onSelect` for anything else. */
  href?: string;
  newTab?: boolean;
  onSelect?: () => void;
  danger?: boolean;
}

/** The actions there is no room for on the row. */
export function RowMenu({ label, actions }: { label: string; actions: readonly RowMenuAction[] }) {
  if (!actions.length) return null;
  return (
    // Not modal: an item may open a dialog, which would otherwise find the page still locked.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8 px-2 text-muted-foreground max-sm:border max-sm:border-input"
          aria-label={label}
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          <span className="ml-1.5 sm:hidden">More</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {actions.map((action) => {
          const content = (
            <>
              <action.icon className="mr-2 h-4 w-4 shrink-0" aria-hidden="true" />
              {action.label}
            </>
          );
          const className = cn("min-h-9", action.danger && "text-destructive focus:text-destructive");
          return action.href ? (
            <DropdownMenuItem key={action.key} asChild className={className}>
              <Link href={action.href} {...(action.newTab ? { target: "_blank", rel: "noopener" } : {})}>
                {content}
              </Link>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem key={action.key} className={className} onSelect={() => action.onSelect?.()}>
              {content}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* ── Under a row ────────────────────────────────────────────────────────────────────────────── */

/**
 * What opens under a row. It takes the table's width rather than setting it, so wide lines scroll in
 * here and the register's own columns stay where they were.
 */
export function RowDetails({ children }: { children: ReactNode }) {
  return <div className="space-y-4 sm:w-0 sm:min-w-full sm:px-5 sm:py-4">{children}</div>;
}

export interface Fact {
  label: string;
  value: ReactNode;
  /** A sentence rather than a word or two: it takes the whole width. */
  wide?: boolean;
}

/** Who raised a document, when, and what was said about it. A fact with nothing in it is left out. */
export function FactList({ facts }: { facts: readonly Fact[] }) {
  const known = facts.filter((fact) => Boolean(fact.value));
  if (!known.length) return null;
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
      {known.map((fact) => (
        <div key={fact.label} className={cn("min-w-0", fact.wide && "sm:col-span-2 lg:col-span-4")}>
          <dt className="text-xs text-muted-foreground">{fact.label}</dt>
          <dd className="break-words text-foreground">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface LineColumn<T> {
  header: string;
  cell: (line: T) => ReactNode;
  align?: "right";
  /** On the table only. */
  className?: string;
}

/** A document's lines: a table, and on a phone one block per line under its first column. */
export function LineTable<T extends { id: string }>({
  label,
  lines,
  columns,
}: {
  label: string;
  lines: readonly T[];
  /** The item first: it heads each block on a phone. */
  columns: readonly LineColumn<T>[];
}) {
  const [heading, ...others] = columns;
  if (!lines.length) {
    return <p className="text-sm text-muted-foreground">No line was saved on this document.</p>;
  }
  return (
    <>
      <ul className="divide-y divide-border/60 sm:hidden" aria-label={label}>
        {lines.map((line) => (
          <li key={line.id} className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
            <div className="break-words text-sm font-medium">{heading.cell(line)}</div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
              {others.map((column) => (
                <div key={column.header} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{column.header}</dt>
                  <dd className="break-words">{column.cell(line)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden min-w-0 overflow-x-auto rounded-lg border border-border/60 bg-card sm:block">
        <Table
          aria-label={label}
          className="text-[13px] [&_td]:px-3 [&_td]:py-1.5 [&_th]:h-8 [&_th]:whitespace-nowrap [&_th]:px-3"
        >
          <TableHeader>
            <TableRow>
              {columns.map((column) => (
                <TableHead
                  key={column.header}
                  className={cn(column.align === "right" && "text-right", column.className)}
                >
                  {column.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((line) => (
              <TableRow key={line.id} className="hover:bg-transparent">
                {columns.map((column) => (
                  <TableCell
                    key={column.header}
                    className={cn(column.align === "right" && "text-right tabular-nums", column.className)}
                  >
                    {column.cell(line)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

/* ── Dialogs ────────────────────────────────────────────────────────────────────────────────── */

export interface Decision {
  /** "Reject MC-20261223-AB12C?" */
  title: string;
  /** What happens when it is confirmed, in a sentence or two. */
  text: string;
  reasonLabel: string;
  /** Said when the reason is missing; leave out when it may be left empty. */
  reasonMissing?: string;
  confirmLabel: string;
  busyLabel: string;
  destructive?: boolean;
}

/**
 * Asks before something that cannot be taken back, with room to say why. It stays open, with what
 * was typed, when the save fails.
 */
export function DecisionDialog({
  decision,
  onClose,
  onConfirm,
}: {
  decision: Decision;
  onClose: () => void;
  /** Resolves to what went wrong in words, or to nothing when it is done. */
  onConfirm: (reason: string) => Promise<string | void>;
}) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [wasTried, setWasTried] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const isMissing = Boolean(decision.reasonMissing) && !reason.trim();

  const confirm = async () => {
    if (isBusy) return;
    if (isMissing) {
      setWasTried(true);
      document.getElementById(id)?.focus();
      return;
    }
    setIsBusy(true);
    setFailure("");
    const problem = await onConfirm(reason.trim());
    if (problem) {
      setFailure(problem);
      setIsBusy(false);
    } else {
      onClose();
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !isBusy && onClose()}>
      <DialogContent
        windowControls={false}
        className={PM_DIALOG.content}
        onInteractOutside={(event) => {
          if (isBusy || reason.trim()) event.preventDefault();
        }}
      >
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="break-words pr-8 leading-snug">{decision.title}</DialogTitle>
          <DialogDescription>{decision.text}</DialogDescription>
        </DialogHeader>
        <div className={PM_DIALOG.body}>
          <div className="space-y-1.5">
            <Label htmlFor={id}>
              {decision.reasonLabel}
              {decision.reasonMissing ? (
                <span className="text-rose-600" aria-hidden="true">
                  {" "}
                  *
                </span>
              ) : null}
            </Label>
            <Textarea
              id={id}
              rows={3}
              value={reason}
              disabled={isBusy}
              onChange={(event) => setReason(event.target.value)}
              aria-required={decision.reasonMissing ? true : undefined}
              aria-invalid={wasTried && isMissing ? true : undefined}
              aria-describedby={wasTried && isMissing ? `${id}-problem` : undefined}
              className={cn("text-base sm:text-sm", wasTried && isMissing && INVALID_CONTROL)}
            />
            {wasTried && isMissing ? (
              <p id={`${id}-problem`} className="text-xs font-medium text-rose-700">
                {decision.reasonMissing}
              </p>
            ) : null}
          </div>
          {failure ? (
            <p role="alert" className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{failure}</span>
            </p>
          ) : null}
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" disabled={isBusy} onClick={onClose}>
            Go back
          </Button>
          <Button
            type="button"
            variant={decision.destructive ? "destructive" : "default"}
            disabled={isBusy}
            onClick={() => void confirm()}
          >
            {isBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {isBusy ? decision.busyLabel : decision.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Who did what to one document, and when. */
export function ActivityDialog({
  recordId,
  number,
  vendorName,
  onClose,
}: {
  recordId: string;
  number: string;
  vendorName: string;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={PM_DIALOG.content}>
        <DialogHeader className={PM_DIALOG.header}>
          <DialogTitle className="break-words pr-8 leading-snug sm:pr-20">Activity on {number}</DialogTitle>
        </DialogHeader>
        <div className={cn(PM_DIALOG.body, "sm:max-h-[60dvh] sm:overflow-y-auto")}>
          {/* A document raised before its id was logged is found by the reference it was given then. */}
          <RecordHistory recordId={recordId} recordRef={`${number} · ${vendorName}`} />
        </div>
        <DialogFooter className={PM_DIALOG.footer}>
          <Button type="button" variant="outline" className="only:col-span-2" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
