/** Vehicles and their papers, drivers, trips and trip claims, hotel equipment and stock, and computer attendance. */

import { resolveTripAccess } from '../../employee-trips/access.ts';
import {
  ACTIVE_CLAIM_STATUSES, CLAIM_STATUS_LABELS, FLAG_LABELS, OWNERSHIP_LABELS, TRIP_STATUS_LABELS, type ClaimStage, type ClaimStatus, type FlagCode, type TripStatus,
} from '../../employee-trips/types.ts';
import { resolveFleetAccess } from '../../fleet/access.ts';
import { istTimeLabel } from '../../fleet/dates.ts';
import { fuelRowFrom } from '../../fleet/fuel.ts';
import { shortPlace } from '../../fleet/places.ts';
import { normaliseFleetSettings } from '../../fleet/settings.ts';
import {
  APPROVAL_DECISION_LABELS, APPROVAL_STATUS_LABELS, FLEET_TRIP_STATUS_LABELS, FUEL_FLAG_LABELS, FUEL_PAID_BY_LABELS, TRIP_FLAG_LABELS,
  type ApprovalDecision, type ApprovalStatus, type FleetSettings, type FleetTripStatus, type FuelFlagCode, type TripFlagCode,
} from '../../fleet/types.ts';
import { resolveHotelRights, rightsAllow, type HotelAction } from '../../hotel/access.ts';
import { coverageOf, indexLocations, isOpenRepair, locationPath, lowStock } from '../../hotel/domain.ts';
import { normaliseSettings, SEED_CATEGORIES } from '../../hotel/settings.ts';
import {
  ASSET_STATUS_LABEL, GONE_STATUSES, PRIORITIES, REPAIR_STATUS_LABEL,
  type AmcContract, type AmcVisit, type AssetStatus, type HotelAsset, type HotelLocation, type HotelMember, type RepairStatus, type StockBalance, type StockItem,
} from '../../hotel/types.ts';
import { getVehicleComplianceRequirements, getVehicleTimestampMillis, normalizeVehicleRegistration, type VehicleComplianceRequirements } from '../../vehicle-management.ts';
import { canViewOwnActivity, resolveActivityScope } from '../../windows-agent-permissions.ts';
import { attendanceStatusOf } from '../../windows-agent-rules.ts';
import { at, day, daysBefore, daysLeft, filled, flag, list, namesIn, namesOf, num, text } from '../kit.ts';
import type { DataRow, DataSource, DataViewer, RawDoc, Reader } from '../types.ts';

const DAYS_LEFT = { key: 'days_left', label: 'Days left', type: 'number', about: 'Days from today to the end date; negative when it has passed' } as const;

/** The modules' own access functions take the plain permission map. */
const grants = (viewer: DataViewer) => viewer.permissions as Record<string, string[]>;
/** "14:05" in India. */
const clock = (iso: unknown): string | null => (typeof iso === 'string' && day(iso) ? istTimeLabel(iso) : null);
const labels = <K extends string>(codes: unknown, words: Record<K, string>): string[] => list(codes).flatMap((code) => words[code as K] ?? []);

/* ── Vehicle Management ──────────────────────────────────────────────────────────────────────── */

const VM = 'Vehicle Management';
const VEHICLE_FIELDS = [
  'vehicleId', 'vehicleNumber', 'registrationNo', 'vehicleType', 'vehicleCategory', 'brand', 'model', 'yearOfManufacture', 'fuelType', 'ownershipType', 'purchaseDate',
  'assignedDriverId', 'assignedDriverName', 'assignedProjectName', 'assignedDepartmentName', 'currentOdometerKm', 'dailyKmLimit', 'vehicleStatus', 'currentStatus', 'createdAt',
  'complianceRuleMode', 'requireInsurance', 'requirePuc', 'requireFitness', 'requireRoadTax', 'requirePermit',
] as const;
const DRIVER_FIELDS = [
  'driverName', 'linkedUserId', 'assignedVehicleId', 'assignedVehicleNumber', 'vehicleAssignmentMode', 'licenseClass', 'licenseExpiryDate', 'experienceYears', 'joiningDate', 'status', 'isArchived', 'renewalStatus',
] as const;

const numberOf = (vehicle: Record<string, unknown> | undefined) => text(vehicle?.vehicleNumber) ?? text(vehicle?.registrationNo);
const archived = (data: Record<string, unknown>) => data.isArchived === true || data.renewalStatus === 'Renewed';

/** Vehicle Master hides a number entered twice and keeps the one entered first (vehicle-master/page.tsx). */
function withoutRepeats(vehicles: readonly RawDoc[]): RawDoc[] {
  const first = new Map<string, RawDoc>();
  const key = (vehicle: RawDoc) => normalizeVehicleRegistration(numberOf(vehicle.data));
  for (const vehicle of vehicles) {
    const kept = first.get(key(vehicle));
    if (!kept || getVehicleTimestampMillis(vehicle.data.createdAt) < getVehicleTimestampMillis(kept.data.createdAt)) first.set(key(vehicle), vehicle);
  }
  return vehicles.filter((vehicle) => !key(vehicle) || first.get(key(vehicle)) === vehicle);
}

/**
 * The vehicles, and whose each one is to drive. A driver sees their own vehicle and its papers on
 * My Vehicle without any right. The rules go by the vehicle's driver and that page by the driver's
 * vehicle, so both have to agree here. (The rules also match a driver by mobile number; that is not
 * read, so a driver without a linked login sees nothing.)
 */
async function fleet(read: Reader) {
  const [vehicles, drivers] = await Promise.all([read.all('vehicleManagementVehicles', VEHICLE_FIELDS), read.all('vehicleManagementDriver', DRIVER_FIELDS)]);
  const byId = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle.data]));
  const holder = new Map<string, string>();
  for (const { id, data } of drivers) {
    const vehicleId = text(data.assignedVehicleId);
    const user = text(data.linkedUserId);
    const left = archived(data) || /inactive|left|resigned|terminated/i.test(String(data.status ?? ''));
    if (vehicleId && user && !left && byId.get(vehicleId)?.assignedDriverId === id) holder.set(vehicleId, user);
  }
  return { vehicles, drivers, byId, driverUserOf: (vehicleId: unknown) => (typeof vehicleId === 'string' ? holder.get(vehicleId) ?? null : null) };
}

/** Everything with the register's right; without it, only the rows of the vehicle this person drives. */
const registerOrDriver = (resource: string) => (viewer: DataViewer) => {
  const all = viewer.can('View', `${VM}.${resource}`);
  return (row: DataRow) => all || row.scope.driverUserId === viewer.userId;
};

const vehicles: DataSource = {
  id: 'vehicles',
  module: VM,
  title: 'Vehicles',
  about: 'Every company vehicle: registration number, type, model, who drives it, which project and department it is with, and its status. Its insurance, PUC and other papers are in vehicle_papers. Somebody without the Vehicle Master right sees only the vehicle they drive.',
  name: 'vehicle',
  fields: [
    { key: 'vehicle', label: 'Registration number', type: 'text' },
    { key: 'code', label: 'Vehicle code', type: 'text' },
    { key: 'type', label: 'Type', type: 'text' },
    { key: 'category', label: 'Category', type: 'text' },
    { key: 'model', label: 'Make and model', type: 'text' },
    { key: 'year', label: 'Year of manufacture', type: 'number' },
    { key: 'fuel_type', label: 'Fuel', type: 'text' },
    { key: 'ownership', label: 'Ownership', type: 'text' },
    { key: 'purchased_on', label: 'Purchase date', type: 'date' },
    { key: 'driver', label: 'Assigned driver', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'odometer', label: 'Odometer (km)', type: 'number' },
    { key: 'daily_km_limit', label: 'Daily km limit', type: 'number', about: 'Only where one was set for this vehicle' },
    { key: 'status', label: 'Status', type: 'text', about: 'Active, Inactive, Under Maintenance, Sold, Scrapped, Rented' },
    { key: 'running', label: 'Running state', type: 'text', about: 'In Operation, Idle, On Trip, Under Check' },
  ],
  brief: ['vehicle', 'type', 'model', 'driver', 'project', 'status'],
  open: () => true,
  async load(read) {
    const { vehicles: all, driverUserOf } = await fleet(read);
    return withoutRepeats(all).map(({ id, data }) => ({
      id,
      href: '/vehicle-management/vehicle-master',
      scope: { driverUserId: driverUserOf(id) },
      values: filled({
        vehicle: numberOf(data), code: text(data.vehicleId), type: text(data.vehicleType), category: text(data.vehicleCategory),
        model: [text(data.brand), text(data.model)].filter(Boolean).join(' '), year: num(data.yearOfManufacture), fuel_type: text(data.fuelType), ownership: text(data.ownershipType),
        purchased_on: day(data.purchaseDate), driver: text(data.assignedDriverName), project: text(data.assignedProjectName), department: text(data.assignedDepartmentName),
        odometer: num(data.currentOdometerKm), daily_km_limit: num(data.dailyKmLimit), status: text(data.vehicleStatus), running: text(data.currentStatus),
      }),
    }));
  },
  visible: registerOrDriver('Vehicle Master'),
};

