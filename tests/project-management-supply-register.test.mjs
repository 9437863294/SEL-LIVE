import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { buildSupplyLedger, buildSupplyLedgers, supplyPoLineKey } from '../src/lib/project-management-supply-ledger.ts';
import {
  NO_REGISTER_FILTERS,
  buildSupplyRegister,
  checkSupplyDecision,
  checkSupplyLineQty,
  checkSupplyMeta,
  excelDay,
  filterSupplyRegister,
  hasDecisionProblem,
  observationClosing,
  openDispatches,
  parseSupplyView,
  queryWithFilters,
  receiptsAgainst,
  sortSupplyRegister,
  supplyAttachments,
  supplyDaysWaiting,
  supplyDocEvents,
  supplyDocFacts,
  supplyLineAvailability,
  supplyLineChoices,
  supplyRegisterAsked,
  supplyRegisterOptions,
  supplyRegisterQuery,
  supplyRegisterSheets,
  supplyShortfall,
  supplyTotalText,
  supplyUnitTotals,
  supplyVendorChoices,
} from '../src/lib/project-management-supply-register.ts';
import { buildWorkbookBuffer } from '../src/lib/report-excel.ts';

/* ── Fixtures ───────────────────────────────────────────────────────────────────────────────── */

const line = (overrides = {}) => ({
  poId: 'po-1',
  poNumber: 'PO/2026/001',
  poLineId: 'pol-a',
  itemDescription: 'Tower Structure',
  unit: 'MT',
  orderedQty: 100,
  upstreamQty: 60,
  ...overrides,
});

const doc = (overrides = {}) => ({
  id: 'doc-1',
  stage: 'grn',
  docNumber: 'GRN-20261201-AAAAA',
  globalProjectId: 'gp-1',
  vendorId: 'v-1',
  vendorName: 'Apex Steel',
  docDate: '2026-12-01',
  status: 'Open',
  revision: 0,
  ...overrides,
});

const item = (overrides = {}) => ({
  id: 'item-1',
  docId: 'doc-1',
  stage: 'grn',
  poId: 'po-1',
  poNumber: 'PO/2026/001',
  poLineId: 'pol-a',
  itemDescription: 'Tower Structure',
  unit: 'MT',
  presentedQty: 40,
  status: 'Pending',
  ...overrides,
});

const ledgerOf = (stage, overrides = {}, items = [], docs = []) =>
  buildSupplyLedger(stage, line(overrides), items, new Map(docs.map((entry) => [entry.id, entry])));

const noFilters = { view: 'all', search: '', vendor: '', po: '', from: '', to: '' };

/* ── Totals by unit ─────────────────────────────────────────────────────────────────────────── */

test('different units are never added together, and cancelled lines are left out', () => {
  const totals = supplyUnitTotals([
    item({ id: 'a', presentedQty: 1000, unit: 'MT' }),
    item({ id: 'b', presentedQty: 250, unit: 'mt', status: 'Accepted', acceptedQty: 200, damagedQty: 10 }),
    item({ id: 'c', presentedQty: 40, unit: 'Nos' }),
    item({ id: 'd', presentedQty: 999, unit: 'Nos', status: 'Cancelled' }),
  ]);
  assert.equal(supplyTotalText(totals, 'presentedQty'), '1,250 MT + 40 Nos');
  assert.equal(supplyTotalText(totals, 'acceptedQty'), '200 MT');
  assert.equal(supplyTotalText(totals, 'notAcceptedQty'), '50 MT');
  assert.equal(supplyTotalText(totals, 'damagedQty'), '10 MT');
  assert.equal(supplyTotalText(totals, 'shortQty'), '—');
  assert.equal(supplyTotalText(totals, 'presentedQty', 1), '1,250 MT + 1 more unit');
});

