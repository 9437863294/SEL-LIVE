import {
  AlertTriangle, Building2, CalendarClock, CalendarRange, FileWarning, Gauge, Grid3x3, History, IndianRupee,
  Landmark, Percent, PieChart, Receipt, RefreshCw, Scale, ShieldAlert, Store, Timer, TrendingUp, type LucideIcon,
} from 'lucide-react';

/**
 * Every report the module has, once: the reports page lists it, each report's header takes its title
 * and icon from it, and the switcher moves between them. A report added here shows up in all three.
 */

export type RpReportGroup = 'Plan ahead' | 'Spend' | 'Control' | 'Payments & tax' | 'Workflow';

export const RP_REPORT_GROUPS: Array<{ name: RpReportGroup; hint: string }> = [
  { name: 'Plan ahead', hint: 'What will have to be paid, and when' },
  { name: 'Spend', hint: 'Where the money goes, and against what budget' },
  { name: 'Control', hint: 'What is late, missing or out of line' },
  { name: 'Payments & tax', hint: 'How payments were made, and the tax on them' },
  { name: 'Workflow', hint: 'Who is holding what, and whether automation is running' },
];

export interface RpReport {
  id: string;
  title: string;
  description: string;
  group: RpReportGroup;
  icon: LucideIcon;
}

export const RP_REPORTS: readonly RpReport[] = [
  { id: 'tracker', title: 'Payment Tracker', description: 'Every master against the twelve months of a year: paid, pending, overdue or missing.', group: 'Plan ahead', icon: Grid3x3 },
  { id: 'upcoming', title: 'Upcoming Payments', description: 'Open payments not yet overdue, by due date.', group: 'Plan ahead', icon: CalendarClock },
  { id: 'cash-flow', title: 'Cash-Flow Forecast', description: 'Money going out over the coming months, including cycles not raised yet.', group: 'Plan ahead', icon: IndianRupee },
  { id: 'renewals', title: 'Renewals & Commitments', description: 'Agreements about to end, and what the running ones cost each month.', group: 'Plan ahead', icon: RefreshCw },

  { id: 'overview', title: 'Spend Overview', description: 'Totals by category, vendor and month, for a year.', group: 'Spend', icon: PieChart },
  { id: 'budget', title: 'Budget vs Actual', description: 'Each category against its yearly budget, with what is left.', group: 'Spend', icon: Gauge },
  { id: 'expenses', title: 'Expense Summary', description: 'Bills received, one row each, with filters.', group: 'Spend', icon: Receipt },
  { id: 'cost-allocation', title: 'Cost Allocation', description: 'Spend by project, department, branch, cost centre or ledger, month by month.', group: 'Spend', icon: Building2 },
  { id: 'year-comparison', title: 'Year Comparison', description: 'This year against last, by category, vendor or master.', group: 'Spend', icon: CalendarRange },
  { id: 'vendor-spend', title: 'Vendor Spend & Ageing', description: 'Paid, owed and overdue for each vendor.', group: 'Spend', icon: Store },

  { id: 'overdue', title: 'Overdue Payments', description: 'Unpaid past the due date and grace, by how late.', group: 'Control', icon: AlertTriangle },
  { id: 'variance', title: 'Bill Variance', description: 'Bills that differ from what was expected, and rates that have crept up.', group: 'Control', icon: Scale },
  { id: 'timeliness', title: 'On-Time Payment', description: 'How many payments were made in time, by month, vendor and owner.', group: 'Control', icon: TrendingUp },
  { id: 'missing-documents', title: 'Missing Documents', description: 'Payments with no bill, no bill number, no reference or no proof of payment.', group: 'Control', icon: FileWarning },

  { id: 'payment-modes', title: 'Payment Modes & Banks', description: 'Payments made, by mode and bank account.', group: 'Payments & tax', icon: Landmark },
  { id: 'tax-register', title: 'TDS & GST Register', description: 'Tax deducted and GST on each payment, by vendor and month.', group: 'Payments & tax', icon: Percent },

  { id: 'pending-work', title: 'Pending Work', description: 'What is waiting at each step, for how long, and with whom.', group: 'Workflow', icon: Timer },
  { id: 'workflow-completion', title: 'Workflow Completion', description: 'Work done at each step, and how much of it in time.', group: 'Workflow', icon: History },
  { id: 'automation-health', title: 'Automation Health', description: 'Masters not generating, and payments stuck before the workflow.', group: 'Workflow', icon: ShieldAlert },
];

export const rpReportById = (id: string) => RP_REPORTS.find((report) => report.id === id);
export const rpReportHref = (id: string) => `/recurring-payments/reports/${id}`;

