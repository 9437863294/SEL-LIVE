/**
 * What clients owe (Bill Tracking, Billing Recon), what subcontractors are billed for, and the bank
 * instruments behind the projects (fixed deposits, bank guarantees, letters of credit), with vendors.
 */

import type { PermissionMap } from '../../access-control.ts';
import {
  ACTIVE_ASSIGNMENT_STATUSES, CLOSED_FD_STATUSES, RESERVED_ASSIGNMENT_STATUSES, assignmentOutstanding, calculateEligibleValue, deriveOperationalStatus, fdStatusLabel, isActiveFd,
  type FDAssignment, type FixedDeposit,
} from '../../fixed-deposit.ts';
import { bgLabel } from '../../bank-guarantee.ts';
import { calculateAvailableLimit, derivePaymentStatus, lcLabel } from '../../letter-of-credit.ts';
import { resolveBtAccess } from '../../bill-tracking/access.ts';
import { isHeldAsRetention } from '../../bill-tracking/calculations.ts';
import { DEFAULT_SETTINGS, withConfigDefaults } from '../../bill-tracking/defaults.ts';
import { billAgeingDays, isOpen, retentionReport } from '../../bill-tracking/reports.ts';
import {
  PAYMENT_STATUS_LABELS, RETENTION_STATUS_LABELS, TRANSACTION_TYPE_LABELS, type Bill, type BillTrackingSettings, type CollectionAllocation, type RetentionRelease,
} from '../../bill-tracking/types.ts';
import { countsAsRaised, isNamedInWorkflow, stepLabel, waitingFor } from '../../bill-tracking/workflow.ts';
import { entryValues } from '../../billing-recon/dashboard.ts';
import { entryIsVoid, formatQty, readEntryLine, toNumber } from '../../billing-recon/lines.ts';
import { BILLING_RECON_COLLECTIONS, BILLING_RECON_FIXED, SHARED_PROJECT_REGISTER, billingReconRegister } from '../../billing-recon/register.ts';
import { countsAsBilled } from '../../billing-recon/types.ts';
import { projectSlugCanonical } from '../../project-slug.ts';
import { billStatus, buildSubcontractorsDashboard, type DashBill, type DashSubcontractor, type DashWorkOrder } from '../../subcontractors-dashboard.ts';
import { VENDOR_CATEGORIES, VENDOR_STATUSES } from '../../vendor-management.ts';
import { at, day, daysLeft, filled, flag, list, namesIn, namesOf, num, parentId, text } from '../kit.ts';
import type { DataRow, DataSource, DataViewer, RawDoc, Reader } from '../types.ts';

const DAYS_LEFT = { key: 'days_left', label: 'Days left', type: 'number', about: 'Days from today to the due date; negative when it has passed' } as const;

const sameOrganization = (viewer: DataViewer) => (row: DataRow) => row.scope.organizationId === viewer.organizationId;

/** Holds the right app-wide or on one project at least; `visible` then decides each row. */
const holdsSomewhere = (viewer: DataViewer, action: string, resource: string): boolean =>
  viewer.can(action, resource) || Object.entries(viewer.permissions).some(([key, actions]) => key.startsWith(`${resource}.`) && actions.includes(action));

/** The records kept under a project (`projects/p1/bills/b1`), leaving out other collections of the same name. */
const underProjects = (docs: readonly RawDoc[]) => docs.filter(({ path }) => path.startsWith('projects/'));

const items = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : []);

/* ── Bill Tracking ───────────────────────────────────────────────────────────────────────────── */

const BT = 'Bill Tracking';

/** The module's own access (lib/bill-tracking/access.ts): somebody granted no project sees no project. */
const btAccess = (viewer: DataViewer) => resolveBtAccess(viewer.permissions as PermissionMap, viewer.projectIds);

async function btSettings(read: Reader): Promise<(organizationId: unknown) => BillTrackingSettings> {
  const docs = await read.all('billTrackingConfig', ['settings.workflowSteps', 'settings.defaultAgeingBasis', 'settings.tolerance', 'settings.countUnraised']);
  const saved = new Map(docs.map(({ id, data }) => [id, withConfigDefaults(data as Parameters<typeof withConfigDefaults>[0]).settings]));
  return (organizationId) => saved.get(text(organizationId) ?? 'default') ?? DEFAULT_SETTINGS;
}

/** Raised to the client, as the module counts it; money received stands in for the receipts, not read here. */
const isRaised = (data: Record<string, unknown>, settings: BillTrackingSettings): boolean =>
  countsAsRaised({ ...(data as unknown as Bill), collections: num(data.totalReceived) ? [{ collectionId: '', receiptDate: '', amount: 0, status: 'verified' }] : [] }, settings);

const HELD_AS_RETENTION = 'Held as retention';

const clientBills: DataSource = {
  id: 'client_bills',
  module: BT,
  title: 'Client bills (Bill Tracking)',
  about: 'Every bill, credit note, debit note and retention bill raised on a client: billed, certified, deducted, received, outstanding, due date and age. Use for "what does <client> owe", "outstanding bills", "overdue bills", "status of invoice <number>". Receipts are in client_receipts, retention by project in client_retention.',
  name: 'invoice_no',
  fields: [
    { key: 'invoice_no', label: 'Invoice number', type: 'text', about: 'The GST invoice number, or the bill number where there is none' },
    { key: 'bill_no', label: 'Bill number', type: 'text' },
    { key: 'kind', label: 'Kind', type: 'text', values: Object.values(TRANSACTION_TYPE_LABELS) },
    { key: 'bill_type', label: 'Bill type', type: 'text', about: 'What was billed, such as SUPPLY-70% or ERECTION' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'client', label: 'Client', type: 'text' },
    { key: 'bill_date', label: 'Bill date', type: 'date' },
    { key: 'taxable', label: 'Taxable amount', type: 'money' },
    { key: 'gross', label: 'Billed amount with GST', type: 'money' },
    { key: 'deductions', label: 'Total deductions', type: 'money', about: 'TDS, cess, retention and the rest: as certified once the client has certified the bill, as raised before that' },
    { key: 'retention', label: 'Retention deducted', type: 'money', about: 'Part of the deductions' },
    { key: 'net', label: 'Net receivable', type: 'money' },
    { key: 'certified_on', label: 'Certified by the client on', type: 'date', about: 'Empty while the client has not certified it' },
    { key: 'certified', label: 'Certified net amount', type: 'money' },
    { key: 'received', label: 'Received', type: 'money', about: 'Verified receipts only' },
    { key: 'outstanding', label: 'Outstanding', type: 'money', about: 'Negative on a credit note not yet adjusted' },
    { key: 'due_date', label: 'Due date', type: 'date' },
    { ...DAYS_LEFT, about: 'Days to the due date, only while money is outstanding; negative when it is overdue' },
    { key: 'age_days', label: 'Age in days', type: 'number', about: 'Days the money has been outstanding, as the ageing report counts them. Empty once settled' },
    { key: 'status', label: 'Payment status', type: 'text', values: [...Object.values(PAYMENT_STATUS_LABELS), HELD_AS_RETENTION] },
    { key: 'raised', label: 'Raised to the client', type: 'text', values: ['Yes', 'No'], about: 'No while the bill is still being prepared: it is then not outstanding' },
    { key: 'step', label: 'Workflow step now', type: 'text' },
    { key: 'waiting_with', label: 'Waiting with', type: 'list', about: 'People named on the next step; empty when anybody with the right can do it' },
  ],
  brief: ['invoice_no', 'kind', 'project', 'client', 'bill_date', 'net', 'received', 'outstanding', 'due_date', 'days_left', 'status', 'step'],
  // Somebody named on a step of the bill workflow sees the bills waiting for them without the module (`visible` below).
  open: () => true,
  async load(read, today) {
    const [docs, settingsOf, person] = await Promise.all([
      read.all('billTrackingBills', [
        'organizationId', 'isDeleted', 'gstInvoiceNumber', 'billSerialNumber', 'transactionType', 'billTypeName', 'projectId', 'projectNameSnapshot', 'clientNameSnapshot', 'billDate',
        'submissionDate', 'passedDate', 'dueDate', 'taxableAmount', 'grossAmount', 'totalDeduction', 'retentionDeducted', 'netReceivable', 'certification.certifiedDate',
        'certification.netAmount', 'totalReceived', 'outstandingAmount', 'paymentStatus', 'paymentStatusOverride.status', 'workflowStatus', 'returnedFrom', 'collectionOwnerId', 'createdBy',
      ]),
      btSettings(read),
      namesOf(read, 'users'),
    ]);
    return docs.filter(({ data }) => data.isDeleted === false).map(({ id, data }) => {
      const settings = settingsOf(data.organizationId);
      const raised = isRaised(data, settings);
      const bill = { ...data, id, unraised: !raised && !settings.countUnraised } as unknown as Bill;
      const open = isOpen(bill);
      const waiting = waitingFor(bill, settings)?.userIds ?? [];
      return {
        id,
        href: `/bill-tracking/bills/${id}`,
        scope: { organizationId: data.organizationId, projectId: data.projectId, waiting, named: waiting.filter((userId) => isNamedInWorkflow(settings, userId)) },
        values: filled({
          invoice_no: text(data.gstInvoiceNumber) ?? text(data.billSerialNumber), bill_no: text(data.billSerialNumber), kind: TRANSACTION_TYPE_LABELS[bill.transactionType] ?? null,
          bill_type: text(data.billTypeName), project: text(data.projectNameSnapshot), client: text(data.clientNameSnapshot), bill_date: day(data.billDate),
          taxable: num(data.taxableAmount), gross: num(data.grossAmount), deductions: num(data.totalDeduction), retention: num(data.retentionDeducted), net: num(data.netReceivable),
          certified_on: day(at(data, 'certification.certifiedDate')), certified: num(at(data, 'certification.netAmount')),
          received: num(data.totalReceived), outstanding: open ? num(data.outstandingAmount) : 0, due_date: day(data.dueDate), days_left: open ? daysLeft(day(data.dueDate), today) : null,
          age_days: open ? billAgeingDays(bill, { asOf: today, settings }) : null,
          status: isHeldAsRetention(bill) ? HELD_AS_RETENTION : PAYMENT_STATUS_LABELS[bill.paymentStatus] ?? null, raised: raised ? 'Yes' : 'No', step: stepLabel(settings, bill.workflowStatus),
          waiting_with: namesIn(waiting, person),
        }),
      };
    });
  },
  visible(viewer) {
    const access = btAccess(viewer);
    // The right on the bill's own project, held app-wide or for that project (bill-tracking/access.ts).
    return (row) => {
      if (row.scope.organizationId !== viewer.organizationId) return false;
      const projectId = text(row.scope.projectId);
      if (access.hasModule && projectId && access.can('Bills', 'View', projectId)) return true;
      return list(access.hasModule ? row.scope.waiting : row.scope.named).includes(viewer.userId);
    };
  },
};

