/** Project Management, Master Drawing List and Store & Stock: the project, its supply chain, its progress, its drawings and its stock. */

import type { PermissionSubject } from '../../access-control.ts';
import { isBillingReconSeparated, type RegisterProject } from '../../billing-recon/register.ts';
import { resolveMdlAccess } from '../../master-drawing-list/access.ts';
import {
  COURT_LABEL, DRAWING_STAGES, OVERALL_STATUSES, ballInCourt, drawingStage, drawingUnits, isApproved, latestRevision, type DrawingItem, type DrawingUnit,
} from '../../master-drawing-list/drawings.ts';
import { MDL_COLLECTION, MDL_DRAWING_STAGES, computeMdlDrawingStage, type MdlSubDrawing } from '../../mdl.ts';
import {
  CONTROLS_COLLECTION, CONTROL_REGISTERS, controlDueDate, isControlClosed, milestoneSlipDays, readControlRecord, resolveControlsSettings,
} from '../../project-management-controls.ts';
import { controlGrade } from '../../project-management-controls-register.ts';
import { CORRECTION_STAGE, isInStages, isRequestOpen, isSentBack, type DecisionRequest } from '../../project-management-decision-stages.ts';
import { dprRecordLineFigures } from '../../project-management-dpr-progress-records.ts';
import { DPR_ENTRY_COLLECTION, DPR_SCOPES, DPR_STATUSES, dprNumber, type DprLine } from '../../project-management-dpr.ts';
import { DPR_SITE_BREAKDOWN_COLLECTION, DPR_SITE_ITEM_COLLECTION, sanitizeDprSiteItem, sanitizeDprSiteItemBreakdown } from '../../project-management-dpr-site-items.ts';
import { DPR_SITE_ENTRY_COLLECTION, buildDprSiteTree, sanitizeDprSiteEntry } from '../../project-management-dpr-site.ts';
import { normalizeIndent } from '../../project-management-indent-register.ts';
import { INDENT_COLLECTION } from '../../project-management-indent-workflow.ts';
import {
  INSPECTION_CALL_COLLECTION, INSPECTION_CALL_ITEM_COLLECTION, isDecidedInspectionItem, rejectedQtyOf, type InspectionCallItem, type InspectionCallStatus,
} from '../../project-management-inspection-quantity.ts';
import { CALL_STATUS_TEXT, callDue, openPunchItems } from '../../project-management-inspection-register.ts';
import { jmcRecords } from '../../project-management-jmc-register.ts';
import type { JmcRegisterEntry, JmcWorkflowStepLike } from '../../project-management-jmc-dashboard.ts';
import { MC_HEADER_COLLECTION, MC_ITEM_COLLECTION, type McHeaderStatus, type McItem } from '../../project-management-mc-quantity.ts';
import { MC_STATUS_TEXT, isMcAwaitingDecision, sumByUnit, unitTotalText, type UnitQty } from '../../project-management-mc-register.ts';
import { poValue } from '../../project-management-po-commercial.ts';
import { PO_SUPPLY_STAGES, furthestStage, poLineProgress, poStageTotals, type PoLineProgress, type PoStageKey, type PoStageProgress } from '../../project-management-po-progress.ts';
import { poDue } from '../../project-management-po-register.ts';
import { PO_ISSUE_APPROVAL_COLLECTION, isTerminalPoIssueStatus, type PoIssueStatus } from '../../project-management-po-workflow.ts';
import { pmProjectReach, reachesPmProject } from '../../project-management-project-scope.ts';
import { buildProjectRows, isPastEnd, type ProjectRegisterGlobal } from '../../project-management-projects-register.ts';
import { PM_PROJECT_COLLECTION, PROJECT_LIFECYCLE_STATES, PROJECT_TYPES, type PmProject } from '../../project-management-projects.ts';
import { awardedItems, awardedValue, isAwardInApproval, readRfq } from '../../project-management-rfq-register.ts';
import { RFQ_AWARD_APPROVAL_COLLECTION, type RfqAwardStatus } from '../../project-management-rfq-workflow.ts';
import { SUPPLY_DOC_STATUSES, SUPPLY_LEDGER_STAGES, supplyStage, type SupplyDoc, type SupplyDocItem, type SupplyLedgerStage } from '../../project-management-supply-ledger.ts';
import { buildSupplyRegister, isAwaitingDecision, supplyMetaValue, supplyTotalText } from '../../project-management-supply-register.ts';
import {
  TOWER_ACTIVITY_STATUSES, TOWER_COLLECTION, TOWER_SETTINGS_COLLECTION, activityStatusCredit, buildTowerSpans, isActivityComplete, isActivityException, isBay, leastAdvancedStatus,
  readActivityConfig, readActivityState, readTower, spanActivityState, towerProgressHref, type ProjectTower, type TowerSpan,
} from '../../project-management-tower-progress.ts';
import { projectSlugCanonical } from '../../project-slug.ts';
import { calculateProjectStockDashboard, type ProjectDashboardInventoryLog } from '../../project-stock-dashboard.ts';
import { PO_COLLECTION, PO_STATUSES, resolvePoLineId, type PurchaseOrder, type PurchaseOrderItem } from '../../purchase-orders.ts';
import { at, day, daysLeft, filled, list, namesIn, namesOf, num, parentId, text } from '../kit.ts';
import type { DataField, DataRow, DataSource, DataValue, DataViewer, RawDoc, Reader } from '../types.ts';

type Raw = Record<string, unknown>;

const PROJECT = { key: 'project', label: 'Project', type: 'text' } as const;
const WAITING_WITH = { key: 'waiting_with', label: 'Waiting with', type: 'list' } as const;
const STEP = { key: 'step', label: 'Approval step now', type: 'text' } as const;

const rows = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter((row): row is Raw => Boolean(row) && typeof row === 'object') : []);
const short = (value: unknown, most = 160): string | null => {
  const found = text(value);
  return found && found.length > most ? `${found.slice(0, most - 1)}…` : found;
};
/** Different descriptions once each, for a document's list of items. */
const named = (values: readonly unknown[]): string[] => [...new Set(values.flatMap((value) => short(value) ?? []))];
const quantities = (parts: readonly UnitQty[]): string | null => (parts.length ? unitTotalText(sumByUnit(parts)) : null);
const pushTo = <K, V>(map: Map<K, V[]>, key: K, value: V) => { const own = map.get(key); if (own) own.push(value); else map.set(key, [value]); };

/* ── Project Management: rights and projects ─────────────────────────────────────────────────── */

const PM = 'Project Management';

/** Held app-wide or on at least one project: the module's own way in (`canInAnyPmProject`). */
const holds = (viewer: DataViewer, action: string, resource: string): boolean =>
  viewer.can(action, resource) || viewer.projectIds.some((id) => viewer.can(action, resource, id));

/** Every Project Management screen answers only to its own right, app-wide or on the open project. */
const sees = (viewer: DataViewer, action: string, resource: string, projectId: unknown): boolean =>
  typeof projectId === 'string' && projectId !== '' && viewer.can(action, resource, projectId);

const onProject = (resource: string, action = 'View') => ({
  open: (viewer: DataViewer) => holds(viewer, action, resource),
  visible: (viewer: DataViewer) => (row: DataRow) => sees(viewer, action, resource, row.scope.projectId),
});

const PM_PROJECT_FIELDS = [
  'projectName', 'globalProjectId', 'globalProjectName', 'globalProjectSite', 'startDate', 'endDate', 'status', 'projectCode', 'projectType', 'scopes', 'projectManagerName', 'siteInChargeName', 'lifecycle',
];

interface PmLink { name: string; mappingId: string; active: boolean }

/** `projects` id → its name in Project Management and the mapping its links carry. Mapped twice, the active one counts. */
async function pmLinks(read: Reader): Promise<Map<string, PmLink>> {
  const links = new Map<string, PmLink>();
  for (const { id, data } of await read.all(PM_PROJECT_COLLECTION, PM_PROJECT_FIELDS)) {
    const projectId = text(data.globalProjectId);
    const active = data.status === 'Active';
    const known = projectId ? links.get(projectId) : undefined;
    if (!projectId || (known && (known.active || !active))) continue;
    links.set(projectId, { name: text(data.projectName) ?? text(data.globalProjectName) ?? 'Unnamed project', mappingId: id, active });
  }
  return links;
}

interface Under { id: string; key: string; projectId: string; link: PmLink; data: Raw }

/**
 * The documents directly under a project Project Management knows. Anything else a search by name
 * finds (a namesake elsewhere, a project no screen opens) is left out: its project cannot be told.
 */
const underProjects = (docs: readonly RawDoc[], links: ReadonlyMap<string, PmLink>): Under[] =>
  docs.flatMap(({ id, path, data }) => {
    const parts = path.split('/');
    const projectId = parts[1] ?? '';
    const link = parts[0] === 'projects' && parts.length === 4 ? links.get(projectId) : undefined;
    return link ? [{ id, key: `${projectId}.${id}`, projectId, link, data }] : [];
  });

const pmHref = (path: string, link: PmLink, more = ''): string => `/project-management/${path}?project=${encodeURIComponent(link.mappingId)}${more}`;

const pmProjects: DataSource = {
  id: 'pm_projects',
  module: PM,
  title: 'Projects in Project Management',
  about: 'Each project Project Management runs: client, contract value, manager, site in-charge, dates and status. Use for "which projects are running", "who manages <project>", "projects past their end date".',
  name: 'project',
  fields: [
    PROJECT,
    { key: 'code', label: 'Project code', type: 'text' },
    { key: 'company_project', label: 'Company project', type: 'text', about: 'Its name in the company\'s project list, which other modules use' },
    { key: 'client', label: 'Client', type: 'text' },
    { key: 'type', label: 'Type', type: 'text', values: PROJECT_TYPES },
    { key: 'scopes', label: 'Scopes of work', type: 'list' },
    { key: 'status', label: 'Status', type: 'text', values: PROJECT_LIFECYCLE_STATES },
    { key: 'manager', label: 'Project manager', type: 'text' },
    { key: 'site_in_charge', label: 'Site in-charge', type: 'text' },
    { key: 'site', label: 'Site', type: 'text' },
    { key: 'site_code', label: 'Site code', type: 'text' },
    { key: 'contract_value', label: 'Contract value', type: 'money' },
    { key: 'starts', label: 'Start date', type: 'date' },
    { key: 'ends', label: 'End date', type: 'date' },
    { key: 'days_left', label: 'Days to the end date', type: 'number', about: 'Only while the project runs; negative when the end date has passed' },
    { key: 'past_end', label: 'Running past its end date', type: 'yesno' },
  ],
  brief: ['project', 'code', 'client', 'status', 'manager', 'contract_value', 'starts', 'ends', 'days_left'],
  open: (viewer) => holds(viewer, 'View Module', PM),
  async load(read, today) {
    const [docs, globals] = await Promise.all([read.all(PM_PROJECT_COLLECTION, PM_PROJECT_FIELDS), read.all('projects', ['projectName', 'projectSite', 'siteCode', 'clientName', 'contractValue'])]);
    const mapped = docs.map(({ id, data }) => ({ ...data, id }) as unknown as PmProject);
    return buildProjectRows(mapped, new Map(globals.map(({ id, data }) => [id, data as unknown as ProjectRegisterGlobal]))).map((row) => {
      const running = row.lifecycle !== 'Completed' && row.lifecycle !== 'Closed';
      const ends = day(row.endDate);
      return {
        id: row.id,
        href: row.opens ? `/project-management?project=${encodeURIComponent(row.id)}` : '/project-management/projects',
        scope: { projectId: row.globalProjectId },
        values: filled({
          project: row.name, code: row.code, company_project: row.globalName, client: row.client, type: row.type, scopes: row.scopes, status: row.lifecycle, manager: row.manager,
          site_in_charge: row.siteInCharge, site: row.site, site_code: row.siteCode, contract_value: num(row.contractValue), starts: day(row.startDate), ends,
          days_left: running ? daysLeft(ends, today) : null, past_end: isPastEnd(row, today),
        }),
      };
    });
  },
  // The register lists every project this person holds any Project Management right on.
  visible(viewer) {
    const reach = pmProjectReach(viewer.permissions, viewer.projectIds);
    return (row) => typeof row.scope.projectId === 'string' && row.scope.projectId !== '' && holds(viewer, 'View Module', PM) && reachesPmProject(reach, row.scope.projectId);
  },
};

