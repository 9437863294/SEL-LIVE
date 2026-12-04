"use client";

/**
 * Settings › Activities (`/settings/activities`): the project's activity list. One row per activity
 * — its number and colour, name, what it counts, its photographs and form choices — with what is
 * quickest to change right there: the recording style, the on/off switch and the order. Everything
 * else about an activity is edited on its own page (`/settings/activities/{key}`,
 * settings-activity-editor.tsx); a new one is added on `/settings/activities/new`.
 *
 * Order is the execution order: it is the register's column order, and each activity follows the
 * one switched on before it. The shared pieces of an activity's settings live here too.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ListChecks, Pencil, Plus } from "lucide-react";
import {
  makeTowerConfigKey,
  projectFormUse,
  statusesForMode,
  TOWER_ACTIVITY_ACCENTS,
  TOWER_FIELD_USE_LABELS,
  TOWER_RECORDING_MODE_LABELS,
  TOWER_RECORDING_MODES,
  TOWER_UPDATE_FORM_PARTS,
  type TowerActivityAccent,
  type TowerActivityConfig,
  type TowerActivityFormControl,
  type TowerFieldUse,
  type TowerFormDefaults,
  type TowerPhotoSlot,
  type TowerRecordingMode,
  type TowerUpdateFormPart,
} from "@/lib/project-management-tower-progress";
import { DprReportCard } from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";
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
import { useTowerProgress } from "./tower-progress-provider";
import { HERO_SECONDARY_BUTTON } from "./tower-progress-ui";
import {
  cloneSettingsValue,
  guardLeave,
  SettingsPageFrame,
  towerSettingsArea,
  towerSettingsHref,
  useTowerSettingsPart,
  type TowerSettingsPart,
} from "./settings-editor";
import { ConfirmRemoveDialog, MoveButtons, moveItem, RemoveButton, SettingsPill } from "./settings-parts";

/* ── Shared pieces of an activity's settings ────────────────────────────────────────────────── */