test('a shortfall separates short, damaged and rejected for other reasons', () => {
  assert.deepEqual(
    supplyShortfall(item({ status: 'Accepted', acceptedQty: 30, shortQty: 4, damagedQty: 1 })),
    { notAcceptedQty: 10, shortQty: 4, damagedQty: 1, rejectedQty: 5 },
  );
  // An older record may explain more than it left out; the remainder is never negative.
  assert.equal(
    supplyShortfall(item({ status: 'Accepted', acceptedQty: 39, shortQty: 4 })).rejectedQty,
    0,
  );
});

/* ── Why a line cannot be chosen ────────────────────────────────────────────────────────────── */

test('a line says what it is waiting for', () => {
  assert.equal(supplyLineAvailability('grn', ledgerOf('grn', { upstreamQty: 0 })).label, 'Not dispatched yet');
  assert.equal(supplyLineAvailability('di', ledgerOf('di', { upstreamQty: 0 })).label, 'No MDCC yet');
  assert.equal(
    supplyLineAvailability('di', ledgerOf('di', { upstreamQty: 0 }), { directPath: true }).label,
    'Not cleared yet',
  );
  assert.equal(supplyLineAvailability('mvac', ledgerOf('mvac', { upstreamQty: 0 })).label, 'Not received yet');
});

test('a line that skips inspection waits for its clearance, and for no MDCC', () => {
  const skips = { upstreamQty: 0, directPath: true };
  // The ledger knows it by itself; nobody has to say so.
  assert.equal(supplyLineAvailability('di', ledgerOf('di', skips)).label, 'Not cleared yet');
  assert.equal(supplyLineAvailability('grn', ledgerOf('grn', skips)).label, 'Not dispatched yet');
  const mdcc = supplyLineAvailability('mdcc', ledgerOf('mdcc', skips));
  assert.equal(mdcc.label, 'No MDCC needed');
  assert.match(mdcc.reason, /straight on a dispatch instruction/);
  // Inspected all the same, it can still go to the client.
  assert.equal(supplyLineAvailability('mdcc', ledgerOf('mdcc', { directPath: true })).state, 'ready');
});

test('a typed quantity on a line that skips inspection is refused for the right stage', () => {
  const ledger = ledgerOf('di', { upstreamQty: 0, directPath: true });
  assert.equal(
    checkSupplyLineQty('di', '5', ledger),
    'No manufacturing clearance is approved for this line yet.',
  );
});

test('open inspection points hold a line, warn about it, or say nothing, by the level', () => {
  const lines = [line({}), line({ poLineId: 'pol-b' })];
  const state = { poLines: lines, ledgers: new Map(lines.map((entry) => [`po-1::${entry.poLineId}`, ledgerOf('mdcc', entry)])) };
  const byLine = new Map([['po-1::pol-a', { critical: 1, major: 0, callNumbers: ['IC-1'] }]]);
  const choices = (level) => supplyLineChoices('mdcc', state, new Map(), { level, byLine });

  const [stopped, free] = choices('stop');
  assert.equal(stopped.availability.state, 'held');
  assert.match(stopped.availability.reason, /1 critical inspection point is still open on IC-1\. Close it on the inspection call first\./);
  assert.equal(free.availability.state, 'ready');
  assert.equal(free.openPoints, undefined);

  const [warned] = choices('warn');
  assert.equal(warned.availability.state, 'ready');
  assert.deepEqual(warned.status, { text: 'Open points', tone: 'warning' });
  assert.equal(warned.openPoints.critical, 1);

  const [silent] = choices('off');
  assert.equal(silent.availability.state, 'ready');
  assert.equal(silent.openPoints, undefined);
  assert.equal(supplyLineChoices('mdcc', state, new Map())[0].openPoints, undefined);
});

test('a line that cannot be chosen anyway keeps its own reason, points or not', () => {
  const waiting = line({ upstreamQty: 0 });
  const state = { poLines: [waiting], ledgers: new Map([['po-1::pol-a', ledgerOf('mdcc', waiting)]]) };
  const byLine = new Map([['po-1::pol-a', { critical: 1, major: 0, callNumbers: ['IC-1'] }]]);
  const [choice] = supplyLineChoices('mdcc', state, new Map(), { level: 'stop', byLine });
  assert.equal(choice.availability.label, 'Not inspected yet');
});

