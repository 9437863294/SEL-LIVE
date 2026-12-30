import { Timestamp } from "firebase/firestore";
import { z } from "zod";
import type { UserGreytHRLink } from "./greythr-linking";

/** ---------- Shared small types used below ---------- **/

export type UploadRequirement = "Required" | "Optional" | "Not Required";

export interface AssignedTo {
  primary: string;
  alternative?: string;
  /**
   * Anyone else who acts for this project or department, after the primary and alternative.
   * Daily Requisition only (src/lib/daily-requisition-flow.ts); other modules read the first two.
   */
  additional?: string[];
}

/** Allow richer per-step action config */
export type ActionConfig = {
  name: string;
  requiresComment?: boolean;
  requiresAttachment?: boolean;
  nextStatus?: string;
  departmentId?: string; // Specific for 'Create Expense Request'
};

/** ---------- Core app types ---------- **/

export interface Module {
  id: string;
  title: string;
  content: string;
  tags: string[];
  icon: string;
}

export interface User {
  id: string;
  name: string;
  email: string;
  mobile: string;
  role: string;
  status: "Active" | "Inactive";
  photoURL?: string;
  isOnline?: boolean;
  lastSeen?: Timestamp;
  theme?: {
    color?: string;
    font?: string;
    sessionDuration?: number;
    /** Look of the mobile floating bottom navigation — see `src/components/navigation/themes.ts`. */
    navStyle?: string;
    /** Light, dark or follow the device — see `src/components/theme/theme-preferences.ts`. */
    mode?: string;
  };
  organizationId?: string;
  organizationName?: string;
  /**
   * The greytHR employee this login belongs to.
   *
   * `employeeId` is the join itself and stays top level because `indexUsersByEmployeeId` and the
   * employee picker's queries already read it there. `greytHR` records how the link was made and by
   * whom — see `src/lib/greythr-linking.ts`. Both optional: contractors and service accounts have no
   * HR record, and pre-existing users have neither field until they are linked.
   */
  employeeId?: string;
  employeeNo?: string;
  greytHR?: UserGreytHRLink;
  /**
   * The person's current job title and department, from the greytHR-synced `employees` record
   * this login is linked to.
   *
   * **Derived, never persisted.** Joined on read by `attachDesignations`
   * (`src/lib/people-directory.ts`) so every person picker in the application can label a row
   * with who somebody *is* rather than with `role`, which names a permission bundle an
   * administrator attached to the login. Nothing writes these back: every write to
   * `users/{uid}` in this codebase sets named fields rather than spreading a user object.
   *
   * Absent for contractors, service accounts and anyone not yet linked — those rows fall back
   * to `role`, which is what they showed before this existed.
   */
  designation?: string | null;
  department?: string | null;
  /** Posting location, from the same record. Derived and never persisted, as above. */
  location?: string | null;
  /**
   * Why — and, for a temporary one, until when — the account is deactivated. Written by Access
   * Management's "Disable account"; a legacy Inactive user, or one deactivated from User Management,
   * has none. Cleared on reactivation.
   */
  deactivation?: UserDeactivation | null;
}

export interface UserDeactivation {
  /** ISO timestamp after which the account reactivates on its own; null for a permanent one. */
  until?: string | null;
  reason: string;
  deactivatedBy: string;
  deactivatedByName: string;
  /** ISO timestamp. */
  deactivatedAt: string;
}

export interface SavedUser {
  id: string;
  name: string;
  email: string;
  photoURL: string;
  pin?: string; // 4-digit PIN for quick device sign-in
  password?: string; // Base64-encoded password (not secure - consider alternatives)
}

export interface Department {
  id: string;
  name: string;
  /**
   * The head of department's user id — E-Approval and HR route to it. Empty for none; older records
   * may hold "N/A".
   */
  head: string;
  /** The head's name when it was picked, for screens that show it without looking the user up. */
  headName?: string;
  status: "Active" | "Inactive";
}

export interface Signature {
  id: string;
  designation: string;
  name: string;
}

export interface Project {
  id: string;
  projectName: string;
  siteCode: string;
  projectSite: string;
  projectDivision: string;
  location: string;
  siteInCharge: string;
  status: "Active" | "Inactive";
  billingRequired?: boolean;
  stockManagementRequired?: boolean;
  woNo?: string;
  signatures?: Signature[];
  projectDescription?: string;
  // Client/contract linkage — optional so every existing project (created before this existed)
  // keeps working unchanged; only Project Management's client-facing features read these.
  clientId?: string;
  clientName?: string;
  contractValue?: number;
  loaRef?: string;
  loaDate?: string;
  retentionPct?: number;
  /** The sites the project is split into on the ground — see `src/lib/project-subdivisions.ts`. */
  subdivisions?: ProjectSubdivision[];
  /**
   * Set once the project's Billing Recon data has been moved out of the register it shared with
   * Project Management — see `src/lib/billing-recon/register.ts`. Absent = still shared.
   */
  billingReconSeparation?: import("@/lib/billing-recon/register").BillingReconSeparation;
}

/**
 * One sub-division site of a project: a section, substation or work front with its own code and
 * in-charge. Kept as an array on the project document, so every module that already reads
 * `projects` gets them with no extra read.
 */
export interface ProjectSubdivision {
  /** Unique within the project only. */
  id: string;
  name: string;
  code?: string;
  location?: string;
  siteInCharge?: string;
  status: "Active" | "Inactive";
}

/** A client (the paying customer) a project is executed for. Independent of `Project` — one
 * client can have many projects, referenced by `Project.clientId`. */
