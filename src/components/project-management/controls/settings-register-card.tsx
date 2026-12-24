"use client";

/**
 * One register's settings: whether it is in use, the categories it offers, and which fields its form
 * asks for. Folded to a line until it is opened; the line says how the register is set, or what on it
 * is not saved yet.
 */

import { useId, useState, type FormEvent } from "react";
import { AlertCircle, ArrowDown, ArrowUp, ChevronDown, Info, Lock, Plus, RotateCcw, Trash2 } from "lucide-react";
import {
  CONTROLS_GRADIENT,
  REGISTER_ICONS,
  Segmented,
  countRecords,
  recordNoun,
  type SegmentOption,
} from "@/components/project-management/controls/controls-ui";
import { DprGradientChip } from "@/components/project-management/dpr/reports-parts";
import { INVALID_CONTROL, SettingsFieldError } from "@/components/project-management/settings-form-kit";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  CONTROL_REGISTERS,
  type ControlFieldMode,
  type ControlRegisterKey,
  type ControlRegisterSettings,
} from "@/lib/project-management-controls";
import {
  CATEGORY_MAX_LENGTH,
  addCategory,
  categoryProblem,
  fieldModeCounts,
  isRegisterAtDefaults,
  moveCategory,
  namesLeftOnRecords,
  registerChanges,
  type CategoryDraft,
  type RegisterSettingsDraft,
  type SettingsProblem,
} from "@/lib/project-management-controls-settings-form";
import { cn } from "@/lib/utils";

/** The box holding a category's name, by its place on the list; "new" is the one that adds. */
export const categoryBoxId = (register: ControlRegisterKey, place: number | "new"): string => `controls-${register}-category-${place}`;

const TIP_TARGET = "hr-inline-action -m-2.5 h-9 w-9";

/** After the list has been redrawn around the button that was pressed. */
const focusSoon = (id: string) => window.requestAnimationFrame(() => document.getElementById(id)?.focus());

/* ── Categories ─────────────────────────────────────────────────────────────────────────────── */