const RECEIPT_STATUS: Record<string, string> = { draft: 'Awaiting verification', verified: 'Verified' };

const clientReceipts: DataSource = {
  id: 'client_receipts',
  module: BT,
  title: 'Receipts from clients (Bill Tracking)',
  about: 'Money received from clients and the bills it was set against: date, amount, UTR. Use for "collections this month", "was the payment for invoice <number> received". Cancelled receipts are left out, as in the Collections register.',
  name: 'reference',
  fields: [
    { key: 'reference', label: 'UTR or bank reference', type: 'text' },
    { key: 'received_on', label: 'Receipt date', type: 'date' },
    { key: 'client', label: 'Client', type: 'text' },
    { key: 'projects', label: 'Projects', type: 'list' },
    { key: 'bills', label: 'Against bills', type: 'list', about: 'Invoice numbers, as in client_bills' },
    { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'verified', label: 'Verified amount', type: 'money', about: 'Only this counts as collected; empty while the receipt awaits verification' },
    { key: 'unallocated', label: 'Not yet set against a bill', type: 'money' },
    { key: 'mode', label: 'Payment mode', type: 'text' },
    { key: 'status', label: 'Status', type: 'text', values: Object.values(RECEIPT_STATUS) },
  ],
  brief: ['reference', 'received_on', 'client', 'projects', 'bills', 'amount', 'verified', 'status'],
  open: (viewer) => holdsSomewhere(viewer, 'View', `${BT}.Collections`),
  async load(read) {
    const docs = await read.all('billTrackingCollections', [
      'organizationId', 'projectIds', 'receiptDate', 'amount', 'unallocatedAmount', 'allocations', 'clientNameSnapshot', 'paymentMode', 'bankReference', 'utrNumber', 'status',
    ]);
    return docs.filter(({ data }) => data.status !== 'cancelled').map(({ id, data }) => {
      const allocations = items(data.allocations) as unknown as CollectionAllocation[];
      return {
        id,
        href: '/bill-tracking/collections',
        scope: { organizationId: data.organizationId, projectIds: list(data.projectIds) },
        values: filled({
          reference: text(data.utrNumber) ?? text(data.bankReference), received_on: day(data.receiptDate), client: text(data.clientNameSnapshot),
          projects: [...new Set(allocations.flatMap((entry) => text(entry.projectNameSnapshot) ?? []))],
          bills: allocations.flatMap((entry) => text(entry.gstInvoiceNumber) ?? text(entry.billSerialNumber) ?? []),
          amount: num(data.amount), verified: data.status === 'verified' ? num(data.amount) : null, unallocated: num(data.unallocatedAmount), mode: text(data.paymentMode),
          status: RECEIPT_STATUS[String(data.status)] ?? null,
        }),
      };
    });
  },
  visible(viewer) {
    const access = btAccess(viewer);
    if (!access.hasModule) return () => false;
    // One receipt can pay bills of several projects: the row names them all, so it takes the right on all.
    return (row) => {
      const projects = list(row.scope.projectIds);
      return row.scope.organizationId === viewer.organizationId && projects.length > 0 && projects.every((projectId) => access.can('Collections', 'View', projectId));
    };
  },
};

const clientRetention: DataSource = {
  id: 'client_retention',
  module: BT,
  title: 'Retention held by clients, by project (Bill Tracking)',
  about: 'One row per project: retention clients have deducted, what they have released, what is still held and when it is due back. Use for "retention held", "retention due". Covers every year together; the Retention page opens on one financial year.',
  name: 'project',
  fields: [
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'client', label: 'Client', type: 'text' },
    { key: 'bills', label: 'Bills with retention', type: 'number' },
    { key: 'deducted', label: 'Retention deducted', type: 'money' },
    { key: 'cpbg', label: 'Deducted: CPBG', type: 'money' },
    { key: 'invoice', label: 'Deducted: invoice retention', type: 'money' },
    { key: 'time_extension', label: 'Deducted: time extension', type: 'money' },
    { key: 'other', label: 'Deducted: other retention', type: 'money' },
    { key: 'released', label: 'Released', type: 'money' },
    { key: 'held', label: 'Still held', type: 'money' },
    { key: 'expected_release', label: 'Expected release date', type: 'date', about: 'The earliest among the bills of the project' },
    { ...DAYS_LEFT, about: 'Days to the expected release, while anything is held; negative when it has passed' },
    { key: 'status', label: 'Status', type: 'text', values: Object.values(RETENTION_STATUS_LABELS) },
  ],
  brief: ['project', 'client', 'deducted', 'released', 'held', 'expected_release', 'days_left', 'status'],
  open: (viewer) => holdsSomewhere(viewer, 'View', `${BT}.Retention`),
  async load(read, today) {
    const [bills, releases, settingsOf] = await Promise.all([
      read.all('billTrackingBills', [
        'organizationId', 'isDeleted', 'projectId', 'projectNameSnapshot', 'clientNameSnapshot', 'retentionDeducted', 'retentionDisputed', 'retentionExpectedReleaseDate',
        'deductions', 'certification.certifiedDate', 'certification.deductions', 'workflowStatus', 'returnedFrom', 'transactionType', 'gstInvoiceNumber', 'totalReceived',
      ]),
      read.all('billTrackingRetention', ['organizationId', 'projectId', 'projectNameSnapshot', 'amount', 'status']),
      btSettings(read),
    ]);
    const live = bills.filter(({ data }) => data.isDeleted === false);
    return [...new Set([...live, ...releases].map(({ data }) => data.organizationId))].flatMap((organizationId) => {
      const settings = settingsOf(organizationId);
      const own = <T>(docs: readonly RawDoc[]) => docs.filter(({ data }) => data.organizationId === organizationId).map(({ id, data }) => ({ ...data, id }) as unknown as T);
      return retentionReport(own<Bill>(live.filter(({ data }) => settings.countUnraised || isRaised(data, settings))), own<RetentionRelease>(releases), { asOf: today, settings }).rows.map((row) => {
        const due = day(row.expectedReleaseDate);
        return {
          id: row.projectId,
          href: '/bill-tracking/retention',
          scope: { organizationId, projectId: row.projectId },
          values: filled({
            project: text(row.projectName), client: text(row.clientName), bills: row.billCount, deducted: row.deducted, cpbg: row.cpbg, invoice: row.invoice, time_extension: row.timeExtension,
            other: row.other, released: row.released, held: row.balance, expected_release: due, days_left: row.status === 'fully_released' ? null : daysLeft(due, today),
            status: RETENTION_STATUS_LABELS[row.status],
          }),
        };
      });
    });
  },
  visible(viewer) {
    const access = btAccess(viewer);
    if (!access.hasModule) return () => false;
    return (row) => row.scope.organizationId === viewer.organizationId && typeof row.scope.projectId === 'string' && access.can('Retention', 'View', row.scope.projectId);
  },
};

