import 'server-only';

/**
 * Read models for the Bill Tracking API: register pages, bill detail, dashboard and reports.
 *
 * Each loads the caller's in-scope bills for the selected FY once, on the server, and hands them to
 * the pure report engine. The response carries only what the screen shows — a page of rows plus
 * totals over the whole filtered set — so "436 bills | Net ₹12.95 Cr | Outstanding ₹7.85 Cr" is a
 * real query total, not the sum of the 25 rows on screen.
 */

import { addDays, billLedger, effectiveDeductions, financialYearOf, financialYearRange, isoWeekOf, ledgerBetween, monthKeyOf } from '../calculations.ts';
import { isEnabledForProject } from '../categories.ts';
import { canBeCertified, certificationSummary, certificationTotals, compareCertification, isNoteType, notesByInvoice, receiptBlockReason, type CertificationSummary } from '../certification.ts';
import { isInvolved, isMyTask, isNamedInWorkflow, markUnraised } from '../workflow.ts';
import { sumBy, sumMoney } from '../money.ts';
import {
  ageingReport,
  billAgeingBucket,
  billAgeingDays,
  billAsOf,
  billedOnly,
  billTotals,
  collectionLines,
  dashboardKpis,
  deductionReport,
  exceptionItems,
  exceptionSummary,
  filterBills,
  financialYearWeeks,
  forecastItems,
  forecastWindows,
  groupBills,
  isOpen,
  isProforma,
  monthlyFlow,
  monthsBetween,
  monthsOfEveryYear,
  releasesInView,
  monthlySummary,
  OUTSTANDING_CHIPS,
  paginate,
  retentionReport,
  retentionStillHeld,
  sortBills,
  sumMonthlyRows,
  targetPerformance,
  commitmentMissed,
  BILL_SORT_KEYS,
  type BillFilters,
  type BillSortKey,
  type GroupDimension,
  type GroupRow,
  type OutstandingChip,
  type ReportContext,
} from '../reports.ts';
import { retentionBifurcation, retentionSource } from '../retention.ts';
import {
  AGEING_BASES,
  PAYMENT_STATUSES,
  TRANSACTION_TYPES,
  type AgeingBasis,
  type Bill,
  type BillActivity,
  type BillCollection,
  type BillComment,
  type BillDocument,
  type BillFollowUp,
  type BillTrackingConfig,
  type BillTrackingSettings,
  type CollectionTarget,
  type RetentionRelease,
} from '../types.ts';
import { deductionTypesByProject, projectDeductionTypes } from '../deduction-types.ts';
import { certificationRuleBase } from './certification';
import { BtError, db, type BtContext, type BtResource } from './context';
import { BT_COLLECTIONS, loadBill, loadBillsById, loadClients, loadConfig, loadGstSetup, loadProjects, loadScopedBills, loadScopedDocs, loadScopedNotes, loadUsers } from './store';

/* ── filters from the URL ────────────────────────────────────────────────── */

const list = (params: URLSearchParams, key: string) =>
  params
    .getAll(key)
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter(Boolean);

/** Values that may hold a comma themselves (a DGM office, a sub category): one per parameter, never split. */
const whole = (params: URLSearchParams, key: string) => params.getAll(key).map((value) => value.trim()).filter(Boolean);

