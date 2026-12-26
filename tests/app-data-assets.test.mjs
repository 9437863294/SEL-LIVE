import test from 'node:test';
import assert from 'node:assert/strict';
import { ASSET_SOURCES } from '../src/lib/app-data/sources/assets.ts';
import { findRows, moneyTotals } from '../src/lib/app-data/engine.ts';
import { reader, seen, viewer } from './helpers/app-data-kit.mjs';
import { checkSources } from './helpers/app-data-rules.mjs';

checkSources(ASSET_SOURCES);

const source = (id) => ASSET_SOURCES.find((entry) => entry.id === id);
const ids = (rows) => rows.map((row) => row.id).sort();
const values = (rows) => Object.fromEntries(rows.map((row) => [row.id, row.values]));
const VM = (page, ...actions) => ({ [`Vehicle Management.${page}`]: actions.length ? actions : ['View'] });
const at = (time) => new Date(`${time}+05:30`);

/* ── vehicles, papers, service, fuel, drivers ── */

const FLEET = {
  'vehicleManagementVehicles/v1': { vehicleNumber: 'OD02AB1234', vehicleType: 'Car', brand: 'Sample', model: 'One', fuelType: 'Diesel', assignedDriverId: 'd1', assignedDriverName: 'Ravi Sample', assignedProjectName: 'Site Sample', vehicleStatus: 'Active', currentOdometerKm: 50500, purchaseValue: 900000, chassisNumber: 'CH-1', createdAt: at('2025-01-01T10:00:00') },
  'vehicleManagementVehicles/v2': { vehicleNumber: 'OD02CD5678', vehicleType: 'Truck', fuelType: 'Diesel', assignedDriverId: '', vehicleStatus: 'Active', createdAt: at('2025-01-02T10:00:00') },
  'vehicleManagementVehicles/again': { vehicleNumber: 'OD-02-CD-5678', vehicleType: 'Truck', vehicleStatus: 'Active', createdAt: at('2025-06-02T10:00:00') },
  'vehicleManagementVehicles/sold': { vehicleNumber: 'OD02ZZ0001', vehicleType: 'Car', vehicleStatus: 'Sold', createdAt: at('2024-01-02T10:00:00') },
  'vehicleManagementDriver/d1': { driverName: 'Ravi Sample', linkedUserId: 'driver', assignedVehicleId: 'v1', assignedVehicleNumber: 'OD02AB1234', vehicleAssignmentMode: 'Company Vehicle', licenseExpiryDate: '2027-01-10', licenseNumber: 'DL-SECRET', mobileNumber: '9000000000', address: 'Somewhere', status: 'Active' },
  // Says they drive v2; the vehicle does not say so.
  'vehicleManagementDriver/d2': { driverName: 'Asha Sample', linkedUserId: 'claims-v2', assignedVehicleId: 'v2', licenseExpiryDate: '2026-12-01', status: 'Active' },
  'vehicleManagementDriver/old': { driverName: 'Ravi Sample', linkedUserId: 'driver', licenseExpiryDate: '2022-01-10', isArchived: true, renewalStatus: 'Renewed' },
};
const PAPERS = {
  ...FLEET,
  'vehicleManagementInsurance/now': { vehicleId: 'v1', vehicleNumber: 'OD02AB1234', policyNumber: 'POL-2', insuranceCompany: 'Insurer Sample', premiumAmount: 12000, startDate: '2026-01-06', expiryDate: '2027-01-05' },
  'vehicleManagementInsurance/stale': { vehicleId: 'v1', vehicleNumber: 'OD02AB1234', policyNumber: 'POL-1', premiumAmount: 11000, expiryDate: '2026-01-05' },
  'vehicleManagementInsurance/history': { vehicleId: 'v1', vehicleNumber: 'OD02AB1234', policyNumber: 'POL-0', premiumAmount: 10000, expiryDate: '2025-01-05', isArchived: true, renewalStatus: 'Renewed' },
  'vehicleManagementInsurance/sold': { vehicleId: 'sold', vehicleNumber: 'OD02ZZ0001', policyNumber: 'POL-9', expiryDate: '2026-01-01' },
  'vehicleManagementPuc/p1': { vehicleId: 'v1', vehicleNumber: 'OD02AB1234', pucCertificateNumber: 'PUC-1', amountPaid: 100, expiryDate: '2026-12-20' },
  'vehicleManagementFitness/f2': { vehicleId: 'v2', vehicleNumber: 'OD02CD5678', fitnessCertificateNumber: 'FIT-2', expiryDate: '2026-01-01', isMandatory: 'No' },
  'vehicleManagementRoadTax/road': { vehicleId: 'v2', vehicleNumber: 'OD02CD5678', taxType: 'Road Tax', receiptNumber: 'R-1', totalAmountPaid: 5000, validTill: '2028-01-01' },
  'vehicleManagementRoadTax/green': { vehicleId: 'v2', vehicleNumber: 'OD02CD5678', taxType: 'Green Tax', receiptNumber: 'G-1', amountPaid: 700, validTill: '2026-12-01' },
  'vehicleManagementPermit/t2': { vehicleId: 'v2', vehicleNumber: 'OD02CD5678', permitType: 'National Permit', permitNumber: 'NP-2', validTill: '2027-06-01' },
};

