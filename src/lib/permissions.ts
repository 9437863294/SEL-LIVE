import type { Department, Project } from "./types";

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
    "Import & Reconciliation": ["View", "Import", "Export Exceptions", "Export"],
    Settings: ["View", "Edit"],
  },
  "Chat System": {
    "View Module": [],
    Conversations: ["View", "Send"],
    Groups: ["Create"],
  },
  // Spec section 26. Note what is *not* here: there is no "Approve", "Verify" or "Return"
  // permission. Being assigned a step is the authority to act on it — a verifier a Director picked
  // is authorised by that assignment, and requiring a matching role permission on top is how a file
  // ends up parked with somebody who cannot move it. These permissions gate who can *raise* and
  // *see* approvals, and who can administer the workflow.
  "E-Approval": {
    "View Module": [],
    Dashboard: ["View"],
    Requests: [
      "Create",
      // Correcting a *returned* request that is not your own — finishing it for a colleague on
      // leave. Nobody needs it for their own work: creating a draft, and being sent one back for
      // correction, are each the authority to change it, exactly as being assigned a step is the
      // authority to act on it. Gating your own returned file on this grant left requesters with a
      // Resubmit button and no Edit button — able only to send it back unchanged.
      "Edit",
      "Delete Draft",
      // Two separate grants on purpose. "Delete Draft" bins your own unsubmitted draft — nobody has
      // seen it and there is no trail to protect. "Delete" removes a request that has been through
      // approvers, along with its whole workflow: the steps, history, comments, attachments and
      // superseded versions all go. That destroys approvals people actually gave, so it is nobody's
      // by default; the deletion itself is logged to the central activity trail, which survives it.
      "Delete",
      "Cancel",
      "View Own",
      "View Department",
      "View All",
      "View Confidential",
      "Export",
      "Print",
    ],
    Inbox: ["View"],
    Comments: ["Add", "Edit Own", "Retract Own"],
    Attachments: ["Upload", "Download"],
    "Audit Trail": ["View"],
    // Recall needs no permission — taking back your *own* dispatch within minutes is governed by the
    // time window, not by a role. Reversing somebody *else's* completed action is supervisory, and is
    // the one place in this module where a role permission genuinely decides.
    Reversals: ["Reverse Any"],
    Reports: ["View", "Export"],
    // "Add"/"Edit"/"Delete" cover a person's *own* delegations — arranging cover for their own
    // approvals. "Manage Others" is the separate, higher grant that lets an administrator set up or
    // remove a delegation on somebody else's behalf. Without that split, anyone able to add a
    // delegation could route another person's approvals to themselves.
    Delegations: ["View", "Add", "Edit", "Delete", "Manage Others"],
    // Renamed from "Administration" in favour of the name the rest of the app uses for the same
    // thing. `useAuthorization`'s alias map keeps roles granted under the old path working.
    Settings: {
      View: [],
      "Approval Types": ["View", "Add", "Edit", "Delete"],
      "Workflow Templates": ["View", "Add", "Edit", "Delete"],
      "Approval Matrix": ["View", "Add", "Edit", "Delete"],
      "Department Routing": ["View", "Edit"],
      // Who holds which post on which project. Separate from Department Routing because the people
      // who know that — planning, project control — are rarely the people who administer departments,
      // and a workflow stage addressed to "Project Manager" is only as right as this list is.
      "Project Routing": ["View", "Edit"],
      // Change control, approver powers, recall/reverse, reminders and numbering are one settings
      // record and one screen, so they are one permission. The former "SLA & Escalation",
      // "Numbering" and "Notification Rules" nodes were never enforced anywhere — a permission that
      // gates nothing promises control it does not have.
      Policies: ["View", "Edit"],
    },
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
      "Hand Over",
    ],
    "GST & TDS Verification": [
      "View",
      "Verify",
      "Re-verify",
      "Return to Pending",
      "Send for Payment",
      "Take Early",
      "Hand Over",
    ],
    "Processed for Payment": [
      "View",
      "Mark as Received for Payment",
      "Approve",
      "Take Early",
      "Hand Over",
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
  "Site Fund Requisition 2": {
    "View Module": [],
    Requests: [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Approve",
      "Reject",
      "View All",
    ],
    Settings: ["View", "Edit", "View Workflow", "Edit Workflow"],
    Reports: {
      View: [],
      "Site Fund Summary": ["View"],
    },
  },
  "Site Fund Request": {
    "View Module": [],
    Requests: [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Approve",
      "Reject",
      "View All",
    ],
    Settings: ["View", "Edit", "View Workflow", "Edit Workflow"],
    Reports: ["View", "Export"],
    Dashboard: ["View"],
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
    // BOQ vs executed vs certified vs billed, per BOQ item (src/lib/billing-recon/reconciliation.ts).
    Reconciliation: ["View", "Export"],
    // Settings › Data Separation: copying a project's records out of the register Billing Recon
    // shared with Project Management (src/lib/billing-recon/register.ts). "Run" writes to production.
    "Data Separation": ["View", "Run"],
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
    // Each project's Audit Log page: that project's trail plus changes shared by every project
    // (src/lib/subcontractors-audit-scope.ts).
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
  "Tour, Travel & Expense": {
    "View Module": [],
    Dashboard: ["View", "View Financial Values", "View Organization Totals", "Export"],
    "Tour Requests": [
      "View",
      "View All",
      "Add",
      "Edit",
      "Submit",
      "Cancel",
      "Create On Behalf",
      "Mark Complete",
      "Close Tour",
      "Export",
    ],
    Approvals: ["View", "Approve", "Reject", "Send Back", "Request Clarification", "Approve With Modification"],
    Advances: ["View", "Request", "Approve", "Reject", "Record Payment", "Override Outstanding"],
    Bookings: ["View", "Add", "Edit", "Cancel", "Upload Document"],
    Expenses: ["View", "Add", "Edit", "Delete", "Upload Bill"],
    Claims: ["View", "View All", "Add", "Submit", "Verify", "Return", "Approve", "Reject", "Approve Exception", "Export"],
    Settlements: ["View", "Export"],
    Payments: ["View", "Record Payment", "Post To Accounts"],
    Recoveries: ["View", "Record Recovery", "Waive"],
    "Travel Desk": ["View", "Manage Bookings"],
    Calendar: ["View"],
    Reports: ["View", "Export", "View Sensitive Data"],
    Settings: [
      "View",
      "Edit",
      "Manage Entitlements",
      "Manage Approval Matrix",
      "Manage City Classification",
      "Manage Expense Categories",
      "Manage Accounting",
      "Manage Notifications",
      "Manage Permissions",
    ],
  },
  "HR & Recruitment": {
    "View Module": [],
    Dashboard: ["View", "View Financial Values", "View Organization Totals", "Export"],
    "Manpower Planning": ["View", "Add", "Edit", "Delete", "Approve", "Export"],
    "Project Manpower": ["View", "Export"],
    Requirements: [
      "View",
      "View All",
      "Add",
      "Edit",
      "Delete",
      "Submit",
      "Assign Recruiter",
      "Hold",
      "Resume",
      "Cancel",
      "Close",
      "Reopen",
      "Generate From Template",
      "Manage Sourcing",
      "Export",
    ],
    Approvals: [
      "View",
      "Approve",
      "Reject",
      "Send Back",
      "Request Clarification",
      "Forward",
      "Delegate",
      "Approve With Condition",
    ],
    "Job Descriptions": ["View", "Add", "Edit", "Approve", "Publish", "Archive"],
    Candidates: ["View", "View All", "Add", "Edit", "Delete", "Upload Resume", "Set Do Not Hire", "Export"],
    Pipeline: ["View", "Add Candidate", "Move Stage", "Screen", "Reject", "Hold", "Move To Talent Pool", "Delete"],
    Interviews: ["View", "Schedule", "Reschedule", "Cancel", "Delete", "View Feedback", "Export"],
    "My Interviews": ["View", "Submit Feedback", "Revise Feedback"],
    Selection: ["View", "Add", "Edit", "Withdraw", "Delete", "View Sensitive Data"],
    "Compensation Approvals": ["View", "Approve", "Reject"],
    Offers: [
      "View",
      "Add",
      "Edit",
      "Approve",
      "Send",
      "Withdraw",
      "Record Response",
      "Delete",
      "Export",
    ],
    "Pre-Joining": ["View", "Upload", "Verify", "Waive", "Send Reminder"],
    Joining: ["View", "Confirm Joining", "Postpone", "Mark Not Joined", "Create Employee", "Manage Onboarding", "Delete", "Export"],
    "Talent Pool": ["View", "Add", "Remove", "Export"],
    Referrals: ["View", "Refer", "Process", "Approve Reward", "Delete"],
    Agencies: ["View", "Add", "Edit", "Deactivate", "Delete", "View Performance"],
    "Recruitment Cost": ["View", "Add", "Edit", "Delete", "Export"],
    // The monthly statutory registers per purchase order (src/lib/compliance). `View` shows wages;
    // `Download Registers` gives the files, which print Aadhaar numbers in full, and `View Aadhaar`
    // unmasks one on screen. `Manage Setup` is the POs, deployments and settings.
    "Labour Compliance": ["View", "Edit", "Generate", "Download Registers", "Submit", "Reopen", "Manage Setup", "View Aadhaar"],
    Reports: ["View", "Export", "View Sensitive Data"],
    Settings: [
      "View",
      "Edit",
      "Manage Masters",
      "Manage Approval Matrix",
      "Manage CTC Rules",
      "Manage SLA & Escalation",
      "Manage Document Checklist",
      "Manage Interview Forms",
      "Manage Offer Templates",
      "Manage Templates",
      "Manage Notifications",
      "Manage Permissions",
    ],
  },
  "Recurring Payments": {
    "View Module": [],
    Dashboard: ["View", "View Organization Totals", "View Financial Values"],
    Payments: [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Upload Bill",
      "Verify",
      "Submit",
      "Cancel",
      "Reopen",
      "Reassign",
      "Send Reminder",
      "Add Comment",
      "Bulk Assign",
      "Bulk Reminder",
      "Approve",
      "Record Payment",
    ],
    Approvals: [
      "View",
      "Approve",
      "Reject",
      "Return",
      "Delegate",
      "Bulk Approve",
    ],
    "Payment Processing": [
      "View",
      "Record Payment",
      "Edit Transaction",
      "Delete Transaction",
      "Upload Receipt",
      "Close Payment",
    ],
    "Recurring Masters": [
      "View",
      "Add",
      "Edit",
      "Activate",
      "Pause",
      "Delete",
      "Generate Manually",
      "Import",
      "Export",
    ],
    Vendors: ["View", "Add", "Edit"],
    Categories: ["View", "Add", "Edit"],
    Reports: ["View", "Export", "View Sensitive Data", "Schedule"],
    Settings: [
      "View",
      "Edit",
      "Manage Categories",
      "Manage Approval Rules",
      "Manage Notification Rules",
      "Manage Automation",
      "Manage Permissions",
      "View Workflow",
      "Edit Workflow",
      "Manage Field Control",
    ],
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
    // Labour licence, BOCW, factory licence, fire NOC and other registrations.
    Licences: ["View", "Add", "Edit", "Delete", "Renew", "View History"],
    "Premium Due": ["View"],
    "Maturity Due": ["View"],
    "My Tasks": ["View"],
    Reports: ["View Reports"],
    // `Edit` saves the approval workflow (`workflows/insurance-workflow`); `View` only opens it.
    Settings: ["View", "Edit"],
    "Settings.Holders": ["View", "Add", "Edit", "Delete"],
    "Settings.Companies": ["View", "Add", "Edit", "Delete"],
    "Settings.Categories": ["View", "Add", "Edit", "Delete"],
    "Settings.Assets": ["View", "Add", "Edit", "Delete"],
    "Settings.Licence Types": ["View", "Add", "Edit", "Delete"],
  },
  Employee: {
    "View Module": [],
    Manage: ["View", "Add", "Edit", "Delete"],
    Sync: ["Sync from GreytHR"],
    Categories: ["View"],
    "Position Details": ["View"],
    Salary: ["View", "Sync"],
    // Aadhaar, PAN, bank account numbers, religion, disability status, home addresses. Special-
    // category personal data under most privacy regimes, so it gets its own permission rather than
    // riding on "can view employees" — which nearly everybody has. Stored in its own Firestore
    // collection (`employeeSensitive`) so the rule can enforce this too, not just the UI.
    "Personal Data": ["View", "View Unmasked", "Export"],
    // An employee's document folder can hold anything — Aadhaar scans, offer letters, medical
    // certificates. Separate from Personal Data because seeing a PAN *number* and being able to pull
    // the scan of it are different decisions, and `Download` is separate from `View` because
    // knowing a document exists is not the same as taking a copy of it.
    Documents: ["View", "Download"],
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
    // "Driver Daily Status" was retired with the driver app's Daily Status page (2026-10-24).
    Settings: ["View", "Edit", "Manage Field Control"],
    Reports: ["View", "Export"],
    // SEL Fleet (docs/fleet). Driving a company vehicle needs none of these (a Driver Master driver,
    // or any employee when Settings › Fleet allows it), and neither does approving over-limit
    // running: being the vehicle's approver, its backup, the driver's reporting authority or on the
    // escalation list is the authority (src/lib/fleet/access.ts). These are the wider grants.
    "Fleet Trips": ["View", "Review", "Force Close", "Export"],
    "Fleet Reports": ["View", "Generate", "Approve for Payment"],
    "Fleet Settings": ["View", "Edit"],
  },
  "Driver Management": {
    "View Module": [],
    "Driver Mobile Hub": ["View"],
    "Assigned Vehicle Details": ["View"],
    "Driver Fuel": ["View", "Add", "Edit", "Delete"],
    // "Driver Daily Status" was retired with its page (2026-10-24); old logs stay in the database.
    "Driver Trips": ["View", "Add", "Edit"],
    // Retired with the old reimbursement page. Kept so roles that hold it keep their reach: View or
    // Approve here counts as Trip Claims · View All, Export as Trip Claims · Export
    // (src/lib/employee-trips/access.ts).
    "Employee Trip Log": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Import",
      "Export",
      "Approve",
    ],
    // Recording and claiming your own trips needs no permission, and neither does approving or
    // paying a claim: being named on that stage in Settings › Workflow is the authority. These are
    // the wider grants — every employee's claims, the CSV, acting for an absent assignee.
    "Trip Claims": ["View All", "Export", "Override Workflow"],
    "Trip Settings": ["View", "Edit"],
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
      "Build Pack",
      "Unbuild Pack",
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
  // /project-dashboard: one project read from every module (src/lib/project-dashboard). "View Module"
  // opens the page, app-wide or for one project; each section then answers to its own module's right.
  // Nobody holds it until it is ticked. "ROI" is the return after the interest on the bank's
  // Cash Credit money, with those accounts' names and rates; "Settings" is how it is worked out.
  "Project Dashboard": {
    "View Module": [],
    ROI: ["View"],
    Settings: ["View", "Edit"],
  },
  "Project Management": {
    "View Module": [],
    // "Break Down" splits a contract line into the sub-items procurement and subcontracts actually
    // order against (see src/lib/project-management-boq-subitems.ts). It is deliberately separate
    // from "Add Manual": adding a line extends the BOQ, but subdividing one changes what every
    // register downstream can book against, and it cannot be undone once work starts on a part.
    // "Edit" changes an existing line (quantities, rates, dates) from BOQ Costing; before it existed
    // that button was open to anybody who could view the BOQ.
    BOQ: ["View", "Import", "Add Manual", "Edit", "Break Down", "Delete", "Export"],
    // Indents route through a configurable approval workflow before their quantities reserve
    // against the BOQ (see src/lib/project-management-indent-workflow.ts).
    Indent: ["View", "Add", "Delete", "View Settings", "Edit Settings"],
    "Requirement Planner": ["View", "Edit Schedule"],
    // Awards route through a configurable approval workflow before a purchase order is raised
    // (see src/lib/project-management-rfq-workflow.ts).
    RFQ: ["View", "Add", "Send", "Enter Quote", "Award", "Delete", "View Settings", "Edit Settings"],
    // Issuing routes through a configurable approval workflow, since issuing is the point at which
    // a PO becomes a commitment (see src/lib/project-management-po-workflow.ts).
    "Purchase Orders": [
      "View",
      "Add",
      "Edit",
      "Delete",
      "Issue",
      "Receive",
      "Cancel",
      "View Settings",
      "Edit Settings",
    ],
    MDL: ["View", "Edit"],
    Supply: ["View"],
    Civil: ["View", "Add", "Edit", "Delete", "Export"],
    Erection: ["View", "Add", "Edit", "Delete", "Export"],
    // Daily progress against the Civil and Erection BOQ lines: the projections (planned, at
    // whatever day/week/month granularity suits) and the daily sheets recorded against them
    // (see src/lib/project-management-dpr.ts). "Add" records a day; "Edit" also covers setting
    // projections, since planning the work and correcting a filed sheet are the same authority.
    // "Reopen" is the DPR approver: it reopens a submitted (locked) sheet and may record a date
    // past the backdating limit. "Edit Settings" changes the calendar, limits and lists.
    DPR: ["View", "Add", "Edit", "Delete", "Export", "Reopen", "Edit Settings"],
    // Site progress, inside Daily Progress: the site's own items and projections, broken down month
    // by month, and the site staff's daily entries against them — for the site only, nothing goes
    // onto the DPR sheets (see src/lib/project-management-dpr-site.ts). Its own resource so site
    // staff can be given the field screens without the rest of the DPR. "Record" is the site
    // employee's daily entry; "Break Down" keeps the site's items, sets their projections and splits
    // a month's targets into sub-items (planners and site leads); "Reopen" reopens a submitted day
    // for a correction and may enter a day past the backdating limit. (Head Office's "Review" went
    // with Review & push on 2026-11-27.) The site's Reports open with View; "Export" takes their
    // figures away as a CSV file, as DPR's own Export does.
    "Site Progress": ["View", "Record", "Break Down", "Reopen", "Export"],
    // Tower-wise execution hosted inside Erection: the seven construction activities per tower, their
    // photographic evidence, and the reporting engine over both (see
    // src/lib/project-management-tower-progress.ts). "Verify Progress" is deliberately separate from
    // "Update Progress" — the engineer who records a completion must not be able to sign it off — and
    // is the one action that does not fall back to an Erection right.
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
    // Surveyed quantities route through a configurable approval workflow before they reach the
    // BOQ item (see src/lib/project-management-survey-workflow.ts), so Survey now carries the
    // same settings/reports actions the other workflow-backed modules do.
    Survey: ["View", "Record", "View Settings", "Edit Settings", "View Reports"],
    // "Collect" records a vendor drawing as received on the Drawing screen.
    Drawing: ["View", "Collect"],
    // Clearing routes through a configurable approval workflow, since clearing is what lets a
    // vendor begin production (see src/lib/project-management-mc-workflow.ts). "Add" raises an MC;
    // "Clear" decides one — kept apart so the buyer who raises a clearance need not be able to grant it.
    "Manufacturing Clearance": ["View", "Add", "Clear", "Reject", "View Settings", "Edit Settings"],
    // A passing result routes through a configurable approval workflow, since passing is what
    // opens the MDCC gate (see src/lib/project-management-inspection-workflow.ts).
    Inspections: ["View", "Request", "Record Result", "View Settings", "Edit Settings"],
    MDCC: ["View", "Request", "Issue"],
    "Dispatch Instructions": ["View", "Issue", "Acknowledge", "Dispatch"],
    GRN: ["View", "Record"],
    // Joint acceptance is a module of its own: a certificate is raised against what GRN has
    // received, travels a configured run of desks, and is signed. The three settings/reports
    // actions arrived with that module and are granted to nobody until a role ticks them.
    MVAC: [
      "View",
      "Request",
      "Verify",
      "Sign",
      "Release Billing",
      "View Reports",
      "View Settings",
      "Edit Settings",
    ],
    // Project Management's JMC register (the project register Subcontractors also uses). Billing
    // Recon shares it only for projects not yet separated — see src/lib/billing-recon/register.ts.
    // Actions mirror Billing Recon.JMC so roles read the same in both modules.
    JMC: [
      "View",
      "Create JMC Entry",
      "View Log",
      "Delete JMC",
      "View Certified JMC",
      "View Settings",
      "Edit Settings",
      "Edit Serial Nos",
      "View Reports",
    ],
    "Project Mappings": ["View", "Add", "Edit", "Delete"],
    Clients: ["View", "Add", "Edit", "Delete"],
    "Variation Orders": ["View", "Add", "Approve", "Reject"],
    Documents: ["View", "Add", "Delete"],
    // The module's Reports screen: the control tower across BOQ, MDL, procurement and the gates.
    Reports: ["View"],
    // Risks, issues, non-conformances, safety events and milestones (see
    // src/lib/project-management-controls.ts). "Close" ends a record or reopens one, kept apart from
    // "Edit" so whoever raises a non-conformance is not automatically the one who signs it off.
    "Project Controls": ["View", "Add", "Edit", "Close", "Delete", "Export", "View Settings", "Edit Settings"],
    // The plan earned value is measured against (src/lib/project-control-baseline.ts). "Approve" makes
    // a draft the project's plan and supersedes the one before it.
    Baselines: ["View", "Create", "Approve", "Delete"],
    // Earned value: planned, earned and actual cost against the approved baseline. "Record Cost"
    // enters what a month actually cost, which nothing else in the app knows.
    EVM: ["View", "Record Cost"],
    Settings: ["View", "Edit", "Manage Field Control"],
    // Settings › Access: who can do what in Project Management, on all projects or on chosen ones
    // (see src/lib/project-management-access.ts). "Manage" changes other people's Project
    // Management rights — never the caller's own, and never this right, which only Access Management
    // grants. Held app-wide only: a project grant of it counts for nothing.
    Access: ["View", "Manage"],
  },
  "Vendor Management": {
    "View Module": [],
    Vendors: ["View", "Add", "Edit", "Delete"],
  },
  // Meetings, calendar, teams, tasks, decisions and minutes (`docs/office-hub.md`).
  //
  // Note what is *not* here, for the same reason E-Approval's block says it: there is no permission
  // an organizer needs in order to run their own meeting. Organising a meeting is the authority over
  // it — its agenda, its attendance, its minutes — and the same reading applies to a task's assignee
  // and a decision's owner. These permissions decide who may *raise* meetings and tasks, how widely
  // somebody can *see* other people's, and who administers the module. The relationship half of every
  // check lives in `src/lib/office-hub-permissions.ts`.
  //
  // The spec's shorthand maps onto these one for one: `meeting.create` is
  // `can('Create', 'Office Hub.Meetings')`, `task.assign` is `can('Assign', 'Office Hub.Tasks')`,
  // and so on.
  "Office Hub": {
    "View Module": [],
    Dashboard: ["View"],
    Calendar: ["View", "Reschedule"],
    Meetings: [
      "View",
      // Three widening grants rather than one. "View" is your own meetings; the other three are
      // other people's, and they are the ones that need deciding per role.
      "View Team",
      "View Department",
      "View All",
      "Create",
      "Edit",
      "Cancel",
      "Reschedule",
      "Manage Participants",
      // Scheduling a meeting in somebody else's name (§9). Separate because it lets the holder put
      // a Director's name on a meeting the Director has not seen.
      "Change Organizer",
      "Export",
    ],
    Agenda: ["View", "Add", "Edit", "Delete"],
    Attendance: ["View", "Record", "Export"],
    // "Review" and "Approve" are separate grants, and the module additionally refuses to let one
    // person hold both signatures on the same minutes — see `canAdvanceMinutes`.
    Minutes: ["View", "Prepare", "Review", "Approve", "Publish", "Export"],
    Decisions: ["View", "View All", "Create", "Edit", "Close", "Export"],
    "Action Items": ["View", "Create", "Edit", "Complete", "Convert to Task"],
    Tasks: [
      "View",
      "View Team",
      "View Department",
      "View All",
      "Create",
      "Edit",
      "Assign",
      "Complete",
      // Removes a task and its comment thread. Nobody's by default; the deletion is a soft delete
      // and is written to the central activity trail either way (§83).
      "Delete",
      "Comment",
      "Export",
    ],
    Teams: ["View", "Create", "Edit", "Manage Members", "Change Leader", "Archive"],
    // The directory is a *read* over the existing `employees` and `users` masters plus this module's
    // work rollups. "Import" is the one write, and it is scoped to Office Hub's own profile fields.
    Employees: ["View", "Import", "Export"],
    Documents: ["View", "Upload", "Download", "Delete"],
    Reports: ["View", "Export"],
    Workload: ["View"],
    // §73's management-only page. Operational facts, never a ranking.
    "Management Overview": ["View"],
    Templates: ["View", "Add", "Edit", "Delete"],
    Settings: ["View", "Edit"],
  },
  // Mail Hub — connected mailboxes, shared team inboxes and their ERP workflows (docs/mail-hub.md).
  //
  // What is deliberately *not* here: any permission that reads somebody else's personal mailbox.
  // A connected personal mailbox is readable by the person who connected it and nobody else, and no
  // grant below — including Settings › Administer — changes that (`src/lib/mail-hub/permissions.ts`).
  // Shared mailboxes need "Shared Mail › Read" *and* a membership *and* the email provider's own grant
  // to the member's account; each alone is refused. Nobody holds any of these on day one.
  "Mail Hub": {
    "View Module": [],
    Accounts: ["Connect"],
    Compose: ["Send"],
    "Shared Mail": ["Read", "Assign", "Send"],
    Templates: ["View", "Manage"],
    Reports: ["View"],
    // Shared mailboxes, memberships, company mail servers and retention — never reading mail.
    Settings: ["Administer"],
    // Offers AI suggestions; each person still has to switch them on for themselves.
    AI: ["Use"],
    Audit: ["View"],
  },
  // Client billing and collections (Bill Tracking & Collection Management). Separate from Billing
  // Recon, which raises subcontractor bills. "All Projects" lifts the project scope; without it a
  // holder sees only the projects granted to them in Access Management. Recording a receipt and
  // verifying it are separate actions on purpose — only verified receipts reduce the outstanding.
  "Bill Tracking": {
    "View Module": [],
    "All Projects": ["View"],
    Dashboard: ["View"],
    // Submit and Raise let Settings → Workflow give those steps a permission of their own; until a
    // step is set to use them, submitting and raising need Edit, as they always have.
    Bills: ["View", "Add", "Edit", "Submit", "Delete", "Verify", "Approve", "Raise", "Override Status", "Edit After Approval", "Certify"],
    Collections: ["View", "Add", "Edit", "Verify", "Cancel", "Hold Unallocated"],
    Retention: ["View", "Manage"],
    "Follow-ups": ["View", "Add", "Edit"],
    Targets: ["View", "Manage"],
    Import: ["View", "Import", "Rollback"],
    Reports: ["View", "Export"],
    Settings: ["View", "Manage", "Close Month"],
  },
  // Hotel Management (docs/hotel-management.md): the same table as src/lib/hotel/access.ts, which the
  // server checks; tests/hotel-domain.test.mjs keeps the two equal. A grant applies at the hotels whose
  // team the person is on; "View All Hotels" makes it apply at every hotel. A hotel role (Settings ›
  // Hotel roles inside the module) works without any of these.
  "Hotel Management": {
    "View Module": [],
    Dashboard: ["View"],
    Properties: ["View", "Create", "Edit", "Manage Team", "Manage Budget", "View All Hotels"],
    Assets: ["View", "Create", "Edit", "Export"],
    "Asset Transfers": ["View", "Transfer Assets", "Approve", "Dispatch", "Receive"],
    Inventory: ["View", "Edit", "Create", "Receive Stock", "Issue Stock", "Adjust Stock", "Approve"],
    Repairs: ["View", "Create", "Edit", "Assign", "Approve", "Close Repairs"],
    Maintenance: ["View", "Edit", "Perform", "Verify"],
    "Warranty & AMC": ["View", "Edit"],
    "Service Vendors": ["View", "Edit"],
    Verification: ["View", "Verify Assets", "Approve"],
    Disposal: ["View", "Create", "Authorize Disposal"],
    Reports: ["View", "Export"],
    Settings: ["View", "Edit"],
  },
  // Master Drawing List: drawings and documents submitted to the client for approval, revision by
  // revision. Separate from Project Management's BOQ-driven MDL. "All Projects" sees every drawing
  // list; without it a holder sees the lists linked to ERP projects granted to them. Drawings · Edit
  // updates any drawing (rounds, statuses, files); whoever a sub-drawing is assigned to may update
  // that one without it.
  "Master Drawing List": {
    "View Module": [],
    "All Projects": ["View"],
    Drawings: ["View", "Add", "Edit", "Delete", "Export"],
    // View previews a workbook (writes nothing); Import loads it.
    Import: ["View", "Import"],
    Settings: ["View", "Manage"],
  },
  "Site Account Statement": {
    "View Module": [],
    "All Projects": ["View"],
    Dashboard: ["View"],
    Payments: ["View", "Add", "Edit", "Delete", "Export"],
    Expenses: ["View", "Add", "Edit", "Delete", "Export"],
    Budget: ["View", "Add", "Edit", "Delete", "Export"],
    "Total Budget": ["View", "Add", "Edit", "Delete"],
    "FY Budget": ["View", "Add", "Edit", "Delete"],
    "Monthly Budget": ["View", "Add", "Edit", "Delete"],
    "Category Budget": ["View", "Add", "Edit", "Delete"],
    "Tender Budget": ["View", "Add", "Edit", "Delete"],
    "Tender Forecast": ["View", "Add", "Edit"],
    "Expense Categories": ["View", "Add", "Edit", "Delete"],
    "Project Settings": ["View", "Add", "Edit", "Delete"],
    "Budget Alerts": ["View", "Edit"],
    "Field Control": ["View", "Edit"],
    // Who may configure how far back a transaction can be dated.
    // Configures the window; does not exempt anyone from it. There used to be a "Backdated Entry"
    // resource that lifted the window for its holders. It was removed on purpose — the window now
    // applies to every user — so it is not listed here, and a role document that still carries it
    // is granted nothing by it.
    "Date Control": ["View", "Edit"],
    // Recording an allocation and verifying one are separate on purpose: the point of the
    // ledger is that a second person signs off the amount, so one role holding both defeats it.
    "Budget Allocation": ["View", "Add", "Verify", "Delete"],
    // Freezing an accounting period. These govern the *calendar* only — none of them grants any
    // ability to write into a closed month, which is closed to everybody without exception. The
    // single route back in is `Reopen`, which takes a written reason and is recorded against the
    // month, so a figure that moves after being reported always says why.
    "Month Closure": ["View", "Close", "Reopen"],
    Reports: ["View", "Export"],
  },
  // The Windows desktop agent: office PCs, work sessions, foreground-application time, desktop
  // notifications (`docs/windows-agent.md`). Every permission here is new — nothing this module
  // does is authorised by an existing grant, which is deliberate: on the day the agent is
  // installed, nobody can see anybody's screen time until somebody is explicitly given the power.
  //
  // Two shapes in this block are worth explaining, because they are not the obvious ones.
  //
  // "Activity" is scoped rather than flat. "View Own" is a person's own record; "View Team",
  // "View Department" and "View All" widen it, and the module narrows its *queries* by the widest
  // one held rather than filtering rows in the page. A department manager therefore cannot fetch
  // another department's hours at all, rather than fetching and being shown fewer.
  //
  // "Devices" splits its verbs by blast radius instead of folding them into Edit. Renaming a PC
  // and blocking one are both "editing a device", but the second one locks somebody out of their
  // desk — and "Force Re-authentication" across a fleet, mid-morning, is an outage. An
  // organisation should be able to delegate the first without the others.
  "Windows Agent": {
    "View Module": [],
    Dashboard: ["View"],
    // §17's live board shows what every colleague has on screen right now. It is the most
    // sensitive page in the application and is never implied by any other grant.
    "Live Users": ["View"],
    Devices: [
      "View",
      "Edit",
      "Assign Users",
      "Block",
      "Retire",
      "Force Re-authentication",
      "Sign Out User",
      "Restart Agent",
      "Export",
    ],
    "Enrollment Codes": ["View", "Create", "Disable"],
    Sessions: ["View", "Edit", "Export"],
    Activity: ["View Own", "View Team", "View Department", "View All", "Export"],
    // "Edit" corrects a session the machine got wrong — an unclean shutdown, a login against the
    // wrong PC. The machine-recorded figures are annotated, never overwritten, and both values go
    // to the audit trail.
    Attendance: ["View", "Edit", "Export"],
    // "Categorise" is §22's configurable classification. Kept apart from View because deciding
    // that a browser counts as REFERENCE and a CAD package as WORK changes every report.
    Applications: ["View", "Categorise", "Export"],
    Reports: ["View", "Export"],
    // "Send Broadcast" is separate from "Send": a message to all employees cannot be recalled
    // once it has appeared on four hundred desktops.
    Notifications: ["View", "Send", "Send Broadcast", "View Delivery"],
    Policies: ["View", "Edit", "Delete"],
    "Agent Versions": ["View", "Publish", "Withdraw", "Trigger Update"],
    "Audit Logs": ["View", "Export"],
    // §52's transparency page — what the agent collects, and what it deliberately does not.
    "Monitoring Policy": ["View", "Edit"],
  },
  // The home page's "Application Update Status" tab and /application-update-status: who changed
  // what across every module, read from the central audit trail (src/lib/audit). Every screen
  // answers only to its own View; "Activity" decides whose activity those screens show, and its
  // reaches add up (`auditRightsFrom` in src/lib/audit/audit-permissions.ts). Nobody holds any of
  // these until they are ticked — no other permission opens this module.
  "Application Update Status": {
    "View Module": [],
    // Also the home page tab.
    Dashboard: ["View"],
    Modules: ["View"],
    Users: ["View"],
    History: ["View", "Export"],
    // Finding a record by its id or reference, or any value recorded in a change.
    "Data Search": ["View"],
    "Deleted Records": ["View"],
    "Failed Activities": ["View"],
    Coverage: ["View"],
    Settings: ["View", "Edit"],
    // Whose activity the screens above show. Without one of these they open empty.
    Activity: ["View Own", "View Department", "View Project", "View Module", "View All"],
    // Personal fields on the Settings page's list (PAN, salary, bank account…) show as dots
    // without this, and cannot be searched for. Secrets (passwords, tokens) are never stored.
    "Change Details": ["View Sensitive"],
  },
  // /server-monitoring: load, latency, instances, database operations and traffic of the servers the
  // app runs on, read from Google Cloud (docs/server-monitoring.md). Every screen answers only to its
  // own View (`monitoringRightsFrom` in src/lib/server-monitoring/permissions.ts), and nobody holds
  // any of these until they are ticked. Nothing here can change a server.
  "Server Monitoring": {
    "View Module": [],
    Dashboard: ["View"],
    Infrastructure: ["View"],
    "Load & Peak Times": ["View"],
    Network: ["View"],
    "Pages & APIs": ["View"],
    "Page Speed": ["View"],
    "Module Analytics": ["View"],
    "User Sessions": ["View"],
    "External Integrations": ["View"],
    // "Manage" sets status, assignee and notes.
    Errors: ["View", "Manage"],
    Logs: ["View", "Export"],
    Traces: ["View"],
    "Database Usage": ["View"],
    "Scheduled Jobs": ["View"],
    Deployments: ["View"],
    "Uptime & SLA": ["View"],
    "Cloud Billing": ["View"],
    "Security & Audit": ["View"],
    // "Acknowledge" takes an alert on; "Manage" sets rules, recipients, channels and maintenance.
    Alerts: ["View", "Acknowledge", "Manage"],
    Incidents: ["View", "Manage"],
    "System Insights": ["View"],
    "Capacity Planning": ["View"],
    Reports: ["View", "Export"],
    // IP addresses and names of employees, where a screen can show them. Each look is audited.
    "View Sensitive": [],
    // "Manage" changes levels, business hours, projects and how long history is kept.
    Settings: ["View", "Manage"],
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
    // "Link greytHR" is appended rather than folded into "Edit" because linking an account to an
    // employee decides whose resignation deactivates whose login — a narrower and more consequential
    // power than editing a user's name. An organisation can now delegate the first-run linking work
    // to HR without also handing over the ability to edit user records. Existing roles are
    // unaffected: nobody holds the new action until it is granted, and every check that previously
    // accepted "Edit" still does.
    "User Management": ["View", "Add", "Edit", "Delete", "Switch User", "Link greytHR"],
    "Role Management": ["View", "Add", "Edit", "Delete"],
    // The additive access layer (see src/lib/access-control.ts and docs/access-management.md).
    // Deliberately separate from User Management and Role Management rather than folded into them:
    // granting somebody else access is a different power from editing a user record, and an
    // organisation that wants a delegated administrator who can assign but never revoke, or review
    // the audit trail but never assign, can express that here. Nobody holds these on day one, which
    // is why the page also accepts the User Management + Role Management combination that its
    // administrators already have — see `canOpenAccessManagement` in access-control-service.ts.
    "Access Management": [
      "View",
      "Assign",
      "Revoke",
      "Manage Templates",
      "Manage Scopes",
      "Grant Temporary",
      "Simulate",
      "View Audit",
      "Export",
      "Administer",
    ],
    "Working Hrs": ["View", "Edit"],
    "Serial No. Config": ["View", "Edit"],
    Appearance: ["View", "Edit"],
    // Company-wide appearance (see src/lib/appearance). Personal appearance needs no permission —
    // every user chooses their own. These two cover what everyone else sees: "Company Branding" for
    // logos, names and the sign-in page, "Theme Management" for the published theme, where drafting
    // and publishing are separate so a draft can be reviewed before it reaches the whole company.
    "Company Branding": ["View", "Edit"],
    "Theme Management": ["View", "Edit", "Publish"],
    "Email Authorization": ["View", "Send Request", "Revoke"],
    "Login Expiry": ["View", "Edit"],
    "Session Management": ["View", "Edit", "Delete"],
    "Location Tracking": ["View", "Edit"],
    "Audit Logs": ["View"],
    // The MongoDB reporting copy (Settings › Reporting Database, src/lib/reporting-copy.ts). "Run"
    // is apart from "Edit" because a refresh is a full read of the database, while the schedule
    // is only a setting; "View" shows when it last ran and whether it worked.
    "Reporting Database": ["View", "Edit", "Run"],
    // The company's identity, letterhead, document design and UI text (Settings › Company Profile,
    // src/lib/company-profile.ts). Everyone reads the profile — every letterhead needs it — so these
    // only gate the settings screen: "View" opens it read-only, "Edit" saves.
    "Company Profile": ["View", "Edit"],
    // Settings › App Assistant (src/lib/app-guide): AI answers on or off, the daily limit and the
    // company's notes. Using the assistant needs no permission: it only names pages the person can
    // already open.
    "App Assistant": ["View", "Edit"],
  },
};
