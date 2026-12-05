"use client";

/**
 * Settings › Activities › one activity (`/settings/activities/{key}`, or `/new` to add one): every
 * setting of one activity on one compact page, laid out as the user's tabular mock-up
 * (activity_settings_tabular_layout.html, 2026-12-04):
 *
 *   - a slim warm bar with the path, the activity switcher (every activity one click away) and Save;
 *   - Table A, the activity itself: name and register heading, how it is counted and whether it is
 *     on, its colour, its recording style;
 *   - Table B, which standard parts its progress form shows and requires;
 *   - Tables C1 and C2 side by side: its photograph slots and its own extra fields;
 *   - Table D, its documents: names set here (a payment copy, a ROW certificate), each taking several
 *     files with an update, and a switch for "Other" files the uploader names (the user, 2026-12-05:
 *     "upload multiple file against activity … configured here", "… anything");
 *   - beside them the form preview — the spec of what its progress form asks, in order, or a mini
 *     working test of it (settings-activity-preview.tsx).
 *
 * Saving writes this activity into the project's list (appending a new one, whose key is made from
 * its name then) and leaves the others as they were saved. An activity the project added can be
 * deleted here; a standard one can only be switched off.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Camera, Check, Layers, Loader2, MapPin, MessageSquareText, Plus, Trash2, type LucideIcon } from "lucide-react";
import {
  activityAllowsHold,
  makeTowerConfigKey,
  projectFormUse,
  towerFieldSetting,
  validateTowerProgressSettings,
  TOWER_ACTIVITY_ACCENTS,
  TOWER_FIELD_USE_LABELS,
  TOWER_FIELD_USES,
  TOWER_RECORDING_MODE_LABELS,
  TOWER_RECORDING_MODES,
  TOWER_UPDATE_FORM_PARTS,
  type TowerActivityConfig,
  type TowerProgressSettings,
  type TowerUpdateFormPart,
} from "@/lib/project-management-tower-progress";
import { saveTowerProgressSettings } from "@/lib/project-management-tower-service";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useTowerProgress } from "./tower-progress-provider";
import { TowerProgressHero, TowerProgressShell } from "./tower-progress-ui";
import {
  cloneSettingsValue,
  guardLeave,
  SettingsPageFrame,
  towerSettingsArea,
  towerSettingsHref,
  useTowerSettingsPart,
  type TowerSettingsPart,
} from "./settings-editor";
import {
  ACCENT_NAMES,
  ACCENTS,
  AS_PROJECT,
  blankActivity,
  DocumentSlotsEditor,
  normaliseActivity,
  PhotoSlotsEditor,
  styleSteps,
  withFormPart,
} from "./settings-activities";
import { ConfirmRemoveDialog, CustomFieldListEditor, SettingsPill } from "./settings-parts";
import { ActivityFormPreview } from "./settings-activity-preview";
import { ACCENT_HEX } from "./pictorial-shared";
import { ConfigCard, ConfigRow, Segmented } from "./settings-compact";

const NEW_KEY = "new";

/** The part this page edits: one activity, found by key (or a blank one for `new`). */
function activityPart(key: string): TowerSettingsPart<TowerActivityConfig> {
  return {
    read: (settings) => {
      if (key === NEW_KEY) return blankActivity(settings.activities);
      const found = settings.activities.find((activity) => activity.key === key);
      return found ? cloneSettingsValue(found) : undefined;
    },
    normalise: normaliseActivity,
    keys: ["activities"],
    merge: (settings, activity) => {
      const exists = Boolean(activity.key) && settings.activities.some((entry) => entry.key === activity.key);
      return {
        ...settings,
        activities: exists
          ? settings.activities.map((entry) => (entry.key === activity.key ? activity : entry))
          : [...settings.activities, activity],
      };
    },
    owns: (issue, activity) =>
      issue.field === "activities" ||
      issue.field === activity.key ||
      activity.fields.some((field) => field.id === issue.field),
    // A new activity gets its permanent key from its name when it is first saved.
    prepare: (activity, settings) =>
      activity.key
        ? activity
        : {
            ...activity,
            key: makeTowerConfigKey(
              "c",
              activity.label,
              settings.activities.map((entry) => entry.key),
            ),
          },
  };
}