interface Paper {
  kind: string;
  slug: string;
  collection: string;
  right: string;
  need: keyof VehicleComplianceRequirements;
  href: string;
  number: string;
  provider: string | null;
  type: string | null;
  amount: string;
  from: string;
  until: readonly string[];
}
const PAPERS: readonly Paper[] = [
  { kind: 'Insurance', slug: 'insurance', collection: 'vehicleManagementInsurance', right: 'Insurance Management', need: 'insurance', href: '/vehicle-management/insurance', number: 'policyNumber', provider: 'insuranceCompany', type: 'policyType', amount: 'premiumAmount', from: 'startDate', until: ['expiryDate', 'validTill', 'endDate'] },
  { kind: 'PUC', slug: 'puc', collection: 'vehicleManagementPuc', right: 'PUC Management', need: 'puc', href: '/vehicle-management/puc', number: 'pucCertificateNumber', provider: 'testingCenterName', type: null, amount: 'amountPaid', from: 'issueDate', until: ['expiryDate', 'validTill'] },
  { kind: 'Fitness', slug: 'fitness', collection: 'vehicleManagementFitness', right: 'Fitness Certificate Management', need: 'fitness', href: '/vehicle-management/fitness', number: 'fitnessCertificateNumber', provider: 'rtoName', type: null, amount: 'amountPaid', from: 'issueDate', until: ['expiryDate', 'validTill'] },
  { kind: 'Road tax', slug: 'road-tax', collection: 'vehicleManagementRoadTax', right: 'Road Tax Management', need: 'roadTax', href: '/vehicle-management/road-tax', number: 'receiptNumber', provider: null, type: 'taxType', amount: 'totalAmountPaid', from: 'paymentDate', until: ['validTill', 'expiryDate'] },
  { kind: 'Permit', slug: 'permit', collection: 'vehicleManagementPermit', right: 'Permit Management', need: 'permit', href: '/vehicle-management/permit', number: 'permitNumber', provider: 'issuingAuthority', type: 'permitType', amount: 'amountPaid', from: 'validFrom', until: ['validTill', 'expiryDate'] },
];

/** `kindFromDays` of the Renewals Hub (components/vehicle-management/renewal-items.tsx, which draws icons and so cannot be used here). */
const expiryState = (left: number | null) => (left === null ? 'Missing' : left < 0 ? 'Expired' : left <= 30 ? 'Due soon' : 'Valid');

