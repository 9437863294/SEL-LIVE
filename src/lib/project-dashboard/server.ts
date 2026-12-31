import 'server-only';

/**
 * The Project Dashboard on the server: one project, read from every module, a section at a time.
 *
 * Opening the page takes the right on Project Dashboard. What it then shows takes the module's own
 * rights, section by section, exactly as that module's pages ask for them: the rows come through the
 * App Assistant's sources (src/lib/app-data), each of which says who may see which row, and the
 * billing figures through Bill Tracking's own dashboard. A part somebody may not see comes back
 * closed, naming the right, and never as a zero.
 */

import type { AccessRequestContext } from '@/lib/access-control-server';
import { AccessDeniedError } from '@/lib/access-control-server';
import { readAll, serverReader } from '@/lib/app-data/reader-server';
import { DATA_SOURCES } from '@/lib/app-data/registry';
import { DR_REGISTER } from '@/lib/app-data/sources/money';
import { text, num } from '@/lib/app-data/kit';
import type { DataRow, DataViewer, RawDoc, Reader } from '@/lib/app-data/types';
import { dataViewer } from '@/lib/app-data/viewer';
import { resolveBtAccess } from '@/lib/bill-tracking/access';
import { categoryName } from '@/lib/bill-tracking/categories';
import type { BtContext } from '@/lib/bill-tracking/server/context';
import { dashboard as billTrackingDashboard } from '@/lib/bill-tracking/server/queries';
import { loadConfig } from '@/lib/bill-tracking/server/store';
import { JMC_ENTRY_COLLECTION, type MeasurementEntryLike } from '@/lib/civil-execution';
import { projectSourceCategory, tripProjectOptions } from '@/lib/employee-projects/server';
import { getFirebaseAdminFirestore } from '@/lib/firebase-admin';
import { DPR_SUB_ITEM_COLLECTION, type DprSubItem } from '@/lib/project-management-dpr-breakdown';
import { DPR_SETTINGS_COLLECTION, DPR_SETTINGS_DOC_ID } from '@/lib/project-management-dpr-plan';
import { DPR_ENTRY_COLLECTION, DPR_TARGET_COLLECTION, type DprEntry, type DprTarget } from '@/lib/project-management-dpr';
import { INSPECTION_CALL_COLLECTION, INSPECTION_CALL_ITEM_COLLECTION, type InspectionCall, type InspectionCallItem } from '@/lib/project-management-inspection-quantity';
import { MC_HEADER_COLLECTION, MC_ITEM_COLLECTION, type McHeader, type McItem } from '@/lib/project-management-mc-quantity';
import { PM_PROJECT_COLLECTION } from '@/lib/project-management-projects';
import type { SupplyChainRecords } from '@/lib/project-management-supply-chain-lines';
import { SUPPLY_LEDGER_STAGES, supplyStage, type SupplyDoc, type SupplyDocItem } from '@/lib/project-management-supply-ledger';
import { PO_COLLECTION, type PurchaseOrder } from '@/lib/purchase-orders';
import {
  controlFigures, creditFigures, guaranteeFigures, licenceFigures, orderFigures, paidRequisitions, paperFigures, policyFigures, siteAccountFigures, siteLabourFigures, spendFigures, staffFigures,
  subcontractorBillFigures, tripFigures, vacancyFigures, vehicleFigures, waitingToPay, workOrderFigures,
  type BillingFigures, type ContractFacts, type DashboardSections, type Part, type ProjectChoice, type SectionName,
} from './figures';
import { divisionOf, type ProjectRef } from './links';
import { headsOfAccount, projectReader, type ProjectQueries } from './project-reader';
import { projectRoi, requireRoiSettings, tryRoiRules, type RoiGlance, type RoiMaterial } from './roi-server';
import { PROJECT_DASHBOARD, ROI_RIGHT } from './roi-settings';
import { boqWorth, executionStatus, supplyStatus, type ScopeStatus } from './scopes';

const PM = 'Project Management';

