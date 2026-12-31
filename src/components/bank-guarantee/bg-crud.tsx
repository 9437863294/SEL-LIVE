"use client";

/** The module's simple registers: their fields from the field registry, their cells in one style. */

import type {
  CrudColumnConfig,
  CrudFieldConfig,
} from "@/components/vehicle-management/generic-crud-page";
import { choices } from "@/components/bank-guarantee/bg-kit";
import {
  BG_DOCUMENT_STEPS,
  type BGSettings,
} from "@/lib/bank-guarantee-config";
import type { BGRecordKind } from "@/lib/bank-guarantee-records";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  BG_MOVEMENTS,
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

const YES_NO = pickOf(["NO", "YES"]);

/** Every document type somebody may choose: what a step asks for, then the others. */
export const bgDocumentTypes = (settings: BGSettings) => [
  ...new Set([
    ...BG_DOCUMENT_STEPS.flatMap(([key]) => settings[key]),
    ...settings.documentTypes,
  ]),
];
/** What the fields of a record are, where they are not plain text. */
export const recordKinds = (
  kind: BGRecordKind,
  settings: BGSettings,
): Record<string, Kind> => {
  const kinds: Record<BGRecordKind, Record<string, Kind>> = {
    movement: {
      movementType: pickOf(BG_MOVEMENTS),
      fromLocation: listOf(settings.holders),
      toLocation: listOf(settings.holders),
      currentCustodian: listOf(settings.holders),
      dispatchDate: DATE,
      expectedDeliveryDate: DATE,
      actualDeliveryDate: DATE,
      acknowledgementReceived: YES_NO,
      documentUrl: FILE,
      remarks: LONG,
    },
    acknowledgements: {
      dispatchDate: DATE,
      deliveryDate: DATE,
      acknowledgementDate: DATE,
      acceptedWithoutObjection: pickOf(["YES", "NO"]),
      objectionDescription: LONG,
      revisedBgRequired: YES_NO,
      status: pickOf([
        "NOT_DISPATCHED",
        "DISPATCHED",
        "DELIVERED",
        "ACKNOWLEDGEMENT_AWAITED",
        "ACCEPTED",
        "OBJECTION_RAISED",
        "REVISED_BG_SUBMITTED",
        "COMPLETED",
      ]),
      supportingDocument: FILE,
    },
    amendments: {
      amendmentType: pickOf([
        "AMOUNT_INCREASE",
        "AMOUNT_REDUCTION",
        "VALIDITY_EXTENSION",
        "CLAIM_PERIOD_CHANGE",
        "BENEFICIARY_NAME_CHANGE",
        "BENEFICIARY_ADDRESS_CHANGE",
        "PROJECT_REFERENCE_CHANGE",
        "CONTRACT_REFERENCE_CHANGE",
        "WORDING_CHANGE",
        "PURPOSE_CHANGE",
        "BANK_CHANGE",
        "CURRENCY_CHANGE",
        "OTHER",
      ]),
      proposedValue: {
        helperText:
          "The new amount as a number, or the new date as DD-MM-YYYY. When the status is Completed, the BG and its bank limit are changed to match.",
      },
      reason: LONG,
      marginImpact: AMOUNT,
      commission: AMOUNT,
      bankSubmissionDate: DATE,
      bankConfirmationDate: DATE,
      effectiveDate: DATE,
      beneficiaryAcknowledged: YES_NO,
      status: pickOf([
        "DRAFT",
        ...(settings.approvalRequired ? ["PENDING_APPROVAL"] : []),
        "APPROVED",
        "SUBMITTED_TO_BANK",
        "BANK_CONFIRMED",
        "COMPLETED",
        "REJECTED",
        "CANCELLED",
      ]),
      documentUrl: FILE,
    },
    documents: {
      documentType: listOf(bgDocumentTypes(settings)),
      documentUrl: FILE,
      version: { type: "number" as const, defaultValue: "1", min: 1 },
      documentDate: DATE,
      remarks: LONG,
    },
    commissions: {
      commissionType: pickOf([
        "OPENING",
        "EXTENSION",
        "AMENDMENT",
        "PROCESSING",
        "OTHER",
      ]),
      calculationFromDate: DATE,
      calculationToDate: DATE,
      calculationBasis: pickOf([
        "DAILY",
        "MONTHLY",
        "QUARTERLY_OR_PART",
        "MANUAL",
      ]),
      bgAmount: AMOUNT,
      commissionRate: { ...AMOUNT, step: "0.01" },
      calculatedCommission: {
        ...AMOUNT,
        helperText: "Left empty, it is worked out from the rate and dates.",
      },
      bankChargedCommission: AMOUNT,
      gstAmount: AMOUNT,
      otherCharges: AMOUNT,
      reconciliationStatus: {
        ...pickOf([
          "AUTOMATIC",
          "MATCHED",
          "OVERCHARGED",
          "UNDERCHARGED",
          "UNDER_REVIEW",
          "REFUND_REQUESTED",
          "REFUND_RECEIVED",
          "ACCEPTED",
        ]),
        helperText: "Automatic compares the two figures.",
      },
      bankAdviceUrl: FILE,
      transactionDate: DATE,
      remarks: LONG,
    },
  };
  return kinds[kind];
};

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
