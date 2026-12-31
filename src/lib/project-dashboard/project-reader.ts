/**
 * A `Reader` that hands the App Assistant's sources one project's records and nothing else.
 *
 * The sources (src/lib/app-data) already know each module's statuses, due dates and who may see a
 * row. They read whole collections; given this reader they read one project's part of each, so the
 * dashboard says what the module's own page says, at the cost of one project.
 *
 * Registers that grow every day are asked for by project. The small ones (guarantees, policies,
 * vehicles) are read whole and sorted out here, because some of their rows name the project only in
 * words (links.ts). A collection with no rule below is not about projects and passes through.
 */

import { employeeCategoryValue, normaliseProjectName } from '../employee-projects/links.ts';
import type { RawDoc, Reader } from '../app-data/types.ts';
import { belongsTo, type ProjectRef } from './links.ts';

/** The questions a whole-collection reader cannot put. */
export interface ProjectQueries {
  where(collection: string, fields: readonly string[], field: string, op: '==' | 'in', value: unknown): Promise<RawDoc[]>;
  /** A subcollection of the project: `projects/{id}/{name}`. */
  under(name: string, fields: readonly string[]): Promise<RawDoc[]>;
}

/** Firestore takes 30 values in an `in`. */
const IN_MAX = 30;

const idOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');
const withFields = (fields: readonly string[], ...more: string[]): string[] => [...new Set([...fields, ...more])];
const onceEach = (docs: readonly RawDoc[]): RawDoc[] => [...new Map(docs.map((doc) => [doc.path, doc])).values()];

/** The rows whose `field` is one of any number of values. */
export async function askIn(ask: ProjectQueries, collection: string, fields: readonly string[], field: string, values: readonly string[]): Promise<RawDoc[]> {
  const parts: string[][] = [];
  for (let start = 0; start < values.length; start += IN_MAX) parts.push(values.slice(start, start + IN_MAX));
  return (await Promise.all(parts.map((part) => ask.where(collection, fields, field, 'in', part)))).flat();
}

const REQUEST_FIELDS = ['requestNo', 'headOfAccount'] as const;
const requestsHere = (project: ProjectRef, ask: ProjectQueries) => ask.where('expenseRequests', REQUEST_FIELDS, 'projectId', '==', project.id);

/**
 * The head of account behind each requisition, by its expense request number. The requisition does not
 * store it: Daily Requisition shows it from the request, to everyone who may open the requisition.
 */
export async function headsOfAccount(project: ProjectRef, ask: ProjectQueries, requestNos: readonly string[]): Promise<Map<string, string>> {
  const here = await requestsHere(project, ask);
  const have = new Set(here.map(({ data }) => idOf(data.requestNo)));
  // A requisition of this project can come from a request raised for another one, or for none.
  const elsewhere = await askIn(ask, 'expenseRequests', REQUEST_FIELDS, 'requestNo', [...new Set(requestNos)].filter((no) => no && !have.has(no)));
  return new Map([...here, ...elsewhere].flatMap(({ data }) => (idOf(data.requestNo) && idOf(data.headOfAccount) ? [[idOf(data.requestNo), idOf(data.headOfAccount)] as const] : [])));
}