test('a line that is finished, undecided or free is told apart', () => {
  const accepted = item({ status: 'Accepted', presentedQty: 60, acceptedQty: 60 });
  const done = supplyLineAvailability('grn', ledgerOf('grn', {}, [accepted], [doc({ status: 'Completed' })]));
  assert.equal(done.state, 'done');
  assert.equal(done.reason, 'All 60 MT so far is already accepted.');

  const pending = item({ presentedQty: 60 });
  const waiting = supplyLineAvailability('grn', ledgerOf('grn', {}, [pending], [doc()]));
  assert.equal(waiting.state, 'held');
  assert.equal(waiting.reason, 'The remaining 60 MT is on documents still awaiting a decision.');

  assert.deepEqual(supplyLineAvailability('grn', ledgerOf('grn')), {
    state: 'ready',
    label: 'Available',
    reason: '',
  });
});

test('every line of every order can be found, and vendors with something to raise come first', () => {
  const lines = [
    line({ poId: 'po-10', poNumber: 'PO/10', upstreamQty: 0 }),
    line({ poId: 'po-9', poNumber: 'PO/9', itemDescription: 'Stub' }),
    line({ poId: 'po-9', poNumber: 'PO/9', poLineId: 'pol-b', itemDescription: 'Bolts' }),
    line({ poId: 'po-3', poNumber: 'PO/3' }),
    line({ poId: 'po-4', poNumber: 'PO/4', upstreamQty: 0 }),
  ];
  const vendors = new Map([
    ['po-10', { vendorId: 'v-a', vendorName: 'Apex Steel' }],
    ['po-9', { vendorId: 'v-z', vendorName: 'Zenith' }],
    // An order imported without a vendor id is still grouped by the name on it…
    ['po-3', { vendorId: '', vendorName: 'Polycab' }],
    // …and one with neither is not lost.
    ['po-4', { vendorId: '', vendorName: '' }],
  ]);
  const choices = supplyLineChoices('grn', { poLines: lines, ledgers: buildSupplyLedgers('grn', lines, [], []) }, vendors);
  assert.equal(choices.length, lines.length);
  assert.deepEqual(
    supplyVendorChoices(choices).map((vendor) => [vendor.value, vendor.label, vendor.readyLines]),
    [
      ['polycab', 'Polycab', 1],
      ['v-z', 'Zenith', 2],
      ['v-a', 'Apex Steel', 0],
      ['no-vendor', 'Vendor not recorded on the order', 0],
    ],
  );
});

test('a line says how far along it is, and never "100%" while something is left', () => {
  const statusOf = (acceptedQty) => {
    const taken = [item({ presentedQty: acceptedQty, acceptedQty, status: 'Accepted' })];
    const poLines = [line()];
    const ledgers = buildSupplyLedgers('grn', poLines, taken, [doc({ status: 'Completed' })]);
    return supplyLineChoices('grn', { poLines, ledgers }, new Map())[0].status;
  };
  assert.deepEqual(statusOf(0), { text: 'Not accepted yet', tone: 'neutral' });
  assert.deepEqual(statusOf(27), { text: '45% accepted', tone: 'progress' });
  assert.deepEqual(statusOf(59.9), { text: '99% accepted', tone: 'progress' });
  assert.deepEqual(statusOf(60), { text: 'All accepted', tone: 'success' });
});

test('a date before the document is a slip; free text on an older draft is left alone', () => {
  assert.deepEqual(checkSupplyMeta('mdcc', { validUntil: '2025-12-31' }, '2026-12-23'), {
    validUntil: 'Valid until cannot be before the MDCC date, 23 Dec 2026.',
  });
  assert.deepEqual(checkSupplyMeta('mdcc', { validUntil: '2026-12-23' }, '2026-12-23'), {});
  assert.deepEqual(checkSupplyMeta('mdcc', { validUntil: 'end of March' }, '2026-12-23'), {});
  assert.deepEqual(checkSupplyMeta('grn', { storeLocation: 'Yard 2' }, ''), {});
});