/* ── Billing Recon ───────────────────────────────────────────────────────────────────────────── */

const BR = 'Billing Recon';

/** The shell's gate: View Module, or View on any page of the module (billing-recon-shell.tsx). */
const inBillingRecon = (viewer: DataViewer) =>
  viewer.can('View Module', BR) || ['BOQ', 'JMC', 'MVAC', 'Combined Log', 'Billing', 'Reconciliation', 'Data Separation'].some((page) => viewer.can('View', `${BR}.${page}`));

/** The projects Billing Recon lists: those with billing switched on. */
async function reconProjects(read: Reader) {
  const docs = await read.all('projects', ['projectName', 'billingRequired', 'billingReconSeparation.separatedAt']);
  return new Map(docs.flatMap(({ id, data }) => {
    const name = text(data.projectName);
    return name && data.billingRequired ? [[id, { name, slug: projectSlugCanonical(name), register: billingReconRegister(data) }] as const] : [];
  }));
}

/** Quantities added up unit by unit: "120 Cum", "3.5 MT". */
function perUnit(lines: readonly { unit: string; qty: number }[]): string[] {
  const totals = new Map<string, number>();
  for (const { unit, qty } of lines) if (qty) totals.set(unit.trim(), (totals.get(unit.trim()) ?? 0) + qty);
  return [...totals].map(([unit, qty]) => `${formatQty(qty)} ${unit}`.trim());
}

/** Out of the workflow, as components/billing-recon/desk/register-desk.tsx has it. */
const ENTRY_CLOSED = new Set(['completed', 'certified', 'rejected', 'cancelled', 'canceled']);

/** A separated project has registers of its own; until then it uses the shared ones (lib/billing-recon/register.ts). */
const ENTRY_REGISTERS = [SHARED_PROJECT_REGISTER, BILLING_RECON_COLLECTIONS].flatMap(({ jmcEntries, mvacEntries }) => [
  { kind: 'JMC', key: 'jmcEntries', name: jmcEntries } as const,
  { kind: 'MVAC', key: 'mvacEntries', name: mvacEntries } as const,
]);

const reconEntries: DataSource = {
  id: 'jmc_mvac_entries',
  module: BR,
  title: 'JMC and MVAC entries (Billing Recon)',
  about: 'One row per JMC or MVAC certificate of a project: quantities executed and certified, their value, and the workflow stage it is at. Use for "which JMC is pending", "status of JMC <number>", "certified quantity". The bills made from them are in ra_bills.',
  name: 'entry_no',
  fields: [
    { key: 'entry_no', label: 'JMC or MVAC number', type: 'text' },
    { key: 'kind', label: 'Kind', type: 'text', values: ['JMC', 'MVAC'] },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'work_order_no', label: 'Work order number', type: 'text' },
    { key: 'entry_date', label: 'Date', type: 'date' },
    { key: 'lines', label: 'Number of items', type: 'number' },
    { key: 'executed', label: 'Quantity executed', type: 'list', about: 'Added up for each unit' },
    { key: 'certified', label: 'Quantity certified', type: 'list', about: 'Added up for each unit' },
    { key: 'executed_value', label: 'Executed value', type: 'money', about: 'Empty on a rejected or cancelled entry, which counts for nothing' },
    { key: 'certified_value', label: 'Certified value', type: 'money', about: 'Empty on a rejected or cancelled entry' },
    { key: 'status', label: 'Status', type: 'text', values: ['Pending', 'In Progress', 'Completed', 'Certified', 'Rejected', 'Cancelled'] },
    { key: 'stage', label: 'Workflow stage', type: 'text' },
    { key: 'waiting_with', label: 'Waiting with', type: 'list' },
    { key: 'stage_deadline', label: 'Deadline of the stage', type: 'date' },
    { ...DAYS_LEFT, about: 'Days to the deadline of the stage, while it is in the workflow; negative when late' },
  ],
  brief: ['entry_no', 'kind', 'project', 'entry_date', 'executed_value', 'certified_value', 'status', 'stage', 'waiting_with', 'days_left'],
  open: (viewer) => inBillingRecon(viewer) && (holdsSomewhere(viewer, 'View Log', `${BR}.JMC`) || holdsSomewhere(viewer, 'View Log', `${BR}.MVAC`)),
  async load(read, today) {
    const [projects, person, ...registers] = await Promise.all([
      reconProjects(read),
      namesOf(read, 'users'),
      ...ENTRY_REGISTERS.map(({ name }) => read.group(name, ['jmcNo', 'jmcDate', 'mvacNo', 'mvacDate', 'woNo', 'status', 'stage', 'assignees', 'deadline', 'items', 'createdAt'])),
    ]);
    return ENTRY_REGISTERS.flatMap(({ kind, key, name }, index) => underProjects(registers[index]!).flatMap(({ id, path, data }) => {
      const projectId = parentId(path);
      const project = projects.get(projectId);
      if (!project || project.register[key] !== name) return [];
      const status = text(data.status) ?? 'Pending';
      const open = !ENTRY_CLOSED.has(status.toLowerCase());
      const lines = items(data.items).map(readEntryLine);
      const value = entryIsVoid(status) ? null : entryValues({ items: data.items });
      const deadline = open ? day(data.deadline) : null;
      return [{
        id: `${projectId}.${id}`,
        href: `/billing-recon/${project.slug}/${kind.toLowerCase()}/log`,
        scope: { kind, project: project.slug },
        values: filled({
          entry_no: text(kind === 'JMC' ? data.jmcNo : data.mvacNo), kind, project: project.name, work_order_no: text(data.woNo),
          entry_date: day(kind === 'JMC' ? data.jmcDate : data.mvacDate) ?? day(data.createdAt), lines: lines.length,
          executed: perUnit(lines.map(({ unit, executedQty }) => ({ unit, qty: executedQty }))), certified: perUnit(lines.map(({ unit, certifiedQty }) => ({ unit, qty: certifiedQty }))),
          executed_value: num(value?.executed), certified_value: num(value?.certified), status, stage: text(data.stage),
          waiting_with: open ? namesIn(data.assignees, person) : [], stage_deadline: deadline, days_left: daysLeft(deadline, today),
        }),
      }];
    }));
  },
  // The register's right and its log's. The JMC desk asks for View app-wide, the MVAC desk for the project by its web name.
  visible(viewer) {
    if (!inBillingRecon(viewer)) return () => false;
    return ({ scope }) => {
      const project = text(scope.project);
      if (!project || (scope.kind !== 'JMC' && scope.kind !== 'MVAC')) return false;
      const page = `${BR}.${scope.kind}`;
      return viewer.can('View Log', page, project) && (scope.kind === 'JMC' ? viewer.can('View', page) : viewer.can('View', page, project));
    };
  },
};

