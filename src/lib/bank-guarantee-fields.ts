/**
 * Field Control: every form of the Bank Guarantee module as a list of fields, each of which the
 * company can show or hide, require, and rename; and every register as a list of columns, each of
 * which can be shown or hidden, renamed and moved.
 *
 * A locked field is one the module cannot run without — what the guarantee is, whose, how much and
 * until when. It can be renamed, never hidden or made optional. Pure, so the rules are tested.
 */

export type BGFormKey =
  | "request"
  | "direct"
  | "issuance"
  | "extension"
  | "invocation"
  | "cancellation"
  | "movement"
  | "acknowledgements"
  | "amendments"
  | "documents"
  | "commissions"
  | "limits"
  | "beneficiaries"
  | "contracts";

export interface BGFieldDef {
  key: string;
  label: string;
  required: boolean;
  locked: boolean;
}
export interface BGFieldRule {
  visible: boolean;
  required: boolean;
  label: string;
}
export type BGFieldOverrides = Partial<
  Record<BGFormKey, Record<string, Partial<BGFieldRule>>>
>;

/** "!key:Label" is locked, "*key:Label" required by default, "key:Label" optional. */
export const fieldDefs = (...rows: string[]): BGFieldDef[] =>
  rows.map((row) => {
    const [name, label] = row.split(":");
    const mark = name[0];
    return {
      key: name.replace(/^[!*]/, ""),
      label,
      required: mark === "!" || mark === "*",
      locked: mark === "!",
    };
  });

const fields = fieldDefs;

