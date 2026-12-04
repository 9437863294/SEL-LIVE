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
import { ArrowDown, ArrowUp, Check, ChevronDown, MoreHorizontal, Plus, Trash2, X } from "lucide-react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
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

/* ── Compact tables ─────────────────────────────────────────────────────────────────────────── */

/**
 * The dense configuration tables of the activity page (the user's mock-up
 * `activity_settings_tabular_layout.html`, 2026-12-04: tables C1 photographs and C2 extra fields side
 * by side): small uppercase headings, 34px rows, and an inline add row as the table's footer. Shared
 * so the photographs table and the extra-fields table read as one design.
 */
export const COMPACT_TABLE = {
  /** The bordered box around the table and its add row. */
  frame: "min-w-0 overflow-hidden rounded-lg border border-border/60 bg-card",
  table: "w-full table-fixed border-collapse text-[12.5px]",
  headRow: "border-b border-border/60 bg-muted/50",
  head: "px-2.5 py-1.5 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground",
  row: "border-b border-border/60 last:border-0 transition-colors hover:bg-muted/30",
  cell: "h-[34px] px-2.5 py-1 align-middle",
  /** An inline input that reads as text until it is hovered or focused. */
  inlineInput:
    "h-7 min-w-0 truncate border-transparent bg-transparent px-1.5 text-[12.5px] font-medium shadow-none hover:border-border/60 focus-visible:border-input focus-visible:bg-background focus-visible:ring-1 focus-visible:ring-offset-0",
  /** The add row under the table. */
  footer: "flex min-w-0 items-center gap-1.5 border-t border-border/60 bg-muted/40 p-2",
  footerInput: "h-7 min-w-0 flex-1 px-2.5 text-[12px] focus-visible:ring-1 focus-visible:ring-offset-0",
  empty: "py-3 text-center text-[11px] italic text-muted-foreground",
} as const;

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
  activityChoices,
  layout = "cards",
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
  /**
   * Tower fields only: the project's activities, so each field can name the progress updates that
   * also ask for it (`activities`). Left out for an activity's own fields.
   */
  activityChoices?: ReadonlyArray<{ key: string; label: string; off?: boolean }>;
  /**
   * "table": one row per field, its settings in columns (Settings › Tower fields — the user,
   * 2026-12-04: "keep this in a single row tabular format"). "compact": the activity page's half-width
   * table C2 — label, type, required, a "more" pop-over for the rest, delete, and an inline add row
   * (the user's mock-up `activity_settings_tabular_layout.html`). "cards" (default): a card per field.
   */
  layout?: "cards" | "table" | "compact";
}) {
  const [newLabel, setNewLabel] = useState("");
  const [newType, setNewType] = useState<TowerCustomFieldType>("text");
  const [removing, setRemoving] = useState<TowerCustomFieldDef | null>(null);

  const patch = (id: string, next: Partial<TowerCustomFieldDef>) =>
    onChange(fields.map((field) => (field.id === id ? { ...field, ...next } : field)));

  /** `keys` in the activities' own order. */
  const inActivityOrder = (keys: ReadonlySet<string>) =>
    (activityChoices ?? []).map((choice) => choice.key).filter((entry) => keys.has(entry));

  /**
   * Adds or drops one activity, keeping the activities' own order; none left drops the key. A newly
   * picked activity also puts the field on that activity's page ("Column on page of") — untick it
   * there to keep it off.
   */
  const toggleActivity = (field: TowerCustomFieldDef, key: string) => {
    const chosen = new Set(field.activities ?? []);
    const adding = !chosen.has(key);
    if (adding) chosen.add(key);
    else chosen.delete(key);
    const ordered = inActivityOrder(chosen);
    const next: TowerCustomFieldDef = { ...field };
    if (ordered.length) next.activities = ordered;
    else delete next.activities;
    if (adding) next.activityColumns = inActivityOrder(new Set([...(field.activityColumns ?? []), key]));
    onChange(fields.map((entry) => (entry.id === field.id ? next : entry)));
  };

  /** Puts the field on, or takes it off, one activity's page; the list is kept even when empty. */
  const toggleColumn = (field: TowerCustomFieldDef, key: string) => {
    const shown = new Set(field.activityColumns ?? []);
    if (shown.has(key)) shown.delete(key);
    else shown.add(key);
    const next: TowerCustomFieldDef = { ...field, activityColumns: inActivityOrder(shown) };
    onChange(fields.map((entry) => (entry.id === field.id ? next : entry)));
  };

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

  /** `unit` is optional: an empty one is left out rather than stored blank. */
  const setUnit = (field: TowerCustomFieldDef, value: string) => {
    const unit = value.slice(0, 16);
    const next: TowerCustomFieldDef = { ...field };
    if (unit) next.unit = unit;
    else delete next.unit;
    onChange(fields.map((entry) => (entry.id === field.id ? next : entry)));
  };

  const activityLabel = (key: string) => activityChoices?.find((choice) => choice.key === key)?.label ?? key;

  /** One row per field, its settings in columns; choices and activities open in a pop-over. */
  const renderTable = () => {
    if (!fields.length) return null;
    const anySaved = fields.some((field) => savedIds.has(field.id));
    const head = "px-2.5 py-2 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground";
    const cell = "px-2.5 py-2 align-middle";
    return (
      // A native scroll box: on a narrow screen the row scrolls sideways rather than wrapping.
      <div className="min-w-0 overflow-x-auto rounded-xl border border-border/60">
        <table className={cn("w-full text-sm", activityChoices?.length ? "min-w-[1250px]" : "min-w-[780px]")}>
          <thead className="bg-muted/50">
            <tr className="border-b border-border/60">
              <th scope="col" className={cn(head, "min-w-44")}>
                Field name
              </th>
              <th scope="col" className={cn(head, "w-36")}>
                <span className="inline-flex items-center gap-1">
                  Type
                  {anySaved ? (
                    <InfoTip label="About changing a field's type">
                      Values already recorded keep what was typed. A value that cannot be read as the
                      new type still shows, and is flagged the next time that record is edited.
                    </InfoTip>
                  ) : null}
                </span>
              </th>
              <th scope="col" className={cn(head, "w-36")}>
                Choices / unit
              </th>
              <th scope="col" className={cn(head, "w-20 text-center")}>
                Required
              </th>
              <th scope="col" className={cn(head, "w-16 text-center")}>
                On
              </th>
              <th scope="col" className={cn(head, "w-24 text-center")}>
                <span className="inline-flex items-center gap-1">
                  {registerLabel === "Show in register" ? "In register" : registerLabel}
                  {registerTip ? <InfoTip label={`About “${registerLabel}”`}>{registerTip}</InfoTip> : null}
                </span>
              </th>
              {activityChoices?.length ? (
                <th scope="col" className={cn(head, "w-52")}>
                  <span className="inline-flex items-center gap-1">
                    Filled in on update of
                    <InfoTip label="About filling a field in on progress updates">
                      Pick an activity and the field is filled in on that activity&apos;s progress
                      update — a foundation type when Foundation is recorded — instead of when the
                      tower is added: Add towers, paste and the import template leave it out. What is
                      entered on the update is saved to the tower and kept with the update. Required
                      then means required on that update. With no activity picked, the field is
                      asked when the tower is added.
                    </InfoTip>
                  </span>
                </th>
              ) : null}
              {activityChoices?.length ? (
                <th scope="col" className={cn(head, "w-52")}>
                  <span className="inline-flex items-center gap-1">
                    Column on page of
                    <InfoTip label="About showing a field on activity pages">
                      Pick the activities whose page shows this field as a column beside each
                      tower&apos;s status — a foundation type on the Foundation page, say. That
                      activity&apos;s report shows it too. Picking an activity under &ldquo;Filled in on
                      update of&rdquo; adds its page here; untick it to keep the field off that page.
                    </InfoTip>
                  </span>
                </th>
              ) : null}
              <th scope="col" className={cn(head, "w-28 text-right")}>
                <span className="sr-only">Order and remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {fields.map((field, index) => {
              const base = `${idPrefix}-${field.id}`;
              const name = field.label || "Field";
              const picked = (field.activities ?? []).filter((key) =>
                activityChoices?.some((choice) => choice.key === key),
              );
              const columns = (field.activityColumns ?? []).filter((key) =>
                activityChoices?.some((choice) => choice.key === key),
              );
              return (
                <tr
                  key={field.id}
                  className={cn(
                    "border-b border-border/60 last:border-0",
                    !field.enabled && "bg-muted/30",
                    errorIds?.has(field.id) && "bg-destructive/5",
                  )}
                >
                  <td className={cell}>
                    <Input
                      id={`${base}-label`}
                      value={field.label}
                      disabled={disabled}
                      maxLength={120}
                      aria-label="Field name"
                      onChange={(event) => patch(field.id, { label: event.target.value })}
                      className={cn("h-9", errorIds?.has(field.id) && "border-destructive")}
                    />
                  </td>
                  <td className={cell}>
                    <Select
                      value={field.type}
                      disabled={disabled}
                      onValueChange={(value) => patch(field.id, { type: value as TowerCustomFieldType })}
                    >
                      <SelectTrigger id={`${base}-type`} className="h-9 text-left" aria-label={`${name} type`}>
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
                  </td>
                  <td className={cell}>
                    {field.type === "select" ? (
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            className={cn(
                              "h-9 w-full justify-between px-3 text-xs font-semibold",
                              !field.options.length && "border-destructive text-destructive",
                            )}
                            aria-label={`${name} choices`}
                          >
                            <span className="truncate">
                              {field.options.length
                                ? `${field.options.length} choice${field.options.length === 1 ? "" : "s"}`
                                : "Add choices"}
                            </span>
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)]">
                          <OptionsEditor
                            id={`${base}-options`}
                            options={field.options}
                            disabled={disabled}
                            onChange={(options) => patch(field.id, { options })}
                          />
                        </PopoverContent>
                      </Popover>
                    ) : field.type === "number" ? (
                      <Input
                        id={`${base}-unit`}
                        value={field.unit ?? ""}
                        disabled={disabled}
                        maxLength={16}
                        placeholder="Unit: m, kg…"
                        aria-label={`${name} unit`}
                        onChange={(event) => setUnit(field, event.target.value)}
                        className="h-9"
                      />
                    ) : (
                      <span className="text-xs text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className={cn(cell, "text-center")}>
                    <Switch
                      checked={field.required && field.type !== "checkbox"}
                      disabled={disabled || field.type === "checkbox"}
                      onCheckedChange={(value) => patch(field.id, { required: value })}
                      aria-label={`${name} required`}
                    />
                  </td>
                  <td className={cn(cell, "text-center")}>
                    <Switch
                      checked={field.enabled}
                      disabled={disabled}
                      onCheckedChange={(value) => patch(field.id, { enabled: value })}
                      aria-label={`${name} on`}
                    />
                  </td>
                  <td className={cn(cell, "text-center")}>
                    <Switch
                      checked={field.showInRegister}
                      disabled={disabled}
                      onCheckedChange={(value) => patch(field.id, { showInRegister: value })}
                      aria-label={`${name} ${registerLabel.toLowerCase()}`}
                    />
                  </td>
                  {activityChoices?.length ? (
                    <td className={cell}>
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={disabled}
                            className={cn(
                              "h-9 w-full justify-between px-3 text-xs font-semibold",
                              picked.length && "border-primary/50 text-primary",
                            )}
                            aria-label={`Progress updates that fill in ${name}`}
                          >
                            <span className="truncate">
                              {picked.length ? picked.map(activityLabel).join(", ") : "When the tower is added"}
                            </span>
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent align="start" className="w-64 p-2">
                          <p className="px-2 pb-1.5 pt-1 text-xs font-semibold text-muted-foreground">
                            Filled in on the progress update of
                          </p>
                          {activityChoices.map((choice) => {
                            const id = `${base}-activity-${choice.key}`;
                            return (
                              <label
                                key={choice.key}
                                htmlFor={id}
                                className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-sm hover:bg-muted"
                              >
                                <Checkbox
                                  id={id}
                                  checked={(field.activities ?? []).includes(choice.key)}
                                  disabled={disabled}
                                  onCheckedChange={() => toggleActivity(field, choice.key)}
                                />
                                <span className="min-w-0 flex-1 truncate">{choice.label}</span>
                                {choice.off ? <span className="text-xs text-muted-foreground">off</span> : null}
                              </label>
                            );
                          })}
                          <p className="border-t px-2 pb-1 pt-2 text-xs text-muted-foreground">
                            {picked.length
                              ? "Not asked when a tower is added."
                              : "None picked: asked when a tower is added."}
                          </p>
                        </PopoverContent>
                      </Popover>
                    </td>
                  ) : null}
                  {activityChoices?.length ? (
                    <td className={cell}>
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={disabled}
                            className={cn(
                              "h-9 w-full justify-between px-3 text-xs font-semibold",
                              columns.length && "border-primary/50 text-primary",
                            )}
                            aria-label={`Activity pages that show ${name}`}
                          >
                            <span className="truncate">
                              {columns.length ? columns.map(activityLabel).join(", ") : "None"}
                            </span>
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent align="start" className="w-64 p-2">
                          <p className="px-2 pb-1.5 pt-1 text-xs font-semibold text-muted-foreground">
                            A column on the page of
                          </p>
                          {activityChoices.map((choice) => {
                            const id = `${base}-column-${choice.key}`;
                            return (
                              <label
                                key={choice.key}
                                htmlFor={id}
                                className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-sm hover:bg-muted"
                              >
                                <Checkbox
                                  id={id}
                                  checked={(field.activityColumns ?? []).includes(choice.key)}
                                  disabled={disabled}
                                  onCheckedChange={() => toggleColumn(field, choice.key)}
                                />
                                <span className="min-w-0 flex-1 truncate">{choice.label}</span>
                                {choice.off ? <span className="text-xs text-muted-foreground">off</span> : null}
                              </label>
                            );
                          })}
                        </PopoverContent>
                      </Popover>
                    </td>
                  ) : null}
                  <td className={cn(cell, "text-right")}>
                    <div className="flex items-center justify-end gap-1">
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
                        className="h-8 w-8 text-destructive"
                        disabled={disabled}
                        onClick={() => setRemoving(field)}
                        aria-label={`Remove ${field.label || "field"}`}
                        title="Remove"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  /** The type picker every layout's add row uses: its value and how it is written. */
  const typeItems = TOWER_CUSTOM_FIELD_TYPES.map((type) => (
    <SelectItem key={type} value={type}>
      {TOWER_CUSTOM_FIELD_TYPE_LABELS[type]}
    </SelectItem>
  ));

  /**
   * Half-width table C2: label, type and required in the row; choices, unit, On, the register
   * switch and the order in a "more" pop-over; delete after a confirm; an inline add row beneath.
   */
  const renderCompact = () => {
    const anySaved = fields.some((field) => savedIds.has(field.id));
    const t = COMPACT_TABLE;
    return (
      <div className={t.frame}>
        <table className={t.table}>
          <thead>
            <tr className={t.headRow}>
              <th scope="col" className={t.head}>
                Field label
              </th>
              <th scope="col" className={cn(t.head, "w-[6.5rem]")}>
                <span className="inline-flex items-center gap-1">
                  Type
                  {anySaved ? (
                    <InfoTip label="About changing a field's type">
                      Values already recorded keep what was typed. A value that cannot be read as the
                      new type still shows, and is flagged the next time that record is edited.
                    </InfoTip>
                  ) : null}
                </span>
              </th>
              <th scope="col" className={cn(t.head, "w-12 px-1 text-center")}>
                Req
              </th>
              <th scope="col" className={cn(t.head, "w-9 px-1 text-center")}>
                <span className="sr-only">More settings</span>
              </th>
              <th scope="col" className={cn(t.head, "w-9 px-1 text-center")}>
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {fields.length === 0 ? (
              <tr>
                <td colSpan={5} className={t.empty}>
                  {emptyText}
                </td>
              </tr>
            ) : (
              fields.map((field, index) => {
                const base = `${idPrefix}-${field.id}`;
                const name = field.label || "Field";
                const hasError = errorIds?.has(field.id) ?? false;
                const missingChoices = field.type === "select" && field.options.length === 0;
                const yesNo = field.type === "checkbox";
                const required = field.required && !yesNo;
                return (
                  <tr
                    key={field.id}
                    className={cn(t.row, !field.enabled && "bg-muted/30", hasError && "bg-destructive/5")}
                  >
                    <td className={t.cell}>
                      <div className="flex min-w-0 items-center gap-1">
                        <Input
                          id={`${base}-label`}
                          value={field.label}
                          disabled={disabled}
                          maxLength={120}
                          aria-label="Field label"
                          onChange={(event) => patch(field.id, { label: event.target.value })}
                          className={cn(
                            t.inlineInput,
                            "flex-1",
                            !field.enabled && "text-muted-foreground",
                            hasError && "border-destructive",
                          )}
                        />
                        {!field.enabled ? (
                          <span className="shrink-0 text-[10px] font-semibold text-muted-foreground">off</span>
                        ) : null}
                      </div>
                    </td>
                    <td className={t.cell}>
                      <Select
                        value={field.type}
                        disabled={disabled}
                        onValueChange={(value) => patch(field.id, { type: value as TowerCustomFieldType })}
                      >
                        <SelectTrigger
                          id={`${base}-type`}
                          className="h-7 px-2 text-left text-[11.5px]"
                          aria-label={`${name} type`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>{typeItems}</SelectContent>
                      </Select>
                    </td>
                    <td className={cn(t.cell, "px-1 text-center")}>
                      <button
                        type="button"
                        aria-pressed={required}
                        aria-label={`${name} required`}
                        title={yesNo ? "A Yes / No field is never required" : required ? "Required" : "Optional"}
                        disabled={disabled || yesNo}
                        onClick={() => patch(field.id, { required: !field.required })}
                        className={cn(
                          "rounded border px-1.5 py-0.5 text-[10px] font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                          required
                            ? "border-rose-200 bg-rose-50 text-rose-700"
                            : "border-border bg-muted/50 text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {required ? "Req" : "Opt"}
                      </button>
                    </td>
                    <td className={cn(t.cell, "px-1 text-center")}>
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="relative h-7 w-7"
                            aria-label={`More settings for ${name}${missingChoices ? " — add its choices" : ""}`}
                            title="More settings"
                          >
                            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                            {missingChoices ? (
                              <span
                                className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-destructive"
                                aria-hidden="true"
                              />
                            ) : null}
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] space-y-3">
                          <p className="truncate text-sm font-bold">{name}</p>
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
                                onChange={(event) => setUnit(field, event.target.value)}
                                className="h-9"
                              />
                            </div>
                          ) : null}
                          <div className="space-y-2.5">
                            <label className="flex items-center justify-between gap-3 text-xs font-semibold">
                              On
                              <Switch
                                checked={field.enabled}
                                disabled={disabled}
                                onCheckedChange={(value) => patch(field.id, { enabled: value })}
                                aria-label={`${name} on`}
                              />
                            </label>
                            <label className="flex items-center justify-between gap-3 text-xs font-semibold">
                              <span className="inline-flex items-center gap-1">
                                {registerLabel}
                                {registerTip ? (
                                  <InfoTip label={`About “${registerLabel}”`}>{registerTip}</InfoTip>
                                ) : null}
                              </span>
                              <Switch
                                checked={field.showInRegister}
                                disabled={disabled}
                                onCheckedChange={(value) => patch(field.id, { showInRegister: value })}
                                aria-label={`${name} ${registerLabel.toLowerCase()}`}
                              />
                            </label>
                          </div>
                          <div className="flex items-center justify-between gap-3 border-t pt-2.5 text-xs font-semibold">
                            Order
                            <MoveButtons
                              label={name}
                              index={index}
                              count={fields.length}
                              disabled={disabled}
                              onMove={(from, to) => onChange(moveItem(fields, from, to))}
                            />
                          </div>
                        </PopoverContent>
                      </Popover>
                    </td>
                    <td className={cn(t.cell, "px-1 text-center")}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        disabled={disabled}
                        onClick={() => setRemoving(field)}
                        aria-label={`Remove ${name}`}
                        title="Remove"
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {!disabled ? (
          <div className={t.footer}>
            <Input
              value={newLabel}
              placeholder="Extra field name…"
              maxLength={120}
              aria-label="New field name"
              onChange={(event) => setNewLabel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  add();
                }
              }}
              className={t.footerInput}
            />
            <Select value={newType} onValueChange={(value) => setNewType(value as TowerCustomFieldType)}>
              <SelectTrigger className="h-7 w-[6.5rem] shrink-0 px-2 text-left text-[11.5px]" aria-label="New field type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>{typeItems}</SelectContent>
            </Select>
            <Button type="button" size="sm" className="h-7 shrink-0 px-2.5 text-[11px]" disabled={!newLabel.trim()} onClick={add}>
              <Plus className="mr-1 h-3.5 w-3.5" />
              Add
            </Button>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {fields.length === 0 && layout !== "compact" ? (
        <p className="text-sm italic text-muted-foreground">{emptyText}</p>
      ) : null}

      {layout === "compact" ? renderCompact() : layout === "table" ? renderTable() : fields.map((field, index) => {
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
                    onChange={(event) => setUnit(field, event.target.value)}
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

            {activityChoices?.length ? (
              <div className="mt-3 border-t border-dashed border-border pt-3">
                <div className="mb-2 flex items-center gap-1.5">
                  <p className="text-xs font-semibold">Filled in on progress update of</p>
                  <InfoTip label={`About filling “${field.label || "this field"}” in on progress updates`}>
                    Pick an activity and the field is filled in on that activity&apos;s progress
                    update — a foundation type when Foundation is recorded — instead of when the
                    tower is added: Add towers, paste and the import template leave it out. What is
                    entered on the update is saved to the tower and kept with the update. Required
                    then means required on that update. With no activity picked, the field is asked
                    when the tower is added, as before.
                  </InfoTip>
                </div>
                <div
                  className="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label={`Progress updates that ask for ${field.label || "this field"}`}
                >
                  {activityChoices.map((choice) => {
                    const on = (field.activities ?? []).includes(choice.key);
                    return (
                      <button
                        key={choice.key}
                        type="button"
                        aria-pressed={on}
                        disabled={disabled}
                        onClick={() => toggleActivity(field, choice.key)}
                        className={cn(
                          "inline-flex h-9 items-center gap-1 rounded-full border px-3 text-xs font-semibold transition-colors sm:h-8",
                          on
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-background text-muted-foreground hover:text-foreground",
                          disabled && "cursor-not-allowed opacity-60",
                        )}
                      >
                        {on ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : null}
                        {choice.label}
                        {choice.off ? <span className="font-normal opacity-75">(off)</span> : null}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {(field.activities ?? []).length
                    ? "Not asked when a tower is added — filled in on these updates."
                    : "Asked when a tower is added."}
                </p>
              </div>
            ) : null}
          </div>
        );
      })}

      {!disabled && layout !== "compact" ? (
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
            <SelectContent>{typeItems}</SelectContent>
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