const raBills: DataSource = {
  id: 'ra_bills',
  module: BR,
  title: 'RA bills (Billing Recon)',
  about: 'Running-account bill abstracts: the certified JMC and MVAC quantities billed to the client, at their rates. The money of a bill (GST, deductions, receipts, outstanding) is in client_bills, under the number in bill_tracking_no.',
  name: 'bill_no',
  fields: [
    { key: 'bill_no', label: 'RA bill number', type: 'text' },
    { key: 'ra_no', label: 'RA sequence', type: 'number', about: '1 for the first RA bill of the project' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'bill_date', label: 'Bill date', type: 'date' },
    { key: 'period_from', label: 'Period from', type: 'date' },
    { key: 'period_to', label: 'Period to', type: 'date' },
    { key: 'lines', label: 'Number of items', type: 'number' },
    { key: 'billed', label: 'Quantity billed', type: 'list', about: 'Added up for each unit' },
    { key: 'value', label: 'Value', type: 'money', about: 'Quantity at the rate, without GST or deductions. Empty on a cancelled bill, which counts for nothing' },
    { key: 'status', label: 'Status', type: 'text', values: ['Draft', 'Submitted', 'Cancelled'] },
    { key: 'bill_tracking_no', label: 'Number in Bill Tracking', type: 'text' },
    { key: 'made_by', label: 'Made by', type: 'text' },
    { key: 'submitted_on', label: 'Submitted on', type: 'date' },
  ],
  brief: ['bill_no', 'project', 'bill_date', 'lines', 'value', 'status', 'bill_tracking_no'],
  open: (viewer) => viewer.can('View', `${BR}.Billing`),
  async load(read) {
    const [projects, docs] = await Promise.all([
      reconProjects(read),
      read.group(BILLING_RECON_FIXED.raBills, ['billNo', 'raSequence', 'billDate', 'periodFrom', 'periodTo', 'items', 'totalAmount', 'status', 'billTrackingRef', 'createdByName', 'submittedAt']),
    ]);
    return underProjects(docs).flatMap(({ id, path, data }) => {
      const project = projects.get(parentId(path));
      if (!project) return [];
      const lines = items(data.items);
      return [{
        id,
        href: `/billing-recon/${project.slug}/billing`,
        scope: { project: project.slug },
        values: filled({
          bill_no: text(data.billNo), ra_no: num(data.raSequence), project: project.name, bill_date: day(data.billDate), period_from: day(data.periodFrom), period_to: day(data.periodTo),
          lines: lines.length, billed: perUnit(lines.map((line) => ({ unit: text(line.unit) ?? '', qty: toNumber(line.billedQty) }))),
          value: countsAsBilled(data) ? num(data.totalAmount) : null, status: text(data.status) ?? 'Draft', bill_tracking_no: text(data.billTrackingRef), made_by: text(data.createdByName),
          submitted_on: day(data.submittedAt),
        }),
      }];
    });
  },
  visible: (viewer) => {
    const mine = viewer.can('View', `${BR}.Billing`);
    return (row) => mine && text(row.scope.project) !== null;
  },
};

/* ── Subcontractors Management ───────────────────────────────────────────────────────────────── */

const SC = 'Subcontractors Management';

async function subcontractorProjects(read: Reader) {
  const docs = await read.all('projects', ['projectName']);
  return new Map(docs.flatMap(({ id, data }) => {
    const name = text(data.projectName);
    return name ? [[id, { name, slug: projectSlugCanonical(name) }] as const] : [];
  }));
}

const withId = <T>({ id, data }: RawDoc) => ({ ...data, id }) as unknown as T;

const workOrders: DataSource = {
  id: 'subcontract_work_orders',
  module: SC,
  title: 'Subcontractor work orders',
  about: 'Work orders given to subcontractors: value, how much has been billed against each and what is left to bill. Use for "work order of <subcontractor>", "balance of work order <number>". The bills are in subcontractor_bills.',
  name: 'work_order_no',
  fields: [
    { key: 'work_order_no', label: 'Work order number', type: 'text' },
    { key: 'subcontractor', label: 'Subcontractor', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'order_date', label: 'Date', type: 'date' },
    { key: 'value', label: 'Work order value', type: 'money', about: 'Empty on a cancelled work order, which counts for nothing' },
    { key: 'billed', label: 'Billed', type: 'money', about: 'Work value of its bills before GST and deductions; rejected, retention and proforma bills are not counted' },
    { key: 'balance', label: 'Left to bill', type: 'money' },
    { key: 'billed_percent', label: 'Billed %', type: 'number' },
    { key: 'bills', label: 'Number of bills', type: 'number' },
    { key: 'status', label: 'Status', type: 'text', values: ['Active', 'Completed', 'Cancelled'] },
  ],
  brief: ['work_order_no', 'subcontractor', 'project', 'order_date', 'value', 'billed', 'balance', 'status'],
  open: (viewer) => holdsSomewhere(viewer, 'View', `${SC}.Work Order`),
  async load(read, today) {
    const [projects, register, orders, bills] = await Promise.all([
      subcontractorProjects(read),
      read.all('subcontractors', ['legalName', 'dbaName']),
      read.group('workOrders', ['workOrderNo', 'subcontractorId', 'subcontractorName', 'totalAmount', 'date', 'status', 'createdAt']),
      read.group('bills', ['workOrderId', 'subcontractorId', 'subcontractorName', 'subtotal', 'status', 'isRetentionBill']),
    ]);
    const own = underProjects(orders);
    const figures = new Map(buildSubcontractorsDashboard({
      subcontractors: register.map(withId<DashSubcontractor>), workOrders: own.map(withId<DashWorkOrder>), bills: underProjects(bills).map(withId<DashBill>), proformas: [], now: Date.parse(today),
    }).workOrders.map((row) => [row.id, row]));
    return own.flatMap(({ id, path, data }) => {
      const projectId = parentId(path);
      const project = projects.get(projectId);
      const row = figures.get(id);
      if (!project || !row) return [];
      const counts = row.status !== 'Cancelled';
      return [{
        id,
        href: `/subcontractors-management/${project.slug}/work-order/${id}`,
        scope: { projectId },
        values: filled({
          work_order_no: text(data.workOrderNo), subcontractor: row.subcontractorName, project: project.name, order_date: day(data.date) ?? day(data.createdAt),
          value: counts ? row.value : null, billed: row.billedValue, balance: counts ? row.balance : null, billed_percent: row.billedPercent, bills: row.bills, status: row.status,
        }),
      }];
    });
  },
  visible: (viewer) => ({ scope }) => typeof scope.projectId === 'string' && viewer.can('View', `${SC}.Work Order`, scope.projectId),
};

