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
import { DprReportCard } from "@/components/project-management/dpr/reports-parts";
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
    <div className="min-w-0 space-y-4">
      {FORMS.map(({ form, icon, colours, subtitle }) => {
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
          <DprReportCard
            key={form}
            icon={icon}
            colours={colours}
            title={`${definition.title} form`}
            subtitle={subtitle}
            aside={
              <>
                <SettingsPill tone="danger">{required} required</SettingsPill>
                {hidden ? <SettingsPill tone="warning">{hidden} hidden</SettingsPill> : null}
              </>
            }
          >
            <div className="hidden grid-cols-[minmax(0,1fr)_6rem_6rem] gap-3 border-b border-border/60 bg-muted/30 px-4 py-2 text-xs font-bold text-muted-foreground sm:grid sm:px-5">
              <span>Label</span>
              <span className="text-center">Shown</span>
              <span className="text-center">Required</span>
            </div>
            <ul className="divide-y divide-border/60">
              {settings.map(({ field, setting, rawLabel }) => {
                const locked = Boolean(field.locked);
                const renamed = setting.label !== field.defaultLabel;
                const id = `field-control-${form}-${field.key}`;
                return (
                  <li
                    key={field.key}
                    className={cn(
                      "grid grid-cols-1 items-center gap-2 px-4 py-2.5 sm:grid-cols-[minmax(0,1fr)_6rem_6rem] sm:gap-3 sm:px-5",
                      locked && "bg-muted/30",
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-2">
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
                      {locked ? (
                        <span
                          className="flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-bold text-muted-foreground"
                          title="Locked by the form's own rules: only the label can change"
                        >
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          <span className="hidden sm:inline">Locked</span>
                          <span className="sr-only sm:hidden">Locked</span>
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-4 sm:contents">
                      <label className="flex items-center gap-2 text-xs font-semibold sm:justify-center">
                        <Switch
                          checked={setting.visible}
                          disabled={disabled || locked}
                          className={SWITCH_VISIBLE}
                          aria-label={`${setting.label} shown`}
                          onCheckedChange={(value) =>
                            update(form, field, value ? { visible: true } : { visible: false, required: false })
                          }
                        />
                        <span className="sm:sr-only">Shown</span>
                      </label>
                      <label
                        className="flex items-center gap-2 text-xs font-semibold sm:justify-center"
                        title={!setting.visible ? "A hidden field cannot be required" : undefined}
                      >
                        <Switch
                          checked={setting.visible && setting.required}
                          disabled={disabled || locked || !setting.visible}
                          className={SWITCH_REQUIRED}
                          aria-label={`${setting.label} required`}
                          onCheckedChange={(value) => update(form, field, { required: value })}
                        />
                        <span className="sm:sr-only">Required</span>
                      </label>
                    </div>
                  </li>
                );
              })}
            </ul>
          </DprReportCard>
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
