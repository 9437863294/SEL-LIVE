"use client";

/**
 * Settings › Activities › one activity (`/settings/activities/{key}`, or `/new` to add one): every
 * setting of one activity on a page of its own, in cards — its basics, its recording style, which
 * standard parts its progress form shows or requires, its photographs and its own fields — with a
 * preview beside them (sticky on a wide screen) of exactly what its progress form will ask, in order
 * (the user, 2026-12-02: "this must configure able like what fields i want where").
 *
 * Saving writes this activity into the project's list (appending a new one, whose key is made from
 * its name then) and leaves the others as they were saved. An activity the project added can be
 * deleted here; a standard one can only be switched off.
 */

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarDays,
  Camera,
  ClipboardList,
  Eye,
  Layers,
  ListChecks,
  ListPlus,
  Loader2,
  MapPin,
  MessageSquareText,
  Ruler,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import {
  makeTowerConfigKey,
  projectFormUse,
  towerFieldSetting,
  validateTowerProgressSettings,
  TOWER_ACTIVITY_ACCENTS,
  TOWER_CUSTOM_FIELD_TYPE_LABELS,
  towerFieldsForActivity,
  TOWER_FIELD_USE_LABELS,
  TOWER_FIELD_USES,
  TOWER_RECORDING_MODE_LABELS,
  TOWER_RECORDING_MODES,
  TOWER_UPDATE_FORM_PARTS,
  type TowerActivityConfig,
  type TowerFieldUse,
  type TowerProgressSettings,
  type TowerUpdateFormPart,
} from "@/lib/project-management-tower-progress";
import { saveTowerProgressSettings } from "@/lib/project-management-tower-service";
import { DprReportCard } from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useTowerProgress } from "./tower-progress-provider";
import { TowerProgressHero, TowerProgressShell } from "./tower-progress-ui";
import {
  cloneSettingsValue,
  SettingsPageFrame,
  towerSettingsArea,
  towerSettingsHref,
  useTowerSettingsPart,
  type TowerSettingsPart,
} from "./settings-editor";
import {
  ACCENT_NAMES,
  ACCENTS,
  ActivityNumberChip,
  AS_PROJECT,
  blankActivity,
  normaliseActivity,
  PhotoSlotsEditor,
  STYLE_STEPS,
  withFormPart,
} from "./settings-activities";
import { ConfirmRemoveDialog, CustomFieldListEditor, SettingsPill, SettingsSwitchRow } from "./settings-parts";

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
  const position = settings.activities.findIndex((entry) => entry.key === activity.key);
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

  return (
    <SettingsPageFrame
      title={title}
      icon={Layers}
      band={area.band}
      backTo={listHref}
      crumbs={[{ label: "Activities", href: listHref }]}
      editor={editor}
      onSave={() => void handleSave()}
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="min-w-0 space-y-4">
          {/* ── Basics ── */}
          <DprReportCard
            icon={Layers}
            colours={area.colours}
            title="Basics"
            subtitle={isNew ? "Added at the end of the list" : `Number ${position + 1} of ${settings.activities.length}`}
            aside={
              <span className="flex items-center gap-2">
                <ActivityNumberChip
                  activity={activity}
                  number={isNew ? settings.activities.length + 1 : position + 1}
                  className="h-7 w-7 rounded-lg text-xs"
                />
                {custom ? <SettingsPill tone="success">Added</SettingsPill> : !isNew ? <SettingsPill>Standard</SettingsPill> : null}
              </span>
            }
          >
            <div className="space-y-4 px-4 py-4 sm:px-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="activity-label" className="text-xs font-semibold">
                    Name *
                  </Label>
                  <Input
                    id="activity-label"
                    value={activity.label}
                    disabled={disabled}
                    maxLength={120}
                    placeholder="e.g. Stub setting, Testing"
                    autoFocus={isNew}
                    onChange={(event) => patch({ label: event.target.value })}
                    className={cn("h-10", nameError && "border-destructive")}
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <Label htmlFor="activity-short" className="text-xs font-semibold">
                      Register heading
                    </Label>
                    <InfoTip label="About the register heading">
                      The column heading on the tower register and other tight spaces. Leave it blank to
                      use the name.
                    </InfoTip>
                  </div>
                  <Input
                    id="activity-short"
                    value={activity.shortLabel}
                    disabled={disabled}
                    maxLength={40}
                    placeholder={activity.label.trim().slice(0, 40) || "Same as the name"}
                    onChange={(event) => patch({ shortLabel: event.target.value })}
                    className="h-10"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-semibold">Counted</span>
                    <InfoTip label="About how an activity is counted">
                      Per tower: once for every tower. Per span: once for every span between two towers
                      (one fewer than the towers), recorded on the tower at the near end, with the metres
                      completed — for stringing-type work.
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
                        onClick={() => patch({ measure })}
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
                        onClick={() => patch({ accent })}
                        className={cn(
                          "keep-light h-8 w-8 rounded-lg bg-gradient-to-br ring-offset-2 ring-offset-background transition disabled:cursor-not-allowed",
                          TOWER_ACTIVITY_ACCENTS[accent],
                          activity.accent === accent ? "ring-2 ring-foreground" : "hover:opacity-80",
                        )}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <SettingsSwitchRow
                id="activity-enabled"
                label="Switched on"
                tip="Off: the activity is hidden everywhere and left out of progress. What was recorded for it is kept, and comes back when it is switched on again."
                checked={activity.enabled}
                onChange={(enabled) => patch({ enabled })}
                disabled={disabled}
                className={cn(editor.errorKeys.has("activities") && "border-destructive")}
              />
            </div>
          </DprReportCard>

          {/* ── Recording style ── */}
          <DprReportCard
            icon={ListChecks}
            colours={["#fcd34d", "#d97706"]}
            title="Recording style"
            subtitle="Which steps its progress form offers"
            aside={
              <InfoTip label="About recording styles">
                Every activity counts the same towards a tower&apos;s progress — a completed one its full
                share, one in progress half. A mistaken step can be taken back from the progress form.
              </InfoTip>
            }
          >
            <div className="grid grid-cols-1 gap-3 px-4 py-4 sm:grid-cols-3 sm:px-5" role="radiogroup" aria-label="Recording style">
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
                    className={cn(
                      "flex min-w-0 flex-col items-start gap-1.5 rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed",
                      selected ? "border-amber-400 bg-amber-50" : "border-border/60 hover:bg-muted/50",
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={cn(
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2",
                          selected ? "border-amber-600" : "border-muted-foreground/40",
                        )}
                        aria-hidden="true"
                      >
                        {selected ? <span className="h-2 w-2 rounded-full bg-amber-600" /> : null}
                      </span>
                      <span className="text-sm font-bold">{TOWER_RECORDING_MODE_LABELS[mode].label}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">{TOWER_RECORDING_MODE_LABELS[mode].hint}</span>
                    <span className="text-[11px] font-semibold text-foreground/80">{STYLE_STEPS[mode]}</span>
                  </button>
                );
              })}
            </div>
          </DprReportCard>

          {/* ── Progress form ── */}
          <DprReportCard
            icon={ClipboardList}
            colours={["#7dd3fc", "#0284c7"]}
            title="Progress form"
            subtitle="Which standard parts it shows, and which must be filled"
            aside={
              <InfoTip label="About the progress form">
                &ldquo;As project&rdquo; follows Settings › General (location fix, photographs) and Field
                control (remarks). Required photographs are the slots marked required below; optional or
                hidden photographs never stop a completion or flag the tower. The status and progress
                date are always asked — with the length completed for per-span work, and a reason for
                hold, blocked or rejected.
              </InfoTip>
            }
          >
            <ul className="divide-y divide-border/60">
              {TOWER_UPDATE_FORM_PARTS.map((formPart) => {
                const Icon = PART_ICONS[formPart.key];
                const own = activity.form[formPart.key];
                const projectUse = projectFormUse(formPart.key, settings);
                const options: Array<{ value: string; label: string }> = [
                  { value: AS_PROJECT, label: `As project (${TOWER_FIELD_USE_LABELS[projectUse].toLowerCase()})` },
                  ...TOWER_FIELD_USES.map((use) => ({ value: use, label: TOWER_FIELD_USE_LABELS[use] })),
                ];
                const current = own ?? AS_PROJECT;
                return (
                  <li key={formPart.key} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
                    <span className="flex min-w-0 flex-1 basis-[9rem] items-center gap-2 text-sm font-semibold">
                      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      {formPart.label}
                    </span>
                    <div
                      className="flex flex-wrap gap-1 rounded-xl border border-border/60 p-1"
                      role="radiogroup"
                      aria-label={formPart.label}
                    >
                      {options.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={current === option.value}
                          disabled={disabled}
                          onClick={() => patch({ form: withFormPart(activity.form, formPart.key, option.value) })}
                          className={cn(
                            "rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors disabled:cursor-not-allowed",
                            current === option.value
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:bg-muted",
                          )}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                  </li>
                );
              })}
            </ul>
          </DprReportCard>

          {/* ── Photographs ── */}
          <DprReportCard
            icon={Camera}
            colours={["#fda4af", "#e11d48"]}
            title="Photographs"
            subtitle="The photographs its progress form offers"
            aside={
              <InfoTip label="About photograph slots">
                A required photograph must be uploaded before the activity can be marked complete — or,
                when the project only warns, the tower is flagged in the No Photo Evidence report until it
                is. Renaming a slot keeps the photographs already taken in it.
              </InfoTip>
            }
          >
            <div className="space-y-2 px-4 py-4 sm:px-5">
              {ownPhotos === "hidden" || ownPhotos === "optional" ? (
                <p className="text-xs font-semibold text-amber-700">
                  Site photographs is {TOWER_FIELD_USE_LABELS[ownPhotos].toLowerCase()} in the progress
                  form above, so none of these is required — the Required switches count only when it is
                  Required or As project.
                </p>
              ) : null}
              <PhotoSlotsEditor
                idPrefix="activity"
                slots={activity.photoSlots}
                disabled={disabled}
                takenKinds={takenKinds}
                onChange={(photoSlots) => patch({ photoSlots })}
              />
            </div>
          </DprReportCard>

          {/* ── Its own fields ── */}
          <DprReportCard
            icon={ListPlus}
            colours={["#c4b5fd", "#7c3aed"]}
            title="Progress form fields"
            subtitle="Extra fields its progress update asks for"
            aside={
              <InfoTip label="About progress form fields">
                A concrete volume on a foundation, a drum number on stringing. Each update records its
                own values; the tower shows the latest one.
              </InfoTip>
            }
          >
            <div className="px-4 py-4 sm:px-5">
              <CustomFieldListEditor
                idPrefix="activity-field"
                fields={activity.fields}
                disabled={disabled}
                savedIds={savedFieldIds}
                takenIds={takenFieldIds}
                errorIds={editor.errorKeys}
                registerLabel="Show in activity report"
                registerTip="Adds the field as a column on this activity's report."
                emptyText="No extra fields — the form asks for the status, date, remarks and photographs."
                layout="table"
                onChange={(fields) => patch({ fields })}
              />
            </div>
          </DprReportCard>

          {custom && !isNew && canEdit ? (
            <DprReportCard icon={Trash2} colours={["#fda4af", "#be123c"]} title="Delete activity">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-5">
                <p className="min-w-0 flex-1 basis-[14rem] text-sm text-muted-foreground">
                  It leaves the register, forms, dashboard and reports. Progress and photographs already
                  recorded for it are kept, but hidden. To hide it without deleting it, switch it off.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="text-destructive"
                  disabled={isDeleting || editor.isSaving}
                  onClick={() => setConfirmDelete(true)}
                >
                  {isDeleting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
                  Delete activity
                </Button>
              </div>
            </DprReportCard>
          ) : null}
        </div>

        <aside className="min-w-0 lg:sticky lg:top-4 lg:self-start">
          <FormPreview activity={activity} settings={settings} />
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
    </SettingsPageFrame>
  );
}