export const ACCENT_NAMES: Record<TowerActivityAccent, string> = {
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
export const ACCENTS = Object.keys(TOWER_ACTIVITY_ACCENTS) as TowerActivityAccent[];

/** The steps a recording style walks through: "Not Started → Completed". */
export const STYLE_STEPS: Record<TowerRecordingMode, string> = {
  completeOnly: "Not Started → Completed",
  startComplete: "Not Started → In Progress → Completed",
  full: statusesForMode("full").join(", "),
};

/** Short names of the form parts, for pills: "Photos: Optional". */
export const FORM_PART_SHORT: Record<TowerUpdateFormPart, string> = {
  gps: "Location fix",
  photos: "Photos",
  remarks: "Remarks",
};

/** "As project" clears the activity's own choice rather than storing one. */
export const AS_PROJECT = "project";

export function withFormPart(
  form: TowerActivityFormControl,
  part: TowerUpdateFormPart,
  value: string,
): TowerActivityFormControl {
  const next = { ...form };
  if (value === AS_PROJECT) delete next[part];
  else next[part] = value as TowerFieldUse;
  return next;
}

/** An activity as it is saved: names trimmed, the register heading falling back to the name. */
export function normaliseActivity(activity: TowerActivityConfig): TowerActivityConfig {
  const label = activity.label.trim();
  return {
    ...activity,
    label,
    shortLabel: activity.shortLabel.trim() || label,
    photoSlots: activity.photoSlots.map((slot) => ({ ...slot, label: slot.label.trim() })),
    fields: activity.fields.map((field) => ({ ...field, label: field.label.trim() })),
  };
}

/** A fresh activity for the Add page, in the first colour the project does not use yet. Its key is
 *  given when it is first saved (from its name), so it stays blank here. */
export function blankActivity(existing: readonly TowerActivityConfig[]): TowerActivityConfig {
  const used = new Set(existing.map((activity) => activity.accent));
  return {
    key: "",
    label: "",
    shortLabel: "",
    measure: "tower",
    enabled: true,
    recording: "full",
    form: {},
    accent: ACCENTS.find((accent) => !used.has(accent)) ?? "orange",
    photoSlots: [{ kind: "other", label: "Other", required: false }],
    fields: [],
  };
}

/** The pills that sum an activity up, on the list and on the hub. */
export function ActivityPills({
  activity,
  formDefaults,
}: {
  activity: TowerActivityConfig;
  formDefaults: TowerFormDefaults;
}) {
  const photosUse = activity.form.photos ?? projectFormUse("photos", formDefaults);
  const requiredPhotos =
    photosUse === "required" ? activity.photoSlots.filter((entry) => entry.required).length : 0;
  const enabledFields = activity.fields.filter((field) => field.enabled).length;
  const ownChoices = TOWER_UPDATE_FORM_PARTS.filter((part) => activity.form[part.key]);
  return (
    <span className="flex flex-wrap gap-1.5">
      {!activity.enabled ? <SettingsPill tone="warning">Off</SettingsPill> : null}
      <SettingsPill tone={activity.measure === "span" ? "violet" : "neutral"}>
        {activity.measure === "span" ? "Per span · metres" : "Per tower"}
      </SettingsPill>
      <SettingsPill>
        {photosUse === "hidden"
          ? "No photographs"
          : `${requiredPhotos} required photo${requiredPhotos === 1 ? "" : "s"}`}
      </SettingsPill>
      {ownChoices.map((part) => (
        <SettingsPill key={part.key} tone="violet">
          {FORM_PART_SHORT[part.key]}: {TOWER_FIELD_USE_LABELS[activity.form[part.key] as TowerFieldUse]}
        </SettingsPill>
      ))}
      {enabledFields ? (
        <SettingsPill>
          {enabledFields} field{enabledFields === 1 ? "" : "s"}
        </SettingsPill>
      ) : null}
      {activity.key.startsWith("c-") ? <SettingsPill tone="success">Added</SettingsPill> : null}
    </span>
  );
}

/** The number chip in the activity's colour. */
export function ActivityNumberChip({
  activity,
  number,
  className,
}: {
  activity: Pick<TowerActivityConfig, "accent" | "enabled">;
  number: number | string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "keep-light flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-sm font-extrabold text-white",
        TOWER_ACTIVITY_ACCENTS[activity.accent],
        !activity.enabled && "opacity-50",
        className,
      )}
      aria-hidden="true"
    >
      {number}
    </span>
  );
}

