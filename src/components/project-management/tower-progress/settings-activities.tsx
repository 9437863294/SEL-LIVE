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
import { Pencil, Plus } from "lucide-react";
import {
  activityAllowsHold,
  makeTowerConfigKey,
  projectFormUse,
  statusesForMode,
  TOWER_ACTIVITY_ACCENTS,
  TOWER_DOCUMENT_ACCEPT_LABELS,
  TOWER_DOCUMENT_ACCEPTS,
  TOWER_FIELD_USE_LABELS,
  TOWER_RECORDING_MODE_LABELS,
  TOWER_RECORDING_MODES,
  TOWER_UPDATE_FORM_PARTS,
  type TowerActivityAccent,
  type TowerActivityConfig,
  type TowerActivityFormControl,
  type TowerDocumentAccept,
  type TowerDocumentSlot,
  type TowerFieldUse,
  type TowerFormDefaults,
  type TowerPhotoSlot,
  type TowerRecordingMode,
  type TowerUpdateFormPart,
} from "@/lib/project-management-tower-progress";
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
import {
  COMPACT_CELL,
  COMPACT_HEAD_CELL,
  COMPACT_HEAD_ROW,
  ConfigCard,
  ConfigRow,
  ConfigTable,
  Segmented,
} from "./settings-compact";
import { ACCENT_HEX } from "./pictorial-shared";
import { CopySettingsFromProject } from "./settings-copy";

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