test('vehicles: all with the right, else the one a person drives', async () => {
  const rows = await seen(source('vehicles'), viewer(VM('Vehicle Master')), reader(FLEET));
  assert.deepEqual(ids(rows), ['sold', 'v1', 'v2'], 'a number entered twice counts once, as on Vehicle Master');
  assert.equal(values(rows).v1.driver, 'Ravi Sample');
  assert.equal(values(rows).v1.model, 'Sample One');
  assert.doesNotMatch(JSON.stringify(rows), /900000|CH-1/);
  assert.deepEqual(ids(await seen(source('vehicles'), viewer({}, { userId: 'driver' }), reader(FLEET))), ['v1']);
  assert.deepEqual(await seen(source('vehicles'), viewer({}, { userId: 'claims-v2' }), reader(FLEET)), [], 'the vehicle has to name them as well');
  assert.deepEqual(await seen(source('vehicles'), viewer(VM('Fuel Management')), reader(FLEET)), []);
});

test('which vehicle insurance is due: only the policy in use counts', async () => {
  const rows = await seen(source('vehicle_papers'), viewer(VM('Insurance Management')), reader(PAPERS));
  assert.deepEqual([...new Set(rows.map((row) => row.values.kind))], ['Insurance'], 'one kind only, by its own right');
  const found = values(rows);
  assert.deepEqual([found['insurance.now'].status, found['insurance.now'].days_left], ['Due soon', 10]);
  assert.deepEqual([found['insurance.stale'].status, found['insurance.stale'].days_left], ['Renewed', undefined], 'replaced by a later policy');
  assert.equal(found['insurance.history'].status, 'Renewed');
  assert.deepEqual([found['insurance.sold'].status, found['insurance.sold'].days_left], ['Not required', undefined]);
  assert.equal(found['insurance.missing.v2'].status, 'Missing');
  assert.equal(found['insurance.missing.again'], undefined, 'a repeated vehicle is not listed as missing');
  const due = findRows(source('vehicle_papers'), rows, { filters: [{ field: 'status', test: 'is', values: ['Expired', 'Due soon'] }] });
  assert.deepEqual(due.map((row) => row.values.number), ['POL-2']);
  assert.deepEqual(moneyTotals(source('vehicle_papers'), due), { amount: 12000 });
});

test('papers: each kind by its own right, two taxes side by side, and what the vehicle does not need', async () => {
  const puc = await seen(source('vehicle_papers'), viewer(VM('PUC Management')), reader(PAPERS));
  assert.ok(puc.length > 0 && puc.every((row) => row.values.kind === 'PUC'));
  assert.deepEqual([values(puc)['puc.p1'].status, values(puc)['puc.p1'].days_left], ['Expired', -6]);
  const others = values(await seen(source('vehicle_papers'), viewer({ ...VM('Road Tax Management'), ...VM('Fitness Certificate Management'), ...VM('Permit Management') }), reader(PAPERS)));
  assert.equal(others['road-tax.road'].status, 'Valid');
  assert.deepEqual([others['road-tax.green'].status, others['road-tax.green'].amount], ['Expired', 700], 'a road tax does not hide a lapsed green tax');
  assert.equal(others['fitness.f2'].status, 'Not required');
  assert.equal(others['permit.t2'].status, 'Valid');
  assert.equal(others['permit.missing.v1'], undefined, 'a car needs no permit');
  assert.deepEqual(await seen(source('vehicle_papers'), viewer(VM('PUC Management', 'Add')), reader(PAPERS)), [], 'the registers ask for View');
});

test('a driver sees every paper of the vehicle they drive, and no other', async () => {
  const rows = await seen(source('vehicle_papers'), viewer({}, { userId: 'driver' }), reader(PAPERS));
  assert.ok(rows.length >= 4);
  assert.ok(rows.every((row) => row.values.vehicle === 'OD02AB1234'));
  assert.deepEqual(await seen(source('vehicle_papers'), viewer({}, { userId: 'claims-v2' }), reader(PAPERS)), []);
});