const oneOf = <T extends string>(values: readonly T[], candidates: string[]): T[] => candidates.filter((value): value is T => (values as readonly string[]).includes(value));
const dateParam = (params: URLSearchParams, key: string) => {
  const value = params.get(key);
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
};
const numberParam = (params: URLSearchParams, key: string) => {
  const value = params.get(key);
  if (value === null || value === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
};

export function parseFilters(params: URLSearchParams, today: string): BillFilters & { asOf: string } {
  const fy = params.get('fy');
  return {
    financialYear: fy === 'all' ? undefined : fy && /^\d{4}-\d{2}$/.test(fy) ? fy : financialYearOf(today),
    from: dateParam(params, 'from'),
    to: dateParam(params, 'to'),
    projectIds: list(params, 'project'),
    clientIds: list(params, 'client'),
    dgmOffices: whole(params, 'dgm'),
    billTypeNames: whole(params, 'billType'),
    categories: list(params, 'category'),
    transactionTypes: oneOf(TRANSACTION_TYPES, list(params, 'txn')),
    paymentStatuses: oneOf(PAYMENT_STATUSES, list(params, 'payment')),
    // Any step id (the workflow's steps are configured), checked only for shape.
    workflowStatuses: list(params, 'workflow').filter((id) => /^[a-z][a-z0-9_]{1,39}$/.test(id)),
    ageingBucket: params.get('ageing') || undefined,
    ageingBasis: oneOf(AGEING_BASES, list(params, 'basis'))[0],
    outstandingMin: numberParam(params, 'min'),
    outstandingMax: numberParam(params, 'max'),
    targetWeek: params.get('targetWeek') || undefined,
    ownerId: params.get('owner') || undefined,
    search: params.get('q')?.slice(0, 120) || undefined,
    outstandingOnly: params.get('open') === '1',
    chips: oneOf(OUTSTANDING_CHIPS, list(params, 'chip')) as OutstandingChip[],
    taxableOrAdvance: params.get('marker') || undefined,
    raised: params.get('raised') === '1' ? true : params.get('raised') === '0' ? false : undefined,
    billIds: list(params, 'ids'),
    asOf: dateParam(params, 'asOf') ?? today,
  };
}

const reportContext = (config: BillTrackingConfig, asOf: string): ReportContext => ({ asOf, settings: config.settings });

interface Loaded {
  config: BillTrackingConfig;
  filters: ReturnType<typeof parseFilters>;
  context: ReportContext;
  /** Every bill the caller may see for this, whatever year it is of. */
  every: Bill[];
  /** The chosen financial year's. */
  all: Bill[];
  /** Those the filters match. */
  bills: Bill[];
  /** Those the filters match in any year: a receipt, or the money owed today, has no regard for the bill's year. */
  anyYear: Bill[];
  /**
   * The raised bills what is owed is read over: `anyYear`, or the chosen year's where Settings has the
   * balances follow the year.
   */
  position: Bill[];
}

/** The bills as the reports read them: as on the date asked for, those not yet raised marked so. */
function asRead(stored: readonly Bill[], config: BillTrackingConfig, asOf: string, today: string): Bill[] {
  const marked = markUnraised(stored, config.settings);
  return asOf < today ? marked.flatMap((bill) => billAsOf(bill, asOf, config.settings.tolerance) ?? []) : marked;
}

function arrange(config: BillTrackingConfig, filters: ReturnType<typeof parseFilters>, every: Bill[], params: URLSearchParams): Loaded {
  const context = reportContext(config, filters.asOf);
  if (params.get('pi') === '1') filters.piMarker = config.settings.piMarker;
  const flaw = params.get('check');
  const suspects = flaw ? new Set(dataQualityIds(every, config, flaw)) : null;
  const all = filters.financialYear ? every.filter((bill) => bill.financialYear === filters.financialYear) : every;
  const pick = (bills: Bill[], by: BillFilters) => filterBills(suspects ? bills.filter((bill) => suspects.has(bill.id)) : bills, by, context);
  const bills = pick(all, filters);
  const anyYear = pick(every, { ...filters, financialYear: undefined, from: undefined, to: undefined });
  return { config, filters, context, every, all, bills, anyYear, position: billedOnly(config.settings.balancesAllYears === false ? bills : anyYear) };
}

/**
 * Loads the bills the caller may see under this permission and applies the URL filters. Every year is
 * read once: a year of bills is a few hundred documents, and what is owed, what came in this month and
 * the retention still held all reach back past the year chosen.
 */
async function load(btContext: BtContext, params: URLSearchParams, permission: [BtResource, string]): Promise<Loaded> {
  const filters = parseFilters(params, btContext.today);
  // Settings and bills do not depend on each other: one round trip, not two.
  const [config, stored] = await Promise.all([loadConfig(btContext.organizationId), loadScopedBills({ organizationId: btContext.organizationId, scope: btContext.scopeFor(...permission) })]);
  return arrange(config, filters, asRead(stored, config, filters.asOf, btContext.today), params);
}

/** The releases recorded by the date asked for, on the projects this permission covers. */
const loadReleases = async (btContext: BtContext, permission: [BtResource, string], asOf: string): Promise<RetentionRelease[]> =>
  (await loadScopedDocs<RetentionRelease>(BT_COLLECTIONS.retention, { organizationId: btContext.organizationId, scope: btContext.scopeFor(...permission) })).filter((release) => release.status === 'active' && release.releaseDate <= asOf);

/* ── lookups ─────────────────────────────────────────────────────────────── */

export async function lookups(context: BtContext) {
  // Only the projects need the settings (their billing profiles); the rest load alongside.
  const configured = loadConfig(context.organizationId).then(async (config) => ({ config, projects: await loadProjects(context, config.projectProfiles) }));
  const [{ config, projects }, clients, users, gstSetup] = await Promise.all([configured, loadClients(), loadUsers(), loadGstSetup()]);
  const resources = ['Dashboard', 'Bills', 'Collections', 'Retention', 'Follow-ups', 'Targets', 'Import', 'Reports', 'Settings'] as const;
  const actions = ['View', 'Add', 'Edit', 'Submit', 'Delete', 'Verify', 'Approve', 'Raise', 'Override Status', 'Edit After Approval', 'Certify', 'Cancel', 'Hold Unallocated', 'Manage', 'Import', 'Rollback', 'Export', 'Close Month'];
  const permissions: Record<string, string[]> = {};
  // Rights held on some projects only: the screens offer an action on a bill just where it is allowed.
  const onProjects: Record<string, Record<string, string[]>> = {};
  for (const resource of resources) {
    permissions[resource] = actions.filter((action) => context.can(resource, action));
    for (const action of permissions[resource]) {
      const allowed = context.scopeFor(resource, action);
      if (allowed && (context.scope === null || allowed.length < context.scope.length)) (onProjects[resource] ??= {})[action] = allowed;
    }
  }
  return {
    config,
    projects,
    clients,
    users,
    gstSetup: { ...gstSetup, registrations: gstSetup.registrations.filter((registration) => registration.active) },
    dgmOffices: [...new Set(config.projectProfiles.map((profile) => profile.dgmOffice).filter((value): value is string => Boolean(value)))].sort(),
    permissions,
    onProjects,
    allProjects: context.scope === null,
    today: context.today,
    currentFy: financialYearOf(context.today),
    user: { id: context.userId, name: context.userName },
    // Named on a workflow stage: the register offers "Waiting for me"; `workflowOnly` = that is all they see.
    workflowAssigned: isNamedInWorkflow(config.settings, context.userId),
    workflowOnly: context.workflowOnly,
  };
}

/* ── register ────────────────────────────────────────────────────────────── */

export interface BillRow extends Bill {
  ageingDays: number;
  ageingBucket: string;
  overdue: boolean;
  commitmentMissed: boolean;
}

const withAgeing = (bill: Bill, context: ReportContext, basis?: AgeingBasis): BillRow => ({
  ...bill,
  ageingDays: billAgeingDays(bill, context, basis),
  ageingBucket: isOpen(bill) ? billAgeingBucket(bill, context, basis).label : '',
  overdue: isOpen(bill) && Boolean(bill.dueDate) && (bill.dueDate as string) < context.asOf,
  commitmentMissed: commitmentMissed(bill, context.asOf),
});

/** Bulky arrays the register does not show are dropped from list responses. */
const slim = (row: BillRow): BillRow => ({ ...row, searchTokens: [], dueDateRevisions: undefined });

export interface CertificationRow extends BillRow {
  cert: CertificationSummary;
}

export const CERTIFICATION_FILTERS = ['awaiting', 'certified', 'matched', 'pending'] as const;
/**
 * Sorts the certification views add to the register's own. `raisedNet` is the bill as raised (once
 * certified, `netReceivable` is the certified deductions' net); `pendingGross` is "Note to raise", the
 * taxable + GST a note must still adjust — `pendingNet`, that column's earlier key, sorts the same,
 * so links and saved views keep working.
 */
const CERTIFICATION_SORT_KEYS = ['certifiedDate', 'certifiedNet', 'variance', 'raisedNet', 'pendingGross', 'pendingNet'] as const;

const certificationFilter = (summary: CertificationSummary, filter: string | null): boolean => {
  if (filter === 'awaiting') return summary.state === 'not_certified';
  if (filter === 'certified') return summary.state !== 'not_certified';
  if (filter === 'matched') return summary.state === 'matched';
  if (filter === 'pending') return summary.state === 'adjustment_pending';
  return true;
};

/**
 * Each bill the client certifies, with its certification state (notes come from every year). One
 * certified while Settings still had it certified stays listed after the setting narrows.
 */
async function withCertification(context: BtContext, bills: readonly Bill[], settings: BillTrackingSettings) {
  const notes = notesByInvoice(await loadScopedNotes(context));
  return bills.filter((bill) => canBeCertified(bill, settings) || (bill.certification && !bill.isDeleted)).map((bill) => ({ bill, summary: certificationSummary(bill, notes.get(bill.id) ?? [], settings.tolerance) }));
}

async function listCertification(context: BtContext, params: URLSearchParams, loaded: Loaded) {
  const { bills, context: rc, filters, config } = loaded;
  const rows = (await withCertification(context, billedOnly(bills), config.settings)).filter(({ summary }) => certificationFilter(summary, params.get('cert')));
  const direction = params.get('dir') === 'asc' ? 1 : -1;
  const requested = params.get('sort') ?? '';
  let sorted: typeof rows;
  if ((CERTIFICATION_SORT_KEYS as readonly string[]).includes(requested)) {
    const value = ({ bill, summary }: (typeof rows)[number]): string | number => {
      if (requested === 'certifiedDate') return bill.certification?.certifiedDate ?? '';
      if (requested === 'certifiedNet') return summary.certifiedNet ?? Number.NEGATIVE_INFINITY;
      if (requested === 'variance') return summary.variance ?? 0;
      if (requested === 'raisedNet') return summary.raisedNet;
      // The note to raise, by size: a credit note sorts with a debit note of the same amount.
      return Math.abs(summary.pendingGross ?? 0);
    };
    sorted = [...rows].sort((a, b) => {
      const x = value(a);
      const y = value(b);
      const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return order * direction || b.bill.billDate.localeCompare(a.bill.billDate);
    });
  } else {
    const key = (BILL_SORT_KEYS as readonly string[]).includes(requested) ? (requested as BillSortKey) : 'billDate';
    const order = new Map(sortBills(rows.map((row) => row.bill), key, direction === 1 ? 'asc' : 'desc', rc, filters.ageingBasis).map((bill, index) => [bill.id, index]));
    sorted = [...rows].sort((a, b) => (order.get(a.bill.id) ?? 0) - (order.get(b.bill.id) ?? 0));
  }
  // `all=1` (an export) takes every row, whatever page the screen is on.
  const page = paginate(sorted, Number(params.get('page')) || 1, Number(params.get('pageSize')) || 25, params.get('all') === '1');
  return {
    ...page,
    rows: page.rows.map(({ bill, summary }): CertificationRow => ({ ...slim(withAgeing(bill, rc, filters.ageingBasis)), cert: summary })),
    totals: billTotals(rows.map((row) => row.bill)),
    certificationTotals: certificationTotals(rows.map((row) => row.summary)),
    asOf: rc.asOf,
  };
}

/**
 * Bills waiting for the caller at their next stage — named on it, or (with nobody named) holding its
 * permission on the bill's project. Named bills come from every project: being named is the access.
 */
async function loadMine(btContext: BtContext, params: URLSearchParams): Promise<Loaded> {
  const config = await loadConfig(btContext.organizationId);
  const filters = parseFilters(params, btContext.today);
  const everything = await loadScopedBills({ organizationId: btContext.organizationId, scope: null });
  const actor = { userId: btContext.userId, can: (resource: string, action: string, projectId?: string) => btContext.can(resource as Parameters<BtContext['can']>[0], action, projectId) };
  return arrange(config, filters, asRead(everything, config, filters.asOf, btContext.today).filter((bill) => isMyTask(bill, config.settings, actor)), params);
}

export async function listBills(context: BtContext, params: URLSearchParams) {
  const mine = params.get('mine') === '1' || context.workflowOnly;
  if (!mine) context.require('Bills', 'View');
  const loaded = mine ? await loadMine(context, params) : await load(context, params, ['Bills', 'View']);
  const view = params.get('view');
  if (view === 'certified' || view === 'compare') return listCertification(context, params, loaded);
  const { bills, context: rc, filters } = loaded;
  const sortKey = (BILL_SORT_KEYS as readonly string[]).includes(params.get('sort') ?? '') ? (params.get('sort') as BillSortKey) : 'billDate';
  const direction = params.get('dir') === 'asc' ? 'asc' : 'desc';
  const sorted = sortBills(bills, sortKey, direction, rc, filters.ageingBasis);
  // `all=1` (an export) takes every row, whatever page the screen is on.
  const page = paginate(sorted, Number(params.get('page')) || 1, Number(params.get('pageSize')) || 25, params.get('all') === '1');
  return {
    ...page,
    rows: page.rows.map((bill) => slim(withAgeing(bill, rc, filters.ageingBasis))),
    totals: billTotals(bills),
    asOf: rc.asOf,
  };
}

/** Open bills for a receipt allocation picker: search across the FY-independent book. */
export async function openBillsForAllocation(context: BtContext, params: URLSearchParams) {
  context.require('Collections', 'Add');
  const [config, all] = await Promise.all([loadConfig(context.organizationId), loadScopedBills({ organizationId: context.organizationId, scope: context.scopeFor('Collections', 'Add') })]);
  const rc = reportContext(config, context.today);
  const filters: BillFilters = { search: params.get('q') || undefined, projectIds: list(params, 'project'), clientIds: list(params, 'client'), billIds: list(params, 'ids') };
  // `against`: the open credit notes raised against these invoices (a negative balance) — the receipt
  // form sets them off beside their invoice, so the client's payment (invoice less credit note)
  // allocates in full. A debit note's balance is owed on top, so it is not offered here.
  const against = list(params, 'against');
  const bills = against.length
    ? all.filter((bill) => bill.againstBillId && against.includes(bill.againstBillId) && isNoteType(bill.transactionType) && isOpen(bill) && bill.outstandingAmount < 0)
    : filterBills(all, filters, rc).filter((bill) => isOpen(bill) || filters.billIds?.includes(bill.id));
  return sortBills(bills, 'billDate', 'asc', rc)
    .slice(0, 200)
    .map((bill) => ({ id: bill.id, transactionType: bill.transactionType, againstBillId: bill.againstBillId, billSerialNumber: bill.billSerialNumber, gstInvoiceNumber: bill.gstInvoiceNumber, billDate: bill.billDate, projectId: bill.projectId, projectNameSnapshot: bill.projectNameSnapshot, clientNameSnapshot: bill.clientNameSnapshot, netReceivable: bill.netReceivable, totalReceived: bill.totalReceived, outstandingAmount: bill.outstandingAmount, paymentStatus: bill.paymentStatus, isRetentionBill: bill.isRetentionBill, receiptBlock: receiptBlockReason(bill, config.settings) }));
}

/**
 * Invoices of one project that a credit or debit note can be raised against — any payment status
 * (fully paid invoices get credit notes too), never another note.
 */
export async function invoicesForNote(context: BtContext, params: URLSearchParams) {
  const projectId = params.get('project');
  if (!projectId) return [];
  context.require('Bills', 'View', projectId);
  const snapshot = await db().collection(BT_COLLECTIONS.bills).where('organizationId', '==', context.organizationId).where('projectId', '==', projectId).where('isDeleted', '==', false).get();
  const search = params.get('q')?.trim().toLowerCase();
  const bills = snapshot.docs.map((doc) => ({ ...(doc.data() as Bill), id: doc.id }));
  // A note rule takes a debit note's deductions of its invoice plus the notes against it, less what they
  // already hold; the form previews that, so each invoice comes with its deductions and its notes'.
  const notes = notesByInvoice(bills);
  const invoices = bills.filter((bill) => bill.transactionType !== 'credit_note' && bill.transactionType !== 'debit_note' && bill.id !== params.get('exclude'));
  const listed = invoices
    .filter((bill) => !search || [bill.gstInvoiceNumber, bill.billSerialNumber, bill.description, bill.billTypeName].some((value) => value?.toLowerCase().includes(search)))
    .sort((a, b) => b.billDate.localeCompare(a.billDate))
    .slice(0, 200);
  // The note's own invoice is always there, however old, so editing the note keeps its link.
  const include = invoices.find((bill) => bill.id === params.get('include'));
  if (include && !listed.includes(include)) listed.push(include);
  return listed.map((bill) => ({
    id: bill.id,
    billSerialNumber: bill.billSerialNumber,
    gstInvoiceNumber: bill.gstInvoiceNumber,
    billDate: bill.billDate,
    description: bill.description,
    billTypeId: bill.billTypeId,
    billTypeName: bill.billTypeName,
    billCategory: bill.billCategory,
    taxableAmount: bill.taxableAmount,
    gstAmount: bill.gstAmount,
    gstType: bill.gstType,
    gstPercent: bill.gstPercent,
    cgstAmount: bill.cgstAmount,
    sgstAmount: bill.sgstAmount,
    igstAmount: bill.igstAmount,
    grossAmount: bill.grossAmount,
    netReceivable: bill.netReceivable,
    certified: Boolean(bill.certification),
    // The deductions that apply: the certified ones once the client has certified the invoice.
    deductions: effectiveDeductions(bill),
    notes: (notes.get(bill.id) ?? [])
      .filter((note) => note.againstBillId === bill.id)
      .map((note) => ({ id: note.id, transactionType: note.transactionType, gstInvoiceNumber: note.gstInvoiceNumber, billSerialNumber: note.billSerialNumber, billDate: note.billDate, createdAt: note.createdAt, taxableAmount: note.taxableAmount, gstAmount: note.gstAmount, deductions: note.deductions ?? [], certification: note.certification ? { deductions: note.certification.deductions, taxableAmount: note.certification.taxableAmount, grossAmount: note.certification.grossAmount } : undefined })),
  }));
}

/* ── bill detail ─────────────────────────────────────────────────────────── */

export async function billDetail(context: BtContext, billId: string) {
  const firestore = db();
  const byBill = (collection: string) => firestore.collection(collection).where('billId', '==', billId).get();
  // The bill's records load alongside the bill and the settings — one round trip instead of three.
  // Nothing is returned until access to the bill is settled below.
  const related = Promise.all([
    firestore.collection(BT_COLLECTIONS.collections).where('billIds', 'array-contains', billId).get(),
    byBill(BT_COLLECTIONS.followUps),
    byBill(BT_COLLECTIONS.comments),
    byBill(BT_COLLECTIONS.documents),
    byBill(BT_COLLECTIONS.activity),
    firestore.collection(BT_COLLECTIONS.retention).where('againstBillId', '==', billId).get(),
    firestore.collection(BT_COLLECTIONS.retention).where('retentionBillId', '==', billId).get(),
    firestore.collection(BT_COLLECTIONS.bills).where('againstBillId', '==', billId).get(),
    // A debit note's certification is settled by notes against its invoice that name it.
    firestore.collection(BT_COLLECTIONS.bills).where('adjustsNoteId', '==', billId).get(),
  ]);
  related.catch(() => undefined);
  // Scope is checked here rather than in loadBill, because it needs the settings that load alongside.
  const [config, bill] = await Promise.all([loadConfig(context.organizationId), loadBill(context, billId, { includeDeleted: true, allow: () => true })]);
  // Anyone named on this bill's workflow may open it, whatever their project grants or Bills · View.
  if (!isInvolved(bill, config.settings, context.userId)) {
    context.require('Bills', 'View', bill.projectId);
  }
  const rc = reportContext(config, context.today);
  // A note's retention lands in its invoice's slabs; the invoice is read alongside the records.
  const invoiceRead = bill.againstBillId && isNoteType(bill.transactionType) ? loadBillsById(context, [bill.againstBillId]) : Promise.resolve([]);
  // A balance debit note the client certifies: what its certified rule lines are taken of besides itself.
  const certifiable = canBeCertified(bill, config.settings) || Boolean(bill.certification);
  const ruleBaseRead = certifiable ? certificationRuleBase(context, bill, projectDeductionTypes(config, bill.projectId)) : Promise.resolve(undefined);
  const [[collections, followUps, comments, documents, activity, retentionByBill, retentionReleases, notes, settling], [invoice], ruleBase] = await Promise.all([related, invoiceRead, ruleBaseRead]);
  const docs = <T>(snapshot: FirebaseFirestore.QuerySnapshot) => snapshot.docs.map((doc) => ({ ...(doc.data() as T), id: doc.id }));
  const releases = [...docs<RetentionRelease>(retentionByBill), ...docs<RetentionRelease>(retentionReleases)].filter((release, index, all) => all.findIndex((other) => other.id === release.id) === index);
  const live = (snapshot: FirebaseFirestore.QuerySnapshot) => docs<Bill>(snapshot).filter((note) => !note.isDeleted && (note as Bill & { organizationId?: string }).organizationId === context.organizationId);
  // An invoice's notes are those against it; a debit note's, those settling its certification.
  const liveNotes = bill.transactionType === 'debit_note' ? live(settling) : live(notes);
  return {
    bill: withAgeing(markUnraised([bill], config.settings)[0], rc),
    ledger: billLedger(bill),
    collections: docs<BillCollection>(collections).map((entry) => withinView(entry, (allocation) => allocation.billId === billId || context.inScope(allocation.projectId))).sort((a, b) => b.receiptDate.localeCompare(a.receiptDate)),
    followUps: docs<BillFollowUp>(followUps).sort((a, b) => b.followUpDate.localeCompare(a.followUpDate) || b.createdAt.localeCompare(a.createdAt)),
    comments: docs<BillComment>(comments).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    documents: docs<BillDocument>(documents).filter((document) => !document.isDeleted).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt)),
    activity: docs<BillActivity>(activity).sort((a, b) => b.at.localeCompare(a.at)),
    retention: releases.sort((a, b) => b.releaseDate.localeCompare(a.releaseDate)),
    // Raised vs notes vs the client's certification — null for a bill the client does not certify.
    certification: certifiable ? compareCertification(bill, liveNotes, config.settings.tolerance) : null,
    // For a balance debit note: the invoice plus the notes before it, under the rule's heads.
    certificationRuleBase: ruleBase ?? null,
    // Credit / debit notes raised against this invoice, or settling this debit note (live ones only).
    notes: liveNotes
      .slice()
      .sort((a, b) => a.billDate.localeCompare(b.billDate))
      // Deductions too: the invoice's Retention tab shows what its notes hold.
      .map((note) => ({ id: note.id, transactionType: note.transactionType, billSerialNumber: note.billSerialNumber, gstInvoiceNumber: note.gstInvoiceNumber, billDate: note.billDate, taxableAmount: note.taxableAmount, gstAmount: note.gstAmount, grossAmount: note.grossAmount, netReceivable: note.netReceivable, deductions: note.deductions ?? [], outsideCertification: note.outsideCertification, adjustsNoteRef: note.adjustsNoteRef })),
    // For a note: just what decides which of its invoice's retention slabs the note lands in — the
    // certified deductions and figures once the client has certified the invoice, as slabs read them.
    noteInvoice: invoice ? retentionSource(invoice) : null,
  };
}

