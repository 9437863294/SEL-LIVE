import {
  ArrowLeftRight, BarChart3, BookA, HelpCircle, LayoutDashboard, ListChecks, Route, Send, Settings, Tags, Users, type LucideIcon,
} from 'lucide-react';
import type { RecurringPaymentSettings, RecurringWorkflowStep } from '@/lib/recurring-payments';
import { RP_REPORT_GROUPS, RP_REPORTS, rpReportHref } from './report-catalogue';

/**
 * What the handbook says. Steps, limits, reminder days and run times are read from the settings and
 * the reports from their catalogue, so those parts cannot fall behind; the rest is written against
 * the code and has to be changed with it.
 */

export interface HandbookEntry {
  title: string;
  text: string;
  /** Who does it, or what right it needs. */
  who?: string;
  /** Drawn as the status itself instead of plain text. */
  status?: boolean;
  href?: string;
  /** The resource whose View right, or `action`, opens `href`. */
  resource?: string;
  action?: string;
}

export interface HandbookSection {
  id: string;
  title: string;
  icon: LucideIcon;
  /** Steps are numbered; the rest is a list of names and what they mean. */
  numbered?: boolean;
  groups: Array<{ name?: string; entries: HandbookEntry[] }>;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const inWords = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);
const count = (value: number, noun: string) => `${value} ${noun}${value === 1 ? '' : 's'}`;

function runText({ automation }: RecurringPaymentSettings): string {
  if (!automation.enabled) return 'The automatic run is switched off at present, so nothing is raised or reminded until somebody presses Run now';
  const days = automation.runDays.length === 7 ? 'every day' : automation.runDays.length ? `on ${inWords(automation.runDays.map((day) => WEEKDAYS[day]))}` : 'on no day';
  return `The automatic run starts at ${automation.runTime} ${days}`;
}

function reminderText({ notifications }: RecurringPaymentSettings): string {
  if (!notifications.inApp && !notifications.push) return 'Automatic reminders are switched off at present.';
  const before = [...notifications.daysBefore].sort((a, b) => b - a);
  const ahead = before.filter((day) => day > 0);
  const parts = [
    ahead.length ? `${inWords(ahead.map(String))} ${ahead.length === 1 && ahead[0] === 1 ? 'day' : 'days'} before the due date` : '',
    before.includes(0) ? 'on the due date' : '',
    notifications.dailyOverdueEscalation
      ? 'every day after it until the payment is settled'
      : notifications.daysAfter.length
        ? `${inWords([...notifications.daysAfter].sort((a, b) => a - b).map(String))} ${notifications.daysAfter.length === 1 && notifications.daysAfter[0] === 1 ? 'day' : 'days'} after it`
        : '',
  ].filter(Boolean);
  return parts.length ? `At present the owner is reminded ${inWords(parts)}. A reminder arrives in the app and as a push on devices that allow it.` : 'No reminder days are set at present.';
}

const HOLDER: Record<RecurringWorkflowStep['assignmentType'], string> = {
  'Payment-owner': 'The payment’s owner',
  'User-based': 'The people set on the step',
  'Amount-based': 'Whoever is set for the amount',
};

