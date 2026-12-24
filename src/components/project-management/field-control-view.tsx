"use client";

/**
 * Settings › Field Control: one card per form, opened to its fields — what each is called, whether
 * the form shows it and whether it must be filled in. The search and the filter go through every
 * form at once and open whatever they find.
 *
 * What is changed here is kept apart from the saved values, so the bar at the bottom can say how
 * much is unsaved and only that is written.
 *
 * Props only: `field-control-settings.tsx` owns permissions and Firestore, so this renders the same
 * with made-up data in a browser probe.
 */

import { useEffect, useRef, useState } from "react";
import { ChevronRight, Lock, RotateCcw, SearchX } from "lucide-react";
import { PmEmptyState } from "@/components/project-management/pm-shell";
import { SettingsFieldError } from "@/components/project-management/settings-form-kit";
import { SettingsLeaveGuard, SettingsSaveBar } from "@/components/project-management/settings-unsaved";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { FilterBar } from "@/components/shared/filter-bar";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  PM_FORM_KEYS,
  PM_FORM_REGISTRY,
  type PMFieldDef,
  type PMFormKey,
} from "@/lib/project-management-field-registry";
import {
  FIELD_VIEWS,
  changedFields,
  describeFieldChange,
  editedSetting,
  isFieldListed,
  isSameSetting,
  isStandard,
  withEdit,
  withFormReset,
  type FieldChange,
  type FieldControlValues,
  type FieldEdits,
  type FieldSetting,
  type FieldView,
} from "@/lib/project-management-settings-fields";
import { cn } from "@/lib/utils";

/** Saved, or why not. */
export type FieldControlSaveResult = { saved: true } | { saved: false; message: string };

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

const UNSAVED_MARK = "shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800";

/** The columns from `sm` up; below it the name takes the row and the two switches share the next. */
const ROW_GRID =
  "grid grid-cols-2 items-center gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_5.5rem_5.5rem]";

