"use client";

/**
 * Adding a part to a BOQ line, or changing one: what it is, how much of it, and its share of what it
 * is part of, with what that comes to in money shown while it is typed.
 */

import { useEffect, useId, useState, type ReactNode } from "react";
import { AlertCircle, AlertTriangle, Loader2 } from "lucide-react";
import { BoqDialogFailure } from "@/components/project-management/boq/boq-dialog-failure";
import { BoqRefusal } from "@/components/project-management/boq/boq-project";
import type { BoqBreakdownState } from "@/components/project-management/boq/use-boq-breakdown";
import { DprStat, DprStatStrip } from "@/components/project-management/dpr/reports-parts";
import { BoqTip } from "@/components/project-management/boq/boq-tip";
import { PM_DIALOG } from "@/components/project-management/pm-shell";
import { useUnsavedGuard } from "@/components/project-management/use-unsaved-guard";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { formatINR } from "@/lib/bill-tracking/money";
import {
  SUB_ITEM_FIELDS,
  breakdownUnits,
  checkSubItemText,
  newSubItemText,
  storedSubItemText,
  subItemEffect,
  type SubItemField,
  type SubItemText,
} from "@/lib/project-management-boq-breakdown-register";
import { formatBoqNumber } from "@/lib/project-management-boq-register";
import type { BoqBreakdownNode, BoqSubItem } from "@/lib/project-management-boq-subitems";
import { cn } from "@/lib/utils";

/** A new part of `parent`, or a change to `item`. */
export type SubItemTarget = { parent: BoqBreakdownNode; item: BoqSubItem | null };

const LABELS: Record<SubItemField, string> = {
  slNo: "SL No",
  unit: "Unit",
  description: "Description",
  qty: "Quantity",
  weightPct: "Share (%)",
  remarks: "Remarks",
};
const REQUIRED: ReadonlySet<SubItemField> = new Set(["slNo", "unit", "description", "qty"]);
const WIDE: ReadonlySet<SubItemField> = new Set(["description", "remarks"]);