/** "Today" in India, whatever time zone the server runs in. */
const indiaToday = (): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/* ── Projects ────────────────────────────────────────────────────────────────────────────────── */

const PROJECT_FIELDS = ['projectName', 'siteCode', 'projectSite', 'location', 'status'];
const mayOpen = (viewer: DataViewer, projectId: string): boolean => viewer.can('View Module', PROJECT_DASHBOARD, projectId);
const isActive = (status: unknown): boolean => !/closed|complete|cancel|inactive|archiv/i.test(String(status ?? ''));

/** The projects this person may open here, the running ones first. */
export async function projectChoices(context: AccessRequestContext): Promise<ProjectChoice[]> {
  const viewer = dataViewer(context);
  const docs = await serverReader().all('projects', PROJECT_FIELDS);
  const choices = docs.flatMap(({ id, data }): ProjectChoice[] => {
    const name = text(data.projectName);
    return name && mayOpen(viewer, id) ? [{ id, name, code: text(data.siteCode), active: isActive(data.status) }] : [];
  });
  if (!choices.length && !viewer.can('View Module', PROJECT_DASHBOARD)) throw new AccessDeniedError('You do not have access to the Project Dashboard.');
  return choices.sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
}

interface Asked {
  context: AccessRequestContext;
  viewer: DataViewer;
  project: ProjectRef;
  master: RawDoc;
  mappingId: string | null;
  read: Reader;
  ask: ProjectQueries;
  today: string;
}

async function openProject(context: AccessRequestContext, projectId: string): Promise<Asked> {
  const viewer = dataViewer(context);
  if (!mayOpen(viewer, projectId)) throw new AccessDeniedError('You do not have access to this project on the Project Dashboard.');
  const base = serverReader();
  const [projects, mappings, divisions, category] = await Promise.all([
    base.all('projects', PROJECT_FIELDS),
    base.all(PM_PROJECT_COLLECTION, ['projectName', 'globalProjectId', 'globalProjectName', 'status']),
    tripProjectOptions(),
    projectSourceCategory(),
  ]);
  const master = projects.find((doc) => doc.id === projectId);
  if (!master) throw new AccessDeniedError('This project was not found.', 404);
  const mapped = mappings.filter(({ data }) => data.globalProjectId === projectId);
  const mapping = mapped.find(({ data }) => data.status === 'Active') ?? mapped[0];
  const names = [...new Set([master.data.projectName, ...mapped.flatMap(({ data }) => [data.projectName, data.globalProjectName])].flatMap((name) => text(name) ?? []))];
  const project: ProjectRef = {
    id: projectId, name: names[0] ?? projectId, names, knownIds: new Set(projects.map((doc) => doc.id)),
    division: divisionOf({ id: projectId, names, code: text(master.data.siteCode) }, divisions, category),
  };
  const ask = projectQueries(projectId);
  return { context, viewer, project, master, mappingId: mapping?.id ?? null, read: projectReader(project, base, ask), ask, today: indiaToday() };
}

function projectQueries(projectId: string): ProjectQueries {
  const db = getFirebaseAdminFirestore();
  return {
    where: (collection, fields, field, op, value) =>
      readAll(`where:${collection}:${field}:${op}:${JSON.stringify(value)}:${[...fields].sort().join(',')}`, collection, db.collection(collection).where(field, op, value), fields),
    under: (name, fields) => {
      const path = `projects/${projectId}/${name}`;
      return readAll(`all:${path}:${[...fields].sort().join(',')}`, path, db.collection(path), fields);
    },
  };
}

/* ── Rows a person may see ───────────────────────────────────────────────────────────────────── */

const SOURCES = new Map(DATA_SOURCES.map((source) => [source.id, source]));