export interface Client {
  id: string;
  name: string;
  gstin?: string;
  pan?: string;
  addresses?: string[];
  contacts?: ContactPerson[];
  paymentTermsDays?: number;
  retentionPct?: number;
  defaultTdsPct?: number;
  // Flow-down terms — what this client's contract obligates SEL to, so every PO to a vendor can
  // be checked against them (see computeFlowDownCheck in purchase-orders.ts). Defaults here save
  // re-entering the same contractual terms on every PO; a PO can still legitimately differ.
  warrantyMonths?: number;
  ldRatePct?: number;
  ldCapPct?: number;
  performanceSecurityPct?: number;
  inspectionRegime?: string;
  status: "Active" | "Inactive";
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Site {
  id: string;
  name: string;
  location: string;
}

export interface Role {
  id: string;
  name: string;
  permissions: Record<string, string[]>;
  /**
   * Everything below is optional and was added by the access-management layer
   * (`src/lib/access-control.ts`). Every role document written before it exists has none of these
   * fields, and the resolver treats their absence as "active, system role, no description" — so a
   * role that predates this keeps granting exactly what it granted.
   */
  description?: string;
  /** `'Inactive'` or `'Disabled'` stops the role granting. Absent means active. */
  status?: "Active" | "Inactive" | "Disabled";
  /** `'Custom'` marks a role built in the Role Builder. Absent is treated as `'System'`. */
  type?: "System" | "Custom";
  /** Set when the role was created by duplicating another, for the role library's lineage badge. */
  duplicatedFromRoleId?: string;
  duplicatedFromRoleName?: string;
  createdAt?: Timestamp | string;
  createdBy?: string;
  createdByName?: string;
  updatedAt?: Timestamp | string;
  updatedBy?: string;
  updatedByName?: string;
}

export const permissionModules = {
  "Module Hub": ["View Module", "Create", "Edit", "Delete"],
  "Fixed Deposit Management": {
    "View Module": [],
    Dashboard: ["View", "Export"],
    "FD Register": ["View", "Add", "Edit", "Delete", "Export"],
    "Maturity Calendar": ["View"],
    "Available FDs": ["View", "Assign"],
    Assignments: ["View", "Add", "Approve", "Reject", "Release", "Replace"],
    Renewals: ["View", "Request", "Approve", "Reject", "Complete"],
    Closures: ["View", "Request", "Approve", "Reject", "Complete"],
    Releases: ["View", "Request", "Approve", "Reject"],
    Replacements: ["View", "Request", "Approve", "Reject", "Complete"],
    Documents: ["View", "Upload", "Archive", "Download"],
    Approvals: ["View", "Approve", "Reject", "Return"],
    Reports: ["View", "Export"],
    "Import & Reconciliation": ["View", "Import", "Export Exceptions"],
    Settings: ["View", "Edit"],
  },
  "Chat System": {
    "View Module": [],
    Conversations: ["View", "Send"],
    Groups: ["Create"],
  },
  "Site Fund Requisition": [
    "View Module",
    "Create Requisition",
    "Edit Requisition",
    "Delete Requisition",
    "Approve Request",
    "Reject Request",
    "View Dashboard",
    "View History",
    "Revise Request",
    "View Settings",
    "View Summary",
    "View Planned vs Actual",
    "View All",
  ],
  "Site Fund Requisition 2": {
    "View Module": [],
    Requests: ["View", "New Request", "Edit", "Delete", "View All"],
    Reports: {
      View: [],
      "Site Fund Summary": ["View"],
    },
    Settings: ["View", "Edit Workflow", "View Workflow"],
  },
  "Site Fund Request": {
    "View Module": [],
    Dashboard: ["View"],
    Requests: [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Approve",
      "Reject",
      "View All",
    ],
    Reports: ["View", "Export"],
    Settings: ["View", "Edit", "View Workflow", "Edit Workflow"],
  },
  "Daily Requisition": {
    "View Module": [],
    "Entry Sheet": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "View Checklist",
      "Export",
      "Cancel",
    ],
    "Receiving at Finance": [
      "View",
      "Mark as Received",
      "Return to Pending",
      "Reject",
      "Cancel",
    ],
    "GST & TDS Verification": [
      "View",
      "Verify",
      "Re-verify",
      "Return to Pending",
      "Send for Payment",
    ],
    "Processed for Payment": [
      "View",
      "Mark as Received for Payment",
      "Approve",
    ],
    "Manage Documents": [
      "View",
      "Upload",
      "Download",
      "Mark as Missing",
      "Not Required",
      "Move to Pending",
    ],
    Settings: [
      "View",
      "Edit Serial Nos",
      "Edit User Rights",
      "View Workflow",
      "Edit Workflow",
    ],
    Reports: ["View", "Export"],
    "Field Control": ["View", "Edit"],
    "Data Control": ["View", "Edit"],
    "Audit Log": ["View", "Export"],
  },
  "Billing Recon": {
    "View Module": [],
    BOQ: ["View", "Import", "Add Manual", "Clear BOQ", "Delete Items"],
    JMC: [
      "View",
      "Create Work Order",
      "Create JMC Entry",
      "View Log",
      "Delete JMC",
      "View Certified JMC",
      "View Settings",
      "Edit Settings",
      "Edit Serial Nos",
      "View Reports",
    ],
    MVAC: [
      "View",
      "Create Work Order",
      "Create MVAC Entry",
      "View Log",
      "Delete MVAC",
      "View Certified MVAC",
      "View Settings",
      "Edit Settings",
      "Edit Serial Nos",
      "View Reports",
    ],
    Billing: [
      "View",
      "Create Bill",
      "Proforma/Advance Bill",
      "Edit Bill",
      "Delete Bill",
      "View Settings",
      "Edit Settings",
    ],
    "Combined Log": ["View"],
  },
  "Subcontractors Management": {
    "View Module": [],
    "Manage Subcontractors": ["View", "Add", "Edit", "Delete"],
    "Work Order": ["View", "Create", "Edit", "Delete"],
    Billing: [
      "View",
      "Create Bill",
      "Proforma/Advance Bill",
      "View Log",
      "Edit Bill",
      "Delete Bill",
      "View Settings",
      "Edit Settings",
    ],
    Reports: {
      View: [],
      "Work Order Progress": ["View"],
      "Billing Summary": ["View"],
    },
    "Audit Log": ["View", "Export"],
  },
  "Bank Balance": {
    "View Module": [],
    Accounts: ["View", "Add", "Edit", "Delete"],
    "DP Management": ["View", "Add", "Delete"],
    "Opening Utilization": ["View", "Edit"],
    "Daily Log": ["View"],
    "Interest Rate": ["View", "Add", "Delete"],
    "Monthly Interest": ["View", "Edit"],
    "Payment Entry Settings": ["View", "Edit"],
    "Field Control": ["View", "Edit"],
    "Date Control": ["View", "Edit"],
    "Month Closure": ["View", "Close", "Reopen"],
    Expenses: ["View", "Add", "Delete"],
    Receipts: ["View", "Add", "Delete"],
    "Internal Transaction": ["View", "Add", "Edit", "Delete"],
    Reports: ["View"],
  },
  Expenses: {
    "View Module": [],
    Departments: ["View", "Create", "Edit"],
    "Expense Requests": ["View All"],
    Reports: ["View", "Export"],
    Settings: ["View", "Edit Serial Nos", "Manage Accounts"],
    "Field Control": ["View", "Edit"],
    "Data Control": ["View", "Edit"],
    "GST Registrations": ["View", "Edit"],
    "Audit Log": ["View", "Export"],
    "User Roles": ["View", "Edit"],
  },
  Loan: {
    "View Module": [],
    Dashboard: ["View"],
    "Add Loan": ["Create"],
    "Loan Details": ["View", "Update EMI"],
    Reports: ["View"],
  },
  "Letter of Credit Management": {
    "View Module": [],
    Dashboard: ["View", "Export"],
    "LC Requests": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Submit",
      "Cancel",
      "Export",
    ],
    "LC Register": ["View", "Edit", "Export"],
    "Pending Approvals": ["View", "Approve", "Reject", "Return", "Put On Hold"],
    "LC Opening": ["View", "Add", "Edit", "Submit to Bank", "Open"],
    "Hundis & Bills": ["View", "Add", "Edit", "Verify", "Accept", "Reject"],
    "Shipment & Documents": [
      "View",
      "Add",
      "Edit",
      "Upload",
      "Verify",
      "Resolve Discrepancy",
    ],
    "Payment Due Calendar": ["View", "Export"],
    "Payment Processing": [
      "View",
      "Add",
      "Edit",
      "Approve",
      "Record Payment",
      "Reverse",
    ],
    "LC Amendments": [
      "View",
      "Add",
      "Edit",
      "Approve",
      "Submit to Bank",
      "Complete",
    ],
    "Vendor Settlement": ["View", "Add", "Edit", "Close"],
    "Client Recovery": ["View", "Add", "Edit", "Record Receipt", "Write Off"],
    "Margin & FD Linkage": ["View", "Assign", "Reserve", "Release", "Override"],
    "LC Closure": ["View", "Request", "Approve", "Complete", "Cancel"],
    Reports: ["View", "Export"],
    "Import & Reconciliation": [
      "View",
      "Import",
      "Export Exceptions",
      "Activate",
    ],
    Settings: ["View", "Edit"],
  },
  "Bank Guarantee Management": {
    "View Module": [],
    Dashboard: ["View", "Export"],
    "BG Requests": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Submit",
      "Cancel",
      "Export",
    ],
    "BG Register": ["View", "Add", "Edit", "Delete", "Export"],
    "Pending Approvals": ["View", "Approve", "Reject", "Return", "Put On Hold"],
    "BG Issuance": ["View", "Add", "Edit", "Submit to Bank", "Issue"],
    "Extension & Amendment": [
      "View",
      "Add",
      "Edit",
      "Approve",
      "Submit to Bank",
      "Complete",
    ],
    "Expiry Calendar": ["View", "Record Decision", "Export"],
    "Original BG Movement": ["View", "Add", "Edit", "Record Return"],
    "Beneficiary Acknowledgement": ["View", "Add", "Edit", "Complete"],
    "Document Management": ["View", "Upload", "Archive", "Download"],
    "Invocation & Claims": [
      "View",
      "Add",
      "Edit",
      "Approve Settlement",
      "Close",
    ],
    "Cancellation & Release": [
      "View",
      "Request",
      "Approve",
      "Submit to Bank",
      "Complete",
      "Cancel",
    ],
    "Margin & FD Linkage": ["View", "Assign", "Reserve", "Release", "Override"],
    "Commission Reconciliation": [
      "View",
      "Add",
      "Edit",
      "Reconcile",
      "Record Refund",
    ],
    Reports: ["View", "Export"],
    "Import & Reconciliation": [
      "View",
      "Import",
      "Export Exceptions",
      "Activate",
    ],
    Settings: [
      "View",
      "Edit",
      "Manage Beneficiaries",
      "Manage Contracts",
      "Manage Limits",
    ],
  },
  Insurance: {
    "View Module": [],
    "Personal Insurance": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Renew",
      "View History",
    ],
    "Project Insurance": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Renew",
      "View History",
      "Mark as Not Required",
    ],
    "Premium Due": ["View"],
    "Maturity Due": ["View"],
    "My Tasks": ["View"],
    Reports: ["View Reports"],
    Settings: ["View"],
    "Settings.Holders": ["View", "Add", "Edit", "Delete"],
    "Settings.Companies": ["View", "Add", "Edit", "Delete"],
    "Settings.Categories": ["View", "Add", "Edit", "Delete"],
    "Settings.Assets": ["View", "Add", "Edit", "Delete"],
  },
  Employee: {
    "View Module": [],
    Manage: ["View", "Add", "Edit", "Delete"],
    Sync: ["Sync from GreytHR"],
    Categories: ["View"],
    "Position Details": ["View"],
    Salary: ["View", "Sync"],
  },
  "Vehicle Management": {
    "View Module": [],
    "Vehicle Master": ["View", "Add", "Edit", "Delete", "Import", "Export"],
    "Insurance Management": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Import",
      "Export",
    ],
    "PUC Management": ["View", "Add", "Edit", "Delete", "Import", "Export"],
    "Fitness Certificate Management": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Import",
      "Export",
    ],
    "Road Tax Management": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Import",
      "Export",
    ],
    "Permit Management": ["View", "Add", "Edit", "Delete", "Import", "Export"],
    "Maintenance Management": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Import",
      "Export",
    ],
    "Fuel Management": ["View", "Add", "Edit", "Delete", "Import", "Export"],
    "Trip Management": ["View", "Add", "Edit", "Delete", "Export"],
    "Driver Management": ["View", "Add", "Edit", "Delete", "Import", "Export"],
    "Employee Trip Reimbursement": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Import",
      "Export",
      "Approve",
    ],
    "Document Management": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Import",
      "Export",
    ],
    "Driver Mobile": ["View"],
    "Driver Mobile Trip": ["View", "Add", "Edit"],
    "Driver Mobile Fuel": ["View", "Add", "Edit", "Delete"],
    "Driver Daily Status": ["View", "Add", "Edit", "Delete"],
    Settings: ["View", "Edit"],
    Reports: ["View", "Export"],
  },
  "Driver Management": {
    "View Module": [],
    "Driver Mobile Hub": ["View"],
    "Assigned Vehicle Details": ["View"],
    "Driver Fuel": ["View", "Add", "Edit", "Delete"],
    "Driver Daily Status": ["View", "Add", "Edit", "Delete"],
    "Driver Trips": ["View", "Add", "Edit"],
    "Employee Trip Log": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Import",
      "Export",
      "Approve",
    ],
    "Trip Management": ["View", "Add", "Edit", "Delete", "Export"],
  },
  "Store & Stock Management": {
    "View Module": [],
    Inventory: [
      "View Inventory",
      "View Cost",
      "Create Receipt",
      "Post Receipt",
      "Create Issue",
      "Post Issue",
      "Create Transfer",
      "Approve Transfer",
      "Dispatch Transfer",
      "Receive Transfer",
      "Perform Stock Adjustment",
      "Perform Stock Count",
      "Approve Stock Count",
      "View Reports",
      "Allow Negative Inventory",
      "Manage All",
    ],
    Projects: [
      "View Dashboard",
      "View Inventory",
      "View Transactions",
      "View Conversions",
      "View BOM",
      "View BOQ",
      "View Reports",
      "View AI Forecast",
    ],
    Settings: ["View", "Edit", "Manage Projects", "Manage Properties", "Create Item", "Edit Item", "Create Location", "Edit Location"],
  },
  "Project Management": {
    "View Module": [],
    BOQ: ["View", "Import", "Add Manual", "Delete", "Export"],
    Indent: ["View", "Add", "Delete"],
    RFQ: ["View", "Add", "Delete", "Send", "Enter Quote", "Award"],
    "Purchase Orders": ["View", "Add", "Edit", "Delete", "Issue", "Receive", "Cancel"],
    MDL: ["View", "Edit"],
    Supply: ["View"],
    Survey: ["View", "Record"],
    "Requirement Planner": ["View", "Edit Schedule"],
    "Manufacturing Clearance": ["View", "Clear", "Reject"],
    Inspections: ["View", "Request", "Record Result"],
    MDCC: ["View", "Request", "Issue"],
    GRN: ["View", "Record"],
    MVAC: ["View", "Request", "Verify", "Sign", "Release Billing"],
    Documents: ["View", "Add", "Delete"],
    Drawing: ["View", "Collect"],
    Civil: ["View", "Add", "Edit", "Delete", "Export"],
    Erection: ["View", "Add", "Edit", "Delete", "Export"],
    "Tower Progress": [
      "View",
      "Add Tower",
      "Edit Tower",
      "Delete Tower",
      "Import Towers",
      "Update Progress",
      "Verify Progress",
      "View Reports",
      "Export",
      "View Settings",
      "Edit Settings",
    ],
    Clients: ["View", "Add", "Edit", "Delete"],
    "Variation Orders": ["View", "Add", "Approve", "Reject"],
    "Project Mappings": ["View", "Add", "Edit", "Delete"],
    Settings: ["View", "Edit", "Manage Field Control"],
  },
  "Vendor Management": {
    "View Module": [],
    Vendors: ["View", "Add", "Edit", "Delete"],
  },
  // Client billing and collections (Bill Tracking & Collection Management). Separate from Billing
  // Recon, which raises subcontractor bills. "All Projects" lifts the project scope; without it a
  // holder sees only the projects granted to them in Access Management. Recording a receipt and
  // verifying it are separate actions on purpose — only verified receipts reduce the outstanding.
  "Bill Tracking": {
    "View Module": [],
    "All Projects": ["View"],
    Dashboard: ["View"],
    Bills: ["View", "Add", "Edit", "Delete", "Verify", "Approve", "Override Status", "Edit After Approval", "Certify"],
    Collections: ["View", "Add", "Edit", "Verify", "Cancel", "Hold Unallocated"],
    Retention: ["View", "Manage"],
    "Follow-ups": ["View", "Add", "Edit"],
    Targets: ["View", "Manage"],
    Import: ["View", "Import", "Rollback"],
    Reports: ["View", "Export"],
    Settings: ["View", "Manage", "Close Month"],
  },
  "Site Account Statement": {
    "View Module": [],
    "All Projects": ["View"],
    Dashboard: ["View"],
    Payments: ["View", "Add", "Edit", "Delete", "Export"],
    Expenses: ["View", "Add", "Edit", "Delete", "Export"],
    Budget: ["View", "Add", "Edit", "Delete", "Export"],
    "Tender Budget": ["View", "Add", "Edit", "Delete"],
    "Tender Forecast": ["View", "Add", "Edit"],
    "Expense Categories": ["View", "Add", "Edit", "Delete"],
    "Project Settings": ["View", "Add", "Edit", "Delete"],
    "Budget Alerts": ["View", "Edit"],
    Reports: ["View", "Export"],
  },
  Settings: {
    "View Module": [],
    "Manage Department": ["View", "Add", "Edit", "Delete"],
    "Manage Project": ["View", "Add", "Edit", "Delete"],
    "Employee Management": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Sync from GreytHR",
    ],
    "User Management": ["View", "Add", "Edit", "Delete", "Switch User"],
    "Role Management": ["View", "Add", "Edit", "Delete"],
    "Working Hrs": ["View", "Edit"],
    "Serial No. Config": ["View", "Edit"],
    Appearance: ["View", "Edit"],
    "Email Authorization": ["View", "Send Request", "Revoke"],
    "Login Expiry": ["View", "Edit"],
    "Session Management": ["View", "Edit", "Delete"],
    "Location Tracking": ["View", "Edit"],
    "Audit Logs": ["View"],
  },
};

