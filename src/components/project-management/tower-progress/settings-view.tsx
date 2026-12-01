"use client";

/**
 * Tower Progress settings, per project — after Daily Progress Settings: a rose headline band
 * carrying Reset and Save, then one tab per part (General, Activities, Tower fields, Field control).
 * The tabs share one form and one save: switching tabs keeps what was typed, a tab with unsaved
 * changes carries an amber dot, one a save was refused for a red dot, and a refused save opens the
 * first tab that needs fixing. The page keeps the open tab in the address (`?tab=`).
 *
 * Everything is one document, `projects/{globalProjectId}/towerProgressSettings/config`, read
 * through `resolveTowerProgressSettings` (so a missing or partial document still yields the standard
 * six activities) and written by `saveTowerProgressSettings`. Saving reloads the workspace, which
 * makes the project's activity list the active one for every screen.
 */

import { Fragment, useMemo, useState } from "react";
import {
  Info,
  Layers,
  ListPlus,
  Loader2,
  Lock,
  RotateCcw,
  Save,
  Settings as SettingsIcon,
  SlidersHorizontal,
  type LucideIcon,
} from "lucide-react";
import {
  TOWER_PROGRESS_PERMISSION_RESOURCE,
  validateTowerProgressSettings,
  type TowerCustomFieldDef,
  type TowerProgressSettings,
} from "@/lib/project-management-tower-progress";
import { saveTowerProgressSettings } from "@/lib/project-management-tower-service";
import { DprMessages } from "@/components/project-management/dpr/dpr-shell";
import { DprReportCard } from "@/components/project-management/dpr/reports-parts";
import { InfoTip } from "@/components/shared/info-tip";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { useTowerProgress } from "./tower-progress-provider";
import {
  HERO_PRIMARY_BUTTON,
  HERO_SECONDARY_BUTTON,
  TowerProgressHero,
  TowerProgressShell,
} from "./tower-progress-ui";
import { ActivitiesSettings } from "./settings-activities";
import { FieldControlSettings, normaliseFieldControl } from "./settings-field-control";
import { GENERAL_SETTINGS_KEYS, GeneralSettings } from "./settings-general";
import { CustomFieldListEditor } from "./settings-parts";

/** The page's tabs, one per part of the settings. */
export type TowerSettingsArea = "general" | "activities" | "fields" | "control";

export const TOWER_SETTINGS_AREAS: ReadonlyArray<{
  id: TowerSettingsArea;
  label: string;
  /** The word shown on a phone, so the strip stays short. */
  short: string;
  icon: LucideIcon;
}> = [
  { id: "general", label: "General", short: "General", icon: SettingsIcon },
  { id: "activities", label: "Activities", short: "Activities", icon: Layers },
  { id: "fields", label: "Tower fields", short: "Fields", icon: ListPlus },
  { id: "control", label: "Field control", short: "Control", icon: SlidersHorizontal },
];

export const isTowerSettingsArea = (value: string | null | undefined): value is TowerSettingsArea =>
  TOWER_SETTINGS_AREAS.some((area) => area.id === value);

const AREA_LABEL = Object.fromEntries(TOWER_SETTINGS_AREAS.map((area) => [area.id, area.label])) as Record<
  TowerSettingsArea,
  string
>;

/** A copy safe to edit: the configuration's arrays and maps are cloned, plain values copied. */
function editableCopy(settings: TowerProgressSettings): TowerProgressSettings {
  const config = JSON.parse(
    JSON.stringify({
      activities: settings.activities,
      towerFields: settings.towerFields,
      fieldControl: settings.fieldControl,
      activityWeights: settings.activityWeights,
    }),
  ) as Pick<TowerProgressSettings, "activities" | "towerFields" | "fieldControl" | "activityWeights">;
  return { ...settings, ...config };
}

const trimFields = (fields: readonly TowerCustomFieldDef[]): TowerCustomFieldDef[] =>
  fields.map((field) => ({ ...field, label: field.label.trim() }));