const vehiclePapers: DataSource = {
  id: 'vehicle_papers',
  module: VM,
  title: 'Vehicle papers',
  about: 'Insurance, PUC, fitness, road tax and permit of every company vehicle, with the date each runs out. Use for "which vehicle insurance is due", "PUC expired", "papers of <vehicle>". For what is due, filter status to Expired and Due soon. Each kind has its own right: a kind that never appears may be one this person cannot see.',
  name: 'vehicle',
  fields: [
    { key: 'vehicle', label: 'Vehicle', type: 'text' },
    { key: 'kind', label: 'Paper', type: 'text', values: PAPERS.map((paper) => paper.kind) },
    { key: 'number', label: 'Policy, certificate, receipt or permit number', type: 'text' },
    { key: 'provider', label: 'Insurer, testing centre or authority', type: 'text' },
    { key: 'type', label: 'Policy, tax or permit type', type: 'text' },
    { key: 'amount', label: 'Premium or amount paid', type: 'money' },
    { key: 'valid_from', label: 'Valid from', type: 'date' },
    { key: 'valid_until', label: 'Valid until', type: 'date' },
    { ...DAYS_LEFT, about: 'Only for the paper now in use; negative when it has expired' },
    { key: 'status', label: 'Status', type: 'text', values: ['Expired', 'Due soon', 'Valid', 'Missing', 'Not required', 'Renewed'], about: 'Due soon: 30 days or less. Missing: no paper or no end date on record. Not required: the vehicle is sold or does not need it. Renewed: an older paper, replaced by a later one' },
    { key: 'current', label: 'The paper now in use', type: 'yesno' },
    { key: 'vehicle_type', label: 'Vehicle type', type: 'text' },
    { key: 'driver', label: 'Assigned driver', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
  ],
  brief: ['vehicle', 'kind', 'number', 'provider', 'amount', 'valid_until', 'days_left', 'status'],
  open: () => true,
  async load(read, today) {
    const [{ vehicles: all, byId, driverUserOf }, ...registers] = await Promise.all([
      fleet(read),
      ...PAPERS.map((paper) => read.all(paper.collection, [
        'vehicleId', 'vehicleNumber', 'isArchived', 'renewalStatus', 'isMandatory', paper.number, paper.amount, paper.from, ...paper.until,
        ...(paper.provider ? [paper.provider] : []), ...(paper.type ? [paper.type] : []), ...(paper.slug === 'road-tax' ? ['amountPaid'] : []),
      ])),
    ]);
    const listed = withoutRepeats(all);
    return PAPERS.flatMap((paper, index): DataRow[] => {
      const docs = registers[index]!;
      const until = (data: Record<string, unknown>) => paper.until.map((key) => day(data[key])).find(Boolean) ?? null;
      const about = (vehicle: Record<string, unknown> | undefined) => ({ vehicle_type: text(vehicle?.vehicleType), driver: text(vehicle?.assignedDriverName), project: text(vehicle?.assignedProjectName) });
      // The paper in use is the one that runs longest, as on Vehicle Health. A vehicle can hold two
      // taxes or permits at once, so those are compared within their own type.
      const several = paper.need === 'roadTax' || paper.need === 'permit';
      const holds = ({ id, data }: RawDoc) => (text(data.vehicleId) ? `${text(data.vehicleId)}|${several ? text(data[paper.type!]) ?? '' : ''}` : id);
      const newest = new Map<string, RawDoc>();
      for (const doc of docs) {
        if (archived(doc.data)) continue;
        const kept = newest.get(holds(doc));
        if (!kept || (until(doc.data) ?? '') >= (until(kept.data) ?? '')) newest.set(holds(doc), doc);
      }
      const inUse = new Set([...newest.values()].map((doc) => doc.id));
      const covered = new Set([...newest.values()].map((doc) => doc.data.vehicleId));
      const rows = docs.map(({ id, data }): DataRow => {
        const vehicle = byId.get(String(data.vehicleId ?? ''));
        const needed = (!vehicle || getVehicleComplianceRequirements(vehicle)[paper.need]) && !/^(no|n|false|0)$/i.test(String(data.isMandatory ?? ''));
        const current = inUse.has(id);
        const ends = until(data);
        const left = daysLeft(ends, today);
        return {
          id: `${paper.slug}.${id}`,
          href: paper.href,
          scope: { kind: paper.kind, driverUserId: driverUserOf(data.vehicleId) },
          values: filled({
            vehicle: text(data.vehicleNumber) ?? numberOf(vehicle), kind: paper.kind, number: text(data[paper.number]), provider: paper.provider ? text(data[paper.provider]) : null, type: paper.type ? text(data[paper.type]) : null,
            amount: num(data[paper.amount]) ?? (paper.slug === 'road-tax' ? num(data.amountPaid) : null), valid_from: day(data[paper.from]), valid_until: ends,
            days_left: current && needed ? left : null, status: !current ? 'Renewed' : needed ? expiryState(left) : 'Not required', current, ...about(vehicle),
          }),
        };
      });
      // The registers also list each vehicle that needs the paper and has none.
      const missing = listed.filter(({ id, data }) => !covered.has(id) && getVehicleComplianceRequirements(data)[paper.need]).map(({ id, data }): DataRow => ({
        id: `${paper.slug}.missing.${id}`,
        href: paper.href,
        scope: { kind: paper.kind, driverUserId: driverUserOf(id) },
        values: filled({ vehicle: numberOf(data), kind: paper.kind, status: 'Missing', ...about(data) }),
      }));
      return [...rows, ...missing];
    });
  },
  visible(viewer) {
    const held = new Set<unknown>(PAPERS.filter((paper) => viewer.can('View', `${VM}.${paper.right}`)).map((paper) => paper.kind));
    return (row) => held.has(row.scope.kind) || row.scope.driverUserId === viewer.userId;
  },
};

/** The words of the Maintenance register's "Service Due" column (maintenance/page.tsx `getServiceDueAlert`). */
const serviceDue = (left: number) => (left < 0 ? 'Overdue' : left === 0 ? 'Due Today' : left <= 7 ? '7 Days' : left <= 30 ? '30 Days' : 'Upcoming');

const vehicleMaintenance: DataSource = {
  id: 'vehicle_maintenance',
  module: VM,
  title: 'Vehicle service and repairs',
  about: 'Every service and repair of company vehicles: garage, work, cost, odometer, and when the next service is due. Use for "service due", "repair cost of <vehicle>".',
  name: 'vehicle',
  fields: [
    { key: 'vehicle', label: 'Vehicle', type: 'text' },
    { key: 'type', label: 'Maintenance type', type: 'text' },
    { key: 'date', label: 'Service date', type: 'date' },
    { key: 'done_on', label: 'Completed on', type: 'date' },
    { key: 'garage', label: 'Garage', type: 'text' },
    { key: 'work', label: 'Work done', type: 'text' },
    { key: 'parts', label: 'Parts replaced', type: 'text' },
    { key: 'cost', label: 'Total cost', type: 'money' },
    { key: 'labour_cost', label: 'Labour cost', type: 'money', about: 'Part of the total cost' },
    { key: 'parts_cost', label: 'Parts cost', type: 'money', about: 'Part of the total cost' },
    { key: 'odometer', label: 'Odometer (km)', type: 'number' },
    { key: 'downtime_days', label: 'Days off the road', type: 'number' },
    { key: 'next_service', label: 'Next service date', type: 'date' },
    { key: 'next_service_km', label: 'Next service at (km)', type: 'number' },
    { ...DAYS_LEFT, about: "Days to the next service, only on the vehicle's latest service that set one; negative when overdue" },
    { key: 'km_left', label: 'Km left to the next service', type: 'number', about: 'From the odometer now; on the same row as days_left' },
    { key: 'service_due', label: 'Service due', type: 'text', values: ['Overdue', 'Due Today', '7 Days', '30 Days', 'Upcoming'], about: 'On the same row as days_left' },
    { key: 'invoice_no', label: 'Invoice number', type: 'text' },
    { key: 'approval', label: 'Approval', type: 'text', values: ['Pending', 'Under Review', 'Approved', 'Rejected', 'Cancelled'] },
  ],
  brief: ['vehicle', 'type', 'date', 'garage', 'cost', 'odometer', 'next_service', 'days_left', 'service_due', 'approval'],
  open: () => true,
  async load(read, today) {
    const [docs, { byId, driverUserOf }] = await Promise.all([
      read.all('vehicleManagementMaintenanceLogs', [
        'vehicleId', 'vehicleNumber', 'maintenanceType', 'serviceDate', 'serviceDoneDate', 'garageName', 'workDescription', 'partsReplaced', 'totalCost', 'labourCost', 'partsCost',
        'odometerReadingKm', 'vehicleDowntimeDays', 'nextServiceDate', 'nextServiceKm', 'invoiceNumber', 'approvalStatus',
      ]),
      fleet(read),
    ]);
    // Older entries keep the next date they once set; only the latest one still says what is due.
    const latest = new Map<string, RawDoc>();
    for (const doc of docs) {
      const vehicleId = text(doc.data.vehicleId);
      if (!vehicleId || (!day(doc.data.nextServiceDate) && !num(doc.data.nextServiceKm))) continue;
      const kept = latest.get(vehicleId);
      if (!kept || (day(doc.data.serviceDate) ?? '') >= (day(kept.data.serviceDate) ?? '')) latest.set(vehicleId, doc);
    }
    return docs.map((doc) => {
      const { id, data } = doc;
      const vehicle = byId.get(String(data.vehicleId ?? ''));
      const live = latest.get(String(data.vehicleId ?? '')) === doc && !/sold|scrapped/i.test(String(vehicle?.vehicleStatus ?? ''));
      const next = day(data.nextServiceDate);
      const nextKm = num(data.nextServiceKm);
      const left = live ? daysLeft(next, today) : null;
      const reading = num(vehicle?.currentOdometerKm);
      return {
        id,
        href: '/vehicle-management/maintenance',
        scope: { driverUserId: driverUserOf(data.vehicleId) },
        values: filled({
          vehicle: text(data.vehicleNumber) ?? numberOf(vehicle), type: text(data.maintenanceType), date: day(data.serviceDate), done_on: day(data.serviceDoneDate), garage: text(data.garageName),
          work: text(data.workDescription), parts: text(data.partsReplaced), cost: num(data.totalCost), labour_cost: num(data.labourCost), parts_cost: num(data.partsCost),
          odometer: num(data.odometerReadingKm), downtime_days: num(data.vehicleDowntimeDays), next_service: next, next_service_km: nextKm, days_left: left,
          km_left: live && nextKm && reading ? nextKm - reading : null, service_due: left === null ? null : serviceDue(left), invoice_no: text(data.invoiceNumber), approval: text(data.approvalStatus),
        }),
      };
    });
  },
  visible: registerOrDriver('Maintenance Management'),
};

const vehicleFuel: DataSource = {
  id: 'vehicle_fuel',
  module: VM,
  title: 'Vehicle fuel entries',
  about: 'Every fuel fill of company vehicles, from the office, the drivers and the site accounts: litres, amount, odometer and mileage. Use for "diesel cost this month", "mileage of <vehicle>". Site account entries carry only vehicle, date and amount.',
  name: 'vehicle',
  fields: [
    { key: 'vehicle', label: 'Vehicle', type: 'text' },
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'fuel_type', label: 'Fuel', type: 'text' },
    { key: 'fill', label: 'Fill type', type: 'text' },
    { key: 'litres', label: 'Litres', type: 'number' },
    { key: 'rate', label: 'Rate per litre', type: 'number' },
    { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'odometer', label: 'Odometer (km)', type: 'number' },
    { key: 'km_since_last', label: 'Km since the last fill', type: 'number' },
    { key: 'mileage', label: 'Mileage (km per litre)', type: 'number' },
    { key: 'cost_per_km', label: 'Fuel cost per km', type: 'number' },
    { key: 'station', label: 'Fuel station', type: 'text' },
    { key: 'bill_no', label: 'Bill number', type: 'text' },
    { key: 'payment_mode', label: 'Payment mode', type: 'text' },
    { key: 'paid_by', label: 'Whose money', type: 'text', values: Object.values(FUEL_PAID_BY_LABELS) },
    { key: 'entered_by', label: 'Driver or person who entered it', type: 'text' },
    { key: 'source', label: 'Entered in', type: 'text' },
    { key: 'status', label: 'Status', type: 'text' },
    { key: 'flags', label: 'Looks unusual', type: 'list', about: 'What the app noticed about the entry' },
    { key: 'flags_open', label: 'Still to be looked at', type: 'yesno' },
  ],
  brief: ['vehicle', 'date', 'litres', 'amount', 'odometer', 'mileage', 'station', 'entered_by', 'source', 'status'],
  open: () => true,
  async load(read) {
    const [docs, { byId, driverUserOf }] = await Promise.all([
      read.all('vehicleManagementFuelLogs', [
        'vehicleId', 'vehicleNumber', 'fuelDate', 'fuelType', 'fillType', 'fullTank', 'quantityLiters', 'ratePerUnit', 'totalAmount', 'odometerReadingKm', 'distanceSinceLastFuelKm', 'mileageKmPerLiter', 'costPerKm',
        'fuelStationName', 'billNumber', 'paymentMode', 'paidBy', 'driverName', 'enteredByName', 'enteredByUserId', 'source', 'sasProjectName', 'fuelStatus', 'flagCodes', 'exceptionStatus',
      ]),
      fleet(read),
    ]);
    return docs.map(({ id, data }) => {
      const fill = fuelRowFrom(id, data);
      const site = data.source === 'site-account-statement';
      return {
        id,
        href: '/vehicle-management/fuel',
        scope: { driverUserId: driverUserOf(data.vehicleId), enteredBy: data.enteredByUserId },
        values: filled({
          vehicle: text(data.vehicleNumber) ?? numberOf(byId.get(fill.vehicleId)), date: day(data.fuelDate), fuel_type: text(data.fuelType), fill: text(data.fillType),
          litres: fill.litres || null, rate: fill.ratePerL || null, amount: num(fill.amount), odometer: fill.odometerKm, km_since_last: num(data.distanceSinceLastFuelKm) || null,
          mileage: num(data.mileageKmPerLiter) || null, cost_per_km: num(data.costPerKm) || null, station: text(data.fuelStationName), bill_no: text(data.billNumber), payment_mode: text(data.paymentMode),
          paid_by: data.paidBy ? FUEL_PAID_BY_LABELS[fill.paidBy] : null, entered_by: text(fill.driverName), source: site ? ['Site Account', text(data.sasProjectName)].filter(Boolean).join(' · ') : 'Fuel Management',
          status: text(data.fuelStatus), flags: labels<FuelFlagCode>(data.flagCodes, FUEL_FLAG_LABELS), flags_open: data.exceptionStatus === 'open' ? true : null,
        }),
      };
    });
  },
  // Fuel Entries in the driver app lists what a person entered themselves, whatever the vehicle.
  visible(viewer) {
    const mine = registerOrDriver('Fuel Management')(viewer);
    return (row) => mine(row) || row.scope.enteredBy === viewer.userId;
  },
};

const drivers: DataSource = {
  id: 'drivers',
  module: VM,
  title: 'Drivers',
  about: 'Drivers on Driver Master: the vehicle each has and when the driving licence runs out. Use for "licence expiring", "who drives <vehicle>". Somebody without the right sees only their own record.',
  name: 'driver',
  fields: [
    { key: 'driver', label: 'Driver', type: 'text' },
    { key: 'status', label: 'Status', type: 'text', values: ['Active', 'On Leave', 'Inactive', 'Blacklisted', 'Suspended'] },
    { key: 'vehicle', label: 'Assigned vehicle', type: 'text' },
    { key: 'vehicle_mode', label: 'Company or own vehicle', type: 'text', values: ['Company Vehicle', 'Own Vehicle'] },
    { key: 'licence_class', label: 'Licence class', type: 'text' },
    { key: 'licence_until', label: 'Licence valid until', type: 'date' },
    DAYS_LEFT,
    { key: 'licence_status', label: 'Licence status', type: 'text', values: ['Expired', 'Due soon', 'Valid', 'Missing'], about: 'Due soon: 30 days or less. Missing: no date on record' },
    { key: 'experience_years', label: 'Experience (years)', type: 'number' },
    { key: 'joined', label: 'Joining date', type: 'date' },
  ],
  brief: ['driver', 'status', 'vehicle', 'licence_until', 'days_left', 'licence_status'],
  open: () => true,
  async load(read, today) {
    const { drivers: all } = await fleet(read);
    // Renewing a licence archives the old record and adds a new one.
    return all.filter(({ data }) => !archived(data)).map(({ id, data }) => {
      const until = day(data.licenseExpiryDate);
      const left = daysLeft(until, today);
      return {
        id,
        href: '/vehicle-management/driver',
        scope: { userId: data.linkedUserId },
        values: filled({
          driver: text(data.driverName), status: text(data.status), vehicle: text(data.assignedVehicleNumber), vehicle_mode: text(data.vehicleAssignmentMode), licence_class: text(data.licenseClass),
          licence_until: until, days_left: left, licence_status: expiryState(left), experience_years: num(data.experienceYears), joined: day(data.joiningDate),
        }),
      };
    });
  },
  visible(viewer) {
    const all = viewer.can('View', `${VM}.Driver Management`);
    return (row) => all || row.scope.userId === viewer.userId;
  },
};