/** ---------- Requisition & workflow-related ---------- **/

export interface Requisition {
  id: string;
  requisitionId: string;
  projectId: string;
  departmentId: string;
  amount: number;
  partyName: string;
  description: string;
  date: string; // ISO
  raisedBy: string;
  raisedById: string;
  createdAt: Timestamp;
  updatedAt?: Timestamp;
  /** Set when the item enters a new workflow step — used for TAT escalation */
  stepEnteredAt?: Timestamp;
  /** Set by the escalation checker to prevent duplicate notifications */
  escalationNotifiedStepId?: string;
  status: "Pending" | "In Progress" | "Completed" | "Rejected" | "Needs Review";
  stage: string;
  currentStepId: string | null;
  assignees: string[];
  deadline: Timestamp | null;
  history: ActionLog[];
  attachments?: Attachment[];
  expenseRequestNo?: string;
}

export interface Attachment {
  name: string;
  url: string;
}

export interface ActionLog {
  action: string;
  comment: string;
  userId: string;
  userName: string;
  timestamp: Timestamp;
  stepName: string;
  attachment?: { name: string; url: string };
}

/**
 * WORKFLOW STEP (Discriminated Union)
 * - User-based => assignedTo: string[] ([primary, alternative?])
 * - Role/Project/Department-based => assignedTo: Record<id, AssignedTo>
 */
