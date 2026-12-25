import type { FieldChanges } from './master-actions';

/** One line of a master's own trail (`auditLogs` under it). */
export interface MasterAuditRecord {
  id: string;
  action: string;
  summary?: string;
  userName?: string;
  createdAt?: unknown;
  /** What an edit changed, field by field. Recorded since 25 Dec 2026. */
  changes?: FieldChanges;
  newValue?: { status?: string; amount?: number; baseAmount?: number; frequency?: string };
}

export function auditDate(value: unknown): Date | null {
  const stamp = value as { toDate?: () => Date; seconds?: number } | null | undefined;
  if (stamp?.toDate) return stamp.toDate();
  return stamp?.seconds ? new Date(stamp.seconds * 1000) : null;
}

export interface AmountStep {
  id: string;
  date: Date | null;
  by: string;
  /** Null for the first amount recorded. */
  from: number | null;
  to: number;
}

/**
 * The amounts a master has carried, newest first.
 *
 * An edit now records the old and the new amount. Older entries hold only the amount after saving,
 * tax included, so for those a step is where one entry's figure differs from the one before it.
 */
export function amountHistory(records: MasterAuditRecord[]): AmountStep[] {
  const steps: AmountStep[] = [];
  let last: number | null = null;
  const inOrder = [...records].sort((a, b) => (auditDate(a.createdAt)?.getTime() ?? Number.MAX_SAFE_INTEGER) - (auditDate(b.createdAt)?.getTime() ?? Number.MAX_SAFE_INTEGER));
  for (const record of inOrder) {
    const common = { id: record.id, date: auditDate(record.createdAt), by: record.userName || '' };
    if (record.changes) {
      if (!record.changes.amount) continue;
      last = Number(record.changes.amount.to || 0);
      steps.push({ ...common, from: Number(record.changes.amount.from || 0), to: last });
      continue;
    }
    const value = record.newValue?.baseAmount ?? record.newValue?.amount;
    if (typeof value !== 'number' || value === last) continue;
    steps.push({ ...common, from: last, to: value });
    last = value;
  }
  return steps.reverse();
}

/** What each recorded field is called when a change is read back. */
export const MASTER_FIELD_LABELS: Record<string, string> = {
  title: 'Title',
  category: 'Category',
  vendorName: 'Vendor',
  accountNumber: 'Account number',
  internalReference: 'Internal reference',
  description: 'Description',
  branchName: 'Branch',
  projectName: 'Project',
  department: 'Department',
  frequency: 'Frequency',
  customIntervalDays: 'Custom interval days',
  startDate: 'Start date',
  endDate: 'End date',
  periodAnchorDay: 'Billing period starts on day',
  billDateRule: 'When the bill is expected',
  billDayOffset: 'Bill day or offset',
  dueDateRule: 'When payment is due',
  dueDay: 'Due day or offset',
  gracePeriodDays: 'Grace days',
  generateLeadDays: 'Days raised before the bill',
  autoGenerationEnabled: 'Automatic generation',
  amountType: 'Amount type',
  amount: 'Amount',
  maximumAmount: 'Maximum amount',
  taxAmount: 'Tax amount',
  costCentre: 'Cost centre',
  ledger: 'Ledger',
  budgetHead: 'Budget head',
  expenseDepartmentId: 'Expense department',
  headOfAccount: 'Head of account',
  subHeadOfAccount: 'Sub-head of account',
  varianceTolerancePercent: 'Variance tolerance %',
  tdsApplicable: 'TDS applicable',
  gstApplicable: 'GST applicable',
  assignedTo: 'Payment owner',
  backupAssignedTo: 'Backup owner',
  verifierId: 'Verifier',
  approverId: 'Approver',
  accountsProcessorId: 'Accounts processor',
  escalationAuthorityId: 'Escalation authority',
  approvalConfiguration: 'Approval option',
  customApprovalRuleId: 'Custom approval rule',
  highVarianceAdditionalApproval: 'Additional approval on high variance',
  reminderRecipients: 'Reminder recipients',
  escalationRecipients: 'Escalation recipients',
  categoryDetails: 'Category details',
  documents: 'Documents',
  status: 'Status',
};
