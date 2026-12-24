"use client";

/**
 * Editing one BOQ line. Every changed field shows what is stored beside what was typed, closing asks
 * before throwing typing away, and a save that fails leaves the form as it was.
 */

import { useId, useState } from "react";
import { AlertCircle, Loader2, Save } from "lucide-react";
import { BoqDialogFailure } from "@/components/project-management/boq/boq-dialog-failure";
import { BoqRefusal } from "@/components/project-management/boq/boq-project";
import { BoqEditConflictError } from "@/components/project-management/boq/use-boq-register";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { YES_NO_OPTIONS } from "@/lib/project-management-boq-columns";
import {
  BOQ_EDIT_GROUPS,
  boqAmountMismatch,
  boqChangedFields,
  boqDraftBudget,
  boqEditDraft,
  boqRebaseDraft,
  boqSerialClash,
  boqSlNo,
  formatBoqNumber,
  validateBoqDraft,
  type BoqEditDraft,
  type BoqEditField,
  type BoqRegisterItem,
  type BoqRegisterRow,
} from "@/lib/project-management-boq-register";
import { cn } from "@/lib/utils";

const FIELD_KEYS = BOQ_EDIT_GROUPS.flatMap((group) => group.fields.map((field) => field.key));
const NOTHING_LEFT: ReadonlySet<string> = new Set();

const FIELD_HELP: Readonly<Record<string, string>> = {
  MDL: "Whether the line is on the Master Drawing List. Its drawing status is followed once it is.",
  "F&I Price": "Budget Price × F&I %. Worked out here and saved with the line.",
  "Total Budget Price": "Budget Price × QTY. Worked out here and saved with the line.",
  "Project Name": "Written by the import. It cannot be changed here.",
};