export type WorkflowAssignmentType =
  | "User-based"
  | "Role-based"
  | "Project-based"
  | "Department-based"
  | "Amount-based";

export interface WorkflowStepBase {
  id: string;
  name: string;
  tat: number; // in hours
  actions: (string | ActionConfig)[]; // <-- widened
  upload: UploadRequirement;
  /** Instructions shown to the assignee when this step is active */
  description?: string;
  /** User IDs to notify via in-app/email when this step becomes active */
  notifyUserIds?: string[];
  /** Escalation: user ID to escalate to when TAT threshold is reached */
  escalationUserId?: string;
  /** Percentage of TAT elapsed before escalation fires (default 80) */
  escalationThreshold?: number;
  /**
   * Daily Requisition (src/lib/daily-requisition-flow.ts): 'verification' marks a Verification
   * step — its assignee verifies, or hands it to someone else. Absent on a built-in stage.
   */
  kind?: "verification";
  /** A reference that survives reordering (`id` is the step's position). */
  key?: string;
  /**
   * Whether the step's people may hand a requisition to someone else. Absent = on for a
   * Verification step, off for a built-in stage.
   */
  allowHandOver?: boolean;
  /** Who it may be handed to. Empty or absent = anyone. */
  handOverUserIds?: string[];
  /** The earlier steps (by `key`) this step may take a requisition from before it arrives. */
  takeFrom?: string[];
}

export interface WorkflowStepUser extends WorkflowStepBase {
  assignmentType: "User-based";
  assignedTo: string[]; // [primary, alternative?]
}

export interface WorkflowStepMapped extends WorkflowStepBase {
  assignmentType: "Role-based" | "Project-based" | "Department-based";
  assignedTo: Record<string, AssignedTo>;
}

export interface AmountBasedCondition {
  id: string;
  type: "Below" | "Between" | "Above";
  amount1: number;
  amount2?: number;
  userId: string;
  alternativeUserId?: string;
}

export type WorkflowStep =
  | WorkflowStepUser
  | WorkflowStepMapped
  | (WorkflowStepBase & {
      assignmentType: "Amount-based";
      assignedTo: AmountBasedCondition[];
    });

/** ---------- Serial number config ---------- **/

export interface SerialNumberConfig {
  prefix: string;
  format: string; // e.g., YYYYMMDD
  suffix: string;
  startingIndex: number;
}

/** ---------- Expenses ---------- **/

export interface ExpenseRequest {
  id: string;
  requestNo: string;
  departmentId: string;
  projectId: string;
  amount: number;
  description: string;
  headOfAccount: string;
  subHeadOfAccount: string;
  remarks: string;
  partyName: string;
  generatedByDepartment: string;
  generatedByUser: string;
  generatedByUserId: string;
  receptionNo: string;
  receptionDate: string;
  createdAt: string;
  /** GST & TDS captured when the request was raised; carried into its requisition. See src/lib/statutory.ts. */
  statutory?: import("@/lib/statutory").ExpenseStatutory;
  /** The company GST registration this bill was attributed to; '' lets the chain decide. See src/lib/gst-registrations.ts. */
  gstRegistrationId?: string;
  /** The account the payment goes to — from the Employee module when the party is an employee. See src/lib/expenses-bank.ts. */
  bankDetails?: import("@/lib/expenses-bank").StoredExpenseBank;
  /** The bill the request was filled from (New Request › Fill from the bill). */
  billFile?: { name: string; url: string };
}

export interface AccountHead {
  id: string;
  name: string;
}

export interface SubAccountHead {
  id: string;
  name: string;
  headId: string;
}

/** ---------- Daily Requisition ---------- **/

