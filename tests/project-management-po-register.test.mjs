import assert from 'node:assert/strict';
import test from 'node:test';

const {
  NO_PO_FILTERS,
  activePoFilterCount,
  daysBetween,
  excelDay,
  filterPoBoqRows,
  filterPurchaseOrders,
  formatMoney,
  formatMoment,
  millisOf,
  orderedQtyByBoqItem,
  poItemQty,
  poBoqQuantities,
  poBoqRows,
  poDue,
  PO_EXPORT_COLUMNS,
  poExportRows,
  poFiltersFromQuery,
  poLineExportRows,
  poQueryWithFilters,
  poRegisterTotals,
  poVendors,
  shortMoney,
  sortPurchaseOrders,
} = await import('../src/lib/project-management-po-register.ts');
const { isPoOverdue } = await import('../src/lib/purchase-orders.ts');

const TODAY = '2026-12-23';

const order = (id, patch = {}) => ({
  id,
  poNumber: `PO-${id}`,
  poDate: '2026-12-01',
  vendorId: 'v1',
  vendorName: 'Alpha Conductors',
  items: [{ description: 'ACSR Zebra conductor', unit: 'Km', qty: 10, rate: 12.75, amount: 127.5, boqItemId: 'B1' }],
  totalAmount: 127.5,
  status: 'Issued',
  ...patch,
});

const filters = (patch = {}) => ({ ...NO_PO_FILTERS, ...patch });
const context = { today: TODAY, inApproval: new Set(['d1']) };
const ids = (rows) => rows.map((row) => row.id);

test('money keeps its paise and groups the Indian way', () => {
  assert.equal(formatMoney(12.75), '₹12.75');
  assert.equal(formatMoney(123456), '₹1,23,456.00');
  assert.equal(formatMoney(undefined), '₹0.00');
  assert.equal(formatMoney('1,250.5'), '₹1,250.50');
});

test('a short figure is in lakh and crore', () => {
  assert.equal(shortMoney(950), '₹950');
  assert.equal(shortMoney(1500), '₹1.5 K');
  assert.equal(shortMoney(1234567), '₹12.35 L');
  assert.equal(shortMoney(45600000), '₹4.56 Cr');
  assert.equal(shortMoney(-250000), '₹-2.5 L');
});

test('days are counted on the calendar, across a month and a leap day', () => {
  assert.equal(daysBetween('2026-12-23', '2027-01-02'), 10);
  assert.equal(daysBetween('2028-02-28', '2028-03-01'), 2);
  assert.equal(daysBetween('2026-12-23', '2026-12-23'), 0);
  assert.equal(daysBetween('2026-12-23', ''), null);
  assert.equal(daysBetween('2026-12-23', '2026-02-31'), null);
});

test('an Excel date is the day that was typed, whatever the time zone', () => {
  const day = excelDay('2026-11-02');
  assert.ok(day instanceof Date);
  assert.equal(day.toISOString(), '2026-11-02T00:00:00.000Z');
  assert.equal(excelDay(undefined), '');
  assert.equal(excelDay('soon'), 'soon');
});

test('delivery is said in words', () => {
  assert.equal(poDue(order('a', { endDate: '2026-12-11' }), TODAY).text, 'Overdue by 12 days');
  assert.equal(poDue(order('a', { endDate: '2026-12-22' }), TODAY).text, 'Overdue by 1 day');
  assert.equal(poDue(order('a', { endDate: TODAY }), TODAY).text, 'Due today');
  assert.equal(poDue(order('a', { endDate: '2026-12-24' }), TODAY).text, 'Due in 1 day');
  assert.equal(poDue(order('a', { endDate: undefined }), TODAY).text, 'No end date');
  assert.equal(poDue(order('a', { endDate: '2026-01-01', status: 'Received' }), TODAY).text, '');
  assert.equal(poDue(order('a', { endDate: '2026-01-01', status: 'Cancelled' }), TODAY).kind, 'closed');
});