test('service: what is due comes from the latest entry of a vehicle', async () => {
  const read = reader({
    ...FLEET,
    'vehicleManagementMaintenanceLogs/first': { vehicleId: 'v1', vehicleNumber: 'OD02AB1234', maintenanceType: 'Regular Service', serviceDate: '2026-01-10', totalCost: 4000, nextServiceDate: '2026-07-10', garageContactNumber: '9111111111' },
    'vehicleManagementMaintenanceLogs/last': { vehicleId: 'v1', vehicleNumber: 'OD02AB1234', maintenanceType: 'Regular Service', serviceDate: '2026-07-12', totalCost: 6000, nextServiceDate: '2026-12-31', nextServiceKm: 51000 },
    'vehicleManagementMaintenanceLogs/ac': { vehicleId: 'v1', vehicleNumber: 'OD02AB1234', maintenanceType: 'AC Repair', serviceDate: '2026-09-01', totalCost: 900 },
    'vehicleManagementMaintenanceLogs/truck': { vehicleId: 'v2', vehicleNumber: 'OD02CD5678', maintenanceType: 'Oil Change', serviceDate: '2026-02-01', totalCost: 100, nextServiceDate: '2026-12-01' },
  });
  const found = values(await seen(source('vehicle_maintenance'), viewer(VM('Maintenance Management')), read));
  assert.deepEqual([found.last.days_left, found.last.service_due, found.last.km_left], [5, '7 Days', 500]);
  assert.equal(found.first.days_left, undefined);
  assert.equal(found.truck.service_due, 'Overdue');
  assert.deepEqual(ids(await seen(source('vehicle_maintenance'), viewer({}, { userId: 'driver' }), read)), ['ac', 'first', 'last']);
  assert.deepEqual(await seen(source('vehicle_maintenance'), viewer(VM('Vehicle Master')), read), []);
});

test('fuel: the register, what a person entered, and the vehicle they drive', async () => {
  const read = reader({
    ...FLEET,
    'vehicleManagementFuelLogs/office': { vehicleId: 'v2', vehicleNumber: 'OD02CD5678', fuelDate: '2026-12-10', quantityLiters: 40, ratePerUnit: 90, totalAmount: 3600, fuelStatus: 'Approved', transactionReference: 'TXN' },
    'vehicleManagementFuelLogs/typed': { vehicleId: 'v2', vehicleNumber: 'OD02CD5678', fuelDate: '2026-12-11', quantityLiters: 10, ratePerUnit: 90, totalAmount: 900, enteredByUserId: 'clerk', enteredByName: 'Clerk Sample', flagCodes: ['low_mileage'], exceptionStatus: 'open', paidBy: 'driver' },
    'vehicleManagementFuelLogs/sas-1': { vehicleId: 'v1', vehicleNumber: 'OD02AB1234', fuelDate: '2026-12-12', totalAmount: 850, source: 'site-account-statement', sasProjectName: 'Site Sample' },
  });
  const found = values(await seen(source('vehicle_fuel'), viewer(VM('Fuel Management')), read));
  assert.deepEqual(Object.keys(found).sort(), ['office', 'sas-1', 'typed']);
  assert.equal(found['sas-1'].source, 'Site Account · Site Sample');
  assert.deepEqual([found.typed.flags, found.typed.flags_open, found.typed.paid_by], [['Low mileage'], true, 'Driver paid — to reimburse']);
  assert.deepEqual(ids(await seen(source('vehicle_fuel'), viewer({}, { userId: 'clerk' }), read)), ['typed']);
  assert.deepEqual(ids(await seen(source('vehicle_fuel'), viewer({}, { userId: 'driver' }), read)), ['sas-1']);
  assert.deepEqual(await seen(source('vehicle_fuel'), viewer({}, { userId: 'u3' }), read), []);
});

test('drivers: licence expiry, with no licence number, phone or address', async () => {
  const rows = await seen(source('drivers'), viewer(VM('Driver Management')), reader(FLEET));
  assert.deepEqual(ids(rows), ['d1', 'd2'], 'the record a renewal replaced is left out');
  assert.deepEqual([values(rows).d1.licence_status, values(rows).d1.days_left, values(rows).d2.licence_status], ['Due soon', 15, 'Expired']);
  assert.doesNotMatch(JSON.stringify(rows), /DL-SECRET|9000000000|Somewhere/);
  assert.deepEqual(ids(await seen(source('drivers'), viewer({}, { userId: 'driver' }), reader(FLEET))), ['d1']);
  assert.deepEqual(await seen(source('drivers'), viewer(VM('Vehicle Master')), reader(FLEET)), []);
});

/* ── trips and claims ── */