/** The draft as it is saved: names trimmed, weights only for activities still on the list, field
 *  control reduced to what differs from the defaults. */
function settingsToSave(draft: TowerProgressSettings): TowerProgressSettings {
  const activities = draft.activities.map((activity) => {
    const label = activity.label.trim();
    return {
      ...activity,
      label,
      shortLabel: activity.shortLabel.trim() || label,
      photoSlots: activity.photoSlots.map((slot) => ({ ...slot, label: slot.label.trim() })),
      fields: trimFields(activity.fields),
    };
  });
  const activityWeights = Object.fromEntries(
    activities.map((activity) => [activity.key, Number(draft.activityWeights[activity.key]) || 0]),
  );
  return {
    ...draft,
    watermarkOrganisation: draft.watermarkOrganisation.trim(),
    activities,
    activityWeights,
    towerFields: trimFields(draft.towerFields),
    fieldControl: normaliseFieldControl(draft.fieldControl),
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function TowerSettingsView({
  tab,
  onTabChange,
}: {
  tab: TowerSettingsArea;
  onTabChange: (tab: TowerSettingsArea) => void;
}) {
  const { project, settings, permissions, actor, reload } = useTowerProgress();
  const { toast } = useToast();
  const canEdit = permissions.editSettings;

  const [draft, setDraft] = useState<TowerProgressSettings>(() => editableCopy(settings));
  /**
   * The saved settings the form was last filled from. When a load or a save brings new ones, the
   * form is refilled during render — React's pattern for state derived from a prop — rather than
   * from an effect that would paint the stale form first.
   */
  const [filledFrom, setFilledFrom] = useState<TowerProgressSettings>(settings);
  if (filledFrom !== settings) {
    setFilledFrom(settings);
    setDraft(editableCopy(settings));
  }
  const [isSaving, setIsSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);

  const toSave = useMemo(() => settingsToSave(draft), [draft]);
  const saved = useMemo(() => settingsToSave(settings), [settings]);

  /** Tabs holding a change not saved yet, in tab order. */
  const unsavedAreas = useMemo(() => {
    const changed: Record<TowerSettingsArea, boolean> = {
      general: GENERAL_SETTINGS_KEYS.some((key) => !same(toSave[key], saved[key])),
      activities: !same(toSave.activities, saved.activities) || !same(toSave.activityWeights, saved.activityWeights),
      fields: !same(toSave.towerFields, saved.towerFields),
      control: !same(toSave.fieldControl, saved.fieldControl),
    };
    return TOWER_SETTINGS_AREAS.filter(({ id }) => changed[id]).map(({ id }) => id);
  }, [toSave, saved]);
  const isDirty = unsavedAreas.length > 0;

  const issues = useMemo(() => validateTowerProgressSettings(toSave), [toSave]);
  /** The tab an issue is fixed on. */
  const areaOf = useMemo(() => {
    const activityIds = new Set<string>(["activities", "activityWeights"]);
    draft.activities.forEach((activity) => {
      activityIds.add(activity.key);
      activity.fields.forEach((field) => activityIds.add(field.id));
    });
    const towerFieldIds = new Set(draft.towerFields.map((field) => field.id));
    return (field: string): TowerSettingsArea =>
      activityIds.has(field) ? "activities" : towerFieldIds.has(field) ? "fields" : "general";
  }, [draft.activities, draft.towerFields]);
  const brokenAreas = useMemo(
    () => (showErrors ? new Set(issues.map((issue) => areaOf(issue.field))) : new Set<TowerSettingsArea>()),
    [showErrors, issues, areaOf],
  );
  const errorKeys = useMemo(
    () => (showErrors ? new Set(issues.map((issue) => issue.field)) : new Set<string>()),
    [showErrors, issues],
  );

  const savedTowerFieldIds = useMemo(() => new Set(settings.towerFields.map((field) => field.id)), [settings]);
  const takenFieldIds = useMemo(
    () => [
      ...draft.towerFields.map((field) => field.id),
      ...draft.activities.flatMap((activity) => activity.fields.map((field) => field.id)),
      ...settings.towerFields.map((field) => field.id),
      ...settings.activities.flatMap((activity) => activity.fields.map((field) => field.id)),
    ],
    [draft.towerFields, draft.activities, settings],
  );

  const set = <K extends keyof TowerProgressSettings>(key: K, value: TowerProgressSettings[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const resetForm = () => {
    setDraft(editableCopy(settings));
    setShowErrors(false);
  };

  const handleSave = async () => {
    if (!canEdit) return;
    if (issues.length > 0) {
      setShowErrors(true);
      // Refused over another tab's fields: open the first tab that needs fixing.
      const broken = new Set(issues.map((issue) => areaOf(issue.field)));
      if (!broken.has(tab)) {
        const first = TOWER_SETTINGS_AREAS.find(({ id }) => broken.has(id));
        if (first) onTabChange(first.id);
      }
      return;
    }
    if (!project || !actor) return;
    setIsSaving(true);
    try {
      await saveTowerProgressSettings(project, toSave, actor);
      setShowErrors(false);
      toast({ title: "Tower Progress settings saved" });
      await reload();
    } catch (error) {
      console.error("Failed to save Tower Progress settings:", error);
      toast({
        title: "Save failed",
        description: "The Tower Progress settings could not be saved.",
        variant: "destructive",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const disabled = !canEdit || isSaving;
  const canSave = canEdit && isDirty && !isSaving;
  const errorMessages = issues.map((issue) => `${AREA_LABEL[areaOf(issue.field)]} › ${issue.message}`);

  return (
    <TowerProgressShell>
      <TowerProgressHero
        title="Settings"
        icon={SettingsIcon}
        band="rose"
        actions={
          canEdit ? (
            <>
              <Button className={HERO_SECONDARY_BUTTON} disabled={!canSave} onClick={resetForm}>
                <RotateCcw className="mr-2 h-4 w-4" /> Reset to saved
              </Button>
              <Button className={HERO_PRIMARY_BUTTON} disabled={!canSave} onClick={() => void handleSave()}>
                {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                Save settings
              </Button>
            </>
          ) : undefined
        }
      />

      {!canEdit ? (
        <div
          className="flex items-center gap-3 rounded-2xl border border-amber-200 bg-gradient-to-r from-amber-50 to-transparent px-4 py-3 text-sm font-semibold text-amber-900"
          role="note"
        >
          <span
            className="keep-light flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[11px] text-white"
            style={{ backgroundImage: "linear-gradient(135deg, #fbbf24, #d97706)" }}
            aria-hidden="true"
          >
            <Lock className="h-4 w-4" />
          </span>
          <span>
            You can read these settings but not change them. Ask for the <b>Edit Settings</b> action on{" "}
            {TOWER_PROGRESS_PERMISSION_RESOURCE}.
          </span>
        </div>
      ) : null}

      {!settings.updatedAt ? (
        <p className="flex items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Nothing has been saved for this project yet, so the standard settings below are in use.
        </p>
      ) : null}

      {showErrors ? <DprMessages errors={errorMessages} warnings={[]} /> : null}

      <Tabs value={tab} onValueChange={(next) => onTabChange(next as TowerSettingsArea)} className="min-w-0 space-y-4">
        <TabsList aria-label="Tower Progress settings">
          {TOWER_SETTINGS_AREAS.map(({ id, label, short, icon: Icon }) => {
            const unsaved = unsavedAreas.includes(id);
            const broken = brokenAreas.has(id);
            return (
              <TabsTrigger key={id} value={id} className="gap-1.5">
                <Icon className="hidden h-4 w-4 sm:block" aria-hidden="true" />
                {/* The short word on a phone, so the strip stays short. */}
                <span className="sm:hidden">{short}</span>
                <span className="hidden sm:inline">{label}</span>
                {broken || unsaved ? (
                  <span
                    className={cn("h-1.5 w-1.5 shrink-0 rounded-full", broken ? "bg-rose-500" : "bg-amber-500")}
                    aria-hidden="true"
                  />
                ) : null}
                {broken ? (
                  <span className="sr-only">(needs a fix)</span>
                ) : unsaved ? (
                  <span className="sr-only">(unsaved changes)</span>
                ) : null}
              </TabsTrigger>
            );
          })}
        </TabsList>

        <TabsContent value="general" className="mt-0 min-w-0">
          <GeneralSettings
            draft={draft}
            set={set}
            disabled={disabled}
            projectName={project?.projectName}
            errorFields={errorKeys}
          />
        </TabsContent>

        <TabsContent value="activities" className="mt-0 min-w-0">
          <ActivitiesSettings
            activities={draft.activities}
            weights={draft.activityWeights}
            onActivitiesChange={(activities) => set("activities", activities)}
            onWeightsChange={(weights) => set("activityWeights", weights)}
            disabled={disabled}
            savedActivities={settings.activities}
            takenFieldIds={takenFieldIds}
            errorKeys={errorKeys}
          />
        </TabsContent>

        <TabsContent value="fields" className="mt-0 min-w-0">
          <DprReportCard
            icon={ListPlus}
            colours={["#6ee7b7", "#059669"]}
            title="Tower fields"
            subtitle="This project's own fields on every tower"
            aside={
              <InfoTip label="About tower fields">
                Extra details recorded on each tower — a village, a chainage, a foundation type. They
                appear on Add towers, Edit tower, the tower&apos;s page, the register export and the
                import. Switching one off hides it and keeps what was recorded.
              </InfoTip>
            }
          >
            <div className="px-4 py-4 sm:px-5">
              <CustomFieldListEditor
                idPrefix="tower-field"
                fields={draft.towerFields}
                disabled={disabled}
                savedIds={savedTowerFieldIds}
                takenIds={takenFieldIds}
                errorIds={errorKeys}
                registerLabel="Show in register"
                registerTip="Adds the field as a column on the tower register."
                emptyText="No tower fields yet — towers carry the standard details only."
                onChange={(towerFields) => set("towerFields", towerFields)}
              />
            </div>
          </DprReportCard>
        </TabsContent>

        <TabsContent value="control" className="mt-0 min-w-0">
          <FieldControlSettings
            control={draft.fieldControl}
            onChange={(fieldControl) => set("fieldControl", fieldControl)}
            disabled={disabled}
          />
        </TabsContent>
      </Tabs>

      {/* The band scrolls away on a long page: changes keep a save within reach at the bottom. */}
      {canEdit && isDirty ? (
        <div className="sticky bottom-3 z-20 flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-rose-200 bg-background/95 px-4 py-2.5 shadow-lg backdrop-blur">
          {/* Names the tabs holding the changes; each name opens its tab. */}
          <span className="mr-auto text-xs font-semibold text-amber-700 dark:text-amber-300">
            Unsaved changes in{" "}
            {unsavedAreas.map((id, index) => (
              <Fragment key={id}>
                {index === 0 ? "" : index === unsavedAreas.length - 1 ? " and " : ", "}
                <button
                  type="button"
                  className="rounded font-bold underline underline-offset-2 hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => onTabChange(id)}
                >
                  {AREA_LABEL[id]}
                </button>
              </Fragment>
            ))}
          </span>
          <Button variant="outline" disabled={isSaving} onClick={resetForm}>
            <RotateCcw className="mr-2 h-4 w-4" /> Reset to saved
          </Button>
          <Button disabled={!canSave} onClick={() => void handleSave()}>
            {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save settings
          </Button>
        </div>
      ) : null}
    </TowerProgressShell>
  );
}
