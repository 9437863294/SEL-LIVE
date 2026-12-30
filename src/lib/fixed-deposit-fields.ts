/**
 * Field Control for Fixed Deposits: the fields of every form and the columns of every register,
 * each of which the company can show, require, rename and move. The rules themselves are the ones
 * Bank Guarantee uses. A locked field is one the module cannot run without.
 */

import {
  columnDefs,
  columnRulesOf,
  fieldDefs,
  fieldRuleOf,
  missingFieldsOf,
  type BGColumnDef,
  type BGFieldDef,
  type OwnFields,
  type SavedColumns,
} from "@/lib/bank-guarantee-fields";

export type FDFormKey =
  | "deposit"
  | "assignment"
  | "release"
  | "renewal"
  | "closure"
  | "replacement"
  | "interest";
export type FDFieldOverrides = Partial<Record<FDFormKey, OwnFields>>;

/** "!key:Label" is locked, "*key:Label" required by default, "key:Label" optional. */
export const FD_FORMS: Record<
  FDFormKey,
  { title: string; fields: BGFieldDef[] }
> = {
  deposit: {
    title: "Fixed deposit",
    fields: fieldDefs(
      "!fdType:FD type",
      "!bankId:Bank",
      "!fdNumber:FD number",
      "!holderName:FD holder",
      "holderType:Holder type",
      "jointHolderName:Joint holder",
      "nomineeName:Nominee",
      "pan:PAN",
      "beneficialOwner:Beneficial owner",
      "projectId:Project",
      "!purpose:Purpose",
      "sourceOfFunds:Source of funds",
      "!principalAmount:Principal amount",
      "currency:Currency",
      "!valueDate:Deposit date",
      "tenureMonths:Tenure (months)",
      "tenureDays:Tenure (days)",
      "!maturityDate:Maturity date",
      "*interestRate:Interest rate (% a year)",
      "interestCalculationMethod:Interest method",
      "interestPaymentFrequency:Interest is paid",
      "!eligibleMarginPercentage:Usable as margin %",
      "prematureClosurePenalty:Premature closure penalty %",
      "autoRenewal:Auto renewal",
      "lienMarked:Lien marked",
      "lienHolder:Lien holder",
      "lienDate:Lien date",
      "lienAmount:Lien amount",
      "lienPurpose:Lien purpose",
      "bankConfirmationReference:Bank confirmation reference",
      "remarks:Remarks",
    ),
  },
  assignment: {
    title: "Assignment to a BG or LC",
    fields: fieldDefs(
      "!instrumentType:Assign to",
      "instrumentId:From the register",
      "!instrumentNumber:Number",
      "!bankId:Bank",
      "projectId:Project",
      "partyName:Beneficiary or vendor",
      "instrumentAmount:BG or LC amount",
      "marginPercentage:Margin %",
      "!assignmentDate:Assignment date",
      "!obligationEndDate:Needed until",
      "expectedReleaseDate:Expected release",
      "purpose:Purpose",
      "remarks:Remarks",
    ),
  },
  release: {
    title: "Release",
    fields: fieldDefs(
      "!amount:Amount to release",
      "!effectiveDate:Release date",
      "bankConfirmationReference:Bank reference",
      "*reason:Reason",
    ),
  },
  renewal: {
    title: "Renewal",
    fields: fieldDefs(
      "newFdNumber:New FD number",
      "!newValueDate:Renewed from",
      "!newMaturityDate:New maturity date",
      "interestReceived:Interest from the old FD",
      "tdsAmount:TDS",
      "additionalDepositAmount:Money added",
      "withdrawalAmount:Money taken out",
      "!renewalPrincipalAmount:New principal",
      "!newInterestRate:New interest rate (% a year)",
      "newMaturityAmount:New maturity amount",
      "renewalReason:Reason",
    ),
  },
  closure: {
    title: "Closure",
    fields: fieldDefs(
      "!closureType:Kind of closure",
      "!proposedDate:Closing date",
      "actualInterest:Interest",
      "tdsAmount:TDS",
      "penaltyAmount:Penalty",
      "otherCharges:Other charges",
      "creditAccountId:Paid into",
      "*reason:Reason",
    ),
  },
  replacement: {
    title: "Replacement",
    fields: fieldDefs(
      "!replacementFdId:New FD",
      "!amount:Amount",
      "*reason:Reason",
    ),
  },
  interest: {
    title: "Interest received",
    fields: fieldDefs(
      "!date:Received on",
      "!amount:Interest before TDS",
      "tdsAmount:TDS",
      "bankReference:Bank reference",
      "remarks:Remarks",
    ),
  },
};
export const fdFieldRule = (
  overrides: FDFieldOverrides,
  form: FDFormKey,
  key: string,
) => fieldRuleOf(FD_FORMS[form].fields, overrides[form], key);
export const missingFDFields = (
  overrides: FDFieldOverrides,
  form: FDFormKey,
  values: Record<string, unknown>,
  only?: readonly string[],
) => missingFieldsOf(FD_FORMS[form].fields, overrides[form], values, only);

