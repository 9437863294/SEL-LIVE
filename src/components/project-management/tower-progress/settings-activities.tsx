"use client";

/**
 * Settings › Activities: the project's own activity list. One compact card per activity — its
 * colour, name, what it counts, its weight and an on/off switch — that opens to edit its names,
 * measure, colour, photograph slots and progress-form fields. Order is the execution order: it is
 * the register's column order, and each activity follows the one switched on before it.
 *
 * Built-in activities can only be switched off (their data and photo kinds are shared with the
 * standard reports); one the project added (key `c-…`) can also be deleted, after a confirm.
 */

import { useMemo, useState } from "react";
import {
  Camera,
  ChevronDown,
  Layers,
  ListPlus,
  Percent,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import {
  DEFAULT_ACTIVITY_WEIGHTS,
  makeTowerConfigKey,
  TOWER_ACTIVITY_ACCENTS,
  type TowerActivityAccent,
  type TowerActivityConfig,
  type TowerPhotoSlot,
} from "@/lib/project-management-tower-progress";
import { DprReportCard } from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  ConfirmRemoveDialog,
  CustomFieldListEditor,
  MoveButtons,
  moveItem,
  RemoveButton,
  SettingsPill,
} from "./settings-parts";

const ACCENT_NAMES: Record<TowerActivityAccent, string> = {
  sky: "Sky",
  lime: "Lime",
  stone: "Stone",
  orange: "Orange",
  violet: "Violet",
  fuchsia: "Fuchsia",
  amber: "Amber",
  teal: "Teal",
  blue: "Blue",
  rose: "Rose",
};
const ACCENTS = Object.keys(TOWER_ACTIVITY_ACCENTS) as TowerActivityAccent[];

const round2 = (value: number) => Math.round(value * 100) / 100;

