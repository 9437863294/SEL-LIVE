/**
 * What each right in the Recurring Payments module allows, in words. The rights themselves are
 * declared in `lib/permissions.ts`; a right added there without a line here shows as "Not described",
 * so the page never hides one.
 */

export interface RightGuide {
  allows: string;
  /** Declared, and offered in Access Management, but checked by no screen: giving it changes nothing. */
  unused?: boolean;
}

const BY_ASSIGNMENT = 'Nothing by itself. Whoever a workflow step names may work it, with no right needed.';
const PAID_IN_EXPENSES = 'Nothing any more. Bills are paid through Expenses, Daily Requisition and Bank Balance, under the rights there.';
const SENDS = 'Send approved bills to Expenses, link a request raised there, and correct what a request says.';

export const RP_PERMISSION_GUIDE: Record<string, Record<string, RightGuide>> = {
  Dashboard: {
    View: { allows: 'Open the dashboard and the handbook.' },
    'View Organization Totals': { allows: 'See every approval waiting in Pending Approvals, not only their own.' },
    'View Financial Values': { allows: 'Nothing yet. Amounts show to everybody who can open the page.', unused: true },
  },
  Payments: {
    View: { allows: 'Open All Payments, Upcoming, Overdue, the calendar and each payment.' },
    Add: { allows: 'Create a manual payment, and raise payments from masters by hand.' },
    Edit: { allows: 'Correct a payment until it goes to verification.' },
    Delete: { allows: 'Hide a payment nothing has been paid on. Its history is kept.' },
    Cancel: { allows: 'Cancel a payment that is no longer due.' },
    Reopen: { allows: 'Send a finished payment back to a step, while Organisation controls allows reopening.' },
    Reassign: { allows: 'Change who owns a payment, who backs them up, or who holds its present step.' },
    'Bulk Assign': { allows: 'Do the same for several payments at once.' },
    'Send Reminder': { allows: 'Remind the people holding a payment.' },
    'Bulk Reminder': { allows: 'Remind the holders of several payments at once.' },
    'Add Comment': { allows: 'Write comments on a payment.' },
    Submit: { allows: `${SENDS} Whoever does a bill’s last step sends it without this right.` },
    'Record Payment': { allows: 'The same as Submit. Payments are no longer recorded here.' },
    'Upload Bill': { allows: BY_ASSIGNMENT, unused: true },
    Verify: { allows: BY_ASSIGNMENT, unused: true },
    Approve: { allows: BY_ASSIGNMENT, unused: true },
  },
  Approvals: {
    View: { allows: 'Open Pending Approvals.' },
    'Bulk Approve': { allows: 'Approve several payments at once, among those waiting for them.' },
    Delegate: { allows: 'Hand an approval waiting for them to somebody else.' },
    Approve: { allows: BY_ASSIGNMENT, unused: true },
    Reject: { allows: BY_ASSIGNMENT, unused: true },
    Return: { allows: BY_ASSIGNMENT, unused: true },
  },
  'Payment Processing': {
    View: { allows: BY_ASSIGNMENT, unused: true },
    'Record Payment': { allows: 'The same as Submit on Payments. Payments are no longer recorded here.' },
    'Edit Transaction': { allows: PAID_IN_EXPENSES, unused: true },
    'Delete Transaction': { allows: 'Reverse a payment recorded here by hand, before bills were paid through Expenses. It stays on the record, struck through, and counts in no total. One paid by voucher is reversed in Bank Balance.' },
    'Upload Receipt': { allows: PAID_IN_EXPENSES, unused: true },
    'Close Payment': { allows: PAID_IN_EXPENSES, unused: true },
  },
  'Recurring Masters': {
    View: { allows: 'Open the masters and their history.' },
    Add: { allows: 'Create and duplicate masters.' },
    Edit: { allows: 'Change a master, pause it and start it again.' },
    Delete: { allows: 'Archive a master. Its payments stay.' },
    Import: { allows: 'Add masters from a file. Add allows it as well.' },
    Export: { allows: 'Download the list of masters. View allows it as well.' },
    Activate: { allows: 'Nothing yet. Edit covers it.', unused: true },
    Pause: { allows: 'Nothing yet. Edit covers it.', unused: true },
    'Generate Manually': { allows: 'Nothing yet. Add on Payments covers it.', unused: true },
  },
  Vendors: {
    View: { allows: 'Open the vendors and what each was paid.' },
    Add: { allows: 'Add a vendor.' },
    Edit: { allows: 'Change a vendor, and switch it on or off.' },
  },
  Categories: {
    View: { allows: 'Open the categories.' },
    Add: { allows: 'Add a category.' },
    Edit: { allows: 'Change, reorder, and switch categories on or off.' },
  },
  Reports: {
    View: { allows: 'Open every report.' },
    Export: { allows: 'Download reports and registers to Excel.' },
    'View Sensitive Data': { allows: 'Nothing yet. Reports show the same to everybody who can open them.', unused: true },
    Schedule: { allows: 'Nothing yet. Reports are not sent on a schedule.', unused: true },
  },
  Settings: {
    View: { allows: 'Open Settings and read every page of it.' },
    Edit: { allows: 'Change approval rules, payment through Expenses, budgets, notifications, the automation schedule, organisation controls and the E-Approval link; run the automation by hand; unlink a payment from E-Approval.' },
    'Manage Approval Rules': { allows: 'Change approval rules without the rest of Edit.' },
    'Manage Automation': { allows: 'Run the automation by hand. Changing its schedule needs Edit.' },
    'Manage Field Control': { allows: 'Hide, rename or require fields, and set the order of the lists.' },
    'View Workflow': { allows: 'Open the workflow and the E-Approval link.' },
    'Edit Workflow': { allows: 'Change the steps, who holds them and what they may do.' },
    'Manage Permissions': { allows: 'See the Permissions card in Settings. Giving rights to people is done in Access Management, under its own right.' },
    'Manage Categories': { allows: 'Nothing yet. Edit on Categories covers it.', unused: true },
    'Manage Notification Rules': { allows: 'Nothing yet. Edit covers it.', unused: true },
  },
};

/** Who usually does what, kept apart so that nobody prepares and approves the same payment. */
export const RP_ROLE_MODEL: Array<{ role: string; does: string; rights: string }> = [
  { role: 'Module administrator', does: 'Masters, rules, settings and every payment', rights: 'All rights of the module' },
  { role: 'Payment owner', does: 'Collects the bill, enters it and answers questions about it', rights: 'Payments: View, Add Comment. The step comes from being the owner on the master' },
  { role: 'Verifier', does: 'Checks the bill, returns or rejects it', rights: 'Payments: View. The step comes from the workflow' },
  { role: 'Approver', does: 'Approves, or hands an approval on', rights: 'Approvals: View, Delegate, Bulk Approve. Not Payments: Add' },
  { role: 'Accounts', does: 'Sends approved bills that are waiting, and puts right what a request lacks', rights: 'Payments: View, Submit; Reports: View, Export. Paying is done in Daily Requisition and Bank Balance, under the rights there' },
  { role: 'Auditor', does: 'Reads records, documents and the audit log', rights: 'View on Payments, Recurring Masters, Vendors, Reports and Settings' },
  { role: 'Viewer', does: 'Reads the pages they are given', rights: 'View on those pages' },
];