const subcontractorBills: DataSource = {
  id: 'subcontractor_bills',
  module: SC,
  title: 'Subcontractor bills',
  about: 'Bills of subcontractors, with retention bills and proforma (advance) bills: net payable, deductions, approval stage and who has it. Use for "status of <subcontractor> bill", "pending subcontractor bills". Completed means approved here; whether it has been paid is in the payment records.',
  name: 'bill_no',
  fields: [
    { key: 'bill_no', label: 'Bill number', type: 'text' },
    { key: 'kind', label: 'Kind', type: 'text', values: ['Regular', 'Retention', 'Proforma'] },
    { key: 'subcontractor', label: 'Subcontractor', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'work_order_no', label: 'Work order number', type: 'text' },
    { key: 'bill_date', label: 'Bill date', type: 'date' },
    { key: 'work_value', label: 'Work value', type: 'money', about: 'Regular bills only, before GST. Like every amount here, empty on a rejected bill, which counts for nothing' },
    { key: 'gst', label: 'GST', type: 'money' },
    { key: 'gross', label: 'Amount with GST', type: 'money' },
    { key: 'retention', label: 'Retention deducted', type: 'money' },
    { key: 'retention_held', label: 'Retention still held', type: 'money', about: 'Not yet claimed by a retention bill' },
    { key: 'advance_recovered', label: 'Advance recovered', type: 'money' },
    { key: 'net_payable', label: 'Net payable', type: 'money', about: 'On a proforma bill, the advance to pay' },
    { key: 'status', label: 'Status', type: 'text', values: ['Pending', 'In Progress', 'Completed', 'Rejected'] },
    { key: 'stage', label: 'Workflow stage', type: 'text' },
    { key: 'waiting_with', label: 'Waiting with', type: 'list' },
    { key: 'stage_deadline', label: 'Deadline of the stage', type: 'date' },
    { ...DAYS_LEFT, about: 'Days to the deadline of the stage, while it is in the workflow; negative when late' },
  ],
  brief: ['bill_no', 'kind', 'subcontractor', 'project', 'work_order_no', 'bill_date', 'net_payable', 'status', 'stage', 'waiting_with', 'days_left'],
  open: (viewer) => holdsSomewhere(viewer, 'View', `${SC}.Billing`) && holdsSomewhere(viewer, 'View Log', `${SC}.Billing`),
  async load(read, today) {
    const common = ['workOrderNo', 'subcontractorId', 'subcontractorName', 'status', 'stage', 'assignees', 'deadline', 'createdAt'];
    const [projects, subcontractor, person, bills, proformas] = await Promise.all([
      subcontractorProjects(read),
      namesOf(read, 'subcontractors', 'legalName'),
      namesOf(read, 'users'),
      read.group('bills', [...common, 'billNo', 'billDate', 'subtotal', 'gstAmount', 'grossAmount', 'retentionAmount', 'advanceDeductions', 'netPayable', 'isRetentionBill', 'retentionClaimed']),
      read.group('proformaBills', [...common, 'proformaNo', 'date', 'payableAmount']),
    ]);
    const row = ({ id, path, data }: RawDoc, kind: 'Regular' | 'Retention' | 'Proforma'): DataRow[] => {
      const projectId = parentId(path);
      const project = projects.get(projectId);
      if (!project) return [];
      const status = billStatus(data.status);
      const open = status === 'Pending' || status === 'In Progress';
      const regular = kind === 'Regular';
      const deadline = open ? day(data.deadline) : null;
      return [{
        id,
        href: `/subcontractors-management/${project.slug}/billing/log`,
        scope: { projectId },
        values: filled({
          bill_no: text(data.billNo) ?? text(data.proformaNo), kind, subcontractor: text(data.subcontractorName) ?? subcontractor(data.subcontractorId), project: project.name,
          work_order_no: text(data.workOrderNo), bill_date: day(data.billDate) ?? day(data.date) ?? day(data.createdAt),
          ...(status === 'Rejected' ? {} : {
            work_value: regular ? num(data.subtotal) : null, gst: num(data.gstAmount), gross: num(data.grossAmount), retention: regular ? num(data.retentionAmount) : null,
            retention_held: regular ? (data.retentionClaimed ? 0 : num(data.retentionAmount)) : null,
            advance_recovered: regular ? num(items(data.advanceDeductions).reduce((sum, entry) => sum + toNumber(entry.amount), 0)) : null,
            net_payable: num(kind === 'Proforma' ? data.payableAmount : data.netPayable),
          }),
          status, stage: text(data.stage), waiting_with: open ? namesIn(data.assignees, person) : [], stage_deadline: deadline, days_left: daysLeft(deadline, today),
        }),
      }];
    };
    return [...underProjects(bills).flatMap((doc) => row(doc, doc.data.isRetentionBill ? 'Retention' : 'Regular')), ...underProjects(proformas).flatMap((doc) => row(doc, 'Proforma'))];
  },
  visible: (viewer) => ({ scope }) =>
    typeof scope.projectId === 'string' && ['View', 'View Log'].every((action) => viewer.can(action, `${SC}.Billing`, scope.projectId as string)),
};

/* ── Fixed deposits, bank guarantees and letters of credit ───────────────────────────────────── */

/*
 * The bank's own FD, BG and LC numbers are not read: an FD number is a bank account number. Each record
 * goes by the reference the app gave it, and a record that quotes a bank number is joined by its id.
 */

const FD = 'Fixed Deposit Management';
const BG = 'Bank Guarantee Management';
const LC = 'Letter of Credit Management';

const CURRENCY = { key: 'currency', label: 'Currency', type: 'text', about: 'Only when it is not rupees. Amounts are then in rupees at the recorded exchange rate, or left out when there is none' } as const;

/** An amount in rupees. A foreign amount with a rate of 1 was imported without its rate. */
function rupees(data: Record<string, unknown>, rateFrom: Record<string, unknown> = data): (value: unknown) => number | null {
  const currency = text(data.currency) ?? 'INR';
  const rate = currency === 'INR' ? 1 : num(rateFrom.exchangeRate);
  return (value) => {
    const amount = num(value);
    return amount === null || !rate || (currency !== 'INR' && rate === 1) ? null : num(amount * rate);
  };
}
const foreign = (value: unknown) => (text(value) === 'INR' ? null : text(value));

/**
 * The FD and LC libraries count days from the server's own clock. This gives them a date as many
 * days from that clock as the real one is from today in India.
 */
function onServerClock(date: string | null, today: string): Date | null {
  const days = daysLeft(date, today);
  if (days === null) return null;
  const found = new Date();
  found.setHours(0, 0, 0, 0);
  found.setDate(found.getDate() + days);
  return found;
}

const fixedDeposits: DataSource = {
  id: 'fixed_deposits',
  module: FD,
  title: 'Fixed deposits',
  about: 'Each fixed deposit: bank, amount, interest, maturity date, and how much is free or already pledged against bank guarantees and letters of credit. Use for "FD maturing", "free FD", "which FDs are assigned".',
  name: 'reference',
  fields: [
    { key: 'reference', label: 'FD reference', type: 'text' },
    { key: 'holder', label: 'FD holder', type: 'text' },
    { key: 'bank', label: 'Bank', type: 'text' },
    { key: 'branch', label: 'Branch', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'purpose', label: 'Purpose', type: 'text' },
    { key: 'principal', label: 'Principal', type: 'money' },
    { key: 'interest_rate', label: 'Interest rate %', type: 'number' },
    { key: 'starts', label: 'Value date', type: 'date' },
    { key: 'maturity_date', label: 'Maturity date', type: 'date' },
    { ...DAYS_LEFT, about: 'Days to maturity, until the FD is closed or renewed; negative when it has matured' },
    { key: 'maturity_amount', label: 'Maturity amount', type: 'money' },
    { key: 'eligible', label: 'Usable as margin', type: 'money' },
    { key: 'bg_used', label: 'Assigned to BGs', type: 'money' },
    { key: 'lc_used', label: 'Assigned to LCs', type: 'money' },
    { key: 'reserved', label: 'Reserved', type: 'money' },
    { key: 'available', label: 'Free to assign', type: 'money', about: 'Only on an FD in force' },
    { key: 'assigned_to', label: 'Assigned to', type: 'list', about: 'Bank guarantee or letter of credit, with the party or project' },
    { key: 'in_force', label: 'In force', type: 'yesno', about: 'Active and not matured' },
    { key: 'auto_renewal', label: 'Auto renewal', type: 'yesno' },
    { key: 'status', label: 'Status', type: 'text' },
    CURRENCY,
  ],
  brief: ['reference', 'bank', 'holder', 'principal', 'maturity_date', 'days_left', 'bg_used', 'lc_used', 'available', 'status'],
  open: (viewer) => viewer.can('View', `${FD}.FD Register`),
  async load(read, today) {
    const [docs, assignments] = await Promise.all([
      read.all('fixedDeposits', [
        'organizationId', 'isDeleted', 'referenceNumber', 'holderName', 'bankName', 'branchName', 'projectName', 'purpose', 'currency', 'principalAmount', 'interestRate', 'valueDate', 'maturityDate',
        'maturityAmount', 'eligibleMarginPercentage', 'eligibleValue', 'autoRenewal', 'status',
      ]),
      read.all('fdAssignments', ['fdId', 'instrumentType', 'partyName', 'projectName', 'assignmentAmount', 'releasedAmount', 'activeAmount', 'status']),
    ]);
    const linked = new Map<string, FDAssignment[]>();
    for (const doc of assignments) {
      const entry = withId<FDAssignment>(doc);
      linked.set(entry.fdId, [...(linked.get(entry.fdId) ?? []), entry]);
    }
    return docs.filter(({ data }) => !data.isDeleted).map(({ id, data }) => {
      const inRupees = rupees(data);
      const matures = day(data.maturityDate);
      // As components/fixed-deposit/register.tsx works them out, from the assignments and not from the totals on the FD.
      const active = (linked.get(id) ?? []).filter((entry) => ACTIVE_ASSIGNMENT_STATUSES.includes(entry.status));
      const held = (linked.get(id) ?? []).filter((entry) => RESERVED_ASSIGNMENT_STATUSES.includes(entry.status));
      const sum = (entries: readonly FDAssignment[]) => entries.reduce((total, entry) => total + assignmentOutstanding(entry), 0);
      const bg = sum(active.filter((entry) => entry.instrumentType === 'BG'));
      const lc = sum(active.filter((entry) => entry.instrumentType === 'LC'));
      const reserved = sum(held);
      const eligible = num(data.eligibleValue) || calculateEligibleValue(num(data.principalAmount) ?? 0, num(data.eligibleMarginPercentage) || 100);
      const available = Math.max(0, eligible - bg - lc - reserved);
      const fd = { status: text(data.status) ?? 'DRAFT', maturityDate: onServerClock(matures, today), eligibleValue: eligible, availableAmount: available } as unknown as FixedDeposit;
      const inForce = isActiveFd(fd);
      return {
        id,
        href: `/fixed-deposit/${id}`,
        scope: { organizationId: data.organizationId },
        values: filled({
          reference: text(data.referenceNumber), holder: text(data.holderName), bank: text(data.bankName), branch: text(data.branchName), project: text(data.projectName), purpose: text(data.purpose),
          principal: inRupees(data.principalAmount), interest_rate: num(data.interestRate), starts: day(data.valueDate), maturity_date: matures,
          days_left: CLOSED_FD_STATUSES.includes(fd.status) ? null : daysLeft(matures, today), maturity_amount: inRupees(data.maturityAmount), eligible: inRupees(eligible),
          bg_used: inRupees(bg), lc_used: inRupees(lc), reserved: inRupees(reserved), available: inForce ? inRupees(available) : null,
          assigned_to: [...active, ...held].map((entry) => [entry.instrumentType, text(entry.partyName) ?? text(entry.projectName)].filter(Boolean).join(': ')),
          in_force: inForce, auto_renewal: flag(data.autoRenewal), status: fdStatusLabel(deriveOperationalStatus(fd)), currency: foreign(data.currency),
        }),
      };
    });
  },
  visible: sameOrganization,
};