export const BG_FORMS: Record<BGFormKey, { title: string; fields: BGFieldDef[] }> = {
  request: {
    title: "New BG request",
    fields: fields(
      "departmentId:Department",
      "!projectId:Project",
      "!beneficiaryId:Beneficiary",
      "!purpose:Purpose",
      "description:Description",
      "contractId:Contract master",
      "tenderNumber:Tender number",
      "contractNumber:Contract number",
      "workOrderNumber:Work order number",
      "contractValue:Contract value",
      "bgPercentage:Required BG %",
      "existingBgAmount:Existing BG under contract",
      "!requestedAmount:Requested amount",
      "currency:Currency",
      "requiredIssueDate:Required issue date",
      "!proposedStartDate:Start date",
      "!proposedExpiryDate:Expiry date",
      "claimPeriodDays:Claim period (days)",
      "!proposedClaimExpiryDate:Claim expiry",
      "autoExtensionClause:Auto-extension clause",
      "!preferredBankId:Preferred bank",
      "bankLimitId:Bank limit",
      "marginType:Margin type",
      "marginPercentage:Margin %",
      "estimatedCommission:Estimated commission",
      "estimatedGst:Estimated GST",
      "estimatedOtherCharges:Estimated other charges",
      "remarks:Remarks",
    ),
  },
  direct: {
    title: "Add BG to register",
    fields: fields(
      "!projectId:Project",
      "!beneficiaryId:Beneficiary",
      "!purpose:Purpose",
      "contractId:Contract master",
      "tenderNumber:Tender number",
      "contractNumber:Contract number",
      "workOrderNumber:Work order number",
      "contractValue:Contract value",
      "bgPercentage:Required BG %",
      "!bankBgNumber:Bank BG number",
      "!amount:BG amount",
      "currency:Currency",
      "!issueDate:Issue date",
      "startDate:Start date",
      "!expiryDate:Expiry date",
      "!claimExpiryDate:Claim expiry date",
      "autoExtensionClause:Auto-extension clause",
      "!bankId:Bank",
      "bankLimitId:Bank limit",
      "marginPercentage:Margin %",
      "fdMarginAmount:FD margin",
      "cashMarginAmount:Cash margin",
      "otherCollateralAmount:Other collateral",
      "bankCommission:Bank commission",
      "gstAmount:GST",
      "otherCharges:Other charges",
      "originalWith:Original BG is with",
      "remarks:Remarks",
    ),
  },
  issuance: {
    title: "BG issuance",
    fields: fields(
      "!bankBgNumber:Bank BG number",
      "!bankId:Bank",
      "bankLimitId:Bank limit",
      "!issueDate:Issue date",
      "effectiveDate:Effective date",
      "!startDate:Start date",
      "!expiryDate:Expiry date",
      "!claimExpiryDate:Claim expiry date",
      "!issuedAmount:Issued amount",
      "marginPercentage:Margin %",
      "fdMarginAmount:FD margin",
      "cashMarginAmount:Cash margin",
      "otherCollateralAmount:Other collateral",
      "bankCommission:Bank commission",
      "gstAmount:GST",
      "stampDuty:Stamp duty",
      "swiftCharges:SWIFT charges",
      "courierCharges:Courier charges",
      "otherCharges:Other charges",
      "debitAccountId:Charges paid from",
      "originalReceived:Original BG received",
      "numberOfOriginals:Originals",
      "numberOfCopies:Copies",
      "remarks:Remarks",
    ),
  },
  extension: {
    title: "BG extension",
    fields: fields(
      "!proposedExpiryDate:New expiry",
      "!proposedClaimExpiryDate:New claim expiry",
      "clientRequestReference:Client's request reference",
      "additionalMarginAmount:Additional margin",
      "additionalCommission:Additional commission",
      "gstAmount:GST",
      "otherCharges:Other charges",
      "*reason:Reason",
    ),
  },
  invocation: {
    title: "Claim notice",
    fields: fields(
      "!noticeNumber:Notice number",
      "!noticeDate:Notice date",
      "!receivedDate:Received date",
      "claimType:Claim type",
      "!claimedAmount:Claimed amount",
      "bankReference:Bank reference",
      "legalReviewRequired:Legal review required",
      "projectResponse:Project's response",
      "commercialResponse:Commercial response",
      "legalOpinion:Legal opinion",
      "financeResponse:Finance's response",
      "*claimReason:Reason for the claim",
    ),
  },
  cancellation: {
    title: "BG cancellation",
    fields: fields(
      "bankSubmissionDate:Submitted to the bank on",
      "bankReference:Bank reference",
      "projectCompletionConfirmed:Project completion confirmed",
      "clientReleaseReceived:Beneficiary's release received",
      "originalBgReturned:Original BG returned",
      "noClaimConfirmationReceived:No-claim confirmation received",
      "*reason:Reason",
      "remarks:Remarks",
    ),
  },
  movement: {
    title: "Original BG movement",
    fields: fields(
      "!bgId:Bank Guarantee",
      "!movementType:Movement type",
      "fromLocation:From",
      "*toLocation:To",
      "handedOverBy:Handed over by",
      "receivedBy:Received by",
      "!dispatchDate:Date",
      "courierName:Courier",
      "trackingNumber:Tracking number",
      "expectedDeliveryDate:Expected delivery",
      "actualDeliveryDate:Actual delivery",
      "acknowledgementReceived:Acknowledgement",
      "!currentCustodian:Now with",
      "documentUrl:Document",
      "remarks:Remarks",
    ),
  },
  acknowledgements: {
    title: "Beneficiary acknowledgement",
    fields: fields(
      "!bgId:Bank Guarantee",
      "dispatchDate:Dispatch date",
      "deliveryDate:Delivery date",
      "receivedBy:Received by",
      "designation:Designation",
      "acknowledgementNumber:Acknowledgement number",
      "acknowledgementDate:Acknowledgement date",
      "acceptedWithoutObjection:Accepted without objection",
      "objectionDescription:Objection",
      "revisedBgRequired:Revised BG required",
      "!status:Status",
      "supportingDocument:Document",
    ),
  },
  amendments: {
    title: "BG amendment",
    fields: fields(
      "!bgId:Bank Guarantee",
      "*amendmentNumber:Amendment number",
      "!amendmentType:Amendment type",
      "existingValue:Existing value",
      "!proposedValue:New value",
      "*reason:Reason",
      "marginImpact:Margin impact",
      "commission:Commission",
      "bankSubmissionDate:Submitted to the bank on",
      "bankConfirmationDate:Confirmed by the bank on",
      "effectiveDate:Effective date",
      "beneficiaryAcknowledged:Beneficiary acknowledged",
      "!status:Status",
      "documentUrl:Document",
    ),
  },
  documents: {
    title: "BG document",
    fields: fields(
      "!bgId:Bank Guarantee",
      "!documentType:Document type",
      "!documentUrl:File",
      "version:Version",
      "documentDate:Document date",
      "referenceNumber:Reference number",
      "remarks:Remarks",
      "!status:Status",
    ),
  },
  commissions: {
    title: "Commission entry",
    fields: fields(
      "!bgId:Bank Guarantee",
      "!commissionType:Commission type",
      "!calculationFromDate:From date",
      "!calculationToDate:To date",
      "calculationBasis:Basis",
      "!bgAmount:BG amount",
      "commissionRate:Annual rate %",
      "calculatedCommission:Our figure",
      "!bankChargedCommission:Charged by the bank",
      "gstAmount:GST",
      "otherCharges:Other charges",
      "reconciliationStatus:Reconciliation status",
      "bankAdviceReference:Bank advice reference",
      "bankAdviceUrl:Bank advice",
      "transactionDate:Transaction date",
      "remarks:Remarks",
    ),
  },
  limits: {
    title: "Bank limit",
    fields: fields(
      "!bankId:Global bank account",
      "!limitType:Limit type",
      "!limitScope:Limit scope",
      "projectId:Scoped project",
      "beneficiaryId:Scoped beneficiary",
      "!sanctionedAmount:Sanctioned amount",
      "temporaryLimit:Temporary limit",
      "bgUtilizedAmount:BG utilised",
      "lcUtilizedAmount:LC utilised",
      "*effectiveDate:Effective date",
      "*validityDate:Validity date",
      "marginPercentage:Default margin %",
      "commissionRate:Annual commission %",
      "minimumCommission:Minimum commission",
      "claimPeriodPolicy:Claim period policy",
      "calculationBasis:Commission basis",
      "!status:Status",
      "sanctionDocumentUrl:Sanction document",
    ),
  },
  beneficiaries: {
    title: "Beneficiary",
    fields: fields(
      "!legalName:Legal name",
      "tradeName:Trade name",
      "*clientCode:Client code",
      "*address:Address",
      "pan:PAN",
      "gstNumber:GST number",
      "contactPerson:Contact person",
      "mobile:Mobile",
      "email:Email",
      "department:Department",
      "bgFormatPreference:BG format preference",
      "!status:Status",
    ),
  },
  contracts: {
    title: "Contract or tender",
    fields: fields(
      "tenderNumber:Tender number",
      "!contractNumber:Contract number",
      "workOrderNumber:Work order",
      "!beneficiaryId:Beneficiary",
      "!projectId:Project",
      "tenderValue:Tender value",
      "*contractValue:Contract value",
      "requiredBgType:Required BG type",
      "requiredBgPercentage:Required BG %",
      "requiredValidityDays:Required validity (days)",
      "claimPeriodDays:Claim period (days)",
      "contractDate:Contract date",
      "completionDate:Completion date",
      "!status:Status",
    ),
  },
};
export const BG_FORM_KEYS = Object.keys(BG_FORMS) as BGFormKey[];