export interface DailyRequisitionEntry {
  id: string;
  receptionNo: string;
  depNo: string;
  date: string | Timestamp;
  projectId: string;
  departmentId: string;
  description: string;
  partyName: string;
  grossAmount: number;
  netAmount: number;
  createdAt: Timestamp;
  // GST/TDS Fields
  status:
    | "Pending"
    | "Received"
    | "Verified"
    | "Cancelled"
    | "Needs Review"
    | "Received for Payment"
    | "Partially Paid"
    | "Paid";
  receivedAt?: Timestamp;
  receivedById?: string;
  verifiedAt?: Timestamp;
  igstAmount?: number;
  tdsAmount?: number;
  cgstAmount?: number;
  sgstAmount?: number;
  retentionAmount?: number;
  otherDeduction?: number;
  verificationNotes?: string;
  gstNo?: string;
  /** Statutory details, carried from the expense request (src/lib/statutory.ts) and kept by verification. */
  gstType?: import("@/lib/statutory").GstType;
  gstRate?: number;
  invoiceNo?: string;
  invoiceDate?: string;
  panNo?: string;
  hsnSac?: string;
  reverseCharge?: boolean;
  tdsSection?: string;
  tdsRate?: number;
  otherDeductionReason?: string;
  /**
   * Set by GST & TDS verification: whether the gross already held the GST (worked back out of it)
   * rather than having it added on top, and the taxable value that came to. Without them the gross
   * is the taxable value, as an expense request writes it.
   */
  gstInclusive?: boolean;
  taxableValue?: number;
  /** The company GST registration this bill was attributed to; '' lets the chain decide. See src/lib/gst-registrations.ts. */
  gstRegistrationId?: string;
  /**
   * The account to pay, carried from the expense request when it was received (src/lib/expenses-bank.ts).
   * Shown for checking at GST & TDS verification.
   */
  bankDetails?: import("@/lib/expenses-bank").StoredExpenseBank;
  // Document Status
  documentStatus: "Pending" | "Uploaded" | "Missing" | "Not Required";
  documentStatusUpdatedAt?: Timestamp;
  documentStatusUpdatedById?: string;
  attachments?: Attachment[];
  paidAt?: Timestamp;
  /** Total paid so far through Bank Balance payment vouchers (part payments add up). */
  paidAmount?: number;
  /** Each voucher line that paid (part of) this requisition. See src/lib/bank-payments.ts. */
  payments?: import("@/lib/bank-payments").RequisitionPaymentRef[];
  /** When the latest voucher payment was made. */
  lastPaidAt?: Timestamp;
  /** Marked Paid by hand in Daily Requisition (paid outside Bank Balance), not through a voucher. */
  manualPaid?: boolean;
  paidById?: string;
  paidByName?: string;
  /**
   * The Verification step holding it (the step's `key`), or null/absent when it waits at a
   * built-in stage. See src/lib/daily-requisition-flow.ts.
   */
  heldAt?: string | null;
  /** Who must verify it there: the step's assignees for its project or department, or whoever it was handed to. */
  heldAssignees?: string[];
  /** When it reached that step, or was handed over. */
  heldSince?: Timestamp | null;
  /**
   * Handed over at a Verification step with "send it back to me": once the person it was handed to
   * verifies, it returns to `to` at the same step. Applies only to the hand-over made at `since`
   * (its `heldSince`). See src/lib/daily-requisition-flow.ts handBackOf.
   */
  heldReturn?: { stepKey: string; to: string[]; since: Timestamp } | null;
  /**
   * Handed to someone at a built-in stage: which stage ('receiving' | 'gst' | 'payment'). The
   * assignment stands only while the requisition is still at that stage.
   */
  assignedStage?: "receiving" | "gst" | "payment" | null;
  /** Who it was handed to there. They do that stage's work on it. */
  assignedTo?: string[];
  assignedSince?: Timestamp | null;
  /** What happened at Verification steps and early takes, oldest first. */
  flowTrail?: DailyFlowEvent[];
}

/** One event at a Daily Requisition Verification step, or an early take. */
export interface DailyFlowEvent {
  action: "Verified" | "Handed over" | "Taken early" | "Sent back" | "Rejected";
  stepKey: string;
  stepName: string;
  userId: string;
  userName: string;
  at: Timestamp;
  comment?: string;
  /** Handed over: to whom. */
  toUserIds?: string[];
  toUserNames?: string[];
  /** Taken early: the step it was taken from, and the steps passed over (that one first). */
  fromStep?: string;
  skipped?: string[];
  /** Sent back: the step or stage it was sent back to. */
  toStep?: string;
}

/** ---------- User settings ---------- **/

export interface ColumnPref {
  order: string[];
  visibility: Record<string, boolean>;
  names: Record<string, string>;
  sort: {
    key: string;
    direction: "asc" | "desc";
  };
}

export interface UserSettings {
  columnPreferences?: {
    [pageKey: string]: ColumnPref | undefined;
  };
  pivotPreferences?: {
    [pageKey: string]: PivotConfig;
  };
}

export interface PivotConfig {
  rows: string[];
  columns: string[];
  value: string;
}

/** ---------- Billing / JMC / MVAC / Subcontractors ---------- **/

export interface ContactPerson {
  id: string;
  type: "Project" | "Billing" | "Accounts" | "Other";
  name: string;
  title: string;
  mobile: string;
  email: string;
}

export interface Subcontractor {
  id: string;
  status: "Active" | "Inactive";
  projectId: string;
  legalName: string;
  dbaName: string;
  registeredAddress: string;
  operatingAddress: string;
  gstNumber: string;
  panNumber: string;
  bankName: string;
  bankBranch: string;
  accountNumber: string;
  ifscCode: string;
  contacts: ContactPerson[];
}

export interface BoqItem {
  id: string;
  [key: string]: any;
  bom?: FabricationBomItem[];
  conversions?: Conversion[];
}

export interface MvacItem {
  boqSlNo: string;
  description: string;
  unit: string;
  rate: number;
  executedQty: number;
  certifiedQty?: number;
  totalAmount: number;
}

export interface MvacEntry {
  id: string;
  projectSlug: string;
  projectId?: string;
  mvacNo: string;
  woNo: string;
  mvacDate: string;
  items: MvacItem[];
  createdAt: Timestamp;
  status:
    | "Pending"
    | "In Progress"
    | "Completed"
    | "Rejected"
    | "Certified"
    | "Cancelled";
  stage: string;
  currentStepId: string | null;
  assignees: string[];
  deadline: Timestamp | null;
  history: ActionLog[];
}

export interface JmcItem {
  boqSlNo: string;
  description: string;
  unit: string;
  rate: number;
  executedQty: number;
  certifiedQty?: number;
  totalAmount: number;
}

export interface JmcEntry {
  id: string;
  projectSlug: string;
  projectId?: string;
  jmcNo: string;
  woNo: string;
  jmcDate: string;
  items: JmcItem[];
  createdAt: Timestamp;
  status:
    | "Pending"
    | "In Progress"
    | "Completed"
    | "Rejected"
    | "Certified"
    | "Cancelled";
  stage: string;
  currentStepId: string | null;
  assignees: string[];
  deadline: Timestamp | null;
  history: ActionLog[];
}

export interface SubItem {
  id: string;
  slNo: string;
  name: string;
  unit: string;
  quantity: number;
  rate: number;
  totalAmount: number;
}

export interface WorkOrderItem {
  id: string;
  boqItemId: string;
  description: string;
  unit: string;
  orderQty: number;
  rate: number;
  totalAmount: number;
  boqSlNo: string;
  /** ERP SL No copied off the BOQ item at selection time. Work-order lines are ordered by it, the
   * same as JMC items; absent on work orders saved before it was captured, in which case readers
   * fall back to looking it up on the BOQ item. */
  erpSlNo?: string;
  subItems?: SubItem[];
}

export interface WorkOrder {
  id: string;
  workOrderNo: string;
  subcontractorId: string;
  projectId: string;
  subcontractorName: string;
  totalAmount: number;
  items: WorkOrderItem[];
  date: string;
  status: "Active" | "Completed" | "Cancelled";
}

export interface BillItem {
  jmcItemId: string;
  jmcEntryId: string;
  jmcNo: string;
  boqItemId: string;
  boqSlNo: string;
  description: string;
  unit: string;
  rate: number;
  executedQty: number;
  billedQty: number;
  totalAmount: number;
  subItems?: SubItem[];
}

export interface Bill {
  id: string;
  projectId: string;
  projectName?: string;
  billNo: string;
  billDate: string;
  workOrderId: string;
  workOrderNo: string;
  subcontractorId: string;
  subcontractorName?: string;
  items: BillItem[];
  subtotal: number;
  gstType: "percentage" | "manual";
  gstPercentage: number | null;
  gstAmount: number;
  grossAmount: number;
  retentionType: "percentage" | "manual";
  retentionPercentage: number | null;
  retentionAmount: number;
  otherDeduction: number;
  advanceDeductions?: {
    id: string;
    reference: string;
    amount: number;
    deductionType: "amount" | "percentage";
    deductionValue: number;
  }[];
  totalDeductions: number;
  netPayable: number;
  totalAmount: number;
  createdAt: any;
  status: "Pending" | "In Progress" | "Completed" | "Rejected";
  stage: string;
  currentStepId: string | null;
  assignees: string[];
  history: ActionLog[];
  deadline?: Timestamp | null;
  isRetentionBill?: boolean;
  claimedBillIds?: string[];
  retentionClaimed?: boolean;
}

