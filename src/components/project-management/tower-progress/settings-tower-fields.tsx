"use client";

/**
 * Settings › Tower fields (`/settings/tower-fields`): the project's own fields on every tower — a
 * village, a chainage, a foundation type. They appear on Add towers, Edit tower, the tower's page,
 * the register export and the import; switching one off hides it and keeps what was recorded.
 *
 * Each field can also name the activities whose progress update asks for it (the user,
 * 2026-12-04: "configured for which field and for which activities") — a foundation type filled in
 * when Foundation is recorded, say. The update form prefills it from the tower and saves it back.
 * And each field names the activity pages that show it as a column ("Column on page of" — the user,
 * 2026-12-04: Type of Foundation on the Foundation page, "keep all of it customizable"); left
 * untouched, those are the activities that fill it in.
 */

import { useMemo } from "react";
import type { TowerCustomFieldDef } from "@/lib/project-management-tower-progress";
import { ConfigCard } from "./settings-compact";
import { InfoTip } from "@/components/shared/info-tip";
import { useTowerProgress } from "./tower-progress-provider";
import {
  cloneSettingsValue,
  SettingsPageFrame,
  towerSettingsArea,
  useTowerSettingsPart,
  type TowerSettingsPart,
} from "./settings-editor";
import { CustomFieldListEditor, SettingsPill } from "./settings-parts";
import { CopySettingsFromProject } from "./settings-copy";

const trimFields = (fields: readonly TowerCustomFieldDef[]): TowerCustomFieldDef[] =>
  fields.map((field) => ({ ...field, label: field.label.trim() }));

const TOWER_FIELDS_PART: TowerSettingsPart<TowerCustomFieldDef[]> = {
  read: (settings) => cloneSettingsValue(settings.towerFields),
  normalise: trimFields,
  merge: (settings, towerFields) => ({ ...settings, towerFields }),
  keys: ["towerFields"],
  owns: (issue, fields) => fields.some((field) => field.id === issue.field),
};

export function TowerFieldsSettingsPage() {
  const { settings } = useTowerProgress();
  const editor = useTowerSettingsPart(TOWER_FIELDS_PART);
  const area = towerSettingsArea("fields");
  const fields = editor.draft;

  const savedIds = useMemo(() => new Set(settings.towerFields.map((field) => field.id)), [settings]);
  // Ids in use anywhere on the project, so a new field's id cannot collide with an activity's.
  const takenIds = useMemo(
    () => [
      ...settings.towerFields.map((field) => field.id),
      ...settings.activities.flatMap((activity) => activity.fields.map((field) => field.id)),
      ...(fields ?? []).map((field) => field.id),
    ],
    [settings, fields],
  );

  // Every activity the project has, in its order; switched-off ones stay pickable, marked "off".
  const activityChoices = settings.activities.map((activity) => ({
    key: activity.key,
    label: activity.label.trim() || activity.key,
    off: !activity.enabled,
  }));

  if (!fields) return null;
  const enabled = fields.filter((field) => field.enabled).length;
  const inRegister = fields.filter((field) => field.enabled && field.showInRegister).length;
  const onUpdates = fields.filter((field) => field.enabled && (field.activities ?? []).length).length;
  const onPages = fields.filter((field) => field.enabled && (field.activityColumns ?? []).length).length;

  return (
    <SettingsPageFrame
      title={area.title}
      icon={area.icon}
      band={area.band}
      editor={editor}
      // Another project's whole setup, in one go (the user, 2026-12-14).
      actions={<CopySettingsFromProject disabled={editor.isDirty} disabledReason="Save or reset your changes first" />}
    >
      <ConfigCard
        title="Fields on every tower"
        note={
          <span className="flex flex-wrap items-center gap-1.5">
            <SettingsPill tone="success">{enabled} on</SettingsPill>
            {inRegister ? <SettingsPill>{inRegister} in register</SettingsPill> : null}
            {onUpdates ? <SettingsPill>{onUpdates} on progress updates</SettingsPill> : null}
            {onPages ? <SettingsPill>{onPages} on activity pages</SettingsPill> : null}
          </span>
        }
        tip={
          <>
            <InfoTip label="About tower fields">
              Extra details recorded on each tower. They appear on Add towers, Edit tower, the
              tower&apos;s page, the register export and the import. A field with activities picked
              under &ldquo;Filled in on progress update of&rdquo; is filled in on those updates
              instead, and left out of Add towers; &ldquo;Column on page of&rdquo; puts it on those
              activities&apos; pages and reports as a column. Switching one off hides it and keeps what was
              recorded; removing one hides what was recorded in it. The standard fields — Location
              No, Tower No, type, section and the rest — are renamed, hidden or required in Field
              control.
            </InfoTip>
          </>
        }
      >
        <div className="p-2.5">
          <CustomFieldListEditor
            idPrefix="tower-field"
            fields={fields}
            disabled={editor.disabled}
            savedIds={savedIds}
            takenIds={takenIds}
            errorIds={editor.errorKeys}
            registerLabel="Show in register"
            registerTip="Adds the field as a column on the tower register."
            emptyText="No tower fields yet — towers carry the standard details only."
            activityChoices={activityChoices}
            layout="table"
            onChange={(next) => editor.setDraft(() => next)}
          />
        </div>
      </ConfigCard>
    </SettingsPageFrame>
  );
}