const TRIPS = {
  'users/boss': { name: 'Boss Sample' },
  'fleetSettings/default': { escalationUserIds: ['last-resort'] },
  'vehicleManagementTrips/t1': { fleet: true, organizationId: 'default', status: 'pending_review', vehicleNumber: 'OD02AB1234', driverUserId: 'driver', driverName: 'Ravi Sample', dateKey: '2026-12-24', startedAt: '2026-12-24T04:00:00.000Z', endedAt: '2026-12-24T06:30:00.000Z', startPlace: '7RM5+R46, Office Lane, Bhubaneswar, Odisha 751003, India', endPlace: 'Site Sample', projectName: 'Site Sample', gpsDistanceKm: 41.6, odoDistanceKm: 55, billableDistanceKm: null, managerIds: ['boss'], flagCodes: ['gps_odo_mismatch'], costSnapshot: { amount: 0 } },
  'vehicleManagementTrips/t2': { fleet: true, organizationId: 'default', status: 'completed', vehicleNumber: 'OD02CD5678', driverUserId: 'someone', driverName: 'Asha Sample', dateKey: '2026-12-25', startedAt: '2026-12-25T04:00:00.000Z', billableDistanceKm: 10, gpsDistanceKm: 10, managerIds: [], costSnapshot: { amount: 150 } },
  'vehicleManagementTrips/away': { fleet: true, organizationId: 'other', status: 'completed', vehicleNumber: 'X', driverUserId: 'driver', dateKey: '2026-12-25', managerIds: ['boss'] },
  'vehicleManagementTrips/before': { tripStatus: 'Completed', vehicleNumber: 'OD02AB1234', driverUserId: 'driver', linkedUserId: 'driver', driverName: 'Ravi Sample', startTimeIso: '2026-05-01T04:00:00.000Z', totalDistanceKm: 12 },
};

test('company vehicle trips: the driver, the managers, the escalation list and Fleet Trips', async () => {
  const ask = (permissions, userId = 'u1') => seen(source('company_vehicle_trips'), viewer(permissions, { userId }), reader(TRIPS));
  const mine = await ask({}, 'driver');
  assert.deepEqual(ids(mine), ['t1'], 'not another company, not the old browser trips');
  assert.deepEqual([mine[0].values.status, mine[0].values.waiting_with, mine[0].values.km, mine[0].values.started], ['Pending review', ['Boss Sample'], undefined, '09:30']);
  assert.equal(mine[0].values.from, 'Office Lane, Bhubaneswar');
  assert.deepEqual(ids(await ask({}, 'boss')), ['t1']);
  assert.deepEqual(ids(await ask({}, 'last-resort')), ['before', 't1', 't2']);
  assert.deepEqual(ids(await ask(VM('Fleet Trips'))), ['before', 't1', 't2']);
  assert.deepEqual(ids(await ask(VM('Fleet Reports'))), ['t1', 't2']);
  assert.deepEqual(await ask(VM('Vehicle Master')), []);
});

test('requests past the daily limit: who asked, whoever it has reached, Fleet Trips', async () => {
  const read = reader({
    'users/boss': { name: 'Boss Sample' },
    'fleetApprovals/a1': { organizationId: 'default', status: 'pending', vehicleNumber: 'OD02AB1234', driverUserId: 'driver', driverName: 'Ravi Sample', dateKey: '2026-12-26', limitKm: 150, usedKm: 140, requestedKm: 60, assigneeIds: ['boss'], notifiedIds: ['boss'], reason: 'Material' },
    'fleetApprovals/a2': { organizationId: 'other', status: 'pending', driverUserId: 'driver', assigneeIds: [], notifiedIds: ['boss'] },
  });
  const ask = (permissions, userId = 'u1') => seen(source('vehicle_km_requests'), viewer(permissions, { userId }), read);
  assert.deepEqual((await ask({}, 'driver'))[0].values.waiting_with, ['Boss Sample']);
  assert.deepEqual(ids(await ask({}, 'boss')), ['a1']);
  assert.deepEqual(ids(await ask(VM('Fleet Trips'))), ['a1']);
  assert.deepEqual(await ask(VM('Fleet Reports')), []);
  assert.deepEqual(await ask({}, 'u3'), []);
});

