/**
 * Field Control registry for the Project Management module.
 *
 * Covers the module's core entity-creation forms — BOQ Add (manual entry), Indent New, RFQ New,
 * Purchase Order New, Clearance New, Inspection Call New, MDCC, Dispatch Instruction, GRN and MVAC New,
 * recording a Survey, and the Project Mapping and Client dialogs (Settings). An admin can, per organization, override
 * each field's label, whether it's required, and whether it's shown at all — from Settings > Field
 * Control. Project Controls keeps its own fields, under its own Settings.
 *
 * A field marked `locked: true` cannot have its `visible`/`required` overridden — only its label
 * can be customized. Fields are locked when they're the record's own identifying field (a BOQ
 * item's Scope 1/Scope 2/BOQ SL No — the exact combination the duplicate-item check keys off —
 * a PO's vendor, or a Project Mapping's name/global project), or the surrounding form has a
 * hardcoded validation guard beyond the plain "required" mechanism (e.g. PO New's paired
 * start/end date check).
 *
 * Not covered here (by design, same reasoning as Vehicle Management/Recurring Payments/Site
 * Account Statement): the BOQ Excel import wizard (a distinct, bulk-data-integrity mechanism with
 * its own field list and its own duplicate check reusing the same composite key as BOQ Add), and
 * the repeatable line-item pickers (BOQ item selection on Indent/RFQ/PO, vendor/quote selection)
 * — those are specialized multi-select mechanisms, not simple entity fields.
 */

export type PMFormKey =
  | "boqAdd"
  | "indentNew"
  | "rfqNew"
  | "poNew"
  | "mcNew"
  | "inspectionCallNew"
  | "mdccNew"
  | "diNew"
  | "grnNew"
  | "mvacNew"
  | "surveyRecord"
  | "projectMapping"
  | "clientMaster";

export interface PMFieldDef {
  key: string;
  defaultLabel: string;
  defaultRequired: boolean;
  /** Visible/required are fixed when true — only the label can be customized. */
  locked?: boolean;
}

export interface PMFormDef {
  title: string;
  description: string;
  fields: PMFieldDef[];
}