/* ── Form preview ───────────────────────────────────────────────────────────────────────────── */

type PreviewUse = TowerFieldUse | "always" | "when";

const PREVIEW_PILL: Record<PreviewUse, { label: string; tone: "neutral" | "warning" | "danger" | "success" | "violet" }> = {
  always: { label: "Always", tone: "danger" },
  required: { label: "Required", tone: "danger" },
  optional: { label: "Optional", tone: "success" },
  hidden: { label: "Hidden", tone: "neutral" },
  when: { label: "When needed", tone: "violet" },
};

interface PreviewRow {
  key: string;
  icon: LucideIcon;
  label: string;
  detail: string;
  use: PreviewUse;
  /** Set by the project rather than by this activity. */
  fromProject?: boolean;
}

/** What the activity's progress form shows, in the order the form shows it. */
function previewRows(activity: TowerActivityConfig, settings: TowerProgressSettings): PreviewRow[] {
  const label = (key: string) => towerFieldSetting(settings.fieldControl, "update", key).label;
  const partUse = (part: TowerUpdateFormPart) => activity.form[part] ?? projectFormUse(part, settings);

  const rows: PreviewRow[] = [
    { key: "status", icon: ListChecks, label: label("status"), detail: STYLE_STEPS[activity.recording], use: "always" },
    { key: "date", icon: CalendarDays, label: label("progressDate"), detail: "The day the work was done", use: "always" },
  ];
  if (activity.measure === "span") {
    rows.push({ key: "quantity", icon: Ruler, label: label("quantityM"), detail: "Needed to complete a span", use: "when" });
  }
  rows.push({
    key: "gps",
    icon: MapPin,
    label: "Location fix",
    detail: partUse("gps") === "required" ? "Captured as the form opens" : "Capture GPS button",
    use: partUse("gps"),
    fromProject: !activity.form.gps,
  });
  if (activity.recording === "full") {
    rows.push({ key: "reason", icon: MessageSquareText, label: label("reason"), detail: "On hold, blocked or rejected", use: "when" });
  }
  rows.push({
    key: "remarks",
    icon: MessageSquareText,
    label: label("remarks"),
    detail: "Free text",
    use: partUse("remarks"),
    fromProject: !activity.form.remarks,
  });
  // Tower fields this update also asks for (Settings › Tower fields), shown before its own fields.
  towerFieldsForActivity(settings.towerFields, activity.key).forEach((field) => {
    rows.push({
      key: `tower-field-${field.id}`,
      icon: ListPlus,
      label: field.label.trim() || "Untitled field",
      detail: `Tower field · ${TOWER_CUSTOM_FIELD_TYPE_LABELS[field.type]}${field.unit ? ` · ${field.unit}` : ""}`,
      use: field.required && field.type !== "checkbox" ? "required" : "optional",
      fromProject: true,
    });
  });
  activity.fields
    .filter((field) => field.enabled)
    .forEach((field) => {
      rows.push({
        key: `field-${field.id}`,
        icon: ListPlus,
        label: field.label.trim() || "Untitled field",
        detail: `${TOWER_CUSTOM_FIELD_TYPE_LABELS[field.type]}${field.unit ? ` · ${field.unit}` : ""}`,
        use: field.required && field.type !== "checkbox" ? "required" : "optional",
      });
    });

  // Site photographs: what is actually asked, once the slots and the evidence rule are applied.
  const ownPhotos = activity.form.photos;
  const required = activity.photoSlots.filter((slot) => slot.required).map((slot) => slot.label.trim() || "Untitled");
  const offered = activity.photoSlots.length;
  let photos: Pick<PreviewRow, "detail" | "use">;
  if (ownPhotos === "hidden") {
    photos = { detail: "Not asked for", use: "hidden" };
  } else if (ownPhotos === "optional" || required.length === 0) {
    photos = { detail: `${offered} slot${offered === 1 ? "" : "s"} offered, none required`, use: "optional" };
  } else if (ownPhotos === "required" || settings.evidenceEnforcement === "block") {
    photos = { detail: `Needed to complete: ${required.join(", ")}`, use: "required" };
  } else {
    photos = { detail: `Tower flagged until uploaded: ${required.join(", ")}`, use: "optional" };
  }
  rows.push({ key: "photos", icon: Camera, label: "Site photographs", ...photos, fromProject: !ownPhotos });
  return rows;
}

