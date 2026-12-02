"use client";

/**
 * The pieces the Tower Progress Settings pages share: a titled card (Daily Progress's report card),
 * a switch row whose explanation sits behind an (i) tip, up/down buttons for ordering a list, and
 * the custom-field editor used both for the project's tower fields and for each activity's
 * progress-form fields.
 *
 * Field ids come from `makeTowerConfigKey("f", …)` and never change, so a field can be renamed,
 * retyped, reordered or switched off without touching a value already recorded against it.
 */

import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import {
  makeTowerConfigKey,
  TOWER_CUSTOM_FIELD_TYPE_LABELS,
  TOWER_CUSTOM_FIELD_TYPES,
  type TowerCustomFieldDef,
  type TowerCustomFieldType,
} from "@/lib/project-management-tower-progress";
import { DprTag } from "@/components/project-management/dpr/settings-parts";
import { InfoTip } from "@/components/shared/info-tip";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/** A switch with its label, and its explanation behind an (i) tip. */
export function SettingsSwitchRow({
  id,
  label,
  tip,
  checked,
  onChange,
  disabled,
  className,
}: {
  id: string;
  label: string;
  tip?: ReactNode;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 items-center justify-between gap-3 rounded-xl border border-border/60 px-3 py-2.5", className)}>
      <div className="flex min-w-0 items-center gap-1.5">
        <Label htmlFor={id} className="text-sm font-semibold">
          {label}
        </Label>
        {tip ? <InfoTip label={`About “${label}”`}>{tip}</InfoTip> : null}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </div>
  );
}