export const PM_FORM_REGISTRY: Record<PMFormKey, PMFormDef> = {
  boqAdd: {
    title: "BOQ — Add Items",
    description: "The manual BOQ entry form under BOQ → Add Items.",
    fields: [
      { key: "subDivision", defaultLabel: "Sub-Division", defaultRequired: false },
      { key: "site", defaultLabel: "Site", defaultRequired: false },
      { key: "scope1", defaultLabel: "Scope 1", defaultRequired: true },
      { key: "scope2", defaultLabel: "Scope 2", defaultRequired: true },
      { key: "category1", defaultLabel: "Category 1", defaultRequired: false },
      { key: "category2", defaultLabel: "Category 2", defaultRequired: false },
      { key: "category3", defaultLabel: "Category 3", defaultRequired: false },
      { key: "erpSlNo", defaultLabel: "ERP SL NO", defaultRequired: false },
      { key: "boqSlNo", defaultLabel: "BOQ SL No", defaultRequired: true, locked: true },
      { key: "description", defaultLabel: "Description", defaultRequired: true, locked: true },
      { key: "unit", defaultLabel: "Unit", defaultRequired: true, locked: true },
      { key: "qty", defaultLabel: "QTY", defaultRequired: true, locked: true },
      { key: "unitRate", defaultLabel: "Unit Rate", defaultRequired: false },
      { key: "budgetPrice", defaultLabel: "Budget Price", defaultRequired: false },
      { key: "fiPercentage", defaultLabel: "F&I %", defaultRequired: false },
      { key: "startDate", defaultLabel: "Start Date", defaultRequired: false },
      { key: "endDate", defaultLabel: "End Date", defaultRequired: false },
      { key: "mdl", defaultLabel: "MDL", defaultRequired: false },
    ],
  },
  indentNew: {
    title: "Indent — New",
    description: "The header fields on the New Indent form (BOQ item lines are a separate picker, not covered here).",
    fields: [
      { key: "indentDate", defaultLabel: "Indent Date", defaultRequired: true, locked: true },
      { key: "requiredDate", defaultLabel: "Required Date", defaultRequired: false },
      { key: "remarks", defaultLabel: "Remarks", defaultRequired: false },
    ],
  },
  rfqNew: {
    title: "RFQ — New",
    description: "The header fields on the New RFQ form (indent-item and vendor selection are separate pickers, not covered here).",
    fields: [
      { key: "rfqDate", defaultLabel: "RFQ Date", defaultRequired: true, locked: true },
      { key: "dueDate", defaultLabel: "Due Date", defaultRequired: false },
      { key: "remarks", defaultLabel: "Remarks", defaultRequired: false },
    ],
  },
  poNew: {
    title: "Purchase Order — New",
    description: "The header fields of the purchase order form, for a new order and for a draft that is changed (items are picked separately, not covered here).",
    fields: [
      { key: "vendorId", defaultLabel: "Vendor", defaultRequired: true, locked: true },
      { key: "poDate", defaultLabel: "PO Date", defaultRequired: true, locked: true },
      { key: "startDate", defaultLabel: "Start Date", defaultRequired: true, locked: true },
      { key: "endDate", defaultLabel: "End Date", defaultRequired: true, locked: true },
      { key: "billToGstin", defaultLabel: "Billed To (GSTIN)", defaultRequired: false },
      { key: "deliverTo", defaultLabel: "Deliver To", defaultRequired: false },
      { key: "discountAmount", defaultLabel: "Discount (₹)", defaultRequired: false },
      { key: "packingForwardingAmount", defaultLabel: "Packing and Forwarding (₹)", defaultRequired: false },
      { key: "freightAmount", defaultLabel: "Freight (₹)", defaultRequired: false },
      { key: "insuranceAmount", defaultLabel: "Insurance (₹)", defaultRequired: false },
      { key: "gstPct", defaultLabel: "GST (%)", defaultRequired: false },
      { key: "paymentTerms", defaultLabel: "Payment Terms", defaultRequired: false },
      { key: "deliveryTime", defaultLabel: "Delivery Time", defaultRequired: false },
      { key: "terms", defaultLabel: "Terms", defaultRequired: false },
      { key: "warrantyMonths", defaultLabel: "Warranty (Months)", defaultRequired: false },
      { key: "ldRatePct", defaultLabel: "LD Rate (%/week)", defaultRequired: false },
      { key: "ldCapPct", defaultLabel: "LD Cap (%)", defaultRequired: false },
      { key: "performanceSecurityPct", defaultLabel: "Performance Security (%)", defaultRequired: false },
    ],
  },
  mcNew: {
    title: "Manufacturing Clearance — New",
    description: "The header fields on the New clearance form (the order lines are a separate picker, not covered here).",
    fields: [
      { key: "vendorId", defaultLabel: "Vendor", defaultRequired: true, locked: true },
      { key: "mcDate", defaultLabel: "Clearance date", defaultRequired: true, locked: true },
      { key: "remarks", defaultLabel: "Remarks", defaultRequired: false },
    ],
  },
  inspectionCallNew: {
    title: "Inspection Call — New",
    description: "The header fields on the New inspection call form (the order lines are a separate picker, not covered here).",
    fields: [
      { key: "vendorId", defaultLabel: "Vendor", defaultRequired: true, locked: true },
      { key: "callDate", defaultLabel: "Date offered", defaultRequired: true, locked: true },
      { key: "inspectorName", defaultLabel: "Inspector", defaultRequired: false },
      { key: "agency", defaultLabel: "Agency", defaultRequired: false },
      { key: "remarks", defaultLabel: "Remarks", defaultRequired: false },
    ],
  },
  // The four supply forms: their own fields are listed in project-management-supply-register.ts,
  // and a test keeps the two in step.
  mdccNew: {
    title: "MDCC — New",
    description: "The header fields on the New MDCC form (the order lines are a separate picker, not covered here).",
    fields: [
      { key: "vendorId", defaultLabel: "Vendor", defaultRequired: true, locked: true },
      { key: "docDate", defaultLabel: "Date", defaultRequired: true, locked: true },
      { key: "counterparty", defaultLabel: "Client representative", defaultRequired: false },
      { key: "validUntil", defaultLabel: "Valid until", defaultRequired: false },
      { key: "remarks", defaultLabel: "Remarks", defaultRequired: false },
    ],
  },
  diNew: {
    title: "Dispatch Instruction — New",
    description: "The header fields on the New dispatch instruction form (the order lines are a separate picker, not covered here).",
    fields: [
      { key: "vendorId", defaultLabel: "Vendor", defaultRequired: true, locked: true },
      { key: "docDate", defaultLabel: "Date", defaultRequired: true, locked: true },
      { key: "counterparty", defaultLabel: "Transporter", defaultRequired: false },
      { key: "consignee", defaultLabel: "Consignee", defaultRequired: false },
      { key: "dispatchBy", defaultLabel: "Dispatch by", defaultRequired: false },
      { key: "vehicleNo", defaultLabel: "Vehicle / LR no.", defaultRequired: false },
      { key: "siteContact", defaultLabel: "Site contact", defaultRequired: false },
      { key: "deliveryAddress", defaultLabel: "Delivery address", defaultRequired: false },
      { key: "remarks", defaultLabel: "Remarks", defaultRequired: false },
    ],
  },
  grnNew: {
    title: "GRN — New",
    description: "The header fields on the New GRN form (the order lines are a separate picker, not covered here).",
    fields: [
      { key: "vendorId", defaultLabel: "Vendor", defaultRequired: true, locked: true },
      { key: "docDate", defaultLabel: "Date", defaultRequired: true, locked: true },
      { key: "counterparty", defaultLabel: "Received by", defaultRequired: false },
      { key: "storeLocation", defaultLabel: "Store / location", defaultRequired: false },
      { key: "challanNo", defaultLabel: "Challan / invoice no.", defaultRequired: false },
      { key: "vehicleNo", defaultLabel: "Vehicle / LR no.", defaultRequired: false },
      { key: "remarks", defaultLabel: "Remarks", defaultRequired: false },
    ],
  },
  // No vendor here: an MVAC covers what several vendors brought, and takes them from the items chosen.
  mvacNew: {
    title: "MVAC — New",
    description: "The header fields on the New certificate form (the items are a separate picker, not covered here).",
    fields: [
      { key: "docDate", defaultLabel: "Date", defaultRequired: true, locked: true },
      { key: "counterparty", defaultLabel: "Client representative", defaultRequired: false },
      { key: "remarks", defaultLabel: "Remarks", defaultRequired: false },
    ],
  },
  surveyRecord: {
    title: "Survey — Record",
    description: "What the surveyor fills in for one BOQ item, on a computer or a phone.",
    fields: [
      { key: "quantity", defaultLabel: "Measured quantity", defaultRequired: true, locked: true },
      { key: "photos", defaultLabel: "Photos", defaultRequired: false },
      { key: "location", defaultLabel: "Where it was measured", defaultRequired: false },
      { key: "remarks", defaultLabel: "Remarks", defaultRequired: false },
    ],
  },
  projectMapping: {
    title: "Project Mapping",
    description: "The Add/Edit dialog under Settings → Manage projects.",
    fields: [
      { key: "projectName", defaultLabel: "Project Name", defaultRequired: true, locked: true },
      { key: "globalProjectId", defaultLabel: "Global Project", defaultRequired: true, locked: true },
      { key: "clientId", defaultLabel: "Client", defaultRequired: false },
      { key: "contractValue", defaultLabel: "Contract Value", defaultRequired: false },
      { key: "description", defaultLabel: "Description", defaultRequired: false },
      { key: "startDate", defaultLabel: "Start Date", defaultRequired: false },
      { key: "endDate", defaultLabel: "End Date", defaultRequired: false },
    ],
  },
  clientMaster: {
    title: "Client Master",
    description: "The Add/Edit dialog under Settings → Clients.",
    fields: [
      { key: "name", defaultLabel: "Client Name", defaultRequired: true, locked: true },
      { key: "gstin", defaultLabel: "GSTIN", defaultRequired: false },
      { key: "pan", defaultLabel: "PAN", defaultRequired: false },
      { key: "address", defaultLabel: "Address", defaultRequired: false },
      { key: "pinCode", defaultLabel: "PIN Code", defaultRequired: false },
      { key: "contactName", defaultLabel: "Contact Person", defaultRequired: false },
      { key: "contactPhone", defaultLabel: "Contact Phone", defaultRequired: false },
      { key: "contactEmail", defaultLabel: "Contact Email", defaultRequired: false },
      { key: "paymentTermsDays", defaultLabel: "Payment Terms (Days)", defaultRequired: false },
      { key: "retentionPct", defaultLabel: "Retention %", defaultRequired: false },
      { key: "defaultTdsPct", defaultLabel: "Default TDS %", defaultRequired: false },
      { key: "warrantyMonths", defaultLabel: "Warranty (Months)", defaultRequired: false },
      { key: "ldRatePct", defaultLabel: "LD Rate (%/week)", defaultRequired: false },
      { key: "ldCapPct", defaultLabel: "LD Cap (%)", defaultRequired: false },
      { key: "performanceSecurityPct", defaultLabel: "Performance Security (%)", defaultRequired: false },
      { key: "inspectionRegime", defaultLabel: "Inspection Regime", defaultRequired: false },
    ],
  },
};

export const PM_FORM_KEYS = Object.keys(PM_FORM_REGISTRY) as PMFormKey[];
