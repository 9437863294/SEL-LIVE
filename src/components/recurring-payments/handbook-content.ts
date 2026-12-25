import {
  ArrowLeftRight, BarChart3, BookA, HelpCircle, LayoutDashboard, ListChecks, Settings, Tags, Users, type LucideIcon,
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
  return [
    {
      id: 'words',
      title: 'The words used here',
      icon: BookA,
      groups: [
        {
          entries: [
            { title: 'Recurring master', text: 'The set-up for one bill that repeats: the vendor, category and amount, how often it comes, when it is due, and who works on it.' },
            { title: 'Payment', text: 'One cycle of a master, such as November’s rent. This is what gets a bill, an approval and money paid against it. A one-off bill can also be added by hand, with no master.' },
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
      title: 'How a payment moves',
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
            { title: 'Closed', who: 'Nobody', text: `The last step done, the payment is closed.${controls.lockClosedPayments ? ' Its transactions are then locked.' : ''}` },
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
            { title: 'Submit the bill', text: `Enter the bill number, date and amount, and attach the bill.${moveBy > 0 ? ` If it covers slightly different dates, move the billing period by up to ${count(moveBy, 'day')} at either end.` : ''}` },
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
          name: 'You make payments',
          entries: [
            { title: 'Record the payment', text: `Enter the date, amount, mode and bank account, any TDS or deduction, and attach the receipt.${controls.requireTransactionReference ? ' A transaction reference is needed for every mode but cash.' : ''}` },
            { title: 'Part payments', text: 'Record as many as it takes. The payment stays at the step, as Partially Paid, until the whole amount is settled.' },
            { title: 'Close it', text: 'Once the full amount is settled and its proof is in, close the payment at the last step.' },
          ],
        },
        {
          name: 'You run the module',
          entries: [
            { title: 'Set it up in this order', text: 'Categories and vendors first, then approval rules and the workflow’s people, then a master for each bill that repeats.' },
            { title: 'Keep every master owned', text: 'A payment whose first step has nobody to go to stays Scheduled and reaches no one. The dashboard lists masters without an owner, and the Automation Health report the payments that are stuck.' },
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
            { title: 'Send a reminder', who: 'Needs Send Reminder or Bulk Reminder', text: 'Reminds whoever holds the payment now, with a message if you wish. The same payment can be reminded again after four hours.' },
            { title: 'Approve several at once', who: 'Needs Bulk Approve', text: 'Tick the approvals waiting for you and approve them together. Any that cannot be approved from a list are left out, with the reason: no bill, a document still to attach, or a marked bill with no comment.' },
            {
              title: 'Reopen',
              who: 'Needs Reopen',
              text: `Send a closed, cancelled, rejected or waived payment back to a step you choose, with a reason. If that step is at or before the approval, it must be approved again. ${controls.allowAuthorizedReopen ? 'Reopening is allowed at present.' : 'Reopening is switched off at present; it is switched on in Settings, under Organisation controls.'}`,
            },
            { title: 'Edit', who: 'Needs Edit', text: 'The payment’s own details can be corrected until its bill is submitted. After that, it has to be returned for correction first.' },
            { title: 'Delete a transaction', who: 'Needs Delete Transaction', text: 'For a payment recorded by mistake. It stays on the payment, struck through, and leaves every total. If money is owed again, the payment goes back to the step that records payments. A closed payment has to be reopened first.' },
            { title: 'Cancel', who: 'Needs Cancel', text: 'For a cycle that will not be billed. It leaves every total and is kept, with its history.' },
            { title: 'Delete', who: 'Needs Delete', text: 'Hides a payment raised by mistake; the record is kept for audit. One with money recorded against it cannot be deleted, only cancelled.' },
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
            { status: true, title: 'Payment Processing', text: 'Approved, and waiting to be paid.' },
            { status: true, title: 'Partially Paid', text: 'Some money recorded, some still owed.' },
            { status: true, title: 'On Hold', text: 'Paused by whoever holds it. It stays at its step.' },
            { status: true, title: 'Disputed', text: 'The owner does not agree with the bill. It stays at its step.' },
            { status: true, title: 'Payment Failed', text: 'A payment was tried and did not go through. It stays at its step.' },
            { status: true, title: 'Generated', text: 'At a step your organisation added, which has no status of its own.' },
          ],
        },
        {
          name: 'Finished',
          entries: [
            { status: true, title: 'Paid', text: 'Settled in full. It may still be waiting for its proof to be checked and the payment closed.' },
            { status: true, title: 'Closed', text: 'Every step is done.' },
            { status: true, title: 'Rejected', text: 'Ended by a verifier or an approver. Nothing is owed on it, and it is in no total.' },
            { status: true, title: 'Cancelled', text: 'Withdrawn. Nothing is owed on it, and it is in no total.' },
          ],
        },
        {
          name: 'On older payments',
          entries: [
            { status: true, title: 'Bill Received', text: 'The bill was in and waiting to be verified.' },
            { status: true, title: 'Returned for Correction', text: 'Sent back a step. A payment sent back now shows the status of the step it went back to.' },
            { status: true, title: 'Approved', text: 'Approved and not yet paid.' },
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
            { title: 'Budgets', href: '/recurring-payments/settings/budgets', resource: 'Settings', text: 'A yearly budget for each category. The Budget vs Actual report compares it with what is billed and still to come.' },
            { title: 'Notifications', href: '/recurring-payments/settings/notification-rules', resource: 'Settings', text: reminderText(settings) },
            { title: 'Automation', href: '/recurring-payments/settings/automation', resource: 'Settings', text: `${runText(settings)}. It raises payments, starts their workflow and sends the day’s reminders.` },
            { title: 'Organisation controls', href: '/recurring-payments/settings/organization', resource: 'Settings', text: 'Whether a bill is needed before approval, the variance limit, how far a billing period may be moved, locking closed payments, and reopening.' },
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
            { title: 'A payment I expected is not there. Why?', text: 'Look at the Payment Tracker report, which marks missing cycles, or at the “Not generating” view of Recurring Masters. Usual reasons: the master is paused or a draft, its end date has passed, or its automatic generation is off.' },
            { title: 'Can I raise a payment early?', text: 'Yes, with the right to add payments. Open the master and generate its next cycle, or generate for every master from the list. A cycle that already has a payment is never raised twice.' },
            { title: 'Why does a payment past its due date not say Overdue?', text: 'It is inside the grace period set on its master.' },
            { title: 'Why is a payment missing from the On-Time Payment report?', text: 'It judges fully paid payments by their payment date. Payments with no payment date are counted there as left out.' },
            { title: 'A page or button is missing. Whom do I ask?', text: 'Your administrator. Each page and action has its own right. A workflow step needs none: it appears when a payment there is given to you.' },
          ],
        },
      ],
    },
  ];
}