/** The steps of a style with the activity's Hold switch applied: "Not Started → Completed · Hold". */
export function styleSteps(mode: TowerRecordingMode, allowHold: boolean = mode === "full"): string {
  if (mode === "full") return statusesForMode("full", allowHold).join(", ");
  return `${STYLE_STEPS[mode]}${allowHold ? " · Hold" : ""}`;
}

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
    documentSlots: (activity.documentSlots ?? []).map((slot) => ({ ...slot, label: slot.label.trim() })),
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
    documentSlots: [],
    otherDocuments: false,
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
  const documentNames = (activity.documentSlots ?? []).length;
  const ownChoices = TOWER_UPDATE_FORM_PARTS.filter((part) => activity.form[part.key]);
  return (
    <span className="flex flex-wrap gap-1.5">
      {!activity.enabled ? <SettingsPill tone="warning">Off</SettingsPill> : null}
      <SettingsPill tone={activity.measure === "span" ? "violet" : "neutral"}>
        {activity.measure === "span" ? "Per span · metres" : "Per tower"}
      </SettingsPill>
      {/* Hold only when it differs from what the style gives anyway. */}
      {activityAllowsHold(activity) !== (activity.recording === "full") ? (
        <SettingsPill tone="violet">{activityAllowsHold(activity) ? "Hold" : "No hold"}</SettingsPill>
      ) : null}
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
      {documentNames || activity.otherDocuments ? (
        <SettingsPill>
          {documentNames
            ? `${documentNames} document${documentNames === 1 ? "" : "s"}${activity.otherDocuments ? " + other" : ""}`
            : "Other documents"}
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
  // One row per photograph, the add box as the table's last row (the user's tabular mock-up,
  // 2026-12-04). It sits inside its card on the activity page, so it brings no frame of its own.
  return (
    <div className="min-w-0">
      <div className="min-w-0 overflow-x-auto">
        <table className="w-full text-[12.5px]">
          <thead className="bg-muted/50">
            <tr className="border-b border-border/60 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="px-2.5 py-1.5">
                Photograph slot
              </th>
              <th scope="col" className="w-20 px-2.5 py-1.5 text-center">
                Required
              </th>
              <th scope="col" className="w-10 px-2.5 py-1.5 text-center">
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {slots.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-2.5 py-3 text-center text-[11px] italic text-muted-foreground">
                  No photographs asked for.
                </td>
              </tr>
            ) : (
              slots.map((slot) => (
                <tr key={slot.kind} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                  <td className="px-2.5 py-1">
                    <Input
                      value={slot.label}
                      disabled={disabled}
                      maxLength={120}
                      aria-label="Photograph name"
                      onChange={(event) => patch(slot.kind, { label: event.target.value })}
                      className={cn(
                        "h-7 min-w-0 border-transparent bg-transparent px-1.5 text-[12.5px] font-medium shadow-none focus-visible:border-input focus-visible:bg-background",
                        !slot.label.trim() && "border-destructive",
                      )}
                    />
                  </td>
                  <td className="px-2.5 py-1 text-center">
                    <Switch
                      checked={slot.required}
                      disabled={disabled}
                      onCheckedChange={(value) => patch(slot.kind, { required: value })}
                      aria-label={`${slot.label || "Photograph"} required`}
                      className="scale-90"
                    />
                  </td>
                  <td className="px-1.5 py-1 text-center">
                    <RemoveButton
                      label={`Remove ${slot.label || "photograph"}`}
                      disabled={disabled}
                      onClick={() => onChange(slots.filter((entry) => entry.kind !== slot.kind))}
                    />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {!disabled ? (
        <div className="flex min-w-0 items-center gap-1.5 border-t border-border/60 bg-muted/40 p-2">
          <Input
            id={`${idPrefix}-new-photo`}
            value={newLabel}
            placeholder="Add a photo slot (e.g. Stub alignment)"
            maxLength={120}
            aria-label="New photograph name"
            onChange={(event) => setNewLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                add();
              }
            }}
            className="h-7 min-w-0 flex-1 text-[12px]"
          />
          <Button type="button" size="sm" className="h-7 shrink-0 px-2.5 text-[11px]" disabled={!newLabel.trim()} onClick={add}>
            <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            Add
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * An activity's documents (the user, 2026-12-05: "upload multiple file against activity …
 * configured here", then "configure doc name … like payment copy, row certificate, anything"): one
 * row per document name, the files it takes, whether one is required to complete — in order, with a
 * row that adds one. Each takes several files with every update. (Stored as `documentSlots`.)
 */
export function DocumentSlotsEditor({
  idPrefix,
  slots,
  onChange,
  disabled,
  takenIds,
}: {
  idPrefix: string;
  slots: TowerDocumentSlot[];
  onChange: (slots: TowerDocumentSlot[]) => void;
  disabled: boolean;
  /** Document slot ids used anywhere on the project, so a new slot's id cannot collide. */
  takenIds: readonly string[];
}) {
  const [newLabel, setNewLabel] = useState("");
  const patch = (id: string, next: Partial<TowerDocumentSlot>) =>
    onChange(slots.map((slot) => (slot.id === id ? { ...slot, ...next } : slot)));
  const add = () => {
    const label = newLabel.trim().slice(0, 120);
    if (!label || disabled) return;
    onChange([...slots, { id: makeTowerConfigKey("d", label, takenIds), label, accept: "any", required: false }]);
    setNewLabel("");
  };
  return (
    <div className="min-w-0">
      <div className="min-w-0 overflow-x-auto">
        <table className="w-full min-w-[500px] text-[12.5px]">
          <thead className="bg-muted/50">
            <tr className="border-b border-border/60 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="px-2.5 py-1.5">
                Document name
              </th>
              <th scope="col" className="w-36 px-2.5 py-1.5">
                Files
              </th>
              {/* Needed only when the activity is completed — not to start it or put it on hold. */}
              <th scope="col" className="w-28 px-2.5 py-1.5 text-center" title="Needed only when the activity is completed — not to start it or put it on hold">
                Required to complete
              </th>
              <th scope="col" className="w-28 px-2.5 py-1.5 text-center">
                <span className="sr-only">Order and remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {slots.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-2.5 py-3 text-center text-[11px] italic text-muted-foreground">
                  No document names yet — add one below.
                </td>
              </tr>
            ) : (
              slots.map((slot, index) => {
                const name = slot.label || "Document";
                return (
                  <tr key={slot.id} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                    <td className="px-2.5 py-1">
                      <Input
                        value={slot.label}
                        disabled={disabled}
                        maxLength={120}
                        aria-label="Document name"
                        onChange={(event) => patch(slot.id, { label: event.target.value })}
                        className={cn(
                          "h-7 min-w-0 border-transparent bg-transparent px-1.5 text-[12.5px] font-medium shadow-none focus-visible:border-input focus-visible:bg-background",
                          !slot.label.trim() && "border-destructive",
                        )}
                      />
                    </td>
                    <td className="px-2.5 py-1">
                      <Select
                        value={slot.accept}
                        disabled={disabled}
                        onValueChange={(value) => patch(slot.id, { accept: value as TowerDocumentAccept })}
                      >
                        <SelectTrigger className="h-7 text-left text-[12px]" aria-label={`${name}: files it takes`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TOWER_DOCUMENT_ACCEPTS.map((accept) => (
                            <SelectItem key={accept} value={accept}>
                              {TOWER_DOCUMENT_ACCEPT_LABELS[accept]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="px-2.5 py-1 text-center">
                      <Switch
                        checked={slot.required}
                        disabled={disabled}
                        onCheckedChange={(value) => patch(slot.id, { required: value })}
                        aria-label={`${name} required to complete`}
                        className="scale-90"
                      />
                    </td>
                    <td className="px-1.5 py-1">
                      <div className="flex items-center justify-center">
                        <MoveButtons
                          label={name}
                          index={index}
                          count={slots.length}
                          disabled={disabled}
                          onMove={(from, to) => onChange(moveItem(slots, from, to))}
                        />
                        <RemoveButton
                          label={`Remove ${name}`}
                          disabled={disabled}
                          onClick={() => onChange(slots.filter((entry) => entry.id !== slot.id))}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {!disabled ? (
        <div className="flex min-w-0 items-center gap-1.5 border-t border-border/60 bg-muted/40 p-2">
          <Input
            id={`${idPrefix}-new-document`}
            value={newLabel}
            placeholder="Add a document name (e.g. Payment copy, ROW certificate)"
            maxLength={120}
            aria-label="New document name"
            onChange={(event) => setNewLabel(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                add();
              }
            }}
            className="h-7 min-w-0 flex-1 text-[12px]"
          />
          <Button type="button" size="sm" className="h-7 shrink-0 px-2.5 text-[11px]" disabled={!newLabel.trim()} onClick={add}>
            <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            Add
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/* ── The list page ──────────────────────────────────────────────────────────────────────────── */

/** One letter per form part, for the table's tiny chips. */
const FORM_PART_LETTER: Record<TowerUpdateFormPart, string> = { gps: "L", photos: "P", remarks: "R" };
const USE_LETTER: Record<TowerFieldUse, string> = { hidden: "H", optional: "O", required: "R" };
const USE_CHIP: Record<TowerFieldUse, string> = {
  hidden: "border-border/60 bg-muted text-muted-foreground",
  optional: "border-violet-200 bg-violet-50 text-violet-700",
  required: "border-rose-200 bg-rose-50 text-rose-700",
};

/** The three standard form parts, one tiny chip each: "L·R", or the project's own choice, dashed. */
function FormPartChips({ activity, formDefaults }: { activity: TowerActivityConfig; formDefaults: TowerFormDefaults }) {
  return (
    <span className="flex flex-wrap gap-1">
      {TOWER_UPDATE_FORM_PARTS.map((part) => {
        const own = activity.form[part.key];
        const use = own ?? projectFormUse(part.key, formDefaults);
        return (
          <span
            key={part.key}
            title={`${part.label}: ${own ? TOWER_FIELD_USE_LABELS[own] : `As project (${TOWER_FIELD_USE_LABELS[use].toLowerCase()})`}`}
            className={cn(
              "inline-flex items-center rounded border px-1.5 py-px text-[10px] font-bold tabular-nums",
              USE_CHIP[use],
              !own && "border-dashed font-semibold opacity-80",
            )}
          >
            {FORM_PART_LETTER[part.key]}·{USE_LETTER[use]}
            {!own ? <span className="ml-0.5 font-normal">proj</span> : null}
          </span>
        );
      })}
    </span>
  );
}

/** Photograph slots and how many of them a completion needs. */
function PhotoSummary({ activity, formDefaults }: { activity: TowerActivityConfig; formDefaults: TowerFormDefaults }) {
  const use = activity.form.photos ?? projectFormUse("photos", formDefaults);
  if (use === "hidden") return <span className="text-muted-foreground">Hidden</span>;
  const slots = activity.photoSlots.length;
  const required = use === "optional" ? 0 : activity.photoSlots.filter((slot) => slot.required).length;
  return (
    <span>
      {slots} slot{slots === 1 ? "" : "s"}
      {required ? <span className="text-rose-700"> · {required} req</span> : null}
    </span>
  );
}

/** Its own progress fields: switched on, and all of them when some are off. */
function FieldCount({ activity }: { activity: TowerActivityConfig }) {
  const on = activity.fields.filter((field) => field.enabled).length;
  if (!activity.fields.length) return <span className="text-muted-foreground">—</span>;
  return (
    <span title={on === activity.fields.length ? undefined : `${on} on, ${activity.fields.length - on} off`}>
      {on}
      {on === activity.fields.length ? null : <span className="text-muted-foreground">/{activity.fields.length}</span>}
    </span>
  );
}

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
          <>
            {/* Another project's whole setup, in one go (the user, 2026-12-14). */}
            <CopySettingsFromProject
              disabled={editor.isDirty}
              disabledReason="Save or reset your changes first"
            />
            {/* Sized for the slim settings bar, as its Reset and Save. */}
            <Link
              href={newHref}
              onClick={onLeave(newHref)}
              className="flex h-7 items-center gap-1 rounded-md border border-white/20 bg-white/15 px-2.5 text-[11px] font-semibold text-white no-underline transition hover:bg-white/25"
            >
              <Plus className="h-3 w-3" aria-hidden="true" /> Add activity
            </Link>
          </>
        ) : undefined
      }
    >
      <div className="space-y-2.5">
        {/* ── The recording style, for every activity at once ── */}
        <ConfigCard
          title="Recording style"
          note="Set every activity at once, or each one in its row"
          tip={
            <InfoTip label="About recording styles">
              Completed only: {STYLE_STEPS.completeOnly}. Start and complete: {STYLE_STEPS.startComplete}.
              Full status: {STYLE_STEPS.full}. Every activity that is switched on counts the same towards
              a tower&apos;s progress — a completed one its full share, one in progress half. A mistaken
              step can be taken back from the progress form.
            </InfoTip>
          }
        >
          <ConfigTable minWidth="min-w-[480px]">
            <ConfigRow label="Every activity">
              <div className="flex flex-wrap items-center gap-2">
                <Segmented<TowerRecordingMode | "mixed">
                  label="Set every activity to"
                  value={sharedStyle ?? "mixed"}
                  disabled={disabled || !activities.length}
                  onChange={(mode) => {
                    if (mode === "mixed") return;
                    update(activities.map((activity) => ({ ...activity, recording: mode })));
                  }}
                  options={TOWER_RECORDING_MODES.map((mode) => ({
                    value: mode,
                    label: TOWER_RECORDING_MODE_LABELS[mode].label,
                  }))}
                />
                <span className="text-[11px] text-muted-foreground">
                  {sharedStyle ? `All ${TOWER_RECORDING_MODE_LABELS[sharedStyle].label.toLowerCase()}` : "Mixed — set per row below"}
                </span>
              </div>
            </ConfigRow>
          </ConfigTable>
        </ConfigCard>

        {/* ── The activities, one row each ── */}
        <ConfigCard
          title="Activities, in execution order"
          note={`${on} of ${activities.length} switched on`}
          tip={
            <InfoTip label="About the activity order">
              The order is the order work is done in: it is the register&apos;s column order, and each
              activity follows the one switched on before it. Switching one off hides it everywhere and
              leaves it out of progress; what was recorded for it is kept. Open an activity to change its
              name, how it is counted, its progress form, photographs and fields. In the Progress form
              column, L is the location fix, P the photographs and R the remarks: Hidden, Optional or
              Required, or the project&apos;s own setting when the activity has none.
            </InfoTip>
          }
        >
          {/* A native scroll box: on a phone the table scrolls inside it, the page does not. */}
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full min-w-[1020px] text-[12.5px]">
              <thead className="bg-muted/50">
                <tr className={COMPACT_HEAD_ROW}>
                  <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-10 text-center")}>
                    #
                  </th>
                  <th scope="col" className={cn(COMPACT_HEAD_CELL, "min-w-44")}>
                    Activity
                  </th>
                  <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-24")}>
                    Counted
                  </th>
                  <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-44")}>
                    Recording style
                  </th>
                  <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-40")}>
                    Progress form
                  </th>
                  <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-28")}>
                    Photos
                  </th>
                  <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-16 text-center")}>
                    Fields
                  </th>
                  <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-14 text-center")}>
                    On
                  </th>
                  <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-20 text-center")}>
                    Order
                  </th>
                  <th scope="col" className={cn(COMPACT_HEAD_CELL, "w-20 text-right")}>
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {activities.map((activity, index) => {
                  const href = hrefOf(activity.key);
                  const name = activity.label.trim() || "Untitled activity";
                  const hasError =
                    editor.errorKeys.has(activity.key) ||
                    activity.fields.some((field) => editor.errorKeys.has(field.id));
                  const heading = activity.shortLabel.trim();
                  return (
                    <tr
                      key={activity.key}
                      className={cn(
                        "border-b border-border/60 last:border-0 hover:bg-muted/30",
                        !activity.enabled && "bg-muted/30",
                        hasError && "bg-destructive/5",
                      )}
                    >
                      <td className={cn(COMPACT_CELL, "text-center")}>
                        <span
                          className={cn(
                            "keep-light inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold text-white",
                            !activity.enabled && "opacity-50",
                          )}
                          style={{ backgroundColor: ACCENT_HEX[activity.accent] ?? "#475569" }}
                          aria-hidden="true"
                        >
                          {index + 1}
                        </span>
                      </td>
                      <td className={COMPACT_CELL}>
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Link
                            href={href}
                            onClick={onLeave(href)}
                            className={cn(
                              "truncate font-semibold no-underline hover:underline",
                              !activity.enabled && "text-muted-foreground",
                              hasError && "text-destructive",
                            )}
                          >
                            {name}
                          </Link>
                          {activity.key.startsWith("c-") ? <SettingsPill tone="success">Added</SettingsPill> : null}
                        </div>
                        {heading && heading !== activity.label.trim() ? (
                          <div className="truncate text-[11px] text-muted-foreground">Heading: {heading}</div>
                        ) : null}
                      </td>
                      <td className={cn(COMPACT_CELL, "whitespace-nowrap text-[11.5px] text-muted-foreground")}>
                        {activity.measure === "span" ? "Per span" : "Per tower"}
                      </td>
                      <td className={COMPACT_CELL}>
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
                            className="h-7 w-full text-left text-[12px]"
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
                      </td>
                      <td className={COMPACT_CELL}>
                        <FormPartChips activity={activity} formDefaults={settings} />
                      </td>
                      <td className={cn(COMPACT_CELL, "whitespace-nowrap text-[11.5px]")}>
                        <PhotoSummary activity={activity} formDefaults={settings} />
                      </td>
                      <td className={cn(COMPACT_CELL, "text-center text-[11.5px] tabular-nums")}>
                        <FieldCount activity={activity} />
                      </td>
                      <td className={cn(COMPACT_CELL, "text-center")}>
                        <Switch
                          checked={activity.enabled}
                          disabled={disabled}
                          onCheckedChange={(value) => patch(activity.key, { enabled: value })}
                          aria-label={`${activity.label} switched on`}
                        />
                      </td>
                      <td className={cn(COMPACT_CELL, "text-center")}>
                        <div className="flex justify-center">
                          <MoveButtons
                            label={activity.label || "activity"}
                            index={index}
                            count={activities.length}
                            disabled={disabled}
                            onMove={(from, to) => update(moveItem(activities, from, to))}
                          />
                        </div>
                      </td>
                      <td className={cn(COMPACT_CELL, "text-right")}>
                        <Button asChild variant="outline" size="sm" className="h-7 px-2 text-[11px]">
                          <Link href={href} onClick={onLeave(href)} aria-label={`Open ${activity.label}`}>
                            <Pencil className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                            {canEdit ? "Edit" : "Open"}
                          </Link>
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {canEdit ? (
            <div className="flex items-center justify-end border-t border-border/60 bg-muted/40 p-2">
              <Button asChild size="sm" className="h-7 px-2.5 text-[11px]">
                <Link href={newHref} onClick={onLeave(newHref)}>
                  <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  Add an activity
                </Link>
              </Button>
            </div>
          ) : null}
        </ConfigCard>
      </div>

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