/* ── Trips and trip claims ───────────────────────────────────────────────────────────────────── */

const DM = 'Driver Management';

/** Fleet grants, and whether this person is on the escalation list, which sees every trip. */
async function fleetReach(viewer: DataViewer, read: Reader) {
  const access = resolveFleetAccess(grants(viewer));
  const stored = await read.one(`fleetSettings/${viewer.organizationId}`);
  const settings = normaliseFleetSettings(stored?.data as unknown as Partial<FleetSettings> | undefined);
  return { access, all: access.viewAll || settings.escalationUserIds.includes(viewer.userId) };
}

const vehicleTrips: DataSource = {
  id: 'company_vehicle_trips',
  module: DM,
  title: 'Company vehicle trips',
  about: 'Trips on company vehicles, recorded by GPS and odometer: driver, from, to, km, project charged, cost, and whether a manager still has to settle the km. A person sees their own trips and those they manage; the Fleet Trips right shows all. Trips claimed per km are in employee_trips.',
  name: 'vehicle',
  fields: [
    { key: 'vehicle', label: 'Vehicle', type: 'text' },
    { key: 'driver', label: 'Driver', type: 'text' },
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'started', label: 'Started at', type: 'text' },
    { key: 'ended', label: 'Ended at', type: 'text' },
    { key: 'from', label: 'From', type: 'text' },
    { key: 'to', label: 'To', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'purpose', label: 'Purpose', type: 'text' },
    { key: 'km', label: 'Km counted', type: 'number', about: 'The km billed to the project; empty until the trip is settled' },
    { key: 'km_gps', label: 'Km by GPS', type: 'number' },
    { key: 'km_odometer', label: 'Km by odometer', type: 'number' },
    { key: 'cost', label: 'Cost charged to the project', type: 'money' },
    { key: 'status', label: 'Status', type: 'text', values: Object.values(FLEET_TRIP_STATUS_LABELS) },
    { key: 'waiting_with', label: 'Waiting for review by', type: 'list' },
    { key: 'flags', label: 'Looks unusual', type: 'list' },
    { key: 'emergency', label: 'Emergency start', type: 'yesno' },
    { key: 'report_month', label: 'Counted in the payment report of', type: 'text' },
  ],
  brief: ['vehicle', 'driver', 'date', 'from', 'to', 'project', 'km', 'cost', 'status', 'waiting_with'],
  open: () => true,
  async load(read) {
    const [docs, person] = await Promise.all([
      read.all('vehicleManagementTrips', [
        'fleet', 'organizationId', 'status', 'tripStatus', 'vehicleNumber', 'driverUserId', 'driverName', 'dateKey', 'startedAt', 'endedAt', 'startTimeIso', 'endTimeIso', 'createdAt', 'startPlace', 'endPlace',
        'startGeofenceName', 'endGeofenceName', 'startAddress', 'endAddress', 'projectName', 'purposeName', 'billableDistanceKm', 'gpsDistanceKm', 'odoDistanceKm', 'totalDistanceKm', 'costSnapshot.amount',
        'managerIds', 'flagCodes', 'isEmergency', 'reportedIn',
      ]),
      namesOf(read, 'users'),
    ]);
    return docs.map(({ id, data }) => {
      // Before SEL Fleet the browser recorded trips; they are kept as history (server/trips.ts `legacyToTrip`).
      const legacy = data.fleet !== true;
      const status = (legacy ? ({ 'In Progress': 'running', Cancelled: 'cancelled' } as Record<string, FleetTripStatus>)[String(data.tripStatus)] ?? 'completed' : data.status) as FleetTripStatus;
      const started = legacy ? data.startTimeIso : data.startedAt;
      return {
        id,
        href: `/driver-management/fleet/trips/${id}`,
        scope: { organizationId: data.organizationId, legacy, driverUserId: data.driverUserId, managerIds: data.managerIds },
        values: filled({
          vehicle: text(data.vehicleNumber), driver: text(data.driverName), date: day(data.dateKey) ?? day(started) ?? day(data.createdAt), started: clock(started), ended: clock(legacy ? data.endTimeIso : data.endedAt),
          from: shortPlace(text(data.startPlace) ?? text(data.startGeofenceName) ?? text(data.startAddress)), to: shortPlace(text(data.endPlace) ?? text(data.endGeofenceName) ?? text(data.endAddress)),
          project: text(data.projectName), purpose: text(data.purposeName), km: legacy ? null : num(data.billableDistanceKm), km_gps: num(legacy ? data.totalDistanceKm : data.gpsDistanceKm), km_odometer: num(data.odoDistanceKm),
          cost: num(at(data, 'costSnapshot.amount')), status: FLEET_TRIP_STATUS_LABELS[status] ?? FLEET_TRIP_STATUS_LABELS.completed, waiting_with: status === 'pending_review' ? namesIn(data.managerIds, person) : [],
          flags: labels<TripFlagCode>(data.flagCodes, TRIP_FLAG_LABELS), emergency: flag(data.isEmergency), report_month: text(data.reportedIn),
        }),
      };
    });
  },
  // As `tripDetail` in lib/fleet/server/trips.ts: the driver, the trip's managers, the escalation
  // list, Fleet Trips and Fleet Reports. Old browser trips only for those who see every trip.
  async visible(viewer, read) {
    const { access, all } = await fleetReach(viewer, read);
    return ({ scope }) => {
      if (scope.legacy === true) return all && (!scope.organizationId || scope.organizationId === viewer.organizationId);
      if (scope.organizationId !== viewer.organizationId) return false;
      return all || access.reportsView || scope.driverUserId === viewer.userId || list(scope.managerIds).includes(viewer.userId);
    };
  },
};

const kmRequests: DataSource = {
  id: 'vehicle_km_requests',
  module: DM,
  title: 'Requests to run past the daily km limit',
  about: 'Asked by a driver when a company vehicle would go over its km limit for the day: who asked, how far, who has to approve it, and the decision.',
  name: 'vehicle',
  fields: [
    { key: 'vehicle', label: 'Vehicle', type: 'text' },
    { key: 'driver', label: 'Asked by', type: 'text' },
    { key: 'date', label: 'For the day', type: 'date' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'purpose', label: 'Purpose', type: 'text' },
    { key: 'reason', label: 'Reason', type: 'text' },
    { key: 'limit_km', label: 'Daily limit (km)', type: 'number' },
    { key: 'used_km', label: 'Already run that day (km)', type: 'number' },
    { key: 'requested_km', label: 'Km asked for', type: 'number' },
    { key: 'allowed_km', label: 'Km allowed for the day', type: 'number' },
    { key: 'status', label: 'Status', type: 'text', values: Object.values(APPROVAL_STATUS_LABELS) },
    { key: 'waiting_with', label: 'Waiting with', type: 'list' },
    { key: 'decision', label: 'Decision', type: 'text', values: Object.values(APPROVAL_DECISION_LABELS) },
    { key: 'decided_by', label: 'Decided by', type: 'text' },
    { key: 'decided_on', label: 'Decided on', type: 'date' },
  ],
  brief: ['vehicle', 'driver', 'date', 'requested_km', 'limit_km', 'status', 'waiting_with', 'decided_by'],
  open: () => true,
  async load(read) {
    const [docs, person] = await Promise.all([
      read.all('fleetApprovals', [
        'organizationId', 'status', 'vehicleNumber', 'driverUserId', 'driverName', 'dateKey', 'projectName', 'purposeName', 'reason', 'limitKm', 'usedKm', 'requestedKm', 'allowedKm', 'assigneeIds', 'notifiedIds',
        'decision', 'decidedByName', 'decidedAt',
      ]),
      namesOf(read, 'users'),
    ]);
    return docs.map(({ id, data }) => ({
      id,
      href: '/driver-management/fleet',
      scope: { organizationId: data.organizationId, driverUserId: data.driverUserId, reached: data.notifiedIds },
      values: filled({
        vehicle: text(data.vehicleNumber), driver: text(data.driverName), date: day(data.dateKey), project: text(data.projectName), purpose: text(data.purposeName), reason: text(data.reason),
        limit_km: num(data.limitKm), used_km: num(data.usedKm), requested_km: num(data.requestedKm), allowed_km: num(data.allowedKm), status: APPROVAL_STATUS_LABELS[data.status as ApprovalStatus],
        waiting_with: data.status === 'pending' ? namesIn(data.assigneeIds, person) : [], decision: APPROVAL_DECISION_LABELS[data.decision as ApprovalDecision], decided_by: text(data.decidedByName), decided_on: day(data.decidedAt),
      }),
    }));
  },
  // `approvalDetail` in lib/fleet/server/approvals.ts: the driver, whoever it has reached, Fleet Trips.
  visible(viewer) {
    const { viewAll } = resolveFleetAccess(grants(viewer));
    return ({ scope }) => scope.organizationId === viewer.organizationId && (viewAll || scope.driverUserId === viewer.userId || list(scope.reached).includes(viewer.userId));
  },
};

