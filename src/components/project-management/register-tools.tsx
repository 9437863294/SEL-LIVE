"use client";

/**
 * What the Project Management registers this folder owns share (Projects, Manage Projects, Clients):
 * a filter that offers only what the list holds, the state behind the shared "Sort by" control, the
 * cells of a row with its Edit and Delete, and the question before a record is deleted.
 */

import { useState, type ReactNode } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import type { ListSortControlState } from "@/components/shared/list-sort-control";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { SortField, SortSetting } from "@/lib/list-sort";
import { ANY, BLANK, isWorthOffering, type FilterChoices } from "@/lib/project-management-projects-register";
import { cn } from "@/lib/utils";

/* ── The filter row ────────────────────────────────────────────────────────────────────────── */

/** One drop-down of a register's filter row; not drawn when it could not narrow the list. */
export function RegisterFilter({
  label,
  all,
  blank,
  value,
  onChange,
  choices,
}: {
  /** What is being filtered, for a screen reader: "Client". */
  label: string;
  /** "All clients". */
  all: string;
  /** "No client" — the rows that have none. */
  blank: string;
  value: string;
  onChange: (value: string) => void;
  choices: FilterChoices;
}) {
  // A filter that is set stays, or it could not be taken off again.
  if (value === ANY && !isWorthOffering(choices)) return null;
  const isGone = value !== ANY && value !== BLANK && !choices.values.includes(value);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} className="text-left sm:w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{all}</SelectItem>
        {choices.hasBlank || value === BLANK ? <SelectItem value={BLANK}>{blank}</SelectItem> : null}
        {(isGone ? [value, ...choices.values] : choices.values).map((choice) => (
          <SelectItem key={choice} value={choice}>
            {choice}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The state `ListSortControl` drives: the column, the direction, and the way back to the start. */
export function useRegisterSort(fields: SortField[], initial: SortSetting): ListSortControlState {
  const [sort, setSort] = useState<SortSetting>(initial);
  return {
    sort,
    fields,
    setField: (field) => setSort((current) => ({ ...current, field })),
    toggleDirection: () =>
      setSort((current) => ({ ...current, direction: current.direction === "asc" ? "desc" : "asc" })),
    reset: () => setSort(initial),
    atConfiguredDefault: sort.field === initial.field && sort.direction === initial.direction,
  };
}

/* ── The cells of a row ────────────────────────────────────────────────────────────────────── */

/** A button in a row: small on a desktop, so the row stays as low as its text; full size on a phone. */
export const ROW_BUTTON = "sm:h-7 sm:px-2.5 sm:text-xs";

/** The actions column stays in sight while a wide table is scrolled sideways. */
export const PINNED_COLUMN =
  "sm:sticky sm:right-0 [td&]:z-[1] [td&]:bg-card [td&]:shadow-[inset_1px_0_0_hsl(var(--border))] [th&]:z-20";

export const CELL_DASH = <span className="text-muted-foreground">—</span>;

/** A value on one line, whole on hover. */
export const cellText = (value: string, width = "max-w-[14rem]"): ReactNode =>
  value ? (
    <span className={cn("block truncate", width)} title={value}>
      {value}
    </span>
  ) : (
    CELL_DASH
  );

/** Edit and Delete of one record, each only when the person may. */
export function RowActions({ name, onEdit, onDelete }: { name: string; onEdit?: () => void; onDelete?: () => void }) {
  return (
    <span className="flex justify-end gap-1.5 max-sm:w-full max-sm:justify-start">
      {onEdit ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={ROW_BUTTON}
          onClick={onEdit}
          aria-label={`Edit ${name}`}
        >
          <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          Edit
        </Button>
      ) : null}
      {onDelete ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn(ROW_BUTTON, "text-rose-700 hover:bg-rose-50 hover:text-rose-800")}
          onClick={onDelete}
          aria-label={`Delete ${name}`}
        >
          <Trash2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          Delete
        </Button>
      ) : null}
    </span>
  );
}

/* ── Deleting ──────────────────────────────────────────────────────────────────────────────── */

/** Asks before a record is deleted, and says in the same place why it could not be. */
export function DeleteRecordDialog<T>({
  record,
  title,
  describe,
  confirmLabel,
  onClose,
  onDelete,
}: {
  /** The record somebody asked to delete; null while nobody has. */
  record: T | null;
  title: string;
  describe: (record: T) => ReactNode;
  confirmLabel: string;
  onClose: () => void;
  /** Resolves to why it was not deleted, or null once it is. */
  onDelete: (record: T) => Promise<string | null>;
}) {
  // The last one asked about stays in the dialog while it fades out, so its text does not empty.
  const [shown, setShown] = useState<T | null>(null);
  const [refusal, setRefusal] = useState("");
  const [wasOpen, setWasOpen] = useState(false);
  const isOpen = record !== null;
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setShown(record);
      setRefusal("");
    }
  }

  return (
    <ConfirmDialog
      open={isOpen}
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={title}
      description={shown === null ? null : describe(shown)}
      confirmLabel={confirmLabel}
      cancelLabel="Keep it"
      destructive
      onConfirm={async () => {
        if (record === null) return;
        setRefusal("");
        const reason = await onDelete(record);
        if (reason) {
          setRefusal(reason);
          // Keeps the dialog open, with the reason in it.
          throw new Error(reason);
        }
      }}
    >
      {refusal ? <PmLoadError message={refusal} /> : null}
    </ConfirmDialog>
  );
}