export type OwnFields = Record<string, Partial<BGFieldRule>>;
/** One field as the company has set it, in any module's form. A field the form does not know is left as it is. */
export function fieldRuleOf(
  defs: readonly BGFieldDef[],
  own: OwnFields | undefined,
  key: string,
): BGFieldRule {
  const def = defs.find((entry) => entry.key === key);
  if (!def) return { visible: true, required: false, label: key };
  const change = own?.[key] ?? {};
  const visible = def.locked || change.visible !== false;
  return {
    visible,
    required: def.locked || (visible && (change.required ?? def.required)),
    label: change.label?.trim() || def.label,
  };
}
export const bgFieldRule = (
  overrides: BGFieldOverrides,
  form: BGFormKey,
  key: string,
): BGFieldRule => fieldRuleOf(BG_FORMS[form].fields, overrides[form], key);

const isEmpty = (value: unknown) =>
  value === undefined ||
  value === null ||
  value === "" ||
  (typeof value === "string" && !value.trim()) ||
  // An amount left at 0 has not been filled in; an unticked box has been answered.
  value === 0;

/** The labels of the shown, required fields that hold nothing. */
export const missingFieldsOf = (
  defs: readonly BGFieldDef[],
  own: OwnFields | undefined,
  values: Record<string, unknown>,
  /** Only these: the rest cannot be filled in where this is asked. */
  only?: readonly string[],
): string[] =>
  defs
    .filter((def) => !only || only.includes(def.key))
    .map((def) => ({ def, rule: fieldRuleOf(defs, own, def.key) }))
    .filter(({ def, rule }) => rule.required && isEmpty(values[def.key]))
    .map(({ rule }) => rule.label);
