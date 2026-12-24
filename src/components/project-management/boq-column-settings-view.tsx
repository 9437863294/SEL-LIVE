"use client";

/**
 * Settings › BOQ: the columns of every project's BOQ — what each is called, what it holds, which of
 * the two lists show it, and in what order.
 *
 * What is changed here is kept apart from the saved columns, so the bar at the bottom can say how
 * much is unsaved, and a save changes only that.
 *
 * Props only: the page (`settings/boq/page.tsx`) owns permissions and Firestore, so this renders the
 * same with made-up data in a browser probe.
 */

import { memo, useCallback, useState } from "react";
import { ArrowDown, ArrowUp, Plus, RefreshCw, RotateCcw, SearchX, Trash2 } from "lucide-react";
import { BoqColumnDialog } from "@/components/project-management/boq/boq-column-dialog";
import { PmLoadError } from "@/components/project-management/pm-page-states";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import {
  INVALID_CONTROL,
  SettingsFieldError,
  focusSettingsField,
} from "@/components/project-management/settings-form-kit";
import { SettingsLeaveGuard, SettingsSaveBar } from "@/components/project-management/settings-unsaved";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FilterBar } from "@/components/shared/filter-bar";
import { SectionHeader } from "@/components/shared/page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  BOQ_COLUMN_KINDS,
  BOQ_COLUMN_LISTS,
  BOQ_COLUMN_VIEWS,
  NO_BOQ_COLUMN_EDITS,
  areBoqColumnsStandard,
  boqColumnChanges,
  boqColumnHeading,
  boqColumnProblems,
  describeBoqColumnChange,
  editedBoqColumns,
  isBoqColumnListed,
  isBoqOrderChanged,
  isStandardBoqColumn,
  withBoqColumnAdded,
  withBoqColumnMoved,
  withBoqColumnRemoved,
  withBoqColumnSetting,
  withStandardBoqColumns,
  type BoqColumnEdits,
  type BoqColumnSetting,
  type BoqColumnView,
} from "@/lib/project-management-boq-column-settings";
import type { BoqColumnConfig, BoqColumnDataType } from "@/lib/project-management-boq-columns";
import { cn } from "@/lib/utils";

/** Saved, or why not. */
export type BoqColumnSaveResult = { saved: true } | { saved: false; message: string };

/** The look through the imported BOQs for headings that are not in the list. */
export type BoqColumnScan = "checking" | "done" | "incomplete";

export interface BoqColumnSettingsViewProps {
  /** The saved columns, then those only the imported BOQs have. */
  saved: readonly BoqColumnConfig[];
  /** The headings the imported BOQs have. */
  imported: ReadonlySet<string>;
  scan: BoqColumnScan;
  canEdit: boolean;
  onScan: () => void;
  onSave: (edits: BoqColumnEdits) => Promise<BoqColumnSaveResult>;
}

const UNSAVED_MARK = "shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800";

/** One line per column from `lg` up. Below it the name leads, and its place comes last. */
const ROW_GRID =
  "grid grid-cols-2 items-center gap-x-2 gap-y-2 lg:grid-cols-[8rem_minmax(0,1fr)_minmax(0,1.2fr)_11rem_5rem_6.5rem_2.25rem] lg:gap-x-3";

const nameId = (key: string) => `boq-column-${encodeURIComponent(key)}`;
const placeId = (key: string) => `boq-column-place-${encodeURIComponent(key)}`;

const columnCount = (count: number) => `${count} ${count === 1 ? "column" : "columns"}`;