/* ── Purchase orders and what has arrived against them ───────────────────────────────────────── */

const PO = `${PM}.Purchase Orders`;
const PO_FIELDS = [
  'poNumber', 'poDate', 'vendorName', 'startDate', 'endDate', 'items', 'totalAmount', 'discountAmount', 'packingForwardingAmount', 'freightAmount', 'insuranceAmount', 'gstPct', 'status', 'paymentTerms',
  'deliveryTime', 'sourceRfqNumbers', 'createdByName', 'cancelledReason',
];
/** One list for everything here that needs the BOQ, so it is read once. */
const BOQ_FIELDS = ['BOQ SL No', 'Description', 'MDL', 'Inspection Required'];

interface OrderRead { under: Under; po: PurchaseOrder; items: PurchaseOrderItem[]; lines: PoLineProgress[]; boqNo: (boqItemId: unknown) => string | null }

/** Every order with how far each of its lines has come, as the order's own page works it out. */
async function ordersRead(read: Reader): Promise<OrderRead[]> {
  const [links, orders, boq, stages] = await Promise.all([
    pmLinks(read),
    read.group(PO_COLLECTION, PO_FIELDS),
    read.group('boqItems', BOQ_FIELDS),
    Promise.all(PO_SUPPLY_STAGES.map(async (stage) => {
      const [balances, register] = await Promise.all([read.group(stage.balances, ['poId', 'poLineId', stage.passedField, stage.waitingField]), read.group(stage.register, ['status', 'source', 'poId'])]);
      return { key: stage.key, balances, register };
    })),
  ]);
  const balancesOf = new Map<string, Partial<Record<PoStageKey, Raw[]>>>();
  const registerOf = new Map<string, Partial<Record<PoStageKey, Map<string, Raw>>>>();
  for (const { key, balances, register } of stages) {
    for (const { projectId, data } of underProjects(balances, links)) {
      const order = `${projectId}/${String(data.poId)}`;
      const own = balancesOf.get(order) ?? {};
      (own[key] ??= []).push(data);
      balancesOf.set(order, own);
    }
    for (const { id, projectId, data } of underProjects(register, links)) {
      const own = registerOf.get(projectId) ?? {};
      (own[key] ??= new Map()).set(id, data);
      registerOf.set(projectId, own);
    }
  }
  const boqNos = new Map<string, string | null>();
  const direct = new Map<string, Set<string>>();
  for (const { id, projectId, data } of underProjects(boq, links)) {
    boqNos.set(`${projectId}/${id}`, text(data['BOQ SL No']));
    if (text(data['Inspection Required'])?.toLowerCase() === 'no') direct.set(projectId, (direct.get(projectId) ?? new Set<string>()).add(id));
  }
  return underProjects(orders, links).map((under): OrderRead => {
    const items = (Array.isArray(under.data.items) ? under.data.items : []).map((item) => (item ?? {}) as PurchaseOrderItem);
    const po = { ...under.data, id: under.id, items } as unknown as PurchaseOrder;
    const lines = poLineProgress(po, { balances: balancesOf.get(`${under.projectId}/${under.id}`) ?? {}, register: registerOf.get(under.projectId) ?? {} }, direct.get(under.projectId) ?? new Set());
    return { under, po, items, lines, boqNo: (boqItemId: unknown) => boqNos.get(`${under.projectId}/${String(boqItemId)}`) ?? null };
  });
}

const poHref = (under: Under) => pmHref(`purchase-orders/${under.id}`, under.link);

const purchaseOrders: DataSource = {
  id: 'purchase_orders',
  module: PM,
  title: 'Purchase orders of projects',
  about: 'One row per purchase order a project gave a vendor: value, delivery date, status, who it waits with before issue, and how much of it has been received. Use for "POs of <vendor>", "late deliveries", "value ordered". The lines of an order are in order_lines; its GRNs, dispatches and inspections in supply_documents.',
  name: 'po_no',
  fields: [
    { key: 'po_no', label: 'PO number', type: 'text' },
    PROJECT,
    { key: 'vendor', label: 'Vendor', type: 'text' },
    { key: 'date', label: 'PO date', type: 'date' },
    { key: 'status', label: 'Status', type: 'text', values: PO_STATUSES },
    { ...STEP, about: 'Only for a draft sent for approval to issue' },
    WAITING_WITH,
    { key: 'items', label: 'Items', type: 'list' },
    { key: 'value', label: 'Order value', type: 'money', about: 'The items added up, without discount, charges or GST. Drafts and cancelled orders have one too: filter by status before adding up' },
    { key: 'payable', label: 'Total payable', type: 'money', about: 'With discount, charges and GST; empty when the order does not state its GST' },
    { key: 'delivery_due', label: 'Delivery due', type: 'date', about: 'The planned end date of the order' },
    { key: 'days_left', label: 'Days to delivery', type: 'number', about: 'Negative when late; empty once received or cancelled' },
    { key: 'received_pct', label: 'Received %', type: 'number', about: 'Share of the order\'s value accepted at site on GRNs' },
    { key: 'furthest_stage', label: 'Furthest supply stage reached', type: 'text', values: PO_SUPPLY_STAGES.map((stage) => stage.label) },
    { key: 'payment_terms', label: 'Payment terms', type: 'text' },
    { key: 'delivery_time', label: 'Delivery time agreed', type: 'text' },
    { key: 'rfq_nos', label: 'RFQ numbers', type: 'list' },
    { key: 'raised_by', label: 'Raised by', type: 'text' },
    { key: 'cancelled_reason', label: 'Why it was cancelled', type: 'text' },
  ],
  brief: ['po_no', 'project', 'vendor', 'date', 'status', 'value', 'delivery_due', 'days_left', 'received_pct', 'step', 'waiting_with'],
  ...onProject(PO),
  async load(read, today) {
    const [orders, approvals, person] = await Promise.all([ordersRead(read), read.group(PO_ISSUE_APPROVAL_COLLECTION, ['poId', 'status', 'currentStepName', 'assignees']), namesOf(read, 'users')]);
    const requests = new Map<string, Raw>();
    for (const { path, data } of approvals) {
      const key = `${parentId(path)}/${String(data.poId)}`;
      if (!isTerminalPoIssueStatus(data.status as PoIssueStatus) && !requests.has(key)) requests.set(key, data);
    }
    return orders.map(({ under, po, items, lines }) => {
      // Drafts only, as the register does: an order cancelled long ago can still have its request open.
      const request = po.status === 'Draft' ? requests.get(`${under.projectId}/${under.id}`) : undefined;
      const value = poValue(po);
      const placed = po.status === 'Issued' || po.status === 'Received';
      const due = day(po.endDate);
      return {
        id: under.key,
        href: poHref(under),
        scope: { projectId: under.projectId },
        values: filled({
          po_no: text(po.poNumber), project: under.link.name, vendor: text(po.vendorName), date: day(po.poDate), status: text(po.status),
          step: request ? (request.status === 'Needs Correction' ? 'Sent back for correction' : text(request.currentStepName)) : null, waiting_with: request ? namesIn(request.assignees, person) : [],
          items: named(items.map((item) => item.description)), value: num(value.basic), payable: value.gstPct === null ? null : num(value.payable),
          delivery_due: due, days_left: poDue({ status: po.status, endDate: due ?? undefined }, today).kind === 'closed' ? null : daysLeft(due, today),
          received_pct: placed && lines.length ? poStageTotals(lines).find((stage) => stage.key === 'grn')?.percent : null, furthest_stage: placed ? furthestStage(lines)?.label : null,
          payment_terms: short(po.paymentTerms), delivery_time: short(po.deliveryTime), rfq_nos: list(po.sourceRfqNumbers), raised_by: text(po.createdByName), cancelled_reason: short(po.cancelledReason),
        }),
      };
    });
  },
};

/** What has passed a stage. A line only marked as passed on the stage's old register counts in full, as on the order's page. */
const passed = (stage: PoStageProgress, orderedQty: number): number | null => (!stage.isNeeded ? null : num(stage.recorded && stage.isFull ? orderedQty : stage.passedQty));

const orderLines: DataSource = {
  id: 'order_lines',
  module: PM,
  title: 'Purchase order lines and their supply',
  about: 'One row per line of a project\'s purchase orders: quantity ordered, and how much of it is cleared for manufacture, inspected, cleared by the client (MDCC), dispatched, received (GRN) and jointly accepted (MVAC). Use for "how much of <material> has been received", "what is still to come". Quantities of different units must not be added together.',
  name: 'item',
  fields: [
    { key: 'item', label: 'Item', type: 'text' },
    { key: 'po_no', label: 'PO number', type: 'text' },
    PROJECT,
    { key: 'vendor', label: 'Vendor', type: 'text' },
    { key: 'order_status', label: 'Order status', type: 'text', values: PO_STATUSES },
    { key: 'boq_no', label: 'BOQ number', type: 'text' },
    { key: 'unit', label: 'Unit', type: 'text' },
    { key: 'ordered', label: 'Ordered', type: 'number', about: 'Less what was cancelled' },
    { key: 'rate', label: 'Rate', type: 'number' },
    { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'cleared', label: 'Cleared for manufacture', type: 'number' },
    { key: 'inspected', label: 'Passed inspection', type: 'number', about: 'Empty when the item needs no inspection' },
    { key: 'client_cleared', label: 'Cleared on MDCC', type: 'number', about: 'Empty when the item needs no inspection' },
    { key: 'dispatched', label: 'Dispatched', type: 'number' },
    { key: 'received', label: 'Received at site', type: 'number' },
    { key: 'to_receive', label: 'Still to be received', type: 'number' },
    { key: 'accepted', label: 'Jointly accepted (MVAC)', type: 'number' },
    { key: 'next_stage', label: 'Next stage', type: 'text', values: PO_SUPPLY_STAGES.map((stage) => stage.name), about: 'The first stage the line has not passed in full' },
    { key: 'delivery_due', label: 'Delivery due', type: 'date' },
  ],
  brief: ['item', 'po_no', 'project', 'vendor', 'unit', 'ordered', 'received', 'to_receive', 'next_stage', 'delivery_due'],
  ...onProject(PO),
  async load(read) {
    return (await ordersRead(read)).flatMap(({ under, po, items, lines, boqNo }) => {
      const itemOf = new Map(items.map((item, index) => [resolvePoLineId(item, index), item]));
      const placed = po.status === 'Issued' || po.status === 'Received';
      return lines.map((line) => {
        const item = itemOf.get(line.lineId);
        const of = (stage: PoStageKey) => passed(line.stages[stage], line.orderedQty);
        const received = of('grn') ?? 0;
        return {
          id: `${under.key}.${line.lineId}`,
          href: poHref(under),
          scope: { projectId: under.projectId },
          values: filled({
            item: short(item?.description, 300), po_no: text(po.poNumber), project: under.link.name, vendor: text(po.vendorName), order_status: text(po.status), boq_no: boqNo(item?.boqItemId), unit: text(item?.unit),
            ordered: num(line.orderedQty), rate: num(item?.rate), amount: num(line.amount), cleared: of('mc'), inspected: of('inspection'), client_cleared: of('mdcc'), dispatched: of('di'), received,
            to_receive: placed ? num(Math.max(0, line.orderedQty - received)) : null, accepted: of('mvac'),
            next_stage: placed ? PO_SUPPLY_STAGES.find((stage) => stage.key === line.next)?.name : null, delivery_due: day(po.endDate),
          }),
        };
      });
    });
  },
};