const CLAIM_FIELDS = [
  'organizationId', 'claimNumber', 'employeeId', 'employeeName', 'projectName', 'departmentName', 'periodFrom', 'periodTo', 'totals', 'status', 'stages', 'currentStageIndex', 'currentAssigneeIds', 'stageEnteredAt', 'actedByIds',
  'payment.paidOn', 'payment.mode', 'payment.reference', 'payment.amount', 'submittedAt',
] as const;
const stagesOf = (claim: Record<string, unknown>) => (Array.isArray(claim.stages) ? (claim.stages as ClaimStage[]) : []);
/** `canViewClaim` in lib/employee-trips/server/claims.ts: the claimant, whoever acted, and everybody on its workflow. */
const claimPeople = (claim: Record<string, unknown>) => [claim.employeeId, ...list(claim.actedByIds), ...stagesOf(claim).flatMap((stage) => list(stage.assigneeIds))];
const inProcess = (claim: Record<string, unknown>) => ACTIVE_CLAIM_STATUSES.includes(claim.status as ClaimStatus);
const orgOf = (data: Record<string, unknown>) => text(data.organizationId) ?? 'default';

const tripClaims: DataSource = {
  id: 'trip_claims',
  module: DM,
  title: 'Trip claims',
  about: 'Claims employees make for trips paid per km: amount claimed, amount approved, which step it is at, who has it, and the payment. Use for "status of my trip claim", "claims waiting for payment". The trips on a claim are in employee_trips under the same claim_no.',
  name: 'claim_no',
  fields: [
    { key: 'claim_no', label: 'Claim number', type: 'text' },
    { key: 'employee', label: 'Employee', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'trips_from', label: 'Trips from', type: 'date' },
    { key: 'trips_to', label: 'Trips to', type: 'date' },
    { key: 'trips', label: 'Number of trips', type: 'number' },
    { key: 'km', label: 'Km claimed', type: 'number' },
    { key: 'claimed', label: 'Claimed', type: 'money' },
    { key: 'approved', label: 'Approved', type: 'money', about: 'Empty until the first approver has decided' },
    { key: 'to_pay', label: 'Approved and not yet paid', type: 'money' },
    { key: 'status', label: 'Status', type: 'text', values: Object.values(CLAIM_STATUS_LABELS) },
    { key: 'step', label: 'Step now', type: 'text' },
    { key: 'waiting_with', label: 'Waiting with', type: 'list' },
    { key: 'waiting_days', label: 'Days at this step', type: 'number' },
    { key: 'submitted_on', label: 'Submitted on', type: 'date' },
    { key: 'paid', label: 'Paid', type: 'money' },
    { key: 'paid_on', label: 'Paid on', type: 'date' },
    { key: 'payment_mode', label: 'Payment mode', type: 'text' },
    { key: 'payment_reference', label: 'Payment reference', type: 'text' },
  ],
  brief: ['claim_no', 'employee', 'submitted_on', 'trips', 'claimed', 'approved', 'status', 'step', 'waiting_with', 'paid_on'],
  open: () => true,
  async load(read, today) {
    const [docs, person] = await Promise.all([read.all('employeeTripClaims', CLAIM_FIELDS), namesOf(read, 'users')]);
    return docs.map(({ id, data }) => {
      const active = inProcess(data);
      const step = num(data.currentStageIndex) ?? 0;
      const total = (key: string) => num(at(data, `totals.${key}`));
      const paid = data.status === 'paid' ? num(at(data, 'payment.amount')) ?? total('approvedAmount') : null;
      const entered = day(data.stageEnteredAt);
      return {
        id,
        href: `/driver-management/claims/${id}`,
        scope: { organizationId: orgOf(data), people: claimPeople(data) },
        values: filled({
          claim_no: text(data.claimNumber), employee: text(data.employeeName), project: text(data.projectName), department: text(data.departmentName), trips_from: day(data.periodFrom), trips_to: day(data.periodTo),
          trips: total('tripCount'), km: total('distanceKm'), claimed: total('claimedAmount'), approved: paid ?? (data.status === 'approved' || (data.status === 'pending' && step > 0) ? total('approvedAmount') : null),
          to_pay: data.status === 'approved' ? total('approvedAmount') : null, status: CLAIM_STATUS_LABELS[data.status as ClaimStatus], step: active ? text(stagesOf(data)[step]?.name) : null,
          waiting_with: active ? namesIn(data.currentAssigneeIds, person) : [], waiting_days: active && entered ? Math.max(0, -daysLeft(entered, today)!) : null, submitted_on: day(data.submittedAt),
          paid, paid_on: day(at(data, 'payment.paidOn')), payment_mode: text(at(data, 'payment.mode')), payment_reference: text(at(data, 'payment.reference')),
        }),
      };
    });
  },
  visible(viewer) {
    const { viewAll, override } = resolveTripAccess(grants(viewer));
    return ({ scope }) => scope.organizationId === viewer.organizationId && (viewAll || override || list(scope.people).includes(viewer.userId));
  },
};

const employeeTrips: DataSource = {
  id: 'employee_trips',
  module: DM,
  title: 'Employee trips paid per km',
  about: 'Each official trip an employee recorded, mostly on their own vehicle, claimed or not: date, from, to, km, amount and where it stands. A trip with status Unclaimed is on no claim yet. Trips on company vehicles that are charged to projects are in company_vehicle_trips.',
  name: 'employee',
  fields: [
    { key: 'employee', label: 'Employee', type: 'text' },
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'from', label: 'From', type: 'text' },
    { key: 'to', label: 'To', type: 'text' },
    { key: 'purpose', label: 'Purpose', type: 'text' },
    { key: 'project', label: 'Project', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'vehicle', label: 'Vehicle number', type: 'text' },
    { key: 'vehicle_type', label: 'Vehicle type', type: 'text' },
    { key: 'ownership', label: 'Whose vehicle', type: 'text', values: Object.values(OWNERSHIP_LABELS) },
    { key: 'km', label: 'Km', type: 'number' },
    { key: 'rate', label: 'Rate per km', type: 'number' },
    { key: 'toll_parking', label: 'Toll and parking', type: 'money', about: 'Part of the amount' },
    { key: 'amount', label: 'Amount', type: 'money' },
    { key: 'approved', label: 'Approved amount', type: 'money' },
    { key: 'status', label: 'Status', type: 'text', values: Object.values(TRIP_STATUS_LABELS) },
    { key: 'claim_no', label: 'Claim number', type: 'text' },
    { key: 'waiting_with', label: 'Waiting with', type: 'list' },
    { key: 'flags', label: 'To check', type: 'list' },
  ],
  brief: ['employee', 'date', 'from', 'to', 'purpose', 'project', 'km', 'amount', 'status', 'claim_no', 'waiting_with'],
  open: () => true,
  async load(read) {
    const [docs, claims, person] = await Promise.all([
      read.all('employeeTripRecords', [
        'organizationId', 'employeeId', 'employeeName', 'tripDate', 'fromPlace', 'toPlace', 'purpose', 'projectName', 'departmentName', 'vehicleNumber', 'vehicleType', 'ownership', 'distanceKm', 'ratePerKm', 'tollAmount', 'parkingAmount',
        'totalAmount', 'decision.approvedAmount', 'status', 'claimId', 'claimNumber', 'flags',
      ]),
      read.all('employeeTripClaims', CLAIM_FIELDS),
      namesOf(read, 'users'),
    ]);
    const claimOf = new Map(claims.map((claim) => [claim.id, claim.data]));
    return docs.map(({ id, data }) => {
      const claim = claimOf.get(String(data.claimId ?? ''));
      const onClaim = claim && orgOf(claim) === orgOf(data) ? claim : null;
      return {
        id,
        href: `/driver-management/trips/${id}`,
        scope: { organizationId: orgOf(data), employeeId: data.employeeId, onClaim: onClaim !== null, people: onClaim ? claimPeople(onClaim) : [] },
        values: filled({
          employee: text(data.employeeName), date: day(data.tripDate), from: shortPlace(text(data.fromPlace)), to: shortPlace(text(data.toPlace)), purpose: text(data.purpose), project: text(data.projectName), department: text(data.departmentName),
          vehicle: text(data.vehicleNumber), vehicle_type: text(data.vehicleType), ownership: OWNERSHIP_LABELS[data.ownership === 'company' ? 'company' : 'own'], km: num(data.distanceKm), rate: num(data.ratePerKm),
          toll_parking: num((num(data.tollAmount) ?? 0) + (num(data.parkingAmount) ?? 0)) || null, amount: num(data.totalAmount), approved: num(at(data, 'decision.approvedAmount')),
          status: TRIP_STATUS_LABELS[(text(data.status) ?? 'draft') as TripStatus], claim_no: text(data.claimNumber), waiting_with: onClaim && inProcess(onClaim) ? namesIn(onClaim.currentAssigneeIds, person) : [], flags: labels<FlagCode>(data.flags, FLAG_LABELS),
        }),
      };
    });
  },
  // `getTrip` in lib/employee-trips/server/trip-detail.ts: one's own, every trip with View All, else the trips on a claim one may open.
  visible(viewer) {
    const { viewAll, override } = resolveTripAccess(grants(viewer));
    return ({ scope }) =>
      scope.organizationId === viewer.organizationId && (viewAll || scope.employeeId === viewer.userId || (scope.onClaim === true && (override || list(scope.people).includes(viewer.userId))));
  },
};

/* ── Hotel Management ────────────────────────────────────────────────────────────────────────── */