const ISSUED_OR_REQUEST = { key: 'kind', label: 'Kind', type: 'text', values: ['Issued', 'Request'], about: 'A request is not issued by the bank yet; it becomes an issued one' } as const;

const bankGuarantees: DataSource = {
  id: 'bank_guarantees',
  module: BG,
  title: 'Bank guarantees',
  about: 'Bank guarantees issued for the projects, and requests not issued yet: beneficiary, amount, expiry and claim dates, margin, status. Use for "BG expiring", "BG for <project>", "BG request status". The status is as recorded: check days_left to see whether the expiry has passed.',
  name: 'reference',
  fields: [
    { key: 'reference', label: 'BG reference', type: 'text' },
    { key: 'bank_bg_no', label: 'BG number given by the bank', type: 'text' },
    ISSUED_OR_REQUEST,
    { key: 'purpose', label: 'Purpose', type: 'text', about: 'Performance, advance, retention, earnest money…' },
    { key: 'beneficiary', label: 'Beneficiary', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'bank', label: 'Bank', type: 'text' },
    { key: 'contract', label: 'Contract reference', type: 'text' },
    { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'issued_on', label: 'Issue date', type: 'date' },
    { key: 'expiry', label: 'Expiry date', type: 'date', about: 'Proposed, on a request' },
    { ...DAYS_LEFT, about: 'Days to the expiry of a guarantee still running; negative when it has expired' },
    { key: 'claim_date', label: 'Claim expiry date', type: 'date' },
    { key: 'claim_days_left', label: 'Days left to claim', type: 'number' },
    { key: 'margin', label: 'Margin required', type: 'money' },
    { key: 'fd_margin', label: 'Margin by FD', type: 'money' },
    { key: 'cash_margin', label: 'Margin in cash', type: 'money' },
    { key: 'auto_extension', label: 'Auto extension clause', type: 'yesno' },
    { key: 'running', label: 'Still running', type: 'yesno', about: 'Issued, and not closed, cancelled or replaced' },
    { key: 'status', label: 'Status', type: 'text' },
    { key: 'requested_by', label: 'Requested by', type: 'text' },
    CURRENCY,
  ],
  brief: ['reference', 'bank_bg_no', 'kind', 'purpose', 'beneficiary', 'project', 'bank', 'amount', 'expiry', 'days_left', 'claim_date', 'status'],
  open: (viewer) => viewer.can('View', `${BG}.BG Register`),
  async load(read, today) {
    const common = [
      'organizationId', 'isDeleted', 'purpose', 'beneficiaryName', 'projectName', 'contractReference', 'currency', 'exchangeRate', 'requiredMarginAmount', 'fdMarginAmount', 'cashMarginAmount',
      'autoExtensionClause', 'status',
    ];
    const [issued, requests] = await Promise.all([
      read.all('bankGuarantees', [...common, 'bankBgNumber', 'internalReferenceNumber', 'requestReference', 'bankName', 'currentAmount', 'issueDate', 'currentExpiryDate', 'currentClaimExpiryDate']),
      read.all('bgRequests', [...common, 'referenceNumber', 'preferredBankName', 'contractNumber', 'requestedAmount', 'proposedExpiryDate', 'proposedClaimExpiryDate', 'requestedByName']),
    ]);
    const row = ({ id, data }: RawDoc, kind: 'Issued' | 'Request'): DataRow => {
      const inRupees = rupees(data);
      const running = kind === 'Issued' && !['CLOSED', 'CANCELLED', 'REPLACED'].includes(String(data.status));
      const expiry = day(data.currentExpiryDate) ?? day(data.proposedExpiryDate);
      const claim = day(data.currentClaimExpiryDate) ?? day(data.proposedClaimExpiryDate);
      return {
        id,
        href: `/bank-guarantee/${id}`,
        scope: { organizationId: data.organizationId },
        values: filled({
          reference: text(data.internalReferenceNumber) ?? text(data.requestReference) ?? text(data.referenceNumber), bank_bg_no: text(data.bankBgNumber), kind, purpose: bgLabel(data.purpose), beneficiary: text(data.beneficiaryName),
          project: text(data.projectName), bank: text(data.bankName) ?? text(data.preferredBankName), contract: text(data.contractReference) ?? text(data.contractNumber),
          amount: inRupees(data.currentAmount ?? data.requestedAmount), issued_on: day(data.issueDate), expiry, days_left: running ? daysLeft(expiry, today) : null, claim_date: claim,
          claim_days_left: running ? daysLeft(claim, today) : null, margin: inRupees(data.requiredMarginAmount), fd_margin: inRupees(data.fdMarginAmount), cash_margin: inRupees(data.cashMarginAmount),
          auto_extension: flag(data.autoExtensionClause), running, status: bgLabel(data.status), requested_by: text(data.requestedByName), currency: foreign(data.currency),
        }),
      };
    };
    // An issued request is the guarantee itself, already in the list.
    return [
      ...issued.filter(({ data }) => !data.isDeleted).map((doc) => row(doc, 'Issued')),
      ...requests.filter(({ data }) => !data.isDeleted && data.status !== 'ISSUED').map((doc) => row(doc, 'Request')),
    ];
  },
  visible: sameOrganization,
};