/** The rows of one source on this project, or null for somebody who may not see any of them. */
async function rowsOf(asked: Asked, sourceId: string): Promise<{ rows: DataRow[]; leftOut: number } | null> {
  const source = SOURCES.get(sourceId);
  if (!source) throw new Error(`Project Dashboard: there is no source "${sourceId}".`);
  if (!source.open(asked.viewer)) return null;
  const [rows, mine] = await Promise.all([source.load(asked.read, asked.today), source.visible(asked.viewer, asked.read)]);
  const visible = rows.filter(mine);
  // Rows there are, and none of them for this person: that is no right, not an empty register.
  return rows.length > 0 && visible.length === 0 ? null : { rows: visible, leftOut: rows.length - visible.length };
}

/** A part from one source. `right`, where given, must be held besides: some sources open to anyone for their own rows. */
async function part<T>(asked: Asked, sourceId: string, needs: string, figures: (rows: DataRow[]) => T, right?: string): Promise<Part<T>> {
  const found = right && !asked.viewer.can('View', right, asked.project.id) ? null : await rowsOf(asked, sourceId);
  return found ? { state: 'shown', figures: figures(found.rows), leftOut: found.leftOut } : { state: 'closed', needs };
}

/* ── Sections ────────────────────────────────────────────────────────────────────────────────── */

const under = async <T>(asked: Asked, name: string): Promise<T[]> => {
  const snapshot = await getFirebaseAdminFirestore().collection(`projects/${asked.project.id}/${name}`).get();
  return snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }) as T);
};

async function supplyRegisters(asked: Asked, boqItems: Record<string, unknown>[]): Promise<SupplyChainRecords> {
  const documents = async <Header, Item>(headers: string, items: string) => {
    const [found, lines] = await Promise.all([under<Header>(asked, headers), under<Item>(asked, items)]);
    return { headers: found, items: lines };
  };
  const stages: NonNullable<SupplyChainRecords['stages']> = {};
  const [purchaseOrders, mc, inspection] = await Promise.all([
    under<PurchaseOrder>(asked, PO_COLLECTION),
    documents<McHeader, McItem>(MC_HEADER_COLLECTION, MC_ITEM_COLLECTION),
    documents<InspectionCall, InspectionCallItem>(INSPECTION_CALL_COLLECTION, INSPECTION_CALL_ITEM_COLLECTION),
    ...SUPPLY_LEDGER_STAGES.map(async (stage) => {
      const { headerCollection, itemCollection } = supplyStage(stage);
      const { headers, items } = await documents<SupplyDoc, SupplyDocItem>(headerCollection, itemCollection);
      // The ledger asks every line which stage it is of; one saved without saying so is of this one.
      stages[stage] = { headers, items: items.map((item) => ({ ...item, stage: item.stage ?? stage })) };
    }),
  ]);
  return { purchaseOrders, boqItems, mc, inspection, stages };
}

const LANES = [['supply', 'Supply'], ['civil', 'Civil'], ['erection', 'Erection']] as const;

async function scopes(asked: Asked): Promise<DashboardSections['scopes']> {
  const open = LANES.filter(([, name]) => asked.viewer.can('View', `${PM}.${name}`, asked.project.id));
  const closed = LANES.filter((lane) => !open.includes(lane)).map(([, name]) => name);
  // Whoever may see all three scopes sees what they add up to; anybody else needs the BOQ itself.
  const seesBoq = !closed.length || asked.viewer.can('View', `${PM}.BOQ`, asked.project.id);
  const shut = { state: 'closed', needs: `${PM} › BOQ` } as const;
  if (!open.length && !seesBoq) return { scopes: [], closed, boq: shut };
  const isOpen = (key: string) => open.some(([lane]) => lane === key);
  const boqItems = await under<Record<string, unknown> & { id: string }>(asked, 'boqItems');
  const execution = async (): Promise<ScopeStatus[]> => {
    if (!isOpen('civil') && !isOpen('erection')) return [];
    const [entries, targets, subItems, jmcEntries, settings] = await Promise.all([
      under<DprEntry>(asked, DPR_ENTRY_COLLECTION), under<DprTarget>(asked, DPR_TARGET_COLLECTION), under<DprSubItem>(asked, DPR_SUB_ITEM_COLLECTION), under<MeasurementEntryLike>(asked, JMC_ENTRY_COLLECTION),
      getFirebaseAdminFirestore().doc(`projects/${asked.project.id}/${DPR_SETTINGS_COLLECTION}/${DPR_SETTINGS_DOC_ID}`).get(),
    ]);
    const registers = { boqItems, entries, targets, subItems, jmcEntries, dprSettings: settings.data() ?? null };
    return [...(isOpen('civil') ? [executionStatus('Civil', registers, asked.today)] : []), ...(isOpen('erection') ? [executionStatus('Erection', registers, asked.today)] : [])];
  };
  const [supply, others] = await Promise.all([isOpen('supply') ? supplyRegisters(asked, boqItems).then((registers) => [supplyStatus({ ...registers, boqItems })]) : [], execution()]);
  return { scopes: [...supply, ...others], closed, boq: seesBoq ? { state: 'shown', figures: boqWorth(boqItems), leftOut: 0 } : shut };
}