/* ── The other supply documents ──────────────────────────────────────────────────────────────── */

const SUPPLY_KINDS: Record<string, string> = {
  'Indent': `${PM}.Indent`,
  'RFQ': `${PM}.RFQ`,
  'Manufacturing clearance': `${PM}.Manufacturing Clearance`,
  'Inspection call': `${PM}.Inspections`,
  'MDCC': `${PM}.MDCC`,
  'Dispatch instruction': `${PM}.Dispatch Instructions`,
  'GRN': `${PM}.GRN`,
  'MVAC': `${PM}.MVAC`,
};

const LEDGER_KIND: Record<SupplyLedgerStage, { kind: string; path: string }> = {
  mdcc: { kind: 'MDCC', path: 'mdcc/documents' },
  di: { kind: 'Dispatch instruction', path: 'dispatch-instructions/documents' },
  grn: { kind: 'GRN', path: 'grn/documents' },
  mvac: { kind: 'MVAC', path: 'mvac/documents' },
};

type Links = ReadonlyMap<string, PmLink>;
type Person = (id: unknown) => string | null;

const supplyRow = (kind: string, under: Under, href: string, values: Record<string, DataValue | undefined>): DataRow => ({
  id: `${kind.toLowerCase().replace(/ /g, '-')}.${under.key}`,
  href,
  scope: { projectId: under.projectId, right: SUPPLY_KINDS[kind] },
  values: filled({ kind, project: under.link.name, ...values }),
});

/** The lines of a kind of document, by the document they belong to. */
function linesBy<T>(docs: readonly RawDoc[], links: Links, field: string): Map<string, T[]> {
  const found = new Map<string, T[]>();
  for (const { id, projectId, data } of underProjects(docs, links)) pushTo(found, `${projectId}.${String(data[field])}`, { ...data, id } as unknown as T);
  return found;
}

/** The stage a clearance or an inspection result waits at, and with whom. */
const atStage = (request: Raw | undefined, person: Person) => {
  const found = request as unknown as DecisionRequest | undefined;
  return isInStages(found) ? { step: text(request!.currentStepName), waiting_with: namesIn(request!.assignees, person) } : isSentBack(found) ? { step: CORRECTION_STAGE } : {};
};

async function indentRows(read: Reader, links: Links, person: Person, today: string): Promise<DataRow[]> {
  const docs = await read.group(INDENT_COLLECTION, [
    'indentNumber', 'indentDate', 'requiredDate', 'status', 'items', 'totalAmount', 'createdByName', 'workflowEnrolled', 'currentStepIndex', 'currentStepName', 'assignees', 'boqItemId', 'boqSlNo', 'description', 'unit', 'requestedQty',
  ]);
  return underProjects(docs, links).map((under) => {
    const indent = normalizeIndent(under.id, under.data);
    const awaiting = indent.status === 'Submitted';
    const due = day(indent.requiredDate);
    return supplyRow('Indent', under, pmHref('indent/register', under.link), {
      doc_no: indent.indentNumber, date: day(indent.indentDate), items: named(indent.items.map((item) => item.description)), quantity: quantities(indent.items.map((item) => ({ unit: item.unit, qty: item.requestedQty }))),
      // An old indent carries no price of its own; the register prices it from the BOQ.
      value: indent.totalAmount > 0 ? num(indent.totalAmount) : null, status: indent.status, awaiting, step: awaiting ? text(indent.currentStepName) : null, waiting_with: awaiting ? namesIn(indent.assignees, person) : [],
      due_date: due, days_left: indent.status === 'Rejected' || indent.status === 'Cancelled' ? null : daysLeft(due, today), raised_by: indent.createdByName,
    });
  });
}

async function rfqRows(read: Reader, links: Links, person: Person, today: string): Promise<DataRow[]> {
  const [docs, awards] = await Promise.all([
    read.group('rfqs', ['rfqNumber', 'rfqDate', 'dueDate', 'items', 'vendorNames', 'status', 'createdByName']),
    read.group(RFQ_AWARD_APPROVAL_COLLECTION, ['rfqId', 'vendorName', 'status', 'currentStepName', 'assignees']),
  ]);
  const waiting = linesBy<Raw>(awards.filter(({ data }) => isAwardInApproval({ status: data.status as RfqAwardStatus })), links, 'rfqId');
  return underProjects(docs, links).map((under) => {
    const rfq = readRfq(under.id, under.data);
    const requests = waiting.get(under.key) ?? [];
    const due = day(rfq.dueDate);
    const isOut = rfq.status === 'Sent';
    return supplyRow('RFQ', under, pmHref(`rfq/${under.id}`, under.link), {
      doc_no: rfq.rfqNumber, date: day(rfq.rfqDate), vendors: rfq.vendorNames.filter(Boolean), items: named(rfq.items.map((item) => item.description)), quantity: quantities(rfq.items),
      value: awardedItems(rfq).length ? num(awardedValue(rfq)) : null, status: rfq.status, awaiting: isOut || requests.length > 0, step: requests.map((request) => text(request.currentStepName)).filter(Boolean).join(', '),
      waiting_with: [...new Set(requests.flatMap((request) => namesIn(request.assignees, person)))], due_date: due, days_left: isOut ? daysLeft(due, today) : null,
      linked_to: named(rfq.items.map((item) => item.sourceIndentNumber)), raised_by: rfq.createdByName,
    });
  });
}

async function clearanceRows(read: Reader, links: Links, person: Person): Promise<DataRow[]> {
  const [docs, items, approvals] = await Promise.all([
    read.group(MC_HEADER_COLLECTION, ['mcNumber', 'vendorName', 'mcDate', 'status', 'createdByName', 'decidedAt', 'decidedByName']),
    read.group(MC_ITEM_COLLECTION, ['mcId', 'poNumber', 'itemDescription', 'unit', 'currentMcQty', 'status']),
    read.group('mcClearanceApprovals', ['status', 'currentStepIndex', 'currentStepName', 'assignees']),
  ]);
  const itemsOf = linesBy<McItem>(items, links, 'mcId');
  // A clearance's request has the clearance's own id.
  const requests = new Map(underProjects(approvals, links).map((under) => [under.key, under.data]));
  return underProjects(docs, links).map((under) => {
    const status = (text(under.data.status) ?? 'Draft') as McHeaderStatus;
    const lines = itemsOf.get(under.key) ?? [];
    const qty = (kept: McItem[]) => quantities(kept.map((item) => ({ unit: item.unit, qty: item.currentMcQty })));
    const awaiting = isMcAwaitingDecision(status);
    return supplyRow('Manufacturing clearance', under, pmHref('manufacturing-clearance/documents', under.link), {
      doc_no: text(under.data.mcNumber), date: day(under.data.mcDate), vendors: named([under.data.vendorName]), items: named(lines.map((item) => item.itemDescription)), quantity: qty(lines),
      accepted: qty(lines.filter((item) => item.status === 'Approved')), status: MC_STATUS_TEXT[status] ?? status, awaiting, ...(awaiting ? atStage(requests.get(under.key), person) : {}),
      decided_on: day(under.data.decidedAt), linked_to: named(lines.map((item) => item.poNumber)), counterparty: text(under.data.decidedByName), raised_by: text(under.data.createdByName),
    });
  });
}

async function inspectionRows(read: Reader, links: Links, person: Person, today: string): Promise<DataRow[]> {
  const [docs, items, approvals] = await Promise.all([
    read.group(INSPECTION_CALL_COLLECTION, ['callNumber', 'vendorName', 'callDate', 'inspectionDate', 'inspectorName', 'agency', 'status', 'createdByName']),
    read.group(INSPECTION_CALL_ITEM_COLLECTION, ['callId', 'poNumber', 'itemDescription', 'unit', 'offeredQty', 'acceptedQty', 'status', 'approvalId', 'punchItems']),
    read.group('inspectionResultApprovals', ['callId', 'status', 'currentStepIndex', 'currentStepName', 'assignees']),
  ]);
  const itemsOf = linesBy<InspectionCallItem>(items, links, 'callId');
  const requestsOf = linesBy<Raw>(approvals.filter(({ data }) => isRequestOpen(data as unknown as DecisionRequest)), links, 'callId');
  return underProjects(docs, links).map((under) => {
    const status = (text(under.data.status) ?? 'Draft') as InspectionCallStatus;
    const lines = itemsOf.get(under.key) ?? [];
    const live = status === 'Cancelled' ? lines : lines.filter((item) => item.status !== 'Cancelled');
    const decided = live.filter(isDecidedInspectionItem);
    const requests = requestsOf.get(under.key) ?? [];
    const pending = live.filter((item) => item.status === 'Pending');
    // Inspected, with the result still being approved: there is no visit left to be late for.
    const isInspected = pending.length > 0 && pending.every((item) => requests.some((request) => request.id === item.approvalId));
    const calledFor = day(under.data.callDate);
    const awaiting = status === 'Called' || status === 'Partially Inspected';
    return supplyRow('Inspection call', under, pmHref('inspections/calls', under.link), {
      doc_no: text(under.data.callNumber), date: calledFor, vendors: named([under.data.vendorName]), items: named(live.map((item) => item.itemDescription)),
      quantity: quantities(live.map((item) => ({ unit: item.unit, qty: item.offeredQty }))), accepted: quantities(decided.map((item) => ({ unit: item.unit, qty: item.acceptedQty ?? 0 }))),
      not_accepted: quantities(decided.map((item) => ({ unit: item.unit, qty: rejectedQtyOf(item) })).filter((part) => part.qty > 0)), status: CALL_STATUS_TEXT[status] ?? status, awaiting,
      ...(awaiting ? atStage(requests[0], person) : {}), due_date: calledFor, days_left: callDue({ status, callDate: calledFor ?? '', isInspected }, today).kind === 'closed' ? null : daysLeft(calledFor, today),
      decided_on: day(under.data.inspectionDate), linked_to: named(live.map((item) => item.poNumber)), counterparty: text(under.data.inspectorName) ?? text(under.data.agency),
      open_points: live.reduce((count, item) => count + openPunchItems(item.punchItems).length, 0), raised_by: text(under.data.createdByName),
    });
  });
}