const CLAIMS = {
  'users/boss': { name: 'Boss Sample' },
  'employeeTripClaims/c1': { organizationId: 'default', claimNumber: 'TC-2026-27-0001', employeeId: 'emp', employeeName: 'Asha Sample', status: 'pending', currentStageIndex: 0, currentAssigneeIds: ['boss'], stages: [{ name: 'Reporting authority', kind: 'approval', assigneeIds: ['boss'] }, { name: 'Accounts', kind: 'payment', assigneeIds: ['payer'] }], actedByIds: [], totals: { tripCount: 1, distanceKm: 40, claimedAmount: 400, approvedAmount: 400 }, submittedAt: '2026-12-20T05:00:00.000Z', stageEnteredAt: '2026-12-20T05:00:00.000Z' },
  'employeeTripClaims/c2': { organizationId: 'default', claimNumber: 'TC-2026-27-0002', employeeId: 'other', employeeName: 'Vikram Sample', status: 'paid', currentStageIndex: 1, currentAssigneeIds: [], stages: [{ name: 'Accounts', kind: 'payment', assigneeIds: ['payer'] }], actedByIds: ['stand-in'], totals: { tripCount: 1, distanceKm: 10, claimedAmount: 120, approvedAmount: 100 }, payment: { amount: 100, paidOn: '2026-12-22', mode: 'NEFT', reference: 'UTR-7' }, submittedAt: '2026-12-18T05:00:00.000Z' },
  'employeeTripClaims/c3': { organizationId: 'other-company', claimNumber: 'X', employeeId: 'emp', status: 'pending', stages: [], currentAssigneeIds: [] },
  'employeeTripRecords/r1': { organizationId: 'default', employeeId: 'emp', employeeName: 'Asha Sample', tripDate: '2026-12-19', ownership: 'own', vehicleNumber: 'OD05X1', fromPlace: '12-B, Home Street, Cuttack, Odisha 753001, India', toPlace: 'Site Sample', distanceKm: 40, ratePerKm: 10, tollAmount: 20, parkingAmount: 10, totalAmount: 430, status: 'submitted', claimId: 'c1', claimNumber: 'TC-2026-27-0001', flags: [], notes: 'private note' },
  'employeeTripRecords/r2': { organizationId: 'default', employeeId: 'emp', employeeName: 'Asha Sample', tripDate: '2026-12-25', ownership: 'own', distanceKm: 5, totalAmount: 50, status: 'draft', claimId: null },
  'employeeTripRecords/r3': { organizationId: 'default', employeeId: 'other', employeeName: 'Vikram Sample', tripDate: '2026-12-10', ownership: 'own', distanceKm: 10, totalAmount: 120, decision: { approvedAmount: 100 }, status: 'paid', claimId: 'c2', claimNumber: 'TC-2026-27-0002' },
};
const VIEW_ALL = { 'Driver Management.Trip Claims': ['View All'] };

test('trip claims: the claimant, everybody on the workflow, whoever acted, and View All', async () => {
  const ask = (permissions, userId = 'u1') => seen(source('trip_claims'), viewer(permissions, { userId }), reader(CLAIMS));
  const all = values(await ask(VIEW_ALL));
  assert.deepEqual(Object.keys(all), ['c1', 'c2'], 'not another company');
  assert.deepEqual([all.c1.status, all.c1.step, all.c1.waiting_with, all.c1.waiting_days, all.c1.approved], ['In approval', 'Reporting authority', ['Boss Sample'], 6, undefined]);
  assert.deepEqual([all.c2.status, all.c2.paid, all.c2.approved, all.c2.paid_on, all.c2.payment_reference, all.c2.waiting_with], ['Paid', 100, 100, '2026-12-22', 'UTR-7', undefined]);
  assert.deepEqual(ids(await ask({}, 'emp')), ['c1']);
  assert.deepEqual(ids(await ask({}, 'boss')), ['c1']);
  assert.deepEqual(ids(await ask({}, 'payer')), ['c1', 'c2']);
  assert.deepEqual(ids(await ask({}, 'stand-in')), ['c2']);
  assert.deepEqual(ids(await ask({ 'Driver Management.Trip Claims': ['Override Workflow'] })), ['c1', 'c2']);
  assert.deepEqual(await ask({ 'Driver Management.Trip Claims': ['Export'] }), []);
});

test('employee trips: an unclaimed trip is the employee’s own, a claimed one follows its claim', async () => {
  const ask = (permissions, userId = 'u1') => seen(source('employee_trips'), viewer(permissions, { userId }), reader(CLAIMS));
  const mine = values(await ask({}, 'emp'));
  assert.deepEqual(Object.keys(mine), ['r1', 'r2']);
  assert.deepEqual([mine.r1.status, mine.r1.waiting_with, mine.r1.toll_parking, mine.r1.ownership], ['In approval', ['Boss Sample'], 30, 'Own vehicle']);
  assert.doesNotMatch(JSON.stringify(mine), /12-B|753001|private note/, 'places in short, and no notes');
  assert.equal(mine.r2.status, 'Unclaimed');
  assert.deepEqual(ids(await ask({}, 'boss')), ['r1']);
  assert.deepEqual(ids(await ask({ 'Driver Management.Trip Claims': ['Override Workflow'] })), ['r1', 'r3'], 'no unclaimed trips');
  assert.deepEqual(ids(await ask(VIEW_ALL)), ['r1', 'r2', 'r3']);
  assert.deepEqual(await ask(VM('Driver Management')), []);
});

/* ── hotels ── */

