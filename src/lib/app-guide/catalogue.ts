/**
 * The app's page guide: every module and page a person may look for, what it is for, and the
 * permission that opens it. The App Assistant answers from this list and nothing else, and the
 * "find a page" search reads the same list, so neither can point at a page that is not here.
 *
 * Adding a page to the app? Add a line here, with the rule its own page checks.
 * `tests/app-guide.test.mjs` fails when a link has no page, or a rule names a permission that is not
 * in the catalogue (`permissions.ts`).
 *
 * It only describes the app. It holds no company data and grants nothing: each page still checks
 * its own permission when it opens.
 */

/** "Resource:Action" under the module ("Reports:View"), or "=Full.Resource:Action" anywhere. "*" is any action. */
export type GuideRule = string;

export type GuidePageKind = 'page' | 'report' | 'create' | 'settings';

export interface GuidePage {
  /** The link, or the link and a tag where several entries open at the same place. */
  id: string;
  href: string;
  title: string;
  about: string;
  kind: GuidePageKind;
  /** Any one of these opens it. Empty: anyone who can open the module. */
  open: readonly GuideRule[];
  /** Said beside the link when the page sits inside a project the person has to pick first. */
  pick?: 'project';
}

export interface GuideModule {
  /** The permission module ("Bank Balance"). */
  key: string;
  /** What it is called on screen. */
  name: string;
  href: string;
  about: string;
  /**
   * Who may open it. `view`: holders of View Module. `any`: holders of any right in it. `everyone`:
   * every signed-in user. A list: holders of any one of those rules.
   */
  entry: 'view' | 'any' | 'everyone' | readonly GuideRule[];
  pages: readonly GuidePage[];
}

type Row = readonly [path: string, title: string, about: string, open?: string, extra?: { kind?: GuidePageKind; pick?: 'project' }];

const REPORT = { kind: 'report' } as const;
const CREATE = { kind: 'create' } as const;
const SETUP = { kind: 'settings' } as const;

/**
 * One module. A row's path is added to the module's own link; "#tag" opens the module's own page.
 * A rule is written "Reports" (its View), "Requests:Create", or several split by "|".
 */
function guide(key: string, href: string, about: string, rows: readonly Row[], options: { name?: string; entry?: GuideModule['entry'] } = {}): GuideModule {
  const pages = rows.map(([path, title, text, open = '', extra = {}]): GuidePage => {
    const id = path.startsWith('=') ? path.slice(1) : `${href}${path}`;
    return {
      id,
      href: id.split('#')[0]!,
      title,
      about: text,
      kind: extra.kind ?? 'page',
      open: open ? open.split('|').map((rule) => (/:[^:]+$/.test(rule) ? rule : `${rule}:View`)) : [],
      ...(extra.pick ? { pick: extra.pick } : {}),
    };
  });
  return { key, name: options.name ?? key, href, about, entry: options.entry ?? 'view', pages };
}

const EMPLOYEE_VIEW = '=Settings.Employee Management';
const PROJECT = { pick: 'project' } as const;
const PROJECT_REPORT = { kind: 'report', pick: 'project' } as const;
const PROJECT_CREATE = { kind: 'create', pick: 'project' } as const;
const PROJECT_SETUP = { kind: 'settings', pick: 'project' } as const;