const BILLING_RIGHT = 'Bill Tracking › Dashboard';
const SPENDING_RIGHT = 'Daily Requisition › Reports';

/** Billing and ROI are asked for at the same moment and read the same bills: the second waits for the first. */
const billsUnderway = new Map<string, ReturnType<typeof readBilling>>();
function billingOf(asked: Asked): ReturnType<typeof readBilling> {
  const key = `${asked.context.organizationId}|${asked.context.userId}|${asked.project.id}`;
  const underway = billsUnderway.get(key);
  if (underway) return underway;
  const reading = readBilling(asked).finally(() => billsUnderway.delete(key));
  billsUnderway.set(key, reading);
  return reading;
}

/** Bill Tracking's own dashboard, asked for this project alone. Null for somebody it is not open to. */
async function readBilling(asked: Asked) {
  const { context, project, today } = asked;
  const access = resolveBtAccess(context.access, context.projectIds);
  if (!access.hasModule || !access.can('Dashboard', 'View', project.id)) return null;
  const can: BtContext['can'] = (resource, action, projectId = project.id) => projectId === project.id && access.can(resource, action, projectId);
  const refuse = (allowed: boolean) => { if (!allowed) throw new AccessDeniedError('This is outside your Bill Tracking access.'); };
  const narrowed: BtContext = {
    ...context, can, today, workflowOnly: false, scope: [project.id], inScope: (projectId) => projectId === project.id,
    scopeFor: (resource, action) => (can(resource, action) ? [project.id] : []), require: (resource, action, projectId) => refuse(can(resource, action, projectId)), requireProject: (projectId) => refuse(projectId === project.id),
  };
  const [data, config] = await Promise.all([billTrackingDashboard(narrowed, new URLSearchParams({ fy: 'all', project: project.id }), { receipts: true }), loadConfig(context.organizationId)]);
  return { data, config };
}

async function billing(asked: Asked): Promise<DashboardSections['billing']> {
  const found = await billingOf(asked);
  if (!found) return { billing: { state: 'closed', needs: BILLING_RIGHT } };
  const { data, config } = found;
  const figures: BillingFigures = {
    billed: data.kpis.gross, taxable: data.kpis.taxable, received: data.kpis.received, outstanding: data.kpis.outstanding, overdue: data.kpis.overdue, retentionHeld: data.kpis.retentionBalance,
    retentionOverdue: data.retention.overdue, awaitingCertification: data.certification.awaiting, unraised: data.unraised, collectedThisMonth: data.kpis.collectionThisMonth,
    months: data.monthly.map(({ month, billing: billed, collection }) => ({ month, billed, received: collection })),
    categories: data.billTypes.map((row) => ({ key: row.key, label: categoryName(row.key, config.billCategories, row.label), amount: row.net })).sort((a, b) => b.amount - a.amount),
    ageing: data.ageing.totals, ageingBasis: data.ageing.basis,
  };
  return { billing: { state: 'shown', figures, leftOut: 0 } };
}

