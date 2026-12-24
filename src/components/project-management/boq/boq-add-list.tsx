"use client";

/**
 * The BOQ items typed so far and not saved yet: what each will be stored as, with changing one,
 * removing one, and saving them all.
 */

import { useId, useState } from "react";
import { ListPlus, Loader2, Pencil, Save, Trash2 } from "lucide-react";
import { BoqAddFields, useBoqAddForm } from "@/components/project-management/boq/boq-add-fields";
import { FIGURE_COLUMN, NAME_COLUMN } from "@/components/project-management/boq/boq-table-classes";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PM_DIALOG, PmDataList, PmEmptyState, PmSectionHead, type PmListColumn } from "@/components/project-management/pm-shell";
import { PINNED_COLUMN } from "@/components/project-management/register-tools";
import { usePaging } from "@/components/project-management/use-paging";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Pager } from "@/components/shared/pager";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatINR } from "@/lib/bill-tracking/money";
import {
  boqAddHeadings,
  boqAddTotals,
  boqSerialKey,
  type BoqAddKey,
  type BoqAddLine,
  type BoqAddSetting,
  type BoqHeldLines,
} from "@/lib/project-management-boq-add";
import { formatBoqNumber } from "@/lib/project-management-boq-register";
import { cn } from "@/lib/utils";

type Rules = { setting: (key: BoqAddKey) => BoqAddSetting; held: BoqHeldLines };

function ChangeItemDialog({
  line,
  others,
  setting,
  held,
  onChange,
  onClose,
}: Rules & {
  line: BoqAddLine;
  others: readonly BoqAddLine[];
  onChange: (line: BoqAddLine) => void;
  onClose: () => void;
}) {
  const formId = useId();
  const form = useBoqAddForm({ start: line.text, setting, held, others });
  const [isClosing, setIsClosing] = useState(false);
  const close = () => (form.isChanged ? setIsClosing(true) : onClose());
  const description = String(line.data.Description);

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent className={PM_DIALOG.contentTall} minimisable={false}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle>Change item {line.data["BOQ SL No"]}</DialogTitle>
            <DialogDescription className="line-clamp-2 break-words" title={description}>
              {description}
            </DialogDescription>
          </DialogHeader>
          <form
            id={formId}
            noValidate
            className={cn(PM_DIALOG.bodyScroll, "sm:pb-1")}
            onSubmit={(event) => {
              event.preventDefault();
              const data = form.take();
              if (data) onChange({ ...line, text: form.text, data });
            }}
          >
            <BoqAddFields form={form} />
          </form>
          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" form={formId} disabled={!form.isChanged}>
              Update item
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={isClosing}
        onOpenChange={setIsClosing}
        title="Close without updating?"
        description="The item stays on the list as it was, and what you changed here is lost."
        confirmLabel="Close without updating"
        cancelLabel="Keep editing"
        destructive
        onConfirm={onClose}
      />
    </>
  );
}