function FormPreview({ activity, settings }: { activity: TowerActivityConfig; settings: TowerProgressSettings }) {
  const rows = previewRows(activity, settings);
  const shown = rows.filter((row) => row.use !== "hidden");
  return (
    <DprReportCard
      icon={Eye}
      colours={["#a5b4fc", "#4f46e5"]}
      title="Form preview"
      subtitle={`${activity.label.trim() || "This activity"} · ${shown.length} parts`}
      aside={
        <InfoTip label="About the form preview">
          What the progress form asks for this activity, in the order it asks — updated as you change
          the settings on this page. &ldquo;Project&rdquo; marks a part that follows the project&apos;s own
          setting.
        </InfoTip>
      }
    >
      <ol className="divide-y divide-border/60">
        {rows.map((row) => {
          const Icon = row.icon;
          const pill = PREVIEW_PILL[row.use];
          const hidden = row.use === "hidden";
          // Numbered as the form shows them: a hidden part takes no number.
          const number = shown.indexOf(row) + 1;
          return (
            <li key={row.key} className={cn("flex min-w-0 items-start gap-2.5 px-4 py-2.5", hidden && "bg-muted/30")}>
              <span
                className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-muted text-[10px] font-extrabold tabular-nums text-muted-foreground"
                aria-hidden="true"
              >
                {hidden ? "–" : number}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn("flex items-center gap-1.5 text-sm font-semibold", hidden && "text-muted-foreground line-through")}>
                  <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="truncate">{row.label}</span>
                </span>
                <span className="block text-xs text-muted-foreground">{row.detail}</span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <SettingsPill tone={pill.tone}>{pill.label}</SettingsPill>
                {row.fromProject ? <span className="text-[10px] font-semibold text-muted-foreground">Project</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
    </DprReportCard>
  );
}