const member = (userId, role) => ({ userId, userName: userId, role });
const HOTELS = {
  'hotelProperties/h1': { organizationId: 'default', name: 'Hotel One', members: [member('tech', 'Technician'), member('gm', 'Hotel General Manager'), member('store', 'Storekeeper')] },
  'hotelProperties/h2': { organizationId: 'default', name: 'Hotel Two', members: [] },
  'hotelProperties/h9': { organizationId: 'other', name: 'Not Ours', members: [member('gm', 'Super Admin')] },
  'hotelLocations/b1': { name: 'Main', type: 'building', parentId: null },
  'hotelLocations/r1': { name: '101', type: 'room', parentId: 'b1' },
  'hotelLocations/s1': { name: 'Store A', type: 'store', parentId: 'b1' },
  'hotelLocations/s2': { name: 'Store B', type: 'store', parentId: 'b1' },
  'vendors/w1': { vendorName: 'Cooling Sample' },
  'users/tech': { name: 'Tech Sample' },
  'hotelAssets/a1': { organizationId: 'default', hotelId: 'h1', locationId: 'r1', categoryId: 'default_seed-ac', code: 'H1-AC-1', name: 'Split AC', status: 'working', condition: 'Good', quantity: 1, purchasePrice: 30000, warrantyProvider: 'Maker Sample', warrantyExpiry: '2027-01-05', responsibleUserId: 'gm' },
  'hotelAssets/a2': { organizationId: 'default', hotelId: 'h2', categoryId: 'default_seed-ac', code: 'H2-AC-1', name: 'Window AC', status: 'faulty', quantity: 1, warrantyExpiry: '2026-11-01' },
  'hotelAssets/gone': { organizationId: 'default', hotelId: 'h1', code: 'H1-AC-0', name: 'Old AC', status: 'disposed', warrantyExpiry: '2026-01-01' },
  'hotelAssets/away': { organizationId: 'other', hotelId: 'h9', code: 'X', name: 'Elsewhere', status: 'working' },
  'hotelAssets/lost': { organizationId: 'default', code: 'NO-HOTEL', name: 'No hotel', status: 'working' },
  'hotelContracts/k1': { organizationId: 'default', hotelId: 'h1', vendorId: 'w1', number: 'AMC-1', startDate: '2026-01-01', endDate: '2026-12-31', value: 50000, assetIds: [], categoryIds: ['default_seed-ac'], visits: [{ date: '2026-06-01', status: 'completed' }, { date: '2026-12-30', status: 'pending' }], active: true },
  'hotelContracts/k2': { organizationId: 'default', hotelId: 'h2', vendorId: 'w1', number: 'AMC-2', startDate: '2025-01-01', endDate: '2025-12-31', active: false },
  'hotelRepairs/x1': { organizationId: 'default', hotelId: 'h1', locationId: 'r1', number: 'REP-1', equipmentName: 'Split AC', problem: 'No cooling', priority: 'High', status: 'awaiting_parts', reportedAt: '2026-12-20T05:00:00.000Z', targetAt: '2026-12-24T05:00:00.000Z', assignedToId: 'tech', assignedToName: 'Tech Sample', createdById: 'guest-desk', createdByName: 'Desk Sample' },
  'hotelRepairs/x2': { organizationId: 'default', hotelId: 'h2', number: 'REP-2', equipmentName: 'Geyser', status: 'closed', reportedAt: '2026-11-20T05:00:00.000Z', targetAt: '2026-11-24T05:00:00.000Z', totalCost: 800, assignedToId: 'tech', createdById: 'guest-desk' },
  'hotelWorkOrders/w1': { organizationId: 'default', hotelId: 'h1', number: 'PM-1', status: 'scheduled', scheduleName: 'AC service', assetCode: 'H1-AC-1', assetName: 'Split AC', dueDate: '2026-12-28', technicianId: 'tech', technicianName: 'Tech Sample' },
  'hotelWorkOrders/w2': { organizationId: 'default', hotelId: 'h2', number: 'PM-2', status: 'verified', scheduleName: 'Lift check', dueDate: '2026-12-01', technicianId: 'tech', completedAt: '2026-12-02T05:00:00.000Z' },
  'hotelSchedules/p1': { organizationId: 'default', hotelId: 'h1', name: 'AC service', categoryId: 'default_seed-ac', frequency: 'Quarterly', nextDue: '2027-03-28', technicianId: 'tech', active: true },
  'hotelSchedules/p2': { organizationId: 'default', hotelId: 'h2', name: 'Lift check', assetId: 'a2', frequency: 'Custom interval', intervalDays: 45, nextDue: '2027-01-15', technicianId: 'tech', active: false },
  'hotelStockItems/i1': { organizationId: 'default', name: 'Bed sheet', code: 'LIN-1', group: 'Linen and towels', unit: 'pcs', minimumLevel: 10, reorderLevel: 20, active: true },
  'hotelStockBalances/one': { organizationId: 'default', hotelId: 'h1', storeId: 's1', itemId: 'i1', onHand: 5, reserved: 1, available: 4, value: 500 },
  'hotelStockBalances/two': { organizationId: 'default', hotelId: 'h1', storeId: 's2', itemId: 'i1', onHand: 3, reserved: 0, available: 3, value: 300 },
  'hotelStockBalances/three': { organizationId: 'default', hotelId: 'h2', storeId: 's9', itemId: 'i1', onHand: 90, reserved: 0, available: 90, value: 9000 },
};
const HM = (page, extra = {}) => ({ [`Hotel Management.${page}`]: ['View'], ...extra });
const EVERY_HOTEL = { 'Hotel Management': ['View Module'], 'Hotel Management.Properties': ['View All Hotels'] };
const hotel = (id, permissions, userId = 'u1', docs = HOTELS) => seen(source(id), viewer(permissions, { userId }), reader(docs));