export function FieldControlView({
  saved,
  canEdit,
  startAt,
  onSave,
}: {
  saved: FieldControlValues;
  canEdit: boolean;
  /** The form a sub-module's own Settings page sent the person here for: opened, and in view. */
  startAt?: PMFormKey;
  onSave: (changes: readonly FieldChange[]) => Promise<FieldControlSaveResult>;
}) {
  const [edits, setEdits] = useState<FieldEdits>({});
  const [opened, setOpened] = useState<readonly PMFormKey[]>(startAt ? [startAt] : []);
  const startRef = useRef<HTMLElement>(null);
  useEffect(() => {
    startRef.current?.scrollIntoView({ block: "start" });
  }, []);
  const [search, setSearch] = useState("");
  const [view, setView] = useState<FieldView>("all");
  const [reset, setReset] = useState<{ form: PMFormKey; isAsking: boolean }>({ form: PM_FORM_KEYS[0], isAsking: false });
  const [isAsking, setIsAsking] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState("");

  const changes = changedFields(saved, edits);
  const isNarrowed = Boolean(search.trim()) || view !== "all";
  const forms = PM_FORM_KEYS.map((form) => {
    const rows = PM_FORM_REGISTRY[form].fields.map((field) => {
      const before = saved[form][field.key];
      const edit = edits[form]?.[field.key];
      const setting = editedSetting(field, before, edit);
      return {
        field,
        before,
        setting,
        name: edit?.label ?? before.label,
        // By what is saved as well, or a row would vanish from under the switch that was just moved.
        isListed: [before, setting].some((each) => isFieldListed(form, field, each, { search, view })),
      };
    });
    return { form, rows, listed: rows.filter((row) => row.isListed) };
  });
  const total = forms.reduce((sum, { rows }) => sum + rows.length, 0);
  const listed = forms.reduce((sum, form) => sum + form.listed.length, 0);

  const change = (form: PMFormKey, key: string, edit: Partial<FieldSetting>) => {
    setFailure("");
    setEdits((current) => withEdit(current, form, key, edit));
  };
  const clearFilters = () => {
    setSearch("");
    setView("all");
  };

  const save = async () => {
    setFailure("");
    setIsSaving(true);
    const result = await onSave(changes).catch(
      (): FieldControlSaveResult => ({ saved: false, message: "The changes could not be saved. Please try again." }),
    );
    setIsSaving(false);
    if (result.saved) setEdits({});
    else setFailure(result.message);
  };

  return (
    <>
      {canEdit ? null : (
        <p className="text-sm text-muted-foreground">You can see how the forms are set up but not change them.</p>
      )}

      <FilterBar
        search={{ value: search, onChange: setSearch, placeholder: "Search fields", label: "Search the fields of every form" }}
        activeCount={view === "all" ? 0 : 1}
        onClear={clearFilters}
        summary={isNarrowed ? `${listed} of ${total} fields` : `${total} fields on ${PM_FORM_KEYS.length} forms`}
      >
        <Select value={view} onValueChange={(value) => setView(value as FieldView)}>
          <SelectTrigger className="text-left sm:w-56" aria-label="Fields to list">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FIELD_VIEWS.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FilterBar>

      {listed === 0 ? (
        <div className="rounded-2xl border border-border/60 bg-card shadow-sm">
          <PmEmptyState
            icon={SearchX}
            title="No field matches"
            action={
              <Button type="button" variant="outline" onClick={clearFilters}>
                Clear search and filter
              </Button>
            }
          />
        </div>
      ) : null}

      <div className="space-y-3" inert={isSaving}>
        {forms.map(({ form, rows, listed: shown }) => {
          if (shown.length === 0) return null;
          const { title, description } = PM_FORM_REGISTRY[form];
          const isOpen = isNarrowed || opened.includes(form);
          const unsaved = changes.filter((each) => each.form === form).length;
          const required = rows.filter(({ setting }) => setting.visible && setting.required).length;
          const hidden = rows.filter(({ setting }) => !setting.visible).length;
          const bodyId = `fields-${form}`;
          const heading = (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold tracking-tight" title={title}>
                  {title}
                </span>
                <span className="block text-xs font-normal tabular-nums text-muted-foreground">
                  {[
                    isNarrowed ? `${shown.length} of ${rows.length} fields` : plural(rows.length, "field", "fields"),
                    `${required} required`,
                    ...(hidden ? [`${hidden} hidden`] : []),
                  ].join(", ")}
                </span>
              </span>
              {unsaved ? <span className={UNSAVED_MARK}>{unsaved} not saved</span> : null}
            </>
          );
          return (
            <section
              key={form}
              ref={form === startAt ? startRef : undefined}
              aria-label={title}
              className="scroll-mt-24 rounded-2xl border border-border/60 bg-card shadow-sm"
            >
              <div className="flex items-center gap-1 pr-2 sm:pr-3">
                <h2 className="min-w-0 flex-1">
                  {isNarrowed ? (
                    <span className="flex min-h-[4rem] items-center gap-3 px-4 py-3 sm:px-5">{heading}</span>
                  ) : (
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={isOpen ? bodyId : undefined}
                      className="flex min-h-[4rem] w-full items-center gap-3 rounded-2xl px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5"
                      onClick={() =>
                        setOpened((current) =>
                          current.includes(form) ? current.filter((each) => each !== form) : [...current, form],
                        )
                      }
                    >
                      <ChevronRight
                        className={cn(
                          "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
                          isOpen && "rotate-90",
                        )}
                        aria-hidden="true"
                      />
                      {heading}
                    </button>
                  )}
                </h2>
                <InfoTip label={`About ${title}`} className="h-9 w-9">
                  {description}
                  {rows.some(({ field }) => field.locked) ? (
                    <span className="mt-2 block">
                      The form cannot do without a field marked “Always”. It can be renamed, but not hidden or made
                      optional.
                    </span>
                  ) : null}
                </InfoTip>
              </div>

              {isOpen ? (
                <div id={bodyId} className="border-t border-border/60">
                  <div
                    className={cn(ROW_GRID, "hidden px-5 pb-1 pt-3 text-xs font-semibold text-muted-foreground sm:grid")}
                    aria-hidden="true"
                  >
                    <span>Field</span>
                    <span>Name on the form</span>
                    <span>Shown</span>
                    <span>Required</span>
                  </div>
                  <ul className="divide-y divide-border/60 px-4 sm:px-5">
                    {shown.map(({ field, before, setting, name }) => (
                      <FieldRow
                        key={field.key}
                        id={`field-${form}-${field.key}`}
                        field={field}
                        before={before}
                        setting={setting}
                        name={name}
                        canEdit={canEdit}
                        onChange={(edit) => change(form, field.key, edit)}
                      />
                    ))}
                  </ul>
                  {canEdit && rows.some(({ field, setting }) => !isStandard(field, setting)) ? (
                    <div className="flex justify-end border-t border-border/60 px-4 py-3 sm:px-5">
                      <Button type="button" variant="outline" onClick={() => setReset({ form, isAsking: true })}>
                        <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
                        Use the standard fields
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </section>
          );
        })}
      </div>

      {canEdit && changes.length > 0 ? (
        <SettingsSaveBar
          summary={
            failure ? (
              <SettingsFieldError>{failure}</SettingsFieldError>
            ) : (
              `${plural(changes.length, "field", "fields")} changed`
            )
          }
          isSaving={isSaving}
          onDiscard={() => {
            setFailure("");
            setEdits({});
          }}
          onSave={() => setIsAsking(true)}
        />
      ) : null}

      <ConfirmDialog
        open={isAsking}
        onOpenChange={setIsAsking}
        title="Change the forms for everyone?"
        description="Everybody who fills in these forms finds them like this from now on. What is already saved in records stays as it is."
        confirmLabel="Save changes"
        cancelLabel="Go back"
        onConfirm={() => {
          void save();
        }}
      >
        <div className="max-h-[45dvh] space-y-3 overflow-y-auto rounded-xl border border-border/60 bg-muted/40 p-3 text-sm">
          {PM_FORM_KEYS.filter((form) => changes.some((each) => each.form === form)).map((form) => (
            <div key={form}>
              <p className="font-semibold">{PM_FORM_REGISTRY[form].title}</p>
              <ul className="mt-1 space-y-1">
                {changes
                  .filter((each) => each.form === form)
                  .map((each) => (
                    <li key={each.field.key} className="[overflow-wrap:anywhere]">
                      {each.before.label}: <b>{describeFieldChange(each)}</b>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={reset.isAsking}
        onOpenChange={(open) => setReset((current) => ({ ...current, isAsking: open }))}
        title="Use the standard fields?"
        description={`Every field of “${PM_FORM_REGISTRY[reset.form].title}” is shown again under its standard name, and only the standard ones are required. Nothing changes for anybody until you save.`}
        confirmLabel="Use the standard fields"
        onConfirm={() => {
          setFailure("");
          setEdits((current) => withFormReset(current, saved, reset.form));
        }}
      />
      <SettingsLeaveGuard when={canEdit && changes.length > 0} />
    </>
  );
}

function FieldRow({
  id,
  field,
  before,
  setting,
  name,
  canEdit,
  onChange,
}: {
  id: string;
  field: PMFieldDef;
  /** As saved. */
  before: FieldSetting;
  /** As it would be saved now. */
  setting: FieldSetting;
  /** The name as typed; a blank one means the standard name. */
  name: string;
  canEdit: boolean;
  onChange: (edit: Partial<FieldSetting>) => void;
}) {
  return (
    <li className={cn(ROW_GRID, "py-3 sm:py-1.5")}>
      <div className="col-span-2 flex min-w-0 items-center gap-2 sm:col-span-1">
        <Label htmlFor={id} className="min-w-0 truncate py-0.5 font-medium" title={field.defaultLabel}>
          {field.defaultLabel}
          <span className="sr-only">, name on the form</span>
        </Label>
        {isSameSetting(before, setting) ? null : <span className={UNSAVED_MARK}>Not saved</span>}
      </div>
      <Input
        id={id}
        value={name}
        placeholder={field.defaultLabel}
        maxLength={60}
        autoComplete="off"
        disabled={!canEdit}
        className="col-span-2 min-w-0 sm:col-span-1"
        onChange={(event) => onChange({ label: event.target.value })}
      />
      <FieldSwitch
        label="Shown"
        name={field.defaultLabel}
        isOn={setting.visible}
        isLocked={field.locked}
        disabled={!canEdit}
        onChange={(visible) =>
          // A hidden field cannot be required; shown again, it is required if it was.
          onChange({ visible, required: visible && before.visible && before.required })
        }
      />
      <FieldSwitch
        label="Required"
        name={field.defaultLabel}
        isOn={setting.visible && setting.required}
        isLocked={field.locked}
        disabled={!canEdit || !setting.visible}
        title={setting.visible ? undefined : "A hidden field cannot be required"}
        onChange={(required) => onChange({ required })}
      />
    </li>
  );
}

/** One yes or no about a field. Its word stands beside it on a phone, above the column otherwise. */
function FieldSwitch({
  label,
  name,
  isOn,
  isLocked = false,
  disabled,
  title,
  onChange,
}: {
  label: string;
  name: string;
  isOn: boolean;
  isLocked?: boolean;
  disabled: boolean;
  title?: string;
  onChange: (isOn: boolean) => void;
}) {
  if (isLocked) {
    return (
      <span className="flex min-h-9 items-center gap-1.5 text-sm text-muted-foreground">
        <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="sm:sr-only">{label}: </span>
        <span className="max-sm:lowercase">Always</span>
      </span>
    );
  }
  return (
    <label className={cn("flex min-h-9 items-center gap-2.5 text-sm", !disabled && "cursor-pointer")} title={title}>
      <Switch checked={isOn} disabled={disabled} aria-label={`${name}: ${label.toLowerCase()}`} onCheckedChange={onChange} />
      <span className="sm:hidden" aria-hidden="true">
        {label}
      </span>
    </label>
  );
}