/* ── The quantity typed against a line ──────────────────────────────────────────────────────── */

test('a line that is not ticked has nothing wrong with it; a ticked blank one does', () => {
  const ledger = ledgerOf('di');
  assert.equal(checkSupplyLineQty('di', undefined, ledger), undefined);
  assert.equal(checkSupplyLineQty('di', '', ledger), 'Enter the quantity, or untick this line.');
  assert.equal(checkSupplyLineQty('di', 'ten', ledger), 'Enter a number.');
  assert.equal(checkSupplyLineQty('di', '0', ledger), 'The quantity must be more than zero.');
  assert.equal(checkSupplyLineQty('di', '60', ledger), undefined);
  assert.equal(checkSupplyLineQty('di', '60.4', ledger), 'Only 60 MT is left to dispatch on this line.');
});

test('receiving more than was dispatched says by how much and what to do', () => {
  const message = checkSupplyLineQty('grn', '64.5', ledgerOf('grn'));
  assert.match(message, /^Only 60 MT is still to be received on this line\. If 4\.5 MT more than was dispatched/);
});

test('a quantity on a line with no balance gives the reason, not a maximum of nothing', () => {
  assert.equal(
    checkSupplyLineQty('grn', '5', ledgerOf('grn', { upstreamQty: 0 })),
    'Nothing on this line has been dispatched yet.',
  );
});

/* ── The decision ───────────────────────────────────────────────────────────────────────────── */

const decide = (stage, input) =>
  checkSupplyDecision(stage, { presentedQty: 40, unit: 'MT' }, { acceptedQty: '', shortQty: '', damagedQty: '', ...input });

test('an empty accepted quantity is asked for, never read as rejecting the line', () => {
  assert.equal(decide('grn', {}).accepted, 'Enter the accepted quantity, or 0 if none.');
  assert.equal(hasDecisionProblem(decide('grn', { acceptedQty: '0' })), false);
  assert.equal(hasDecisionProblem(decide('grn', { acceptedQty: '40' })), false);
});

test('no more can be accepted than was presented', () => {
  assert.equal(decide('mdcc', { acceptedQty: '41' }).accepted, 'Not more than the 40 MT submitted.');
  assert.equal(decide('mdcc', { acceptedQty: '-1' }).accepted, 'The quantity cannot be less than zero.');
});

test('a dispatch goes in full or not at all', () => {
  assert.ok(decide('di', { acceptedQty: '39' }).accepted);
  assert.equal(decide('di', { acceptedQty: '40' }).accepted, undefined);
});

test('short and damaged cannot explain more than was not accepted', () => {
  assert.equal(hasDecisionProblem(decide('grn', { acceptedQty: '30', shortQty: '6', damagedQty: '4' })), false);
  assert.equal(
    decide('grn', { acceptedQty: '30', shortQty: '6', damagedQty: '5' }).damaged,
    'Short and damaged together are more than the 10 MT not accepted.',
  );
  assert.match(decide('grn', { acceptedQty: '40', shortQty: '1' }).short, /Everything is accepted/);
  assert.equal(decide('grn', { acceptedQty: '30', shortQty: 'x' }).short, 'Enter a number.');
  // Only a GRN has the split; anything typed elsewhere is not looked at.
  assert.equal(hasDecisionProblem(decide('mdcc', { acceptedQty: '40', shortQty: '9' })), false);
});

/* ── The register ───────────────────────────────────────────────────────────────────────────── */