export interface ProformaBill {
  id: string;
  proformaNo: string;
  date: string;
  workOrderId: string;
  workOrderNo: string;
  subcontractorId: string;
  subcontractorName: string;
  items: (Omit<BillItem, "billedQty"> & { billedQty: number })[];
  subtotal: number;
  payablePercentage: number;
  payableAmount: number;
  createdAt: any;
  projectId: string;
  projectName?: string;
  approvalCopyUrl?: string;

  // Workflow fields
  status?: "Pending" | "In Progress" | "Completed" | "Rejected";
  stage?: string;
  currentStepId?: string | null;
  assignees?: string[];
  history?: ActionLog[];
  deadline?: Timestamp | null;
}

/** ---------- Insurance ---------- **/

export interface PolicyHolder {
  id: string;
  name: string;
  date_of_birth: Date | null;
  contact?: string;
  email?: string;
  address?: string;
}

export interface InsuranceCompany {
  id: string;
  name: string;
  status: "Active" | "Inactive";
}

export interface PolicyCategory {
  id: string;
  name: string;
  status: "Active" | "Inactive";
}

export interface InsurancePolicy {
  id: string;
  insured_person: string;
  policy_no: string;
  insurance_company: string;
  policy_category: string;
  policy_name: string;
  premium: number;
  sum_insured: number;
  date_of_comm: Timestamp | null;
  date_of_maturity: Timestamp | null;
  last_premium_date: Timestamp | null;
  /** A fixed frequency, or "Every N Years" for a premium paid once every N (≥ 2) years. */
  payment_type: "Monthly" | "Quarterly" | "Half-Yearly" | "Yearly" | "One-Time" | `Every ${number} Years`;
  auto_debit: boolean;
  due_date: Timestamp | null;
  last_renewed_at?: Timestamp;
  last_payment_type?: string;
  /** Premium-paying term in years. */
  tenure: number;
  /**
   * "renewal" for cover renewed period by period (health, motor) — no maturity or premium-paying term;
   * "maturity" for life and savings plans. Absent on older rows: the category decides (policyCoverType).
   */
  cover_type?: "renewal" | "maturity";
  /** Renewable cover: the policy period it is on now. `due_date` is `cover_until` while it is Active. */
  cover_from?: Timestamp | null;
  cover_until?: Timestamp | null;
  policy_issue_date?: Timestamp;
  attachments?: Attachment[];
  /** Stored lifecycle (see PERSONAL_LIFECYCLE in @/lib/insurance); absent on older rows = Active. */
  status?: "Active" | "Paid-Up" | "Surrendered" | "Claimed" | "Closed";
  nominee_name?: string;
  nominee_relationship?: string;
  agent_name?: string;
  agent_contact?: string;
  /** Overrides the frequency's default grace period, in days. */
  grace_period_days?: number | null;
  remarks?: string;
  /** When the policy ended — the settlement's received date, else its request date. */
  closed_on?: Timestamp | null;
  /** Net amount received on settlement; null while the payment is still awaited. */
  closure_amount?: number | null;
  /** How the policy ended — maturity or death claim, surrender or premature closure — and what was paid out. */
  settlement?: PolicySettlement | null;
  createdBy?: string | null;
  createdByName?: string | null;
  createdAt?: Timestamp;
  updatedBy?: string | null;
  updatedByName?: string | null;
  updatedAt?: Timestamp;
}

/** The close-out of a personal policy: the request to the insurer, then the money received. */
export interface PolicySettlement {
  type: "Maturity Claim" | "Death Claim" | "Surrender" | "Premature Closure";
  /** "Requested" while the insurer's payment is awaited; "Received" once it has been credited. */
  status: "Requested" | "Received";
  requestDate: Timestamp | null;
  /** Claim, surrender or service-request number given by the insurer. */
  requestRef?: string | null;
  /** Amount claimed, or the surrender / foreclosure value quoted. */
  claimedAmount?: number | null;
  reason?: string | null;
  receivedDate?: Timestamp | null;
  grossAmount?: number | null;
  /** TDS, surrender charges, outstanding loan and other deductions. */
  deductions?: number | null;
  netAmount?: number | null;
  paymentMode?: string | null;
  /** UTR, cheque or transaction number. */
  paymentRef?: string | null;
  /** Bank account the money was credited to. */
  creditedTo?: string | null;
  remarks?: string | null;
  documents?: Attachment[];
  recordedBy?: string | null;
  recordedByName?: string | null;
  recordedAt?: Timestamp | null;
}

export interface PolicyRenewal {
  id: string;
  policyId: string;
  renewalDate: Timestamp;
  paymentDate: Timestamp;
  receiptDate: Timestamp;
  paymentType: string;
  remarks: string;
  renewalCopyUrl?: string | null;
  renewedBy: string;
  renewedByName?: string | null;
  /** The instalment this payment settled; absent on payments recorded before it was captured. */
  instalmentDueDate?: Timestamp | null;
  amount?: number | null;
  /** Transaction / receipt / cheque number. */
  referenceNo?: string | null;
  /** Renewable cover: the period this renewal bought, and the policy number and sum insured it carried. */
  periodFrom?: Timestamp | null;
  periodTo?: Timestamp | null;
  policyNo?: string | null;
  sumInsured?: number | null;
}

/** ---------- Email Auth ---------- **/

export interface Email {
  id: string;
  sender: string;
  initials: string;
  subject: string;
  body: string;
  date: string;
  read: boolean;
}

export interface EmailAuthorization {
  id: string;
  email: string;
  status: "Pending" | "Authorized";
  createdAt: string;
}

/** ---------- Bank / Finance ---------- **/

export interface BankAccount {
  id: string;
  bankName: string;
  shortName: string;
  accountNumber: string;
  accountType: "Current Account" | "Cash Credit";
  status: "Active" | "Inactive";
  branch: string;
  ifsc: string;
  openingBalance?: number;
  openingUtilization?: number;
  openingDate: string; // YYYY-MM-DD
  currentBalance: number;
  drawingPower: DpLogEntry[];
  interestRateLog: InterestRateLogEntry[];
}

export interface DpLogEntry {
  id: string;
  fromDate: string;
  toDate: string | null;
  amount: number;
  odAmount?: number;
  todAmount?: number;
}

export interface InterestRateLogEntry {
  id: string;
  fromDate: string;
  toDate: string | null;
  rate: number; // percentage
}

export interface BankExpense {
  id: string;
  date: Timestamp;
  accountId: string;
  description: string;
  amount: number;
  type: "Debit" | "Credit";
  isContra: boolean;
  contraId?: string;
  paymentRequestRefNo?: string;
  utrNumber?: string;
  paymentMethod?: string;
  paymentRefNo?: string;
  approvalCopyUrl?: string;
  bankTransferCopyUrl?: string;
  /** The payment voucher (bankPayments) this Debit belongs to, when entered through one. */
  bankPaymentId?: string;
  /** The Daily Requisition this Debit settles, if any. */
  requisitionId?: string;
  /**
   * Payments: the department and project the money was spent for, and who was paid. Copied from the
   * requisition (or picked on a direct payment) when the voucher is issued, so a bank payment reads
   * by department without reading Daily Requisition. Absent on payments entered before 2026-12-24.
   */
  departmentId?: string;
  departmentName?: string;
  projectId?: string;
  projectName?: string;
  partyName?: string;
  /** The Bill Tracking receipt (`billTrackingCollections`) this Credit was posted from. */
  billCollectionId?: string;
  /** The voucher number (BP/yyyy-yy/nnnn) of the voucher above, copied for lists and statements. */
  voucherNo?: string;
  /** yyyy-MM-dd the bank paid it (stamped when its voucher is marked cleared) — for reconciliation. */
  clearedDate?: string;
  /** Internal transfers: how the money moved (Internal, NEFT, RTGS, IMPS, Cheque), on both legs. */
  transferMode?: string;
  /** Internal transfers: the narration typed with it, on both legs (also appended to the description). */
  narration?: string;
  /** Receipts: what the money was (Client bill, Retention, Advance…), from New Receipt. */
  receiptType?: string;
  /** Receipts: who paid, as entered on New Receipt (also named in the description). */
  payerName?: string;
  /** Receipts: the payer's `clients` id, when it was picked from the client list. */
  payerClientId?: string;
  /** Bank charges: marks a Debit entered on Bank Charges (its `paymentMethod` is "Bank Charges"). */
  entryKind?: "bankCharge";
  /** Bank charges: RTGS, NEFT, Cheque book… (`Other` with `chargeName` typed in). */
  chargeType?: string;
  chargeName?: string;
  /** Bank charges: the charge before GST and other levies; `amount` is the whole debit. */
  chargeAmount?: number;
  gstRate?: number;
  gstAmount?: number;
  /** Bank charges: "CGST + SGST" or "IGST", with the amounts split to match. */
  gstSplit?: string;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  /** Bank charges: stamp duty, cess or any other levy debited with the charge. */
  otherChargeAmount?: number;
  otherChargeLabel?: string;
  createdAt: Timestamp;
}