export const missingBGFields = (
  overrides: BGFieldOverrides,
  form: BGFormKey,
  values: Record<string, unknown>,
  only?: readonly string[],
): string[] =>
  missingFieldsOf(BG_FORMS[form].fields, overrides[form], values, only);

/** Only what differs from the standard, so a later change to a standard label still arrives. */
export function trimFieldsOf<K extends string>(
  forms: Record<K, { fields: BGFieldDef[] }>,
  overrides: Partial<Record<K, OwnFields>>,
): Partial<Record<K, OwnFields>> {
  const kept: Partial<Record<K, OwnFields>> = {};
  for (const form of Object.keys(forms) as K[]) {
    const rows = Object.entries(overrides[form] ?? {}).flatMap(([key, own]) => {
      const def = forms[form].fields.find((entry) => entry.key === key);
      if (!def) return [];
      const change: Partial<BGFieldRule> = {};
      if (own.label?.trim() && own.label.trim() !== def.label)
        change.label = own.label.trim();
      if (!def.locked && own.visible === false) change.visible = false;
      if (
        !def.locked &&
        own.required !== undefined &&
        own.required !== def.required
      )
        change.required = own.required;
      return Object.keys(change).length ? [[key, change] as const] : [];
    });
    if (rows.length) kept[form] = Object.fromEntries(rows);
  }
  return kept;
}
export const trimBGFields = (overrides: BGFieldOverrides): BGFieldOverrides =>
  trimFieldsOf(BG_FORMS, overrides);

/* ── register columns ───────────────────────────────────────────────────────────────────────── */

export type BGListKey =
  | "guarantees"
  | "requests"
  | "calendar"
  | "extensions"
  | "invocations"
  | "cancellations";
export interface BGColumnDef {
  key: string;
  label: string;
  /** Always shown: it is what the row is, or how it stands. */
  locked: boolean;
  /** Not shown until somebody asks for it. */
  extra: boolean;
}
export interface BGColumnRule {
  key: string;
  visible: boolean;
  label: string;
}
/** In the order they are shown. A column's own name is kept only where it was changed. */
export type BGColumnSettings = Partial<
  Record<
    BGListKey | "dashboard",
    Array<{ key: string; visible: boolean; label?: string }>
  >
>;

/** "!key:Label" is always shown, "+key:Label" is offered but not shown at first. */
export const columnDefs = (...rows: string[]): BGColumnDef[] =>
  rows.map((row) => {
    const [name, label] = row.split(":");
    return {
      key: name.replace(/^[!+]/, ""),
      label,
      locked: name[0] === "!",
      extra: name[0] === "+",
    };
  });
const columns = columnDefs;
export const BG_LISTS: Record<BGListKey, { title: string; columns: BGColumnDef[] }> = {
  guarantees: {
    title: "BG Register",
    columns: columns(
      "!number:BG number",
      "+reference:Reference",
      "bank:Bank",
      "beneficiary:Beneficiary",
      "project:Project",
      "purpose:Purpose",
      "+contract:Contract",
      "amount:Amount",
      "+margin:Margin held",
      "+issue:Issue date",
      "expiry:Expiry",
      "days:Days left",
      "claim:Claim expiry",
      "+holder:Original is with",
      "+addedBy:Added by",
      "+remarks:Remarks",
      "!status:Status",
    ),
  },
  requests: {
    title: "BG Requests",
    columns: columns(
      "!number:Request",
      "+asked:Requested on",
      "beneficiary:Beneficiary",
      "project:Project",
      "+purpose:Purpose",
      "+contract:Contract",
      "bank:Bank",
      "amount:Amount",
      "+margin:Required margin",
      "expiry:Expiry",
      "+claim:Claim expiry",
      "by:Requested by",
      "stage:Waiting for",
      "!status:Status",
    ),
  },
  calendar: {
    title: "Expiry Calendar",
    columns: columns(
      "!number:BG number",
      "beneficiary:Beneficiary",
      "project:Project",
      "bank:Bank",
      "amount:Amount",
      "!expiry:Expiry",
      "days:Days left",
      "claim:Claim expiry",
      "status:Status",
    ),
  },
  extensions: {
    title: "Extensions",
    columns: columns(
      "!number:BG number",
      "beneficiary:Beneficiary",
      "project:Project",
      "from:From",
      "to:To",
      "claim:New claim expiry",
      "commission:Commission",
      "margin:Extra margin",
      "+reason:Reason",
      "+by:Asked by",
      "!status:Status",
    ),
  },
  invocations: {
    title: "Claims",
    columns: columns(
      "!number:BG number",
      "beneficiary:Beneficiary",
      "project:Project",
      "notice:Notice",
      "received:Received",
      "claimed:Claimed",
      "paid:Paid",
      "reason:Reason",
      "+by:Recorded by",
      "!status:Status",
    ),
  },
  cancellations: {
    title: "Cancellations",
    columns: columns(
      "!number:BG number",
      "beneficiary:Beneficiary",
      "project:Project",
      "requested:Requested",
      "release:Release",
      "original:Original",
      "reason:Reason",
      "+by:Asked by",
      "+bankReference:Bank reference",
      "!status:Status",
    ),
  },
};
export const BG_LIST_KEYS = Object.keys(BG_LISTS) as BGListKey[];