const register = () =>
  buildSupplyRegister(
    [
      doc(),
      doc({
        id: 'doc-2',
        docNumber: 'GRN-20261205-BBBBB',
        docDate: '2026-12-05',
        status: 'Completed',
        vendorId: 'v-2',
        vendorName: 'Zenith Conductors',
        meta: { vehicleNo: 'OD-02-1234', dispatchNumber: 'DI-1' },
      }),
      // As an older record may be: no number, no date, no vendor.
      doc({ id: 'doc-3', docNumber: undefined, docDate: undefined, vendorId: undefined, vendorName: undefined, status: 'Draft' }),
    ],
    [
      item(),
      item({ id: 'item-2', poLineId: 'pol-b', itemDescription: 'Stub', presentedQty: 5 }),
      item({ id: 'item-3', docId: 'doc-2', poId: 'po-2', poNumber: 'PO/2026/002', itemDescription: 'ACSR Conductor', unit: 'Km', presentedQty: 12, acceptedQty: 10, shortQty: 2, status: 'Accepted' }),
      // Its document was deleted: it belongs to nothing on the register.
      item({ id: 'item-9', docId: 'gone' }),
    ],
  );

test('a document with no number or date is listed and sorted, not a crash', () => {
  const sorted = sortSupplyRegister(register(), 'newest');
  assert.deepEqual(sorted.map((row) => row.id), ['doc-2', 'doc-1', 'doc-3']);
  assert.deepEqual(sortSupplyRegister(register(), 'oldest').map((row) => row.id), ['doc-3', 'doc-1', 'doc-2']);
  assert.deepEqual(sortSupplyRegister(register(), 'vendor').map((row) => row.id), ['doc-1', 'doc-2', 'doc-3']);
  assert.equal(sorted[2].docNumber, 'No number');
});

test('a row names its item, its orders and its totals by unit', () => {
  const [first, second] = register();
  // By order and then by item, however Firestore handed the lines over.
  assert.deepEqual(first.items.map((entry) => entry.itemDescription), ['Stub', 'Tower Structure']);
  assert.equal(first.itemLabel, 'Stub and 1 more');
  assert.deepEqual(first.poNumbers, ['PO/2026/001']);
  assert.equal(second.itemLabel, 'ACSR Conductor');
  assert.equal(supplyTotalText(second.totals, 'shortQty'), '2 Km');
});

test('what became of a document says when, who and why, and nothing for an older one', () => {
  assert.deepEqual(supplyDocEvents(doc({ status: 'Cancelled' })), []);
  const timestamp = { toDate: () => new Date(2026, 11, 24, 10) };
  const events = supplyDocEvents(
    doc({
      status: 'Completed',
      cancelledAt: timestamp,
      cancelledByName: 'A. Rao',
      cancelRemarks: 'Ordered twice',
      reopenedAt: timestamp,
      reopenedByName: 'A. Rao',
      reopenReason: 'Wrong quantity',
      validityChanges: [
        { from: '', to: '2026-11-30', remark: '', at: new Date(2026, 9, 1).toISOString(), by: 'u', byName: 'A. Rao' },
        { from: '2026-11-30', to: '2027-01-31', remark: 'Letter 12', at: new Date(2026, 11, 1).toISOString(), by: 'u', byName: 'B. Sen' },
      ],
    }),
  );
  assert.deepEqual(events, [
    { label: 'Cancelled in part', value: '24 Dec 2026, A. Rao: Ordered twice' },
    { label: 'Outcome taken back', value: '24 Dec 2026, A. Rao: Wrong quantity' },
    {
      label: 'Valid-until date changed',
      value: 'To 30 Nov 2026. 01 Oct 2026, A. Rao\n30 Nov 2026 to 31 Jan 2027. 01 Dec 2026, B. Sen: Letter 12',
    },
  ]);
  assert.equal(supplyDocEvents(doc({ status: 'Cancelled', cancelledAt: timestamp }))[0].label, 'Cancelled');
});