export function ActivitiesSettings({
  activities,
  weights,
  onActivitiesChange,
  onWeightsChange,
  disabled,
  savedActivities,
  takenFieldIds,
  errorKeys,
}: {
  activities: TowerActivityConfig[];
  weights: Record<string, number>;
  onActivitiesChange: (activities: TowerActivityConfig[]) => void;
  onWeightsChange: (weights: Record<string, number>) => void;
  disabled: boolean;
  /** The stored list — what tells a saved field (type-change warning) from a new one. */
  savedActivities: readonly TowerActivityConfig[];
  /** Every custom field id on the project (tower fields included), so new ids cannot collide. */
  takenFieldIds: readonly string[];
  /** Activity keys and field ids a refused save names. */
  errorKeys: ReadonlySet<string>;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [newLabel, setNewLabel] = useState("");
  const [deleting, setDeleting] = useState<TowerActivityConfig | null>(null);

  const savedFieldIds = useMemo(
    () => new Set(savedActivities.flatMap((activity) => activity.fields.map((field) => field.id))),
    [savedActivities],
  );
  const enabled = activities.filter((activity) => activity.enabled);
  const total = round2(enabled.reduce((sum, activity) => sum + (Number(weights[activity.key]) || 0), 0));

  const patch = (key: string, next: Partial<TowerActivityConfig>) =>
    onActivitiesChange(activities.map((activity) => (activity.key === key ? { ...activity, ...next } : activity)));

  const toggleOpen = (key: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const addActivity = () => {
    const label = newLabel.trim().slice(0, 120);
    if (!label || disabled) return;
    const used = new Set(activities.map((activity) => activity.accent));
    const activity: TowerActivityConfig = {
      key: makeTowerConfigKey("c", label, activities.map((entry) => entry.key)),
      label,
      shortLabel: label.slice(0, 40),
      measure: "tower",
      enabled: true,
      accent: ACCENTS.find((accent) => !used.has(accent)) ?? "orange",
      photoSlots: [{ kind: "other", label: "Other", required: false }],
      fields: [],
    };
    onActivitiesChange([...activities, activity]);
    onWeightsChange({ ...weights, [activity.key]: 0 });
    setExpanded((current) => new Set(current).add(activity.key));
    setNewLabel("");
  };

  const spreadEvenly = () => {
    if (!enabled.length) return;
    const share = Math.floor((100 / enabled.length) * 100) / 100;
    const next = { ...weights };
    enabled.forEach((activity, index) => {
      next[activity.key] = index === enabled.length - 1 ? round2(100 - share * (enabled.length - 1)) : share;
    });
    onWeightsChange(next);
  };

  const standardWeights = () => {
    const next = { ...weights };
    activities.forEach((activity) => {
      next[activity.key] = DEFAULT_ACTIVITY_WEIGHTS[activity.key] ?? 0;
    });
    onWeightsChange(next);
  };

  return (
    <div className="min-w-0 space-y-4">
      <DprReportCard
        icon={Percent}
        colours={["#fdba74", "#ea580c"]}
        title="Progress weighting"
        subtitle="What each activity adds to a tower's overall percentage"
        aside={
          <>
            <SettingsPill tone={total === 100 ? "success" : "danger"}>
              Total {total}%{total === 100 ? " ✓" : " — must be 100"}
            </SettingsPill>
            <InfoTip label="About progress weighting">
              Finished work (Completed, Under Verification, Approved) earns the activity&apos;s full
              weight; In Progress and Hold earn half; Blocked and Rejected earn nothing. Only
              activities that are switched on count, and their weights must add up to 100. The
              standard weights reproduce a standard transmission-line progress table: survey complete
              reads 15%, and through erection with both stringings under way reads 85%.
            </InfoTip>
          </>
        }
      >
        <div className="flex flex-wrap gap-2 px-4 py-3 sm:px-5">
          <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={standardWeights}>
            <RotateCcw className="mr-2 h-4 w-4" />
            Standard weights
          </Button>
          <Button type="button" variant="outline" size="sm" disabled={disabled || !enabled.length} onClick={spreadEvenly}>
            <Layers className="mr-2 h-4 w-4" />
            Spread evenly
          </Button>
        </div>
      </DprReportCard>

      <ol className="min-w-0 space-y-3" aria-label="Activities, in execution order">
        {activities.map((activity, index) => {
          const custom = activity.key.startsWith("c-");
          const hasError =
            errorKeys.has(activity.key) || activity.fields.some((field) => errorKeys.has(field.id));
          const open = expanded.has(activity.key) || hasError;
          const requiredPhotos = activity.photoSlots.filter((entry) => entry.required).length;
          const enabledFields = activity.fields.filter((field) => field.enabled).length;
          const base = `activity-${activity.key}`;
          return (
            <li
              key={activity.key}
              className={cn(
                "min-w-0 overflow-hidden rounded-2xl border border-border/60 bg-card shadow-sm",
                !activity.enabled && "bg-muted/30",
                hasError && "border-destructive",
              )}
            >
              {/* The summary row: always visible. */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 sm:px-4">
                <span
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-sm font-extrabold text-white",
                    TOWER_ACTIVITY_ACCENTS[activity.accent],
                    !activity.enabled && "opacity-50",
                  )}
                  aria-hidden="true"
                >
                  {index + 1}
                </span>
                <button
                  type="button"
                  className="min-w-0 flex-1 basis-[10rem] text-left"
                  onClick={() => toggleOpen(activity.key)}
                  aria-expanded={open}
                  aria-controls={`${base}-body`}
                >
                  <span className={cn("block truncate text-sm font-bold", !activity.enabled && "text-muted-foreground")}>
                    {activity.label.trim() || "Untitled activity"}
                  </span>
                  <span className="mt-1 flex flex-wrap gap-1.5">
                    {!activity.enabled ? <SettingsPill tone="warning">Off</SettingsPill> : null}
                    <SettingsPill tone={activity.measure === "span" ? "violet" : "neutral"}>
                      {activity.measure === "span" ? "Per span · metres" : "Per tower"}
                    </SettingsPill>
                    <SettingsPill>
                      {requiredPhotos} required photo{requiredPhotos === 1 ? "" : "s"}
                    </SettingsPill>
                    {enabledFields ? (
                      <SettingsPill>
                        {enabledFields} field{enabledFields === 1 ? "" : "s"}
                      </SettingsPill>
                    ) : null}
                    {custom ? <SettingsPill tone="success">Added</SettingsPill> : null}
                  </span>
                </button>

                <div className="flex w-full flex-wrap items-center justify-end gap-x-3 gap-y-2 sm:w-auto">
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor={`${base}-weight`} className="sr-only">
                      {activity.label} weight
                    </Label>
                    <div className="relative">
                      <Input
                        id={`${base}-weight`}
                        type="number"
                        min={0}
                        max={100}
                        step="any"
                        value={weights[activity.key] ?? 0}
                        disabled={disabled || !activity.enabled}
                        title={activity.enabled ? "Weight" : "Not counted while switched off"}
                        onChange={(event) =>
                          onWeightsChange({ ...weights, [activity.key]: Number(event.target.value) || 0 })
                        }
                        className="h-9 w-24 pr-7 text-right tabular-nums"
                      />
                      <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-muted-foreground">
                        %
                      </span>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-xs font-semibold">
                    <Switch
                      checked={activity.enabled}
                      disabled={disabled}
                      onCheckedChange={(value) => patch(activity.key, { enabled: value })}
                      aria-label={`${activity.label} switched on`}
                    />
                    <span className="hidden sm:inline">On</span>
                  </label>
                  <MoveButtons
                    label={activity.label || "activity"}
                    index={index}
                    count={activities.length}
                    disabled={disabled}
                    onMove={(from, to) => onActivitiesChange(moveItem(activities, from, to))}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-9 w-9 sm:h-8 sm:w-8"
                    onClick={() => toggleOpen(activity.key)}
                    aria-label={open ? `Close ${activity.label}` : `Edit ${activity.label}`}
                    aria-expanded={open}
                    aria-controls={`${base}-body`}
                  >
                    <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
                  </Button>
                </div>
              </div>

              {open ? (
                <div id={`${base}-body`} className="space-y-5 border-t border-border/60 px-3 py-4 sm:px-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="min-w-0 space-y-1.5">
                      <Label htmlFor={`${base}-label`} className="text-xs font-semibold">
                        Name
                      </Label>
                      <Input
                        id={`${base}-label`}
                        value={activity.label}
                        disabled={disabled}
                        maxLength={120}
                        onChange={(event) => patch(activity.key, { label: event.target.value })}
                        className="h-9"
                      />
                    </div>
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <Label htmlFor={`${base}-short`} className="text-xs font-semibold">
                          Register heading
                        </Label>
                        <InfoTip label="About the register heading">
                          The column heading on the tower register and other tight spaces. Leave it as
                          the name unless the name is long.
                        </InfoTip>
                      </div>
                      <Input
                        id={`${base}-short`}
                        value={activity.shortLabel}
                        disabled={disabled}
                        maxLength={40}
                        onChange={(event) => patch(activity.key, { shortLabel: event.target.value })}
                        className="h-9"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold">Counted</span>
                        <InfoTip label="About how an activity is counted">
                          Per tower: once for every tower. Per span: once for every span between two
                          towers (one fewer than the towers), recorded on the tower at the near end, with
                          the metres completed — for stringing-type work.
                        </InfoTip>
                      </div>
                      <div className="inline-flex rounded-xl border border-border/60 p-1" role="radiogroup" aria-label="Counted">
                        {(["tower", "span"] as const).map((measure) => (
                          <button
                            key={measure}
                            type="button"
                            role="radio"
                            aria-checked={activity.measure === measure}
                            disabled={disabled}
                            onClick={() => patch(activity.key, { measure })}
                            className={cn(
                              "rounded-lg px-3 py-1.5 text-xs font-bold transition-colors disabled:cursor-not-allowed",
                              activity.measure === measure
                                ? "bg-primary text-primary-foreground"
                                : "text-muted-foreground hover:bg-muted",
                            )}
                          >
                            {measure === "tower" ? "Per tower" : "Per span (metres)"}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="min-w-0 space-y-1.5">
                      <span className="text-xs font-semibold">Colour</span>
                      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Colour">
                        {ACCENTS.map((accent) => (
                          <button
                            key={accent}
                            type="button"
                            role="radio"
                            aria-checked={activity.accent === accent}
                            aria-label={ACCENT_NAMES[accent]}
                            title={ACCENT_NAMES[accent]}
                            disabled={disabled}
                            onClick={() => patch(activity.key, { accent })}
                            className={cn(
                              "h-8 w-8 rounded-lg bg-gradient-to-br ring-offset-2 ring-offset-background transition disabled:cursor-not-allowed",
                              TOWER_ACTIVITY_ACCENTS[accent],
                              activity.accent === accent ? "ring-2 ring-foreground" : "hover:opacity-80",
                            )}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  <PhotoSlotsEditor
                    idPrefix={base}
                    slots={activity.photoSlots}
                    disabled={disabled}
                    takenKinds={activities.flatMap((entry) => entry.photoSlots.map((slot) => slot.kind))}
                    onChange={(photoSlots) => patch(activity.key, { photoSlots })}
                  />

                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5">
                      <ListPlus className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <span className="text-sm font-bold">Progress form fields</span>
                      <InfoTip label="About progress form fields">
                        Extra fields this activity&apos;s progress update asks for — a concrete volume on a
                        foundation, a drum number on stringing. Each update records its own values; the
                        tower shows the latest one.
                      </InfoTip>
                    </div>
                    <CustomFieldListEditor
                      idPrefix={`${base}-field`}
                      fields={activity.fields}
                      disabled={disabled}
                      savedIds={savedFieldIds}
                      takenIds={takenFieldIds}
                      errorIds={errorKeys}
                      registerLabel="Show in activity report"
                      registerTip="Adds the field as a column on this activity's report."
                      emptyText="No extra fields — the form asks for the status, date, remarks and photographs."
                      onChange={(fields) => patch(activity.key, { fields })}
                    />
                  </div>

                  {custom && !disabled ? (
                    <div className="flex justify-end border-t border-border/60 pt-3">
                      <Button
                        type="button"
                        variant="outline"
                        className="text-destructive"
                        onClick={() => setDeleting(activity)}
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        Delete activity
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>

      {!disabled ? (
        <div className="flex min-w-0 flex-col gap-2 rounded-2xl border border-dashed border-border p-3 sm:flex-row sm:items-center">
          <Input
            value={newLabel}
            placeholder="New activity name (e.g. Stub setting, Testing)"
            maxLength={120}
            aria-label="New activity name"
            onChange={(event) => setNewLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addActivity();
              }
            }}
            className="h-10 min-w-0 sm:flex-1"
          />
          <Button type="button" className="h-10" disabled={!newLabel.trim()} onClick={addActivity}>
            <Plus className="mr-2 h-4 w-4" />
            Add activity
          </Button>
        </div>
      ) : null}

      <ConfirmRemoveDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete “${deleting?.label || "this activity"}”?`}
        confirmLabel="Delete activity"
        description={
          <>
            It leaves the register, forms, dashboard and reports when you save. Progress and
            photographs already recorded for it are kept, but hidden. To hide it without deleting it,
            switch it off instead.
          </>
        }
        onConfirm={() => {
          if (deleting) {
            onActivitiesChange(activities.filter((activity) => activity.key !== deleting.key));
            const next = { ...weights };
            delete next[deleting.key];
            onWeightsChange(next);
          }
          setDeleting(null);
        }}
      />
    </div>
  );
}

/** An activity's photograph slots: name, required or not, removable, and a row that adds one. */
function PhotoSlotsEditor({
  idPrefix,
  slots,
  onChange,
  disabled,
  takenKinds,
}: {
  idPrefix: string;
  slots: TowerPhotoSlot[];
  onChange: (slots: TowerPhotoSlot[]) => void;
  disabled: boolean;
  /** Photo kinds used anywhere on the project, so a new slot's kind cannot collide. */
  takenKinds: readonly string[];
}) {
  const [newLabel, setNewLabel] = useState("");
  const patch = (kind: string, next: Partial<TowerPhotoSlot>) =>
    onChange(slots.map((slot) => (slot.kind === kind ? { ...slot, ...next } : slot)));
  const add = () => {
    const label = newLabel.trim().slice(0, 120);
    if (!label || disabled) return;
    onChange([...slots, { kind: makeTowerConfigKey("p", label, takenKinds), label, required: false }]);
    setNewLabel("");
  };
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1.5">
        <Camera className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <span className="text-sm font-bold">Photographs</span>
        <InfoTip label="About photograph slots">
          The photographs the progress form offers for this activity. A required one must be uploaded
          before the activity can be marked complete — or, when the project only warns, the tower is
          flagged in the No Photo Evidence report until it is. Renaming a slot keeps the photographs
          already taken in it.
        </InfoTip>
      </div>
      {slots.length === 0 ? (
        <p className="text-sm italic text-muted-foreground">No photographs asked for.</p>
      ) : (
        <ul className="divide-y divide-border/60 rounded-xl border border-border/60">
          {slots.map((slot) => (
            <li key={slot.kind} className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2">
              <Input
                value={slot.label}
                disabled={disabled}
                maxLength={120}
                aria-label="Photograph name"
                onChange={(event) => patch(slot.kind, { label: event.target.value })}
                className={cn("h-9 min-w-0 flex-1 basis-[12rem]", !slot.label.trim() && "border-destructive")}
              />
              <label className="flex items-center gap-2 text-xs font-semibold">
                <Switch
                  checked={slot.required}
                  disabled={disabled}
                  onCheckedChange={(value) => patch(slot.kind, { required: value })}
                  aria-label={`${slot.label || "Photograph"} required`}
                />
                Required
              </label>
              <RemoveButton
                label={`Remove ${slot.label || "photograph"}`}
                disabled={disabled}
                onClick={() => onChange(slots.filter((entry) => entry.kind !== slot.kind))}
              />
            </li>
          ))}
        </ul>
      )}
      {!disabled ? (
        <div className="flex min-w-0 gap-2">
          <Input
            id={`${idPrefix}-new-photo`}
            value={newLabel}
            placeholder="Add a photograph (e.g. Stub alignment)"
            maxLength={120}
            aria-label="New photograph name"
            onChange={(event) => setNewLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                add();
              }
            }}
            className="h-9 min-w-0 flex-1"
          />
          <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" disabled={!newLabel.trim()} onClick={add}>
            <Plus className="h-4 w-4 sm:mr-1.5" />
            <span className="hidden sm:inline">Add</span>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