async function ledgerRows(read: Reader, links: Links, person: Person, today: string, stage: SupplyLedgerStage): Promise<DataRow[]> {
  const { headerCollection, itemCollection } = supplyStage(stage);
  const { kind, path } = LEDGER_KIND[stage];
  const [headers, items] = await Promise.all([
    // `meta` is read by name: it also holds the site contact's phone and the delivery address.
    read.group(headerCollection, [
      'docNumber', 'vendorName', 'docDate', 'decidedDate', 'status', 'counterparty', 'createdByName', 'meta.validUntil', 'meta.dispatchBy', 'meta.dispatchNumber', 'meta.challanNo', 'meta.vehicleNo', 'workflowStatus', 'workflowStage', 'assignees',
    ]),
    read.group(itemCollection, ['docId', 'poId', 'poNumber', 'itemDescription', 'unit', 'presentedQty', 'acceptedQty', 'status', 'observations', 'shortQty', 'damagedQty']),
  ]);
  const unders = new Map(underProjects(headers, links).map((under) => [under.key, under]));
  const docs = [...unders].map(([key, { data }]) => ({ ...data, id: key, stage }) as unknown as SupplyDoc);
  const lines = underProjects(items, links).map(({ key, projectId, data }) => ({ ...data, id: key, docId: `${projectId}.${String(data.docId)}`, stage }) as unknown as SupplyDocItem);
  return buildSupplyRegister(docs, lines).map((record) => {
    const under = unders.get(record.id)!;
    const { doc } = record;
    const meta = (field: string) => supplyMetaValue(doc, field);
    const awaiting = isAwaitingDecision(record.status);
    const qty = (field: 'presentedQty' | 'acceptedQty' | 'notAcceptedQty') => (record.totals.some((total) => total[field] > 0) ? supplyTotalText(record.totals, field) : null);
    const isAtStage = stage === 'mvac' && record.status !== 'Draft' && record.status !== 'Cancelled' && under.data.workflowStatus !== 'Completed';
    const due = day(stage === 'mdcc' ? meta('validUntil') : stage === 'di' ? meta('dispatchBy') : null);
    // A certificate runs out whether or not it has been given; a dispatch is late only until it has gone.
    const counts = stage === 'mdcc' ? record.status !== 'Draft' && record.status !== 'Cancelled' : awaiting;
    return supplyRow(kind, under, pmHref(path, under.link, `&focus=${encodeURIComponent(under.id)}`), {
      doc_no: record.docNumber, date: day(record.docDate), vendors: named([record.vendorName]), items: named(record.items.map((item) => item.itemDescription)), quantity: qty('presentedQty'), accepted: qty('acceptedQty'),
      not_accepted: qty('notAcceptedQty'), status: record.status, awaiting,
      ...(isAtStage ? (under.data.workflowStatus === 'Rejected' ? { step: 'Rejected' } : { step: text(under.data.workflowStage), waiting_with: namesIn(under.data.assignees, person) }) : {}),
      due_date: due, days_left: counts ? daysLeft(due, today) : null, decided_on: day(record.decidedDate), linked_to: named([...record.poNumbers, meta('dispatchNumber')]), counterparty: text(record.counterparty),
      open_points: record.openObservationCount, transport: [meta('challanNo'), meta('vehicleNo')].filter(Boolean).join(', '), raised_by: text(doc.createdByName),
    });
  });
}

const supplyDocuments: DataSource = {
  id: 'supply_documents',
  module: PM,
  title: 'Indents, RFQs, clearances, inspections, dispatches and GRNs',
  about: 'One row per document of a project\'s supply chain, told apart by kind: indent, RFQ, manufacturing clearance, inspection call, MDCC (the client\'s dispatch clearance), dispatch instruction, GRN (goods receipt) and MVAC (joint acceptance). Use for "pending indents", "GRNs this month", "inspections due", "MDCC expiring", "status of <document number>". Purchase orders are in purchase_orders, vendors\' prices in rfq_quotes.',
  name: 'doc_no',
  fields: [
    { key: 'kind', label: 'Kind', type: 'text', values: Object.keys(SUPPLY_KINDS) },
    { key: 'doc_no', label: 'Number', type: 'text' },
    PROJECT,
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'vendors', label: 'Vendor', type: 'list', about: 'On an RFQ, every vendor asked' },
    { key: 'items', label: 'Items', type: 'list' },
    { key: 'quantity', label: 'Quantity', type: 'text', about: 'By unit: asked for, offered, sent or received' },
    { key: 'accepted', label: 'Quantity accepted', type: 'text', about: 'Cleared, passed, dispatched or accepted, by unit' },
    { key: 'not_accepted', label: 'Quantity not accepted', type: 'text', about: 'Rejected, short or damaged' },
    { key: 'value', label: 'Value', type: 'money', about: 'Indent: budget value. RFQ: value awarded. Other kinds have none' },
    { key: 'status', label: 'Status', type: 'text', about: `Indent: Draft, Submitted, Approved, Rejected, Cancelled. RFQ: Draft, Sent, Partially Awarded, Awarded, Closed, Cancelled. Clearance: ${Object.values(MC_STATUS_TEXT).join(', ')}. Inspection: ${Object.values(CALL_STATUS_TEXT).join(', ')}. Others: ${SUPPLY_DOC_STATUSES.join(', ')} (Open is awaiting a decision)` },
    { key: 'awaiting', label: 'Still waiting for a decision', type: 'yesno', about: 'For an RFQ: quotes or the award still to come' },
    STEP,
    WAITING_WITH,
    { key: 'due_date', label: 'Due date', type: 'date', about: 'Indent: material required by. RFQ: quotes due. Inspection call: inspection date. MDCC: valid until. Dispatch instruction: dispatch by' },
    { key: 'days_left', label: 'Days left', type: 'number', about: 'To the due date while it still matters; negative when it has passed' },
    { key: 'decided_on', label: 'Decided, inspected or received on', type: 'date' },
    { key: 'linked_to', label: 'Linked numbers', type: 'list', about: 'The indents of an RFQ; the purchase orders of the others, and a GRN\'s dispatch instruction' },
    { key: 'counterparty', label: 'Decided by', type: 'text', about: 'Clearance: who decided. Inspection: inspector. MDCC and MVAC: client representative. Dispatch: transporter. GRN: received by' },
    { key: 'open_points', label: 'Open punch points or observations', type: 'number' },
    { key: 'transport', label: 'Challan, vehicle or LR number', type: 'text' },
    { key: 'raised_by', label: 'Raised by', type: 'text' },
  ],
  brief: ['kind', 'doc_no', 'project', 'date', 'vendors', 'quantity', 'accepted', 'status', 'step', 'waiting_with', 'due_date', 'days_left'],
  open: (viewer) => Object.values(SUPPLY_KINDS).some((resource) => holds(viewer, 'View', resource)),
  async load(read, today) {
    const [links, person] = await Promise.all([pmLinks(read), namesOf(read, 'users')]);
    return (await Promise.all([
      indentRows(read, links, person, today), rfqRows(read, links, person, today), clearanceRows(read, links, person), inspectionRows(read, links, person, today),
      ...SUPPLY_LEDGER_STAGES.map((stage) => ledgerRows(read, links, person, today, stage)),
    ])).flat();
  },
  // Each kind answers to the right of its own screen.
  visible: (viewer) => (row) => typeof row.scope.right === 'string' && sees(viewer, 'View', row.scope.right, row.scope.projectId),
};

const rfqQuotes: DataSource = {
  id: 'rfq_quotes',
  module: PM,
  title: 'Vendors\' quotes on RFQs',
  about: 'One row per vendor on an RFQ: what it quoted, on what terms, and what was awarded to it. Use to compare vendors on an RFQ, or for "who has not quoted yet".',
  name: 'vendor',
  fields: [
    { key: 'rfq_no', label: 'RFQ number', type: 'text' },
    PROJECT,
    { key: 'vendor', label: 'Vendor', type: 'text' },
    { key: 'status', label: 'Quote', type: 'text', values: ['Pending', 'Received'] },
    { key: 'rfq_status', label: 'RFQ status', type: 'text' },
    { key: 'submitted_on', label: 'Quote date', type: 'date' },
    { key: 'items_quoted', label: 'Items with a price', type: 'number', about: 'Compare with items_asked: a lower total may cover fewer items' },
    { key: 'items_asked', label: 'Items asked for', type: 'number' },
    { key: 'quoted', label: 'Quoted total', type: 'money' },
    { key: 'landed_cost', label: 'Landed cost', type: 'money', about: 'With discount and charges, without GST: the figure vendors are compared on' },
    { key: 'gst_pct', label: 'GST %', type: 'number' },
    { key: 'payment_terms', label: 'Payment terms', type: 'text' },
    { key: 'delivery_time', label: 'Delivery time', type: 'text' },
    { key: 'valid_until', label: 'Quote valid until', type: 'date' },
    { key: 'awarded', label: 'Awarded value', type: 'money' },
  ],
  brief: ['rfq_no', 'project', 'vendor', 'status', 'items_quoted', 'items_asked', 'quoted', 'landed_cost', 'delivery_time', 'awarded'],
  ...onProject(`${PM}.RFQ`),
  async load(read) {
    const [links, docs, quotes] = await Promise.all([
      pmLinks(read),
      read.group('rfqs', ['rfqNumber', 'rfqDate', 'dueDate', 'items', 'vendorNames', 'status', 'createdByName']),
      read.group('quotes', ['vendorId', 'vendorName', 'status', 'submittedDate', 'items', 'totalAmount', 'landedCost', 'gstPct', 'paymentTerms', 'deliveryTime', 'validityDate']),
    ]);
    const rfqs = new Map(underProjects(docs, links).map((under) => [under.key, { under, rfq: readRfq(under.id, under.data) }]));
    return quotes.filter(({ path }) => /^projects\/[^/]+\/rfqs\/[^/]+\/quotes\/[^/]+$/.test(path)).flatMap(({ id, path, data }) => {
      const found = rfqs.get(`${parentId(path, 2)}.${parentId(path)}`);
      if (!found) return [];
      const { under, rfq } = found;
      const isIn = data.status === 'Received';
      const won = awardedItems(rfq).filter((item) => item.awardedVendorId === (text(data.vendorId) ?? id));
      return [{
        id: `${under.key}.${id}`,
        href: pmHref(`rfq/${under.id}`, under.link),
        scope: { projectId: under.projectId },
        values: filled({
          rfq_no: rfq.rfqNumber, project: under.link.name, vendor: text(data.vendorName), status: isIn ? 'Received' : 'Pending', rfq_status: rfq.status, submitted_on: day(data.submittedDate),
          items_quoted: isIn ? rows(data.items).filter((item) => (num(item.rate) ?? 0) > 0).length : 0, items_asked: rfq.items.length, quoted: isIn ? num(data.totalAmount) : null, landed_cost: isIn ? num(data.landedCost) : null,
          gst_pct: num(data.gstPct), payment_terms: short(data.paymentTerms), delivery_time: short(data.deliveryTime), valid_until: day(data.validityDate),
          awarded: won.length ? num(awardedValue({ items: won })) : null,
        }),
      }];
    });
  },
};

/* ── JMC ─────────────────────────────────────────────────────────────────────────────────────── */