test('the GRNs against a dispatch are the ones raised for it that still stand', () => {
  const receipt = (docNumber, status, dispatchId = 'di-1') =>
    doc({ id: docNumber, docNumber, status, meta: { dispatchId } });
  assert.deepEqual(
    receiptsAgainst('di-1', [
      receipt('GRN-1', 'Open'),
      receipt('GRN-2', 'Completed'),
      receipt('GRN-3', 'Draft'),
      receipt('GRN-4', 'Cancelled'),
      receipt('GRN-5', 'Open', 'di-2'),
      doc({ id: 'old', docNumber: 'GRN-6', status: 'Completed' }),
    ]),
    ['GRN-1', 'GRN-2'],
  );
});

test('a closed observation says when, by whom and what was done, as far as it is known', () => {
  const entry = { punchId: 'a', description: 'Paint', severity: 'Minor', closed: true };
  assert.equal(observationClosing({ ...entry, closed: false }), '');
  assert.equal(observationClosing(entry), 'Closed');
  assert.match(
    observationClosing({ ...entry, closedDate: '2026-06-05', closedByName: 'R. Das', closingRemark: 'Touched up' }),
    /^Closed on 05 June? 2026 by R\. Das: Touched up$/,
  );
  const [, lines] = supplyRegisterSheets(
    'mdcc',
    buildSupplyRegister([doc({ stage: 'mdcc', status: 'Completed' })], [
      item({ stage: 'mdcc', status: 'Accepted', acceptedQty: 40, observations: [{ ...entry, closingRemark: 'Touched up' }, { ...entry, closed: false }] }),
    ]),
    '2026-12-24',
  );
  assert.equal(lines.rows[0].observations, 'Paint (Minor, closed: Touched up); Paint (Minor, open)');
});

test('a document cancelled after part of it was recorded is listed as completed, with what it kept', () => {
  const [row] = buildSupplyRegister(
    [doc({ status: 'Cancelled' })],
    [item({ status: 'Accepted', acceptedQty: 40 }), item({ id: 'item-2', presentedQty: 9, status: 'Cancelled' })],
  );
  assert.equal(row.status, 'Completed');
  assert.equal(row.doc.status, 'Completed');
  assert.equal(supplyTotalText(row.totals, 'presentedQty'), '40 MT');
});

test('observations count until they are closed, whatever their severity', () => {
  const [row] = buildSupplyRegister(
    [doc({ status: 'Completed' })],
    [
      item({
        status: 'Accepted',
        acceptedQty: 40,
        observations: [
          { punchId: 'a', description: 'Paint', severity: 'Minor', closed: false },
          { punchId: 'b', description: 'Weld', severity: 'Major', closed: true },
        ],
      }),
      item({ id: 'item-2', status: 'Cancelled', observations: [{ punchId: 'c', description: 'x', severity: 'Major', closed: false }] }),
    ],
  );
  assert.equal(row.openObservationCount, 1);

  const withOpen = filterSupplyRegister([row, ...register()], { ...noFilters, view: 'observations' });
  assert.deepEqual(withOpen, [row]);
});

test('only usable files are listed', () => {
  const file = { name: 'Challan.pdf', url: 'https://files/1', storagePath: 'p', size: 1, type: 'application/pdf' };
  assert.deepEqual(supplyAttachments({ attachments: [file, null, { name: 'no link' }, 'x'] }), [file]);
  assert.deepEqual(supplyAttachments(doc()), []);
  assert.deepEqual(supplyAttachments(null), []);
});

test('views, vendor, order, dates and search narrow the register', () => {
  const rows = register();
  const ids = (filters) => filterSupplyRegister(rows, { ...noFilters, ...filters }).map((row) => row.id);
  assert.deepEqual(ids({}), ['doc-1', 'doc-2', 'doc-3']);
  assert.deepEqual(ids({ view: 'Open' }), ['doc-1']);
  assert.deepEqual(ids({ view: 'rejected' }), ['doc-2']);
  assert.deepEqual(ids({ vendor: 'v-2' }), ['doc-2']);
  assert.deepEqual(ids({ po: 'po-1' }), ['doc-1']);
  assert.deepEqual(ids({ search: 'conductor od-02' }), ['doc-2']);
  assert.deepEqual(ids({ from: '2026-12-02' }), ['doc-2']);
  assert.deepEqual(ids({ to: '2026-12-02' }), ['doc-1']);
  // Picked the wrong way round, the two dates are still the same range.
  assert.deepEqual(ids({ from: '2026-12-31', to: '2026-12-01' }), ['doc-1', 'doc-2']);
});