export function handbookSections(settings: RecurringPaymentSettings, steps: readonly RecurringWorkflowStep[]): HandbookSection[] {
  const { controls } = settings;
  const moveBy = Number(controls.billingPeriodAdjustmentDays || 0);
  const limit = Number(controls.varianceWarningPercent || 0);
  const { autoSend } = settings.expense;
  return [
    {
      id: 'journey',
      title: 'From bill to paid, in five steps',
      icon: Route,
      numbered: true,
      groups: [
        {
          entries: [
            { title: 'The bill is collected, checked and approved', who: 'Here', text: 'Each payment goes through the steps set for this module. They are listed further down, with who does each and how long they have.' },
            {
              title: 'It is sent to Expenses',
              who: autoSend ? 'Automatic' : 'Somebody who may send',
              text: `The approved bill becomes an expense request, with its vendor, bill number, GST, department, project and head of account. ${autoSend ? 'This happens as soon as the last step is done.' : 'Sending is set to wait for somebody at present: open Expense Requests and send it from there.'} The request’s number then shows on the payment.`,
            },
            { title: 'Daily Requisition receives and checks it', who: 'Finance', text: 'Finance receives the request, checks its GST and TDS, and sends it for payment.' },
            { title: 'Bank Balance pays it', who: 'Whoever makes the payment', text: 'A voucher is made for the whole amount, or for a part of it.' },
            { title: 'The payment here turns Paid by itself', who: 'Automatic', text: 'It takes over the voucher number, the UTR or cheque number, the bank, the TDS and the date. Nobody records, edits or closes a payment here.' },
          ],
        },
      ],
    },
    {
      id: 'words',
      title: 'The words used here',
      icon: BookA,
      groups: [
        {
          entries: [
            { title: 'Recurring master', text: 'The set-up for one bill that repeats: the vendor, category and amount, how often it comes, when it is due, and who works on it.' },
            { title: 'Payment', text: 'One cycle of a master, such as November’s rent. This is what gets a bill and an approval, and is then paid through Expenses. A one-off bill can also be added by hand, with no master.' },
            { title: 'Expense request', text: 'What an approved bill becomes in the Expenses module, under a number of its department’s own. One bill has one request, even if it is cancelled and sent again.' },
            { title: 'Voucher', text: 'The payment made in Bank Balance: a transfer, cheque or other mode. A bill paid in parts has several.' },
            { title: 'Raised, and not raised yet', text: 'A master raises each payment a set number of days before its bill is expected. Cycles further ahead do not exist as payments yet; the dashboard and the forecast count them separately as “not raised yet”.' },
            { title: 'Owner and backup owner', text: 'The owner collects the bill and gets the reminders. The backup owner takes both when a payment has no owner.' },
            { title: 'Grace period', text: 'Days allowed after the due date, set on the master. A payment is overdue only when they have run out. Payments added by hand have none.' },
            { title: 'Expected amount and bill', text: 'A payment stands at the expected amount until its bill is submitted, and at the bill amount from then on.' },
            {
              title: 'Variance',
              text: `${limit > 0 ? `A bill is marked when it is ${limit}% or more above or below the previous bill, the average of the last three or six, or the expected amount.` : 'Marking bills that differ from earlier ones is switched off at present.'} A bill above the maximum set on the master is always marked. A marked bill can go on, but verifying or approving it needs a comment.`,
            },
          ],
        },
      ],
    },
    {
      id: 'path',
      title: 'The steps a bill goes through here',
      icon: ArrowLeftRight,
      numbered: true,
      groups: [
        {
          entries: [
            { title: 'Raised from its master', who: 'Automatic', text: `When a cycle’s time comes, its payment is created and goes straight to the first step. ${runText(settings)}. It can also be raised by hand from the master.` },
            ...steps.map((step) => ({
              title: step.name,
              who: step.name.toLowerCase().includes('approval') ? 'The approvers its approval rule names' : HOLDER[step.assignmentType],
              text: `${step.description ? `${step.description.trim().replace(/([^.])$/, '$1.')} ` : ''}Time allowed: ${count(Number(step.tat) || 0, 'working hour')}.${step.uploadRequired ? ' A document is needed.' : ''} Choices: ${inWords(step.actions)}.`,
            })),
            { title: 'Off to Expenses', who: autoSend ? 'Automatic' : 'Somebody who may send', text: 'The last step done, the bill has nothing left to do here. What happens to it next is under After approval.' },
          ],
        },
      ],
    },
    {
      id: 'expenses',
      title: 'After approval',
      icon: Send,
      groups: [
        {
          name: 'Where it is, and what to do',
          entries: [
            { title: 'To send', text: `Approved, with no request in Expenses yet. ${autoSend ? 'It goes by itself, within 15 minutes at most. If it stays, Expense Requests says what is missing: fill that in and send it.' : 'Open Expense Requests and send it.'}` },
            { title: 'With Expenses', text: 'The request is raised and Daily Requisition has not received it yet. Nothing to do here. If it stays there for days, ask finance, giving them the request number.' },
            { title: 'In Daily Requisition', text: 'Finance has received it and is checking it. The payment shows the stage it is at there, such as At finance. If they ask for something, answer them; the payment itself cannot be changed from here meanwhile.' },
            { title: 'Awaiting payment', text: 'Checked and passed for payment, waiting for its voucher in Bank Balance. Nothing to do here.' },
            { title: 'Part paid', text: 'A voucher paid some of it. The rest stays due, and the payment turns Paid when the last voucher is made.' },
            { title: 'Paid', text: 'Paid in full, with the voucher and date on the payment. If a cheque bounces or a voucher is cancelled in Bank Balance, the amount falls due again here by itself.' },
            { title: 'Cancelled', text: 'Daily Requisition cancelled or rejected the request, so nothing will be paid until somebody acts. Ask finance why. Then correct the bill or the request and send it again, under Cancelled in Expense Requests; or cancel the payment, if it is not to be paid at all.' },
          ],
        },
        {
          name: 'What the request is booked to',
          entries: [
            { title: 'Department', text: 'The master’s Expense department, if it has one. If not, its Department; if not that, the one in Settings, under Payment through Expenses. The request number comes from the department’s own series, so the department needs a serial number in Expenses.' },
            { title: 'Head and sub-head of account', text: 'The master’s own, if it has them. If not, those set for its category; if not those, the default. Both are in Settings, under Payment through Expenses. A head and its sub-head are always taken together from the same place.' },
            { title: 'Project', text: 'The payment’s project, which comes from its master. There is no default for it.' },
            { title: 'When something is missing', text: 'The bill stays under To send and says what is not known. Whoever sends it can fill it in for that bill. Set it on the master or its category as well, and the next bill goes by itself.' },
          ],
        },
        {
          name: 'Older payments',
          entries: [
            { title: 'Paid by hand before', text: 'Payments recorded here before bills went through Expenses stay as they are, with their dates, references and receipts. They can be read but not changed. One recorded by mistake can still be reversed.' },
            { title: 'Approved, or part paid, and not finished', text: 'These wait under To send, marked Check Expenses, and are never sent by themselves, because somebody may already have raised them by hand. Look in Expenses: if there is a request, link it; if not, send the payment.' },
          ],
        },
      ],
    },
    {
      id: 'roles',
      title: 'What you do',
      icon: Users,
      groups: [
        {
          name: 'You own payments',
          entries: [
            { title: 'Find your work', text: 'A step appears in the menu, under Workflow, when something is waiting for you there. Bill collection is usually the owner’s.' },
            { title: 'Submit the bill', text: `Enter the bill number, date and amount, and attach the bill.${controls.billScanning ? ' Or choose the PDF or photo under Fill from the bill with AI: it is read, attached and filled in for you to check.' : ''}${moveBy > 0 ? ` If it covers slightly different dates, move the billing period by up to ${count(moveBy, 'day')} at either end.` : ''}` },
            { title: 'Something is wrong with it', text: 'Dispute it if you do not agree with the bill, or put it on hold. Both need a comment and keep the payment at your step.' },
          ],
        },
        {
          name: 'You verify bills',
          entries: [
            { title: 'Work through the checklist', text: 'Check the vendor, amount, tax, account and documents, and tick each check as you make it. What you ticked is kept with the payment.' },
            { title: 'Look at the earlier bills', text: 'The dialog shows the previous bill and the averages beside this one.' },
            { title: 'Verify, return or reject', text: 'Verify sends it to approval. Return for correction sends it back one step. Reject ends it.' },
          ],
        },
        {
          name: 'You approve payments',
          entries: [
            { title: 'Open Pending Approvals', text: 'It lists what is waiting for your approval, and what you have approved or rejected.' },
            { title: 'In turn or together', text: 'A rule asks its approvers either one after another, or all at once. The payment moves on when the last one has approved.' },
            { title: 'Going away', text: 'Hand an approval that is waiting for you to somebody else, with a reason. See Delegate an approval below.' },
          ],
        },
        {
          name: 'You send bills to Expenses',
          entries: [
            { title: 'Look at Expense Requests', text: `To send lists the approved bills with no request yet. ${autoSend ? 'Most go by themselves; what stays there needs something from you.' : 'Tick them and send them; one can also be sent from its own page.'}` },
            { title: 'Fill in what is missing', text: 'Send opens the request as it would be raised. Choose what is not known, such as the head of account, and send it.' },
            { title: 'It was already raised by hand', text: 'Link the request instead of sending the bill again. The payment then follows that request. A request linked by mistake can be unlinked until money is paid on it.' },
            { title: 'Paying it', text: 'This is done in Daily Requisition and Bank Balance, by the people there. There is nothing to record here.' },
          ],
        },
        {
          name: 'You run the module',
          entries: [
            { title: 'Set it up in this order', text: 'Categories and vendors first, then approval rules and the workflow’s people, then a master for each bill that repeats.' },
            { title: 'Keep every master owned', text: 'A payment whose first step has nobody to go to stays Scheduled and reaches no one. The dashboard lists masters without an owner, and the Automation Health report the payments that are stuck.' },
            { title: 'Set the heads once', text: 'Give each category its head and sub-head of account in Settings, under Payment through Expenses. The same page lists every active master whose bills could not be sent, and why.' },
            { title: 'Watch agreements that are ending', text: 'A master stops raising payments after its end date. The dashboard warns 60 days ahead, and the Renewals & Commitments report lists them.' },
          ],
        },
      ],
    },
    {
      id: 'actions',
      title: 'Other things you can do to a payment',
      icon: ListChecks,
      groups: [
        {
          entries: [
            { title: 'Reassign', who: 'Needs Reassign or Bulk Assign', text: 'Give one or several payments a new owner or backup owner, or hand over only the current step. A reason is needed, and it is kept in the audit trail.' },
            { title: 'Delegate an approval', who: 'Whoever holds it, with Delegate', text: 'Hand an approval waiting for you to another person. It cannot go to somebody who owns or raised the payment, submitted its bill, or verified it, nor to somebody already among its approvers.' },
            { title: 'Send to Expenses, or link a request', who: 'Needs Submit on Payments', text: 'Raises the expense request of an approved bill, or follows one already raised in Expenses. See After approval above.' },
            { title: 'Send a reminder', who: 'Needs Send Reminder or Bulk Reminder', text: 'Reminds whoever holds the payment now, with a message if you wish. The same payment can be reminded again after four hours.' },
            { title: 'Approve several at once', who: 'Needs Bulk Approve', text: 'Tick the approvals waiting for you and approve them together. Any that cannot be approved from a list are left out, with the reason: no bill, a document still to attach, or a marked bill with no comment.' },
            {
              title: 'Reopen',
              who: 'Needs Reopen',
              text: `Send a closed, cancelled, rejected or waived payment, or an approved one not yet with Expenses, back to a step you choose, with a reason. If that step is at or before the approval, it must be approved again. ${controls.allowAuthorizedReopen ? 'Reopening is allowed at present.' : 'Reopening is switched off at present; it is switched on in Settings, under Organisation controls.'}`,
            },
            { title: 'Edit', who: 'Needs Edit', text: 'The payment’s own details can be corrected until its bill is submitted. After that, it has to be returned for correction first.' },
            { title: 'Change one that is with Expenses', who: 'Nobody here', text: 'While its request is live, a payment cannot be edited, cancelled, deleted, reopened or reassigned here. Have the request cancelled in Daily Requisition first.' },
            { title: 'Reverse an old payment', who: 'Needs Delete Transaction', text: 'Only for a payment recorded here by hand, before bills went through Expenses. It stays on the record, struck through, and leaves every total; what is owed again waits under To send. A voucher is reversed in Bank Balance.' },
            { title: 'Cancel', who: 'Needs Cancel', text: 'For a cycle that will not be billed. It leaves every total and is kept, with its history.' },
            { title: 'Delete', who: 'Needs Delete', text: 'Hides a payment raised by mistake; the record is kept for audit. One with money paid on it cannot be deleted, only cancelled.' },
          ],
        },
      ],
    },
    {
      id: 'statuses',
      title: 'What each status means',
      icon: Tags,
      groups: [
        {
          name: 'Open',
          entries: [
            { status: true, title: 'Overdue', text: 'Past the due date and the grace period, and not settled. It is shown in place of the payment’s own status, whatever step it is at.' },
            { status: true, title: 'Draft', text: 'Added by hand and saved, not yet sent for verification.' },
            { status: true, title: 'Scheduled', text: 'Raised, but not at a step: nobody could be found for the first one.' },
            { status: true, title: 'Awaiting Bill', text: 'At bill collection. The bill has not been submitted.' },
            { status: true, title: 'Under Verification', text: 'The bill is in and is being checked.' },
            { status: true, title: 'Pending Approval', text: 'Waiting for one or more approvers.' },
            { status: true, title: 'Approved', text: 'Every step here is done. It is about to go to Expenses, or waits under To send.' },
            { status: true, title: 'Payment Processing', text: 'With Expenses, Daily Requisition or Bank Balance, and not paid yet. The payment says which.' },
            { status: true, title: 'Partially Paid', text: 'Some of it is paid, some is still owed.' },
            { status: true, title: 'On Hold', text: 'Paused by whoever holds it. It stays at its step.' },
            { status: true, title: 'Disputed', text: 'The owner does not agree with the bill. It stays at its step.' },
            { status: true, title: 'Payment Failed', text: 'Its request was cancelled or rejected in Daily Requisition, or is no longer in Expenses. Nothing is paid until it is corrected and sent again.' },
            { status: true, title: 'Generated', text: 'At a step your organisation added, which has no status of its own.' },
          ],
        },
        {
          name: 'Finished',
          entries: [
            { status: true, title: 'Paid', text: 'Paid in full. The voucher and the date are on the payment.' },
            { status: true, title: 'Rejected', text: 'Ended by a verifier or an approver. Nothing is owed on it, and it is in no total.' },
            { status: true, title: 'Cancelled', text: 'Withdrawn. Nothing is owed on it, and it is in no total.' },
          ],
        },
        {
          name: 'On older payments',
          entries: [
            { status: true, title: 'Bill Received', text: 'The bill was in and waiting to be verified.' },
            { status: true, title: 'Returned for Correction', text: 'Sent back a step. A payment sent back now shows the status of the step it went back to.' },
            { status: true, title: 'Closed', text: 'Paid, and closed by hand when that was still a step.' },
            { status: true, title: 'Paid Receipt Pending', text: 'Paid, with its receipt still to come.' },
            { status: true, title: 'Waived', text: 'Not to be paid. It is in no total.' },
          ],
        },
      ],
    },
    {
      id: 'places',
      title: 'Where to find things',
      icon: LayoutDashboard,
      groups: [
        {
          entries: [
            { title: 'Dashboard', href: '/recurring-payments', resource: 'Dashboard', text: 'What is due, late and waiting today, what needs attention, and where the money goes over a year.' },
            { title: 'All Payments', href: '/recurring-payments/payments', resource: 'Payments', text: 'Every payment, with filters by status, vendor, category, project and date.' },
            { title: 'Upcoming', href: '/recurring-payments/upcoming', resource: 'Payments', text: 'Open payments that are not overdue, by due date.' },
            { title: 'Overdue', href: '/recurring-payments/overdue', resource: 'Payments', text: 'Payments past their due date and grace period, by how late.' },
            { title: 'Pending Approvals', href: '/recurring-payments/approvals', resource: 'Approvals', text: 'What is waiting for your approval, and what you have decided.' },
            { title: 'Expense Requests', href: '/recurring-payments/expense-requests', resource: 'Payments', text: 'Every approved bill: still to send, on its way, cancelled or paid, with its request and voucher.' },
            { title: 'Payment Calendar', href: '/recurring-payments/calendar', resource: 'Payments', text: 'Payments on the days they fall due.' },
            { title: 'Recurring Masters', href: '/recurring-payments/masters', resource: 'Recurring Masters', text: 'Every bill that repeats. Add, import, pause and edit masters, or raise their payments by hand.' },
            { title: 'Vendors', href: '/recurring-payments/vendors', resource: 'Vendors', text: 'The vendors that masters and payments use, with their bank details.' },
            { title: 'Categories', href: '/recurring-payments/categories', resource: 'Categories', text: 'The headings spending is grouped under. Approval rules and budgets go by them too.' },
          ],
        },
      ],
    },
    {
      id: 'reports',
      title: 'Reports',
      icon: BarChart3,
      groups: RP_REPORT_GROUPS.map((group) => ({
        name: group.name,
        entries: RP_REPORTS.filter((report) => report.group === group.name).map((report) => ({ title: report.title, text: report.description, href: rpReportHref(report.id), resource: 'Reports' })),
      })),
    },
    {
      id: 'settings',
      title: 'Settings',
      icon: Settings,
      groups: [
        {
          entries: [
            { title: 'Approval rules', href: '/recurring-payments/settings/approval-rules', resource: 'Settings', text: 'Who approves what, by amount, category and project, and whether in turn or together. The rule is chosen when a payment is raised.' },
            { title: 'Payment through Expenses', href: '/recurring-payments/settings/expenses', resource: 'Settings', text: `${autoSend ? 'Approved bills are sent by themselves at present.' : 'Approved bills wait for somebody to send them at present.'} The page also holds the default department, the head and sub-head for each category, and a list of what would stop a bill.` },
            { title: 'Budgets', href: '/recurring-payments/settings/budgets', resource: 'Settings', text: 'A yearly budget for each category. The Budget vs Actual report compares it with what is billed and still to come.' },
            { title: 'Notifications', href: '/recurring-payments/settings/notification-rules', resource: 'Settings', text: reminderText(settings) },
            { title: 'Automation', href: '/recurring-payments/settings/automation', resource: 'Settings', text: `${runText(settings)}. It raises payments, starts their workflow and sends the day’s reminders. Expenses is looked at separately, every 15 minutes.` },
            { title: 'Organisation controls', href: '/recurring-payments/settings/organization', resource: 'Settings', text: 'Whether a bill is needed before approval, the variance limit, how far a billing period may be moved, and whether a finished payment may be reopened.' },
            { title: 'Workflow', href: '/recurring-payments/settings/workflow', resource: 'Settings', action: 'View Workflow', text: 'The steps, the time allowed at each, who works them and what they may do there.' },
            { title: 'E-Approval link', href: '/recurring-payments/settings/e-approval', resource: 'Settings', action: 'View Workflow', text: 'Shows each payment’s workflow in the E-Approval module as well, if you switch it on.' },
            { title: 'Field control', href: '/recurring-payments/settings/field-control', resource: 'Settings', text: 'Show, hide, rename or require the fields on each form, and set the order each list opens in.' },
            { title: 'Permissions', href: '/recurring-payments/settings/permissions', resource: 'Settings', action: 'Manage Permissions', text: 'What each right allows. Rights are given in Role Management.' },
            { title: 'Audit log', href: '/recurring-payments/settings/audit-log', resource: 'Settings', text: 'Who did what in the module, and when.' },
          ],
        },
      ],
    },
    {
      id: 'questions',
      title: 'Questions',
      icon: HelpCircle,
      groups: [
        {
          entries: [
            { title: 'When exactly is a payment raised?', text: 'Each master says when its bill is expected (the start or end of the period, a day of the month, or some days before or after the period) and how many days before that to raise it. The first automatic run on or after that day raises it. The master’s form shows its next cycles with these dates worked out.' },
            { title: 'A payment I expected is not there. Why?', text: 'Look at the Payment Tracker report, which marks missing cycles, or at the “Need attention” view of Recurring Masters. Usual reasons: the master is paused or a draft, its end date has passed, or its automatic generation is off.' },
            { title: 'Can I raise a payment early?', text: 'Yes, with the right to add payments. Open the master and generate its next cycle, or generate for every master from the list. A cycle that already has a payment is never raised twice.' },
            { title: 'Why does a payment past its due date not say Overdue?', text: 'It is inside the grace period set on its master.' },
            { title: 'Where do I record that a bill was paid?', text: 'Nowhere here. Make the voucher in Bank Balance against the requisition, and the payment turns Paid by itself. If it was paid some other way, finance marks the requisition paid in Daily Requisition, and that comes back too.' },
            { title: 'It was paid today and still does not say so. Why?', text: 'A voucher usually shows within a minute or two, and within 15 minutes at the latest. Check now, on Expense Requests, looks at once. If it still does not change, check that the voucher was made against the same request number.' },
            { title: 'Why is a payment missing from the On-Time Payment report?', text: 'It judges fully paid payments by their payment date. Payments with no payment date are counted there as left out.' },
            { title: 'A page or button is missing. Whom do I ask?', text: 'Your administrator. Each page and action has its own right. A workflow step needs none: it appears when a payment there is given to you.' },
          ],
        },
      ],
    },
  ];
}