const projectJmcs: DataSource = {
  id: 'project_jmc',
  module: PM,
  title: 'JMC of Project Management',
  about: 'Joint measurement certificates on a project\'s own register: value measured, value certified, and the stage each waits at. Rows marked also_in_billing_recon are the same certificates as in jmc_mvac_entries: use one list or the other, and never add the two together.',
  name: 'jmc_no',
  fields: [
    { key: 'jmc_no', label: 'JMC number', type: 'text' },
    PROJECT,
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'work_order', label: 'Work order', type: 'text' },
    { key: 'items', label: 'Items', type: 'list' },
    { key: 'value', label: 'JMC value', type: 'money' },
    { key: 'certified', label: 'Certified value', type: 'money' },
    { key: 'certified_pct', label: 'Certified %', type: 'number' },
    { key: 'status', label: 'Status', type: 'text' },
    { key: 'step', label: 'Stage', type: 'text' },
    WAITING_WITH,
    { key: 'due_date', label: 'Stage due by', type: 'date' },
    { key: 'days_left', label: 'Days left', type: 'number', about: 'At the stage it waits at; negative when late' },
    { key: 'raised_by', label: 'Raised by', type: 'text' },
    { key: 'also_in_billing_recon', label: 'Also in Billing Recon', type: 'yesno' },
  ],
  brief: ['jmc_no', 'project', 'date', 'value', 'certified', 'status', 'step', 'waiting_with', 'days_left'],
  open: (viewer) => holds(viewer, 'View Log', `${PM}.JMC`),
  async load(read, today) {
    const [links, docs, workflow, person, projects] = await Promise.all([
      pmLinks(read),
      read.group('jmcEntries', ['jmcNo', 'jmcDate', 'createdAt', 'woNo', 'items', 'history', 'status', 'stage', 'currentStepId', 'assignees', 'deadline']),
      read.one('workflows/jmc-workflow'),
      namesOf(read, 'users'),
      read.all('projects', ['billingReconSeparation.separatedAt']),
    ]);
    const steps = rows(workflow?.data.steps).map((step) => ({ id: String(step.id), name: text(step.name) ?? '' })) satisfies JmcWorkflowStepLike[];
    const separated = new Set(projects.filter(({ data }) => isBillingReconSeparated(data as unknown as RegisterProject)).map(({ id }) => id));
    const unders = new Map(underProjects(docs, links).map((under) => [under.key, under]));
    return jmcRecords([...unders].map(([key, { data }]) => ({ ...data, id: key }) as unknown as JmcRegisterEntry), steps).map((record) => {
      const under = unders.get(record.id)!;
      const waits = record.place.kind === 'stage';
      const due = day(record.deadline);
      return {
        id: record.id,
        href: pmHref('jmc/log', under.link),
        scope: { projectId: under.projectId },
        values: filled({
          jmc_no: record.jmcNo, project: under.link.name, date: day(under.data.jmcDate) ?? day(record.date), work_order: record.woNo, items: named(record.lines.map((line) => line.description)), value: num(record.value),
          certified: num(record.certified), certified_pct: num(record.certifiedPct), status: record.status, step: record.stage === '—' ? null : record.stage, waiting_with: waits ? namesIn(under.data.assignees, person) : [],
          due_date: due, days_left: daysLeft(due, today), raised_by: record.raisedBy, also_in_billing_recon: !separated.has(under.projectId),
        }),
      };
    });
  },
  visible: (viewer) => (row) => sees(viewer, 'View Log', `${PM}.JMC`, row.scope.projectId),
};

/* ── Tower Progress ──────────────────────────────────────────────────────────────────────────── */

const TOWER_STATUS = { type: 'text', values: TOWER_ACTIVITY_STATUSES } as const;
const STANDARD = [
  { key: 'survey', field: 'survey', done: null },
  { key: 'row', field: 'right_of_way', done: null },
  { key: 'foundation', field: 'foundation', done: 'foundation_done' },
  { key: 'erection', field: 'erection', done: 'erection_done' },
  { key: 'stringing', field: 'stringing', done: 'stringing_done' },
  { key: 'opgw', field: 'opgw', done: 'opgw_done' },
] as const;

const towers: DataSource = {
  id: 'towers',
  module: PM,
  title: 'Towers of transmission lines',
  about: 'One row per tower (or substation bay) of a project\'s line, with the status of foundation, erection, stringing and the other activities and the day each was finished. Count by project and status for "how many foundations are done". Completed, Under Verification and Approved all mean the work is finished. Stringing is the span from this tower to the next.',
  name: 'tower',
  fields: [
    { key: 'tower', label: 'Tower number', type: 'text' },
    { key: 'location_no', label: 'Location number', type: 'text' },
    PROJECT,
    { key: 'structure', label: 'Structure', type: 'text', values: ['Tower', 'Bay'], about: 'A bay is where the line ends at a substation; it takes no tower work' },
    { key: 'type', label: 'Tower type', type: 'text' },
    { key: 'section', label: 'Section', type: 'text' },
    { key: 'place', label: 'Place', type: 'text' },
    { key: 'contractor', label: 'Contractor', type: 'text' },
    { key: 'progress', label: 'Progress %', type: 'number', about: 'Every activity counts the same; a started one counts half' },
    { key: 'survey', label: 'Survey', ...TOWER_STATUS },
    { key: 'right_of_way', label: 'Right of way (ROW)', ...TOWER_STATUS },
    { key: 'foundation', label: 'Foundation', ...TOWER_STATUS },
    { key: 'foundation_done', label: 'Foundation finished on', type: 'date' },
    { key: 'erection', label: 'Erection', ...TOWER_STATUS },
    { key: 'erection_done', label: 'Erection finished on', type: 'date' },
    { key: 'stringing', label: 'Conductor stringing', ...TOWER_STATUS },
    { key: 'stringing_done', label: 'Stringing finished on', type: 'date' },
    { key: 'opgw', label: 'OPGW stringing', ...TOWER_STATUS },
    { key: 'opgw_done', label: 'OPGW finished on', type: 'date' },
    { key: 'other_activities', label: 'Other activities', type: 'list', about: 'Activities the project added of its own, as "name: status"' },
    { key: 'held_up', label: 'Held up', type: 'list', about: 'Activities on hold, blocked or rejected, with the reason' },
    { key: 'last_update', label: 'Last update', type: 'date' },
  ],
  brief: ['tower', 'location_no', 'project', 'progress', 'foundation', 'erection', 'stringing', 'held_up'],
  ...onProject(`${PM}.Tower Progress`),
  async load(read) {
    const [links, docs, settings] = await Promise.all([
      pmLinks(read),
      read.group(TOWER_COLLECTION, ['towerNo', 'locationNo', 'towerType', 'section', 'location', 'contractor', 'kind', 'spansTo', 'spanToNextM', 'sequence', 'activities', 'branchActivities']),
      read.group(TOWER_SETTINGS_COLLECTION, ['activities']),
    ]);
    const configOf = new Map(underProjects(settings, links).map(({ projectId, data }) => [projectId, data.activities]));
    const byProject = new Map<string, Under[]>();
    for (const under of underProjects(docs, links)) if (text(under.data.towerNo)) pushTo(byProject, under.projectId, under);
    return [...byProject].flatMap(([projectId, unders]) => {
      // Read against this project's own list: the library's shared list belongs to whichever project a screen has open.
      const activities = readActivityConfig(configOf.get(projectId)).filter((activity) => activity.enabled);
      const line = unders.map(({ id, data }): ProjectTower => ({
        ...readTower(id, data), activities: Object.fromEntries(activities.map(({ key }) => [key, readActivityState((data.activities as Raw | undefined)?.[key])])),
      }));
      const spansOf = new Map<string, TowerSpan[]>();
      for (const span of buildTowerSpans(line)) pushTo(spansOf, span.from.id, span);
      return line.map((tower, index) => {
        const { link, key: rowId } = unders[index]!;
        const readings = isBay(tower) ? [] : activities.flatMap((activity) => {
          const states = activity.measure === 'span' ? (spansOf.get(tower.id) ?? []).map((span) => spanActivityState(span, activity.key)) : [tower.activities[activity.key]!];
          if (!states.length) return [];
          const status = leastAdvancedStatus(states.map((state) => state.status));
          const reason = states.find((state) => state.status === status)?.reason;
          return [{ ...activity, status, done: isActivityComplete(status) ? states.map((state) => day(state.completedDate)).filter(Boolean).sort().at(-1) ?? null : null, held: isActivityException(status) ? `${activity.label}: ${status}${reason ? `, ${short(reason)}` : ''}` : null }];
        });
        const reading = new Map(readings.map((entry) => [entry.key, entry]));
        const earned = activities.reduce((sum, { key }) => sum + activityStatusCredit(tower.activities[key]!.status), 0);
        const values: Record<string, DataValue | undefined> = {
          tower: tower.towerNo, location_no: tower.locationNo, project: link.name, structure: isBay(tower) ? 'Bay' : 'Tower', type: tower.towerType, section: tower.section, place: tower.location, contractor: tower.contractor,
          progress: isBay(tower) || !activities.length ? null : Math.round((earned / activities.length) * 100),
          other_activities: readings.filter((entry) => !STANDARD.some(({ key }) => key === entry.key)).map((entry) => `${entry.label}: ${entry.status}`),
          held_up: readings.flatMap((entry) => entry.held ?? []),
          last_update: Object.values(tower.activities).map((state) => day(state.lastUpdatedAt)).filter(Boolean).sort().at(-1),
        };
        for (const { key, field, done } of STANDARD) {
          values[field] = reading.get(key)?.status;
          if (done) values[done] = reading.get(key)?.done;
        }
        return { id: rowId, href: towerProgressHref(link.mappingId, `towers/${tower.id}`), scope: { projectId }, values: filled(values) };
      });
    });
  },
};

/* ── Daily progress ──────────────────────────────────────────────────────────────────────────── */

const DPR = `${PM}.DPR`;
const SITE = `${PM}.Site Progress`;
const DAY_REGISTERS = ['Daily Progress', 'Site Progress'] as const;
const REGISTER: DataField = { key: 'register', label: 'Register', type: 'text', values: DAY_REGISTERS, about: 'Daily Progress is the report against the BOQ; Site Progress is the site\'s own log of the same days, against its own items. Never add the two together' };
const DAY_FIELDS = ['scope', 'date', 'status', 'lines', 'manpower', 'equipment', 'weather', 'lostTimeHours', 'lostTimeReason', 'hindrances', 'preparedByName', 'submittedByName'];

interface DayLine { no: string | null; item: string | null; unit: string | null; done: number | null; planned: number | null; place?: string | null; agency?: string | null; note?: string | null }
interface DaySheet { under: Under; right: string; register: (typeof DAY_REGISTERS)[number]; href: string; lines: DayLine[] }

