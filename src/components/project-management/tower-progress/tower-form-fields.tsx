"use client";

/**
 * The tower form's pieces, shared by Add towers (many rows at once) and Edit tower (one).
 *
 * Which fields a tower form has is the project's choice: the built-in ones its field control shows,
 * under the labels it gave them and required where it made them required (Settings › Field
 * control), followed by its own tower fields (Settings › Tower fields). Values are held as the text
 * typed — a coordinate pasted as "20.3456 N", a span as "1,250" — and only turned into a draft, with
 * a problem per field, by `towerDraftFromValues`.
 */

import { useMemo, type ClipboardEvent, type KeyboardEvent } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  TOWER_FORM_FIELDS,
  cleanCustomFieldValues,
  parseCustomFieldInput,
  towerFieldsAtEntry,
  towerFieldSetting,
  validateTowerDraft,
  type ProjectTower,
  type ProjectTowerDraft,
  type TowerCustomFieldDef,
  type TowerCustomFieldValue,
  type TowerCustomFieldValues,
  type TowerProgressSettings,
} from "@/lib/project-management-tower-progress";
import { parseTowerCoordinate, parseTowerNumber } from "@/lib/project-management-tower-import";
import { useTowerProgress } from "./tower-progress-provider";

export type TowerBuiltInKey =
  | "locationNo"
  | "towerNo"
  | "towerType"
  | "section"
  | "location"
  | "latitude"
  | "longitude"
  | "contractor"
  | "spanToNextM";

const BUILT_IN_KEYS: readonly TowerBuiltInKey[] = [
  "locationNo",
  "towerNo",
  "towerType",
  "section",
  "location",
  "latitude",
  "longitude",
  "contractor",
  "spanToNextM",
];

const isBuiltInKey = (key: string): key is TowerBuiltInKey =>
  (BUILT_IN_KEYS as readonly string[]).includes(key);

/** A tower form as typed: built-in fields as text, the project's own fields by id. */
export interface TowerFormValues {
  locationNo: string;
  towerNo: string;
  towerType: string;
  section: string;
  location: string;
  latitude: string;
  longitude: string;
  contractor: string;
  spanToNextM: string;
  customFields: TowerCustomFieldValues;
}

export const emptyTowerFormValues = (): TowerFormValues => ({
  locationNo: "",
  towerNo: "",
  towerType: "",
  section: "",
  location: "",
  latitude: "",
  longitude: "",
  contractor: "",
  spanToNextM: "",
  customFields: {},
});

const numberText = (value: number | undefined) => (value === undefined ? "" : String(value));

export const towerFormValuesOf = (tower: ProjectTower): TowerFormValues => ({
  locationNo: tower.locationNo ?? "",
  towerNo: tower.towerNo,
  towerType: tower.towerType ?? "",
  section: tower.section ?? "",
  location: tower.location ?? "",
  latitude: numberText(tower.latitude),
  longitude: numberText(tower.longitude),
  contractor: tower.contractor ?? "",
  spanToNextM: numberText(tower.spanToNextM),
  customFields: { ...tower.customFields },
});

/** Whether anything has been typed into a row — an untouched row is skipped, not an error. */
export function hasTowerFormContent(values: TowerFormValues): boolean {
  if (BUILT_IN_KEYS.some((key) => values[key].trim())) return true;
  return Object.values(values.customFields).some(
    (value) => value !== undefined && value !== "" && value !== false,
  );
}

/** One column of the form: a built-in field or one of the project's own. */
export interface TowerFormColumn {
  /** The built-in key, or the custom field's id. */
  key: string;
  label: string;
  required: boolean;
  builtIn?: TowerBuiltInKey;
  field?: TowerCustomFieldDef;
}