export function BoqAddList({
  lines,
  setting,
  held,
  isSaving,
  failure,
  onChange,
  onRemove,
  onSave,
}: Rules & {
  lines: readonly BoqAddLine[];
  isSaving: boolean;
  /** Why the last save left items here. */
  failure: string;
  onChange: (line: BoqAddLine) => void;
  onRemove: (id: string) => void;
  onSave: () => void;
}) {
  const [changingId, setChangingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const paging = usePaging(lines);
  const changing = lines.find((line) => line.id === changingId);
  const removing = lines.find((line) => line.id === removingId);

  /** Somebody else has put this serial in the BOQ since it was typed here. */
  const isTaken = (line: BoqAddLine) => held.serials.has(boqSerialKey(line.data));
  const free = lines.filter((line) => !isTaken(line)).length;
  const totals = boqAddTotals(lines);
  const headings = boqAddHeadings(setting);

  type Column = PmListColumn<BoqAddLine>;
  const words = (key: BoqAddKey, name: string): Column => ({
    header: headings[key],
    className: "max-w-32 2xl:max-w-40",
    cell: (line) => {
      const value = String(line.data[name] ?? "");
      return value ? (
        <span className="line-clamp-2 break-words" title={value}>
          {value}
        </span>
      ) : (
        "—"
      );
    },
  });
  const money = (header: string, name: string): Column => ({
    header,
    align: "right",
    className: FIGURE_COLUMN,
    cell: (line) => formatINR(Number(line.data[name])),
  });
  const only = (key: BoqAddKey, column: Column): Column[] => (setting(key).visible ? [column] : []);

  const columns: Column[] = [
    {
      header: headings.boqSlNo,
      mobile: "title",
      className: "whitespace-nowrap",
      cell: (line) => line.data["BOQ SL No"],
    },
    {
      // Takes what the other columns leave.
      header: headings.description,
      mobile: "title",
      className: NAME_COLUMN,
      cell: (line) => (
        <span className="line-clamp-2 break-words" title={String(line.data.Description)}>
          {line.data.Description}
        </span>
      ),
    },
    ...(free < lines.length
      ? [
          {
            header: "Check",
            mobile: "aside" as const,
            className: "whitespace-nowrap",
            cell: (line: BoqAddLine) => (isTaken(line) ? <StatusBadge tone="danger">Already in the BOQ</StatusBadge> : null),
          },
        ]
      : []),
    ...only("scope1", words("scope1", "Scope 1")),
    ...only("scope2", words("scope2", "Scope 2")),
    { ...words("unit", "Unit"), className: "whitespace-nowrap" },
    {
      header: headings.qty,
      align: "right",
      className: FIGURE_COLUMN,
      cell: (line) => formatBoqNumber(Number(line.data.QTY)),
    },
    ...only("unitRate", money(headings.unitRate, "Unit Rate")),
    money(headings.totalAmount, "Total Amount"),
    ...only("budgetPrice", money(headings.budgetPrice, "Budget Price")),
    ...only("budgetPrice", money("Total Budget Price", "Total Budget Price")),
    ...only("mdl", words("mdl", "MDL")),
    {
      header: "Actions",
      align: "right",
      mobile: "footer",
      className: cn("whitespace-nowrap", PINNED_COLUMN),
      cell: (line) => (
        <span className="contents sm:inline-flex sm:gap-0.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="sm:w-9 sm:px-0"
            title="Change"
            disabled={isSaving}
            aria-label={`Change item ${line.data["BOQ SL No"]}`}
            onClick={() => setChangingId(line.id)}
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            <span className="ml-2 sm:hidden">Change</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive sm:w-9 sm:px-0"
            title="Remove"
            disabled={isSaving}
            aria-label={`Remove item ${line.data["BOQ SL No"]} from the list`}
            onClick={() => setRemovingId(line.id)}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            <span className="ml-2 sm:hidden">Remove</span>
          </Button>
        </span>
      ),
    },
  ];

  return (
    <section className="min-w-0">
      <PmSectionHead
        title="Items to save"
        info="Nothing here is in the BOQ yet. Saving adds every item on the list at once."
        stats={
          lines.length
            ? [
                { label: lines.length === 1 ? "item" : "items", value: lines.length.toLocaleString("en-IN") },
                ...(totals.quantity
                  ? [{ label: totals.quantity.unit, value: formatBoqNumber(totals.quantity.value) }]
                  : []),
                { label: headings.totalAmount, value: formatINR(totals.amount) },
                ...(setting("budgetPrice").visible
                  ? [{ label: "Total Budget Price", value: formatINR(totals.budget) }]
                  : []),
              ]
            : []
        }
        actions={
          lines.length ? (
            <Button type="button" disabled={isSaving || !free} onClick={onSave}>
              {isSaving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {isSaving ? "Saving" : `Save ${free.toLocaleString("en-IN")} ${free === 1 ? "item" : "items"}`}
            </Button>
          ) : null
        }
      />
      {failure ? <PmLoadError className="mb-3" message={failure} /> : null}
      <div className="space-y-3">
        <PmDataList
          rows={paging.rows}
          columns={columns}
          dense
          rowClassName={(line) => (isTaken(line) ? "bg-rose-50" : undefined)}
          empty={
            <PmEmptyState
              icon={ListPlus}
              title="No items on the list yet"
              description="Fill in an item above and add it to the list. You save the whole list at once."
            />
          }
        />
        {lines.length > 50 ? <Pager {...paging.pager} /> : null}
      </div>

      {changing ? (
        <ChangeItemDialog
          key={changing.id}
          line={changing}
          others={lines.filter((line) => line.id !== changing.id)}
          setting={setting}
          held={held}
          onChange={(line) => {
            onChange(line);
            setChangingId(null);
          }}
          onClose={() => setChangingId(null)}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(open) => {
          if (!open) setRemovingId(null);
        }}
        title={`Remove item ${removing?.data["BOQ SL No"] ?? ""} from the list?`}
        description="It has not been saved, so what was typed for it is lost."
        confirmLabel="Remove"
        destructive
        onConfirm={() => {
          if (removing) onRemove(removing.id);
        }}
      />
    </section>
  );
}