const lettersOfCredit: DataSource = {
  id: 'letters_of_credit',
  module: LC,
  title: 'Letters of credit',
  about: 'Letters of credit opened for vendors, and requests not opened yet: amount, accepted, paid, outstanding, payment due date, expiry, status. Use for "LC payment due", "LC of <vendor>". The bills drawn under an LC are in lc_bills, its payments in lc_payments, bank limits in bank_limits.',
  name: 'reference',
  fields: [
    { key: 'reference', label: 'LC reference', type: 'text' },
    { key: 'bank_lc_no', label: 'LC number given by the bank', type: 'text' },
    { ...ISSUED_OR_REQUEST, about: 'A request is not opened by the bank yet' },
    { key: 'lc_type', label: 'LC type', type: 'text' },
    { key: 'vendor', label: 'Vendor', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'po_no', label: 'Purchase order number', type: 'text' },
    { key: 'bank', label: 'Bank', type: 'text' },
    { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'accepted', label: 'Bills accepted', type: 'money' },
    { key: 'paid', label: 'Paid', type: 'money' },
    { key: 'outstanding', label: 'Accepted and not paid', type: 'money' },
    { key: 'unused', label: 'Not drawn yet', type: 'money' },
    { key: 'opened_on', label: 'Opening date', type: 'date' },
    { key: 'expiry', label: 'Expiry date', type: 'date', about: 'Of the LC itself; proposed, on a request' },
    { key: 'expiry_days_left', label: 'Days left to expiry', type: 'number', about: 'While the LC is running; negative when it has expired' },
    { key: 'payment_due', label: 'Payment due date', type: 'date' },
    { ...DAYS_LEFT, about: 'Days to the payment due date, only while money is outstanding; negative when overdue' },
    { key: 'payment_status', label: 'Payment due status', type: 'text', about: 'Only while money is outstanding' },
    { key: 'margin', label: 'Margin required', type: 'money' },
    { key: 'status', label: 'Status', type: 'text' },
    { key: 'requested_by', label: 'Requested by', type: 'text' },
    CURRENCY,
  ],
  brief: ['reference', 'bank_lc_no', 'kind', 'vendor', 'project', 'bank', 'amount', 'outstanding', 'payment_due', 'days_left', 'expiry', 'status'],
  open: (viewer) => viewer.can('View', `${LC}.LC Register`),
  async load(read, today) {
    const common = ['organizationId', 'isDeleted', 'lcType', 'vendorName', 'projectName', 'purchaseOrderNumber', 'currency', 'requiredMarginAmount', 'status'];
    const [opened, requests] = await Promise.all([
      read.all('lettersOfCredit', [
        ...common, 'bankLcNumber', 'internalReferenceNumber', 'requestReference', 'bankName', 'exchangeRate', 'openedAmount', 'totalAcceptedAmount', 'totalPaidAmount', 'outstandingAmount', 'unutilizedAmount',
        'openingDate', 'expiryDate', 'expectedDueDate', 'actualDueDate',
      ]),
      read.all('lcRequests', [...common, 'referenceNumber', 'preferredBankName', 'requestedAmount', 'proposedExpiryDate', 'requestedByName']),
    ]);
    const row = ({ id, data }: RawDoc, kind: 'Issued' | 'Request'): DataRow => {
      const inRupees = rupees(data);
      const running = kind === 'Issued' && !['CLOSED', 'CANCELLED'].includes(String(data.status));
      const owed = running && (num(data.outstandingAmount) ?? 0) > 0;
      const due = day(data.actualDueDate) ?? day(data.expectedDueDate);
      const expiry = day(data.expiryDate) ?? day(data.proposedExpiryDate);
      return {
        id,
        href: `/letter-of-credit/${id}`,
        scope: { organizationId: data.organizationId },
        values: filled({
          reference: text(data.internalReferenceNumber) ?? text(data.requestReference) ?? text(data.referenceNumber), bank_lc_no: text(data.bankLcNumber), kind, lc_type: text(data.lcType) ? lcLabel(text(data.lcType)) : null,
          vendor: text(data.vendorName), project: text(data.projectName), po_no: text(data.purchaseOrderNumber), bank: text(data.bankName) ?? text(data.preferredBankName),
          amount: inRupees(data.openedAmount ?? data.requestedAmount), accepted: inRupees(data.totalAcceptedAmount), paid: inRupees(data.totalPaidAmount), outstanding: inRupees(data.outstandingAmount),
          unused: inRupees(data.unutilizedAmount), opened_on: day(data.openingDate), expiry, expiry_days_left: running ? daysLeft(expiry, today) : null,
          payment_due: due, days_left: owed ? daysLeft(due, today) : null, payment_status: owed ? lcLabel(derivePaymentStatus(onServerClock(due, today), num(data.outstandingAmount) ?? 0)) : null,
          margin: inRupees(data.requiredMarginAmount), status: lcLabel(text(data.status)), requested_by: text(data.requestedByName), currency: foreign(data.currency),
        }),
      };
    };
    // An opened request is the LC itself, already in the list.
    return [
      ...opened.filter(({ data }) => !data.isDeleted).map((doc) => row(doc, 'Issued')),
      ...requests.filter(({ data }) => !data.isDeleted && data.status !== 'OPENED').map((doc) => row(doc, 'Request')),
    ];
  },
  visible: sameOrganization,
};

/** The LCs that bills and payments belong to; those of a deleted LC are left out with it. */
async function liveLcs(read: Reader) {
  const docs = await read.all('lettersOfCredit', ['isDeleted', 'internalReferenceNumber', 'requestReference', 'vendorName', 'projectName', 'currency', 'exchangeRate']);
  return new Map(docs.filter(({ data }) => !data.isDeleted).map(({ id, data }) => [id, { ...data, reference: text(data.internalReferenceNumber) ?? text(data.requestReference) } as Record<string, unknown>]));
}

const lcBills: DataSource = {
  id: 'lc_bills',
  module: LC,
  title: 'Bills under letters of credit (hundis)',
  about: 'Each hundi or bill a vendor has drawn under a letter of credit: invoice, amount claimed, accepted and paid, and the date it falls due. Use for "LC bills due", "hundi due this month".',
  name: 'hundi_no',
  fields: [
    { key: 'hundi_no', label: 'Hundi number', type: 'text' },
    { key: 'lc_reference', label: 'LC reference', type: 'text', about: 'The reference in letters_of_credit' },
    { key: 'vendor', label: 'Vendor', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'invoice_no', label: 'Invoice number', type: 'text' },
    { key: 'invoice_date', label: 'Invoice date', type: 'date' },
    { key: 'invoice_amount', label: 'Invoice amount', type: 'money' },
    { key: 'claimed', label: 'Claimed', type: 'money' },
    { key: 'accepted', label: 'Accepted', type: 'money' },
    { key: 'paid', label: 'Paid', type: 'money' },
    { key: 'outstanding', label: 'Still to pay', type: 'money' },
    { key: 'due_date', label: 'Due date', type: 'date' },
    { ...DAYS_LEFT, about: 'Days to the due date, only while money is still to be paid; negative when overdue' },
    { key: 'received_on', label: 'Received on', type: 'date' },
    { key: 'mrr_no', label: 'MRR number', type: 'text' },
    { key: 'status', label: 'Status', type: 'text' },
    CURRENCY,
  ],
  brief: ['hundi_no', 'lc_reference', 'vendor', 'project', 'invoice_no', 'accepted', 'outstanding', 'due_date', 'days_left', 'status'],
  open: (viewer) => viewer.can('View', `${LC}.Hundis & Bills`),
  async load(read, today) {
    const [docs, lcs] = await Promise.all([
      read.all('lcHundis', [
        'organizationId', 'lcId', 'hundiNumber', 'invoiceNumber', 'invoiceDate', 'invoiceAmount', 'currency', 'claimedAmount', 'acceptedAmount', 'paidAmount', 'approvedDueDate', 'calculatedDueDate',
        'receiptDate', 'mrrNumber', 'status',
      ]),
      liveLcs(read),
    ]);
    return docs.flatMap(({ id, data }) => {
      const lc = lcs.get(String(data.lcId));
      if (!lc) return [];
      const inRupees = rupees(data, lc);
      const outstanding = Math.max(0, (num(data.acceptedAmount) ?? 0) - (num(data.paidAmount) ?? 0));
      const due = day(data.approvedDueDate) ?? day(data.calculatedDueDate);
      return [{
        id,
        href: '/letter-of-credit/hundis',
        scope: { organizationId: data.organizationId },
        values: filled({
          hundi_no: text(data.hundiNumber), lc_reference: text(lc.reference), vendor: text(lc.vendorName), project: text(lc.projectName), invoice_no: text(data.invoiceNumber), invoice_date: day(data.invoiceDate),
          invoice_amount: inRupees(data.invoiceAmount), claimed: inRupees(data.claimedAmount), accepted: inRupees(data.acceptedAmount), paid: inRupees(data.paidAmount), outstanding: inRupees(outstanding),
          due_date: due, days_left: outstanding > 0 ? daysLeft(due, today) : null, received_on: day(data.receiptDate), mrr_no: text(data.mrrNumber), status: lcLabel(text(data.status)),
          currency: foreign(data.currency),
        }),
      }];
    });
  },
  visible: sameOrganization,
};