test('hotel assets: at the hotels of one’s team, or all of them with the grant', async () => {
  const all = values(await hotel('hotel_assets', HM('Assets', EVERY_HOTEL)));
  assert.deepEqual(Object.keys(all).sort(), ['a1', 'a2', 'gone'], 'not another company, and not an asset without a hotel');
  assert.deepEqual([all.a1.category, all.a1.location, all.a1.warranty_days_left, all.a1.amc_until, all.a1.amc_days_left], ['AC and HVAC', 'Main › 101', 10, '2026-12-31', 5]);
  assert.equal(all.gone.warranty_days_left, undefined);
  assert.deepEqual(ids(await hotel('hotel_assets', {}, 'tech')), ['a1', 'gone'], 'the hotel role is enough at its hotel');
  assert.deepEqual(await hotel('hotel_assets', HM('Assets', { 'Hotel Management': ['View Module'] })), [], 'the grant alone, without a team, reaches no hotel');
  assert.deepEqual(await hotel('hotel_assets', EVERY_HOTEL), [], 'all hotels, but no right to assets');
});

test('hotel roles follow the settings', async () => {
  const docs = { ...HOTELS, 'hotelSettings/default': { roleActions: { Technician: ['repairs.view'] } } };
  assert.deepEqual(await hotel('hotel_assets', {}, 'tech', docs), []);
  assert.deepEqual(ids(await hotel('hotel_repairs', {}, 'gm', docs)), ['x1']);
});

test('hotel repairs: by hotel, or named on the repair', async () => {
  const found = values(await hotel('hotel_repairs', {}, 'tech'));
  assert.deepEqual(Object.keys(found).sort(), ['x1', 'x2'], 'x2 is at another hotel but is theirs');
  assert.deepEqual([found.x1.status, found.x1.open, found.x1.days_left, found.x1.assigned_to], ['Awaiting spare parts', true, -2, 'Tech Sample']);
  assert.deepEqual([found.x2.open, found.x2.days_left, found.x2.cost], [false, undefined, 800]);
  assert.deepEqual(ids(await hotel('hotel_repairs', {}, 'gm')), ['x1']);
  assert.deepEqual(await hotel('hotel_repairs', {}, 'guest-desk'), [], 'named, but without any access to the module');
  assert.deepEqual(ids(await hotel('hotel_repairs', { 'Hotel Management': ['View Module'] }, 'guest-desk')), ['x1', 'x2']);
  assert.deepEqual(await hotel('hotel_repairs', {}, 'u3'), []);
});

test('hotel maintenance: tasks for their technician, plans only with the right', async () => {
  const docs = { ...HOTELS, 'hotelSettings/default': { roleActions: { Technician: ['repairs.view'] } } };
  assert.deepEqual(ids(await hotel('hotel_maintenance', {}, 'tech', docs)), ['task.w1', 'task.w2']);
  const found = values(await hotel('hotel_maintenance', HM('Maintenance', EVERY_HOTEL)));
  assert.deepEqual([found['task.w1'].days_left, found['task.w1'].status, found['task.w2'].days_left, found['task.w2'].done_on], [2, 'Scheduled', undefined, '2026-12-02']);
  assert.deepEqual([found['schedule.p1'].asset, found['schedule.p1'].days_left, found['schedule.p1'].technician], ['AC and HVAC', 92, 'Tech Sample']);
  assert.deepEqual([found['schedule.p2'].status, found['schedule.p2'].frequency, found['schedule.p2'].due], ['Paused', 'Every 45 days', undefined]);
  assert.deepEqual(ids(await hotel('hotel_maintenance', {}, 'gm')), ['schedule.p1', 'task.w1']);
  assert.deepEqual(await hotel('hotel_maintenance', {}, 'store'), []);
});