/** An activity's photograph slots: name, required or not, removable, and a row that adds one. */
export function PhotoSlotsEditor({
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
      {slots.length === 0 ? (
        <p className="text-sm italic text-muted-foreground">No photographs asked for.</p>
      ) : (
        // One row per photograph, as the field tables beside it (the user, 2026-12-04: single-row
        // tabular format); a native scroll box keeps the row whole on a narrow screen.
        <div className="min-w-0 overflow-x-auto rounded-xl border border-border/60">
          <table className="w-full min-w-[360px] text-sm">
            <thead className="bg-muted/50">
              <tr className="border-b border-border/60 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="px-2.5 py-2">
                  Photograph
                </th>
                <th scope="col" className="w-24 px-2.5 py-2 text-center">
                  Required
                </th>
                <th scope="col" className="w-14 px-2.5 py-2">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {slots.map((slot) => (
                <tr key={slot.kind} className="border-b border-border/60 last:border-0">
                  <td className="px-2.5 py-2">
                    <Input
                      value={slot.label}
                      disabled={disabled}
                      maxLength={120}
                      aria-label="Photograph name"
                      onChange={(event) => patch(slot.kind, { label: event.target.value })}
                      className={cn("h-9 min-w-0", !slot.label.trim() && "border-destructive")}
                    />
                  </td>
                  <td className="px-2.5 py-2 text-center">
                    <Switch
                      checked={slot.required}
                      disabled={disabled}
                      onCheckedChange={(value) => patch(slot.kind, { required: value })}
                      aria-label={`${slot.label || "Photograph"} required`}
                    />
                  </td>
                  <td className="px-2.5 py-2 text-right">
                    <RemoveButton
                      label={`Remove ${slot.label || "photograph"}`}
                      disabled={disabled}
                      onClick={() => onChange(slots.filter((entry) => entry.kind !== slot.kind))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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

/* ── The list page ──────────────────────────────────────────────────────────────────────────── */

const ACTIVITIES_PART: TowerSettingsPart<TowerActivityConfig[]> = {
  read: (settings) => cloneSettingsValue(settings.activities),
  normalise: (activities) => activities.map(normaliseActivity),
  merge: (settings, activities) => ({ ...settings, activities }),
  keys: ["activities"],
  owns: (issue, activities) =>
    issue.field === "activities" ||
    activities.some((activity) => activity.key === issue.field || activity.fields.some((field) => field.id === issue.field)),
};

export function ActivitiesSettingsPage() {
  const { mappingId, settings } = useTowerProgress();
  const router = useRouter();
  const editor = useTowerSettingsPart(ACTIVITIES_PART);
  const area = towerSettingsArea("activities");
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  const activities = editor.draft;

  const sharedStyle = useMemo(() => {
    if (!activities?.length) return undefined;
    const first = activities[0].recording;
    return activities.every((activity) => activity.recording === first) ? first : undefined;
  }, [activities]);

  if (!activities) return null;
  const { disabled, canEdit, isDirty } = editor;
  const update = (next: TowerActivityConfig[]) => editor.setDraft(() => next);
  const patch = (key: string, next: Partial<TowerActivityConfig>) =>
    update(activities.map((activity) => (activity.key === key ? { ...activity, ...next } : activity)));
  const hrefOf = (key: string) => towerSettingsHref(mappingId, `activities/${key}`);
  const newHref = hrefOf("new");
  const onLeave = (href: string) => guardLeave(isDirty, href, setLeavingTo);
  const on = activities.filter((activity) => activity.enabled).length;

  return (
    <SettingsPageFrame
      title={area.title}
      icon={area.icon}
      band={area.band}
      editor={editor}
      actions={
        canEdit ? (
          <Button asChild className={HERO_SECONDARY_BUTTON}>
            <Link href={newHref} onClick={onLeave(newHref)}>
              <Plus className="mr-2 h-4 w-4" /> Add activity
            </Link>
          </Button>
        ) : undefined
      }
    >
      <DprReportCard
        icon={ListChecks}
        colours={area.colours}
        title="Recording style"
        subtitle="Set every activity at once, or each one in its row"
        aside={
          <InfoTip label="About recording styles">
            Completed only: {STYLE_STEPS.completeOnly}. Start and complete: {STYLE_STEPS.startComplete}.
            Full status: {STYLE_STEPS.full}. Every activity that is switched on counts the same towards
            a tower&apos;s progress — a completed one its full share, one in progress half. A mistaken
            step can be taken back from the progress form.
          </InfoTip>
        }
      >
        <div className="flex flex-wrap gap-2 px-4 py-3 sm:px-5" role="group" aria-label="Set every activity to">
          {TOWER_RECORDING_MODES.map((mode) => (
            <Button
              key={mode}
              type="button"
              size="sm"
              variant={sharedStyle === mode ? "default" : "outline"}
              disabled={disabled || !activities.length}
              onClick={() => update(activities.map((activity) => ({ ...activity, recording: mode })))}
            >
              {sharedStyle === mode ? "All: " : "Set all to "}
              {TOWER_RECORDING_MODE_LABELS[mode].label}
            </Button>
          ))}
        </div>
      </DprReportCard>

      <DprReportCard
        icon={area.icon}
        colours={area.colours}
        title="Activities, in execution order"
        subtitle={`${on} of ${activities.length} switched on`}
        aside={
          <InfoTip label="About the activity order">
            The order is the order work is done in: it is the register&apos;s column order, and each
            activity follows the one switched on before it. Switching one off hides it everywhere and
            leaves it out of progress; what was recorded for it is kept. Open an activity to change its
            name, how it is counted, its progress form, photographs and fields.
          </InfoTip>
        }
      >
        <ol className="divide-y divide-border/60" aria-label="Activities, in execution order">
          {activities.map((activity, index) => {
            const href = hrefOf(activity.key);
            const hasError =
              editor.errorKeys.has(activity.key) ||
              activity.fields.some((field) => editor.errorKeys.has(field.id));
            return (
              <li
                key={activity.key}
                className={cn(
                  "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 sm:px-5",
                  !activity.enabled && "bg-muted/30",
                  hasError && "bg-destructive/5",
                )}
              >
                <ActivityNumberChip activity={activity} number={index + 1} />
                <div className="min-w-0 flex-1 basis-[12rem]">
                  <Link
                    href={href}
                    onClick={onLeave(href)}
                    className={cn(
                      "block truncate text-sm font-bold no-underline hover:underline",
                      !activity.enabled && "text-muted-foreground",
                      hasError && "text-destructive",
                    )}
                  >
                    {activity.label.trim() || "Untitled activity"}
                  </Link>
                  <span className="mt-1 block">
                    <ActivityPills activity={activity} formDefaults={settings} />
                  </span>
                </div>

                <div className="flex w-full flex-wrap items-center justify-end gap-x-3 gap-y-2 sm:w-auto">
                  <Label htmlFor={`activity-${activity.key}-recording`} className="sr-only">
                    {activity.label} recording style
                  </Label>
                  <Select
                    value={activity.recording}
                    disabled={disabled}
                    onValueChange={(value) => patch(activity.key, { recording: value as TowerRecordingMode })}
                  >
                    <SelectTrigger
                      id={`activity-${activity.key}-recording`}
                      className="h-9 w-44 text-left"
                      title={TOWER_RECORDING_MODE_LABELS[activity.recording].hint}
                    >
                      <span className="truncate">
                        <SelectValue />
                      </span>
                    </SelectTrigger>
                    <SelectContent>
                      {TOWER_RECORDING_MODES.map((mode) => (
                        <SelectItem key={mode} value={mode}>
                          {TOWER_RECORDING_MODE_LABELS[mode].label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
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
                    onMove={(from, to) => update(moveItem(activities, from, to))}
                  />
                  <Button asChild variant="outline" size="sm" className="h-9">
                    <Link href={href} onClick={onLeave(href)} aria-label={`Open ${activity.label}`}>
                      <Pencil className="h-4 w-4 sm:mr-1.5" />
                      <span className="hidden sm:inline">{canEdit ? "Edit" : "Open"}</span>
                    </Link>
                  </Button>
                </div>
              </li>
            );
          })}
        </ol>
      </DprReportCard>

      {canEdit ? (
        <Link
          href={newHref}
          onClick={onLeave(newHref)}
          className="flex min-w-0 items-center justify-center gap-2 rounded-2xl border border-dashed border-border p-4 text-sm font-bold text-muted-foreground no-underline transition-colors hover:border-primary hover:text-foreground"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add an activity
        </Link>
      ) : null}

      <ConfirmRemoveDialog
        open={Boolean(leavingTo)}
        onOpenChange={(open) => !open && setLeavingTo(null)}
        title="Leave without saving?"
        confirmLabel="Discard changes"
        description={
          <>
            The changes to this list — order, recording styles, activities switched on or off — are
            not saved yet. Save them first, or discard them and go on.
          </>
        }
        onConfirm={() => {
          const target = leavingTo;
          setLeavingTo(null);
          if (target) router.push(target);
        }}
      />
    </SettingsPageFrame>
  );
}
