"use client";

/** The module's simple registers: their fields from the field registry, their cells in one style. */

import type {
  CrudColumnConfig,
  CrudFieldConfig,
} from "@/components/vehicle-management/generic-crud-page";
import { choices } from "@/components/bank-guarantee/bg-kit";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  bgLabel,
  formatBgCurrency,
  formatBgDate,
} from "@/lib/bank-guarantee";
import {
  BG_FORMS,
  bgFieldRule,
  type BGFieldOverrides,
  type BGFormKey,
} from "@/lib/bank-guarantee-fields";

type Kind = Omit<CrudFieldConfig, "key" | "label" | "required" | "type"> & {
  type?: CrudFieldConfig["type"];
};
/** The fields of a register's form as Field Control has them. `kinds` says what is not plain text. */
export const crudFields = (
  form: BGFormKey,
  overrides: BGFieldOverrides,
  kinds: Record<string, Kind>,
): CrudFieldConfig[] =>
  BG_FORMS[form].fields.flatMap(({ key }) => {
    const rule = bgFieldRule(overrides, form, key);
    return rule.visible
      ? [
          {
            type: "text",
            ...kinds[key],
            key,
            label: rule.label,
            required: rule.required,
          } as CrudFieldConfig,
        ]
      : [];
  });

export const pickOf = (values: readonly string[]): Kind => ({
  type: "select",
  options: [...choices(values)],
});
/** A list written as people read it: nothing to turn into words. */
export const listOf = (values: readonly string[]): Kind => ({
  type: "select",
  options: values.map((value) => ({ value, label: value })),
});
export const DATE: Kind = { type: "date" };
export const AMOUNT: Kind = { type: "number", min: 0 };
export const LONG: Kind = { type: "textarea" };
export const FILE: Kind = { type: "file" };

export const words = (key: string, label: string): CrudColumnConfig => ({
  key,
  label,
  formatter: (value) => (value ? bgLabel(value) : "-"),
});
export const money = (key: string, label: string): CrudColumnConfig => ({
  key,
  label,
  formatter: (value, row) => (
    <span className="whitespace-nowrap tabular-nums">
      {formatBgCurrency(Number(value || 0), String(row.currency || "INR"))}
    </span>
  ),
});
export const day = (key: string, label: string): CrudColumnConfig => ({
  key,
  label,
  formatter: (value) => (
    <span className="whitespace-nowrap">{formatBgDate(value)}</span>
  ),
});
export const state = (key: string, label: string): CrudColumnConfig => ({
  key,
  label,
  formatter: (value) =>
    value ? (
      <StatusBadge status={String(value)}>{bgLabel(value)}</StatusBadge>
    ) : (
      "-"
    ),
});