test('an address naming an unknown view shows the whole register', () => {
  assert.equal(parseSupplyView('Completed'), 'Completed');
  assert.equal(parseSupplyView('nonsense'), 'all');
  assert.equal(parseSupplyView(null), 'all');
});

test('the address brings the register back as it was left', () => {
  const asked = {
    filters: { search: ' apex & co ', vendor: 'v 1&2', po: '', from: '2026-12-01', to: '' },
    sort: 'vendor',
  };
  const query = supplyRegisterQuery('?project=m1&view=Open&po=old&to=2026-01-01', asked);
  const params = new URLSearchParams(query);
  assert.equal(params.get('project'), 'm1', 'what else is in it stays');
  assert.equal(params.get('view'), 'Open');
  assert.equal(params.has('po') || params.has('to'), false, 'a filter taken off leaves the address');
  assert.deepEqual(supplyRegisterAsked(params), { ...asked, filters: { ...asked.filters, search: 'apex & co' } });

  const plain = { filters: NO_REGISTER_FILTERS, sort: 'newest' };
  assert.equal(supplyRegisterQuery(query, plain), 'project=m1&view=Open', 'what is usual is not written');
  assert.deepEqual(supplyRegisterAsked(new URLSearchParams('from=yesterday&sort=sideways')), plain);
  assert.equal(queryWithFilters('?project=m1&view=Open', { view: '' }), 'project=m1');
});

test('the filters offer only the vendors and orders that are there', () => {
  const { vendors, purchaseOrders } = supplyRegisterOptions(register());
  assert.deepEqual(vendors, [
    { value: 'v-1', label: 'Apex Steel' },
    { value: 'v-2', label: 'Zenith Conductors' },
  ]);
  assert.deepEqual(purchaseOrders.map((option) => option.value), ['po-1', 'po-2']);
});

test('days waiting count from the document date while it is undecided', () => {
  assert.equal(supplyDaysWaiting({ status: 'Open', docDate: '2026-12-01' }, '2026-12-23'), 22);
  assert.equal(supplyDaysWaiting({ status: 'Completed', docDate: '2026-12-01' }, '2026-12-23'), null);
  assert.equal(supplyDaysWaiting({ status: 'Open', docDate: '' }, '2026-12-23'), null);
  assert.equal(supplyDaysWaiting({ status: 'Open', docDate: '2027-01-01' }, '2026-12-23'), null);
});

test('the facts typed on the form come back in its order, dates written out', () => {
  assert.deepEqual(
    supplyDocFacts('mdcc', { counterparty: 'R. Rao', meta: { validUntil: '2026-12-31' } }),
    [
      { label: 'Client representative', value: 'R. Rao' },
      { label: 'Valid until', value: '31 Dec 2026' },
    ],
  );
  assert.deepEqual(supplyDocFacts('grn', { meta: { dispatchNumber: 'DI-7', storeLocation: ' ' } }), [
    { label: 'Dispatch instruction', value: 'DI-7' },
  ]);
});

/* ── Receiving a dispatch ───────────────────────────────────────────────────────────────────── */

const key = supplyPoLineKey('po-1', 'pol-a');
const dispatched = (id, qty, overrides = {}) => ({
  doc: doc({ id, stage: 'di', docNumber: id.toUpperCase(), status: 'Completed', decidedDate: '2026-12-03', ...overrides }),
  item: item({ id: `${id}-item`, docId: id, stage: 'di', presentedQty: qty, acceptedQty: qty, status: 'Accepted' }),
});
const receiptsWith = (docs, items) => ({
  docs,
  items,
  ledgers: buildSupplyLedgers('grn', [line({ upstreamQty: 60 })], items, docs),
});