export function BoqColumnSettingsView({ saved, imported, scan, canEdit, onScan, onSave }: BoqColumnSettingsViewProps) {
  const [edits, setEdits] = useState<BoqColumnEdits>(NO_BOQ_COLUMN_EDITS);
  const [search, setSearch] = useState("");
  const [view, setView] = useState<BoqColumnView>("all");
  const [asking, setAsking] = useState<"add" | "remove" | "standard" | "save" | null>(null);
  const [removing, setRemoving] = useState<BoqColumnConfig | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState("");
  /** Read out after a move, which is otherwise only seen. */
  const [moved, setMoved] = useState("");

  const columns = editedBoqColumns(saved, edits);
  const changes = boqColumnChanges(saved, edits);
  const isReordered = isBoqOrderChanged(saved, edits);
  const isDirty = changes.length > 0 || isReordered;
  const problems = boqColumnProblems(columns);
  const unsaved = new Set(changes.map(({ key }) => key));
  const savedByKey = new Map(saved.map((column) => [column.key, column]));

  const isNarrowed = Boolean(search.trim()) || view !== "all";
  const listed = columns.filter((column) => {
    const before = savedByKey.get(column.key);
    // By what is saved as well, or a row would vanish from under the switch that was just moved.
    return [column, ...(before ? [before] : [])].some((each) => isBoqColumnListed(each, { search, view }));
  });
  const clearFilters = () => {
    setSearch("");
    setView("all");
  };

  const edit = useCallback((next: (current: BoqColumnEdits) => BoqColumnEdits) => {
    setFailure("");
    setEdits(next);
  }, []);
  const setColumn = useCallback(
    (key: string, setting: Partial<BoqColumnSetting>) => edit((current) => withBoqColumnSetting(current, key, setting)),
    [edit],
  );
  const moveColumn = useCallback(
    (column: BoqColumnConfig, place: number) => {
      edit((current) => withBoqColumnMoved(current, saved, column.key, place));
      setMoved(`${column.label} moved to place ${place}`);
    },
    [edit, saved],
  );
  const askToRemove = useCallback((column: BoqColumnConfig) => {
    setRemoving(column);
    setAsking("remove");
  }, []);

  const addColumn = (key: string, setting: BoqColumnSetting) => {
    edit((current) => withBoqColumnAdded(current, key, setting));
    setAsking(null);
    clearFilters();
    focusSettingsField(nameId(key));
  };

  const askToSave = () => {
    const wrong = columns.find(({ key }) => problems.columns.has(key));
    if (wrong) {
      clearFilters();
      focusSettingsField(nameId(wrong.key));
    } else {
      setAsking("save");
    }
  };
  const save = async () => {
    setFailure("");
    setIsSaving(true);
    const result = await onSave(edits).catch(
      (): BoqColumnSaveResult => ({ saved: false, message: "The columns could not be saved. Please try again." }),
    );
    setIsSaving(false);
    if (result.saved) setEdits(NO_BOQ_COLUMN_EDITS);
    else setFailure(result.message);
  };

  const closeOn = (open: boolean) => {
    if (!open) setAsking(null);
  };
  const problem = failure || problems.lists.join(" ");
  const shownIn = BOQ_COLUMN_LISTS.map(
    ({ name, list }) => `${columns.filter((column) => column[name]).length} in ${list}`,
  );

  return (
    <>
      {canEdit ? null : <p className="text-sm text-muted-foreground">You can see these columns but not change them.</p>}

      <FilterBar
        search={{ value: search, onChange: setSearch, placeholder: "Search columns" }}
        activeCount={view === "all" ? 0 : 1}
        onClear={clearFilters}
        summary={
          isNarrowed
            ? `${listed.length} of ${columnCount(columns.length)}`
            : `${columnCount(columns.length)}, ${shownIn.join(", ")}`
        }
        actions={
          <>
            <Button type="button" variant="outline" disabled={scan === "checking"} onClick={onScan}>
              <RefreshCw
                className={cn("mr-2 h-4 w-4", scan === "checking" && "animate-spin")}
                aria-hidden="true"
              />
              {scan === "checking" ? "Checking imports…" : "Check imports"}
            </Button>
            {canEdit ? (
              <Button type="button" disabled={isSaving} onClick={() => setAsking("add")}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
                Add a column
              </Button>
            ) : null}
          </>
        }
      >
        <Select value={view} onValueChange={(value) => setView(value as BoqColumnView)}>
          <SelectTrigger className="text-left sm:w-56" aria-label="Columns to list">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BOQ_COLUMN_VIEWS.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterBar>

      {scan === "incomplete" ? (
        <PmLoadError
          message="The imported BOQs could not all be checked, so a column of theirs may be missing from this list."
          onRetry={onScan}
        />
      ) : null}

      <section
        aria-label="Columns"
        className="rounded-2xl border border-border/60 bg-card shadow-sm"
        inert={isSaving}
      >
        <div className="px-4 pt-4 sm:px-5">
          <SectionHeader
            title="Columns"
            className="mb-0"
            descriptionAs="info"
            description={
              <span className="block space-y-2">
                <span className="block">
                  Their order is the order in BOQ costing and Operational BOQ, and in the Excel files of both.
                </span>
                <span className="block">
                  The kind of value is what an import and a changed BOQ line are checked for.
                </span>
                <span className="block">
                  Headings an imported BOQ brought with it join the end of the list by themselves, in neither list until
                  you switch them on.
                </span>
                <span className="block">
                  A standard column, or one an imported BOQ has, can be switched off but not removed.
                </span>
              </span>
            }
          />
        </div>
        {listed.length ? (
          <>
            {/* Stays in sight: far down the list nothing else says which switch is for which list. */}
            <div
              className={cn(
                ROW_GRID,
                "sticky top-[var(--app-header-offset,4rem)] z-10 hidden border-b border-border/60 bg-card px-5 py-2 text-xs font-semibold text-muted-foreground lg:grid",
              )}
              aria-hidden="true"
            >
              <span>Place</span>
              <span>Column</span>
              <span>Name in the lists</span>
              <span>Kind of value</span>
              {BOQ_COLUMN_LISTS.map(({ name, list }) => (
                <span key={name}>{list}</span>
              ))}
            </div>
            <ul className="divide-y divide-border/60 px-4 sm:px-5">
              {listed.map((column) => (
                <ColumnRow
                  key={column.key}
                  column={column}
                  name={edits.settings[column.key]?.label ?? column.label}
                  total={columns.length}
                  problem={canEdit ? problems.columns.get(column.key) : undefined}
                  isUnsaved={unsaved.has(column.key)}
                  isRemovable={
                    canEdit && scan !== "checking" && !isStandardBoqColumn(column.key) && !imported.has(column.key)
                  }
                  canEdit={canEdit}
                  isNarrowed={isNarrowed}
                  onSet={setColumn}
                  onMove={moveColumn}
                  onRemove={askToRemove}
                />
              ))}
            </ul>
          </>
        ) : (
          <PmEmptyState
            icon={SearchX}
            title="No column matches"
            action={
              <Button type="button" variant="outline" onClick={clearFilters}>
                Clear search and filter
              </Button>
            }
          />
        )}
        {canEdit && !isNarrowed && !areBoqColumnsStandard(columns) ? (
          <div className="flex justify-end border-t border-border/60 px-4 py-3 sm:px-5">
            <Button type="button" variant="outline" onClick={() => setAsking("standard")}>
              <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
              Use the standard columns
            </Button>
          </div>
        ) : null}
      </section>
      <p className="sr-only" role="status">
        {moved}
      </p>

      {canEdit && isDirty ? (
        <SettingsSaveBar
          summary={
            problem ? (
              <SettingsFieldError>{problem}</SettingsFieldError>
            ) : problems.columns.size ? (
              "Correct the marked columns first"
            ) : changes.length ? (
              `${columnCount(changes.length)} changed${isReordered ? ", and the order" : ""}`
            ) : (
              "The order of the columns changed"
            )
          }
          isSaving={isSaving}
          isBlocked={problems.lists.length > 0}
          onDiscard={() => {
            setFailure("");
            setEdits(NO_BOQ_COLUMN_EDITS);
          }}
          onSave={askToSave}
        />
      ) : null}

      {asking === "add" ? (
        <BoqColumnDialog columns={columns} onAdd={addColumn} onClose={() => setAsking(null)} />
      ) : null}
      <ConfirmDialog
        open={asking === "save"}
        onOpenChange={closeOn}
        title="Change the BOQ lists of every project?"
        description="BOQ costing, Operational BOQ and the BOQ import work with these columns from now on. What the BOQs hold stays as it is."
        confirmLabel="Save changes"
        cancelLabel="Go back"
        onConfirm={() => {
          void save();
        }}
      >
        <ul className="max-h-[45dvh] space-y-1 overflow-y-auto rounded-xl border border-border/60 bg-muted/40 p-3 text-sm">
          {changes.map((change) => (
            <li key={change.key} className="[overflow-wrap:anywhere]">
              {change.before?.label ?? boqColumnHeading(change.key)}: <b>{describeBoqColumnChange(change)}</b>
            </li>
          ))}
          {isReordered ? <li>The columns are in another order</li> : null}
        </ul>
      </ConfirmDialog>
      <ConfirmDialog
        open={asking === "standard"}
        onOpenChange={closeOn}
        title="Use the standard columns?"
        description="Every standard column gets its own name, kind, lists and place back. The other columns follow, as they are now. Nothing changes for anybody until you save."
        confirmLabel="Use the standard columns"
        onConfirm={() => edit((current) => withStandardBoqColumns(current, saved))}
      />
      <ConfirmDialog
        open={asking === "remove"}
        onOpenChange={closeOn}
        title={`Remove “${removing?.label ?? ""}”?`}
        description="It leaves both lists for every project once you save. What the BOQs hold under it is kept, and an import that has this heading brings the column back, switched off."
        confirmLabel="Remove column"
        destructive
        onConfirm={() => {
          if (removing) edit((current) => withBoqColumnRemoved(current, removing.key));
        }}
      />
      <SettingsLeaveGuard when={canEdit && isDirty} />
    </>
  );
}