/** The project's requisitions, or null for somebody who may not see them. */
async function requisitionsOf(asked: Asked) {
  const found = await rowsOf(asked, 'daily_requisitions');
  // Somebody without the register would read a project with no requisitions as "nothing spent".
  return !found || (!found.rows.length && !DR_REGISTER.some((page) => asked.viewer.can('View', page))) ? null : found;
}

/** What ROI is worked out from, or why this person cannot have it. It takes the rights of both sides beside ROI's own. */
async function roiMaterial(asked: Asked): Promise<{ needs: string } | { leftOut: number } | RoiMaterial> {
  if (!asked.viewer.can('View', ROI_RIGHT, asked.project.id)) return { needs: 'Project Dashboard › ROI' };
  const [bills, requisitions] = await Promise.all([billingOf(asked), requisitionsOf(asked)]);
  if (!bills || !requisitions) return { needs: [bills ? [] : [BILLING_RIGHT], requisitions ? [] : [SPENDING_RIGHT]].flat().join(' and ') };
  if (requisitions.leftOut) return { leftOut: requisitions.leftOut };
  const { receipts = [], retentionBilled = 0, kpis } = bills.data;
  return { requisitions: paidRequisitions(requisitions.rows), receipts: { rows: receipts, sum: kpis.received }, toCome: { toReceive: kpis.outstanding, retention: Math.max(0, Math.round((kpis.retentionBalance - retentionBilled) * 100) / 100), toPay: waitingToPay(requisitions.rows) } };
}

/** What was paid and what waits for payment: Daily Requisition, and nothing beside it. */
async function requisitionSpend(asked: Asked): Promise<DashboardSections['spend']['spend']> {
  const found = await requisitionsOf(asked);
  if (!found) return { state: 'closed', needs: SPENDING_RIGHT };
  const heads = await headsOfAccount(asked.project, asked.ask, found.rows.flatMap((row) => (num(row.values.paid) ? text(row.values.expense_no) ?? [] : [])));
  return { state: 'shown', figures: spendFigures(found.rows, heads, asked.today), leftOut: found.leftOut };
}

async function spend(asked: Asked): Promise<DashboardSections['spend']> {
  const [paid, site] = await Promise.all([requisitionSpend(asked), rowsOf(asked, 'site_account_balances')]);
  return {
    spend: paid,
    // Nobody's site account is on the project, or it is there for others.
    site: site ? { state: 'shown', figures: site.rows.length ? siteAccountFigures(site.rows) : null, leftOut: site.leftOut } : { state: 'closed', needs: 'Site Account Statement › All Projects' },
  };
}

async function overview(asked: Asked): Promise<DashboardSections['overview']> {
  const { project, master, viewer } = asked;
  const isHere = asked.mappingId !== null;
  const inPm = viewer.can('View Module', PM, project.id);
  const [contract, controls] = await Promise.all([
    isHere && inPm
      ? part(asked, 'pm_projects', `${PM} › View Module`, (rows): ContractFacts | null => {
          const row = rows.find((entry) => entry.scope.projectId === project.id && entry.id === asked.mappingId) ?? rows.find((entry) => entry.scope.projectId === project.id);
          if (!row) return null;
          const { client, contract_value: value, starts, ends, days_left: daysLeft, status, manager } = row.values;
          return { client: text(client), value: num(value), starts: text(starts), ends: text(ends), daysLeft: num(daysLeft), status: text(status), manager: text(manager) };
        })
      : inPm ? ({ state: 'shown', figures: null, leftOut: 0 } as const) : ({ state: 'closed', needs: `${PM} › View Module` } as const),
    part(asked, 'project_controls', `${PM} › Project Controls`, controlFigures, `${PM}.Project Controls`),
  ]);
  return {
    project: { id: project.id, name: project.name, code: text(master.data.siteCode), site: text(master.data.projectSite) ?? text(master.data.location), status: text(master.data.status) },
    contract, controls, mappingId: inPm ? asked.mappingId : null,
  };
}