const HM = 'Hotel Management';
const HOTEL = '/hotel-management';
const HOTEL_FIELDS = ['organizationId', 'name', 'members'] as const;
const HOTEL_ASSET_FIELDS = [
  'organizationId', 'code', 'name', 'categoryId', 'subcategory', 'hotelId', 'locationId', 'brand', 'model', 'serialNumber', 'quantity', 'purchaseDate', 'purchasePrice', 'warrantyProvider', 'warrantyStart', 'warrantyExpiry', 'condition', 'status',
  'nextServiceDate', 'repairCount', 'repairCost',
] as const;
const CONTRACT_FIELDS = ['organizationId', 'number', 'hotelId', 'vendorId', 'startDate', 'endDate', 'value', 'assetIds', 'categoryIds', 'visits', 'active'] as const;

/**
 * A grant counts at the hotels whose team a person is on (or at all, with View All Hotels), and a
 * hotel role gives rights there without any grant: lib/hotel/access.ts, as `hotelContext` resolves
 * it. `named` lets in whoever is named on the row, as the repair and task lists do.
 */
const atHotels = (action: HotelAction, named = false) => async (viewer: DataViewer, read: Reader) => {
  const [docs, stored] = await Promise.all([read.all('hotelProperties', HOTEL_FIELDS), read.one(`hotelSettings/${viewer.organizationId}`)]);
  const hotels = docs.filter(({ data }) => data.organizationId === viewer.organizationId).map(({ id, data }) => ({ id, members: (Array.isArray(data.members) ? data.members : []) as HotelMember[] }));
  const rights = resolveHotelRights(grants(viewer), viewer.userId, hotels, normaliseSettings(stored?.data).roleActions);
  return ({ scope }: DataRow) => {
    if (!rights.moduleAccess || scope.organizationId !== viewer.organizationId) return false;
    // Asked without a hotel, `rightsAllow` answers for any hotel, so a row without one is not shown.
    const allowed = typeof scope.hotelId === 'string' && scope.hotelId !== '' && rightsAllow(rights, action, scope.hotelId);
    return allowed || (named && list(scope.people).includes(viewer.userId));
  };
};

/** Names of hotels, places, categories and vendors for the hotel records. */
async function hotelWords(read: Reader) {
  const [hotels, places, stored, vendors] = await Promise.all([
    read.all('hotelProperties', HOTEL_FIELDS), read.all('hotelLocations', ['name', 'parentId']), read.all('hotelCategories', ['name']), read.all('vendors', ['vendorName', 'name']),
  ]);
  const index = indexLocations(places.map(({ id, data }) => ({ ...data, id }) as unknown as HotelLocation));
  const named = (docs: RawDoc[], ...keys: string[]) => {
    const names = new Map(docs.map(({ id, data }) => [id, keys.map((key) => text(data[key])).find(Boolean) ?? null]));
    return (id: unknown) => (typeof id === 'string' ? names.get(id) ?? null : null);
  };
  const categories = named(stored, 'name');
  // The built-in categories are stored, under the organisation's prefix, only once edited (server/store.ts).
  const built = new Map(SEED_CATEGORIES.map((seed) => [seed.id, seed.name]));
  return {
    hotel: named(hotels, 'name'), vendor: named(vendors, 'vendorName', 'name'), place: (id: unknown) => (typeof id === 'string' ? locationPath(id, index) || null : null),
    category: (id: unknown) => categories(id) ?? built.get(String(id ?? '').replace(/^.*_(?=seed-)/, '')) ?? null,
  };
}

const asAsset = ({ id, data }: RawDoc) => ({ ...data, id }) as unknown as HotelAsset;
const asContract = ({ id, data }: RawDoc) => ({ ...data, id, assetIds: list(data.assetIds), categoryIds: list(data.categoryIds), startDate: String(data.startDate ?? ''), endDate: String(data.endDate ?? '') }) as unknown as AmcContract;

const hotelAssets: DataSource = {
  id: 'hotel_assets',
  module: HM,
  title: 'Hotel assets',
  about: 'Equipment and furniture of the hotels: where each is, its condition, warranty and AMC cover, repairs so far. Use for "assets of <hotel>", "ACs under repair", "warranty of <asset>".',
  name: 'asset',
  fields: [
    { key: 'asset', label: 'Asset', type: 'text' },
    { key: 'code', label: 'Asset code', type: 'text' },
    { key: 'category', label: 'Category', type: 'text' },
    { key: 'subcategory', label: 'Subcategory', type: 'text' },
    { key: 'hotel', label: 'Hotel', type: 'text' },
    { key: 'location', label: 'Location', type: 'text' },
    { key: 'model', label: 'Brand and model', type: 'text' },
    { key: 'serial_no', label: 'Serial number', type: 'text' },
    { key: 'quantity', label: 'Quantity', type: 'number' },
    { key: 'status', label: 'Status', type: 'text', values: Object.values(ASSET_STATUS_LABEL) },
    { key: 'condition', label: 'Condition', type: 'text' },
    { key: 'purchased_on', label: 'Purchase date', type: 'date' },
    { key: 'purchase_price', label: 'Purchase price', type: 'money' },
    { key: 'warranty_until', label: 'Warranty ends', type: 'date' },
    { key: 'warranty_days_left', label: 'Warranty days left', type: 'number', about: 'Negative when it has ended' },
    { key: 'amc_until', label: 'AMC ends', type: 'date', about: 'Of the AMC contract that covers it today' },
    { key: 'amc_days_left', label: 'AMC days left', type: 'number' },
    { key: 'next_service', label: 'Next service', type: 'date' },
    { key: 'repairs', label: 'Repairs so far', type: 'number' },
    { key: 'repair_cost', label: 'Repair cost so far', type: 'money' },
  ],
  brief: ['asset', 'code', 'category', 'hotel', 'location', 'status', 'condition', 'warranty_until', 'amc_until'],
  // A place on a hotel's team is enough, and only `visible` can read the teams.
  open: () => true,
  async load(read, today) {
    const [docs, contracts, words] = await Promise.all([read.all('hotelAssets', HOTEL_ASSET_FIELDS), read.all('hotelContracts', CONTRACT_FIELDS), hotelWords(read)]);
    const amcs = contracts.map(asContract);
    return docs.map((doc) => {
      const { id, data } = doc;
      const held = !GONE_STATUSES.includes(data.status as AssetStatus);
      const warranty = day(data.warrantyExpiry);
      const amc = held ? coverageOf(asAsset(doc), amcs, today).amc?.until ?? null : null;
      return {
        id,
        href: `${HOTEL}/assets/${id}`,
        scope: { organizationId: data.organizationId, hotelId: data.hotelId },
        values: filled({
          asset: text(data.name), code: text(data.code), category: words.category(data.categoryId), subcategory: text(data.subcategory), hotel: words.hotel(data.hotelId), location: words.place(data.locationId),
          model: [text(data.brand), text(data.model)].filter(Boolean).join(' '), serial_no: text(data.serialNumber), quantity: num(data.quantity), status: ASSET_STATUS_LABEL[data.status as AssetStatus], condition: text(data.condition),
          purchased_on: day(data.purchaseDate), purchase_price: num(data.purchasePrice), warranty_until: warranty, warranty_days_left: held ? daysLeft(warranty, today) : null, amc_until: amc, amc_days_left: daysLeft(amc, today),
          next_service: held ? day(data.nextServiceDate) : null, repairs: num(data.repairCount), repair_cost: num(data.repairCost),
        }),
      };
    });
  },
  visible: atHotels('assets.view'),
};

const hotelRepairs: DataSource = {
  id: 'hotel_repairs',
  module: HM,
  title: 'Hotel complaints and repairs',
  about: 'Complaints and repairs at the hotels: what is broken, where, who is on it, when it should be done and what it cost. Use for "open repairs", "overdue complaints at <hotel>", "status of repair <number>".',
  name: 'number',
  fields: [
    { key: 'number', label: 'Repair number', type: 'text' },
    { key: 'hotel', label: 'Hotel', type: 'text' },
    { key: 'location', label: 'Location', type: 'text' },
    { key: 'equipment', label: 'Equipment', type: 'text' },
    { key: 'asset_code', label: 'Asset code', type: 'text' },
    { key: 'problem', label: 'Problem', type: 'text' },
    { key: 'priority', label: 'Priority', type: 'text', values: PRIORITIES },
    { key: 'status', label: 'Status', type: 'text', values: Object.values(REPAIR_STATUS_LABEL) },
    { key: 'open', label: 'Still open', type: 'yesno' },
    { key: 'reported_on', label: 'Reported on', type: 'date' },
    { key: 'reported_by', label: 'Reported by', type: 'text' },
    { key: 'assigned_to', label: 'Technician', type: 'text' },
    { key: 'vendor', label: 'Outside vendor', type: 'text' },
    { key: 'due', label: 'Should be done by', type: 'date' },
    { ...DAYS_LEFT, about: 'Only while open; negative when overdue' },
    { key: 'estimated_cost', label: 'Estimated cost', type: 'money' },
    { key: 'approved_cost', label: 'Approved cost', type: 'money' },
    { key: 'cost', label: 'Total cost', type: 'money' },
    { key: 'finished_on', label: 'Repaired on', type: 'date' },
    { key: 'closed_on', label: 'Closed on', type: 'date' },
  ],
  brief: ['number', 'hotel', 'location', 'equipment', 'problem', 'priority', 'status', 'assigned_to', 'due', 'days_left', 'cost'],
  open: () => true,
  async load(read, today) {
    const [docs, words] = await Promise.all([
      read.all('hotelRepairs', [
        'organizationId', 'number', 'status', 'hotelId', 'locationId', 'equipmentName', 'assetCode', 'problem', 'priority', 'reportedAt', 'createdById', 'createdByName', 'assignedToId', 'assignedToName', 'vendorId', 'targetAt', 'estimatedCost',
        'approvedCost', 'totalCost', 'completedAt', 'closedAt',
      ]),
      hotelWords(read),
    ]);
    return docs.map(({ id, data }) => {
      const status = data.status as RepairStatus;
      const open = isOpenRepair({ status });
      const due = day(data.targetAt);
      return {
        id,
        href: `${HOTEL}/repairs/${id}`,
        scope: { organizationId: data.organizationId, hotelId: data.hotelId, people: [data.assignedToId, data.createdById] },
        values: filled({
          number: text(data.number), hotel: words.hotel(data.hotelId), location: words.place(data.locationId), equipment: text(data.equipmentName), asset_code: text(data.assetCode), problem: text(data.problem), priority: text(data.priority),
          status: REPAIR_STATUS_LABEL[status], open, reported_on: day(data.reportedAt), reported_by: text(data.createdByName), assigned_to: text(data.assignedToName), vendor: words.vendor(data.vendorId), due, days_left: open ? daysLeft(due, today) : null,
          estimated_cost: num(data.estimatedCost), approved_cost: num(data.approvedCost), cost: num(data.totalCost), finished_on: day(data.completedAt), closed_on: day(data.closedAt),
        }),
      };
    });
  },
  // The technician and whoever raised it see it without the right (server/repairs.ts `canSee`).
  visible: atHotels('repairs.view', true),
};