test('overdue here agrees with the rule the rest of the module uses', () => {
  const [year, month, day] = TODAY.split('-').map(Number);
  const now = new Date(year, month - 1, day, 15, 30);
  for (const status of ['Draft', 'Issued', 'Received', 'Cancelled']) {
    for (const endDate of ['2026-12-22', '2026-12-23', '2026-12-24', '', undefined]) {
      const po = order('a', { status, endDate });
      assert.equal(poDue(po, TODAY).kind === 'overdue', isPoOverdue(po, now), `${status} ${endDate}`);
    }
  }
});

test('a search looks at the number, vendor, RFQ, indent and items, words in any order', () => {
  const rows = [
    order('1', { sourceRfqNumbers: ['RFQ-77'] }),
    order('2', { vendorName: 'Beta Towers', vendorCode: 'VEN-9', items: [{ description: 'Stub', sourceIndentNumber: 'IND-5' }] }),
    order('3', { items: undefined }),
  ];
  const find = (search) => ids(filterPurchaseOrders(rows, filters({ search }), context));
  assert.deepEqual(find('zebra acsr'), ['1']);
  assert.deepEqual(find('rfq-77'), ['1']);
  assert.deepEqual(find('ven-9'), ['2']);
  assert.deepEqual(find('ind-5 beta'), ['2']);
  assert.deepEqual(find('  '), ['1', '2', '3']);
  assert.deepEqual(find('nothing like it'), []);
});

test('status filters include the open orders and the drafts in approval', () => {
  const rows = [
    order('d1', { status: 'Draft' }),
    order('d2', { status: 'Draft' }),
    order('i', { status: 'Issued' }),
    order('r', { status: 'Received' }),
    order('c', { status: 'Cancelled' }),
  ];
  const by = (status) => ids(filterPurchaseOrders(rows, filters({ status }), context));
  assert.deepEqual(by('open'), ['d1', 'd2', 'i']);
  assert.deepEqual(by('in-approval'), ['d1']);
  assert.deepEqual(by('Cancelled'), ['c']);
  assert.deepEqual(by('all').length, 5);
});

test('delivery, date and value filters include both ends', () => {
  const rows = [
    order('late', { endDate: '2026-12-01', poDate: '2026-10-01', totalAmount: 100 }),
    order('today', { endDate: TODAY, poDate: '2026-11-01', totalAmount: 200 }),
    order('week', { endDate: '2026-12-30', poDate: '2026-11-30', totalAmount: 300 }),
    order('month', { endDate: '2027-01-20', poDate: '2026-12-01', totalAmount: 400 }),
    order('none', { endDate: '', poDate: '', totalAmount: 500 }),
  ];
  const by = (patch) => ids(filterPurchaseOrders(rows, filters(patch), context));
  assert.deepEqual(by({ due: 'overdue' }), ['late']);
  assert.deepEqual(by({ due: 'next7' }), ['today', 'week']);
  assert.deepEqual(by({ due: 'next30' }), ['today', 'week', 'month']);
  assert.deepEqual(by({ due: 'none' }), ['none']);
  assert.deepEqual(by({ dateFrom: '2026-11-01', dateTo: '2026-11-30' }), ['today', 'week']);
  assert.deepEqual(by({ valueMin: '200', valueMax: '300' }), ['today', 'week']);
  assert.deepEqual(by({ valueMin: '0' }).length, 5);
});

test('vendors are one entry each by id, and a filter finds them under any spelling', () => {
  const rows = [
    order('1'),
    order('2', { vendorName: 'ALPHA CONDUCTORS PVT LTD' }),
    order('3', { vendorId: '', vendorName: 'Zed' }),
  ];
  const vendors = poVendors(rows);
  assert.deepEqual(vendors.map((vendor) => [vendor.name, vendor.count]), [['Alpha Conductors', 2], ['Zed', 1]]);
  assert.deepEqual(ids(filterPurchaseOrders(rows, filters({ vendor: vendors[0].key }), context)), ['1', '2']);
  assert.deepEqual(ids(filterPurchaseOrders(rows, filters({ vendor: vendors[1].key }), context)), ['3']);
});