/* ── collections register ────────────────────────────────────────────────── */

/**
 * A receipt as somebody may see it. One bank receipt can pay bills of several projects: only the
 * allocations in view are returned, with `partOf` saying how many others there are — never their bills
 * or amounts. `amount` is then what the shown bills got, so totals add up to what is on screen.
 */
function withinView(entry: BillCollection, sees: (allocation: BillCollection['allocations'][number]) => boolean): BillCollection & { partOf?: number } {
  const allocations = entry.allocations.filter(sees);
  if (allocations.length === entry.allocations.length) return entry;
  const allocated = sumMoney(allocations.map((allocation) => allocation.amount));
  return { ...entry, allocations, billIds: allocations.map((allocation) => allocation.billId), amount: allocated, allocatedAmount: allocated, unallocatedAmount: 0, partOf: entry.allocations.length - allocations.length };
}

export async function listCollections(context: BtContext, params: URLSearchParams) {
  context.require('Collections', 'View');
  const filters = parseFilters(params, context.today);
  const scope = context.scopeFor('Collections', 'View');
  const docs = await loadScopedCollections({ organizationId: context.organizationId, scope });
  const status = params.get('status');
  const search = filters.search?.toLowerCase();
  const range = filters.financialYear ? financialYearRange(filters.financialYear) : null;
  const chosen = filters.projectIds ?? [];
  // What is shown, searched and totalled is the part of each receipt on the projects seen — and, with a
  // project chosen, on that project.
  const matched = docs
    .map((entry) => withinView(entry, ({ projectId }) => (scope === null || scope.includes(projectId)) && (!chosen.length || chosen.includes(projectId))))
    .filter((entry) => entry.allocations.length > 0)
    .filter((entry) => !range || (entry.receiptDate >= range.from && entry.receiptDate <= range.to))
    .filter((entry) => !filters.from || entry.receiptDate >= filters.from)
    .filter((entry) => !filters.to || entry.receiptDate <= filters.to)
    .filter((entry) => !params.get('mode') || entry.paymentMode === params.get('mode'))
    .filter((entry) => !search || [entry.utrNumber, entry.bankReference, entry.remarks, entry.clientNameSnapshot, ...entry.allocations.flatMap((a) => [a.gstInvoiceNumber, a.billSerialNumber, a.projectNameSnapshot])].some((value) => value?.toLowerCase().includes(search)))
    .sort((a, b) => b.receiptDate.localeCompare(a.receiptDate) || b.createdAt.localeCompare(a.createdAt));
  // The rows and the totals describe the same receipts: cancelled ones are left out of both unless the
  // status filter asks for them, and `cancelledCount` says how many that hides.
  const rows = status ? matched.filter((entry) => entry.status === status) : matched.filter((entry) => entry.status !== 'cancelled');
  const page = paginate(rows, Number(params.get('page')) || 1, Number(params.get('pageSize')) || 25, params.get('all') === '1');
  return {
    ...page,
    cancelledCount: status ? 0 : matched.length - rows.length,
    totals: {
      count: rows.length,
      amount: sumBy(rows, (entry) => entry.amount),
      verified: sumBy(rows.filter((entry) => entry.status === 'verified'), (entry) => entry.amount),
      draft: sumBy(rows.filter((entry) => entry.status === 'draft'), (entry) => entry.amount),
      unallocated: sumBy(rows, (entry) => entry.unallocatedAmount),
    },
  };
}