/** Both registers hold one document per scope and day, with the same diary beside the lines. */
async function daySheets(read: Reader): Promise<DaySheet[]> {
  const [links, sheets, entries, siteItems, breakdowns] = await Promise.all([
    pmLinks(read), read.group(DPR_ENTRY_COLLECTION, DAY_FIELDS), read.group(DPR_SITE_ENTRY_COLLECTION, DAY_FIELDS), read.group(DPR_SITE_ITEM_COLLECTION, ['scope', 'slNo', 'description', 'unit']),
    read.group(DPR_SITE_BREAKDOWN_COLLECTION, ['itemId', 'scope', 'nodes', 'countBy']),
  ]);
  const items = new Map(underProjects(siteItems, links).map(({ id, key, data }) => [key, sanitizeDprSiteItem({ ...data, id })]));
  const trees = new Map(underProjects(breakdowns, links).map(({ id, key, data }) => {
    const { nodes, countBy } = sanitizeDprSiteItemBreakdown({ ...data, id });
    return [key, buildDprSiteTree(nodes, items.get(key)?.unit ?? '', countBy)] as const;
  }));
  return [
    ...underProjects(sheets, links).map((under): DaySheet => ({
      under, right: DPR, register: 'Daily Progress', href: pmHref('dpr/log', under.link),
      lines: rows(under.data.lines).map((line) => {
        const { planned, actual, entered } = dprRecordLineFigures(line as unknown as DprLine);
        return {
          no: text(line.boqSlNo) ?? text(line.erpSlNo), item: short(line.description, 300), unit: text(line.unit), done: entered ? num(actual) : null, planned: planned > 0 ? num(planned) : null, place: text(line.location),
          agency: text(line.agency), note: short(line.remarks),
        };
      }),
    })),
    ...underProjects(entries, links).map((under): DaySheet => ({
      under, right: SITE, register: 'Site Progress', href: pmHref('dpr/site', under.link),
      lines: sanitizeDprSiteEntry({ ...under.data, id: under.id }).lines.map((line) => {
        const key = `${under.projectId}.${line.boqItemId}`;
        const item = items.get(key);
        const part = line.nodeId ? trees.get(key)?.nodes.get(line.nodeId) : undefined;
        return { no: item?.slNo ?? null, item: short([item?.description, part?.description].filter(Boolean).join(' › '), 300), unit: part?.unit ?? (line.nodeId ? null : item?.unit ?? null), done: num(line.qty), planned: null, note: short(line.remarks) };
      }),
    })),
  ];
}

/** The two registers answer to their own rights; site staff may hold only theirs. */
const dayAccess = {
  open: (viewer: DataViewer) => holds(viewer, 'View', DPR) || holds(viewer, 'View', SITE),
  visible: (viewer: DataViewer) => (row: DataRow) => (row.scope.right === DPR || row.scope.right === SITE) && sees(viewer, 'View', row.scope.right, row.scope.projectId),
};

const dailyProgress: DataSource = {
  id: 'daily_progress',
  module: PM,
  title: 'Daily progress, item by item',
  about: 'One row per item and day: the quantity of work done, against the day\'s plan where there is one. Use for "what was done on <date> at <project>", "how much <work> this month". Manpower, plant, weather and hindrances of the day are in daily_reports. Quantities of different units must not be added together.',
  name: 'item',
  fields: [
    REGISTER,
    PROJECT,
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'scope', label: 'Scope', type: 'text', values: DPR_SCOPES },
    { key: 'item_no', label: 'BOQ or item number', type: 'text' },
    { key: 'item', label: 'Item', type: 'text' },
    { key: 'unit', label: 'Unit', type: 'text' },
    { key: 'done', label: 'Done that day', type: 'number' },
    { key: 'planned', label: 'Planned for the day', type: 'number' },
    { key: 'place', label: 'Location', type: 'text' },
    { key: 'agency', label: 'Agency', type: 'text' },
    { key: 'note', label: 'Remark', type: 'text' },
    { key: 'status', label: 'Status', type: 'text', values: DPR_STATUSES, about: 'Reports count Submitted days only' },
  ],
  brief: ['register', 'project', 'date', 'scope', 'item_no', 'item', 'unit', 'done', 'planned', 'status'],
  ...dayAccess,
  async load(read) {
    return (await daySheets(read)).flatMap(({ under, right, register, href, lines }) => lines.map((line, index) => ({
      id: `${register === 'Daily Progress' ? 'dpr' : 'site'}.${under.key}.${index}`,
      href,
      scope: { projectId: under.projectId, right },
      values: filled({
        register, project: under.link.name, date: day(under.data.date), scope: text(under.data.scope), item_no: line.no, item: line.item, unit: line.unit, done: line.done, planned: line.planned, place: line.place, agency: line.agency, note: line.note,
        status: text(under.data.status) ?? 'Draft',
      }),
    })));
  },
};

const dailyReports: DataSource = {
  id: 'daily_reports',
  module: PM,
  title: 'Daily site reports',
  about: 'One row per project, scope and day: people and plant on site, weather, time lost and why, hindrances, and whether the day was submitted. Use for "how many people were on site", "hindrances this week", "was the DPR filed for <date>". The work done is in daily_progress.',
  name: 'project',
  fields: [
    REGISTER,
    PROJECT,
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'scope', label: 'Scope', type: 'text', values: DPR_SCOPES },
    { key: 'status', label: 'Status', type: 'text', values: DPR_STATUSES },
    { key: 'items', label: 'Items recorded', type: 'number' },
    { key: 'people', label: 'People on site', type: 'number' },
    { key: 'trades', label: 'People by trade', type: 'list' },
    { key: 'plant', label: 'Plant on site', type: 'list' },
    { key: 'weather', label: 'Weather', type: 'text' },
    { key: 'lost_hours', label: 'Hours lost', type: 'number' },
    { key: 'lost_reason', label: 'Why time was lost', type: 'text' },
    { key: 'hindrances', label: 'Hindrances', type: 'text' },
    { key: 'prepared_by', label: 'Prepared by', type: 'text' },
    { key: 'submitted_by', label: 'Submitted by', type: 'text' },
  ],
  brief: ['register', 'project', 'date', 'scope', 'status', 'items', 'people', 'lost_hours', 'hindrances'],
  ...dayAccess,
  async load(read) {
    return (await daySheets(read)).map(({ under, right, register, href, lines }) => {
      const { data } = under;
      const people = rows(data.manpower).filter((row) => dprNumber(row.count) > 0);
      return {
        id: `${register === 'Daily Progress' ? 'dpr' : 'site'}.${under.key}`,
        href,
        scope: { projectId: under.projectId, right },
        values: filled({
          register, project: under.link.name, date: day(data.date), scope: text(data.scope), status: text(data.status) ?? 'Draft', items: lines.length, people: people.length ? num(people.reduce((sum, row) => sum + dprNumber(row.count), 0)) : null,
          trades: people.map((row) => `${text(row.trade) ?? 'Not named'}: ${dprNumber(row.count)}`), plant: rows(data.equipment).filter((row) => text(row.name)).map((row) => `${text(row.name)}: ${dprNumber(row.deployed)}`),
          weather: short(data.weather), lost_hours: num(data.lostTimeHours), lost_reason: short(data.lostTimeReason), hindrances: short(data.hindrances, 400), prepared_by: text(data.preparedByName), submitted_by: text(data.submittedByName),
        }),
      };
    });
  },
};

/* ── Project Controls ────────────────────────────────────────────────────────────────────────── */

const CONTROL_KINDS = Object.values(CONTROL_REGISTERS).map((register) => register.singular);

const projectControls: DataSource = {
  id: 'project_controls',
  module: PM,
  title: 'Risks, issues, non-conformances, safety and milestones',
  about: 'The records a project is controlled by, told apart by kind: risk, issue, NCR (non-conformance), safety event and milestone. Use for "open risks", "overdue NCRs", "next milestones", "accidents this month".',
  name: 'title',
  fields: [
    { key: 'kind', label: 'Kind', type: 'text', values: CONTROL_KINDS },
    { key: 'number', label: 'Number', type: 'text' },
    { key: 'title', label: 'Title', type: 'text' },
    PROJECT,
    { key: 'category', label: 'Category', type: 'text' },
    { key: 'level', label: 'Level', type: 'text', about: 'Risk: Low, Medium, High, Extreme. Issue: priority. NCR: severity. Safety: type of event' },
    { key: 'status', label: 'Status', type: 'text' },
    { key: 'open', label: 'Still open', type: 'yesno', about: 'False once closed, or achieved for a milestone' },
    { key: 'owner', label: 'Responsible person', type: 'text' },
    { key: 'raised_on', label: 'Raised or happened on', type: 'date' },
    { key: 'due_date', label: 'Due date', type: 'date', about: 'A milestone\'s forecast date once it has one, else its baseline' },
    { key: 'days_left', label: 'Days left', type: 'number', about: 'Only while open; negative when overdue' },
    { key: 'closed_on', label: 'Closed or achieved on', type: 'date' },
    { key: 'slip_days', label: 'Days late against the baseline', type: 'number', about: 'Milestones only' },
    { key: 'location', label: 'Location', type: 'text' },
    { key: 'contractor', label: 'Contractor or vendor', type: 'text' },
    { key: 'cost_exposure', label: 'Cost exposure', type: 'money', about: 'Risks only: what it would cost if it happened' },
    { key: 'lost_days', label: 'Days lost', type: 'number', about: 'Safety events only' },
    { key: 'description', label: 'Description', type: 'text' },
    { key: 'action', label: 'Mitigation, resolution or corrective action', type: 'text' },
  ],
  brief: ['kind', 'number', 'title', 'project', 'level', 'status', 'owner', 'due_date', 'days_left', 'slip_days'],
  ...onProject(`${PM}.Project Controls`),
  async load(read, today) {
    const [links, docs, stored] = await Promise.all([pmLinks(read), read.group(CONTROLS_COLLECTION, ['register', 'number', 'status', 'values', 'ownerId', 'history']), read.one('projectManagementSettings/controls')]);
    const settings = resolveControlsSettings(stored?.data);
    return underProjects(docs, links).flatMap(({ id, key, projectId, link, data }) => {
      const record = readControlRecord(id, data);
      // A register switched off in Settings has no page any more, and a hidden field no place on it.
      if (!record || !settings.registers[record.register].enabled) return [];
      const { fieldModes } = settings.registers[record.register];
      const value = (field: string) => (fieldModes[field] === 'hidden' ? null : record.values[field]);
      const register = CONTROL_REGISTERS[record.register];
      const open = !isControlClosed(record);
      const due = controlDueDate(record);
      // As `controlClosedOn` finds it, but on the calendar in India: the history says "Status: Open → Closed · Changed …".
      const ending = [...record.history].reverse().find((entry) => register.closed.includes(/^Status: .+ → (.+)$/.exec(String(entry.text).split(' · ')[0]!)?.[1] ?? ''));
      return [{
        id: key,
        href: pmHref(`controls/${record.register}`, link, `&record=${encodeURIComponent(id)}`),
        scope: { projectId },
        values: filled({
          kind: register.singular, number: record.number, title: short(value('title'), 300), project: link.name, category: text(value('category')), level: controlGrade(record), status: record.status, open, owner: text(value('owner')),
          raised_on: day(value('raisedOn')) ?? day(value('eventDate')) ?? day(record.history[0]?.at), due_date: due, days_left: open ? daysLeft(due, today) : null,
          closed_on: open ? null : day(value('actualDate')) ?? day((ending ?? record.history[0])?.at), slip_days: milestoneSlipDays(record), location: text(value('location')), contractor: text(value('contractor')),
          cost_exposure: num(value('costExposure')), lost_days: num(value('lostDays')), description: short(value('description'), 400), action: short(value('mitigation') ?? value('resolution') ?? value('correctiveAction'), 400),
        }),
      }];
    });
  },
};

/* ── Drawings: the Master Drawing List, and Project Management's own ─────────────────────────── */