export const APP_GUIDE: readonly GuideModule[] = [
  guide('Home', '/', 'The home page: every module you can open, as cards.', [
    ['', 'Home', 'All the modules you can open. Search or arrange the cards.'],
    ['=/my-work', 'Your work', 'Everything waiting for you in one list: approvals, tasks and meetings from every module.'],
    ['=/work-calls', 'Work calls', 'Record a call or time away from the computer as work.'],
  ], { entry: 'everyone' }),

  guide('Chat System', '/chat-system', 'Messages to colleagues, one to one or in groups.', [
    ['', 'Chat', 'Your conversations and groups. Start a new chat here.', 'Conversations'],
  ]),

  guide('E-Approval', '/e-approval', 'Note-sheets sent through approval, verification and clarification, with a full history.', [
    ['', 'Dashboard', 'Counts of approvals waiting, moving and finished.'],
    ['/create', 'Create Approval', 'Raise a new note-sheet for approval.', 'Requests:Create', CREATE],
    ['/inbox', 'My Inbox', 'Approvals waiting for you to approve, verify or answer.'],
    ['/created-by-me', 'Created by Me', 'Approvals you raised and where each one stands.'],
    ['/copied-to-me', 'Copied to Me', 'Approvals you were copied on for information.'],
    ['/drafts', 'Drafts', 'Your approvals not submitted yet.'],
    ['/my-activity', 'My Activity', 'What you approved, returned or commented on.'],
    ['/department', 'Department Inbox', 'Approvals in your department.', 'Requests:View Department'],
    ['/all', 'All Approvals', 'Every approval in the company.', 'Requests:View All'],
    ['/completed', 'Completed', 'Approvals that finished with approval.'],
    ['/rejected', 'Rejected', 'Approvals that were rejected.'],
    ['/delegations', 'Delegations', 'Hand your approvals to someone while you are away.', 'Delegations|Delegations:Add'],
    ['/reports', 'Reports', 'All E-Approval reports.', 'Reports', REPORT],
    ['/reports/status', 'Status report', 'Approvals by status and type.', 'Reports', REPORT],
    ['/reports/aging', 'Ageing report', 'How long pending approvals have been waiting.', 'Reports', REPORT],
    ['/reports/sla', 'SLA report', 'Approvals finished on time and late.', 'Reports', REPORT],
    ['/reports/approvers', 'Approver report', 'How many approvals each approver handled and how fast.', 'Reports', REPORT],
    ['/reports/bottlenecks', 'Bottleneck report', 'Steps and people where approvals get held up.', 'Reports', REPORT],
    ['/reports/executive', 'Executive summary', 'One-page summary for management.', 'Reports', REPORT],
    ['/settings', 'Settings', 'Approval types, workflow templates, approval matrix, department and project routing, policies.', 'Settings|Settings.Approval Types|Settings.Workflow Templates|Settings.Approval Matrix|Settings.Department Routing|Settings.Project Routing|Settings.Policies', SETUP],
    ['/help', 'Guide', 'How E-Approval works, step by step.'],
  ]),

  guide('Daily Requisition', '/daily-requisition', 'Payment requisitions from entry, through receiving at finance and GST/TDS checking, to payment.', [
    ['', 'Dashboard', 'Requisitions at each stage and what is pending.'],
    ['/entry-sheet', 'Entry Sheet', 'Enter requisitions, find one by number, print the checklist and export.', 'Entry Sheet'],
    ['#steps', 'Workflow steps', 'Each step (receiving at finance, GST & TDS verification, payment) has its own page in this module\'s menu, showing what waits there.', 'Receiving at Finance|GST & TDS Verification|Processed for Payment'],
    ['/manage-documents', 'Manage Documents', 'Bills and papers attached to requisitions.', 'Manage Documents'],
    ['/reports', 'All Reports', 'Every Daily Requisition report.', 'Reports|Entry Sheet|Settings', REPORT],
    ['/reports/status-overview', 'Status Overview', 'Requisitions and amounts by status.', 'Reports|Entry Sheet', REPORT],
    ['/reports/gst-by-registration', 'GST & TDS by Registration', 'GST and TDS for each company GST registration, for filing returns.', 'Reports|Entry Sheet', REPORT],
    ['/reports/monthly-trend', 'Monthly Trend', 'Requisition amounts month by month.', 'Reports|Entry Sheet', REPORT],
    ['/reports/department-analysis', 'Department Analysis', 'Requisitions by department.', 'Reports|Entry Sheet', REPORT],
    ['/reports/project-analysis', 'Project Analysis', 'Requisitions by project.', 'Reports|Entry Sheet', REPORT],
    ['/reports/party-analysis', 'Party Analysis', 'Requisitions by party or vendor.', 'Reports|Entry Sheet', REPORT],
    ['/reports/financial-breakdown', 'Financial Breakdown', 'Gross, GST, TDS, deductions and net.', 'Reports|Entry Sheet', REPORT],
    ['/reports/ageing', 'Ageing', 'How long unpaid requisitions have been waiting.', 'Reports|Entry Sheet', REPORT],
    ['/settings', 'Settings', 'Workflow, field and data control, printing and serial numbers.', 'Settings|Field Control|Data Control|Audit Log', SETUP],
    ['/audit-log', 'Audit Log', 'Who changed which requisition, and when.', 'Audit Log'],
  ]),

  guide('Site Fund Request', '/site-fund-request', 'Site fund requests sent through an approval workflow.', [
    ['', 'Dashboard', 'Requests waiting, approved and overdue.'],
    ['/requests', 'Requests', 'Raise a site fund request and follow or approve requests.', 'Requests'],
    ['/reports', 'Reports', 'All site fund request reports.', 'Reports', REPORT],
    ['/reports/summary', 'Summary', 'Requests and amounts in total.', 'Reports', REPORT],
    ['/reports/monthly', 'Monthly', 'Requests month by month.', 'Reports', REPORT],
    ['/reports/project-wise', 'Project-wise', 'Requests by project.', 'Reports', REPORT],
    ['/reports/department-wise', 'Department-wise', 'Requests by department.', 'Reports', REPORT],
    ['/reports/party-wise', 'Party-wise', 'Requests by party.', 'Reports', REPORT],
    ['/reports/stage-wise', 'Stage-wise', 'Requests by the workflow stage they are at.', 'Reports', REPORT],
    ['/reports/overdue', 'Overdue', 'Requests past their time limit.', 'Reports', REPORT],
    ['/reports/approval-history', 'Approval history', 'Who approved what, and when.', 'Reports', REPORT],
    ['/settings', 'Settings', 'Workflow and which projects each person can use.', 'Settings', SETUP],
  ]),

  guide('Site Fund Requisition 2', '/site-fund-requisition-2', 'Site fund requisitions with a configurable workflow.', [
    ['', 'Dashboard', 'Requisitions waiting and approved.'],
    ['/requests', 'Requests', 'Raise, approve and track site fund requisitions.', 'Requests'],
    ['/reports', 'Reports', 'Site fund requisition reports.', 'Reports', REPORT],
    ['/reports/site-fund-summary', 'Site Fund Summary', 'Funds requested and approved by site.', 'Reports.Site Fund Summary', REPORT],
    ['/settings', 'Settings', 'Workflow and serial numbers.', 'Settings', SETUP],
  ]),

  guide('Expenses', '/expenses', 'Expense requests by department, from raising to payment.', [
    ['', 'Overview', 'Departments, their expense requests and totals. Open a department for its register.'],
    ['/new-request', 'New Request', 'Raise an expense request. A bill can be read by AI to fill the form.', 'Departments:*', CREATE],
    ['/my-requests', 'My Requests', 'Requests you raised and how far each has got towards payment.'],
    ['/all', 'Consolidated', 'Every department\'s expense requests in one register.', 'Expense Requests:View All'],
    ['/reports', 'Reports', 'Expenses by department, project, head and month.', 'Reports', REPORT],
    ['/settings', 'Settings', 'Accounts, serial numbers, user roles, GST registrations, field and data control.', 'Settings|Field Control|Data Control|Audit Log', SETUP],
    ['/audit-log', 'Audit Log', 'Who changed which expense request.', 'Audit Log'],
  ]),

  guide('Recurring Payments', '/recurring-payments', 'Bills that repeat (rent, internet, electricity, subscriptions): due dates, bills, approval and payment.', [
    ['', 'Dashboard', 'What is due, overdue and waiting.', 'Dashboard'],
    ['/payments', 'All Payments', 'Every recurring payment and its status.', 'Payments'],
    ['/upcoming', 'Upcoming', 'Payments due soon.', 'Payments'],
    ['/overdue', 'Overdue', 'Payments past their due date.', 'Payments'],
    ['/approvals', 'Pending Approvals', 'Payments waiting for approval.', 'Approvals'],
    ['/calendar', 'Payment Calendar', 'Due dates on a calendar.', 'Payments'],
    ['/masters', 'Recurring Masters', 'The set-up of each repeating bill: vendor, amount, how often, who handles it.', 'Recurring Masters'],
    ['/vendors', 'Vendors', 'Vendors paid through recurring payments.', 'Vendors'],
    ['/categories', 'Categories', 'Categories for recurring bills.', 'Categories'],
    ['/reports', 'Reports', 'All recurring payment reports.', 'Reports', REPORT],
    ['/reports/upcoming', 'Upcoming payments report', 'Dues in the coming period.', 'Reports', REPORT],
    ['/reports/overdue', 'Overdue report', 'Unpaid bills past their due date.', 'Reports', REPORT],
    ['/reports/cash-flow', 'Cash flow report', 'Money needed for recurring bills, month by month.', 'Reports', REPORT],
    ['/reports/vendor-spend', 'Vendor spend report', 'What was paid to each vendor.', 'Reports', REPORT],
    ['/reports/payment-modes', 'Payment modes report', 'Payments by cheque, transfer and other modes.', 'Reports', REPORT],
    ['/reports/pending-work', 'Pending work report', 'Who has to act on which payment.', 'Reports', REPORT],
    ['/settings', 'Settings', 'Workflow, approval rules, reminders, automation and field control.', 'Settings', SETUP],
    ['/handbook', 'Handbook', 'How to use Recurring Payments.', 'Dashboard'],
  ]),

  guide('Bank Balance', '/bank-balance', 'Bank accounts, payments, receipts, transfers, cheques, drawing power and interest.', [
    ['', 'Dashboard', 'Balances across bank accounts today.'],
    ['/expenses', 'Payments', 'Payments made from bank accounts.', 'Expenses'],
    ['/expenses/new', 'New Payment', 'Enter a bank payment.', 'Expenses:Add', CREATE],
    ['/charges/new', 'Bank Charges', 'Enter charges debited by the bank, with GST.', 'Expenses:Add', CREATE],
    ['/receipts', 'Receipts', 'Money received into bank accounts.', 'Receipts'],
    ['/receipts/new', 'New Receipt', 'Enter a bank receipt.', 'Receipts:Add', CREATE],
    ['/internal-transaction', 'Transfers', 'Transfers between the company\'s own accounts.', 'Internal Transaction|Reports'],
    ['/internal-transaction/new', 'New Transfer', 'Enter a transfer between own accounts.', 'Internal Transaction:Add', CREATE],
    ['/cheques', 'Cheque Register', 'Cheques issued, their status and printing.', 'Expenses'],
    ['/daily-log', 'Daily Log', 'Each day\'s bank entries.', 'Daily Log'],
    ['/reports', 'Reports', 'All Bank Balance reports.', 'Reports', REPORT],
    ['/reports/bank-position', 'Bank Position', 'Balance and available limit of every account on a date.', 'Reports', REPORT],
    ['/reports/account-statement', 'Account Statement', 'One account\'s entries with a running balance, for any period.', 'Reports', REPORT],
    ['/reports/dp-utilization', 'DP Utilisation', 'Drawing power used and available on cash credit accounts.', 'Reports', REPORT],
    ['/reports/interest-accrual', 'Interest Report', 'Interest building up on accounts.', 'Reports', REPORT],
    ['/reports/transaction-summary', 'Transaction Summary', 'Payments and receipts in total by account and period.', 'Reports', REPORT],
    ['/reports/payments-by-department', 'Department Payments', 'Bank payments by department.', 'Reports', REPORT],
    ['/reports/cashflow-statement', 'Cashflow Statement', 'Money in and out over a period.', 'Reports', REPORT],
    ['/reports/daily-balance', 'Daily Balance', 'Closing balance day by day.', 'Reports', REPORT],
    ['/reports/internal-transfers', 'Internal Transfers report', 'Transfers between own accounts.', 'Reports', REPORT],
    ['/settings', 'Settings', 'Bank accounts, drawing power, interest rates, field and date control, month closure.', 'Accounts|DP Management|Interest Rate|Monthly Interest|Payment Entry Settings|Field Control|Date Control|Month Closure', SETUP],
    ['/accounts', 'Bank Accounts', 'Add or edit bank accounts and see their details.', 'Accounts', SETUP],
    ['/dp-management', 'DP Management', 'Drawing power of cash credit accounts, by month.', 'DP Management', SETUP],
    ['/interest-rate', 'Interest Rates', 'Interest rate history of each account.', 'Interest Rate', SETUP],
    ['/monthly-interest', 'Monthly Interest', 'Interest charged by the bank each month.', 'Monthly Interest', SETUP],
  ]),

  guide('Loan', '/loan', 'Loans taken, their EMIs and balances.', [
    ['', 'Dashboard', 'Loans outstanding and EMIs due.', 'Dashboard'],
    ['/manage', 'Manage Loans', 'Every loan with its terms and balance.', 'Dashboard'],
    ['/emi-summary', 'EMI Tracker', 'EMIs due, paid and missed.', 'Dashboard'],
    ['/reports', 'Reports', 'All loan reports.', 'Reports', REPORT],
    ['/reports/amortization', 'Amortization', 'Principal and interest of each EMI.', 'Reports', REPORT],
    ['/reports/lender-summary', 'Lender summary', 'Loans by bank or lender.', 'Reports', REPORT],
    ['/reports/month-wise-status', 'Month-wise status', 'EMIs month by month.', 'Reports', REPORT],
    ['/reports/overdue-analysis', 'Overdue analysis', 'EMIs past their due date.', 'Reports', REPORT],
    ['/reports/portfolio-overview', 'Portfolio overview', 'All loans together.', 'Reports', REPORT],
  ]),

  guide('Bill Tracking', '/bill-tracking', 'Bills raised on clients: certification, deductions, collections, retention and what is outstanding.', [
    ['/dashboard', 'Dashboard', 'Billed, collected and outstanding.', 'Dashboard'],
    ['/bills', 'Bill Register', 'Every client bill and its status.', 'Bills'],
    ['/outstanding', 'Outstanding', 'Bills with money still to come.', 'Bills'],
    ['/collections', 'Collections', 'Money received against client bills.', 'Collections'],
    ['/collections/new', 'Record a receipt', 'Enter money received from a client.', 'Collections:Add', CREATE],
    ['/ageing', 'Ageing', 'Outstanding by how old it is.', 'Reports', REPORT],
    ['/retention', 'Retention', 'Retention money held, released and due.', 'Retention'],
    ['/deductions', 'Deductions', 'What clients deducted, by head (TDS, GST TDS, labour cess, penalty).', 'Reports', REPORT],
    ['/targets', 'Targets & Forecast', 'Collection targets and expected receipts.', 'Targets'],
    ['/reports', 'Reports', 'All Bill Tracking reports.', 'Reports', REPORT],
    ['/reports/monthly', 'Month-wise summary', 'Taxable, GST, deductions, retention, net and received by month.', 'Reports', REPORT],
    ['/reports/not-received', 'Not received', 'Every bill with money outstanding, delay days and follow-up.', 'Reports', REPORT],
    ['/reports/site-wise', 'Site-wise', 'One project\'s bills with all deductions.', 'Reports', REPORT],
    ['/reports/project-wise', 'Project-wise', 'Billing, received and outstanding by project.', 'Reports', REPORT],
    ['/reports/client-wise', 'Client-wise', 'Billing, received and outstanding by client.', 'Reports', REPORT],
    ['/reports/certification', 'Raised vs certified', 'What was billed against what the client certified.', 'Reports', REPORT],
    ['/reports/exceptions', 'Exceptions', 'Mismatches, missed commitments and old outstanding.', 'Reports', REPORT],
    ['/reports/forecast', 'Collection forecast', 'Expected collections.', 'Reports', REPORT],
    ['/reports/project-ledger', 'Project bill ledger', 'Date-wise ledger of one project\'s bills and receipts.', 'Reports', REPORT],
    ['/reports/client-ledger', 'Client bill ledger', 'Date-wise ledger for reconciling with a client.', 'Reports', REPORT],
    ['/import', 'Excel Import', 'Bring bills in from Excel.', 'Import'],
    ['/settings', 'Settings', 'Workflow, categories and deduction types.', 'Settings', SETUP],
  ]),

  guide('Billing Recon', '/billing-recon', 'Per project: BOQ, JMC and MVAC quantities reconciled with RA bills.', [
    ['', 'Dashboard', 'Projects and their billing position. Pick a project here.'],
    ['#boq', 'BOQ', 'The project\'s bill of quantities.', 'BOQ', PROJECT],
    ['#jmc', 'JMC', 'Joint measurement certificates: new entry, log and stages.', 'JMC|JMC:View Log|JMC:Create JMC Entry', PROJECT],
    ['#jmc-reports', 'JMC reports', 'JMC summary for the project.', 'JMC:View Reports', PROJECT_REPORT],
    ['#mvac', 'MVAC', 'Material verification and acceptance: new entry, log and stages.', 'MVAC|MVAC:View Log|MVAC:Create MVAC Entry', PROJECT],
    ['#mvac-reports', 'MVAC reports', 'MVAC summary for the project.', 'MVAC:View Reports', PROJECT_REPORT],
    ['#combined-log', 'Combined Log', 'JMC and MVAC entries together.', 'Combined Log', PROJECT],
    ['#reconciliation', 'Reconciliation', 'BOQ, JMC, MVAC and billed quantity compared item by item.', 'Reconciliation', PROJECT_REPORT],
    ['#ra-bills', 'RA Bills', 'Running account bills raised on the client, and new bills.', 'Billing', PROJECT],
  ]),

  guide('Subcontractors Management', '/subcontractors-management', 'Subcontractors, work orders and their bills, by project.', [
    ['', 'Projects', 'Pick a project to see its subcontractors.'],
    ['#manage', 'Manage Subcontractors', 'Subcontractor list and details.', 'Manage Subcontractors', PROJECT],
    ['#work-orders', 'Work Orders', 'Work orders given to subcontractors.', 'Work Order', PROJECT],
    ['#billing', 'Subcontractor Bills', 'Bills received from subcontractors, and new ones.', 'Billing', PROJECT],
    ['#reports', 'Reports', 'Work order progress and billing summary.', 'Reports', PROJECT_REPORT],
  ]),

  guide('Site Account Statement', '/site-account-statement', 'Project-wise money received and spent at site, with budgets and forecasts.', [
    ['', 'Dashboard', 'Balance of each site account.'],
    ['/payments', 'Payments Received', 'Money given to a site.', 'Payments'],
    ['/expenses', 'Site Expenses', 'What the site spent.', 'Expenses'],
    ['/budget', 'Site Fund Budget', 'Budget by project, month and category.', 'Budget'],
    ['/tender-forecast', 'Tender Forecast', 'Expected spend against the tender.', 'Tender Forecast'],
    ['/reports/statement', 'Account Statement', 'A site\'s receipts and expenses with running balance.', 'Reports', REPORT],
    ['/reports/summary', 'Project Summary', 'Received, spent and balance by project.', 'Reports', REPORT],
    ['/reports/receipts', 'Receipt Report', 'Money received by sites.', 'Reports', REPORT],
    ['/reports/expenses', 'Expense Report', 'Site expenses in detail.', 'Reports', REPORT],
    ['/reports/category', 'Category Analysis', 'Site expenses by category.', 'Reports', REPORT],
    ['/reports/cashflow', 'Cash Flow', 'Money in and out at sites.', 'Reports', REPORT],
    ['/reports/person', 'Person Expenses', 'Expenses by person.', 'Reports', REPORT],
    ['/reports/balance', 'Balance Status', 'Which sites are short of funds.', 'Reports', REPORT],
    ['/reports/daywise', 'Day-wise Statement', 'Receipts and expenses day by day.', 'Reports', REPORT],
    ['/reports/monthly-comparison', 'Month Comparison', 'One month against another.', 'Reports', REPORT],
    ['/reports/budget', 'Budget Report', 'Spent against budget.', 'Reports', REPORT],
    ['/settings', 'Settings', 'Projects, categories, budgets, alerts and month closure.', 'Project Settings', SETUP],
  ]),

  guide('Fixed Deposit Management', '/fixed-deposit', 'Fixed deposits, what they back (BG/LC), maturities and interest.', [
    ['', 'Dashboard', 'Deposits, liens and maturities.'],
    ['/new', 'Create New FD', 'Enter a new fixed deposit.', 'FD Register:Add', CREATE],
    ['/register', 'FD Register', 'Every fixed deposit.', 'FD Register'],
    ['/maturity-calendar', 'Maturity Calendar', 'When each deposit matures.', 'Maturity Calendar'],
    ['/available', 'Available FDs', 'Deposits free to be used as margin.', 'Available FDs'],
    ['/assignments', 'BG / LC Assignments', 'Which deposit backs which guarantee or LC.', 'Assignments'],
    ['/renewals', 'Renewals', 'Renew deposits.', 'Renewals'],
    ['/closures', 'Closures', 'Close deposits.', 'Closures'],
    ['/releases', 'Assignment Releases', 'Free a deposit from a guarantee or LC.', 'Releases'],
    ['/approvals', 'Pending Approvals', 'FD requests waiting for approval.', 'Approvals'],
    ['/reports', 'Reports', 'Fixed deposit reports.', 'Reports', REPORT],
    ['/import', 'Import & Reconcile', 'Bring deposits in from Excel and match with the bank.', 'Import & Reconciliation'],
    ['/export', 'Export Centre', 'Download deposit data.', 'FD Register'],
    ['/settings', 'Settings', 'Fixed deposit settings.', 'Settings', SETUP],
    ['/settings/approval', 'FD Approval Settings', 'Turn approval on or off, choose what needs it, set its stages and who approves.', 'Settings', SETUP],
    ['/settings/data-control', 'FD Data Control', 'Checks on assignments, entry dates, editing and deleting, numbering and notices.', 'Settings', SETUP],
    ['/settings/documents', 'FD Document Settings', 'Which documents each step asks for.', 'Settings', SETUP],
    ['/settings/field-control', 'FD Field Control', 'Show, require or rename the fields of every fixed deposit form, and choose the columns of its registers.', 'Settings', SETUP],
    ['/settings/lists', 'FD Lists', 'FD types, purposes, sources of funds, holder types and currencies.', 'Settings', SETUP],
    ['/settings/reminders', 'FD Reminders', 'When maturity reminders are sent, and to whom.', 'Settings', SETUP],
  ], { entry: 'any' }),

  guide('Bank Guarantee Management', '/bank-guarantee', 'Bank guarantees: requests, issue, extension, expiry, claims and release.', [
    ['', 'Dashboard', 'Bank limits, live and expiring guarantees, requests, claims, margin, charges and what needs attention.'],
    ['/new', 'New BG Request', 'Ask for a new bank guarantee.', 'BG Requests|BG Requests:Add', CREATE],
    ['/register', 'BG Register', 'Every bank guarantee. Open one to extend or amend it, add its documents, record a claim, cancel and release it, or say where the original is and what the beneficiary acknowledged.', 'BG Register'],
    ['/register/new', 'Add BG to Register', 'Record a guarantee the bank has already issued, without a request.', 'BG Register:Add|BG Requests:Add', CREATE],
    ['/approvals', 'Pending Approvals', 'BG requests, extensions, amendments and cancellations waiting for approval.', 'Pending Approvals|Extension & Amendment:Approve|Cancellation & Release:Approve'],
    ['/issuance', 'BG Issuance', 'Record guarantees issued by the bank.', 'BG Issuance'],
    ['/calendar', 'Expiry Calendar', 'Expiry and claim dates.', 'Expiry Calendar'],
    ['/margins', 'Margin & FD Linkage', 'Margin money and deposits behind guarantees.', 'Margin & FD Linkage'],
    ['/commissions', 'Commission Reconciliation', 'Bank commission charged against expected.', 'Commission Reconciliation'],
    ['/reports', 'Reports', 'Bank guarantee reports.', 'Reports', REPORT],
    ['/import', 'Import & Reconcile', 'Bring guarantees in from Excel.', 'Import & Reconciliation'],
    ['/settings', 'Settings', 'Bank guarantee settings.', 'Settings', SETUP],
    ['/settings/approval', 'BG Approval Settings', 'Turn approval on or off, set its stages and who approves.', 'Settings', SETUP],
    ['/settings/data-control', 'BG Data Control', 'Entry dates, editing and deleting, entry rules, checks, numbering and notices.', 'Settings', SETUP],
    ['/settings/documents', 'BG Document Settings', 'Which documents each step asks for.', 'Settings', SETUP],
    ['/settings/field-control', 'BG Field Control', 'Show, require or rename the fields of every bank guarantee form, and choose the columns of its registers and what its dashboard shows.', 'Settings', SETUP],
    ['/settings/reminders', 'BG Reminders', 'When expiry and claim reminders are sent, and to whom.', 'Settings', SETUP],
    ['/settings/limits', 'Bank Limits', 'BG and LC limits of each bank.', 'Settings', SETUP],
    ['/settings/beneficiaries', 'BG Beneficiaries', 'Who bank guarantees are given to.', 'Settings', SETUP],
  ], { entry: 'any' }),

  guide('Letter of Credit Management', '/letter-of-credit', 'Letters of credit: request, opening, bills, payment, recovery and closure.', [
    ['', 'LC Dashboard', 'LCs open, due and pending.'],
    ['/new', 'New LC Request', 'Ask for a new letter of credit.', 'LC Requests|LC Requests:Add', CREATE],
    ['/register', 'LC Register', 'Every letter of credit.', 'LC Register'],
    ['/approvals', 'Pending Approvals', 'LC requests waiting for approval.', 'Pending Approvals'],
    ['/opening', 'LC Opening', 'Record LCs opened by the bank.', 'LC Opening'],
    ['/hundis', 'Hundis & Bills', 'Bills and hundis under each LC.', 'Hundis & Bills'],
    ['/documents', 'Shipments & Documents', 'Shipment papers.', 'Shipment & Documents'],
    ['/due-calendar', 'Payment Due Calendar', 'When LC payments fall due.', 'Payment Due Calendar'],
    ['/payments', 'Payment Processing', 'Pay LC bills.', 'Payment Processing'],
    ['/amendments', 'LC Amendments', 'Changes to an LC.', 'LC Amendments'],
    ['/vendor-settlement', 'Vendor Settlement', 'Settle with vendors under an LC.', 'Vendor Settlement'],
    ['/client-recovery', 'Client Recovery', 'Recover LC amounts from the client.', 'Client Recovery'],
    ['/margins', 'Margin & FD Linkage', 'Margin money and deposits behind LCs.', 'Margin & FD Linkage'],
    ['/closures', 'LC Closure', 'Close an LC.', 'LC Closure'],
    ['/reports', 'Reports', 'Letter of credit reports.', 'Reports', REPORT],
    ['/import', 'Import & Reconcile', 'Bring LCs in from Excel.', 'Import & Reconciliation'],
    ['/settings', 'Settings', 'Letter of credit settings.', 'Settings', SETUP],
  ], { entry: 'any' }),

  guide('Insurance', '/insurance', 'Personal and project insurance policies, labour and other licences, premiums, renewals and maturity.', [
    ['/dashboard/personal', 'Personal Insurance dashboard', 'Personal policies at a glance.', 'Personal Insurance'],
    ['/personal', 'Personal policies', 'Life, health and other personal policies.', 'Personal Insurance'],
    ['/premium-due', 'Premium Due', 'Personal premiums due.', 'Personal Insurance'],
    ['/maturity-due', 'Maturity Due', 'Personal policies about to mature.', 'Personal Insurance'],
    ['/personal/history', 'Personal policy history', 'Past premiums and changes.', 'Personal Insurance'],
    ['/dashboard/project', 'Project Insurance dashboard', 'Project and asset policies at a glance.', 'Project Insurance'],
    ['/project', 'Insured Assets', 'Projects and properties with their policies.', 'Project Insurance'],
    ['/project/premium-due', 'Renewals Due', 'Project policies due for renewal.', 'Project Insurance'],
    ['/project/all-policies', 'All project policies', 'Every project and asset policy.', 'Project Insurance'],
    ['/project/history', 'Project policy history', 'Past project policies.', 'Project Insurance'],
    ['/dashboard/licences', 'Licence dashboard', 'Labour licences and other licences at a glance.', 'Licences'],
    ['/licences', 'Licences', 'Labour licence, BOCW, factory licence, fire NOC and other registrations by project.', 'Licences'],
    ['/licences/new', 'Add licence', 'Record a labour licence or other licence.', 'Licences:Add'],
    ['/licences/renewals-due', 'Licence Renewals Due', 'Licences to renew, applied for or expired.', 'Licences'],
    ['/licences/history', 'Licence history', 'Applications and renewals of licences.', 'Licences'],
    ['/my-tasks', 'My Tasks', 'Insurance work assigned to you.', 'My Tasks'],
    ['/reports', 'Reports', 'Insurance reports.', 'Reports:View Reports', REPORT],
    ['/reports/premium-forecast', 'Premium forecast', 'Premiums to be paid in the coming months.', 'Reports:View Reports', REPORT],
    ['/settings', 'Settings', 'Policy holders, insurance companies, categories and assets.', 'Settings', SETUP],
    ['/settings/licence-types', 'Licence types', 'The kinds of licence kept, how long each runs and when to apply.', 'Settings.Licence Types', SETUP],
    ['/settings/reminders', 'Insurance reminders', 'Who is reminded of premiums, renewals and licences.', 'Settings', SETUP],
  ]),

  guide('Tour, Travel & Expense', '/tour-travel', 'Tour requests, travel advances, expense claims and settlement.', [
    ['', 'Dashboard', 'Tours and claims at a glance.'],
    ['/my-travel', 'My Travel', 'Your own tours, advances and claims. Start a request or a claim here.'],
    ['/requests', 'Tour Requests', 'Everyone\'s tour requests.', 'Tour Requests'],
    ['/approvals', 'Approvals', 'Tours and claims waiting for approval.', 'Approvals'],
    ['/advances', 'Travel Advances', 'Money given before a tour.', 'Advances'],
    ['/claims', 'Expense Claims', 'Travel expense claims.', 'Claims'],
    ['/payments', 'Reimbursements', 'Claims to be paid.', 'Payments'],
    ['/recoveries', 'Recoveries', 'Unspent advance to be returned.', 'Recoveries'],
    ['/settings', 'Settings', 'Travel policy and workflow.', 'Settings', SETUP],
  ]),

  guide('Driver Management', '/driver-management', 'Official trips recorded by GPS: own vehicle claimed per km, or a company vehicle, with fuel and payments.', [
    ['', 'Overview', 'Your trips and claims at a glance.'],
    ['/fleet', 'Fleet Trip', 'Start and stop a trip in a company vehicle.'],
    ['/my-trips', 'My Trips', 'Trips you recorded, and starting a trip in your own vehicle.'],
    ['/my-claims', 'My Claims', 'Your per-km claims and their payment.'],
    ['/all-trips', 'All Trips', 'Everyone\'s trips.', 'Trip Claims:View All'],
    ['/claims', 'All Claims', 'Everyone\'s trip claims.', 'Trip Claims:View All'],
    ['/vehicle-details', 'My Vehicle', 'The vehicle assigned to you and its papers.', 'Assigned Vehicle Details'],
    ['/fuel', 'Fuel Entries', 'Enter fuel filled in your vehicle.', 'Driver Fuel'],
  ], { name: 'Fleet & Travel', entry: 'everyone' }),

  guide('Vehicle Management', '/vehicle-management', 'Company vehicles: papers, renewals, fuel, maintenance, drivers and fleet trips.', [
    ['', 'Overview', 'The fleet at a glance.'],
    ['/renewals', 'Renewals Hub', 'Insurance, PUC, fitness, tax and permits due for renewal.'],
    ['/renewals/history', 'Renewal History', 'Past renewals.'],
    ['/vehicle-health', 'Vehicle Health', 'Condition and compliance of each vehicle.', 'Vehicle Master'],
    ['/vehicle-master', 'Vehicle Master', 'Every vehicle and its details.', 'Vehicle Master'],
    ['/fleet', 'Fleet Control', 'Company vehicle trips running now.', 'Fleet Trips'],
    ['/fleet/trips', 'Fleet Trips', 'Every company vehicle trip.', 'Fleet Trips|Trip Management'],
    ['/fleet/exceptions', 'Exceptions', 'Trips with missing or odd readings.', 'Fleet Trips'],
    ['/fleet/reports', 'Payment Reports', 'Fleet running and fuel, for payment and billing to projects.', 'Fleet Reports', REPORT],
    ['/insurance', 'Vehicle Insurance', 'Vehicle insurance policies.', 'Insurance Management'],
    ['/insurance/workflow', 'Insurance Workflow', 'Vehicle insurance renewals in progress.', 'Insurance Management'],
    ['/puc', 'PUC', 'Pollution certificates.', 'PUC Management'],
    ['/fitness', 'Fitness', 'Fitness certificates.', 'Fitness Certificate Management'],
    ['/road-tax', 'Road Tax', 'Road tax paid and due.', 'Road Tax Management'],
    ['/permit', 'Permit', 'Vehicle permits.', 'Permit Management'],
    ['/maintenance', 'Maintenance', 'Repairs and servicing.', 'Maintenance Management'],
    ['/fuel', 'Fuel', 'Fuel filled, by vehicle.', 'Fuel Management'],
    ['/driver', 'Driver Master', 'Drivers, licences and assigned vehicles.', 'Driver Management'],
    ['/documents', 'Documents', 'Vehicle papers.', 'Document Management'],
    ['/reports', 'Reports', 'All vehicle reports.', 'Reports', REPORT],
    ['/reports/expiry-alerts', 'Expiry alerts', 'Vehicle papers about to expire.', 'Reports', REPORT],
    ['/reports/fuel-per-vehicle', 'Fuel per vehicle', 'Fuel cost and mileage of each vehicle.', 'Reports', REPORT],
    ['/reports/maintenance-cost', 'Maintenance cost', 'Repair cost by vehicle.', 'Reports', REPORT],
    ['/reports/monthly-trends', 'Monthly trends', 'Vehicle cost month by month.', 'Reports', REPORT],
    ['/reports/project-fuel-cost', 'Project fuel cost', 'Fuel cost by project.', 'Reports', REPORT],
    ['/reports/project-vehicles', 'Project vehicles', 'Which vehicles are at which project.', 'Reports', REPORT],
    ['/reports/vehicle-age', 'Vehicle age', 'How old each vehicle is.', 'Reports', REPORT],
    ['/settings', 'Settings', 'Vehicle and fleet settings.', 'Settings|Fleet Settings', SETUP],
  ]),

  guide('HR & Recruitment', '/hr', 'Recruitment from manpower requirement to joining.', [
    ['', 'HR Dashboard', 'Open positions, interviews and joinings.', 'Dashboard'],
    ['/tasks', 'My HR Tasks', 'HR work waiting for you.', 'Dashboard'],
    ['/manpower/planning', 'Manpower Planning', 'Planned headcount.', 'Manpower Planning'],
    ['/manpower/project', 'Project Manpower', 'People needed and present by project.', 'Project Manpower'],
    ['/requirements', 'Requirement Register', 'Manpower requirements and their status.', 'Requirements'],
    ['/requirements/new', 'New manpower requirement', 'Ask for a new person.', 'Requirements:Add', CREATE],
    ['/approvals', 'Approval Inbox', 'HR approvals waiting.', 'Approvals'],
    ['/candidates', 'Candidate Database', 'Every candidate and their resume.', 'Candidates'],
    ['/pipeline', 'Recruitment Pipeline', 'Candidates by stage.', 'Pipeline'],
    ['/interviews', 'Interviews', 'Interviews scheduled and done.', 'Interviews'],
    ['/interviews/my', 'My Interviews', 'Interviews you have to take, and your feedback.', 'My Interviews'],
    ['/selection', 'Selection', 'Candidates being finalised.', 'Selection'],
    ['/offers', 'Offers', 'Offer letters and replies.', 'Offers'],
    ['/pre-joining', 'Pre-Joining', 'Documents and checks before joining.', 'Pre-Joining'],
    ['/joining', 'Joining', 'People joining, and joining formalities.', 'Joining'],
    ['/talent-pool', 'Talent Pool', 'Good candidates kept for later.', 'Talent Pool'],
    ['/referrals', 'Employee Referrals', 'Candidates referred by employees.', 'Referrals'],
    ['/agencies', 'Recruitment Agencies', 'Agencies and their terms.', 'Agencies'],
    ['/compliance', 'Labour Compliance', 'Monthly statutory registers for each purchase order: muster roll, Form D, PF and ESI challans, BAMS submission.', 'Labour Compliance'],
    ['/compliance/orders', 'Compliance purchase orders', 'Purchase orders, who is deployed on them, minimum wages and the documents each one needs.', 'Labour Compliance:Manage Setup', SETUP],
    ['/reports', 'Reports', 'All HR reports.', 'Reports', REPORT],
    ['/reports/open-positions', 'Open Position Report', 'Positions still to be filled.', 'Reports', REPORT],
    ['/reports/requirement-ageing', 'Requirement Ageing', 'How long positions have been open.', 'Reports', REPORT],
    ['/reports/planned-vs-actual', 'Planned vs Actual Headcount', 'Headcount against plan.', 'Reports', REPORT],
    ['/reports/project-vacancy', 'Project Vacancy', 'Vacancies by project.', 'Reports', REPORT],
    ['/reports/department-vacancy', 'Department Vacancy', 'Vacancies by department.', 'Reports', REPORT],
    ['/reports/recruitment-funnel', 'Recruitment Funnel', 'How many candidates pass each stage.', 'Reports', REPORT],
    ['/reports/source-effectiveness', 'Source Effectiveness', 'Which source brings the people hired.', 'Reports', REPORT],
    ['/reports/offer-acceptance', 'Offer Acceptance', 'Offers accepted and declined.', 'Reports', REPORT],
    ['/reports/joining-forecast', 'Joining Forecast', 'Who is expected to join and when.', 'Reports', REPORT],
    ['/reports/hiring-cost', 'Hiring Cost', 'Cost of recruitment.', 'Reports', REPORT],
    ['/settings', 'Settings', 'Approvals, letters, form fields, AI and careers page.', 'Settings', SETUP],
  ]),

  guide('Employee', '/employee', 'Employee records synced from greytHR.', [
    ['', 'Dashboard', 'Headcount at a glance.'],
    ['/manage', 'Manage Employees', 'Employee list and each person\'s record.'],
    ['/current', 'Current employees', 'People working now.'],
    ['/attendance', 'Attendance', 'Attendance by day.'],
    ['/swipes', 'Swipes', 'In and out punches.'],
    ['/leave', 'Leave', 'Leave taken and balance.'],
    ['/salary', 'Salary', 'Salary details.'],
    ['/reporting', 'Reporting', 'Who reports to whom.'],
    ['/position-details', 'Position Details', 'Designation, department and location of each person.'],
    ['/category', 'Categories', 'Employee categories.'],
    ['/reports', 'Reports', 'Employee reports.', '', REPORT],
    ['/sync', 'greytHR sync', 'Bring employee data in from greytHR.', '=Settings.Employee Management:Sync from GreytHR', SETUP],
  ], { entry: [`${EMPLOYEE_VIEW}:View`] }),

  guide('Office Hub', '/office-hub', 'Meetings, minutes, decisions and tasks.', [
    ['', 'Dashboard', 'Your meetings and tasks today.', 'Dashboard'],
    ['/calendar', 'Calendar', 'Meetings on a calendar.', 'Calendar'],
    ['/meetings', 'Meetings', 'Schedule a meeting, invite people and write minutes.', 'Meetings:*'],
    ['/tasks', 'Tasks', 'Tasks given to you or by you.', 'Tasks:*'],
    ['/decisions', 'Decision Register', 'Decisions taken in meetings.', 'Decisions'],
    ['/action-items', 'Action Items', 'What was agreed in meetings, and who has to do it.', 'Action Items'],
    ['/teams', 'Teams', 'Teams and their members.', 'Teams'],
    ['/employees', 'Employees', 'Employee directory for meetings.', 'Employees'],
    ['/reports', 'Reports', 'Meeting and task reports.', 'Reports', REPORT],
    ['/workload', 'Workload', 'How much work each person has.', 'Workload', REPORT],
    ['/overview', 'Management Overview', 'Meetings and tasks across the company.', 'Management Overview', REPORT],
    ['/search', 'Search', 'Find a meeting, task or decision.'],
    ['/templates', 'Templates', 'Ready-made agendas and meetings.', 'Templates'],
    ['/settings', 'Settings', 'Office Hub settings.', 'Settings', SETUP],
    ['/help', 'Guide', 'How to use Office Hub.'],
  ]),

  guide('Mail Hub', '/mail', 'Your mailboxes and shared team inboxes.', [
    ['/inbox', 'Inbox', 'Mail received.'],
    ['/sent', 'Sent', 'Mail you sent.'],
    ['/drafts', 'Drafts', 'Mail not sent yet.'],
    ['/scheduled', 'Scheduled', 'Mail to be sent later.'],
    ['/search', 'Search', 'Find a mail.'],
    ['/tasks', 'Tasks & follow-ups', 'Mail you have to act on.'],
    ['/shared', 'Shared mailboxes', 'Team inboxes.', 'Shared Mail:Read|Settings:Administer'],
    ['/templates', 'Templates', 'Ready-made replies.', 'Templates|Compose:Send'],
    ['/reports', 'Reports', 'Mail volume and response time.', 'Reports', REPORT],
    ['/settings/accounts', 'Accounts', 'Connect your mailbox.', '', SETUP],
    ['/settings/signatures', 'Signatures', 'Your mail signature.', '', SETUP],
    ['/settings/rules', 'Rules & notifications', 'Sort mail automatically.', '', SETUP],
  ]),

  guide('Project Dashboard', '/project-dashboard', 'One project on one page, read from every module.', [
    ['', 'Project Dashboard', 'What a project has billed, received and spent, and its ROI; how far Supply, Civil and Erection have come; its bank guarantees, insurance, licences, vehicles, employees and orders. Pick the project on the page, and use Export for an Excel file or a PDF.'],
    ['/roi', 'ROI', 'Return on investment of a project, by day, week or month, after the interest on its Cash Credit (CC) money: against the target, what moves it, and what it comes to once all is settled. Choose All projects to compare every project.', 'ROI', REPORT],
    ['/settings', 'Settings', 'How ROI is worked out, for every project or one: the interest rate, by the day, week or month, ROI on all spending or on cash flow, the target ROI, which CC accounts, payments and receipts count, and the fields the ROI page shows. A preview shows what a change does to a project before it is saved.', 'Settings:View|Settings:Edit', SETUP],
  ]),

  guide('Project Management', '/project-management', 'Projects from engineering and supply through civil and erection to billing. Pick a project first.', [
    ['', 'Project dashboard', 'A project\'s value, progress and what needs attention. Pick the project here.'],
    ['/boq', 'BOQ', 'Bill of quantities: costing, breakdown, import and variation orders.', 'BOQ|Variation Orders', PROJECT],
    ['/boq/costing', 'BOQ costing', 'Rates and amounts of BOQ items.', 'BOQ', PROJECT],
    ['/boq/import', 'Import BOQ', 'Bring a BOQ in from Excel.', 'BOQ:Import', PROJECT_CREATE],
    ['/boq/variation-orders', 'Variation orders', 'Changes to BOQ quantity or rate.', 'Variation Orders', PROJECT],
    ['/mdl', 'MDL (engineering)', 'Drawings to be submitted for the project and their approval.', 'MDL', PROJECT],
    ['/drawing', 'Drawings', 'Approved drawings to collect and use.', 'Drawing', PROJECT],
    ['/documents', 'Documents', 'Project papers.', 'Documents', PROJECT],
    ['/supply', 'Supply', 'Material from indent to receipt at site.', 'Supply', PROJECT],
    ['/supply/reports', 'Supply reports', 'Ordered, inspected, dispatched and received material.', 'Purchase Orders', PROJECT_REPORT],
    ['/requirement-planner', 'Requirement planner', 'What material is needed when, and raising indents.', 'Requirement Planner', PROJECT],
    ['/indent', 'Indents', 'Requests to buy material.', 'Indent:*', PROJECT],
    ['/indent/new', 'New indent', 'Raise an indent.', 'Indent:Add', PROJECT_CREATE],
    ['/rfq', 'RFQ', 'Quotations asked from vendors, compared and awarded.', 'RFQ:*', PROJECT],
    ['/purchase-orders', 'Purchase orders', 'POs given to vendors.', 'Purchase Orders:*', PROJECT],
    ['/purchase-orders/new', 'New PO', 'Raise a purchase order.', 'Purchase Orders:Add', PROJECT_CREATE],
    ['/manufacturing-clearance', 'Manufacturing clearance', 'Permission to vendors to start making material.', 'Manufacturing Clearance:*', PROJECT],
    ['/inspections', 'Inspections', 'Inspection calls and results.', 'Inspections:*', PROJECT],
    ['/mdcc', 'MDCC', 'Material dispatch clearance certificates.', 'MDCC:*', PROJECT],
    ['/dispatch-instructions', 'Dispatch instructions', 'Instructions to vendors to send material.', 'Dispatch Instructions:*', PROJECT],
    ['/grn', 'GRN', 'Goods received at site.', 'GRN:*', PROJECT],
    ['/mvac', 'MVAC', 'Material verified and accepted by the client.', 'MVAC:*', PROJECT],
    ['/jmc', 'JMC', 'Joint measurement certificates for work done.', 'JMC:*', PROJECT],
    ['/jmc/reports', 'JMC reports', 'Measured quantity against BOQ.', 'JMC:View Reports', PROJECT_REPORT],
    ['/survey', 'Survey', 'Survey quantities.', 'Survey:*', PROJECT],
    ['/survey/reports', 'Survey reports', 'Surveyed quantity against BOQ.', 'Survey:View Reports', PROJECT_REPORT],
    ['/civil', 'Civil', 'Civil work of the project.', 'Civil', PROJECT],
    ['/erection', 'Erection', 'Erection work of the project.', 'Erection', PROJECT],
    ['/erection/tower-progress', 'Tower Progress', 'Foundation, erection and stringing of each tower, with photos and map.', 'Tower Progress', PROJECT],
    ['/erection/tower-progress/reports', 'Tower Progress reports', 'Tower status, daily, weekly and monthly progress, pending and delayed towers.', 'Tower Progress', PROJECT_REPORT],
    ['/dpr', 'Daily Progress (DPR)', 'Daily progress of work against plan.', 'DPR', PROJECT],
    ['/dpr/reports', 'DPR reports', 'Daily, weekly and monthly progress reports.', 'DPR', PROJECT_REPORT],
    ['/dpr/site', 'Site progress', 'Progress entered at site.', 'Site Progress', PROJECT],
    ['/dpr/site/reports', 'Site progress reports', 'Progress reported by sites.', 'Site Progress', PROJECT_REPORT],
    ['/controls', 'Project Controls', 'Risks, issues, non-conformances, safety and milestones.', 'Project Controls', PROJECT],
    ['/controls/baseline', 'Baseline', 'The approved project plan.', 'Baselines', PROJECT],
    ['/controls/earned-value', 'Earned value', 'Cost and schedule performance.', 'EVM', PROJECT_REPORT],
    ['/reports', 'Reports', 'Project reports.', 'Reports', PROJECT_REPORT],
    ['/settings', 'Settings', 'Projects, clients, checks, field control and access.', 'Settings|Project Mappings|Clients|Access', SETUP],
  ]),

  guide('Master Drawing List', '/master-drawing-list', 'Drawings submitted to the client: revisions, comments and approval.', [
    ['', 'Reports', 'Drawing status in figures.', 'Drawings', REPORT],
    ['/pending', 'Pending Tasks', 'Drawings waiting, and with whom.', 'Drawings'],
    ['/register', 'Register', 'Every drawing and its revisions.', 'Drawings'],
    ['/calendar', 'Workplan Calendar', 'Submission dates.', 'Drawings'],
    ['/gantt', 'Gantt Chart', 'Drawing plan as a chart.', 'Drawings', REPORT],
    ['/import', 'Excel Import', 'Bring drawings in from Excel.', 'Import'],
    ['/settings', 'Settings', 'Drawing list settings.', 'Settings', SETUP],
  ]),

  guide('Store & Stock Management', '/store-stock-management', 'Stock at stores and project sites: receipts, issues, transfers and counts.', [
    ['', 'Stores and projects', 'Open the inventory, or a project\'s store.'],
    ['/inventory', 'Inventory dashboard', 'Stock at a glance.', 'Inventory:View Inventory'],
    ['/inventory/item-wise', 'Item-wise Inventory', 'Stock of each item at each place.', 'Inventory:View Inventory'],
    ['/inventory/movements', 'Receipts & Issues', 'Material received and issued.', 'Inventory:View Inventory'],
    ['/inventory/transfers', 'Transfers', 'Material sent from one place to another.', 'Inventory:View Inventory'],
    ['/inventory/counts', 'Stock Count', 'Physical stock counting.', 'Inventory:View Inventory'],
    ['/inventory/ledger', 'Ledger & Reports', 'Every stock movement of an item, and stock reports.', 'Inventory:View Inventory', REPORT],
    ['/inventory/assemblies', 'Build / Unbuild', 'Make a pack from parts, or break it up.', 'Inventory:View Inventory'],
    ['/inventory/items', 'Item Master', 'The list of items.', 'Inventory:View Inventory'],
    ['/inventory/locations', 'Locations', 'Stores and yards.', 'Inventory:View Inventory'],
    ['#project-stock', 'Project store', 'One project\'s stock, transactions, conversions and BOM.', 'Projects:View Dashboard|Projects:View Inventory|Projects:View Transactions', PROJECT],
    ['#project-reports', 'Project stock reports', 'Stock and ageing reports of a project.', 'Projects:View Reports', PROJECT_REPORT],
    ['/settings', 'Settings', 'Units, sites, GRN entry and serial numbers.', 'Settings', SETUP],
  ]),

  guide('Vendor Management', '/vendor-management', 'Vendors the company buys from.', [
    ['/vendors', 'Vendors', 'Vendor list, details and bank accounts.', 'Vendors'],
  ]),

  guide('Hotel Management', '/hotel-management', 'Hotel properties, rooms, assets, repairs, maintenance and stock.', [
    ['/dashboard', 'Dashboard', 'Hotels at a glance.'],
    ['/approvals', 'Approvals', 'Hotel requests waiting for approval.'],
    ['/properties', 'Properties', 'Hotels.', 'Properties'],
    ['/rooms', 'Rooms', 'Rooms and what is in them.', 'Properties'],
    ['/assets', 'Asset register', 'Every hotel asset.', 'Assets'],
    ['/transfers', 'Transfers', 'Assets moved between places.', 'Asset Transfers'],
    ['/verification', 'Verification', 'Check assets are where they should be.', 'Verification'],
    ['/disposal', 'Disposal', 'Assets sold or scrapped.', 'Disposal'],
    ['/repairs', 'Repairs', 'Repair requests.', 'Repairs'],
    ['/maintenance', 'Preventive maintenance', 'Planned maintenance.', 'Maintenance'],
    ['/warranties', 'Warranties', 'Warranty dates.', 'Warranty & AMC'],
    ['/amc', 'AMC contracts', 'Annual maintenance contracts.', 'Warranty & AMC'],
    ['/vendors', 'Service vendors', 'Repair and AMC vendors.', 'Service Vendors'],
    ['/inventory', 'Inventory', 'Hotel stock.', 'Inventory'],
    ['/reports', 'Reports', 'Hotel reports.', 'Reports', REPORT],
    ['/settings', 'Settings', 'Hotel settings.', 'Settings', SETUP],
  ]),

  guide('Windows Agent', '/windows-agent', 'Computer activity, attendance and company devices.', [
    ['', 'Dashboard', 'Computers and people active now.', 'Dashboard'],
    ['/live', 'Live users', 'Who is working right now.', 'Live Users'],
    ['/users', 'Employee activity', 'Each person\'s day on the computer.', 'Sessions'],
    ['/devices', 'Devices', 'Company computers.', 'Devices'],
    ['/sessions', 'Sessions', 'Sign-ins and sign-outs.', 'Sessions'],
    ['/attendance', 'Attendance', 'Attendance from computer use.', 'Attendance', REPORT],
    ['/applications', 'Applications', 'Programs used.', 'Applications', REPORT],
    ['/reports', 'Reports', 'Activity reports by department, program and attendance.', 'Reports', REPORT],
    ['/reports/employees', 'Employees report', 'Each employee\'s hours over a period.', 'Reports', REPORT],
    ['/reports/work-calls', 'Work calls report', 'Calls dialled from the work directory, per employee.', 'Reports', REPORT],
    ['/notifications', 'Desktop notifications', 'Alerts sent to company computers and who saw them.', 'Notifications'],
    ['/access', 'Computer access', 'Which computers each person may sign in on.', 'Devices'],
    ['/work-directory', 'Work directory', 'Clients, site managers and vendors people ring from the Work calls page.', 'Devices:Edit', SETUP],
    ['/policies', 'Policies', 'What computers may do.', 'Policies', SETUP],
    ['/audit', 'Audit log', 'Changes to agent settings.', 'Audit Logs'],
  ]),

  guide('Application Update Status', '/application-update-status', 'Who added, changed or deleted what, in every module.', [
    ['', 'Dashboard', 'Activity across the app.', 'Dashboard'],
    ['/modules', 'Modules', 'Activity by module.', 'Modules'],
    ['/users', 'Users', 'Activity by person.', 'Users'],
    ['/history', 'History', 'Every change, newest first.', 'History'],
    ['/search', 'Find Data', 'Find a record or value and who changed it.', 'Data Search'],
    ['/deleted-records', 'Deleted Records', 'What was deleted and by whom.', 'Deleted Records'],
    ['/failed', 'Failed Activities', 'Actions that failed.', 'Failed Activities'],
    ['/coverage', 'Audit Coverage', 'Which pages record activity.', 'Coverage'],
    ['/settings', 'Settings', 'Activity trail settings.', 'Settings', SETUP],
  ]),

  guide('Server Monitoring', '/server-monitoring', 'Health of the servers behind the app.', [
    ['', 'Dashboard', 'Server health at a glance.', 'Dashboard'],
    ['/infrastructure', 'Infrastructure', 'Server load and instances.', 'Infrastructure'],
    ['/peak-load', 'Load & Peak Times', 'Busiest hours.', 'Load & Peak Times'],
    ['/performance', 'Pages & APIs', 'Slow pages and requests.', 'Pages & APIs'],
    ['/page-speed', 'Page Speed', 'How fast pages open for users.', 'Page Speed'],
    ['/database', 'Database Usage', 'Database reads and writes.', 'Database Usage'],
    ['/uptime', 'Uptime & SLA', 'Whether the app was up.', 'Uptime & SLA'],
    ['/errors', 'Errors', 'Errors users met.', 'Errors'],
    ['/logs', 'Logs', 'Server logs.', 'Logs'],
    ['/alerts', 'Alerts', 'Warnings raised.', 'Alerts'],
    ['/incidents', 'Incidents', 'Problems and how they were solved.', 'Incidents'],
    ['/jobs', 'Scheduled Jobs', 'Jobs that run by themselves.', 'Scheduled Jobs'],
    ['/deployments', 'Deployments', 'New versions put live.', 'Deployments'],
    ['/billing', 'Cloud Billing', 'What the servers cost.', 'Cloud Billing', REPORT],
    ['/reports', 'Reports', 'Monitoring reports.', 'Reports', REPORT],
    ['/settings', 'Settings', 'Monitoring settings.', 'Settings', SETUP],
  ]),

  guide('Settings', '/settings', 'Company set-up, people\'s access and your own profile and appearance.', [
    ['', 'Overview', 'What is set up and what needs attention.'],
    ['/profile', 'Profile', 'Your photo, name and signature.', '', SETUP],
    ['/appearance', 'Appearance', 'Your theme, text size and home page design.', '', SETUP],
    ['/session-management', 'Sessions', 'Where you are signed in.', '', SETUP],
    ['/login-expiry', 'Login Expiry', 'How long you stay signed in.', 'Login Expiry', SETUP],
    ['/company-profile', 'Company Profile', 'Company name, address, logo and letterhead.', 'Company Profile|Company Profile:Edit', SETUP],
    ['/department', 'Departments', 'Departments and their heads.', 'Manage Department', SETUP],
    ['/project', 'Projects', 'Projects and sites.', 'Manage Project', SETUP],
    ['/access-management', 'Access', 'Users, roles and permissions: who can open what.', 'Access Management|User Management|Role Management', SETUP],
    ['/location-tracking', 'Location', 'Location capture of users.', 'Location Tracking', SETUP],
    ['/audit-logs', 'Audit Logs', 'What people did in the app.', 'Audit Logs|User Management|Role Management'],
    ['/working-hours', 'Working Hours', 'Office hours and holidays.', 'Working Hrs', SETUP],
    ['/email-authorization', 'Email Authorization', 'The account the app sends mail from.', 'Email Authorization', SETUP],
    ['/app-assistant', 'App Assistant', 'Choose who can use the assistant, switch AI answers on or off, set the daily limit and add company notes.', 'App Assistant|App Assistant:Edit', SETUP],
  ], { entry: 'everyone' }),
];
