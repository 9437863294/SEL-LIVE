/**
 * Settings › Field Control: what every form of the module calls its fields, which it shows and which
 * must be filled in — as saved, as edited on screen, and as a save writes it.
 *
 * Edits are kept apart from the saved values and only the fields somebody changed are written, so
 * two people working on different forms do not undo each other.
 *
 * Pure (no Firebase, no React), so the rules run under `node --test`.
 */

import {
  PM_FORM_KEYS,
  PM_FORM_REGISTRY,
  type PMFieldDef,
  type PMFormKey,
} from "./project-management-field-registry.ts";

export interface FieldSetting {
  visible: boolean;
  required: boolean;
  label: string;
}

/** Every field of every form. */
export type FieldControlValues = Record<PMFormKey, Record<string, FieldSetting>>;

/** What has been changed on screen and not saved. A label is held as typed, blank included. */
export type FieldEdits = Partial<Record<PMFormKey, Record<string, Partial<FieldSetting>>>>;

/** A field as it comes, before anybody changes it. */
export const standardSetting = (field: PMFieldDef): FieldSetting => ({
  visible: true,
  required: field.defaultRequired,
  label: field.defaultLabel,
});

/**
 * A field with something laid over its standard setting, by the rules the forms follow
 * (`use-field-control.ts`): a locked field keeps everything but its name, and a blank name is the
 * standard one.
 */
function settle(field: PMFieldDef, over: Partial<Record<keyof FieldSetting, unknown>> | undefined): FieldSetting {
  const standard = standardSetting(field);
  const label = typeof over?.label === "string" && over.label.trim() ? over.label.trim() : standard.label;
  if (field.locked) return { ...standard, label };
  return {
    visible: typeof over?.visible === "boolean" ? over.visible : standard.visible,
    required: typeof over?.required === "boolean" ? over.required : standard.required,
    label,
  };
}

/** What to say beside a field that has to be filled in and is not; "" when there is nothing to say. */
export const missingFieldText = (setting: FieldSetting, value: string): string =>
  setting.visible && setting.required && !value.trim() ? `${setting.label} must be filled in.` : "";

const everyField = (setting: (form: PMFormKey, field: PMFieldDef) => FieldSetting): FieldControlValues =>
  Object.fromEntries(
    PM_FORM_KEYS.map((form) => [
      form,
      Object.fromEntries(PM_FORM_REGISTRY[form].fields.map((field) => [field.key, setting(form, field)])),
    ]),
  ) as FieldControlValues;

/** The stored document as settings; whatever it does not hold is standard. */
export function readFieldControl(stored: Record<string, unknown> | undefined): FieldControlValues {
  return everyField((form, field) => {
    const fields = stored?.[form] as Record<string, Partial<FieldSetting>> | undefined;
    return settle(field, fields?.[field.key]);
  });
}

/** A field as it would be saved with these edits. */
export const editedSetting = (field: PMFieldDef, saved: FieldSetting, edit: Partial<FieldSetting> | undefined) =>
  settle(field, { ...saved, ...edit });

export const isSameSetting = (a: FieldSetting, b: FieldSetting): boolean =>
  a.visible === b.visible && a.required === b.required && a.label === b.label;

export const isStandard = (field: PMFieldDef, setting: FieldSetting): boolean =>
  isSameSetting(setting, standardSetting(field));

export interface FieldChange {
  form: PMFormKey;
  field: PMFieldDef;
  before: FieldSetting;
  after: FieldSetting;
}

/** The fields these edits really change, in the order of the forms. */
export function changedFields(saved: FieldControlValues, edits: FieldEdits): FieldChange[] {
  return PM_FORM_KEYS.flatMap((form) =>
    PM_FORM_REGISTRY[form].fields.flatMap((field): FieldChange[] => {
      const edit = edits[form]?.[field.key];
      if (!edit) return [];
      const before = saved[form][field.key];
      const after = editedSetting(field, before, edit);
      return isSameSetting(before, after) ? [] : [{ form, field, before, after }];
    }),
  );
}

/** Lays one more edit over the others. */
export const withEdit = (
  edits: FieldEdits,
  form: PMFormKey,
  key: string,
  edit: Partial<FieldSetting>,
): FieldEdits => ({ ...edits, [form]: { ...edits[form], [key]: { ...edits[form]?.[key], ...edit } } });

/** The edits that take every field of one form back to standard. */
export function withFormReset(edits: FieldEdits, saved: FieldControlValues, form: PMFormKey): FieldEdits {
  return {
    ...edits,
    [form]: Object.fromEntries(
      PM_FORM_REGISTRY[form].fields
        .filter((field) => !isStandard(field, saved[form][field.key]))
        .map((field) => [field.key, standardSetting(field)]),
    ),
  };
}

/** Of the fields about to be saved, those somebody else has changed since they were read. */
export const movedFields = (changes: readonly FieldChange[], now: FieldControlValues): FieldChange[] =>
  changes.filter(({ form, field, before }) => !isSameSetting(now[form][field.key], before));

/** What a merging write puts in the document: the changed fields, each whole. */
export function fieldControlPatch(changes: readonly FieldChange[]): Partial<Record<PMFormKey, Record<string, FieldSetting>>> {
  const patch: Partial<Record<PMFormKey, Record<string, FieldSetting>>> = {};
  for (const { form, field, after } of changes) patch[form] = { ...patch[form], [field.key]: after };
  return patch;
}

export function applyFieldChanges(values: FieldControlValues, changes: readonly FieldChange[]): FieldControlValues {
  const patch = fieldControlPatch(changes);
  return everyField((form, field) => patch[form]?.[field.key] ?? values[form][field.key]);
}

/** The changes as the activity log keeps them: `clientMaster.gstin.required` from what to what. */
export function fieldChangesForLog(changes: readonly FieldChange[]): Record<string, { from: unknown; to: unknown }> {
  const log: Record<string, { from: unknown; to: unknown }> = {};
  for (const { form, field, before, after } of changes) {
    for (const property of ["visible", "required", "label"] as const) {
      if (before[property] === after[property]) continue;
      log[`${form}.${field.key}.${property}`] = { from: before[property], to: after[property] };
    }
  }
  return log;
}

/** What a change does, in words: "hidden", "required, called “Work site”". */
export function describeFieldChange({ before, after }: Pick<FieldChange, "before" | "after">): string {
  const wasRequired = before.visible && before.required;
  const isRequired = after.visible && after.required;
  return [
    before.visible === after.visible ? "" : after.visible ? "shown" : "hidden",
    // Hiding a field says enough: nobody can be asked for it.
    wasRequired === isRequired || !after.visible ? "" : isRequired ? "required" : "optional",
    before.label === after.label ? "" : `called “${after.label}”`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** What the list can be narrowed to. */
export const FIELD_VIEWS = [
  { value: "all", label: "All fields" },
  { value: "changed", label: "Changed from standard" },
  { value: "required", label: "Required" },
  { value: "hidden", label: "Hidden" },
] as const;
export type FieldView = (typeof FIELD_VIEWS)[number]["value"];

/** Every word typed must be in the field's name, its standard name or its form's name. */
export function isFieldListed(
  form: PMFormKey,
  field: PMFieldDef,
  setting: FieldSetting,
  { search, view }: { search: string; view: FieldView },
): boolean {
  if (view === "changed" && isStandard(field, setting)) return false;
  if (view === "required" && !(setting.visible && setting.required)) return false;
  if (view === "hidden" && setting.visible) return false;
  const haystack = `${setting.label} ${field.defaultLabel} ${PM_FORM_REGISTRY[form].title}`.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}