test('a dispatch offers what of it has not come in yet', () => {
  const one = dispatched('di-1', 40);
  const two = dispatched('di-2', 20, { decidedDate: '2026-12-04' });
  const dispatches = { docs: [one.doc, two.doc], items: [one.item, two.item] };

  const fresh = openDispatches(dispatches, receiptsWith([], []));
  assert.deepEqual(fresh.map((entry) => [entry.docId, entry.lines]), [
    ['di-2', [{ key, qty: 20 }]],
    ['di-1', [{ key, qty: 40 }]],
  ]);

  // 40 arrived against the first and 5 of it was not accepted: those 5 are still to come.
  const receipt = doc({ id: 'grn-1', status: 'Completed', meta: { dispatchId: 'di-1' } });
  const receipts = receiptsWith([receipt], [item({ docId: 'grn-1', status: 'Accepted', acceptedQty: 35 })]);
  assert.deepEqual(openDispatches(dispatches, receipts).map((entry) => entry.lines[0].qty), [20, 5]);
});

test('a receipt that names no dispatch still limits what is offered', () => {
  const one = dispatched('di-1', 40);
  const receipts = receiptsWith(
    [doc({ id: 'grn-1', status: 'Completed' })],
    [item({ docId: 'grn-1', presentedQty: 50, status: 'Accepted', acceptedQty: 50 })],
  );
  assert.deepEqual(
    openDispatches({ docs: [one.doc], items: [one.item] }, receipts).map((entry) => entry.lines),
    [[{ key, qty: 10 }]],
  );
});

test('an instruction not yet dispatched, or cancelled, cannot be received', () => {
  const waiting = dispatched('di-1', 40, { status: 'Open' });
  waiting.item.status = 'Pending';
  const cancelled = dispatched('di-2', 20, { status: 'Cancelled' });
  assert.deepEqual(
    openDispatches(
      { docs: [waiting.doc, cancelled.doc], items: [waiting.item, cancelled.item] },
      receiptsWith([], []),
    ),
    [],
  );
});

/* ── Excel ──────────────────────────────────────────────────────────────────────────────────── */

test('the workbook has a row for each document and unit, a sheet of lines, and real dates', async () => {
  const rows = buildSupplyRegister(
    [doc({ meta: { vehicleNo: 'OD-02-1234' }, remarks: 'Two bundles wet' })],
    [item(), item({ id: 'item-2', unit: 'Nos', presentedQty: 5, itemDescription: 'Bolts' })],
  );
  const sheets = supplyRegisterSheets('grn', rows, '2026-12-23');
  assert.deepEqual(sheets.map((sheet) => [sheet.name, sheet.rows.length]), [
    ['Documents', 2],
    ['Lines', 2],
  ]);
  for (const sheet of sheets) {
    const headers = sheet.columns.map((column) => column.header);
    assert.equal(new Set(headers).size, headers.length, 'headings are unique');
    for (const row of sheet.rows) {
      for (const column of sheet.columns) assert.notEqual(row[column.key], undefined, column.header);
    }
  }

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await buildWorkbookBuffer(sheets));
  const documents = workbook.getWorksheet('Documents');
  const headers = documents.getRow(1).values;
  const dateCell = documents.getRow(2).getCell(headers.indexOf('Date'));
  assert.equal(dateCell.value.toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(documents.getRow(2).getCell(headers.indexOf('Vehicle / LR no.')).value, 'OD-02-1234');
  assert.equal(documents.getRow(2).getCell(headers.indexOf('Days waiting')).value, 22);
});

test('a date that is not a date is exported as it was stored', () => {
  assert.equal(excelDay('end of March'), 'end of March');
  assert.equal(excelDay(undefined), '');
});