const lcPayments: DataSource = {
  id: 'lc_payments',
  module: LC,
  title: 'Payments under letters of credit',
  about: 'Payments made to the bank against letters of credit, with bank charges and the UTR. Use for "was the LC of <vendor> paid", "LC payments this month". What is still to be paid is in letters_of_credit and lc_bills.',
  name: 'reference',
  fields: [
    { key: 'reference', label: 'UTR or transaction number', type: 'text' },
    { key: 'lc_reference', label: 'LC reference', type: 'text', about: 'The reference in letters_of_credit' },
    { key: 'hundi_no', label: 'Hundi number', type: 'text', about: 'Empty for a payment on the LC as a whole' },
    { key: 'vendor', label: 'Vendor', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'due_date', label: 'Due date', type: 'date' },
    { key: 'paid_on', label: 'Payment date', type: 'date' },
    { key: 'paid', label: 'Paid', type: 'money' },
    { key: 'charges', label: 'Bank charges with GST', type: 'money' },
    { key: 'net_debit', label: 'Total debited', type: 'money' },
    { key: 'status', label: 'Status', type: 'text' },
    CURRENCY,
  ],
  brief: ['reference', 'lc_reference', 'hundi_no', 'vendor', 'project', 'paid_on', 'paid', 'net_debit', 'status'],
  open: (viewer) => viewer.can('View', `${LC}.Payment Processing`),
  async load(read) {
    const [docs, lcs] = await Promise.all([
      read.all('lcPayments', [
        'organizationId', 'lcId', 'hundiNumber', 'vendorName', 'projectName', 'dueDate', 'paymentDate', 'paidAmount', 'bankCommission', 'gstAmount', 'otherCharges', 'netDebitAmount', 'utrNumber',
        'transactionReference', 'status',
      ]),
      liveLcs(read),
    ]);
    return docs.flatMap(({ id, data }) => {
      const lc = lcs.get(String(data.lcId));
      if (!lc) return [];
      const inRupees = rupees(lc);
      return [{
        id,
        href: '/letter-of-credit/payments',
        scope: { organizationId: data.organizationId },
        values: filled({
          reference: text(data.utrNumber) ?? text(data.transactionReference), lc_reference: text(lc.reference), hundi_no: text(data.hundiNumber), vendor: text(data.vendorName), project: text(data.projectName),
          due_date: day(data.dueDate), paid_on: day(data.paymentDate), paid: inRupees(data.paidAmount),
          charges: inRupees((num(data.bankCommission) ?? 0) + (num(data.gstAmount) ?? 0) + (num(data.otherCharges) ?? 0)), net_debit: inRupees(data.netDebitAmount), status: lcLabel(text(data.status)),
          currency: foreign(lc.currency),
        }),
      }];
    });
  },
  visible: sameOrganization,
};

/** The choices of the limit forms in the BG and LC settings. */
const LIMIT_TYPE: Record<string, string> = { BG: 'Bank guarantee limit', LC: 'Letter of credit limit', COMBINED_BG_LC: 'Combined BG and LC limit', TEMPORARY: 'Temporary limit' };

const bankLimits: DataSource = {
  id: 'bank_limits',
  module: LC,
  title: 'Bank limits for LCs and BGs',
  about: 'The limits banks have sanctioned for letters of credit and bank guarantees: used, reserved and available. Use for "LC limit available", "BG limit of <bank>".',
  name: 'bank',
  fields: [
    { key: 'bank', label: 'Bank', type: 'text' },
    { key: 'limit_type', label: 'Limit type', type: 'text', values: Object.values(LIMIT_TYPE) },
    { key: 'only_for', label: 'Only for', type: 'text', about: 'The project or beneficiary a limit is tied to; empty on a general one' },
    { key: 'sanctioned', label: 'Sanctioned', type: 'money' },
    { key: 'temporary', label: 'Temporary addition', type: 'money' },
    { key: 'used', label: 'Used', type: 'money' },
    { key: 'reserved', label: 'Reserved', type: 'money' },
    { key: 'available', label: 'Available', type: 'money' },
    { key: 'valid_until', label: 'Valid until', type: 'date' },
    { ...DAYS_LEFT, about: 'Days until the limit has to be renewed; negative when it has lapsed' },
    { key: 'status', label: 'Status', type: 'text', values: ['Active', 'Expired', 'On Hold'] },
  ],
  brief: ['bank', 'limit_type', 'only_for', 'sanctioned', 'used', 'reserved', 'available', 'valid_until', 'status'],
  open: (viewer) => [LC, BG].some((module) => viewer.can('View', `${module}.Settings`) || viewer.can('View', `${module}.Dashboard`)),
  async load(read, today) {
    const docs = await read.all('bankLimits', [
      'organizationId', 'bankName', 'limitType', 'projectName', 'beneficiaryName', 'sanctionedAmount', 'temporaryLimit', 'utilizedAmount', 'reservedAmount', 'availableAmount', 'validityDate', 'status',
    ]);
    return docs.map(({ id, data }) => {
      const until = day(data.validityDate);
      const [sanctioned, temporary, used, reserved] = [data.sanctionedAmount, data.temporaryLimit, data.utilizedAmount, data.reservedAmount].map((value) => num(value) ?? 0) as [number, number, number, number];
      return {
        id,
        href: data.limitType === 'BG' ? '/bank-guarantee' : '/letter-of-credit',
        scope: { organizationId: data.organizationId, type: data.limitType },
        values: filled({
          bank: text(data.bankName), limit_type: LIMIT_TYPE[String(data.limitType)] ?? null, only_for: text(data.projectName) ?? text(data.beneficiaryName), sanctioned, temporary, used, reserved,
          available: num(data.availableAmount) ?? calculateAvailableLimit(sanctioned, temporary, used, reserved), valid_until: until, days_left: daysLeft(until, today),
          status: text(data.status) ? lcLabel(text(data.status)) : null,
        }),
      };
    });
  },
  // Either Settings page lists every limit; a dashboard shows the limits of its own module.
  visible(viewer) {
    const all = [LC, BG].some((module) => viewer.can('View', `${module}.Settings`));
    const types = [...(viewer.can('View', `${LC}.Dashboard`) ? ['LC', 'COMBINED_BG_LC', 'TEMPORARY'] : []), ...(viewer.can('View', `${BG}.Dashboard`) ? ['BG', 'COMBINED_BG_LC'] : [])];
    return (row) => row.scope.organizationId === viewer.organizationId && (all || types.includes(String(row.scope.type)));
  },
};

/* ── Vendor Management ───────────────────────────────────────────────────────────────────────── */

const vendors: DataSource = {
  id: 'vendors',
  module: 'Vendor Management',
  title: 'Vendors',
  about: 'The vendor list: name, category and whether the vendor is active. Contact, tax and bank details are only in Vendor Management itself.',
  name: 'vendor',
  fields: [
    { key: 'vendor', label: 'Vendor', type: 'text' },
    { key: 'category', label: 'Category', type: 'text', values: VENDOR_CATEGORIES },
    { key: 'status', label: 'Status', type: 'text', values: VENDOR_STATUSES },
  ],
  brief: ['vendor', 'category', 'status'],
  open: (viewer) => viewer.can('View', 'Vendor Management.Vendors'),
  async load(read) {
    const docs = await read.all('vendors', ['vendorName', 'category', 'status']);
    return docs.map(({ id, data }) => ({
      id,
      href: '/vendor-management/vendors',
      scope: {},
      values: filled({ vendor: text(data.vendorName), category: text(data.category), status: text(data.status) }),
    }));
  },
  visible: (viewer) => () => viewer.can('View', 'Vendor Management.Vendors'),
};

export const BILLING_SOURCES: readonly DataSource[] = [
  clientBills, clientReceipts, clientRetention, reconEntries, raBills, workOrders, subcontractorBills, fixedDeposits, bankGuarantees, lettersOfCredit, lcBills, lcPayments, bankLimits, vendors,
];
