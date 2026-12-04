"use client";

/**
 * Settings › Field control (`/settings/field-control`): the built-in fields of the tower form and
 * the progress-update form —
 * rename any of them, hide one, or make one required — on the same terms as Project Management's
 * Field Control. A locked field is the record's identity or has a rule of its own (a span
 * completion needs its metres, a Hold needs its reason), so only its label changes.
 *
 * While editing, a label may be blank (so it can be retyped); `normaliseFieldControl` keeps only
 * what differs from the defaults, which is what is saved and what the unsaved dot compares.
 */

import { ClipboardList, ListTree, Lock, type LucideIcon } from "lucide-react";
import {
  TOWER_FORM_FIELDS,
  towerFieldSetting,
  type TowerFieldControl,
  type TowerFieldSetting,
  type TowerFormFieldDef,
  type TowerFormKey,
} from "@/lib/project-management-tower-progress";
import { ConfigCard } from "./settings-compact";
import { InfoTip } from "@/components/shared/info-tip";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  cloneSettingsValue,
  SettingsPageFrame,
  towerSettingsArea,
  useTowerSettingsPart,
  type TowerSettingsPart,
} from "./settings-editor";
import { SettingsPill } from "./settings-parts";

const SWITCH_REQUIRED =
  "data-[state=checked]:bg-gradient-to-br data-[state=checked]:from-rose-400 data-[state=checked]:to-rose-600";
const SWITCH_VISIBLE =
  "data-[state=checked]:bg-gradient-to-br data-[state=checked]:from-sky-400 data-[state=checked]:to-sky-600";

const FORMS: ReadonlyArray<{ form: TowerFormKey; icon: LucideIcon; colours: readonly [string, string]; subtitle: string }> = [
  { form: "tower", icon: ListTree, colours: ["#fcd34d", "#d97706"], subtitle: "Add towers and Edit tower" },
  { form: "update", icon: ClipboardList, colours: ["#7dd3fc", "#0284c7"], subtitle: "Recording an activity's progress" },
];

/** Only what differs from the defaults: trimmed, non-blank labels; hidden ⇒ not required. */
export function normaliseFieldControl(control: TowerFieldControl): TowerFieldControl {
  const result: TowerFieldControl = { tower: {}, update: {} };
  (Object.keys(TOWER_FORM_FIELDS) as TowerFormKey[]).forEach((form) => {
    TOWER_FORM_FIELDS[form].fields.forEach((field) => {
      const effective = towerFieldSetting(control, form, field.key);
      const override: Partial<TowerFieldSetting> = {};
      if (effective.label !== field.defaultLabel) override.label = effective.label;
      if (!field.locked) {
        if (!effective.visible) override.visible = false;
        if (effective.required !== field.defaultRequired) override.required = effective.required;
      }
      if (Object.keys(override).length) result[form][field.key] = override;
    });
  });
  return result;
}

const FIELD_CONTROL_PART: TowerSettingsPart<TowerFieldControl> = {
  read: (settings) => cloneSettingsValue(settings.fieldControl),
  normalise: normaliseFieldControl,
  merge: (settings, fieldControl) => ({ ...settings, fieldControl }),
  keys: ["fieldControl"],
  // Every label, switch and combination here is valid: nothing for a save to refuse.
  owns: () => false,
};

/** The Field control page. */
export function FieldControlSettingsPage() {
  const editor = useTowerSettingsPart(FIELD_CONTROL_PART);
  const area = towerSettingsArea("control");
  if (!editor.draft) return null;
  return (
    <SettingsPageFrame title={area.title} icon={area.icon} band={area.band} editor={editor}>
      <FieldControlSettings
        control={editor.draft}
        onChange={(control) => editor.setDraft(() => control)}
        disabled={editor.disabled}
      />
    </SettingsPageFrame>
  );
}