test('a range counts as one filter', () => {
  assert.equal(activePoFilterCount(filters({ search: 'x' })), 0);
  assert.equal(activePoFilterCount(filters({ dateFrom: '2026-01-01', dateTo: '2026-02-01' })), 1);
  assert.equal(activePoFilterCount(filters({ status: 'Draft', vendor: 'v1', due: 'overdue', valueMin: '5' })), 4);
});

test('sorting leaves the list it was given alone and puts what is due first', () => {
  const rows = [
    order('new', { poDate: '2026-12-20', totalAmount: 10 }),
    order('closed', { status: 'Received', endDate: '2026-01-01', totalAmount: 30, poDate: '2026-01-01' }),
    order('due', { endDate: '2026-12-25', totalAmount: 20, poDate: '2026-06-01' }),
  ];
  assert.deepEqual(ids(sortPurchaseOrders(rows, 'newest')), ['new', 'due', 'closed']);
  assert.deepEqual(ids(sortPurchaseOrders(rows, 'oldest')), ['closed', 'due', 'new']);
  assert.deepEqual(ids(sortPurchaseOrders(rows, 'due')), ['due', 'new', 'closed']);
  assert.deepEqual(ids(sortPurchaseOrders(rows, 'value-high')), ['closed', 'due', 'new']);
  assert.deepEqual(ids(rows), ['new', 'closed', 'due']);
});

test('the total covers every order given and says how much of it is cancelled', () => {
  const totals = poRegisterTotals(
    [
      order('1', { totalAmount: 100, endDate: '2026-12-01' }),
      order('2', { totalAmount: 50, status: 'Cancelled', endDate: '2026-12-01' }),
      order('3', { totalAmount: undefined }),
    ],
    TODAY,
  );
  assert.deepEqual(totals, { count: 3, value: 150, cancelledCount: 1, cancelledValue: 50, overdueCount: 1 });
});

test('what is left to order leaves cancelled orders out and never reads -0', () => {
  const ordered = orderedQtyByBoqItem([
    order('1', { items: [{ boqItemId: 'B1', qty: 0.1 }, { boqItemId: 'B1', qty: '0.2' }, { boqItemId: '', qty: 9 }] }),
    order('2', { status: 'Cancelled', items: [{ boqItemId: 'B1', qty: 50 }] }),
  ]);
  const quantities = poBoqQuantities('0.3', 0, ordered.get('B1'));
  assert.ok(Object.is(quantities.leftQty, 0));
  assert.equal(poBoqQuantities('1,000', 5, 1200).leftQty, -200);
});

test('a quantity cancelled on a line is no longer on order', () => {
  const ordered = orderedQtyByBoqItem([
    order('1', { items: [{ boqItemId: 'B1', qty: 100, cancelledQty: '30' }, { boqItemId: 'B2', qty: 5, cancelledQty: 5 }] }),
    order('2', { items: [{ boqItemId: 'B1', qty: 2.5 }] }),
  ]);
  assert.deepEqual([...ordered], [['B1', 72.5], ['B2', 0]]);
  // More cancelled than ordered is a slip in the record, not a quantity to order twice.
  assert.equal(poItemQty({ qty: 5, cancelledQty: 9 }), 0);
});

