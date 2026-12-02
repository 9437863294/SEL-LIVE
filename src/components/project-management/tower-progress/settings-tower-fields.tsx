"use client";

/**
 * Settings › Tower fields (`/settings/tower-fields`): the project's own fields on every tower — a
 * village, a chainage, a foundation type. They appear on Add towers, Edit tower, the tower's page,
 * the register export and the import; switching one off hides it and keeps what was recorded.
 */

import { useMemo } from "react";
import type { TowerCustomFieldDef } from "@/lib/project-management-tower-progress";
import { DprReportCard } from "@/components/project-management/dpr/reports-parts";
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

  if (!fields) return null;
  const enabled = fields.filter((field) => field.enabled).length;
  const inRegister = fields.filter((field) => field.enabled && field.showInRegister).length;

  return (
    <SettingsPageFrame title={area.title} icon={area.icon} band={area.band} editor={editor}>
      <DprReportCard
        icon={area.icon}
        colours={area.colours}
        title="Fields on every tower"
        subtitle="Add towers · Edit tower · the tower's page · export and import"
        aside={
          <>
            <SettingsPill tone="success">{enabled} on</SettingsPill>
            {inRegister ? <SettingsPill>{inRegister} in register</SettingsPill> : null}
            <InfoTip label="About tower fields">
              Extra details recorded on each tower. They appear on Add towers, Edit tower, the
              tower&apos;s page, the register export and the import. Switching one off hides it and
              keeps what was recorded; removing one hides what was recorded in it. The standard
              fields — Location No, Tower No, type, section and the rest — are renamed, hidden or
              required in Field control.
            </InfoTip>
          </>
        }
      >
        <div className="px-4 py-4 sm:px-5">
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
            onChange={(next) => editor.setDraft(() => next)}
          />
        </div>
      </DprReportCard>
    </SettingsPageFrame>
  );
}