export function projectReader(project: ProjectRef, base: Reader, ask: ProjectQueries): Reader {
  const whereIn = (collection: string, fields: readonly string[], field: string, values: readonly string[]) => askIn(ask, collection, fields, field, values);

  /** A small register, read whole: the rows whose id or name is this project's. */
  const own = (collection: string, idField: string, nameField: string) => async (fields: readonly string[]) =>
    (await base.all(collection, withFields(fields, idField, nameField))).filter(({ data }) => belongsTo(project, data[idField], data[nameField]));

  /** Every id in a register that is this project's, for the registers that hang from it. */
  const idsIn = (narrow: (fields: readonly string[]) => Promise<RawDoc[]>) => {
    let found: Promise<Set<string>> | null = null;
    return () => (found ??= narrow([]).then((docs) => new Set(docs.map((doc) => doc.id))));
  };

  const vehicles = own('vehicleManagementVehicles', 'assignedProjectId', 'assignedProjectName');
  const vehicleIds = idsIn(vehicles);
  const ofVehicle = (collection: string) => async (fields: readonly string[]) => {
    const [docs, ids] = await Promise.all([base.all(collection, withFields(fields, 'vehicleId')), vehicleIds()]);
    return docs.filter(({ data }) => ids.has(idOf(data.vehicleId)));
  };

  const sites = own('siteAccountProjects', 'centralProjectId', 'projectName');
  const siteIds = idsIn(sites);
  const ofSite = (collection: string) => async (fields: readonly string[]) => whereIn(collection, fields, 'projectId', [...(await siteIds())]);

  /* The project on the requisition decides, as in Daily Requisition's own reports. One received without
     a project goes with the request it came from, found by its number. */
  const requisitions = async (fields: readonly string[]) => {
    const wanted = withFields(fields, 'depNo', 'projectId');
    const [received, requests] = await Promise.all([ask.where('dailyRequisitions', wanted, 'projectId', '==', project.id), requestsHere(project, ask)]);
    const have = new Set(received.map(({ data }) => idOf(data.depNo)));
    const missing = [...new Set(requests.map(({ data }) => idOf(data.requestNo)))].filter((no) => no && !have.has(no));
    const unplaced = (await whereIn('dailyRequisitions', wanted, 'depNo', missing)).filter(({ data }) => !idOf(data.projectId));
    return onceEach([...received, ...unplaced]);
  };

  const policies = async (fields: readonly string[]) => {
    const [docs, assets] = await Promise.all([base.all('project_insurance_policies', withFields(fields, 'assetId', 'assetName')), base.all('insuredAssets', ['name', 'type', 'projectId'])]);
    const ofProject = new Map(assets.map(({ id, data }) => [id, data.type !== 'Property' && belongsTo(project, data.projectId, data.name)]));
    return docs.filter(({ data }) => ofProject.get(idOf(data.assetId)) ?? (data.assetType !== 'Property' && belongsTo(project, null, data.assetName)));
  };

  const licences = async (fields: readonly string[]) =>
    (await base.all('insuranceLicences', withFields(fields, 'scope_type', 'scope_id', 'scope_name'))).filter(({ data }) => data.scope_type === 'Project' && belongsTo(project, data.scope_id, data.scope_name));

  /* An employee's project is their value in the greytHR category Employee › Category is set to. */
  const { division } = project;
  const divisionNames = new Set(division.names.map(normaliseProjectName));
  const worksHere = ({ data }: RawDoc) => divisionNames.has(normaliseProjectName(employeeCategoryValue(data, division.category)));
  const CATEGORY_FIELDS = ['categories', 'projectName', 'projectDivision'];
  const employees = async (fields: readonly string[]) => {
    if (!division.names.length) return [];
    const wanted = withFields(fields, ...CATEGORY_FIELDS);
    // A category name with one of these characters cannot be written as a field path.
    if (/[.*~/[\]`]/.test(division.category)) return (await base.all('employees', wanted)).filter(worksHere);
    const direct = { 'Project Name': 'projectName', 'Project Division': 'projectDivision' }[division.category];
    const found = await Promise.all([`categories.${division.category}`, ...(direct ? [direct] : [])].map((field) => whereIn('employees', wanted, field, division.names)));
    return onceEach(found.flat()).filter(worksHere);
  };
  const roster = async (fields: readonly string[]) => {
    const [docs, mine] = await Promise.all([base.all('greythrCurrentRoster', withFields(fields, 'employeeId', 'employeeNo', ...CATEGORY_FIELDS)), employees(['employeeId', 'employeeNo'])]);
    const keys = new Set(mine.flatMap(({ id, data }) => [id, idOf(data.employeeId), `no ${idOf(data.employeeNo)}`]));
    return docs.filter((doc) => keys.has(doc.id) || keys.has(idOf(doc.data.employeeId)) || (idOf(doc.data.employeeNo) !== '' && keys.has(`no ${idOf(doc.data.employeeNo)}`)) || worksHere(doc));
  };

  const rules: Record<string, (fields: readonly string[]) => Promise<RawDoc[]>> = {
    expenseRequests: (fields) => ask.where('expenseRequests', fields, 'projectId', '==', project.id),
    dailyRequisitions: requisitions,
    siteAccountProjects: sites,
    siteAccountPayments: ofSite('siteAccountPayments'),
    siteAccountExpenses: ofSite('siteAccountExpenses'),
    bankGuarantees: own('bankGuarantees', 'projectId', 'projectName'),
    bgRequests: own('bgRequests', 'projectId', 'projectName'),
    lettersOfCredit: own('lettersOfCredit', 'projectId', 'projectName'),
    lcRequests: own('lcRequests', 'projectId', 'projectName'),
    project_insurance_policies: policies,
    insuranceLicences: licences,
    vehicleManagementVehicles: vehicles,
    vehicleManagementInsurance: ofVehicle('vehicleManagementInsurance'),
    vehicleManagementPuc: ofVehicle('vehicleManagementPuc'),
    vehicleManagementFitness: ofVehicle('vehicleManagementFitness'),
    vehicleManagementRoadTax: ofVehicle('vehicleManagementRoadTax'),
    vehicleManagementPermit: ofVehicle('vehicleManagementPermit'),
    // A fleet trip names a greytHR value; an older one, the company's project.
    vehicleManagementTrips: (fields) => whereIn('vehicleManagementTrips', fields, 'projectId', [project.id, ...division.ids]),
    hrRequirements: own('hrRequirements', 'projectId', 'projectName'),
    employees,
    greythrCurrentRoster: roster,
  };

  return {
    all: (collection, fields) => (Object.hasOwn(rules, collection) ? rules[collection]!(fields) : base.all(collection, fields)),
    recent: async (collection, fields, dateField, from) => {
      if (!Object.hasOwn(rules, collection)) return base.recent(collection, fields, dateField, from);
      return (await rules[collection]!(withFields(fields, dateField))).filter(({ data }) => typeof data[dateField] === 'string' && (data[dateField] as string) >= from);
    },
    group: (name, fields) => ask.under(name, fields),
    one: (path) => base.one(path),
  };
}