/** Move-up / move-down buttons, thumb-sized on a phone. */
export function MoveButtons({
  label,
  index,
  count,
  onMove,
  disabled,
}: {
  /** What is being moved, for screen readers: "Survey". */
  label: string;
  index: number;
  count: number;
  onMove: (from: number, to: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-9 w-9 sm:h-8 sm:w-8"
        disabled={disabled || index === 0}
        onClick={() => onMove(index, index - 1)}
        aria-label={`Move ${label} up`}
        title="Move up"
      >
        <ArrowUp className="h-4 w-4" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-9 w-9 sm:h-8 sm:w-8"
        disabled={disabled || index === count - 1}
        onClick={() => onMove(index, index + 1)}
        aria-label={`Move ${label} down`}
        title="Move down"
      >
        <ArrowDown className="h-4 w-4" />
      </Button>
    </div>
  );
}

/** A copy of `items` with the entry at `from` moved to `to`. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length || from === to) return [...items];
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** A small pill beside a heading: "Off", "Per span", "3 fields". */
export function SettingsPill({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "warning" | "danger" | "success" | "violet";
  children: ReactNode;
}) {
  const tones = {
    neutral: "bg-muted text-muted-foreground",
    warning: "bg-amber-100 text-amber-800",
    danger: "bg-rose-100 text-rose-700",
    success: "bg-emerald-100 text-emerald-700",
    violet: "bg-violet-100 text-violet-700",
  } as const;
  return (
    <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold", tones[tone])}>
      {children}
    </span>
  );
}

/** A confirm before something is removed. */
export function ConfirmRemoveDialog({
  open,
  title,
  description,
  confirmLabel = "Remove",
  onConfirm,
  onOpenChange,
}: {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            onClick={onConfirm}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/* ── Custom field editor ────────────────────────────────────────────────────────────────────── */

/** The options of a drop-down field as tags, with an input that adds one (Enter adds). */
function OptionsEditor({
  id,
  options,
  onChange,
  disabled,
}: {
  id: string;
  options: string[];
  onChange: (options: string[]) => void;
  disabled?: boolean;
}) {
  const [text, setText] = useState("");
  const trimmed = text.trim().slice(0, 80);
  const duplicate = options.some((option) => option.toLowerCase() === trimmed.toLowerCase());
  const add = () => {
    if (!trimmed || duplicate || disabled) return;
    onChange([...options, trimmed]);
    setText("");
  };
  return (
    <div className="min-w-0 space-y-1.5 sm:col-span-2">
      <Label htmlFor={id} className="text-xs font-semibold">
        Choices
      </Label>
      {options.length ? (
        <div className="flex flex-wrap gap-1.5">
          {options.map((option) => (
            <DprTag
              key={option}
              tone="violet"
              removeLabel={`Remove ${option}`}
              onRemove={disabled ? undefined : () => onChange(options.filter((candidate) => candidate !== option))}
            >
              {option}
            </DprTag>
          ))}
        </div>
      ) : (
        <p className="text-xs text-destructive">Add at least one choice.</p>
      )}
      <div className="flex min-w-0 gap-2">
        <Input
          id={id}
          value={text}
          disabled={disabled}
          placeholder="Add a choice"
          maxLength={80}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
          className="h-9 min-w-0"
        />
        <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" disabled={disabled || !trimmed || duplicate} onClick={add}>
          <Plus className="h-4 w-4 sm:mr-1.5" />
          <span className="hidden sm:inline">Add</span>
        </Button>
      </div>
      {duplicate && trimmed ? <p className="text-xs text-muted-foreground">“{trimmed}” is already a choice.</p> : null}
    </div>
  );
}

/**
 * The list of a project's own fields: each with its name, type, choices or unit, and switches for
 * Required, On and Show in register; ordered with up/down; removed after a confirm. A field the
 * project has saved before (`savedIds`) warns when its type changes.
 */
export function CustomFieldListEditor({
  idPrefix,
  fields,
  onChange,
  disabled,
  savedIds,
  takenIds,
  registerLabel = "Show in register",
  registerTip,
  emptyText,
  errorIds,
}: {
  idPrefix: string;
  fields: TowerCustomFieldDef[];
  onChange: (fields: TowerCustomFieldDef[]) => void;
  disabled?: boolean;
  /** Ids stored in the saved settings — a type change on one of them is warned about. */
  savedIds: ReadonlySet<string>;
  /** Every field id already in use on the project, so a new one cannot collide. */
  takenIds: Iterable<string>;
  registerLabel?: string;
  registerTip?: ReactNode;
  emptyText: string;
  /** Fields a refused save names, outlined in red. */
  errorIds?: ReadonlySet<string>;
}) {
  const [newLabel, setNewLabel] = useState("");
  const [newType, setNewType] = useState<TowerCustomFieldType>("text");
  const [removing, setRemoving] = useState<TowerCustomFieldDef | null>(null);

  const patch = (id: string, next: Partial<TowerCustomFieldDef>) =>
    onChange(fields.map((field) => (field.id === id ? { ...field, ...next } : field)));

  const add = () => {
    const label = newLabel.trim().slice(0, 120);
    if (!label || disabled) return;
    const field: TowerCustomFieldDef = {
      id: makeTowerConfigKey("f", label, [...takenIds, ...fields.map((entry) => entry.id)]),
      label,
      type: newType,
      options: [],
      required: false,
      enabled: true,
      showInRegister: false,
    };
    onChange([...fields, field]);
    setNewLabel("");
    setNewType("text");
  };

  return (
    <div className="space-y-3">
      {fields.length === 0 ? <p className="text-sm italic text-muted-foreground">{emptyText}</p> : null}

      {fields.map((field, index) => {
        const base = `${idPrefix}-${field.id}`;
        const saved = savedIds.has(field.id);
        return (
          <div
            key={field.id}
            className={cn(
              "min-w-0 rounded-xl border border-border/60 bg-card p-3",
              !field.enabled && "bg-muted/30",
              errorIds?.has(field.id) && "border-destructive",
            )}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={`${base}-label`} className="text-xs font-semibold">
                  Field name
                </Label>
                <Input
                  id={`${base}-label`}
                  value={field.label}
                  disabled={disabled}
                  maxLength={120}
                  onChange={(event) => patch(field.id, { label: event.target.value })}
                  className="h-9"
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <Label htmlFor={`${base}-type`} className="text-xs font-semibold">
                    Type
                  </Label>
                  {saved ? (
                    <InfoTip label="About changing a field's type">
                      Values already recorded keep what was typed. A value that cannot be read as the
                      new type still shows, and is flagged the next time that record is edited.
                    </InfoTip>
                  ) : null}
                </div>
                <Select
                  value={field.type}
                  disabled={disabled}
                  onValueChange={(value) => patch(field.id, { type: value as TowerCustomFieldType })}
                >
                  <SelectTrigger id={`${base}-type`} className="h-9 text-left">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TOWER_CUSTOM_FIELD_TYPES.map((type) => (
                      <SelectItem key={type} value={type}>
                        {TOWER_CUSTOM_FIELD_TYPE_LABELS[type]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {field.type === "select" ? (
                <OptionsEditor
                  id={`${base}-options`}
                  options={field.options}
                  disabled={disabled}
                  onChange={(options) => patch(field.id, { options })}
                />
              ) : null}
              {field.type === "number" ? (
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor={`${base}-unit`} className="text-xs font-semibold">
                    Unit
                  </Label>
                  <Input
                    id={`${base}-unit`}
                    value={field.unit ?? ""}
                    disabled={disabled}
                    maxLength={16}
                    placeholder="m, cum, kg…"
                    onChange={(event) => {
                      const unit = event.target.value.slice(0, 16);
                      // `unit` is optional: an empty one is left out rather than stored blank.
                      const next: TowerCustomFieldDef = { ...field };
                      if (unit) next.unit = unit;
                      else delete next.unit;
                      onChange(fields.map((entry) => (entry.id === field.id ? next : entry)));
                    }}
                    className="h-9 sm:max-w-40"
                  />
                </div>
              ) : null}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="flex items-center gap-2 text-xs font-semibold">
                <Switch
                  checked={field.required && field.type !== "checkbox"}
                  disabled={disabled || field.type === "checkbox"}
                  onCheckedChange={(value) => patch(field.id, { required: value })}
                  aria-label={`${field.label || "Field"} required`}
                />
                Required
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold">
                <Switch
                  checked={field.enabled}
                  disabled={disabled}
                  onCheckedChange={(value) => patch(field.id, { enabled: value })}
                  aria-label={`${field.label || "Field"} on`}
                />
                On
              </label>
              <label className="flex items-center gap-2 text-xs font-semibold">
                <Switch
                  checked={field.showInRegister}
                  disabled={disabled}
                  onCheckedChange={(value) => patch(field.id, { showInRegister: value })}
                  aria-label={`${field.label || "Field"} ${registerLabel.toLowerCase()}`}
                />
                {registerLabel}
                {registerTip ? <InfoTip label={`About “${registerLabel}”`}>{registerTip}</InfoTip> : null}
              </label>
              <div className="ml-auto flex items-center gap-1">
                <MoveButtons
                  label={field.label || "field"}
                  index={index}
                  count={fields.length}
                  disabled={disabled}
                  onMove={(from, to) => onChange(moveItem(fields, from, to))}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 text-destructive sm:h-8 sm:w-8"
                  disabled={disabled}
                  onClick={() => setRemoving(field)}
                  aria-label={`Remove ${field.label || "field"}`}
                  title="Remove"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        );
      })}

      {!disabled ? (
        <div className="grid min-w-0 grid-cols-1 gap-2 rounded-xl border border-dashed border-border p-3 sm:grid-cols-[minmax(0,1fr)_11rem_auto]">
          <Input
            value={newLabel}
            placeholder="New field name"
            maxLength={120}
            aria-label="New field name"
            onChange={(event) => setNewLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                add();
              }
            }}
            className="h-9 min-w-0"
          />
          <Select value={newType} onValueChange={(value) => setNewType(value as TowerCustomFieldType)}>
            <SelectTrigger className="h-9 text-left" aria-label="New field type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TOWER_CUSTOM_FIELD_TYPES.map((type) => (
                <SelectItem key={type} value={type}>
                  {TOWER_CUSTOM_FIELD_TYPE_LABELS[type]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" className="h-9" disabled={!newLabel.trim()} onClick={add}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add field
          </Button>
        </div>
      ) : null}

      <ConfirmRemoveDialog
        open={Boolean(removing)}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove “${removing?.label || "this field"}”?`}
        description={
          <>
            The field leaves the form when you save. Values already recorded in it stay stored with
            their records but are no longer shown. To hide it without removing it, switch it off
            instead.
          </>
        }
        onConfirm={() => {
          if (removing) onChange(fields.filter((field) => field.id !== removing.id));
          setRemoving(null);
        }}
      />
    </div>
  );
}

/** A small "×" remove button, for a row in a list. */
export function RemoveButton({
  label,
  onClick,
  disabled,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-9 w-9 shrink-0 sm:h-8 sm:w-8"
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <X className="h-4 w-4" />
    </Button>
  );
}