const DRAWING_FIELDS: readonly DataField[] = [
  { key: 'drawing', label: 'Drawing', type: 'text' },
  { key: 'item_no', label: 'Item number', type: 'text' },
  PROJECT,
  { key: 'group', label: 'Group', type: 'text' },
  { key: 'doc_no', label: 'Document number', type: 'text' },
  { key: 'drawing_no', label: 'Drawing number', type: 'text' },
  { key: 'status', label: 'Status', type: 'text', values: OVERALL_STATUSES },
  { key: 'stage', label: 'Stage', type: 'text' },
  { key: 'approved', label: 'Approved', type: 'yesno', about: 'With or without comments' },
  { key: 'revision', label: 'Latest revision', type: 'text' },
  { key: 'with', label: 'With whom', type: 'text', values: Object.values(COURT_LABEL), about: 'Who has to act next' },
  { key: 'days_waiting', label: 'Days with them', type: 'number' },
  { key: 'planned_start', label: 'Planned start', type: 'date' },
  { key: 'planned_end', label: 'Planned end', type: 'date' },
  { key: 'days_left', label: 'Days left', type: 'number', about: 'To the planned end while not approved; negative when overdue' },
  { key: 'first_submitted', label: 'First submitted on', type: 'date' },
  { key: 'approved_on', label: 'Approved on', type: 'date' },
  { key: 'assigned_to', label: 'Assigned to', type: 'text' },
];
const DRAWING_BRIEF = ['drawing', 'drawing_no', 'project', 'status', 'stage', 'revision', 'with', 'days_waiting', 'planned_end', 'days_left', 'assigned_to'];

/** A stored drawing record with every list present; both registers keep the same one. */
const drawingItem = (id: string, data: Raw): DrawingItem => {
  const record = (raw: Raw) => ({ ...raw, revisions: rows(raw.revisions), status: text(raw.status) ?? 'Pending' });
  return { ...record(data), id, description: short(data.description, 300) ?? '', subDrawings: rows(data.subDrawings).map(record) } as unknown as DrawingItem;
};

const drawingValues = ({ item, record, sub, label }: DrawingUnit, stage: string, today: string): Record<string, DataValue | undefined> => {
  const approved = isApproved(record.status);
  const { court, days } = ballInCourt(record, today);
  const end = day(record.plannedEndDate);
  return {
    drawing: label, item_no: text(item.slNo), group: text(item.group), doc_no: text(record.docNo), drawing_no: text(record.drawingNo), status: record.status, stage, approved, revision: latestRevision(record.revisions)?.round,
    with: COURT_LABEL[court], days_waiting: days, planned_start: day(record.plannedStartDate), planned_end: end, days_left: approved ? null : daysLeft(end, today), first_submitted: day(record.firstSubmittedOn),
    approved_on: approved ? day(record.approveDate) : null, assigned_to: text(sub?.assignedToName),
  };
};

const projectDrawings: DataSource = {
  id: 'project_drawings',
  module: PM,
  title: 'Drawings of projects (Project Management)',
  about: 'Drawings a project\'s BOQ items need, on Project Management\'s drawing list (MDL): revision, approval, and whether the vendor still owes them. Use for "drawings pending on <project>". The Master Drawing List module keeps a separate register: see drawings.',
  name: 'drawing',
  fields: DRAWING_FIELDS.filter((field) => field.key !== 'group').map((field) => (field.key === 'stage' ? { ...field, values: MDL_DRAWING_STAGES } : field.key === 'item_no' ? { ...field, label: 'BOQ number' } : field)),
  brief: DRAWING_BRIEF,
  ...onProject(`${PM}.MDL`),
  async load(read, today) {
    const [links, boq, docs, orders] = await Promise.all([
      pmLinks(read),
      read.group('boqItems', BOQ_FIELDS),
      read.group(MDL_COLLECTION, ['docNo', 'drawingNo', 'plannedStartDate', 'plannedEndDate', 'revisions', 'approveDate', 'status', 'firstSubmittedOn', 'subDrawings']),
      read.group(PO_COLLECTION, PO_FIELDS),
    ]);
    const drawings = new Map(underProjects(docs, links).map((under) => [under.key, under.data]));
    const ordered = new Set(underProjects(orders, links).filter(({ data }) => data.status !== 'Cancelled').flatMap(({ projectId, data }) => rows(data.items).map((item) => `${projectId}.${String(item.boqItemId)}`)));
    return underProjects(boq, links).filter(({ data }) => text(data.MDL)?.toLowerCase() === 'yes').flatMap(({ id, key, projectId, link, data }) => {
      const item = drawingItem(id, { ...drawings.get(key), slNo: data['BOQ SL No'], description: data.Description });
      return drawingUnits([item]).map((unit) => ({
        id: `${key}.${unit.sub?.id ?? 'own'}`,
        href: pmHref('mdl', link),
        scope: { projectId },
        values: filled({ project: link.name, ...drawingValues(unit, computeMdlDrawingStage(unit.record as unknown as MdlSubDrawing, ordered.has(key)), today) }),
      }));
    });
  },
};

const mdlAccess = (viewer: DataViewer) => resolveMdlAccess(viewer.permissions as unknown as PermissionSubject, viewer.projectIds);

const drawings: DataSource = {
  id: 'drawings',
  module: 'Master Drawing List',
  title: 'Drawings of the Master Drawing List',
  about: 'Every drawing on the Master Drawing List: its revision, status, who has to act next, and planned and approval dates. Use for "drawings with the client", "drawings overdue", "status of drawing <number>".',
  name: 'drawing',
  fields: [
    ...DRAWING_FIELDS.map((field) => (field.key === 'stage' ? { ...field, values: DRAWING_STAGES } : field)),
    { key: 'schedule', label: 'Schedule', type: 'text' },
    { key: 'scope', label: 'Scope', type: 'text' },
  ],
  brief: DRAWING_BRIEF,
  open(viewer) {
    const access = mdlAccess(viewer);
    return access.hasModule && (access.can('Drawings', 'View') || viewer.projectIds.some((projectId) => access.can('Drawings', 'View', { projectId })));
  },
  async load(read, today) {
    const [docs, registers, erpName] = await Promise.all([
      read.all('mdl_items', ['projectCode', 'schedule', 'scope', 'group', 'slNo', 'description', 'docNo', 'drawingNo', 'plannedStartDate', 'plannedEndDate', 'revisions', 'approveDate', 'status', 'firstSubmittedOn', 'subDrawings']),
      read.all('mdl_projects', ['code', 'short', 'name', 'projectId']),
      namesOf(read, 'projects', 'projectName'),
    ]);
    const registerOf = new Map(registers.map(({ id, data }) => [text(data.code) ?? id, data]));
    return docs.flatMap(({ id, data }) => {
      const register = registerOf.get(String(data.projectCode));
      if (!register) return [];
      const project = erpName(register.projectId) ?? text(register.name) ?? text(register.short) ?? text(data.projectCode);
      return drawingUnits([drawingItem(id, data)]).map((unit) => ({
        id: `${id}.${unit.sub?.id ?? 'own'}`,
        href: `/master-drawing-list/register/${encodeURIComponent(id)}`,
        scope: { drawingList: true, projectId: text(register.projectId) },
        values: filled({ project, ...drawingValues(unit, drawingStage(unit.record), today), schedule: text(data.schedule), scope: text(data.scope) }),
      }));
    });
  },
  // A list not linked to a project yet is for holders of All Projects only.
  visible(viewer) {
    const access = mdlAccess(viewer);
    return (row) => access.hasModule && row.scope.drawingList === true && access.can('Drawings', 'View', { projectId: row.scope.projectId as string | null });
  },
};

/* ── Store & Stock ───────────────────────────────────────────────────────────────────────────── */

const STORE = 'Store & Stock Management';
const STORE_INVENTORY = `${STORE}.Inventory`;
const STORE_PROJECTS = `${STORE}.Projects`;

/** What the inventory pages ask (`inventory/page.tsx`, `item-wise/page.tsx`). */
const seesInventory = (viewer: DataViewer): boolean => viewer.can('View Inventory', STORE_INVENTORY) || viewer.can('View Inventory', STORE_PROJECTS);
/** A store may be limited to some people; every store a row names has to be open to this one. */
const inOpenStores = (viewer: DataViewer, row: DataRow): boolean =>
  row.scope.organizationId === viewer.organizationId && Array.isArray(row.scope.onlyFor) && (row.scope.onlyFor as string[][]).every((people) => people.length === 0 || people.includes(viewer.userId));

const orgOf = (data: Raw): string => text(data.organizationId) ?? 'default';

interface Store { name: string; organizationId: string; onlyFor: string[] }
async function stores(read: Reader): Promise<Map<string, Store>> {
  const docs = await read.all('inventoryLocations', ['organizationId', 'locationName', 'locationCode', 'allowedUserIds']);
  return new Map(docs.map(({ id, data }) => [id, { name: text(data.locationName) ?? text(data.locationCode) ?? 'Unnamed store', organizationId: orgOf(data), onlyFor: list(data.allowedUserIds) }]));
}

const stockItems = async (read: Reader) =>
  (await read.all('inventoryItems', ['organizationId', 'itemCode', 'itemName', 'category', 'brand', 'unit', 'reorderLevel', 'active', 'classification'])).filter(({ data }) => data.active !== false && data.classification === 'Inventory');

const STOCK_ITEM_FIELDS: readonly DataField[] = [
  { key: 'item', label: 'Item', type: 'text' },
  { key: 'item_code', label: 'Item code', type: 'text' },
  { key: 'category', label: 'Category', type: 'text' },
];
const itemValues = (data: Raw) => ({ item: text(data.itemName), item_code: text(data.itemCode), category: text(data.category) });

const stockOnHand: DataSource = {
  id: 'stock_items',
  module: STORE,
  title: 'Stock on hand by store',
  about: 'One row per item and store: quantity on hand, reserved and available. Use for "how much <item> do we have", "what is out of stock", "low stock". Items never received have one row without a store. Stock kept in a project\'s own store book is in project_stock; costs are in stock_value.',
  name: 'item',
  fields: [
    ...STOCK_ITEM_FIELDS,
    { key: 'brand', label: 'Brand', type: 'text' },
    { key: 'store', label: 'Store', type: 'text' },
    { key: 'unit', label: 'Unit', type: 'text' },
    { key: 'on_hand', label: 'On hand', type: 'number' },
    { key: 'reserved', label: 'Reserved', type: 'number' },
    { key: 'available', label: 'Available', type: 'number' },
    { key: 'reorder_level', label: 'Reorder level', type: 'number', about: 'For the item in all stores together' },
    { key: 'available_in_all', label: 'Available in all stores', type: 'number', about: 'Over the stores open to everybody; the same figure on each row of an item' },
    { key: 'item_status', label: 'Item status', type: 'text', values: ['In stock', 'Low stock', 'Out of stock'], about: 'The item over those stores against its reorder level, not this store alone' },
  ],
  brief: ['item', 'item_code', 'category', 'store', 'unit', 'on_hand', 'available', 'item_status'],
  open: seesInventory,
  async load(read) {
    const [items, places, balances] = await Promise.all([stockItems(read), stores(read), read.all('inventoryBalances', ['organizationId', 'itemId', 'locationId', 'onHandQuantity', 'reservedQuantity', 'availableQuantity'])]);
    const balancesOf = new Map<string, Raw[]>();
    for (const { data } of balances) pushTo(balancesOf, String(data.itemId), data);
    return items.flatMap(({ id, data }): DataRow[] => {
      const own = (balancesOf.get(id) ?? []).flatMap((balance) => { const store = places.get(String(balance.locationId)); return store && store.organizationId === orgOf(data) ? [{ balance, store }] : []; });
      const reorder = num(data.reorderLevel) ?? 0;
      // A store limited to some people counts in no total: the total would tell the others what is in it.
      const total = num(own.filter(({ store }) => !store.onlyFor.length).reduce((sum, { balance }) => sum + (num(balance.availableQuantity) ?? 0), 0)) ?? 0;
      const overall = { available_in_all: total, item_status: total <= 0 ? 'Out of stock' : total <= reorder ? 'Low stock' : 'In stock' };
      const shared = { ...itemValues(data), brand: text(data.brand), unit: text(data.unit), reorder_level: reorder };
      const href = '/store-stock-management/inventory/item-wise';
      if (!own.length) return [{ id, href, scope: { organizationId: orgOf(data), onlyFor: [] }, values: filled({ ...shared, on_hand: 0, available: 0, ...overall }) }];
      return own.map(({ balance, store }) => ({
        id: `${id}.${String(balance.locationId)}`,
        href,
        scope: { organizationId: store.organizationId, onlyFor: [store.onlyFor] },
        values: filled({ ...shared, store: store.name, on_hand: num(balance.onHandQuantity) ?? 0, reserved: num(balance.reservedQuantity) ?? 0, available: num(balance.availableQuantity) ?? 0, ...(store.onlyFor.length ? {} : overall) }),
      }));
    });
  },
  visible: (viewer) => (row) => seesInventory(viewer) && inOpenStores(viewer, row),
};