/** Receipts touching any in-scope project. `projectIds` is an array, so scope uses array-contains-any. */
async function loadScopedCollections(context: Pick<BtContext, 'scope' | 'organizationId'>): Promise<(BillCollection & { projectIds: string[] })[]> {
  if (context.scope && context.scope.length === 0) return [];
  const base = db().collection(BT_COLLECTIONS.collections).where('organizationId', '==', context.organizationId);
  const groups: string[][] = [];
  if (context.scope) for (let index = 0; index < context.scope.length; index += 30) groups.push(context.scope.slice(index, index + 30));
  const snapshots = context.scope === null ? [await base.get()] : await Promise.all(groups.map((ids) => base.where('projectIds', 'array-contains-any', ids).get()));
  const seen = new Map<string, BillCollection & { projectIds: string[] }>();
  snapshots.forEach((snapshot) => snapshot.docs.forEach((doc) => seen.set(doc.id, { ...(doc.data() as BillCollection & { projectIds: string[] }), id: doc.id })));
  return [...seen.values()];
}

/* ── dashboard ───────────────────────────────────────────────────────────── */

/** `receipts` adds every receipt in the figures by its date, which only the Project Dashboard asks for. */
export async function dashboard(context: BtContext, params: URLSearchParams, more: { receipts?: boolean } = {}) {
  context.require('Dashboard', 'View');
  const permission: [BtResource, string] = ['Dashboard', 'View'];
  const [loaded, recorded, targets, noteBills] = await Promise.all([load(context, params, permission), loadReleases(context, permission, dateParam(params, 'asOf') ?? context.today), loadScopedTargets(context), loadScopedNotes(context)]);
  const { bills, context: rc, filters, config, every, anyYear, position } = loaded;
  // What was billed is the period's; what is owed is read over every year (`position`).
  const billed = billedOnly(bills);
  const waiting = bills.filter((bill) => bill.unraised);
  const { releases } = releasesInView(recorded, anyYear, every);
  const fy = filters.financialYear;
  const thisMonth = monthKeyOf(rc.asOf);
  const months = fy ?? monthsBetween(monthKeyOf(addDays(`${thisMonth}-01`, -330)), thisMonth);
  const weeks = fy ? financialYearWeeks(fy).filter((week) => week <= isoWeekOf(rc.asOf)).slice(-12) : Array.from({ length: 12 }, (_, index) => isoWeekOf(addDays(rc.asOf, -7 * (11 - index))));
  const open = position.filter(isOpen);
  const items = forecastItems(open);
  const notes = notesByInvoice(noteBills);
  const exceptions = exceptionItems(position, rc, notes, retentionStillHeld(billedOnly(every), recorded));
  const certifiable = position.filter((bill) => canBeCertified(bill, config.settings) || (bill.certification && !bill.isDeleted));
  return {
    asOf: rc.asOf,
    financialYear: fy ?? 'all',
    /** What is owed is shown over every year, whatever year is chosen for the billing. */
    positionYears: config.settings.balancesAllYears === false ? (fy ?? 'all') : 'all',
    unraised: { count: waiting.length, net: sumBy(waiting, (bill) => bill.netReceivable) },
    kpis: dashboardKpis(billed, releases, rc, { position, everyBill: anyYear }),
    monthly: monthlyFlow(billed, months, rc, anyYear),
    ...(more.receipts ? { receipts: collectionLines(billed).map((line) => ({ id: line.collectionId, date: line.receiptDate ?? '', amount: line.amount, isCash: line.paymentMode !== 'ADJUSTMENT' })),
      // Retention the client has been billed for is in `outstanding` and, until it is received, in the retention held too.
      retentionBilled: sumBy(open.filter((bill) => bill.isRetentionBill), (bill) => bill.outstandingAmount),
    } : {}),
    projects: groupBills(position, 'project', rc, releases).slice(0, 12),
    clients: groupBills(position, 'client', rc, releases).slice(0, 10),
    billTypes: groupBills(billed, 'category', rc),
    ageing: ageingReport(position, rc, { basis: filters.ageingBasis }),
    // A company-wide target counts only when no project is chosen: one project's figures are measured
    // against that project's targets.
    targets: targetPerformance(targets.filter((target) => !filters.projectIds?.length || (Boolean(target.projectId) && filters.projectIds.includes(target.projectId as string))), anyYear, weeks),
    forecast: forecastWindows(items, rc.asOf),
    oldest: sortBills(open, 'ageing', 'desc', rc, filters.ageingBasis).slice(0, 8).map((bill) => slim(withAgeing(bill, rc, filters.ageingBasis))),
    recentCollections: collectionLines(anyYear).slice(0, 8),
    expectedThisWeek: items.filter((item) => isoWeekOf(item.date) === isoWeekOf(rc.asOf)).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 10),
    missedCommitments: open.filter((bill) => commitmentMissed(bill, rc.asOf)).slice(0, 10).map((bill) => slim(withAgeing(bill, rc))),
    needsFollowUp: exceptions.filter((item) => item.kind === 'no_follow_up').slice(0, 10),
    exceptions: exceptionSummary(exceptions),
    retention: retentionReport(anyYear, releases, rc).totals,
    certification: certificationTotals(certifiable.map((bill) => certificationSummary(bill, notes.get(bill.id) ?? [], config.settings.tolerance))),
    settings: { ageingBuckets: config.settings.ageingBuckets },
  };
}