/** The parts of the dashboard, chosen, named and ordered like the columns of a register. */
export const BG_DASHBOARD_PARTS = {
  dashboard: {
    title: "BG Dashboard",
    columns: columns(
      "limitFigures:Bank limit figures",
      "liveFigures:Live BG figures",
      "attention:Needs attention",
      "expiring:Expiring in the next 12 months",
      "flow:Issued and closed",
      "timeLeft:Time left to expiry",
      "limits:Bank limits",
      "statuses:BGs by status",
      "purposes:Live BGs by purpose",
      "banks:Live BGs by bank",
      "projects:Live BGs by project",
      "beneficiaries:Live BGs by beneficiary",
      "requests:Requests and approval",
      "originals:Original BGs",
      "documents:Documents",
      "margin:Margin held",
      "charges:Commission and charges",
      "extensions:Extensions and amendments",
      "claims:Claims",
      "cancellations:Cancellation and release",
    ),
  },
};
export const bgDashboardParts = (settings: BGColumnSettings): BGColumnRule[] =>
  columnRulesOf(BG_DASHBOARD_PARTS.dashboard.columns, settings.dashboard);

export type SavedColumns =
  | Array<{ key: string; visible: boolean; label?: string }>
  | undefined;
/** A register's columns as the company has set them. One added to the app since takes its usual place. */
export function columnRulesOf(
  defs: readonly BGColumnDef[],
  stored: SavedColumns,
): BGColumnRule[] {
  const saved = (Array.isArray(stored) ? stored : []).filter(
    (row, index, all) =>
      defs.some((def) => def.key === row?.key) &&
      all.findIndex((other) => other?.key === row.key) === index,
  );
  const rows = saved.map((row) => {
    const def = defs.find((entry) => entry.key === row.key)!;
    return {
      key: def.key,
      visible: def.locked || row.visible !== false,
      label: row.label?.trim() || def.label,
    };
  });
  defs.forEach((def, index) => {
    if (rows.some((row) => row.key === def.key)) return;
    const before = defs
      .slice(0, index)
      .reverse()
      .find((entry) => rows.some((row) => row.key === entry.key));
    const at = before ? rows.findIndex((row) => row.key === before.key) + 1 : 0;
    rows.splice(at, 0, { key: def.key, visible: !def.extra, label: def.label });
  });
  return rows;
}
export const bgColumnRules = (
  settings: BGColumnSettings,
  list: BGListKey,
): BGColumnRule[] => columnRulesOf(BG_LISTS[list].columns, settings[list]);

/** What to store for a register: nothing when it is as the app has it. */
export function trimColumnsOf(
  defs: readonly BGColumnDef[],
  rows: BGColumnRule[],
): SavedColumns {
  const kept = rows.map((row) => {
    const def = defs.find((entry) => entry.key === row.key);
    const label = row.label.trim();
    return {
      key: row.key,
      visible: def?.locked ? true : row.visible,
      ...(label && label !== def?.label ? { label } : {}),
    };
  });
  const same = kept.every(
    (row, index) =>
      row.key === defs[index]?.key &&
      row.visible === !defs[index].extra &&
      !("label" in row),
  );
  return same ? undefined : kept;
}
export const trimBGColumns = (
  list: BGListKey,
  rows: BGColumnRule[],
): BGColumnSettings[BGListKey] | undefined =>
  trimColumnsOf(BG_LISTS[list].columns, rows);