export function BoqSubItemDialog({
  target,
  state,
  onClose,
}: {
  target: SubItemTarget;
  state: BoqBreakdownState;
  onClose: () => void;
}) {
  const { breakdown, lines, subItems, addSubItem, changeSubItem } = state;
  const recordedIds = state.recordedIds ?? new Set<string>();
  const { parent, item } = target;
  const { toast } = useToast();
  const prefix = useId();
  const [opened, setOpened] = useState<SubItemText>(() =>
    item ? storedSubItemText(item) : newSubItemText(parent, breakdown.childrenOf(parent.id)),
  );
  const [text, setText] = useState<SubItemText>(opened);
  /** Set by the first try to save: a form nobody has filled in yet is not scolded. */
  const [isChecked, setIsChecked] = useState(false);
  const [failure, setFailure] = useState("");
  const [saving, setSaving] = useState<"close" | "another" | null>(null);
  const [isClosing, setIsClosing] = useState(false);
  /** How many were added without closing. Each leaves the form ready for the next one's description. */
  const [added, setAdded] = useState(0);
  useEffect(() => {
    if (added) document.getElementById(`${prefix}-description`)?.focus();
  }, [added, prefix]);

  const parentName = parent.slNo || "the line";
  const isUnitFixed = item !== null && recordedIds.has(item.id);
  const { draft, problems, warnings } = checkSubItemText({
    text,
    place: {
      boqItemId: parent.boqItemId,
      parentId: parent.id,
      order: item?.order ?? breakdown.childrenOf(parent.id).length,
    },
    editingId: item?.id,
    breakdown,
    recordedIds,
  });
  const line = lines.find((entry) => entry.id === parent.boqItemId);
  const effect =
    line && !problems.weightPct ? subItemEffect({ draft, editingId: item?.id, line, subItems }) : null;

  const notes =
    effect?.share === 0
      ? [`The other parts already take all of ${parentName}, so this one would have no share and no value.`]
      : warnings;

  const changed = SUB_ITEM_FIELDS.filter((field) => text[field] !== opened[field]);
  const isDirty = changed.length > 0;
  useUnsavedGuard(isDirty && !saving);

  const idOf = (field: SubItemField) => `${prefix}-${field}`;
  const type = (field: SubItemField, value: string) => {
    setText((current) => ({ ...current, [field]: value }));
    setFailure("");
  };
  const close = () => {
    if (saving) return;
    if (isDirty) setIsClosing(true);
    else onClose();
  };

  const save = async (then: "close" | "another") => {
    if (saving) return;
    setIsChecked(true);
    setFailure("");
    const wrong = SUB_ITEM_FIELDS.find((field) => problems[field]);
    if (wrong) {
      document.getElementById(idOf(wrong))?.focus();
      return;
    }
    if (problems.form) return;
    setSaving(then);
    try {
      if (item) await changeSubItem(item.id, Object.fromEntries(changed.map((field) => [field, draft[field]])));
      else await addSubItem(draft);
      toast({ title: item ? `Sub-item ${draft.slNo} saved` : `Sub-item ${draft.slNo} added to ${parentName}` });
      if (then === "close") {
        onClose();
        return;
      }
      const next = newSubItemText(parent, [...breakdown.childrenOf(parent.id), { slNo: draft.slNo }]);
      setOpened(next);
      setText(next);
      setIsChecked(false);
      setSaving(null);
      setAdded((count) => count + 1);
    } catch (error) {
      if (!(error instanceof BoqRefusal)) console.error("Failed to save the sub-item:", error);
      setFailure(
        error instanceof BoqRefusal
          ? `Not saved. ${error.message}`
          : "Not saved. Check your connection and save again; what you typed is still here.",
      );
      setSaving(null);
    }
  };

  const help: Partial<Record<SubItemField, ReactNode>> = {
    unit: isUnitFixed ? "Work is recorded against this sub-item in this unit, so it cannot change." : undefined,
    weightPct: `How much of ${parentName} this part is, for its value and its progress. Left blank, the parts without a share split what the others leave: by quantity when they are all in ${parent.unit || "its unit"}, evenly when they are not.`,
  };

  const field = (key: SubItemField) => {
    const problem = isChecked ? problems[key] : undefined;
    const id = idOf(key);
    const shared = {
      id,
      value: text[key],
      disabled: saving !== null || (key === "unit" && isUnitFixed),
      className: problem ? "border-rose-400" : undefined,
      "aria-invalid": problem ? true : undefined,
      "aria-describedby": problem ? `${id}-problem` : undefined,
    };
    return (
      <div key={key} className={cn("min-w-0 space-y-1.5", WIDE.has(key) && "sm:col-span-2")}>
        <div className="flex min-h-5 items-center gap-1.5">
          <Label htmlFor={id}>
            {LABELS[key]}
            {REQUIRED.has(key) ? (
              <>
                <span className="ml-0.5 text-destructive" aria-hidden="true">
                  *
                </span>
                <span className="sr-only"> required</span>
              </>
            ) : null}
          </Label>
          {help[key] ? <BoqTip label={`About ${LABELS[key].toLowerCase()}`}>{help[key]}</BoqTip> : null}
        </div>
        {key === "remarks" ? (
          <Textarea {...shared} rows={2} onChange={(event) => type(key, event.target.value)} />
        ) : (
          <Input
            {...shared}
            autoComplete="off"
            inputMode={key === "qty" || key === "weightPct" ? "decimal" : undefined}
            list={key === "unit" ? `${prefix}-units` : undefined}
            placeholder={key === "weightPct" ? "Blank splits what is left" : undefined}
            onChange={(event) => type(key, event.target.value)}
          />
        )}
        {problem ? (
          <p id={`${id}-problem`} className="flex items-start gap-1 text-xs text-rose-700">
            <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
            {problem}
          </p>
        ) : null}
      </div>
    );
  };

  const refusal = failure || (isChecked ? problems.form : "") || "";
  const description = item ? item.description : `A part of ${parentName}: ${parent.description || "no description"}`;

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent className={cn(PM_DIALOG.contentTall, "sm:max-w-2xl")} minimisable={false}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle>{item ? `Edit sub-item ${item.slNo}` : "Add a sub-item"}</DialogTitle>
            <DialogDescription className="line-clamp-2 break-words" title={description}>
              {description}
            </DialogDescription>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "sm:space-y-4 sm:pb-1")}>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">{SUB_ITEM_FIELDS.map(field)}</div>
            <datalist id={`${prefix}-units`}>
              {breakdownUnits(lines, subItems).map((unit) => (
                <option key={unit} value={unit} />
              ))}
            </datalist>

            {effect ? (
              <DprStatStrip label="What this sub-item takes" columns={3}>
                <DprStat
                  label={`Share of ${parentName}`}
                  value={`${formatBoqNumber(Math.round(effect.share * 1000) / 10)}%`}
                  detail={text.weightPct.trim() ? "as typed" : "split from what is left"}
                  accent="#7c3aed"
                />
                <DprStat label="Contract value" value={formatINR(effect.contract)} detail="its part of the BOQ line" accent="#0284c7" />
                <DprStat label="Budget value" value={formatINR(effect.budget)} detail="its part of the BOQ line" accent="#64748b" />
              </DprStatStrip>
            ) : null}
            {notes.map((note) => (
              <p
                key={note}
                className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0">{note}</span>
              </p>
            ))}
          </div>

          {refusal ? <BoqDialogFailure>{refusal}</BoqDialogFailure> : null}

          <DialogFooter className={PM_DIALOG.footer}>
            <Button type="button" variant="outline" disabled={saving !== null} onClick={close}>
              Cancel
            </Button>
            {item ? null : (
              <Button type="button" variant="outline" disabled={saving !== null} onClick={() => void save("another")}>
                {saving === "another" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                Add and continue
              </Button>
            )}
            <Button
              type="button"
              className={item ? undefined : "max-sm:col-span-2"}
              disabled={saving !== null || (item !== null && !isDirty)}
              onClick={() => void save("close")}
            >
              {saving === "close" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {item ? "Save changes" : "Add sub-item"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={isClosing}
        onOpenChange={setIsClosing}
        title="Close without saving?"
        description="What you typed will be lost."
        confirmLabel="Close without saving"
        cancelLabel="Keep editing"
        destructive
        onConfirm={onClose}
      />
    </>
  );
}