export type FDListKey =
  | "deposits"
  | "assignments"
  | "releases"
  | "renewals"
  | "closures"
  | "replacements"
  | "approvals";
export type FDColumnSettings = Partial<Record<FDListKey, SavedColumns>>;

/** "!key:Label" is always shown, "+key:Label" is offered but not shown at first. */
export const FD_LISTS: Record<
  FDListKey,
  { title: string; columns: BGColumnDef[] }
> = {
  deposits: {
    title: "FD Register",
    columns: columnDefs(
      "!number:FD number",
      "+reference:Reference",
      "bank:Bank",
      "+branch:Branch",
      "holder:Holder",
      "+type:Type",
      "+purpose:Purpose",
      "+project:Project",
      "principal:Principal",
      "+rate:Rate %",
      "+eligible:Usable as margin",
      "bg:On BGs",
      "lc:On LCs",
      "reserved:Reserved",
      "available:Available",
      "+value:Deposit date",
      "maturity:Maturity",
      "days:Days left",
      "+maturityAmount:Maturity amount",
      "+interest:Interest received",
      "+addedBy:Added by",
      "!status:Status",
    ),
  },
  assignments: {
    title: "Assignments",
    columns: columnDefs(
      "!fd:FD number",
      "bank:Bank",
      "kind:BG or LC",
      "!instrument:Number",
      "party:Party",
      "project:Project",
      "assigned:Assigned",
      "held:Held now",
      "+date:Assigned on",
      "until:Needed until",
      "+release:Expected release",
      "+exception:Exception",
      "+by:Added by",
      "!status:Status",
    ),
  },
  releases: {
    title: "Releases",
    columns: columnDefs(
      "!fd:FD number",
      "kind:BG or LC",
      "instrument:Number",
      "amount:Amount",
      "+type:Full or partial",
      "date:Release date",
      "reference:Bank reference",
      "reason:Reason",
      "+by:Asked by",
      "!status:Status",
    ),
  },
  renewals: {
    title: "Renewals",
    columns: columnDefs(
      "!fd:FD number",
      "new:New FD number",
      "principal:New principal",
      "rate:New rate %",
      "maturity:New maturity",
      "+maturityAmount:New maturity amount",
      "+carry:Assignments",
      "reason:Reason",
      "+by:Asked by",
      "+reference:Bank reference",
      "!status:Status",
    ),
  },
  closures: {
    title: "Closures",
    columns: columnDefs(
      "!fd:FD number",
      "type:Kind",
      "date:Closing date",
      "principal:Principal",
      "+interest:Interest",
      "net:Net proceeds",
      "loss:Less than expected",
      "+account:Paid into",
      "reason:Reason",
      "+by:Asked by",
      "+reference:Bank reference",
      "!status:Status",
    ),
  },
  replacements: {
    title: "Replacements",
    columns: columnDefs(
      "!fd:Old FD",
      "!new:New FD",
      "instrument:BG or LC",
      "amount:Amount",
      "reason:Reason",
      "by:Asked by",
      "+reference:Bank reference",
      "!status:Status",
    ),
  },
  approvals: {
    title: "Pending Approvals",
    columns: columnDefs(
      "!what:Request",
      "!fd:FD number",
      "detail:Details",
      "amount:Amount",
      "by:Asked by",
      "asked:Asked on",
      "days:Days waiting",
      "stage:Waiting for",
    ),
  },
};
export const fdColumnRules = (settings: FDColumnSettings, list: FDListKey) =>
  columnRulesOf(FD_LISTS[list].columns, settings[list]);