export function FieldControlSettings({
  control,
  onChange,
  disabled,
}: {
  control: TowerFieldControl;
  onChange: (control: TowerFieldControl) => void;
  disabled: boolean;
}) {
  const update = (form: TowerFormKey, field: TowerFormFieldDef, next: Partial<TowerFieldSetting>) => {
    const current = control[form]?.[field.key] ?? {};
    const merged: Partial<TowerFieldSetting> = { ...current, ...next };
    // A hidden field cannot be required: nobody could fill it in.
    if (merged.visible === false) merged.required = false;
    onChange({ ...control, [form]: { ...control[form], [field.key]: merged } });
  };

  return (
    <div className="min-w-0 space-y-2.5">
      {FORMS.map(({ form, icon: Icon, colours, subtitle }) => {
        const definition = TOWER_FORM_FIELDS[form];
        const settings = definition.fields.map((field) => ({
          field,
          setting: towerFieldSetting(control, form, field.key),
          // The raw label, so a cleared input stays cleared while it is retyped.
          rawLabel: control[form]?.[field.key]?.label,
        }));
        const required = settings.filter(({ setting }) => setting.visible && setting.required).length;
        const hidden = settings.filter(({ setting }) => !setting.visible).length;
        return (
          <ConfigCard
            key={form}
            title={`${definition.title} form`}
            badge={
              <span
                className="keep-light flex h-5 w-5 shrink-0 items-center justify-center rounded text-white"
                style={{ backgroundImage: `linear-gradient(135deg, ${colours[0]}, ${colours[1]})` }}
                aria-hidden="true"
              >
                <Icon className="h-3 w-3" />
              </span>
            }
            note={
              <span className="flex flex-wrap items-center gap-1.5">
                {subtitle}
                <SettingsPill tone="danger">{required} required</SettingsPill>
                {hidden ? <SettingsPill tone="warning">{hidden} hidden</SettingsPill> : null}
              </span>
            }
          >
            {/* One row per field, as Tower fields and the activity pages (the user, 2026-12-04:
                single-row tabular format); a native scroll box keeps each row whole on a phone. */}
            <div className="min-w-0 overflow-x-auto">
              <table className="w-full min-w-[600px] text-[12.5px]">
                <thead className="bg-muted/50">
                  <tr className="border-b border-border/60 text-left text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                    <th scope="col" className="w-52 py-2 pl-4 pr-2.5 sm:pl-5">
                      Field
                    </th>
                    <th scope="col" className="px-2.5 py-2">
                      Label on the form
                    </th>
                    <th scope="col" className="w-24 px-2.5 py-2 text-center">
                      Shown
                    </th>
                    <th scope="col" className="w-24 py-2 pl-2.5 pr-4 text-center sm:pr-5">
                      Required
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {settings.map(({ field, setting, rawLabel }) => {
                    const locked = Boolean(field.locked);
                    const renamed = setting.label !== field.defaultLabel;
                    const id = `field-control-${form}-${field.key}`;
                    return (
                      <tr
                        key={field.key}
                        className={cn("border-b border-border/60 last:border-0", locked && "bg-muted/30")}
                      >
                        <td className="py-2 pl-4 pr-2.5 align-middle sm:pl-5">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate font-medium" title={field.defaultLabel}>
                              {field.defaultLabel}
                            </span>
                            {locked ? (
                              <span
                                className="flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold text-muted-foreground"
                                title="Locked by the form's own rules: only the label can change"
                              >
                                <Lock className="h-3 w-3" aria-hidden="true" />
                                Locked
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-2.5 py-2 align-middle">
                          <Input
                            id={id}
                            aria-label={`Label for ${field.defaultLabel}`}
                            value={rawLabel ?? field.defaultLabel}
                            placeholder={field.defaultLabel}
                            title={renamed ? `Renamed from “${field.defaultLabel}”` : undefined}
                            disabled={disabled}
                            maxLength={120}
                            onChange={(event) => update(form, field, { label: event.target.value })}
                            className={cn("h-9 min-w-0", renamed && "border-amber-200 bg-amber-50")}
                          />
                        </td>
                        <td className="px-2.5 py-2 text-center align-middle">
                          <Switch
                            checked={setting.visible}
                            disabled={disabled || locked}
                            className={SWITCH_VISIBLE}
                            aria-label={`${setting.label} shown`}
                            onCheckedChange={(value) =>
                              update(form, field, value ? { visible: true } : { visible: false, required: false })
                            }
                          />
                        </td>
                        <td
                          className="py-2 pl-2.5 pr-4 text-center align-middle sm:pr-5"
                          title={!setting.visible ? "A hidden field cannot be required" : undefined}
                        >
                          <Switch
                            checked={setting.visible && setting.required}
                            disabled={disabled || locked || !setting.visible}
                            className={SWITCH_REQUIRED}
                            aria-label={`${setting.label} required`}
                            onCheckedChange={(value) => update(form, field, { required: value })}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </ConfigCard>
        );
      })}

      <p className="flex items-center gap-1.5 px-0.5 text-xs text-muted-foreground">
        Locked fields
        <InfoTip label="About locked fields">
          Tower No identifies the tower; the progress date and status are what an update is; the
          length completed is needed to finish a span activity, and the reason to put work on Hold,
          Blocked or Rejected. Those rules stay, so these fields cannot be hidden or made optional —
          only renamed. The project&apos;s own fields are set in Tower fields and in each activity.
        </InfoTip>
      </p>
    </div>
  );
}