const PART_ICONS: Record<TowerUpdateFormPart, LucideIcon> = {
  gps: MapPin,
  photos: Camera,
  remarks: MessageSquareText,
};

/** What each standard part is, in the mock-up's "Field behaviour" column. */
const PART_DETAIL: Record<TowerUpdateFormPart, string> = {
  gps: "Capture GPS button",
  photos: "Photo upload slots, set in Photographs below",
  remarks: "Free-text notes and hindrances",
};

/* ── The page ───────────────────────────────────────────────────────────────────────────────── */

export function ActivityEditorView({ activityKey }: { activityKey: string }) {
  const { mappingId, settings, project, actor, reload } = useTowerProgress();
  const router = useRouter();
  const { toast } = useToast();
  /** Set the moment a new activity is written, so the page keeps it while the address catches up. */
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const key = createdKey ?? activityKey;
  const isNew = key === NEW_KEY;
  const part = useMemo(() => activityPart(key), [key]);
  const editor = useTowerSettingsPart(part);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  /** Where the switcher was about to go when there were unsaved changes. */
  const [leavingTo, setLeavingTo] = useState<string | null>(null);

  const listHref = towerSettingsHref(mappingId, "activities");
  const area = towerSettingsArea("activities");
  const activity = editor.draft;

  const savedFieldIds = useMemo(
    () =>
      new Set(
        settings.activities.find((entry) => entry.key === key)?.fields.map((field) => field.id) ?? [],
      ),
    [settings, key],
  );
  const takenFieldIds = useMemo(
    () => [
      ...settings.towerFields.map((field) => field.id),
      ...settings.activities.flatMap((entry) => entry.fields.map((field) => field.id)),
      ...(activity?.fields.map((field) => field.id) ?? []),
    ],
    [settings, activity],
  );
  const takenKinds = useMemo(
    () => [
      ...settings.activities.flatMap((entry) => entry.photoSlots.map((slot) => slot.kind)),
      ...(activity?.photoSlots.map((slot) => slot.kind) ?? []),
    ],
    [settings, activity],
  );
  const takenDocumentIds = useMemo(
    () => [
      ...settings.activities.flatMap((entry) => (entry.documentSlots ?? []).map((slot) => slot.id)),
      ...(activity?.documentSlots ?? []).map((slot) => slot.id),
    ],
    [settings, activity],
  );

  if (!activity) {
    return (
      <TowerProgressShell>
        <TowerProgressHero
          title="Activity not found"
          icon={Layers}
          band={area.band}
          backTo={listHref}
          crumbs={[
            { label: "Settings", href: towerSettingsHref(mappingId) },
            { label: "Activities", href: listHref },
          ]}
        />
        <Card>
          <CardContent className="space-y-3 p-6 text-sm">
            <p>This activity is not on the project&apos;s list — it may have been deleted.</p>
            <Button asChild variant="outline">
              <Link href={listHref}>Back to Activities</Link>
            </Button>
          </CardContent>
        </Card>
      </TowerProgressShell>
    );
  }

  const { disabled, canEdit } = editor;
  const patch = (next: Partial<TowerActivityConfig>) => editor.setDraft((current) => ({ ...current, ...next }));
  const custom = activity.key.startsWith("c-");
  const nameError = editor.errorKeys.has(activity.key);
  const ownPhotos = activity.form.photos;
  const photosUse = ownPhotos ?? projectFormUse("photos", settings);
  const documentSlots = activity.documentSlots ?? [];
  const requiredDocuments = documentSlots.filter((slot) => slot.required).length;
  const otherDocuments = activity.otherDocuments === true;
  const holdOn = activityAllowsHold(activity);
  // The update form's reason box as the project names it (Settings › Field control).
  const reasonLabel = towerFieldSetting(settings.fieldControl, "update", "reason").label;
  const position = settings.activities.findIndex((entry) => entry.key === activity.key);
  const number = isNew ? settings.activities.length + 1 : position + 1;
  const colour = ACCENT_HEX[activity.accent] ?? "#475569";
  const title = isNew ? "New activity" : activity.label.trim() || "Untitled activity";

  const handleSave = async () => {
    const saved = await editor.save({
      afterWrite: (written) => {
        if (isNew) setCreatedKey(written.key);
      },
    });
    if (saved && activityKey === NEW_KEY) {
      router.replace(towerSettingsHref(mappingId, `activities/${saved.key}`));
    }
  };

  const handleDelete = async () => {
    setConfirmDelete(false);
    if (!project || !actor) return;
    const next: TowerProgressSettings = {
      ...settings,
      activities: settings.activities.filter((entry) => entry.key !== activity.key),
    };
    const problem = validateTowerProgressSettings(next).find((issue) => issue.field === "activities");
    if (problem) {
      toast({ title: "Not deleted", description: problem.message, variant: "destructive" });
      return;
    }
    setIsDeleting(true);
    try {
      await saveTowerProgressSettings(project, next, actor, { only: ["activities"] });
      toast({ title: `${activity.label || "Activity"} deleted` });
      await reload();
      router.replace(listHref);
    } catch (error) {
      console.error("Failed to delete the activity:", error);
      toast({ title: "Delete failed", description: "The activity could not be deleted.", variant: "destructive" });
    } finally {
      setIsDeleting(false);
    }
  };

  /** The mock-up's activity pills: every saved activity one click away, asking before unsaved changes go. */
  const switcher = (
    <>
      {settings.activities.map((entry, index) => {
        const href = towerSettingsHref(mappingId, `activities/${entry.key}`);
        const active = entry.key === activity.key;
        return (
          <Link
            key={entry.key}
            href={href}
            onClick={guardLeave(editor.isDirty, href, setLeavingTo)}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex shrink-0 items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-semibold transition",
              active ? "bg-white text-slate-900 shadow-sm" : "bg-white/10 text-white/85 hover:bg-white/20",
              !entry.enabled && !active && "opacity-60",
            )}
            title={entry.enabled ? entry.label : `${entry.label} (switched off)`}
          >
            <span
              className="flex h-3.5 w-3.5 items-center justify-center rounded-full text-[9px] font-bold text-white"
              style={{ backgroundColor: ACCENT_HEX[entry.accent] ?? "#475569" }}
              aria-hidden="true"
            >
              {index + 1}
            </span>
            {entry.label || "Untitled"}
          </Link>
        );
      })}
      {canEdit && !isNew ? (
        <Link
          href={towerSettingsHref(mappingId, "activities/new")}
          onClick={guardLeave(editor.isDirty, towerSettingsHref(mappingId, "activities/new"), setLeavingTo)}
          className="flex shrink-0 items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-white/85 transition hover:bg-white/20"
          aria-label="Add an activity"
          title="Add an activity"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          New
        </Link>
      ) : null}
    </>
  );

  return (
    <SettingsPageFrame
      title={title}
      icon={Layers}
      band={area.band}
      backTo={listHref}
      crumbs={[{ label: "Activities", href: listHref }]}
      editor={editor}
      onSave={() => void handleSave()}
      compact={{ switcher }}
    >
      <div className="grid grid-cols-1 items-start gap-2.5 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0 space-y-2.5">
          {/* ── Table A · the activity ── */}
          <ConfigCard
            title="Activity configuration"
            badge={
              <span
                className="keep-light flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white"
                style={{ backgroundColor: colour }}
                aria-hidden="true"
              >
                {number}
              </span>
            }
            note={
              <span className="flex items-center gap-2">
                {isNew ? "Added at the end of the list" : `Number ${number} of ${settings.activities.length}`}
                {custom ? <SettingsPill tone="success">Added</SettingsPill> : !isNew ? <SettingsPill>Standard</SettingsPill> : null}
              </span>
            }
          >
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full min-w-[540px] text-[12.5px]">
                <tbody>
                  <ConfigRow label={<>Name &amp; heading <span className="text-destructive">*</span></>}>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <label className="flex min-w-0 items-center gap-1.5">
                        <span className="w-12 shrink-0 text-[10px] font-semibold uppercase text-muted-foreground">Name</span>
                        <Input
                          id="activity-label"
                          value={activity.label}
                          disabled={disabled}
                          maxLength={120}
                          placeholder="e.g. Stub setting, Testing"
                          autoFocus={isNew}
                          onChange={(event) => patch({ label: event.target.value })}
                          className={cn("h-7 min-w-0 text-[12.5px] font-medium", nameError && "border-destructive")}
                        />
                      </label>
                      <label className="flex min-w-0 items-center gap-1.5">
                        <span className="flex w-16 shrink-0 items-center gap-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
                          Heading
                          <InfoTip label="About the register heading">
                            The column heading on the tower register and other tight spaces. Leave it blank
                            to use the name.
                          </InfoTip>
                        </span>
                        <Input
                          id="activity-short"
                          value={activity.shortLabel}
                          disabled={disabled}
                          maxLength={40}
                          placeholder={activity.label.trim().slice(0, 40) || "Same as the name"}
                          onChange={(event) => patch({ shortLabel: event.target.value })}
                          className="h-7 min-w-0 text-[12.5px] font-medium"
                        />
                      </label>
                    </div>
                  </ConfigRow>

                  <ConfigRow
                    label="Counted by & status"
                    tip={
                      <InfoTip label="About how an activity is counted">
                        Per tower: once for every tower. Per span: once for every span between two towers
                        (one fewer than the towers), recorded on the tower at the near end, with the metres
                        completed — for stringing-type work. Switched off, the activity is hidden everywhere
                        and left out of progress; what was recorded for it is kept and comes back when it is
                        switched on again.
                      </InfoTip>
                    }
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <Segmented
                        label="Counted"
                        value={activity.measure}
                        disabled={disabled}
                        onChange={(measure) => patch({ measure })}
                        options={[
                          { value: "tower", label: "Per tower" },
                          { value: "span", label: "Per span (metres)" },
                        ]}
                      />
                      <label
                        className={cn(
                          "flex items-center gap-2 rounded-md px-1 text-[11px] font-medium text-muted-foreground",
                          editor.errorKeys.has("activities") && "ring-1 ring-destructive",
                        )}
                      >
                        Switched on:
                        <Switch
                          checked={activity.enabled}
                          disabled={disabled}
                          onCheckedChange={(enabled) => patch({ enabled })}
                          aria-label="Switched on"
                        />
                        <span className={cn("w-7 font-bold", activity.enabled ? "text-emerald-700" : "text-muted-foreground")}>
                          {activity.enabled ? "On" : "Off"}
                        </span>
                      </label>
                    </div>
                  </ConfigRow>

                  <ConfigRow label="Colour">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Colour">
                        {ACCENTS.map((accent) => {
                          const selected = activity.accent === accent;
                          return (
                            <button
                              key={accent}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              aria-label={ACCENT_NAMES[accent]}
                              title={ACCENT_NAMES[accent]}
                              disabled={disabled}
                              onClick={() => patch({ accent })}
                              className={cn(
                                "keep-light flex h-5 w-5 items-center justify-center rounded-full bg-gradient-to-br ring-offset-1 ring-offset-background transition disabled:cursor-not-allowed",
                                TOWER_ACTIVITY_ACCENTS[accent],
                                selected ? "scale-110 ring-2 ring-foreground" : "opacity-90 hover:scale-110",
                              )}
                            >
                              {selected ? <Check className="h-3 w-3 text-white" aria-hidden="true" /> : null}
                            </button>
                          );
                        })}
                      </div>
                      <span className="hidden font-mono text-[11px] text-muted-foreground sm:inline">
                        {ACCENT_NAMES[activity.accent]} · {colour}
                      </span>
                    </div>
                  </ConfigRow>

                  <ConfigRow
                    label="Recording style"
                    tip={
                      <InfoTip label="About recording styles">
                        Which steps its progress form offers. Every activity counts the same towards a
                        tower&apos;s progress — a completed one its full share, one in progress half. A
                        mistaken step can be taken back from the progress form.
                      </InfoTip>
                    }
                  >
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3" role="radiogroup" aria-label="Recording style">
                      {TOWER_RECORDING_MODES.map((mode) => {
                        const selected = activity.recording === mode;
                        return (
                          <button
                            key={mode}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            disabled={disabled}
                            onClick={() => patch({ recording: mode })}
                            title={TOWER_RECORDING_MODE_LABELS[mode].hint}
                            className={cn(
                              "flex min-w-0 items-center gap-2 rounded border px-2.5 py-1.5 text-left transition-colors disabled:cursor-not-allowed",
                              selected
                                ? "border-amber-400 bg-amber-50 ring-1 ring-amber-400/40"
                                : "border-border/60 hover:bg-muted/50",
                            )}
                          >
                            <span
                              className={cn(
                                "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border",
                                selected ? "border-amber-600 bg-amber-600" : "border-muted-foreground/40",
                              )}
                              aria-hidden="true"
                            >
                              {selected ? <span className="h-1.5 w-1.5 rounded-full bg-white" /> : null}
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate text-[11.5px] font-bold leading-tight">
                                {TOWER_RECORDING_MODE_LABELS[mode].label}
                              </span>
                              <span className="block truncate text-[10px] text-muted-foreground">
                                {styleSteps(mode, activity.allowHold ?? mode === "full")}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </ConfigRow>

                  {/* Hold, whatever the recording style (the user, 2026-12-05: "configure … hold in
                      activities"; asked, "Only a Hold switch"). */}
                  <ConfigRow
                    label="Hold"
                    tip={
                      <InfoTip label="About Hold">
                        On: the progress form can put this activity on Hold, and asks for the{" "}
                        {reasonLabel.toLowerCase()} — the hindrance holding it up. From Hold it goes
                        back to work{activity.recording === "completeOnly" ? ", or straight to Completed" : ""}.
                        Full status has Hold unless it is switched off here; the other styles have it
                        only when it is switched on. A tower already on Hold can always move on. The{" "}
                        {reasonLabel.toLowerCase()} box is renamed in Field control.
                      </InfoTip>
                    }
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11.5px] text-muted-foreground">
                        {holdOn ? `Offered on the progress form, with the ${reasonLabel.toLowerCase()}` : "Not offered"}
                        {activity.allowHold === undefined ? " · as the recording style" : ""}
                      </span>
                      <span className="flex items-center gap-2 text-[11px] font-medium text-muted-foreground">
                        <Switch
                          checked={holdOn}
                          disabled={disabled}
                          onCheckedChange={(value) => patch({ allowHold: value })}
                          aria-label="Hold: offered on the progress form"
                        />
                        <span className={cn("w-7 font-bold", holdOn ? "text-emerald-700" : "text-muted-foreground")}>
                          {holdOn ? "On" : "Off"}
                        </span>
                      </span>
                    </div>
                  </ConfigRow>
                </tbody>
              </table>
            </div>
          </ConfigCard>

          {/* ── Table B · standard form controls ── */}
          <ConfigCard
            title="Standard form controls"
            note="What its progress form shows, and what must be filled"
            tip={
              <InfoTip label="About the progress form">
                &ldquo;As project&rdquo; follows Settings › General (location fix, photographs) and Field
                control (remarks). Required photographs are the slots marked required below; optional or
                hidden photographs never stop a completion or flag the tower. The status and progress
                date are always asked — with the length completed for per-span work, and a reason for
                hold, blocked or rejected.
              </InfoTip>
            }
          >
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full min-w-[600px] text-[12.5px]">
                <thead className="bg-muted/50">
                  <tr className="border-b border-border/60 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="w-40 px-2.5 py-1.5">Form control</th>
                    <th scope="col" className="px-2.5 py-1.5">Field behaviour</th>
                    <th scope="col" className="px-2.5 py-1.5 text-right">Requirement rule</th>
                  </tr>
                </thead>
                <tbody>
                  {TOWER_UPDATE_FORM_PARTS.map((formPart) => {
                    const Icon = PART_ICONS[formPart.key];
                    const own = activity.form[formPart.key];
                    const projectUse = projectFormUse(formPart.key, settings);
                    return (
                      <tr key={formPart.key} className="border-b border-border/60 last:border-0">
                        <td className="px-2.5 py-1.5 font-semibold">
                          <span className="flex items-center gap-1.5">
                            <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            {formPart.label}
                          </span>
                        </td>
                        <td className="px-2.5 py-1.5 text-[11.5px] text-muted-foreground">{PART_DETAIL[formPart.key]}</td>
                        <td className="px-2.5 py-1.5 text-right">
                          <Segmented
                            label={formPart.label}
                            value={own ?? AS_PROJECT}
                            disabled={disabled}
                            onChange={(value) => patch({ form: withFormPart(activity.form, formPart.key, value) })}
                            options={[
                              { value: AS_PROJECT, label: `As project (${TOWER_FIELD_USE_LABELS[projectUse].toLowerCase()})` },
                              ...TOWER_FIELD_USES.map((use) => ({ value: use, label: TOWER_FIELD_USE_LABELS[use] })),
                            ]}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </ConfigCard>

          {/* ── Tables C1 and C2 · photographs and extra fields, side by side ── */}
          <div className="grid grid-cols-1 items-start gap-2.5 xl:grid-cols-2">
            <ConfigCard
              title="Photographs"
              note={`${activity.photoSlots.length} slot${activity.photoSlots.length === 1 ? "" : "s"}`}
              tip={
                <InfoTip label="About photograph slots">
                  A required photograph must be uploaded before the activity can be marked complete —
                  or, when the project only warns, the tower is flagged in the No Photo Evidence report
                  until it is. Renaming a slot keeps the photographs already taken in it.
                </InfoTip>
              }
            >
              {photosUse === "hidden" ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
                  <span>
                    <strong>Site photographs is hidden</strong> — none of these is asked for.
                  </span>
                  {!disabled ? (
                    <Button
                      type="button"
                      size="sm"
                      className="h-6 bg-amber-600 px-2 text-[11px] text-white hover:bg-amber-700"
                      onClick={() => patch({ form: withFormPart(activity.form, "photos", "optional") })}
                    >
                      Enable
                    </Button>
                  ) : null}
                </div>
              ) : photosUse === "optional" ? (
                <p className="border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-900">
                  Site photographs is optional, so none of these is required.
                </p>
              ) : null}
              <PhotoSlotsEditor
                idPrefix="activity"
                slots={activity.photoSlots}
                disabled={disabled}
                takenKinds={takenKinds}
                onChange={(photoSlots) => patch({ photoSlots })}
              />
            </ConfigCard>

            <ConfigCard
              title="Extra form fields"
              note={`${activity.fields.length} field${activity.fields.length === 1 ? "" : "s"}`}
              tip={
                <InfoTip label="About extra form fields">
                  A concrete volume on a foundation, a drum number on stringing. Each update records its
                  own values; the tower shows the latest one. The ⋯ button holds a field&apos;s choices,
                  unit, on/off, report column and order.
                </InfoTip>
              }
            >
              <CustomFieldListEditor
                idPrefix="activity-field"
                fields={activity.fields}
                disabled={disabled}
                savedIds={savedFieldIds}
                takenIds={takenFieldIds}
                errorIds={editor.errorKeys}
                registerLabel="Show in activity report"
                registerTip="Adds the field as a column on this activity's report."
                emptyText="No extra fields — standard fields only."
                layout="compact"
                onChange={(fields) => patch({ fields })}
              />
            </ConfigCard>
          </div>

          {/* ── Table D · documents: names set here, plus any the uploader names (Other) ── */}
          <ConfigCard
            title="Documents"
            note={
              [
                documentSlots.length
                  ? `${documentSlots.length} name${documentSlots.length === 1 ? "" : "s"} · several files each`
                  : "",
                requiredDocuments ? `${requiredDocuments} required` : "",
                otherDocuments ? "Other on" : "",
              ]
                .filter(Boolean)
                .join(" · ") || "None"
            }
            tip={
              <InfoTip label="About documents">
                The papers its progress form asks for — a payment copy, a ROW certificate, anything —
                each by its own name, taking several files with every update, of the kinds chosen
                under Files. A required one needs at least one file before the activity can be
                completed; files attached on earlier updates count. With Other documents on, the form
                also takes files under a name the person uploading types. The files are listed on the
                tower&apos;s page and this activity&apos;s page. Removing a name keeps the files
                already attached.
              </InfoTip>
            }
          >
            <DocumentSlotsEditor
              idPrefix="activity"
              slots={documentSlots}
              disabled={disabled}
              takenIds={takenDocumentIds}
              onChange={(next) => patch({ documentSlots: next })}
            />
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-3 py-2 text-[12px]">
              <span className="flex min-w-0 items-center gap-1.5 font-semibold">
                Other documents
                <InfoTip label="About other documents">
                  The progress form also offers an Other upload, where the person uploading types the
                  document&apos;s name — for papers not listed above. Never required.
                </InfoTip>
              </span>
              <span className="flex items-center gap-2 text-[11px] font-medium text-muted-foreground">
                Uploader names them
                <Switch
                  checked={otherDocuments}
                  disabled={disabled}
                  onCheckedChange={(value) => patch({ otherDocuments: value })}
                  aria-label="Other documents: the person uploading names them"
                />
                <span className={cn("w-7 font-bold", otherDocuments ? "text-emerald-700" : "text-muted-foreground")}>
                  {otherDocuments ? "On" : "Off"}
                </span>
              </span>
            </div>
          </ConfigCard>

          {custom && !isNew && canEdit ? (
            <ConfigCard title="Delete activity">
              <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                <p className="min-w-0 flex-1 basis-[14rem] text-[12px] text-muted-foreground">
                  It leaves the register, forms, dashboard and reports. Progress and photographs already
                  recorded for it are kept, but hidden. To hide it without deleting it, switch it off.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px] text-destructive"
                  disabled={isDeleting || editor.isSaving}
                  onClick={() => setConfirmDelete(true)}
                >
                  {isDeleting ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Trash2 className="mr-1.5 h-3.5 w-3.5" />}
                  Delete activity
                </Button>
              </div>
            </ConfigCard>
          ) : null}
        </div>

        <aside className="min-w-0 lg:sticky lg:top-4 lg:self-start">
          <ActivityFormPreview activity={activity} settings={settings} />
        </aside>
      </div>

      <ConfirmRemoveDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete “${activity.label || "this activity"}”?`}
        confirmLabel="Delete activity"
        description={
          <>
            It leaves the register, forms, dashboard and reports straight away. Progress and photographs
            already recorded for it are kept, but hidden. To hide it without deleting it, switch it off
            instead.
          </>
        }
        onConfirm={() => void handleDelete()}
      />

      <ConfirmRemoveDialog
        open={Boolean(leavingTo)}
        onOpenChange={(open) => !open && setLeavingTo(null)}
        title="Leave without saving?"
        confirmLabel="Leave"
        description={<>Your changes to {activity.label.trim() || "this activity"} are not saved yet.</>}
        onConfirm={() => {
          const target = leavingTo;
          setLeavingTo(null);
          if (target) router.push(target);
        }}
      />
    </SettingsPageFrame>
  );
}