const TASK_STATUS: Record<string, string> = { scheduled: 'Scheduled', in_progress: 'In progress', completed: 'Completed', verified: 'Verified', skipped: 'Skipped' };

const hotelMaintenance: DataSource = {
  id: 'hotel_maintenance',
  module: HM,
  title: 'Hotel preventive maintenance',
  about: 'Planned maintenance at the hotels. A Task is one job on one asset, made about a week before it is due; a Schedule is the plan it comes from, with its next date. For "maintenance due" use both: tasks for this week, schedules for later.',
  name: 'title',
  fields: [
    { key: 'kind', label: 'Kind', type: 'text', values: ['Task', 'Schedule'] },
    { key: 'title', label: 'Maintenance', type: 'text' },
    { key: 'number', label: 'Task number', type: 'text' },
    { key: 'hotel', label: 'Hotel', type: 'text' },
    { key: 'asset', label: 'Asset or category', type: 'text' },
    { key: 'location', label: 'Location', type: 'text' },
    { key: 'service', label: 'Service type', type: 'text' },
    { key: 'frequency', label: 'How often', type: 'text' },
    { key: 'due', label: 'Due date', type: 'date' },
    { ...DAYS_LEFT, about: 'Only while still to be done; negative when overdue' },
    { key: 'status', label: 'Status', type: 'text', values: [...Object.values(TASK_STATUS), 'Active', 'Paused'], about: 'Active and Paused are for schedules' },
    { key: 'technician', label: 'Technician', type: 'text' },
    { key: 'vendor', label: 'Vendor', type: 'text' },
    { key: 'cost', label: 'Cost', type: 'money', about: 'What a task cost; for a schedule, the expected cost each time' },
    { key: 'done_on', label: 'Done on', type: 'date' },
  ],
  brief: ['kind', 'title', 'hotel', 'asset', 'location', 'due', 'days_left', 'status', 'technician'],
  open: () => true,
  async load(read, today) {
    const [orders, plans, assets, words, person] = await Promise.all([
      read.all('hotelWorkOrders', ['organizationId', 'number', 'status', 'scheduleName', 'hotelId', 'assetCode', 'assetName', 'locationId', 'dueDate', 'serviceType', 'technicianId', 'technicianName', 'vendorId', 'cost', 'completedAt']),
      read.all('hotelSchedules', ['organizationId', 'name', 'hotelId', 'assetId', 'categoryId', 'frequency', 'intervalDays', 'intervalHours', 'nextDue', 'serviceType', 'technicianId', 'vendorId', 'estimatedCost', 'active']),
      read.all('hotelAssets', HOTEL_ASSET_FIELDS),
      hotelWords(read),
      namesOf(read, 'users'),
    ]);
    const assetOf = new Map(assets.map((asset) => [asset.id, asset.data]));
    const tasks = orders.map(({ id, data }): DataRow => {
      const due = day(data.dueDate);
      return {
        id: `task.${id}`,
        href: `${HOTEL}/maintenance?id=${encodeURIComponent(id)}`,
        scope: { organizationId: data.organizationId, hotelId: data.hotelId, people: [data.technicianId] },
        values: filled({
          kind: 'Task', title: text(data.scheduleName), number: text(data.number), hotel: words.hotel(data.hotelId), asset: [text(data.assetCode), text(data.assetName)].filter(Boolean).join(' '), location: words.place(data.locationId),
          service: text(data.serviceType), due, days_left: data.status === 'scheduled' || data.status === 'in_progress' ? daysLeft(due, today) : null, status: TASK_STATUS[String(data.status)], technician: text(data.technicianName),
          vendor: words.vendor(data.vendorId), cost: num(data.cost) || null, done_on: day(data.completedAt),
        }),
      };
    });
    const schedules = plans.map(({ id, data }): DataRow => {
      const asset = assetOf.get(String(data.assetId ?? ''));
      const due = data.active === true ? day(data.nextDue) : null;
      const every = data.frequency === 'Custom interval' ? `Every ${num(data.intervalDays)} days` : data.frequency === 'Operating hours' ? `Every ${num(data.intervalHours)} hours` : text(data.frequency);
      return {
        id: `schedule.${id}`,
        href: `${HOTEL}/maintenance?tab=schedules`,
        // A technician sees their tasks, not the plans behind them.
        scope: { organizationId: data.organizationId, hotelId: data.hotelId, people: [] },
        values: filled({
          kind: 'Schedule', title: text(data.name), hotel: words.hotel(data.hotelId), asset: asset ? [text(asset.code), text(asset.name)].filter(Boolean).join(' ') : words.category(data.categoryId), location: words.place(asset?.locationId),
          service: text(data.serviceType), frequency: every, due, days_left: daysLeft(due, today), status: data.active === true ? 'Active' : 'Paused', technician: person(data.technicianId), vendor: words.vendor(data.vendorId), cost: num(data.estimatedCost),
        }),
      };
    });
    return [...tasks, ...schedules];
  },
  visible: atHotels('maintenance.view', true),
};

const hotelContracts: DataSource = {
  id: 'hotel_contracts',
  module: HM,
  title: 'Hotel AMC contracts and warranties',
  about: 'AMC contracts and asset warranties at the hotels, with the date each ends. Use for "AMC due for renewal", "warranties ending".',
  name: 'title',
  fields: [
    { key: 'kind', label: 'Kind', type: 'text', values: ['AMC', 'Warranty'] },
    { key: 'title', label: 'Contract or asset', type: 'text' },
    { key: 'hotel', label: 'Hotel', type: 'text' },
    { key: 'provider', label: 'Service provider', type: 'text' },
    { key: 'starts', label: 'Starts', type: 'date' },
    { key: 'ends', label: 'Ends', type: 'date' },
    { ...DAYS_LEFT, about: 'Negative when it has ended. Not given for a contract no longer active' },
    { key: 'status', label: 'Status', type: 'text', values: ['In force', 'Not started', 'Expired', 'Not active'] },
    { key: 'value', label: 'Contract value', type: 'money' },
    { key: 'covers', label: 'Covers', type: 'list', about: 'The assets or categories under the contract' },
    { key: 'visits_done', label: 'Service visits made', type: 'number' },
    { key: 'visits_left', label: 'Service visits still to come', type: 'number' },
    { key: 'next_visit', label: 'Next service visit', type: 'date' },
  ],
  brief: ['kind', 'title', 'hotel', 'provider', 'ends', 'days_left', 'status', 'value', 'next_visit'],
  open: () => true,
  async load(read, today) {
    const [contracts, assets, words] = await Promise.all([read.all('hotelContracts', CONTRACT_FIELDS), read.all('hotelAssets', HOTEL_ASSET_FIELDS), hotelWords(read)]);
    const called = new Map(assets.map(({ id, data }) => [id, [text(data.code), text(data.name)].filter(Boolean).join(' ')]));
    const standing = (starts: string | null, ends: string | null) => (ends !== null && ends < today ? 'Expired' : starts !== null && starts > today ? 'Not started' : 'In force');
    const amcs = contracts.map(({ id, data }): DataRow => {
      const active = data.active !== false;
      const [starts, ends] = [day(data.startDate), day(data.endDate)];
      const visits = (Array.isArray(data.visits) ? data.visits : []) as AmcVisit[];
      const pending = visits.filter((visit) => visit.status === 'pending');
      return {
        id: `amc.${id}`,
        href: `${HOTEL}/amc?id=${encodeURIComponent(id)}`,
        scope: { organizationId: data.organizationId, hotelId: data.hotelId },
        values: filled({
          kind: 'AMC', title: text(data.number), hotel: words.hotel(data.hotelId), provider: words.vendor(data.vendorId), starts, ends, days_left: active ? daysLeft(ends, today) : null, status: active ? standing(starts, ends) : 'Not active',
          value: num(data.value), covers: [...list(data.assetIds).flatMap((asset) => called.get(asset) ?? []), ...list(data.categoryIds).flatMap((category) => words.category(category) ?? [])],
          visits_done: visits.filter((visit) => visit.status === 'completed').length, visits_left: active ? pending.length : null, next_visit: active ? pending.map((visit) => day(visit.date) ?? '').filter(Boolean).sort()[0] : null,
        }),
      };
    });
    const warranties = assets.filter(({ data }) => day(data.warrantyExpiry) && !GONE_STATUSES.includes(data.status as AssetStatus)).map(({ id, data }): DataRow => {
      const [starts, ends] = [day(data.warrantyStart), day(data.warrantyExpiry)];
      return {
        id: `warranty.${id}`,
        href: `${HOTEL}/warranties`,
        scope: { organizationId: data.organizationId, hotelId: data.hotelId },
        values: filled({ kind: 'Warranty', title: called.get(id), hotel: words.hotel(data.hotelId), provider: text(data.warrantyProvider), starts, ends, days_left: daysLeft(ends, today), status: standing(starts, ends) }),
      };
    });
    return [...amcs, ...warranties];
  },
  visible: atHotels('contracts.view'),
};