function EditField({
  field,
  id,
  label,
  value,
  stored,
  isChanged,
  problem,
  disabled,
  onChange,
  onLeave,
}: {
  field: BoqEditField;
  id: string;
  label: string;
  value: string;
  /** What the line holds now, shown while the box says something else. */
  stored: string;
  isChanged: boolean;
  problem?: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onLeave: () => void;
}) {
  const isReadOnly = field.kind === "calculated" || field.kind === "fixed";
  const noteId = `${id}-note`;
  const shared = {
    id,
    disabled,
    "aria-invalid": problem ? true : undefined,
    "aria-describedby": problem || isChanged ? noteId : undefined,
  };
  const outline = problem ? "border-rose-400" : isChanged ? "border-violet-400" : undefined;
  const help = FIELD_HELP[field.key];

  return (
    <div className={cn("min-w-0 space-y-1", field.kind === "longText" && "sm:col-span-2 lg:col-span-3")}>
      <div className="flex min-h-5 min-w-0 items-center gap-1.5">
        <Label htmlFor={id} className="min-w-0 truncate text-xs leading-5" title={label}>
          {label}
        </Label>
        {help ? <BoqTip label={`About ${label}`}>{help}</BoqTip> : null}
      </div>
      {isReadOnly ? (
        <Input id={id} value={value} readOnly title={value} className="bg-muted/50 text-muted-foreground" />
      ) : field.kind === "yesno" ? (
        <Select value={value} onValueChange={onChange} disabled={disabled}>
          <SelectTrigger id={id} className={cn("text-left", outline)} aria-describedby={shared["aria-describedby"]}>
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            {YES_NO_OPTIONS.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : field.kind === "longText" ? (
        <Textarea
          {...shared}
          rows={3}
          value={value}
          className={outline}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onLeave}
        />
      ) : (
        <Input
          {...shared}
          type={field.kind === "date" ? "date" : "text"}
          inputMode={field.kind === "number" || field.kind === "percentage" ? "decimal" : undefined}
          autoComplete="off"
          value={value}
          className={outline}
          onChange={(event) => onChange(event.target.value)}
          onBlur={onLeave}
        />
      )}
      {problem ? (
        <p id={noteId} className="flex items-start gap-1 text-xs text-rose-700">
          <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
          {problem}
        </p>
      ) : isChanged ? (
        <p id={noteId} className="line-clamp-2 break-words text-xs text-violet-700" title={stored || undefined}>
          {stored ? `Was ${stored}` : "Was empty"}
        </p>
      ) : null}
    </div>
  );
}

function EditWindow({
  row,
  rows,
  labels,
  onSave,
  onClose,
}: {
  row: BoqRegisterRow;
  rows: readonly BoqRegisterRow[];
  labels: Readonly<Record<string, string>>;
  onSave: (opened: BoqRegisterItem, draft: BoqEditDraft) => Promise<void>;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const prefix = useId();
  // The copy the typing is compared with. If somebody else saves first, theirs takes its place.
  const [opened, setOpened] = useState<BoqRegisterItem>(row.item);
  const [draft, setDraft] = useState<BoqEditDraft>(() => boqEditDraft(row.item));
  /** The boxes left since the window opened: a half-typed number is not called wrong. */
  const [left, setLeft] = useState<ReadonlySet<string>>(NOTHING_LEFT);
  const [failure, setFailure] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [isClosing, setIsClosing] = useState(false);

  const labelOf = (key: string) => labels[key] ?? key;
  const idOf = (key: string) => `${prefix}-${key.replace(/\W+/g, "-")}`;

  const stored = boqEditDraft(opened);
  const changed = boqChangedFields(opened, draft);
  const problems = validateBoqDraft(opened, draft);
  const budget = boqDraftBudget(opened, draft);
  const amount = boqAmountMismatch(opened, draft);
  const clash = boqSerialClash(rows, opened, draft);
  useUnsavedGuard(changed.length > 0 && !isSaving);

  const type = (key: string, value: string) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setFailure("");
  };

  const close = () => {
    if (isSaving) return;
    if (changed.length) setIsClosing(true);
    else onClose();
  };

  const save = async () => {
    if (isSaving) return;
    const wrong = FIELD_KEYS.find((key) => problems[key]);
    if (wrong) {
      setLeft(new Set(FIELD_KEYS));
      document.getElementById(idOf(wrong))?.focus();
      return;
    }
    setIsSaving(true);
    setFailure("");
    try {
      await onSave(opened, draft);
      toast({ title: "Line saved", description: `Changed: ${changed.map(labelOf).join(", ")}.` });
      onClose();
    } catch (error) {
      if (error instanceof BoqEditConflictError) {
        setDraft(boqRebaseDraft(opened, error.stored, draft));
        setOpened(error.stored);
        setFailure(
          `Not saved: somebody else has changed ${error.fields.map(labelOf).join(", ")} since you opened this line. What they saved is shown under yours. Save again to keep yours.`,
        );
      } else {
        if (!(error instanceof BoqRefusal)) console.error("Failed to save the BOQ line:", error);
        setFailure(
          error instanceof BoqRefusal
            ? error.message
            : "Not saved. Check your connection and save again; what you typed is still here.",
        );
      }
      setIsSaving(false);
    }
  };

  const valueOf = (field: BoqEditField): string => {
    if (field.key === "F&I Price") return formatBoqNumber(budget.fiPrice);
    if (field.key === "Total Budget Price") return formatBoqNumber(budget.totalBudgetPrice);
    if (field.kind === "fixed") return String(opened[field.key] ?? "");
    const typed = draft[field.key] ?? "";
    if (field.kind !== "yesno") return typed;
    // Imports spell it any way they like; the list has one spelling.
    return YES_NO_OPTIONS.find((option) => option.toLowerCase() === typed.trim().toLowerCase()) ?? "";
  };

  const serial = String(opened["ERP SL NO"] ?? "").trim() || boqSlNo(opened);
  const description = String(opened.Description ?? "").trim();

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        {/* Not minimisable: editing another line meanwhile would replace this one's typing. */}
        <DialogContent className={PM_DIALOG.contentTall} minimisable={false}>
          <DialogHeader className={PM_DIALOG.header}>
            <DialogTitle>Edit BOQ line {serial}</DialogTitle>
            <DialogDescription className="line-clamp-2 break-words" title={description || undefined}>
              {description || "This line has no description."}
            </DialogDescription>
          </DialogHeader>

          <div className={cn(PM_DIALOG.bodyScroll, "sm:pb-1")}>
            {BOQ_EDIT_GROUPS.map((group) => (
              <fieldset key={group.title} className="min-w-0 rounded-xl border border-border/60 p-3 sm:p-4">
                <legend className="px-1 text-[13px] font-semibold">{group.title}</legend>
                <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                  {group.fields.map((field) => (
                    <EditField
                      key={field.key}
                      field={field}
                      id={idOf(field.key)}
                      label={labelOf(field.key)}
                      value={valueOf(field)}
                      stored={stored[field.key] ?? ""}
                      isChanged={changed.includes(field.key)}
                      problem={left.has(field.key) ? problems[field.key] : undefined}
                      disabled={isSaving}
                      onChange={(value) => type(field.key, value)}
                      onLeave={() => setLeft((current) => new Set(current).add(field.key))}
                    />
                  ))}
                </div>
                {group.title === "Line" && clash ? (
                  <p className="mt-3 break-words rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    Another line of the same scopes already has this {labelOf("ERP SL NO")}:{" "}
                    {String(clash.item.Description ?? "").trim() || "no description"}. An import tells lines apart by it.
                  </p>
                ) : null}
                {group.title === "Quantity and rate" && amount !== null ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    <span className="min-w-0 flex-1 basis-[12rem]">
                      {labelOf("QTY")} × {labelOf("Unit Rate")} comes to {formatBoqNumber(amount)}, not the{" "}
                      {labelOf("Total Amount")} above.
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="bg-card"
                      disabled={isSaving}
                      onClick={() => type("Total Amount", String(amount))}
                    >
                      Use {formatBoqNumber(amount)}
                    </Button>
                  </div>
                ) : null}
              </fieldset>
            ))}
          </div>

          {failure ? <BoqDialogFailure>{failure}</BoqDialogFailure> : null}

          <DialogFooter className={cn(PM_DIALOG.footer, "sm:items-center")}>
            <span role="status" className="text-xs text-muted-foreground max-sm:col-span-2 sm:mr-auto">
              {changed.length
                ? `${changed.length} ${changed.length === 1 ? "field" : "fields"} changed, not saved yet`
                : "Nothing changed yet"}
            </span>
            <Button type="button" variant="outline" disabled={isSaving} onClick={close}>
              Cancel
            </Button>
            <Button type="button" disabled={isSaving || !changed.length} onClick={() => void save()}>
              {isSaving ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {isSaving ? "Saving" : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={isClosing}
        onOpenChange={setIsClosing}
        title="Close without saving?"
        description={`What you changed in ${changed.map(labelOf).join(", ")} will be lost.`}
        confirmLabel="Close without saving"
        cancelLabel="Keep editing"
        destructive
        onConfirm={onClose}
      />
    </>
  );
}

export function BoqLineEditDialog({
  row,
  ...props
}: Omit<Parameters<typeof EditWindow>[0], "row"> & {
  /** The line to edit; null while the window is closed. */
  row: BoqRegisterRow | null;
}) {
  return row ? <EditWindow key={row.id} row={row} {...props} /> : null;
}