function CategoryList({
  register,
  rows,
  savedNames,
  counts,
  problems,
  canEdit,
  onChange,
}: {
  register: ControlRegisterKey;
  rows: readonly CategoryDraft[];
  savedNames: readonly string[];
  /** Records of the open project under each name. */
  counts: ReadonlyMap<string, number>;
  problems: readonly SettingsProblem[];
  canEdit: boolean;
  onChange: (rows: CategoryDraft[]) => void;
}) {
  const [typed, setTyped] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const boxId = (place: number | "new") => categoryBoxId(register, place);
  const buttonId = (action: "up" | "down" | "remove", index: number) => `${boxId(index)}-${action}`;

  const typedProblem = typed.trim() ? categoryProblem(typed, rows) : null;
  const newProblem = typedProblem ?? problems.find((problem) => problem.id === null)?.text;
  const add = () => {
    if (!typed.trim() || typedProblem) return;
    onChange(addCategory(rows, typed, savedNames));
    setAnnouncement(`${typed.trim()} added.`);
    setTyped("");
  };

  const move = (row: CategoryDraft, index: number, by: -1 | 1) => {
    const to = index + by;
    onChange(moveCategory(rows, row.id, by));
    setAnnouncement(`${row.name} is now ${to + 1} of ${rows.length}.`);
    // The same arrow again, or the other one at the end of the list.
    const isLast = by < 0 ? to === 0 : to === rows.length - 1;
    focusSoon(buttonId((by < 0) !== isLast ? "up" : "down", to));
  };

  const remove = (row: CategoryDraft, index: number) => {
    onChange(rows.filter((entry) => entry.id !== row.id));
    setAnnouncement(`${row.name || "Category"} removed.`);
    focusSoon(rows.length > 1 ? buttonId("remove", Math.min(index, rows.length - 2)) : boxId("new"));
  };

  if (!canEdit) {
    return (
      <ul className="flex flex-wrap gap-1.5">
        {rows.map((row) => (
          <li key={row.id} className="max-w-full rounded-full border border-border/60 bg-muted/50 px-3 py-1 text-[13px] [overflow-wrap:anywhere]">
            {row.name}
          </li>
        ))}
      </ul>
    );
  }

  const left = namesLeftOnRecords(savedNames, rows, counts);
  return (
    <div className="space-y-2">
      <ol className="space-y-1.5">
        {rows.map((row, index) => {
          const problem = problems.find((entry) => entry.id === row.id)?.text;
          const messageId = `${boxId(index)}-message`;
          const used = row.savedAs ? (counts.get(row.savedAs) ?? 0) : 0;
          const name = row.name.trim() || `category ${index + 1}`;
          return (
            <li key={row.id} className="min-w-0 space-y-1">
              <div className="flex min-w-0 items-center gap-0.5">
                <Input
                  id={boxId(index)}
                  value={row.name}
                  maxLength={CATEGORY_MAX_LENGTH}
                  autoComplete="off"
                  aria-label={`Category ${index + 1}`}
                  aria-invalid={problem ? true : undefined}
                  aria-describedby={problem ? messageId : undefined}
                  onChange={(event) => onChange(rows.map((entry) => (entry.id === row.id ? { ...entry, name: event.target.value } : entry)))}
                  className={cn("mr-1 min-w-0 flex-1", problem && INVALID_CONTROL)}
                />
                <span
                  className="w-7 shrink-0 text-center text-xs tabular-nums text-muted-foreground"
                  title={used ? `${countRecords(register, used)} in this project` : undefined}
                >
                  {used ? (
                    <>
                      {used.toLocaleString("en-IN")}
                      <span className="sr-only"> {recordNoun(register, used)} in this project</span>
                    </>
                  ) : null}
                </span>
                <Button
                  id={buttonId("up", index)}
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0 text-muted-foreground"
                  disabled={index === 0}
                  onClick={() => move(row, index, -1)}
                  aria-label={`Move ${name} up`}
                >
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  id={buttonId("down", index)}
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0 text-muted-foreground"
                  disabled={index === rows.length - 1}
                  onClick={() => move(row, index, 1)}
                  aria-label={`Move ${name} down`}
                >
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button
                  id={buttonId("remove", index)}
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0 text-muted-foreground hover:text-rose-700"
                  onClick={() => remove(row, index)}
                  aria-label={`Remove ${name}`}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
              {problem ? <SettingsFieldError id={messageId}>{problem}</SettingsFieldError> : null}
            </li>
          );
        })}
      </ol>

      <form
        className="flex min-w-0 items-center gap-2"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          add();
        }}
      >
        <Input
          id={boxId("new")}
          value={typed}
          maxLength={CATEGORY_MAX_LENGTH}
          autoComplete="off"
          enterKeyHint="done"
          placeholder="New category"
          aria-label="New category"
          aria-invalid={newProblem ? true : undefined}
          aria-describedby={newProblem ? `${boxId("new")}-message` : undefined}
          onChange={(event) => setTyped(event.target.value)}
          // A phone's keyboard is often just closed: a name typed and left is meant to be on the list.
          onBlur={add}
          onKeyDown={(event) => {
            if (event.key === "Escape") setTyped("");
          }}
          className={cn("min-w-0 flex-1 border-dashed", newProblem && INVALID_CONTROL)}
        />
        <Button type="submit" variant="outline" disabled={!typed.trim() || typedProblem !== null}>
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
          Add
        </Button>
      </form>
      {newProblem ? <SettingsFieldError id={`${boxId("new")}-message`}>{newProblem}</SettingsFieldError> : null}

      {left.length ? (
        <ul className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {left.map(({ name, count, renamedTo }) => (
            <li key={name} className="flex items-start gap-1.5">
              <Info className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {countRecords(register, count)} in this project {count === 1 ? "keeps" : "keep"} the name “{name}”
                {renamedTo ? `, not “${renamedTo}”` : ""}, until {count === 1 ? "it is" : "they are"} edited.
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </div>
  );
}

/* ── Fields ─────────────────────────────────────────────────────────────────────────────────── */

const MODES: ReadonlyArray<SegmentOption<ControlFieldMode>> = [
  { value: "required", label: "Required" },
  { value: "optional", label: "Optional" },
  { value: "hidden", label: "Hidden" },
];

function FieldList({
  register,
  modes,
  canEdit,
  onChange,
}: {
  register: ControlRegisterKey;
  modes: Readonly<Record<string, ControlFieldMode>>;
  canEdit: boolean;
  onChange: (key: string, mode: ControlFieldMode) => void;
}) {
  const id = useId();
  const { fields, neededToClose, closed } = CONTROL_REGISTERS[register];
  const ending = closed[0] === "Achieved" ? "mark achieved" : "close";
  return (
    <ul className="divide-y divide-border/50">
      {fields.map((field) => {
        const isNeeded = neededToClose.includes(field.key);
        const options = isNeeded
          ? MODES.map((option) =>
              option.value === "hidden" ? { ...option, disabled: true, title: `Needed to ${ending} ${aOrAn(recordNoun(register))}` } : option,
            )
          : MODES;
        return (
          <li key={field.key} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2 first:pt-0 last:pb-0">
            <span className="flex min-w-0 items-center gap-2 text-sm">
              <span id={`${id}-${field.key}`} className="min-w-0 font-medium [overflow-wrap:anywhere]">
                {field.label}
              </span>
              {field.help ? (
                <InfoTip label={`About ${field.label}`} className={TIP_TARGET}>
                  {field.help}
                </InfoTip>
              ) : null}
              {isNeeded ? (
                <span className="shrink-0 whitespace-nowrap rounded-full border border-border/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  Needed to {ending}
                </span>
              ) : null}
            </span>
            {field.essential ? (
              <span className="inline-flex min-h-9 items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Always required
              </span>
            ) : (
              <Segmented
                labelledBy={`${id}-${field.key}`}
                value={modes[field.key] ?? "optional"}
                options={options}
                onChange={(mode) => onChange(field.key, mode)}
                disabled={!canEdit}
                className="w-full flex-nowrap sm:w-auto"
                tone="soft"
                itemClassName="px-2.5 text-xs"
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

const aOrAn = (noun: string): string => (/^(NCR|[aeiou])/i.test(noun) ? `an ${noun}` : `a ${noun}`);

/* ── The card ───────────────────────────────────────────────────────────────────────────────── */

export function RegisterSettingsCard({
  register,
  saved,
  draft,
  problems,
  counts,
  canEdit,
  isOpen,
  onToggle,
  onChange,
  onReset,
}: {
  register: ControlRegisterKey;
  saved: ControlRegisterSettings;
  draft: RegisterSettingsDraft;
  /** Only this register's. */
  problems: readonly SettingsProblem[];
  counts: ReadonlyMap<string, number>;
  canEdit: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onChange: (draft: RegisterSettingsDraft) => void;
  onReset: () => void;
}) {
  const id = useId();
  const { label } = CONTROL_REGISTERS[register];
  const changes = registerChanges(saved, draft);
  const modes = fieldModeCounts(draft);
  const categories = draft.categories.length;
  const isCategoryHidden = draft.fieldModes.category === "hidden";

  const line = problems.length ? (
    <span className="flex items-center gap-1 font-medium text-rose-700">
      <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      {problems.length === 1 ? "1 thing" : `${problems.length} things`} to put right
    </span>
  ) : changes.length ? (
    <span className="font-medium text-amber-700">Not saved: {changes.join(", ")}</span>
  ) : draft.enabled ? (
    [
      ...(isCategoryHidden ? [] : [`${categories} ${categories === 1 ? "category" : "categories"}`]),
      `${modes.required} required`,
      `${modes.optional} optional`,
      ...(modes.hidden ? [`${modes.hidden} hidden`] : []),
    ]
      // A phone breaks the line between two of these, never inside one.
      .map((part) => part.replace(" ", "\u00a0"))
      .join(" · ")
  ) : (
    "Switched off. Its records are kept."
  );

  return (
    <section aria-labelledby={`${id}-title`} className="min-w-0 rounded-2xl border border-border/60 bg-card shadow-sm">
      <div className="flex min-w-0 items-center gap-3 px-4 py-3 sm:gap-4 sm:px-5">
        <h2 className="min-w-0 flex-1">
          <button
            type="button"
            aria-expanded={isOpen}
            aria-controls={isOpen ? `${id}-body` : undefined}
            onClick={onToggle}
            className="flex w-full min-w-0 items-center gap-3 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
          >
            <DprGradientChip
              icon={REGISTER_ICONS[register]}
              colours={CONTROLS_GRADIENT}
              className={cn("h-9 w-9 rounded-xl", !draft.enabled && "opacity-50 grayscale")}
              iconClassName="h-[18px] w-[18px]"
            />
            <span className="min-w-0 flex-1">
              <span id={`${id}-title`} className="block text-[15px] font-semibold leading-snug tracking-tight">
                {label}
              </span>
              <span className="block text-xs text-muted-foreground">{line}</span>
            </span>
            <ChevronDown
              className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", isOpen && "rotate-180")}
              aria-hidden="true"
            />
          </button>
        </h2>
        <label className="flex min-h-9 shrink-0 items-center gap-2 text-xs font-semibold text-muted-foreground">
          <span className="hidden sm:inline">In use</span>
          <Switch
            checked={draft.enabled}
            disabled={!canEdit}
            onCheckedChange={(enabled) => onChange({ ...draft, enabled })}
            aria-label={`${label} in use`}
          />
        </label>
      </div>

      {isOpen ? (
        <div id={`${id}-body`} className="border-t border-border/60 px-4 py-4 sm:px-5">
          <div className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div className="min-w-0 space-y-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                Categories
                <InfoTip label="About categories" className={TIP_TARGET}>
                  The names offered when somebody adds {aOrAn(recordNoun(register))}, in this order. A number beside a name is how many{" "}
                  {recordNoun(register, 2)} of the open project carry it.
                </InfoTip>
              </h3>
              {isCategoryHidden ? <p className="text-xs text-muted-foreground">The Category field is hidden, so these names are not offered.</p> : null}
              <CategoryList
                register={register}
                rows={draft.categories}
                savedNames={saved.categories}
                counts={counts}
                problems={problems}
                canEdit={canEdit}
                onChange={(rows) => onChange({ ...draft, categories: rows })}
              />
            </div>
            <div className="min-w-0 space-y-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                Fields
                <InfoTip label="About fields" className={TIP_TARGET}>
                  Required has to be filled before a record can be saved. Optional may be left empty. Hidden is taken off the form, the list and
                  the Excel file; what was recorded in it is kept.
                </InfoTip>
              </h3>
              <FieldList
                register={register}
                modes={draft.fieldModes}
                canEdit={canEdit}
                onChange={(key, mode) => onChange({ ...draft, fieldModes: { ...draft.fieldModes, [key]: mode } })}
              />
            </div>
          </div>
          {canEdit ? (
            <div className="mt-4 flex justify-end border-t border-border/60 pt-3">
              <Button type="button" variant="ghost" size="sm" className="h-9" disabled={isRegisterAtDefaults(register, draft)} onClick={onReset}>
                <RotateCcw className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
                Back to defaults
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