/** Memoised: a letter typed in one name should not redraw every row's picker and switches. */
const ColumnRow = memo(function ColumnRow({
  column,
  name,
  total,
  problem,
  isUnsaved,
  isRemovable,
  canEdit,
  isNarrowed,
  onSet,
  onMove,
  onRemove,
}: {
  /** As it would be saved now. */
  column: BoqColumnConfig;
  /** Its name as typed; a blank one means the column's own. */
  name: string;
  total: number;
  problem: string | undefined;
  isUnsaved: boolean;
  isRemovable: boolean;
  canEdit: boolean;
  /** Only some of the columns are listed: the one above is not the one a place higher. */
  isNarrowed: boolean;
  onSet: (key: string, setting: Partial<BoqColumnSetting>) => void;
  onMove: (column: BoqColumnConfig, place: number) => void;
  onRemove: (column: BoqColumnConfig) => void;
}) {
  const { key, label, dataType } = column;
  const id = nameId(key);
  const place = column.order + 1;
  const steps = [
    { word: "up", to: place - 1, icon: ArrowUp },
    { word: "down", to: place + 1, icon: ArrowDown },
  ];

  return (
    <li className={cn(ROW_GRID, "relative py-3.5 lg:py-1.5")}>
      <div className="col-span-2 flex items-center gap-1 max-lg:order-1 lg:col-span-1">
        <span className="mr-1 text-sm lg:hidden" aria-hidden="true">
          Place
        </span>
        <PlaceInput
          id={placeId(key)}
          name={label}
          place={place}
          total={total}
          disabled={!canEdit}
          onPlace={(next) => onMove(column, next)}
        />
        <span className="mx-1 text-sm tabular-nums text-muted-foreground lg:hidden" aria-hidden="true">
          of {total}
        </span>
        {canEdit && !isNarrowed
          ? steps.map(({ word, to, icon: Icon }) => (
              <Button
                key={word}
                type="button"
                variant="ghost"
                size="icon"
                className="h-9 w-9"
                aria-label={`Move ${label} ${word}`}
                disabled={to < 1 || to > total}
                onClick={() => onMove(column, to)}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </Button>
            ))
          : null}
      </div>

      <div
        className={cn(
          "col-span-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 lg:col-span-1",
          isRemovable && "max-lg:min-h-9 max-lg:pr-10",
        )}
      >
        <Label
          htmlFor={id}
          className="min-w-0 py-0.5 font-medium leading-snug [overflow-wrap:anywhere] lg:truncate"
          title={key}
        >
          {boqColumnHeading(key)}
          <span className="sr-only">, name in the lists</span>
        </Label>
        {isUnsaved ? <span className={UNSAVED_MARK}>Not saved</span> : null}
      </div>

      <div className="col-span-2 min-w-0 space-y-1 lg:col-span-1">
        <Input
          id={id}
          value={name}
          placeholder={boqColumnHeading(key)}
          maxLength={120}
          autoComplete="off"
          disabled={!canEdit}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-problem` : undefined}
          className={cn("min-w-0", problem && INVALID_CONTROL)}
          onChange={(event) => onSet(key, { label: event.target.value })}
        />
        {problem ? <SettingsFieldError id={`${id}-problem`}>{problem}</SettingsFieldError> : null}
      </div>

      <div className="col-span-2 min-w-0 lg:col-span-1">
        <Select
          value={dataType}
          disabled={!canEdit}
          onValueChange={(value) => onSet(key, { dataType: value as BoqColumnDataType })}
        >
          <SelectTrigger className="text-left" aria-label={`Kind of value in ${label}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BOQ_COLUMN_KINDS.map((kind) => (
              <SelectItem key={kind.value} value={kind.value}>
                {kind.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {BOQ_COLUMN_LISTS.map((each) => (
        <label
          key={each.name}
          className={cn("flex min-h-9 items-center gap-2 text-sm", canEdit && "cursor-pointer")}
        >
          <Switch
            checked={column[each.name]}
            disabled={!canEdit}
            aria-label={`Show ${label} in ${each.list}`}
            onCheckedChange={(isShown) => onSet(key, { [each.name]: isShown })}
          />
          <span className="lg:hidden" aria-hidden="true">
            {each.list}
          </span>
        </label>
      ))}

      {isRemovable ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-9 w-9 text-rose-700 max-lg:absolute max-lg:right-0 max-lg:top-3"
          aria-label={`Remove ${label}`}
          onClick={() => onRemove(column)}
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      ) : null}
    </li>
  );
});

/** A column's place in the list. It moves on Enter, or when the box is left with another number in it. */
function PlaceInput({
  id,
  name,
  place,
  total,
  disabled,
  onPlace,
}: {
  id: string;
  name: string;
  place: number;
  total: number;
  disabled: boolean;
  onPlace: (place: number) => void;
}) {
  /** What is typed, until it is used; null while the box shows where the column is. */
  const [text, setText] = useState<string | null>(null);

  const settle = (isEntered: boolean) => {
    if (text === null) return;
    setText(null);
    if (!/^\d+$/.test(text.trim())) return;
    const next = Math.min(Math.max(Number(text), 1), total);
    if (next === place) return;
    onPlace(next);
    // The row has left for its new place: follow it there. Not when the box was left for another one.
    if (isEntered) focusSettingsField(id);
  };

  return (
    <Input
      id={id}
      inputMode="numeric"
      autoComplete="off"
      className="w-12 px-1 text-center tabular-nums"
      aria-label={`Place of ${name}, from 1 to ${total}`}
      value={text ?? String(place)}
      disabled={disabled}
      onFocus={(event) => event.target.select()}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => settle(false)}
      onKeyDown={(event) => {
        if (event.key === "Enter") settle(true);
        if (event.key === "Escape") setText(null);
      }}
    />
  );
}