/** The "Level" column of the inventory (components/hotel/inventory.tsx). */
const STOCK_LEVEL = { out: 'Out of stock', minimum: 'Below minimum', reorder: 'Reorder' } as const;

const hotelStock: DataSource = {
  id: 'hotel_stock',
  module: HM,
  title: 'Hotel stock',
  about: 'Spare parts, linen and supplies held at each hotel, all its stores together, against the minimum to keep. Use for "what is low", "stock of <item>". Low stock is any level except Enough.',
  name: 'item',
  fields: [
    { key: 'item', label: 'Item', type: 'text' },
    { key: 'code', label: 'Item code', type: 'text' },
    { key: 'group', label: 'Group', type: 'text' },
    { key: 'hotel', label: 'Hotel', type: 'text' },
    { key: 'stores', label: 'Stores', type: 'list' },
    { key: 'unit', label: 'Unit', type: 'text' },
    { key: 'on_hand', label: 'On hand', type: 'number' },
    { key: 'reserved', label: 'Reserved', type: 'number' },
    { key: 'available', label: 'Available', type: 'number' },
    { key: 'minimum', label: 'Minimum level', type: 'number' },
    { key: 'reorder_at', label: 'Reorder level', type: 'number' },
    { key: 'level', label: 'Level', type: 'text', values: [...Object.values(STOCK_LEVEL), 'Enough'] },
    { key: 'value', label: 'Stock value', type: 'money' },
    { key: 'last_issue', label: 'Last issued on', type: 'date' },
  ],
  brief: ['item', 'hotel', 'available', 'unit', 'minimum', 'reorder_at', 'level'],
  open: () => true,
  async load(read) {
    const [balances, items, words] = await Promise.all([
      read.all('hotelStockBalances', ['organizationId', 'hotelId', 'storeId', 'itemId', 'onHand', 'reserved', 'available', 'value', 'lastIssueAt']),
      read.all('hotelStockItems', ['organizationId', 'name', 'code', 'group', 'unit', 'minimumLevel', 'reorderLevel', 'active']),
      hotelWords(read),
    ]);
    const itemOf = new Map(items.map((item) => [item.id, item.data]));
    const held = new Map<string, RawDoc[]>();
    for (const balance of balances) {
      const item = itemOf.get(String(balance.data.itemId));
      if (!item || item.organizationId !== balance.data.organizationId) continue;
      const key = `${balance.data.hotelId}.${balance.data.itemId}`;
      held.set(key, [...(held.get(key) ?? []), balance]);
    }
    const low = new Map(lowStock(items.map(({ id, data }) => ({ ...data, id }) as unknown as StockItem), balances.map(({ data }) => data as unknown as StockBalance)).map((entry) => [`${entry.hotelId}.${entry.itemId}`, entry.level]));
    return [...held].map(([id, stores]) => {
      const { organizationId, hotelId, itemId } = stores[0]!.data;
      const item = itemOf.get(String(itemId))!;
      const total = (key: string) => num(stores.reduce((sum, store) => sum + (num(store.data[key]) ?? 0), 0));
      const level = low.get(id);
      return {
        id,
        href: `${HOTEL}/inventory`,
        scope: { organizationId, hotelId },
        values: filled({
          item: text(item.name), code: text(item.code), group: text(item.group), hotel: words.hotel(hotelId), stores: stores.flatMap((store) => words.place(store.data.storeId) ?? []), unit: text(item.unit),
          on_hand: total('onHand'), reserved: total('reserved'), available: total('available'), minimum: num(item.minimumLevel), reorder_at: num(item.reorderLevel), level: level ? STOCK_LEVEL[level] : 'Enough', value: total('value'),
          last_issue: stores.flatMap((store) => day(store.data.lastIssueAt) ?? []).sort().at(-1),
        }),
      };
    });
  },
  visible: atHotels('stock.view'),
};

/* ── Windows Agent ───────────────────────────────────────────────────────────────────────────── */

const WA_SETTINGS = 'windowsAgentSettings/default';
const hours = (seconds: unknown) => num((num(seconds) ?? 0) / 3600);

/** A row is added for each person every day, so only the recent ones are read. */
const ATTENDANCE_DAYS = 92;

const computerAttendance: DataSource = {
  id: 'computer_attendance',
  module: 'Windows Agent',
  title: 'Computer attendance',
  about: 'The last three months, one row per person and day from the office computers: first sign-in, last sign-out, hours signed in and hours active. It is not leave or payroll attendance: no row only means no sign-in on a computer. Most people see only their own days.',
  name: 'person',
  fields: [
    { key: 'person', label: 'Employee', type: 'text' },
    { key: 'department', label: 'Department', type: 'text' },
    { key: 'date', label: 'Date', type: 'date' },
    { key: 'first_sign_in', label: 'First sign-in', type: 'text', about: 'Time in India, 24-hour' },
    { key: 'last_sign_out', label: 'Last sign-out', type: 'text', about: 'Empty while still signed in' },
    { key: 'signed_in_hours', label: 'Hours signed in', type: 'number' },
    { key: 'active_hours', label: 'Hours active', type: 'number' },
    { key: 'idle_hours', label: 'Hours idle', type: 'number' },
    { key: 'late', label: 'Signed in late', type: 'yesno' },
    { key: 'late_minutes', label: 'Minutes late', type: 'number' },
    { key: 'status', label: 'Status', type: 'text', values: ['Present', 'Late', 'Short Duration', 'Incomplete Logout', 'Offline Session'], about: "Not final for today, while the day is still running" },
  ],
  brief: ['person', 'department', 'date', 'first_sign_in', 'last_sign_out', 'signed_in_hours', 'active_hours', 'status'],
  // One's own days need no right while the installation allows self view, which only `visible` can read.
  open: () => true,
  async load(read, today) {
    const [docs, settings] = await Promise.all([
      read.recent('windowsDailyActivity', [
        'userId', 'userName', 'departmentId', 'departmentName', 'workDate', 'firstLoginAt', 'lastLogoutAt', 'sessionSeconds', 'activeSeconds', 'idleSeconds', 'extendedIdleSeconds', 'offlineSeconds', 'lateLogin', 'lateByMinutes', 'hasUncleanSession',
      ], 'workDate', daysBefore(today, ATTENDANCE_DAYS)),
      read.one(WA_SETTINGS),
    ]);
    const minimumFullDaySeconds = num(settings?.data.minimumFullDaySeconds) ?? undefined;
    return docs.map(({ id, data }) => {
      const late = flag(data.lateLogin);
      return {
        id,
        href: `/windows-agent/users/${text(data.userId)}`,
        scope: { userId: data.userId, departmentId: data.departmentId },
        values: filled({
          person: text(data.userName), department: text(data.departmentName), date: day(data.workDate), first_sign_in: clock(data.firstLoginAt), last_sign_out: clock(data.lastLogoutAt),
          signed_in_hours: hours(data.sessionSeconds), active_hours: hours(data.activeSeconds), idle_hours: hours((num(data.idleSeconds) ?? 0) + (num(data.extendedIdleSeconds) ?? 0)), late, late_minutes: late ? num(data.lateByMinutes) : null,
          status: attendanceStatusOf({ sessionSeconds: num(data.sessionSeconds) ?? 0, offlineSeconds: num(data.offlineSeconds) ?? 0, lateLogin: late, hasUncleanSession: flag(data.hasUncleanSession) }, { minimumFullDaySeconds }),
        }),
      };
    });
  },
  // `waActivityReader` in firestore.rules. A day belongs to the department it was recorded under; the
  // rules also allow a colleague's earlier days elsewhere, which the registers do not list.
  async visible(viewer, read) {
    const settings = await read.one(WA_SETTINGS);
    const person = {
      userId: viewer.userId, userName: '', permissions: grants(viewer), departmentIds: [...viewer.departmentIds], teamUserIds: [], selfViewEnabled: settings?.data.employeeSelfViewEnabled !== false,
    };
    const reach = resolveActivityScope(person);
    const own = canViewOwnActivity(person);
    const departments: readonly unknown[] = reach.kind === 'DEPARTMENT' || reach.kind === 'TEAM' ? reach.departmentIds : [];
    return ({ scope }) => reach.kind === 'ALL' || (own && scope.userId === viewer.userId) || (Boolean(scope.departmentId) && departments.includes(scope.departmentId));
  },
};

export const ASSET_SOURCES: readonly DataSource[] = [
  vehicles, vehiclePapers, vehicleMaintenance, vehicleFuel, drivers, vehicleTrips, kmRequests, tripClaims, employeeTrips,
  hotelAssets, hotelRepairs, hotelMaintenance, hotelContracts, hotelStock, computerAttendance,
];