/** The form's columns for a project: visible built-ins in their order (Tower No always), then its own fields. */
export function towerFormColumns(
  settings: Pick<TowerProgressSettings, "fieldControl" | "towerFields">,
): TowerFormColumn[] {
  const builtIn: TowerFormColumn[] = TOWER_FORM_FIELDS.tower.fields.flatMap((definition) => {
    if (!isBuiltInKey(definition.key)) return [];
    const setting = towerFieldSetting(settings.fieldControl, "tower", definition.key);
    if (!setting.visible && definition.key !== "towerNo") return [];
    return [
      {
        key: definition.key,
        label: setting.label,
        required: definition.key === "towerNo" || setting.required,
        builtIn: definition.key,
      },
    ];
  });
  // Fields filled in during an activity's update (a foundation type) are not asked when adding.
  const own: TowerFormColumn[] = towerFieldsAtEntry(settings.towerFields)
    .map((field) => ({
      key: field.id,
      label: field.label,
      required: field.required && field.type !== "checkbox",
      field,
    }));
  return [...builtIn, ...own];
}

/** The open project's form columns. */
export function useTowerFormColumns(): TowerFormColumn[] {
  const { settings } = useTowerProgress();
  return useMemo(
    () => towerFormColumns({ fieldControl: settings.fieldControl, towerFields: settings.towerFields }),
    [settings.fieldControl, settings.towerFields],
  );
}

/** A column's value in a form, as the input shows it. */
export function towerFormValue(values: TowerFormValues, column: TowerFormColumn): TowerCustomFieldValue | undefined {
  if (column.builtIn) return values[column.builtIn];
  return values.customFields[column.key];
}

/** Sets one column's value, returning a new form. A blank custom value is removed rather than kept. */
export function withTowerFormValue(
  values: TowerFormValues,
  column: TowerFormColumn,
  value: TowerCustomFieldValue | undefined,
): TowerFormValues {
  if (column.builtIn) return { ...values, [column.builtIn]: value === undefined ? "" : String(value) };
  const customFields = { ...values.customFields };
  if (value === undefined || value === "") delete customFields[column.key];
  else customFields[column.key] = value;
  return { ...values, customFields };
}

/**
 * Text pasted or typed for a column, as the form should hold it: a drop-down's matching choice, a
 * Yes / No as true / false, a date as `YYYY-MM-DD`. Anything that cannot be read is kept as typed so
 * the row reports it rather than losing it.
 */
export function towerFormInput(column: TowerFormColumn, text: string): TowerCustomFieldValue | undefined {
  if (!column.field) return text.trim();
  const parsed = parseCustomFieldInput(column.field, text);
  if (parsed === undefined) return undefined;
  return typeof parsed === "object" ? text.trim() : parsed;
}

export interface TowerFormResult {
  /** Ready to save — no `undefined` anywhere, so Firestore takes it as it is. */
  draft: ProjectTowerDraft;
  /** The first problem per field, keyed like the columns. */
  errors: Record<string, string>;
}

/**
 * Turns a form into a tower draft and its problems: numbers and coordinates read, the project's
 * field rules applied (validateTowerDraft with its field control and tower fields), and the custom
 * values cleaned — keeping, on an edit, the values of fields that are switched off.
 */