export interface BankDailyLog {
  id: string;
  date: string;
  accountId: string;
  accountName: string;
  openingBalance: number;
  totalExpenses: number;
  totalReceipts: number;
  totalContra: number;
  closingBalance: number;
}

export interface MonthlyInterestData {
  [accountId: string]: {
    projected: number;
    actual: number;
  };
}

/** ---------- Calendar / Schedule ---------- **/

export interface Holiday {
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
}

export interface WorkingHours {
  [day: string]: {
    isWorkDay: boolean;
    startTime: string; // HH:mm
    endTime: string; // HH:mm
  };
}

/** ---------- LC / Loans ---------- **/

export interface LcEntry {
  id: string;
  vendor: string;
  projectId: string;
  bank: string;
  lcNo: string;
  lcAmount: number;
  selCalculation: number;
  bankCalculation: number;
  difference: number;
  fdMargin: number;
  status: "Opened" | "Closed" | "Amended";
  createdAt: any;
  poUrl?: string;
  applicationUrl?: string;
  lcCopyUrl?: string;
}

export type SalaryDetail = {
  itemName: string;
  description: string;
  amount: number;
  type: "INCOME" | "DEDUCT" | "Others";
};

export interface SalarySyncLog {
  lastSynced: Timestamp;
}

export interface Employee {
  id: string;
  employeeId: string;
  name: string;
  email: string;
  phone: string;
  department: string;
  designation: string;
  /**
   * Derived from `employmentState`, not from greytHR's `status` field — see
   * `src/lib/greythr.ts`. greytHR's `status` is employment *type* (Probation / Confirmed /
   * Contract / Trainee) and says nothing about whether the person still works here.
   */
  status: "Active" | "Inactive";
  grossSalary?: number;
  netSalary?: number;
  salaryDetails?: SalaryDetail[];
  dateOfJoin?: string | null;
  leavingDate?: string | null;
  dateOfBirth?: string | null;
  gender?: string;
  employeeNo?: string;

  /**
   * Everything below is written by the greytHR sync (`docs/greythr-integration.md`) and is optional:
   * an employee record that predates the integration has none of these fields, and every screen
   * reading the block above keeps working unchanged.
   */
  employmentState?:
    | "Active"
    | "Notice Period"
    | "Relieved"
    | "Retired"
    | "Settled"
    | "Left"
    | "Unknown";
  /** Resolved through greytHR's `lov::status`, e.g. "Confirmed". */
  employmentType?: string;
  employmentTypeCode?: string;
  /** One sentence explaining `employmentState`, for the sync review screen. */
  employmentStateReason?: string;
  exitDate?: string | null;
  resignationDate?: string | null;
  location?: string;
  grade?: string;
  company?: string;
  /** From the tenant's `cat::Project Name` category. */
  projectName?: string;
  projectDivision?: string;
  costCenter?: string;
  employeeType?: string;
  /** Every greytHR category resolved as at the sync date, keyed by category name. */
  categories?: Record<string, string>;
  confirmDate?: string | null;
  noticePeriodDays?: number | null;
  /** greytHR's own `lastModified`, which drives incremental sync. */
  greytHRLastModified?: string | null;
  syncedAt?: string;
}

export interface EmployeePosition {
  employeeId: string; // Changed to string
  categoryList: PositionDetail[];
}

export interface PositionDetail {
  id: number;
  category: string;
  value: string;
  effectiveFrom: string;
  effectiveTo: string | null;
}

/** ---------- Expense request schema ---------- **/

export interface CreateExpenseRequestInput {
  departmentId: string;
  projectId: string;
  amount: number;
  description: string;
  headOfAccount: string;
  subHeadOfAccount: string;
  remarks: string;
  partyName: string;
}

const CreateExpenseRequestInputSchema = z.object({
  departmentId: z.string(),
  projectId: z.string(),
  amount: z.number(),
  description: z.string(),
  headOfAccount: z.string(),
  subHeadOfAccount: z.string(),
  remarks: z.string().optional(),
  partyName: z.string(),
});

export interface CreateExpenseRequestOutput {
  success: boolean;
  message: string;
  requestNo?: string;
}

const CreateExpenseRequestOutputSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  requestNo: z.string().optional(),
});

export { CreateExpenseRequestInputSchema, CreateExpenseRequestOutputSchema };

/** ---------- Chat ---------- **/

export interface Chat {
  id: string;
  type: "one-to-one" | "group";
  members: string[];
  memberDetails: { id: string; name: string; photoURL: string }[];
  groupName?: string;
  groupDescription?: string;
  groupPhotoURL?: string;
  createdBy?: string;
  groupAdmins?: string[];
  lastMessage: {
    text: string;
    senderId: string;
    timestamp: any;
  };
  createdAt: any;
}

export interface Message {
  id: string;
  senderId: string;
  timestamp: Timestamp;
  readBy: string[];
  type: "text" | "image" | "video" | "audio" | "document" | "event";
  content?: string;
  mediaUrl?: string;
  fileName?: string;
  eventDetails?: EventDetails;
}

export interface EventDetails {
  eventName: string;
  description?: string;
  startDate: string;
  location?: string;
  isWhatsappCall?: boolean;
}

/** ---------- Insurance project assets ---------- **/

export interface InsuredAsset {
  id: string;
  name: string;
  type: "Project" | "Property";
  projectId?: string;
  location: string;
  description: string;
  status: "Active" | "Inactive";
}

export interface ProjectInsurancePolicy {
  id: string;
  assetId: string;
  assetName: string;
  assetType: "Project" | "Property";
  policy_no: string;
  insurance_company: string;
  policy_category: string;
  premium: number;
  sum_insured: number;
  insurance_start_date: Timestamp | null;
  insured_until: Timestamp | null;
  tenure_years: number;
  tenure_months: number;
  status: "Active" | "Close" | "Not Required" | "Expired";
  attachments?: Attachment[];
  broker_name?: string;
  remarks?: string;
  createdBy?: string | null;
  createdByName?: string | null;
  createdAt?: Timestamp;
  updatedBy?: string | null;
  updatedByName?: string | null;
  updatedAt?: Timestamp;
}

export interface ProjectPolicyRenewal {
  id: string;
  policyNo: string;
  premium: number;
  sumInsured: number;
  startDate: Timestamp;
  endDate: Timestamp;
  renewalDate: Timestamp;
  renewedBy: string;
  renewedByName?: string | null;
  renewalCopyUrl?: string | null;
  insuranceCompany?: string;
  /** The terms above are the ones this renewal replaced; these are the ones it bought, and how it was paid. */
  newPolicyNo?: string | null;
  newInsuranceCompany?: string | null;
  newPremium?: number | null;
  newSumInsured?: number | null;
  newStartDate?: Timestamp | null;
  newEndDate?: Timestamp | null;
  paymentDate?: Timestamp | null;
  paymentMode?: string | null;
  /** Transaction / receipt / cheque number. */
  referenceNo?: string | null;
  remarks?: string | null;
}