async function loadScopedTargets(context: BtContext): Promise<CollectionTarget[]> {
  const snapshot = await db().collection(BT_COLLECTIONS.targets).where('organizationId', '==', context.organizationId).get();
  // Targets are read by the dashboard, the Targets page and the reports: any of the three on the project.
  const seen = (projectId?: string) => (['Targets', 'Dashboard', 'Reports'] as const).some((resource) => (projectId ? context.can(resource, 'View', projectId) : context.scopeFor(resource, 'View') === null));
  return snapshot.docs.map((doc) => ({ ...(doc.data() as CollectionTarget), id: doc.id })).filter((target) => seen(target.projectId));
}

/* ── reports ─────────────────────────────────────────────────────────────── */

export const REPORT_KINDS = [
  'monthly',
  'pi',
  'project-wise',
  'client-wise',
  'bill-type',
  'dgm-office',
  'collections',
  'deductions',
  'retention',
  'ageing',
  'not-received',
  'site-wise',
  'exceptions',
  'forecast',
  'targets',
  'performance',
  'project-ledger',
  'client-ledger',
  'data-quality',
  'certification',
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export async function report(context: BtContext, kind: ReportKind, params: URLSearchParams, permission: [Parameters<BtContext['require']>[0], string] = ['Reports', 'View']) {
  // The Retention and Targets pages reuse these reports under their own permission.
  context.require(permission[0], permission[1]);
  const loaded = await load(context, params, permission as [BtResource, string]);
  const { context: rc, filters, config, every, all, anyYear, position } = loaded;
  // Reports are of what was billed: a bill the client has not been sent is left out, and counted beside.
  const bills = billedOnly(loaded.bills);
  const waiting = loaded.bills.filter((bill) => bill.unraised);
  const fy = filters.financialYear;
  const inView = async () => releasesInView(await loadReleases(context, permission as [BtResource, string], rc.asOf), anyYear, every);
  const dimension = (params.get('by') as GroupDimension | null) ?? 'project';
  const base = { kind, asOf: rc.asOf, financialYear: fy ?? 'all', unraised: { count: waiting.length, net: sumBy(waiting, (bill) => bill.netReceivable) } };
  /** Retention is a running balance: held, released and left are to date, whatever period is billed. */
  const withRetentionToDate = async (rows: GroupRow[], by: GroupDimension) => {
    const { releases, leftOut } = await inView();
    const toDate = new Map(groupBills(billedOnly(anyYear), by, rc, releases).map((row) => [row.key, row]));
    return { releasesLeftOut: leftOut, rows: rows.map((row) => ({ ...row, retentionToDate: toDate.get(row.key)?.retention ?? 0, retentionReleased: toDate.get(row.key)?.retentionReleased ?? 0, retentionBalance: toDate.get(row.key)?.retentionBalance ?? 0 })) };
  };

  switch (kind) {
    case 'monthly':
    case 'pi': {
      const marker = config.settings.piMarker;
      const of = (list: Bill[]) => (kind === 'pi' ? list.filter((bill) => isProforma(bill, marker)) : list);
      const subset = of(bills);
      const rows = monthlySummary(subset, fy ?? monthsOfEveryYear(subset, rc.asOf), config.billCategories, of(anyYear));
      return { ...base, rows, totals: sumMonthlyRows(rows), piMarker: config.settings.piMarker, billCount: subset.length };
    }
    case 'project-wise':
      return { ...base, ...(await withRetentionToDate(groupBills(bills, 'project', rc), 'project')), totals: billTotals(bills) };
    case 'client-wise':
      return { ...base, ...(await withRetentionToDate(groupBills(bills, 'client', rc), 'client')), totals: billTotals(bills) };
    case 'dgm-office':
      return { ...base, ...(await withRetentionToDate(groupBills(bills, 'dgmOffice', rc), 'dgmOffice')), totals: billTotals(bills) };
    case 'bill-type':
      return { ...base, rows: groupBills(bills, params.get('by') === 'category' ? 'category' : 'billType', rc), totals: billTotals(bills) };
    case 'collections': {
      const range = fy ? financialYearRange(fy) : null;
      const from = filters.from ?? range?.from;
      const to = filters.to ?? range?.to;
      // Receipts are dated independently of their bills: use every in-scope bill, filtered by receipt date.
      const lines = collectionLines(anyYear, from, to);
      const byMonth = new Map<string, number>();
      lines.forEach((line) => byMonth.set(line.receiptDate.slice(0, 7), (byMonth.get(line.receiptDate.slice(0, 7)) ?? 0) + line.amount));
      return { ...base, from, to, rows: lines, total: sumBy(lines, (line) => line.amount), byMonth: [...byMonth.entries()].sort().map(([month, amount]) => ({ month, amount: Math.round(amount * 100) / 100 })) };
    }
    case 'deductions':
      return { ...base, dimension, ...deductionReport(bills, config.deductionTypes, dimension) };
    case 'retention': {
      // One read of the releases: the report, the bifurcation by rate and the list share it. A note's
      // retention lands in its invoice's slabs, so invoices outside this year's slice are read too.
      // Held less released only means something over every year, so the year chosen is not applied here.
      const holding = billedOnly(anyYear);
      const { releases: ledger, leftOut } = await inView();
      return {
        ...base,
        financialYear: 'all',
        ...retentionReport(holding, ledger, rc),
        bifurcation: retentionBifurcation(holding, ledger, config.deductionTypes, every, deductionTypesByProject(config)),
        releases: [...ledger].sort((a, b) => b.releaseDate.localeCompare(a.releaseDate)),
        releasesLeftOut: leftOut,
      };
    }
    case 'ageing':
      return { ...base, ...ageingReport(bills, rc, { basis: filters.ageingBasis, dimension }) };
    case 'not-received': {
      const rows = sortBills(bills.filter(isOpen), 'billDate', 'asc', rc).map((bill) => slim(withAgeing(bill, rc, filters.ageingBasis)));
      return { ...base, rows, totals: billTotals(rows) };
    }
    case 'site-wise': {
      if (!filters.projectIds?.length) return { ...base, rows: [], totals: billTotals([]), deductionTypes: config.deductionTypes, needsProject: true };
      const rows = sortBills(bills, 'billDate', 'asc', rc).map((bill) => slim(withAgeing(bill, rc)));
      return { ...base, rows, totals: billTotals(rows), deductionTypes: config.deductionTypes };
    }
    case 'exceptions': {
      const [noteBills, recorded] = await Promise.all([loadScopedNotes(context), loadReleases(context, permission as [BtResource, string], rc.asOf)]);
      const items = exceptionItems(bills, rc, notesByInvoice(noteBills), retentionStillHeld(billedOnly(every), recorded));
      return { ...base, summary: exceptionSummary(items), rows: params.get('type') ? items.filter((item) => item.kind === params.get('type')) : items };
    }
    case 'forecast': {
      const items = forecastItems(position.filter(isOpen)).sort((a, b) => a.date.localeCompare(b.date));
      return { ...base, windows: forecastWindows(items, rc.asOf), rows: items };
    }
    case 'targets':
    case 'performance': {
      // The bar's projects narrow the targets and the receipts counted against them alike; a
      // company-wide target counts only when no project is chosen.
      const chosen = filters.projectIds ?? [];
      const targets = (await loadScopedTargets(context)).filter((target) => !chosen.length || (Boolean(target.projectId) && chosen.includes(target.projectId as string)));
      // A receipt counts in the week it came, whatever year its bill is of.
      const counted = chosen.length ? every.filter((bill) => chosen.includes(bill.projectId)) : every;
      const weeks = fy ? financialYearWeeks(fy) : [...new Set([...targets.map((target) => target.week), ...collectionLines(counted).map((line) => isoWeekOf(line.receiptDate))])].sort();
      const performance = targetPerformance(targets, counted, weeks).filter((row) => row.target > 0 || row.actual > 0);
      const byDimension = kind === 'performance' ? performanceBy(counted, targets, (params.get('by') as 'owner' | 'project' | 'dgmOffice' | null) ?? 'project', fy) : [];
      return { ...base, weeks: performance, targets: targets.filter((target) => !fy || target.financialYear === fy).sort((a, b) => b.week.localeCompare(a.week)), byDimension };
    }
    case 'project-ledger':
    case 'client-ledger': {
      const key = kind === 'project-ledger' ? params.get('project') : params.get('client');
      if (!key) return { ...base, lines: [], needsSelection: true };
      // The dates choose the entries shown; what came before them is the opening balance, whatever its year.
      const range = fy ? financialYearRange(fy) : null;
      const from = filters.from ?? range?.from;
      const to = filters.to ?? range?.to;
      const subset = billedOnly(every).filter((bill) => (kind === 'project-ledger' ? bill.projectId === key : bill.clientId === key && (!filters.projectIds?.length || filters.projectIds.includes(bill.projectId))));
      return { ...base, from, to, ...ledgerBetween(subset, from, to), totals: billTotals(subset.filter((bill) => (!from || bill.billDate >= from) && (!to || bill.billDate <= to))) };
    }
    case 'data-quality':
      return { ...base, ...dataQuality(all, config) };

    case 'certification': {
      // Raised vs certified, per project: what the client changed and what is still to adjust — the
      // projects with the largest notes to raise (taxable + GST) first.
      const rows = await withCertification(context, bills, config.settings);
      const groups = new Map<string, { label: string; summaries: CertificationSummary[] }>();
      for (const { bill, summary } of rows) {
        const group = groups.get(bill.projectId) ?? { label: bill.projectNameSnapshot, summaries: [] };
        group.summaries.push(summary);
        groups.set(bill.projectId, group);
      }
      return {
        ...base,
        rows: [...groups.entries()].map(([key, group]) => ({ key, label: group.label, ...certificationTotals(group.summaries) })).sort((a, b) => Math.abs(b.pendingGross) - Math.abs(a.pendingGross) || b.awaiting - a.awaiting || a.label.localeCompare(b.label)),
        totals: certificationTotals(rows.map((row) => row.summary)),
      };
    }
  }
}

function performanceBy(bills: readonly Bill[], targets: readonly CollectionTarget[], dimension: 'owner' | 'project' | 'dgmOffice', fy: string | undefined) {
  const range = fy ? financialYearRange(fy) : null;
  const lines = collectionLines(bills, range?.from, range?.to);
  const keyOfLine = (line: ReturnType<typeof collectionLines>[number]) => (dimension === 'owner' ? line.ownerId ?? '—' : dimension === 'project' ? line.projectId : line.dgmOffice ?? '—');
  const groups = new Map<string, { label: string; target: number; actual: number }>();
  const labelOf = (key: string) => {
    if (dimension === 'project') return bills.find((bill) => bill.projectId === key)?.projectNameSnapshot ?? key;
    if (dimension === 'owner') return bills.find((bill) => bill.collectionOwnerId === key)?.collectionOwnerName ?? (key === '—' ? 'Unassigned' : key);
    return key === '—' ? 'No DGM office' : key;
  };
  for (const line of lines) {
    const key = keyOfLine(line);
    const group = groups.get(key) ?? { label: labelOf(key), target: 0, actual: 0 };
    group.actual = Math.round((group.actual + line.amount) * 100) / 100;
    groups.set(key, group);
  }
  for (const target of targets.filter((entry) => !fy || entry.financialYear === fy)) {
    const key = dimension === 'owner' ? target.responsibleId ?? '—' : dimension === 'project' ? target.projectId ?? '—' : bills.find((bill) => bill.projectId === target.projectId)?.dgmOffice ?? '—';
    const group = groups.get(key) ?? { label: dimension === 'owner' ? target.responsibleName ?? 'Unassigned' : labelOf(key), target: 0, actual: 0 };
    group.target = Math.round((group.target + target.amount) * 100) / 100;
    groups.set(key, group);
  }
  return [...groups.entries()].map(([key, group]) => ({ key, ...group, achievement: group.target > 0 ? Math.round((group.actual / group.target) * 1000) / 10 : null })).sort((a, b) => b.actual - a.actual);
}

/** The bills one of the data quality checks finds: what its link in Settings opens in the register. */
const dataQualityIds = (bills: readonly Bill[], config: BillTrackingConfig, key: string): string[] => dataQuality(bills, config).checks.find((check) => check.key === key)?.billIds ?? [];

/** The post-migration clean-up list (Settings · Data Quality). */
function dataQuality(bills: readonly Bill[], config: BillTrackingConfig) {
  const knownTypes = new Set(config.billTypes.map((type) => type.id));
  const checks = [
    { key: 'missing_project', label: 'Missing project', test: (bill: Bill) => !bill.projectId },
    { key: 'unmapped_client', label: 'No client', test: (bill: Bill) => !bill.clientId },
    { key: 'missing_invoice', label: 'Missing GST invoice (GST charged)', test: (bill: Bill) => !bill.gstInvoiceNumber && bill.gstAmount !== 0 },
    { key: 'net_mismatch', label: 'Net mismatch (unresolved)', test: (bill: Bill) => Boolean(bill.netMismatch && !bill.netMismatch.resolvedAt) },
    { key: 'receipt_mismatch', label: 'Receipt differs from workbook', test: (bill: Bill) => bill.importedReceived !== undefined && Math.abs((bill.importedReceived ?? 0) - bill.totalReceived) > config.settings.tolerance },
    { key: 'missing_due_date', label: 'Missing due date', test: (bill: Bill) => !bill.dueDate },
    { key: 'unknown_bill_type', label: 'Sub category missing or deleted', test: (bill: Bill) => !bill.billTypeId || !knownTypes.has(bill.billTypeId) },
    {
      key: 'bill_type_not_in_project',
      label: 'Sub category not enabled for the bill’s project',
      test: (bill: Bill) => {
        const type = config.billTypes.find((entry) => entry.id === bill.billTypeId);
        return Boolean(type) && !isEnabledForProject(type as NonNullable<typeof type>, bill.projectId);
      },
    },
    { key: 'unknown_category', label: 'Main category missing or deleted', test: (bill: Bill) => !config.billCategories.some((category) => category.id === bill.billCategory) },
    { key: 'legacy_status_mismatch', label: 'Legacy status mismatch', test: (bill: Bill) => Boolean(bill.legacyStatus) && ((bill.legacyStatus?.toUpperCase() === 'RECEIVED' && bill.paymentStatus !== 'received') || (bill.legacyStatus?.toUpperCase() === 'NOT RECEIVED' && bill.paymentStatus !== 'not_received')) },
    { key: 'no_dgm_office', label: 'No DGM office on project', test: (bill: Bill) => !bill.dgmOffice },
    { key: 'credit_note_unlinked', label: 'Credit note not linked to an invoice', test: (bill: Bill) => bill.transactionType === 'credit_note' && !bill.againstBillId },
    { key: 'gst_not_split', label: 'GST not split into CGST / SGST / IGST', test: (bill: Bill) => bill.gstAmount !== 0 && !bill.gstType },
  ];
  const duplicates = new Map<string, Bill[]>();
  for (const bill of bills) {
    if (!bill.gstInvoiceNumber) continue;
    const key = `${bill.projectId}|${bill.gstInvoiceNumber.toLowerCase()}|${bill.billTypeName}`;
    duplicates.set(key, [...(duplicates.get(key) ?? []), bill]);
  }
  const duplicateIds = new Set([...duplicates.values()].filter((group) => group.length > 1).flat().map((bill) => bill.id));
  const results = checks.map((check) => {
    const hits = bills.filter(check.test);
    return { key: check.key, label: check.label, count: hits.length, billIds: hits.map((bill) => bill.id) };
  });
  results.push({ key: 'duplicate_bills', label: 'Possible duplicate bills', count: duplicateIds.size, billIds: [...duplicateIds] });
  return { checks: results, billCount: bills.length };
}

/* ── activity feed ───────────────────────────────────────────────────────── */

export async function activityFeed(context: BtContext, params: URLSearchParams) {
  context.require('Bills', 'View');
  const scope = context.scopeFor('Bills', 'View');
  const limit = Math.min(Number(params.get('limit')) || 50, 200);
  // Newest first from the index; over-fetch so entries outside the caller's scope can be dropped.
  const snapshot = await db().collection(BT_COLLECTIONS.activity).where('organizationId', '==', context.organizationId).orderBy('at', 'desc').limit(limit * 4).get();
  return snapshot.docs
    .map((doc) => ({ ...(doc.data() as BillActivity & { projectId?: string }), id: doc.id }))
    .filter((entry) => !entry.projectId || scope === null || scope.includes(entry.projectId))
    .filter((entry) => !params.get('entity') || entry.entityType === params.get('entity'))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}

export { BtError };