export function towerDraftFromValues(
  values: TowerFormValues,
  settings: Pick<TowerProgressSettings, "fieldControl" | "towerFields">,
  options: {
    existingTowerNos: readonly string[];
    /** Location Nos of the project's other towers. */
    existingLocationNos?: readonly string[];
    previousCustom?: TowerCustomFieldValues;
  },
): TowerFormResult {
  const errors: Record<string, string> = {};
  const label = (key: TowerBuiltInKey) => towerFieldSetting(settings.fieldControl, "tower", key).label;

  const latitude = parseTowerCoordinate(values.latitude);
  const longitude = parseTowerCoordinate(values.longitude);
  const span = parseTowerNumber(values.spanToNextM);
  if (latitude === null) errors.latitude = `${label("latitude")} must be a coordinate, like 20.3456.`;
  if (longitude === null) errors.longitude = `${label("longitude")} must be a coordinate, like 85.4567.`;
  if (span === null) errors.spanToNextM = `${label("spanToNextM")} must be a number of metres.`;

  const draft: ProjectTowerDraft = {
    towerNo: values.towerNo.trim(),
    customFields: cleanCustomFieldValues(
      settings.towerFields,
      values.customFields,
      options.previousCustom ?? {},
    ),
  };
  const text = (key: "locationNo" | "towerType" | "section" | "location" | "contractor") => {
    const value = values[key].trim();
    if (value) draft[key] = value;
  };
  text("locationNo");
  text("towerType");
  text("section");
  text("location");
  text("contractor");
  if (typeof latitude === "number") draft.latitude = latitude;
  if (typeof longitude === "number") draft.longitude = longitude;
  if (typeof span === "number") draft.spanToNextM = span;

  // Checked against the values as typed, so a custom value that cannot be read is reported rather
  // than silently dropped by the cleaning above.
  const problems = validateTowerDraft(
    { ...draft, customFields: values.customFields },
    options.existingTowerNos,
    { fieldControl: settings.fieldControl, towerFields: settings.towerFields },
    options.existingLocationNos ?? [],
  );
  for (const problem of problems) {
    if (!errors[problem.field]) errors[problem.field] = problem.message;
  }
  return { draft, errors };
}

/** Sizes of the built-in inputs: what fits, and what a site engineer types there. */
const BUILT_IN_HINTS: Record<
  TowerBuiltInKey,
  { maxLength: number; placeholder?: string; inputMode?: "decimal" | "text"; width: string }
> = {
  locationNo: { maxLength: 20, placeholder: "12", width: "w-24 min-w-24 max-w-24" },
  towerNo: { maxLength: 40, placeholder: "T-037", width: "min-w-28" },
  towerType: { maxLength: 60, placeholder: "DA+3", width: "min-w-28" },
  section: { maxLength: 80, width: "min-w-32" },
  location: { maxLength: 160, placeholder: "Village ABC", width: "min-w-40" },
  latitude: { maxLength: 24, placeholder: "20.345600", inputMode: "decimal", width: "min-w-32" },
  longitude: { maxLength: 24, placeholder: "85.456700", inputMode: "decimal", width: "min-w-32" },
  contractor: { maxLength: 120, width: "min-w-36" },
  spanToNextM: { maxLength: 12, placeholder: "320", inputMode: "decimal", width: "min-w-24" },
};

/** The minimum width a column needs in the multi-row table. */
export function towerColumnWidth(column: TowerFormColumn): string {
  if (column.builtIn) return BUILT_IN_HINTS[column.builtIn].width;
  if (column.field?.type === "checkbox") return "min-w-24";
  if (column.field?.type === "date") return "min-w-36";
  if (column.field?.type === "textarea") return "min-w-48";
  return "min-w-32";
}

/** One built-in field's input. */
export function TowerBuiltInInput({
  column,
  value,
  onChange,
  id,
  invalid,
  disabled,
  className,
  onPaste,
  onKeyDown,
  dataCell,
}: {
  column: TowerFormColumn & { builtIn: TowerBuiltInKey };
  value: string;
  onChange: (value: string) => void;
  id?: string;
  invalid?: boolean;
  disabled?: boolean;
  className?: string;
  onPaste?: (event: ClipboardEvent<HTMLInputElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  /** `row:column` — lets the multi-row grid find the cell a paste or arrow key started from. */
  dataCell?: string;
}) {
  const hint = BUILT_IN_HINTS[column.builtIn];
  return (
    <Input
      id={id}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      maxLength={hint.maxLength}
      placeholder={hint.placeholder}
      inputMode={hint.inputMode}
      disabled={disabled}
      aria-label={column.label}
      aria-invalid={invalid || undefined}
      data-cell={dataCell}
      onPaste={onPaste}
      onKeyDown={onKeyDown}
      className={cn(invalid && "border-destructive focus-visible:ring-destructive", className)}
    />
  );
}