const SECTIONS: { [Name in SectionName]: (asked: Asked) => Promise<DashboardSections[Name]> } = {
  overview,
  scopes,
  billing,
  spend,
  /** Worked out here, so no bank entry leaves the server. */
  async roi(asked) {
    const material = await roiMaterial(asked);
    if ('needs' in material) return { roi: { state: 'closed', needs: material.needs } };
    if ('leftOut' in material) return { roi: { state: 'shown', figures: null, leftOut: material.leftOut } };
    return { roi: { state: 'shown', figures: await projectRoi(asked, material), leftOut: 0 } };
  },
  async orders(asked) {
    const [orders, workOrders, bills] = await Promise.all([
      part(asked, 'purchase_orders', `${PM} › Purchase Orders`, orderFigures, `${PM}.Purchase Orders`),
      part(asked, 'subcontract_work_orders', 'Subcontractors Management › Work Order', workOrderFigures, 'Subcontractors Management.Work Order'),
      part(asked, 'subcontractor_bills', 'Subcontractors Management › Billing', subcontractorBillFigures, 'Subcontractors Management.Billing'),
    ]);
    return { orders, workOrders, bills };
  },
  async guarantees(asked) {
    const [guarantees, credits] = await Promise.all([part(asked, 'bank_guarantees', 'Bank Guarantee Management › BG Register', guaranteeFigures), part(asked, 'letters_of_credit', 'Letter of Credit Management › LC Register', creditFigures)]);
    return { guarantees, credits };
  },
  async insurance(asked) {
    const [policies, licences] = await Promise.all([part(asked, 'project_policies', 'Insurance › Project Insurance', policyFigures), part(asked, 'licences', 'Insurance › Licences', licenceFigures)]);
    return { policies, licences };
  },
  async vehicles(asked) {
    const [vehicles, papers, trips] = await Promise.all([
      part(asked, 'vehicles', 'Vehicle Management › Vehicle Master', vehicleFigures, 'Vehicle Management.Vehicle Master'),
      part(asked, 'vehicle_papers', 'Vehicle Management › Insurance Management and the other papers', (rows) => paperFigures(rows, asked.viewer.can('View', 'Vehicle Management.Insurance Management'))),
      part(asked, 'company_vehicle_trips', 'Fleet & Travel › Fleet Trips', (rows) => tripFigures(rows, asked.today)),
    ]);
    return { vehicles, papers, trips };
  },
  async people(asked) {
    const { division } = asked.project;
    const [staff, labour, vacancies] = await Promise.all([
      part(asked, 'employee_directory', 'Settings › Employee Management', staffFigures),
      part(asked, 'daily_reports', `${PM} › Daily Progress`, siteLabourFigures),
      part(asked, 'manpower_requirements', 'HR & Recruitment › Requirements', vacancyFigures),
    ]);
    return { staff, labour, vacancies, match: division.names.length === 0 ? 'none' : division.confirmed ? 'linked' : 'name' };
  },
};

export const isSection = (name: string): name is SectionName => Object.hasOwn(SECTIONS, name);

/** `hasDays` keeps every day of the ROI in the answer, for the page that lists them; the dashboard shows none. */
export async function dashboardSection<Name extends SectionName>(context: AccessRequestContext, name: Name, projectId: string, hasDays = false): Promise<DashboardSections[Name]> {
  const answer = await SECTIONS[name](await openProject(context, projectId));
  if ('roi' in answer && answer.roi.state === 'shown' && answer.roi.figures && !hasDays) answer.roi.figures.statement.days = [];
  return answer;
}

/** What rules not saved yet would make of one project, for the settings to show beside them. */
export async function previewRoi(context: AccessRequestContext, projectId: string, rules: unknown): Promise<{ now: RoiGlance; then: RoiGlance }> {
  requireRoiSettings(context);
  const asked = await openProject(context, projectId);
  const material = await roiMaterial(asked);
  if ('needs' in material) throw new AccessDeniedError(`This takes ${material.needs}.`);
  if ('leftOut' in material) throw new AccessDeniedError('Some of this project’s requisitions are not open to you.');
  return tryRoiRules(asked, material, rules);
}