/** ---------- Insurance: licences and registrations ---------- **/

/** A kind of licence and how it runs (Insurance › Settings › Licence Types; rules in @/lib/insurance-licences). */
export interface InsuranceLicenceType {
  id: string;
  name: string;
  status: "Active" | "Inactive";
  validity_months: number;
  lead_days: number;
  no_expiry: boolean;
  tracks_workers: boolean;
  tracks_deposit: boolean;
  authority: string;
}

/** The renewal application lodged with the authority, until the renewed licence is recorded. */
export interface LicenceApplication {
  applied_on: Timestamp | null;
  application_no?: string | null;
  fee?: number | null;
  remarks?: string | null;
  documents?: Attachment[];
  recordedBy?: string | null;
  recordedByName?: string | null;
  recordedAt?: Timestamp | null;
}

export interface InsuranceLicence {
  id: string;
  licence_type: string;
  licence_no: string;
  /** Who holds it: the company, or the contractor whose licence is being tracked. */
  held_by: string;
  scope_type: "Project" | "Property" | "Company";
  /** The `projects` or `insuredAssets` document; null for a licence of the whole company. */
  scope_id: string | null;
  scope_name: string;
  authority: string;
  state: string;
  principal_employer?: string;
  work_order_no?: string;
  issue_date: Timestamp | null;
  valid_from: Timestamp | null;
  /** Null when `no_expiry`. */
  valid_until: Timestamp | null;
  no_expiry: boolean;
  /** Days before expiry in which the renewal should be applied for. */
  renew_before_days: number;
  workers_permitted: number | null;
  workers_deployed: number | null;
  licence_fee: number | null;
  security_deposit: number | null;
  deposit_status: "Paid" | "Refund Applied" | "Refunded" | null;
  consultant_name?: string;
  consultant_contact?: string;
  remarks?: string;
  status: "Active" | "Surrendered" | "Not Required" | "Closed";
  application?: LicenceApplication | null;
  attachments?: Attachment[];
  createdBy?: string | null;
  createdByName?: string | null;
  createdAt?: Timestamp;
  updatedBy?: string | null;
  updatedByName?: string | null;
  updatedAt?: Timestamp;
}

/** A renewal: the period it replaced, the one it granted, and how it was applied and paid for. */
export interface LicenceRenewal {
  id: string;
  renewalDate: Timestamp;
  renewedBy: string;
  renewedByName?: string | null;
  licenceNo: string;
  validFrom: Timestamp | null;
  validUntil: Timestamp | null;
  workersPermitted: number | null;
  fee: number | null;
  newLicenceNo: string;
  newValidFrom: Timestamp;
  newValidUntil: Timestamp;
  newWorkersPermitted: number | null;
  newFee: number | null;
  paymentDate?: Timestamp | null;
  paymentMode?: string | null;
  referenceNo?: string | null;
  appliedOn?: Timestamp | null;
  applicationNo?: string | null;
  remarks?: string | null;
  certificateUrl?: string | null;
}

/** ---------- Insurance tasks ---------- **/

export interface InsuranceTask {
  id: string;
  uniqueCheckId: string;
  policyId: string;
  policyNo: string;
  insuredPerson: string;
  dueDate: Timestamp;
  status: "Pending" | "In Progress" | "Completed" | "Rejected" | "Needs Review";
  assignees: string[];
  createdAt: Timestamp;
  taskType: "Premium Due" | "Maturity Due" | "Licence Renewal";
  currentStepId: string | null;
  currentStage: string;
  deadline: Timestamp | null;
  projectId?: string;
  history: ActionLog[];
  /** Which book `policyId` is in; a licence's task carries the licence's id. */
  policyKind?: "personal" | "project" | "licence";
  amount?: number;
}

/** ---------- Loans ---------- **/

export interface EMI {
  id: string;
  loanId: string;
  emiNo: number;
  dueDate: Timestamp;
  emiAmount: number;
  principal: number;
  interest: number;
  paidAmount: number;
  closingPrincipal: number;
  status: "Paid" | "Pending" | "Overdue";
  paidAt?: Timestamp;
  paidById?: string;
  expenseRequestNo?: string;
}

export interface Loan {
  id: string;
  accountNo: string;
  lenderName: string;
  loanAmount: number;
  tenure: number;
  interestRate: number;
  emiAmount: number;
  startDate: string;
  endDate: string;
  linkedBank: string;
  loanType: "Loan" | "Investment";
  totalPaid: number;
  status: "Active" | "Closed" | "Pre-closure Pending";
  createdAt: Timestamp;
  finalInterestOnClosure?: number;
  otherChargesOnClosure?: number;
}

/** ---------- Vehicle management ---------- **/

export interface Vehicle {
  id: string;
  registrationNo: string;
  vehicleType: string;
  brandModel: string;
  fuelType: "Diesel" | "Petrol" | "CNG" | "Electric" | "Hybrid" | "Other";
  assignedDriver: string;
  currentOdometer: number;
  insuranceExpiryDate?: string;
  fitnessExpiryDate?: string;
  permitExpiryDate?: string;
  pucExpiryDate?: string;
  status: "Active" | "In Maintenance" | "Inactive";
  notes?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface VehicleFuelLog {
  id: string;
  vehicleId: string;
  logDate: string;
  odometerKm: number;
  liters: number;
  amount: number;
  vendor?: string;
  billNo?: string;
  remarks?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface VehicleMaintenanceLog {
  id: string;
  vehicleId: string;
  maintenanceDate: string;
  maintenanceType: string;
  vendor?: string;
  cost: number;
  currentOdometer?: number;
  nextServiceDate?: string;
  nextServiceKm?: number;
  remarks?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface VehicleTripLog {
  id: string;
  vehicleId: string;
  tripDate: string;
  fromLocation: string;
  toLocation: string;
  purpose?: string;
  driverName: string;
  startKm: number;
  endKm: number;
  distanceKm: number;
  fuelConsumedLiters?: number;
  remarks?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

/** ---------- Store & Stock ---------- **/

export interface FabricationBomItem {
  id: string;
  markNo: string;
  section: string;
  grade: string;
  length: number;
  width: number;
  unitWt: number;
  wtPerPc: number;
  totalWtPerSet: number;
  qtyPerSet: number;
  totalWtKg: number;
}

export interface Conversion {
  id: string;
  fromUnit: string;
  fromQty: number;
  toUnit: string;
  toQty: number;
}

export interface InventoryLog {
  id: string;
  date: Timestamp;
  itemId: string;
  itemName: string;
  itemType: "Main" | "Sub";
  transactionType:
    | "Goods Receipt"
    | "Goods Issue"
    | "Return"
    | "Transfer"
    | "Adjustment"
    | "Conversion";
  quantity: number;
  availableQuantity: number;
  unit: string;
  cost?: number;
  projectId: string;
  projectSlug?: string;
  batch?: string;
  description?: string;
  details?: {
    grnNo?: string;
    boqSlNo?: string;
    supplier?: string;
    poNumber?: string;
    poDate?: string | null;
    invoiceNumber?: string;
    invoiceDate?: string | null;
    invoiceAmount?: number | null;
    invoiceFileUrls?: { name: string; url: string }[];
    transporterDocUrls?: { name: string; url: string }[];
    vehicleNo?: string;
    waybillNo?: string;
    lrNo?: string;
    lrDate?: string | null;
    notes?: string;
    issuedTo?: string;
    destinationProjectId?: string;
    sourceGrn?: string;
  };
}

export interface EnrichedLogItem extends InventoryLog {
  originalQuantity: number;
  issuedQuantity: number;
  balanceQuantity: number;
}