test('the export holds real dates and numbers, one row per order and one per line', () => {
  const rows = [order('1', { endDate: '2026-12-11', createdByName: 'A. Rao' }), order('2', { items: undefined })];
  const [first, second] = poExportRows(rows, TODAY, new Map([['1', 'Pending · Commercial Review']]));
  assert.ok(first.poDate instanceof Date);
  assert.equal(first.value, 127.5);
  assert.equal(first.due, 'Overdue by 12 days');
  assert.equal(first.approval, 'Pending · Commercial Review');
  assert.equal(second.items, 0);
  // An order that says nothing about discount, charges and GST has empty cells, not noughts.
  assert.deepEqual([first.taxable, first.payable, first.paymentTerms], [undefined, undefined, '']);
  const [full, noGst] = poExportRows(
    [
      order('3', { totalAmount: 1000, discountAmount: 100, freightAmount: 50, gstPct: 18, paymentTerms: '30 days' }),
      order('4', { totalAmount: 1000, freightAmount: 50, gstPct: null }),
    ],
    TODAY,
    new Map(),
  );
  assert.deepEqual(
    [full.value, full.discount, full.packing, full.freight, full.taxable, full.gstPct, full.gst, full.payable, full.paymentTerms],
    [1000, 100, '', 50, 950, 18, 171, 1121, '30 days'],
  );
  assert.deepEqual([noGst.taxable, noGst.gst, noGst.payable], [1050, undefined, undefined]);
  assert.deepEqual(Object.keys(full).filter((key) => !PO_EXPORT_COLUMNS.some((column) => column.key === key)), []);
  const lines = poLineExportRows(rows, (id) => `SL ${id}`);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].boqSlNo, 'SL B1');
  assert.equal(lines[0].rate, 12.75);
});

test('a moment reads a timestamp, a date and seconds, and nothing from nothing', () => {
  assert.equal(millisOf({ seconds: 10 }), 10000);
  assert.equal(millisOf({ toMillis: () => 5 }), 5);
  assert.equal(millisOf(new Date(NaN)), 0);
  assert.equal(millisOf('not a date'), 0);
  assert.equal(formatMoment(undefined), '');
  assert.match(formatMoment(new Date(2026, 11, 23, 10, 45)), /^23 Dec 2026, 10:45/);
});

test('the address keeps the filters, and leaves out what it does not know', () => {
  const set = filters({ search: 'zebra acsr', status: 'open', vendor: 'v1', due: 'overdue', dateFrom: '2026-11-01', valueMax: '50000' });
  const query = poQueryWithFilters('project=p1&view=list', set, 'due');
  const read = poFiltersFromQuery(new URLSearchParams(query));
  assert.deepEqual(read, { filters: set, sort: 'due' });
  assert.equal(new URLSearchParams(query).get('project'), 'p1');
  // Cleared again, nothing of it is left behind.
  assert.equal(poQueryWithFilters(query, NO_PO_FILTERS, 'newest'), 'project=p1&view=list');
  assert.deepEqual(poFiltersFromQuery(new URLSearchParams('status=Lost&due=x&sort=y&from=yesterday')), {
    filters: NO_PO_FILTERS,
    sort: 'newest',
  });
});

test('the BOQ view lists supply lines in BOQ order with what is left to order', () => {
  const rows = poBoqRows(
    [
      { id: 'B10', 'BOQ SL No': '1.10', Description: 'Hardware fittings', 'Scope 2': 'Supply', QTY: 5, 'Unit Rate': 2 },
      { id: 'B2', 'BOQ SL No': '1.2', Description: 'Conductor', 'Scope 2': ' supply ', QTY: '1,000', 'Budget Price': 3 },
      { id: 'X', 'BOQ SL No': '1.1', Description: 'Foundation', 'Scope 2': 'Erection', QTY: 9 },
    ],
    new Map([['B2', 400]]),
    new Map([['B2', 1200]]),
  );
  assert.deepEqual(rows.map((row) => row.id), ['B2', 'B10']);
  assert.deepEqual([rows[0].indentQty, rows[0].orderedQty, rows[0].leftQty, rows[0].totalBudget], [400, 1200, -200, 3000]);
  assert.equal(rows[1].totalAmount, 10);
  assert.deepEqual(filterPoBoqRows(rows, '', 'over').map((row) => row.id), ['B2']);
  assert.deepEqual(filterPoBoqRows(rows, '', 'left').map((row) => row.id), ['B10']);
  assert.deepEqual(filterPoBoqRows(rows, 'cond 1.2', 'all').map((row) => row.id), ['B2']);
});