test('hotel contracts: AMC and warranty ends', async () => {
  const found = values(await hotel('hotel_contracts', HM('Warranty & AMC', EVERY_HOTEL)));
  assert.deepEqual(Object.keys(found).sort(), ['amc.k1', 'amc.k2', 'warranty.a1', 'warranty.a2'], 'a disposed asset has no warranty to watch');
  assert.deepEqual([found['amc.k1'].status, found['amc.k1'].days_left, found['amc.k1'].provider, found['amc.k1'].covers, found['amc.k1'].next_visit], ['In force', 5, 'Cooling Sample', ['AC and HVAC'], '2026-12-30']);
  assert.deepEqual([found['amc.k2'].status, found['amc.k2'].days_left], ['Not active', undefined]);
  assert.deepEqual([found['warranty.a2'].status, found['warranty.a2'].days_left], ['Expired', -55]);
  assert.deepEqual(ids(await hotel('hotel_contracts', {}, 'gm')), ['amc.k1', 'warranty.a1']);
  assert.deepEqual(await hotel('hotel_contracts', {}, 'tech'), []);
});

test('hotel stock: the stores of a hotel together, against its minimum', async () => {
  const found = values(await hotel('hotel_stock', HM('Inventory', EVERY_HOTEL)));
  assert.deepEqual([found['h1.i1'].available, found['h1.i1'].on_hand, found['h1.i1'].level, found['h1.i1'].value], [7, 8, 'Below minimum', 800]);
  assert.deepEqual(found['h1.i1'].stores, ['Main › Store A', 'Main › Store B']);
  assert.equal(found['h2.i1'].level, 'Enough');
  assert.deepEqual(ids(await hotel('hotel_stock', {}, 'store')), ['h1.i1']);
  assert.deepEqual(await hotel('hotel_stock', HM('Assets', EVERY_HOTEL)), []);
});

/* ── computer attendance ── */

test('computer attendance: one’s own days, a department’s, or everybody’s', async () => {
  const DAYS = {
    'windowsDailyActivity/me__1': { userId: 'me', userName: 'Me Sample', departmentId: 'dep1', departmentName: 'Accounts', workDate: '2026-12-24', firstLoginAt: '2026-12-24T03:42:00.000Z', lastLogoutAt: '2026-12-24T12:42:00.000Z', sessionSeconds: 32400, activeSeconds: 27000, idleSeconds: 1800, extendedIdleSeconds: 1800, applicationSummary: { 'game.exe': 9 } },
    'windowsDailyActivity/mate__1': { userId: 'mate', userName: 'Mate Sample', departmentId: 'dep1', workDate: '2026-12-24', firstLoginAt: '2026-12-24T05:00:00.000Z', sessionSeconds: 30000, activeSeconds: 100, lateLogin: true, lateByMinutes: 45 },
    'windowsDailyActivity/far__1': { userId: 'far', userName: 'Far Sample', departmentId: 'dep2', workDate: '2026-12-24', sessionSeconds: 100 },
    'windowsDailyActivity/none__1': { userId: 'none', userName: 'None Sample', departmentId: null, workDate: '2026-12-24', sessionSeconds: 100 },
  };
  const ask = (actions, docs = DAYS, departmentIds = ['dep1']) => seen(source('computer_attendance'), viewer(actions.length ? { 'Windows Agent.Activity': actions } : {}, { userId: 'me', departmentIds }), reader(docs));
  const off = { ...DAYS, 'windowsAgentSettings/default': { employeeSelfViewEnabled: false, minimumFullDaySeconds: 36000 } };

  const [mine] = await ask([]);
  assert.deepEqual([mine.values.first_sign_in, mine.values.last_sign_out, mine.values.signed_in_hours, mine.values.active_hours, mine.values.idle_hours, mine.values.status], ['09:12', '18:12', 9, 7.5, 1, 'Present']);
  assert.doesNotMatch(JSON.stringify(mine), /game/);
  assert.deepEqual(ids(await ask([])), ['me__1']);
  assert.deepEqual(await ask([], off), [], 'self view switched off');
  assert.equal((await ask(['View Own'], off))[0].values.status, 'Short Duration', 'the company’s own full day');
  assert.deepEqual(ids(await ask(['View Department'])), ['mate__1', 'me__1']);
  assert.deepEqual(ids(await ask(['View Team'])), ['mate__1', 'me__1']);
  assert.deepEqual(ids(await ask(['View Department'], DAYS, [])), ['me__1'], 'a department grant without a department');
  assert.deepEqual(ids(await ask(['View All'])), ['far__1', 'mate__1', 'me__1', 'none__1']);
  assert.deepEqual(ids(await seen(source('computer_attendance'), viewer({ 'Windows Agent.Attendance': ['View'] }, { userId: 'boss' }), reader(DAYS))), [], 'the page right alone shows nobody');
});