const stockValue: DataSource = {
  id: 'stock_value',
  module: STORE,
  title: 'Value of stock',
  about: 'One row per item and store with its average cost and the value of what is on hand. Use for "value of stock", "most valuable items".',
  name: 'item',
  fields: [
    ...STOCK_ITEM_FIELDS,
    { key: 'store', label: 'Store', type: 'text' },
    { key: 'unit', label: 'Unit', type: 'text' },
    { key: 'on_hand', label: 'On hand', type: 'number' },
    { key: 'average_cost', label: 'Average cost per unit', type: 'number' },
    { key: 'value', label: 'Value', type: 'money' },
  ],
  brief: ['item', 'item_code', 'store', 'unit', 'on_hand', 'average_cost', 'value'],
  open: (viewer) => seesInventory(viewer) && viewer.can('View Cost', STORE_INVENTORY),
  async load(read) {
    const [items, places, balances] = await Promise.all([stockItems(read), stores(read), read.all('inventoryBalances', ['organizationId', 'itemId', 'locationId', 'onHandQuantity', 'averageCost', 'inventoryValue'])]);
    const itemOf = new Map(items.map(({ id, data }) => [id, data]));
    return balances.flatMap(({ id, data }) => {
      const item = itemOf.get(String(data.itemId));
      const store = places.get(String(data.locationId));
      if (!item || !store || store.organizationId !== orgOf(item)) return [];
      return [{
        id,
        href: '/store-stock-management/inventory/item-wise',
        scope: { organizationId: store.organizationId, onlyFor: [store.onlyFor] },
        values: filled({ ...itemValues(item), store: store.name, unit: text(item.unit), on_hand: num(data.onHandQuantity) ?? 0, average_cost: num(data.averageCost), value: num(data.inventoryValue) }),
      }];
    });
  },
  visible: (viewer) => (row) => seesInventory(viewer) && viewer.can('View Cost', STORE_INVENTORY) && inOpenStores(viewer, row),
};

const PROJECT_LOG_FIELDS = [
  'projectId', 'date', 'itemId', 'itemName', 'transactionType', 'quantity', 'availableQuantity', 'unit', 'details.grnNo', 'details.supplier', 'details.poNumber', 'details.invoiceNumber', 'details.issuedTo', 'details.vehicleNo',
];
const storeHref = (project: string, page: string) => `/store-stock-management/${projectSlugCanonical(project)}/${page}`;

const stockMovements: DataSource = {
  id: 'stock_movements',
  module: STORE,
  title: 'Stock receipts, issues and transfers',
  about: 'One row per item moved: goods received, issued, returned, transferred, adjusted or lost, with from, to and who took it. Use for "what was issued to <person>", "receipts this month", "transfers still in transit". Covers the inventory stores and the projects\' own store books (see book).',
  name: 'number',
  fields: [
    { key: 'number', label: 'Document number', type: 'text' },
    { key: 'type', label: 'Type', type: 'text', about: 'Goods Receipt, Goods Issue, Store Return, Project Consumption, Stock Transfer, an adjustment, a loss, a conversion' },
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'status', label: 'Status', type: 'text', about: 'Transfers go Draft, Submitted, Approved, In Transit, Partially Received, Received; other movements are Posted' },
    { key: 'item', label: 'Item', type: 'text' },
    { key: 'item_code', label: 'Item code', type: 'text' },
    { key: 'quantity', label: 'Quantity', type: 'number' },
    { key: 'unit', label: 'Unit', type: 'text' },
    { key: 'still_to_receive', label: 'Still to be received', type: 'number', about: 'Transfers only' },
    { key: 'from', label: 'From store', type: 'text' },
    { key: 'to', label: 'To store', type: 'text' },
    PROJECT,
    { key: 'supplier', label: 'Supplier', type: 'text' },
    { key: 'issued_to', label: 'Issued to', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'reference', label: 'Reference', type: 'text', about: 'Purchase order, invoice or other document' },
    { key: 'purpose', label: 'Purpose', type: 'text' },
    { key: 'book', label: 'Book', type: 'text', values: ['Inventory', 'Project store'] },
  ],
  brief: ['number', 'type', 'date', 'status', 'item', 'quantity', 'unit', 'from', 'to', 'project', 'issued_to'],
  open: (viewer) => seesInventory(viewer) || holds(viewer, 'View Transactions', STORE_PROJECTS),
  async load(read) {
    const [docs, places, logs, projectName] = await Promise.all([
      read.all('inventoryDocuments', [
        'organizationId', 'documentNumber', 'documentType', 'transactionDate', 'status', 'sourceLocationId', 'destinationLocationId', 'projectName', 'supplierName', 'departmentName', 'issuedTo', 'referenceDocument', 'purpose', 'lines',
      ]),
      stores(read), read.all('inventoryLogs', PROJECT_LOG_FIELDS), namesOf(read, 'projects', 'projectName'),
    ]);
    const inventory = docs.flatMap(({ id, data }): DataRow[] => {
      const ends = [data.sourceLocationId, data.destinationLocationId].map((place) => text(place));
      const [from, to] = ends.map((place) => (place ? places.get(place) : undefined));
      const known = [from, to].filter((store): store is Store => Boolean(store));
      if (!known.length || known.length !== ends.filter(Boolean).length || known.some((store) => store.organizationId !== orgOf(data))) return [];
      const transfer = data.documentType === 'Stock Transfer';
      return rows(data.lines).map((line, index) => ({
        id: `${id}.${index}`,
        href: transfer ? '/store-stock-management/inventory/transfers' : '/store-stock-management/inventory/ledger',
        scope: { book: 'inventory', organizationId: orgOf(data), onlyFor: known.map((store) => store.onlyFor) },
        values: filled({
          number: text(data.documentNumber), type: text(data.documentType), date: day(data.transactionDate), status: text(data.status), item: text(line.itemName), item_code: text(line.itemCode), quantity: num(line.quantity), unit: text(line.unit),
          still_to_receive: transfer ? num(line.outstandingQuantity) : null, from: from?.name, to: to?.name, project: text(data.projectName), supplier: text(data.supplierName), issued_to: text(data.issuedTo), department: text(data.departmentName),
          reference: text(data.referenceDocument), purpose: short(data.purpose), book: 'Inventory',
        }),
      }));
    });
    const books = logs.flatMap(({ id, data }): DataRow[] => {
      const project = projectName(data.projectId);
      if (!project) return [];
      return [{
        id,
        href: storeHref(project, 'transactions'),
        scope: { book: 'project', projectId: data.projectId },
        values: filled({
          number: text(at(data, 'details.grnNo')), type: text(data.transactionType), date: day(data.date), status: 'Posted', item: short(data.itemName, 300), quantity: num(data.quantity), unit: text(data.unit), project,
          supplier: text(at(data, 'details.supplier')), issued_to: text(at(data, 'details.issuedTo')), reference: [text(at(data, 'details.poNumber')), text(at(data, 'details.invoiceNumber'))].filter(Boolean).join(', '), book: 'Project store',
        }),
      }];
    });
    return [...inventory, ...books];
  },
  visible: (viewer) => (row) =>
    row.scope.book === 'project' ? sees(viewer, 'View Transactions', STORE_PROJECTS, row.scope.projectId) : row.scope.book === 'inventory' && seesInventory(viewer) && inOpenStores(viewer, row),
};

const projectStock: DataSource = {
  id: 'project_stock',
  module: STORE,
  title: 'Stock in the projects\' own store books',
  about: 'One row per item in a project\'s store book: received, issued and what is left. Use for "stock at <project>", "what is left of <material> on site". The inventory stores are in stock_items.',
  name: 'item',
  fields: [
    { key: 'item', label: 'Item', type: 'text' },
    PROJECT,
    { key: 'unit', label: 'Unit', type: 'text' },
    { key: 'received', label: 'Received', type: 'number' },
    { key: 'issued', label: 'Issued', type: 'number' },
    { key: 'on_hand', label: 'On hand', type: 'number' },
    { key: 'status', label: 'Status', type: 'text', values: ['In stock', 'Low remaining', 'Out of stock'], about: 'Low when a fifth or less of what was received is left' },
    { key: 'last_movement', label: 'Last movement', type: 'date' },
  ],
  brief: ['item', 'project', 'unit', 'received', 'issued', 'on_hand', 'status'],
  ...onProject(STORE_PROJECTS, 'View Inventory'),
  async load(read) {
    const [logs, projectName] = await Promise.all([read.all('inventoryLogs', PROJECT_LOG_FIELDS), namesOf(read, 'projects', 'projectName')]);
    const byProject = new Map<string, ProjectDashboardInventoryLog[]>();
    for (const { id, data } of logs) if (projectName(data.projectId)) pushTo(byProject, String(data.projectId), { ...data, id } as unknown as ProjectDashboardInventoryLog);
    return [...byProject].flatMap(([projectId, own]) => {
      const project = projectName(projectId)!;
      return calculateProjectStockDashboard([], own).stockRows.map((row) => ({
        id: `${projectId}.${row.itemId}`,
        href: storeHref(project, 'inventory'),
        scope: { projectId },
        values: filled({
          item: short(row.itemName, 300), project, unit: row.unit === 'N/A' ? null : row.unit, received: num(row.receivedQuantity), issued: num(row.issuedQuantity), on_hand: num(row.currentQuantity), status: row.health, last_movement: day(row.lastMovementAt),
        }),
      }));
    });
  },
};

export const PROJECT_SOURCES: readonly DataSource[] = [
  pmProjects, purchaseOrders, orderLines, supplyDocuments, rfqQuotes, projectJmcs, towers, dailyProgress, dailyReports, projectControls, projectDrawings, drawings, stockOnHand, stockValue, stockMovements, projectStock,
];
